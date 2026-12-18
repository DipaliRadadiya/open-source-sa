import { Skeleton } from "@/components/ui/skeleton";
import { TableSkeleton } from "@/components/data-table/table-skeleton";

export default function Loading() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-4 w-full max-w-72" />
      </div>
      <TableSkeleton cards
        rows={5}
        columns={5}
        toolbar={
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-9 w-full max-w-xs" />
            <Skeleton className="h-9 w-28" />
          </div>
        }
      />
    </div>
  );
}
