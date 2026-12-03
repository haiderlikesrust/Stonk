import { parseKeystore } from "@/lib/pq/keystore";
import type { Attestation, Keystore } from "@/lib/pq/types";

/**
 * What Sigil keeps in this browser. The keystore is the master seed encrypted
 * with the passphrase; everything else here is public data.
 */
const KEYSTORE = "sigil:keystore";
const PENDING = "sigil:pending-seals";
const leafKey = (identityKey: string, epoch: number) => `sigil:leaf:${identityKey}:${epoch}`;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error("This browser refused to store data (private mode or full storage). Sigil needs local storage to keep your encrypted key.");
  }
}

export function loadKeystore(): Keystore | null {
  const stored = read<unknown>(KEYSTORE);
  if (!stored) return null;
  try {
    return parseKeystore(stored);
  } catch {
    return null;
  }
}

export const saveKeystore = (keystore: Keystore) => write(KEYSTORE, keystore);

export function forgetKeystore() {
  try {
    localStorage.removeItem(KEYSTORE);
  } catch {}
}

/**
 * Hands out the next unused WOTS+ leaf and records it BEFORE anything is
 * signed, so a crash mid-signature can waste a leaf but never reuse one.
 * `serverNext` is what the public log says is next; the higher number wins.
 */
export function reserveLeaf(identityKey: string, epoch: number, serverNext: number): number {
  const local = read<number>(leafKey(identityKey, epoch)) ?? 0;
  const leaf = Math.max(Number.isInteger(local) ? local : 0, serverNext);
  write(leafKey(identityKey, epoch), leaf + 1);
  return leaf;
}

export function peekLeaf(identityKey: string, epoch: number, serverNext: number): number {
  const local = read<number>(leafKey(identityKey, epoch)) ?? 0;
  return Math.max(Number.isInteger(local) ? local : 0, serverNext);
}

/** A seal that is signed and whose launch was sent, but that the log has not accepted yet. */
export type PendingSeal = { attestation: Attestation; signature: string | null; savedAt: string };

export const loadPendingSeals = (): PendingSeal[] => read<PendingSeal[]>(PENDING) ?? [];

export function savePendingSeal(seal: PendingSeal) {
  const others = loadPendingSeals().filter((entry) => entry.attestation.payload.mint !== seal.attestation.payload.mint);
  write(PENDING, [...others, seal].slice(-20));
}

export function dropPendingSeal(mint: string) {
  write(PENDING, loadPendingSeals().filter((entry) => entry.attestation.payload.mint !== mint));
}
