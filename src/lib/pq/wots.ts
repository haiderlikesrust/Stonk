/**
 * WOTS+ one-time signatures under a Merkle tree, built on SHA-256 only.
 *
 * Written from scratch for Sigil. The construction follows the "simple"
 * tweakable-hash design used by SLH-DSA: every hash call is
 * SHA-256(pad64(pubSeed) || address || input), where the address says exactly
 * which chain step or tree node is being computed. Its security rests on
 * SHA-256 alone, so it shares nothing with the lattice schemes signed alongside.
 *
 * This is a STATEFUL scheme: each leaf must sign at most one message. The
 * caller is responsible for never reusing a leaf index.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { concat, equalBytes, utf8 } from "./bytes";

export const WOTS_N = 32; // hash output bytes
export const WOTS_W = 16; // Winternitz parameter
export const WOTS_LEN1 = 64; // base-16 digits of a 32-byte digest
export const WOTS_LEN2 = 3; // base-16 digits of the checksum (max 64 * 15 = 960 < 16^3)
export const WOTS_LEN = WOTS_LEN1 + WOTS_LEN2;
export const WOTS_SIG_BYTES = WOTS_LEN * WOTS_N;
export const WOTS_MAX_HEIGHT = 16;

const ADDR_CHAIN = 0;
const ADDR_LEAF = 1;
const ADDR_TREE = 2;
const ADDR_PRF = 3;

const MSG_DOMAIN = utf8("sigil/wots/msg/v1");

export type WotsPublic = {
  /** Merkle root over all one-time public keys. */
  root: Uint8Array;
  /** Public seed mixed into every hash call. */
  pubSeed: Uint8Array;
  /** Tree height. The tree holds 2^height one-time keys. */
  height: number;
};

export type WotsSignature = {
  leaf: number;
  /** WOTS_LEN chain values, concatenated. */
  sig: Uint8Array;
  /** Sibling hashes from the leaf up to the root, concatenated. */
  authPath: Uint8Array;
};

export type WotsTree = {
  height: number;
  /** levels[0] holds the leaves, levels[height] holds the single root. */
  levels: Uint8Array[];
};

type Hasher = (address: Uint8Array, input: Uint8Array) => Uint8Array;

function address(type: number, a: number, b: number, c: number): Uint8Array {
  const out = new Uint8Array(16);
  const view = new DataView(out.buffer);
  out[0] = type;
  view.setUint32(1, a, false);
  view.setUint32(5, b, false);
  view.setUint32(9, c, false);
  return out;
}

/** Tweakable hash with the SHA-256 state after pad64(pubSeed) computed once. */
function makeHasher(pubSeed: Uint8Array): Hasher {
  if (pubSeed.length !== WOTS_N) throw new Error("WOTS public seed must be 32 bytes");
  const block = new Uint8Array(64);
  block.set(pubSeed);
  const seeded = sha256.create().update(block);
  return (addr, input) => seeded.clone().update(addr).update(input).digest();
}

function chain(
  hash: Hasher,
  value: Uint8Array,
  start: number,
  steps: number,
  leaf: number,
  chainIndex: number,
): Uint8Array {
  let out = value;
  for (let step = start; step < start + steps; step++) {
    out = hash(address(ADDR_CHAIN, leaf, chainIndex, step), out);
  }
  return out;
}

function secretChainStart(skSeed: Uint8Array, leaf: number, chainIndex: number): Uint8Array {
  return hmac(sha256, skSeed, address(ADDR_PRF, leaf, chainIndex, 0));
}

/** The 67 base-16 digits a signature commits to: 64 for the digest, 3 for its checksum. */
function digits(digest: Uint8Array): Uint8Array {
  const out = new Uint8Array(WOTS_LEN);
  let checksum = 0;
  for (let i = 0; i < WOTS_N; i++) {
    const high = digest[i] >> 4;
    const low = digest[i] & 15;
    out[2 * i] = high;
    out[2 * i + 1] = low;
    checksum += WOTS_W - 1 - high + (WOTS_W - 1 - low);
  }
  out[WOTS_LEN1] = (checksum >> 8) & 15;
  out[WOTS_LEN1 + 1] = (checksum >> 4) & 15;
  out[WOTS_LEN1 + 2] = checksum & 15;
  return out;
}

/** Binds the message to this tree and this leaf before it is signed. */
function messageDigest(pub: Omit<WotsPublic, "height">, leaf: number, message: Uint8Array) {
  const index = new Uint8Array(4);
  new DataView(index.buffer).setUint32(0, leaf, false);
  return sha256(concat(MSG_DOMAIN, pub.pubSeed, pub.root, index, message));
}

function leafPublicKey(hash: Hasher, skSeed: Uint8Array, leaf: number): Uint8Array {
  const ends = new Uint8Array(WOTS_SIG_BYTES);
  for (let i = 0; i < WOTS_LEN; i++) {
    const end = chain(hash, secretChainStart(skSeed, leaf, i), 0, WOTS_W - 1, leaf, i);
    ends.set(end, i * WOTS_N);
  }
  return hash(address(ADDR_LEAF, leaf, 0, 0), ends);
}

function assertHeight(height: number) {
  if (!Number.isInteger(height) || height < 1 || height > WOTS_MAX_HEIGHT) {
    throw new Error(`WOTS tree height must be 1-${WOTS_MAX_HEIGHT}`);
  }
}

/** Builds every one-time public key and the Merkle tree above them. */
export function wotsBuildTree(
  skSeed: Uint8Array,
  pubSeed: Uint8Array,
  height: number,
  onProgress?: (done: number, total: number) => void,
): WotsTree {
  assertHeight(height);
  if (skSeed.length !== WOTS_N) throw new Error("WOTS secret seed must be 32 bytes");
  const hash = makeHasher(pubSeed);
  const count = 1 << height;
  const leaves = new Uint8Array(count * WOTS_N);
  for (let leaf = 0; leaf < count; leaf++) {
    leaves.set(leafPublicKey(hash, skSeed, leaf), leaf * WOTS_N);
    if (onProgress && (leaf & 31) === 31) onProgress(leaf + 1, count);
  }
  const levels: Uint8Array[] = [leaves];
  for (let level = 1; level <= height; level++) {
    const below = levels[level - 1];
    const width = count >> level;
    const nodes = new Uint8Array(width * WOTS_N);
    for (let i = 0; i < width; i++) {
      const pair = below.subarray(2 * i * WOTS_N, (2 * i + 2) * WOTS_N);
      nodes.set(hash(address(ADDR_TREE, level, i, 0), pair), i * WOTS_N);
    }
    levels.push(nodes);
  }
  return { height, levels };
}

export const wotsRoot = (tree: WotsTree): Uint8Array => tree.levels[tree.height].slice();

/** Signs one message with one leaf. Never call twice with the same leaf. */
export function wotsSign(
  skSeed: Uint8Array,
  pubSeed: Uint8Array,
  tree: WotsTree,
  leaf: number,
  message: Uint8Array,
): WotsSignature {
  const count = 1 << tree.height;
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= count) {
    throw new Error("WOTS leaf index out of range: this key set is used up");
  }
  const hash = makeHasher(pubSeed);
  const root = wotsRoot(tree);
  const steps = digits(messageDigest({ root, pubSeed }, leaf, message));
  const sig = new Uint8Array(WOTS_SIG_BYTES);
  for (let i = 0; i < WOTS_LEN; i++) {
    sig.set(chain(hash, secretChainStart(skSeed, leaf, i), 0, steps[i], leaf, i), i * WOTS_N);
  }
  const authPath = new Uint8Array(tree.height * WOTS_N);
  let index = leaf;
  for (let level = 0; level < tree.height; level++) {
    const sibling = index ^ 1;
    authPath.set(
      tree.levels[level].subarray(sibling * WOTS_N, (sibling + 1) * WOTS_N),
      level * WOTS_N,
    );
    index >>= 1;
  }
  return { leaf, sig, authPath };
}

/**
 * Recomputes the Merkle root a signature implies. Verification is the caller
 * comparing this to the published root, which is what `wotsVerify` does.
 */
export function wotsRootFromSignature(
  pub: WotsPublic,
  message: Uint8Array,
  signature: WotsSignature,
): Uint8Array {
  assertHeight(pub.height);
  const { leaf, sig, authPath } = signature;
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= 1 << pub.height) {
    throw new Error("WOTS leaf index out of range");
  }
  if (sig.length !== WOTS_SIG_BYTES) throw new Error("WOTS signature has the wrong length");
  if (authPath.length !== pub.height * WOTS_N) throw new Error("WOTS auth path has the wrong length");
  if (pub.root.length !== WOTS_N) throw new Error("WOTS root must be 32 bytes");

  const hash = makeHasher(pub.pubSeed);
  const steps = digits(messageDigest(pub, leaf, message));
  const ends = new Uint8Array(WOTS_SIG_BYTES);
  for (let i = 0; i < WOTS_LEN; i++) {
    const part = sig.subarray(i * WOTS_N, (i + 1) * WOTS_N);
    ends.set(chain(hash, part, steps[i], WOTS_W - 1 - steps[i], leaf, i), i * WOTS_N);
  }
  let node = hash(address(ADDR_LEAF, leaf, 0, 0), ends);
  let index = leaf;
  for (let level = 0; level < pub.height; level++) {
    const sibling = authPath.subarray(level * WOTS_N, (level + 1) * WOTS_N);
    const pair = index & 1 ? concat(sibling, node) : concat(node, sibling);
    index >>= 1;
    node = hash(address(ADDR_TREE, level + 1, index, 0), pair);
  }
  return node;
}

export function wotsVerify(pub: WotsPublic, message: Uint8Array, signature: WotsSignature): boolean {
  try {
    return equalBytes(wotsRootFromSignature(pub, message, signature), pub.root);
  } catch {
    return false;
  }
}
