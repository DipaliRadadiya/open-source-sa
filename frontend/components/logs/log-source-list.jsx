import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Lock, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatBytes } from "@/lib/format/bytes";
import { isRecentlyActive, parseModified } from "@/lib/logs/recent";
import { GROUP_META, FALLBACK_GROUP } from "@/lib/logs/groups";
import { ReasonTooltip } from "@/components/ui/reason-tooltip";
import { LOG_GROUPS } from "@/lib/schemas/log";

function groupSources(sources) {
  const order = [...LOG_GROUPS, ...new Set(sources.map((s) => s.group))];
  return [...new Set(order)]
    .map((group) => ({ group, items: sources.filter((s) => s.group === group) }))
    .filter((g) => g.items.length > 0);
}

// A filter over the list once it is long (Krishna, 17 Dec; Central shows one from 8 logs).
const FILTER_FROM = 8;

export function LogSourceList({ sources, selected, onSelect, now }) {
  const t = useTranslations("logs");
  const tc = useTranslations("common");
  const format = useFormatter();
  const groups = groupSources(sources);
  const [term, setTerm] = useState("");
  const needle = term.trim().toLowerCase();
  const shownGroups = needle
    ? groups
        .map(({ group, items }) => {
          const groupName = (t.has(`groups.${group}`) ? t(`groups.${group}`) : group).toLowerCase();
          return {
            group,
            items: groupName.includes(needle)
              ? items
              : items.filter((source) => `${source.label} ${source.key}`.toLowerCase().includes(needle)),
          };
        })
        .filter((entry) => entry.items.length > 0)
    : groups;
  const lockedCount = sources.filter((s) => !s.readable).length;

  return (
    <>
      <div className="lg:hidden">
        <Select value={selected ?? undefined} onValueChange={onSelect}>
          <SelectTrigger
            aria-label={t("sourcesLabel")}
            className="w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {groups.map(({ group, items }) => (
              <SelectGroup key={group}>
                <SelectLabel className="text-[12px] font-semibold text-foreground/75">
                  {t.has(`groups.${group}`) ? t(`groups.${group}`) : group}
                </SelectLabel>
                {items.map((source) => (
                  <ReasonTooltip
                    key={source.key}
                    reason={source.readable ? null : t("sourceNotReadable")}
                    className="flex"
                  >
                    <SelectItem value={source.key} disabled={!source.readable}>
                      <span className="flex items-center gap-2">
                        {source.label}
                        {!source.readable ? (
                          <>
                            <Lock className="size-3.5" aria-hidden="true" />
                            <span className="text-xs">{t("locked.title")}</span>
                          </>
                        ) : null}
                      </span>
                    </SelectItem>
                  </ReasonTooltip>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </div>

      <nav
        aria-label={t("sourcesLabel")}
        className="hidden h-full flex-col rounded-xl border bg-card shadow-sm lg:flex"
      >
        {sources.length >= FILTER_FROM ? (
          <div className="relative border-b p-2">
            <Search className="pointer-events-none absolute top-1/2 left-4.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              value={term}
              maxLength={80}
              onChange={(event) => setTerm(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setTerm("");
              }}
              placeholder={t("filterSources")}
              aria-label={t("filterSources")}
              spellCheck={false}
              className="h-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
            />
            {term ? (
              <button
                type="button"
                onClick={() => setTerm("")}
                aria-label={tc("clearSearch")}
                className="absolute top-1/2 right-3.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="min-h-0 flex-1 divide-y divide-border/50 overflow-y-auto p-3">
        {needle && shownGroups.length === 0 ? (
          <p role="status" className="px-2 py-6 text-center text-sm text-muted-foreground">
            {t("noSourceMatch", { term: term.trim() })}
          </p>
        ) : null}
        {shownGroups.map(({ group, items }) => {
          const meta = GROUP_META[group] ?? FALLBACK_GROUP;
          const Icon = meta.icon;
          return (
            <section key={group} className="space-y-1 py-3 first:pt-0 last:pb-0">
              <h3 className="flex items-center gap-2 px-2.5 text-[12px] font-semibold text-foreground/75">
                <Icon className="size-3 shrink-0" />
                {t.has(`groups.${group}`) ? t(`groups.${group}`) : group}
              </h3>
              <ul>
                {items.map((source) => (
                  <li key={source.key}>
                    <SourceButton
                      source={source}
                      selected={source.key === selected}
                      onSelect={onSelect}
                      size={formatBytes(source.size, format)}
                      modified={parseModified(source.modified)}
                      active={isRecentlyActive(source.modified, now)}
                      now={now}
                      format={format}
                      t={t}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t px-4 py-2.5 text-xs text-muted-foreground">
          <span>
            {lockedCount > 0
              ? t("railSummaryLocked", { total: sources.length, locked: lockedCount })
              : t("railSummary", { total: sources.length })}
          </span>
          {/* The dot is only explained when one is on screen. */}
          {sources.some((source) => source.readable && isRecentlyActive(source.modified, now)) ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden="true" />
              {t("activeLegend")}
            </span>
          ) : null}
        </div>
      </nav>
    </>
  );
}

function SourceButton({ source, selected, onSelect, size, modified, active, now, format, t }) {
  const writtenAt = modified
    ? active
      ? t("lastWrittenActive", { ago: format.relativeTime(modified, now) })
      : t("lastWritten", { time: format.dateTime(modified, { dateStyle: "medium", timeStyle: "short" }) })
    : null;

  const button = (
    <button
      type="button"
      disabled={!source.readable}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(source.key)}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        source.readable
          ? "font-medium text-foreground hover:bg-muted"
          : "cursor-not-allowed text-muted-foreground",
        selected &&
          "bg-primary/10 font-medium text-[color-mix(in_oklch,var(--primary)_80%,var(--foreground))] shadow-[inset_2px_0_0_0_var(--color-primary)] hover:bg-primary/15 dark:text-primary",
      )}
    >
      {active ? (
        <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-75 motion-reduce:hidden" />
          <span className="relative inline-flex size-1.5 rounded-full bg-success" />
        </span>
      ) : null}
      <span className="min-w-0 flex-1 break-words">{source.label}</span>
      {size ? (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{size}</span>
      ) : null}
      <span className="flex size-3.5 shrink-0 items-center justify-center">
        {!source.readable ? <Lock className="size-3.5 text-muted-foreground/70" /> : null}
      </span>
    </button>
  );

  if (source.readable) {
    if (!writtenAt) return button;
    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>{writtenAt}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {button}
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        sideOffset={6}
        align="start"
        collisionPadding={12}
        className="max-w-56 flex-col items-start gap-0.5 py-2"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Lock className="size-3.5" />
          {t("lockedShort")}
        </span>
        <span className="text-xs leading-relaxed opacity-90">{t("locked.body")}</span>
      </TooltipContent>
    </Tooltip>
  );
}
