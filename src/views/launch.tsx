"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import type { Keypair } from "@solana/web3.js";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { errorText, sf } from "@/lib/client/api";
import { downloadJson } from "@/lib/client/download";
import { bps, num, short, usd } from "@/lib/client/format";
import { buildLaunch, legacyLaunch, pinLaunchFiles, publishSeal, reportLegacyLaunch, signAndSendLaunch, type LaunchDetails, type Pinned } from "@/lib/client/launch";
import { newMintKeypair } from "@/lib/client/solana";
import type { Progress } from "@/lib/keys/protocol";
import { loadPendingSeals, type PendingSeal } from "@/lib/keys/storage";
import { sha256Hex } from "@/lib/pq/bytes";
import { fingerprint } from "@/lib/pq/keys";
import { ALGORITHMS, type Attestation, type LaunchMode } from "@/lib/pq/types";
import { PLATFORM_KEY } from "@/lib/solana/constants";
import type { Pair, PairList, Pricing, Stats } from "@/lib/stonkfun/types";
import { useIdentity } from "@/components/identity";
import { KeyProgress } from "@/components/progress";
import { SealMark, SealStamp } from "@/components/seal";
import { TokenImage } from "@/components/token";
import { Button, Card, Chip, cx, Details, Field, Input, LinkButton, LoadError, Mono, Notice, PageHeader, Skeleton, Spinner, Textarea } from "@/components/ui";
import { useWalletPicker } from "@/components/wallet";

const SOL = "So11111111111111111111111111111111111111112";
const STEPS = ["Details", "Mode and pair", "Seal", "Launch"] as const;
const MAX_IMAGE = 2_000_000;
const byteLength = (text: string) => new TextEncoder().encode(text).length;
const clean = (text: string) => text.normalize("NFC").trim();

type Form = {
  name: string; symbol: string; description: string; image: File | null;
  website: string; twitter: string; telegram: string;
  mode: LaunchMode; taxBps: number; quoteMint: string; thick: boolean; priority: boolean;
};

const START: Form = {
  name: "", symbol: "", description: "", image: null, website: "", twitter: "", telegram: "",
  mode: "standard", taxBps: 100, quoteMint: SOL, thick: false, priority: false,
};

type Sealed = { attestation: Attestation | null; pinned: Pinned; mintKeypair: Keypair | null };
type Done = { mint: string; signature: string | null; seq: number | null; published: boolean; publishError: string | null; attestation: Attestation };

function Stepper({ step }: { step: number }) {
  return (
    <ol className="mb-8 grid grid-cols-4 gap-2" aria-label="Launch steps">
      {STEPS.map((label, index) => (
        <li key={label} aria-current={index === step ? "step" : undefined} className="min-w-0">
          <div className={cx("mb-2 h-1 rounded-full", index <= step ? "bg-gold" : "bg-line")} />
          <p className={cx("truncate text-xs sm:text-sm", index === step ? "font-semibold text-text" : index < step ? "text-gold" : "text-muted")}>
            <span className="mr-1.5 font-mono">{index + 1}</span>{label}
          </p>
        </li>
      ))}
    </ol>
  );
}

function linkError(value: string): string | null {
  if (!value) return null;
  try {
    return new URL(value).protocol === "https:" ? null : "Use a full https:// link.";
  } catch {
    return "Use a full https:// link.";
  }
}

/* ---------- Step 1 ---------- */

function DetailsStep({ form, set, onNext }: { form: Form; set: (changes: Partial<Form>) => void; onNext: () => void }) {
  const [imageError, setImageError] = useState<string | null>(null);
  const preview = useMemo(() => (form.image ? URL.createObjectURL(form.image) : null), [form.image]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const nameBytes = byteLength(clean(form.name));
  const symbolBytes = byteLength(clean(form.symbol));
  const nameError = nameBytes > 32 ? "Too long: 32 bytes at most." : null;
  const symbolError = symbolBytes > 10 ? "Too long: 10 bytes at most." : /\s/.test(clean(form.symbol)) ? "No spaces in a ticker." : null;
  const linkErrors = { website: linkError(form.website), twitter: linkError(form.twitter), telegram: linkError(form.telegram) };
  const ready = nameBytes > 0 && symbolBytes > 0 && !nameError && !symbolError && !!form.image && !Object.values(linkErrors).some(Boolean);

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) return setImageError("Use a PNG, JPEG, WebP or GIF image.");
    if (file.size > MAX_IMAGE) return setImageError("The image must be 2 MB or smaller.");
    setImageError(null);
    set({ image: file });
  };

  return (
    <Card className="p-5 sm:p-7">
      <h2 className="text-xl font-semibold">What are you launching?</h2>
      <p className="mt-1 text-sm text-muted">Name, ticker and image are written into your seal. They cannot be changed after launch.</p>
      <div className="mt-6 grid gap-5 sm:grid-cols-[auto_1fr]">
        <div>
          <label className="group relative flex h-32 w-32 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed border-line bg-ink text-center text-xs text-muted transition hover:border-gold/60">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="Coin image preview" className="h-full w-full object-cover" />
            ) : (
              <span className="px-3">Add image<br />PNG, JPEG, WebP, GIF<br />up to 2 MB</span>
            )}
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={(event) => pick(event.target.files?.[0])} />
          </label>
          {imageError && <p role="alert" className="mt-2 max-w-32 text-xs text-warn">{imageError}</p>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" error={nameError} hint={`${nameBytes}/32 bytes`}>
            <Input value={form.name} onChange={(event) => set({ name: event.target.value })} placeholder="Sealed Coin" autoComplete="off" />
          </Field>
          <Field label="Ticker" error={symbolError} hint={`${symbolBytes}/10 bytes`}>
            <Input value={form.symbol} onChange={(event) => set({ symbol: event.target.value.toUpperCase() })} placeholder="SEAL" autoComplete="off" className="font-mono" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Description" optional>
              <Textarea value={form.description} maxLength={1000} onChange={(event) => set({ description: event.target.value })} placeholder="One or two sentences about the coin." />
            </Field>
          </div>
        </div>
      </div>
      <div className="mt-5">
        <Details summary="Advanced: links">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Website" optional error={linkErrors.website}><Input value={form.website} onChange={(event) => set({ website: event.target.value.trim() })} placeholder="https://" inputMode="url" /></Field>
            <Field label="X (Twitter)" optional error={linkErrors.twitter}><Input value={form.twitter} onChange={(event) => set({ twitter: event.target.value.trim() })} placeholder="https://x.com/…" inputMode="url" /></Field>
            <Field label="Telegram" optional error={linkErrors.telegram}><Input value={form.telegram} onChange={(event) => set({ telegram: event.target.value.trim() })} placeholder="https://t.me/…" inputMode="url" /></Field>
          </div>
        </Details>
      </div>
      <div className="mt-7 flex justify-end">
        <Button disabled={!ready} onClick={onNext}>Continue</Button>
      </div>
    </Card>
  );
}

/* ---------- Step 2 ---------- */

const MODE_COPY: Record<LaunchMode, { title: string; body: string }> = {
  standard: { title: "Standard", body: "No transfer tax. As creator you earn a share of the pool's trading fee." },
  "holder-rewards": { title: "Holder Rewards", body: "A Token-2022 transfer tax on every trade is paid out to holders. No creator fee." },
  community: { title: "Community Mode", body: "Holder Rewards, with a share of quote-side payouts going to the quote token's community." },
};

function ModeStep({ form, set, pairs, pricing, pricingError, pricingLoading, legacy, onBack, onNext }: {
  form: Form; set: (changes: Partial<Form>) => void; pairs: Pair[] | undefined; pricing: Pricing | undefined;
  pricingError: unknown; pricingLoading: boolean; legacy: boolean; onBack: () => void; onNext: () => void;
}) {
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const pair = pairs?.find((candidate) => candidate.mint === form.quoteMint);
  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const candidate of pairs ?? []) seen.set(candidate.category, candidate.categoryLabel || candidate.category);
    return [...seen.entries()];
  }, [pairs]);
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (pairs ?? [])
      .filter((candidate) => (!category || candidate.category === category) && (!needle || candidate.symbol.toLowerCase().includes(needle) || candidate.name.toLowerCase().includes(needle) || candidate.mint === search.trim()))
      .slice(0, 60);
  }, [pairs, category, search]);

  const tiers = pricing?.modes.reward?.transferFeeBps ?? [];
  const available = (mode: LaunchMode): { ok: boolean; why?: string } => {
    if (!pricing) return { ok: mode === form.mode };
    if (legacy && mode === "community") return { ok: false, why: "Needs LaunchLab, which is off right now." };
    if (mode === "community" && !(pricing.communityMode?.offeredOnThisQuote ?? pair?.communityMode)) return { ok: false, why: `Not offered on ${pair?.symbol ?? "this quote"}.` };
    if (pricing.allowConfig.available?.[PLATFORM_KEY[mode]] !== true) return { ok: false, why: `Not open on ${pair?.symbol ?? "this quote"} right now.` };
    if (mode !== "standard" && tiers.length === 0) return { ok: false, why: "No tax tier is published right now." };
    if (form.thick && mode === "community") return { ok: false, why: "Not available with the $20K start." };
    return { ok: true };
  };
  const current = available(form.mode);
  const taxed = form.mode !== "standard";
  const taxOk = !taxed || tiers.includes(form.taxBps);
  const thickOk = !form.thick || pricing?.curveRule.admits?.[PLATFORM_KEY[form.mode]] === true;

  return (
    <Card className="p-5 sm:p-7">
      <h2 className="text-xl font-semibold">How should it launch?</h2>
      <p className="mt-1 text-sm text-muted">The default is a Standard launch against SOL. Change it only if you know why.</p>

      <fieldset className="mt-6">
        <legend className="mb-3 text-sm font-medium">Mode</legend>
        <div className="grid gap-3 md:grid-cols-3">
          {(Object.keys(MODE_COPY) as LaunchMode[]).map((mode) => {
            const state = available(mode);
            const selected = form.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!state.ok && !selected}
                onClick={() => set({ mode, taxBps: tiers.includes(form.taxBps) ? form.taxBps : tiers[0] ?? 100 })}
                className={cx("rounded-2xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-50", selected ? "border-gold bg-gold/[0.06]" : "border-line bg-ink hover:border-gold/50")}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-display font-semibold">{MODE_COPY[mode].title}</span>
                  {mode === "standard" && <Chip tone="gold">Recommended</Chip>}
                </span>
                <span className="mt-2 block text-sm text-muted">{MODE_COPY[mode].body}</span>
                {!state.ok && <span className="mt-2 block text-xs text-warn">{state.why}</span>}
              </button>
            );
          })}
        </div>
      </fieldset>

      {taxed && (
        <fieldset className="mt-5">
          <legend className="mb-2 text-sm font-medium">Holder tax on every transfer</legend>
          <div className="flex flex-wrap gap-2">
            {tiers.map((tier) => (
              <button key={tier} type="button" role="radio" aria-checked={form.taxBps === tier} onClick={() => set({ taxBps: tier })} className={cx("h-10 rounded-xl border px-4 text-sm", form.taxBps === tier ? "border-gold bg-gold/10 font-semibold text-gold" : "border-line bg-ink text-muted hover:text-text")}>
                {bps(tier)}
              </button>
            ))}
            {tiers.length === 0 && <p className="text-sm text-muted">Reading the published rates…</p>}
          </div>
          <p className="mt-2 text-xs text-muted">The rates come from StonkFun&apos;s pricing endpoint. The tax is fixed in the mint at launch.</p>
          {form.mode === "community" && pricing?.communityMode?.shareBps != null && <p className="mt-1 text-xs text-muted">Community share of quote-side payouts: {bps(pricing.communityMode.shareBps)}.</p>}
        </fieldset>
      )}

      <div className="mt-6 rounded-2xl border border-line bg-ink p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <TokenImage src={pair?.logoUrl} symbol={pair?.symbol ?? "?"} size={40} />
            <div>
              <p className="text-xs text-muted">Quote pair</p>
              <p className="font-display font-semibold">{pair ? `${pair.symbol} · ${pair.name}` : <Skeleton className="h-5 w-32" />}</p>
            </div>
          </div>
          {form.quoteMint === SOL ? <Chip tone="gold">Recommended</Chip> : <Button variant="ghost" size="sm" onClick={() => set({ quoteMint: SOL })}>Back to SOL</Button>}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 sm:grid-cols-4">
          {pricingError ? (
            <div className="col-span-full"><LoadError error={pricingError} what="pricing for this pair" /></div>
          ) : (
            <>
              <div><dt className="text-xs text-muted">Opens at</dt><dd className="font-medium">{pricing ? usd(pricing.marketCap.startUsd) : <Skeleton className="h-5 w-16" />}</dd></div>
              <div><dt className="text-xs text-muted">Graduates at</dt><dd className="font-medium">{pricing ? usd(pricing.marketCap.graduationUsd) : <Skeleton className="h-5 w-16" />}</dd></div>
              <div><dt className="text-xs text-muted">Curve raise</dt><dd className="font-medium">{pricing ? `${num(pricing.raise.units)} ${pricing.quote.symbol}` : <Skeleton className="h-5 w-20" />}</dd></div>
              <div><dt className="text-xs text-muted">Launch fee</dt><dd className="font-medium">{legacy ? "Set by StonkFun" : "None, network rent only"}</dd></div>
            </>
          )}
        </dl>
      </div>

      <div className="mt-4 space-y-3">
        <Details summary="Advanced: another quote token">
          <p className="mb-3 text-sm text-muted">Launch against a stock, currency, commodity or another coin instead of SOL. Categories come straight from StonkFun.</p>
          <div className="scroll-x mb-3 flex gap-1.5 pb-1">
            <button type="button" onClick={() => setCategory("")} className={cx("whitespace-nowrap rounded-full border px-3 py-1 text-xs", !category ? "border-gold text-gold" : "border-line text-muted")}>All</button>
            {categories.map(([value, label]) => (
              <button key={value} type="button" onClick={() => setCategory(value)} className={cx("whitespace-nowrap rounded-full border px-3 py-1 text-xs", category === value ? "border-gold text-gold" : "border-line text-muted")}>{label}</button>
            ))}
          </div>
          <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search symbol, name or mint" aria-label="Search quote tokens" />
          <ul className="mt-3 grid max-h-64 gap-1.5 overflow-y-auto sm:grid-cols-2">
            {shown.map((candidate) => (
              <li key={candidate.mint}>
                <button type="button" onClick={() => set({ quoteMint: candidate.mint, mode: form.mode === "community" && !candidate.communityMode ? "standard" : form.mode })} className={cx("flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm", candidate.mint === form.quoteMint ? "border-gold bg-gold/[0.06]" : "border-line hover:border-gold/50")}>
                  <TokenImage src={candidate.logoUrl} symbol={candidate.symbol} size={28} />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{candidate.symbol}{candidate.symbolAmbiguous && <span className="ml-1 font-mono text-xs text-muted">{short(candidate.mint)}</span>}</span><span className="block truncate text-xs text-muted">{candidate.name} · {candidate.categoryLabel}</span></span>
                  {candidate.communityMode && <Chip>Community</Chip>}
                </button>
              </li>
            ))}
            {pairs && shown.length === 0 && <li className="col-span-full py-4 text-center text-sm text-muted">No launchable quote token matches.</li>}
          </ul>
        </Details>
        {!legacy && (
          <Details summary="Advanced: curve and fees">
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" checked={form.thick} disabled={form.mode === "community"} onChange={(event) => set({ thick: event.target.checked })} className="mt-0.5 h-4 w-4 accent-[#F5B544]" />
              <span><span className="font-medium">Open at a $20K market cap</span><span className="block text-muted">A larger raise and a higher graduation target. Standard and Holder Rewards only.</span></span>
            </label>
            <label className="mt-4 flex items-start gap-3 text-sm">
              <input type="checkbox" checked={form.priority} onChange={(event) => set({ priority: event.target.checked })} className="mt-0.5 h-4 w-4 accent-[#F5B544]" />
              <span><span className="font-medium">Add a priority fee</span><span className="block text-muted">About 0.0003 SOL extra, to land faster when the network is busy.</span></span>
            </label>
          </Details>
        )}
      </div>

      {!thickOk && pricing && <div className="mt-4"><Notice>The platform&apos;s rule does not admit the $20K start for this mode on this pair right now.</Notice></div>}
      <div className="mt-7 flex justify-between">
        <Button variant="secondary" onClick={onBack}>Back</Button>
        <Button disabled={!pricing || pricingLoading || !current.ok || !taxOk || !thickOk} onClick={onNext}>Continue</Button>
      </div>
    </Card>
  );
}

/* ---------- Step 3 ---------- */

const ORDER = ["wots", "slhDsa", "mlDsa65", "falcon512"] as const;
type AlgoState = Record<(typeof ORDER)[number], { state: "waiting" | "running" | "done"; ms?: number }>;
const WAITING: AlgoState = { wots: { state: "waiting" }, slhDsa: { state: "waiting" }, mlDsa65: { state: "waiting" }, falcon512: { state: "waiting" } };

function Requirement({ ok, children, action }: { ok: boolean; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-ink px-4 py-3">
      <span className="flex items-center gap-3 text-sm">
        <span className={cx("flex h-5 w-5 items-center justify-center rounded-full border text-xs", ok ? "border-mint bg-mint/15 text-mint" : "border-line text-muted")}>{ok ? "✓" : ""}</span>
        {children}
      </span>
      {!ok && action}
    </li>
  );
}

function SealStep({ form, pair, legacy, sealed, onSealed, onBack, onNext }: {
  form: Form; pair: Pair; legacy: boolean; sealed: Sealed | null; onSealed: (sealed: Sealed) => void; onBack: () => void; onNext: () => void;
}) {
  const identity = useIdentity();
  const { publicKey, connected } = useWallet();
  const picker = useWalletPicker();
  const wallet = publicKey?.toBase58() ?? null;
  const [passphrase, setPassphrase] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [phase, setPhase] = useState<"idle" | "pinning" | "signing">("idle");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [algos, setAlgos] = useState<AlgoState>(WAITING);
  const [error, setError] = useState<string | null>(null);

  const record = identity.info?.identity;
  const hasIdentity = identity.status === "locked" || identity.status === "unlocked";
  const unlocked = identity.status === "unlocked";
  const linked = !!record && record.status === "active";
  const walletMatches = linked && wallet === record.wallet;
  const ready = connected && unlocked && walletMatches;

  const seal = async () => {
    if (!wallet || !form.image) return;
    setError(null);
    setAlgos(WAITING);
    try {
      setPhase("pinning");
      const details: LaunchDetails = { name: clean(form.name), symbol: clean(form.symbol), description: form.description.trim(), image: form.image, website: form.website, twitter: form.twitter, telegram: form.telegram };
      const pinned = await pinLaunchFiles(details);
      const localHash = sha256Hex(new Uint8Array(await form.image.arrayBuffer()));
      if (localHash !== pinned.imageHash) throw new Error("The pinned image does not match the file you chose. Nothing was signed.");
      if (legacy) {
        // StonkFun creates the mint on this path, so the seal is signed right after it reports the address.
        onSealed({ attestation: null, pinned, mintKeypair: null });
        return;
      }
      setPhase("signing");
      const mintKeypair = newMintKeypair();
      const attestation = await identity.seal(
        { mint: mintKeypair.publicKey.toBase58(), creator: wallet, name: details.name, ticker: details.symbol, imageHash: localHash, mode: form.mode, quote: { mint: pair.mint, symbol: pair.symbol } },
        (update) => {
          setProgress(update);
          if (update.kind === "algorithm") setAlgos((current) => ({ ...current, [update.algorithm]: { state: update.phase === "start" ? "running" : "done", ms: update.ms } }));
        },
      );
      onSealed({ attestation, pinned, mintKeypair });
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setPhase("idle");
      setProgress(null);
    }
  };

  if (sealed?.attestation && !legacy) {
    const { payload } = sealed.attestation;
    return (
      <Card className="p-5 text-center sm:p-7">
        <SealStamp />
        <h2 className="mt-4 text-2xl font-bold">Sealed</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">Four signatures, two families of maths, all made in this tab. The seal is published to the public log once the launch transaction confirms.</p>
        <dl className="mx-auto mt-6 max-w-lg space-y-2 text-left text-sm">
          <div className="flex justify-between gap-4"><dt className="text-muted">Mint address</dt><dd><Mono value={payload.mint} lead={6} tail={6} /></dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted">Image SHA-256</dt><dd><Mono value={payload.imageHash} /></dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted">One-time key</dt><dd>WOTS+ leaf {sealed.attestation.signatures.wots.leaf}, epoch {payload.epoch}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted">Signed</dt><dd>{new Date(payload.timestamp).toLocaleTimeString()}</dd></div>
        </dl>
        {sealed.pinned.local && <div className="mx-auto mt-5 max-w-lg text-left"><Notice tone="gold" title="Development storage">No Pinata key is configured, so the image and metadata are held by this server and are not on IPFS. Do not launch a real coin like this.</Notice></div>}
        <div className="mt-7 flex justify-between">
          <Button variant="secondary" onClick={onBack}>Back (discards this seal)</Button>
          <Button onClick={onNext}>Continue to launch</Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-5 sm:p-7">
      <h2 className="text-xl font-semibold">Seal it</h2>
      <p className="mt-1 text-sm text-muted">Your post-quantum identity signs the launch: mint, creator wallet, name, ticker, image hash, mode, quote pair and time. Nothing here moves funds.</p>
      <ul className="mt-6 space-y-2">
        <Requirement ok={connected} action={<Button size="sm" onClick={picker.open}>Connect wallet</Button>}>Wallet connected{wallet && <span className="font-mono text-xs text-muted">{short(wallet)}</span>}</Requirement>
        <Requirement ok={hasIdentity} action={<LinkButton size="sm" href="/identity">Create identity</LinkButton>}>Sigil identity in this browser</Requirement>
        <Requirement ok={unlocked}>Identity unlocked{identity.identityKey && <span className="font-mono text-xs text-muted">{fingerprint(identity.identityKey)}</span>}</Requirement>
        <Requirement ok={!!walletMatches} action={hasIdentity && unlocked && !linked ? <LinkButton size="sm" href="/identity">Link wallet</LinkButton> : undefined}>
          Identity linked to this wallet
          {linked && connected && !walletMatches && <span className="text-xs text-warn">Linked to {short(record.wallet)}: connect that wallet.</span>}
          {record?.status === "revoked" && <span className="text-xs text-warn">This identity is revoked.</span>}
        </Requirement>
      </ul>

      {identity.status === "locked" && (
        <form className="mt-5 flex flex-wrap items-end gap-3" onSubmit={async (event) => {
          event.preventDefault();
          setUnlocking(true);
          setUnlockError(null);
          try { await identity.unlock(passphrase, setProgress); setPassphrase(""); } catch (problem) { setUnlockError(errorText(problem)); } finally { setUnlocking(false); setProgress(null); }
        }}>
          <div className="min-w-56 flex-1"><Field label="Passphrase" error={unlockError}><Input type="password" autoComplete="current-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></Field></div>
          <Button type="submit" busy={unlocking} disabled={!passphrase} className={unlockError ? "mb-6" : ""}>Unlock</Button>
        </form>
      )}

      {phase !== "idle" && !legacy && (
        <ul className="mt-6 space-y-2" aria-live="polite">
          <li className="flex items-center justify-between rounded-xl border border-line px-4 py-2.5 text-sm">
            <span>Pin image and metadata to IPFS</span>
            {phase === "pinning" ? <Spinner className="text-gold" /> : <span className="text-mint">✓</span>}
          </li>
          {ORDER.map((id) => (
            <li key={id} className="flex items-center justify-between rounded-xl border border-line px-4 py-2.5 text-sm">
              <span>{ALGORITHMS[id].name} <span className="text-xs text-muted">{ALGORITHMS[id].family}</span></span>
              {algos[id].state === "running" ? <Spinner className="text-gold" /> : algos[id].state === "done" ? <span className="text-mint">✓ {Math.round(algos[id].ms ?? 0)} ms</span> : <span className="text-muted">–</span>}
            </li>
          ))}
        </ul>
      )}
      {phase !== "idle" && progress?.kind === "tree" && <div className="mt-3"><KeyProgress progress={progress} /></div>}
      {phase === "pinning" && legacy && <div className="mt-5"><KeyProgress progress={null} idle="Pinning image and metadata…" /></div>}
      {legacy && <div className="mt-5"><Notice tone="neutral">On this path StonkFun creates the mint address, so your seal is signed the moment StonkFun reports it in the next step.</Notice></div>}
      {error && <div className="mt-5"><Notice>{error}</Notice></div>}

      <div className="mt-7 flex justify-between">
        <Button variant="secondary" onClick={onBack} disabled={phase !== "idle"}>Back</Button>
        <Button busy={phase !== "idle"} disabled={!ready} onClick={seal}>{legacy ? "Prepare" : "Seal this launch"}</Button>
      </div>
    </Card>
  );
}

/* ---------- Step 4 ---------- */

const STATUS_TEXT: Record<string, string> = {
  building: "Building the launch transaction…",
  wallet: "Approve the transaction in your wallet…",
  sent: "Sent. Waiting for the network…",
  confirming: "Waiting for confirmation…",
  preparing: "Asking StonkFun for a launch quote…",
  submitted: "Payment submitted to StonkFun…",
  processing: "StonkFun is creating the coin. Do not pay again…",
  sealing: "Signing your seal…",
  publishing: "Publishing your seal to the log…",
};

function LaunchStep({ form, pair, pricing, legacy, sealed, onBack, onDone }: {
  form: Form; pair: Pair; pricing: Pricing; legacy: boolean; sealed: Sealed; onBack: () => void; onDone: (done: Done) => void;
}) {
  const identity = useIdentity();
  const { publicKey, signTransaction } = useWallet();
  const wallet = publicKey?.toBase58() ?? null;
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const sent = useRef(false);

  const launch = async (ignoreWarning = false) => {
    if (!wallet || !signTransaction || !form.image) return;
    setError(null);
    try {
      let attestation: Attestation;
      let signature: string | null = null;
      if (legacy) {
        const details: LaunchDetails = { name: clean(form.name), symbol: clean(form.symbol), description: form.description.trim(), image: form.image, website: form.website, twitter: form.twitter, telegram: form.telegram };
        const result = await legacyLaunch({ creator: wallet, quoteMint: pair.mint, details, mode: form.mode, taxBps: form.taxBps }, signTransaction, (next) => { if (next === "submitted") sent.current = true; setStatus(next); });
        signature = result.paymentSignature;
        if (signature) await reportLegacyLaunch(result.mint, wallet, signature);
        setStatus("sealing");
        attestation = await identity.seal({ mint: result.mint, creator: wallet, name: details.name, ticker: details.symbol, imageHash: sealed.pinned.imageHash, mode: form.mode, quote: { mint: pair.mint, symbol: pair.symbol } });
      } else {
        if (!sealed.mintKeypair || !sealed.attestation) throw new Error("The mint key for this seal is gone. Go back and seal again.");
        attestation = sealed.attestation;
        setStatus("building");
        const built = await buildLaunch({
          creator: wallet, mint: attestation.payload.mint, quoteMint: pair.mint, name: attestation.payload.name, symbol: attestation.payload.ticker,
          uri: sealed.pinned.metadataUri, mode: form.mode, taxBps: form.mode === "standard" ? undefined : form.taxBps,
          curve: form.thick ? "thick" : "default", priorityMicroLamports: form.priority ? 500_000 : undefined,
        });
        if (built.simulation && !built.simulation.ok && !ignoreWarning) {
          setWarning(built.simulation.message ?? "The network's dry run rejected this launch.");
          setStatus(null);
          return;
        }
        setWarning(null);
        signature = await signAndSendLaunch(built, wallet, sealed.mintKeypair, signTransaction, (next) => { if (next === "sent") sent.current = true; setStatus(next); });
      }
      setStatus("publishing");
      let seq: number | null = null;
      let publishError: string | null = null;
      try {
        seq = (await publishSeal(attestation, signature)).seq;
      } catch (problem) {
        publishError = errorText(problem);
      }
      onDone({ mint: attestation.payload.mint, signature, seq, published: !publishError, publishError, attestation });
    } catch (problem) {
      const text = errorText(problem);
      setError(/reject|denied|cancel/i.test(text) && !sent.current ? "You declined the transaction in your wallet. Nothing was sent." : text);
    } finally {
      setStatus(null);
    }
  };

  const busy = status !== null;
  return (
    <Card className="p-5 sm:p-7">
      <h2 className="text-xl font-semibold">Launch</h2>
      <p className="mt-1 text-sm text-muted">One transaction, signed by your wallet{legacy ? "" : " and by the new mint key made in this tab"}. You pay Solana&apos;s rent and fees{legacy ? " and StonkFun's launch payment" : "; there is no launch fee"}.</p>
      <dl className="mt-6 divide-y divide-line/70 rounded-2xl border border-line bg-ink px-4 text-sm">
        <div className="flex items-center justify-between gap-4 py-3"><dt className="text-muted">Coin</dt><dd className="font-medium">{clean(form.name)} <span className="font-mono text-muted">${clean(form.symbol)}</span></dd></div>
        <div className="flex items-center justify-between gap-4 py-3"><dt className="text-muted">Mode</dt><dd>{MODE_COPY[form.mode].title}{form.mode !== "standard" && ` · ${bps(form.taxBps)} holder tax`}</dd></div>
        <div className="flex items-center justify-between gap-4 py-3"><dt className="text-muted">Quote pair</dt><dd>{pair.symbol}</dd></div>
        <div className="flex items-center justify-between gap-4 py-3"><dt className="text-muted">Opens at / graduates at</dt><dd>{usd(pricing.marketCap.startUsd)} / {usd(pricing.marketCap.graduationUsd)}</dd></div>
        {sealed.attestation && <div className="flex items-center justify-between gap-4 py-3"><dt className="text-muted">Mint</dt><dd><Mono value={sealed.attestation.payload.mint} lead={6} tail={6} /></dd></div>}
        <div className="flex items-center justify-between gap-4 py-3"><dt className="text-muted">Creator</dt><dd><Mono value={wallet ?? ""} lead={6} tail={6} /></dd></div>
        <div className="flex items-center justify-between gap-4 py-3"><dt className="text-muted">Seal</dt><dd className="flex items-center gap-1.5 text-gold"><SealMark size={16} />{legacy ? "Signed when the mint is known" : "Signed, ready to publish"}</dd></div>
      </dl>
      <p className="mt-3 text-xs text-muted">Prices move: the curve is sized from StonkFun&apos;s pricing at the moment you press Launch.</p>
      {status && <div className="mt-5"><KeyProgress progress={null} idle={STATUS_TEXT[status] ?? "Working…"} /></div>}
      {warning && (
        <div className="mt-5">
          <Notice title="The dry run failed" action={<Button variant="secondary" size="sm" onClick={() => launch(true)}>Send anyway</Button>}>{warning}</Notice>
        </div>
      )}
      {error && <div className="mt-5"><Notice>{error}</Notice></div>}
      {!signTransaction && <div className="mt-5"><Notice>This wallet cannot sign transactions.</Notice></div>}
      <div className="mt-7 flex justify-between">
        <Button variant="secondary" onClick={onBack} disabled={busy}>Back</Button>
        <Button size="lg" busy={busy} disabled={!wallet || !signTransaction} onClick={() => launch()}>Launch</Button>
      </div>
    </Card>
  );
}

function DoneCard({ done, onRetry, retrying }: { done: Done; onRetry: () => void; retrying: boolean }) {
  return (
    <Card className="p-5 text-center sm:p-8">
      <SealStamp label={done.published ? "Sealed" : "Launched"} />
      <h2 className="mt-4 text-2xl font-bold">{done.attestation.payload.name} is live</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">
        {done.published
          ? "The launch confirmed and your seal is in the public log. StonkFun usually lists a new coin within a minute or two; until it does, the badge reads “Seal pending”."
          : "The launch confirmed, but the seal has not reached the log yet. It is saved in this browser and can be published again."}
      </p>
      {!done.published && (
        <div className="mx-auto mt-5 max-w-lg text-left">
          <Notice title="Seal not published yet" action={<Button size="sm" busy={retrying} onClick={onRetry}>Publish seal</Button>}>{done.publishError}</Notice>
        </div>
      )}
      <dl className="mx-auto mt-6 max-w-lg space-y-2 text-left text-sm">
        <div className="flex justify-between gap-4"><dt className="text-muted">Mint</dt><dd><Mono value={done.mint} lead={6} tail={6} /></dd></div>
        {done.signature && <div className="flex justify-between gap-4"><dt className="text-muted">Transaction</dt><dd><Mono value={done.signature} lead={6} tail={6} /></dd></div>}
        {done.seq !== null && <div className="flex justify-between gap-4"><dt className="text-muted">Log entry</dt><dd><Link href={`/log?entry=${done.seq}`} className="text-gold hover:underline">#{done.seq}</Link></dd></div>}
      </dl>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        <LinkButton href={`/token/${done.mint}`}>Open coin page</LinkButton>
        <LinkButton href={`/verify?mint=${done.mint}`} variant="secondary">Verify the seal</LinkButton>
        <Button variant="secondary" onClick={() => downloadJson(`sigil-proof-${done.mint}.json`, { v: 1, type: "sigil.proof", attestation: done.attestation, log: done.seq !== null ? { seq: done.seq } : null })}>Download proof</Button>
      </div>
    </Card>
  );
}

function PendingSeals() {
  const [pending, setPending] = useState<PendingSeal[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    queueMicrotask(() => setPending(loadPendingSeals()));
  }, []);
  if (pending.length === 0) return null;
  return (
    <div className="mb-6 space-y-2">
      {pending.map((entry) => {
        const { mint, name } = entry.attestation.payload;
        return (
          <Notice key={mint} tone="gold" title={`The seal for ${name} is not in the log yet`} action={
            <Button size="sm" busy={busy === mint} onClick={async () => {
              setBusy(mint);
              setMessage(null);
              try { await publishSeal(entry.attestation, entry.signature); } catch (problem) { setMessage(errorText(problem)); }
              setPending(loadPendingSeals());
              setBusy(null);
            }}>Publish now</Button>
          }>
            It was signed in this browser but did not reach the log. Mint <span className="font-mono text-xs">{short(mint)}</span>.{message && <span className="mt-1 block text-warn">{message}</span>}
          </Notice>
        );
      })}
    </div>
  );
}

export function LaunchView() {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<Form>(START);
  const [sealed, setSealed] = useState<Sealed | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [retrying, setRetrying] = useState(false);

  const { data: stats, error: statsError, mutate: retryStats } = useSWR<Stats>(sf("v1", "stats"));
  const launchLab = stats?.config.launchLabEnabled === true;
  const legacy = !!stats && !launchLab && stats.config.paidLaunchesEnabled === true;
  const { data: pairList } = useSWR<PairList>(stats ? sf("v1", "pairs", launchLab ? { launchable: true, launchLabReady: true } : { launchable: true }) : null);
  const pricingPath = form.thick && !legacy ? "launchlab/thickraise" : "launchlab/pricing";
  const { data: pricing, error: pricingError, isLoading: pricingLoading } = useSWR<Pricing>(
    stats && step >= 1 ? sf("v1", pricingPath, { quoteMint: form.quoteMint }) : null,
    { refreshInterval: 30_000, keepPreviousData: false },
  );
  const pair = pairList?.pairs.find((candidate) => candidate.mint === form.quoteMint);

  // Any change to what the seal covers throws the seal away.
  const set = (changes: Partial<Form>) => {
    setForm((current) => ({ ...current, ...changes }));
    setSealed(null);
  };

  return (
    <>
      <PageHeader title="Launch a sealed coin" lead="Four steps. Your coin launches on StonkFun; your seal proves, with post-quantum signatures, that it came from you." />
      <PendingSeals />
      {statsError && !stats ? (
        <LoadError error={statsError} retry={() => retryStats()} what="StonkFun's launch settings" />
      ) : !stats ? (
        <Card className="p-7"><Skeleton className="h-64 w-full" /></Card>
      ) : !launchLab && !legacy ? (
        <Notice title="Launches are switched off at StonkFun right now">StonkFun reports that neither its LaunchLab path nor its paid launch path is open. Nothing is wrong on your side; try again later.</Notice>
      ) : done ? (
        <DoneCard done={done} retrying={retrying} onRetry={async () => {
          setRetrying(true);
          try {
            const result = await publishSeal(done.attestation, done.signature);
            setDone({ ...done, published: true, publishError: null, seq: result.seq });
          } catch (problem) {
            setDone({ ...done, publishError: errorText(problem) });
          }
          setRetrying(false);
        }} />
      ) : (
        <>
          <Stepper step={step} />
          {step === 0 && <DetailsStep form={form} set={set} onNext={() => setStep(1)} />}
          {step === 1 && <ModeStep form={form} set={set} pairs={pairList?.pairs} pricing={pricing} pricingError={pricingError} pricingLoading={pricingLoading} legacy={legacy} onBack={() => setStep(0)} onNext={() => setStep(2)} />}
          {step === 2 && pair && <SealStep form={form} pair={pair} legacy={legacy} sealed={sealed} onSealed={(next) => { setSealed(next); if (legacy) setStep(3); }} onBack={() => { setSealed(null); setStep(1); }} onNext={() => setStep(3)} />}
          {step === 3 && pair && pricing && sealed && <LaunchStep form={form} pair={pair} pricing={pricing} legacy={legacy} sealed={sealed} onBack={() => setStep(2)} onDone={setDone} />}
          <p className="mt-6 text-center text-xs text-muted">
            The seal makes the launch proof post-quantum. The coin, your wallet and Solana still rely on Ed25519. <Link href="/docs#honest" className="text-gold hover:underline">Read what that means</Link>
          </p>
        </>
      )}
    </>
  );
}
