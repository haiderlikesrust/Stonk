# Sigil

**Every launch, sealed.** A launchpad on Solana that launches coins through [StonkFun](https://www.stonkfun.xyz) and gives each launch a post-quantum proof of who launched it.

> Sigil makes the **launch proof** post-quantum. It does not make the token, the wallet or Solana post-quantum: those still rely on Ed25519, like everything else on Solana today. A seal says who launched a coin, not that the coin is a good idea.

## What it does

- **Launch** a coin on StonkFun's LaunchLab in four steps: details, mode and quote pair, seal, launch. Standard, Holder Rewards (Token-2022 transfer tax) and Community Mode, against any launchable quote pair.
- **Seal** each launch with four signatures from two families of mathematics: WOTS+ under a Merkle tree and SLH-DSA-128s (hash-based), ML-DSA-65 and Falcon-512 (lattice). All four must verify.
- **Identity**: an SLH-DSA-128s master key made from fresh browser randomness, encrypted with a required passphrase, backed up as a 24-word phrase and a recovery file. The wallet signs it once to link the two.
- **Transparency log**: every link, seal, creator update, key rotation and revocation is appended to a public hash-chained log in Postgres, and each proof is pinned to IPFS (or kept in the site's own database: see `SIGIL_FILE_STORE`). No custom on-chain program and no memo.
- **Verify** any mint in the browser, step by step, or offline with the standalone [`verifier/`](verifier/README.md).
- **Discover** lists only coins launched through Sigil: a coin appears once the launch Sigil built is on Solana, checked against the chain itself (the mint, and a LaunchLab pool naming the same coin, creator and platform). Two platform tokens are pinned on top: Sigil's own (set `SIGIL_TOKEN_MINT` once it exists) and StonkFun's, STONK.
- Also: copycat flags, creator profiles, signed creator updates, creator fee claims, watchlists and alerts, a public read API and an embeddable badge.

Secret keys never leave the browser tab. The server never asks for, receives or stores a private key: it builds unsigned transactions, and re-verifies public, already-signed proofs before logging them.

## Run it

```sh
npm install
npm run dev
```

With no configuration, development uses an embedded Postgres in `.data/`, an in-memory cache and a local stand-in for IPFS. Copy [`.env.example`](.env.example) to `.env.local` to point it at real services.

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | Cryptography, log, registry, transaction-builder and verifier tests |
| `npm run lint` / `npm run typecheck` | Static checks |
| `npx tsx scripts/dry-run-launch.ts` | Simulates the launch transaction for every mode against mainnet. Sends nothing. |

Set `TEST_DATABASE_URL` to an empty Postgres database to run the log and registry tests against real Postgres as well as the embedded engine.

## Deploy

One Docker image and your own Postgres, on Dokploy: see [`docs/DOKPLOY.md`](docs/DOKPLOY.md). Redis is optional.

## Layout

| Path | What lives there |
|---|---|
| `src/lib/pq/` | Keys, canonical JSON, WOTS+, signing, verification, the encrypted keystore |
| `src/lib/keys/` | The Web Worker that holds the unlocked key, and browser storage of the encrypted one |
| `src/lib/log/` | The transparency log: rules, hash chain, Postgres store |
| `src/lib/launchpad/` | The registry of coins launched through Sigil |
| `src/lib/solana/` | The LaunchLab create-transaction builder |
| `src/lib/stonkfun/` | The cached, rate-limit-aware StonkFun client |
| `src/app/api/` | API routes; `api/v1/` is the public read API |
| `src/views/`, `src/components/` | Pages and UI |
| `verifier/` | The standalone offline verifier |
| `deploy/`, `Dockerfile`, `docs/` | Deployment |

## Known limits

- StonkFun's paid launch path (`/launches/prepare` and `/launches/submit`) is switched off upstream and answers 503. Sigil launches through LaunchLab instead; the paid path is implemented but has never run against the live service.
- There is no developer buy at launch on the LaunchLab path.
- The post-quantum library (`@noble/post-quantum`) has not had an independent security audit, and the WOTS+ construction is Sigil's own. Requiring all four signatures is defence in depth.
- The log is run by whoever runs the site. It is tamper-evident, not a blockchain.
