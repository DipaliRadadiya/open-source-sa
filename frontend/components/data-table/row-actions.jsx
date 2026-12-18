import { Loader2 } from "lucide-react";
import Link from "@/components/ui/app-link";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DENIED, ReasonTooltip } from "@/components/ui/reason-tooltip";
import { cn } from "@/lib/utils";

// Show up to three actions before the overflow menu, with destructive actions last.
export const ROW_ICON =
  "size-8 rounded-[2px] bg-muted/70 text-muted-foreground shadow-none hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:bg-muted/70 dark:hover:bg-muted";
export const ROW_ICON_DANGER =
  "bg-destructive/10 text-destructive/90 hover:bg-destructive/20 hover:text-destructive dark:bg-destructive/10 dark:hover:bg-destructive/20";
export const ROW_TEXT =
  "h-8 gap-1.5 rounded-[2px] bg-muted/70 px-2.5 text-[13px] leading-none font-medium text-foreground/85 shadow-none hover:bg-muted hover:text-foreground dark:bg-muted/70 dark:hover:bg-muted [&_svg]:size-3.5";
export const ROW_TEXT_DANGER =
  "bg-destructive/10 text-destructive/90 hover:bg-destructive/20 hover:text-destructive dark:bg-destructive/10 dark:hover:bg-destructive/20";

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
