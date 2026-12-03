import { openDatabase, type Database } from "@/lib/server/db";
import { PgLogStore } from "./pg-store";
import type { LogStore } from "./types";

type Shared = { store?: Promise<LogStore>; db?: Database };
const shared = globalThis as unknown as { __sigil?: Shared };
shared.__sigil ??= {};

/**
 * The transparency log: Postgres when DATABASE_URL is set, otherwise the
 * embedded Postgres used for local development. Opened once per server process.
 */
export function getLogStore(): Promise<LogStore> {
  const state = shared.__sigil!;
  state.store ??= (async () => {
    const db = await openDatabase();
    const store = new PgLogStore(db);
    await store.migrate();
    state.db = db;
    return store;
  })();
  // A failed start (database not up yet) is retried on the next call.
  state.store.catch(() => {
    state.store = undefined;
  });
  return state.store;
}

export const getDatabase = async (): Promise<Database> => {
  await getLogStore();
  return shared.__sigil!.db!;
};
