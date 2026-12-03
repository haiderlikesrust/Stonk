import { NextResponse } from "next/server";
import { fail, HttpError, limit, readJson } from "@/lib/server/http";

const RPC_URL = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";

/** Only what a launch or a fee claim needs. Keeps the RPC key private and useless for anything else. */
const METHODS = new Set([
  "getLatestBlockhash", "sendTransaction", "simulateTransaction", "getSignatureStatuses",
  "getBalance", "getAccountInfo", "getMultipleAccounts", "getMinimumBalanceForRentExemption",
  "getBlockHeight", "getSlot", "getTransaction", "getTokenAccountBalance", "getTokenAccountsByOwner",
  "getFeeForMessage", "getRecentPrioritizationFees", "getGenesisHash", "getVersion", "getEpochInfo",
  "isBlockhashValid", "getAddressLookupTable",
]);

type Call = { jsonrpc?: string; id?: unknown; method?: string; params?: unknown };

export async function POST(request: Request) {
  try {
    await limit(request, "rpc", 180);
    const body = (await readJson(request, 200_000)) as Call | Call[];
    const calls = Array.isArray(body) ? body : [body];
    if (calls.length === 0 || calls.length > 20) {
      throw new HttpError(400, "invalid_request", "Send 1 to 20 RPC calls.");
    }
    for (const call of calls) {
      if (!call || typeof call.method !== "string" || !METHODS.has(call.method)) {
        throw new HttpError(403, "forbidden", `RPC method not allowed: ${String(call?.method)}`);
      }
    }
    let upstream: Response;
    try {
      upstream = await fetch(RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
      });
    } catch {
      throw new HttpError(503, "service_unavailable", "The Solana RPC did not answer. Try again.");
    }
    const headers: Record<string, string> = { "content-type": "application/json", "Cache-Control": "no-store" };
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) headers["Retry-After"] = retryAfter;
    return new NextResponse(await upstream.text(), { status: upstream.status, headers });
  } catch (error) {
    return fail(error);
  }
}
