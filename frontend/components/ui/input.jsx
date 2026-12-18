import { ReasonTooltip, readOnlyReason, useDisabledReason } from "@/components/ui/reason-tooltip";
import { cn } from "@/lib/utils";

function Input({
  className,
  type,
  disabled = false,
  disabledReason,
  ...props
}) {
  const inheritedReason = useDisabledReason();
  // iOS Safari zooms in on focused inputs with fonts smaller than 16px.
  const control = (
    <input
      type={type}
      data-slot="input"
      disabled={disabled}
      className={cn(
        "h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 py-1 text-sm transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 ios:text-base dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  );

  if (disabled && inheritedReason?.handled && !disabledReason) return control;

  return (
    <ReasonTooltip
      className="inline-flex w-full"
      reason={
        disabled
          ? readOnlyReason(disabledReason ?? inheritedReason?.reason)
          : null
      }
    >
      {control}
    </ReasonTooltip>
  );
}

export { Input }
