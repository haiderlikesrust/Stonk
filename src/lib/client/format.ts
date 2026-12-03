const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

const known = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

export function usd(value: number | null | undefined): string {
  if (!known(value)) return "–";
  if (value === 0) return "$0";
  if (Math.abs(value) < 0.01) return `$${value.toPrecision(3)}`;
  if (Math.abs(value) < 1000) return `$${value.toFixed(2)}`;
  return `$${compact.format(value)}`;
}

export function price(value: number | null | undefined): string {
  if (!known(value)) return "–";
  if (value === 0) return "$0";
  if (value >= 1) return `$${plain.format(value)}`;
  // Small prices: keep four significant digits, e.g. $0.00001234.
  const digits = Math.min(12, Math.max(2, 3 - Math.floor(Math.log10(Math.abs(value)))));
  return `$${value.toFixed(digits)}`;
}

export function num(value: number | null | undefined): string {
  if (!known(value)) return "–";
  if (Math.abs(value) >= 10_000) return compact.format(value);
  if (value !== 0 && Math.abs(value) < 0.01) return value.toPrecision(3);
  return plain.format(value);
}

export const count = (value: number | null | undefined): string => (known(value) ? new Intl.NumberFormat("en-US").format(value) : "–");

export function pct(value: number | null | undefined, digits = 1): string {
  if (!known(value)) return "–";
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

export const bps = (value: number | null | undefined): string => (known(value) ? `${value / 100}%` : "–");

export const short = (address: string | null | undefined, lead = 4, tail = 4): string =>
  !address ? "–" : address.length <= lead + tail + 1 ? address : `${address.slice(0, lead)}…${address.slice(-tail)}`;

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "–";
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(seconds)) return "–";
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 30 * 86_400) return `${Math.floor(seconds / 86_400)}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export const dateTime = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "–";

export const explorerTx = (signature: string) => `https://solscan.io/tx/${signature}`;
export const explorerAccount = (address: string) => `https://solscan.io/account/${address}`;
