/**
 * Folds a name or ticker so that case, spacing, punctuation and Unicode
 * look-alike forms do not hide a copy: "Signet Coin", "SIGNET-COIN" and
 * "ＳｉｇｎｅｔＣｏｉｎ" all become "signetcoin".
 */
export function normalizeLabel(text: string): string {
  const folded = text.normalize("NFKC").toLowerCase();
  const stripped = folded.replace(/[^\p{L}\p{N}]/gu, "");
  return stripped.length > 0 ? stripped : folded.trim();
}
