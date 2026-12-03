"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { post } from "@/lib/client/api";
import { ago, bps, pct, usd } from "@/lib/client/format";
import { toggleCoin, toggleCreator, useWatch } from "@/lib/client/watch";
import type { CopycatFlag, SealSummary } from "@/lib/log/service";
import { assetUrl, type Token } from "@/lib/stonkfun/types";
import { SealBadge } from "./seal";
import { Chip, cx, ProgressBar, Skeleton } from "./ui";

export type SealLookup = { seals: Record<string, SealSummary>; copycats: Record<string, CopycatFlag | null> };
type SealInput = { mint: string; name?: string; symbol?: string; createdAt?: string; imageUrl?: string | null };

/** Seal state and copycat flags for the coins on screen, in one request. */
export function useSeals(tokens: SealInput[] | undefined) {
  const list = (tokens ?? []).slice(0, 100);
  const key = list.length ? ["seals", list.map((token) => token.mint).join(",")] : null;
  return useSWR<SealLookup>(
    key,
    () => post<SealLookup>("/api/v1/seals", {
      tokens: list.map((token) => ({
        mint: token.mint, name: token.name ?? "", symbol: token.symbol ?? "",
        createdAt: token.createdAt, imageUrl: assetUrl(token.imageUrl) ?? undefined,
      })),
    }),
    { refreshInterval: 30_000 },
  );
}

const HUES = [38, 152, 200, 262, 330, 12];

export function TokenImage({ src, symbol, size = 48, className }: { src?: string | null; symbol: string; size?: number; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = assetUrl(src);
  const style = { width: size, height: size };
  if (!url || failed === url) {
    const hue = HUES[(symbol.charCodeAt(0) || 0) % HUES.length];
    return (
      <span aria-hidden style={{ ...style, background: `hsl(${hue} 55% 22%)`, color: `hsl(${hue} 85% 78%)`, fontSize: size * 0.36 }} className={cx("inline-flex shrink-0 items-center justify-center rounded-xl font-display font-bold", className)}>
        {(symbol || "?").slice(0, 2).toUpperCase()}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" style={style} onError={() => setFailed(url)} className={cx("shrink-0 rounded-xl bg-raised object-cover", className)} />
  );
}

export function ModeChips({ token }: { token: Pick<Token, "mode" | "transferFee" | "communityMode" | "flywheel" | "feeModel"> }) {
  const reward = token.mode === "reward" || token.feeModel === "holder-rewards";
  return (
    <>
      {reward ? (
        <Chip tone="gold" title="Holders are paid from a transfer tax on every trade">Holder Rewards{token.transferFee ? ` ${bps(token.transferFee.bps)}` : ""}</Chip>
      ) : (
        <Chip title="No transfer tax">Standard</Chip>
      )}
      {token.communityMode && <Chip tone="gold" title="A share of quote-side payouts goes to the quote token's community">Community {bps(token.communityMode.shareBps)}</Chip>}
      {token.flywheel?.active && <Chip tone="mint" title="The buyback flywheel is active for this coin">Flywheel on</Chip>}
    </>
  );
}

const REASON: Record<string, string> = { name: "name", ticker: "ticker", image: "image" };

export function CopycatChip({ flag }: { flag: CopycatFlag | null | undefined }) {
  if (!flag) return null;
  const what = flag.reasons.map((reason) => REASON[reason]).join(", ");
  return (
    <Link href={`/token/${flag.original.mint}`} onClick={(event) => event.stopPropagation()} className="inline-flex">
      <Chip tone="warn" title={`Reuses the ${what} of the sealed coin ${flag.original.name} (${flag.original.ticker}) without a valid seal.`}>
        Possible copycat: same {what}
      </Chip>
    </Link>
  );
}

export function WatchButton({ kind, id, label }: { kind: "coin" | "creator"; id: string; label?: boolean }) {
  const watch = useWatch();
  const on = kind === "coin" ? watch.coins.includes(id) : watch.creators.includes(id);
  const text = on ? "Watching" : kind === "coin" ? "Watch" : "Watch creator";
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label ? undefined : `${on ? "Stop watching" : "Watch"} this ${kind}`}
      title={on ? "Stop watching" : "Add to your watchlist"}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (kind === "coin") toggleCoin(id);
        else toggleCreator(id);
      }}
      className={cx("inline-flex items-center gap-1.5 rounded-lg transition", label ? "h-9 border border-line bg-raised px-3 text-sm hover:border-gold/60" : "p-1.5 hover:bg-raised", on ? "text-gold" : "text-muted hover:text-text")}
    >
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden><path d="m10 2.5 2.3 4.7 5.2.8-3.75 3.65.9 5.15L10 14.35 5.35 16.8l.9-5.15L2.5 8l5.2-.8Z" /></svg>
      {label && text}
    </button>
  );
}

export function Graduation({ token }: { token: Pick<Token, "status" | "graduationProgress"> }) {
  if (token.status === "graduated") return <p className="text-xs font-medium text-mint">Graduated</p>;
  const progress = token.graduationProgress ?? 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs text-muted">
        <span>{token.status === "aboutToGraduate" ? "About to graduate" : "To graduation"}</span>
        <span>{Math.round(Math.min(1, progress) * 100)}%</span>
      </div>
      <ProgressBar value={progress} label="Progress to graduation" />
    </div>
  );
}

const PIN_LABEL = {
  sigil: { text: "Pinned · Sigil token", title: "Sigil's own platform token." },
  stonk: { text: "Pinned · StonkFun token", title: "StonkFun's platform token. It was not launched on Sigil, so it has no seal." },
} as const;

/**
 * `pinned` marks a platform token shown above the list. `sealable` is false for
 * one that was not launched on Sigil: a seal cannot apply, so it shows no badge.
 */
export function TokenCard({ token, lookup, pinned, sealable = true }: { token: Token; lookup?: SealLookup | undefined; pinned?: keyof typeof PIN_LABEL; sealable?: boolean }) {
  const seal = lookup?.seals[token.mint];
  const change = token.market.priceChange24h;
  return (
    <Link href={`/token/${token.mint}`} className={cx("group flex flex-col gap-4 rounded-2xl border bg-card p-4 transition hover:-translate-y-0.5 hover:border-gold/50", pinned ? "border-gold/40" : "border-line")}>
      <div className="flex items-start gap-3">
        <TokenImage src={token.imageUrl} symbol={token.symbol} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display font-semibold group-hover:text-gold">{token.name}</p>
          <p className="truncate text-xs text-muted">
            <span className="font-mono">${token.symbol}</span> · vs {token.quote.symbol} · {ago(token.createdAt)}
          </p>
        </div>
        <WatchButton kind="coin" id={token.mint} />
      </div>
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div><dt className="text-xs text-muted">Market cap</dt><dd className="font-medium">{usd(token.market.marketCapUsd)}</dd></div>
        <div><dt className="text-xs text-muted">Volume 24h</dt><dd className="font-medium">{usd(token.market.volume24hUsd)}</dd></div>
        <div>
          <dt className="text-xs text-muted">24h</dt>
          <dd className={cx("font-medium", typeof change === "number" && change > 0 && "text-mint", typeof change === "number" && change < 0 && "text-warn")}>{pct(change)}</dd>
        </div>
      </dl>
      <Graduation token={token} />
      <div className="flex flex-wrap items-center gap-1.5">
        {pinned && <Chip tone="gold" title={PIN_LABEL[pinned].title}>{PIN_LABEL[pinned].text}</Chip>}
        {sealable && <SealBadge state={lookup ? seal?.state ?? "unsealed" : undefined} />}
        <ModeChips token={token} />
        {!pinned && <CopycatChip flag={lookup?.copycats[token.mint]} />}
      </div>
    </Link>
  );
}

export function TokenCardSkeleton() {
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-line bg-card p-4" aria-hidden>
      <div className="flex items-center gap-3">
        <Skeleton className="h-12 w-12 rounded-xl" />
        <div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/2" /></div>
      </div>
      <div className="grid grid-cols-3 gap-2"><Skeleton className="h-9" /><Skeleton className="h-9" /><Skeleton className="h-9" /></div>
      <Skeleton className="h-2 w-full" />
      <div className="flex gap-1.5"><Skeleton className="h-6 w-20 rounded-full" /><Skeleton className="h-6 w-24 rounded-full" /></div>
    </div>
  );
}
