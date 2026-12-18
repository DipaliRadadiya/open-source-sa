import { CircleAlert, CircleCheck, Eye, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { runTotals } from "@/lib/server/sync-selection";
import { cn } from "@/lib/utils";
import { ICON_TILE, ICON_TILE_TONES } from "@/components/ui/head-icon";

export function SyncSummary({ run, loaded, addable = null, running, actions = null }) {
  const t = useTranslations("sync");
  const totals = runTotals(run.totals);
  const preview = run.mode === "preview";

  const stopped = run.finished && run.status === "failed";
  const failed = stopped || totals.failed > 0;

  const tone = running ? "running" : failed ? "failed" : preview ? "preview" : "done";
  const Icon = { running: Loader2, failed: CircleAlert, preview: Eye, done: CircleCheck }[tone];

  return (
    // The panel's icon tile (as on every other card head) and, on a phone, the buttons on their own
    // row under the text instead of full-width bars (Krishna, 17 Dec).
    <div
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-3 rounded-2xl border p-4 shadow-e1",
        failed ? "border-destructive/40 bg-destructive/5" : "border-border/70 bg-card",
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center",
          ICON_TILE,
          ICON_TILE_TONES[failed ? "destructive" : tone === "done" ? "success" : "info"],
        )}
        aria-hidden
      >
        <Icon className={cn("size-[18px]", running && "animate-spin")} />
      </span>

      <div className="min-w-0 flex-1 basis-48 space-y-1 pt-1.5">
        {running ? (
          <>
            <p className="font-medium">
              {preview ? t("summary.scanning") : t("summary.adopting")}
            </p>
            <p className="text-sm text-muted-foreground">
              {preview
                ? // Same count as the finished "Found N to add": a skipped row (the panel itself) is not a find.
                  t("summary.foundSoFar", { count: addable ?? loaded })
                : t("summary.handledSoFar", { count: loaded })}
            </p>
          </>
        ) : stopped ? (
          <>
            <p className="font-medium">
              {preview ? t("summary.stoppedScan") : t("summary.stoppedAdopt")}
            </p>
            <p className="text-sm text-muted-foreground">
              {preview ? t("summary.stoppedScanHint") : t("summary.stoppedAdoptHint")}
            </p>
          </>
        ) : failed ? (
          <>
            <p className="font-medium">{t("summary.failed", { count: totals.failed })}</p>
            <p className="text-sm text-muted-foreground">
              {t("summary.counts", {
                adopted: totals.adopted,
                skipped: totals.skipped,
                failed: totals.failed,
              })}
            </p>
          </>
        ) : preview ? (
          <>
            <p className="font-medium">
              {addable === null ? t("summary.previewTitle", { count: loaded }) : t("summary.previewAddable", { count: addable })}
            </p>
            <p className="text-sm text-muted-foreground">{t("summary.previewNothingChanged")}</p>
          </>
        ) : (
          <>
            <p className="font-medium">{t("summary.adopted", { count: totals.adopted })}</p>
            {totals.skipped ? (
              <p className="text-sm text-muted-foreground">
                {t("summary.skipped", { count: totals.skipped })}
              </p>
            ) : null}
          </>
        )}
      </div>
      {actions}
    </div>
  );
}
