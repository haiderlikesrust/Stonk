import { fail, HttpError, limit, ok, readJson } from "@/lib/server/http";
import { WRITE_ROUTES } from "@/lib/stonkfun/routes";
import { sfRead, sfWrite } from "@/lib/stonkfun/server";

type Context = { params: Promise<{ api: string; path: string[] }> };

/** Cached reads of StonkFun's v1 and v2 APIs. v2 sends no CORS headers, so it must come through here. */
export async function GET(request: Request, context: Context) {
  try {
    const { api, path } = await context.params;
    if (api !== "v1" && api !== "v2") throw new HttpError(404, "not_found", "Unknown API version.");
    await limit(request, "sf-read", 240);
    const result = await sfRead(api, path.join("/"), new URL(request.url).searchParams);
    return ok(result.data, { stale: result.stale, cachedAt: new Date(result.cachedAt).toISOString() });
  } catch (error) {
    return fail(error);
  }
}

/** Launch and fee-claim calls. Passed through untouched, never cached, never logged. */
export async function POST(request: Request, context: Context) {
  try {
    const { api, path } = await context.params;
    const joined = path.join("/");
    const route = WRITE_ROUTES.find((candidate) => candidate.pattern.test(joined));
    if (api !== "v1" || !route) throw new HttpError(404, "not_found", "Sigil does not proxy this StonkFun path.");
    await limit(request, "sf-write", 20);
    const body = await readJson(request, route.maxBytes);
    return ok(await sfWrite(joined, body));
  } catch (error) {
    return fail(error);
  }
}
