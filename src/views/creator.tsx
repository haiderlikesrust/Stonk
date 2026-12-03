"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { ago, count, dateTime, explorerAccount, short, usd } from "@/lib/client/format";
import type { SealSummary } from "@/lib/log/service";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fingerprint } from "@/lib/pq/keys";
import { SealBadge, SealMark } from "@/components/seal";
import { TokenImage, WatchButton } from "@/components/token";
import { Card, Chip, Empty, LinkButton, LoadError, Mono, Notice, Section, Skeleton, Stat, Table } from "@/components/ui";

type Row = {
  mint: string; name: string; symbol: string; mode: string; quote?: { symbol: string }; createdAt: string;
  status: string | null; marketCapUsd: number | null; imageUrl: string | null;
};
type Profile = {
  wallet: string;
  identities: { identityKey: string; status: "active" | "revoked"; epoch: number; linkedAt: string; linkedSeq: number; revokedAt: string | null; revokeReason: string | null }[];
  seals: Record<string, SealSummary>;
  sealedCount: number;
  history: { total: number; launches: Row[]; graduation: { checked: number; graduated: number; rate: number | null } } | null;
};

const STATUS: Record<string, string> = { new: "On curve", aboutToGraduate: "About to graduate", graduated: "Graduated" };

export function CreatorView() {
  const { wallet } = useParams<{ wallet: string }>();
  const valid = isSolanaAddress(wallet);
  const { data, error, isLoading, mutate } = useSWR<Profile>(valid ? `/api/v1/creators/${wallet}` : null);
  if (!valid) return <Empty title="This is not a wallet address" action={<LinkButton href="/">Back to discover</LinkButton>} />;
  if (error && !data) return <LoadError error={error} retry={() => mutate()} what="this creator" />;
  if (isLoading || !data) return <div className="space-y-6"><Skeleton className="h-36 w-full rounded-2xl" /><Skeleton className="h-72 w-full rounded-2xl" /></div>;

  const active = data.identities.find((identity) => identity.status === "active");
  const { history } = data;
  const rate = history?.graduation.rate;
  const sealedOnly = Object.values(data.seals).filter((seal) => !history?.launches.some((launch) => launch.mint === seal.mint));

  return (
    <div className="space-y-6">
      <Card className="p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <SealMark size={56} tone={active ? "mint" : "muted"} />
            <div className="min-w-0">
              <h1 className="text-2xl font-bold sm:text-3xl">Creator <span className="font-mono text-xl text-muted">{short(wallet, 6, 6)}</span></h1>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-muted">
                <Mono value={wallet} lead={8} tail={8} />
                <a href={explorerAccount(wallet)} target="_blank" rel="noopener noreferrer" className="hover:text-gold">Explorer</a>
              </div>
            </div>
          </div>
          <WatchButton kind="creator" id={wallet} label />
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-5 border-t border-line pt-5 sm:grid-cols-4">
          <Stat label="Launches on Sigil" value={history ? count(history.total) : "–"} />
          <Stat label="Sealed launches" value={count(data.sealedCount)} tone="mint" />
          <Stat
            label="Graduation rate"
            value={rate === null || rate === undefined ? "–" : `${Math.round(rate * 100)}%`}
            hint={history && history.graduation.checked > 0 ? `${history.graduation.graduated} of ${history.graduation.checked} launches on Sigil` : "No launches to measure"}
          />
          <Stat label="Post-quantum identity" value={active ? "Linked" : data.identities.length ? "Revoked" : "None"} tone={active ? "mint" : undefined} />
        </dl>
      </Card>

      <Section title="Post-quantum identity" hint="The SLH-DSA-128s key this wallet linked itself to. Seals for this wallet's coins must come from it.">
        {data.identities.length === 0 ? (
          <p className="text-sm text-muted">This wallet has not linked a Sigil identity. Its coins cannot be sealed until it does.</p>
        ) : (
          <ul className="space-y-3">
            {data.identities.map((identity) => (
              <li key={identity.identityKey} className="rounded-2xl border border-line bg-ink p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="font-mono text-gold">{fingerprint(identity.identityKey)}</span>
                  {identity.status === "active" ? <Chip tone="mint">Active</Chip> : <Chip tone="warn">Revoked {ago(identity.revokedAt)}</Chip>}
                </div>
                <div className="mt-2"><Mono value={identity.identityKey} lead={16} tail={16} /></div>
                <p className="mt-2 text-xs text-muted">
                  Linked {dateTime(identity.linkedAt)} · <Link href={`/log?entry=${identity.linkedSeq}`} className="hover:text-gold">log entry #{identity.linkedSeq}</Link> · launch key epoch {identity.epoch}
                  {identity.revokeReason ? ` · reason: ${identity.revokeReason}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Launch history" hint={history && history.total > history.launches.length ? `Showing the newest ${history.launches.length} of ${count(history.total)}.` : undefined}>
        {!history ? (
          <Notice tone="neutral">The launch history could not be loaded right now. Seals below come from Sigil&apos;s log.</Notice>
        ) : history.launches.length === 0 ? (
          <Empty title="No launches on Sigil yet">This wallet has not launched a coin through Sigil.</Empty>
        ) : (
          <Table head={["Coin", "Seal", "Status", "Market cap", "Mode", "Launched"]}>
            {history.launches.map((launch) => (
              <tr key={launch.mint}>
                <td>
                  <Link href={`/token/${launch.mint}`} className="flex items-center gap-3 hover:text-gold">
                    <TokenImage src={launch.imageUrl} symbol={launch.symbol} size={32} />
                    <span className="min-w-0"><span className="block max-w-44 truncate font-medium">{launch.name}</span><span className="font-mono text-xs text-muted">${launch.symbol}{launch.quote ? ` · ${launch.quote.symbol}` : ""}</span></span>
                  </Link>
                </td>
                <td><SealBadge state={data.seals[launch.mint]?.state ?? "unsealed"} mint={launch.mint} /></td>
                <td className={launch.status === "graduated" ? "text-mint" : "text-muted"}>{launch.status ? STATUS[launch.status] ?? launch.status : "–"}</td>
                <td>{usd(launch.marketCapUsd)}</td>
                <td className="text-muted">{launch.mode === "reward" ? "Holder Rewards" : launch.mode === "community" ? "Community" : "Standard"}</td>
                <td className="whitespace-nowrap text-muted">{ago(launch.createdAt)}</td>
              </tr>
            ))}
          </Table>
        )}
        {sealedOnly.length > 0 && (
          <div className="mt-5 border-t border-line pt-4">
            <p className="mb-2 text-sm font-medium">Seals not in the launch list above</p>
            <ul className="flex flex-wrap gap-2">
              {sealedOnly.map((seal) => (
                <li key={seal.mint}><Link href={`/token/${seal.mint}`} className="inline-flex items-center gap-2 rounded-xl border border-line px-3 py-1.5 text-sm hover:border-gold/60">{seal.name} <SealBadge state={seal.state} /></Link></li>
              ))}
            </ul>
          </div>
        )}
      </Section>
    </div>
  );
}
