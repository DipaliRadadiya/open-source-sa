"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowUpCircle, RefreshCw, TriangleAlert, FlaskConical } from "lucide-react";
import {
  startPanelUpdate,
  fetchPanelUpdateRun,
  fetchPanelUpdateState,
  refreshPanelUpdateState,
} from "@/lib/api/panel-update";
import { apiMessage } from "@/lib/api/error-message";
import { shouldRecoverPanelUpdate } from "@/lib/admin/recover-panel-update";
import {
  acknowledgePanelUpdate,
  isPanelUpdateAcknowledged,
} from "@/lib/admin/panel-update-acknowledgement";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageHeader } from "@/components/ui/page-header";
import { ReasonTooltip } from "@/components/ui/reason-tooltip";
import { ActionIcon } from "@/components/ui/action-icon";
import { UpdateHeader } from "./update-header";
import { ReleaseNotes } from "./release-notes";
import { PreflightList } from "./preflight-list";
import { UpdateProgress } from "./update-progress";

const POLL_MS = 2500;
const SLOW_AFTER_MS = 8 * 60 * 1000;

const OBSERVED_KEY = "panel-update-observed-run";

const isActive = (run) => Boolean(run) && (run.status === "pending" || run.status === "running");

function readObserved() {
  try {
    return window.sessionStorage.getItem(OBSERVED_KEY);
  } catch {
    return null;
  }
}

// Kept in sessionStorage so a reload mid-update still counts as watched from this tab.
function writeObserved(id) {
  try {
    if (id == null) window.sessionStorage.removeItem(OBSERVED_KEY);
    else window.sessionStorage.setItem(OBSERVED_KEY, String(id));
  } catch {
    // Without storage, a reload mid-update shows the finished run as history only.
  }
}

export function PanelUpdatePanel({ initialState, title, subtitle }) {
  const t = useTranslations("panelUpdate");
  const router = useRouter();

  const [state, setState] = useState(initialState);
  const [initialRun] = useState(initialState.latest_run ?? null);
  const [run, setRun] = useState(initialRun);
  const [dryRun, setDryRun] = useState(false);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [slow, setSlow] = useState(false);
  // Only a run this tab saw pending/running (or started) gets a result card; any other is history.
  const [observedId, setObservedId] = useState(null);

  function observe(next) {
    if (!next) return;
    writeObserved(next.id);
    setObservedId(String(next.id));
  }

  const activeRunId = isActive(run) ? run.id : null;
  const staleRun =
    Boolean(run) &&
    !isActive(run) &&
    run.status !== "succeeded" &&
    Boolean(run.from_commit) &&
    Boolean(state.installed?.commit_hash) &&
    run.from_commit !== state.installed.commit_hash;
  const watched = Boolean(run) && observedId === String(run.id);
  const result = run && !isActive(run) && watched && !staleRun ? run : null;
  const runIsDry = dryRun || Boolean(run?.dry_run);
  const reloadPending = Boolean(result) && result.status === "succeeded" && !runIsDry;

  useEffect(() => {
    if (!initialRun) return undefined;

    let live = true;
    const stored = readObserved();
    const acknowledged = isPanelUpdateAcknowledged(window.sessionStorage, initialRun.id);

    queueMicrotask(() => {
      if (!live) return;
      if (isActive(initialRun)) {
        writeObserved(initialRun.id);
        setObservedId(String(initialRun.id));
      } else if (stored === String(initialRun.id) && !acknowledged) {
        setObservedId(stored);
      }
    });

    return () => {
      live = false;
    };
  }, [initialRun]);

  useEffect(() => {
    if (!activeRunId) return undefined;
    const startedAt = Date.now();
    let live = true;
    const timer = setInterval(async () => {
      if (Date.now() - startedAt > SLOW_AFTER_MS) setSlow(true);
      try {
        const next = await fetchPanelUpdateRun(activeRunId);
        if (live) {
          setReconnecting(false);
          writeObserved(next.id);
          setObservedId(String(next.id));
          setRun(next);
        }
      } catch {
        if (live) setReconnecting(true);
      }
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [activeRunId]);

  async function checkAgain() {
    setChecking(true);
    try {
      const next = await refreshPanelUpdateState();
      setState(next);
      if (isActive(next.latest_run)) {
        observe(next.latest_run);
        setRun(next.latest_run);
      }
    } catch (error) {
      toast.error(apiMessage(error, t("checkFailed")));
    } finally {
      setChecking(false);
    }
  }

  async function begin(asDryRun) {
    setStarting(true);
    try {
      const started = await startPanelUpdate({ dryRun: asDryRun });
      setDryRun(asDryRun);
      setSlow(false);
      setReconnecting(false);
      observe(started);
      setRun(started);
      setConfirmOpen(false);
    } catch (error) {
      let recovered = false;

      try {
        const next = await fetchPanelUpdateState();
        const latest = next.latest_run;
        setState(next);

        if (shouldRecoverPanelUpdate(latest, state.latest_run?.id)) {
          setDryRun(asDryRun);
          setSlow(false);
          setReconnecting(false);
          observe(latest);
          setRun(latest);
          setConfirmOpen(false);
          recovered = true;
        }
      } catch {
        // A failed probe shouldn't mask the original error.
      }

      if (!recovered) toast.error(apiMessage(error, t("startFailed")));
    } finally {
      setStarting(false);
    }
  }

  function onFinish() {
    writeObserved(null);
    if (!runIsDry && run?.status === "succeeded") {
      acknowledgePanelUpdate(window.sessionStorage, run.id);
      window.location.reload();
      return;
    }

    setObservedId(null);
    setRun(null);
    setDryRun(false);
    router.refresh();
  }

  const blockedReason = !state.preflight.ready ? t("notReady") : null;

  const checkButton = (
    <Button variant="outline" onClick={checkAgain} disabled={checking} className="w-full sm:w-auto">
      <RefreshCw className={checking ? "size-4 animate-spin" : "size-4"} />
      {t("checkAgain")}
    </Button>
  );

  // Phones stack full-width buttons; from sm up they sit in one right-aligned row.
  const updateActions = (
    <div className="flex w-full min-w-0 flex-col items-stretch gap-1.5 sm:ml-auto sm:w-auto sm:items-end">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        {checkButton}
        <ReasonTooltip reason={blockedReason} className="flex sm:inline-flex">
          <Button
            variant="outline"
            onClick={() => begin(true)}
            disabled={Boolean(blockedReason) || starting}
            className="w-full sm:w-auto"
          >
            <ActionIcon icon={FlaskConical} pending={starting} className="size-4" />
            {t("dryRun")}
          </Button>
        </ReasonTooltip>
        <ReasonTooltip reason={blockedReason} className="flex sm:inline-flex">
          <Button
            onClick={() => setConfirmOpen(true)}
            disabled={Boolean(blockedReason) || starting}
            className="w-full sm:w-auto"
          >
            <ArrowUpCircle className="size-4" />
            {t("updateNow")}
          </Button>
        </ReasonTooltip>
      </div>
      <p className="max-w-md text-xs text-muted-foreground sm:text-right">
        {blockedReason ?? t("dryRunHint")}
      </p>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader title={title} subtitle={subtitle} />

      {isActive(run) ? (
        <UpdateProgress run={run} reconnecting={reconnecting} slow={slow} dryRun={runIsDry} onFinish={onFinish} />
      ) : (
        <>
          {result ? <UpdateProgress run={result} dryRun={runIsDry} onFinish={onFinish} /> : null}

          {/* While the panel is about to reload, offering another update would contradict it. */}
          {reloadPending ? null : (
            <Card className="gap-0 overflow-hidden py-0">
              <UpdateHeader
                state={state}
                divided
                actions={
                  state.update_available ? (
                    updateActions
                  ) : (
                    <div className="w-full sm:ml-auto sm:w-auto">{checkButton}</div>
                  )
                }
              />

              {state.update_available ? (
                <>
                  <CardContent className="px-6 py-5">
                    <PreflightList checks={state.preflight.checks} />
                  </CardContent>
                  <ReleaseNotes notes={state.available.notes} url={state.available.url} />
                </>
              ) : (
                <CardContent className="px-6 py-5">
                  <PreflightList
                    checks={state.preflight.checks}
                    title={state.preflight.ready ? t("preflightNext") : t("preflightRequirements")}
                  />
                </CardContent>
              )}
            </Card>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        icon={TriangleAlert}
        tone="warning"
        title={t("confirmTitle")}
        description={t("confirmBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("updateNow")}
        pending={starting}
        onConfirm={() => begin(false)}
      />
    </div>
  );
}
