import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { PointList, isPointText } from "@/components/ui/point-list";
import { ReasonTooltip } from "@/components/ui/reason-tooltip";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const TONE_CHIP = {
  destructive: "bg-destructive/10 text-destructive",
  warning: "bg-warning/15 text-warning",
  default: "bg-primary/10 text-primary",
};

export function ConfirmDialog({
  open,
  onOpenChange,
  icon: Icon,
  tone = "default",
  title,
  description,
  children,
  cancelLabel,
  confirmLabel,
  confirmVariant,
  confirmDisabled = false,
  // Why the confirm button is disabled, shown on hover or tap.
  confirmReason = null,
  pending = false,
  onConfirm,
  error = null,
  className,
  onCloseAutoFocus,
}) {
  const tc = useTranslations("common");
  cancelLabel ??= tc("cancel");
  confirmLabel ??= tc("confirm");
  function handleOpenChange(next) {
    if (!next && pending) return;
    onOpenChange?.(next);
  }

  const openedAt = useRef(0);
  useEffect(() => {
    if (open) openedAt.current = Date.now();
  }, [open]);

  // A list of points (what happens, what's at risk) is the body of the popup, not a subtitle.
  const points = isPointText(description);
  const hasBody = points || Boolean(children) || Boolean(error);

  // Same frame as FormModal: icon tile beside title and description in a bordered header, then the
  // body, then the buttons on a muted bar. One look for every popup in the panel.
  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent
        className={cn(
          "flex flex-col gap-0 overflow-hidden p-0 data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-md",
          className,
        )}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <AlertDialogHeader className="block shrink-0 place-items-stretch border-b px-6 py-4 text-left">
          <div className={cn("flex min-w-0 gap-3", points || !description ? "items-center" : "items-start")}>
            {Icon ? (
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-lg",
                  TONE_CHIP[tone] ?? TONE_CHIP.default,
                )}
              >
                <Icon className="size-5" />
              </span>
            ) : null}
            <div className="min-w-0 space-y-1">
              <AlertDialogTitle className="leading-snug break-words">{title}</AlertDialogTitle>
              {!points && description ? (
                <AlertDialogDescription className="text-pretty break-words">{description}</AlertDialogDescription>
              ) : null}
            </div>
          </div>
        </AlertDialogHeader>

        {hasBody ? (
          <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            {points ? (
              <AlertDialogDescription asChild className="text-pretty">
                <PointList text={description} />
              </AlertDialogDescription>
            ) : null}
            {children}
            {error ? (
              <div
                role="alert"
                className="flex min-w-0 items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{error}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        <AlertDialogFooter className={cn("m-0 shrink-0 px-6 py-4", !hasBody && "border-t-0")}>
          <AlertDialogCancel disabled={pending}>{cancelLabel}</AlertDialogCancel>
          <ReasonTooltip reason={pending ? null : confirmReason}>
            <Button
              variant={confirmVariant ?? (tone === "destructive" ? "destructive" : "default")}
              disabled={pending || confirmDisabled || Boolean(confirmReason)}
              onClick={() => {
                if (Date.now() - openedAt.current < 400) return;
                onConfirm?.();
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" />}
              {confirmLabel}
            </Button>
          </ReasonTooltip>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
