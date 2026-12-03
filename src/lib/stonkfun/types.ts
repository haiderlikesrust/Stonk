/** Shapes of the StonkFun responses Sigil reads. Optional fields really are optional upstream. */
export const STONKFUN_SITE = "https://www.stonkfun.xyz";

export type Quote = { mint: string; symbol: string; name?: string; logoUrl?: string; category?: string; categoryLabel?: string };

export type TokenStatus = "new" | "aboutToGraduate" | "graduated";

export type Token = {
  mint: string;
  pool?: string;
  name: string;
  symbol: string;
  quote: Quote;
  creator?: string;
  launchpad?: string;
  mode: "standard" | "reward" | string;
  feeModel?: string;
  quoteOnlyFees?: boolean;
  transferFee?: { bps: number };
  flywheel?: { active: boolean };
  communityMode?: { shareBps: number };
  imageUrl?: string;
  metadataUri?: string;
  links?: { website?: string; twitter?: string; telegram?: string };
  market: {
    priceUsd?: number; marketCapUsd?: number; fdvUsd?: number; volume24hUsd?: number;
    liquidityUsd?: number; priceChange24h?: number; peakMarketCapUsd?: number;
  };
  status: TokenStatus;
  graduationProgress?: number;
  graduatedAt?: string;
  createdAt: string;
};

export type Launch = {
  mint: string; pool?: string; name: string; symbol: string; creator: string;
  quote: { mint: string; symbol: string }; launchpad?: string; mode: string; feeModel?: string;
  transferFee?: { bps: number }; logoUrl?: string;
  startMarketCapUsd?: number; targetMarketCapUsd?: number; createdAt: string;
};

export type Pagination = { page: number; pageSize: number; total: number; totalPages: number };
export type TokenList = { tokens: Token[]; pagination: Pagination };
export type TokenDetail = { token: Token; launch?: Launch | null };

export type Pair = {
  mint: string; symbol: string; name: string; decimals: number; logoUrl?: string;
  category: string; categoryLabel: string; tokenProgram: string;
  launchable: boolean; symbolAmbiguous?: boolean; launchLabReady: boolean; communityMode?: boolean;
};
export type PairList = { pairs: Pair[]; teamRewardsEnabled?: boolean };

export type Stats = {
  network: string;
  tokens: { total: number; graduated: number; aboutToGraduate: number; rewardLaunches: number; totalMarketCapUsd: number; totalVolume24hUsd: number };
  revenue: { totalRevenueUsd: number; totalBuybackUsd: number };
  burns: { totalValueUsdAtBurn: number; burnCount: number };
  config: {
    graduationMarketCapUsd: number; aboutToGraduateMarketCapUsd: number; rewardLaunchesEnabled: boolean;
    pumpLaunchesEnabled: boolean; apiLaunchesEnabled: boolean; devBuysEnabled: boolean;
    paidLaunchesEnabled: boolean; launchLabEnabled: boolean;
  };
};

export type Pricing = {
  quote: { mint: string; symbol: string; decimals: number; tokenProgram: string };
  raise: { raw: string; units: number; basis?: string };
  marketCap: { startUsd: number; graduationUsd: number; graduationMultiple?: number };
  prices: { quoteUsd: number; observedAt: string };
  platform: Record<string, string>;
  allowConfig: { available?: Record<string, boolean | null> };
  curveRule: { admits?: Record<string, boolean | null> };
  modes: { reward?: { transferFeeBps?: number[] } };
  communityMode?: { shareBps?: number; offeredOnThisQuote?: boolean };
};

export type Burns = {
  mint: string;
  totals: { symbol: string; amountTokens: number; valueUsdAtBurn: number; burnCount: number; lastBurnAt?: string } | null;
  burns: { signature: string; symbol: string; amountTokens: number; valueUsdAtBurn?: number; source?: string; burnedAt: string }[];
};

export type Airdrop = { mint: string; airdrop: Record<string, unknown> | null; message?: string };

type Amount = { mint: string; symbol: string; amountRaw: string; amountTokens: number; decimals: number };
export type Fees = {
  mint: string; creator: string | null;
  claimable: { base?: Amount; quote?: Amount; scope?: string } | null;
  reason?: string;
};

export type RewardsSummary = {
  mint: string; mode: string; quote?: { mint: string; symbol: string; decimals: number };
  rewards: { distributedTokens: number; payoutCount: number; walletsPaid?: number; lastPayoutAt?: string } | null;
};
export type RewardsPending = {
  quote?: { symbol: string };
  pending: { queuedTokens: number; inFlightTokens: number; strandedTokens: number; undistributedTokens: number } | null;
};
export type Payout = {
  signature: string; holder: string; assetMint: string; amountTokens: number; createdAt: string;
  amountUsd?: number | null; launchMint?: string;
};
export type Cursor = { limit?: number; order?: string; nextCursor: string | null };
export type PayoutPage = { rows: Payout[]; page: Cursor };

export type RewardLaunchRow = {
  mint: string; asset: { mint: string; symbol: string; decimals: number };
  distributedTokens: number; payoutCount: number; walletsPaid: number; lastPayoutAt?: string;
  distributedUsdAtPayout?: number | null; distributedUsdAtPayoutPartial?: boolean;
};
export type RewardDaily = { days: { date: string; usdAtPayout: number; pricedPayoutCount: number; unpricedPayoutCount: number }[]; valuedThrough?: string };

export type RevenueSummary = {
  totals: {
    totalRevenueUsd: number; stonkQuoteRevenueUsd: number; totalBuybackUsd: number; buybackCount: number;
    stonkBurnedTokens: number; stonkBurnedUsd: number; feeIncomeUsd: number; estimatedVolumeUsd: number; lastBuybackAt?: string;
  };
  config: { platformTokenMint: string; platformFeeRate: number; buybackShare: number };
};
export type RevenueDaily = { days: { date: string; revenueUsd: number; buybackUsd: number; buybackCount: number; burnUsd: number }[] };
export type Buyback = {
  signature: string; quoteSymbol: string; spentTokens: number; spentValueUsd?: number;
  boughtTokens: number; boughtValueUsd?: number; burnSignature?: string; createdAt: string;
};
export type RevenueBurn = { signature: string; mint: string; symbol: string; amountTokens: number; valueUsd?: number; createdAt: string };
export type PlatformToken = { platformTokenMint: string; priceUsd: number; marketCapUsd: number; supplyTokens: number };

export type RecentPool = {
  pool: string; mint: string; quoteMint: string; quoteSymbol: string; quoteLogoUrl?: string; quoteCategory?: string;
  name: string; symbol: string; imageUrl?: string; launchpad?: string; isRewardLaunch?: boolean; transferTaxBps?: number;
  marketCapUsd?: number; volume24hUsd?: number; graduationProgress?: number; status?: string; createdAt: string;
};
export type RecentLaunches = { pools: RecentPool[]; degraded?: boolean; windowMs?: number };

/** Image and logo URLs come back absolute or relative to StonkFun. */
export function assetUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  if (url.startsWith("/")) return `${STONKFUN_SITE}${url}`;
  return /^https:\/\//.test(url) ? url : null;
}
