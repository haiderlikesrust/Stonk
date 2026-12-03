import { sha256Hex, utf8 } from "@/lib/pq/bytes";
import { canonicalBytes } from "@/lib/pq/canonical";
import type { LogEntry } from "./types";

export const GENESIS_HASH = "0".repeat(64);

/** The hash that links one log entry to the one before it. Mirrored in SQL. */
export function computeEntryHash(entry: {
  seq: number;
  prevHash: string;
  type: string;
  bodyHash: string;
  createdAt: string;
}): string {
  return sha256Hex(
    utf8(
      `sigil-log-v1\n${entry.seq}\n${entry.prevHash}\n${entry.type}\n${entry.bodyHash}\n${entry.createdAt}`,
    ),
  );
}

export const computeBodyHash = (body: unknown): string => sha256Hex(canonicalBytes(body));

export type ChainCheck = { ok: boolean; checked: number; problem?: string };

/**
 * Re-derives every hash in a run of consecutive entries (ascending seq).
 * `anchor` is the entry hash expected just before the first entry, when known.
 */
export function verifyChain(entries: LogEntry[], anchor?: string): ChainCheck {
  let previous = anchor;
  let checked = 0;
  for (const entry of entries) {
    if (computeBodyHash(entry.body) !== entry.bodyHash) {
      return { ok: false, checked, problem: `Entry ${entry.seq}: the body does not match its hash` };
    }
    if (computeEntryHash(entry) !== entry.entryHash) {
      return { ok: false, checked, problem: `Entry ${entry.seq}: the entry hash is wrong` };
    }
    if (entry.seq === 1 && entry.prevHash !== GENESIS_HASH) {
      return { ok: false, checked, problem: "Entry 1 does not start from the genesis hash" };
    }
    if (previous !== undefined && entry.prevHash !== previous) {
      return { ok: false, checked, problem: `Entry ${entry.seq} does not link to entry ${entry.seq - 1}` };
    }
    previous = entry.entryHash;
    checked++;
  }
  return { ok: true, checked };
}
