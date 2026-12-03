import { isSolanaAddress } from "@/lib/pq/bytes";
import { LAUNCH_MODES, type LaunchMode } from "@/lib/pq/types";
import { fail, HttpError, limit, ok, readJson } from "@/lib/server/http";
import {
  buildLaunchInstructions,
  buildLaunchTransaction,
  LaunchBuildError,
  type LaunchPair,
  type LaunchPricing,
} from "@/lib/solana/launchlab";
import { rpc, RpcError } from "@/lib/solana/rpc";
import { sfRead } from "@/lib/stonkfun/server";
import { getDatabase } from "@/lib/log";
import { addressInUse, getLaunch, recordBuild } from "@/lib/launchpad/registry";

type Body = {
  creator?: unknown; mint?: unknown; quoteMint?: unknown; name?: unknown; symbol?: unknown; uri?: unknown;
  mode?: unknown; taxBps?: unknown; curve?: unknown; priorityMicroLamports?: unknown;
};

type Simulation = { value: { err: unknown; logs?: string[] | null; unitsConsumed?: number } };

/** Turns the most common simulation failures into a sentence a person can act on. */
function explain(err: unknown, logs: string[]): string {
  const text = `${JSON.stringify(err)} ${logs.join(" ")}`;
  if (/AccountNotFound|insufficient lamports|insufficient funds|InsufficientFundsForRent|"Custom":1[,}\]]/.test(text)) {
    return "This wallet does not hold enough SOL to pay the network rent and fees for a launch (about 0.03 SOL).";
  }
  if (/6018/.test(text)) return "The platform refused this quote token for this mode right now.";
  if (/6025|CurveParamNotMatchPlatformRule/.test(text)) return "The platform's launch rule changed while you were filling in the form. Go back one step and try again.";
  if (/BlockhashNotFound/.test(text)) return "The network moved on while building. Try again.";
  return "The network's dry run rejected this launch. Nothing was sent.";
}

/**
 * Builds the unsigned LaunchLab create transaction. The browser generated the
 * mint key and sends only its public half; this route never sees a secret and
 * signs nothing.
 */
export async function POST(request: Request) {
  try {
    await limit(request, "launch-build", 12);
    const body = (await readJson(request, 8_000)) as Body;
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    if (!isSolanaAddress(body.creator) || !isSolanaAddress(body.mint) || !isSolanaAddress(body.quoteMint)) {
      throw new HttpError(400, "invalid_request", "creator, mint and quoteMint must be Solana addresses.");
    }
    if (!LAUNCH_MODES.includes(body.mode as LaunchMode)) throw new HttpError(400, "invalid_request", "Unknown launch mode.");
    const mode = body.mode as LaunchMode;
    const thick = body.curve === "thick";
    if (thick && mode === "community") {
      throw new HttpError(400, "invalid_request", "The $20K-start curve is offered for Standard and Holder Rewards only.");
    }

    // A launch needs a fresh mint address. This also keeps anyone from listing
    // a coin that already exists as if it had been launched here.
    const db = await getDatabase();
    if ((await getLaunch(db, body.mint))?.status === "live" || (await addressInUse(body.mint))) {
      throw new HttpError(409, "conflict", "This mint address is already in use on Solana. If your launch went through, open the coin's page. Otherwise seal again to get a fresh address.");
    }

    const [{ data: stats }, { data: pairs }, { data: pricing }] = await Promise.all([
      sfRead<{ config?: { launchLabEnabled?: boolean } }>("v1", "stats"),
      sfRead<{ pairs: LaunchPair[] }>("v1", "pairs", { launchable: "true", launchLabReady: "true" }),
      sfRead<LaunchPricing>("v1", thick ? "launchlab/thickraise" : "launchlab/pricing", { quoteMint: body.quoteMint }),
    ]);
    if (stats.config?.launchLabEnabled === false) {
      throw new HttpError(503, "service_unavailable", "StonkFun has LaunchLab launches switched off right now.");
    }
    const pair = pairs.pairs.find((candidate) => candidate.mint === body.quoteMint);
    if (!pair) throw new HttpError(409, "conflict", "That quote token is not launchable through LaunchLab right now.");

    const built = buildLaunchInstructions(
      {
        creator: body.creator,
        mint: body.mint,
        name: text(body.name),
        symbol: text(body.symbol),
        uri: text(body.uri),
        mode,
        taxBps: typeof body.taxBps === "number" ? body.taxBps : undefined,
        priorityMicroLamports: typeof body.priorityMicroLamports === "number" ? body.priorityMicroLamports : undefined,
      },
      pair,
      pricing,
    );

    const recent = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [
      { commitment: "confirmed" },
    ]);
    const transaction = buildLaunchTransaction(built, body.creator, recent.value);
    const encoded = transaction.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");

    // A dry run, so a launch that cannot land fails here and not after the wallet prompt.
    let simulation: { ok: boolean; message: string | null; unitsConsumed: number | null; logs: string[] } | null = null;
    try {
      const result = await rpc<Simulation>("simulateTransaction", [
        encoded,
        { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" },
      ]);
      const logs = result.value.logs ?? [];
      simulation = {
        ok: result.value.err === null,
        message: result.value.err === null ? null : explain(result.value.err, logs),
        unitsConsumed: result.value.unitsConsumed ?? null,
        logs: logs.slice(-12),
      };
    } catch {
      simulation = null; // The dry run is a courtesy; the wallet simulates again before signing.
    }

    // Only coins whose launch Sigil built are listed on Sigil. This note becomes
    // a listing once the mint exists on chain.
    await recordBuild(db, {
      mint: body.mint, creator: body.creator, name: text(body.name).trim(), symbol: text(body.symbol).trim(),
      metadataUri: text(body.uri), mode, taxBps: built.taxBps || null, quoteMint: pair.mint, quoteSymbol: pair.symbol,
      quoteCategory: pair.category ?? null, pool: built.pool, platform: built.platform,
    });

    return ok({
      transaction: encoded,
      blockhash: recent.value.blockhash,
      lastValidBlockHeight: recent.value.lastValidBlockHeight,
      mint: body.mint,
      pool: built.pool,
      programId: built.programId,
      platform: built.platform,
      platformKey: built.platformKey,
      taxBps: built.taxBps,
      quote: { mint: pair.mint, symbol: pair.symbol },
      raise: pricing.raise,
      marketCap: pricing.marketCap,
      pricedAt: pricing.prices.observedAt,
      simulation,
    });
  } catch (error) {
    if (error instanceof LaunchBuildError) {
      const status = error.code === "invalid_request" ? 400 : error.code === "unavailable" ? 409 : 502;
      return fail(new HttpError(status, error.code === "invalid_request" ? "invalid_request" : "conflict", error.message));
    }
    if (error instanceof RpcError) {
      return fail(new HttpError(503, "service_unavailable", `${error.message} Try again.`, error.retryAfterSeconds));
    }
    return fail(error);
  }
}
