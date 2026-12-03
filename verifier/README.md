# Sigil offline verifier

Checks a Sigil launch proof on your own machine, without talking to Sigil.

It is a separate implementation from the website. It shares no code with it, only the published formats, so a bug or a lie in the site's own Verify page would not carry over. Its dependencies are the `@noble` cryptography libraries and `@scure/base`.

## Use

```sh
cd verifier
npm install
node verify.mjs sigil-proof-MINT.json
```

Get the proof file from the **Download proof file** button on a coin's page or on Verify. A bare attestation (the JSON pinned to IPFS) works too.

| Option | Effect |
|---|---|
| `--json` | Print a machine-readable result instead of text |
| `--log https://your-sigil-host` | After the offline checks, also ask that host whether its public log still holds this entry. This is the only option that uses the network. |

Exit code `0`: every check passed. `1`: at least one failed. `2`: the file could not be read.

## What it checks

1. The proof is well formed, and its payload, key certificate and wallet link all name the same identity, key epoch and creator.
2. The SLH-DSA-128s identity key certified the launch keys.
3. The WOTS+ one-time signature leads to the certified Merkle root.
4. The SLH-DSA-128s signature over the launch.
5. The ML-DSA-65 signature over the launch.
6. The Falcon-512 signature over the launch.
7. The creator wallet (Ed25519) and the identity signed each other.
8. If the file carries a log record: the record is for this exact proof, and its entry hash follows from it.
9. If the proof was pinned to IPFS as a raw block: the address is the hash of this exact proof.

## What a pass means, and what it does not

A pass means the creator wallet and a post-quantum identity vouched for each other, and that identity signed this exact launch: mint, name, ticker, image hash, mode, quote pair and time.

It does not make the coin, the wallet or Solana post-quantum. It does not check the chain: whether that wallet really created the mint is for a Solana explorer to confirm. It does not tell you whether the identity was revoked later; the site's Verify page and `--log` look at the live log for that.

## Formats

- Signed bytes: `SIGIL-SIGNED-MESSAGE v1\n`, the kind (`launch`, `keycert`, `link`), `\n`, then the JSON with keys sorted and no whitespace.
- WOTS+: n = 32, w = 16, 67 chains, every hash `SHA-256(pubSeed padded to 64 bytes || 16-byte address || input)`, Merkle tree of height 10.
- Log entry hash: `SHA-256("sigil-log-v1\n" + seq + "\n" + prevHash + "\n" + type + "\n" + bodyHash + "\n" + createdAt)`.
