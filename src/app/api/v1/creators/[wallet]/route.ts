import { getDatabase, getLogStore } from "@/lib/log";
import { creatorLookup, listLaunches } from "@/lib/launchpad/registry";
import { refreshPendingSeals, summarizeSeal } from "@/lib/log/service";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fail, HttpError, limit, ok, preflight } from "@/lib/server/http";

export const OPTIONS = preflight;

/** This wallet's launches on Sigil, newest first, with the graduation rate across them. */
async function launchHistory(wallet: string) {
  const db = await getDatabase();
  const { tokens, pagination } = await listLaunches(db, { creator: wallet, sort: "newest", page: 1, pageSize: 100 });
  const graduated = tokens.filter((token) => token.status === "graduated").length;
  return {
    total: pagination.total,
    launches: tokens.map((token) => ({
      mint: token.mint, name: token.name, symbol: token.symbol, mode: token.mode, quote: { symbol: token.quote.symbol },
      createdAt: token.createdAt, status: token.status, marketCapUsd: token.market.marketCapUsd ?? null,
      imageUrl: token.imageUrl ?? null,
    })),
    graduation: { checked: tokens.length, graduated, rate: tokens.length ? graduated / tokens.length : null },
  };
}

/** A creator: their post-quantum identities, launches on Sigil, graduation rate and seals. */
export async function GET(request: Request, context: { params: Promise<{ wallet: string }> }) {
  try {
    await limit(request, "v1", 60);
    const { wallet } = await context.params;
    if (!isSolanaAddress(wallet)) throw new HttpError(400, "invalid_request", "This is not a Solana address.");
    const [store, db] = await Promise.all([getLogStore(), getDatabase()]);
    const [identities, sealed, history] = await Promise.all([
      store.identitiesByWallet(wallet),
      store.sealsByCreator(wallet, 200).then((seals) => refreshPendingSeals(store, seals, creatorLookup(db))),
      launchHistory(wallet).catch(() => null),
    ]);
    const seals = Object.fromEntries(
      [...new Set(sealed.map((seal) => seal.mint))].map((mint) => [
        mint,
        summarizeSeal(mint, sealed.filter((seal) => seal.mint === mint)),
      ]),
    );
    return ok(
      {
        wallet,
        identities: identities.map((identity) => ({
          identityKey: identity.identityKey,
          status: identity.status,
          epoch: identity.epoch,
          linkedAt: identity.linkedAt,
          linkedSeq: identity.linkedSeq,
          rotatedSeq: identity.rotatedSeq,
          revokedAt: identity.revokedAt,
          revokeReason: identity.revokeReason,
        })),
        seals,
        sealedCount: Object.values(seals).filter((seal) => seal.state === "sealed").length,
        history,
      },
      { historyAvailable: history !== null },
      { cors: true },
    );
  } catch (error) {
    return fail(error, { cors: true });
  }
}
