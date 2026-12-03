import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { PgLogStore } from "@/lib/log/pg-store";
import { openDatabase, type Database } from "@/lib/server/db";
import { getFile, MAX_FILE_BYTES, putFile, rawCid, storedCids } from "@/lib/server/files";
import { imageHash } from "@/lib/server/images";
import { fileLinks, ipfsMode, pinBytes, readSiteFile, siteFileCid } from "@/lib/server/ipfs";

// The embedded engine always runs. Point TEST_DATABASE_URL at an empty Postgres to run the same tests there.
const targets: [string, string | undefined][] = [["embedded", undefined]];
if (process.env.TEST_DATABASE_URL) targets.push(["Postgres", process.env.TEST_DATABASE_URL]);

const text = (value: string) => new TextEncoder().encode(value);
// `echo -n hello | ipfs add --cid-version=1 --raw-leaves` gives this address.
const HELLO_CID = "bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq";

describe.each(targets)("file store (%s)", (_name, url) => {
  let db: Database;
  beforeAll(async () => {
    db = await openDatabase(url, "memory://");
    await db.exec("drop table if exists sigil_files");
    await new PgLogStore(db).migrate();
  });
  afterAll(() => db.close());

  it("stores a file under the IPFS address of its bytes and reads it back unchanged", async () => {
    expect(rawCid(text("hello"))).toBe(HELLO_CID);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255, 1, 254, 0, 0]);
    const cid = await putFile(db, png, "coin.png", "image/png");
    expect(cid).toBe(rawCid(png));
    const file = await getFile(db, cid);
    expect(file?.contentType).toBe("image/png");
    expect([...file!.bytes]).toEqual([...png]);
  });

  it("writes a file once: storing the same bytes again changes nothing", async () => {
    const cid = await putFile(db, text("hello"), "first.txt", "text/plain");
    expect(await putFile(db, text("hello"), "second.txt", "application/json")).toBe(cid);
    expect(cid).toBe(HELLO_CID);
    expect((await getFile(db, cid))?.contentType).toBe("text/plain");
    expect(await db.query("select name from sigil_files where cid = $1", [cid])).toEqual([{ name: "first.txt" }]);
  });

  it("refuses empty and oversized files, and unknown or malformed addresses", async () => {
    await expect(putFile(db, new Uint8Array(0), "empty", "text/plain")).rejects.toThrow();
    await expect(putFile(db, new Uint8Array(MAX_FILE_BYTES + 1), "big", "image/png")).rejects.toThrow();
    expect(await getFile(db, rawCid(text("never stored")))).toBeNull();
    expect(await getFile(db, "../../etc/passwd")).toBeNull();
  });

  it("never serves bytes that no longer match their address", async () => {
    const cid = await putFile(db, text("the real metadata"), "meta.json", "application/json");
    await db.query("update sigil_files set bytes = $2 where cid = $1", [cid, Buffer.from(text("swapped"))]);
    expect(await getFile(db, cid)).toBeNull();
  });

  it("reports which addresses it holds", async () => {
    const held = await putFile(db, text("a proof"), "proof.json", "application/json");
    const elsewhere = rawCid(text("pinned on IPFS only"));
    expect(await storedCids(db, [held, elsewhere, "not a cid"])).toEqual(new Set([held]));
    expect(await storedCids(db, [])).toEqual(new Set());
  });
});

describe("storage mode", () => {
  const KEYS = ["PINATA_JWT", "SIGIL_FILE_STORE", "SIGIL_DEV_IPFS", "APP_ORIGIN", "NODE_ENV"] as const;
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  const set = (values: Partial<Record<(typeof KEYS)[number], string>>) => {
    const env = process.env as Record<string, string | undefined>;
    for (const key of KEYS) delete env[key];
    Object.assign(env, values);
  };
  afterEach(() => set(saved as Record<string, string>));

  it("uses the database only when asked to, and Pinata whenever a key is set", () => {
    set({ NODE_ENV: "production" });
    expect(ipfsMode()).toBe("off");
    set({ NODE_ENV: "production", SIGIL_FILE_STORE: "database", APP_ORIGIN: "https://sigil.example" });
    expect(ipfsMode()).toBe("database");
    set({ NODE_ENV: "production", SIGIL_FILE_STORE: "database", APP_ORIGIN: "https://sigil.example", PINATA_JWT: "token" });
    expect(ipfsMode()).toBe("pinata");
    set({ NODE_ENV: "development" });
    expect(ipfsMode()).toBe("local-stand-in");
    set({ NODE_ENV: "development", SIGIL_FILE_STORE: "database" });
    expect(ipfsMode()).toBe("database");
  });

  it("stays off in production without a public https address to build metadata links from", () => {
    for (const origin of [undefined, "", "http://sigil.example", "https://sigil.example/app", "sigil.example"]) {
      set({ NODE_ENV: "production", SIGIL_FILE_STORE: "database", ...(origin === undefined ? {} : { APP_ORIGIN: origin }) });
      expect(ipfsMode(), String(origin)).toBe("off");
    }
    set({ NODE_ENV: "production", SIGIL_FILE_STORE: "database", APP_ORIGIN: "https://sigil.example/" });
    expect(ipfsMode()).toBe("database");
  });

  it("recognises links to its own files and nothing else", () => {
    set({ APP_ORIGIN: "https://sigil.example" });
    expect(siteFileCid(`https://sigil.example/api/ipfs/${HELLO_CID}`)).toBe(HELLO_CID);
    expect(siteFileCid(`https://evil.example/api/ipfs/${HELLO_CID}`)).toBeNull();
    expect(siteFileCid(`https://sigil.example.evil.example/api/ipfs/${HELLO_CID}`)).toBeNull();
    expect(siteFileCid("https://sigil.example/api/ipfs/../status")).toBeNull();
    expect(siteFileCid(`https://sigil.example/api/ipfs/${HELLO_CID}/extra`)).toBeNull();
    set({});
    expect(siteFileCid(`/api/ipfs/${HELLO_CID}`)).toBeNull();
  });
});

// The same path the API routes take: the server's own database, found through the environment.
describe("pinning to the database", () => {
  const saved = { ...process.env };
  beforeAll(() => {
    const env = process.env as Record<string, string | undefined>;
    delete env.DATABASE_URL;
    delete env.PINATA_JWT;
    Object.assign(env, { PGLITE_DIR: "memory://", NODE_ENV: "production", SIGIL_FILE_STORE: "database", APP_ORIGIN: "https://sigil.example" });
  });
  afterAll(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });

  it("stores the file and answers with a link on this site that serves it", async () => {
    const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7, 7, 7]);
    const pinned = await pinBytes(image, "COIN-image.png", "image/png");
    expect(pinned).toEqual({ cid: rawCid(image), uri: `https://sigil.example/api/ipfs/${rawCid(image)}`, local: false, store: "database" });
    const served = await readSiteFile(pinned.cid);
    expect(served?.contentType).toBe("image/png");
    expect([...served!.bytes]).toEqual([...image]);
    expect(await readSiteFile(rawCid(text("unknown")))).toBeNull();
  });

  it("keeps serving stored files after the site moves to Pinata", async () => {
    const pinned = await pinBytes(text('{"name":"Coin"}'), "COIN-metadata.json", "application/json");
    process.env.PINATA_JWT = "token";
    try {
      expect(ipfsMode()).toBe("pinata");
      expect((await readSiteFile(pinned.cid))?.contentType).toBe("application/json");
    } finally {
      delete process.env.PINATA_JWT;
    }
  });

  it("links a proof to this site when it holds it, and to the IPFS gateway otherwise", async () => {
    const held = (await pinBytes(text('{"type":"sigil.attestation"}'), "sigil-seal.json", "application/json")).cid;
    const onIpfs = rawCid(text("pinned before the switch"));
    const links = await fileLinks([held, onIpfs]);
    expect(links.get(held)).toEqual({ url: `https://sigil.example/api/ipfs/${held}`, store: "site" });
    expect(links.get(onIpfs)?.store).toBe("ipfs");
    expect(links.get(onIpfs)?.url.endsWith(`/${onIpfs}`)).toBe(true);
  });

  it("hashes a coin image it stores itself for the copycat check, without downloading it", async () => {
    const image = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3, 4]);
    const pinned = await pinBytes(image, "COPY-image.jpeg", "image/jpeg");
    expect(await imageHash(pinned.uri, false)).toBeNull();
    expect(await imageHash(pinned.uri, true)).toBe(bytesToHex(sha256(image)));
    expect(await imageHash(pinned.uri, false)).toBe(bytesToHex(sha256(image)));
  });
});
