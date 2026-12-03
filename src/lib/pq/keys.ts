import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { falcon512 } from "@noble/post-quantum/falcon.js";
import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { toHex, utf8 } from "./bytes";

export const MASTER_SEED_BYTES = 32;

const SALT = utf8("sigil/v1/master-seed");

function derive(seed: Uint8Array, info: string, length: number): Uint8Array {
  if (seed.length !== MASTER_SEED_BYTES) throw new Error("Master seed must be 32 bytes");
  return hkdf(sha256, seed, SALT, utf8(info), length);
}

/**
 * A new identity starts from 32 bytes of browser randomness. Nothing about it
 * comes from the wallet, so breaking the wallet's Ed25519 key reveals nothing
 * about this seed.
 */
export function generateMasterSeed(): Uint8Array {
  const seed = new Uint8Array(MASTER_SEED_BYTES);
  globalThis.crypto.getRandomValues(seed);
  return seed;
}

export type KeyPair = { publicKey: Uint8Array; secretKey: Uint8Array };

/** The SLH-DSA-128s master key. Stateless, so it has no signature limit. */
export function deriveIdentityKey(seed: Uint8Array): KeyPair {
  return slh_dsa_sha2_128s.keygen(derive(seed, "slh-dsa-sha2-128s/identity", 48));
}

export const identityKeyHex = (seed: Uint8Array): string =>
  toHex(deriveIdentityKey(seed).publicKey);

export type EpochKeys = {
  epoch: number;
  mlDsa: KeyPair;
  falcon: KeyPair;
  wotsSkSeed: Uint8Array;
  wotsPubSeed: Uint8Array;
};

/** Launch keys for one epoch. Rotating means moving to the next epoch. */
export function deriveEpochKeys(seed: Uint8Array, epoch: number): EpochKeys {
  if (!Number.isInteger(epoch) || epoch < 0 || epoch > 0xffff) {
    throw new Error("Epoch out of range");
  }
  const tag = `epoch/${epoch}`;
  return {
    epoch,
    mlDsa: ml_dsa65.keygen(derive(seed, `ml-dsa-65/${tag}`, 32)),
    falcon: falcon512.keygen(derive(seed, `falcon-512/${tag}`, 48)),
    wotsSkSeed: derive(seed, `wots/${tag}/secret-seed`, 32),
    wotsPubSeed: derive(seed, `wots/${tag}/public-seed`, 32),
  };
}

/** 24 words that encode the master seed. Encoding only: no key stretching. */
export const seedToPhrase = (seed: Uint8Array): string => entropyToMnemonic(seed, wordlist);

export function phraseToSeed(phrase: string): Uint8Array {
  const normalized = phrase.trim().toLowerCase().split(/\s+/).join(" ");
  if (normalized.split(" ").length !== 24) {
    throw new Error("A Sigil recovery phrase has exactly 24 words");
  }
  try {
    return mnemonicToEntropy(normalized, wordlist);
  } catch {
    throw new Error("That recovery phrase is not valid. Check the spelling and word order.");
  }
}

/** Short, human-checkable form of an identity key. */
export function fingerprint(identityKey: string): string {
  return `${identityKey.slice(0, 4)} ${identityKey.slice(4, 8)} ${identityKey.slice(8, 12)} ${identityKey.slice(12, 16)}`;
}
