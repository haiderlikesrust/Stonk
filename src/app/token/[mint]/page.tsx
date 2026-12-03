import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { TokenView } from "@/views/token";

export const metadata: Metadata = { title: "Coin" };

export default function Page() {
  return (
    <Suspense fallback={<div className="space-y-6"><Skeleton className="h-40 w-full rounded-2xl" /><Skeleton className="h-64 w-full rounded-2xl" /></div>}>
      <TokenView />
    </Suspense>
  );
}
