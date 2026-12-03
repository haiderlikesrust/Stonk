import { NextResponse } from "next/server";
import { fail, HttpError } from "@/lib/server/http";
import { ipfsMode, readLocalPin } from "@/lib/server/ipfs";

/** Development stand-in for an IPFS gateway. Serves only what this server "pinned" itself. */
export async function GET(_request: Request, context: { params: Promise<{ cid: string }> }) {
  try {
    const { cid } = await context.params;
    if (ipfsMode() !== "local-stand-in" || !/^b[a-z2-7]{20,80}$/.test(cid)) {
      throw new HttpError(404, "not_found", "No such file.");
    }
    const file = await readLocalPin(cid);
    if (!file) throw new HttpError(404, "not_found", "No such file.");
    return new NextResponse(file.bytes as BodyInit, {
      headers: {
        "Content-Type": file.contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return fail(error);
  }
}
