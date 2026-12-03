import { NextResponse, connection } from "next/server";
import { getDatabase } from "@/lib/log";
import { cacheBackend } from "@/lib/server/cache";

/** Docker's health check. Healthy means this server can reach its database. Public, no secrets. */
export async function GET() {
  await connection();
  let ok = false;
  let database = "unreachable";
  try {
    const db = await Promise.race([
      getDatabase(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 4_000)),
    ]);
    await db.query("select 1");
    ok = true;
    database = db.kind;
  } catch {
    ok = false;
  }
  return NextResponse.json(
    { ok, database, cache: cacheBackend() },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
