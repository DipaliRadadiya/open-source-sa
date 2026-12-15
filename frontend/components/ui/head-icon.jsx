import { cn } from "@/lib/utils";

// Soft gradient of the tone with a thin ring, rounded like the cards (Central's tile, 15 Dec).
export const ICON_TILE = "rounded-xl bg-gradient-to-br ring-1 ring-inset";
export const ICON_TILE_TONES = {
  info: "from-primary/20 to-primary/[0.06] ring-primary/20 text-[var(--primary-700,var(--primary))] dark:text-primary",
  success: "from-success/20 to-success/[0.06] ring-success/20 text-success",
  warning: "from-warning/25 to-warning/[0.08] ring-warning/25 text-warning",
  destructive: "from-destructive/20 to-destructive/[0.06] ring-destructive/20 text-destructive",
  neutral: "from-muted to-muted/40 ring-border text-muted-foreground",
};

export const HEAD_ICON_TONES = {
  default: ICON_TILE_TONES.info,
  destructive: ICON_TILE_TONES.destructive,
};

export function HeadIcon({ icon: Icon, tone = "default", className }) {
  if (!Icon) return null;
  return (
    <span
      data-slot="head-icon"
      aria-hidden
      className={cn("flex size-9 shrink-0 items-center justify-center", ICON_TILE, HEAD_ICON_TONES[tone] ?? HEAD_ICON_TONES.default, className)}
    >
      <Icon className="size-[18px]" />
    </span>
  );
}
