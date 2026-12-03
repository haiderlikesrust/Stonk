import { getLogStore } from "@/lib/log";
import { refreshPendingSeals, summarizeSeal } from "@/lib/log/service";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { cacheGet, cacheSet } from "@/lib/server/cache";
import { fail, HttpError, limit, ok, preflight } from "@/lib/server/http";
import { sfCreatorOf, sfRead } from "@/lib/stonkfun/server";

export const OPTIONS = preflight;

type Launch = {
  mint: string; name: string; symbol: string; creator: string; mode: string; feeModel?: string;
  quote?: { mint: string; symbol: string }; logoUrl?: string; launchpad?: string; createdAt: string;
};
type Pool = { status?: string; graduationProgress?: number; marketCapUsd?: number; imageUrl?: string };

const STATUS_CHECKS = 25;

async function launchHistory(wallet: string) {
  const key = `creator-history:${wallet}`;
  const cached = await cacheGet<Awaited<ReturnType<typeof build>>>(key);
  if (cached) return cached;
  const built = await build(wallet);
  await cacheSet(key, built, 120_000);
  return built;
}

async function build(wallet: string) {
  const { data } = await sfRead<{ launches: Launch[]; pagination: { total: number } }>("v1", "launches", {
    creator: wallet,
    pageSize: "50",
  });
  const launches = data.launches ?? [];
  // Graduation status lives on the pool record: one cached lookup per coin, newest first, bounded.
  const checked = await Promise.all(
    launches.slice(0, STATUS_CHECKS).map(async (launch) => {
      try {
        const { data: detail } = await sfRead<{ pool?: Pool | null }>("v2", `launches/${launch.mint}`);
        return detail.pool ?? null;
      } catch {
        return null;
      }
    }),
  );
  const rows = launches.map((launch, index) => ({
    ...launch,
    status: checked[index]?.status ?? null,
    graduationProgress: checked[index]?.graduationProgress ?? null,
    marketCapUsd: checked[index]?.marketCapUsd ?? null,
    imageUrl: checked[index]?.imageUrl ?? launch.logoUrl ?? null,
  }));
  const known = rows.filter((row) => row.status !== null);
  const graduated = known.filter((row) => row.status === "graduated").length;
  return {
    total: data.pagination?.total ?? launches.length,
    launches: rows,
    graduation: {
      checked: known.length,
      graduated,
      rate: known.length ? graduated / known.length : null,
    },
  };
}

/** A creator: their post-quantum identities, StonkFun launch history, graduation rate and seals. */
export async function GET(request: Request, context: { params: Promise<{ wallet: string }> }) {
  try {
    await limit(request, "v1", 60);
    const { wallet } = await context.params;
    if (!isSolanaAddress(wallet)) throw new HttpError(400, "invalid_request", "This is not a Solana address.");
    const store = await getLogStore();
    const [identities, sealed, history] = await Promise.all([
      store.identitiesByWallet(wallet),
      store.sealsByCreator(wallet, 200).then((seals) => refreshPendingSeals(store, seals, sfCreatorOf)),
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
