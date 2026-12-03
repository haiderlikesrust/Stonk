/**
 * Every StonkFun endpoint Sigil is allowed to reach, with how long a read may
 * be reused. Paths are relative to /api/public/v1 ("v1") or /api/v2 ("v2").
 * Nothing outside this table is proxied.
 */
export type Bucket = "v1" | "v1-launch-prepare" | "v1-claim-prepare" | "v2" | "v2-heavy";

export type ReadRoute = {
  api: "v1" | "v2";
  pattern: RegExp;
  /** Seconds a response is served without asking upstream again. */
  ttl: number;
  bucket: Bucket;
};

const MINT = "[1-9A-HJ-NP-Za-km-z]{32,44}";
const SIGNATURE = "[1-9A-HJ-NP-Za-km-z]{64,90}";
const route = (api: "v1" | "v2", path: string, ttl: number, bucket?: Bucket): ReadRoute => ({
  api,
  pattern: new RegExp(`^${path.replace(/:mint/g, MINT).replace(/:signature/g, SIGNATURE)}$`),
  ttl,
  bucket: bucket ?? api,
});

export const READ_ROUTES: ReadRoute[] = [
  route("v1", "tokens", 15),
  route("v1", "tokens/:mint", 10),
  route("v1", "tokens/:mint/burns", 30),
  route("v1", "tokens/:mint/airdrop", 300),
  route("v1", "tokens/:mint/fees", 15),
  route("v1", "tokens/:mint/backing", 60),
  route("v1", "launches", 15),
  route("v1", "launches/:signature", 2),
  route("v1", "pairs", 120),
  route("v1", "stats", 30),
  route("v1", "revenue/history", 300),
  route("v1", "launchlab/platforms", 60),
  route("v1", "launchlab/pricing", 15),
  route("v1", "launchlab/thickraise", 15),
  route("v2", "launches/recent", 10),
  route("v2", "launches/:mint", 10),
  route("v2", "tokens/:mint/socials", 120),
  route("v2", "tokens/:mint/rewards", 30),
  route("v2", "tokens/:mint/rewards/holders", 30),
  route("v2", "tokens/:mint/rewards/fee-recipients", 30),
  route("v2", "tokens/:mint/rewards/pending", 15),
  route("v2", "tokens/:mint/rewards/payouts", 15),
  route("v2", "rewards/launches", 30),
  route("v2", "rewards/payouts", 15),
  route("v2", "rewards/daily", 120),
  route("v2", "revenue/summary", 60, "v2-heavy"),
  route("v2", "revenue/daily", 120),
  route("v2", "revenue/buybacks", 30),
  route("v2", "revenue/burns", 30),
  route("v2", "revenue/platform-token", 30),
  route("v2", "revenue/platform-token/history", 300),
  route("v2", "revenue/platform-token/split", 60, "v2-heavy"),
];

export type WriteRoute = { pattern: RegExp; bucket: Bucket; maxBytes: number };

/** POST endpoints. Never cached, and only these four. */
export const WRITE_ROUTES: WriteRoute[] = [
  { pattern: new RegExp(`^tokens/${MINT}/fees/claim/prepare$`), bucket: "v1-claim-prepare", maxBytes: 4_096 },
  { pattern: new RegExp(`^tokens/${MINT}/fees/claim/submit$`), bucket: "v1", maxBytes: 16_384 },
  { pattern: /^launches\/prepare$/, bucket: "v1-launch-prepare", maxBytes: 8_000_000 },
  { pattern: /^launches\/submit$/, bucket: "v1", maxBytes: 8_000_000 },
];

/** Query parameters that may be forwarded. Anything else is dropped. */
export const QUERY_PARAMS = new Set([
  "q", "sort", "mode", "status", "quoteMint", "category", "page", "pageSize", "limit", "creator",
  "since", "launchable", "launchLabReady", "communityMode", "order", "cursor", "asset", "source",
]);
