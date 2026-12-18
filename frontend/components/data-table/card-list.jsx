import { cn } from "@/lib/utils";
import { FACT_CELL, FACT_LABEL } from "@/lib/theme/facts";

export function CardList({ className, children }) {
  // grid-cols-1 gives minmax(0, 1fr) so nowrap content can't widen the list.
  return <ul className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2", className)}>{children}</ul>;
}

export function CardListItem({ className, children }) {
  return (
    <li className={cn("flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm", className)}>
      {children}
    </li>
  );
}

export function CardFacts({ className, children }) {
  return (
    <dl className={cn("flex flex-col gap-2 border-t pt-3 text-sm", className)}>{children}</dl>
  );
}

export function CardFact({ label, value, children, className }) {
  return (
    <div className={cn("flex items-start justify-between gap-3", className)}>
      <dt className={cn("shrink-0 pt-px", FACT_LABEL)}>{label}</dt>
      <dd className={cn("min-w-0 flex-1 text-right", !children && "truncate")}>
        {children ?? value}
      </dd>
    </div>
  );
}

const FACT_COLUMNS = {
  2: "@min-[34rem]/facts:grid-cols-2",
  3: "@min-[34rem]/facts:grid-cols-3",
  4: "@min-[34rem]/facts:grid-cols-4",
  5: "@min-[34rem]/facts:grid-cols-5",
  6: "@min-[34rem]/facts:grid-cols-3 @min-[56rem]/facts:grid-cols-6",
};
const FACT_COLUMNS_WIDE = {
  2: "@min-[56rem]/facts:grid-cols-2",
  3: "@min-[56rem]/facts:grid-cols-3",
  4: "@min-[56rem]/facts:grid-cols-4",
  5: "@min-[56rem]/facts:grid-cols-5",
};

export function CardFactCells({ items, className, wide = false }) {
  const shown = items.filter(Boolean);
  if (!shown.length) return null;
  return (
    <CardFactFrame count={shown.length} wide={wide} className={className}>
      {shown.map(({ key, label, children, className: cellClass }) => (
        <CardFactCell key={key} label={label} className={cellClass}>
          {children}
        </CardFactCell>
      ))}
    </CardFactFrame>
  );
}

// The frame offsets p-4 card padding. Use mx-0 mb-0 on unpadded cards.
export function CardFactFrame({ count, wide = false, className, children }) {
  return (
    <div className={cn("@container/facts -mx-4 -mb-4 overflow-hidden border-t", className)}>
      <dl
        className={cn(
          "-mr-px -mb-px grid grid-cols-1 @min-[24rem]/facts:grid-cols-2",
          wide
            ? "[&>*:last-child:nth-child(odd)]:@min-[24rem]/facts:col-span-2 [&>*:last-child:nth-child(odd)]:@min-[56rem]/facts:col-span-1"
            : "[&>*:last-child:nth-child(odd)]:@min-[24rem]/facts:col-span-2 [&>*:last-child:nth-child(odd)]:@min-[34rem]/facts:col-span-1",
          (wide ? FACT_COLUMNS_WIDE : FACT_COLUMNS)[count],
        )}
      >
        {children}
      </dl>
    </div>
  );
}

export function CardFactCell({ label, className, children }) {
  return (
    <div
      className={cn(
        FACT_CELL,
        "flex items-start justify-between gap-3 py-2.5 @min-[24rem]/facts:grid @min-[24rem]/facts:grid-cols-[minmax(0,1fr)] @min-[24rem]/facts:content-start @min-[24rem]/facts:justify-normal @min-[24rem]/facts:gap-1 @min-[24rem]/facts:py-3",
        className,
      )}
    >
      <dt className={cn("max-w-[45%] shrink-0 @min-[24rem]/facts:max-w-none", FACT_LABEL)}>{label}</dt>
      {/* Long names must wrap without pushing into the next cell. */}
      <dd className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] justify-items-end text-right text-sm [overflow-wrap:anywhere] *:max-w-full @min-[24rem]/facts:justify-items-start @min-[24rem]/facts:text-left">{children}</dd>
    </div>
  );
}
