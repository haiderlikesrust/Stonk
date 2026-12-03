import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { Providers } from "@/components/providers";
import { SiteFooter, SiteHeader } from "@/components/site";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const grotesk = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"], display: "swap" });
const mono = JetBrains_Mono({ variable: "--font-jetbrains-mono", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "Sigil: every launch, sealed", template: "%s · Sigil" },
  description:
    "A launchpad on Solana that seals every launch with four post-quantum signatures. Sigil makes the launch proof post-quantum, not the token, the wallet or Solana itself.",
  applicationName: "Sigil",
};

export const viewport: Viewport = { themeColor: "#0B0F1A", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${grotesk.variable} ${mono.variable} h-full`}>
      <body className="flex min-h-full flex-col">
        <Providers>
          <SiteHeader />
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-8 pt-8 sm:px-6 sm:pt-10">{children}</main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
