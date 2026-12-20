import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, test } from "node:test";
import { unrestorableReason } from "../lib/applications/environment-history.js";
import { classify } from "../lib/backups/coverage-state.js";
import { hasNoDatabase } from "../lib/backups/database-availability.js";
import { DISMISSED_RESTORES_COOKIE, parseDismissedRestores } from "../lib/backups/dismissed-restores.js";
import {
  DEFAULT_TYPE,
  frequencyLabel,
  historySpan,
  minuteOf,
  orderedTypes,
  scheduledFrequencies,
  timeUsage,
  withMinute,
} from "../lib/backups/frequency.js";
import { isBackupQueued, newestBackupId, queuedApplications } from "../lib/backups/queued.js";
import { backupFailureText } from "../lib/backups/reason.js";
import { backupTargetKey, isRetryable, newestBackupIds } from "../lib/backups/retry-eligibility.js";
import { scheduleWhen } from "../lib/backups/schedule-time.js";
import { backupTypeLabel } from "../lib/backups/type-label.js";
import { blocksVolumesOnly, withoutVolumesOnly } from "../lib/backups/volume-availability.js";
import { connectionAddress } from "../lib/databases/connection-parts.js";
import { runErrorText, stagingRunSchema } from "../lib/schemas/application-staging.js";
import {
  BACKUP_DEFAULT_TIME,
  BACKUP_SUCCEEDED,
  backupHasArchive,
  backupSchema,
  backupTargetFormSchema,
  backupTargetOptionsSchema,
  backupTargetResponseSchema,
  restorableTypes,
} from "../lib/schemas/backup.js";
import { importSchema } from "../lib/schemas/database.js";
import { PER_PAGE_OPTIONS } from "../lib/schemas/user.js";
import { loadComponent } from "./support/dom.mjs";

describe("Backup coverage", () => {
  const daily = { enabled: true, frequency: "daily" };

  test("a schedule whose last run failed is not protection", () => {
    assert.equal(classify(daily, { status: "failed" }), "failing");
  });

  test("a healthy schedule is protected", () => {
    assert.equal(classify(daily, { status: "verified" }), "protected");
    assert.equal(classify(daily, { status: "running" }), "protected");
    assert.equal(classify(daily, null), "protected", "configured but not yet run");
  });

  test("paused outranks the last run either way", () => {
    assert.equal(classify({ ...daily, enabled: false }, { status: "failed" }), "paused");
    assert.equal(classify({ enabled: true, frequency: "manual" }, { status: "verified" }), "paused");
  });

  test("no target at all is unprotected", () => {
    assert.equal(classify(null, { status: "verified" }), "unprotected");
  });

  test("a failing site counts against the exposed total", () => {
    const rows = [
      { state: classify(daily, { status: "verified" }) },
      { state: classify(daily, { status: "failed" }) },
      { state: classify(null, null) },
    ];
    const total = rows.length;
    const protectedCount = rows.filter((r) => r.state === "protected").length;
    assert.equal(total - protectedCount, 2, "failing and unprotected are both exposed");
  });

  test("a paused schedule says so; manual and running ones do not", () => {
    const paused = (f) => `Paused: ${f}`;
    assert.equal(frequencyLabel({ enabled: false, frequency: "daily", frequency_title: "Daily" }, paused), "Paused: Daily");
    assert.equal(frequencyLabel({ enabled: true, frequency: "daily", frequency_title: "Daily" }, paused), "Daily");
    assert.equal(frequencyLabel({ enabled: false, frequency: "manual", frequency_title: "Manual only" }, paused), "Manual only");
    assert.equal(frequencyLabel(null, paused), undefined);
  });
});

describe("Schedule and retention", () => {
  const OPTIONS = {
    frequencies: [
      { value: "manual", label: "Manual only", time: null, hint: "Runs only when you start it." },
      { value: "hourly", label: "Every hour", time: "minute", hint: "Runs every hour, at the chosen minute." },
      { value: "every_3_hours", label: "Every 3 hours", time: "time", hint: "Runs at the chosen time and every 3 hours around the clock." },
      { value: "every_6_hours", label: "Every 6 hours", time: "time", hint: "Runs at the chosen time and every 6 hours around the clock." },
      { value: "every_12_hours", label: "Every 12 hours", time: "time", hint: "Runs at the chosen time and 12 hours later." },
      { value: "daily", label: "Daily", time: "time", hint: "Runs once a day at the chosen time." },
      { value: "weekly", label: "Weekly", time: "time", hint: "Runs every Sunday at the chosen time." },
      { value: "monthly", label: "Monthly", time: "time", hint: "Runs on the 1st of each month at the chosen time." },
    ],
    default_frequency: "daily",
    types: [
      { value: "filesystem", label: "Files" },
      { value: "database", label: "Database" },
      { value: "full", label: "Files and database" },
    ],
    retention: { min: 1, max: 365 },
    timezone: "UTC",
  };

  const valid = {
    application_id: 1,
    storage_destination_id: 2,
    type: "full",
    retention_count: 7,
    frequency: "hourly",
    schedule_time: "14:30",
    enabled: true,
  };

  test("the options schema accepts a server schedule and retention limits", () => {
    assert.equal(backupTargetOptionsSchema.safeParse(OPTIONS).success, true);
  });

  test("the form accepts every frequency the API offers, and nothing else", () => {
    const schema = backupTargetFormSchema(OPTIONS);
    for (const { value } of OPTIONS.frequencies) {
      assert.equal(schema.safeParse({ ...valid, frequency: value }).success, true, value);
    }
    assert.equal(schema.safeParse({ ...valid, frequency: "fortnightly" }).success, false);
    assert.equal(backupTargetFormSchema(null).safeParse(valid).success, false);
  });

  test("retention bounds come from the API", () => {
    const schema = backupTargetFormSchema({ ...OPTIONS, retention: { min: 2, max: 10 } });
    assert.equal(schema.safeParse({ ...valid, retention_count: 1 }).success, false);
    assert.equal(schema.safeParse({ ...valid, retention_count: 10 }).success, true);
    assert.equal(schema.safeParse({ ...valid, retention_count: 11 }).success, false);
  });

  test("hourly uses minutes, other schedules use a time, and manual has no picker", () => {
    assert.equal(timeUsage(OPTIONS, "hourly"), "minute");
    assert.equal(timeUsage(OPTIONS, "every_6_hours"), "time");
    assert.equal(timeUsage(OPTIONS, "manual"), null);
    assert.equal(timeUsage(null, "daily"), undefined);
    assert.deepEqual(scheduledFrequencies(OPTIONS).map((f) => f.value), [
      "hourly", "every_3_hours", "every_6_hours", "every_12_hours", "daily", "weekly", "monthly",
    ]);
  });

  test("retention is described in hours below a day", () => {
    assert.deepEqual(historySpan("hourly", 7), { unit: "hours", amount: 7 });
    assert.deepEqual(historySpan("every_3_hours", 4), { unit: "hours", amount: 12 });
    assert.deepEqual(historySpan("every_12_hours", 7), { unit: "days", amount: 4 });
    assert.deepEqual(historySpan("weekly", 4), { unit: "days", amount: 28 });
    assert.equal(historySpan("something_new", 4), null);
  });

  test("the minute picker changes only the minute", () => {
    assert.equal(minuteOf("14:30"), "30");
    assert.equal(withMinute("14:30", "5"), "14:05");
    assert.equal(withMinute("14:30", "99"), "14:59");
    assert.equal(withMinute("", "7"), "00:07");
  });

  test("the full backup is offered first", () => {
    assert.deepEqual(orderedTypes(OPTIONS).map((t) => t.value), ["full", "filesystem", "database"]);
  });

  test("an hourly schedule is shown as a minute, never as one of its hours", () => {
    const format = { dateTime: (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` };
    assert.deepEqual(scheduleWhen({ frequency: "hourly", schedule_time: "14:30" }, OPTIONS, format), { minute: "30" });
    assert.deepEqual(scheduleWhen({ frequency: "daily", schedule_time: "02:00" }, OPTIONS, format), { time: "2:00" });
    assert.equal(scheduleWhen({ frequency: "manual", schedule_time: "02:00" }, OPTIONS, format), null);
    assert.equal(scheduleWhen({ frequency: "daily", schedule_time: "02:00" }, null, format), null);
  });

  const timeError = (value) => {
    const result = backupTargetFormSchema(null).shape.schedule_time.safeParse(value);
    return result.success ? null : result.error.issues[0].message;
  };

  test("accepts 24-hour times the API would accept", () => {
    for (const value of ["00:00", "02:00", "09:05", "14:30", "23:59"]) {
      assert.equal(timeError(value), null, value);
    }
  });

  test("refuses anything the backend's date_format would refuse", () => {
    for (const value of ["24:00", "2:00", "02:60", "0200", "2 pm", "02:00:00", ""]) {
      assert.equal(timeError(value), "scheduleTime", JSON.stringify(value));
    }
  });

  test("the default matches the hour the backend falls back to", () => {
    assert.equal(BACKUP_DEFAULT_TIME, "02:00");
    assert.equal(timeError(BACKUP_DEFAULT_TIME), null);
  });
});

describe("Hosted and container backup types", () => {
  const OPTIONS = backupTargetOptionsSchema.parse({
    frequencies: [{ value: "daily", label: "Daily", time: "time" }],
    default_frequency: "daily",
    types: [
      { value: "filesystem", label: "Files", family: "hosted" },
      { value: "database", label: "Database", family: "hosted" },
      { value: "full", label: "Files and database", family: "hosted" },
      { value: "volumes", label: "Volumes", family: "container" },
      { value: "config", label: "Compose and config", family: "container" },
      { value: "volumes_config", label: "Volumes, compose and config", family: "container" },
    ],
    retention: { min: 1, max: 365 },
  });

  test("the options schema preserves the backup family", () => {
    assert.equal(OPTIONS.types.find((t) => t.value === "volumes").family, "container");
  });

  test("a WordPress-style site is offered only the hosted types, full first", () => {
    assert.deepEqual(orderedTypes(OPTIONS, false).map((t) => t.value), ["full", "filesystem", "database"]);
  });

  test("a Docker site is offered only the container types, volumes and config first", () => {
    assert.deepEqual(orderedTypes(OPTIONS, true).map((t) => t.value), ["volumes_config", "volumes", "config"]);
    assert.equal(DEFAULT_TYPE.container, "volumes_config");
  });

  test("an older API without `family` still offers the hosted types", () => {
    const legacy = { types: [{ value: "full", label: "Full" }, { value: "database", label: "DB" }] };
    assert.deepEqual(orderedTypes(legacy, false).map((t) => t.value), ["full", "database"]);
    assert.deepEqual(orderedTypes(legacy, true), []);
  });

  test("database availability is unknown until an application is selected", () => {
    assert.equal(hasNoDatabase({ 5: 0 }, true, ""), null);
    assert.equal(hasNoDatabase({ 5: 0 }, true, 5), true);
  });

  test("only a known 'no volumes' blocks Volumes; unknown stays silent", () => {
    assert.equal(blocksVolumesOnly(false), true);
    assert.equal(blocksVolumesOnly(true), false);
    assert.equal(blocksVolumesOnly(null), false);
    assert.equal(blocksVolumesOnly(undefined), false);
  });

  test("a saved Volumes target of a site with none moves to the one that works", () => {
    assert.equal(withoutVolumesOnly("volumes", false), "volumes_config");
    assert.equal(withoutVolumesOnly("volumes", null), "volumes");
    assert.equal(withoutVolumesOnly("volumes", true), "volumes");
    assert.equal(withoutVolumesOnly("volumes_config", false), "volumes_config");
    assert.equal(withoutVolumesOnly("config", false), "config");
  });

  test("has_volumes survives the response schema, and an older API reads as unknown", () => {
    assert.equal(backupTargetResponseSchema.parse({ backup_target: null, has_volumes: false }).has_volumes, false);
    assert.equal(backupTargetResponseSchema.parse({ backup_target: null, has_volumes: true }).has_volumes, true);
    assert.equal(backupTargetResponseSchema.parse({ backup_target: null }).has_volumes, null);
  });
});

describe("Queue tracking", () => {
  const backup = (id, status) => ({ id, status });

  test("nothing is queued until a run is started", () => {
    assert.equal(isBackupQueued([backup(4, "failed")], null), false);
    assert.equal(isBackupQueued([], null), false);
  });

  test("queued while the list has not grown past the click", () => {
    const before = [backup(4, "failed")];
    const queuedAfter = newestBackupId(before);
    assert.equal(queuedAfter, 4);
    assert.equal(isBackupQueued(before, queuedAfter), true);
  });

  test("a site with no history at all still shows the wait", () => {
    assert.equal(newestBackupId([]), 0);
    assert.equal(isBackupQueued([], 0), true);
    assert.equal(isBackupQueued([backup(1, "pending")], 0), false);
  });

  test("the wait ends when the worker's row appears", () => {
    const queuedAfter = 4;
    assert.equal(isBackupQueued([backup(5, "pending"), backup(4, "failed")], queuedAfter), false);
  });

  test("a run that finished between two polls still ends the wait", () => {
    // HTTP 202 returns no backup ID, and the first poll may already see a finished job.
    assert.equal(isBackupQueued([backup(5, "verified"), backup(4, "failed")], 4), false);
    assert.equal(isBackupQueued([backup(5, "failed"), backup(4, "failed")], 4), false);
  });

  test("malformed IDs do not hide the latest numeric backup ID", () => {
    assert.equal(newestBackupId([backup(3, "failed"), { id: null }, { id: "x" }]), 3);
    assert.equal(newestBackupId([{ id: "7" }, backup(2, "failed")]), 7);
  });

  const row = (id, app) => ({ id, application_id: app });

  test("one site's new run does not end another site's wait", () => {
    const backups = [row(9, 2), row(4, 5)];
    const started = { 2: 9, 5: 4 };
    assert.deepEqual(queuedApplications(backups, started).sort(), ["2", "5"]);

    assert.deepEqual(queuedApplications([row(10, 2), row(9, 2), row(4, 5)], started), ["5"]);
  });

  test("a site with no rows in the current page still waits", () => {
    assert.deepEqual(queuedApplications([row(4, 5)], { 7: 0 }), ["7"]);
  });

  test("nothing started means nothing queued", () => {
    assert.deepEqual(queuedApplications([row(9, 2)], {}), []);
  });

  test("rows without an application are ignored, not counted as newest", () => {
    assert.deepEqual(queuedApplications([{ id: 99 }, row(4, 5)], { 5: 4 }), ["5"]);
  });

  test("clearing the queue marker prevents deletion from restarting the wait", () => {
    // Deletion can make the newest ID fall back below a stale queue marker.
    const mark = newestBackupId([backup(5, "verified"), backup(4, "verified")]);
    assert.equal(mark, 5);

    const arrived = [backup(6, "running"), backup(5, "verified"), backup(4, "verified")];
    assert.equal(isBackupQueued(arrived, mark), false, "the wait should end when a newer id appears");

    const deleted = [backup(5, "verified"), backup(4, "verified")];
    assert.equal(isBackupQueued(deleted, mark), true, "the state the panel must no longer be able to reach");
    assert.equal(isBackupQueued(deleted, null), false, "a dropped mark cannot re-arm");
  });
});

describe("Retry eligibility", () => {
  const app = (id, status, application_id = 1) => ({ id, status, application_id });

  // A retry creates a new backup without changing the failed row.
  test("on one target's own list, only the newest failed row is retryable", () => {
    const rows = [app(12, "verified"), app(11, "failed"), app(10, "failed")];
    assert.equal(isRetryable(rows[1], rows), false, "a newer backup exists");
    assert.equal(isRetryable(rows[2], rows), false);
    const failedNewest = [app(13, "failed"), ...rows];
    assert.equal(isRetryable(failedNewest[0], failedNewest), true, "the newest one failed");
    assert.equal(isRetryable(app(14, "verified"), [app(14, "verified")]), false, "not failed");
  });

  test("on a mixed list another site's newer backup does not count", () => {
    const rows = [app(20, "verified", 2), app(19, "failed", 1), { id: 18, status: "failed", database_id: 7 }];
    assert.equal(isRetryable(rows[1], rows), true);
    assert.equal(isRetryable(rows[2], rows), true);
    assert.equal(backupTargetKey(rows[2]), "database:7");
    assert.equal(backupTargetKey({ id: 1, status: "failed" }), null);
    // Archived rows have no target to compare against.
    assert.equal(isRetryable({ id: 1, status: "failed" }, rows), true);
  });

  test("coverage identifies newer backups missing from a filtered page", () => {
    const page2 = [app(5, "failed")];
    const known = newestBackupIds({
      applications: [{ application_id: 1, last_backup: { id: 9 } }],
      databases: [{ database: { id: 7 }, lastBackup: { id: 30 } }],
    });
    assert.equal(known.get("application:1"), 9);
    assert.equal(isRetryable(page2[0], page2, known), false, "site 1's newest is id 9, not on this page");
    assert.equal(isRetryable(app(9, "failed"), [], known), true);
    // The client component receives the lookup as a plain object.
    assert.equal(isRetryable(app(9, "failed"), [], Object.fromEntries(known)), true);
    assert.equal(isRetryable({ id: 29, status: "failed", database_id: 7 }, [], Object.fromEntries(known)), false);
  });
});

describe("Backup history and restoration", () => {
  test("only a completed backup has an archive", () => {
    assert.equal(backupHasArchive(BACKUP_SUCCEEDED), true);
    for (const status of ["failed", "pending", "running", "verifying"]) {
      assert.equal(backupHasArchive(status), false, status);
    }
  });

  test("the backup schema preserves the server's permission to clear a stuck run", () => {
    const backup = backupSchema.parse({ id: 1, type: "full", status: "running", clearable: true, is_stale: true });
    assert.equal(backup.clearable, true);
  });

  test("a failed upload names what the storage said", () => {
    const b = { reason_title: "The archive could not be uploaded.", error_class_title: "The destination rejected the credentials." };
    assert.equal(backupFailureText(b, "x"), "The destination rejected the credentials. The archive could not be uploaded.");
    assert.equal(backupFailureText({ reason_title: "backup.errors.nope" }, "Unknown"), "Unknown");
  });

  test("only positive restore IDs are read from the dismissal cookie", () => {
    assert.deepEqual(parseDismissedRestores("3,x,17,,0,-2"), [3, 17]);
    assert.deepEqual(parseDismissedRestores(undefined), []);
    assert.equal(DISMISSED_RESTORES_COOKIE, "sv_dismissed_restores");
  });

  test("a full backup with no database offers its files only", () => {
    assert.deepEqual(restorableTypes("full", false), ["filesystem"]);
    assert.deepEqual(restorableTypes("full", true), ["full", "filesystem", "database"]);
    assert.deepEqual(restorableTypes("full"), ["full", "filesystem", "database"]);
    assert.deepEqual(restorableTypes("full", null), ["full", "filesystem", "database"]);
    assert.deepEqual(restorableTypes("filesystem", false), ["filesystem"]);
  });

  test("a list row says Files only for a full backup with no database", () => {
    const t = (key) => `t:${key}`;
    assert.equal(backupTypeLabel({ type: "full", type_title: "Files and database", has_database: false }, t), "t:types.filesystem");
    assert.equal(backupTypeLabel({ type: "full", type_title: "Files and database", has_database: true }, t), "Files and database");
    assert.equal(backupTypeLabel({ type: "full", type_title: "Files and database" }, t), "Files and database");
  });
});

describe("Safety copies", () => {
  test("import history distinguishes an explicit opt-out from an unknown safety-copy choice", () => {
    assert.equal(importSchema.parse({ id: 1, status: "failed", safety_copy: false }).safety_copy, false);
    assert.equal(importSchema.parse({ id: 1, status: "completed" }).safety_copy, undefined);
  });

  test("a database connection can be displayed even without its connection string", () => {
    const connection = { host: "127.0.0.1", port: 3306, database: "x" };
    assert.deepEqual(connectionAddress({ connection_string: null, connection }), { host: "127.0.0.1", port: "3306" });
    assert.equal(connectionAddress({ connection_string: "mysql://u@db.example:3307/x", connection }).protocol, "mysql");
  });

  test("the staging run keeps safety_copy", () => {
    assert.equal(stagingRunSchema.parse({ id: 1, kind: "push", status: "succeeded", safety_copy: false }).safety_copy, false);
  });

  test("a .env change saved without a copy is not called the first save", () => {
    assert.equal(unrestorableReason({ backup: null, restorable: false, safety_copy: false }), "noCopy");
    assert.equal(unrestorableReason({ backup: null, restorable: false }), "first");
  });

  test("a staging run refused for space shows the field's sentence", () => {
    const sentence = "Not enough free disk space on the server for the safety copy of the database. Free up space, or turn off the safety copy.";
    assert.equal(runErrorText({ message: "The given data was invalid.", errors: { safety_copy: [sentence] } }), sentence);
    assert.equal(runErrorText({ message: "Backup failed" }), "Backup failed");
    // The API attaches insufficient disk space errors to mode.
    const files = "There is not enough free disk space on the server to copy this application's files.";
    assert.equal(runErrorText({ message: "The given data was invalid.", errors: { mode: [files] } }), files);
    assert.equal(runErrorText(null), null);
  });
});

describe("Backup list requests", () => {
  let queries;
  let server;

  before(async () => {
    const stub = "tests/support/backups-server-stub.js";
    queries = await loadComponent("lib/backups/get-backups.js", {
      "@/lib/api/read": stub,
      "@/lib/applications/get-applications": stub,
      "next/headers": stub,
    });
  });

  beforeEach(() => {
    server = {};
    globalThis.__backupsServer = server;
  });

  afterEach(() => {
    delete globalThis.__backupsServer;
  });

  async function perPage(value) {
    await queries.getBackups({ per_page: value });
    return server.request.searchParams.per_page;
  }

  test("the four offered sizes pass through", async () => {
    for (const n of PER_PAGE_OPTIONS) assert.equal(await perPage(String(n)), n);
  });

  test("a size the API would refuse falls back instead of failing the page", async () => {
    assert.equal(await perPage("999"), 10);
    assert.equal(await perPage("abc"), 10);
    assert.equal(await perPage("-5"), 10);
  });

  test("a size the API accepts but the selector does not offer falls back", async () => {
    assert.equal(await perPage("7"), 10);
  });

  test("absent resolves to the selector's own default, not the API's", async () => {
    // The API defaults to 20 rows while the selector defaults to 10.
    assert.equal(await perPage(undefined), PER_PAGE_OPTIONS[0]);
    assert.equal(await perPage(null), PER_PAGE_OPTIONS[0]);
    assert.equal(await perPage(undefined), 10);
  });

  test("a number from our own code is left alone", async () => {
    // The restore check requests five rows independently of the page-size selector.
    assert.equal(await perPage(5), 5);
    assert.equal(await perPage(100), 100);
  });

  test("absent or invalid sizes use the last selection from any list", async () => {
    server.perPage = "20";
    assert.equal(await perPage(undefined), 20);
    assert.equal(await perPage("999"), 20);
    assert.equal(await perPage("50"), 50);
    assert.equal(await perPage(5), 5);
  });

  test("coverage filters the requested page but keeps the server-wide totals", async () => {
    server.response = { meta: { matched: 12, total: 45, protected: 24, unprotected: 21, current_page: 2 } };
    const coverage = await queries.getBackupCoverage({
      page: "2", per_page: "10", search: "shop", state: "unprotected", type: "full",
    });
    assert.equal(server.request.path, "/backup-targets");
    assert.deepEqual(server.request.searchParams, {
      page: "2", per_page: 10, search: "shop", "filter[protected]": 0, "filter[type]": "full",
    });
    assert.equal(coverage.meta.total, 12);
    assert.equal(coverage.total, 45);
    assert.equal(coverage.protected, 24);

    await queries.getBackupCoverage({ state: "failing", type: "invalid" });
    assert.equal(server.request.searchParams["filter[state]"], "failing");
    assert.equal(server.request.searchParams["filter[type]"], undefined);
  });

  test("backup, archive, restore and coverage queries forward Docker types but reject unknown types", async () => {
    for (const query of [
      queries.getBackups,
      (params) => queries.getBackups({ ...params, archived: true }),
      queries.getRestores,
      queries.getBackupCoverage,
    ]) {
      for (const type of ["volumes_config", "volumes", "config", "unknown"]) {
        await query({ type });
        assert.equal(server.request.searchParams["filter[type]"], type === "unknown" ? undefined : type);
      }
    }
  });
});
