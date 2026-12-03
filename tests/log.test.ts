import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "@/lib/server/db";
import { PgLogStore } from "@/lib/log/pg-store";
import { verifyChain } from "@/lib/log/chain";
import {
  findCopycats,
  refreshPendingSeals,
  sealSummaries,
  submitAttestation,
  submitLink,
  submitRevocation,
  submitRotation,
  submitUpdate,
} from "@/lib/log/service";
import { prepareEpoch, signKeyCert, signLaunch, signRevocation, signUpdate } from "@/lib/pq/sign";
import { makeIdentity, makePayload, makeWallet, type TestIdentity } from "./helpers";

// The embedded engine always runs. Point TEST_DATABASE_URL at an empty Postgres
// database to run the same suite against the real thing.
const targets: [string, string | undefined][] = [["embedded Postgres", undefined]];
if (process.env.TEST_DATABASE_URL) targets.push(["Postgres", process.env.TEST_DATABASE_URL]);

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "accepted",
    (error) => error.code ?? String(error),
  );

describe.each(targets)("transparency log on %s", (_name, url) => {
  let db: Database;
  let store: PgLogStore;
  let alice: TestIdentity;
  let mallory: TestIdentity;
  const mintA = makeWallet(201).address;
  const mintB = makeWallet(202).address;
  const mintC = makeWallet(203).address;

  beforeAll(async () => {
    db = await openDatabase(url, "memory://");
    await db.exec("drop table if exists sigil_seals, sigil_identities, sigil_log cascade");
    store = new PgLogStore(db);
    await store.migrate();
    await store.migrate(); // applying the schema twice must be harmless
    alice = makeIdentity(41, 51);
    mallory = makeIdentity(42, 52);
  });
  afterAll(() => db.close());

  it("links an identity to a wallet once", async () => {
    const entry = await submitLink(store, { link: alice.link, keyCert: alice.keyCert });
    expect(entry.seq).toBe(1);
    expect(entry.prevHash).toBe("0".repeat(64));
    expect(await code(submitLink(store, { link: alice.link, keyCert: alice.keyCert }))).toBe("identity_exists");
    const record = await store.identity(alice.keyCert.body.identityKey);
    expect(record).toMatchObject({ wallet: alice.wallet.address, epoch: 0, status: "active" });
  });

  it("refuses a second identity for a wallet that already has one", async () => {
    // Someone who broke the wallet's Ed25519 key can sign a link, but cannot
    // displace the identity already recorded for that wallet.
    const thief = makeIdentity(43, 51);
    expect(await code(submitLink(store, { link: thief.link, keyCert: thief.keyCert }))).toBe("wallet_linked");
  });

  it("rejects a link whose wallet signature is forged", async () => {
    const forged = { ...mallory.link, walletSignature: alice.link.walletSignature };
    expect(await code(submitLink(store, { link: forged, keyCert: mallory.keyCert }))).toBe("invalid");
    await submitLink(store, { link: mallory.link, keyCert: mallory.keyCert });
  });

  it("accepts a seal and indexes it", async () => {
    const attestation = alice.seal({ mint: mintA, name: "Signet Coin", ticker: "SGNT" });
    const entry = await submitAttestation(store, { attestation }, { pin: async () => "bafytestcid" });
    expect(entry).toMatchObject({ type: "launch.attest", mint: mintA, wotsLeaf: 0, epoch: 0 });
    expect(entry.body.ipfsCid).toBe("bafytestcid");
    const [seal] = await store.sealsForMints([mintA]);
    expect(seal).toMatchObject({ creator: alice.wallet.address, nameNorm: "signetcoin", creatorStatus: "pending" });
    expect(await store.highestLeaf(alice.keyCert.body.identityKey, 0)).toBe(0);
  });

  it("never accepts a second signature from the same WOTS+ leaf, and does not pin it", async () => {
    let pinned = 0;
    const reused = signLaunch(alice.seed, alice.material, makePayload(alice.seed, alice.wallet, { mint: mintB }), 0, alice.keyCert, alice.link);
    expect(await code(submitAttestation(store, { attestation: reused }, { pin: async () => (pinned++, "cid") }))).toBe("leaf_used");
    expect(pinned).toBe(0);
    expect(await code(submitAttestation(store, { attestation: alice.seal({ mint: mintA }) }))).toBe("already_sealed");
  });

  it("rejects tampered and unlinked seals", async () => {
    const good = alice.seal({ mint: mintB });
    const tampered = { ...good, payload: { ...good.payload, ticker: "EVIL" } };
    expect(await code(submitAttestation(store, { attestation: tampered }))).toBe("invalid");
    const stranger = makeIdentity(44, 54);
    expect(await code(submitAttestation(store, { attestation: stranger.seal({ mint: mintB }) }))).toBe("unknown_identity");
    await submitAttestation(store, { attestation: good });
  });

  it("marks a seal as sealed only when the launchpad names the same creator", async () => {
    // Mallory seals Alice's mint after seeing it on chain.
    await submitAttestation(store, { attestation: mallory.seal({ mint: mintA, name: "Signet Coin", ticker: "SGNT" }) });
    const lookup = async (mint: string) =>
      mint === mintA ? { creator: alice.wallet.address, createdAt: "2026-12-01T00:00:00.000Z" } : null;
    const summaries = await sealSummaries(store, [mintA, mintB, mintC], lookup);
    expect(summaries[mintA]).toMatchObject({ state: "sealed", creator: alice.wallet.address });
    expect(summaries[mintB].state).toBe("pending");
    expect(summaries[mintC].state).toBe("unsealed");
    const seals = await store.sealsForMints([mintA]);
    expect(seals.find((s) => s.creator === mallory.wallet.address)?.creatorStatus).toBe("mismatch");
    // A lookup that fails must not change anything.
    await refreshPendingSeals(store, await store.sealsForMints([mintB]), async () => { throw new Error("down"); });
    expect((await store.sealsForMints([mintB]))[0].creatorStatus).toBe("pending");
  });

  it("flags copies of a sealed coin by name, ticker or image", async () => {
    const flags = await findCopycats(store, [
      { mint: mintC, name: "SIGNET  coin!", symbol: "sgnt", createdAt: "2026-12-02T00:00:00.000Z", imageHash: "ab".repeat(32) },
      { mint: makeWallet(204).address, name: "Other", symbol: "SGNT", createdAt: "2026-11-01T00:00:00.000Z" },
      { mint: makeWallet(205).address, name: "Unrelated", symbol: "UNRL" },
      { mint: mintA, name: "Signet Coin", symbol: "SGNT" },
    ]);
    expect(flags[mintC]).toMatchObject({ reasons: ["name", "ticker", "image"], original: { mint: mintA } });
    expect(flags[makeWallet(204).address]).toBeNull(); // older than the sealed coin
    expect(flags[makeWallet(205).address]).toBeNull();
    expect(flags[mintA]).toBeNull(); // the original itself
  });

  it("accepts signed updates only from the identity that sealed the coin", async () => {
    const body = {
      v: 1 as const, type: "sigil.update" as const, mint: mintA, identityKey: alice.keyCert.body.identityKey,
      epoch: 0, title: "Listing", text: "Trading is open.", timestamp: new Date().toISOString(),
    };
    const update = signUpdate(alice.seed, alice.material.keys, body, alice.keyCert);
    expect((await submitUpdate(store, { update })).type).toBe("creator.update");
    const other = signUpdate(mallory.seed, mallory.material.keys,
      { ...body, mint: mintB, identityKey: mallory.keyCert.body.identityKey }, mallory.keyCert);
    expect(await code(submitUpdate(store, { update: other }))).toBe("not_sealed_by_identity");
    expect(await store.entries({ limit: 10, type: "creator.update", mint: mintA })).toHaveLength(1);
  });

  it("rotates launch keys one epoch at a time and retires the old ones", async () => {
    const next = prepareEpoch(alice.seed, 1);
    const cert1 = signKeyCert(alice.seed, next, new Date().toISOString());
    const skip = signKeyCert(alice.seed, { ...next, keys: { ...next.keys, epoch: 2 } }, new Date().toISOString());
    expect(await code(submitRotation(store, { keyCert: skip }))).toBe("bad_epoch");
    expect((await submitRotation(store, { keyCert: cert1 })).epoch).toBe(1);
    expect(await code(submitAttestation(store, { attestation: alice.seal({ mint: mintC }) }))).toBe("stale_epoch");
    const fresh = signLaunch(alice.seed, next, makePayload(alice.seed, alice.wallet, { mint: mintC, epoch: 1 }), 0, cert1, alice.link);
    expect((await submitAttestation(store, { attestation: fresh })).wotsLeaf).toBe(0);
  });

  it("revokes an identity for good", async () => {
    const forged = signRevocation(alice.seed, "", new Date().toISOString());
    forged.body = { ...forged.body, identityKey: mallory.keyCert.body.identityKey };
    expect(await code(submitRevocation(store, { revocation: forged }))).toBe("invalid");
    const revocation = signRevocation(mallory.seed, "Key exposed", new Date().toISOString());
    await submitRevocation(store, { revocation });
    expect(await store.identity(mallory.keyCert.body.identityKey)).toMatchObject({ status: "revoked", revokeReason: "Key exposed" });
    expect(await code(submitAttestation(store, { attestation: mallory.seal({ mint: mintC }) }))).toBe("identity_revoked");
    expect(await code(submitRevocation(store, { revocation }))).toBe("identity_revoked");
    // The wallet is free again, so a fresh identity can take it.
    const reborn = makeIdentity(45, 52);
    expect((await submitLink(store, { link: reborn.link, keyCert: reborn.keyCert })).type).toBe("identity.link");
  });

  it("forms one hash chain that anyone can re-derive", async () => {
    const entries = await store.entries({ limit: 500, order: "asc" });
    expect(entries.map((entry) => entry.seq)).toEqual(entries.map((_, index) => index + 1));
    expect(verifyChain(entries)).toEqual({ ok: true, checked: entries.length });
    const edited = structuredClone(entries);
    (edited[3].body as { ipfsCid: string | null }).ipfsCid = "bafyother";
    expect(verifyChain(edited).ok).toBe(false);
    const dropped = entries.filter((entry) => entry.seq !== 4);
    expect(verifyChain(dropped).ok).toBe(false);
    expect((await store.head())?.seq).toBe(entries.length);
    expect(await store.counts()).toMatchObject({ entries: entries.length, identities: 3 });
  });

  it("cannot be edited or emptied, even by the server's own connection", async () => {
    await expect(db.query("update sigil_log set type = 'identity.link' where seq = 1")).rejects.toThrow(/append-only/);
    await expect(db.query("delete from sigil_log where seq = 1")).rejects.toThrow(/append-only/);
    await expect(db.exec("truncate sigil_log cascade")).rejects.toThrow(/append-only/);
  });

  it("announces new entries to listeners", async () => {
    const heard: string[] = [];
    const stop = await db.listen("sigil_log", (payload) => heard.push(payload));
    const carol = makeIdentity(46, 56);
    const entry = await submitLink(store, { link: carol.link, keyCert: carol.keyCert });
    await new Promise((resolve) => setTimeout(resolve, 300));
    stop();
    expect(heard).toContain(String(entry.seq));
  });

  it("keeps the chain intact under concurrent writers", async () => {
    const before = (await store.head())!.seq;
    const writers = [61, 62, 63, 64].map((fill) => makeIdentity(fill, fill + 100));
    await Promise.all(writers.map((w) => submitLink(store, { link: w.link, keyCert: w.keyCert })));
    const entries = await store.entries({ limit: 500, order: "asc" });
    expect(entries).toHaveLength(before + 4);
    expect(verifyChain(entries).ok).toBe(true);
  });
});
