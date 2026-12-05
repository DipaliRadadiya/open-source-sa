import { Skeleton } from "@/components/ui/skeleton";
import { SkHeader, SkTabs } from "@/components/ui/skeleton-kit";
import { TableSkeleton } from "@/components/data-table/table-skeleton";

export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true">
      <SkHeader />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SkTabs count={2} />
          <Skeleton className="h-9 w-28" />
        </div>
        <TableSkeleton rows={4} columns={5} />
      </div>
    </div>
  );
}
