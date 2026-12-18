import { afterEach, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { locales } from "../i18n/routing.js";
import { rebootStatusSchema } from "../lib/schemas/settings.js";
import { deadlineFrom, remainingSeconds, splitRemaining } from "../lib/settings/reboot-countdown.js";
import { updateHeadline, restartHeadline } from "../lib/settings/update-headline.js";
import { installDom, loadComponent } from "./support/dom.mjs";
import {
  PHASE,
  GIVE_UP_MS,
  MISSED_DOWN_AFTER_MS,
  PERSIST_MAX_AGE_MS,
  PROBE_INTERVAL_MS,
  SLOW_AFTER_MS,
  SLOW_PROBE_INTERVAL_MS,
  TAKING_LONGER_MS,
  createRestartState,
  isResumable,
  isTakingLonger,
  probeIntervalMs,
  reduceProbe,
  resumeRestartState,
} from "../lib/server/restart-probe.js";

const messages = Object.fromEntries(locales.map((locale) => [
  locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")),
]));
const updates = (locale) => messages[locale].settings.maintenance.updates;

test("the deadline is anchored from the server's measurement, not a parsed time", () => {
  assert.equal(deadlineFrom(60, 1_000_000), 1_060_000);
  assert.equal(deadlineFrom(0, 1_000_000), 1_000_000);
});

test("a negative measurement cannot push the deadline into the past", () => {
  // systemd can leave the schedule file in place briefly after the deadline.
  assert.equal(deadlineFrom(-30, 1_000_000), 1_000_000);
});

test("remaining time is a subtraction against the deadline, so a throttled tab is still right", () => {
  const deadline = deadlineFrom(600, 0);

  // Browsers throttle timer ticks in background tabs.
  assert.equal(remainingSeconds(deadline, 300_000), 300);
  assert.equal(remainingSeconds(deadline, 0), 600);
});

test("remaining time never runs backwards past zero", () => {
  const deadline = deadlineFrom(60, 0);

  assert.equal(remainingSeconds(deadline, 60_000), 0);
  assert.equal(remainingSeconds(deadline, 120_000), 0);
});

test("the first second reads as the full delay rather than flicking down", () => {
  const deadline = deadlineFrom(60, 0);

  assert.equal(remainingSeconds(deadline, 1), 60);
  assert.equal(remainingSeconds(deadline, 1000), 59);
});

test("seconds split into the parts a person reads", () => {
  assert.deepEqual(splitRemaining(0), { hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(splitRemaining(45), { hours: 0, minutes: 0, seconds: 45 });
  assert.deepEqual(splitRemaining(90), { hours: 0, minutes: 1, seconds: 30 });
  assert.deepEqual(splitRemaining(3600), { hours: 1, minutes: 0, seconds: 0 });
  assert.deepEqual(splitRemaining(5445), { hours: 1, minutes: 30, seconds: 45 });
});

test("hours are not capped at a day", () => {
  assert.deepEqual(splitRemaining(200_000), {
    hours: 55,
    minutes: 33,
    seconds: 20,
  });
});

test("a negative count is clamped rather than rendered", () => {
  assert.deepEqual(splitRemaining(-5), { hours: 0, minutes: 0, seconds: 0 });
});

test("countdown labels cover hours, minutes, seconds and imminent restarts in every locale", () => {
  for (const locale of locales) {
    const reboot = messages[locale].settings.maintenance.reboot;
    for (const key of ["countdownHours", "countdownMinutes", "countdownSeconds", "imminent"]) {
      assert.equal(typeof reboot[key], "string", `${locale} reboot.${key}`);
    }
  }
});

const T0 = 1_700_000_000_000;
const up = { apiUp: true, panelUp: true };
const down = { apiUp: false, panelUp: false };

function run(results, startedAt = T0) {
  let state = createRestartState(startedAt);
  let at = startedAt;
  for (const result of results) {
    at += PROBE_INTERVAL_MS;
    state = reduceProbe(state, { at, ...result });
  }
  return state;
}

test("a server that has not gone down yet is never 'back'", () => {
  // Probes can still succeed for a few seconds after shutdown starts.
  const state = run([up, up, up, up]);
  assert.equal(state.phase, PHASE.GOING_DOWN);
  assert.equal(state.okStreak, 0);
});

test("one success after the outage is not enough", () => {
  const state = run([up, down, down, up]);
  assert.equal(state.phase, PHASE.COMING_BACK);
});

test("two consecutive successes after an outage means back", () => {
  const state = run([up, down, down, up, up]);
  assert.equal(state.phase, PHASE.BACK);
});

test("the API returning before the panel does is not back", () => {
  // The API and panel run in separate systemd units and can recover at different times.
  const state = run([down, { apiUp: true, panelUp: false }, { apiUp: true, panelUp: false }]);
  assert.equal(state.phase, PHASE.COMING_BACK);
  assert.equal(state.okStreak, 0);
});

test("a flap resets the streak rather than counting toward recovery", () => {
  const state = run([down, up, down, up]);
  assert.equal(state.phase, PHASE.COMING_BACK);
  assert.equal(state.okStreak, 1);
});

test("terminal states stop consuming probes", () => {
  const back = run([down, up, up]);
  assert.equal(back.phase, PHASE.BACK);
  assert.equal(reduceProbe(back, { at: T0 + 60_000, ...down }), back);
});

test("a restart timeout ends polling even if a later probe succeeds", () => {
  const state = reduceProbe(createRestartState(T0), { at: T0 + GIVE_UP_MS, ...down });
  assert.equal(state.phase, PHASE.GAVE_UP);

  const late = reduceProbe(state, { at: T0 + GIVE_UP_MS + 5000, ...up });
  assert.equal(late.phase, PHASE.GAVE_UP, "give-up is terminal");
});

test("'taking longer' changes the words, not the phase", () => {
  const waiting = reduceProbe(createRestartState(T0), { at: T0 + TAKING_LONGER_MS, ...down });
  assert.equal(waiting.phase, PHASE.OFFLINE);
  assert.equal(isTakingLonger(waiting), true);

  const early = reduceProbe(createRestartState(T0), { at: T0 + 5000, ...down });
  assert.equal(isTakingLonger(early), false);
});

test("polling backs off once the quick case is clearly not happening", () => {
  assert.equal(probeIntervalMs(0), PROBE_INTERVAL_MS);
  assert.equal(probeIntervalMs(SLOW_AFTER_MS - 1), PROBE_INTERVAL_MS);
  assert.equal(probeIntervalMs(SLOW_AFTER_MS), SLOW_PROBE_INTERVAL_MS);
});

test("resuming soon after the press still waits to see it go down", () => {
  const state = resumeRestartState(T0, T0 + 5000);
  assert.equal(state.sawDown, false);
  assert.equal(reduceProbe(state, { at: T0 + 8000, ...up }).phase, PHASE.GOING_DOWN);
});

test("resuming later accepts that the outage was missed", () => {
  const state = resumeRestartState(T0, T0 + MISSED_DOWN_AFTER_MS);
  assert.equal(state.sawDown, true);
  const first = reduceProbe(state, { at: T0 + MISSED_DOWN_AFTER_MS + 3000, ...up });
  const second = reduceProbe(first, { at: T0 + MISSED_DOWN_AFTER_MS + 6000, ...up });
  assert.equal(second.phase, PHASE.BACK);
});

test("a stale stored restart is not resumed", () => {
  assert.equal(isResumable(T0, T0 + 1000), true);
  assert.equal(isResumable(T0, T0 + PERSIST_MAX_AGE_MS), false);
  assert.equal(isResumable(T0, T0 - 1000), false);
  assert.equal(isResumable(NaN, T0), false);
  assert.equal(isResumable(0, T0), false);
});

test("a successful install supersedes only older package counts", () => {
  const updates = { security_updates_available: 1, lists_refreshed_at: "02-12-2026 02:00:00" };
  const run = { status: "succeeded", finished_at: "02-12-2026 06:00:00", packages_upgraded: 0 };
  assert.equal(updateHeadline(updates, run).kind, "upToDate");
  const later = updateHeadline({ ...updates, lists_refreshed_at: "02-12-2026 07:00:00" }, run);
  assert.equal(later.kind, "waiting");
  assert.equal(later.count, 1);
});

test("every update state has its own headline", () => {
  assert.equal(updateHeadline({}, { status: "running" }).kind, "installing");
  assert.equal(updateHeadline({ unattended_last_run_at: "02-12-2026 05:00:00", unattended_last_result: "failed" }, null).kind, "failed");
  assert.equal(updateHeadline({}, { status: "failed", finished_at: "02-12-2026 05:00:00" }).kind, "failed");
  const auto = {
    unattended_last_run_at: "02-12-2026 06:00:00",
    unattended_last_result: "success",
    lists_refreshed_at: "02-12-2026 01:00:00",
  };
  const failed = { status: "failed", finished_at: "02-12-2026 05:00:00" };
  assert.equal(updateHeadline(auto, failed).kind, "upToDate");
  assert.equal(updateHeadline({ unattended_log_readable: false }, null).kind, "unreadable");
  assert.equal(updateHeadline({}, null).kind, "notChecked");
  assert.equal(updateHeadline({ security_updates_available: 0, lists_refreshed_at: "02-12-2026 05:00:00" }, null).tone, "success");
});

test("a booked restart outranks a needed one, which outranks not knowing", () => {
  assert.equal(restartHeadline({ pendingReboot: { scheduled: true }, rebootRequired: true }).kind, "booked");
  assert.equal(restartHeadline({ rebootRequired: true, pendingRebootFailed: true }).kind, "needed");
  assert.equal(restartHeadline({ pendingRebootFailed: true }).kind, "unknown");
  assert.equal(restartHeadline({}).kind, "notNeeded");
});

test("security update and restart status labels exist in every language", () => {
  for (const l of locales) {
    const tiles = messages[l].settings.maintenance.tiles;
    for (const k of ["updatesLabel", "restartLabel", "installing", "failed", "upToDate", "unreadable", "notChecked", "lastInstall", "restartBooked", "restartNeeded", "restartUnknown", "noRestart"]) {
      assert.ok(tiles[k], `${l}.${k}`);
    }
    assert.match(tiles.lastInstall, /\{when\}/, `${l} lastInstall keeps {when}`);
  }
});

test("there is no obsolete security-only note", () => {
  for (const locale of locales) assert.equal(updates(locale).securityOnlyNote, undefined, locale);
});

test("the waiting count refers to security updates, not all packages", () => {
  assert.match(updates("en").pending, /security update/);
  assert.match(updates("en").upToDate, /No security updates waiting/);

  for (const l of locales) {
    assert.match(updates(l).pending, /\{count, plural,/, `${l}: pending must take a count`);
    assert.ok(updates(l).upToDate.trim().length > 0, `${l}: empty upToDate`);
    assert.doesNotMatch(updates(l).pending, /\{security, plural,/, `${l}: pending still takes security`);
    assert.doesNotMatch(updates(l).pending, /\{total, plural,/, `${l}: pending still takes total`);
  }
});

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, within } = await import("@testing-library/react");

describe("Server maintenance", () => {
  let maintenance;
  const en = messages.en;
  const { reboot, tiles } = en.settings.maintenance;

  before(async () => {
    maintenance = await loadComponent("tests/support/services-maintenance-harness.jsx", {
      "@/lib/api/client": "tests/support/services-client-stub.js",
      "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
      "next/navigation": "tests/support/next-navigation-stub.js",
      sonner: "tests/support/sonner-stub.js",
    });
  });
  afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
  });

  function show(props) {
    render(createElement(maintenance.MaintenanceHarness, { messages: en, ...props }));
  }

  test("viewers see only the security count and booked restart without management controls", () => {
    show({
      canManage: false,
      updates: { security_updates_available: 2, updates_available: 17 },
      pendingReboot: { scheduled: true, at: "02-12-2026 07:00:00", seconds_remaining: 90 },
    });
    assert.ok(screen.getByText("2 security updates waiting"));
    assert.ok(screen.getByText(tiles.restartBooked));
    assert.ok(screen.getByText(/^A restart is scheduled for /));
    for (const name of [updates("en").runConfirmSubmit, reboot.action, reboot.cancel]) {
      assert.ok(!screen.queryByRole("button", { name }));
    }
    assert.ok(!screen.queryByRole("switch"));
  });

  test("a running security update disables a second install", () => {
    show({ canManage: true, updates: { security_update: { status: "running" } } });
    assert.ok(screen.getByText(tiles.installing));
    assert.equal(screen.getByRole("button", { name: updates("en").running }).disabled, true);
  });

  test("the restart dialog lets the user choose when and cancel without scheduling anything", (t) => {
    const submit = t.mock.method(maintenance.api, "post");
    show({ canManage: true, rebootRequired: true });
    fireEvent.click(screen.getByRole("button", { name: reboot.action }));
    const dialog = within(screen.getByRole("alertdialog", { name: reboot.confirmTitle }));
    assert.equal(dialog.getByRole("combobox", { name: reboot.when }).textContent, reboot.now);
    assert.ok(dialog.getByRole("button", { name: reboot.confirmSubmit }));
    fireEvent.click(dialog.getByRole("button", { name: reboot.confirmCancel }));
    assert.ok(!screen.queryByRole("alertdialog"));
    assert.equal(submit.mock.callCount(), 0);
  });

  test("the countdown hands a scheduled restart over to the restart screen at zero", (t) => {
    t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: T0 });
    const scheduled = { scheduled: true, at: "02-12-2026 07:00:00" };
    assert.equal(rebootStatusSchema.safeParse(scheduled).success, false);
    show({ canManage: true, pendingReboot: rebootStatusSchema.parse({ ...scheduled, seconds_remaining: 2 }) });
    assert.ok(screen.getByText("Restarting in 2s."));
    assert.ok(!screen.queryByText(en.serverRestart.goingDown.title));
    act(() => t.mock.timers.tick(2000));
    assert.ok(screen.getByText(reboot.imminent));
    assert.ok(screen.getByRole("heading", { name: en.serverRestart.goingDown.title }));
  });
});
