import { parseApiDate } from "../format/api-date.js";

const time = (value) => parseApiDate(value)?.getTime() ?? null;

// The pending count can be stale if an install ran after the last package check.
export function updateHeadline(updates, run) {
  if (run?.status === "running") return { kind: "installing", tone: "info" };

  const checkedAt = time(updates?.lists_refreshed_at);
  const manualAt = run && run.status !== "running" ? time(run.finished_at) : null;
  const autoAt = time(updates?.unattended_last_run_at);

  const manualIsLatest = manualAt !== null && (autoAt === null || manualAt >= autoAt);
  const installAt = manualIsLatest ? manualAt : autoAt;
  const installFailed = manualIsLatest
    ? run.status === "failed"
    : autoAt !== null && updates?.unattended_last_result === "failed";

  if (installFailed) return { kind: "failed", tone: "destructive", installAt, source: manualIsLatest ? "manual" : "auto" };

  const waiting = updates?.security_updates_available ?? null;

  if (installAt !== null && (checkedAt === null || installAt > checkedAt)) {
    return { kind: "upToDate", tone: "success", installAt, source: manualIsLatest ? "manual" : "auto" };
  }
  if (waiting === null) {
    if (updates?.unattended_log_readable === false) return { kind: "unreadable", tone: "warning", installAt };
    return { kind: "notChecked", tone: "neutral", installAt };
  }
  if (waiting > 0) return { kind: "waiting", tone: "warning", count: waiting, installAt };
  return { kind: "upToDate", tone: "success", installAt };
}

export function restartHeadline({ pendingReboot, pendingRebootFailed, rebootRequired }) {
  if (pendingReboot?.scheduled) return { kind: "booked", tone: "warning" };
  if (rebootRequired) return { kind: "needed", tone: "warning" };
  if (pendingRebootFailed) return { kind: "unknown", tone: "neutral" };
  return { kind: "notNeeded", tone: "success" };
}
