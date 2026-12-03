import type { Database } from "@/lib/server/db";
import { FILES_SQL, LAUNCHPAD_SQL, SCHEMA_SQL } from "@/lib/server/schema";
import {
  LogError,
  type AppendMeta,
  type CreatorStatus,
  type EntryBodies,
  type EntryQuery,
  type EntryType,
  type IdentityRecord,
  type LogEntry,
  type LogErrorCode,
  type LogStore,
  type SealRecord,
} from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */

const KNOWN_CODES: LogErrorCode[] = [
  "identity_exists", "wallet_linked", "unknown_identity", "identity_revoked", "bad_epoch",
  "stale_epoch", "key_cert_mismatch", "link_mismatch", "leaf_used", "already_sealed",
  "not_sealed_by_identity",
];

const number = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

function toEntry(row: any): LogEntry {
  return {
    seq: Number(row.seq),
    type: row.type,
    body: row.body,
    bodyHash: row.body_hash,
    prevHash: row.prev_hash,
    entryHash: row.entry_hash,
    createdAt: row.created_at,
    identityKey: row.identity_key,
    wallet: row.wallet ?? null,
    mint: row.mint ?? null,
    epoch: number(row.epoch),
    wotsLeaf: number(row.wots_leaf),
  };
}

function toIdentity(row: any): IdentityRecord {
  return {
    identityKey: row.identity_key,
    wallet: row.wallet,
    epoch: Number(row.epoch),
    keyCert: row.key_cert,
    keyCertHash: row.key_cert_hash,
    link: row.link,
    linkHash: row.link_hash,
    status: row.status,
    linkedSeq: Number(row.linked_seq),
    linkedAt: row.linked_at,
    rotatedSeq: number(row.rotated_seq),
    revokedSeq: number(row.revoked_seq),
    revokedAt: row.revoked_at ?? null,
    revokeReason: row.revoke_reason ?? null,
  };
}

function toSeal(row: any): SealRecord {
  return {
    mint: row.mint,
    identityKey: row.identity_key,
    seq: Number(row.seq),
    creator: row.creator,
    name: row.name,
    ticker: row.ticker,
    nameNorm: row.name_norm,
    tickerNorm: row.ticker_norm,
    imageHash: row.image_hash,
    mode: row.mode,
    quoteMint: row.quote_mint,
    quoteSymbol: row.quote_symbol,
    signedAt: row.signed_at,
    sealedAt: row.sealed_at,
    docHash: row.doc_hash,
    ipfsCid: row.ipfs_cid ?? null,
    creatorStatus: row.creator_status,
    tokenCreatedAt: row.token_created_at ?? null,
    checkedAt: row.checked_at ?? null,
  };
}

/** The transparency log in Postgres (or the embedded Postgres used in development). */
export class PgLogStore implements LogStore {
  constructor(private db: Database) {}

  get kind() {
    return this.db.kind;
  }

  /** Creates or updates the tables and the append function. Safe on every start. */
  async migrate() {
    await this.db.exec(SCHEMA_SQL);
    await this.db.exec(LAUNCHPAD_SQL);
    await this.db.exec(FILES_SQL);
  }

  private async read<T>(sql: string, params: unknown[], map: (row: any) => T): Promise<T[]> {
    try {
      return (await this.db.query(sql, params)).map(map);
    } catch (error) {
      throw new LogError("unavailable", `Transparency log read failed: ${(error as Error).message}`);
    }
  }

  async append<T extends EntryType>(
    type: T,
    body: EntryBodies[T],
    bodyHash: string,
    createdAt: string,
    meta: AppendMeta,
  ): Promise<LogEntry<T>> {
    try {
      const rows = await this.db.query(
        "select * from sigil_append($1, $2::jsonb, $3, $4, $5::jsonb)",
        [type, JSON.stringify(body), bodyHash, createdAt, JSON.stringify(meta)],
      );
      return toEntry(rows[0]) as LogEntry<T>;
    } catch (error) {
      const failure = error as { message?: string; code?: string; constraint?: string };
      const code = /sigil:([a-z_]+)/.exec(failure.message ?? "")?.[1] as LogErrorCode | undefined;
      if (code && KNOWN_CODES.includes(code)) throw new LogError(code);
      if (failure.code === "23505") {
        throw new LogError(/wots_leaf/.test(`${failure.constraint} ${failure.message}`) ? "leaf_used" : "already_sealed");
      }
      throw new LogError("unavailable", `Transparency log write failed: ${failure.message}`);
    }
  }

  async head() {
    return (await this.read("select * from sigil_log order by seq desc limit 1", [], toEntry))[0] ?? null;
  }

  async entry(seq: number) {
    return (await this.read("select * from sigil_log where seq = $1", [seq], toEntry))[0] ?? null;
  }

  async entries(query: EntryQuery) {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (clause: string, value: unknown) => {
      params.push(value);
      where.push(clause.replace("?", `$${params.length}`));
    };
    if (query.afterSeq !== undefined) add("seq > ?", query.afterSeq);
    if (query.beforeSeq !== undefined) add("seq < ?", query.beforeSeq);
    if (query.type) add("type = ?", query.type);
    if (query.mint) add("mint = ?", query.mint);
    if (query.identityKey) add("identity_key = ?", query.identityKey);
    if (query.wallet) add("wallet = ?", query.wallet);
    params.push(Math.max(1, Math.min(500, query.limit)));
    const direction = (query.order ?? "desc") === "asc" ? "asc" : "desc";
    return this.read(
      `select * from sigil_log ${where.length ? `where ${where.join(" and ")}` : ""}
       order by seq ${direction} limit $${params.length}`,
      params,
      toEntry,
    );
  }

  async identity(identityKey: string) {
    return (
      (await this.read("select * from sigil_identities where identity_key = $1", [identityKey], toIdentity))[0] ?? null
    );
  }

  async identitiesByWallet(wallet: string) {
    return this.read(
      "select * from sigil_identities where wallet = $1 order by (status = 'active') desc, linked_seq desc",
      [wallet],
      toIdentity,
    );
  }

  async identitiesByKeys(identityKeys: string[]) {
    if (identityKeys.length === 0) return [];
    return this.read("select * from sigil_identities where identity_key = any($1::text[])", [identityKeys], toIdentity);
  }

  async sealsForMints(mints: string[]) {
    if (mints.length === 0) return [];
    return this.read("select * from sigil_seals where mint = any($1::text[])", [mints], toSeal);
  }

  async sealsByCreator(wallet: string, limit: number) {
    return this.read("select * from sigil_seals where creator = $1 order by seq desc limit $2", [wallet, limit], toSeal);
  }

  async recentSeals(limit: number) {
    return this.read("select * from sigil_seals order by seq desc limit $1", [limit], toSeal);
  }

  async sealsMatching(query: { nameNorms: string[]; tickerNorms: string[]; imageHashes: string[] }) {
    if (!query.nameNorms.length && !query.tickerNorms.length && !query.imageHashes.length) return [];
    return this.read(
      `select * from sigil_seals
       where name_norm = any($1::text[]) or ticker_norm = any($2::text[]) or image_hash = any($3::text[])
       limit 500`,
      [query.nameNorms, query.tickerNorms, query.imageHashes],
      toSeal,
    );
  }

  async setCreatorStatus(mint: string, identityKey: string, status: CreatorStatus, tokenCreatedAt: string | null) {
    await this.read(
      `update sigil_seals
          set creator_status = $3, token_created_at = coalesce($4, token_created_at), checked_at = $5
        where mint = $1 and identity_key = $2`,
      [mint, identityKey, status, tokenCreatedAt, new Date().toISOString()],
      (row) => row,
    );
  }

  async leafUsed(identityKey: string, epoch: number, leaf: number) {
    const rows = await this.read(
      "select 1 from sigil_log where type = 'launch.attest' and identity_key = $1 and epoch = $2 and wots_leaf = $3 limit 1",
      [identityKey, epoch, leaf],
      (row) => row,
    );
    return rows.length > 0;
  }

  async highestLeaf(identityKey: string, epoch: number) {
    const rows = await this.read(
      "select max(wots_leaf) as leaf from sigil_log where type = 'launch.attest' and identity_key = $1 and epoch = $2",
      [identityKey, epoch],
      (row) => number(row.leaf),
    );
    return rows[0] ?? -1;
  }

  async counts() {
    const rows = await this.read(
      `select (select count(*) from sigil_log) as entries,
              (select count(*) from sigil_identities) as identities,
              (select count(*) from sigil_seals) as seals`,
      [],
      (row) => ({ entries: Number(row.entries), identities: Number(row.identities), seals: Number(row.seals) }),
    );
    return rows[0];
  }
}
