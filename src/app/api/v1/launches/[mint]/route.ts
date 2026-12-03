import { getDatabase } from "@/lib/log";
import { getLaunch, getLaunchedToken, pins, refreshMarket } from "@/lib/launchpad/registry";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fail, HttpError, limit, ok, preflight } from "@/lib/server/http";

export const OPTIONS = preflight;

const FRESH_MS = 30_000;

/** One coin launched on Sigil. 404 for every other mint except a pinned platform token. */
export async function GET(request: Request, context: { params: Promise<{ mint: string }> }) {
  try {
    await limit(request, "v1", 120);
    const { mint } = await context.params;
    if (!isSolanaAddress(mint)) throw new HttpError(400, "invalid_request", "This is not a Solana address.");
    const db = await getDatabase();
    const [launch, pinnedList] = await Promise.all([getLaunch(db, mint), pins()]);
    const pinned = pinnedList.find((pin) => pin.mint === mint)?.kind ?? null;
    if (!launch || launch.status !== "live") {
      // A pinned platform token has a page here even though it was not launched here.
      if (pinned) return ok({ launch: null, token: null, pinned }, {}, { cors: true });
      throw new HttpError(404, "not_found", "This coin was not launched on Sigil.");
    }
    if (!launch.refreshedAt || Date.now() - Date.parse(launch.refreshedAt) > FRESH_MS) {
      await refreshMarket(db, mint).catch(() => undefined);
    }
    return ok({ launch, token: await getLaunchedToken(db, mint), pinned }, {}, { cors: true });
  } catch (error) {
    return fail(error, { cors: true });
  }
}
