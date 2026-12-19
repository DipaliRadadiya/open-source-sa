import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { apiDuration, parseApiDate } from "../lib/format/api-date.js";
import { backupIsFresh, parseBackupStamp } from "../lib/applications/app-update.js";
import { since } from "../lib/backups/period.js";
import { failureReason } from "../lib/files/bulk-result.js";
import { cronTimeToEpoch, nextRuns, parseCron, wallClockNow } from "../lib/cron-jobs/schedule.js";
import { cronjobSchema } from "../lib/schemas/cronjob.js";
import { updateHeadline } from "../lib/settings/update-headline.js";

// This box runs on UTC, which hides every one of these bugs. Run each case in a
// zone where reading a UTC stamp as local time gives a different answer.
const ORIGINAL_TZ = process.env.TZ;
function inZone(zone) {
  process.env.TZ = zone;
}
afterEach(() => {
  process.env.TZ = ORIGINAL_TZ;
  mock.timers.reset();
});

const iso = (date) => date.toISOString().slice(0, 16);

describe("panel stamps are UTC whatever the browser's zone", () => {
  test("parseApiDate reads DD-MM-YYYY HH:mm:ss as UTC", () => {
    inZone("Asia/Kolkata");
    assert.equal(parseApiDate("19-12-2026 10:00:00").toISOString(), "2026-12-19T10:00:00.000Z");
    inZone("America/New_York");
    assert.equal(parseApiDate("19-12-2026 10:00:00").toISOString(), "2026-12-19T10:00:00.000Z");
    assert.equal(parseApiDate("2026-12-19 10:00:00"), null);
  });

  test("a duration across New York's spring-forward is the real one", () => {
    inZone("America/New_York");
    // 01:59Z–03:01Z is 1h 02m. Read as local time it came out as 2 minutes.
    assert.equal(apiDuration("08-03-2026 01:59:00", "08-03-2026 03:01:00"), "1h 02m");
  });

  test("the update screen's backup age compares instants", () => {
    inZone("Asia/Kolkata");
    const now = Date.parse("2026-12-19T10:00:00Z");
    // 19 hours old: fresh. Read as IST it looked 24h30 old.
    assert.equal(backupIsFresh("18-12-2026 15:00:00", now), true);
    assert.equal(backupIsFresh("2026-12-18 15:00:00", now), true);
    assert.equal(parseBackupStamp("2026-12-18 15:00:00").toISOString(), "2026-12-18T15:00:00.000Z");
    inZone("America/New_York");
    // 26 hours old: stale. Read as New York time it looked 21 hours old.
    assert.equal(backupIsFresh("18-12-2026 08:00:00", now), false);
  });

  test("the latest update outcome is ordered by instant across a DST gap", () => {
    inZone("America/New_York");
    const auto = { unattended_last_run_at: "08-03-2026 03:01:00", unattended_last_result: "success" };
    const manualFailed = { status: "failed", finished_at: "08-03-2026 02:59:00" };
    // The automatic success two minutes later is the latest outcome.
    assert.equal(updateHeadline(auto, manualFailed).kind, "upToDate");
  });
});

describe("backup period filter", () => {
  test("counts back whole UTC days", () => {
    inZone("America/New_York");
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-09T23:25:00Z") });
    assert.equal(since("7"), "2026-03-02");
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-02T00:25:00Z") });
    assert.equal(since("7"), "2026-10-26");
  });
});

describe("bulk file failures", () => {
  test("panel_managed has its own label", () => {
    const t = (key) => `t:${key}`;
    assert.equal(failureReason("panel_managed", t), "t:bulk.reason.panel_managed");
    assert.equal(failureReason("something_new", t), "something_new");
  });
});

describe("cron preview across clock changes", () => {
  const zone = "America/New_York";

  test("a job in the skipped hour runs when the clock jumps", () => {
    const from = wallClockNow(zone, new Date("2026-03-08T06:59:00Z"));
    assert.deepEqual(nextRuns(parseCron("30 2 * * *"), from, 2, zone).map(iso), ["2026-03-08T03:00", "2026-03-09T02:30"]);
  });

  test("several gap times collapse into one run at the jump", () => {
    const from = wallClockNow(zone, new Date("2026-03-08T06:59:00Z"));
    assert.deepEqual(nextRuns(parseCron("*/20 2 * * *"), from, 2, zone).map(iso), ["2026-03-08T03:00", "2026-03-09T02:00"]);
  });

  test("a repeated hour is listed once", () => {
    const from = wallClockNow(zone, new Date("2026-11-01T04:00:00Z"));
    assert.deepEqual(nextRuns(parseCron("30 1 * * *"), from, 2, zone).map(iso), ["2026-11-01T01:30", "2026-11-02T01:30"]);
  });

  test("zones without DST are unchanged", () => {
    const from = wallClockNow("Asia/Kolkata", new Date("2026-12-19T10:00:00Z"));
    const cron = parseCron("0 3 * * *");
    assert.deepEqual(nextRuns(cron, from, 2, "Asia/Kolkata").map(iso), nextRuns(cron, from, 2).map(iso));
  });
});

describe("cron times use the API's ISO fields (row 10)", () => {
  const zone = "America/New_York";

  test("the second 01:30 of a repeated hour is read exactly from its offset", () => {
    // 1 Nov 2026: 01:30 happens at -04:00 and again at -05:00.
    const iso = "2026-11-01T01:30:00-05:00";
    assert.equal(new Date(cronTimeToEpoch(iso, "01-11-2026 01:30:00", zone)).toISOString(), "2026-11-01T06:30:00.000Z");
  });

  test("an older panel without the ISO field falls back to the d-m-Y text", () => {
    assert.equal(new Date(cronTimeToEpoch(null, "28-09-2026 10:31:00", "Asia/Kolkata")).toISOString(), "2026-09-28T05:01:00.000Z");
    assert.equal(new Date(cronTimeToEpoch(undefined, "28-09-2026 10:31:00", "Asia/Kolkata")).toISOString(), "2026-09-28T05:01:00.000Z");
  });

  test("an ISO value without an offset is not trusted", () => {
    inZone("Asia/Kolkata");
    assert.equal(new Date(cronTimeToEpoch("2026-09-28T10:31:00", "28-09-2026 10:31:00", "Asia/Kolkata")).toISOString(), "2026-09-28T05:01:00.000Z");
  });

  test("nothing usable gives null", () => {
    assert.equal(cronTimeToEpoch(null, null, zone), null);
  });

  test("the schema keeps the ISO fields", () => {
    const job = cronjobSchema.parse({
      id: 1, name: "a", username: "u", command: "c", expression: "* * * * *", active: true,
      next_run_at_iso: "2026-07-30T03:00:00+05:30",
      last_run: { status: "succeeded", started_at_iso: "2026-07-30T02:59:00+05:30", finished_at_iso: "2026-07-30T03:00:00+05:30" },
    });
    assert.equal(job.next_run_at_iso, "2026-07-30T03:00:00+05:30");
    assert.equal(job.last_run.started_at_iso, "2026-07-30T02:59:00+05:30");
    assert.equal(job.last_run.finished_at_iso, "2026-07-30T03:00:00+05:30");
  });
});
