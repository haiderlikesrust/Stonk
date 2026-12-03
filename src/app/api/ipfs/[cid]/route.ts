import { NextResponse } from "next/server";
import { fail, HttpError } from "@/lib/server/http";
import { readSiteFile } from "@/lib/server/ipfs";

/**
 * Serves the files this site holds itself: everything stored in the database
 * (SIGIL_FILE_STORE=database) and, in development, the stand-in for IPFS.
 * A file never changes under its address, so it can be cached for good, and it
 * is readable from any origin, like a file on an IPFS gateway: wallets and
 * explorers fetch a coin's metadata from the browser.
 */
export async function GET(_request: Request, context: { params: Promise<{ cid: string }> }) {
  try {
    const { cid } = await context.params;
    const file = await readSiteFile(cid);
    if (!file) throw new HttpError(404, "not_found", "No such file.");
    return new NextResponse(file.bytes as BodyInit, {
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.bytes.length),
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return fail(error);
  }
}
