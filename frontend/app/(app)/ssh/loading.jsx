import { Skeleton } from "@/components/ui/skeleton";
import { SkHeader } from "@/components/ui/skeleton-kit";
import { ListCard } from "@/components/data-table/list-card";

const ROWS = 3;

// The keys list: user picker + Add a key, then key · fingerprint · user chips · added · ⋯.
const TOOLBAR = (
  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
    <Skeleton className="h-9 w-full sm:w-56" />
    <Skeleton className="h-9 w-full sm:w-32" />
  </div>
);

function KeyName() {
  return (
    <div className="flex items-center gap-2">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-5 w-16 rounded-md" />
    </div>
  );
}

function Chips() {
  return (
    <div className="flex items-center gap-1">
      <Skeleton className="h-5 w-10 rounded-md" />
      <Skeleton className="h-5 w-14 rounded-md" />
    </div>
  );
}

function TableRows() {
  const grid = "grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)_2rem] items-center gap-4 px-4";
  return (
    <div>
      <div className={`${grid} h-11 border-b`}>
        <Skeleton className="h-3.5 w-10" />
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-3.5 w-12" />
        <Skeleton className="h-3.5 w-12" />
        <span />
      </div>
      {Array.from({ length: ROWS }).map((_, i) => (
        <div key={i} className={`${grid} border-b py-5 last:border-b-0`}>
          <KeyName />
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="size-4 rounded" />
          </div>
          <Chips />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="size-5 justify-self-end rounded-md" />
        </div>
      ))}
    </div>
  );
}

function CardRows() {
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {Array.from({ length: ROWS }).map((_, i) => (
        <li key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2">
              <KeyName />
              <Skeleton className="h-3.5 w-32" />
            </div>
            <Skeleton className="size-5 rounded-md" />
          </div>
          <div className="grid gap-2 border-t pt-3">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-10" />
              <Chips />
            </div>
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-12" />
              <Skeleton className="h-4 w-20" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true">
      <SkHeader />
      <ListCard from="c900" toolbar={TOOLBAR}>
        <div className="@min-[900px]/page:hidden">
          <CardRows />
        </div>
        <div className="hidden @min-[900px]/page:block">
          <TableRows />
        </div>
      </ListCard>
    </div>
  );
}
