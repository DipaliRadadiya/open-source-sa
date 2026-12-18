"use client";

import Link from "@/components/ui/app-link";
import { useFormatter, useTranslations } from "next-intl";
import { AppWindow, ChevronRight, Layers } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LifecycleBadge } from "@/components/runtime/lifecycle-badge";
import { CARD_LIST, SUBGRID } from "@/lib/runtime/version-rows";

export function VersionsCard({ namespace, columns, gridClass, action, footnote, children }) {
  const t = useTranslations(namespace);
  const described = t.has("table.description");

  return (
    <Card className="@container/versions gap-0 overflow-hidden pb-0">
      <CardHeader className={cn("pb-4", !described && "items-center")}>
        <CardTitle icon={Layers} as="h2">{t("table.title")}</CardTitle>
        {described ? (
          <CardDescription className="@max-sm/card-header:col-span-full">{t("table.description")}</CardDescription>
        ) : null}
        {action ? (
          <CardAction className={cn(!described && "row-span-1", "@max-sm/card-header:col-start-1 @max-sm/card-header:row-span-1 @max-sm/card-header:row-start-3 @max-sm/card-header:mt-3 @max-sm/card-header:justify-self-start")}>
            {action}
          </CardAction>
        ) : null}
      </CardHeader>

      <div className={cn("@3xl/versions:grid @3xl/versions:gap-x-4", gridClass)}>
        <div
          aria-hidden
          data-slot="table-head"
          className={cn(
            "hidden h-11 items-center border-b bg-muted/40 px-4 text-muted-foreground",
            SUBGRID,
          )}
        >
          {columns.map((column, index) => (
            <span key={column} className={index === columns.length - 1 ? "text-right" : undefined}>
              {column}
            </span>
          ))}
        </div>

        <ul aria-label={t("versions.pickerLabel")} className={cn("divide-y", CARD_LIST, SUBGRID)}>
          {children}
        </ul>
      </div>

      {footnote ? (
        <p className="border-t bg-muted/20 px-4 py-3 text-xs text-muted-foreground">{footnote}</p>
      ) : null}
    </Card>
  );
}

export function VersionCell({ label, className, children }) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm",
        // Below the table width each cell is a card row: label on the left, value on the right.
        "@max-3xl/versions:order-last @max-3xl/versions:grow @max-3xl/versions:basis-full @max-3xl/versions:flex-nowrap @max-3xl/versions:justify-between @max-3xl/versions:gap-3 @max-3xl/versions:border-t @max-3xl/versions:px-4 @max-3xl/versions:py-2.5",
        className,
      )}
    >
      <span className="w-24 shrink-0 text-xs text-muted-foreground @max-3xl/versions:w-auto @max-3xl/versions:text-sm @max-3xl/versions:font-medium @3xl/versions:sr-only">
        {label}
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 @max-3xl/versions:justify-end @max-3xl/versions:text-right">{children}</span>
    </div>
  );
}

function readableDate(value, format) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return format.dateTime(date, { dateStyle: "medium", timeZone: "UTC" });
}

export function SupportCell({ version, namespace, lifecycleAvailable, label, quiet = [] }) {
  const t = useTranslations(namespace);
  const format = useFormatter();
  const lifecycle = version.lifecycle;
  const showDate =
    lifecycleAvailable && lifecycle?.eol_date && !quiet.includes(lifecycle?.status);

  return (
    <VersionCell label={label}>
      <span className="flex min-w-0 flex-col items-start gap-1">
        {lifecycleAvailable && lifecycle?.status ? (
          <LifecycleBadge
            lifecycle={lifecycle}
            namespace={namespace}
            available={lifecycleAvailable}
            className="h-auto max-w-full justify-start text-left whitespace-normal hyphens-auto [overflow-wrap:anywhere]"
          />
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
        {showDate ? (
          <span className="text-xs text-muted-foreground">
            {lifecycle.status === "eol"
              ? t("lifecycle.endedOn", { date: readableDate(lifecycle.eol_date, format) })
              : t("lifecycle.endsOn", { date: readableDate(lifecycle.eol_date, format) })}
          </span>
        ) : null}
      </span>
    </VersionCell>
  );
}

export function UsedByCell({ version, namespace, label }) {
  const t = useTranslations(namespace);
  const usedBy = version.in_use_by ?? 0;
  const sites = version.sites ?? [];

  return (
    <VersionCell label={label}>
      {usedBy === 0 ? (
        <span className="text-muted-foreground">{t("table.usedByNone")}</span>
      ) : sites.length === 0 ? (
        <span>{t("table.usedByCount", { count: usedBy })}</span>
      ) : (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="relative z-10 rounded-sm text-left underline decoration-muted-foreground/50 decoration-dotted underline-offset-4 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("table.usedByCount", { count: usedBy })}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 gap-0 p-0">
            <p className="border-b px-3 py-2.5 text-sm font-medium">
              {t("table.usedByTitle", { version: version.version })}
            </p>
            <ul className="max-h-72 divide-y overflow-y-auto">
              {sites.map((site) => (
                <li key={site}>
                  <Link
                    href={`/applications?search=${encodeURIComponent(site)}`}
                    prefetch={false}
                    className="group flex min-w-0 items-center gap-2.5 px-3 py-2 outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
                  >
                    <AppWindow className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{site}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
            {version.sites_truncated && usedBy > sites.length ? (
              <p className="border-t bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                {t("versions.moreCount", { count: usedBy - sites.length })}
              </p>
            ) : null}
          </PopoverContent>
        </Popover>
      )}
    </VersionCell>
  );
}
