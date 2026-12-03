"use client";

import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { api, ApiError } from "@/lib/client/api";
import { AlertsListener } from "./alerts";
import { IdentityProvider } from "./identity";
import { Toaster } from "./toasts";
import { WalletRoot } from "./wallet";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SWRConfig
      value={{
        fetcher: (path: string) => api(path),
        revalidateOnFocus: false,
        dedupingInterval: 5_000,
        keepPreviousData: true,
        // Wait exactly as long as the server asked; do not retry what cannot succeed.
        onErrorRetry: (error, _key, _config, revalidate, { retryCount }) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) return;
          if (retryCount >= 4) return;
          const wait = error instanceof ApiError && error.retryAfterSeconds ? error.retryAfterSeconds * 1000 + 250 : 2_000 * 2 ** retryCount;
          setTimeout(() => revalidate({ retryCount }), Math.min(wait, 60_000));
        },
      }}
    >
      <WalletRoot>
        <IdentityProvider>
          {children}
          <AlertsListener />
          <Toaster />
        </IdentityProvider>
      </WalletRoot>
    </SWRConfig>
  );
}
