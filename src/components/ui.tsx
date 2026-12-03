"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/* ---------- surfaces ---------- */

export function Card({ children, className, as: Tag = "div" }: { children: ReactNode; className?: string; as?: "div" | "section" | "article" | "li" }) {
  return <Tag className={cx("rounded-2xl border border-line bg-card", className)}>{children}</Tag>;
}

export function Section({ title, hint, action, children, className }: { title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card as="section" className={cx("p-5 sm:p-6", className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

export function PageHeader({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-bold sm:text-4xl">{title}</h1>
        {lead && <p className="mt-3 text-base text-muted">{lead}</p>}
      </div>
      {children}
    </header>
  );
}

/* ---------- buttons ---------- */

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";
const VARIANT: Record<Variant, string> = {
  primary: "bg-gold text-ink hover:brightness-110 font-semibold",
  secondary: "border border-line bg-raised text-text hover:border-gold/60",
  ghost: "text-muted hover:text-text hover:bg-raised",
  danger: "border border-warn/50 text-warn hover:bg-warn/10",
};
const SIZE: Record<Size, string> = { sm: "h-9 px-3 text-sm", md: "h-11 px-5 text-sm", lg: "h-12 px-6 text-base" };
const BUTTON = "inline-flex items-center justify-center gap-2 rounded-xl transition disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap";

export function Button({
  variant = "primary", size = "md", busy, className, children, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} className={cx(BUTTON, VARIANT[variant], SIZE[size], className)}>
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function LinkButton({ href, variant = "primary", size = "md", className, children, external }: { href: string; variant?: Variant; size?: Size; className?: string; children: ReactNode; external?: boolean }) {
  const classes = cx(BUTTON, VARIANT[variant], SIZE[size], className);
  if (external) return <a href={href} target="_blank" rel="noopener noreferrer" className={classes}>{children}</a>;
  return <Link href={href} className={classes}>{children}</Link>;
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx("h-4 w-4 animate-spin", className)} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/* ---------- small pieces ---------- */

type Tone = "neutral" | "gold" | "mint" | "warn";
const TONE: Record<Tone, string> = {
  neutral: "border-line text-muted",
  gold: "border-gold/40 text-gold bg-gold/10",
  mint: "border-mint/40 text-mint bg-mint/10",
  warn: "border-warn/40 text-warn bg-warn/10",
};

export function Chip({ tone = "neutral", children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium", TONE[tone], className)}>
      {children}
    </span>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "gold" | "mint" | "warn" }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
      <dd className={cx("mt-1 truncate font-display text-xl font-semibold", tone === "gold" && "text-gold", tone === "mint" && "text-mint", tone === "warn" && "text-warn")}>{value}</dd>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("skeleton", className)} />;
}

export function SkeletonRows({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cx("space-y-3", className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line px-6 py-10 text-center">
      <p className="font-display text-lg font-semibold">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function Notice({ tone = "warn", title, children, action }: { tone?: "warn" | "gold" | "mint" | "neutral"; title?: string; children?: ReactNode; action?: ReactNode }) {
  const tones = {
    warn: "border-warn/40 bg-warn/[0.07]",
    gold: "border-gold/40 bg-gold/[0.07]",
    mint: "border-mint/40 bg-mint/[0.07]",
    neutral: "border-line bg-raised/50",
  };
  return (
    <div role={tone === "warn" ? "alert" : "note"} className={cx("rounded-xl border px-4 py-3 text-sm", tones[tone])}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {title && <p className={cx("font-semibold", tone === "warn" && "text-warn", tone === "gold" && "text-gold", tone === "mint" && "text-mint")}>{title}</p>}
          {children && <div className={cx("text-text/85", title && "mt-1")}>{children}</div>}
        </div>
        {action}
      </div>
    </div>
  );
}

/** A failed load, with what went wrong and a way to try again. */
export function LoadError({ error, retry, what = "this" }: { error: unknown; retry?: () => void; what?: string }) {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  return (
    <Notice
      title={`Could not load ${what}`}
      action={retry && <Button variant="secondary" size="sm" onClick={retry}>Try again</Button>}
    >
      {message}
    </Notice>
  );
}

/** A hash, key or address in mono, shortened in the middle, with a copy button. */
export function Mono({ value, lead = 8, tail = 8, full, className }: { value: string; lead?: number; tail?: number; full?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false);
  const shown = full || value.length <= lead + tail + 1 ? value : `${value.slice(0, lead)}…${value.slice(-tail)}`;
  return (
    <button
      type="button"
      title={copied ? "Copied" : `Copy ${value}`}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }).catch(() => {});
      }}
      className={cx("inline-flex max-w-full items-center gap-1.5 rounded-md font-mono text-[0.8em] text-text/90 hover:text-gold", full && "break-all text-left", className)}
    >
      <span className={full ? "" : "truncate"}>{shown}</span>
      <svg viewBox="0 0 16 16" className="h-3 w-3 shrink-0 opacity-60" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
        {copied ? <path d="m3 8.5 3 3 7-7" /> : <><rect x="5" y="5" width="8" height="8" rx="1.5" /><path d="M3 10.5V4a1 1 0 0 1 1-1h6.5" /></>}
      </svg>
      <span className="sr-only">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

export function ProgressBar({ value, tone = "gold", label }: { value: number; tone?: "gold" | "mint"; label?: string }) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped * 100)} className="h-1.5 w-full overflow-hidden rounded-full bg-line">
      <div className={cx("h-full rounded-full transition-[width] duration-500", tone === "mint" ? "bg-mint" : "bg-gold")} style={{ width: `${clamped * 100}%` }} />
    </div>
  );
}

/* ---------- form controls ---------- */

const CONTROL = "h-11 w-full rounded-xl border border-line bg-ink px-3.5 text-sm text-text placeholder:text-muted/70 transition focus:border-gold/70 focus:outline-none";

export function Field({ label, hint, error, children, optional }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; optional?: boolean }) {
  return (
    <div>
      {/* The hint sits outside the label, so the field's name is just its label. */}
      <label className="block">
        <span className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium">
          <span>{label}{optional && <span className="ml-1.5 font-normal text-muted">optional</span>}</span>
        </span>
        {children}
      </label>
      {error ? <p role="alert" className="mt-1.5 text-xs text-warn">{error}</p> : hint ? <p className="mt-1.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(CONTROL, props.className)} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(CONTROL, "h-auto min-h-24 py-2.5", props.className)} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(CONTROL, "appearance-none bg-[length:1rem] bg-[right_0.8rem_center] bg-no-repeat pr-9", props.className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23939db5' stroke-width='1.6'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")" }} />;
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full rounded-xl border border-line bg-ink p-1 scroll-x">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cx("h-8 whitespace-nowrap rounded-lg px-3 text-sm transition", value === option.value ? "bg-raised font-medium text-gold" : "text-muted hover:text-text")}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- overlays ---------- */

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-6" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={cx("max-h-[92vh] w-full animate-rise overflow-y-auto rounded-t-3xl border border-line bg-card p-6 outline-none sm:rounded-3xl", wide ? "sm:max-w-2xl" : "sm:max-w-md")}>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-raised hover:text-text">
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m3 3 10 10M13 3 3 13" /></svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Details({ summary, children, defaultOpen }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="group rounded-xl border border-line">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        {summary}
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-muted transition group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m4 6 4 4 4-4" /></svg>
      </summary>
      <div className="border-t border-line px-4 py-4">{children}</div>
    </details>
  );
}

/* ---------- tables ---------- */

export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cx("scroll-x -mx-5 sm:mx-0", className)}>
      <table className="w-full min-w-[32rem] border-collapse text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-muted">
            {head.map((cell, index) => <th key={index} scope="col" className="whitespace-nowrap px-5 py-2 font-medium sm:px-3">{cell}</th>)}
          </tr>
        </thead>
        <tbody className="[&_td]:border-t [&_td]:border-line/70 [&_td]:px-5 [&_td]:py-2.5 sm:[&_td]:px-3">{children}</tbody>
      </table>
    </div>
  );
}
