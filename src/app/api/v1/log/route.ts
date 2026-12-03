import { getLogStore } from "@/lib/log";
import { ENTRY_TYPES, type EntryType } from "@/lib/log/types";
import { summarizeEntry } from "@/lib/log/view";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fail, HttpError, intParam, limit, ok, preflight } from "@/lib/server/http";

export const OPTIONS = preflight;

/** The transparency log, newest first by default. `include=body` adds the signed documents. */
export async function GET(request: Request) {
  try {
    await limit(request, "v1", 120);
    const query = new URL(request.url).searchParams;
    const withBody = query.get("include") === "body";
    const type = query.get("type");
    if (type && !ENTRY_TYPES.includes(type as EntryType)) {
      throw new HttpError(400, "invalid_request", `type must be one of: ${ENTRY_TYPES.join(", ")}`);
    }
    const mint = query.get("mint");
    const wallet = query.get("wallet");
    const identityKey = query.get("identity");
    if (mint && !isSolanaAddress(mint)) throw new HttpError(400, "invalid_request", "mint is not a Solana address.");
    if (wallet && !isSolanaAddress(wallet)) throw new HttpError(400, "invalid_request", "wallet is not a Solana address.");
    if (identityKey && !/^[0-9a-f]{64}$/.test(identityKey)) {
      throw new HttpError(400, "invalid_request", "identity must be 64 lowercase hex characters.");
    }
    const order = query.get("order") === "asc" ? "asc" : "desc";
    const store = await getLogStore();
    const [entries, head] = await Promise.all([
      store.entries({
        limit: intParam(query.get("limit"), 25, 1, withBody ? 20 : 200),
        order,
        afterSeq: query.has("after") ? intParam(query.get("after"), 0, 0, Number.MAX_SAFE_INTEGER) : undefined,
        beforeSeq: query.has("before") ? intParam(query.get("before"), 0, 0, Number.MAX_SAFE_INTEGER) : undefined,
        type: (type as EntryType) || undefined,
        mint: mint || undefined,
        wallet: wallet || undefined,
        identityKey: identityKey || undefined,
      }),
      store.head(),
    ]);
    return ok(
      {
        entries: withBody ? entries : entries.map(summarizeEntry),
        head: head ? { seq: head.seq, entryHash: head.entryHash, createdAt: head.createdAt } : null,
      },
      {},
      { cors: true },
    );
  } catch (error) {
    return fail(error, { cors: true });
  }
}
