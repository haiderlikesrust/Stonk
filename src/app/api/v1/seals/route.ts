import { getDatabase, getLogStore } from "@/lib/log";
import { creatorLookup } from "@/lib/launchpad/registry";
import { findCopycats, sealSummaries, type CopycatCandidate } from "@/lib/log/service";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fail, HttpError, limit, ok, readJson } from "@/lib/server/http";
import { imageHash } from "@/lib/server/images";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
const MAX = 100;

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });

/** Seal state for up to 100 mints: /api/v1/seals?mints=a,b,c */
export async function GET(request: Request) {
  try {
    await limit(request, "v1", 120);
    const mints = (new URL(request.url).searchParams.get("mints") ?? "").split(",").filter(Boolean);
    if (mints.length === 0 || mints.length > MAX || !mints.every(isSolanaAddress)) {
      throw new HttpError(400, "invalid_request", `Pass 1 to ${MAX} mint addresses, separated by commas.`);
    }
    const store = await getLogStore();
    return ok({ seals: await sealSummaries(store, mints, creatorLookup(await getDatabase())) }, {}, { headers: CORS });
  } catch (error) {
    return fail(error, { cors: true });
  }
}

type TokenInput = { mint?: unknown; name?: unknown; symbol?: unknown; createdAt?: unknown; imageUrl?: unknown };

/**
 * Seal state plus the copycat check for a list of coins. Send what the
 * launchpad says about each coin: { tokens: [{ mint, name, symbol, createdAt, imageUrl }] }.
 */
export async function POST(request: Request) {
  try {
    await limit(request, "v1", 120);
    const body = (await readJson(request, 100_000)) as { tokens?: TokenInput[] };
    const tokens = Array.isArray(body?.tokens) ? body.tokens : [];
    if (tokens.length === 0 || tokens.length > MAX) {
      throw new HttpError(400, "invalid_request", `Send 1 to ${MAX} tokens.`);
    }
    const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
    // Image downloads are bounded per request; hashes already seen come from cache.
    let downloads = tokens.length === 1 ? 1 : 4;
    const candidates: CopycatCandidate[] = [];
    for (const token of tokens) {
      if (!isSolanaAddress(token.mint)) throw new HttpError(400, "invalid_request", "A mint is not a Solana address.");
      const imageUrl = text(token.imageUrl, 500);
      let hash = await imageHash(imageUrl, false);
      if (!hash && imageUrl && downloads > 0) {
        downloads -= 1;
        hash = await imageHash(imageUrl, true);
      }
      candidates.push({
        mint: token.mint,
        name: text(token.name, 100),
        symbol: text(token.symbol, 40),
        createdAt: text(token.createdAt, 40) || null,
        imageHash: hash,
      });
    }
    const store = await getLogStore();
    const [seals, copycats] = await Promise.all([
      sealSummaries(store, candidates.map((candidate) => candidate.mint), creatorLookup(await getDatabase())),
      findCopycats(store, candidates),
    ]);
    return ok({ seals, copycats }, {}, { headers: CORS });
  } catch (error) {
    return fail(error, { cors: true });
  }
}
