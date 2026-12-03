import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// What the chain holds, by address: the program that owns the account there, and its data.
const chain = new Map<string, { owner: string; data: Buffer }>();

vi.mock("@/lib/solana/rpc", () => ({
  RpcError: class RpcError extends Error {},
  rpc: async (_method: string, params: [string[]]) => ({
    value: params[0].map((address) => {
      const account = chain.get(address);
      return account ? { owner: account.owner, data: [account.data.toString("base64"), "base64"] } : null;
    }),
  }),
}));
vi.mock("@/lib/stonkfun/server", () => ({
  UpstreamError: class UpstreamError extends Error {},
  sfRead: async () => {
    throw new Error("StonkFun is not reachable in this test.");
  },
}));

import { getPdaLaunchpadPoolId, LaunchpadPool } from "@raydium-io/raydium-sdk-v2";
import { PublicKey } from "@solana/web3.js";
import { PgLogStore } from "@/lib/log/pg-store";
import { addressInUse, confirmLaunch, creatorLookup, getLaunch, listLaunches, recordBuild, sweep, type BuildRecord } from "@/lib/launchpad/registry";
import { openDatabase, type Database } from "@/lib/server/db";
import { LAUNCHLAB_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@/lib/solana/constants";
import { POOL_LAYOUT, poolAddress, readPool } from "@/lib/solana/pool";
import { makeWallet } from "./helpers";

const SYSTEM = "11111111111111111111111111111111";
const creator = makeWallet(1).address;
const stranger = makeWallet(2).address;
const platform = makeWallet(3).address;
const address = (index: number) => makeWallet(200 + index).address;

const put = (target: string, owner: string, data: Buffer = Buffer.alloc(0)) => chain.set(target, { owner, data });

/** A LaunchLab pool account as the chain stores it, with the three fields Sigil reads. */
function pool(fields: { mint: string; creator: string; platform: string }): Buffer {
  const data = Buffer.alloc(LaunchpadPool.span);
  new PublicKey(fields.mint).toBuffer().copy(data, LaunchpadPool.offsetOf("mintA"));
  new PublicKey(fields.creator).toBuffer().copy(data, LaunchpadPool.offsetOf("creator"));
  new PublicKey(fields.platform).toBuffer().copy(data, LaunchpadPool.offsetOf("platformId"));
  return data;
}

function build(index: number): BuildRecord {
  return {
    mint: address(index), creator, name: `Coin ${index}`, symbol: `C${index}`, metadataUri: "ipfs://meta", mode: "standard",
    taxBps: null, quoteMint: "So11111111111111111111111111111111111111112", quoteSymbol: "SOL", quoteCategory: "solana",
    pool: address(index + 50), platform,
  };
}

describe("the LaunchLab pool account", () => {
  it("is read at the offsets of the Raydium SDK's layout", () => {
    expect(POOL_LAYOUT).toEqual({
      size: LaunchpadPool.span,
      platform: LaunchpadPool.offsetOf("platformId"),
      mint: LaunchpadPool.offsetOf("mintA"),
      creator: LaunchpadPool.offsetOf("creator"),
    });
    const facts = { mint: address(1), creator, platform };
    expect(readPool(pool(facts))).toEqual(facts);
    expect(readPool(Buffer.alloc(100))).toBeNull();
  });

  it("is found at the address the SDK derives", () => {
    const quote = "So11111111111111111111111111111111111111112";
    const expected = getPdaLaunchpadPoolId(new PublicKey(LAUNCHLAB_PROGRAM_ID), new PublicKey(address(1)), new PublicKey(quote)).publicKey.toBase58();
    expect(poolAddress(address(1), quote)).toBe(expected);
  });
});

describe("confirming a launch", () => {
  let db: Database;
  const mint = build(1).mint;
  const poolAddress = build(1).pool as string;
  const refused = () => expect(confirmLaunch(db, mint, null)).rejects.toMatchObject({ status: 409 });

  beforeAll(async () => {
    db = await openDatabase(undefined, "memory://");
    await new PgLogStore(db).migrate();
  });
  afterAll(() => db.close());

  it("does not know a mint Sigil never built", async () => {
    put(address(9), TOKEN_2022_PROGRAM_ID);
    await expect(confirmLaunch(db, address(9), null)).rejects.toMatchObject({ status: 404 });
  });

  it("waits while nothing is on chain", async () => {
    await recordBuild(db, build(1));
    await refused();
  });

  it("is not fooled by SOL sent to the mint address", async () => {
    put(mint, SYSTEM);
    expect(await addressInUse(mint)).toBe(true);
    await refused();
  });

  it("is not fooled by a mint made outside LaunchLab", async () => {
    put(mint, TOKEN_2022_PROGRAM_ID);
    await refused();
    put(poolAddress, SYSTEM, pool({ mint, creator, platform }));
    await refused();
  });

  it("is not fooled by a pool for another mint, creator or platform", async () => {
    put(poolAddress, LAUNCHLAB_PROGRAM_ID, pool({ mint: address(8), creator, platform }));
    await refused();
    put(poolAddress, LAUNCHLAB_PROGRAM_ID, pool({ mint, creator: stranger, platform }));
    await refused();
    put(poolAddress, LAUNCHLAB_PROGRAM_ID, pool({ mint, creator, platform: stranger }));
    await refused();
    put(poolAddress, LAUNCHLAB_PROGRAM_ID, Buffer.alloc(40));
    await refused();
    expect((await getLaunch(db, mint))?.status).toBe("built");
    expect(await creatorLookup(db)(mint)).toBeNull();
  });

  it("goes live once the mint and its own LaunchLab pool exist", async () => {
    put(poolAddress, LAUNCHLAB_PROGRAM_ID, pool({ mint, creator, platform }));
    const launch = await confirmLaunch(db, mint, "signature-1");
    expect(launch).toMatchObject({ status: "live", signature: "signature-1" });
    expect((await listLaunches(db, { page: 1, pageSize: 10 })).tokens.map((token) => token.mint)).toEqual([mint]);
    expect(await creatorLookup(db)(mint)).toMatchObject({ creator });
  });

  it("finds launches the browser never reported, and only those that landed", async () => {
    await recordBuild(db, build(2));
    await recordBuild(db, build(3));
    put(build(2).mint, TOKEN_2022_PROGRAM_ID);
    put(build(2).pool as string, LAUNCHLAB_PROGRAM_ID, pool({ mint: build(2).mint, creator, platform }));
    put(build(3).mint, SYSTEM);
    await sweep(db);
    expect((await getLaunch(db, build(2).mint))?.status).toBe("live");
    expect((await getLaunch(db, build(3).mint))?.status).toBe("built");
  });
});
