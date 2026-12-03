import { getLogStore } from "@/lib/log";
import { summarizeEntry } from "@/lib/log/view";
import { fail, HttpError, limit, ok, preflight } from "@/lib/server/http";

export const OPTIONS = preflight;

/** A post-quantum identity: its wallet link, current launch keys, status and history. */
export async function GET(request: Request, context: { params: Promise<{ key: string }> }) {
  try {
    await limit(request, "v1", 120);
    const { key } = await context.params;
    if (!/^[0-9a-f]{64}$/.test(key)) {
      throw new HttpError(400, "invalid_request", "An identity key is 64 lowercase hex characters.");
    }
    const store = await getLogStore();
    const identity = await store.identity(key);
    if (!identity) throw new HttpError(404, "not_found", "This identity is not in the log.");
    const [history, highestLeaf] = await Promise.all([
      store.entries({ limit: 100, order: "desc", identityKey: key }),
      store.highestLeaf(key, identity.epoch),
    ]);
    return ok(
      { identity, nextLeaf: highestLeaf + 1, history: history.map(summarizeEntry) },
      {},
      { cors: true },
    );
  } catch (error) {
    return fail(error, { cors: true });
  }
}
