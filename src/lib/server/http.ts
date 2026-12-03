import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { LogError } from "@/lib/log/types";
import { UpstreamError } from "@/lib/stonkfun/server";
import { cacheHit } from "./cache";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

type Options = { status?: number; cors?: boolean; cache?: string; headers?: Record<string, string> };

export function ok(data: unknown, meta: Record<string, unknown> = {}, options: Options = {}) {
  return NextResponse.json(
    { data, meta: { generatedAt: new Date().toISOString(), ...meta } },
    {
      status: options.status ?? 200,
      headers: {
        "Cache-Control": options.cache ?? "no-store",
        ...(options.cors ? CORS : {}),
        ...options.headers,
      },
    },
  );
}

export const preflight = () => new NextResponse(null, { status: 204, headers: CORS });

/** Turns any thrown value into the one error shape the client understands. */
export function fail(error: unknown, options: { cors?: boolean } = {}) {
  // Next.js signals "this route runs at request time" by throwing: that one is the framework's to handle.
  unstable_rethrow(error);
  let status = 500;
  let code = "internal";
  let message = "Something went wrong on our side. Try again.";
  let retryAfter: number | undefined;
  let extra: Record<string, unknown> | undefined;

  if (error instanceof UpstreamError) {
    ({ status, code, message } = error);
    retryAfter = error.retryAfterSeconds;
    extra = error.extra;
  } else if (error instanceof LogError) {
    ({ status, code, message } = error);
  } else if (error instanceof HttpError) {
    ({ status, code, message } = error);
    retryAfter = error.retryAfterSeconds;
  } else {
    console.error("[api] unexpected error:", error);
  }

  const headers: Record<string, string> = { "Cache-Control": "no-store", ...(options.cors ? CORS : {}) };
  if (retryAfter) headers["Retry-After"] = String(Math.ceil(retryAfter));
  return NextResponse.json(
    { error: { code, message, ...(retryAfter ? { retryAfterSeconds: Math.ceil(retryAfter) } : {}), ...extra } },
    { status, headers },
  );
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
}

/** Per-address limit on our own endpoints. Throws a 429 with Retry-After when spent. */
export async function limit(request: Request, name: string, max: number, windowSeconds = 60) {
  const { count, resetMs } = await cacheHit(`rl:${name}:${clientIp(request)}`, windowSeconds * 1000);
  if (count > max) {
    throw new HttpError(429, "rate_limited", "Too many requests. Slow down a little.", Math.ceil(resetMs / 1000));
  }
}

export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new HttpError(413, "invalid_request", "The request body is too large.");
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, "invalid_request", "The request body is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_request", "The request body must be JSON.");
  }
}

export function intParam(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new HttpError(400, "invalid_request", "Expected a whole number.");
  return Math.max(min, Math.min(max, parsed));
}
