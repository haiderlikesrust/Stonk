import { after } from "next/server";
import { getDatabase, getLogStore } from "@/lib/log";
import { launchpadStats, sweep } from "@/lib/launchpad/registry";
import { fail, limit, ok, preflight } from "@/lib/server/http";

export const OPTIONS = preflight;

/** Sigil's own launchpad figures: coins launched here, their seals and their markets. */
export async function GET(request: Request) {
  try {
    await limit(request, "v1", 120);
    const [db, store] = await Promise.all([getDatabase(), getLogStore()]);
    const [launchpad, log] = await Promise.all([launchpadStats(db), store.counts()]);
    after(() => sweep(db));
    return ok({ launchpad, log }, {}, { cors: true });
  } catch (error) {
    return fail(error, { cors: true });
  }
}
