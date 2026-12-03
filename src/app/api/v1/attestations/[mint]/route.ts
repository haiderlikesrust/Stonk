import { getDatabase, getLogStore } from "@/lib/log";
import { creatorLookup } from "@/lib/launchpad/registry";
import { findCopycats, pickSeal, refreshPendingSeals, summarizeSeal } from "@/lib/log/service";
import type { LogEntry } from "@/lib/log/types";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { fail, HttpError, limit, ok, preflight } from "@/lib/server/http";
import { imageHash } from "@/lib/server/images";
import { fileLinks } from "@/lib/server/ipfs";
import { sfRead } from "@/lib/stonkfun/server";

export const OPTIONS = preflight;

type Token = { name?: string; symbol?: string; imageUrl?: string; createdAt?: string };

/**
 * Everything Sigil knows about one mint: seal state, every attestation filed
 * for it (with the full signed proof), signed creator updates and any copycat flag.
 */
export async function GET(request: Request, context: { params: Promise<{ mint: string }> }) {
  try {
    await limit(request, "v1", 120);
    const { mint } = await context.params;
    if (!isSolanaAddress(mint)) throw new HttpError(400, "invalid_request", "This is not a Solana address.");
    const store = await getLogStore();
    const seals = await refreshPendingSeals(store, await store.sealsForMints([mint]), creatorLookup(await getDatabase()));
    const summary = summarizeSeal(mint, seals);
    const chosen = pickSeal(seals);

    const [attestEntries, updateEntries] = await Promise.all([
      seals.length ? store.entries({ limit: 20, order: "asc", type: "launch.attest", mint }) : [],
      seals.length ? store.entries({ limit: 50, order: "desc", type: "creator.update", mint }) : [],
    ]);
    const identities = await store.identitiesByKeys([...new Set(seals.map((seal) => seal.identityKey))]);
    const statusOf = (key: string) => identities.find((identity) => identity.identityKey === key)?.status ?? "active";

    const proofs = attestEntries as LogEntry<"launch.attest">[];
    // A proof is on IPFS or held by this site, depending on how the site stored files when it was sealed.
    const links = await fileLinks(proofs.flatMap((entry) => (entry.body.ipfsCid ? [entry.body.ipfsCid] : [])));
    const attestations = proofs.map((entry) => {
      const seal = seals.find((candidate) => candidate.seq === entry.seq);
      const link = entry.body.ipfsCid ? links.get(entry.body.ipfsCid) : undefined;
      return {
        seq: entry.seq,
        entryHash: entry.entryHash,
        prevHash: entry.prevHash,
        bodyHash: entry.bodyHash,
        loggedAt: entry.createdAt,
        creatorStatus: seal?.creatorStatus ?? "pending",
        identityStatus: statusOf(entry.identityKey),
        counts: chosen?.seq === entry.seq,
        docHash: seal?.docHash ?? null,
        ipfsCid: entry.body.ipfsCid,
        ipfsUrl: link?.url ?? null,
        proofStore: link?.store ?? null,
        attestation: entry.body.attestation,
      };
    });
    // Only the identity whose seal counts may speak for the coin.
    const updates = (updateEntries as LogEntry<"creator.update">[])
      .filter((entry) => chosen && entry.identityKey === chosen.identityKey && chosen.creatorStatus !== "mismatch")
      .map((entry) => ({
        seq: entry.seq,
        entryHash: entry.entryHash,
        loggedAt: entry.createdAt,
        update: entry.body.update,
      }));

    let copycat = null;
    if (summary.state !== "sealed") {
      try {
        const { data } = await sfRead<{ token?: Token }>("v1", `tokens/${mint}`);
        if (data.token?.name && data.token.symbol) {
          const flags = await findCopycats(store, [
            {
              mint,
              name: data.token.name,
              symbol: data.token.symbol,
              createdAt: data.token.createdAt,
              imageHash: await imageHash(data.token.imageUrl, true),
            },
          ]);
          copycat = flags[mint] ?? null;
        }
      } catch {
        // No launchpad record (or it is unreachable): nothing to compare against.
      }
    }
    return ok({ mint, seal: summary, attestations, updates, copycat }, {}, { cors: true });
  } catch (error) {
    return fail(error, { cors: true });
  }
}
