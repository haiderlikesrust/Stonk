import { connection } from "next/server";
import { getLogStore } from "@/lib/log";
import { fail, ok, preflight } from "@/lib/server/http";

export const OPTIONS = preflight;

/** The newest entry's number and hash. Save it: any later log must still contain it. */
export async function GET() {
  try {
    await connection();
    const store = await getLogStore();
    const [head, counts] = await Promise.all([store.head(), store.counts()]);
    return ok(
      { head: head ? { seq: head.seq, entryHash: head.entryHash, createdAt: head.createdAt } : null, counts },
      {},
      { cors: true },
    );
  } catch (error) {
    return fail(error, { cors: true });
  }
}
