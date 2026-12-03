"use client";

import type { Progress } from "@/lib/keys/protocol";
import { ProgressBar, Spinner } from "./ui";

const ALGORITHM = { wots: "WOTS+", slhDsa: "SLH-DSA-128s", mlDsa65: "ML-DSA-65", falcon512: "Falcon-512" };

/** What the key worker is doing right now, in words. */
export function KeyProgress({ progress, idle = "Working…" }: { progress: Progress | null; idle?: string }) {
  let text = idle;
  let fraction: number | null = null;
  if (progress?.kind === "kdf") {
    text = "Stretching your passphrase (scrypt)…";
    fraction = progress.fraction;
  } else if (progress?.kind === "tree") {
    text = `Building one-time launch keys: ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}`;
    fraction = progress.done / progress.total;
  } else if (progress?.kind === "algorithm") {
    text = `Signing with ${ALGORITHM[progress.algorithm]}…`;
  }
  return (
    <div className="rounded-xl border border-line bg-ink px-4 py-3" role="status">
      <p className="flex items-center gap-2 text-sm"><Spinner className="text-gold" />{text}</p>
      {fraction !== null && <div className="mt-2"><ProgressBar value={fraction} label={text} /></div>}
    </div>
  );
}
