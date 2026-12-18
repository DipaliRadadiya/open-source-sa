import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";
import { locales } from "../i18n/routing.js";
import { phpMismatch } from "../lib/cron-jobs/php-mismatch.js";
import { availablePresets, presetFits } from "../lib/cron-jobs/preset-fit.js";
import { resolveTemplate } from "../lib/cron-jobs/resolve-template.js";
import { hasRunHistory, runDuration } from "../lib/cron-jobs/run-duration.js";
import { describeCron, nextRuns, parseCron, serverTimeToEpoch } from "../lib/cron-jobs/schedule.js";
import { applicationSchema } from "../lib/schemas/application.js";
import {
  createCronjobSchema,
  cronjobRunsResponseSchema,
  cronjobSchema,
  cronjobsResponseSchema,
} from "../lib/schemas/cronjob.js";
import { cronjobsOnDefaultSchema, cronjobsToReviewSchema } from "../lib/schemas/cronjob-php.js";

const messagesFor = (locale) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));

const from = new Date(Date.UTC(2026, 8, 28, 5, 40)); // Monday in UTC.
const runs = (e, n = 3) => nextRuns(parseCron(e), from, n).map((d) => d.toISOString().slice(0, 16));

test("schedule: 0 0 2 * * is midnight on the 2nd, not 2 AM daily", () => {
  assert.deepEqual(runs("0 0 2 * *"), ["2026-10-02T00:00", "2026-11-02T00:00", "2026-12-02T00:00"]);
  assert.deepEqual(runs("0 2 * * *"), ["2026-09-29T02:00", "2026-09-30T02:00", "2026-10-01T02:00"]);
  const d = describeCron(parseCron("0 0 2 * *"));
  assert.deepEqual(d.days, [2]);
  assert.deepEqual(d.time, { kind: "at", times: [[0, 0]] });
});

test("schedule: day-of-month OR weekday when both are set, names, 7 = Sunday, macros", () => {
  assert.deepEqual(runs("0 0 1 * 1"), ["2026-10-01T00:00", "2026-10-05T00:00", "2026-10-12T00:00"]);
  assert.deepEqual(runs("0 9 * * mon-fri", 2), ["2026-09-28T09:00", "2026-09-29T09:00"]);
  assert.deepEqual(runs("0 0 * * 7", 1), ["2026-10-04T00:00"]);
  assert.deepEqual(runs("@yearly", 1), ["2027-01-01T00:00"]);
  assert.deepEqual(runs("0 0 29 2 *", 1), ["2028-02-29T00:00"]);
  assert.deepEqual(runs("0 0 31 2 *"), []);
});

test("invalid schedules do not produce a preview", () => {
  for (const e of ["61 * * * *", "* * * *", "* * * * * *", "@reboot", "a b c d e", "*/0 * * * *", "5-1 * * * *"]) {
    assert.equal(parseCron(e), null, e);
  }
});

test("schedule descriptions distinguish intervals, fixed times and weekday ranges", () => {
  assert.deepEqual(describeCron(parseCron("*/5 * * * *")).time, { kind: "everyMinutes", n: 5 });
  assert.deepEqual(describeCron(parseCron("30 * * * *")).time, { kind: "hourly", minute: 30 });
  assert.deepEqual(describeCron(parseCron("0 */2 * * *")).time, { kind: "everyHours", n: 2, minute: 0 });
  assert.deepEqual(describeCron(parseCron("*/10 9-17 * * *")).time, { kind: "everyBetween", n: 10, from: [9, 0], to: [17, 50] });
  assert.deepEqual(describeCron(parseCron("0 9 * * 1-5")).weekdayRange, [1, 5]);
  assert.deepEqual(describeCron(parseCron("5/15 * * * *")).time, { kind: "hourlyAt", minutes: [5, 20, 35, 50] });
});

test("schedule: server wall time to an instant, in the server's zone", () => {
  assert.equal(new Date(serverTimeToEpoch("28-09-2026 05:01:00", "Etc/UTC")).toISOString(), "2026-09-28T05:01:00.000Z");
  assert.equal(new Date(serverTimeToEpoch("28-09-2026 10:31:00", "Asia/Kolkata")).toISOString(), "2026-09-28T05:01:00.000Z");
  assert.equal(serverTimeToEpoch(null, "UTC"), null);
});

test("several fixed minutes an hour read as words, not cron code", () => {
  assert.deepEqual(describeCron(parseCron("3,18,33,48 * * * *")).time, { kind: "hourlyAt", minutes: [3, 18, 33, 48] });
  assert.deepEqual(describeCron(parseCron("30 * * * *")).time, { kind: "hourly", minute: 30 });
  for (const locale of locales) {
    const preview = messagesFor(locale).cronJobs.preview;
    assert.ok(preview.hourlyAt && preview.hourlyAtShort, locale);
  }
});

test("the form refuses what Linux cron cannot read", () => {
  const base = { name: "x", run_as: "3", username: "", command: "true", active: true };
  const err = (expression) => createCronjobSchema.safeParse({ ...base, expression }).error?.issues.find((i) => i.path[0] === "expression")?.message;
  for (const e of ["0 0 L * *", "0 0 15W * *", "0 0 ? * *", "0 0 * * 1#2", "0 0 LW * *"]) assert.equal(err(e), "cronUnsupported", e);
  for (const e of ["0 0 2 * *", "*/10 9-17 * * mon-fri", "15 3 * jan,jul sun", "0 0 1,15 * *", "5/15 * * * *", "@weekly"]) assert.equal(err(e), undefined, e);
  assert.equal(err("* * * *"), "cronExpression");
  assert.equal(parseCron("0 0 ? * *"), null);
});

test("hourly descriptions include example times", () => {
  const en = messagesFor("en").cronJobs.preview;
  assert.equal(en.hourly, "every hour ({examples}, …)");
  assert.doesNotMatch(JSON.stringify(en), /on the hour|past the hour/);
});

test("the run-as field is not described as locked in any locale", () => {
  for (const l of locales) {
    const m = messagesFor(l).cronJobs.form;
    assert.equal(m.runAsLocked, undefined, l);
  }
});

test("the list keeps meta.usernames and meta.cron_running", () => {
  const parsed = cronjobsResponseSchema.parse({
    cronjobs: [],
    meta: { current_page: 1, per_page: 10, total: 0, last_page: 1, usernames: ["root", "www-data"], cron_running: false },
  });
  assert.deepEqual(parsed.meta.usernames, ["root", "www-data"]);
  assert.equal(parsed.meta.cron_running, false);
  assert.ok(cronjobsResponseSchema.parse({ cronjobs: [], meta: { current_page: 1, per_page: 10, total: 0, last_page: 1 } }));
});

test("every locale explains when the cron service is down", () => {
  for (const l of locales) {
    const m = messagesFor(l).cronJobs.cronDown;
    assert.ok(m?.title && m?.body, l);
  }
});

test("the schema keeps application_id instead of stripping it", () => {
  const base = { name: "Scheduler", run_as: "2", command: "php artisan schedule:run", expression: "* * * * *", active: true };
  assert.equal(createCronjobSchema.parse({ ...base, application_id: 7 }).application_id, 7);
  assert.equal(createCronjobSchema.parse({ ...base, application_id: null }).application_id, null);
  assert.equal(createCronjobSchema.parse(base).application_id, undefined);
});

const presets = ["laravel", "wordpress", "moodle", "joomla", "nextcloud", "craftcms", "php_script"]
  .map((key) => ({ key, command: `php {path}/${key}` }))
  .concat({ key: "custom", command: null });
const keys = (list) => list.map((preset) => preset.key);

test("a Docker-only server offers only Custom", () => {
  const apps = [
    { site_type: "docker", serving_profile: "docker" },
    { site_type: "grafana", serving_profile: "docker" },
    { site_type: "wordpress_container", serving_profile: "docker" },
  ];
  assert.deepEqual(keys(availablePresets(presets, apps)), ["custom"]);
});

test("templates follow the applications present", () => {
  const apps = [
    { site_type: "wordpress", serving_profile: "php" },
    { site_type: "php", serving_profile: "php" },
    { site_type: "static", serving_profile: "static" },
    { site_type: "n8n", serving_profile: "node" },
  ];
  assert.deepEqual(keys(availablePresets(presets, apps)), ["laravel", "wordpress", "php_script", "custom"]);
  assert.equal(presetFits("laravel", { site_type: "wordpress", serving_profile: "php" }), false);
  assert.equal(presetFits("laravel", { site_type: "git", serving_profile: "php" }), true);
  assert.equal(presetFits("laravel", { site_type: "git", serving_profile: "node" }), false);
});

test("an unread application list keeps every template", () => {
  assert.equal(availablePresets(presets, [], false).length, presets.length);
});

const minimalApp = {
  id: 1,
  name: "Site",
  domain: "example.com",
  site_type: "wordpress",
  status: "active",
};

const site = { id: 1, path: "/home/qa/shop/public_html", php_version: "8.3", php_binary: "/usr/bin/php8.3" };

test("a picked site's template runs that site's PHP binary", () => {
  assert.equal(resolveTemplate("{php} {path}/wp-cron.php", { dir: site.path, site }), "/usr/bin/php8.3 /home/qa/shop/public_html/wp-cron.php");
  assert.equal(resolveTemplate("{php} {path}/artisan schedule:run", { dir: "/x/", site: { php_binary: "/usr/local/lsws/lsphp83/bin/php" } }), "/usr/local/lsws/lsphp83/bin/php /x/artisan schedule:run");
});

test("a typed path, or a site without PHP, runs the server default php; the path waits until given", () => {
  assert.equal(resolveTemplate("{php} {path}/wp-cron.php", { dir: "/srv/blog" }), "php /srv/blog/wp-cron.php");
  assert.equal(resolveTemplate("{php} {path}/wp-cron.php", { dir: "/srv/blog", site: { php_binary: null } }), "php /srv/blog/wp-cron.php");
  assert.equal(resolveTemplate("{php} {path}/wp-cron.php"), "php {path}/wp-cron.php");
});

test("plain PHP templates still use the default binary", () => {
  assert.equal(resolveTemplate("php {path}/wp-cron.php", { dir: site.path, site }), "php /home/qa/shop/public_html/wp-cron.php");
});

test("php_binary survives the application schema, and a hand-typed {php} is refused", () => {
  const parsed = applicationSchema.parse({ ...minimalApp, php_binary: "/usr/bin/php8.3" });
  assert.equal(parsed.php_binary, "/usr/bin/php8.3");
  const result = createCronjobSchema.safeParse({
    name: "Scheduler", run_as: "3", command: "{php} task.php", expression: "@daily", active: true,
  });
  assert.equal(result.success, false);
  assert.ok(result.error.issues.some((issue) => issue.path[0] === "command" && issue.message === "unresolvedPhp"));
});

test("PHP template hints name the version and binary in every locale", () => {
  for (const locale of locales) {
    const m = messagesFor(locale);
    assert.ok(m.validation.unresolvedPhp && !/[{}]/.test(m.validation.unresolvedPhp), `${locale}: unresolvedPhp`);
    assert.ok(m.cronJobs.form.phpFromSite.includes("{version}") && m.cronJobs.form.phpFromSite.includes("{binary}"), `${locale}: phpFromSite`);
  }
});

const job = { id: 6, name: "Site pinned", username: "qa", command: "/usr/bin/php8.3 -f x.php", expression: "0 4 * * *", active: true };

test("the list preserves application and PHP version information", () => {
  const row = cronjobSchema.parse({ ...job, application_id: 1, php_version: "8.3", matches_site_php: false });
  assert.deepEqual([row.application_id, row.php_version, row.matches_site_php], [1, "8.3", false]);
  assert.equal(cronjobSchema.parse(job).matches_site_php, undefined);
});

test("only a site's job that is known not to match is flagged; the target comes from the applications list", () => {
  const apps = [{ id: 1, php_version: "8.4" }];
  assert.deepEqual(phpMismatch({ ...job, application_id: 1, php_version: "8.3", matches_site_php: false }, apps), { current: "8.3", target: "8.4" });
  assert.deepEqual(phpMismatch({ ...job, application_id: 1, php_version: "default", matches_site_php: false }, []), { current: "default", target: null });
  for (const quiet of [{ application_id: 1, matches_site_php: true }, { application_id: 1, matches_site_php: null }, { application_id: null, matches_site_php: false }]) {
    assert.equal(phpMismatch({ ...job, ...quiet }, apps), null, JSON.stringify(quiet));
  }
});

test("each locale explains PHP version mismatches and the switch action", () => {
  for (const locale of locales) {
    const m = messagesFor(locale).cronJobs.phpMismatch;
    for (const key of ["fromVersion", "fromDefault", "unknownTarget", "switchAction", "switchTitle", "switchDescription", "switched", "failed"]) assert.ok(m?.[key], `${locale}: ${key}`);
  }
});

test("the review list keeps what the dialog needs, and a list it cannot read offers nothing", () => {
  const jobs = cronjobsToReviewSchema.parse([
    { id: 12, name: "Shop background jobs #4", command: "/usr/bin/php8.3 -f /home/shop/wp-cron.php", php_version: "8.3", suggested: true, new_command: "/usr/bin/php8.4 -f /home/shop/wp-cron.php" },
    { id: 15, name: "Scheduler", command: "php artisan schedule:run", php_version: "default", suggested: false, new_command: "/usr/bin/php8.4 artisan schedule:run" },
  ]);
  assert.deepEqual(jobs.map((job) => [job.id, job.suggested]), [[12, true], [15, false]]);
  // The PHP save already succeeded; a malformed list must not turn it into an error.
  assert.deepEqual(cronjobsToReviewSchema.parse([{ id: "x" }]), []);
  assert.deepEqual(cronjobsToReviewSchema.parse("nope"), []);
  assert.equal(cronjobsOnDefaultSchema.parse([{ id: 3, name: "Laravel scheduler", command: "php artisan schedule:run", application_id: 7 }]).length, 1);
});

test("changing the PHP version has review and summary messages in every locale", () => {
  for (const locale of locales) {
    const m = messagesFor(locale);
    for (const key of ["title", "description", "fromVersion", "fromDefault", "confirm", "notNow", "switched", "failed"]) {
      assert.ok(m.applications.php.cronReview?.[key], `${locale}: cronReview.${key}`);
    }
    for (const key of ["cronOnDefault", "moreCronjobs"]) assert.ok(m.php.versions[key], `${locale}: php.versions.${key}`);
  }
});

test("the list schema keeps last_run and running, and an older API without them", () => {
  const row = cronjobSchema.parse({
    ...job,
    running: false,
    last_run: { status: "failed", exit_code: 127, manual: true, overlapped: false, started_at: null, finished_at: "29-07-2026 09:55:00", duration_seconds: null },
  });
  assert.equal(row.last_run.exit_code, 127);
  assert.equal(row.last_run.manual, true);
  assert.equal(cronjobSchema.parse({ ...job, running: false, last_run: null }).last_run, null);
  const old = cronjobSchema.parse(job);
  assert.equal(old.running, undefined);
  assert.equal(hasRunHistory([old]), false);
  assert.equal(hasRunHistory([old, { ...old, running: false }]), true);
});

test("the runs response keeps output and its truncation flag", () => {
  const parsed = cronjobRunsResponseSchema.parse({
    runs: [{ status: "succeeded", exit_code: 0, manual: false, overlapped: true, started_at: "29-07-2026 10:12:40", finished_at: "29-07-2026 10:12:41", duration_seconds: 1, output: "ok", output_truncated: true }],
    timezone: "Europe/Berlin",
  });
  assert.equal(parsed.runs[0].output_truncated, true);
  assert.equal(parsed.runs[0].overlapped, true);
  assert.deepEqual(cronjobRunsResponseSchema.parse({ runs: [] }).runs, []);
});

test("a duration reads as seconds, minutes or hours", () => {
  assert.deepEqual(runDuration(3), { key: "seconds", values: { s: 3 } });
  assert.deepEqual(runDuration(125), { key: "minutes", values: { m: 2, s: 5 } });
  assert.deepEqual(runDuration(3840), { key: "hours", values: { h: 1, m: 4 } });
  for (const none of [null, undefined, -1, Number.NaN]) assert.equal(runDuration(none), null);
});

test("last run, manual run and history messages exist in every locale", () => {
  for (const locale of locales) {
    const c = messagesFor(locale).cronJobs;
    for (const [section, keys] of Object.entries({
      lastRun: ["column", "notYet", "succeeded", "failed", "exitCode", "running", "interrupted", "interruptedHint", "manual", "took"],
      duration: ["seconds", "minutes", "hours"],
      runNow: ["action", "paused", "title", "description", "confirm", "starting", "started", "failed"],
      history: ["action", "title", "description", "descriptionNoZone", "refresh", "fullLog", "retry", "failed", "empty", "started", "finished", "overlapped", "showOutput", "hideOutput", "noOutput", "truncated", "copyOutput"],
    })) {
      for (const key of keys) assert.ok(c[section]?.[key], `${locale}: ${section}.${key}`);
    }
  }
});

test("Runs as filters managed and manually entered jobs by the same username", async () => {
  installDom();
  const { createElement } = await import("react");
  const { render, screen, fireEvent } = await import("@testing-library/react");
  const { IntlProvider } = await import("use-intl");
  const { CronjobsToolbar } = await loadComponent("components/cron-jobs/cronjobs-toolbar.jsx", {
    "next/navigation": "tests/support/query-navigation-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  });
  const { TooltipProvider } = await loadComponent("components/ui/tooltip.jsx");
  const messages = messagesFor("en");
  const view = render(createElement(IntlProvider, { locale: "en", messages, timeZone: "UTC" },
    createElement(TooltipProvider, null,
      createElement(CronjobsToolbar, { systemUsers: [{ id: 91, username: "alex" }], usernames: ["alex"], canManage: true }),
    ),
  ));
  fireEvent.click(screen.getByRole("combobox", { name: messages.cronJobs.columns.runAs }));
  fireEvent.click(await screen.findByRole("option", { name: "alex" }));
  view.unmount();
  const stub = "tests/support/backups-server-stub.js";
  const { getCronjobs } = await loadComponent("lib/cron-jobs/get-cronjobs.js", { "@/lib/api/read": stub, "next/headers": stub });
  globalThis.__backupsServer = { response: { cronjobs: [], meta: { current_page: 1, per_page: 10, total: 0, last_page: 1 } } };
  try {
    await getCronjobs(Object.fromEntries(new URLSearchParams(window.location.search)));
    const { searchParams } = globalThis.__backupsServer.request;
    assert.equal(searchParams["filter[username]"], "alex");
    assert.equal(searchParams["filter[system_user_id]"], undefined);
  } finally {
    delete globalThis.__backupsServer;
  }
});
