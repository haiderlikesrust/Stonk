import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { fail, HttpError, limit, ok } from "@/lib/server/http";
import { pinBytes } from "@/lib/server/ipfs";

const MAX_IMAGE_BYTES = 2_000_000;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function field(form: FormData, name: string, max: number, required = false): string {
  const value = form.get(name);
  const text = typeof value === "string" ? value.trim() : "";
  if (required && !text) throw new HttpError(400, "invalid_request", `Missing "${name}".`);
  if (text.length > max) throw new HttpError(400, "invalid_request", `"${name}" is too long.`);
  return text;
}

function link(form: FormData, name: string): string | undefined {
  const text = field(form, name, 200);
  if (!text) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new HttpError(400, "invalid_request", `"${name}" must be a full https:// link.`);
  }
  if (url.protocol !== "https:") throw new HttpError(400, "invalid_request", `"${name}" must be an https:// link.`);
  return url.toString();
}

/** Looks at the first bytes, not the declared type, to decide what the file is. */
function sniff(bytes: Uint8Array): string | null {
  const head = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  if (head(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (head(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (head(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (head(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  return null;
}

/**
 * Stores the coin image, then the metadata JSON that points at it: on IPFS, or in
 * this site's database (see ipfsMode). Answers with
 * the metadata URI the launch transaction needs and the image hash the seal signs.
 */
export async function POST(request: Request) {
  try {
    await limit(request, "ipfs-pin", 10);
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_IMAGE_BYTES + 20_000) {
      throw new HttpError(413, "invalid_request", "The image must be 2 MB or smaller.");
    }
    const form = await request.formData();
    const image = form.get("image");
    if (!(image instanceof Blob)) throw new HttpError(400, "invalid_request", 'Missing "image".');
    if (image.size === 0 || image.size > MAX_IMAGE_BYTES) {
      throw new HttpError(413, "invalid_request", "The image must be 2 MB or smaller.");
    }
    const bytes = new Uint8Array(await image.arrayBuffer());
    const type = sniff(bytes);
    if (!type || !IMAGE_TYPES.has(type)) {
      throw new HttpError(400, "invalid_request", "The image must be a PNG, JPEG, WebP or GIF.");
    }

    const name = field(form, "name", 64, true);
    const symbol = field(form, "symbol", 20, true);
    const description = field(form, "description", 1000);
    const website = link(form, "website");
    const twitter = link(form, "twitter");
    const telegram = link(form, "telegram");

    const extension = type.split("/")[1];
    const pinnedImage = await pinBytes(bytes, `${symbol}-image.${extension}`, type);
    const metadata = {
      name,
      symbol,
      description,
      image: pinnedImage.uri,
      ...(website ? { website } : {}),
      ...(twitter ? { twitter } : {}),
      ...(telegram ? { telegram } : {}),
      createdOn: "https://www.stonkfun.xyz",
    };
    const pinnedMetadata = await pinBytes(
      new TextEncoder().encode(JSON.stringify(metadata)),
      `${symbol}-metadata.json`,
      "application/json",
    );
    return ok({
      imageHash: bytesToHex(sha256(bytes)),
      imageCid: pinnedImage.cid,
      imageUri: pinnedImage.uri,
      metadataCid: pinnedMetadata.cid,
      metadataUri: pinnedMetadata.uri,
      local: pinnedImage.local,
      store: pinnedImage.store,
    });
  } catch (error) {
    return fail(error);
  }
}
