import { ed25519 } from "@noble/curves/ed25519.js";
import { toB58, toB64, utf8 } from "@/lib/pq/bytes";
import { prepareEpoch, signKeyCert, signLaunch, signLinkBody, type EpochMaterial } from "@/lib/pq/sign";
import { linkMessage } from "@/lib/pq/verify";
import { identityKeyHex } from "@/lib/pq/keys";
import type { Attestation, IdentityLink, KeyCert, LaunchPayload } from "@/lib/pq/types";

export type TestWallet = { secretKey: Uint8Array; address: string };

export function makeWallet(fill: number): TestWallet {
  const secretKey = new Uint8Array(32).fill(fill);
  return { secretKey, address: toB58(ed25519.getPublicKey(secretKey)) };
}

export const seedOf = (fill: number) => new Uint8Array(32).fill(fill);

const epochCache = new Map<string, EpochMaterial>();

/** Building a WOTS+ tree takes a second or two, so tests share them. */
export function epochFor(seed: Uint8Array, epoch = 0): EpochMaterial {
  const key = `${seed[0]}:${epoch}`;
  let material = epochCache.get(key);
  if (!material) {
    material = prepareEpoch(seed, epoch);
    epochCache.set(key, material);
  }
  return material;
}

export function makeLink(seed: Uint8Array, wallet: TestWallet, issuedAt: string): IdentityLink {
  const half = signLinkBody(seed, wallet.address, issuedAt);
  const walletSignature = ed25519.sign(utf8(linkMessage(half.body)), wallet.secretKey);
  return { ...half, walletSignature: toB64(walletSignature) };
}

export function makePayload(seed: Uint8Array, wallet: TestWallet, overrides: Partial<LaunchPayload> = {}): LaunchPayload {
  return {
    v: 1,
    type: "sigil.launch",
    network: "solana-mainnet",
    mint: makeWallet(200).address,
    creator: wallet.address,
    name: "Signet Coin",
    ticker: "SGNT",
    imageHash: "ab".repeat(32),
    mode: "standard",
    quote: { mint: "So11111111111111111111111111111111111111112", symbol: "SOL" },
    timestamp: new Date().toISOString(),
    identityKey: identityKeyHex(seed),
    epoch: 0,
    ...overrides,
  };
}

export type TestIdentity = {
  seed: Uint8Array;
  wallet: TestWallet;
  material: EpochMaterial;
  keyCert: KeyCert;
  link: IdentityLink;
  seal: (overrides?: Partial<LaunchPayload>, leaf?: number) => Attestation;
};

export function makeIdentity(seedFill: number, walletFill: number): TestIdentity {
  const seed = seedOf(seedFill);
  const wallet = makeWallet(walletFill);
  const material = epochFor(seed, 0);
  const issuedAt = new Date().toISOString();
  const keyCert = signKeyCert(seed, material, issuedAt);
  const link = makeLink(seed, wallet, issuedAt);
  let nextLeaf = 0;
  return {
    seed,
    wallet,
    material,
    keyCert,
    link,
    seal: (overrides = {}, leaf = nextLeaf++) =>
      signLaunch(seed, material, makePayload(seed, wallet, overrides), leaf, keyCert, link),
  };
}
