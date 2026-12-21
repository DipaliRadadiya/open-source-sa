"use client";

import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useRefresh } from "@/hooks/use-refresh";
import { toast } from "sonner";
import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import {
  DisabledReasonProvider,
  ReasonTooltip,
} from "@/components/ui/reason-tooltip";
import {
  CalendarClock,
  ChevronDown,
  Download,
  Loader2,
  Power,
  RotateCcw,
  ShieldCheck,
  SquareTerminal,
  WifiOff,
} from "lucide-react";
import {
  updatesFormSchema,
  scheduleFormSchema,
  MAX_DAY_OF_MONTH,
  REBOOT_DELAY_OPTIONS,
} from "@/lib/schemas/settings";
import {
  updateUpdateSettings,
  updateRebootSchedule,
  rebootServer,
  cancelReboot,
  runSecurityUpdates,
  getSecurityUpdateRun,
} from "@/lib/api/settings";
import { handleValidationError } from "@/lib/api/handle-validation-error";
import { scrollToFirstError } from "@/lib/forms/scroll-to-first-error";
import { validationMessage } from "@/lib/settings/validation-message";
import { apiMessage } from "@/lib/api/error-message";
import { useServerRestart } from "@/components/sections/server-restart-overlay";
import { RebootCountdown } from "@/components/settings/reboot-countdown";
import { Badge } from "@/components/ui/badge";
import { updateHeadline, restartHeadline } from "@/lib/settings/update-headline";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Form, FormField, FormControl } from "@/components/ui/form";
import {
  Row,
  Section,
  SectionActions,
} from "@/components/settings/setting-row";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const DAYS_OF_MONTH = Array.from({ length: MAX_DAY_OF_MONTH }, (_, i) => i + 1);

export function MaintenanceCard({
  updates,
  schedule,
  rebootRequired,
  presets,
  presetsFailed,
  canManage,
  pendingReboot,
  pendingRebootFailed,
}) {
  const t = useTranslations("settings.common");
  return (
    <DisabledReasonProvider reason={canManage ? null : t("noPermission")}>
      <div className="space-y-4">
        <UpdatesSection updates={updates} canManage={canManage} />
        <RestartSection
          schedule={schedule}
          presets={presets}
          presetsFailed={presetsFailed}
          rebootRequired={rebootRequired}
          pendingReboot={pendingReboot}
          pendingRebootFailed={pendingRebootFailed}
          canManage={canManage}
        />
      </div>
    </DisabledReasonProvider>
  );
}

const BADGE = { success: "success", warning: "warning", destructive: "destructive", info: "default", neutral: "muted" };

function OutputLog({ label, text, truncatedNote = null, defaultOpen = false }) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="group/log">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2 h-8 gap-2 px-2">
          <SquareTerminal className="size-4" />
          {label}
          <ChevronDown className="size-4 transition-transform group-data-[state=open]/log:rotate-180" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        {truncatedNote ? <p className="mb-1 text-xs text-muted-foreground">{truncatedNote}</p> : null}
        <pre className="max-h-80 overflow-auto rounded-md border border-console-border bg-console p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-console-foreground">
          {text}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

function useSecurityUpdateRun(run) {
  const t = useTranslations("settings.maintenance");
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [current, setCurrent] = useState(run ?? null);
  const [synced, setSynced] = useState(run ?? null);
  const [reconnecting, setReconnecting] = useState(false);

  // Waiting for an effect would briefly show the previous run.
  if (run !== synced) {
    setSynced(run);
    setCurrent(run ?? null);
  }

  const running = current?.status === "running";

  useEffect(() => {
    if (!running) return undefined;

    let cancelled = false;
    let misses = 0;

    const interval = window.setInterval(async () => {
      try {
        const { data } = await getSecurityUpdateRun();
        if (cancelled) return;

        misses = 0;
        setReconnecting(false);

        const next = data?.security_update ?? null;
        setCurrent(next);

        if (next && next.status !== "running") {
          router.refresh();
        }
      } catch {
        if (cancelled) return;
        misses += 1;
        if (misses > 1) setReconnecting(true);
      }
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [running, router]);

  async function start() {
    setStarting(true);
    try {
      const { data } = await runSecurityUpdates();
      setCurrent(data?.security_update ?? null);
      setConfirming(false);
      toast.success(t("updates.runStarted"));
    } catch (error) {
      const existing = error?.response?.data?.security_update;
      if (existing) {
        setCurrent(existing);
        setConfirming(false);
      }
      toast.error(apiMessage(error, t("updates.runFailed")));
    } finally {
      setStarting(false);
    }
  }

  const dialog = (
    <ConfirmDialog
      open={confirming}
      onOpenChange={setConfirming}
      icon={Download}
      title={t("updates.runConfirmTitle")}
      description={t("updates.runConfirmBody")}
      cancelLabel={t("updates.runConfirmCancel")}
      confirmLabel={t("updates.runConfirmSubmit")}
      pending={starting}
      onConfirm={start}
    />
  );

  return { current, running, starting, reconnecting, open: () => setConfirming(true), dialog };
}

const UPDATE_VALUE = {
  installing: "tiles.installing",
  failed: "tiles.failed",
  upToDate: "tiles.upToDate",
  unreadable: "tiles.unreadable",
  notChecked: "tiles.notChecked",
};

function UpdatesSection({ updates, canManage }) {
  const t = useTranslations("settings.maintenance");
  const { refreshAndWait } = useRefresh();
  const run = useSecurityUpdateRun(updates?.security_update ?? null);
  const head = updateHeadline(updates, run.current);
  const manual = run.current && run.current.status !== "running" ? run.current : null;

  const defaults = {
    security_updates_enabled: updates?.security_updates_enabled ?? false,
    auto_reboot: updates?.auto_reboot ?? false,
    // The API also accepts "now", which a time field can't show.
    reboot_time: /^\d{2}:\d{2}$/.test(updates?.reboot_time ?? "")
      ? updates.reboot_time
      : "03:00",
    reboot_with_users: updates?.reboot_with_users ?? false,
  };

  const form = useForm({
    resolver: zodResolver(updatesFormSchema),
    mode: "onBlur",
    defaultValues: defaults,
  });
  const tv = useTranslations("settings.validation");

  const autoReboot = useWatch({ control: form.control, name: "auto_reboot" });

  async function onSubmit(values) {
    try {
      await updateUpdateSettings(values);
      form.reset(values);
      await refreshAndWait();
      toast.success(t("updates.saved"));
    } catch (error) {
      handleValidationError(error, form, { fallback: t("updates.saveFailed") });
    }
  }

  const status =
    head.kind === "waiting" ? t("updates.pending", { count: head.count }) : t(UPDATE_VALUE[head.kind]);
  const lastInstallWhen =
    head.source === "manual" ? manual?.finished_at_human : updates?.unattended_last_run_at_human;
  const detail = [
    updates?.lists_refreshed_at_human
      ? t("updates.checked", { when: updates.lists_refreshed_at_human })
      : t("updates.neverChecked"),
    lastInstallWhen ? t("tiles.lastInstall", { when: lastInstallWhen }) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const install = canManage ? (
    <ReasonTooltip reason={run.running ? t("updates.runInProgress") : null}>
      <Button
        type="button"
        size="sm"
        variant={head.kind === "waiting" ? "default" : "outline"}
        disabled={run.running || run.starting}
        onClick={run.open}
      >
        {run.running || run.starting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        {run.running ? t("updates.running") : t("updates.runConfirmSubmit")}
      </Button>
    </ReasonTooltip>
  ) : null;

  const showManualOutput = Boolean(run.current?.output) && (run.running || head.source === "manual");
  const showAutoLog = !showManualOutput && head.source === "auto" && Boolean(updates?.unattended_last_log);

  return (
    <Form {...form}>
      <form noValidate onSubmit={form.handleSubmit(onSubmit, () => scrollToFirstError())}>
        <Section
          icon={ShieldCheck}
          title={t("tiles.updatesLabel")}
          badge={<Badge variant={BADGE[head.tone]} className="h-auto font-normal whitespace-normal">{status}</Badge>}
          description={detail}
          headerAction={install}
          actions={
            <SectionActions
              label={t("updates.save")}
              isDirty={form.formState.isDirty}
              pending={form.formState.isSubmitting}
              onDiscard={() => form.reset(defaults)}
              canManage={canManage}
            />
          }
        >
          {run.running && run.reconnecting ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <WifiOff className="size-3.5 shrink-0" />
              {t("updates.runReconnecting")}
            </p>
          ) : null}

          {head.kind === "failed" ? (
            head.source === "manual" ? (
              <p className="text-sm text-destructive">{t(`updates.runReasons.${manual?.reason ?? "unknown"}`)}</p>
            ) : updates?.unattended_last_error ? (
              <p className="font-mono text-xs wrap-anywhere text-destructive">{updates.unattended_last_error}</p>
            ) : (
              <p className="text-sm text-destructive">{t("updates.lastFailed")}</p>
            )
          ) : null}

          {showManualOutput ? (
            <OutputLog key={run.running ? "live" : "done"} label={t("updates.runOutput")} text={run.current.output} defaultOpen={run.running} />
          ) : showAutoLog ? (
            <OutputLog
              label={t("updates.viewLog")}
              text={updates.unattended_last_log}
              truncatedNote={updates.unattended_last_log_truncated ? t("updates.logTruncated") : null}
            />
          ) : null}

          <FormField
            control={form.control}
            name="security_updates_enabled"
            render={({ field }) => (
              <Row
                toggle
                label={t("updates.security")}
                hint={
                  updates?.php_updates_origin
                    ? `${t("updates.securityHint")} ${t("updates.phpIncluded", { origin: updates.php_updates_origin })}`
                    : t("updates.securityHint")
                }
              >
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    readOnly={!canManage}
                    disabled={!canManage}
                  />
                </FormControl>
              </Row>
            )}
          />

          <FormField
            control={form.control}
            name="auto_reboot"
            render={({ field }) => (
              <Row
                toggle
                label={t("updates.afterUpdate")}
                hint={t("updates.afterUpdateHint")}
              >
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    readOnly={!canManage}
                    disabled={!canManage}
                  />
                </FormControl>
              </Row>
            )}
          />

          {autoReboot ? (
            <>
              <FormField
                control={form.control}
                name="reboot_time"
                render={({ field }) => (
                  <Row
                    label={t("updates.rebootTime")}
                    info={t("updates.rebootTimeHint")}
                    required
                    error={validationMessage(
                      tv,
                      form.formState.errors.reboot_time?.message,
                    )}
                  >
                    <FormControl>
                      <Input
                        placeholder="03:00"
                        type="time"
                        className="w-full font-mono"
                        disabled={!canManage}
                        {...field}
                      />
                    </FormControl>
                  </Row>
                )}
              />

              <FormField
                control={form.control}
                name="reboot_with_users"
                render={({ field }) => (
                  <Row
                    toggle
                    label={t("updates.withUsers")}
                    hint={t("updates.withUsersHint")}
                  >
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        readOnly={!canManage}
                        disabled={!canManage}
                      />
                    </FormControl>
                  </Row>
                )}
              />
            </>
          ) : null}
        </Section>
      </form>
      {run.dialog}
    </Form>
  );
}

const RESTART_VALUE = {
  booked: "tiles.restartBooked",
  needed: "summary.pendingYes",
  unknown: "tiles.restartUnknown",
  notNeeded: "tiles.noRestart",
};

// `at` is the server's wall clock with no offset; `at_iso` carries the offset.
function rebootInstant(reboot) {
  const date = reboot?.at_iso ? new Date(reboot.at_iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

// Show the reboot in the server's own zone, with the zone named, so it can't be
// read as the browser's clock.
function rebootFormat(reboot) {
  return reboot?.timezone
    ? { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: reboot.timezone, timeZoneName: "short" }
    : { dateStyle: "medium", timeStyle: "short" };
}

function RestartSection({ schedule, presets, presetsFailed, rebootRequired, pendingReboot, pendingRebootFailed, canManage }) {
  const t = useTranslations("settings.maintenance");
  const format = useFormatter();
  const { refreshAndWait } = useRefresh();
  const { start } = useServerRestart();
  const [delay, setDelay] = useState("0");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const head = restartHeadline({ pendingReboot, pendingRebootFailed, rebootRequired });
  const bookedAt = rebootInstant(pendingReboot);
  const bookedAtText = bookedAt ? format.dateTime(bookedAt, rebootFormat(pendingReboot)) : pendingReboot?.at;

  const defaults = {
    enabled: schedule?.enabled ?? false,
    frequency: schedule?.frequency ?? "weekly",
    hour: schedule?.hour ?? 3,
    day_of_week: schedule?.day_of_week ?? 0,
    day_of_month: schedule?.day_of_month ?? 1,
  };

  const form = useForm({
    resolver: zodResolver(scheduleFormSchema),
    mode: "onBlur",
    defaultValues: defaults,
  });

  const enabled = useWatch({ control: form.control, name: "enabled" });
  const frequency = useWatch({ control: form.control, name: "frequency" });

  async function onSubmit(values) {
    try {
      await updateRebootSchedule(values.enabled ? values : { enabled: false });
      form.reset(values);
      await refreshAndWait();
      toast.success(values.enabled ? t("schedule.saved") : t("schedule.turnedOff"));
    } catch (error) {
      handleValidationError(error, form, { fallback: t("schedule.saveFailed") });
    }
  }

  async function cancelPending() {
    setCancelling(true);
    try {
      await cancelReboot();
      await refreshAndWait();
      toast.success(t("reboot.cancelled"));
    } catch (error) {
      toast.error(apiMessage(error, t("reboot.cancelFailed")));
    } finally {
      setCancelling(false);
    }
  }

  async function confirm() {
    setPending(true);
    try {
      const minutes = Number(delay);
      const { data } = await rebootServer(minutes);
      setConfirming(false);

      if (minutes === 0) {
        start();
      } else {
        const at = rebootInstant(data?.reboot);
        await refreshAndWait();
        toast.success(
          at
            ? t("reboot.scheduledAt", { at: format.dateTime(at, rebootFormat(data?.reboot)) })
            : t("reboot.scheduled", { minutes }),
        );
      }
    } catch (error) {
      toast.error(apiMessage(error, t("reboot.failed")));
    } finally {
      setPending(false);
    }
  }

  const detail =
    head.kind === "needed"
      ? t("tiles.restartNeeded")
      : head.kind === "unknown"
        ? t("tiles.restartUnknown")
        : t("reboot.description");

  const restartNow = canManage ? (
    <Button
      type="button"
      size="sm"
      variant="destructive"
      onClick={() => {
        setDelay("0");
        setConfirming(true);
      }}
    >
      <Power className="size-4" />
      {t("reboot.action")}
    </Button>
  ) : null;

  return (
    <Form {...form}>
      <form noValidate onSubmit={form.handleSubmit(onSubmit, () => scrollToFirstError())}>
        <Section
          icon={RotateCcw}
          title={t("tiles.restartLabel")}
          badge={<Badge variant={BADGE[head.tone]} className="h-auto font-normal whitespace-normal">{t(RESTART_VALUE[head.kind])}</Badge>}
          description={detail}
          headerAction={restartNow}
          actions={
            <SectionActions
              label={t("schedule.save")}
              isDirty={form.formState.isDirty}
              pending={form.formState.isSubmitting}
              onDiscard={() => form.reset(defaults)}
              canManage={canManage}
            />
          }
        >
          {/* systemd includes restarts scheduled outside the panel. */}
          {pendingReboot?.scheduled ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
              <span className="flex items-start gap-2">
                <CalendarClock className="mt-0.5 size-4 shrink-0 text-warning" />
                {pendingReboot.at ? (
                  <span className="flex flex-col gap-0.5">
                    {typeof pendingReboot.seconds_remaining === "number" ? (
                      <RebootCountdown
                        key={pendingReboot.seconds_remaining}
                        secondsRemaining={pendingReboot.seconds_remaining}
                        onElapsed={start}
                      />
                    ) : null}
                    <span className="text-muted-foreground">{t("reboot.pendingAt", { at: bookedAtText })}</span>
                  </span>
                ) : (
                  t("reboot.pendingUnknownTime")
                )}
              </span>
              {canManage ? (
                <Button type="button" variant="outline" size="sm" disabled={cancelling} onClick={cancelPending}>
                  {cancelling ? <Loader2 className="size-4 animate-spin" /> : null}
                  {t("reboot.cancel")}
                </Button>
              ) : null}
            </div>
          ) : null}

          <FormField
            control={form.control}
            name="enabled"
            render={({ field }) => (
              <Row
                toggle
                label={t("schedule.enable")}
                hint={
                  presetsFailed
                    ? t("schedule.optionsFailedHint")
                    : t("schedule.enableHint")
                }
              >
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    readOnly={!canManage}
                    disabled={!canManage || presetsFailed}
                  />
                </FormControl>
              </Row>
            )}
          />

          {/* The next run reflects the saved schedule, not unsaved changes to the switch. */}
          <div data-setting-row="" className="flex items-start gap-3 rounded-xl border bg-muted/20 p-4 dark:bg-input/20">
            <CalendarClock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">{t("schedule.nextLabel")}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {schedule?.enabled && schedule?.next_run_human ? schedule.next_run_human : t("schedule.notScheduled")}
              </p>
            </div>
          </div>

          {enabled && !presetsFailed ? (
            <div className={cn("grid gap-x-6 gap-y-5", frequency === "daily" ? "@3xl/section:grid-cols-2" : "@3xl/section:grid-cols-3")}>
              <FormField
                control={form.control}
                name="frequency"
                render={({ field }) => (
                  <Row label={t("schedule.frequency")}>
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={!canManage}
                    >
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {presets.frequencies.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Row>
                )}
              />

              {frequency === "weekly" ? (
                <FormField
                  control={form.control}
                  name="day_of_week"
                  render={({ field }) => (
                    <Row label={t("schedule.dayOfWeek")} info={t("schedule.dayOfWeekHint")}>
                      <Select
                        value={String(field.value)}
                        onValueChange={(value) => field.onChange(Number(value))}
                        disabled={!canManage}
                      >
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {presets.days_of_week.map((option) => (
                            <SelectItem
                              key={option.value}
                              value={String(option.value)}
                            >
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Row>
                  )}
                />
              ) : null}

              {frequency === "monthly" ? (
                <FormField
                  control={form.control}
                  name="day_of_month"
                  render={({ field }) => (
                    <Row label={t("schedule.dayOfMonth")} info={t("schedule.dayOfMonthHint")}>
                      <Select
                        value={String(field.value)}
                        onValueChange={(value) => field.onChange(Number(value))}
                        disabled={!canManage}
                      >
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {DAYS_OF_MONTH.map((day) => (
                            <SelectItem key={day} value={String(day)}>
                              {day}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Row>
                  )}
                />
              ) : null}

              <FormField
                control={form.control}
                name="hour"
                render={({ field }) => (
                  <Row
                    label={t("schedule.hour")}
                    info={t("schedule.whenHint", {
                      timezone: schedule?.timezone ?? t("schedule.serverTime"),
                    })}
                  >
                    <Select
                      value={String(field.value)}
                      onValueChange={(value) => field.onChange(Number(value))}
                      disabled={!canManage}
                    >
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {presets.hours.map((option) => (
                          <SelectItem
                            key={option.value}
                            value={String(option.value)}
                          >
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Row>
                )}
              />
            </div>
          ) : null}

        </Section>
      </form>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        icon={Power}
        tone="destructive"
        title={t("reboot.confirmTitle")}
        description={
          Number(delay) === 0
            ? t("reboot.confirmNow")
            : t("reboot.confirmDelayed", { minutes: Number(delay) })
        }
        cancelLabel={t("reboot.confirmCancel")}
        confirmLabel={t("reboot.confirmSubmit")}
        pending={pending}
        onConfirm={confirm}
      >
        <div className="space-y-1.5">
          <Label htmlFor="reboot-delay" className="text-sm font-medium">
            {t("reboot.when")}
          </Label>
          <Select value={delay} onValueChange={setDelay}>
            <SelectTrigger id="reboot-delay" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REBOOT_DELAY_OPTIONS.map((minutes) => (
                <SelectItem key={minutes} value={String(minutes)}>
                  {minutes === 0 ? t("reboot.now") : t("reboot.inMinutes", { minutes })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </ConfirmDialog>
    </Form>
  );
}
