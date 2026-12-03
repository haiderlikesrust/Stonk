import { Suspense } from "react";
import { TokenCardSkeleton } from "@/components/token";
import { Skeleton } from "@/components/ui";
import { Discover } from "@/views/discover";

function Fallback() {
  return (
    <>
      <Skeleton className="h-96 w-full rounded-3xl" />
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => <TokenCardSkeleton key={index} />)}
      </div>
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Fallback />}>
      <Discover />
    </Suspense>
  );
}
