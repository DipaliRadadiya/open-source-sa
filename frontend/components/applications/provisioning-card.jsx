"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleAlert, Clock, Loader2, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { retryProvisioning } from "@/lib/api/applications";
import { apiMessage } from "@/lib/api/error-message";
import { provisionStepLabel } from "@/lib/applications/provision-steps";
import { useRefresh } from "@/hooks/use-refresh";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Card, CardContent } from "@/components/ui/card";
import { StepList } from "@/components/applications/step-list";
import { listOperations } from "@/lib/api/operations";
import { operationsResponseSchema } from "@/lib/schemas/operation";
import { queueText } from "@/lib/operations/queue-line";

const POLL_MS = 4000;

const POLL_LIMIT_MS = 20 * 60 * 1000;

export function ProvisioningCard({ application, canManage = false }) {
  const t = useTranslations("applications.details");
  const { refresh, refreshThen, pending: refreshing } = useRefresh();
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const [stalled, setStalled] = useState(false);
  const timer = useRef(null);

  const working = application.status === "pending" || application.status === "provisioning";
  const failed = application.status === "failed";
  const steps = application.steps ?? [];

  const stepLabel = (step) => provisionStepLabel(step, t);

  // Queued behind other work (one worker): say where it stands, so a long wait doesn't read as stuck.
  const tOps = useTranslations("operations");
  const queued = application.status === "pending";
  const [queueRow, setQueueRow] = useState(null);
  useEffect(() => {
    if (!queued) return undefined;
    let live = true;
    const load = () =>
      listOperations({ active: true })
        .then(({ data }) => {
          const parsed = operationsResponseSchema.safeParse(data);
          if (!live || !parsed.success) return;
          setQueueRow(
            parsed.data.operations.find(
              (row) => row.kind === "application_install" && row.state === "waiting" && String(row.subject?.id) === String(application.id),
            ) ?? null,
          );
        })
        .catch(() => {});
    load();
    const id = window.setInterval(load, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [queued, application.id]);
  const queue = queued && queueRow ? queueText(tOps, queueRow) : null;

  useEffect(() => {
    if (!working) return undefined;
    timer.current = window.setInterval(() => router.refresh(), POLL_MS);
    const stop = window.setTimeout(() => {
      window.clearInterval(timer.current);
      setStalled(true);
    }, POLL_LIMIT_MS);

    return () => {
      window.clearInterval(timer.current);
      window.clearTimeout(stop);
    };
  }, [router, working]);

  async function retry() {
    setRetrying(true);
    try {
      await retryProvisioning(application.id);
      refreshThen(() => setRetrying(false));
    } catch (error) {
      toast.error(
        apiMessage(error, t("retryFailed")),
      );
      setRetrying(false);
    }
  }

  const headline = failed
    ? t("failedTitle")
    : stalled
      ? t("stalledTitle")
      : t("settingUp");

  const body = failed
    ? (application.failed_reason_title ??
       t("failedAt", { step: stepLabel(application.failed_step) }))
    : stalled
      ? t("stalledBody")
      : application.status === "provisioning"
        ? t("keepWaiting")
        : t("pending");

  return (
    <Card
      className={cn(
        "gap-0 overflow-hidden py-0 shadow-sm",
        failed && "border-destructive/30",
      )}
    >
      <div className="flex items-start gap-3 border-b px-5 py-4">
        <span
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-xl",
            failed || stalled ? "bg-destructive/10" : "bg-primary/10",
          )}
        >
          {failed || stalled ? (
            <CircleAlert className="size-6 text-destructive" aria-hidden />
          ) : queue ? (
            <Clock className="size-6 text-primary" aria-hidden />
          ) : (
            <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium">
            {headline}
            {queue?.place ? <span className="font-normal whitespace-nowrap text-muted-foreground"> · {queue.place}</span> : null}
          </p>
          {/* The queue lines say it better than the generic "Queued" sentence. */}
          {queue?.place ? null : <p className="text-sm text-muted-foreground">{body}</p>}
          {queue?.behind ? <p className="text-sm text-muted-foreground">{queue.behind}</p> : null}
        </div>
      </div>

      <CardContent className="space-y-4 px-5 py-4">
        {failed && application.reference ? (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            <CircleAlert className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">
              {t("reference", { reference: application.reference })}
            </span>
            <CopyButton value={application.reference} label={t("copyReference")} />
          </div>
        ) : null}

        <StepList
          steps={steps}
          working={working && !stalled}
          workingLabel={steps.length ? t("working") : t("starting")}
          failedStep={failed ? application.failed_step : null}
          label={stepLabel}
        />

        {working && !stalled ? (
          <p className="border-t pt-3 text-xs text-muted-foreground">
            {application.provisioning_started_at_human
              ? t("startedAgo", { ago: application.provisioning_started_at_human })
              : t("takesMinutes")}{" "}
            {t("keepsGoing")}
          </p>
        ) : null}

        {stalled ? (
          <div className="border-t pt-4">
            <Button
              variant="outline"
              onClick={refresh}
              disabled={refreshing}
              className="w-full sm:w-auto"
            >
              <RotateCw className={cn("size-4", refreshing && "animate-spin")} />
              {t("checkAgain")}
            </Button>
          </div>
        ) : null}

        {failed && canManage ? (
          <div className="flex justify-end border-t pt-4">
            <Button onClick={retry} disabled={retrying}>
              {retrying ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RotateCw className="size-4" />
              )}
              {retrying ? t("retrying") : t("retry")}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
