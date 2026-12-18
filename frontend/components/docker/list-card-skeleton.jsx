import { Skeleton } from "@/components/ui/skeleton";

// The Docker lists while they load: the card head as the real one (icon, title, Refresh and the
// add button), then rows where the list is a table and card shapes below that, as the real list.
export function ListCardSkeleton({ rows = 3, columns = 1, test = false }) {
  return (
    <div className="space-y-4 lg:space-y-0 lg:overflow-hidden lg:rounded-2xl lg:border lg:border-border/70 lg:bg-card lg:shadow-e1" aria-hidden>
      <div className="flex flex-wrap items-start justify-between gap-3 lg:border-b lg:px-5 lg:py-3.5">
        <div className="flex min-w-0 flex-1 basis-56 items-start gap-3">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2 pt-1">
            <Skeleton className="h-4 w-full max-w-28" />
            <Skeleton className="h-3 w-full max-w-72" />
          </div>
        </div>
        <div className="ms-auto flex gap-2">
          <Skeleton className="size-9 rounded-lg" />
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
      </div>
      <div className="space-y-3 lg:hidden">
        {Array.from({ length: Math.min(rows, 3) }).map((_, i) => (
          <div key={i} className="overflow-hidden rounded-xl border">
            <div className="flex items-start gap-3 p-4">
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-4 w-full max-w-36" />
                <Skeleton className="h-3 w-full max-w-48" />
              </div>
              <Skeleton className="size-6 shrink-0 rounded-md" />
            </div>
            <div className="grid grid-cols-2 border-t">
              {Array.from({ length: 2 }).map((__, c) => (
                <div key={c} className="space-y-1.5 p-3 odd:border-r">
                  <Skeleton className="h-3 w-14" />
                  <Skeleton className="h-3.5 w-full max-w-20" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="hidden divide-y lg:block">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-5 py-4">
            <div className="w-[40%] min-w-0 space-y-2">
              <Skeleton className={["h-3.5 w-36", "h-3.5 w-44", "h-3.5 w-32"][i % 3]} />
              <Skeleton className={["h-3 w-48", "h-3 w-40", "h-3 w-56"][i % 3] + " max-w-full"} />
            </div>
            <div className="flex min-w-0 flex-1 gap-6">
              {Array.from({ length: columns }).map((_, c) => (
                <Skeleton key={c} className="h-3.5 w-28" />
              ))}
            </div>
            {test ? <Skeleton className="h-8 w-32 rounded-lg" /> : null}
            <Skeleton className="size-8 shrink-0 rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}
