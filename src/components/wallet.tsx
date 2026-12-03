"use client";

import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet, WalletProvider } from "@solana/wallet-adapter-react";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { short } from "@/lib/client/format";
import { Button, Modal } from "./ui";

const ModalContext = createContext<{ open: () => void }>({ open: () => {} });

/** Opens the wallet picker from anywhere. */
export const useWalletPicker = () => useContext(ModalContext);

export function WalletRoot({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = useMemo(() => ({ open: () => setVisible(true) }), []);
  // No adapters listed: wallets that follow the Wallet Standard (Phantom, Solflare, Backpack…) register themselves.
  const wallets = useMemo(() => [], []);
  const onError = useCallback((problem: Error) => setError(problem.message || "The wallet refused the request."), []);
  return (
    <WalletProvider wallets={wallets} autoConnect onError={onError}>
      <ModalContext.Provider value={value}>
        {children}
        <WalletPicker visible={visible} error={error} onClose={() => { setVisible(false); setError(null); }} />
      </ModalContext.Provider>
    </WalletProvider>
  );
}

function WalletPicker({ visible, error, onClose }: { visible: boolean; error: string | null; onClose: () => void }) {
  const { wallets, select, connecting } = useWallet();
  const usable = wallets.filter(
    (wallet) => wallet.readyState === WalletReadyState.Installed || wallet.readyState === WalletReadyState.Loadable,
  );
  return (
    <Modal open={visible} onClose={onClose} title="Connect a wallet">
      <p className="text-sm text-muted">
        Sigil asks your wallet to sign: it never sees your seed phrase or private key, and will never ask for one.
      </p>
      <div className="mt-4 space-y-2">
        {usable.map((wallet) => (
          <button
            key={wallet.adapter.name}
            type="button"
            disabled={connecting}
            onClick={() => { select(wallet.adapter.name); onClose(); }}
            className="flex w-full items-center gap-3 rounded-xl border border-line bg-ink px-4 py-3 text-left transition hover:border-gold/60 disabled:opacity-60"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={wallet.adapter.icon} alt="" width={28} height={28} className="rounded-md" />
            <span className="font-medium">{wallet.adapter.name}</span>
            <span className="ml-auto text-xs text-muted">Detected</span>
          </button>
        ))}
        {usable.length === 0 && (
          <div className="rounded-xl border border-dashed border-line p-5 text-sm text-muted">
            <p className="font-medium text-text">No Solana wallet found in this browser.</p>
            <p className="mt-1">
              Install Phantom, Solflare or Backpack, then reload this page. On a phone, open Sigil from inside your
              wallet app&apos;s browser.
            </p>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-warn">{error}</p>}
    </Modal>
  );
}

export function WalletButton({ className }: { className?: string }) {
  const { publicKey, connected, connecting, disconnect, wallet } = useWallet();
  const { open } = useWalletPicker();
  const [menu, setMenu] = useState(false);
  if (!connected || !publicKey) {
    return (
      <Button variant="secondary" size="sm" onClick={open} disabled={connecting} className={className}>
        {connecting ? "Connecting…" : "Connect wallet"}
      </Button>
    );
  }
  return (
    <div className="relative">
      <Button variant="secondary" size="sm" onClick={() => setMenu((shown) => !shown)} aria-expanded={menu} className={className}>
        {wallet && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={wallet.adapter.icon} alt="" width={16} height={16} className="rounded" />
        )}
        <span className="font-mono text-xs">{short(publicKey.toBase58())}</span>
      </Button>
      {menu && (
        <div className="absolute right-0 z-40 mt-2 w-44 rounded-xl border border-line bg-card p-1 shadow-xl">
          <a href={`/creator/${publicKey.toBase58()}`} className="block rounded-lg px-3 py-2 text-sm hover:bg-ink">
            My creator profile
          </a>
          <button
            type="button"
            className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-ink"
            onClick={() => { setMenu(false); disconnect().catch(() => {}); }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
