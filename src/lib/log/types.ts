import type { Attestation, IdentityLink, KeyCert, SignedRevocation, SignedUpdate } from "@/lib/pq/types";

export const ENTRY_TYPES = [
  "identity.link",
  "identity.rotate",
  "identity.revoke",
  "launch.attest",
  "creator.update",
] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export type EntryBodies = {
  "identity.link": { link: IdentityLink; keyCert: KeyCert };
  "identity.rotate": { keyCert: KeyCert };
  "identity.revoke": { revocation: SignedRevocation };
  "launch.attest": { attestation: Attestation; ipfsCid: string | null };
  "creator.update": { update: SignedUpdate };
};

/** One row of the public log. `entryHash` commits to the row before it. */
export type LogEntry<T extends EntryType = EntryType> = {
  seq: number;
  type: T;
  body: EntryBodies[T];
  bodyHash: string;
  prevHash: string;
  entryHash: string;
  createdAt: string;
  identityKey: string;
  wallet: string | null;
  mint: string | null;
  epoch: number | null;
  wotsLeaf: number | null;
};

export type IdentityRecord = {
  identityKey: string;
  wallet: string;
  epoch: number;
  keyCert: KeyCert;
  keyCertHash: string;
  link: IdentityLink;
  linkHash: string;
  status: "active" | "revoked";
  linkedSeq: number;
  linkedAt: string;
  rotatedSeq: number | null;
  revokedSeq: number | null;
  revokedAt: string | null;
  revokeReason: string | null;
};

export type CreatorStatus = "pending" | "match" | "mismatch";

export type SealRecord = {
  mint: string;
  identityKey: string;
  seq: number;
  creator: string;
  name: string;
  ticker: string;
  nameNorm: string;
  tickerNorm: string;
  imageHash: string;
  mode: string;
  quoteMint: string;
  quoteSymbol: string;
  signedAt: string;
  sealedAt: string;
  docHash: string;
  ipfsCid: string | null;
  creatorStatus: CreatorStatus;
  tokenCreatedAt: string | null;
  checkedAt: string | null;
};

/** Values the server derives from a verified body and hands to the store. */
export type AppendMeta = {
  identityKey: string;
  wallet?: string;
  mint?: string;
  epoch?: number;
  wotsLeaf?: number;
  keyCertHash?: string;
  linkHash?: string;
  nameNorm?: string;
  tickerNorm?: string;
  docHash?: string;
  ipfsCid?: string | null;
};

export type LogErrorCode =
  | "identity_exists"
  | "wallet_linked"
  | "unknown_identity"
  | "identity_revoked"
  | "bad_epoch"
  | "stale_epoch"
  | "key_cert_mismatch"
  | "link_mismatch"
  | "leaf_used"
  | "already_sealed"
  | "not_sealed_by_identity"
  | "invalid"
  | "unavailable";

const MESSAGES: Record<LogErrorCode, string> = {
  identity_exists: "This post-quantum identity is already in the log.",
  wallet_linked:
    "This wallet is already linked to a different post-quantum identity. Unlock that identity, or revoke it with its own key first.",
  unknown_identity: "This identity is not in the log yet. Link it to your wallet first.",
  identity_revoked: "This identity has been revoked and can no longer sign.",
  bad_epoch: "Key rotation must move to the next epoch exactly.",
  stale_epoch: "These launch keys have been rotated out. Unlock your identity again to pick up the current keys.",
  key_cert_mismatch: "The key certificate in this proof is not the one recorded for this identity.",
  link_mismatch: "The wallet link in this proof is not the one recorded for this identity.",
  leaf_used: "This one-time WOTS+ key has already signed a launch. Sign again to use a fresh one.",
  already_sealed: "This identity has already sealed this mint.",
  not_sealed_by_identity: "Only the identity that sealed this coin can post signed updates for it.",
  invalid: "The submission is not valid.",
  unavailable: "The transparency log is not reachable right now. Try again shortly.",
};

export class LogError extends Error {
  constructor(
    public code: LogErrorCode,
    message?: string,
  ) {
    super(message ?? MESSAGES[code]);
    this.name = "LogError";
  }
  get status(): number {
    if (this.code === "unavailable") return 503;
    if (this.code === "invalid") return 400;
    if (this.code === "unknown_identity") return 404;
    return 409;
  }
}

export type EntryQuery = {
  limit: number;
  order?: "asc" | "desc";
  afterSeq?: number;
  beforeSeq?: number;
  type?: EntryType;
  mint?: string;
  identityKey?: string;
  wallet?: string;
};

export interface LogStore {
  readonly kind: "postgres" | "embedded";
  append<T extends EntryType>(
    type: T,
    body: EntryBodies[T],
    bodyHash: string,
    createdAt: string,
    meta: AppendMeta,
  ): Promise<LogEntry<T>>;
  head(): Promise<LogEntry | null>;
  entry(seq: number): Promise<LogEntry | null>;
  entries(query: EntryQuery): Promise<LogEntry[]>;
  identity(identityKey: string): Promise<IdentityRecord | null>;
  identitiesByWallet(wallet: string): Promise<IdentityRecord[]>;
  sealsForMints(mints: string[]): Promise<SealRecord[]>;
  sealsByCreator(wallet: string, limit: number): Promise<SealRecord[]>;
  recentSeals(limit: number): Promise<SealRecord[]>;
  sealsMatching(query: { nameNorms: string[]; tickerNorms: string[]; imageHashes: string[] }): Promise<SealRecord[]>;
  setCreatorStatus(
    mint: string,
    identityKey: string,
    status: CreatorStatus,
    tokenCreatedAt: string | null,
  ): Promise<void>;
  identitiesByKeys(identityKeys: string[]): Promise<IdentityRecord[]>;
  leafUsed(identityKey: string, epoch: number, leaf: number): Promise<boolean>;
  /** Highest WOTS+ leaf this identity has used in this epoch, or -1. */
  highestLeaf(identityKey: string, epoch: number): Promise<number>;
  counts(): Promise<{ entries: number; identities: number; seals: number }>;
}
