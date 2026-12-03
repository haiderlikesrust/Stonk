import { base58, base64 } from "@scure/base";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";

const encoder = new TextEncoder();

export const utf8 = (text: string): Uint8Array => encoder.encode(text);

export const toHex = (bytes: Uint8Array): string => bytesToHex(bytes);

export function fromHex(text: string, expectedLength?: number): Uint8Array {
  if (typeof text !== "string" || !/^[0-9a-f]*$/.test(text) || text.length % 2 !== 0) {
    throw new Error("Expected lowercase hex");
  }
  const bytes = hexToBytes(text);
  if (expectedLength !== undefined && bytes.length !== expectedLength) {
    throw new Error(`Expected ${expectedLength} bytes, got ${bytes.length}`);
  }
  return bytes;
}

export const toB64 = (bytes: Uint8Array): string => base64.encode(bytes);

export function fromB64(text: string, expectedLength?: number): Uint8Array {
  if (typeof text !== "string") throw new Error("Expected base64 text");
  const bytes = base64.decode(text);
  if (expectedLength !== undefined && bytes.length !== expectedLength) {
    throw new Error(`Expected ${expectedLength} bytes, got ${bytes.length}`);
  }
  return bytes;
}

export const toB58 = (bytes: Uint8Array): string => base58.encode(bytes);
export const fromB58 = (text: string): Uint8Array => base58.decode(text);

export function concat(...parts: Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export const sha256Hex = (bytes: Uint8Array): string => toHex(sha256(bytes));

/** True for a base58 string that decodes to 32 bytes: a Solana address. */
export function isSolanaAddress(text: unknown): text is string {
  if (typeof text !== "string" || text.length < 32 || text.length > 44) return false;
  try {
    return fromB58(text).length === 32;
  } catch {
    return false;
  }
}
