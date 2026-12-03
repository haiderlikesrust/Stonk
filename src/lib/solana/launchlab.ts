/**
 * Builds the LaunchLab "create" transaction exactly as StonkFun's developer
 * guide describes it. Server side only (the Raydium SDK is large); the browser
 * receives an unsigned transaction, checks it, and signs it there.
 */
import { ComputeBudgetProgram, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import {
  getPdaLaunchpadAuth,
  getPdaLaunchpadConfigId,
  getPdaLaunchpadPoolId,
  getPdaLaunchpadVaultId,
  getPdaPlatformAllowConfig,
  getPdaPlatformCurveRule,
  initializeWithToken2022,
} from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";
import type { LaunchMode } from "@/lib/pq/types";
import {
  LAUNCH_COMPUTE_UNITS,
  LAUNCHLAB_PROGRAM_ID,
  MAX_PRIORITY_MICRO_LAMPORTS,
  PLATFORM_KEY,
  TOKEN_2022_PROGRAM_ID,
} from "./constants";

type PlatformKey = "standard" | "reward" | "community";
type PerMode<T> = Partial<Record<PlatformKey, T>>;

/** The parts of GET /launchlab/pricing and /launchlab/thickraise this builder reads. */
export type LaunchPricing = {
  quote: { mint: string; symbol: string; decimals: number; tokenProgram: string };
  raise: { raw: string; units: number; minimumRaw?: string; basis?: string };
  marketCap: { startUsd: number; graduationUsd: number; graduationMultiple?: number };
  prices: { quoteUsd: number; observedAt: string };
  curve: {
    programId: string; configId: string; curveType: string; migrateType: string; baseDecimals: number;
    supply: string; totalSellA: string; cpmmCreatorFeeOn: number;
    vesting?: { totalLockedAmount: string; cliffPeriod: string; unlockPeriod: string };
  };
  platform: PerMode<string>;
  allowConfig: PerMode<string> & { available?: PerMode<boolean | null> };
  curveRule: PerMode<string> & { admits?: PerMode<boolean | null> };
  modes: { reward?: { transferFeeBps?: number[] } };
  communityMode?: { shareBps?: number; offeredOnThisQuote?: boolean };
};

export type LaunchPair = { mint: string; symbol: string; tokenProgram: string; launchable: boolean; launchLabReady: boolean; communityMode?: boolean; category?: string };

export type LaunchRequest = {
  creator: string;
  mint: string;
  name: string;
  symbol: string;
  uri: string;
  mode: LaunchMode;
  /** Holder tax in basis points. Required for holder-rewards and community, forbidden for standard. */
  taxBps?: number;
  priorityMicroLamports?: number;
};

export class LaunchBuildError extends Error {
  constructor(
    public code: "invalid_request" | "unavailable" | "mismatch",
    message: string,
  ) {
    super(message);
  }
}

const bad = (message: string): never => {
  throw new LaunchBuildError("invalid_request", message);
};

function key(value: string, what: string): PublicKey {
  try {
    return new PublicKey(value);
  } catch {
    return bad(`${what} is not a Solana address.`);
  }
}

const bytes = (text: string) => new TextEncoder().encode(text).length;

export type BuiltLaunch = {
  instructions: TransactionInstruction[];
  pool: string;
  platform: string;
  platformKey: PlatformKey;
  programId: string;
  taxBps: number;
};

export function buildLaunchInstructions(request: LaunchRequest, pair: LaunchPair, pricing: LaunchPricing): BuiltLaunch {
  const platformKey = PLATFORM_KEY[request.mode] ?? bad("Unknown launch mode.");
  const name = request.name;
  const symbol = request.symbol;
  if (!name || name !== name.trim() || bytes(name) > 32) bad("The name must be 1 to 32 bytes.");
  if (!symbol || symbol !== symbol.trim() || bytes(symbol) > 10) bad("The ticker must be 1 to 10 bytes.");
  if (!/^https:\/\/\S{1,190}$/.test(request.uri) && !/^http:\/\/localhost[:/]\S{1,180}$/.test(request.uri)) {
    bad("The metadata link must be an https:// URL of at most 200 characters.");
  }

  if (!pair.launchable || !pair.launchLabReady) {
    throw new LaunchBuildError("unavailable", `${pair.symbol} is not launchable through LaunchLab right now.`);
  }
  if (pair.mint !== pricing.quote.mint) throw new LaunchBuildError("mismatch", "The pricing answer is for a different quote token.");
  if (pricing.curve.programId !== LAUNCHLAB_PROGRAM_ID) {
    throw new LaunchBuildError("mismatch", "StonkFun named a LaunchLab program Sigil does not recognise. Nothing was built.");
  }
  if (pricing.curve.curveType !== "ConstantCurve" || pricing.curve.migrateType !== "cpmm") {
    throw new LaunchBuildError("mismatch", "StonkFun published a curve shape Sigil does not know how to build.");
  }
  const vesting = pricing.curve.vesting;
  if (vesting && [vesting.totalLockedAmount, vesting.cliffPeriod, vesting.unlockPeriod].some((value) => value !== "0")) {
    throw new LaunchBuildError("mismatch", "StonkFun published a vesting schedule Sigil does not know how to build.");
  }

  const taxed = platformKey !== "standard";
  const tiers = pricing.modes.reward?.transferFeeBps ?? [];
  let taxBps = 0;
  if (taxed) {
    taxBps = request.taxBps ?? 0;
    if (!tiers.includes(taxBps)) {
      bad(`The holder tax must be one of the rates StonkFun publishes: ${tiers.map((bps) => `${bps / 100}%`).join(", ") || "none right now"}.`);
    }
  } else if (request.taxBps) {
    bad("A standard launch carries no transfer tax.");
  }
  if (platformKey === "community" && !(pricing.communityMode?.offeredOnThisQuote ?? pair.communityMode)) {
    throw new LaunchBuildError("unavailable", `Community Mode is not offered on ${pair.symbol}.`);
  }

  const platformAddress = pricing.platform[platformKey];
  const allowAddress = pricing.allowConfig[platformKey];
  const ruleAddress = pricing.curveRule[platformKey];
  if (!platformAddress || !allowAddress || !ruleAddress) {
    throw new LaunchBuildError("unavailable", "StonkFun does not offer this mode on this quote token right now.");
  }
  if (pricing.allowConfig.available?.[platformKey] !== true) {
    throw new LaunchBuildError("unavailable", `This mode is not open on ${pair.symbol} right now. Pick another quote token or mode.`);
  }
  if (pricing.curveRule.admits && pricing.curveRule.admits[platformKey] !== true) {
    throw new LaunchBuildError("unavailable", "The platform's on-chain rule does not admit this launch shape right now.");
  }

  const programId = new PublicKey(pricing.curve.programId);
  const platformId = key(platformAddress, "The platform id");
  const quoteMint = key(pair.mint, "The quote mint");
  const creator = key(request.creator, "The creator wallet");
  const mint = key(request.mint, "The mint");
  const quoteProgram = key(pair.tokenProgram, "The quote token program");
  if (pair.tokenProgram !== pricing.quote.tokenProgram) {
    throw new LaunchBuildError("mismatch", "The pair list and the pricing answer disagree about the quote token program.");
  }

  // Derive every account ourselves and stop if StonkFun's answer differs.
  const configId = getPdaLaunchpadConfigId(programId, quoteMint, 0, 0).publicKey;
  const allowConfigId = getPdaPlatformAllowConfig(programId, platformId, configId).publicKey;
  const curveRuleId = getPdaPlatformCurveRule(programId, platformId, configId).publicKey;
  if (
    configId.toBase58() !== pricing.curve.configId ||
    allowConfigId.toBase58() !== allowAddress ||
    curveRuleId.toBase58() !== ruleAddress
  ) {
    throw new LaunchBuildError("mismatch", "The accounts Sigil derived differ from StonkFun's pricing answer. Nothing was built.");
  }

  const raise = new BN(pricing.raise.raw);
  if (raise.lten(0)) throw new LaunchBuildError("mismatch", "StonkFun published an empty raise.");
  const { publicKey: poolId } = getPdaLaunchpadPoolId(programId, mint, quoteMint);

  const instruction = initializeWithToken2022(
    programId,
    creator, // payer
    creator, // creator: the wallet fees are forwarded to
    configId,
    platformId,
    getPdaLaunchpadAuth(programId).publicKey,
    poolId,
    mint,
    quoteMint,
    getPdaLaunchpadVaultId(programId, poolId, mint).publicKey,
    getPdaLaunchpadVaultId(programId, poolId, quoteMint).publicKey,
    quoteProgram,
    pricing.curve.baseDecimals,
    name,
    symbol,
    request.uri,
    {
      type: "ConstantCurve",
      supply: new BN(pricing.curve.supply),
      totalSellA: new BN(pricing.curve.totalSellA),
      totalFundRaisingB: raise,
      migrateType: "cpmm",
    },
    new BN(0),
    new BN(0),
    new BN(0),
    pricing.curve.cpmmCreatorFeeOn,
    // The SDK's own key names, typo included. A key it does not know is ignored
    // and the mint gets a zero-rate tax extension that collects nothing.
    taxed ? { transferFeeBasePoints: taxBps, maxinumFee: new BN("1000000000000000") } : undefined,
  );

  // Account 10 is the base token program (always Token-2022), 11 the quote token program.
  if (instruction.keys[10]?.pubkey.toBase58() !== TOKEN_2022_PROGRAM_ID || !instruction.keys[11]?.pubkey.equals(quoteProgram)) {
    throw new LaunchBuildError("mismatch", "The Raydium SDK's account layout changed. Nothing was built.");
  }
  if (instruction.keys.some((meta) => meta.pubkey.equals(allowConfigId) || meta.pubkey.equals(curveRuleId))) {
    throw new LaunchBuildError("mismatch", "The Raydium SDK's account layout changed. Nothing was built.");
  }
  // Allow-config, then curve-rule LAST, both read-only.
  instruction.keys.push({ pubkey: allowConfigId, isSigner: false, isWritable: false });
  instruction.keys.push({ pubkey: curveRuleId, isSigner: false, isWritable: false });

  const signers = instruction.keys.filter((meta) => meta.isSigner).map((meta) => meta.pubkey.toBase58());
  if (new Set(signers).size !== 2 || !signers.includes(request.creator) || !signers.includes(request.mint)) {
    throw new LaunchBuildError("mismatch", "The create instruction asks for signers other than the creator and the new mint.");
  }

  const priority = request.priorityMicroLamports ?? 0;
  if (!Number.isInteger(priority) || priority < 0 || priority > MAX_PRIORITY_MICRO_LAMPORTS) bad("The priority fee is out of range.");
  const instructions = [ComputeBudgetProgram.setComputeUnitLimit({ units: LAUNCH_COMPUTE_UNITS })];
  if (priority > 0) instructions.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priority }));
  instructions.push(instruction);

  return {
    instructions,
    pool: poolId.toBase58(),
    platform: platformAddress,
    platformKey,
    programId: pricing.curve.programId,
    taxBps,
  };
}

/** The unsigned transaction, ready for the creator wallet and the new mint key to sign in the browser. */
export function buildLaunchTransaction(
  built: BuiltLaunch,
  creator: string,
  recent: { blockhash: string; lastValidBlockHeight: number },
): Transaction {
  const transaction = new Transaction();
  transaction.add(...built.instructions);
  transaction.feePayer = new PublicKey(creator);
  transaction.recentBlockhash = recent.blockhash;
  transaction.lastValidBlockHeight = recent.lastValidBlockHeight;
  return transaction;
}
