import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Code } from "@/components/code";
import { SealBadge } from "@/components/seal";
import { Card, PageHeader } from "@/components/ui";

export const metadata: Metadata = {
  title: "Docs",
  description: "What a Sigil seal proves, what it does not, how to verify one offline, and the public API.",
};

const SECTIONS = [
  ["honest", "What Sigil does and does not do"],
  ["seal", "How a seal works"],
  ["algorithms", "The four signatures"],
  ["key", "Your key"],
  ["states", "Seal states and copycats"],
  ["launching", "Launching"],
  ["offline", "Verify offline"],
  ["api", "Public API and badge"],
] as const;

function Block({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <Card className="space-y-4 p-5 text-sm leading-relaxed text-muted sm:p-7 [&_strong]:font-medium [&_strong]:text-text">
        <h2 className="text-xl font-semibold text-text">{title}</h2>
        {children}
      </Card>
    </section>
  );
}

const Mono = ({ children }: { children: ReactNode }) => <code className="rounded bg-ink px-1.5 py-0.5 font-mono text-xs text-text">{children}</code>;

function Rows({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="scroll-x overflow-x-auto">
      <table className="w-full min-w-[34rem] text-left text-sm">
        <thead><tr>{head.map((cell) => <th key={cell} className="border-b border-line px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted">{cell}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, at) => <td key={at} className={`border-b border-line/60 px-3 py-2 align-top ${at === 0 ? "whitespace-nowrap" : ""}`}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageHeader title="Docs" lead="What a seal proves, what it does not, and how to check one without trusting this site." />
      <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
        <nav aria-label="On this page" className="lg:sticky lg:top-24 lg:self-start">
          <ul className="scroll-x flex gap-1 overflow-x-auto text-sm lg:flex-col">
            {SECTIONS.map(([id, title]) => <li key={id}><a href={`#${id}`} className="block whitespace-nowrap rounded-lg px-3 py-1.5 text-muted hover:bg-raised hover:text-text lg:whitespace-normal">{title}</a></li>)}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6">
          <Block id="honest" title="What Sigil does and does not do">
            <p className="text-base text-text">
              Sigil makes the <strong>launch proof</strong> post-quantum. It does not make the token, your wallet or Solana post-quantum.
            </p>
            <p>
              A seal is a signed statement, kept off-chain, that says: the creator of this mint, holding this post-quantum identity, launched this coin with this name, ticker, image, mode and quote pair at this time.
              It is signed with four post-quantum signature algorithms, so the statement stays checkable even if elliptic-curve signatures are broken one day.
            </p>
            <p><strong>What stays exactly as it was:</strong></p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>The coin is an ordinary Solana token. Its mint, its pool and every trade are authorised by Ed25519 signatures, like everything else on Solana today.</li>
              <li>Your wallet is not upgraded. Whoever holds its key controls your funds and your creator fees, seal or no seal.</li>
              <li>Nothing is written on chain by Sigil: no custom program, no memo. The proof lives in a public log and as a public file stored under the hash of its contents: on IPFS, or held by Sigil.</li>
              <li>A seal says who launched a coin. It does not say the coin is safe, honest or a good idea.</li>
              <li>The link between a wallet and its post-quantum identity is made once, with the wallet&apos;s Ed25519 signature. That link is the classical step: Sigil cannot make it stronger than the wallet itself. Once made, only the post-quantum key can revoke the identity, so a stolen wallet key cannot quietly replace it.</li>
              <li>The log is run by Sigil. It is append-only and hash-chained so that edits are detectable by anyone who kept an earlier entry hash, but it is not a blockchain and has no independent witnesses yet.</li>
            </ul>
          </Block>

          <Block id="seal" title="How a seal works">
            <ol className="list-decimal space-y-2 pl-5">
              <li><strong>Identity.</strong> Your browser draws 32 random bytes and derives an SLH-DSA-128s key pair from them. Its public key is your identity. It is never derived from a wallet signature.</li>
              <li><strong>Launch keys.</strong> The same seed yields an ML-DSA-65 key, a Falcon-512 key and a WOTS+ Merkle tree of 1,024 one-time keys. The identity key signs a certificate naming them.</li>
              <li><strong>Wallet link.</strong> Your wallet signs your identity key once, and your identity key signs your wallet. Each vouches for the other.</li>
              <li><strong>Seal.</strong> At launch the payload below is signed four times: WOTS+, SLH-DSA-128s, ML-DSA-65 and Falcon-512. All four must verify.</li>
              <li><strong>Publish.</strong> The proof is stored as a public file under the hash of its contents (on IPFS, or held by Sigil) and appended to the transparency log. Each log entry carries the hash of the entry before it.</li>
            </ol>
            <Code label="What a seal signs">{`{
  "v": 1, "type": "sigil.launch", "network": "solana-mainnet",
  "mint": "…", "creator": "…wallet…",
  "name": "…", "ticker": "…",
  "imageHash": "sha256 of the image bytes",
  "mode": "standard | holder-rewards | community",
  "quote": { "mint": "…", "symbol": "SOL" },
  "timestamp": "2026-01-01T00:00:00.000Z",
  "identityKey": "…SLH-DSA public key, hex…", "epoch": 0
}`}</Code>
            <p>
              Every signature is made over <Mono>SIGIL-SIGNED-MESSAGE v1\n</Mono>, the message kind, a newline, then the JSON with keys sorted and no whitespace.
              The <Link href="/log" className="text-gold hover:underline">transparency log</Link> can be audited in your browser: it re-derives every hash in the chain.
            </p>
          </Block>

          <Block id="algorithms" title="The four signatures">
            <p>Two families of mathematics, two algorithms from each. A break in lattice cryptography leaves the hash-based pair standing, and the other way round.</p>
            <Rows
              head={["Algorithm", "Family", "Standard", "Role"]}
              rows={[
                [<strong key="a">SLH-DSA-128s</strong>, "Hash-based", "FIPS 205", "The identity key. Stateless, with no limit on signatures. Signs the launch, the key certificate, updates and revocation."],
                [<strong key="b">WOTS+ with a Merkle tree</strong>, "Hash-based", "SHA-256 only, written for Sigil", "One one-time key per launch, 1,024 per key epoch, proven against a Merkle root the identity certified."],
                [<strong key="c">ML-DSA-65</strong>, "Lattice", "FIPS 204", "Signs the launch and creator updates."],
                [<strong key="d">Falcon-512</strong>, "Lattice (NTRU)", "Being standardised as FN-DSA", "Signs the launch."],
              ]}
            />
            <p>
              SLH-DSA, ML-DSA and Falcon come from the open-source <Mono>@noble/post-quantum</Mono> library. That library has not had an independent security audit, and JavaScript cannot promise constant-time execution.
              The WOTS+ construction is Sigil&apos;s own code. Requiring all four is defence in depth, not a claim that any one of them is beyond doubt.
            </p>
          </Block>

          <Block id="key" title="Your key">
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>It never leaves the tab.</strong> The seed is generated, used and encrypted inside a worker in your browser. No server ever receives it, and Sigil never asks for a wallet private key.</li>
              <li><strong>Passphrase required.</strong> The seed is stored encrypted with AES-256-GCM under a key stretched from your passphrase with scrypt (N = 2<sup>17</sup>). A weak passphrase is the weakest point: use a long one.</li>
              <li><strong>Back it up.</strong> You get a 24-word recovery phrase and an encrypted recovery file. The phrase is the key itself, unencrypted: keep it offline. Lose both and the identity is gone; nobody can reset it.</li>
              <li><strong>One device at a time.</strong> WOTS+ keys are one-time. Sigil tracks which are used in the log and in your browser, and the log refuses a reused one. Sealing from two devices at once can still waste a launch signature, so restore and use one device at a time.</li>
              <li><strong>Rotation.</strong> After 1,024 launches, or whenever you like, rotate to a fresh set of launch keys. The identity stays the same and the rotation is recorded in the log.</li>
              <li><strong>Revocation.</strong> If your key may be exposed, revoke the identity from <Link href="/identity" className="text-gold hover:underline">Your identity</Link>. It is permanent and recorded in the log. Seals made before it remain as history; nothing new can be signed.</li>
            </ul>
          </Block>

          <Block id="states" title="Seal states and copycats">
            <ul className="space-y-3">
              <li><SealBadge state="sealed" /> <span className="ml-2">All four signatures verify, the proof is in the log, and Solana names the same creator wallet. Verify also shows whether the identity has since been revoked.</span></li>
              <li><SealBadge state="pending" /> <span className="ml-2">A valid proof is in the log, and the launch itself has not landed on Solana yet.</span></li>
              <li><SealBadge state="mismatch" /> <span className="ml-2">A proof was filed, but a different wallet launched the coin. Treat it as unsealed.</span></li>
              <li><SealBadge state="unsealed" /> <span className="ml-2">No proof. Every coin launched outside Sigil is unsealed.</span></li>
            </ul>
            <p>
              <strong>Copycat flag.</strong> A coin is flagged when it reuses the name, ticker or image of a sealed coin, has no confirmed seal of its own, and is not older than the coin it resembles.
              Names and tickers are compared after folding case, spacing, punctuation and look-alike character forms; images are compared by exact SHA-256, so a re-encoded image is not caught. Paste any mint into <Link href="/verify" className="text-gold hover:underline">Verify</Link> to check it.
            </p>
          </Block>

          <Block id="launching" title="Launching">
            <p>
              Coins launch on StonkFun&apos;s LaunchLab. Sigil builds the create transaction, shows it to you, and your wallet signs it together with a new mint key made in your browser for that one transaction.
              Sigil charges nothing; you pay Solana&apos;s network rent and fees. Trading, graduation, creator fees and holder rewards are StonkFun&apos;s and follow its rules.
            </p>
            <p>
              <strong>Sigil lists only coins launched through Sigil.</strong> Two platform tokens are pinned on top of Discover and marked as such: Sigil&apos;s own token, and STONK, StonkFun&apos;s. STONK is the one coin shown that was not launched here, so it carries no seal. A coin is listed once the launch Sigil built is on Solana: the mint exists, and its launch pool names the same coin, creator and platform. Only those coins can be sealed.
            </p>
            <p>Modes: <strong>Standard</strong>; <strong>Holder Rewards</strong>, a Token-2022 transfer tax of 1% or 3% that StonkFun pays out to holders; and <strong>Community Mode</strong>. Rates and curve sizes are read live from StonkFun at launch time.</p>
          </Block>

          <Block id="offline" title="Verify offline">
            <p>
              The <Link href="/verify" className="text-gold hover:underline">Verify</Link> page runs every check in your browser, but it is still code served by Sigil.
              To check a seal without trusting this site, download the proof file from Verify or a coin&apos;s page and run the open-source verifier. It is a separate implementation that shares no code with the site.
            </p>
            <Code label="Terminal">{`git clone <this repository> && cd <this repository>/verifier
npm install
node verify.mjs sigil-proof-MINT.json`}</Code>
            <p>
              It needs no network. Exit code 0 means every check passed, 1 means at least one failed. Add <Mono>--json</Mono> for machine-readable output, or <Mono>--log {"https://your-sigil-host"}</Mono> to also ask a Sigil host whether its log still holds the entry.
              It checks the signatures and the log record. It does not check the chain: that a wallet really created a mint is for a Solana explorer to confirm.
            </p>
          </Block>

          <Block id="api" title="Public API and badge">
            <p>Read-only, JSON, CORS enabled, no key. Responses are <Mono>{"{ data, meta }"}</Mono>; errors are <Mono>{"{ error: { code, message } }"}</Mono>. Limit: 120 requests a minute per address; a 429 carries <Mono>Retry-After</Mono>.</p>
            <Rows
              head={["Route", "Returns"]}
              rows={[
                [<Mono key="1">GET /api/v1/attestations/{"{mint}"}</Mono>, "Seal state, every proof filed for the mint with its log position and file address, signed creator updates, and any copycat flag."],
                [<Mono key="2">GET /api/v1/seals?mints=a,b,c</Mono>, "Seal state for up to 100 mints."],
                [<Mono key="3">GET /api/v1/launches</Mono>, <>Coins launched on Sigil. Query: <Mono>q</Mono>, <Mono>sort</Mono> (marketCap, newest, volume), <Mono>mode</Mono>, <Mono>status</Mono>, <Mono>category</Mono>, <Mono>quoteMint</Mono>, <Mono>creator</Mono>, <Mono>page</Mono>, <Mono>pageSize</Mono>.</>],
                [<Mono key="4">GET /api/v1/launches/{"{mint}"}</Mono>, "One coin launched on Sigil. 404 for any other mint."],
                [<Mono key="5">GET /api/v1/stats</Mono>, "Sigil's own totals: launches, seals, creators, graduations, market cap and volume."],
                [<Mono key="6">GET /api/v1/creators/{"{wallet}"}</Mono>, "A creator's identities, launches on Sigil, graduation rate and seals."],
                [<Mono key="7">GET /api/v1/identities/{"{key}"}</Mono>, "One post-quantum identity and its history."],
                [<Mono key="8">GET /api/v1/log</Mono>, <>The transparency log. Query: <Mono>limit</Mono>, <Mono>order</Mono>, <Mono>after</Mono>, <Mono>before</Mono>, <Mono>type</Mono>, <Mono>mint</Mono>, <Mono>wallet</Mono>, <Mono>identity</Mono>, <Mono>include=body</Mono>.</>],
                [<Mono key="9">GET /api/v1/log/{"{seq}"}</Mono>, "One full log entry."],
                [<Mono key="10">GET /api/v1/log/head</Mono>, "The newest entry hash and the entry counts. Keep it to detect any later rewrite."],
                [<Mono key="11">GET /api/v1/stream</Mono>, "Server-sent events: one event per new log entry."],
                [<Mono key="12">GET /api/badge/{"{mint}"}.svg</Mono>, "The seal badge as an image."],
              ]}
            />
            <Code label="Check a coin">{`curl {origin}/api/v1/attestations/MINT`}</Code>
            <p><strong>Badge.</strong> Embed the live seal state of a coin anywhere that shows images. Link it to Verify so people can check it themselves.</p>
            <Code label="HTML">{`<a href="{origin}/verify?mint=MINT">
  <img src="{origin}/api/badge/MINT.svg" alt="Sigil seal status" height="28">
</a>`}</Code>
          </Block>
        </div>
      </div>
    </>
  );
}
