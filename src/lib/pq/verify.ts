/**
 * Verification. Pure functions over public data, used in three places: the
 * Verify page (in the browser), the log API (before an entry is accepted) and
 * the tests. The offline verifier in /verifier is a separate implementation.
 */
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { falcon512 } from "@noble/post-quantum/falcon.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { fromB58, fromB64, fromHex, sha256Hex, utf8 } from "./bytes";
import { canonicalBytes, signingBytes } from "./canonical";
import { wotsVerify } from "./wots";
import {
  assertAttestation,
  assertKeyCert,
  assertLink,
  assertSignedRevocation,
  assertSignedUpdate,
} from "./validate";
import type {
  Attestation,
  IdentityLink,
  KeyCert,
  LinkBody,
  SignedRevocation,
  SignedUpdate,
} from "./types";

/** The human-readable text a wallet signs to link itself to an identity. */
export function linkMessage(body: LinkBody): string {
  return [
    "Sigil identity link v1",
    "",
    `Wallet: ${body.wallet}`,
    `Post-quantum identity: ${body.identityKey}`,
    `Issued: ${body.issuedAt}`,
    "",
    "Signing this links your Solana wallet to your Sigil post-quantum identity.",
    "It is not a transaction and it cannot move funds.",
  ].join("\n");
}

function safely(check: () => boolean): boolean {
  try {
    return check();
  } catch {
    return false;
  }
}

export function verifyKeyCert(cert: KeyCert): boolean {
  return safely(() => {
    assertKeyCert(cert);
    return slh_dsa_sha2_128s.verify(
      fromB64(cert.signature),
      signingBytes("keycert", cert.body),
      fromHex(cert.body.identityKey, 32),
    );
  });
}

export function verifyLinkIdentitySignature(link: IdentityLink): boolean {
  return safely(() => {
    assertLink(link);
    return slh_dsa_sha2_128s.verify(
      fromB64(link.identitySignature),
      signingBytes("link", link.body),
      fromHex(link.body.identityKey, 32),
    );
  });
}

export function verifyLinkWalletSignature(link: IdentityLink): boolean {
  return safely(() => {
    assertLink(link);
    return ed25519.verify(
      fromB64(link.walletSignature, 64),
      utf8(linkMessage(link.body)),
      fromB58(link.body.wallet),
    );
  });
}

export const verifyLink = (link: IdentityLink): boolean =>
  verifyLinkIdentitySignature(link) && verifyLinkWalletSignature(link);

export type StepId = "format" | "keycert" | "wots" | "slhDsa" | "mlDsa65" | "falcon512" | "link";

export type StepResult = { id: StepId; ok: boolean; detail: string; ms: number };

export const ATTESTATION_STEPS: { id: StepId; title: string; family: string; what: string }[] = [
  {
    id: "format",
    title: "Proof is well formed",
    family: "Structure",
    what: "Strict schema check, and the payload, key certificate and wallet link all name the same identity, epoch and creator.",
  },
  {
    id: "keycert",
    title: "Launch keys certified by the master key",
    family: "Hash-based",
    what: "The SLH-DSA-128s identity key signed the ML-DSA-65, Falcon-512 and WOTS+ public keys used below.",
  },
  {
    id: "wots",
    title: "WOTS+ one-time signature",
    family: "Hash-based",
    what: "67 SHA-256 hash chains are completed, then the one-time key is walked up its Merkle path to the certified root.",
  },
  {
    id: "slhDsa",
    title: "SLH-DSA-128s signature",
    family: "Hash-based",
    what: "The stateless FIPS 205 master key signed the launch payload directly.",
  },
  {
    id: "mlDsa65",
    title: "ML-DSA-65 signature",
    family: "Lattice",
    what: "FIPS 204 signature over the same payload, from the module-lattice family.",
  },
  {
    id: "falcon512",
    title: "Falcon-512 signature",
    family: "Lattice",
    what: "NTRU-lattice signature over the same payload.",
  },
  {
    id: "link",
    title: "Wallet linked to this identity",
    family: "Wallet link",
    what: "The creator wallet signed the identity key with Ed25519, and the identity key signed the wallet.",
  },
];

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Runs one verification step. Never throws: a malformed proof is a failed step. */
export function runAttestationStep(attestation: Attestation, id: StepId): StepResult {
  const started = now();
  let ok = false;
  let detail = "";
  try {
    switch (id) {
      case "format": {
        assertAttestation(attestation);
        const { payload, keyCert, link } = attestation;
        if (payload.identityKey !== keyCert.body.identityKey) {
          throw new Error("The payload and the key certificate name different identities");
        }
        if (payload.identityKey !== link.body.identityKey) {
          throw new Error("The payload and the wallet link name different identities");
        }
        if (payload.epoch !== keyCert.body.epoch) {
          throw new Error("The payload and the key certificate name different key epochs");
        }
        if (payload.creator !== link.body.wallet) {
          throw new Error("The creator wallet is not the wallet linked to this identity");
        }
        ok = true;
        detail = `Payload SHA-256 ${sha256Hex(canonicalBytes(payload))}`;
        break;
      }
      case "keycert": {
        ok = verifyKeyCert(attestation.keyCert);
        detail = ok
          ? `Epoch ${attestation.keyCert.body.epoch} keys signed by identity ${attestation.keyCert.body.identityKey.slice(0, 16)}…`
          : "The master key did not sign these launch keys";
        break;
      }
      case "wots": {
        const { wots: sig } = attestation.signatures;
        const { wots: pub } = attestation.keyCert.body.keys;
        ok = wotsVerify(
          { root: fromHex(pub.root, 32), pubSeed: fromHex(pub.pubSeed, 32), height: pub.height },
          signingBytes("launch", attestation.payload),
          { leaf: sig.leaf, sig: fromB64(sig.sig), authPath: fromB64(sig.authPath) },
        );
        detail = ok
          ? `Leaf ${sig.leaf} of ${1 << pub.height} reaches root ${pub.root.slice(0, 16)}…`
          : "The one-time signature does not lead to the certified Merkle root";
        break;
      }
      case "slhDsa": {
        ok = slh_dsa_sha2_128s.verify(
          fromB64(attestation.signatures.slhDsa),
          signingBytes("launch", attestation.payload),
          fromHex(attestation.payload.identityKey, 32),
        );
        detail = ok ? "7,856-byte signature accepted" : "Signature rejected";
        break;
      }
      case "mlDsa65": {
        ok = ml_dsa65.verify(
          fromB64(attestation.signatures.mlDsa65),
          signingBytes("launch", attestation.payload),
          fromB64(attestation.keyCert.body.keys.mlDsa65, 1952),
        );
        detail = ok ? "3,309-byte signature accepted" : "Signature rejected";
        break;
      }
      case "falcon512": {
        const signature = fromB64(attestation.signatures.falcon512);
        ok = falcon512.verify(
          signature,
          signingBytes("launch", attestation.payload),
          fromB64(attestation.keyCert.body.keys.falcon512, 897),
        );
        detail = ok ? `${signature.length}-byte signature accepted` : "Signature rejected";
        break;
      }
      case "link": {
        const identityOk = verifyLinkIdentitySignature(attestation.link);
        const walletOk = verifyLinkWalletSignature(attestation.link);
        ok = identityOk && walletOk && attestation.link.body.wallet === attestation.payload.creator;
        detail = ok
          ? `Wallet ${attestation.link.body.wallet.slice(0, 4)}…${attestation.link.body.wallet.slice(-4)} and the identity signed each other`
          : !walletOk
            ? "The wallet's Ed25519 signature is not valid"
            : !identityOk
              ? "The identity's signature over the wallet is not valid"
              : "The linked wallet is not the creator";
        break;
      }
    }
  } catch (error) {
    ok = false;
    detail = error instanceof Error ? error.message : "Verification failed";
  }
  return { id, ok, detail, ms: now() - started };
}

/** All seven steps. A proof is valid only when every one of them passes. */
export function verifyAttestation(attestation: Attestation): { ok: boolean; steps: StepResult[] } {
  const steps: StepResult[] = [];
  for (const step of ATTESTATION_STEPS) {
    const result = runAttestationStep(attestation, step.id);
    steps.push(result);
    if (step.id === "format" && !result.ok) break;
  }
  return { ok: steps.length === ATTESTATION_STEPS.length && steps.every((s) => s.ok), steps };
}

export function verifySignedUpdate(update: SignedUpdate): boolean {
  return safely(() => {
    assertSignedUpdate(update);
    const { body, signatures, keyCert } = update;
    if (body.identityKey !== keyCert.body.identityKey || body.epoch !== keyCert.body.epoch) return false;
    if (!verifyKeyCert(keyCert)) return false;
    const message = signingBytes("update", body);
    return (
      slh_dsa_sha2_128s.verify(fromB64(signatures.slhDsa), message, fromHex(body.identityKey, 32)) &&
      ml_dsa65.verify(fromB64(signatures.mlDsa65), message, fromB64(keyCert.body.keys.mlDsa65, 1952))
    );
  });
}

export function verifyRevocation(revocation: SignedRevocation): boolean {
  return safely(() => {
    assertSignedRevocation(revocation);
    return slh_dsa_sha2_128s.verify(
      fromB64(revocation.signature),
      signingBytes("revoke", revocation.body),
      fromHex(revocation.body.identityKey, 32),
    );
  });
}

/** Stable identifier for a proof document: SHA-256 of its canonical bytes. */
export const documentHash = (value: unknown): string => sha256Hex(canonicalBytes(value));
