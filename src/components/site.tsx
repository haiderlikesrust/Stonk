"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { useWatch } from "@/lib/client/watch";
import { useIdentity } from "./identity";
import { SealMark, Wordmark } from "./seal";
import { cx } from "./ui";
import { WalletButton } from "./wallet";

const NAV = [
  { href: "/", label: "Discover" },
  { href: "/launch", label: "Launch" },
  { href: "/verify", label: "Verify" },
  { href: "/docs", label: "Docs" },
];

function IdentityPill() {
  const { status, info } = useIdentity();
  const look =
    status === "unlocked" ? { tone: "mint" as const, text: info ? "Identity unlocked" : "Link wallet" }
    : status === "locked" ? { tone: "gold" as const, text: "Identity locked" }
    : status === "none" ? { tone: "muted" as const, text: "Create identity" }
    : { tone: "muted" as const, text: "Identity" };
  return (
    <Link href="/identity" className="inline-flex h-9 items-center gap-2 rounded-xl border border-line bg-raised px-3 text-sm hover:border-gold/60" title="Your post-quantum identity">
      <SealMark size={16} tone={look.tone} />
      <span className="hidden md:inline">{look.text}</span>
    </Link>
  );
}

function WatchLink() {
  const { feed } = useWatch();
  const unread = feed.filter((alert) => !alert.read).length;
  return (
    <Link href="/watchlist" aria-label={`Watchlist and alerts${unread ? `, ${unread} new` : ""}`} className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-raised hover:border-gold/60">
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="m10 2.5 2.3 4.7 5.2.8-3.75 3.65.9 5.15L10 14.35 5.35 16.8l.9-5.15L2.5 8l5.2-.8Z" /></svg>
      {unread > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold text-ink">{unread}</span>}
    </Link>
  );
}

const X_URL = "https://x.com/sigilstonkfun";

function XLink() {
  return (
    <a href={X_URL} target="_blank" rel="noopener noreferrer" aria-label="Sigil on X (@sigilstonkfun)" title="@sigilstonkfun on X" className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-raised hover:border-gold/60">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true"><path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" /></svg>
    </a>
  );
}

function NavLinks({ pathname, compact }: { pathname: string; compact?: boolean }) {
  const active = (href: string) => (href === "/" ? pathname === "/" || pathname.startsWith("/token") : pathname.startsWith(href));
  return (
    <>
      {NAV.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={active(item.href) ? "page" : undefined}
          className={cx("whitespace-nowrap rounded-lg px-3 text-sm transition", compact ? "py-1.5" : "py-2", active(item.href) ? "bg-raised font-medium text-gold" : "text-muted hover:text-text")}
        >
          {item.label}
        </Link>
      ))}
    </>
  );
}

/** Reads the URL, so it sits behind Suspense: the header shell prerenders without it. */
function ActiveNav({ compact }: { compact?: boolean }) {
  return <NavLinks pathname={usePathname()} compact={compact} />;
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-line/80 bg-ink/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <Link href="/" aria-label="Sigil home"><Wordmark /></Link>
        <nav aria-label="Main" className="ml-6 hidden items-center gap-1 lg:flex">
          <Suspense fallback={<NavLinks pathname="" />}><ActiveNav /></Suspense>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <XLink />
          <WatchLink />
          <IdentityPill />
          <WalletButton />
        </div>
      </div>
      <nav aria-label="Main" className="scroll-x flex items-center gap-1 border-t border-line/60 px-3 py-1.5 lg:hidden">
        <Suspense fallback={<NavLinks pathname="" compact />}><ActiveNav compact /></Suspense>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-line/80">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Wordmark />
          <p className="mt-3 max-w-md text-sm text-muted">
            Sigil makes the <span className="text-text">launch proof</span> post-quantum. It does not make the token,
            your wallet or Solana post-quantum: those still rely on Ed25519, like everything else on Solana today.
          </p>
        </div>
        <div className="text-sm">
          <p className="mb-3 font-semibold">Sigil</p>
          <ul className="space-y-2 text-muted">
            <li><Link className="hover:text-text" href="/identity">Your identity</Link></li>
            <li><Link className="hover:text-text" href="/log">Transparency log</Link></li>
            <li><Link className="hover:text-text" href="/watchlist">Watchlist and alerts</Link></li>
            <li><Link className="hover:text-text" href="/docs#api">Public API and badge</Link></li>
          </ul>
        </div>
        <div className="text-sm">
          <p className="mb-3 font-semibold">Good to know</p>
          <ul className="space-y-2 text-muted">
            <li><Link className="hover:text-text" href="/docs#honest">What Sigil does not do</Link></li>
            <li><Link className="hover:text-text" href="/docs#offline">Verify offline</Link></li>
            <li><a className="hover:text-text" href="https://www.stonkfun.xyz" target="_blank" rel="noopener noreferrer">Coins launch on StonkFun</a></li>
          </ul>
        </div>
      </div>
      <p className="border-t border-line/60 px-4 py-4 text-center text-xs text-muted">
        Not financial advice. A seal proves who launched a coin, not that the coin is a good idea.
      </p>
    </footer>
  );
}
