import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { groupErrorLogs, groupMatches } from "../lib/admin/group-error-logs.js";
import { failureReason } from "../lib/files/bulk-result.js";
import { appended } from "../lib/logs/appended.js";
import { followFor, parseFollowPrefs, parseLinesPref, serializeFollowPrefs } from "../lib/logs/app-log-prefs.js";
import { failedRead } from "../lib/logs/failed-read.js";
import { isRecentlyActive } from "../lib/logs/recent.js";
import { isAccessLog, matchesSeverity } from "../lib/logs/severity.js";
import { processSchema } from "../lib/schemas/application.js";
import {
  applicationLogSchema,
  applicationLogSourceSchema,
  EMPTY_LOG_FILTERS,
  logFiltersSchema,
} from "../lib/schemas/application-log.js";
import { errorLogsResponseSchema } from "../lib/schemas/error-log.js";
import { logSourceSchema } from "../lib/schemas/log.js";
import { SYNC_RESOURCE_TYPES } from "../lib/schemas/sync.js";

const messages = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

describe("Log filters", () => {
  test("only request logs count as access logs; the web servers' error logs do not", () => {
    for (const key of ["access", "access_ssl", "nginx_access", "apache_access", "openlitespeed_access", "waf_detect"]) assert.ok(isAccessLog(key), key);
    for (const key of ["error", "error_ssl", "nginx_error", "apache_error", "php_fpm", "access_log_old", "access_ssl_old", undefined, null]) assert.ok(!isAccessLog(key), String(key));
  });

  test("on an access log the buckets are the HTTP status: 5xx, and 4xx + 5xx", () => {
    const line = (status) => `1.2.3.4 - - [28/Oct/2026:09:00:00 +0000] "GET / HTTP/1.1" ${status} 512 "-" "curl"`;
    assert.ok(matchesSeverity(line(502), "web", "errors"));
    assert.ok(!matchesSeverity(line(404), "web", "errors"));
    assert.ok(matchesSeverity(line(404), "web", "warnings"));
    assert.ok(!matchesSeverity(line(200), "web", "warnings"));
  });

  const errorsFor = (values) => {
    const result = logFiltersSchema.safeParse({ ...EMPTY_LOG_FILTERS, ...values });
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
  };

  test("valid status ranges, methods and IPv4 or IPv6 addresses pass validation", () => {
    assert.deepEqual(errorsFor({}), []);
    assert.deepEqual(errorsFor({ from: "1", status: "404", method: "POST", ip: "203.0.113.5", url: "/wp-login.php" }), []);
    for (const status of ["5xx", "4XX", "200", "199"]) assert.deepEqual(errorsFor({ status }), [], status);
    assert.deepEqual(errorsFor({ ip: "2001:db8::1" }), []);
  });

  test("invalid line numbers, status codes, IPs and overlong URLs are rejected", () => {
    assert.deepEqual(errorsFor({ from: "0" }), ["logFromInvalid"]);
    assert.deepEqual(errorsFor({ from: "-3" }), ["logFromInvalid"]);
    assert.deepEqual(errorsFor({ from: "1.5" }), ["logFromInvalid"]);
    for (const status of ["99x", "600", "4x", "40", "x04"]) {
      assert.deepEqual(errorsFor({ status }), ["logStatusInvalid"], status);
    }
    // The API only matches complete IP addresses.
    assert.deepEqual(errorsFor({ ip: "1.2.3" }), ["logIpInvalid"]);
    assert.deepEqual(errorsFor({ ip: "10.0.0.0/8" }), ["logIpInvalid"]);
    assert.deepEqual(errorsFor({ url: "x".repeat(501) }), ["max500"]);
  });

  test("a log read distinguishes a requested starting line from the tail", () => {
    const log = { key: "access", lines: [], truncated: false };
    assert.equal(applicationLogSchema.parse({ ...log, first_line: 1000 }).first_line, 1000);
    assert.equal(applicationLogSchema.parse({ ...log, first_line: null }).first_line, null);
  });
});

describe("Live updates and line counts", () => {
  test("each source remembers its own Live setting and otherwise uses its default", () => {
    const prefs = parseFollowPrefs("error:off,access:on");
    assert.deepEqual(prefs, { error: false, access: true });
    assert.equal(followFor("error", prefs), false);
    assert.equal(followFor("access", prefs), true);
    assert.equal(followFor("application", {}), true, "default for a quiet source");
    assert.equal(followFor("access", {}), false, "the busy access log opens paused");
    assert.equal(followFor("error_ssl", {}), true, "the HTTPS error log follows like the HTTP one");
    assert.equal(followFor("access_ssl", {}), false, "the HTTPS access log opens paused like the HTTP one");
    assert.equal(serializeFollowPrefs({ error: true, access: false }), "error:on,access:off");
    assert.deepEqual(parseFollowPrefs("junk,<x>:on,error:maybe"), {}, "anything malformed is ignored");
  });

  test("saved line counts are clamped and invalid preferences fall back", () => {
    assert.equal(parseLinesPref("500", 200), 500);
    assert.equal(parseLinesPref("99999", 200), 5000);
    assert.equal(parseLinesPref(undefined, 200), 200);
    assert.equal(parseLinesPref("abc", 200), 200);
  });

  test("new lines are counted by what is new, not by how much longer the buffer got", () => {
    const a = ["1", "2", "3", "4", "5"];
    // A full window can receive new lines without changing length.
    assert.deepEqual(appended(a, ["3", "4", "5", "6", "7"]), { added: 2, dropped: 2 });
    assert.deepEqual(appended(a, [...a, "6"]), { added: 1, dropped: 0 });
    assert.deepEqual(appended(a, a), { added: 0, dropped: 0 });
    assert.deepEqual(appended(a, ["x", "y"]), { added: 2, dropped: 5 });
  });

  test("'written just now' reads the stamp as UTC, whatever the browser's zone", () => {
    // The API sends UTC timestamps in d-m-Y H:i:s format without a zone offset.
    const now = Date.UTC(2026, 8, 24, 9, 2, 0);
    assert.equal(isRecentlyActive("24-09-2026 09:00:00", now), true);
    assert.equal(isRecentlyActive("24-09-2026 08:50:00", now), false);
  });
});

describe("Log sources and process details", () => {
  const base = { key: "journal", label: "System — Journal", group: "system", readable: true };

  test("source capabilities default safely when the server omits them", () => {
    const parsed = logSourceSchema.parse({ ...base, follow: false, downloadable: false, clearable: true, clear_sensitive: true });
    assert.equal(parsed.follow, false);
    assert.equal(parsed.downloadable, false);
    assert.equal(parsed.clearable, true);
    assert.equal(parsed.clear_sensitive, true);
    const old = logSourceSchema.parse(base);
    assert.equal(old.follow, true);
    assert.equal(old.clearable, false);
    assert.equal(old.clear_sensitive, false);
    assert.equal(old.downloadable, true);
  });

  test("the process keeps pid and cpu_percent, and null stays null (shown as —)", () => {
    const running = processSchema.parse({ state: "active", memory: 1024, cpu_percent: 12.5, pid: 4242, restarts: 0 });
    assert.equal(running.cpu_percent, 12.5);
    assert.equal(running.pid, 4242);
    // CPU usage can be unknown on the first systemd sample.
    const first = processSchema.parse({ state: "inactive", cpu_percent: null, pid: null });
    assert.equal(first.cpu_percent, null);
    assert.equal(first.pid, null);
  });

  test("an application log source keeps size and modified; unknown is null, never 0", () => {
    const file = applicationLogSourceSchema.parse({ key: "access", label: "Access log", kind: "file", exists: true, size: 1048576, modified: "16-10-2026 12:00:00" });
    assert.equal(file.size, 1048576);
    assert.equal(file.modified, "16-10-2026 12:00:00");
    const journal = applicationLogSourceSchema.parse({ key: "application", label: "Output", kind: "journal", exists: true, size: null, modified: null });
    assert.equal(journal.size, null);
    assert.equal(applicationLogSourceSchema.parse({ key: "error", label: "Error log" }).size, undefined);
  });
});

describe("Failed log reads", () => {
  function res(body, type = "application/json") {
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status: 500,
      headers: { "content-type": type },
    });
  }

  test("a refused read keeps the server's reason and its reference", async () => {
    const out = await failedRead(res({ message: "Reading the log failed on the server.", reference: "ref-1" }));
    assert.equal(out.status, "failed");
    assert.equal(out.message, "Reading the log failed on the server. · ref-1");
  });

  test("no usable reason leaves the generic sentence to the viewer", async () => {
    assert.equal((await failedRead(res("<html>502</html>", "text/html"))).message, null);
    assert.equal((await failedRead(res({ message: "errors/logs.read_failed" }))).message, null);
  });
});

describe("Server operation errors", () => {
  const op = (values) => ({
    occurred_at: "2026-11-05T10:00:00+00:00",
    feature: "pm2",
    operation: "pm2_jlist_user",
    exit_code: 1,
    ...values,
  });

  test("grouped errors keep readable labels and support older entries without them", () => {
    const { error_logs } = errorLogsResponseSchema.parse({
      error_logs: [op({ feature_label: "PM2", operation_label: "List PM2 processes" }), op({ operation: "old_op", feature_label: null })],
    });
    const [named, bare] = groupErrorLogs(error_logs).sort((a, b) => a.operation.localeCompare(b.operation)).reverse();
    assert.equal(named.featureLabel, "PM2");
    assert.equal(named.operationLabel, "List PM2 processes");
    assert.equal(bare.operationLabel, null);
    assert.equal(bare.featureLabel, null);
  });

  test("search finds a group by its readable name and by its id", () => {
    const [group] = groupErrorLogs([op({ feature_label: "PM2", operation_label: "List PM2 processes" })]);
    assert.ok(groupMatches(group, "list pm2"));
    assert.ok(groupMatches(group, "pm2_jlist_user"));
  });

  const opEntry = {
    occurred_at: "2026-08-31T06:03:43.855779+00:00",
    status: null,
    method: null,
    route: null,
    exception: null,
    message: "Server operation failed.",
    reference: "7122f589-6ba2-47d0-bc00-72e1321f8652",
    user_id: null,
    feature: "log",
    operation: "exists",
    exit_code: 1,
    error: "test: cannot stat",
  };

  test("the raw payload is the API's entry, not our grouped shape", () => {
    const [group] = groupErrorLogs([opEntry]);
    const { raw } = group.occurrences[0];

    // The client adds the `at` field for sorting; it isn't part of the raw log.
    assert.equal("at" in raw, false);
    assert.equal("raw" in raw, false);
    assert.deepEqual(raw, opEntry);
  });

  test("the grouped copy still carries what the row reads", () => {
    const [group] = groupErrorLogs([opEntry]);
    const occurrence = group.occurrences[0];

    assert.ok(occurrence.at instanceof Date);
    assert.equal(occurrence.error, opEntry.error);
    assert.equal(occurrence.reference, opEntry.reference);
  });

  test("a field the backend adds later survives into the raw view", () => {
    const withCommand = { ...opEntry, command: "sudo -n test -f /var/log/x.log", duration_ms: 17 };
    const parsed = errorLogsResponseSchema.safeParse({ error_logs: [withCommand] });

    assert.equal(parsed.success, true);
    const [group] = groupErrorLogs(parsed.data.error_logs);
    assert.equal(group.occurrences[0].raw.command, "sudo -n test -f /var/log/x.log");
    assert.equal(group.occurrences[0].raw.duration_ms, 17);
  });

  test("the raw JSON contains server fields but not the client timestamp", () => {
    const [group] = groupErrorLogs([opEntry]);
    const json = JSON.stringify(group.occurrences[0].raw, null, 2);
    assert.match(json, /"feature": "log"/);
    assert.doesNotMatch(json, /"at":/);
  });
});

describe("Log translations", () => {
  test("HTTP filters use the same status ranges in every language", () => {
    for (const locale of locales) {
      const { logs } = messages[locale];
      assert.deepEqual(logs.statusFilter, { errors: "5xx", warnings: "4xx + 5xx" }, locale);
      assert.ok(logs.statusFilterLabel, locale);
    }
  });

  test("the audit warning names the consequence, not just the action", () => {
    const { en } = messages;
    const body = en.logs.clearBodyAudit;

    assert.match(body, /cannot be undone/i);
    assert.ok(
      /evidence|break-in|sign-ins/i.test(body),
      "the audit copy must say what the log is for",
    );
    assert.ok(
      body.length > en.logs.clearBody.length,
      "the audit warning must say more than the ordinary one, not less",
    );
  });

  test("the activity legend and last-written tooltip are translated", () => {
    for (const locale of locales) {
      const { logs } = messages[locale];
      assert.ok(logs.activeLegend, locale);
      assert.ok(logs.lastWrittenActive?.includes("{ago}"), locale);
    }
  });

  test("the line picker pluralizes its count in every language", () => {
    for (const loc of locales) {
      const v = messages[loc].logs.linesOption;
      assert.match(v, /^\{count, plural,/, `${loc} is a plural`);
    }
  });

  test("the reasons for unavailable log actions are translated", () => {
    for (const locale of locales) {
      for (const key of ["liveOffLarge", "notDownloadable", "notClearable"]) {
        assert.ok(messages[locale].logs[key], `${locale} ${key}`);
      }
    }
  });

  test("the page title says System logs in every locale, like the sidebar", () => {
    const titles = Object.fromEntries(
      locales.map((locale) => [locale, messages[locale].logs.title]),
    );
    assert.deepEqual(titles, {
      en: "System Logs",
      es: "Registros del sistema",
      hi: "सिस्टम लॉग",
      de: "Systemprotokolle",
      fr: "Journaux système",
      pt: "Logs do sistema",
      ja: "システムログ",
      ru: "Системные журналы",
    });
  });
});

describe("Related panel messages", () => {
  test("bulk move/copy: into_itself is named in every language", () => {
    for (const locale of locales) {
      const reasons = messages[locale].applications.files.bulk.reason;
      const t = (key) => key.split(".").reduce((o, k) => o?.[k], { bulk: { reason: reasons } });
      assert.ok(reasons.into_itself, `${locale}: bulk.reason.into_itself`);
      assert.equal(failureReason("into_itself", t), reasons.into_itself, locale);
      if (locale !== "en") assert.notEqual(reasons.into_itself, messages.en.applications.files.bulk.reason.into_itself, locale);
    }
    assert.equal(failureReason("brand_new", () => "x"), "brand_new", "an unknown reason still shows verbatim");
  });

  test("the SSH port warning distinguishes user-created rules", () => {
    const { port } = messages.en.settings.security.confirm;
    assert.match(port, /closes \{from\}/);
    assert.match(port, /unless you added the rule/);
  });

  test("restart delay strings agree with their number in every locale", () => {
    for (const l of locales) {
      const r = messages[l].settings.maintenance.reboot;
      for (const k of ["inMinutes", "confirmDelayed", "scheduled"]) assert.match(r[k], /^\{minutes, plural,/, `${l}.${k}`);
    }
  });

  test("sync calls them Applications, as the rest of the panel does", () => {
    assert.equal(messages.en.sync.types.application, "Applications");
    for (const l of locales) {
      const s = messages[l].sync;
      for (const k of ["stoppedScan", "stoppedScanHint", "stoppedAdopt", "stoppedAdoptHint"]) assert.ok(s.summary[k], `${l}.${k}`);
    }
  });

  test("sync distinguishes failed additions and formats both result counts", () => {
    for (const locale of locales) {
      const { sync } = messages[locale];
      assert.ok(sync.errors.addFailed, locale);
      assert.match(sync.results.showing, /\{shown, number\}/, locale);
      assert.match(sync.results.showing, /\{total, number\}/, locale);
    }
  });

  test("every sync resource has a translated label", () => {
    for (const locale of locales) {
      for (const type of SYNC_RESOURCE_TYPES) {
        assert.ok(messages[locale].sync.types[type], `${locale}: sync.types.${type}`);
      }
    }
  });

  test("a secret in the .env history reads 'Changed (hidden)', not two empty sides", () => {
    for (const l of locales) {
      const h = messages[l].applications.environment.history.hidden;
      for (const s of ["added", "changed", "removed"]) assert.ok(h[s], `${l}.hidden.${s}`);
    }
    assert.equal(messages.en.applications.environment.history.hidden.changed, "Changed (hidden)");
  });

  test("the exceptions hint says path only and at least 4 characters", () => {
    const hint = messages.en.applications.firewall.exceptionsHint;
    assert.match(hint, /web address path/);
    assert.match(hint, /at least 4 characters/);
    assert.doesNotMatch(hint, /browser name\. Keep|matched against the web address, the part after/);
  });
});
