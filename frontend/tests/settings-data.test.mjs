import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { locales } from "../i18n/routing.js";
import { hasKeepChoice, keepOptions, reclaimableFor, sizeFor } from "../lib/disk-cleaner/keep-days.js";
import { clockTimeOf } from "../lib/disk-cleaner/next-run.js";
import { timezoneLabel } from "../lib/format/timezone.js";
import { backupTargetSchema } from "../lib/schemas/backup.js";
import { cleanerPreviewSchema, cleanerRunSchema, cleanerScheduleSchema } from "../lib/schemas/disk-cleaner.js";
import {
  redisSettingsSchema,
  securityUpdateRunResponseSchema,
  settingsResponseSchema,
  settingsSchema,
} from "../lib/schemas/settings.js";
import { memoryBytes, memoryInput } from "../lib/settings/redis-memory.js";
import { phpTimezoneOptionsWith, timezoneOptions, timezoneOptionsWith } from "../lib/settings/timezone-options.js";

const messagesFor = (locale) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));

test("the settings schema accepts each server configuration group", () => {
  const expected = ["general", "security", "updates", "reboot_schedule", "redis", "swap"];
  assert.deepEqual(expected.filter((key) => !(key in settingsSchema.shape)), []);
});

test("a real API payload survives the parse intact", () => {
  const parsed = settingsResponseSchema.safeParse({
    settings: {
      general: {
        timezone: "Etc/UTC",
        ntp: true,
        clock_synchronized: true,
        hostname: "panel.example",
      },
      redis: {
        maxmemory: "0",
        maxmemory_policy: "noeviction",
        has_password: true,
        password_manageable: true,
        running: true,
      },
    },
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.settings.general.hostname, "panel.example");
  assert.equal(parsed.data.settings.redis.running, true);
});

test("unknown settings groups are ignored", () => {
  const parsed = settingsResponseSchema.safeParse({
    settings: {
      general: {
        timezone: "Etc/UTC",
        ntp: true,
        clock_synchronized: true,
        hostname: "box",
      },
      invented_group: { a: 1 },
    },
  });

  assert.equal(parsed.success, true);
  assert.equal("invented_group" in parsed.data.settings, false);
});

test("a failed run carries its log excerpt through the parse", () => {
  const parsed = settingsResponseSchema.safeParse({
    settings: {
      updates: {
        security_updates_enabled: true,
        auto_reboot: false,
        reboot_time: "02:00",
        unattended_last_result: "failed",
        unattended_last_error: "Could not fetch archives",
        unattended_last_log: "ERROR Could not fetch archives",
        unattended_last_log_truncated: true,
        unattended_log_readable: true,
      },
    },
  });

  assert.equal(parsed.success, true);
  assert.equal(
    parsed.data.settings.updates.unattended_last_log,
    "ERROR Could not fetch archives",
  );
  assert.equal(
    parsed.data.settings.updates.unattended_last_log_truncated,
    true,
  );
});

test("a log nobody could read is not the same as a box that never ran one", () => {
  const unreadable = settingsResponseSchema.safeParse({
    settings: {
      updates: {
        security_updates_enabled: true,
        auto_reboot: false,
        reboot_time: "02:00",
        unattended_log_readable: false,
      },
    },
  });

  assert.equal(unreadable.success, true);
  assert.equal(unreadable.data.settings.updates.unattended_log_readable, false);

  const older = settingsResponseSchema.safeParse({
    settings: {
      updates: {
        security_updates_enabled: true,
        auto_reboot: false,
        reboot_time: "02:00",
      },
    },
  });

  assert.equal(older.success, true);
  assert.equal(older.data.settings.updates.unattended_log_readable, true);
  assert.equal(
    older.data.settings.updates.unattended_last_log_truncated,
    false,
  );
});

test("a security update run arrives intact on the settings payload", () => {
  const parsed = settingsResponseSchema.safeParse({
    settings: {
      updates: {
        security_updates_enabled: true,
        auto_reboot: false,
        reboot_time: "02:00",
        security_update: {
          id: 7,
          status: "running",
          output: "Packages that will be upgraded: curl",
        },
      },
    },
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.settings.updates.security_update.id, 7);
  assert.equal(parsed.data.settings.updates.security_update.status, "running");
});

test("a finished run keeps the facts the card reports", () => {
  const parsed = securityUpdateRunResponseSchema.safeParse({
    security_update: {
      id: 8,
      status: "succeeded",
      reason: null,
      packages_upgraded: 3,
      reboot_required_after: true,
      output: "All upgrades installed",
      finished_at_human: "2 minutes ago",
    },
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.security_update.packages_upgraded, 3);
  assert.equal(parsed.data.security_update.reboot_required_after, true);
});

test("no run at all is a legitimate answer, not a parse failure", () => {
  const parsed = securityUpdateRunResponseSchema.safeParse({
    security_update: null,
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.security_update, null);
});

test("a run whose output was withheld still parses", () => {
  // The API sends null output to viewers who can't manage settings.
  const parsed = securityUpdateRunResponseSchema.safeParse({
    security_update: { id: 9, status: "running", output: null },
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.security_update.output, null);
});

// Null means the Redis configuration couldn't be read, not that no password is set.
const UNREADABLE = {
  maxmemory: "0",
  maxmemory_policy: "noeviction",
  has_password: null,
  password_manageable: true,
  running: true,
  memory_used: null,
  memory_used_human: null,
};

test("an unreadable Redis config does not take down the settings page", () => {
  assert.equal(redisSettingsSchema.safeParse(UNREADABLE).success, true);

  const whole = settingsResponseSchema.safeParse({
    settings: {
      general: { timezone: "Etc/UTC", ntp: true, clock_synchronized: true, hostname: "h" },
      redis: UNREADABLE,
    },
    last_changed: {},
  });
  assert.equal(whole.success, true);
});

test("the three password states stay distinguishable", () => {
  const p = (v) => redisSettingsSchema.parse({ ...UNREADABLE, has_password: v }).has_password;
  assert.equal(p(true), true);
  assert.equal(p(false), false);
  assert.equal(p(null), null);
});

test("the stored password is accepted when the server sends it", () => {
  const parsed = redisSettingsSchema.parse({ ...UNREADABLE, has_password: true, password: "test-only" });
  assert.equal(parsed.password, "test-only");
  // The API also returns null when the caller can't view the password.
  assert.equal(redisSettingsSchema.parse({ ...UNREADABLE, password: null }).password, null);
  assert.equal(redisSettingsSchema.parse(UNREADABLE).password ?? null, null);
});

test("Redis shows its limit in words a person uses, not raw bytes", () => {
  assert.equal(memoryInput("268435456"), "256mb");
  assert.equal(memoryInput("1073741824"), "1gb");
  assert.equal(memoryInput("0"), "0");
  assert.equal(memoryInput("256mb"), "256mb");
  assert.equal(memoryInput("1000"), "1000", "not a whole unit: left as it is");
  assert.equal(memoryBytes("256mb"), 268435456);
  assert.equal(memoryBytes("nonsense"), null);
});

test("every locale names all eight Redis policies in plain words", () => {
  const POLICIES = ["noeviction", "allkeys-lru", "allkeys-lfu", "allkeys-random", "volatile-lru", "volatile-lfu", "volatile-random", "volatile-ttl"];
  for (const locale of locales) {
    const redis = messagesFor(locale).settings.performance.redis;
    for (const p of POLICIES) assert.ok(redis.policies?.[p], `${locale} redis.policies.${p}`);
    assert.doesNotMatch(redis.policyHint, /allkeys|volatile/, `${locale} hint still speaks Redis config`);
  }
});

test("every settings section has a translated tab label", () => {
  for (const locale of locales) {
    const { tabs } = messagesFor(locale).settings;
    for (const key of ["server", "security", "performance", "maintenance"]) {
      assert.ok(tabs[key], `${locale}: settings.tabs.${key}`);
    }
  }
});

const GROUPS = [
  {
    region: "Asia",
    zones: [
      { value: "Asia/Kolkata", label: "Kolkata", offset: "+05:30" },
      { value: "Asia/Tokyo", label: "Tokyo", offset: null },
    ],
  },
  { region: "Etc", zones: [{ value: "Etc/UTC", label: "UTC", offset: "+00:00" }] },
];

test("flattens groups into value/label pairs", () => {
  assert.deepEqual(timezoneOptions(GROUPS), [
    { value: "Asia/Kolkata", label: "Kolkata (+05:30)" },
    { value: "Asia/Tokyo", label: "Tokyo" },
    { value: "Etc/UTC", label: "UTC (+00:00)" },
  ]);
});

test("every label is a string — a region object here crashes the page", () => {
  for (const option of timezoneOptions(GROUPS)) {
    assert.equal(typeof option.label, "string");
    assert.equal(typeof option.value, "string");
  }
});

test("survives a missing or malformed list", () => {
  assert.deepEqual(timezoneOptions([]), []);
  assert.deepEqual(timezoneOptions(undefined), []);
  assert.deepEqual(timezoneOptions([{ region: "Empty" }]), []);
});

test("a value the API does not list is kept selectable", () => {
  const options = timezoneOptionsWith(GROUPS, "Asia/Calcutta");
  assert.deepEqual(options[0], { value: "Asia/Calcutta", label: "Asia/Calcutta" });
  assert.equal(options.length, 4);
});

test("a known or empty value adds nothing", () => {
  assert.equal(timezoneOptionsWith(GROUPS, "Etc/UTC").length, 3);
  assert.equal(timezoneOptionsWith(GROUPS, "").length, 3);
});

test("PHP settings offer only zones the date.timezone save accepts", () => {
  const groups = [
    { region: "UTC", zones: [{ value: "UTC", label: "UTC", offset: "+00:00" }] },
    { region: "Etc", zones: [{ value: "Etc/UTC", label: "UTC", offset: "+00:00" }, { value: "Etc/GMT+5", label: "GMT+5", offset: "-05:00" }] },
    { region: "EST", zones: [{ value: "EST", label: "EST", offset: "-05:00" }] },
    { region: "Asia", zones: [{ value: "Asia/Kolkata", label: "Kolkata", offset: "+05:30" }, { value: "Asia/Istanbul", label: "Istanbul", offset: "+03:00" }] },
  ];
  const values = phpTimezoneOptionsWith(groups, "").map((o) => o.value);
  assert.deepEqual(values, ["UTC", "Asia/Kolkata"]);
  assert.equal(values.filter((v) => v.endsWith("UTC")).length, 1);
});

test("UTC aliases display as UTC; real zones are left alone", () => {
  for (const zone of ["Etc/UTC", "UTC", "Etc/UCT", "Etc/Universal", "Etc/Zulu", "Etc/GMT", "GMT"]) assert.equal(timezoneLabel(zone), "UTC", zone);
  for (const zone of ["Asia/Kolkata", "Europe/Berlin", "America/New_York", "Etc/GMT+5"]) assert.equal(timezoneLabel(zone), zone, zone);
  assert.equal(timezoneLabel(null), null);
});

test("a backup target keeps the timezone the API sends", () => {
  const parsed = backupTargetSchema.parse({
    id: 1,
    application_id: 1,
    storage_destination_id: 1,
    type: "full",
    retention_count: 7,
    frequency: "daily",
    schedule_time: "02:00",
    timezone: "Asia/Kolkata",
  });
  assert.equal(parsed.timezone, "Asia/Kolkata");
});

test("a cleaner schedule keeps its timezone and next run", () => {
  const parsed = cleanerScheduleSchema.parse({
    enabled: true,
    frequency: "weekly",
    next_run_at: "20-09-2026 03:00:00",
    next_run_at_human: "in 15 hours",
    timezone: "Asia/Kolkata",
  });
  assert.equal(parsed.timezone, "Asia/Kolkata");
  assert.equal(parsed.next_run_at, "20-09-2026 03:00:00");
});

test("a schedule with no timezone still parses", () => {
  const parsed = backupTargetSchema.parse({
    id: 1,
    application_id: 1,
    storage_destination_id: 1,
    type: "full",
    retention_count: 7,
    frequency: "daily",
  });
  assert.equal(parsed.timezone ?? null, null);
});

test("the cleaner's hidden hour is read off the timestamp, not a Date", () => {
  // Date parsing can misread the day-first timestamp or shift the scheduled hour.
  assert.equal(clockTimeOf("20-09-2026 03:00:00"), "03:00");
  assert.equal(clockTimeOf("01-12-2026 23:45:00"), "23:45");
  assert.equal(clockTimeOf("20-09-2026 03:00"), "03:00");

  assert.equal(clockTimeOf(null), null);
  assert.equal(clockTimeOf(""), null);
  assert.equal(clockTimeOf("not a time"), null);
  assert.equal(clockTimeOf("20-09-2026 25:00:00"), null);
  assert.equal(clockTimeOf("20-09-2026 03:99:00"), null);
});

test("every locale says project time here and server time for cron", () => {
  for (const locale of locales) {
    const m = messagesFor(locale);

    const note = m.backups.form.scheduleTimeZone;
    const cron = m.cronJobs.form.serverTimeNote;
    assert.ok(note, `${locale}: backups.form.scheduleTimeZone missing`);
    assert.match(note, /\{timezone\}/, `${locale}: the note must name the zone`);
    assert.match(cron, /\{timezone\}/, `${locale}: cron's note must name the zone`);
    assert.notEqual(note, cron, `${locale}: backups and cron claim the same clock`);

    const hint = m.backups.form.scheduleTimeHint;
    assert.ok(hint, `${locale}: scheduleTimeHint missing`);

    for (const key of ["howOftenAt", "howOftenAtZone"]) {
      const value = m.backups.application.summary[key];
      assert.ok(value, `${locale}: summary.${key} missing`);
      assert.match(value, /\{frequency\}/, `${locale}: summary.${key} needs {frequency}`);
      assert.match(value, /\{time\}/, `${locale}: summary.${key} needs {time}`);
    }
    assert.match(
      m.backups.application.summary.howOftenAtZone,
      /\{timezone\}/,
      `${locale}: the zone variant must actually name the zone`,
    );

    assert.match(m.diskCleaner.schedule.nextRun, /\{when\}/, `${locale}: nextRun needs {when}`);
    const zoned = m.diskCleaner.schedule.nextRunAtZone;
    for (const token of ["{when}", "{time}", "{timezone}"]) {
      assert.ok(zoned.includes(token), `${locale}: nextRunAtZone needs ${token}`);
    }
  }
});

const journal = {
  key: "journal", label: "System journal", available: true, safe: true, keeps_days: true,
  reclaimable: 0, reclaimable_human: "0 B",
  reclaimable_by_keep_days: [
    { keep_days: 0, reclaimable: 25165824, reclaimable_human: "24 MB" },
    { keep_days: 7, reclaimable: 0, reclaimable_human: "0 B" },
  ],
};
const orphans = { key: "apt_orphans", label: "Unused packages", available: true, safe: false, keeps_days: false, reclaimable: 1048576, reclaimable_human: "1 MB", reclaimable_by_keep_days: [] };

test("each row is priced for the chosen keep, not the no-choice size", () => {
  assert.deepEqual(sizeFor(journal, 0), { bytes: 25165824, human: "24 MB" });
  assert.deepEqual(sizeFor(journal, 7), { bytes: 0, human: "0 B" });
  assert.equal(sizeFor(orphans, 7).bytes, 1048576);
  assert.equal(sizeFor(journal, null).bytes, 0);
});

test("the choices and the recommended one come from the API, with 7 days as the fallback", () => {
  assert.deepEqual(keepOptions(null), { choices: [0, 1, 3, 7, 14, 30], recommended: 7 });
  assert.deepEqual(keepOptions({ choices: [0, 3], recommended: 3 }), { choices: [0, 3], recommended: 3 });
});

test("cleanup previews, schedules and runs preserve the retention policy", () => {
  const preview = cleanerPreviewSchema.parse({
    disk: { path: "/", total: 1, used: 1, free: 0, percent: 50 },
    categories: [journal],
    keep_days: { choices: [0, 1, 3, 7, 14, 30], recommended: 7 },
  });
  assert.equal(preview.keep_days.recommended, 7);
  assert.equal(preview.categories[0].reclaimable_by_keep_days.length, 2);
  assert.equal(cleanerScheduleSchema.parse({ keep_days: 0 }).keep_days, 0);
  assert.equal(cleanerScheduleSchema.parse({ keep_days: null }).keep_days, null);
  assert.equal(cleanerRunSchema.parse({ id: 1, keep_days: 14 }).keep_days, 14);
});

test("reclaimable totals use the selected retention and skip unavailable categories", () => {
  const MB = 1024 * 1024;
  const by = (map) => Object.entries(map).map(([keep_days, reclaimable]) => ({ keep_days: Number(keep_days), reclaimable }));
  const categories = [
    { key: "journal", available: true, keeps_days: true, reclaimable: 0, reclaimable_by_keep_days: by({ 0: 24 * MB, 7: 0, 30: 0 }) },
    { key: "tmp", available: true, keeps_days: true, reclaimable: 0, reclaimable_by_keep_days: by({ 0: 4.8 * MB, 7: 2.9 * MB, 30: 0 }) },
    { key: "service_logs", available: true, keeps_days: true, reclaimable: 0, reclaimable_by_keep_days: by({ 0: 423 * 1024, 7: 0, 30: 0 }) },
    { key: "site_logs", available: true, keeps_days: true, reclaimable: 0, reclaimable_by_keep_days: by({ 0: 791, 7: 0, 30: 0 }) },
    { key: "apt_orphans", available: true, keeps_days: false, reclaimable: 0, reclaimable_by_keep_days: by({ 0: 0, 7: 0, 30: 0 }) },
    { key: "apt_cache", available: false, keeps_days: true, reclaimable: 5 * MB, reclaimable_by_keep_days: by({ 0: 5 * MB, 7: 5 * MB, 30: 5 * MB }) },
  ];
  assert.deepEqual(reclaimableFor(categories, 7), { bytes: 2.9 * MB, count: 1 });
  assert.deepEqual(reclaimableFor(categories, 0), { bytes: 24 * MB + 4.8 * MB + 423 * 1024 + 791, count: 4 });
  assert.deepEqual(reclaimableFor(categories, 30), { bytes: 0, count: 0 });
});

test("an API without the keep choice is told apart from one with it", () => {
  assert.equal(hasKeepChoice({ choices: [0, 1, 3, 7, 14, 30], recommended: 7 }), true);
  for (const value of [null, undefined, {}, { choices: [] }]) assert.equal(hasKeepChoice(value), false);
});

test("each locale can name the selected items and warn about lost application logs", () => {
  for (const locale of locales) {
    const keep = messagesFor(locale).diskCleaner.keep;
    assert.match(keep.deleteAllItems, /\{items\}/, locale);
    assert.ok(keep.deleteAllSiteLogs && keep.scheduleLegacy, locale);
    assert.equal(keep.deleteAllWarning, undefined, locale);
    assert.doesNotMatch(keep.deleteAllItems + keep.deleteAllSiteLogs, /\bsite\b/i, locale);
  }
});

test("automatic cleanup says Off in one word, in every locale", () => {
  for (const locale of locales) {
    const off = messagesFor(locale).diskCleaner.schedule.summaryOff;
    assert.ok(off.length <= 12 && !/[—:.]\s/.test(off), `${locale}: "${off}" is a sentence again`);
  }
});

test("cleanup schedules name each frequency and show the disk threshold in every locale", () => {
  for (const locale of locales) {
    const s = messagesFor(locale).diskCleaner.schedule;
    assert.match(s.thresholdOver, /\{percent\}/, locale);
    assert.deepEqual(Object.keys(s.frequencyOption), ["hourly", "daily", "weekly", "monthly"], locale);
  }
});
