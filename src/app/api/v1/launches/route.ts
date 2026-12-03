import { after } from "next/server";
import { getDatabase } from "@/lib/log";
import { launchFacets, listLaunches, pinnedTokens, sweep } from "@/lib/launchpad/registry";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fail, HttpError, intParam, limit, ok, preflight } from "@/lib/server/http";

export const OPTIONS = preflight;

/**
 * The coins launched on Sigil, plus `pinned`: Sigil's own platform token (once
 * set) and StonkFun's, the one coin shown that was not launched here. Query: q, sort (marketCap | newest | volume),
 * mode (standard | reward | community), status (new | aboutToGraduate |
 * graduated), category, quoteMint, creator, page, pageSize.
 */
export async function GET(request: Request) {
  try {
    await limit(request, "v1", 120);
    const params = new URL(request.url).searchParams;
    const text = (name: string, max = 80) => (params.get(name) ?? "").slice(0, max) || undefined;
    const creator = text("creator");
    if (creator && !isSolanaAddress(creator)) throw new HttpError(400, "invalid_request", "creator is not a Solana address.");
    const db = await getDatabase();
    const [list, quotes, pinned] = await Promise.all([
      listLaunches(db, {
        q: text("q"), sort: text("sort"), mode: text("mode"), status: text("status"), category: text("category"),
        quoteMint: text("quoteMint"), creator,
        page: intParam(params.get("page"), 1, 1, 10_000),
        pageSize: intParam(params.get("pageSize"), 24, 1, 100),
      }),
      launchFacets(db),
      pinnedTokens(db),
    ]);
    // Keep market figures fresh without making this request wait for StonkFun.
    after(() => sweep(db));
    return ok({ ...list, quotes, pinned }, {}, { cors: true });
  } catch (error) {
    return fail(error, { cors: true });
  }
}
