"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { errorText } from "@/lib/client/api";
import { downloadJson } from "@/lib/client/download";
import { ago, dateTime, short } from "@/lib/client/format";
import type { Progress } from "@/lib/keys/protocol";
import { fingerprint } from "@/lib/pq/keys";
import { MIN_PASSPHRASE_LENGTH } from "@/lib/pq/keystore";
import { LIMITS } from "@/lib/pq/validate";
import { LEAVES_PER_EPOCH, useIdentity } from "@/components/identity";
import { KeyProgress } from "@/components/progress";
import { SealMark } from "@/components/seal";
import { Button, Card, Chip, Details, Field, Input, Modal, Mono, Notice, PageHeader, ProgressBar, Section, Segmented, SkeletonRows, Textarea } from "@/components/ui";
import { useWalletPicker } from "@/components/wallet";

const ENTRY_LABEL: Record<string, string> = {
  "identity.link": "Linked to wallet",
  "identity.rotate": "Launch keys rotated",
  "identity.revoke": "Identity revoked",
  "launch.attest": "Sealed a launch",
  "creator.update": "Signed an update",
};

/** Runs an async action with a busy flag, live progress and a readable error. */
function useTask() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: (onProgress: (p: Progress) => void) => Promise<void>) => {
    setBusy(true);
    setError(null);
    setProgress(null);
    try {
      await action(setProgress);
      return true;
    } catch (problem) {
      setError(errorText(problem));
      return false;
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  return { busy, progress, error, run, setError };
}

function PassphraseFields({ value, confirm, onValue, onConfirm }: { value: string; confirm: string; onValue: (v: string) => void; onConfirm: (v: string) => void }) {
  const short = value.length > 0 && value.length < MIN_PASSPHRASE_LENGTH;
  const differs = confirm.length > 0 && confirm !== value;
  return (
    <>
      <Field label="Passphrase" error={short ? `Use at least ${MIN_PASSPHRASE_LENGTH} characters.` : null} hint="Encrypts your key in this browser. Sigil cannot reset it: there is no server copy.">
        <Input type="password" autoComplete="new-password" value={value} onChange={(event) => onValue(event.target.value)} />
      </Field>
      <Field label="Repeat passphrase" error={differs ? "The two passphrases differ." : null}>
        <Input type="password" autoComplete="new-password" value={confirm} onChange={(event) => onConfirm(event.target.value)} />
      </Field>
    </>
  );
}

function PhraseGrid({ phrase }: { phrase: string }) {
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {phrase.split(" ").map((word, index) => (
        <li key={index} className="flex items-baseline gap-2 rounded-lg border border-line bg-ink px-2.5 py-1.5 font-mono text-sm">
          <span className="w-5 text-right text-xs text-muted">{index + 1}</span>{word}
        </li>
      ))}
    </ol>
  );
}

function Backup({ phrase, onDone }: { phrase: string; onDone: () => void }) {
  const identity = useIdentity();
  const [saved, setSaved] = useState(false);
  return (
    <Section title="Back up your identity now" hint="These 24 words are your master key. Anyone who has them can sign as you; without them and without your passphrase, the identity is gone for good.">
      <PhraseGrid phrase={phrase} />
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => { const keystore = identity.keystore(); if (keystore) downloadJson(`sigil-recovery-${keystore.identityKey.slice(0, 8)}.json`, keystore); }}>
          Download recovery file
        </Button>
        <p className="text-xs text-muted">The file is encrypted with your passphrase. The words are not: keep them offline.</p>
      </div>
      <label className="mt-5 flex items-start gap-3 text-sm">
        <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[#F5B544]" />
        I wrote the 24 words down, or stored the recovery file somewhere safe.
      </label>
      <Button className="mt-5" disabled={!saved} onClick={onDone}>Continue</Button>
    </Section>
  );
}

function CreateOrRestore({ onPhrase }: { onPhrase: (phrase: string) => void }) {
  const identity = useIdentity();
  const [tab, setTab] = useState<"create" | "phrase" | "file">("create");
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [phrase, setPhrase] = useState("");
  const [file, setFile] = useState<string | null>(null);
  const task = useTask();
  const strong = passphrase.length >= MIN_PASSPHRASE_LENGTH && passphrase === confirm;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    task.run(async (onProgress) => {
      if (tab === "create") onPhrase((await identity.create(passphrase, onProgress)).phrase);
      else if (tab === "phrase") await identity.restore(phrase, passphrase, onProgress);
      else if (file) await identity.importFile(file, passphrase, onProgress);
    });
  };

  return (
    <Section title="Set up your post-quantum identity" hint="One SLH-DSA-128s master key, made from fresh randomness in this browser. It is not derived from your wallet, so breaking your wallet key reveals nothing about it.">
      <Segmented label="Setup method" value={tab} onChange={setTab} options={[{ value: "create", label: "Create new" }, { value: "phrase", label: "Restore from words" }, { value: "file", label: "Restore from file" }]} />
      <form onSubmit={submit} className="mt-5 max-w-lg space-y-4">
        {tab === "phrase" && (
          <Field label="Recovery phrase" hint="24 words, separated by spaces.">
            <Textarea value={phrase} onChange={(event) => setPhrase(event.target.value)} autoComplete="off" spellCheck={false} className="font-mono" />
          </Field>
        )}
        {tab === "file" ? (
          <>
            <Field label="Recovery file" hint="The sigil-recovery-….json file you downloaded.">
              <Input type="file" accept="application/json,.json" className="py-2" onChange={async (event) => setFile((await event.target.files?.[0]?.text()) ?? null)} />
            </Field>
            <Field label="Passphrase" hint="The passphrase this file was encrypted with.">
              <Input type="password" autoComplete="current-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />
            </Field>
          </>
        ) : (
          <PassphraseFields value={passphrase} confirm={confirm} onValue={setPassphrase} onConfirm={setConfirm} />
        )}
        {task.busy && <KeyProgress progress={task.progress} idle="Generating your key…" />}
        {task.error && <Notice>{task.error}</Notice>}
        <Button type="submit" busy={task.busy} disabled={tab === "file" ? !file || !passphrase : !strong || (tab === "phrase" && !phrase.trim())}>
          {tab === "create" ? "Create identity" : "Restore identity"}
        </Button>
      </form>
    </Section>
  );
}

function Unlock() {
  const identity = useIdentity();
  const [passphrase, setPassphrase] = useState("");
  const [confirmForget, setConfirmForget] = useState(false);
  const task = useTask();
  return (
    <Section title="Unlock your identity" hint="Your key is stored encrypted in this browser. The passphrase decrypts it inside a worker in this tab; it is never sent anywhere.">
      <form className="max-w-lg space-y-4" onSubmit={(event) => { event.preventDefault(); task.run((onProgress) => identity.unlock(passphrase, onProgress)).then((ok) => ok && setPassphrase("")); }}>
        <Field label="Passphrase">
          <Input type="password" autoComplete="current-password" autoFocus value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />
        </Field>
        {task.busy && <KeyProgress progress={task.progress} idle="Unlocking…" />}
        {task.error && <Notice>{task.error}</Notice>}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" busy={task.busy} disabled={!passphrase}>Unlock</Button>
          <Button variant="ghost" onClick={() => setConfirmForget(true)}>Use a different identity</Button>
        </div>
      </form>
      <Modal open={confirmForget} onClose={() => setConfirmForget(false)} title="Remove this identity from this browser?">
        <p className="text-sm text-muted">The encrypted key is deleted from this browser only. You can bring it back with your 24 words or your recovery file and passphrase. Without one of those it cannot be recovered.</p>
        <div className="mt-5 flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setConfirmForget(false)}>Keep it</Button>
          <Button variant="danger" onClick={() => identity.forget().then(() => setConfirmForget(false))}>Remove from this browser</Button>
        </div>
      </Modal>
    </Section>
  );
}

function LinkWallet() {
  const identity = useIdentity();
  const { publicKey, signMessage, connected } = useWallet();
  const picker = useWalletPicker();
  const task = useTask();
  const wallet = publicKey?.toBase58();
  return (
    <Section title="Link your wallet" hint="Your wallet signs your identity key once, and your identity key signs your wallet. After that, a seal from this identity counts as coming from this wallet.">
      {!connected || !wallet ? (
        <Button onClick={picker.open}>Connect wallet</Button>
      ) : !signMessage ? (
        <Notice>This wallet cannot sign messages. Use a wallet that supports message signing, such as Phantom, Solflare or Backpack.</Notice>
      ) : (
        <div className="space-y-4">
          <p className="text-sm">Wallet <Mono value={wallet} lead={6} tail={6} /> will be linked to identity <span className="font-mono text-gold">{fingerprint(identity.identityKey ?? "")}</span>.</p>
          <Notice tone="neutral">The wallet shows a plain-text message to sign. It is not a transaction and cannot move funds. One wallet can hold one active identity.</Notice>
          {task.busy && <KeyProgress progress={task.progress} idle="Waiting for your wallet…" />}
          {task.error && <Notice>{task.error}</Notice>}
          <Button busy={task.busy} onClick={() => task.run((onProgress) => identity.linkWallet(wallet, signMessage, onProgress))}>Link this wallet</Button>
        </div>
      )}
    </Section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-line/70 py-2.5 first:border-t-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function Overview() {
  const identity = useIdentity();
  const { info, identityKey, status } = identity;
  const [phrase, setPhrase] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const rotate = useTask();
  const revoke = useTask();
  const reveal = useTask();
  if (!identityKey) return null;
  const record = info?.identity;
  const unlocked = status === "unlocked";
  const active = record?.status === "active";

  return (
    <>
      <Section
        title="Your identity"
        action={unlocked ? <Button variant="secondary" size="sm" onClick={() => identity.lock()}>Lock</Button> : <Chip tone="gold">Locked</Chip>}
      >
        <div className="mb-4 flex items-center gap-4">
          <SealMark size={52} tone={record?.status === "revoked" ? "warn" : unlocked ? "mint" : "gold"} />
          <div className="min-w-0">
            <p className="font-mono text-lg text-gold">{fingerprint(identityKey)}</p>
            <p className="text-xs text-muted">Fingerprint: the first 16 characters of your identity key.</p>
          </div>
        </div>
        <dl>
          <Row label="Identity key (SLH-DSA-128s)"><Mono value={identityKey} lead={12} tail={12} /></Row>
          <Row label="Status">
            {identity.infoLoading && !info ? "Checking the log…" : !record ? <Chip tone="gold">Not linked to a wallet yet</Chip> : active ? <Chip tone="mint">Active</Chip> : <Chip tone="warn">Revoked {ago(record.revokedAt)}</Chip>}
          </Row>
          {record && (
            <>
              <Row label="Linked wallet"><Link href={`/creator/${record.wallet}`} className="font-mono text-xs hover:text-gold">{short(record.wallet, 6, 6)}</Link></Row>
              <Row label="Linked"><span>{dateTime(record.linkedAt)} · <Link className="hover:text-gold" href={`/log?entry=${record.linkedSeq}`}>log entry #{record.linkedSeq}</Link></span></Row>
              <Row label="Launch key epoch">{record.epoch}</Row>
              <Row label="One-time launch keys used">
                <div className="w-48">
                  <p className="mb-1 text-right">{identity.leavesUsed} of {LEAVES_PER_EPOCH.toLocaleString()}</p>
                  <ProgressBar value={identity.leavesUsed / LEAVES_PER_EPOCH} label="One-time keys used" />
                </div>
              </Row>
            </>
          )}
        </dl>
      </Section>

      {unlocked && (
        <Section title="Backup" hint="Keep a copy outside this browser. Clearing site data deletes the encrypted key stored here.">
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" onClick={() => { const keystore = identity.keystore(); if (keystore) downloadJson(`sigil-recovery-${keystore.identityKey.slice(0, 8)}.json`, keystore); }}>Download recovery file</Button>
            <Button variant="secondary" busy={reveal.busy} onClick={() => reveal.run(async () => setPhrase(await identity.revealPhrase()))}>Show 24 recovery words</Button>
          </div>
          {reveal.error && <div className="mt-3"><Notice>{reveal.error}</Notice></div>}
          <Modal open={!!phrase} onClose={() => setPhrase(null)} title="Recovery words" wide>
            <p className="mb-4 text-sm text-muted">Anyone with these words can sign as you. Do not paste them into any website, including this one, unless you are restoring.</p>
            {phrase && <PhraseGrid phrase={phrase} />}
          </Modal>
        </Section>
      )}

      {unlocked && active && (
        <Section title="Key rotation and revocation" hint="Both are signed by your master key and recorded in the public log.">
          <div className="space-y-3">
            <Details summary="Rotate launch keys">
              <p className="text-sm text-muted">Moves to a fresh set of ML-DSA-65, Falcon-512 and WOTS+ keys (epoch {record.epoch + 1}). Your identity key and your past seals stay valid. Do this when your one-time keys run low, or if you think this browser was compromised but your recovery words were not.</p>
              {rotate.busy && <div className="mt-3"><KeyProgress progress={rotate.progress} /></div>}
              {rotate.error && <div className="mt-3"><Notice>{rotate.error}</Notice></div>}
              <Button className="mt-4" variant="secondary" busy={rotate.busy} onClick={() => rotate.run((onProgress) => identity.rotate(onProgress))}>Rotate to epoch {record.epoch + 1}</Button>
            </Details>
            <Details summary={<span className="text-warn">Revoke this identity</span>}>
              <p className="text-sm text-muted">Permanent. The identity can never sign again and its wallet becomes free to link a new one. Seals it already made stay in the log, marked as coming from a revoked identity. Use this if your recovery words leaked.</p>
              <Button className="mt-4" variant="danger" onClick={() => setRevoking(true)}>Revoke…</Button>
            </Details>
          </div>
          <Modal open={revoking} onClose={() => setRevoking(false)} title="Revoke this identity for good?">
            <div className="space-y-4">
              <Field label="Reason" optional hint="Public, recorded in the log.">
                <Input value={reason} maxLength={LIMITS.revokeReason} onChange={(event) => setReason(event.target.value)} placeholder="Recovery words exposed" />
              </Field>
              <Field label="Type REVOKE to confirm">
                <Input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
              </Field>
              {revoke.error && <Notice>{revoke.error}</Notice>}
              <div className="flex justify-end gap-3">
                <Button variant="secondary" onClick={() => setRevoking(false)}>Cancel</Button>
                <Button variant="danger" busy={revoke.busy} disabled={typed !== "REVOKE"} onClick={() => revoke.run(() => identity.revoke(reason)).then((ok) => ok && setRevoking(false))}>Revoke forever</Button>
              </div>
            </div>
          </Modal>
        </Section>
      )}

      {info && info.history.length > 0 && (
        <Section title="History in the log">
          <ul className="divide-y divide-line/70">
            {info.history.map((entry) => (
              <li key={entry.seq} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span>
                  {ENTRY_LABEL[entry.type] ?? entry.type}
                  {entry.label && entry.mint ? <> · <Link href={`/token/${entry.mint}`} className="text-gold hover:underline">{entry.label}</Link></> : entry.label ? ` · ${entry.label}` : ""}
                </span>
                <Link href={`/log?entry=${entry.seq}`} className="text-xs text-muted hover:text-gold">#{entry.seq} · {ago(entry.createdAt)}</Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

export function IdentityView() {
  const identity = useIdentity();
  const [freshPhrase, setFreshPhrase] = useState<string | null>(null);
  const { status, info } = identity;
  return (
    <>
      <PageHeader title="Your identity" lead="A post-quantum signing key that lives in this browser tab and nowhere else. It signs your launches; it never touches your funds." />
      <div className="space-y-6">
        {status === "loading" ? (
          <Card className="p-6"><SkeletonRows rows={3} /></Card>
        ) : freshPhrase ? (
          <Backup phrase={freshPhrase} onDone={() => setFreshPhrase(null)} />
        ) : status === "none" ? (
          <CreateOrRestore onPhrase={setFreshPhrase} />
        ) : (
          <>
            {status === "locked" && <Unlock />}
            {status === "unlocked" && !info && !identity.infoLoading && <LinkWallet />}
            <Overview />
          </>
        )}
        <Notice tone="neutral" title="What this key is, and is not">
          It proves that a launch came from you, using signatures a quantum computer is not expected to forge. It does not
          protect your SOL or your tokens: those are controlled by your wallet&apos;s Ed25519 key, as on all of Solana.
          Sigil never asks for your wallet&apos;s seed phrase or private key.
        </Notice>
      </div>
    </>
  );
}
