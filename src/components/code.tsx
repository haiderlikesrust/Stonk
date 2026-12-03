"use client";

import { useState, useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * A copyable code sample. `{origin}` in the text becomes this site's address
 * once the page is running in the browser.
 */
export function Code({ children, label }: { children: string; label?: string }) {
  const origin = useSyncExternalStore(noop, () => window.location.origin, () => "https://your-sigil-host");
  const [copied, setCopied] = useState(false);
  const text = children.replaceAll("{origin}", origin);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be refused; the text is still selectable.
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-ink">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="text-xs text-muted">{label ?? "Example"}</span>
        <button type="button" onClick={copy} className="rounded-md px-2 py-0.5 text-xs text-muted hover:bg-raised hover:text-text">{copied ? "Copied" : "Copy"}</button>
      </div>
      <pre className="scroll-x overflow-x-auto p-3 font-mono text-xs leading-relaxed text-text"><code>{text}</code></pre>
    </div>
  );
}
