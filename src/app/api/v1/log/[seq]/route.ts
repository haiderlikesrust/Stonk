import { getLogStore } from "@/lib/log";
import { fail, HttpError, limit, ok, preflight } from "@/lib/server/http";

export const OPTIONS = preflight;

/** One entry with its full signed body. */
export async function GET(request: Request, context: { params: Promise<{ seq: string }> }) {
  try {
    await limit(request, "v1", 120);
    const { seq } = await context.params;
    if (!/^\d{1,15}$/.test(seq)) throw new HttpError(400, "invalid_request", "The entry number must be a whole number.");
    const entry = await (await getLogStore()).entry(Number(seq));
    if (!entry) throw new HttpError(404, "not_found", "There is no log entry with this number.");
    return ok({ entry }, {}, { cors: true });
  } catch (error) {
    return fail(error, { cors: true });
  }
}
