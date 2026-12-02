import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { updateHeadline, restartHeadline } from "../lib/settings/update-headline.js";

// 2 Dec redesign of Settings → Updates & restart (Krishna: easy to scan, no uneven sections).
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const card = read("components/settings/maintenance-card.jsx");
const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];

test("the newer of 'last check' and 'last install' decides — no '1 waiting' beside 'none were waiting'", () => {
  // .111: check 7 h ago said 1 waiting, a manual install 3 h ago found nothing.
  const updates = { security_updates_available: 1, lists_refreshed_at: "02-12-2026 02:00:00" };
  const run = { status: "succeeded", finished_at: "02-12-2026 06:00:00", packages_upgraded: 0 };
  assert.equal(updateHeadline(updates, run).kind, "upToDate");
  // A check after the install is the newer fact again.
  assert.deepEqual(
    { kind: updateHeadline({ ...updates, lists_refreshed_at: "02-12-2026 07:00:00" }, run).kind, count: updateHeadline({ ...updates, lists_refreshed_at: "02-12-2026 07:00:00" }, run).count },
    { kind: "waiting", count: 1 },
  );
});

test("every update state has its own headline", () => {
  assert.equal(updateHeadline({}, { status: "running" }).kind, "installing");
  assert.equal(updateHeadline({ unattended_last_run_at: "02-12-2026 05:00:00", unattended_last_result: "failed" }, null).kind, "failed");
  assert.equal(updateHeadline({}, { status: "failed", finished_at: "02-12-2026 05:00:00" }).kind, "failed");
  // The newer of two installs decides: an automatic success after a failed manual run is not a failure.
  assert.equal(
    updateHeadline({ unattended_last_run_at: "02-12-2026 06:00:00", unattended_last_result: "success", lists_refreshed_at: "02-12-2026 01:00:00" }, { status: "failed", finished_at: "02-12-2026 05:00:00" }).kind,
    "upToDate",
  );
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

test("one card per topic: status label, one detail line and the action in each header", () => {
  assert.doesNotMatch(card, /function ManualSection|<ManualSection|function UpdateStatus/, "the separate Manual restart card and status strip are gone");
  assert.match(card, /<UpdatesSection updates=\{updates\} canManage=\{canManage\} \/>\s*<RestartSection/);
  for (const action of ["install", "restartNow"]) assert.match(card, new RegExp(`headerAction=\\{${action}\\}`));
  assert.equal((card.match(/badge=\{<Badge variant=\{BADGE\[head\.tone\]\} className="h-auto font-normal whitespace-normal">/g) ?? []).length, 2);
});

test("rows are even: two tiles first, fields filling the width (2 daily, 3 weekly/monthly)", () => {
  assert.doesNotMatch(card, /toggle\s*\n\s*wide/, "the schedule switch is a half tile, beside Next restart");
  assert.match(card, /<div data-setting-row="" className="flex items-start gap-3 rounded-xl border bg-muted\/20 p-4 dark:bg-input\/20">/);
  assert.match(card, /frequency === "daily" \? "@3xl\/section:grid-cols-2" : "@3xl\/section:grid-cols-3"/);
  for (const key of ["schedule.dayOfWeekHint", "schedule.dayOfMonthHint", "schedule.whenHint", "updates.rebootTimeHint"]) {
    assert.match(card, new RegExp(`info=\\{t\\("${key.replace(".", "\\.")}"`), `${key} sits behind the (i) icon so the inputs line up`);
  }
  // On a narrow card the header action takes its own line instead of squeezing the status text.
  assert.match(read("components/settings/setting-row.jsx"), /@max-md\/section:basis-full @max-md\/section:pl-12/);
});

test("Restart server asks when inside its dialog, and booked times read like the rest of the panel", () => {
  const dialog = card.slice(card.indexOf("<ConfirmDialog\n        open={confirming}"));
  assert.match(dialog, /REBOOT_DELAY_OPTIONS\.map/);
  assert.match(card, /t\("reboot\.pendingAt", \{ at: bookedAtText \}\)/);
  assert.match(card, /t\("reboot\.scheduledAt", \{ at: format\.dateTime\(at,/);
});

test("the new labels exist in every language", () => {
  for (const l of LOCALES) {
    const tiles = JSON.parse(read(`messages/${l}.json`)).settings.maintenance.tiles;
    for (const k of ["updatesLabel", "restartLabel", "installing", "failed", "upToDate", "unreadable", "notChecked", "lastInstall", "restartBooked", "restartNeeded", "restartUnknown", "noRestart"]) {
      assert.ok(tiles[k], `${l}.${k}`);
    }
    assert.match(tiles.lastInstall, /\{when\}/, `${l} lastInstall keeps {when}`);
  }
});
