import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { STONKFUN_ORIGIN } from "@/lib/stonkfun/server";
import { cacheGet, cacheSet } from "./cache";
import { readSiteFile, siteFileCid } from "./ipfs";

const MAX_BYTES = 3_000_000;
const DAY = 24 * 60 * 60_000;

/** Image hosts we are willing to download from. A coin's metadata can name any URL; we fetch only these. */
const HOSTS = [
  new URL(STONKFUN_ORIGIN).hostname, "stonkfun.xyz", "www.stonkfun.xyz",
  "ipfs.io", "gateway.pinata.cloud", "dweb.link", "w3s.link", "nftstorage.link", "cf-ipfs.com",
  "arweave.net", "gateway.irys.xyz", "ipfs.raydium.io",
];
const HOST_SUFFIXES = [".mypinata.cloud", ".ipfs.dweb.link", ".ipfs.w3s.link", ".ipfs.nftstorage.link", ".arweave.net"];

function isPrivate(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    );
  }
  const lower = address.toLowerCase();
  return (
    lower === "::" || lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") ||
    lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb") ||
    lower.startsWith("::ffff:")
  );
}

export function resolveImageUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw, STONKFUN_ORIGIN);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!HOSTS.includes(host) && !HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  return url;
}

async function download(url: URL, redirects = 2): Promise<Uint8Array | null> {
  // The egress proxy (when one is configured) resolves names itself; otherwise check where the name points.
  if (!process.env.HTTPS_PROXY && !process.env.https_proxy) {
    const addresses = await lookup(url.hostname, { all: true });
    if (addresses.length === 0 || addresses.some((entry) => isPrivate(entry.address))) return null;
  }
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8_000), cache: "no-store" });
  if (response.status >= 300 && response.status < 400) {
    const next = response.headers.get("location");
    const target = next ? resolveImageUrl(new URL(next, url).toString()) : null;
    return target && redirects > 0 ? download(target, redirects - 1) : null;
  }
  if (!response.ok || !response.body) return null;
  if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/**
 * SHA-256 of a coin's image, for the copycat check. `fetchIfMissing` false
 * answers only from cache, so a list view never starts a burst of downloads.
 */
export async function imageHash(raw: string | null | undefined, fetchIfMissing: boolean): Promise<string | null> {
  if (!raw) return null;
  // An image this site stores itself is read from the database, not downloaded from our own address.
  const ownCid = siteFileCid(raw);
  const url = ownCid ? null : resolveImageUrl(raw);
  if (!ownCid && !url) return null;
  const key = `imghash:${ownCid ?? url!.toString()}`;
  const cached = await cacheGet<{ hash: string | null }>(key);
  if (cached) return cached.hash;
  if (!fetchIfMissing) return null;
  let hash: string | null = null;
  try {
    const bytes = ownCid ? (await readSiteFile(ownCid))?.bytes : await download(url!);
    hash = bytes ? bytesToHex(sha256(bytes)) : null;
  } catch {
    hash = null;
  }
  await cacheSet(key, { hash }, hash ? 7 * DAY : 10 * 60_000);
  return hash;
}
