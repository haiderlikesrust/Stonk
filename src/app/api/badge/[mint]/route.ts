import { getDatabase, getLogStore } from "@/lib/log";
import { creatorLookup } from "@/lib/launchpad/registry";
import { sealSummaries, type SealState } from "@/lib/log/service";
import { isSolanaAddress } from "@/lib/pq/bytes";
import { limit } from "@/lib/server/http";

const LOOK: Record<SealState | "error", { label: string; color: string; width: number }> = {
  sealed: { label: "Sealed", color: "#3DDC97", width: 74 },
  pending: { label: "Seal pending", color: "#F5B544", width: 108 },
  mismatch: { label: "Not the creator", color: "#FF5C5C", width: 126 },
  unsealed: { label: "Unsealed", color: "#8A93A8", width: 86 },
  error: { label: "Unknown", color: "#8A93A8", width: 82 },
};

function svg(state: keyof typeof LOOK): string {
  const { label, color, width } = LOOK[state];
  const total = 66 + width;
  // Hexagonal seal with a lattice inside, then "Sigil | <state>".
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="28" viewBox="0 0 ${total} 28" role="img" aria-label="Sigil: ${label}">
<title>Sigil: ${label}</title>
<rect width="${total}" height="28" rx="14" fill="#0B0F1A"/>
<rect x="0.5" y="0.5" width="${total - 1}" height="27" rx="13.5" fill="none" stroke="${color}" stroke-opacity="0.55"/>
<g transform="translate(14 14)" fill="none" stroke="${color}" stroke-width="1.2" stroke-linejoin="round">
<path d="M0-8 6.93-4V4L0 8-6.93 4V-4Z"/>
<path d="M0-8V8M-6.93-4 6.93 4M6.93-4-6.93 4" stroke-opacity="0.55" stroke-width="0.8"/>
<path d="M0-4 3.46-2V2L0 4-3.46 2V-2Z" stroke-opacity="0.8" stroke-width="0.8"/>
</g>
<g font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif" font-size="12" font-weight="600">
<text x="27" y="18" fill="#E8ECF5">Sigil</text>
<path d="M58 7v14" stroke="#2A3350"/>
<text x="65" y="18" fill="${color}">${label}</text>
</g>
</svg>`;
}

const respond = (state: keyof typeof LOOK, maxAge: number) =>
  new Response(svg(state), {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": `public, max-age=${maxAge}, s-maxage=${maxAge}`,
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });

/** Embeddable badge: <img src="https://your-sigil/api/badge/MINT.svg"> */
export async function GET(request: Request, context: { params: Promise<{ mint: string }> }) {
  try {
    await limit(request, "badge", 240);
    const mint = (await context.params).mint.replace(/\.svg$/, "");
    if (!isSolanaAddress(mint)) return respond("error", 60);
    const seals = await sealSummaries(await getLogStore(), [mint], creatorLookup(await getDatabase()));
    const state = seals[mint]?.state ?? "unsealed";
    return respond(state, state === "sealed" ? 300 : 30);
  } catch {
    return respond("error", 10);
  }
}
