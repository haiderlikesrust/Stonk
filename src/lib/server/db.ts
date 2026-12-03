import pg from "pg";
import { mkdir } from "node:fs/promises";

export interface Database {
  readonly kind: "postgres" | "embedded";
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs a script of several statements. No parameters. */
  exec(sql: string): Promise<void>;
  /** Calls `handler` for every NOTIFY on `channel`. Returns a function that stops listening. */
  listen(channel: string, handler: (payload: string) => void): Promise<() => void>;
  close(): Promise<void>;
}

/** Postgres through a small pool. Any number of app containers can share it. */
function openPostgres(url: string): Database {
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_SIZE ?? 8),
    connectionTimeoutMillis: 8_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 15_000,
  });
  // An idle client dropping its connection must not crash the server.
  pool.on("error", (error) => console.error("[db] idle connection error:", error.message));

  return {
    kind: "postgres",
    query: async <T>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as T[],
    exec: async (sql) => {
      await pool.query(sql);
    },
    listen: async (channel, handler) => {
      if (!/^[a-z_]+$/.test(channel)) throw new Error("Bad channel name");
      let stopped = false;
      let client: pg.Client | null = null;
      // LISTEN needs its own long-lived connection, and that connection can drop:
      // reconnect with a pause for as long as someone is listening.
      const connect = async () => {
        if (stopped) return;
        const next = new pg.Client({ connectionString: url, connectionTimeoutMillis: 8_000 });
        const retry = () => {
          if (client !== next) return;
          client = null;
          next.end().catch(() => {});
          if (!stopped) setTimeout(() => connect().catch(() => {}), 2_000).unref?.();
        };
        client = next;
        next.on("notification", (message) => {
          if (message.channel === channel) handler(message.payload ?? "");
        });
        next.on("error", retry);
        next.on("end", retry);
        try {
          await next.connect();
          await next.query(`LISTEN ${channel}`);
        } catch {
          retry();
        }
      };
      await connect();
      return () => {
        stopped = true;
        client?.end().catch(() => {});
        client = null;
      };
    },
    close: () => pool.end(),
  };
}

/** Embedded Postgres (PGlite) for local development and tests. One process only. */
async function openEmbedded(directory: string): Promise<Database> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (directory !== "memory://") await mkdir(directory, { recursive: true });
  const database = new PGlite(directory);
  await database.waitReady;
  return {
    kind: "embedded",
    query: async <T>(sql: string, params?: unknown[]) =>
      (await database.query<T>(sql, params as never[])).rows,
    exec: async (sql) => {
      await database.exec(sql);
    },
    listen: async (channel, handler) => database.listen(channel, handler),
    close: () => database.close(),
  };
}

export async function openDatabase(
  url = process.env.DATABASE_URL,
  directory = process.env.PGLITE_DIR ?? ".data/pglite",
): Promise<Database> {
  if (url) return openPostgres(url);
  if (process.env.DATABASE_REQUIRED === "true") {
    throw new Error(
      "Set DATABASE_URL. This container keeps the transparency log in Postgres; an embedded database would be wiped by every update.",
    );
  }
  return openEmbedded(directory);
}
