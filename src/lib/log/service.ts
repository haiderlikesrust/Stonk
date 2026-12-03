/**
 * The gate in front of the log. Nothing reaches the store until every
 * signature has been verified here, on the server, with the same code the
 * Verify page runs in the browser.
 */
import {
  assertAttestation,
  assertKeyCert,
  assertLink,
  assertSignedRevocation,
  assertSignedUpdate,
} from "@/lib/pq/validate";
import {
  documentHash,
  verifyAttestation,
  verifyKeyCert,
  verifyLink,
  verifyRevocation,
  verifySignedUpdate,
} from "@/lib/pq/verify";
import { computeBodyHash } from "./chain";
import { normalizeLabel } from "./normalize";
import {
  LogError,
  type IdentityRecord,
  type LogEntry,
  type LogStore,
  type SealRecord,
} from "./types";

const MINUTE = 60_000;
/** A seal can be published up to a week after signing (a tab can close mid-launch). */
const PAST_WINDOW = 7 * 24 * 60 * MINUTE;
const FUTURE_WINDOW = 5 * MINUTE;

function invalid(error: unknown): never {
  throw new LogError("invalid", error instanceof Error ? error.message : "The submission is not valid.");
}

function assertFresh(iso: string, what: string, now: Date) {
  const at = Date.parse(iso);
  if (at > now.getTime() + FUTURE_WINDOW) invalid(new Error(`${what} is in the future. Check your device clock.`));
  if (at < now.getTime() - PAST_WINDOW) invalid(new Error(`${what} is more than 7 days old. Sign again.`));
}

export type Pinner = (document: unknown, name: string) => Promise<string | null>;

export type SubmitOptions = { now?: Date; pin?: Pinner };

export async function submitLink(store: LogStore, input: unknown, options: SubmitOptions = {}) {
  const now = options.now ?? new Date();
  const body = input as { link: unknown; keyCert: unknown };
  try {
    assertLink(body?.link);
    assertKeyCert(body?.keyCert);
  } catch (error) {
    invalid(error);
  }
  const { link, keyCert } = body as { link: Parameters<typeof verifyLink>[0]; keyCert: Parameters<typeof verifyKeyCert>[0] };
  if (link.body.identityKey !== keyCert.body.identityKey) {
    invalid(new Error("The wallet link and the key certificate name different identities."));
  }
  if (keyCert.body.epoch !== 0) invalid(new Error("A new identity starts at key epoch 0."));
  assertFresh(link.body.issuedAt, "The wallet link", now);
  if (!verifyKeyCert(keyCert)) invalid(new Error("The key certificate signature is not valid."));
  if (!verifyLink(link)) invalid(new Error("The wallet link signatures are not valid."));

  const entryBody = { link, keyCert };
  return store.append("identity.link", entryBody, computeBodyHash(entryBody), now.toISOString(), {
    identityKey: link.body.identityKey,
    wallet: link.body.wallet,
    epoch: 0,
    keyCertHash: documentHash(keyCert),
    linkHash: documentHash(link),
  });
}

export async function submitRotation(store: LogStore, input: unknown, options: SubmitOptions = {}) {
  const now = options.now ?? new Date();
  const body = input as { keyCert: unknown };
  try {
    assertKeyCert(body?.keyCert);
  } catch (error) {
    invalid(error);
  }
  const keyCert = body.keyCert as Parameters<typeof verifyKeyCert>[0];
  assertFresh(keyCert.body.issuedAt, "The key certificate", now);
  if (!verifyKeyCert(keyCert)) invalid(new Error("The key certificate signature is not valid."));
  const entryBody = { keyCert };
  return store.append("identity.rotate", entryBody, computeBodyHash(entryBody), now.toISOString(), {
    identityKey: keyCert.body.identityKey,
    epoch: keyCert.body.epoch,
    keyCertHash: documentHash(keyCert),
  });
}

export async function submitRevocation(store: LogStore, input: unknown, options: SubmitOptions = {}) {
  const now = options.now ?? new Date();
  const body = input as { revocation: unknown };
  try {
    assertSignedRevocation(body?.revocation);
  } catch (error) {
    invalid(error);
  }
  const revocation = body.revocation as Parameters<typeof verifyRevocation>[0];
  assertFresh(revocation.body.issuedAt, "The revocation", now);
  if (!verifyRevocation(revocation)) invalid(new Error("The revocation is not signed by this identity."));
  const entryBody = { revocation };
  return store.append("identity.revoke", entryBody, computeBodyHash(entryBody), now.toISOString(), {
    identityKey: revocation.body.identityKey,
  });
}

export async function submitAttestation(store: LogStore, input: unknown, options: SubmitOptions = {}) {
  const now = options.now ?? new Date();
  const body = input as { attestation: unknown };
  try {
    assertAttestation(body?.attestation);
  } catch (error) {
    invalid(error);
  }
  const attestation = body.attestation as Parameters<typeof verifyAttestation>[0];
  const { payload, signatures, keyCert, link } = attestation;
  assertFresh(payload.timestamp, "The seal", now);

  const verdict = verifyAttestation(attestation);
  if (!verdict.ok) {
    const failed = verdict.steps.find((step) => !step.ok);
    invalid(new Error(`Seal rejected at "${failed?.id}": ${failed?.detail}`));
  }

  // Check the state rules before pinning. The store checks them again, atomically,
  // but a proof pinned to IPFS cannot be unpinned from the world, and a second
  // signature under one WOTS+ leaf must never be published.
  const identity = await store.identity(payload.identityKey);
  if (!identity) throw new LogError("unknown_identity");
  if (identity.status !== "active") throw new LogError("identity_revoked");
  if (identity.epoch !== payload.epoch) throw new LogError("stale_epoch");
  const keyCertHash = documentHash(keyCert);
  const linkHash = documentHash(link);
  if (identity.keyCertHash !== keyCertHash) throw new LogError("key_cert_mismatch");
  if (identity.linkHash !== linkHash) throw new LogError("link_mismatch");
  if (await store.leafUsed(payload.identityKey, payload.epoch, signatures.wots.leaf)) {
    throw new LogError("leaf_used");
  }
  const existing = await store.sealsForMints([payload.mint]);
  if (existing.some((seal) => seal.identityKey === payload.identityKey)) throw new LogError("already_sealed");

  const docHash = documentHash(attestation);
  let ipfsCid: string | null = null;
  if (options.pin) ipfsCid = await options.pin(attestation, `sigil-seal-${payload.mint}.json`);

  const entryBody = { attestation, ipfsCid };
  return store.append("launch.attest", entryBody, computeBodyHash(entryBody), now.toISOString(), {
    identityKey: payload.identityKey,
    mint: payload.mint,
    epoch: payload.epoch,
    wotsLeaf: signatures.wots.leaf,
    keyCertHash,
    linkHash,
    nameNorm: normalizeLabel(payload.name),
    tickerNorm: normalizeLabel(payload.ticker),
    docHash,
    ipfsCid,
  });
}

export async function submitUpdate(store: LogStore, input: unknown, options: SubmitOptions = {}) {
  const now = options.now ?? new Date();
  const body = input as { update: unknown };
  try {
    assertSignedUpdate(body?.update);
  } catch (error) {
    invalid(error);
  }
  const update = body.update as Parameters<typeof verifySignedUpdate>[0];
  assertFresh(update.body.timestamp, "The update", now);
  if (!verifySignedUpdate(update)) invalid(new Error("The update signatures are not valid."));
  const entryBody = { update };
  return store.append("creator.update", entryBody, computeBodyHash(entryBody), now.toISOString(), {
    identityKey: update.body.identityKey,
    mint: update.body.mint,
    epoch: update.body.epoch,
    keyCertHash: documentHash(update.keyCert),
  });
}

// ---------------------------------------------------------------------------
// Seal status
// ---------------------------------------------------------------------------

/**
 * sealed:   valid proof in the log AND the launchpad names the same creator.
 * pending:  valid proof in the log, launchpad record not visible yet.
 * mismatch: someone sealed this mint, but they are not its creator.
 * unsealed: no proof.
 */
export type SealState = "sealed" | "pending" | "mismatch" | "unsealed";

export type SealSummary = {
  mint: string;
  state: SealState;
  seq: number | null;
  identityKey: string | null;
  creator: string | null;
  name: string | null;
  ticker: string | null;
  sealedAt: string | null;
  ipfsCid: string | null;
};

const RANK: Record<SealRecord["creatorStatus"], number> = { match: 0, pending: 1, mismatch: 2 };
const STATE: Record<SealRecord["creatorStatus"], SealState> = {
  match: "sealed",
  pending: "pending",
  mismatch: "mismatch",
};

/** The seal that counts for a mint: the creator's own, if there is one. */
export function pickSeal(seals: SealRecord[]): SealRecord | null {
  if (seals.length === 0) return null;
  return seals.slice().sort((a, b) => RANK[a.creatorStatus] - RANK[b.creatorStatus] || a.seq - b.seq)[0];
}

export function summarizeSeal(mint: string, seals: SealRecord[]): SealSummary {
  const seal = pickSeal(seals);
  if (!seal) {
    return {
      mint, state: "unsealed", seq: null, identityKey: null, creator: null,
      name: null, ticker: null, sealedAt: null, ipfsCid: null,
    };
  }
  return {
    mint,
    state: STATE[seal.creatorStatus],
    seq: seal.seq,
    identityKey: seal.identityKey,
    creator: seal.creator,
    name: seal.name,
    ticker: seal.ticker,
    sealedAt: seal.sealedAt,
    ipfsCid: seal.ipfsCid,
  };
}

export type CreatorLookup = (mint: string) => Promise<{ creator: string | null; createdAt: string | null } | null>;

const RECHECK_AFTER = 20_000;

/**
 * Compares pending seals with the launchpad's own record of who created the
 * mint. Bounded per call so a list view cannot fan out into dozens of requests.
 */
export async function refreshPendingSeals(
  store: LogStore,
  seals: SealRecord[],
  lookup: CreatorLookup,
  max = 4,
): Promise<SealRecord[]> {
  const due = seals
    .filter(
      (seal) =>
        seal.creatorStatus === "pending" &&
        (!seal.checkedAt || Date.now() - Date.parse(seal.checkedAt) > RECHECK_AFTER),
    )
    .slice(0, max);
  await Promise.all(
    due.map(async (seal) => {
      try {
        const record = await lookup(seal.mint);
        if (!record || !record.creator) {
          await store.setCreatorStatus(seal.mint, seal.identityKey, "pending", record?.createdAt ?? null);
          seal.checkedAt = new Date().toISOString();
          return;
        }
        const status = record.creator === seal.creator ? "match" : "mismatch";
        await store.setCreatorStatus(seal.mint, seal.identityKey, status, record.createdAt);
        seal.creatorStatus = status;
        seal.tokenCreatedAt = record.createdAt;
      } catch {
        // Leave it pending: a failed lookup must never downgrade or upgrade a seal.
      }
    }),
  );
  return seals;
}

export async function sealSummaries(
  store: LogStore,
  mints: string[],
  lookup?: CreatorLookup,
): Promise<Record<string, SealSummary>> {
  const unique = [...new Set(mints)];
  let seals = await store.sealsForMints(unique);
  if (lookup) seals = await refreshPendingSeals(store, seals, lookup);
  const out: Record<string, SealSummary> = {};
  for (const mint of unique) {
    out[mint] = summarizeSeal(mint, seals.filter((seal) => seal.mint === mint));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Copycats
// ---------------------------------------------------------------------------

export type CopycatReason = "name" | "ticker" | "image";

export type CopycatFlag = {
  reasons: CopycatReason[];
  original: { mint: string; name: string; ticker: string; creator: string; sealedAt: string };
};

export type CopycatCandidate = {
  mint: string;
  name: string;
  symbol: string;
  createdAt?: string | null;
  imageHash?: string | null;
};

/**
 * A coin is flagged when it reuses the name, ticker or image of a coin whose
 * seal is confirmed, has no confirmed seal of its own, and is not older than
 * the sealed coin it resembles.
 */
export async function findCopycats(
  store: LogStore,
  candidates: CopycatCandidate[],
): Promise<Record<string, CopycatFlag | null>> {
  const out: Record<string, CopycatFlag | null> = {};
  if (candidates.length === 0) return out;
  const prepared = candidates.map((candidate) => ({
    ...candidate,
    nameNorm: normalizeLabel(candidate.name ?? ""),
    tickerNorm: normalizeLabel(candidate.symbol ?? ""),
  }));
  const [matches, own] = await Promise.all([
    store.sealsMatching({
      nameNorms: [...new Set(prepared.map((c) => c.nameNorm).filter(Boolean))],
      tickerNorms: [...new Set(prepared.map((c) => c.tickerNorm).filter(Boolean))],
      imageHashes: [...new Set(prepared.map((c) => c.imageHash).filter((h): h is string => !!h))],
    }),
    store.sealsForMints(prepared.map((c) => c.mint)),
  ]);
  const originals = matches.filter((seal) => seal.creatorStatus === "match");
  const sealedMints = new Set(own.filter((seal) => seal.creatorStatus === "match").map((seal) => seal.mint));

  for (const candidate of prepared) {
    out[candidate.mint] = null;
    if (sealedMints.has(candidate.mint)) continue;
    let best: CopycatFlag | null = null;
    for (const seal of originals) {
      if (seal.mint === candidate.mint) continue;
      const reasons: CopycatReason[] = [];
      if (candidate.nameNorm && seal.nameNorm === candidate.nameNorm) reasons.push("name");
      if (candidate.tickerNorm && seal.tickerNorm === candidate.tickerNorm) reasons.push("ticker");
      if (candidate.imageHash && seal.imageHash === candidate.imageHash) reasons.push("image");
      if (reasons.length === 0) continue;
      const originalSince = Date.parse(seal.tokenCreatedAt ?? seal.sealedAt);
      const candidateSince = candidate.createdAt ? Date.parse(candidate.createdAt) : Number.NaN;
      if (Number.isFinite(candidateSince) && candidateSince < originalSince) continue;
      if (!best || reasons.length > best.reasons.length) {
        best = {
          reasons,
          original: {
            mint: seal.mint, name: seal.name, ticker: seal.ticker,
            creator: seal.creator, sealedAt: seal.sealedAt,
          },
        };
      }
    }
    out[candidate.mint] = best;
  }
  return out;
}

export type { IdentityRecord, LogEntry, SealRecord };
