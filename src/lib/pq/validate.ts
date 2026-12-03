/**
 * Strict shape checks for documents that arrive from outside: the log API,
 * pasted proof files, IPFS. Anything not listed here is rejected, so a signed
 * document has exactly one accepted form.
 */
import { isSolanaAddress, utf8 } from "./bytes";
import { WOTS_SIG_BYTES, WOTS_N } from "./wots";
import {
  LAUNCH_MODES,
  SIGIL_NETWORK,
  WOTS_TREE_HEIGHT,
  type Attestation,
  type IdentityLink,
  type KeyCert,
  type LaunchPayload,
  type SignedRevocation,
  type SignedUpdate,
} from "./types";

const HEX32 = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

export const LIMITS = {
  nameBytes: 32,
  tickerBytes: 10,
  updateTitle: 120,
  updateText: 2000,
  revokeReason: 280,
} as const;

function fail(message: string): never {
  throw new Error(message);
}

function object(value: unknown, what: string, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${what} must be an object`);
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, i) => key !== expected[i])) {
    fail(`${what} must have exactly these fields: ${expected.join(", ")}`);
  }
  return record;
}

function b64(value: unknown, what: string, bytes: number | [number, number]) {
  if (typeof value !== "string" || !B64.test(value) || value.length % 4 !== 0) {
    fail(`${what} must be base64`);
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const length = (value.length / 4) * 3 - padding;
  const [min, max] = Array.isArray(bytes) ? bytes : [bytes, bytes];
  if (length < min || length > max) fail(`${what} has the wrong length`);
}

function hex32(value: unknown, what: string) {
  if (typeof value !== "string" || !HEX32.test(value)) fail(`${what} must be 32 bytes of lowercase hex`);
}

function iso(value: unknown, what: string) {
  if (typeof value !== "string" || !ISO.test(value) || Number.isNaN(Date.parse(value))) {
    fail(`${what} must be an ISO-8601 UTC time with milliseconds`);
  }
}

function address(value: unknown, what: string) {
  if (!isSolanaAddress(value)) fail(`${what} must be a Solana address`);
}

function text(value: unknown, what: string, maxBytes: number, allowEmpty = false) {
  if (typeof value !== "string") fail(`${what} must be text`);
  if (value !== value.normalize("NFC")) fail(`${what} must be NFC-normalized`);
  if (!allowEmpty && value.trim().length === 0) fail(`${what} must not be empty`);
  if (value !== value.trim()) fail(`${what} must not start or end with whitespace`);
  if (utf8(value).length > maxBytes) fail(`${what} is too long`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail(`${what} has control characters`);
}

function epoch(value: unknown, what: string) {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 0xffff) {
    fail(`${what} must be an integer from 0 to 65535`);
  }
}

export function assertKeyCert(value: unknown): asserts value is KeyCert {
  const cert = object(value, "keyCert", ["body", "signature"]);
  const body = object(cert.body, "keyCert.body", ["v", "type", "identityKey", "epoch", "keys", "issuedAt"]);
  if (body.v !== 1 || body.type !== "sigil.keycert") fail("keyCert.body has the wrong type");
  hex32(body.identityKey, "keyCert.body.identityKey");
  epoch(body.epoch, "keyCert.body.epoch");
  iso(body.issuedAt, "keyCert.body.issuedAt");
  const keys = object(body.keys, "keyCert.body.keys", ["mlDsa65", "falcon512", "wots"]);
  b64(keys.mlDsa65, "ML-DSA-65 public key", 1952);
  b64(keys.falcon512, "Falcon-512 public key", 897);
  const wots = object(keys.wots, "keyCert.body.keys.wots", ["root", "pubSeed", "height"]);
  hex32(wots.root, "WOTS root");
  hex32(wots.pubSeed, "WOTS public seed");
  if (wots.height !== WOTS_TREE_HEIGHT) fail(`WOTS tree height must be ${WOTS_TREE_HEIGHT}`);
  b64(cert.signature, "keyCert.signature", 7856);
}

export function assertLink(value: unknown): asserts value is IdentityLink {
  const link = object(value, "link", ["body", "identitySignature", "walletSignature"]);
  const body = object(link.body, "link.body", ["v", "type", "wallet", "identityKey", "issuedAt"]);
  if (body.v !== 1 || body.type !== "sigil.link") fail("link.body has the wrong type");
  address(body.wallet, "link.body.wallet");
  hex32(body.identityKey, "link.body.identityKey");
  iso(body.issuedAt, "link.body.issuedAt");
  b64(link.identitySignature, "link.identitySignature", 7856);
  b64(link.walletSignature, "link.walletSignature", 64);
}

export function assertLaunchPayload(value: unknown): asserts value is LaunchPayload {
  const p = object(value, "payload", [
    "v", "type", "network", "mint", "creator", "name", "ticker", "imageHash",
    "mode", "quote", "timestamp", "identityKey", "epoch",
  ]);
  if (p.v !== 1 || p.type !== "sigil.launch") fail("payload has the wrong type");
  if (p.network !== SIGIL_NETWORK) fail(`payload.network must be ${SIGIL_NETWORK}`);
  address(p.mint, "payload.mint");
  address(p.creator, "payload.creator");
  text(p.name, "payload.name", LIMITS.nameBytes);
  text(p.ticker, "payload.ticker", LIMITS.tickerBytes);
  hex32(p.imageHash, "payload.imageHash");
  if (!LAUNCH_MODES.includes(p.mode as never)) fail("payload.mode is not a known launch mode");
  const quote = object(p.quote, "payload.quote", ["mint", "symbol"]);
  address(quote.mint, "payload.quote.mint");
  text(quote.symbol, "payload.quote.symbol", 32);
  iso(p.timestamp, "payload.timestamp");
  hex32(p.identityKey, "payload.identityKey");
  epoch(p.epoch, "payload.epoch");
}

export function assertAttestation(value: unknown): asserts value is Attestation {
  const a = object(value, "attestation", ["v", "type", "payload", "signatures", "keyCert", "link"]);
  if (a.v !== 1 || a.type !== "sigil.attestation") fail("This is not a Sigil attestation");
  assertLaunchPayload(a.payload);
  assertKeyCert(a.keyCert);
  assertLink(a.link);
  const s = object(a.signatures, "signatures", ["wots", "slhDsa", "mlDsa65", "falcon512"]);
  const wots = object(s.wots, "signatures.wots", ["leaf", "sig", "authPath"]);
  if (!Number.isInteger(wots.leaf) || (wots.leaf as number) < 0 || (wots.leaf as number) >= 1 << WOTS_TREE_HEIGHT) {
    fail("signatures.wots.leaf is out of range");
  }
  b64(wots.sig, "WOTS+ signature", WOTS_SIG_BYTES);
  b64(wots.authPath, "WOTS+ auth path", WOTS_TREE_HEIGHT * WOTS_N);
  b64(s.slhDsa, "SLH-DSA signature", 7856);
  b64(s.mlDsa65, "ML-DSA-65 signature", 3309);
  b64(s.falcon512, "Falcon-512 signature", [600, 700]);
}

export function assertSignedUpdate(value: unknown): asserts value is SignedUpdate {
  const u = object(value, "update", ["body", "signatures", "keyCert"]);
  const body = object(u.body, "update.body", [
    "v", "type", "mint", "identityKey", "epoch", "title", "text", "timestamp",
  ]);
  if (body.v !== 1 || body.type !== "sigil.update") fail("update.body has the wrong type");
  address(body.mint, "update.body.mint");
  hex32(body.identityKey, "update.body.identityKey");
  epoch(body.epoch, "update.body.epoch");
  text(body.title, "update.body.title", LIMITS.updateTitle);
  text(body.text, "update.body.text", LIMITS.updateText);
  iso(body.timestamp, "update.body.timestamp");
  const s = object(u.signatures, "update.signatures", ["slhDsa", "mlDsa65"]);
  b64(s.slhDsa, "SLH-DSA signature", 7856);
  b64(s.mlDsa65, "ML-DSA-65 signature", 3309);
  assertKeyCert(u.keyCert);
}

export function assertSignedRevocation(value: unknown): asserts value is SignedRevocation {
  const r = object(value, "revocation", ["body", "signature"]);
  const body = object(r.body, "revocation.body", ["v", "type", "identityKey", "reason", "issuedAt"]);
  if (body.v !== 1 || body.type !== "sigil.revoke") fail("revocation.body has the wrong type");
  hex32(body.identityKey, "revocation.body.identityKey");
  text(body.reason, "revocation.body.reason", LIMITS.revokeReason, true);
  iso(body.issuedAt, "revocation.body.issuedAt");
  b64(r.signature, "revocation.signature", 7856);
}
