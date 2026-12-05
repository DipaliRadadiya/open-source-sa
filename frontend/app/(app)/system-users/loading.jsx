import { Skeleton } from "@/components/ui/skeleton";
import { SkHeader } from "@/components/ui/skeleton-kit";
import { ListCard } from "@/components/data-table/list-card";

const ROWS = 6;

// Search + refresh + Add user, then: ☐ · name/home · password · shell · sudo · SSH · keys · applications · ⋯.
const TOOLBAR = (
  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
    <Skeleton className="h-9 w-full sm:w-64" />
    <div className="flex gap-2">
      <Skeleton className="size-9 shrink-0" />
      <Skeleton className="h-9 w-28" />
    </div>
  </div>
);

function Switch() {
  return <Skeleton className="h-5 w-9 rounded-full" />;
}

function Name() {
  return (
    <div className="space-y-1.5">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-3 w-32" />
    </div>
  );
}

function TableRows() {
  const grid =
    "grid grid-cols-[1rem_minmax(0,1.6fr)_minmax(0,1.1fr)_minmax(0,1.3fr)_3rem_3rem_minmax(0,0.6fr)_minmax(0,1fr)_2rem] items-center gap-4 px-4";
  return (
    <div>
      <div className={`${grid} h-11 border-b`}>
        <Skeleton className="size-4 rounded" />
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-3.5 w-12" />
        <Skeleton className="h-3.5 w-9" />
        <Skeleton className="h-3.5 w-8" />
        <Skeleton className="h-3.5 w-10" />
        <Skeleton className="h-3.5 w-24" />
        <span />
      </div>
      {Array.from({ length: ROWS }).map((_, i) => (
        <div key={i} className={`${grid} border-b py-4 last:border-b-0`}>
          <Skeleton className="size-4 rounded" />
          <Name />
          <Skeleton className="h-8 w-28 rounded-md" />
          <Skeleton className="h-8 w-40 max-w-full rounded-md" />
          <Switch />
          <Switch />
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="size-5 justify-self-end rounded-md" />
        </div>
      ))}
    </div>
  );
}

function CardRows() {
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {Array.from({ length: 3 }).map((_, i) => (
        <li key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <Skeleton className="mt-0.5 size-4 rounded" />
            <div className="min-w-0 flex-1">
              <Name />
            </div>
            <Skeleton className="size-5 rounded-md" />
          </div>
          <div className="grid gap-3 border-t pt-3">
            {["sudo", "ssh"].map((row) => (
              <div key={row} className="flex items-center justify-between">
                <Skeleton className="h-3 w-10" />
                <Switch />
              </div>
            ))}
            {["w-12", "w-24", "w-16"].map((width, row) => (
              <div key={row} className="flex items-center justify-between">
                <Skeleton className="h-3 w-16" />
                <Skeleton className={`h-4 ${width}`} />
              </div>
            ))}
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="h-3 w-12" />
              <Skeleton className="h-9 w-48 max-w-full rounded-md" />
            </div>
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-8 w-40 max-w-full rounded-md" />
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
