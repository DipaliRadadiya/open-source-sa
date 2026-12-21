import { Skeleton } from "@/components/ui/skeleton";
import { SkNote } from "@/components/ui/skeleton-kit";

export function DashboardHeroSkeleton() {
  return (
    <div aria-busy="true" className="flex min-h-24 items-center gap-6 rounded-2xl bg-hero px-5 py-4 md:px-6">
      <Skeleton className="hidden h-12 w-24 shrink-0 sm:block" />
      <div className="min-w-0 flex-1 space-y-3">
        <Skeleton className="h-5 w-full max-w-64" />
        <Skeleton className="h-4 w-full max-w-80" />
      </div>
    </div>
  );
}

export function AttentionSkeleton() {
  return (
    <div aria-busy="true" className="grid gap-2 lg:grid-cols-2">
      <SkNote tone="warning" className="bg-card" />
      <SkNote tone="warning" className="bg-card" />
    </div>
  );
}
