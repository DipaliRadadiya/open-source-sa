import { Plus, Search } from "lucide-react";
import { cn } from "@/lib/utils";

// Central's size (Krishna, 17 Dec: the 80px box with a + or search badge read too big and busy).
const SIZES = {
  default: { box: "size-14", icon: "size-6", bracket: "size-2", badge: "-top-1.5 -right-1.5 size-5", glyph: "size-3" },
  compact: { box: "size-11", icon: "size-5", bracket: "size-1.5", badge: "-top-1 -right-1 size-4", glyph: "size-2.5" },
};

export function EmptyArt({ icon: Icon, badge = null, compact = false }) {
  const size = SIZES[compact ? "compact" : "default"];
  return (
    <div
      aria-hidden
      className={cn("relative flex shrink-0 items-center justify-center rounded-[2px] border bg-muted/30", size.box)}
    >
      <span className={cn("absolute -top-px -left-px border-t-2 border-l-2 border-primary", size.bracket)} />
      <span className={cn("absolute -right-px -bottom-px border-r-2 border-b-2 border-primary", size.bracket)} />
      <Icon className={cn("text-[var(--primary-700,var(--primary))] dark:text-primary", size.icon)} strokeWidth={1.25} />
      {badge === "add" || badge === "search" ? (
        <span
          className={cn(
            "absolute flex items-center justify-center rounded-[2px] border",
            badge === "add"
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card text-[var(--primary-700,var(--primary))] dark:text-primary",
            size.badge,
          )}
        >
          {badge === "add" ? (
            <Plus className={size.glyph} strokeWidth={3} />
          ) : (
            <Search className={size.glyph} strokeWidth={2.5} />
          )}
        </span>
      ) : null}
    </div>
  );
}
