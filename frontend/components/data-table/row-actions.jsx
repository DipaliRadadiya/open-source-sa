import { Loader2 } from "lucide-react";
import Link from "@/components/ui/app-link";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DENIED, ReasonTooltip } from "@/components/ui/reason-tooltip";
import { cn } from "@/lib/utils";

// Row actions, as on Central: every action in a table row or list card on a light filled tile, so
// each reads as its own button. Icon only (named in its tooltip) where the icon says it: edit,
// download, restore, install, unban, view, compare, open. Icon + word where no icon does (Set as
// default, Test, Restart, Clear, Retry): ROW_TEXT. Delete / Remove on a soft red tile, last. More
// than three actions: the rest in the ⋯ menu (on ROW_ICON), at the far right. Order: text, icons,
// red, ⋯.
export const ROW_ICON =
  "size-8 rounded-[2px] bg-muted/70 text-muted-foreground shadow-none hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:bg-muted/70 dark:hover:bg-muted";
export const ROW_ICON_DANGER =
  "bg-destructive/10 text-destructive/90 hover:bg-destructive/20 hover:text-destructive dark:bg-destructive/10 dark:hover:bg-destructive/20";
export const ROW_TEXT =
  "h-8 gap-1.5 rounded-[2px] bg-muted/70 px-2.5 text-[13px] leading-none font-medium text-foreground/85 shadow-none hover:bg-muted hover:text-foreground dark:bg-muted/70 dark:hover:bg-muted [&_svg]:size-3.5";
export const ROW_TEXT_DANGER =
  "bg-destructive/10 text-destructive/90 hover:bg-destructive/20 hover:text-destructive dark:bg-destructive/10 dark:hover:bg-destructive/20";

// One icon action: named for screen readers, its tooltip on hover. `href` makes it a link.
// `reason`: why it's off (shown on hover or tap); DENIED hides it. `busy`: a spinner in its place.
export function RowAction({ icon: Icon, label, href, prefetch = false, danger = false, disabled = false, reason = null, busy = false, onClick, className, target, rel }) {
  if (reason === DENIED) return null;
  const look = cn(ROW_ICON, danger && ROW_ICON_DANGER, className);
  const glyph = busy ? <Loader2 className="animate-spin" aria-hidden /> : <Icon aria-hidden />;
  const off = disabled || Boolean(reason);
  const button = href && !off ? (
    <Button asChild variant="ghost" size="icon" className={look}>
      <Link href={href} prefetch={prefetch} aria-label={label} target={target} rel={rel}>
        {glyph}
      </Link>
    </Button>
  ) : (
    <Button type="button" variant="ghost" size="icon" disabled={off || busy} aria-label={label} aria-busy={busy || undefined} className={look} onClick={onClick}>
      {glyph}
    </Button>
  );
  if (reason) return <ReasonTooltip reason={reason}>{button}</ReasonTooltip>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

// An icon + word action on the same tile (Set as default, Test, Restart, Retry).
export function RowText({ icon: Icon = null, children, danger = false, disabled = false, reason = null, busy = false, onClick, className, ...props }) {
  if (reason === DENIED) return null;
  const button = (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled || Boolean(reason) || busy}
      aria-busy={busy || undefined}
      className={cn(ROW_TEXT, danger && ROW_TEXT_DANGER, className)}
      onClick={onClick}
      {...props}
    >
      {busy ? <Loader2 className="animate-spin" aria-hidden /> : Icon ? <Icon aria-hidden /> : null}
      {children}
    </Button>
  );
  return reason ? <ReasonTooltip reason={reason}>{button}</ReasonTooltip> : button;
}
