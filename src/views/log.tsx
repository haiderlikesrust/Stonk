"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { api, errorText } from "@/lib/client/api";
import { downloadJson } from "@/lib/client/download";
import { ago, count, dateTime, short } from "@/lib/client/format";
import { verifyChain } from "@/lib/log/chain";
import type { LogEntry } from "@/lib/log/types";
import type { EntrySummary } from "@/lib/log/view";
import { Button, Card, Chip, Empty, LoadError, Modal, Mono, Notice, PageHeader, ProgressBar, Section, SkeletonRows, Stat, Table } from "@/components/ui";

type Page = { entries: EntrySummary[]; head: { seq: number; entryHash: string; createdAt: string } | null };
const TYPE: Record<string, { label: string; tone: "mint" | "gold" | "warn" | "neutral" }> = {
  "identity.link": { label: "Identity linked", tone: "neutral" },
  "identity.rotate": { label: "Keys rotated", tone: "gold" },
  "identity.revoke": { label: "Identity revoked", tone: "warn" },
  "launch.attest": { label: "Launch sealed", tone: "mint" },
  "creator.update": { label: "Creator update", tone: "neutral" },
};
const PAGE = 30;

function EntryModal({ seq, onClose }: { seq: number; onClose: () => void }) {
  const { data, error } = useSWR<{ entry: LogEntry }>(`/api/v1/log/${seq}`);
  return (
    <Modal open onClose={onClose} title={`Log entry #${seq}`} wide>
      {error ? <LoadError error={error} what="this entry" /> : !data ? <SkeletonRows rows={4} /> : (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2"><Chip tone={TYPE[data.entry.type]?.tone}>{TYPE[data.entry.type]?.label ?? data.entry.type}</Chip><span className="text-muted">{dateTime(data.entry.createdAt)}</span></div>
          <dl className="divide-y divide-line/70">
            <div className="py-2"><dt className="text-xs text-muted">Entry hash</dt><dd><Mono value={data.entry.entryHash} full /></dd></div>
            <div className="py-2"><dt className="text-xs text-muted">Previous entry hash</dt><dd><Mono value={data.entry.prevHash} full /></dd></div>
            <div className="py-2"><dt className="text-xs text-muted">Body hash (SHA-256 of the canonical JSON below)</dt><dd><Mono value={data.entry.bodyHash} full /></dd></div>
            <div className="py-2"><dt className="text-xs text-muted">Identity</dt><dd><Mono value={data.entry.identityKey} full /></dd></div>
          </dl>
          <pre className="scroll-x max-h-64 overflow-y-auto rounded-xl border border-line bg-ink p-3 font-mono text-[11px] leading-relaxed text-text/80">{JSON.stringify(data.entry.body, null, 2)}</pre>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => downloadJson(`sigil-log-${seq}.json`, data.entry)}>Download entry</Button>
            {data.entry.mint && <Link href={`/verify?mint=${data.entry.mint}`} className="inline-flex h-9 items-center rounded-xl border border-line bg-raised px-3 text-sm hover:border-gold/60">Verify this seal</Link>}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Downloads the whole log and recomputes every hash in this browser. */
function ChainAudit({ head }: { head: Page["head"] }) {
  const [state, setState] = useState<{ running: boolean; checked: number; result: null | { ok: boolean; text: string } }>({ running: false, checked: 0, result: null });
  const run = async () => {
    if (!head) return;
    setState({ running: true, checked: 0, result: null });
    let after = 0;
    let anchor: string | undefined;
    let checked = 0;
    try {
      while (after < head.seq) {
        const { entries } = await api<{ entries: LogEntry[] }>(`/api/v1/log?include=body&order=asc&after=${after}&limit=20`);
        if (entries.length === 0) break;
        if (entries[0].seq !== after + 1) throw new Error(`Entry ${after + 1} is missing from the log.`);
        const verdict = verifyChain(entries, anchor);
        if (!verdict.ok) throw new Error(verdict.problem);
        checked += entries.length;
        after = entries[entries.length - 1].seq;
        anchor = entries[entries.length - 1].entryHash;
        setState({ running: true, checked, result: null });
      }
      setState({ running: false, checked, result: { ok: true, text: `All ${count(checked)} entries hash correctly and each one links to the entry before it. Head: ${anchor?.slice(0, 16)}…` } });
    } catch (problem) {
      setState({ running: false, checked, result: { ok: false, text: errorText(problem) } });
    }
  };
  return (
    <Section title="Audit the chain yourself" hint="Each entry's hash covers the hash of the entry before it, so nothing can be removed or rewritten without changing every later hash. This button downloads the log and recomputes all of it here.">
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="secondary" busy={state.running} disabled={!head} onClick={run}>Verify the whole log in this browser</Button>
        {state.running && head && <div className="w-48"><ProgressBar value={state.checked / head.seq} label="Entries verified" /></div>}
      </div>
      {state.result && <div className="mt-4"><Notice tone={state.result.ok ? "mint" : "warn"} title={state.result.ok ? "Chain intact" : "Chain broken"}>{state.result.text}</Notice></div>}
    </Section>
  );
}

export function LogView() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const open = Number(params.get("entry")) || null;
  const [before, setBefore] = useState<number[]>([]);
  const cursor = before[before.length - 1];
  const { data, error, isLoading, mutate } = useSWR<Page>(`/api/v1/log?limit=${PAGE}${cursor ? `&before=${cursor}` : ""}`, { refreshInterval: cursor ? 0 : 30_000 });
  const { data: head } = useSWR<{ counts: { entries: number; identities: number; seals: number } }>("/api/v1/log/head", { refreshInterval: 30_000 });
  const [live, setLive] = useState(false);

  // New entries arrive over server-sent events while the first page is open.
  useEffect(() => {
    if (cursor) return;
    const source = new EventSource("/api/v1/stream");
    source.onopen = () => setLive(true);
    source.onerror = () => setLive(false);
    source.addEventListener("entry", () => mutate());
    return () => { source.close(); setLive(false); };
  }, [cursor, mutate]);

  const show = (seq: number | null) => router.replace(seq ? `${pathname}?entry=${seq}` : pathname, { scroll: false });
  const entries = data?.entries ?? [];
  const last = entries[entries.length - 1];

  return (
    <>
      <PageHeader title="Transparency log" lead="Every identity link, key rotation, revocation, seal and creator update, in order. Append-only: each entry carries the hash of the one before it.">
        <Chip tone={live ? "mint" : "neutral"}><span className={live ? "h-1.5 w-1.5 animate-pulse rounded-full bg-mint" : "h-1.5 w-1.5 rounded-full bg-muted"} />{live ? "Live" : "Not live"}</Chip>
      </PageHeader>
      <div className="space-y-6">
        <Card className="p-5">
          <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
            <Stat label="Entries" value={count(head?.counts.entries)} />
            <Stat label="Identities" value={count(head?.counts.identities)} />
            <Stat label="Seals" value={count(head?.counts.seals)} tone="mint" />
            <Stat label="Head hash" value={data?.head ? <Mono value={data.head.entryHash} lead={8} tail={6} /> : "–"} hint="Save it: any later log must still contain it." />
          </dl>
        </Card>
        <Section title="Entries">
          {error && !data ? <LoadError error={error} retry={() => mutate()} what="the log" /> : isLoading && !data ? <SkeletonRows rows={8} /> : entries.length === 0 ? (
            <Empty title="The log is empty">The first entry appears when someone links a wallet to a Sigil identity.</Empty>
          ) : (
            <>
              <Table head={["#", "Event", "Subject", "Identity", "Entry hash", "When"]}>
                {entries.map((entry) => (
                  <tr key={entry.seq} className="cursor-pointer hover:bg-raised/40" onClick={() => show(entry.seq)}>
                    <td className="font-mono text-muted">{entry.seq}</td>
                    <td><Chip tone={TYPE[entry.type]?.tone}>{TYPE[entry.type]?.label ?? entry.type}</Chip></td>
                    <td className="max-w-56 truncate">
                      {entry.mint ? <Link href={`/token/${entry.mint}`} onClick={(event) => event.stopPropagation()} className="hover:text-gold">{entry.label ?? short(entry.mint)}</Link> : entry.creator ? <Link href={`/creator/${entry.creator}`} onClick={(event) => event.stopPropagation()} className="font-mono text-xs hover:text-gold">{short(entry.creator)}</Link> : <span className="text-muted">{entry.label ?? "–"}</span>}
                    </td>
                    <td className="font-mono text-xs text-muted">{entry.identityKey.slice(0, 8)}…</td>
                    <td className="font-mono text-xs text-muted">{entry.entryHash.slice(0, 12)}…</td>
                    <td className="whitespace-nowrap text-muted">{ago(entry.createdAt)}</td>
                  </tr>
                ))}
              </Table>
              <div className="mt-4 flex justify-end gap-2">
                <Button variant="secondary" size="sm" disabled={before.length === 0} onClick={() => setBefore((list) => list.slice(0, -1))}>Newer</Button>
                <Button variant="secondary" size="sm" disabled={!last || last.seq <= 1} onClick={() => last && setBefore((list) => [...list, last.seq])}>Older</Button>
              </div>
            </>
          )}
        </Section>
        <ChainAudit head={data?.head ?? null} />
      </div>
      {open && <EntryModal seq={open} onClose={() => show(null)} />}
    </>
  );
}
