"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import useSWR from "swr";
import { ApiError, errorText, post, sf } from "@/lib/client/api";
import { downloadJson } from "@/lib/client/download";
import { ago, bps, count, dateTime, explorerAccount, explorerTx, num, pct, price, short, usd } from "@/lib/client/format";
import { proofFile, type LoggedAttestation } from "@/lib/client/proof";
import { decodeTransaction, encodeTransaction, requiredSigners } from "@/lib/client/solana";
import type { CopycatFlag, SealSummary } from "@/lib/log/service";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fingerprint } from "@/lib/pq/keys";
import type { SignedUpdate } from "@/lib/pq/types";
import { LIMITS } from "@/lib/pq/validate";
import { verifySignedUpdate } from "@/lib/pq/verify";
import { STONKFUN_SITE, type Airdrop, type Burns, type Fees, type PayoutPage, type RewardsPending, type RewardsSummary, type TokenDetail } from "@/lib/stonkfun/types";
import { useIdentity } from "@/components/identity";
import { SealBadge, sealMeaning } from "@/components/seal";
import { Graduation, ModeChips, TokenImage, WatchButton } from "@/components/token";
import { Button, Card, Chip, Empty, Field, Input, LinkButton, LoadError, Mono, Notice, Section, Skeleton, SkeletonRows, Stat, Table, Textarea } from "@/components/ui";
import { useWalletPicker } from "@/components/wallet";

type Update = { seq: number; entryHash: string; loggedAt: string; update: SignedUpdate };
type Report = { mint: string; seal: SealSummary; attestations: LoggedAttestation[]; updates: Update[]; copycat: CopycatFlag | null };

/** Renders an object of unknown shape as label/value rows (airdrop and backing details vary by launch). */
function KeyValues({ value }: { value: Record<string, unknown> }) {
  const rows = Object.entries(value).filter(([, entry]) => entry !== null && typeof entry !== "object");
  if (rows.length === 0) return null;
  const label = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (first) => first.toUpperCase());
  const show = (key: string, entry: unknown) =>
    typeof entry === "number" ? (/usd/i.test(key) ? usd(entry) : /bps/i.test(key) ? bps(entry) : num(entry))
    : typeof entry === "boolean" ? (entry ? "Yes" : "No")
    : typeof entry === "string" && isSolanaAddress(entry) ? <Mono value={entry} lead={6} tail={6} />
    : typeof entry === "string" && /^\d{4}-\d{2}-\d{2}T/.test(entry) ? dateTime(entry)
    : String(entry);
  return (
    <dl className="divide-y divide-line/70 text-sm">
      {rows.map(([key, entry]) => (
        <div key={key} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2"><dt className="text-muted">{label(key)}</dt><dd className="min-w-0 break-all">{show(key, entry)}</dd></div>
      ))}
    </dl>
  );
}

function TxLink({ signature }: { signature: string }) {
  return <a href={explorerTx(signature)} target="_blank" rel="noopener noreferrer" className="font-mono text-xs text-muted hover:text-gold">{short(signature, 6, 6)}</a>;
}

/* ---------- seal ---------- */

function SealPanel({ report, mint }: { report: Report | undefined; mint: string }) {
  if (!report) return <Section title="Seal"><SkeletonRows rows={3} /></Section>;
  const { seal } = report;
  const logged = report.attestations.find((entry) => entry.seq === seal.seq);
  return (
    <Section title="Seal" action={<SealBadge state={seal.state} size="lg" mint={mint} />}>
      <p className="text-sm text-muted">{sealMeaning(seal.state)}</p>
      {logged && seal.identityKey && (
        <>
          <dl className="mt-4 divide-y divide-line/70 text-sm">
            <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2"><dt className="text-muted">Signed by identity</dt><dd className="font-mono text-gold">{fingerprint(seal.identityKey)}</dd></div>
            <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2"><dt className="text-muted">Creator wallet in the seal</dt><dd><Link href={`/creator/${seal.creator}`} className="font-mono text-xs hover:text-gold">{short(seal.creator, 6, 6)}</Link></dd></div>
            <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2"><dt className="text-muted">Recorded</dt><dd>{dateTime(seal.sealedAt)} · <Link href={`/log?entry=${seal.seq}`} className="hover:text-gold">log entry #{seal.seq}</Link></dd></div>
            <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2"><dt className="text-muted">Algorithms</dt><dd>WOTS+, SLH-DSA-128s, ML-DSA-65, Falcon-512</dd></div>
            {logged.identityStatus === "revoked" && <div className="py-2 text-warn">This identity has since been revoked by its owner.</div>}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <LinkButton href={`/verify?mint=${mint}`} size="sm">Verify in your browser</LinkButton>
            <Button variant="secondary" size="sm" onClick={() => downloadJson(`sigil-proof-${mint}.json`, proofFile(logged))}>Download proof</Button>
            {logged.ipfsUrl && <LinkButton href={logged.ipfsUrl} external variant="secondary" size="sm">{logged.proofStore === "site" ? "Open proof" : "Proof on IPFS"}</LinkButton>}
          </div>
        </>
      )}
    </Section>
  );
}

/* ---------- signed updates ---------- */

function UpdateItem({ entry }: { entry: Update }) {
  const [verified, setVerified] = useState<boolean | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setVerified(verifySignedUpdate(entry.update)), 60);
    return () => clearTimeout(timer);
  }, [entry]);
  const { body } = entry.update;
  return (
    <li className="rounded-2xl border border-line bg-ink p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-display font-semibold">{body.title}</h3>
        {verified === null ? <Chip>Checking signature…</Chip> : verified ? <Chip tone="mint" title="SLH-DSA-128s and ML-DSA-65 signatures verified in your browser">Signature verified here</Chip> : <Chip tone="warn">Signature invalid</Chip>}
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-text/90">{body.text}</p>
      <p className="mt-3 text-xs text-muted">{dateTime(body.timestamp)} · <Link href={`/log?entry=${entry.seq}`} className="hover:text-gold">log entry #{entry.seq}</Link></p>
    </li>
  );
}

function Updates({ report, mint, refresh }: { report: Report | undefined; mint: string; refresh: () => void }) {
  const identity = useIdentity();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!report || report.seal.state === "unsealed" || report.seal.state === "mismatch") return null;
  const mine = identity.identityKey !== null && identity.identityKey === report.seal.identityKey;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const update = await identity.signUpdate(mint, title, text);
      await post("/api/log/update", { update });
      setTitle("");
      setText("");
      refresh();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Creator updates" hint="Announcements signed with the same post-quantum identity that sealed this coin. Each signature is checked in your browser.">
      {report.updates.length === 0 ? <p className="text-sm text-muted">No signed updates yet.</p> : <ul className="space-y-3">{report.updates.map((entry) => <UpdateItem key={entry.seq} entry={entry} />)}</ul>}
      {mine && (
        <div className="mt-5 border-t border-line pt-5">
          <p className="mb-3 text-sm font-medium">Post a signed update</p>
          {identity.status !== "unlocked" ? (
            <Notice tone="neutral" action={<LinkButton href="/identity" size="sm" variant="secondary">Unlock</LinkButton>}>Unlock your identity to sign an update for this coin.</Notice>
          ) : (
            <div className="space-y-3">
              <Field label="Title"><Input value={title} maxLength={LIMITS.updateTitle} onChange={(event) => setTitle(event.target.value)} /></Field>
              <Field label="Update" hint={`${text.length}/${LIMITS.updateText}. Public and permanent once logged.`}><Textarea value={text} maxLength={LIMITS.updateText} onChange={(event) => setText(event.target.value)} /></Field>
              {error && <Notice>{error}</Notice>}
              <Button busy={busy} disabled={!title.trim() || !text.trim()} onClick={submit}>Sign and post</Button>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

/* ---------- creator fees ---------- */

function FeesPanel({ mint, creator }: { mint: string; creator: string | null }) {
  const { data, error, isLoading, mutate } = useSWR<Fees>(sf("v1", `tokens/${mint}/fees`), { refreshInterval: 30_000 });
  const { publicKey, signTransaction } = useWallet();
  const picker = useWalletPicker();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "mint" | "warn"; text: ReactNode } | null>(null);
  const wallet = publicKey?.toBase58() ?? null;
  const owner = data?.creator ?? creator;

  const claim = async () => {
    if (!wallet || !signTransaction) return;
    setBusy(true);
    setMessage(null);
    try {
      const prepared = await post<{ transaction: string; intentId: string }>(sf("v1", `tokens/${mint}/fees/claim/prepare`), { creatorWallet: wallet });
      const transaction = decodeTransaction(prepared.transaction);
      if (requiredSigners(transaction).some((signer) => signer !== wallet)) throw new Error("The claim transaction asks for signatures other than yours. Not signing.");
      const signed = await signTransaction(transaction);
      const result = await post<{ signature: string; alreadySubmitted?: boolean }>(sf("v1", `tokens/${mint}/fees/claim/submit`), {
        creatorWallet: wallet, intentId: prepared.intentId, signedTransaction: encodeTransaction(signed),
      });
      setMessage({ tone: "mint", text: <>Claimed. Transaction <TxLink signature={result.signature} /></> });
      mutate();
    } catch (problem) {
      const text = problem instanceof ApiError && problem.status === 409 ? "Nothing is claimable right now." : errorText(problem);
      setMessage({ tone: "warn", text: /reject|denied|cancel/i.test(text) ? "You declined the claim in your wallet. Nothing was sent." : text });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Creator fees" hint="Trading fees owed to the creator. Only the creator's wallet can claim them, straight into its own token accounts.">
      {error && !data ? <LoadError error={error} retry={() => mutate()} what="creator fees" /> : isLoading || !data ? <SkeletonRows rows={2} /> : !data.claimable ? (
        <p className="text-sm text-muted">{data.reason ?? "Nothing is claimable on this launch."}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4">
            {data.claimable.base && <Stat label={`Claimable ${data.claimable.base.symbol}`} value={num(data.claimable.base.amountTokens)} />}
            {data.claimable.quote && <Stat label={`Claimable ${data.claimable.quote.symbol}`} value={num(data.claimable.quote.amountTokens)} />}
          </dl>
          {data.claimable.scope === "creator-quote-vault" && <p className="mt-3 text-xs text-muted">This balance is shared by all of this creator&apos;s launches against the same quote token. Claiming once sweeps all of it.</p>}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {!wallet ? <Button variant="secondary" onClick={picker.open}>Connect the creator wallet to claim</Button>
              : owner && wallet !== owner ? <p className="text-sm text-muted">Connected wallet {short(wallet)} is not the creator ({short(owner)}).</p>
              : <Button busy={busy} disabled={!signTransaction} onClick={claim}>Claim fees</Button>}
          </div>
          {data.reason && <p className="mt-3 text-xs text-muted">{data.reason}</p>}
        </>
      )}
      {message && <div className="mt-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
    </Section>
  );
}

/* ---------- holder rewards ---------- */

function RewardsPanel({ mint }: { mint: string }) {
  const { data: summary, error } = useSWR<RewardsSummary>(sf("v2", `tokens/${mint}/rewards`), { refreshInterval: 60_000 });
  const { data: pending } = useSWR<RewardsPending>(sf("v2", `tokens/${mint}/rewards/pending`), { refreshInterval: 30_000 });
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const { data: payouts, isLoading: payoutsLoading } = useSWR<PayoutPage>(sf("v2", `tokens/${mint}/rewards/payouts`, { limit: 10, cursor }));
  const symbol = summary?.quote?.symbol ?? "";
  return (
    <Section title="Holder rewards" hint="Paid to holders from this coin's transfer tax.">
      {error && !summary ? <LoadError error={error} what="holder rewards" /> : !summary ? <SkeletonRows rows={2} /> : !summary.rewards ? <p className="text-sm text-muted">No rewards have been distributed yet.</p> : (
        <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
          <Stat label="Distributed" value={`${num(summary.rewards.distributedTokens)} ${symbol}`} tone="mint" />
          <Stat label="Payouts" value={count(summary.rewards.payoutCount)} />
          <Stat label="Wallets paid" value={count(summary.rewards.walletsPaid)} />
          <Stat label="Last payout" value={ago(summary.rewards.lastPayoutAt)} />
        </dl>
      )}
      {pending?.pending && (
        <>
          <h3 className="mb-3 mt-6 text-sm font-semibold">Pending payouts</h3>
          <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
            <Stat label="Queued" value={num(pending.pending.queuedTokens)} hint={symbol} />
            <Stat label="In flight" value={num(pending.pending.inFlightTokens)} hint={symbol} />
            <Stat label="Not yet distributed" value={num(pending.pending.undistributedTokens)} hint={symbol} />
            <Stat label="Stranded" value={num(pending.pending.strandedTokens)} hint={symbol} tone={pending.pending.strandedTokens > 0 ? "warn" : undefined} />
          </dl>
        </>
      )}
      <h3 className="mb-2 mt-6 text-sm font-semibold">Paid payouts</h3>
      {payoutsLoading && !payouts ? <SkeletonRows rows={4} /> : !payouts || payouts.rows.length === 0 ? <p className="text-sm text-muted">No payouts recorded.</p> : (
        <>
          <Table head={["Holder", "Amount", "Value", "When", "Transaction"]}>
            {payouts.rows.map((row) => (
              <tr key={`${row.signature}-${row.holder}`}>
                <td><a href={explorerAccount(row.holder)} target="_blank" rel="noopener noreferrer" className="font-mono text-xs hover:text-gold">{short(row.holder)}</a></td>
                <td>{num(row.amountTokens)} {symbol}</td>
                <td>{usd(row.amountUsd)}</td>
                <td className="whitespace-nowrap text-muted">{ago(row.createdAt)}</td>
                <td><TxLink signature={row.signature} /></td>
              </tr>
            ))}
          </Table>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="secondary" size="sm" disabled={cursors.length === 0} onClick={() => setCursors((list) => list.slice(0, -1))}>Newer</Button>
            <Button variant="secondary" size="sm" disabled={!payouts.page?.nextCursor} onClick={() => payouts.page?.nextCursor && setCursors((list) => [...list, payouts.page.nextCursor as string])}>Older</Button>
          </div>
        </>
      )}
    </Section>
  );
}

/* ---------- burns, airdrop, backing ---------- */

function BurnsPanel({ mint }: { mint: string }) {
  const { data, error, isLoading } = useSWR<Burns>(sf("v1", `tokens/${mint}/burns`, { limit: 10 }), { refreshInterval: 60_000 });
  return (
    <Section title="Burns">
      {error && !data ? <LoadError error={error} what="burns" /> : isLoading || !data ? <SkeletonRows rows={3} /> : !data.totals || data.totals.burnCount === 0 ? <p className="text-sm text-muted">Nothing has been burned.</p> : (
        <>
          <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
            <Stat label="Burned" value={`${num(data.totals.amountTokens)} ${data.totals.symbol}`} tone="gold" />
            <Stat label="Value at burn" value={usd(data.totals.valueUsdAtBurn)} />
            <Stat label="Burns" value={count(data.totals.burnCount)} />
            <Stat label="Last burn" value={ago(data.totals.lastBurnAt)} />
          </dl>
          <Table className="mt-5" head={["Amount", "Value", "Source", "When", "Transaction"]}>
            {data.burns.map((burn) => (
              <tr key={burn.signature}>
                <td>{num(burn.amountTokens)} {burn.symbol}</td>
                <td>{usd(burn.valueUsdAtBurn)}</td>
                <td className="text-muted">{burn.source ?? "–"}</td>
                <td className="whitespace-nowrap text-muted">{ago(burn.burnedAt)}</td>
                <td><TxLink signature={burn.signature} /></td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Section>
  );
}

function AirdropPanel({ mint }: { mint: string }) {
  const { data, error, isLoading } = useSWR<Airdrop>(sf("v1", `tokens/${mint}/airdrop`));
  return (
    <Section title="Airdrop">
      {error && !data ? <LoadError error={error} what="the airdrop" /> : isLoading || !data ? <SkeletonRows rows={1} /> : data.airdrop ? <KeyValues value={data.airdrop} /> : <p className="text-sm text-muted">{data.message ?? "This token launched without an airdrop."}</p>}
    </Section>
  );
}

function BackingPanel({ mint }: { mint: string }) {
  const { data, error, isLoading } = useSWR<Record<string, unknown>>(sf("v1", `tokens/${mint}/backing`), { shouldRetryOnError: false });
  const notTracked = error instanceof ApiError && error.status >= 400 && error.status < 500;
  const nested = data ? Object.entries(data).filter(([, value]) => value && typeof value === "object" && !Array.isArray(value)) : [];
  return (
    <Section title="Backing">
      {notTracked ? <p className="text-sm text-muted">{error.message}</p>
        : error && !data ? <LoadError error={error} what="backing" />
        : isLoading || !data ? <SkeletonRows rows={1} />
        : (
          <div className="space-y-4">
            <KeyValues value={data} />
            {nested.map(([key, value]) => <div key={key}><p className="mb-1 text-xs uppercase tracking-wide text-muted">{key}</p><KeyValues value={value as Record<string, unknown>} /></div>)}
          </div>
        )}
    </Section>
  );
}

/* ---------- page ---------- */

function Socials({ mint, links }: { mint: string; links: TokenDetail["token"]["links"] }) {
  const { data } = useSWR<{ website?: string; twitter?: string; telegram?: string }>(sf("v2", `tokens/${mint}/socials`));
  const merged = { ...links, ...data };
  const safe = (url?: string) => (url && /^https:\/\//.test(url) ? url : null);
  const items = [["Website", safe(merged.website)], ["X", safe(merged.twitter)], ["Telegram", safe(merged.telegram)]].filter(([, url]) => url) as [string, string][];
  if (items.length === 0) return <span className="text-sm text-muted">No social links</span>;
  return (
    <>
      {items.map(([label, url]) => (
        <a key={label} href={url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex h-9 items-center rounded-xl border border-line bg-raised px-3 text-sm hover:border-gold/60">{label}</a>
      ))}
    </>
  );
}

export function TokenView() {
  const { mint } = useParams<{ mint: string }>();
  const valid = isSolanaAddress(mint);
  const ours = useSWR<{ launch: { mint: string } | null; pinned: "sigil" | "stonk" | null }>(valid ? `/api/v1/launches/${mint}` : null, { shouldRetryOnError: false });
  const { data, error, isLoading, mutate } = useSWR<TokenDetail>(valid && ours.data ? sf("v1", `tokens/${mint}`) : null, { refreshInterval: 15_000 });
  const { data: report, mutate: refreshReport } = useSWR<Report>(valid ? `/api/v1/attestations/${mint}` : null, { refreshInterval: 30_000 });

  if (!valid) return <Empty title="This is not a mint address" action={<LinkButton href="/">Back to discover</LinkButton>}>Check the link and try again.</Empty>;
  // Sigil only shows coins launched through Sigil.
  if (ours.error instanceof ApiError && ours.error.status === 404) {
    return (
      <Empty
        title="This coin was not launched on Sigil"
        action={<div className="flex flex-wrap justify-center gap-2"><LinkButton href={`/verify?mint=${mint}`}>Check it on Verify</LinkButton><LinkButton href="/" variant="secondary">Back to discover</LinkButton></div>}
      >
        <Mono value={mint} lead={8} tail={8} /><br />Sigil lists only coins launched here, so it has no page for this one and no seal for it.
        Verify will tell you whether it copies the name, ticker or image of a sealed coin.
      </Empty>
    );
  }
  if (ours.error && !ours.data) return <LoadError error={ours.error} retry={() => ours.mutate()} what="this coin" />;
  const missing = error instanceof ApiError && error.status === 404;
  if (missing) {
    return (
      <div className="space-y-6">
        <Empty title="StonkFun has not listed this coin yet" action={<LinkButton href="/" variant="secondary">Back to discover</LinkButton>}>
          <Mono value={mint} lead={8} tail={8} /><br />It was launched on Sigil moments ago. Market data can take a minute or two to appear, and this page refreshes on its own.
        </Empty>
        {report && report.seal.state !== "unsealed" && <SealPanel report={report} mint={mint} />}
      </div>
    );
  }
  if (error && !data) return <LoadError error={error} retry={() => mutate()} what="this coin" />;
  if (isLoading || !data) {
    return <div className="space-y-6"><Skeleton className="h-40 w-full rounded-2xl" /><Skeleton className="h-32 w-full rounded-2xl" /><Skeleton className="h-64 w-full rounded-2xl" /></div>;
  }

  const { token, launch } = data;
  const creator = launch?.creator ?? token.creator ?? null;
  const reward = token.mode === "reward" || token.feeModel === "holder-rewards";
  const change = token.market.priceChange24h;

  return (
    <div className="space-y-6">
      {ours.data?.pinned === "sigil" && <Notice tone="gold" title="Pinned: Sigil's platform token">This is Sigil&apos;s own token.{ours.data.launch ? "" : " It was not launched through this site, so it has no seal."}</Notice>}
      {ours.data?.pinned === "stonk" && <Notice tone="gold" title="Pinned: StonkFun's platform token">This coin was not launched on Sigil, so it has no seal. It is the one outside coin Sigil shows.</Notice>}
      <Card className="p-5 sm:p-7">
        <div className="flex flex-wrap items-start gap-5">
          <TokenImage src={token.imageUrl} symbol={token.symbol} size={84} className="rounded-2xl" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-bold">{token.name}</h1>
              <span className="font-mono text-lg text-muted">${token.symbol}</span>
              <SealBadge state={report?.seal.state} size="lg" mint={mint} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
              <Mono value={mint} lead={6} tail={6} />
              <span>vs {token.quote.symbol}{token.quote.categoryLabel ? ` · ${token.quote.categoryLabel}` : ""}</span>
              <span>Launched {ago(token.createdAt)}</span>
              {creator && <span>by <Link href={`/creator/${creator}`} className="font-mono text-xs text-text hover:text-gold">{short(creator)}</Link></span>}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <ModeChips token={token} />
              {token.launchpad && <Chip title="Launch venue">{token.launchpad}</Chip>}
              {token.quoteOnlyFees && <Chip title="Fees are taken in the quote token only">Quote-only fees</Chip>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <WatchButton kind="coin" id={mint} label />
            <LinkButton href={`${STONKFUN_SITE}/token/${mint}`} external size="sm">Trade on StonkFun</LinkButton>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4"><Socials mint={mint} links={token.links} /></div>
      </Card>

      {report?.copycat && (
        <Notice title="Possible copycat">
          This coin reuses the {report.copycat.reasons.join(", ")} of the sealed coin{" "}
          <Link href={`/token/${report.copycat.original.mint}`} className="text-gold underline-offset-2 hover:underline">{report.copycat.original.name} ({report.copycat.original.ticker})</Link>, launched by {short(report.copycat.original.creator)}, and has no valid seal of its own.
        </Notice>
      )}

      <Section title="Market">
        <dl className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Price" value={price(token.market.priceUsd)} hint={<span className={typeof change === "number" ? (change >= 0 ? "text-mint" : "text-warn") : undefined}>{pct(change)} 24h</span>} />
          <Stat label="Market cap" value={usd(token.market.marketCapUsd)} />
          <Stat label="Volume 24h" value={usd(token.market.volume24hUsd)} />
          <Stat label="Liquidity" value={usd(token.market.liquidityUsd)} />
          <Stat label="Fully diluted" value={usd(token.market.fdvUsd)} />
          <Stat label="Peak market cap" value={usd(token.market.peakMarketCapUsd)} />
        </dl>
        <div className="mt-6 border-t border-line pt-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium">Graduation</span>
            <span className="text-muted">
              {token.status === "graduated" ? `Graduated ${token.graduatedAt ? ago(token.graduatedAt) : ""}` : launch?.targetMarketCapUsd ? `Opened at ${usd(launch.startMarketCapUsd)}` : "On the bonding curve"}
            </span>
          </div>
          <Graduation token={token} />
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-5 border-t border-line pt-5 sm:grid-cols-4">
          <Stat label="Fee model" value={token.feeModel ?? token.mode} />
          <Stat label="Transfer tax" value={token.transferFee ? bps(token.transferFee.bps) : "None"} />
          <Stat label="Flywheel" value={token.flywheel ? (token.flywheel.active ? "Active" : "Inactive") : "Not enabled"} tone={token.flywheel?.active ? "mint" : undefined} />
          <Stat label="Community share" value={token.communityMode ? bps(token.communityMode.shareBps) : "None"} />
        </dl>
      </Section>

      <SealPanel report={report} mint={mint} />
      <Updates report={report} mint={mint} refresh={() => refreshReport()} />
      {reward ? <RewardsPanel mint={mint} /> : <FeesPanel mint={mint} creator={creator} />}
      <div className="grid gap-6 lg:grid-cols-2">
        <AirdropPanel mint={mint} />
        <BackingPanel mint={mint} />
      </div>
      <BurnsPanel mint={mint} />
    </div>
  );
}
