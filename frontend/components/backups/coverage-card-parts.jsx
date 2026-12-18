import Link from "@/components/ui/app-link";
import { Children } from "react";
import { ROW_ICON } from "@/components/data-table/row-actions";
import { useTranslations } from "next-intl";
import { History, MoreHorizontal, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HoverHint } from "@/components/ui/hover-hint";
import { CardFactCell, CardFactFrame, CardListItem } from "@/components/data-table/card-list";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function CoverageCard({ title, subtitle, badge, children, actions }) {
  // The buttons on the right of the name and domain (under them when they don't fit), the facts to
  // the card's edge (Krishna, 17 Dec: no separate bar of buttons under the facts).
  return (
    <CardListItem className="gap-0 overflow-hidden p-0">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pt-4 pb-3">
        <div className="min-w-0 flex-1 basis-48 space-y-1">
          {title}
          {subtitle ? <p className="text-xs break-all text-muted-foreground">{subtitle}</p> : null}
          {badge ? <div className="pt-1">{badge}</div> : null}
        </div>
        {actions ? <div className="ms-auto flex shrink-0 items-center justify-end gap-1">{actions}</div> : null}
      </div>
      {/* Same edge-to-edge fact cells as the other list cards. */}
      <CardFactFrame count={Children.toArray(children).length} className="mx-0 mb-0">
        {children}
      </CardFactFrame>
    </CardListItem>
  );
}

export function CoverageFact({ label, className, children }) {
  return (
    <CardFactCell label={label} className={className}>
      {children}
    </CardFactCell>
  );
}

export function CoverageCardActions({ run, historyHref, settingsHref }) {
  const t = useTranslations("backups.coverage");
  return (
    <>
      {run}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={ROW_ICON} aria-label={t("moreActions")}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={historyHref} prefetch={false}>
              <History className="size-4" />
              {t("viewBackups")}
            </Link>
          </DropdownMenuItem>
          {settingsHref ? (
            <DropdownMenuItem asChild>
              <Link href={settingsHref} prefetch={false}>
                <Settings2 className="size-4" />
                {t("manage")}
              </Link>
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export function NotSetUpList({ title, description, children }) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="border-b bg-muted/30 px-4 py-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <ul className="divide-y">{children}</ul>
    </section>
  );
}

export function NotSetUpRow({ name, href, subtitle, action }) {
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <HoverHint content={name}>
          {href ? (
            <Link href={href} prefetch={false} className="block truncate text-sm font-medium underline-offset-4 hover:underline">
              {name}
            </Link>
          ) : (
            <p className="truncate text-sm font-medium">{name}</p>
          )}
        </HoverHint>
        {subtitle ? <p className="text-xs break-all text-muted-foreground">{subtitle}</p> : null}
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}

