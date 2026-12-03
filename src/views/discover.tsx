"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { sf, query } from "@/lib/client/api";
import { ago, count, short, usd } from "@/lib/client/format";
import type { EntrySummary } from "@/lib/log/view";
import type { PairList, Token, TokenList } from "@/lib/stonkfun/types";
import { SealMark } from "@/components/seal";
import { TokenCard, TokenCardSkeleton, useSeals } from "@/components/token";
import { Button, Card, Empty, Input, LinkButton, LoadError, Segmented, Select, Skeleton, Stat } from "@/components/ui";

const SORTS = [
  { value: "marketCap", label: "Market cap" },
  { value: "newest", label: "Newest" },
  { value: "volume", label: "Volume" },
] as const;
const MODES = [
  { value: "", label: "All modes" },
  { value: "standard", label: "Standard" },
  { value: "reward", label: "Holder Rewards" },
  { value: "community", label: "Community" },
];
const STATUSES = [
  { value: "", label: "Any status" },
  { value: "new", label: "New" },
  { value: "aboutToGraduate", label: "About to graduate" },
  { value: "graduated", label: "Graduated" },
];
const PAGE_SIZE = 24;

type LaunchpadStats = { launchpad: { launches: number; sealed: number; marketCapUsd: number; volume24hUsd: number } };
type QuoteFacet = { mint: string; symbol: string; category: string | null; coins: number };
type LaunchList = TokenList & { quotes: QuoteFacet[]; pinned: { kind: "sigil" | "stonk"; token: Token; launchedHere: boolean }[] };

function Hero() {
  const { data } = useSWR<LaunchpadStats>("/api/v1/stats", { refreshInterval: 60_000 });
  const stats = data?.launchpad;
  return (
    <section className="relative overflow-hidden rounded-3xl border border-line bg-card px-6 py-10 sm:px-10 sm:py-14">
      <SealMark size={360} className="pointer-events-none absolute -right-20 -top-16 opacity-[0.09]" />
      <div className="relative max-w-2xl">
        <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-gold/40 bg-gold/10 px-3 py-1 text-xs font-medium text-gold">
          <SealMark size={14} /> Post-quantum launch proofs on Solana
        </p>
        <h1 className="text-4xl font-bold leading-[1.05] sm:text-6xl">Every launch, <span className="text-gold">sealed.</span></h1>
        <p className="mt-5 text-base text-muted sm:text-lg">
          Launch a coin through StonkFun and sign it with four post-quantum algorithms from two families of maths.
          Anyone can check, in their own browser, that a coin really came from the creator it claims.
        </p>
        <p className="mt-3 text-sm text-muted">
          Plainly: Sigil makes the <span className="text-text">launch proof</span> post-quantum. Not the token, not your wallet, not Solana.{" "}
          <Link href="/docs#honest" className="text-gold underline-offset-4 hover:underline">What that means</Link>
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <LinkButton href="/launch" size="lg">Launch a sealed coin</LinkButton>
          <LinkButton href="/verify" variant="secondary" size="lg">Verify a coin</LinkButton>
        </div>
      </div>
      <dl className="relative mt-10 grid grid-cols-2 gap-6 border-t border-line pt-6 sm:grid-cols-4">
        <Stat label="Coins launched on Sigil" value={stats ? count(stats.launches) : <Skeleton className="h-7 w-16" />} />
        <Stat label="Sealed" value={stats ? count(stats.sealed) : <Skeleton className="h-7 w-16" />} tone="mint" />
        <Stat label="Market cap" value={stats ? usd(stats.marketCapUsd) : <Skeleton className="h-7 w-20" />} />
        <Stat label="Volume 24h" value={stats ? usd(stats.volume24hUsd) : <Skeleton className="h-7 w-20" />} />
      </dl>
    </section>
  );
}

function RecentlySealed() {
  const { data } = useSWR<{ entries: EntrySummary[] }>("/api/v1/log?type=launch.attest&limit=8", { refreshInterval: 30_000 });
  if (!data || data.entries.length === 0) return null;
  return (
    <section aria-label="Recently sealed" className="mt-8">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Recently sealed</h2>
        <Link href="/log" className="text-sm text-muted hover:text-gold">Transparency log</Link>
      </div>
      <div className="scroll-x flex gap-3 pb-2">
        {data.entries.map((entry) => (
          <Link key={entry.seq} href={`/token/${entry.mint}`} className="min-w-56 rounded-2xl border border-mint/25 bg-card px-4 py-3 transition hover:border-mint/60">
            <p className="flex items-center gap-2 truncate font-medium"><SealMark size={16} tone="mint" />{entry.label}</p>
            <p className="mt-1 text-xs text-muted">by <span className="font-mono">{short(entry.creator)}</span> · {ago(entry.createdAt)} · #{entry.seq}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}

export function Discover() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const get = (name: string) => params.get(name) ?? "";
  const q = get("q");
  const sort = get("sort") || "marketCap";
  const mode = get("mode");
  const status = get("status");
  const category = get("category");
  const quoteMint = get("quote");
  const page = Math.max(1, Number(get("page")) || 1);

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    if (!("page" in changes)) next.delete("page");
    const search = next.toString();
    router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
  };

  // The search box is local so typing stays instant; the URL follows after a pause.
  const [draft, setDraft] = useState(q);
  useEffect(() => {
    if (draft.trim() === q) return;
    const timer = setTimeout(() => set({ q: draft.trim() }), 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const { data, error, isLoading, mutate } = useSWR<LaunchList>(
    `/api/v1/launches${query({ q, sort, mode, status, category, quoteMint, page, pageSize: PAGE_SIZE })}`,
    { refreshInterval: 20_000, keepPreviousData: true },
  );
  // Filter choices are the quote tokens coins on Sigil actually use; StonkFun's pair list only supplies the labels.
  const { data: pairList } = useSWR<PairList>(sf("v1", "pairs"), { dedupingInterval: 300_000 });
  const facets = data?.quotes;
  const categories = useMemo(() => {
    const labels = new Map((pairList?.pairs ?? []).map((pair) => [pair.category, pair.categoryLabel || pair.category]));
    const seen = new Map<string, { label: string; count: number }>();
    for (const quote of facets ?? []) {
      if (!quote.category) continue;
      const entry = seen.get(quote.category) ?? { label: labels.get(quote.category) ?? quote.category, count: 0 };
      entry.count += quote.coins;
      seen.set(quote.category, entry);
    }
    return [...seen.entries()].sort((x, y) => y[1].count - x[1].count);
  }, [facets, pairList]);
  const quotes = useMemo(
    () => (facets ?? []).filter((quote) => !category || quote.category === category).sort((x, y) => x.symbol.localeCompare(y.symbol)),
    [facets, category],
  );
  // Pins sit above the unfiltered first page; a pinned coin launched here is not repeated below them.
  const showPins = !(q || mode || status || category || quoteMint) && page === 1;
  const pinned = showPins ? data?.pinned ?? [] : [];
  const listed = (data?.tokens ?? []).filter((token) => !pinned.some((pin) => pin.token.mint === token.mint));
  const { data: lookup } = useSeals(data ? [...pinned.filter((pin) => pin.launchedHere).map((pin) => pin.token), ...data.tokens] : undefined);
  const filtered = !!(q || mode || status || category || quoteMint);
  const totalPages = data?.pagination.totalPages ?? 1;

  return (
    <>
      <Hero />
      <RecentlySealed />
      <section aria-label="Coins" className="mt-10">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-2xl font-bold">Discover</h2><p className="mt-1 text-sm text-muted">Coins launched through Sigil. The Sigil and StonkFun platform tokens are pinned on top.</p></div>
          <Segmented label="Sort by" value={sort} onChange={(value) => set({ sort: value === "marketCap" ? "" : value })} options={[...SORTS]} />
        </div>
        <Card className="mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr_1.2fr]">
          <Input type="search" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Search coins or creators" aria-label="Search coins" />
          <Select aria-label="Mode" value={mode} onChange={(event) => set({ mode: event.target.value })}>
            {MODES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
          <Select aria-label="Status" value={status} onChange={(event) => set({ status: event.target.value })}>
            {STATUSES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
          <Select aria-label="Quote category" value={category} onChange={(event) => set({ category: event.target.value, quote: "" })}>
            <option value="">All categories</option>
            {categories.map(([value, entry]) => <option key={value} value={value}>{entry.label} ({entry.count})</option>)}
          </Select>
          <Select aria-label="Quote token" value={quoteMint} onChange={(event) => set({ quote: event.target.value })}>
            <option value="">Any quote token</option>
            {quotes.map((quote) => <option key={quote.mint} value={quote.mint}>{quote.symbol} ({quote.coins})</option>)}
          </Select>
        </Card>

        {pinned.length > 0 && (
          <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {pinned.map((pin) => <TokenCard key={pin.token.mint} token={pin.token} lookup={lookup} pinned={pin.kind} sealable={pin.launchedHere} />)}
          </div>
        )}

        {error && !data ? (
          <LoadError error={error} retry={() => mutate()} what="coins" />
        ) : isLoading && !data ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 9 }, (_, index) => <TokenCardSkeleton key={index} />)}</div>
        ) : data && listed.length === 0 ? (
          <Empty title={filtered ? "No coins match these filters" : pinned.some((pin) => pin.launchedHere) ? "No other coins launched on Sigil yet" : "No coins launched on Sigil yet"} action={filtered ? <Button variant="secondary" onClick={() => { setDraft(""); router.replace(pathname, { scroll: false }); }}>Clear filters</Button> : <LinkButton href="/launch">Launch the first one</LinkButton>}>
            {filtered ? "Try a different search, or widen the mode, status or quote filters." : "Sigil lists only coins launched here. Yours can be the first."}
          </Empty>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {listed.map((token) => <TokenCard key={token.mint} token={token} lookup={lookup} />)}
            </div>
            <div className="mt-6 flex items-center justify-between gap-3 text-sm text-muted">
              <span>{count(data?.pagination.total)} {data?.pagination.total === 1 ? "coin" : "coins"} · page {page} of {count(totalPages)}</span>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => set({ page: page > 2 ? String(page - 1) : "" })}>Previous</Button>
                <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => set({ page: String(page + 1) })}>Next</Button>
              </div>
            </div>
          </>
        )}
      </section>
    </>
  );
}
