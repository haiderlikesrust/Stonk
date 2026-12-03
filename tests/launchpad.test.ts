import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgLogStore } from "@/lib/log/pg-store";
import { getLaunch, getLaunchedToken, launchFacets, launchpadStats, listLaunches, recordBuild, type BuildRecord } from "@/lib/launchpad/registry";
import { openDatabase, type Database } from "@/lib/server/db";
import { makeWallet } from "./helpers";

// The embedded engine always runs. Point TEST_DATABASE_URL at an empty Postgres to run the same tests there.
const targets: [string, string | undefined][] = [["embedded", undefined]];
if (process.env.TEST_DATABASE_URL) targets.push(["Postgres", process.env.TEST_DATABASE_URL]);

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const alice = makeWallet(1).address;
const bob = makeWallet(2).address;

function build(index: number, overrides: Partial<BuildRecord> = {}): BuildRecord {
  return {
    mint: makeWallet(100 + index).address, creator: alice, name: `Coin ${index}`, symbol: `C${index}`, metadataUri: "ipfs://meta",
    mode: "standard", taxBps: null, quoteMint: SOL, quoteSymbol: "SOL", quoteCategory: "solana", pool: null, ...overrides,
  };
}

describe.each(targets)("launchpad registry (%s)", (_name, url) => {
  let db: Database;
  const live = (mint: string, fields: { cap?: number; volume?: number; status?: string; daysAgo?: number } = {}) =>
    db.query(
      `update sigil_launches set status = 'live', launched_at = now() - make_interval(days => $2), market_cap_usd = $3,
              volume_24h_usd = $4, token_status = $5, refreshed_at = now() where mint = $1`,
      [mint, fields.daysAgo ?? 0, fields.cap ?? null, fields.volume ?? null, fields.status ?? "new"],
    );

  beforeAll(async () => {
    db = await openDatabase(url, "memory://");
    await db.exec("drop table if exists sigil_launches");
    await new PgLogStore(db).migrate();
  });
  afterAll(() => db.close());

  it("lists nothing until a built launch is live", async () => {
    await recordBuild(db, build(1));
    expect((await getLaunch(db, build(1).mint))?.status).toBe("built");
    expect((await listLaunches(db, { page: 1, pageSize: 10 })).tokens).toEqual([]);
    expect(await getLaunchedToken(db, build(1).mint)).toBeNull();
    expect((await launchpadStats(db)).launches).toBe(0);
  });

  it("lets the same wallet rebuild an unlaunched mint, and nobody else", async () => {
    await recordBuild(db, build(1, { name: "Renamed" }));
    expect((await getLaunch(db, build(1).mint))?.name).toBe("Renamed");
    await expect(recordBuild(db, build(1, { creator: bob }))).rejects.toMatchObject({ status: 409 });
    expect((await getLaunch(db, build(1).mint))?.creator).toBe(alice);
  });

  it("refuses to build again for a mint that already launched", async () => {
    await live(build(1).mint, { cap: 5_000, volume: 100 });
    await expect(recordBuild(db, build(1))).rejects.toMatchObject({ status: 409 });
  });

  it("shows a live launch from its own details until StonkFun has a record", async () => {
    const token = await getLaunchedToken(db, build(1).mint);
    expect(token).toMatchObject({ name: "Renamed", symbol: "C1", creator: alice, mode: "standard", status: "new", quote: { mint: SOL, symbol: "SOL" } });
  });

  it("filters, searches, sorts and pages", async () => {
    await recordBuild(db, build(2, { mode: "holder-rewards", taxBps: 300, quoteMint: USDC, quoteSymbol: "USDC", quoteCategory: "stable" }));
    await recordBuild(db, build(3, { creator: bob, mode: "community", name: "Bob's 100% coin" }));
    await recordBuild(db, build(4)); // never launched
    await live(build(2).mint, { cap: 90_000, volume: 20, status: "graduated", daysAgo: 2 });
    await live(build(3).mint, { cap: 700, volume: 900, daysAgo: 1 });

    const names = async (query: Parameters<typeof listLaunches>[1]) => (await listLaunches(db, query)).tokens.map((token) => token.symbol);
    const page = { page: 1, pageSize: 10 };
    expect(await names(page)).toEqual(["C2", "C1", "C3"]);
    expect(await names({ ...page, sort: "newest" })).toEqual(["C1", "C3", "C2"]);
    expect(await names({ ...page, sort: "volume" })).toEqual(["C3", "C1", "C2"]);
    expect(await names({ ...page, mode: "reward" })).toEqual(["C2"]);
    expect(await names({ ...page, mode: "community" })).toEqual(["C3"]);
    expect(await names({ ...page, status: "graduated" })).toEqual(["C2"]);
    expect(await names({ ...page, status: "new" })).toEqual(["C1", "C3"]);
    expect(await names({ ...page, category: "stable" })).toEqual(["C2"]);
    expect(await names({ ...page, quoteMint: SOL })).toEqual(["C1", "C3"]);
    expect(await names({ ...page, creator: bob })).toEqual(["C3"]);
    expect(await names({ ...page, q: "renam" })).toEqual(["C1"]);
    expect(await names({ ...page, q: build(2).mint })).toEqual(["C2"]);
    expect(await names({ ...page, q: bob })).toEqual(["C3"]);
    expect(await names({ ...page, q: "100%" })).toEqual(["C3"]);
    expect(await names({ ...page, q: "%" })).toEqual(["C3"]); // a literal percent sign, not a wildcard

    const second = await listLaunches(db, { page: 2, pageSize: 2 });
    expect(second.tokens.map((token) => token.symbol)).toEqual(["C3"]);
    expect(second.pagination).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
  });

  it("carries the transfer tax and mode of a launch", async () => {
    const reward = await getLaunchedToken(db, build(2).mint);
    expect(reward).toMatchObject({ mode: "reward", transferFee: { bps: 300 } });
  });

  it("counts only live launches in the stats", async () => {
    const stats = await launchpadStats(db);
    expect(stats).toMatchObject({ launches: 3, graduated: 1, creators: 2, marketCapUsd: 95_700, volume24hUsd: 1_020, sealed: 0 });
    expect(stats.graduationRate).toBeCloseTo(1 / 3);
    expect(stats.days).toHaveLength(30);
    expect(stats.days.reduce((sum, day) => sum + day.launches, 0)).toBe(3);
    expect(stats.days.at(-1)?.launches).toBe(1);
    expect(stats.modes).toEqual([
      { mode: "standard", launches: 1, graduated: 0 },
      { mode: "holder-rewards", launches: 1, graduated: 1 },
      { mode: "community", launches: 1, graduated: 0 },
    ]);
    expect(await launchFacets(db)).toEqual([
      { mint: SOL, symbol: "SOL", category: "solana", coins: 2 },
      { mint: USDC, symbol: "USDC", category: "stable", coins: 1 },
    ]);
  });
});
