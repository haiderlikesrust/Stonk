import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { CreatorView } from "@/views/creator";

export const metadata: Metadata = { title: "Creator" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full rounded-2xl" />}>
      <CreatorView />
    </Suspense>
  );
}
