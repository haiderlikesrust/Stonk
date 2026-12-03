"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { api, sf } from "@/lib/client/api";
import { ago, short } from "@/lib/client/format";
import { clearAlerts, markAlertsRead, setAlert, toggleCreator, useWatch, type WatchState } from "@/lib/client/watch";
import type { TokenDetail } from "@/lib/stonkfun/types";
import { TokenCard, TokenCardSkeleton, useSeals } from "@/components/token";
import { Button, Empty, LinkButton, Notice, PageHeader, Section } from "@/components/ui";

const ALERTS: { name: keyof WatchState["alerts"]; title: string; body: string }[] = [
  { name: "creators", title: "Sealed launches by creators I watch", body: "The moment a watched creator's seal reaches the log." },
  { name: "graduations", title: "Watched coins graduating", body: "Checked every 90 seconds while Sigil is open." },
  { name: "sealed", title: "Every new sealed launch", body: "All seals from all creators, live." },
];

function Toggle({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-gold" : "bg-line"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-ink transition-all ${on ? "left-[1.4rem]" : "left-0.5"}`} />
    </button>
  );
}

function Coins({ mints }: { mints: string[] }) {
  // One cached read per coin; failures (a delisted mint) are simply left out.
  const { data, isLoading } = useSWR(mints.length ? ["watch-coins", mints.join(",")] : null, async () => {
    const results = await Promise.all(mints.slice(0, 30).map((mint) => api<TokenDetail>(sf("v1", `tokens/${mint}`)).then((detail) => detail.token).catch(() => null)));
    return results.filter((token) => token !== null);
  }, { refreshInterval: 30_000 });
  const { data: lookup } = useSeals(data ?? undefined);
  if (mints.length === 0) return <Empty title="No coins watched" action={<LinkButton href="/" variant="secondary">Find coins</LinkButton>}>Tap the star on any coin to keep it here.</Empty>;
  if (isLoading && !data) return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{mints.slice(0, 3).map((mint) => <TokenCardSkeleton key={mint} />)}</div>;
  return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{data?.map((token) => <TokenCard key={token.mint} token={token} lookup={lookup} />)}</div>;
}

export function WatchlistView() {
  const watch = useWatch();
  const [permission, setPermission] = useState<string>("default");
  useEffect(() => {
    queueMicrotask(() => setPermission(typeof Notification === "undefined" ? "unsupported" : Notification.permission));
    markAlertsRead();
  }, []);
  return (
    <>
      <PageHeader title="Watchlist and alerts" lead="Kept in this browser only. No account, nothing stored on a server." />
      <div className="space-y-6">
        <Section title="Coins"><Coins mints={watch.coins} /></Section>
        <Section title="Creators">
          {watch.creators.length === 0 ? <p className="text-sm text-muted">Watch a creator from their profile to hear about their next sealed launch.</p> : (
            <ul className="divide-y divide-line/70">
              {watch.creators.map((wallet) => (
                <li key={wallet} className="flex items-center justify-between gap-3 py-2.5">
                  <Link href={`/creator/${wallet}`} className="font-mono text-sm hover:text-gold">{short(wallet, 8, 8)}</Link>
                  <Button variant="ghost" size="sm" onClick={() => toggleCreator(wallet)}>Stop watching</Button>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Launch alerts" hint="Alerts arrive while Sigil is open in a tab.">
          <ul className="space-y-4">
            {ALERTS.map((alert) => (
              <li key={alert.name} className="flex items-start justify-between gap-4">
                <div><p className="text-sm font-medium">{alert.title}</p><p className="text-sm text-muted">{alert.body}</p></div>
                <Toggle on={watch.alerts[alert.name]} onChange={(on) => setAlert(alert.name, on)} label={alert.title} />
              </li>
            ))}
          </ul>
          <div className="mt-5 border-t border-line pt-4">
            {permission === "granted" ? <p className="text-sm text-mint">Browser notifications are on.</p>
              : permission === "denied" ? <Notice tone="neutral">Browser notifications are blocked for this site. Alerts still show inside Sigil; allow notifications in your browser&apos;s site settings to get them when the tab is in the background.</Notice>
              : permission === "unsupported" ? <p className="text-sm text-muted">This browser does not support notifications. Alerts show inside Sigil.</p>
              : <Button variant="secondary" onClick={() => Notification.requestPermission().then(setPermission)}>Also notify me when this tab is in the background</Button>}
          </div>
        </Section>
        <Section title="Recent alerts" action={watch.feed.length > 0 ? <Button variant="ghost" size="sm" onClick={clearAlerts}>Clear</Button> : undefined}>
          {watch.feed.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
            <ul className="divide-y divide-line/70">
              {watch.feed.map((alert) => (
                <li key={alert.id}><Link href={alert.href} className="flex items-center justify-between gap-3 py-2.5 hover:text-gold"><span className="min-w-0"><span className="block text-sm font-medium">{alert.title}</span><span className="block truncate text-sm text-muted">{alert.body}</span></span><span className="whitespace-nowrap text-xs text-muted">{ago(alert.at)}</span></Link></li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
