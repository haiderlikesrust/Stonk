"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { cx } from "./ui";

type Toast = { id: number; title: string; body?: string; href?: string; tone: "mint" | "gold" | "warn" };
let toasts: Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function toast(input: Omit<Toast, "id" | "tone"> & { tone?: Toast["tone"] }) {
  const entry: Toast = { tone: "gold", ...input, id: next++ };
  toasts = [...toasts, entry].slice(-4);
  emit();
  setTimeout(() => {
    toasts = toasts.filter((item) => item.id !== entry.id);
    emit();
  }, 7000);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const NONE: Toast[] = [];

export function Toaster() {
  const items = useSyncExternalStore(subscribe, () => toasts, () => NONE);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:right-6 sm:items-end">
      {items.map((item) => {
        const body = (
          <div className={cx("pointer-events-auto w-full max-w-sm animate-rise rounded-2xl border bg-card px-4 py-3 shadow-2xl", item.tone === "mint" && "border-mint/50", item.tone === "gold" && "border-gold/50", item.tone === "warn" && "border-warn/50")}>
            <p className="text-sm font-semibold">{item.title}</p>
            {item.body && <p className="mt-0.5 text-sm text-muted">{item.body}</p>}
          </div>
        );
        return item.href ? <Link key={item.id} href={item.href} className="w-full max-w-sm">{body}</Link> : <div key={item.id} className="w-full max-w-sm">{body}</div>;
      })}
    </div>
  );
}
