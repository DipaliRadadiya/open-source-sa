import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { PROVISION_STEPS } from "../lib/applications/provision-steps.js";
import { nothingKept } from "../lib/backups/reason.js";
import { backupTargetFormSchema } from "../lib/schemas/backup.js";
import { phpSettingsFormSchema } from "../lib/schemas/php-settings.js";

const messages = Object.fromEntries(locales.map((locale) => [
  locale, JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8")),
]));
const { en } = messages;

function everyLocale(check) {
  for (const locale of locales) check(messages[locale], locale);
}

describe("Backup settings and coverage", () => {
  test("the application card names the storage, retention and risks", () => {
    const keys = ["storedOn", "keeps", "keepsCount", "filesSize", "databaseRow", "noDatabase", "atRisk", "lastFailed"];
    everyLocale(({ applications }, locale) => {
      const card = applications.backups;
      for (const key of keys) assert.ok(card[key], `${locale}.${key}`);
      assert.match(card.keepsCount, /\{count, plural,/, locale);
      assert.match(card.atRisk, /\{name\}/, locale);
      assert.match(card.lastFailed, /\{when\}/, locale);
    });
  });

  test("a new automatic schedule explains when its first backup starts", () => {
    everyLocale(({ backups }, locale) => assert.ok(backups.setup.savedFirstSoon, locale));
  });

  test("a re-enabled schedule explains when a missed backup starts", () => {
    everyLocale(({ backups }, locale) => assert.ok(backups.setup.savedDueSoon, locale));
  });

  test("retention includes manual backups and names the number kept", () => {
    assert.equal(en.backups.form.retention, "Backups to keep");
    assert.equal(en.backups.form.retentionHintCount, "Keeps {count, plural, one {the latest backup} other {the latest # backups}}, manual ones included.");
    everyLocale(({ backups }, locale) => {
      assert.match(backups.form.retentionHintCount, /\{count, plural/, locale);
      assert.equal(backups.form.retentionHint, undefined, locale);
    });
  });

  test("the retention warning names the limit when the deletion count is unknown", () => {
    assert.match(en.backups.form.warnings.retentionDownUnknown, /\{keep, plural/);
  });

  test("every hosted and container backup type has a hint", () => {
    everyLocale(({ backups }, locale) => {
      for (const type of ["full", "filesystem", "database", "volumes_config", "volumes", "config"]) {
        assert.ok(backups.form.types[type]?.hint, `${locale} ${type}`);
      }
    });
  });

  test("the disabled database choice uses the same label as the application badge", () => {
    everyLocale(({ applications, backups }, locale) => {
      assert.equal(backups.form.noDatabase.short, applications.noDatabaseBadge, locale);
    });
  });

  test("the volumes-only choice explains why it is unavailable", () => {
    everyLocale(({ backups }, locale) => {
      const reason = backups.form.noVolumes?.blocked;
      assert.equal(typeof reason, "string", locale);
      assert.ok(reason.length > 0, locale);
    });
  });

  test("the schedule header names the time zone without a separate caption", () => {
    everyLocale(({ backups }, locale) => {
      assert.ok(backups.coverage.columns.scheduleIn, locale);
      assert.match(backups.coverage.columns.scheduleIn, /\{timezone\}/, locale);
      assert.equal(backups.coverage.timesShownIn, undefined, locale);
    });
  });

  test("exclude lists reject more than 100 lines and identify the invalid line", () => {
    const schema = backupTargetFormSchema({
      frequencies: [{ value: "manual", label: "Manual", time: null }],
      default_frequency: "manual",
      types: [{ value: "full", label: "Full" }],
      retention: { min: 1, max: 365 },
    });
    const tooMany = schema.safeParse({
      application_id: 1, storage_destination_id: 1, type: "full", enabled: false, frequency: "manual",
      retention_count: 7, file_excludes: Array.from({ length: 101 }, (_, i) => `d${i}`), database_excludes: [],
    });
    assert.equal(tooMany.success, false);
    assert.ok(tooMany.error.issues.some((issue) => issue.message === "maxLines100"));
    everyLocale(({ validation, backups }, locale) => {
      assert.ok(validation.maxLines100, locale);
      assert.match(backups.form.excludeLineError, /\{line\}.*\{message\}/, locale);
    });
  });
});

describe("History and retry messages", () => {
  test("the retry warning names the application and the size of the previous backup", () => {
    const copy = en.backups.history.retryConfirm;
    assert.ok(copy);
    assert.match(copy.description, /\{name\}/);
    assert.match(copy.description, /\{size\}/);
    assert.match(copy.description, /does not retry the restore/i);
  });

  test("retrying without a known size still distinguishes a backup from a restore", () => {
    assert.match(en.backups.history.retryConfirm.descriptionNoSize, /does not retry the restore/i);
    assert.equal(en.backups.history.retryConfirm.unknownSize, undefined);
  });

  test("confirmation dialogs have a translated cancel action", () => {
    assert.equal(en.common.cancel, "Cancel");
    everyLocale(({ common }, locale) => assert.ok(common.cancel, locale));
  });

  test("the storage warning explains when an upload failed", () => {
    assert.match(en.backups.destinationHealth.uploadFailedBody, /could not be uploaded/);
  });

  test("undo does not ask users to find a safety copy themselves", () => {
    assert.equal(en.backups.restores.findSafetyCopy, undefined);
  });

  test("a previous run with no retained backup has a distinct empty state", () => {
    assert.equal(nothingKept({ last_backup_at: null, last_run_at: "09-10-2026 06:22:47" }), true);
    assert.equal(nothingKept({ last_backup_at: "09-10-2026 06:06:45" }), false);
    assert.equal(nothingKept(null), false);
    everyLocale(({ backups }, locale) => {
      assert.ok(backups.application.state.empty.title, locale);
      assert.ok(backups.application.noneKept, locale);
    });
  });

  test("inaccessible backup history has a permission message", () => {
    everyLocale(({ backups }, locale) => assert.ok(backups.application.historyForbidden, locale));
  });
});

describe("Restore and safety copy warnings", () => {
  test("database imports explain the safety choice without promising a seven-day expiry", () => {
    everyLocale(({ databases }, locale) => {
      for (const key of ["safetyCopy", "noSafetyCopyWarning", "withCopy", "withoutCopy", "backupNote"]) {
        assert.ok(databases.import[key]?.length > 0, `${locale}: import.${key}`);
      }
      assert.doesNotMatch(JSON.stringify(databases.exports) + JSON.stringify(databases.import), /\b7\b/, locale);
    });
  });

  test("file and environment restore dialogs have all their labels in every locale", () => {
    const files = readdirSync(new URL("../messages/", import.meta.url)).filter((name) => name.endsWith(".json"));
    assert.equal(files.length, 8);
    assert.deepEqual(files.sort(), locales.map((locale) => `${locale}.json`).sort());
    everyLocale(({ applications }, locale) => {
      for (const name of ["environment", "files"]) {
        const section = applications[name];
        assert.equal(typeof section.cancel, "string", `${locale} ${name}.cancel`);
        const keys = ["title", "subtitle", "subtitleNoCopy", "action", "done", "failed"];
        if (name === "environment") keys.push("restart", "restartHint");
        for (const key of keys) {
          assert.equal(typeof section.restore[key], "string", `${locale} ${name}.restore.${key}`);
        }
      }
    });
  });

  test("application and database restores name what they overwrite", () => {
    everyLocale(({ backups }, locale) => {
      for (const restore of [backups.restore, backups.database.restore]) {
        for (const key of ["descriptionShort", "safetyPromise", "overwriteWarning"]) {
          assert.ok(restore[key], `${locale} ${key}`);
        }
      }
    });
    assert.equal(en.backups.restore.overwriteWarning, "This will overwrite your current application.");
    assert.equal(en.backups.database.restore.overwriteWarning, "This will overwrite your current database.");
  });

  test("application restores label the safety copy and warn when undo is unavailable", () => {
    everyLocale(({ backups }, locale) => {
      assert.ok(backups.restore.safetyCopyLabel && backups.restore.noCopyWarning, locale);
    });
  });

  test("database restores and staging transfers explain how the safety copy protects data", () => {
    everyLocale(({ backups, applications }, locale) => {
      const { pushDialog, pullDialog } = applications.staging;
      for (const section of [backups.database.restore, pushDialog, pullDialog]) {
        assert.ok(section.safetyCopyLabel && section.noCopyWarning, locale);
      }
      assert.ok(pushDialog.safetyCopyHint && pullDialog.safetyCopyHint, locale);
      assert.equal(pullDialog.safetyDatabase, undefined, locale);
    });
    const hint = "A copy will be taken first, so you can undo this later if needed.";
    assert.equal(en.backups.database.restore.safetyPromise, hint);
    assert.equal(en.applications.staging.pushDialog.safetyCopyHint, hint);
    assert.equal(en.applications.staging.pullDialog.safetyCopyHint, hint);
    assert.equal(en.backups.database.restore.noCopyWarning, "Without a copy, this can't be undone. If restoring the database fails partway, it can't be put back.");
  });

  test("a staging push has a separate progress message when no copy is kept", () => {
    everyLocale(({ applications }, locale) => assert.ok(applications.staging.pushDialog.whileRunningNoCopy, locale));
  });

  test("file and environment changes can explain that no copy will be kept", () => {
    everyLocale(({ applications, common }, locale) => {
      const { environment, files } = applications;
      for (const text of [
        common.keepFileCopy, common.keepFileCopyOff, environment.restore.subtitleNoCopy,
        environment.history.noCopyReason, environment.history.confirmBodyNoCopy,
        files.restore.subtitleNoCopy, files.editor.subtitleNoCopy,
      ]) assert.ok(text, locale);
    });
    assert.equal(en.common.keepFileCopy, "Keep a copy of the current file");
    assert.equal(en.common.keepFileCopyOff, "Without a copy, you can't go back to the current version.");
  });

  test("settings warn about interrupted saves without promising a PHP backup", () => {
    everyLocale(({ common, php }, locale) => {
      assert.ok(common.keepSettingsCopy && common.keepSettingsCopyOff && php.ini.description, locale);
      assert.equal(php.ini.descriptionNoCopy, undefined, locale);
    });
    assert.doesNotMatch(en.php.ini.description, /backed up|backup/i);
    assert.equal(en.common.keepSettingsCopy, "Keep a copy of the current settings");
    assert.equal(en.common.keepSettingsCopyOff, "Without a copy, a crash mid-save can't be put back.");
  });
});

describe("Application diagnostics", () => {
  test("PHP validation errors name the relevant limit", () => {
    const base = {
      php_version: "8.4", memory_limit: "256M", upload_max_filesize: "64M", post_max_size: "64M",
      max_execution_time: 30, max_input_time: 60, max_input_vars: 1000, session_gc_maxlifetime: 1440,
      pm_type: "ondemand", pm_max_children: 5, pm_max_requests: 500,
    };
    const cases = [
      ["max_execution_time", 5000, "rangeSeconds3600"], ["max_input_time", -2, "rangeInputTime"],
      ["max_input_vars", 50, "rangeInputVars"], ["session_gc_maxlifetime", 10, "rangeSession"],
      ["pm_max_children", 101, "rangeWorkers"], ["pm_max_requests", -1, "rangeMaxRequests"],
      ["auto_prepend_file", "../x.php", "pathNoTraversal"],
    ];
    for (const [field, value, code] of cases) {
      const result = phpSettingsFormSchema.safeParse({ ...base, [field]: value });
      assert.equal(result.error?.issues[0]?.message, code, field);
      everyLocale(({ validation }, locale) => assert.ok(validation[code], `${locale} ${code}`));
    }
  });

  test("PHP settings identify invalid function names", () => {
    everyLocale(({ applications }, locale) => {
      assert.ok(applications.php.fixErrors, locale);
      assert.match(applications.php.blocked.invalidName, /\{names\}/, locale);
    });
  });

  test("the extra-directives example uses a setting the server accepts", () => {
    everyLocale(({ applications }, locale) => {
      assert.equal(applications.php.fields.directivesPlaceholder, "display_errors = Off", locale);
      assert.match(applications.php.hints.directives, /display_errors = Off/, locale);
    });
  });

  test("firewall detection failures have an unknown state", () => {
    everyLocale(({ applications }, locale) => assert.ok(applications.firewall.detectUnknown, locale));
  });

  test("worker failures distinguish creation from editing without claiming the worker stopped", () => {
    everyLocale(({ applications }, locale) => {
      const workers = applications.workers;
      assert.ok(workers.create.failed && workers.edit.failed, locale);
      assert.equal(workers.edit.failedStopped, undefined, locale);
    });
  });

  test("environment history distinguishes added, removed and changed values", () => {
    everyLocale(({ applications }, locale) => {
      const status = applications.environment.history.status;
      assert.ok(status.added && status.removed && status.changed, locale);
    });
  });

  test("a failed installation worker has a named provisioning step", () => {
    assert.ok(PROVISION_STEPS.has("worker"));
    everyLocale(({ applications }, locale) => assert.ok(applications.details.steps.worker, locale));
  });
});
