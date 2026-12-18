import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Loader2,
  ArrowRight,
  ArrowUpCircle,
  CircleCheck,
  CircleX,
  FlaskConical,
  RotateCcw,
  WifiOff,
  SquareTerminal,
  ChevronDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ICON_TILE, ICON_TILE_TONES } from "@/components/ui/head-icon";
import { Progress } from "@/components/ui/progress";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

function UpdateOutput({ run, defaultOpen = false }) {
  const t = useTranslations("panelUpdate");

  if (!run.output) return null;

  return (
    <Collapsible defaultOpen={defaultOpen} className="group/output">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2 h-8 gap-2 px-2">
          <SquareTerminal className="size-4" />
          {t("outputTitle")}
          <ChevronDown className="size-4 transition-transform group-data-[state=open]/output:rotate-180" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        {run.output_truncated ? (
          <p className="mb-1 text-xs text-muted-foreground">{t("outputTruncated")}</p>
        ) : null}
        <pre className="max-h-80 overflow-auto rounded-md border border-console-border bg-console p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-console-foreground">
          {run.output}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Tile({ tone, Icon }) {
  return (
    <span className={cn("flex size-9 shrink-0 items-center justify-center", ICON_TILE, ICON_TILE_TONES[tone])} aria-hidden>
      <Icon className="size-[18px]" />
    </span>
  );
}

// One header row: the outcome on the left, its action on the right; details fold away underneath.
function Outcome({ tone, Icon, title, body, action, alert = false, children }) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
        <Tile tone={tone} Icon={Icon} />
        <div className="min-w-48 flex-1 space-y-0.5" role={alert ? "alert" : undefined}>
          <h2 className="text-[15px] leading-snug font-semibold tracking-tight">{title}</h2>
          {body ? <p className="text-sm break-words text-muted-foreground">{body}</p> : null}
        </div>
        <div className="w-full sm:w-auto [&>*]:w-full sm:[&>*]:w-auto">{action}</div>
      </div>
      {children}
    </Card>
  );
}

function Details({ run, reference = null, defaultOpen = false }) {
  if (!run.output && !reference) return null;

  return (
    <div className="space-y-2 border-t px-5 py-3">
      {reference}
      <UpdateOutput run={run} defaultOpen={defaultOpen} />
    </div>
  );
}

export function UpdateProgress({ run, reconnecting = false, slow = false, dryRun = false, onFinish }) {
  const t = useTranslations("panelUpdate");
  const [reloadIn, setReloadIn] = useState(15);
  const onFinishRef = useRef(onFinish);
  // Before the first step the position is unknown, so the bar is indeterminate rather than "Step 0".
  const stepKnown = run.total_steps > 0 && run.step_number > 0;
  const pct = stepKnown ? Math.round((run.step_number / run.total_steps) * 100) : 0;

  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  useEffect(() => {
    if (run.status !== "succeeded" || dryRun) return undefined;

    const interval = window.setInterval(() => {
      setReloadIn((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    const timeout = window.setTimeout(() => onFinishRef.current(), 15000);

    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [run.id, run.status, dryRun]);

  if (run.status === "succeeded") {
    return (
      <Outcome
        tone="success"
        Icon={CircleCheck}
        title={
          dryRun
            ? t("dryRunDone")
            : run.to_version
              ? t("succeeded", { version: run.to_version })
              : t("succeededNoVersion")
        }
        body={dryRun ? t("dryRunDoneBody") : t("succeededBody")}
        action={
          dryRun ? (
            <Button variant="outline" onClick={onFinish}>
              {t("dismiss")}
            </Button>
          ) : (
            <Button onClick={onFinish}>
              <RotateCcw className="size-4" />
              {t("reloadCountdown", { seconds: reloadIn })}
            </Button>
          )
        }
      >
        <Details run={run} />
      </Outcome>
    );
  }

  if (run.status === "failed") {
    const outcome = dryRun
      ? t("dryRunFailedBody")
      : run.reason === "target_not_newer"
        ? t("notChanged")
        : run.rolled_back
          ? t("rolledBack")
          : t("notRolledBack");

    return (
      <Outcome
        tone="destructive"
        Icon={CircleX}
        title={dryRun ? t("dryRunFailed") : t("failed")}
        body={[run.reason_title, outcome].filter(Boolean).join(" · ")}
        alert
        action={
          <Button onClick={onFinish} variant="outline">
            {t("dismiss")}
          </Button>
        }
      >
        <Details
          run={run}
          defaultOpen
          reference={
            run.reference ? (
              <p className="font-mono text-xs break-words text-muted-foreground">
                {t("reference", { reference: run.reference })}
              </p>
            ) : null
          }
        />
      </Outcome>
    );
  }

  const versions = [run.from_version, run.to_version].filter(Boolean);
  const note = reconnecting
    ? dryRun
      ? t("reconnectingDryRun")
      : t("reconnecting")
    : slow
      ? t("slow")
      : dryRun
        ? t("dryRunNote")
        : t("runningNote");

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex min-w-0 flex-wrap items-center gap-3 border-b bg-[var(--card-head)] px-5 py-4">
        <Tile tone="info" Icon={dryRun ? FlaskConical : ArrowUpCircle} />
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] leading-snug font-semibold tracking-tight">
            {dryRun ? t("dryRunRunning") : t("runningTitle")}
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
            {versions.length ? (
              <span className="flex flex-wrap items-center gap-x-1.5 font-mono">
                {versions.map((version, index) => (
                  <span key={`${index}-${version}`} className="flex items-center gap-x-1.5">
                    {index > 0 ? <ArrowRight className="size-3.5 shrink-0" aria-hidden /> : null}
                    {t("versionValue", { version })}
                  </span>
                ))}
              </span>
            ) : null}
            {run.started_at_human ? (
              <span>{t("startedAgo", { when: run.started_at_human })}</span>
            ) : null}
          </p>
        </div>
      </div>
      <CardContent className="space-y-3 px-5 py-4">
        <div
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm"
        >
          <span className="flex min-w-0 items-center gap-2 font-medium">
            <Loader2 className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
            <span className="min-w-0 break-words">
              {run.current_step_title || run.status_title || t("working")}
            </span>
          </span>
          {stepKnown ? (
            <span className="tabular-nums text-muted-foreground">
              {t("stepCount", { step: run.step_number, total: run.total_steps })}
            </span>
          ) : null}
        </div>
        <Progress
          value={pct}
          indeterminate={!stepKnown}
          aria-label={t("progressLabel")}
          className="h-2.5"
        />
        <p
          className={cn(
            "flex items-start gap-2 text-xs",
            reconnecting ? "text-warning" : "text-muted-foreground",
          )}
        >
          {reconnecting ? <WifiOff className="mt-0.5 size-3 shrink-0" aria-hidden /> : null}
          <span>{note}</span>
        </p>
        <UpdateOutput run={run} />
      </CardContent>
    </Card>
  );
}
