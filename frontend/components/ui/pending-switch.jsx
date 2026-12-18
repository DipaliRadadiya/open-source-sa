import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";

// The spinner sits on the switch while it saves, so the switch takes only its own width and lines up
// with the rows around it. `aside` (e.g. a locked marker) takes room only when there is one.
export function PendingSwitch({ pending = false, disabled = false, aside = null, className, onCheckedChange, readOnly = false, ...props }) {
  if (readOnly) return <Switch {...props} readOnly />;

  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className="relative inline-flex">
        <Switch
          {...props}
          disabled={disabled}
          aria-busy={pending}
          aria-disabled={pending}
          className={cn(pending && "cursor-progress opacity-50")}
          onCheckedChange={pending ? undefined : onCheckedChange}
        />
        {pending ? (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Loader2 className="size-3.5 animate-spin text-foreground" aria-hidden />
          </span>
        ) : null}
      </span>
      {aside}
    </span>
  );
}
