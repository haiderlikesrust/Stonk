import { canonicalBytes } from "@/lib/pq/canonical";
import { getDatabase, getLogStore } from "@/lib/log";
import { getLaunch } from "@/lib/launchpad/registry";
import {
  submitAttestation,
  submitLink,
  submitRevocation,
  submitRotation,
  submitUpdate,
} from "@/lib/log/service";
import { summarizeEntry } from "@/lib/log/view";
import { fail, HttpError, limit, ok, readJson } from "@/lib/server/http";
import { ipfsMode, pinBytes } from "@/lib/server/ipfs";

const ACTIONS = {
  link: { perMinute: 6, run: submitLink },
  rotate: { perMinute: 6, run: submitRotation },
  revoke: { perMinute: 6, run: submitRevocation },
  attest: { perMinute: 12, run: submitAttestation },
  update: { perMinute: 12, run: submitUpdate },
} as const;

/**
 * The only way into the log. The body is public, already-signed data: every
 * signature is verified again here before anything is stored. No secret is
 * ever sent to this endpoint.
 */
export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await context.params;
    const handler = ACTIONS[action as keyof typeof ACTIONS];
    if (!handler) throw new HttpError(404, "not_found", "Unknown log action.");
    await limit(request, `log-${action}`, handler.perMinute);
    const body = await readJson(request, 200_000);
    const store = await getLogStore();
    if (action === "attest") {
      // A seal is a launch proof for a coin launched here, not a stamp for any coin.
      const payload = (body as { attestation?: { payload?: { mint?: unknown; creator?: unknown } } })?.attestation?.payload;
      const launch = typeof payload?.mint === "string" ? await getLaunch(await getDatabase(), payload.mint) : null;
      if (!launch || launch.creator !== payload?.creator) {
        throw new HttpError(403, "forbidden", "Sigil only seals coins launched through Sigil, by the wallet that launched them.");
      }
    }
    const pin =
      ipfsMode() === "off"
        ? undefined
        : async (document: unknown, name: string) =>
            (await pinBytes(canonicalBytes(document), name, "application/json")).cid;
    const entry = await handler.run(store, body, { pin });
    return ok({ entry: summarizeEntry(entry), ipfsCid: "ipfsCid" in entry.body ? entry.body.ipfsCid : null }, {}, { status: 201 });
  } catch (error) {
    return fail(error);
  }
}
