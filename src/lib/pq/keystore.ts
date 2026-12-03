import { scryptAsync } from "@noble/hashes/scrypt.js";
import { fromB64, toB64, utf8 } from "./bytes";
import { identityKeyHex, MASTER_SEED_BYTES } from "./keys";
import type { Keystore } from "./types";

/** scrypt cost. N = 2^17 with r = 8 needs about 128 MB and around a second. */
export const SCRYPT_PARAMS = { N: 1 << 17, r: 8, p: 1, dkLen: 32 } as const;
export const MIN_PASSPHRASE_LENGTH = 10;

function assertPassphrase(passphrase: string) {
  if (typeof passphrase !== "string" || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`The passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`);
  }
}

async function aesKey(
  passphrase: string,
  salt: Uint8Array,
  params: { N: number; r: number; p: number },
  onProgress?: (fraction: number) => void,
) {
  const raw = await scryptAsync(utf8(passphrase.normalize("NFKC")), salt, {
    ...params,
    dkLen: 32,
    onProgress,
  });
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    raw as BufferSource,
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  raw.fill(0);
  return key;
}

export async function encryptSeed(
  seed: Uint8Array,
  passphrase: string,
  onProgress?: (fraction: number) => void,
): Promise<Keystore> {
  assertPassphrase(passphrase);
  if (seed.length !== MASTER_SEED_BYTES) throw new Error("Master seed must be 32 bytes");
  const identityKey = identityKeyHex(seed);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(passphrase, salt, SCRYPT_PARAMS, onProgress);
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8(identityKey) as BufferSource },
    key,
    seed as BufferSource,
  );
  return {
    v: 1,
    type: "sigil.keystore",
    identityKey,
    createdAt: new Date().toISOString(),
    kdf: { name: "scrypt", ...SCRYPT_PARAMS, salt: toB64(salt) },
    cipher: { name: "AES-256-GCM", iv: toB64(iv), ciphertext: toB64(new Uint8Array(ciphertext)) },
  };
}

export function parseKeystore(value: unknown): Keystore {
  const k = value as Keystore;
  const valid =
    k &&
    typeof k === "object" &&
    k.v === 1 &&
    k.type === "sigil.keystore" &&
    typeof k.identityKey === "string" &&
    /^[0-9a-f]{64}$/.test(k.identityKey) &&
    k.kdf?.name === "scrypt" &&
    Number.isInteger(k.kdf.N) &&
    k.kdf.N >= 1 << 14 &&
    k.kdf.N <= 1 << 20 &&
    (k.kdf.N & (k.kdf.N - 1)) === 0 &&
    k.kdf.r === 8 &&
    k.kdf.p === 1 &&
    typeof k.kdf.salt === "string" &&
    k.cipher?.name === "AES-256-GCM" &&
    typeof k.cipher.iv === "string" &&
    typeof k.cipher.ciphertext === "string";
  if (!valid) throw new Error("This is not a Sigil recovery file");
  return k;
}

export async function decryptSeed(
  keystore: Keystore,
  passphrase: string,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  const parsed = parseKeystore(keystore);
  const key = await aesKey(passphrase, fromB64(parsed.kdf.salt), parsed.kdf, onProgress);
  let seed: Uint8Array;
  try {
    const plain = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: fromB64(parsed.cipher.iv) as BufferSource,
        additionalData: utf8(parsed.identityKey) as BufferSource,
      },
      key,
      fromB64(parsed.cipher.ciphertext) as BufferSource,
    );
    seed = new Uint8Array(plain);
  } catch {
    throw new Error("Wrong passphrase");
  }
  if (seed.length !== MASTER_SEED_BYTES || identityKeyHex(seed) !== parsed.identityKey) {
    throw new Error("The recovery file does not match its identity key");
  }
  return seed;
}
