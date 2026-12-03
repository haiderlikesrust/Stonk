import { connection } from "next/server";
import { getLogStore } from "@/lib/log";
import { cacheBackend } from "@/lib/server/cache";
import { fail, ok } from "@/lib/server/http";
import { ipfsMode } from "@/lib/server/ipfs";

/** What this deployment is wired to, so the UI can say so plainly. */
export async function GET() {
  try {
    await connection();
    const store = await getLogStore();
    return ok({
      log: { backend: store.kind, ...(await store.counts()) },
      cache: cacheBackend(),
      ipfs: ipfsMode(),
    });
  } catch (error) {
    return fail(error);
  }
}
