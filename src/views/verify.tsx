"use client";

import { Buffer } from "buffer";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { api, ApiError, errorText, sf } from "@/lib/client/api";
import { downloadJson } from "@/lib/client/download";
import { dateTime, short } from "@/lib/client/format";
import { parseProof, proofFile, type LoggedAttestation, type ProofFile } from "@/lib/client/proof";
import { rpc } from "@/lib/client/solana";
import { computeBodyHash, computeEntryHash, GENESIS_HASH } from "@/lib/log/chain";
import type { CopycatFlag, SealSummary } from "@/lib/log/service";
import type { EntrySummary } from "@/lib/log/view";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fingerprint } from "@/lib/pq/keys";
import type { Attestation } from "@/lib/pq/types";
import { ATTESTATION_STEPS, runAttestationStep } from "@/lib/pq/verify";
import { LAUNCHLAB_PROGRAM_ID } from "@/lib/solana/constants";
import { poolAddress, readPool } from "@/lib/solana/pool";
import type { TokenDetail } from "@/lib/stonkfun/types";
import { SealBadge, SealMark, sealMeaning } from "@/components/seal";
import { Button, Card, Chip, cx, Details, Empty, Field, Input, LoadError, Mono, Notice, PageHeader, Segmented, SkeletonRows, Spinner, Textarea } from "@/components/ui";

type MintReport = { mint: string; seal: SealSummary; attestations: LoggedAttestation[]; copycat: CopycatFlag | null };
type Check = { id: string; title: string; family: string; what: string; state: "waiting" | "running" | "pass" | "fail" | "skip"; detail?: string; ms?: number };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const LOG_CHECKS = [
  { id: "log", title: "Recorded in the transparency log", family: "Log", what: "The entry's hashes are recomputed here and compared with the entry before it." },
  { id: "identity", title: "Identity has not been revoked", family: "Log", what: "The log holds no revocation signed by this identity's master key." },
  { id: "creator", title: "Solana names the same creator", family: "Chain", what: "The coin's launch pool, read from Solana, names the wallet in the signed payload as its creator." },
];

function initial(withLog: boolean): Check[] {
  return [...ATTESTATION_STEPS, ...(withLog ? LOG_CHECKS : [])].map((step) => ({ ...step, state: "waiting" as const }));
}

/** Runs every check for real, one after another, in this browser. */
function useVerifier(attestation: Attestation | null, logged: LoggedAttestation | null, proofLog: ProofFile["log"], nonce: number) {
  const [checks, setChecks] = useState<Check[]>([]);
  const [running, setRunning] = useState(false);
  const run = useRef(0);

  useEffect(() => {
    if (!attestation) return;
    const id = ++run.current;
    const alive = () => run.current === id;
    const logInfo = logged ? { seq: logged.seq, entryHash: logged.entryHash, prevHash: logged.prevHash, bodyHash: logged.bodyHash, createdAt: logged.loggedAt, ipfsCid: logged.ipfsCid } : proofLog;
    const patch = (checkId: string, changes: Partial<Check>) => alive() && setChecks((current) => current.map((check) => (check.id === checkId ? { ...check, ...changes } : check)));

    (async () => {
      setRunning(true);
      setChecks(initial(!!logInfo));
      await pause(250);
      let formatOk = true;
      for (const step of ATTESTATION_STEPS) {
        if (!alive()) return;
        if (!formatOk) { patch(step.id, { state: "skip", detail: "Not run: the proof is malformed." }); continue; }
        patch(step.id, { state: "running" });
        await pause(220); // Lets the row paint before the (blocking) signature check runs.
        const result = runAttestationStep(attestation, step.id);
        patch(step.id, { state: result.ok ? "pass" : "fail", detail: result.detail, ms: result.ms });
        if (step.id === "format" && !result.ok) formatOk = false;
      }
      if (logInfo && alive()) {
        // 1. The log entry: recompute both hashes, then check the link to the previous entry.
        patch("log", { state: "running" });
        try {
          const bodyHash = computeBodyHash({ attestation, ipfsCid: logInfo.ipfsCid });
          const entryHash = computeEntryHash({ seq: logInfo.seq, prevHash: logInfo.prevHash, type: "launch.attest", bodyHash, createdAt: logInfo.createdAt });
          if (bodyHash !== logInfo.bodyHash) throw new Error("The signed proof does not match the body hash in the log entry.");
          if (entryHash !== logInfo.entryHash) throw new Error("The entry hash does not match its contents.");
          const { entries } = await api<{ entries: EntrySummary[] }>(`/api/v1/log?order=asc&after=${Math.max(0, logInfo.seq - 2)}&limit=2`);
          const live = entries.find((entry) => entry.seq === logInfo.seq);
          const before = entries.find((entry) => entry.seq === logInfo.seq - 1);
          if (!live || live.entryHash !== entryHash) throw new Error("The public log does not hold this entry at this position.");
          const expectedPrev = logInfo.seq === 1 ? GENESIS_HASH : before?.entryHash;
          if (expectedPrev !== logInfo.prevHash) throw new Error("The entry does not link to the entry before it.");
          patch("log", { state: "pass", detail: `Entry #${logInfo.seq}, hash ${entryHash.slice(0, 16)}…, chained to #${logInfo.seq - 1 || "genesis"}` });
        } catch (problem) {
          patch("log", { state: "fail", detail: errorText(problem) });
        }
        // 2. Revocation.
        patch("identity", { state: "running" });
        try {
          const { identity } = await api<{ identity: { status: string; revokedAt: string | null } }>(`/api/v1/identities/${attestation.payload.identityKey}`);
          patch("identity", identity.status === "active" ? { state: "pass", detail: "Active" } : { state: "fail", detail: `Revoked on ${dateTime(identity.revokedAt)}. Seals from before that date were made while the key was valid.` });
        } catch (problem) {
          patch("identity", { state: "fail", detail: problem instanceof ApiError && problem.status === 404 ? "This identity is not in the log." : errorText(problem) });
        }
        // 3. Who launched it, read from the chain: the LaunchLab pool for this mint and quote token.
        patch("creator", { state: "running" });
        try {
          const { mint, creator: signer, quote } = attestation.payload;
          const account = await rpc<{ value: { owner: string; data: [string, string] } | null }>("getAccountInfo", [
            poolAddress(mint, quote.mint),
            { encoding: "base64", commitment: "confirmed" },
          ]);
          const pool = account.value?.owner === LAUNCHLAB_PROGRAM_ID ? readPool(Buffer.from(account.value.data[0], "base64")) : null;
          if (pool && pool.mint === mint) {
            patch("creator", pool.creator === signer
              ? { state: "pass", detail: `The launch pool on Solana names ${short(signer)} as creator` }
              : { state: "fail", detail: `Solana says ${short(pool.creator)} created this coin; the seal was signed for ${short(signer)}.` });
          } else {
            // No LaunchLab pool: a coin from StonkFun's paid path. Its record is the next best source.
            const { token, launch } = await api<TokenDetail>(sf("v1", `tokens/${mint}`));
            const creator = launch?.creator ?? token.creator;
            if (!creator) patch("creator", { state: "skip", detail: "StonkFun lists the coin but not its creator yet." });
            else if (creator !== signer) patch("creator", { state: "fail", detail: `StonkFun says ${short(creator)} created this coin; the seal was signed for ${short(signer)}.` });
            else patch("creator", { state: "pass", detail: `StonkFun names ${short(creator)} as creator` });
          }
        } catch (problem) {
          patch("creator", problem instanceof ApiError && problem.status === 404
            ? { state: "skip", detail: "This coin is not on Solana yet. The seal was signed before the launch landed, or the launch never did." }
            : { state: "skip", detail: `Could not check the chain: ${errorText(problem)}` });
        }
      }
      if (alive()) setRunning(false);
    })();
    return () => {
      run.current += 1;
    };
  }, [attestation, logged, proofLog, nonce]);

  return { checks, running };
}

function CheckRow({ check, index }: { check: Check; index: number }) {
  const icon = {
    waiting: <span className="text-muted">{index + 1}</span>,
    running: <Spinner className="text-gold" />,
    pass: <span className="text-mint">✓</span>,
    fail: <span className="text-warn">✕</span>,
    skip: <span className="text-gold">?</span>,
  }[check.state];
  return (
    <li className={cx("flex gap-4 rounded-2xl border px-4 py-3.5 transition", check.state === "pass" && "border-mint/30 bg-mint/[0.04]", check.state === "fail" && "border-warn/40 bg-warn/[0.05]", check.state === "skip" && "border-gold/30", (check.state === "waiting" || check.state === "running") && "border-line")}>
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-ink font-mono text-xs">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {check.title}
          <Chip>{check.family}</Chip>
          {check.ms !== undefined && <span className="font-mono text-xs text-muted">{check.ms < 1 ? "<1" : Math.round(check.ms)} ms</span>}
        </p>
        <p className="mt-0.5 text-sm text-muted">{check.what}</p>
        {check.detail && <p className={cx("mt-1.5 break-words font-mono text-xs", check.state === "fail" ? "text-warn" : check.state === "skip" ? "text-gold" : "text-text/80")}>{check.detail}</p>}
      </div>
    </li>
  );
}

function Verdict({ checks, running, fromLog }: { checks: Check[]; running: boolean; fromLog: boolean }) {
  if (running || checks.length === 0) return <Notice tone="neutral" title="Checking…">Every signature is being verified in this browser, right now.</Notice>;
  const crypto = checks.filter((check) => ATTESTATION_STEPS.some((step) => step.id === check.id));
  const failed = checks.filter((check) => check.state === "fail");
  const cryptoOk = crypto.every((check) => check.state === "pass");
  if (!cryptoOk) return <Notice title="Not a valid seal">At least one signature check failed: {failed.map((check) => check.title).join("; ")}. Treat this coin as unsealed.</Notice>;
  if (failed.length > 0) return <Notice title="The signatures are valid, but the seal does not count">{failed.map((check) => check.title).join("; ")} failed. Treat this coin as unsealed.</Notice>;
  if (!fromLog) return <Notice tone="gold" title="All four signatures verify">This proof is internally valid. It was not checked against the transparency log or StonkFun: look the mint up to finish the check.</Notice>;
  if (checks.some((check) => check.state === "skip")) return <Notice tone="gold" title="Valid seal, launch not confirmed">All four signatures verify and the seal is in the log. The coin&apos;s creator could not be read from Solana yet.</Notice>;
  return <Notice tone="mint" title="Sealed">All four post-quantum signatures verify, the seal is in the public log, the identity is active and Solana names the same creator.</Notice>;
}

function Payload({ attestation }: { attestation: Attestation }) {
  const { payload } = attestation;
  const rows: [string, React.ReactNode][] = [
    ["Mint", <Mono key="m" value={payload.mint} lead={8} tail={8} />],
    ["Creator wallet", <Link key="c" href={`/creator/${payload.creator}`} className="font-mono text-xs hover:text-gold">{short(payload.creator, 8, 8)}</Link>],
    ["Name / ticker", `${payload.name} / ${payload.ticker}`],
    ["Image SHA-256", <Mono key="i" value={payload.imageHash} />],
    ["Mode", payload.mode],
    ["Quote pair", `${payload.quote.symbol} (${short(payload.quote.mint)})`],
    ["Signed at", dateTime(payload.timestamp)],
    ["Identity", <span key="f" className="font-mono text-xs text-gold">{fingerprint(payload.identityKey)}</span>],
    ["Key epoch / one-time key", `${payload.epoch} / WOTS+ leaf ${attestation.signatures.wots.leaf}`],
  ];
  return (
    <dl className="divide-y divide-line/70 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2"><dt className="text-muted">{label}</dt><dd className="min-w-0">{value}</dd></div>
      ))}
    </dl>
  );
}

function Run({ attestation, logged, proofLog }: { attestation: Attestation; logged: LoggedAttestation | null; proofLog: ProofFile["log"] }) {
  const [again, setAgain] = useState(0);
  const { checks, running } = useVerifier(attestation, logged, proofLog, again);
  return (
    <div className="space-y-5">
      <Verdict checks={checks} running={running} fromLog={!!(logged || proofLog)} />
      <ol className="space-y-2.5">{checks.map((check, index) => <CheckRow key={check.id} check={check} index={index} />)}</ol>
      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">What was signed</h3>
          <div className="flex flex-wrap gap-2">
            {logged?.ipfsUrl && <a href={logged.ipfsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center rounded-xl border border-line bg-raised px-3 text-sm hover:border-gold/60">{logged.proofStore === "site" ? "Open proof" : "View on IPFS"}</a>}
            <Button variant="secondary" size="sm" onClick={() => downloadJson(`sigil-proof-${attestation.payload.mint}.json`, logged ? proofFile(logged) : { v: 1, type: "sigil.proof", attestation, log: proofLog })}>Download proof file</Button>
          </div>
        </div>
        <Payload attestation={attestation} />
        <p className="mt-4 text-xs text-muted">
          Do not want to trust this page? Download the proof and check it on your own machine with the open-source script: <Link href="/docs#offline" className="text-gold hover:underline">verify offline</Link>.
          <button type="button" disabled={running} className="ml-2 underline underline-offset-2 hover:text-text disabled:opacity-50" onClick={() => setAgain((value) => value + 1)}>Run the checks again</button>
        </p>
      </Card>
    </div>
  );
}

function ByMint({ mint }: { mint: string }) {
  const { data, error, isLoading, mutate } = useSWR<MintReport>(`/api/v1/attestations/${mint}`);
  const [chosen, setChosen] = useState<number | null>(null);
  if (error && !data) return <LoadError error={error} retry={() => mutate()} what="this mint's seal" />;
  if (isLoading || !data) return <Card className="p-6"><SkeletonRows rows={5} /></Card>;
  const current = data.attestations.find((entry) => entry.seq === chosen) ?? data.attestations.find((entry) => entry.counts) ?? data.attestations[0];
  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0">
          <p className="text-xs text-muted">Mint</p>
          <Mono value={mint} lead={10} tail={10} />
        </div>
        <div className="flex items-center gap-3">
          <SealBadge state={data.seal.state} size="lg" />
          <Link href={`/token/${mint}`} className="text-sm text-muted hover:text-gold">Coin page</Link>
        </div>
      </Card>
      {data.copycat && (
        <Notice title="Possible copycat">
          This coin reuses the {data.copycat.reasons.join(", ")} of the sealed coin{" "}
          <Link href={`/token/${data.copycat.original.mint}`} className="text-gold underline-offset-2 hover:underline">{data.copycat.original.name} ({data.copycat.original.ticker})</Link> and has no valid seal of its own.
        </Notice>
      )}
      {!current ? (
        <Empty title="Unsealed" action={<Link href="/" className="text-sm text-gold hover:underline">Back to discover</Link>}>
          {sealMeaning("unsealed")} There is nothing to verify for this mint.
        </Empty>
      ) : (
        <>
          {data.attestations.length > 1 && (
            <Details summary={`${data.attestations.length} seals were filed for this mint`}>
              <p className="mb-3 text-sm text-muted">Anyone can file a seal for any mint. Only the one whose signer launched the coin can count.</p>
              <ul className="space-y-1.5">
                {data.attestations.map((entry) => (
                  <li key={entry.seq}>
                    <button type="button" onClick={() => setChosen(entry.seq)} className={cx("flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm", entry.seq === current.seq ? "border-gold" : "border-line hover:border-gold/50")}>
                      <span>Entry #{entry.seq} · signed by <span className="font-mono text-xs">{short(entry.attestation.payload.creator)}</span></span>
                      <Chip tone={entry.creatorStatus === "match" ? "mint" : entry.creatorStatus === "mismatch" ? "warn" : "gold"}>{entry.creatorStatus === "match" ? "Creator" : entry.creatorStatus === "mismatch" ? "Not the creator" : "Pending"}</Chip>
                    </button>
                  </li>
                ))}
              </ul>
            </Details>
          )}
          <Run key={current.seq} attestation={current.attestation} logged={current} proofLog={null} />
        </>
      )}
    </div>
  );
}

export function VerifyView() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const mint = params.get("mint") ?? "";
  const [tab, setTab] = useState<"mint" | "file">("mint");
  const [draft, setDraft] = useState(mint);
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<ReturnType<typeof parseProof> | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const valid = isSolanaAddress(mint);
  const draftBad = draft.trim().length > 0 && !isSolanaAddress(draft.trim());

  const load = (value: string) => {
    setText(value);
    setParsed(null);
    setParseError(null);
    if (!value.trim()) return;
    try {
      setParsed(parseProof(value));
    } catch (problem) {
      setParseError(errorText(problem));
    }
  };

  return (
    <>
      <PageHeader title="Verify a seal" lead="Paste a mint address. Your browser fetches the proof and checks all four signatures itself, step by step. Nothing is taken on trust from Sigil's server." />
      <Card className="mb-6 p-5">
        <Segmented label="Verify from" value={tab} onChange={setTab} options={[{ value: "mint", label: "Mint address" }, { value: "file", label: "Proof file" }]} />
        {tab === "mint" ? (
          <form className="mt-4 flex flex-wrap items-start gap-3" onSubmit={(event) => { event.preventDefault(); if (isSolanaAddress(draft.trim())) router.replace(`${pathname}?mint=${draft.trim()}`, { scroll: false }); }}>
            <div className="min-w-60 flex-1">
              <Field label="Mint address" error={draftBad ? "This is not a Solana address." : null}>
                <Input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Paste any coin's mint address" className="font-mono" autoComplete="off" spellCheck={false} />
              </Field>
            </div>
            <Button type="submit" className="mt-7" disabled={!isSolanaAddress(draft.trim())}>Verify</Button>
          </form>
        ) : (
          <div className="mt-4 space-y-3">
            <Field label="Proof file or attestation JSON" error={parseError} hint="Checked entirely in this browser. Nothing is uploaded.">
              <Textarea value={text} onChange={(event) => load(event.target.value)} placeholder='{"v":1,"type":"sigil.proof",…}' className="min-h-32 font-mono text-xs" spellCheck={false} />
            </Field>
            <Input type="file" accept="application/json,.json" aria-label="Choose a proof file" className="py-2" onChange={async (event) => load((await event.target.files?.[0]?.text()) ?? "")} />
          </div>
        )}
      </Card>

      {tab === "mint" ? (
        valid ? <ByMint key={mint} mint={mint} /> : (
          <Empty title="Nothing to verify yet">
            Paste a mint address above. A sealed coin shows seven checks: the proof&apos;s shape, the key certificate, WOTS+, SLH-DSA-128s, ML-DSA-65, Falcon-512 and the wallet link, followed by the log and launchpad checks.
            <span className="mt-4 flex justify-center"><SealMark size={40} tone="muted" /></span>
          </Empty>
        )
      ) : parsed ? (
        <Run key={parsed.attestation.payload?.mint ?? "pasted"} attestation={parsed.attestation} logged={null} proofLog={parsed.log} />
      ) : null}
    </>
  );
}
