import { getDatabase } from "@/lib/log";
import { confirmLaunch, registerLegacyLaunch } from "@/lib/launchpad/registry";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fail, HttpError, limit, ok, readJson } from "@/lib/server/http";
import { RpcError } from "@/lib/solana/rpc";

const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

/**
 * The browser reports that a launch landed. Nothing here is taken on trust:
 * the mint must be one Sigil built a launch for and must exist on chain. For
 * StonkFun's paid path, StonkFun must report the mint for that payment.
 */
export async function POST(request: Request) {
  try {
    await limit(request, "launch-confirm", 30);
    const body = (await readJson(request, 2_000)) as { mint?: unknown; signature?: unknown; paymentSignature?: unknown; creator?: unknown };
    if (!isSolanaAddress(body.mint)) throw new HttpError(400, "invalid_request", "mint must be a Solana address.");
    const signature = typeof body.signature === "string" && SIGNATURE.test(body.signature) ? body.signature : null;
    const db = await getDatabase();
    if (typeof body.paymentSignature === "string") {
      if (!SIGNATURE.test(body.paymentSignature) || !isSolanaAddress(body.creator)) {
        throw new HttpError(400, "invalid_request", "paymentSignature and creator are required for a paid launch.");
      }
      return ok({ launch: await registerLegacyLaunch(db, body.mint, body.creator, body.paymentSignature) });
    }
    return ok({ launch: await confirmLaunch(db, body.mint, signature) });
  } catch (error) {
    if (error instanceof RpcError) {
      return fail(new HttpError(503, "service_unavailable", `${error.message} Try again.`, error.retryAfterSeconds ?? 3));
    }
    return fail(error);
  }
}
