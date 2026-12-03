#!/usr/bin/env node
/**
 * Sigil offline verifier.
 *
 * Checks a Sigil proof file on your own machine, without talking to Sigil.
 * It is a separate implementation from the website: it shares no code with it,
 * only the published formats. Its only dependencies are the audited noble and
 * scure libraries.
 *
 *   node verify.mjs proof.json            verify a proof file, fully offline
 *   node verify.mjs proof.json --json     machine-readable result
 *   node verify.mjs proof.json --log https://your-sigil-host
 *                                         also compare with the public log
 *
 * Exit code 0: every check passed. 1: at least one failed. 2: could not run.
 *
 * What a passing result means: the creator wallet and a post-quantum identity
 * vouched for each other, and that identity signed this exact launch (mint,
 * name, ticker, image hash, mode, quote pair, time) with four algorithms.
 * What it does not mean: it does not make the coin, the wallet or Solana
 * post-quantum, and it does not check the chain. Whether the mint was really
 * created by that wallet is a question for Solana, not for this file.
 */
import { readFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { falcon512 } from "@noble/post-quantum/falcon.js";
import { base32nopad, base58, base64 } from "@scure/base";

// ---------------------------------------------------------------- encoding

const text = (value) => new TextEncoder().encode(value);
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function unhex(value, length) {
  if (typeof value !== "string" || !/^([0-9a-f]{2})*$/.test(value)) throw new Error("expected lowercase hex");
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(value.slice(2 * i, 2 * i + 2), 16);
  if (length !== undefined && out.length !== length) throw new Error(`expected ${length} bytes, got ${out.length}`);
  return out;
}

function unb64(value, length) {
  if (typeof value !== "string") throw new Error("expected base64 text");
  const out = base64.decode(value);
  if (length !== undefined && out.length !== length) throw new Error(`expected ${length} bytes, got ${out.length}`);
  return out;
}

function join(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * Canonical JSON: keys sorted, no whitespace, integers only. Every Sigil
 * signature is made over these bytes.
 */
function canonical(value) {
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("canonical JSON allows only safe integers");
    return String(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  throw new Error(`canonical JSON does not allow ${typeof value}`);
}

/** The bytes a Sigil key signs: fixed header, message kind, canonical JSON. */
const signed = (kind, body) => text(`SIGIL-SIGNED-MESSAGE v1\n${kind}\n${canonical(body)}`);

// ------------------------------------------------------------------- WOTS+

const N = 32; // hash bytes
const W = 16; // Winternitz parameter
const CHAINS = 67; // 64 digest digits + 3 checksum digits

function tweak(type, a, b, c) {
  const out = new Uint8Array(16);
  const view = new DataView(out.buffer);
  out[0] = type;
  view.setUint32(1, a);
  view.setUint32(5, b);
  view.setUint32(9, c);
  return out;
}

/**
 * Recomputes the Merkle root implied by a WOTS+ signature. Every hash is
 * SHA-256(pubSeed padded to 64 bytes || 16-byte address || input).
 */
function wotsRoot({ root, pubSeed, height }, message, { leaf, sig, authPath }) {
  if (!Number.isInteger(height) || height < 1 || height > 16) throw new Error("bad tree height");
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= 2 ** height) throw new Error("leaf index out of range");
  if (sig.length !== CHAINS * N) throw new Error("WOTS+ signature has the wrong length");
  if (authPath.length !== height * N) throw new Error("Merkle path has the wrong length");

  const pad = new Uint8Array(64);
  pad.set(pubSeed);
  const H = (address, input) => sha256(join(pad, address, input));

  const index = new Uint8Array(4);
  new DataView(index.buffer).setUint32(0, leaf);
  const digest = sha256(join(text("sigil/wots/msg/v1"), pubSeed, root, index, message));

  const digits = [];
  let checksum = 0;
  for (const byte of digest) {
    digits.push(byte >> 4, byte & 15);
    checksum += 2 * (W - 1) - (byte >> 4) - (byte & 15);
  }
  digits.push((checksum >> 8) & 15, (checksum >> 4) & 15, checksum & 15);

  // Finish each hash chain from where the signer stopped.
  const ends = new Uint8Array(CHAINS * N);
  for (let i = 0; i < CHAINS; i++) {
    let value = sig.subarray(i * N, (i + 1) * N);
    for (let step = digits[i]; step < W - 1; step++) value = H(tweak(0, leaf, i, step), value);
    ends.set(value, i * N);
  }

  // Compress to the one-time public key, then climb the tree.
  let node = H(tweak(1, leaf, 0, 0), ends);
  let position = leaf;
  for (let level = 0; level < height; level++) {
    const sibling = authPath.subarray(level * N, (level + 1) * N);
    const pair = position & 1 ? join(sibling, node) : join(node, sibling);
    position >>= 1;
    node = H(tweak(2, level + 1, position, 0), pair);
  }
  return node;
}

// ------------------------------------------------------------------ checks

function linkText(body) {
  return [
    "Sigil identity link v1",
    "",
    `Wallet: ${body.wallet}`,
    `Post-quantum identity: ${body.identityKey}`,
    `Issued: ${body.issuedAt}`,
    "",
    "Signing this links your Solana wallet to your Sigil post-quantum identity.",
    "It is not a transaction and it cannot move funds.",
  ].join("\n");
}

function need(condition, message) {
  if (!condition) throw new Error(message);
}

function checks(attestation, log) {
  const { payload, signatures, keyCert, link } = attestation;
  const launch = () => signed("launch", payload);
  const identity = () => unhex(payload.identityKey, 32);

  const list = [
    ["Proof is well formed", "structure", () => {
      need(attestation.v === 1 && attestation.type === "sigil.attestation", "not a version 1 Sigil attestation");
      need(payload?.type === "sigil.launch" && keyCert?.body?.type === "sigil.keycert" && link?.body?.type === "sigil.link", "a part of the proof is missing");
      need(payload.network === "solana-mainnet", "the proof is for another network");
      need(base58.decode(payload.mint).length === 32 && base58.decode(payload.creator).length === 32, "mint or creator is not a Solana address");
      need(keyCert.body.identityKey === payload.identityKey, "the key certificate names a different identity");
      need(link.body.identityKey === payload.identityKey, "the wallet link names a different identity");
      need(keyCert.body.epoch === payload.epoch, "the key certificate is for a different key epoch");
      need(link.body.wallet === payload.creator, "the creator is not the wallet linked to this identity");
      return `payload SHA-256 ${hex(sha256(text(canonical(payload))))}`;
    }],
    ["Launch keys certified by the master key", "hash-based", () => {
      need(slh_dsa_sha2_128s.verify(unb64(keyCert.signature), signed("keycert", keyCert.body), identity()), "the master key did not sign these launch keys");
      return `epoch ${keyCert.body.epoch}`;
    }],
    ["WOTS+ one-time signature", "hash-based", () => {
      const key = keyCert.body.keys.wots;
      const root = unhex(key.root, 32);
      const implied = wotsRoot(
        { root, pubSeed: unhex(key.pubSeed, 32), height: key.height },
        launch(),
        { leaf: signatures.wots.leaf, sig: unb64(signatures.wots.sig), authPath: unb64(signatures.wots.authPath) },
      );
      need(hex(implied) === hex(root), "the signature does not lead to the certified Merkle root");
      return `leaf ${signatures.wots.leaf} of ${2 ** key.height}`;
    }],
    ["SLH-DSA-128s signature", "hash-based", () => {
      need(slh_dsa_sha2_128s.verify(unb64(signatures.slhDsa), launch(), identity()), "signature rejected");
      return "FIPS 205";
    }],
    ["ML-DSA-65 signature", "lattice", () => {
      need(ml_dsa65.verify(unb64(signatures.mlDsa65), launch(), unb64(keyCert.body.keys.mlDsa65, 1952)), "signature rejected");
      return "FIPS 204";
    }],
    ["Falcon-512 signature", "lattice", () => {
      need(falcon512.verify(unb64(signatures.falcon512), launch(), unb64(keyCert.body.keys.falcon512, 897)), "signature rejected");
      return "NTRU lattices";
    }],
    ["Wallet linked to this identity", "wallet link", () => {
      need(slh_dsa_sha2_128s.verify(unb64(link.identitySignature), signed("link", link.body), identity()), "the identity did not sign the wallet");
      need(ed25519.verify(unb64(link.walletSignature, 64), text(linkText(link.body)), base58.decode(link.body.wallet)), "the wallet's Ed25519 signature is not valid");
      return "the wallet and the identity signed each other";
    }],
  ];

  if (log) {
    list.push(["Log record matches this proof", "log", () => {
      const bodyHash = hex(sha256(text(canonical({ attestation, ipfsCid: log.ipfsCid ?? null }))));
      need(bodyHash === log.bodyHash, "the proof is not the one this log entry recorded");
      const entryHash = hex(sha256(text(["sigil-log-v1", log.seq, log.prevHash, "launch.attest", log.bodyHash, log.createdAt].join("\n"))));
      need(entryHash === log.entryHash, "the entry hash does not follow from the entry");
      return `entry ${log.seq}, hash ${log.entryHash.slice(0, 16)}…`;
    }]);
    if (typeof log.ipfsCid === "string" && log.ipfsCid.startsWith("bafkrei")) {
      list.push(["IPFS address matches this proof", "log", () => {
        const cid = `b${base32nopad.encode(join(Uint8Array.of(1, 0x55, 0x12, 0x20), sha256(text(canonical(attestation))))).toLowerCase()}`;
        need(cid === log.ipfsCid, "the pinned file is not this proof");
        return log.ipfsCid;
      }]);
    }
  }
  return list;
}

function verify(attestation, log) {
  const results = [];
  for (const [title, family, run] of checks(attestation, log)) {
    const started = performance.now();
    let ok = false;
    let detail;
    try {
      detail = run();
      ok = true;
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    results.push({ title, family, ok, detail, ms: Math.round(performance.now() - started) });
    if (!ok && results.length === 1) break; // nothing else is meaningful on a malformed proof
  }
  return results;
}

/** Optional: ask a Sigil host whether its public log still holds this exact entry. */
async function compareWithLog(host, log) {
  const response = await fetch(`${host.replace(/\/$/, "")}/api/v1/log/${log.seq}`);
  if (!response.ok) throw new Error(`the log answered ${response.status}`);
  const entry = (await response.json())?.data?.entry;
  need(entry?.entryHash === log.entryHash && entry?.bodyHash === log.bodyHash, "the public log holds a different entry at this position");
  return `entry ${log.seq} is in the public log at ${host}`;
}

// --------------------------------------------------------------------- CLI

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const logAt = args.indexOf("--log");
  const host = logAt >= 0 ? args[logAt + 1] : null;
  const file = args.find((arg, index) => !arg.startsWith("--") && (logAt < 0 || index !== logAt + 1));
  if (!file || args.includes("--help") || (logAt >= 0 && !host)) {
    console.error("Usage: node verify.mjs <proof.json> [--json] [--log https://sigil-host]");
    process.exit(2);
  }

  let attestation;
  let log = null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (parsed?.type === "sigil.proof") ({ attestation, log = null } = parsed);
    else if (parsed?.type === "sigil.attestation") attestation = parsed;
    else throw new Error("not a Sigil proof file or attestation");
    need(attestation && typeof attestation === "object", "the proof file holds no attestation");
  } catch (error) {
    console.error(`Could not read ${file}: ${error.message}`);
    process.exit(2);
  }

  const results = verify(attestation, log);
  if (host && log && results.every((result) => result.ok)) {
    const started = performance.now();
    try {
      results.push({ title: "Public log still holds this entry", family: "online", ok: true, detail: await compareWithLog(host, log), ms: Math.round(performance.now() - started) });
    } catch (error) {
      results.push({ title: "Public log still holds this entry", family: "online", ok: false, detail: error.message, ms: Math.round(performance.now() - started) });
    }
  }
  const expected = checks(attestation, log).length + (host && log ? 1 : 0);
  const valid = results.length === expected && results.every((result) => result.ok);
  const payload = attestation.payload ?? {};

  if (json) {
    console.log(JSON.stringify({ valid, mint: payload.mint ?? null, creator: payload.creator ?? null, identityKey: payload.identityKey ?? null, logged: Boolean(log), checks: results }, null, 2));
  } else {
    console.log("Sigil offline verifier\n");
    for (const result of results) console.log(`  ${result.ok ? "PASS" : "FAIL"}  ${result.title} (${result.family}, ${result.ms} ms)\n        ${result.detail}`);
    console.log("");
    if (valid) {
      console.log(`VALID. Identity ${String(payload.identityKey).slice(0, 16)}… sealed this launch:`);
      console.log(`  mint     ${payload.mint}\n  creator  ${payload.creator}\n  name     ${payload.name} ($${payload.ticker})\n  mode     ${payload.mode}, quoted in ${payload.quote?.symbol}\n  image    sha256 ${payload.imageHash}\n  signed   ${payload.timestamp}`);
      if (!log) console.log("\nThis file carries no log record, so it does not show that the seal was published.");
      console.log("\nThis proves who sealed the launch. It does not make the coin, the wallet or Solana\npost-quantum, and it does not check that this wallet created the mint on chain.");
    } else {
      console.log("NOT VALID. Do not treat this launch as sealed.");
    }
  }
  process.exit(valid ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
