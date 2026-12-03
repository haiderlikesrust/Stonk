/** One fetch wrapper for every call the browser makes to Sigil's own API. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSeconds?: number,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type Meta = { generatedAt?: string; stale?: boolean; cachedAt?: string };

export async function apiFull<T>(path: string, init?: RequestInit): Promise<{ data: T; meta: Meta }> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(0, "offline", "Could not reach Sigil. Check your connection and try again.");
  }
  let body: { data?: T; meta?: Meta; error?: { code?: string; message?: string; retryAfterSeconds?: number } } | null = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok || !body || body.error) {
    const { code, message, retryAfterSeconds, ...extra } = body?.error ?? {};
    const retry = retryAfterSeconds ?? (Number(response.headers.get("retry-after")) || undefined);
    throw new ApiError(
      response.status,
      code ?? "internal",
      message ?? `Sigil answered ${response.status}.`,
      retry,
      extra,
    );
  }
  return { data: body.data as T, meta: body.meta ?? {} };
}

export const api = async <T>(path: string, init?: RequestInit): Promise<T> => (await apiFull<T>(path, init)).data;

export const post = <T>(path: string, body: unknown): Promise<T> =>
  api<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Path of a proxied StonkFun read. Undefined and empty values are left out. */
type Query = Record<string, string | number | boolean | undefined | null>;

/** A query string from the values that are set: "?a=1&b=2", or "" when none are. */
export function query(values: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `?${search}` : "";
}

export function sf(version: "v1" | "v2", path: string, values: Query = {}): string {
  return `/api/sf/${version}/${path}${query(values)}`;
}

/** What to show a person when a call fails. */
export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return `Rate limit reached. ${error.retryAfterSeconds ? `Try again in ${error.retryAfterSeconds} seconds.` : "Try again in a moment."}`;
    }
    return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Try again.";
}
