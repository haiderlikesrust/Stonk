import type { Database } from "@/lib/server/db";
import { cacheHit } from "@/lib/server/cache";
import { HttpError } from "@/lib/server/http";
import { LAUNCHLAB_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@/lib/solana/constants";
import { readPool } from "@/lib/solana/pool";
import { rpc } from "@/lib/solana/rpc";
import { sfRead, UpstreamError } from "@/lib/stonkfun/server";
import type { LaunchMode } from "@/lib/pq/types";
import type { Token } from "@/lib/stonkfun/types";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The launchpad registry: the coins launched through Sigil. Everything Sigil
 * lists or counts comes from here, never from StonkFun's platform-wide lists.
 */

export type LaunchRecord = {
  mint: string; creator: string; name: string; symbol: string; metadataUri: string;
  mode: LaunchMode; taxBps: number | null; quoteMint: string; quoteSymbol: string; quoteCategory: string | null;
  pool: string | null; platform: string | null; path: "launchlab" | "legacy"; status: "built" | "live"; signature: string | null;
  launchedAt: string | null; refreshedAt: string | null;
};

/** A coin as the pages show it: StonkFun's token record, or the launch details until StonkFun has one. */
export type LaunchedToken = Token & { launchedAt: string | null };

const iso = (value: unknown): string | null => (value ? new Date(value as string).toISOString() : null);
const MODE_OUT: Record<LaunchMode, string> = { standard: "standard", "holder-rewards": "reward", community: "community" };

function toRecord(row: any): LaunchRecord {
  return {
    mint: row.mint, creator: row.creator, name: row.name, symbol: row.symbol, metadataUri: row.metadata_uri,
    mode: row.mode, taxBps: row.tax_bps === null ? null : Number(row.tax_bps), quoteMint: row.quote_mint,
    quoteSymbol: row.quote_symbol, quoteCategory: row.quote_category ?? null, pool: row.pool ?? null,
    platform: row.platform ?? null, path: row.path,
    status: row.status, signature: row.signature ?? null, launchedAt: iso(row.launched_at), refreshedAt: iso(row.refreshed_at),
  };
}

function toToken(row: any): LaunchedToken {
  const record = toRecord(row);
  const stored = (row.token ?? null) as Token | null;
  if (stored) return { ...stored, creator: stored.creator ?? record.creator, launchedAt: record.launchedAt };
  return {
    mint: record.mint,
    pool: record.pool ?? undefined,
    name: record.name,
    symbol: record.symbol,
    quote: { mint: record.quoteMint, symbol: record.quoteSymbol, category: record.quoteCategory ?? undefined },
    creator: record.creator,
    launchpad: record.path === "launchlab" ? "launchlab" : undefined,
    mode: MODE_OUT[record.mode],
    transferFee: record.taxBps ? { bps: record.taxBps } : undefined,
    communityMode: record.mode === "community" ? { shareBps: 0 } : undefined,
    metadataUri: record.metadataUri || undefined,
    market: {},
    status: "new",
    createdAt: record.launchedAt ?? new Date().toISOString(),
    launchedAt: record.launchedAt,
  };
}

export type BuildRecord = {
  mint: string; creator: string; name: string; symbol: string; metadataUri: string; mode: LaunchMode;
  taxBps: number | null; quoteMint: string; quoteSymbol: string; quoteCategory: string | null; pool: string | null;
  /** The LaunchLab platform the transaction launches under. */
  platform?: string | null;
};

/**
 * Notes that Sigil built a launch transaction for this mint. Building again for
 * the same unlaunched mint (a retry) replaces the note; a launched mint is final.
 */
export async function recordBuild(db: Database, build: BuildRecord): Promise<void> {
  const rows = await db.query(
    `insert into sigil_launches
       (mint, creator, name, symbol, metadata_uri, mode, tax_bps, quote_mint, quote_symbol, quote_category, pool, platform, path, status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'launchlab', 'built')
     on conflict (mint) do update set
       name = excluded.name, symbol = excluded.symbol, metadata_uri = excluded.metadata_uri, mode = excluded.mode,
       tax_bps = excluded.tax_bps, quote_mint = excluded.quote_mint, quote_symbol = excluded.quote_symbol,
       quote_category = excluded.quote_category, pool = excluded.pool, platform = excluded.platform, built_at = now()
     where sigil_launches.status = 'built' and sigil_launches.creator = excluded.creator
     returning mint`,
    [build.mint, build.creator, build.name, build.symbol, build.metadataUri, build.mode, build.taxBps,
     build.quoteMint, build.quoteSymbol, build.quoteCategory, build.pool, build.platform ?? null],
  );
  if (rows.length === 0) throw new HttpError(409, "conflict", "This mint address has already been used for a launch. Start a new launch.");
}

export async function getLaunch(db: Database, mint: string): Promise<LaunchRecord | null> {
  const rows = await db.query("select * from sigil_launches where mint = $1", [mint]);
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function getLaunchedToken(db: Database, mint: string): Promise<LaunchedToken | null> {
  const rows = await db.query("select * from sigil_launches where mint = $1 and status = 'live'", [mint]);
  return rows[0] ? toToken(rows[0]) : null;
}

type Account = { owner: string; data: [string, string] };
type Accounts = { value: (Account | null)[] };

const MINT_PROGRAMS = new Set([TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID]);

async function accounts(addresses: string[], withData: boolean): Promise<Map<string, { owner: string; data: Buffer }>> {
  const found = new Map<string, { owner: string; data: Buffer }>();
  for (let start = 0; start < addresses.length; start += 100) {
    const batch = addresses.slice(start, start + 100);
    const result = await rpc<Accounts>("getMultipleAccounts", [
      batch,
      { commitment: "confirmed", encoding: "base64", ...(withData ? {} : { dataSlice: { offset: 0, length: 0 } }) },
    ]);
    result.value.forEach((account, index) => {
      if (account) found.set(batch[index], { owner: account.owner, data: Buffer.from(account.data[0], "base64") });
    });
  }
  return found;
}

/** True when any account already lives at this address. A launch needs a fresh mint address. */
export async function addressInUse(address: string): Promise<boolean> {
  return (await accounts([address], false)).has(address);
}

type Built = Pick<LaunchRecord, "mint" | "creator" | "pool" | "platform">;

/**
 * Which of these built launches are on chain right now, read from the chain
 * itself. The mint must belong to a token program, and the LaunchLab pool Sigil
 * derived for it must exist, hold this mint, name this wallet as creator and
 * sit under the platform Sigil built for. An account merely existing at the
 * mint address proves nothing: anyone can send SOL to any address.
 */
async function landed(launches: Built[]): Promise<string[]> {
  const pooled = launches.filter((launch) => launch.pool);
  const chain = await accounts(pooled.flatMap((launch) => [launch.mint, launch.pool as string]), true);
  return pooled
    .filter((launch) => {
      const mint = chain.get(launch.mint);
      const pool = chain.get(launch.pool as string);
      if (!mint || !pool || !MINT_PROGRAMS.has(mint.owner)) return false;
      const facts = pool.owner === LAUNCHLAB_PROGRAM_ID ? readPool(pool.data) : null;
      return !!facts && facts.mint === launch.mint && facts.creator === launch.creator && (!launch.platform || facts.platform === launch.platform);
    })
    .map((launch) => launch.mint);
}

/**
 * Marks a built launch as live once it is on chain. From then on the registry's
 * creator is the on-chain creator, which is what seals are checked against.
 */
export async function confirmLaunch(db: Database, mint: string, signature: string | null): Promise<LaunchRecord> {
  const launch = await getLaunch(db, mint);
  if (!launch) throw new HttpError(404, "not_found", "Sigil did not build a launch for this mint.");
  if (launch.status === "live") return launch;
  if ((await landed([launch])).length === 0) {
    throw new HttpError(409, "conflict", "This launch has not landed on Solana yet.", 3);
  }
  await db.query(
    "update sigil_launches set status = 'live', launched_at = coalesce(launched_at, now()), signature = coalesce($2, signature) where mint = $1",
    [mint, signature],
  );
  await refreshMarket(db, mint).catch(() => undefined);
  return (await getLaunch(db, mint)) as LaunchRecord;
}

/**
 * Who launched a mint, for checking seals: the registry's creator once the
 * launch is live. Null while it is not, which leaves the seal pending.
 */
export const creatorLookup = (db: Database) => async (mint: string): Promise<{ creator: string | null; createdAt: string | null } | null> => {
  const launch = await getLaunch(db, mint);
  return launch?.status === "live" ? { creator: launch.creator, createdAt: launch.launchedAt } : null;
};

type LegacyStatus = { status?: string; mint?: string; launch?: { mint?: string }; token?: { mint?: string } };
type TokenRecord = { token?: Token; launch?: { creator?: string; createdAt?: string } | null };

/**
 * Registers a launch made through StonkFun's paid path, which Sigil does not
 * build itself. StonkFun must report this mint for this payment, and this
 * wallet as its creator.
 */
export async function registerLegacyLaunch(db: Database, mint: string, creator: string, paymentSignature: string): Promise<LaunchRecord> {
  const known = await getLaunch(db, mint);
  if (known?.status === "live") return known;
  const { data: status } = await sfRead<LegacyStatus>("v1", `launches/${paymentSignature}`);
  const reported = status.mint ?? status.launch?.mint ?? status.token?.mint;
  if (status.status !== "completed" || reported !== mint) {
    throw new HttpError(409, "conflict", "StonkFun does not report this mint for that payment.");
  }
  const { data } = await sfRead<TokenRecord>("v1", `tokens/${mint}`);
  const token = data.token;
  if (!token || (data.launch?.creator ?? token.creator) !== creator) {
    throw new HttpError(409, "conflict", "StonkFun names a different creator for this mint.");
  }
  await db.query(
    `insert into sigil_launches
       (mint, creator, name, symbol, mode, tax_bps, quote_mint, quote_symbol, quote_category, pool, path, status, signature, launched_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'legacy', 'live', $11, now())
     on conflict (mint) do nothing`,
    [mint, creator, token.name, token.symbol, token.mode === "reward" ? "holder-rewards" : "standard", token.transferFee?.bps ?? null,
     token.quote.mint, token.quote.symbol, token.quote.category ?? null, token.pool ?? null, paymentSignature],
  );
  await refreshMarket(db, mint).catch(() => undefined);
  return (await getLaunch(db, mint)) as LaunchRecord;
}

/** Copies StonkFun's current figures for one of our coins into the registry. */
export async function refreshMarket(db: Database, mint: string): Promise<void> {
  let token: Token | null = null;
  try {
    const { data } = await sfRead<TokenRecord>("v1", `tokens/${mint}`);
    token = data.token ? { ...data.token, creator: data.launch?.creator ?? data.token.creator } : null;
  } catch (error) {
    if (!(error instanceof UpstreamError) || error.status !== 404) throw error;
  }
  if (!token) {
    // StonkFun has not indexed the coin yet. Look again shortly.
    await db.query("update sigil_launches set refreshed_at = now() where mint = $1", [mint]);
    return;
  }
  await db.query(
    `update sigil_launches set
       token = $2::jsonb, token_status = $3, market_cap_usd = $4, volume_24h_usd = $5, liquidity_usd = $6,
       quote_category = coalesce($7, quote_category), launched_at = coalesce($8::timestamptz, launched_at),
       refreshed_at = now()
     where mint = $1`,
    [mint, JSON.stringify(token), token.status ?? "new", token.market?.marketCapUsd ?? null,
     token.market?.volume24hUsd ?? null, token.market?.liquidityUsd ?? null, token.quote?.category ?? null, token.createdAt ?? null],
  );
}

export type PinKind = "sigil" | "stonk";
export type Pin = { kind: PinKind; mint: string };
export type PinnedToken = { kind: PinKind; token: Token; launchedHere: boolean };

/**
 * The coins pinned at the top of Discover, in order: Sigil's own platform
 * token (SIGIL_TOKEN_MINT, once it exists), then StonkFun's platform token,
 * STONK. STONK is the one coin Sigil shows that was not launched here.
 */
export async function pins(): Promise<Pin[]> {
  const out: Pin[] = [];
  const sigil = process.env.SIGIL_TOKEN_MINT?.trim();
  if (sigil) out.push({ kind: "sigil", mint: sigil });
  try {
    const { data } = await sfRead<{ platformTokenMint?: string }>("v2", "revenue/platform-token");
    if (data.platformTokenMint && data.platformTokenMint !== sigil) out.push({ kind: "stonk", mint: data.platformTokenMint });
  } catch {
    // A pin is decoration: Discover still works without it.
  }
  return out;
}

export async function pinnedTokens(db: Database): Promise<PinnedToken[]> {
  const found = await Promise.all(
    (await pins()).map(async ({ kind, mint }): Promise<PinnedToken | null> => {
      const ours = await getLaunchedToken(db, mint);
      if (ours) return { kind, token: ours, launchedHere: true };
      try {
        const { data } = await sfRead<TokenRecord>("v1", `tokens/${mint}`);
        if (!data.token) return null;
        return { kind, token: { ...data.token, creator: data.launch?.creator ?? data.token.creator }, launchedHere: false };
      } catch {
        return null;
      }
    }),
  );
  return found.filter((pin): pin is PinnedToken => pin !== null);
}

const STALE_SECONDS = 60;
const REFRESH_PER_SWEEP = 6;

/**
 * Housekeeping, run after list and stats requests and never more than once
 * every 20 seconds: finds launches that landed without the browser reporting
 * back, and refreshes the oldest market figures within StonkFun's rate limits.
 */
export async function sweep(db: Database): Promise<void> {
  if ((await cacheHit("lock:launchpad-sweep", 20_000)).count > 1) return;
  try {
    const built = await db.query<Built>(
      "select mint, creator, pool, platform from sigil_launches where status = 'built' and built_at > now() - interval '3 hours' order by built_at desc limit 200",
    );
    const live = built.length > 0 ? await landed(built) : [];
    if (live.length > 0) {
      await db.query("update sigil_launches set status = 'live', launched_at = coalesce(launched_at, now()) where mint = any($1::text[]) and status = 'built'", [live]);
    }
    await db.query("delete from sigil_launches where status = 'built' and built_at < now() - interval '1 day'");
    const stale = await db.query<{ mint: string }>(
      `select mint from sigil_launches
        where status = 'live' and (refreshed_at is null or refreshed_at < now() - make_interval(secs => $1))
        order by refreshed_at asc nulls first limit $2`,
      [STALE_SECONDS, REFRESH_PER_SWEEP],
    );
    for (const row of stale) await refreshMarket(db, row.mint).catch(() => undefined);
  } catch (error) {
    console.error("[launchpad] sweep failed:", (error as Error).message);
  }
}

export type LaunchQuery = {
  q?: string; sort?: string; mode?: string; status?: string; category?: string; quoteMint?: string; creator?: string;
  page: number; pageSize: number;
};

const SORTS: Record<string, string> = {
  marketCap: "market_cap_usd desc nulls last, launched_at desc",
  newest: "launched_at desc",
  volume: "volume_24h_usd desc nulls last, launched_at desc",
};
const MODE_IN: Record<string, LaunchMode> = { standard: "standard", reward: "holder-rewards", "holder-rewards": "holder-rewards", community: "community" };

/** The coins launched on Sigil, searched, filtered and sorted. */
export async function listLaunches(db: Database, query: LaunchQuery) {
  const where = ["status = 'live'"];
  const params: unknown[] = [];
  const add = (clause: string, value: unknown) => {
    params.push(value);
    where.push(clause.replaceAll("?", `$${params.length}`));
  };
  const q = query.q?.trim();
  if (q) {
    // A name or ticker fragment, or an exact mint or creator address.
    params.push(`%${q.replace(/[\\%_]/g, "\\$&")}%`, q);
    const like = `$${params.length - 1}`;
    const exact = `$${params.length}`;
    where.push(`(name ilike ${like} or symbol ilike ${like} or mint = ${exact} or creator = ${exact})`);
  }
  if (query.mode && MODE_IN[query.mode]) add("mode = ?", MODE_IN[query.mode]);
  if (query.status === "new") where.push("coalesce(token_status, 'new') = 'new'");
  else if (query.status) add("token_status = ?", query.status);
  if (query.category) add("quote_category = ?", query.category);
  if (query.quoteMint) add("quote_mint = ?", query.quoteMint);
  if (query.creator) add("creator = ?", query.creator);
  const filter = where.join(" and ");
  const pageSize = Math.max(1, Math.min(100, query.pageSize));
  const page = Math.max(1, query.page);
  const [counted, rows] = await Promise.all([
    db.query<{ total: string }>(`select count(*) as total from sigil_launches where ${filter}`, params),
    db.query(
      `select * from sigil_launches where ${filter} order by ${SORTS[query.sort ?? ""] ?? SORTS.marketCap}, mint
       limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
  ]);
  const total = Number(counted[0]?.total ?? 0);
  return {
    tokens: rows.map(toToken),
    pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  };
}

/** The quote tokens and categories that coins on Sigil actually use, for the filters. */
export async function launchFacets(db: Database) {
  const rows = await db.query<{ quote_mint: string; quote_symbol: string; quote_category: string | null; coins: string }>(
    `select quote_mint, max(quote_symbol) as quote_symbol, max(quote_category) as quote_category, count(*) as coins
       from sigil_launches where status = 'live' group by quote_mint order by count(*) desc`,
  );
  return rows.map((row) => ({ mint: row.quote_mint, symbol: row.quote_symbol, category: row.quote_category, coins: Number(row.coins) }));
}

const DAYS = 30;

/** Sigil's own launchpad figures. Market sums use the latest copy of StonkFun's numbers for each coin. */
export async function launchpadStats(db: Database) {
  const [totals, sealed, daily, modes, quotes] = await Promise.all([
    db.query<Record<string, string | null>>(
      `select count(*) as launches,
              count(*) filter (where token_status = 'graduated') as graduated,
              count(*) filter (where token_status = 'aboutToGraduate') as about_to_graduate,
              count(distinct creator) as creators,
              coalesce(sum(market_cap_usd), 0) as market_cap_usd,
              coalesce(sum(volume_24h_usd), 0) as volume_24h_usd,
              coalesce(sum(liquidity_usd), 0) as liquidity_usd,
              count(*) filter (where launched_at > now() - interval '24 hours') as launches_24h,
              min(refreshed_at) as oldest_refresh
         from sigil_launches where status = 'live'`,
    ),
    db.query<{ sealed: string }>(
      `select count(*) as sealed from sigil_launches l
        where l.status = 'live' and exists (select 1 from sigil_seals s where s.mint = l.mint and s.creator_status = 'match')`,
    ),
    db.query<{ day: string; launches: string }>(
      `select to_char(launched_at at time zone 'UTC', 'YYYY-MM-DD') as day, count(*) as launches
         from sigil_launches where status = 'live' and launched_at > now() - make_interval(days => $1)
        group by 1`,
      [DAYS],
    ),
    db.query<{ mode: LaunchMode; launches: string; graduated: string }>(
      `select mode, count(*) as launches, count(*) filter (where token_status = 'graduated') as graduated
         from sigil_launches where status = 'live' group by mode`,
    ),
    launchFacets(db),
  ]);
  const row = totals[0] ?? {};
  const launches = Number(row.launches ?? 0);
  const graduated = Number(row.graduated ?? 0);
  const byDay = new Map(daily.map((entry) => [entry.day, Number(entry.launches)]));
  const days: { date: string; launches: number }[] = [];
  for (let back = DAYS - 1; back >= 0; back -= 1) {
    const date = new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
    days.push({ date, launches: byDay.get(date) ?? 0 });
  }
  return {
    launches,
    launches24h: Number(row.launches_24h ?? 0),
    sealed: Number(sealed[0]?.sealed ?? 0),
    graduated,
    aboutToGraduate: Number(row.about_to_graduate ?? 0),
    graduationRate: launches ? graduated / launches : null,
    creators: Number(row.creators ?? 0),
    marketCapUsd: Number(row.market_cap_usd ?? 0),
    volume24hUsd: Number(row.volume_24h_usd ?? 0),
    liquidityUsd: Number(row.liquidity_usd ?? 0),
    marketAsOf: iso(row.oldest_refresh),
    days,
    modes: (["standard", "holder-rewards", "community"] as LaunchMode[]).map((mode) => {
      const found = modes.find((entry) => entry.mode === mode);
      return { mode, launches: Number(found?.launches ?? 0), graduated: Number(found?.graduated ?? 0) };
    }),
    quotes: quotes.slice(0, 8),
  };
}
