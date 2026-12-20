"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { CircleAlert, Clock, Loader2, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { retryProvisioning } from "@/lib/api/applications";
import { apiMessage } from "@/lib/api/error-message";
import { provisionStepLabel } from "@/lib/applications/provision-steps";
import { useRefresh } from "@/hooks/use-refresh";
import { usePoll, useQuietRefresh } from "@/hooks/use-poll";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Card, CardContent } from "@/components/ui/card";
import { StepList } from "@/components/applications/step-list";
import { listOperations } from "@/lib/api/operations";
import { operationsResponseSchema } from "@/lib/schemas/operation";
import { queueText } from "@/lib/operations/queue-line";
import { isComposePortFailure } from "@/lib/docker/compose-port";

const POLL_MS = 4000;

const POLL_LIMIT_MS = 20 * 60 * 1000;

export function ProvisioningCard({ application, canManage = false }) {
  const t = useTranslations("applications.details");
  const { refresh, refreshThen, pending: refreshing } = useRefresh();
  const quietRefresh = useQuietRefresh();
  const [retrying, setRetrying] = useState(false);
  const [stalled, setStalled] = useState(false);

  const working = application.status === "pending" || application.status === "provisioning";
  const failed = application.status === "failed";
  const steps = application.steps ?? [];

  const stepLabel = (step) => provisionStepLabel(step, t);

  const tOps = useTranslations("operations");
  const tCompose = useTranslations("applications.compose");
  const queued = application.status === "pending";
  const [queueRow, setQueueRow] = useState(null);
  const loadQueue = () =>
    listOperations({ active: true }).then(({ data }) => {
      const parsed = operationsResponseSchema.safeParse(data);
      if (!parsed.success) return;
      setQueueRow(
        parsed.data.operations.find(
          (row) => row.kind === "application_install" && row.state === "waiting" && String(row.subject?.id) === String(application.id),
        ) ?? null,
      );
    });
  useEffect(() => {
    if (queued) loadQueue().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first read on entering the queue; usePoll does the rest
  }, [queued, application.id]);
  usePoll(loadQueue, { enabled: queued, every: POLL_MS, resetKey: application.id });
  const queue = queued && queueRow ? queueText(tOps, queueRow) : null;

  // Wait for the previous refresh to render before polling again to avoid overlapping requests.
  usePoll(quietRefresh, {
    enabled: working,
    every: POLL_MS,
    limitMs: POLL_LIMIT_MS,
    onLimit: () => setStalled(true),
  });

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
    ? (isComposePortFailure(application.failed_reason)
        ? tCompose("portGuidance")
        : application.failed_reason_title ?? t("failedAt", { step: stepLabel(application.failed_step) }))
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
            "flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-inset",
            failed || stalled ? "from-destructive/20 to-destructive/[0.06] ring-destructive/20 text-destructive" : "from-primary/20 to-primary/[0.06] ring-primary/20 text-[var(--primary-700,var(--primary))] dark:text-primary",
          )}
        >
          {failed || stalled ? (
            <CircleAlert className="size-5 text-destructive" aria-hidden />
          ) : queue ? (
            <Clock className="size-5 text-primary" aria-hidden />
          ) : (
            <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex min-h-9 flex-wrap content-center items-center font-medium">
            {headline}
            {queue?.place ? <span className="ms-1 font-normal whitespace-nowrap text-muted-foreground">· {queue.place}</span> : null}
          </p>
          {/* The queue position already tells the user why provisioning hasn't started. */}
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
