"use client";

import Link from "next/link";
import { useId } from "react";
import type { SealState } from "@/lib/log/service";
import { cx } from "./ui";

const HEX = "M24 3 42.19 13.5v21L24 45 5.81 34.5v-21Z";
const CORE = "M24 15 31.79 19.5v9L24 33l-7.79-4.5v-9Z";

/** Three families of parallel lines, 60 degrees apart: a lattice, clipped to the hexagon. */
function latticeLines(): string {
  const lines: string[] = [];
  const spacing = 6.2;
  for (const degrees of [90, 30, 150]) {
    const angle = (degrees * Math.PI) / 180;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let k = -5; k <= 5; k += 1) {
      // A point on the line, offset from the centre along the normal.
      const px = 24 + -dy * k * spacing;
      const py = 24 + dx * k * spacing;
      lines.push(`M${(px - dx * 40).toFixed(2)} ${(py - dy * 40).toFixed(2)}L${(px + dx * 40).toFixed(2)} ${(py + dy * 40).toFixed(2)}`);
    }
  }
  return lines.join("");
}
const LATTICE = latticeLines();

/** The Sigil mark: a hexagonal seal with a lattice inside. */
export function SealMark({ size = 28, tone = "gold", className, title }: { size?: number; tone?: "gold" | "mint" | "warn" | "muted"; className?: string; title?: string }) {
  const id = useId();
  const color = { gold: "#F5B544", mint: "#3DDC97", warn: "#FF5C5C", muted: "#939DB5" }[tone];
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className={className} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <defs><clipPath id={id}><path d={HEX} /></clipPath></defs>
      <path d={HEX} fill={color} fillOpacity="0.12" />
      <path d={LATTICE} clipPath={`url(#${id})`} stroke={color} strokeOpacity="0.5" strokeWidth="0.9" fill="none" />
      <path d={HEX} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" />
      <path d={CORE} fill="#0B0F1A" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2.5", className)}>
      <SealMark size={30} />
      <span className="font-display text-xl font-bold tracking-tight">Sigil</span>
    </span>
  );
}

const LOOK: Record<SealState, { label: string; tone: "mint" | "gold" | "warn" | "muted"; classes: string; meaning: string }> = {
  sealed: {
    label: "Sealed", tone: "mint", classes: "border-mint/45 bg-mint/10 text-mint",
    meaning: "The creator signed this launch with four post-quantum algorithms, all four verify, and StonkFun names the same creator wallet.",
  },
  pending: {
    label: "Seal pending", tone: "gold", classes: "border-gold/45 bg-gold/10 text-gold",
    meaning: "A valid seal is in the log. Sigil is waiting for StonkFun to show who created this mint before confirming it.",
  },
  mismatch: {
    label: "Not the creator", tone: "warn", classes: "border-warn/45 bg-warn/10 text-warn",
    meaning: "Someone filed a seal for this mint, but StonkFun names a different creator wallet. Treat it as unsealed.",
  },
  unsealed: {
    label: "Unsealed", tone: "muted", classes: "border-line text-muted",
    meaning: "No post-quantum launch proof exists for this coin. That is true of most coins and says nothing else about it.",
  },
};

export const sealMeaning = (state: SealState) => LOOK[state].meaning;
export const sealLabel = (state: SealState) => LOOK[state].label;

export function SealBadge({ state, size = "sm", mint }: { state: SealState | undefined; size?: "sm" | "lg"; mint?: string }) {
  if (!state) return <span className="skeleton inline-block h-6 w-20 rounded-full" aria-hidden />;
  const look = LOOK[state];
  const body = (
    <span
      title={look.meaning}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full border font-medium",
        size === "lg" ? "px-3.5 py-1.5 text-sm" : "px-2 py-0.5 text-xs",
        look.classes,
      )}
    >
      <SealMark size={size === "lg" ? 20 : 14} tone={look.tone} />
      {look.label}
    </span>
  );
  return mint ? <Link href={`/verify?mint=${mint}`} className="inline-flex">{body}</Link> : body;
}

/** The stamp coming down when a launch has been signed. */
export function SealStamp({ label = "Sealed" }: { label?: string }) {
  return (
    <div className="relative mx-auto flex h-40 w-40 items-center justify-center" role="img" aria-label={label}>
      <span className="absolute h-28 w-28 animate-ring rounded-full border-2 border-gold/70" aria-hidden />
      <div className="animate-stamp flex h-32 w-32 flex-col items-center justify-center rounded-full border-[3px] border-gold bg-[radial-gradient(circle_at_35%_30%,#f9cf7a,#f5b544_45%,#b9791c)] text-ink shadow-[0_10px_40px_rgb(245_181_68_/_0.35),inset_0_-6px_14px_rgb(0_0_0_/_0.25)]">
        <svg width="46" height="46" viewBox="0 0 48 48" aria-hidden>
          <path d={HEX} fill="none" stroke="#0B0F1A" strokeWidth="2.6" strokeLinejoin="round" />
          <path d={CORE} fill="none" stroke="#0B0F1A" strokeWidth="2" strokeLinejoin="round" />
          <path d="M24 3v12M42.19 13.5 31.79 19.5M42.19 34.5 31.79 28.5M24 45V33M5.81 34.5l10.4-6M5.81 13.5l10.4 6" stroke="#0B0F1A" strokeWidth="1.4" />
        </svg>
        <span className="mt-1 font-display text-[0.7rem] font-bold uppercase tracking-[0.22em]">{label}</span>
      </div>
    </div>
  );
}
