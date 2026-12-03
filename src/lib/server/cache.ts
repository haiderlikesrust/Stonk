import Redis from "ioredis";

/**
 * Read cache and counters. Redis when REDIS_URL is set, otherwise a bounded
 * in-process map (fine for one container, not shared between several).
 * A Redis outage degrades to the in-process map instead of failing requests.
 */
type Shared = { redis?: Redis | null; memory?: Map<string, { value: string; expires: number }> };
const shared = globalThis as unknown as { __sigilCache?: Shared };
shared.__sigilCache ??= {};
const state = shared.__sigilCache;
state.memory ??= new Map();
const memory = state.memory;
const MEMORY_LIMIT = 5_000;

function redis(): Redis | null {
  if (state.redis !== undefined) return state.redis;
  const url = process.env.REDIS_URL;
  if (!url) return (state.redis = null);
  const client = new Redis(url, {
    lazyConnect: false,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3_000,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });
  let warned = false;
  client.on("error", (error) => {
    if (!warned) console.error("[cache] Redis error, using the in-process cache meanwhile:", error.message);
    warned = true;
  });
  client.on("ready", () => (warned = false));
  return (state.redis = client);
}

export const cacheBackend = (): "redis" | "memory" => (redis()?.status === "ready" ? "redis" : "memory");

function memoryGet(key: string): string | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) {
    memory.delete(key);
    return null;
  }
  return hit.value;
}

function memorySet(key: string, value: string, ttlMs: number) {
  if (memory.size >= MEMORY_LIMIT) {
    const now = Date.now();
    for (const [k, v] of memory) if (v.expires <= now) memory.delete(k);
    // Still full: drop the oldest entries (Map keeps insertion order).
    for (const k of memory.keys()) {
      if (memory.size < MEMORY_LIMIT * 0.9) break;
      memory.delete(k);
    }
  }
  memory.set(key, { value, expires: Date.now() + ttlMs });
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const client = redis();
  let raw: string | null = null;
  if (client?.status === "ready") {
    try {
      raw = await client.get(key);
    } catch {
      raw = memoryGet(key);
    }
  } else {
    raw = memoryGet(key);
  }
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlMs: number): Promise<void> {
  const raw = JSON.stringify(value);
  const client = redis();
  if (client?.status === "ready") {
    try {
      await client.set(key, raw, "PX", Math.max(1, Math.round(ttlMs)));
      return;
    } catch {
      // fall through to memory
    }
  }
  memorySet(key, raw, ttlMs);
}

/** Fixed-window counter. Returns the count after this hit and the window's remaining time. */
export async function cacheHit(key: string, windowMs: number): Promise<{ count: number; resetMs: number }> {
  const client = redis();
  if (client?.status === "ready") {
    try {
      const count = await client.incr(key);
      if (count === 1) await client.pexpire(key, windowMs);
      const ttl = await client.pttl(key);
      return { count, resetMs: ttl > 0 ? ttl : windowMs };
    } catch {
      // fall through to memory
    }
  }
  const hit = memory.get(key);
  const now = Date.now();
  if (!hit || hit.expires <= now) {
    memory.set(key, { value: "1", expires: now + windowMs });
    return { count: 1, resetMs: windowMs };
  }
  const count = Number(hit.value) + 1;
  hit.value = String(count);
  return { count, resetMs: hit.expires - now };
}
