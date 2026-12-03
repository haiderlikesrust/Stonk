import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { computeBodyHash, computeEntryHash, GENESIS_HASH } from "@/lib/log/chain";
import { canonicalBytes } from "@/lib/pq/canonical";
import { sha256 } from "@noble/hashes/sha2.js";
import { base32nopad } from "@scure/base";
import type { Attestation } from "@/lib/pq/types";
import { makeIdentity } from "./helpers";

/**
 * The offline verifier is a separate implementation. These tests check that it
 * agrees with the signer in src/lib/pq on real proofs, and rejects altered ones.
 */
const SCRIPT = path.resolve(import.meta.dirname, "../verifier/verify.mjs");
const dir = mkdtempSync(path.join(tmpdir(), "sigil-verifier-"));

function run(name: string, value: unknown) {
  const file = path.join(dir, name);
  writeFileSync(file, JSON.stringify(value));
  const result = spawnSync(process.execPath, [SCRIPT, file, "--json"], { encoding: "utf8" });
  return { code: result.status, report: result.stdout ? JSON.parse(result.stdout) : null };
}

function logged(attestation: Attestation, ipfsCid: string | null) {
  const bodyHash = computeBodyHash({ attestation, ipfsCid });
  const entry = { seq: 7, prevHash: GENESIS_HASH.replace(/0$/, "1"), type: "launch.attest", bodyHash, createdAt: "2026-12-03T10:00:00.000Z" };
  return { seq: entry.seq, prevHash: entry.prevHash, bodyHash, createdAt: entry.createdAt, entryHash: computeEntryHash(entry), ipfsCid };
}

describe("offline verifier", () => {
  let attestation: Attestation;
  beforeAll(() => {
    attestation = makeIdentity(41, 42).seal({ name: "Offline Coin", ticker: "OFF" });
  });

  it("accepts a real proof file, including its log record and IPFS address", () => {
    const digest = sha256(canonicalBytes(attestation));
    const cid = `b${base32nopad.encode(Uint8Array.of(1, 0x55, 0x12, 0x20, ...digest)).toLowerCase()}`;
    const { code, report } = run("good.json", { v: 1, type: "sigil.proof", attestation, log: logged(attestation, cid) });
    expect(report.checks.map((check: { ok: boolean }) => check.ok)).toEqual(Array(9).fill(true));
    expect(report.valid).toBe(true);
    expect(code).toBe(0);
  });

  it("accepts a bare attestation and prints a readable report", () => {
    const file = path.join(dir, "bare.json");
    writeFileSync(file, JSON.stringify(attestation));
    const output = execFileSync(process.execPath, [SCRIPT, file], { encoding: "utf8" });
    expect(output).toContain("VALID.");
    expect(output).toContain("no log record");
  });

  it("rejects a proof whose name was changed after signing", () => {
    const altered = structuredClone(attestation);
    altered.payload.name = "Offline Coin 2";
    const { code, report } = run("renamed.json", altered);
    expect(code).toBe(1);
    expect(report.valid).toBe(false);
    const failed = report.checks.filter((check: { ok: boolean }) => !check.ok).map((check: { title: string }) => check.title);
    expect(failed).toEqual(["WOTS+ one-time signature", "SLH-DSA-128s signature", "ML-DSA-65 signature", "Falcon-512 signature"]);
  });

  it("rejects a proof with one broken signature out of four", () => {
    const altered = structuredClone(attestation);
    altered.signatures.falcon512 = makeIdentity(41, 42).seal({ name: "Other", ticker: "OTH" }).signatures.falcon512;
    const { code, report } = run("falcon.json", altered);
    expect(code).toBe(1);
    expect(report.checks.filter((check: { ok: boolean }) => !check.ok)).toHaveLength(1);
  });

  it("rejects a proof moved to another creator wallet", () => {
    const altered = structuredClone(attestation);
    altered.payload.creator = makeIdentity(41, 43).wallet.address;
    expect(run("creator.json", altered).code).toBe(1);
  });

  it("rejects a log record that belongs to a different proof", () => {
    const other = makeIdentity(41, 42).seal({ name: "Another", ticker: "ANO" });
    const { code, report } = run("log.json", { v: 1, type: "sigil.proof", attestation, log: logged(other, null) });
    expect(code).toBe(1);
    expect(report.checks.at(-1).title).toBe("Log record matches this proof");
  });

  it("exits 2 on a file that is not a proof", () => {
    expect(run("junk.json", { hello: "world" }).code).toBe(2);
  });
});
