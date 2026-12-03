import { Skeleton } from "@/components/ui/skeleton";
import { SkCard, SkHeader, SkTabs } from "@/components/ui/skeleton-kit";

export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true">
      <SkHeader />
      <SkTabs count={2} />
      <SkCard>
        <Skeleton className="h-[30rem] w-full rounded-none" />
      </SkCard>
    </div>
  );
}
