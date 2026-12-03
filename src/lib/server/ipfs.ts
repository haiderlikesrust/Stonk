import { getDatabase } from "@/lib/log";
import { cacheGet, cacheSet } from "./cache";
import { getFile, isCid, putFile, rawCid, storedCids, type StoredFile } from "./files";
import { HttpError } from "./http";

export { rawCid };

const PINATA_ENDPOINT = "https://api.pinata.cloud/pinning/pinFileToIPFS";
const GATEWAY = (process.env.IPFS_GATEWAY || "https://ipfs.io/ipfs").replace(/\/$/, "");

export type IpfsMode = "pinata" | "database" | "local-stand-in" | "off";

const appOrigin = () => (process.env.APP_ORIGIN || "").replace(/\/$/, "");
const isProduction = () => process.env.NODE_ENV === "production";

/**
 * Where coin images, metadata and seal proofs are kept.
 * pinata: pinned to IPFS. A Pinata key wins over every other setting.
 * database: SIGIL_FILE_STORE=database. Kept in this site's own Postgres and
 *   served from /api/ipfs/<cid> for good; nothing reaches IPFS.
 * local-stand-in: development only. Kept in the cache for a day.
 * off: production with neither configured. Launching is switched off.
 */
export function ipfsMode(): IpfsMode {
  if (process.env.PINATA_JWT) return "pinata";
  if (process.env.SIGIL_FILE_STORE === "database") {
    // A coin's metadata link is written into the mint for good, so it must be the real public address.
    if (!isProduction() || /^https:\/\/[^/]+$/.test(appOrigin())) return "database";
    return "off";
  }
  return isProduction() && process.env.SIGIL_DEV_IPFS !== "1" ? "off" : "local-stand-in";
}

/** The address this site serves one of its own files from. */
export const siteFileUrl = (cid: string) => `${appOrigin() || "http://localhost:3000"}/api/ipfs/${cid}`;

/** The CID in a link to one of this site's own files, or null for any other link. */
export function siteFileCid(url: string): string | null {
  const origin = appOrigin();
  const prefix = `${origin}/api/ipfs/`;
  if (!origin || !url.startsWith(prefix)) return null;
  const cid = url.slice(prefix.length);
  return isCid(cid) ? cid : null;
}

/** `store` says where the file lives. `local` is true only for the development stand-in. */
export type Pinned = { cid: string; uri: string; local: boolean; store: Exclude<IpfsMode, "off"> };

export async function pinBytes(bytes: Uint8Array, name: string, contentType: string): Promise<Pinned> {
  const mode = ipfsMode();
  if (mode === "off") {
    throw new HttpError(
      503,
      "service_unavailable",
      "File storage is not configured on this server (PINATA_JWT, or SIGIL_FILE_STORE=database with an https APP_ORIGIN).",
    );
  }
  if (mode === "database") {
    const cid = await putFile(await getDatabase(), bytes, name, contentType);
    return { cid, uri: siteFileUrl(cid), local: false, store: "database" };
  }
  if (mode === "local-stand-in") {
    const cid = rawCid(bytes);
    await cacheSet(
      `ipfs:${cid}`,
      { contentType, data: Buffer.from(bytes).toString("base64") },
      24 * 60 * 60_000,
    );
    return { cid, uri: siteFileUrl(cid), local: true, store: "local-stand-in" };
  }

  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type: contentType }), name);
  form.append("pinataMetadata", JSON.stringify({ name }));
  form.append("pinataOptions", JSON.stringify({ cidVersion: 1 }));
  let response: Response;
  try {
    response = await fetch(PINATA_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.PINATA_JWT}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new HttpError(503, "service_unavailable", "The IPFS pinning service did not answer. Try again.");
  }
  if (!response.ok) {
    console.error("[ipfs] Pinata answered", response.status, (await response.text()).slice(0, 300));
    throw new HttpError(503, "service_unavailable", "The IPFS pinning service refused the upload. Try again.");
  }
  const { IpfsHash } = (await response.json()) as { IpfsHash?: string };
  if (!IpfsHash) throw new HttpError(503, "service_unavailable", "The IPFS pinning service sent no content id.");
  return { cid: IpfsHash, uri: `${GATEWAY}/${IpfsHash}`, local: false, store: "pinata" };
}

/**
 * A file this site holds itself. The database is read in every mode: files
 * stored there stay reachable after the site moves to Pinata, because coins
 * already launched still point at them.
 */
export async function readSiteFile(cid: string): Promise<StoredFile | null> {
  if (!isCid(cid)) return null;
  const stored = await getFile(await getDatabase(), cid);
  if (stored) return stored;
  if (ipfsMode() !== "local-stand-in") return null;
  const hit = await cacheGet<{ contentType: string; data: string }>(`ipfs:${cid}`);
  return hit ? { contentType: hit.contentType, bytes: new Uint8Array(Buffer.from(hit.data, "base64")) } : null;
}

export const gatewayUrl = (cid: string) => `${GATEWAY}/${cid}`;

export type FileLink = { url: string; store: "ipfs" | "site" };

/** Where each address can be opened: this site for the files it holds, the IPFS gateway for the rest. */
export async function fileLinks(cids: string[]): Promise<Map<string, FileLink>> {
  const held = await storedCids(await getDatabase(), cids);
  return new Map(
    cids.map((cid) => [cid, held.has(cid) ? { url: siteFileUrl(cid), store: "site" } : { url: gatewayUrl(cid), store: "ipfs" }]),
  );
}
