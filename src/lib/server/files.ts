import { base32nopad } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";
import type { Database } from "./db";

/** Larger than anything the site stores: a 2 MB coin image, a metadata JSON, a seal proof. */
export const MAX_FILE_BYTES = 2_100_000;

const CID = /^b[a-z2-7]{20,80}$/;
export const isCid = (value: string) => CID.test(value);

/** CIDv1 for a single raw block: what `ipfs add --cid-version=1` gives a small file. */
export function rawCid(bytes: Uint8Array): string {
  const digest = sha256(bytes);
  const cid = new Uint8Array(4 + digest.length);
  cid.set([0x01, 0x55, 0x12, 0x20]);
  cid.set(digest, 4);
  return `b${base32nopad.encode(cid).toLowerCase()}`;
}

export type StoredFile = { contentType: string; bytes: Uint8Array };

/**
 * Keeps a file under the IPFS address of its bytes and returns that address.
 * Storing the same bytes again changes nothing: a row is written once.
 */
export async function putFile(db: Database, bytes: Uint8Array, name: string, contentType: string): Promise<string> {
  if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) throw new Error("The file is empty or too large to store.");
  const cid = rawCid(bytes);
  await db.query(
    `insert into sigil_files (cid, content_type, bytes, size, name) values ($1, $2, $3, $4, $5)
     on conflict (cid) do nothing`,
    [cid, contentType, Buffer.from(bytes), bytes.length, name.slice(0, 200)],
  );
  return cid;
}

/**
 * Reads a stored file. The bytes are hashed again on the way out, so a row that
 * was altered in the database is never served under its old address.
 */
export async function getFile(db: Database, cid: string): Promise<StoredFile | null> {
  if (!isCid(cid)) return null;
  const rows = await db.query<{ content_type: string; bytes: Uint8Array }>(
    "select content_type, bytes from sigil_files where cid = $1",
    [cid],
  );
  if (rows.length === 0) return null;
  const bytes = new Uint8Array(rows[0].bytes);
  if (rawCid(bytes) !== cid) {
    console.error("[files] stored bytes do not match their address:", cid);
    return null;
  }
  return { contentType: rows[0].content_type, bytes };
}

/** Which of these addresses this site holds itself. */
export async function storedCids(db: Database, cids: string[]): Promise<Set<string>> {
  const wanted = [...new Set(cids.filter(isCid))];
  if (wanted.length === 0) return new Set();
  const rows = await db.query<{ cid: string }>("select cid from sigil_files where cid = any($1::text[])", [wanted]);
  return new Set(rows.map((row) => row.cid));
}
