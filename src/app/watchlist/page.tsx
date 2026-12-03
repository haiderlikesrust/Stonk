import type { Metadata } from "next";
import { WatchlistView } from "@/views/watchlist";

export const metadata: Metadata = { title: "Watchlist and alerts" };

export default function Page() {
  return <WatchlistView />;
}
