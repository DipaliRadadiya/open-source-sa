import { Skeleton } from "@/components/ui/skeleton";
import { TableSkeleton } from "@/components/data-table/table-skeleton";

export default function Loading() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-full max-w-64" />
      </div>
      <TableSkeleton cards
        rows={6}
        columns={6}
        withAvatar
        toolbar={
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-col gap-3 sm:flex-row">
              <Skeleton className="h-9 w-full sm:max-w-xs" />
              <Skeleton className="h-9 w-full sm:w-44" />
            </div>
            <Skeleton className="h-9 w-28" />
          </div>
        }
      />
    </div>
  );
}
