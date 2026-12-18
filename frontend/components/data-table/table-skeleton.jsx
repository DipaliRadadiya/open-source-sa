import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const BAR_WIDTHS = ["w-32", "w-24", "w-16", "w-28", "w-20"];

// `cards`: the real list turns into cards on screens below 1024px, so the placeholder does too.
export function TableSkeleton({
  rows = 6,
  columns = 5,
  withAvatar = false,
  toolbar = null,
  cards = false,
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-e1">
      {/* Toolbars wrap on a phone instead of running past the card's edge. */}
      {toolbar ? (
        <div className="overflow-hidden border-b p-3 [&_*]:max-w-full [&_.flex]:flex-wrap">
          {toolbar}
        </div>
      ) : null}
      {cards ? (
        <div className="space-y-3 p-3 lg:hidden">
          {Array.from({ length: Math.min(rows, 3) }).map((_, r) => (
            <div key={r} className="overflow-hidden rounded-xl border">
              <div className="flex items-start gap-3 p-4">
                {withAvatar ? (
                  <Skeleton className="size-8 shrink-0 rounded-lg" />
                ) : null}
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-full max-w-40" />
                  <Skeleton className="h-3 w-full max-w-56" />
                </div>
                <Skeleton className="size-5 shrink-0 rounded-md" />
              </div>
              <div className="grid grid-cols-2 border-t">
                {Array.from({ length: 4 }).map((__, c) => (
                  <div
                    key={c}
                    className="space-y-1.5 border-b p-3 odd:border-r [&:nth-last-child(-n+2)]:border-b-0"
                  >
                    <Skeleton className="h-3 w-14" />
                    <Skeleton className="h-3.5 w-20" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <div className={cards ? "hidden lg:block" : undefined}>
        <div className="flex h-11 items-center gap-4 border-b px-4">
          {Array.from({ length: columns }).map((_, i) => (
            <div
              key={i}
              className={i === columns - 1 ? "w-8 shrink-0" : "min-w-0 flex-1"}
            >
              {i !== columns - 1 ? <Skeleton className="h-3.5 w-16" /> : null}
            </div>
          ))}
        </div>

        {Array.from({ length: rows }).map((_, r) => (
          <div
            key={r}
            className="flex items-center gap-4 border-b px-4 py-3 last:border-b-0"
          >
            {Array.from({ length: columns }).map((_, c) => {
              if (c === columns - 1) {
                return (
                  <div key={c} className="w-8 shrink-0">
                    <Skeleton className="size-5 rounded-md" />
                  </div>
                );
              }
              if (c === 0 && withAvatar) {
                return (
                  <div
                    key={c}
                    className="flex min-w-0 flex-1 items-center gap-2.5"
                  >
                    <Skeleton className="size-7 shrink-0 rounded-full" />
                    <Skeleton className="h-4 w-28" />
                  </div>
                );
              }
              return (
                <div key={c} className="min-w-0 flex-1">
                  <Skeleton
                    className={cn("h-4", BAR_WIDTHS[c % BAR_WIDTHS.length])}
                  />
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
