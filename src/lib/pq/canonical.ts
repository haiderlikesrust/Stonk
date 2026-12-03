import { utf8 } from "./bytes";

/**
 * Deterministic JSON. Every signature in Sigil is made over these bytes, so
 * two implementations must agree on them exactly.
 *
 * Rules: object keys sorted by UTF-16 code unit, no whitespace, strings escaped
 * as JSON.stringify does, numbers restricted to safe integers. Floats,
 * undefined and non-plain objects are rejected instead of being guessed at.
 */
export function canonicalize(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isSafeInteger(value)) {
        throw new Error("Canonical JSON only allows safe integers");
      }
      return String(value);
    case "string":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalize(item)).join(",")}]`;
      }
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        throw new Error("Canonical JSON only allows plain objects");
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      const parts: string[] = [];
      for (const key of keys) {
        if (record[key] === undefined) {
          throw new Error(`Canonical JSON does not allow undefined (key "${key}")`);
        }
        parts.push(`${JSON.stringify(key)}:${canonicalize(record[key])}`);
      }
      return `{${parts.join(",")}}`;
    }
    default:
      throw new Error(`Canonical JSON does not allow ${typeof value}`);
  }
}

export const canonicalBytes = (value: unknown): Uint8Array => utf8(canonicalize(value));

/** Message kinds. The kind is part of the signed bytes, so a signature made for
 *  one purpose can never be replayed as another. */
export type SignedKind = "keycert" | "link" | "launch" | "update" | "revoke";

/** The exact bytes a Sigil key signs: a fixed header, the kind, then canonical JSON. */
export function signingBytes(kind: SignedKind, value: unknown): Uint8Array {
  return utf8(`SIGIL-SIGNED-MESSAGE v1\n${kind}\n${canonicalize(value)}`);
}
