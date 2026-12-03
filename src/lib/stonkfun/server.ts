import { cacheGet, cacheSet } from "@/lib/server/cache";
import { QUERY_PARAMS, READ_ROUTES, WRITE_ROUTES, type Bucket } from "./routes";

export const STONKFUN_ORIGIN = (process.env.STONKFUN_ORIGIN ?? "https://www.stonkfun.xyz").replace(/\/$/, "");
const BASE = { v1: `${STONKFUN_ORIGIN}/api/public/v1`, v2: `${STONKFUN_ORIGIN}/api/v2` } as const;
const TIMEOUT_MS = 15_000;
/** How long a response stays usable as a fallback after it stops being fresh. */
const STALE_FOR_MS = 10 * 60_000;

export type UpstreamErrorCode =
  | "invalid_request" | "forbidden" | "not_found" | "method_not_allowed" | "conflict"
  | "rate_limited" | "internal" | "service_unavailable";

/** A failure answered in StonkFun's own v1 error shape. */
export class UpstreamError extends Error {
  constructor(
    public status: number,
    public code: UpstreamErrorCode,
    message: string,
    public retryAfterSeconds?: number,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

const CODE_BY_STATUS: Record<number, UpstreamErrorCode> = {
  400: "invalid_request", 403: "forbidden", 404: "not_found", 405: "method_not_allowed",
  409: "conflict", 429: "rate_limited", 500: "internal", 503: "service_unavailable",
};

type Cached = { at: number; status: number; body: unknown };
type Block = { until: number };

const inflight = new Map<string, Promise<Cached>>();

async function blockedFor(bucket: Bucket): Promise<number> {
  const block = await cacheGet<Block>(`sf:block:${bucket}`);
  return block && block.until > Date.now() ? Math.ceil((block.until - Date.now()) / 1000) : 0;
}

async function block(bucket: Bucket, seconds: number) {
  const bounded = Math.max(1, Math.min(120, Math.ceil(seconds)));
  await cacheSet(`sf:block:${bucket}`, { until: Date.now() + bounded * 1000 } satisfies Block, bounded * 1000);
}

/**
 * Remembers what the rate-limit headers say. When the window is spent we stop
 * calling until it resets, instead of collecting 429s.
 */
async function noteLimits(bucket: Bucket, response: Response) {
  const retryAfter = Number(response.headers.get("retry-after"));
  if (response.status === 429) {
    await block(bucket, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 5);
    return;
  }
  const remaining = response.headers.get("x-ratelimit-remaining");
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  if (remaining !== null && Number(remaining) <= 0 && Number.isFinite(reset)) {
    const seconds = reset - Date.now() / 1000;
    if (seconds > 0) await block(bucket, seconds);
  }
}

function errorFrom(status: number, body: unknown, response?: Response): UpstreamError {
  const payload = (body ?? {}) as { error?: unknown };
  const detail = payload.error;
  let message = "StonkFun returned an error.";
  let code = CODE_BY_STATUS[status] ?? (status >= 500 ? "internal" : "invalid_request");
  let retryAfter: number | undefined;
  let extra: Record<string, unknown> | undefined;
  if (typeof detail === "string") {
    message = detail; // v2 shape: { error: string }
  } else if (detail && typeof detail === "object") {
    const { code: c, message: m, retryAfterSeconds, ...rest } = detail as Record<string, unknown>;
    if (typeof m === "string") message = m;
    if (typeof c === "string") code = c as UpstreamErrorCode;
    if (typeof retryAfterSeconds === "number") retryAfter = retryAfterSeconds;
    if (Object.keys(rest).length) extra = rest;
  }
  const header = Number(response?.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) retryAfter = header;
  return new UpstreamError(status, code, message, retryAfter, extra);
}

async function call(url: string, init: RequestInit, bucket: Bucket): Promise<{ response: Response; body: unknown }> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { accept: "application/json", "user-agent": "sigil-launchpad/1.0", ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
      redirect: "follow",
    });
  } catch {
    throw new UpstreamError(503, "service_unavailable", "StonkFun did not answer in time. Try again shortly.");
  }
  await noteLimits(bucket, response);
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    if (response.ok) {
      throw new UpstreamError(503, "service_unavailable", "StonkFun sent a response that could not be read.");
    }
  }
  return { response, body };
}

export type ReadResult<T> = { data: T; stale: boolean; cachedAt: number };

function cleanQuery(query: URLSearchParams | Record<string, string | undefined>): string {
  const entries: [string, string][] = [];
  const source = query instanceof URLSearchParams ? [...query.entries()] : Object.entries(query);
  for (const [key, value] of source) {
    if (value === undefined || value === "" || !QUERY_PARAMS.has(key) || value.length > 600) continue;
    entries.push([key, value]);
  }
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return new URLSearchParams(entries).toString();
}

/**
 * A cached, rate-limit-aware GET.
 *
 * Fresh cache hit: no upstream call. Otherwise one call per key at a time.
 * If upstream is rate limiting or down and an older copy exists, that copy is
 * served and marked stale; with no copy, the caller gets the upstream error
 * with its Retry-After.
 */
export async function sfRead<T = unknown>(
  api: "v1" | "v2",
  path: string,
  query: URLSearchParams | Record<string, string | undefined> = {},
): Promise<ReadResult<T>> {
  const route = READ_ROUTES.find((candidate) => candidate.api === api && candidate.pattern.test(path));
  if (!route) throw new UpstreamError(404, "not_found", "Sigil does not proxy this StonkFun path.");
  const search = cleanQuery(query);
  const key = `sf:${api}:${path}?${search}`;
  const cached = await cacheGet<Cached>(key);
  const fresh = cached && Date.now() - cached.at < route.ttl * 1000;

  const unwrap = (entry: Cached, stale: boolean): ReadResult<T> => {
    if (entry.status >= 400) throw errorFrom(entry.status, entry.body);
    const body = entry.body as { data?: T };
    return { data: (api === "v1" ? body.data : entry.body) as T, stale, cachedAt: entry.at };
  };
  if (cached && fresh) return unwrap(cached, false);

  const wait = await blockedFor(route.bucket);
  if (wait > 0) {
    if (cached && cached.status < 400) return unwrap(cached, true);
    throw new UpstreamError(429, "rate_limited", "StonkFun's rate limit is spent for the moment.", wait);
  }

  let pending = inflight.get(key);
  if (!pending) {
    pending = (async (): Promise<Cached> => {
      const { response, body } = await call(`${BASE[api]}/${path}${search ? `?${search}` : ""}`, {}, route.bucket);
      if (response.status === 429 || response.status >= 500) throw errorFrom(response.status, body, response);
      const entry: Cached = { at: Date.now(), status: response.status, body };
      // Errors such as 404 are remembered briefly so a missing mint is not asked for in a loop.
      const keepMs = response.ok ? route.ttl * 1000 + STALE_FOR_MS : Math.min(route.ttl, 10) * 1000;
      await cacheSet(key, entry, keepMs);
      return entry;
    })().finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }

  try {
    return unwrap(await pending, false);
  } catch (error) {
    const retryable = error instanceof UpstreamError && (error.status === 429 || error.status >= 500);
    if (retryable && cached && cached.status < 400) return unwrap(cached, true);
    throw error;
  }
}

/** An uncached POST to one of the four allowed write endpoints. */
export async function sfWrite<T = unknown>(path: string, body: unknown): Promise<T> {
  const route = WRITE_ROUTES.find((candidate) => candidate.pattern.test(path));
  if (!route) throw new UpstreamError(404, "not_found", "Sigil does not proxy this StonkFun path.");
  const wait = await blockedFor(route.bucket);
  if (wait > 0) {
    throw new UpstreamError(429, "rate_limited", "StonkFun's rate limit is spent for the moment.", wait);
  }
  const { response, body: answer } = await call(
    `${BASE.v1}/${path}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    route.bucket,
  );
  if (!response.ok) throw errorFrom(response.status, answer, response);
  return (answer as { data: T }).data;
}

/** Who StonkFun says created a mint. Null when it has no record of the mint yet. */
export async function sfCreatorOf(mint: string): Promise<{ creator: string | null; createdAt: string | null } | null> {
  try {
    const { data } = await sfRead<{
      token?: { creator?: string; createdAt?: string };
      launch?: { creator?: string; createdAt?: string } | null;
    }>("v1", `tokens/${mint}`);
    return {
      creator: data.launch?.creator ?? data.token?.creator ?? null,
      createdAt: data.launch?.createdAt ?? data.token?.createdAt ?? null,
    };
  } catch (error) {
    if (error instanceof UpstreamError && error.status === 404) return null;
    throw error;
  }
}
