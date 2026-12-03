/// <reference lib="webworker" />
/**
 * The key worker. The decrypted master seed lives here, in this worker's
 * memory, and nowhere else: not in the page, not in storage, not on any
 * server. Closing or locking the tab ends it.
 */
import { generateMasterSeed, identityKeyHex, phraseToSeed, seedToPhrase } from "@/lib/pq/keys";
import { decryptSeed, encryptSeed } from "@/lib/pq/keystore";
import {
  prepareEpoch,
  signKeyCert,
  signLaunch,
  signLinkBody,
  signRevocation,
  signUpdate,
  type EpochMaterial,
} from "@/lib/pq/sign";
import type { Op, Ops, Progress, Reply, Request } from "./protocol";

let seed: Uint8Array | null = null;
const epochs = new Map<number, EpochMaterial>();

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (reply: Reply) => scope.postMessage(reply);

function unlocked(): Uint8Array {
  if (!seed) throw new Error("Your identity is locked. Unlock it with your passphrase first.");
  return seed;
}

function forget() {
  seed?.fill(0);
  seed = null;
  for (const material of epochs.values()) {
    material.keys.wotsSkSeed.fill(0);
    material.keys.mlDsa.secretKey.fill(0);
    material.keys.falcon.secretKey.fill(0);
  }
  epochs.clear();
}

function material(epoch: number, progress: (p: Progress) => void): EpochMaterial {
  let ready = epochs.get(epoch);
  if (!ready) {
    let last = 0;
    ready = prepareEpoch(unlocked(), epoch, (done, total) => {
      const now = Date.now();
      if (now - last > 80 || done === total) {
        last = now;
        progress({ kind: "tree", done, total });
      }
    });
    epochs.set(epoch, ready);
  }
  return ready;
}

type Handlers = { [K in Op]: (args: Ops[K]["args"], progress: (p: Progress) => void) => Promise<Ops[K]["result"]> | Ops[K]["result"] };

const kdf = (progress: (p: Progress) => void) => (fraction: number) => progress({ kind: "kdf", fraction });

const handlers: Handlers = {
  async create({ passphrase }, progress) {
    forget();
    const fresh = generateMasterSeed();
    const keystore = await encryptSeed(fresh, passphrase, kdf(progress));
    seed = fresh;
    return { keystore, identityKey: keystore.identityKey, phrase: seedToPhrase(fresh) };
  },
  async restore({ phrase, passphrase }, progress) {
    const restored = phraseToSeed(phrase);
    const keystore = await encryptSeed(restored, passphrase, kdf(progress));
    forget();
    seed = restored;
    return { keystore, identityKey: keystore.identityKey };
  },
  async unlock({ keystore, passphrase }, progress) {
    const opened = await decryptSeed(keystore, passphrase, kdf(progress));
    forget();
    seed = opened;
    return { identityKey: identityKeyHex(opened) };
  },
  async rewrap({ passphrase }, progress) {
    return { keystore: await encryptSeed(unlocked(), passphrase, kdf(progress)) };
  },
  phrase: () => ({ phrase: seedToPhrase(unlocked()) }),
  lock() {
    forget();
    return {};
  },
  status: () => ({ identityKey: seed ? identityKeyHex(seed) : null, epochs: [...epochs.keys()] }),
  prepare({ epoch }, progress) {
    material(epoch, progress);
    return { epoch };
  },
  certify: ({ epoch, issuedAt }, progress) => ({ keyCert: signKeyCert(unlocked(), material(epoch, progress), issuedAt) }),
  link: ({ wallet, issuedAt }) => signLinkBody(unlocked(), wallet, issuedAt),
  seal({ payload, leaf, keyCert, link }, progress) {
    const ready = material(payload.epoch, progress);
    let current: { algorithm: "wots" | "slhDsa" | "mlDsa65" | "falcon512"; at: number } | null = null;
    const finish = () => {
      if (current) progress({ kind: "algorithm", algorithm: current.algorithm, phase: "done", ms: performance.now() - current.at });
    };
    const attestation = signLaunch(unlocked(), ready, payload, leaf, keyCert, link, (algorithm) => {
      finish();
      current = { algorithm, at: performance.now() };
      progress({ kind: "algorithm", algorithm, phase: "start" });
    });
    finish();
    return { attestation };
  },
  update: ({ body, keyCert }, progress) => ({ update: signUpdate(unlocked(), material(body.epoch, progress).keys, body, keyCert) }),
  revoke: ({ reason, issuedAt }) => ({ revocation: signRevocation(unlocked(), reason, issuedAt) }),
};

scope.onmessage = async (event: MessageEvent<Request>) => {
  const { id, op, args } = event.data;
  try {
    const handler = handlers[op] as (args: unknown, progress: (p: Progress) => void) => unknown;
    if (!handler) throw new Error("Unknown key operation");
    const result = await handler(args, (progress) => send({ id, kind: "progress", progress }));
    send({ id, kind: "result", result });
  } catch (error) {
    send({ id, kind: "error", message: error instanceof Error ? error.message : "The key operation failed" });
  }
};
