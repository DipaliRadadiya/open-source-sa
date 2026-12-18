import { Children } from "react";
import { cn } from "@/lib/utils";
import { PointList, isPointText } from "@/components/ui/point-list";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

const FOCUSABLE =
  "input:not([type=hidden]), textarea, select, button, a[href], [tabindex]:not([tabindex='-1'])";

const ICON_TONES = {
  primary: "bg-primary/10 text-primary",
  success: "bg-success/10 text-success",
  destructive: "bg-destructive/10 text-destructive",
  warning: "bg-warning/15 text-warning",
  muted: "bg-muted text-muted-foreground",
};

export function FormModal({
  open,
  onOpenChange,
  icon: Icon,
  iconTone = "primary",
  iconClassName,
  title,
  description,
  children,
  footer,
  asForm = false,
  onSubmit,
  className,
  initialFocus,
  onCloseAutoFocus,
}) {
  // A list of points belongs in the body, under the heading, not beside the icon.
  const points = isPointText(description);
  const hasBody = points || Children.toArray(children).length > 0;

  const inner = (
    <>
      <DialogHeader className="shrink-0 space-y-0 border-b py-4 pe-10 ps-6 text-left">
        {/* Icon at the top beside a description that wraps; centred on a title alone. */}
        <div className={cn("flex gap-3", points || !description ? "items-center" : "items-start")}>
          {Icon ? (
            <span
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-lg",
                ICON_TONES[iconTone] ?? ICON_TONES.primary,
              )}
            >
              <Icon className={cn("size-5", iconClassName)} />
            </span>
          ) : null}
          <div className="min-w-0 space-y-1">
            <DialogTitle className="break-words">{title}</DialogTitle>
            {points ? null : <DialogDescription className="break-words">{description}</DialogDescription>}
          </div>
        </div>
      </DialogHeader>

      {hasBody ? (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {points ? (
            <DialogDescription asChild>
              <PointList text={description} />
            </DialogDescription>
          ) : null}
          {children}
        </div>
      ) : null}

      {footer ? (
        <div className={cn("flex shrink-0 flex-wrap items-center justify-end gap-2 bg-muted/50 px-6 py-4", hasBody && "border-t")}>
          {footer}
        </div>
      ) : null}
    </>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg",
          className,
        )}
        onCloseAutoFocus={onCloseAutoFocus}
        // Don't focus a label's ? hint, Radix would open it.
        onOpenAutoFocus={(event) => {
          const chosen = initialFocus ? event.currentTarget.querySelector(initialFocus) : null;
          if (chosen) {
            event.preventDefault();
            chosen.focus();
            return;
          }
          const field = [...event.currentTarget.querySelectorAll(FOCUSABLE)].find(
            (element) =>
              element.getAttribute("data-slot") !== "info-hint" &&
              element.getAttribute("data-slot") !== "dialog-close" &&
              element.getAttribute("aria-hidden") !== "true" &&
              element.getAttribute("tabindex") !== "-1" &&
              !element.disabled &&
              !element.readOnly &&
              element.getClientRects().length > 0,
          );
          if (field) {
            event.preventDefault();
            field.focus();
          }
        }}
      >
        {asForm ? (
          <form noValidate onSubmit={onSubmit} className="contents">
            {inner}
          </form>
        ) : (
          inner
        )}
      </DialogContent>
    </Dialog>
  );
}
