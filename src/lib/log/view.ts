import type { LogEntry } from "./types";

/** A log entry without its (large) signed body. Enough to walk and check the hash chain. */
export type EntrySummary = Omit<LogEntry, "body"> & { label: string | null; creator: string | null };

export function summarizeEntry(entry: LogEntry): EntrySummary {
  const { body, ...rest } = entry;
  let label: string | null = null;
  let creator: string | null = entry.wallet;
  if (entry.type === "launch.attest") {
    const { payload } = (body as LogEntry<"launch.attest">["body"]).attestation;
    label = `${payload.name} (${payload.ticker})`;
    creator = payload.creator;
  } else if (entry.type === "creator.update") {
    label = (body as LogEntry<"creator.update">["body"]).update.body.title;
  } else if (entry.type === "identity.revoke") {
    label = (body as LogEntry<"identity.revoke">["body"]).revocation.body.reason || null;
  }
  return { ...rest, label, creator };
}
