"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import useSWR from "swr";
import { api, ApiError, post } from "@/lib/client/api";
import { keyOp } from "@/lib/keys/client";
import type { Progress } from "@/lib/keys/protocol";
import { forgetKeystore, loadKeystore, peekLeaf, reserveLeaf, saveKeystore } from "@/lib/keys/storage";
import type { IdentityRecord } from "@/lib/log/types";
import type { EntrySummary } from "@/lib/log/view";
import { toB64, utf8 } from "@/lib/pq/bytes";
import { parseKeystore } from "@/lib/pq/keystore";
import {
  SIGIL_NETWORK,
  WOTS_TREE_HEIGHT,
  type Attestation,
  type Keystore,
  type LaunchMode,
  type SignedUpdate,
} from "@/lib/pq/types";
import { linkMessage } from "@/lib/pq/verify";

export const LEAVES_PER_EPOCH = 1 << WOTS_TREE_HEIGHT;

export type IdentityInfo = { identity: IdentityRecord; nextLeaf: number; history: EntrySummary[] };

export type SealFields = {
  mint: string; creator: string; name: string; ticker: string; imageHash: string;
  mode: LaunchMode; quote: { mint: string; symbol: string };
};

type Status = "loading" | "none" | "locked" | "unlocked";

type Identity = {
  status: Status;
  identityKey: string | null;
  /** What the public log says about this identity. Null until it is linked to a wallet. */
  info: IdentityInfo | null;
  infoLoading: boolean;
  leavesUsed: number;
  create(passphrase: string, onProgress?: (p: Progress) => void): Promise<{ phrase: string; keystore: Keystore }>;
  restore(phrase: string, passphrase: string, onProgress?: (p: Progress) => void): Promise<void>;
  importFile(text: string, passphrase: string, onProgress?: (p: Progress) => void): Promise<void>;
  unlock(passphrase: string, onProgress?: (p: Progress) => void): Promise<void>;
  lock(): Promise<void>;
  forget(): Promise<void>;
  keystore(): Keystore | null;
  revealPhrase(): Promise<string>;
  linkWallet(wallet: string, signMessage: (message: Uint8Array) => Promise<Uint8Array>, onProgress?: (p: Progress) => void): Promise<void>;
  seal(fields: SealFields, onProgress?: (p: Progress) => void): Promise<Attestation>;
  signUpdate(mint: string, title: string, text: string, onProgress?: (p: Progress) => void): Promise<SignedUpdate>;
  rotate(onProgress?: (p: Progress) => void): Promise<void>;
  revoke(reason: string): Promise<void>;
  refresh(): Promise<IdentityInfo | null>;
};

const Context = createContext<Identity | null>(null);

export function useIdentity(): Identity {
  const value = useContext(Context);
  if (!value) throw new Error("useIdentity must be used inside IdentityProvider");
  return value;
}

async function fetchInfo(identityKey: string): Promise<IdentityInfo | null> {
  try {
    return await api<IdentityInfo>(`/api/v1/identities/${identityKey}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

const clean = (text: string) => text.normalize("NFC").trim();

export function IdentityProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [identityKey, setIdentityKey] = useState<string | null>(null);

  // Read this browser's encrypted keystore once, and ask the worker whether it is still unlocked.
  useEffect(() => {
    let cancelled = false;
    const stored = loadKeystore();
    if (!stored) {
      queueMicrotask(() => !cancelled && setStatus("none"));
      return;
    }
    keyOp("status", {})
      .then((worker) => {
        if (cancelled) return;
        setIdentityKey(stored.identityKey);
        setStatus(worker.identityKey === stored.identityKey ? "unlocked" : "locked");
      })
      .catch(() => {
        if (cancelled) return;
        setIdentityKey(stored.identityKey);
        setStatus("locked");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const { data, isLoading, mutate } = useSWR(identityKey ? ["identity", identityKey] : null, ([, key]) => fetchInfo(key), {
    revalidateOnFocus: false,
  });
  const info = data ?? null;

  const refresh = useCallback(async () => (await mutate()) ?? null, [mutate]);

  const adopt = useCallback((keystore: Keystore) => {
    saveKeystore(keystore);
    setIdentityKey(keystore.identityKey);
    setStatus("unlocked");
  }, []);

  const value = useMemo<Identity>(() => {
    const needUnlocked = () => {
      if (status !== "unlocked" || !identityKey) throw new Error("Unlock your Sigil identity first.");
      return identityKey;
    };
    const needActive = async (): Promise<IdentityInfo> => {
      const key = needUnlocked();
      const fresh = await fetchInfo(key);
      await mutate(fresh, { revalidate: false });
      if (!fresh) throw new Error("This identity is not linked to a wallet yet. Link it first.");
      if (fresh.identity.status !== "active") throw new Error("This identity has been revoked and can no longer sign.");
      return fresh;
    };
    return {
      status,
      identityKey,
      info,
      infoLoading: isLoading,
      leavesUsed: info && identityKey ? peekLeaf(identityKey, info.identity.epoch, info.nextLeaf) : 0,
      async create(passphrase, onProgress) {
        const made = await keyOp("create", { passphrase }, onProgress);
        adopt(made.keystore);
        return { phrase: made.phrase, keystore: made.keystore };
      },
      async restore(phrase, passphrase, onProgress) {
        const made = await keyOp("restore", { phrase, passphrase }, onProgress);
        adopt(made.keystore);
      },
      async importFile(text, passphrase, onProgress) {
        let keystore: Keystore;
        try {
          keystore = parseKeystore(JSON.parse(text));
        } catch {
          throw new Error("This is not a Sigil recovery file.");
        }
        await keyOp("unlock", { keystore, passphrase }, onProgress);
        adopt(keystore);
      },
      async unlock(passphrase, onProgress) {
        const keystore = loadKeystore();
        if (!keystore) throw new Error("There is no Sigil identity in this browser.");
        await keyOp("unlock", { keystore, passphrase }, onProgress);
        setIdentityKey(keystore.identityKey);
        setStatus("unlocked");
      },
      async lock() {
        await keyOp("lock", {});
        setStatus(loadKeystore() ? "locked" : "none");
      },
      async forget() {
        await keyOp("lock", {});
        forgetKeystore();
        setIdentityKey(null);
        setStatus("none");
      },
      keystore: loadKeystore,
      async revealPhrase() {
        needUnlocked();
        return (await keyOp("phrase", {})).phrase;
      },
      async linkWallet(wallet, signMessage, onProgress) {
        needUnlocked();
        const issuedAt = new Date().toISOString();
        const { keyCert } = await keyOp("certify", { epoch: 0, issuedAt }, onProgress);
        const { body, identitySignature } = await keyOp("link", { wallet, issuedAt });
        const walletSignature = await signMessage(utf8(linkMessage(body)));
        await post("/api/log/link", { link: { body, identitySignature, walletSignature: toB64(walletSignature) }, keyCert });
        await mutate();
      },
      async seal(fields, onProgress) {
        const key = needUnlocked();
        const fresh = await needActive();
        const { identity } = fresh;
        if (fields.creator !== identity.wallet) {
          throw new Error("The connected wallet is not the wallet linked to this identity. Connect the linked wallet to seal.");
        }
        if (peekLeaf(key, identity.epoch, fresh.nextLeaf) >= LEAVES_PER_EPOCH) {
          throw new Error("These launch keys have signed all 1,024 launches they can. Rotate your keys on the Identity page, then seal again.");
        }
        // Reserve the one-time key before anything is signed.
        const leaf = reserveLeaf(key, identity.epoch, fresh.nextLeaf);
        const { attestation } = await keyOp(
          "seal",
          {
            payload: {
              v: 1,
              type: "sigil.launch",
              network: SIGIL_NETWORK,
              mint: fields.mint,
              creator: fields.creator,
              name: clean(fields.name),
              ticker: clean(fields.ticker),
              imageHash: fields.imageHash,
              mode: fields.mode,
              quote: fields.quote,
              timestamp: new Date().toISOString(),
              identityKey: key,
              epoch: identity.epoch,
            },
            leaf,
            keyCert: identity.keyCert,
            link: identity.link,
          },
          onProgress,
        );
        return attestation;
      },
      async signUpdate(mint, title, text, onProgress) {
        const key = needUnlocked();
        const { identity } = await needActive();
        const { update } = await keyOp(
          "update",
          {
            body: {
              v: 1, type: "sigil.update", mint, identityKey: key, epoch: identity.epoch,
              title: clean(title), text: clean(text), timestamp: new Date().toISOString(),
            },
            keyCert: identity.keyCert,
          },
          onProgress,
        );
        return update;
      },
      async rotate(onProgress) {
        const { identity } = await needActive();
        const { keyCert } = await keyOp("certify", { epoch: identity.epoch + 1, issuedAt: new Date().toISOString() }, onProgress);
        await post("/api/log/rotate", { keyCert });
        await mutate();
      },
      async revoke(reason) {
        needUnlocked();
        const { revocation } = await keyOp("revoke", { reason: clean(reason), issuedAt: new Date().toISOString() });
        await post("/api/log/revoke", { revocation });
        await mutate();
      },
      refresh,
    };
  }, [status, identityKey, info, isLoading, mutate, adopt, refresh]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
