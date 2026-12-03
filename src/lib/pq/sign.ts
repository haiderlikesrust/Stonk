/**
 * Signing. Everything here needs the master seed, so it only ever runs inside
 * the key worker in the browser tab (and in tests).
 */
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { falcon512 } from "@noble/post-quantum/falcon.js";
import { toB64, toHex } from "./bytes";
import { signingBytes } from "./canonical";
import { deriveEpochKeys, deriveIdentityKey, type EpochKeys } from "./keys";
import { wotsBuildTree, wotsRoot, wotsSign, type WotsTree } from "./wots";
import {
  WOTS_TREE_HEIGHT,
  type Attestation,
  type IdentityLink,
  type KeyCert,
  type KeyCertBody,
  type LaunchPayload,
  type LinkBody,
  type RevokeBody,
  type SignedRevocation,
  type SignedUpdate,
  type UpdateBody,
} from "./types";

export type EpochMaterial = { keys: EpochKeys; tree: WotsTree };

/** Derives one epoch's launch keys and builds its WOTS+ tree (about a million hashes). */
export function prepareEpoch(
  seed: Uint8Array,
  epoch: number,
  onProgress?: (done: number, total: number) => void,
): EpochMaterial {
  const keys = deriveEpochKeys(seed, epoch);
  const tree = wotsBuildTree(keys.wotsSkSeed, keys.wotsPubSeed, WOTS_TREE_HEIGHT, onProgress);
  return { keys, tree };
}

export function signKeyCert(seed: Uint8Array, material: EpochMaterial, issuedAt: string): KeyCert {
  const identity = deriveIdentityKey(seed);
  const body: KeyCertBody = {
    v: 1,
    type: "sigil.keycert",
    identityKey: toHex(identity.publicKey),
    epoch: material.keys.epoch,
    keys: {
      mlDsa65: toB64(material.keys.mlDsa.publicKey),
      falcon512: toB64(material.keys.falcon.publicKey),
      wots: {
        root: toHex(wotsRoot(material.tree)),
        pubSeed: toHex(material.keys.wotsPubSeed),
        height: WOTS_TREE_HEIGHT,
      },
    },
    issuedAt,
  };
  const signature = slh_dsa_sha2_128s.sign(signingBytes("keycert", body), identity.secretKey);
  return { body, signature: toB64(signature) };
}

/** The identity's half of the wallet link. The wallet adds its own signature. */
export function signLinkBody(seed: Uint8Array, wallet: string, issuedAt: string) {
  const identity = deriveIdentityKey(seed);
  const body: LinkBody = {
    v: 1,
    type: "sigil.link",
    wallet,
    identityKey: toHex(identity.publicKey),
    issuedAt,
  };
  const signature = slh_dsa_sha2_128s.sign(signingBytes("link", body), identity.secretKey);
  return { body, identitySignature: toB64(signature) };
}

/**
 * Seals a launch with all four algorithms. `leaf` must be a WOTS+ leaf that has
 * never signed anything: the caller reserves it before calling.
 */
export function signLaunch(
  seed: Uint8Array,
  material: EpochMaterial,
  payload: LaunchPayload,
  leaf: number,
  keyCert: KeyCert,
  link: IdentityLink,
  onStep?: (algorithm: "wots" | "slhDsa" | "mlDsa65" | "falcon512") => void,
): Attestation {
  const identity = deriveIdentityKey(seed);
  if (payload.identityKey !== toHex(identity.publicKey)) {
    throw new Error("The payload names a different identity");
  }
  if (payload.epoch !== material.keys.epoch || keyCert.body.epoch !== material.keys.epoch) {
    throw new Error("The payload names a different key epoch");
  }
  const message = signingBytes("launch", payload);

  onStep?.("wots");
  const wots = wotsSign(material.keys.wotsSkSeed, material.keys.wotsPubSeed, material.tree, leaf, message);
  onStep?.("slhDsa");
  const slhDsa = slh_dsa_sha2_128s.sign(message, identity.secretKey);
  onStep?.("mlDsa65");
  const mlDsa65 = ml_dsa65.sign(message, material.keys.mlDsa.secretKey);
  onStep?.("falcon512");
  const falcon = falcon512.sign(message, material.keys.falcon.secretKey);

  return {
    v: 1,
    type: "sigil.attestation",
    payload,
    signatures: {
      wots: { leaf: wots.leaf, sig: toB64(wots.sig), authPath: toB64(wots.authPath) },
      slhDsa: toB64(slhDsa),
      mlDsa65: toB64(mlDsa65),
      falcon512: toB64(falcon),
    },
    keyCert,
    link,
  };
}

export function signUpdate(
  seed: Uint8Array,
  keys: EpochKeys,
  body: UpdateBody,
  keyCert: KeyCert,
): SignedUpdate {
  const identity = deriveIdentityKey(seed);
  if (body.identityKey !== toHex(identity.publicKey) || body.epoch !== keys.epoch) {
    throw new Error("The update names a different identity or epoch");
  }
  const message = signingBytes("update", body);
  return {
    body,
    signatures: {
      slhDsa: toB64(slh_dsa_sha2_128s.sign(message, identity.secretKey)),
      mlDsa65: toB64(ml_dsa65.sign(message, keys.mlDsa.secretKey)),
    },
    keyCert,
  };
}

export function signRevocation(seed: Uint8Array, reason: string, issuedAt: string): SignedRevocation {
  const identity = deriveIdentityKey(seed);
  const body: RevokeBody = {
    v: 1,
    type: "sigil.revoke",
    identityKey: toHex(identity.publicKey),
    reason,
    issuedAt,
  };
  return {
    body,
    signature: toB64(slh_dsa_sha2_128s.sign(signingBytes("revoke", body), identity.secretKey)),
  };
}
