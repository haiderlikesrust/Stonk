import { base32nopad } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";
import { cacheGet, cacheSet } from "./cache";
import { HttpError } from "./http";

const PINATA_ENDPOINT = "https://api.pinata.cloud/pinning/pinFileToIPFS";
const GATEWAY = (process.env.IPFS_GATEWAY || "https://ipfs.io/ipfs").replace(/\/$/, "");

export type IpfsMode = "pinata" | "local-stand-in" | "off";

/**
 * pinata: real pinning. local-stand-in: development only, files are kept by
 * this server and served from /api/ipfs/<cid>; nothing reaches IPFS.
 */
export function ipfsMode(): IpfsMode {
  if (process.env.PINATA_JWT) return "pinata";
  return process.env.NODE_ENV === "production" && process.env.SIGIL_DEV_IPFS !== "1" ? "off" : "local-stand-in";
}

/** CIDv1 for a single raw block: what `ipfs add --cid-version=1` gives a small file. */
export function rawCid(bytes: Uint8Array): string {
  const digest = sha256(bytes);
  const cid = new Uint8Array(4 + digest.length);
  cid.set([0x01, 0x55, 0x12, 0x20]);
  cid.set(digest, 4);
  return `b${base32nopad.encode(cid).toLowerCase()}`;
}

export type Pinned = { cid: string; uri: string; local: boolean };

export async function pinBytes(bytes: Uint8Array, name: string, contentType: string): Promise<Pinned> {
  const mode = ipfsMode();
  if (mode === "off") {
    throw new HttpError(503, "service_unavailable", "IPFS pinning is not configured on this server (PINATA_JWT).");
  }
  if (mode === "local-stand-in") {
    const cid = rawCid(bytes);
    await cacheSet(
      `ipfs:${cid}`,
      { contentType, data: Buffer.from(bytes).toString("base64") },
      24 * 60 * 60_000,
    );
    const origin = (process.env.APP_ORIGIN || "http://localhost:3000").replace(/\/$/, "");
    return { cid, uri: `${origin}/api/ipfs/${cid}`, local: true };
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
  return { cid: IpfsHash, uri: `${GATEWAY}/${IpfsHash}`, local: false };
}

export async function readLocalPin(cid: string): Promise<{ contentType: string; bytes: Uint8Array } | null> {
  const hit = await cacheGet<{ contentType: string; data: string }>(`ipfs:${cid}`);
  return hit ? { contentType: hit.contentType, bytes: new Uint8Array(Buffer.from(hit.data, "base64")) } : null;
}

export const gatewayUrl = (cid: string) => `${GATEWAY}/${cid}`;
