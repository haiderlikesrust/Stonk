import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { VerifyView } from "@/views/verify";

export const metadata: Metadata = { title: "Verify a seal" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full rounded-2xl" />}>
      <VerifyView />
    </Suspense>
  );
}
