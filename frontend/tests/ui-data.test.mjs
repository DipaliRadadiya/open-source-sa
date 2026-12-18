import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeEach, describe, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";
import { getMessageFallback } from "../i18n/message-fallback.js";
import { locales } from "../i18n/routing.js";
import { collapseRepeats } from "../lib/activity-log/collapse-repeats.js";
import { lowerFirst } from "../lib/activity-log/lower-first.js";
import { api } from "../lib/api/client.js";
import { isGatewayBlip, GATEWAY_BACKOFFS_MS } from "../lib/api/restart-blip.js";
import { fetchWithRetry, readWithRetry } from "../lib/api/retry.js";
import {
  MAX_SLICES,
  OTHER_TOKEN,
  SERIES_TOKENS,
  breakdownOption,
  foldCategories,
} from "../lib/charts/breakdown-option.js";
import { othersRunning } from "../lib/databases/health.js";
import { cleanLines } from "../lib/logs/clean-lines.js";
import { resolveFollow, AUTO_FOLLOW_MAX_BYTES } from "../lib/logs/follow-preference.js";
import { allInstalled, firstInstallable, installOptions, resolveVersion } from "../lib/runtime/install-options.js";
import { syncItemName } from "../lib/server/sync-names.js";
import { installHome } from "../lib/services/install-home.js";

describe("Activity feed", () => {
  const login = (id, userId = 2) => ({
    id,
    type: "user",
    action: "logged_in",
    user: { id: userId, username: `u${userId}` },
    is_system: false,
  });

  test("a run of identical events becomes one row with a count", () => {
    const groups = collapseRepeats([login(5), login(4), login(3), login(2), login(1)]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].count, 5);
    assert.equal(groups[0].newest.id, 5);
    assert.equal(groups[0].oldest.id, 1);
  });

  test("a different event between two repeats keeps them apart", () => {
    const role = { id: 3, type: "user", action: "role_assigned", user: { id: 2 }, is_system: false };
    const groups = collapseRepeats([login(4), role, login(2), login(1)]);
    assert.deepEqual(groups.map((g) => [g.newest.action, g.count]), [
      ["logged_in", 1],
      ["role_assigned", 1],
      ["logged_in", 2],
    ]);
  });

  test("sign-ins by different users stay separate", () => {
    const groups = collapseRepeats([login(2, 7), login(1, 2)]);
    assert.equal(groups.length, 2);
  });

  test("a scheduled action never merges with the same action by a person", () => {
    const byPerson = { id: 2, type: "setting", action: "auto_rebooted", user: { id: 2 }, is_system: false };
    const byTimer = { ...byPerson, id: 1, is_system: true };
    assert.equal(collapseRepeats([byPerson, byTimer]).length, 2);
  });

  test("the cap counts rows, not entries", () => {
    const groups = collapseRepeats([login(9), login(8), login(7), login(6, 3), login(5, 4)], { max: 2 });
    assert.equal(groups.length, 2);
    assert.equal(groups[0].count, 3);
  });

  test("missing and empty feeds have no rows", () => {
    assert.deepEqual(collapseRepeats([]), []);
    assert.deepEqual(collapseRepeats(), []);
  });

  test("a merged action collapses per person, not per run", () => {
    const groups = collapseRepeats(
      [login(6, 2), login(5, 7), login(4, 2), login(3, 2), login(2, 7), login(1, 2)],
      { mergeAcross: ["logged_in"] },
    );
    assert.deepEqual(
      groups.map((g) => [g.newest.user.id, g.count]),
      [
        [2, 4],
        [7, 2],
      ],
    );
  });

  test("a merged group keeps the position of its most recent entry", () => {
    const groups = collapseRepeats([login(9, 7), login(8, 2), login(7, 7)], {
      mergeAcross: ["logged_in"],
    });
    assert.deepEqual(groups.map((g) => g.newest.id), [9, 8]);
    assert.equal(groups[0].oldest.id, 7);
  });

  test("actions outside the list keep adjacency-only grouping", () => {
    const role = (id) => ({ id, type: "user", action: "role_assigned", user: { id: 2 }, is_system: false });
    const groups = collapseRepeats([role(4), login(3), role(2), role(1)], {
      mergeAcross: ["logged_in"],
    });
    assert.deepEqual(groups.map((g) => [g.newest.action, g.count]), [
      ["role_assigned", 1],
      ["logged_in", 1],
      ["role_assigned", 2],
    ]);
  });

  test("an ordinary capitalised label joins mid-sentence", () => {
    assert.equal(lowerFirst("Logged in"), "logged in");
    assert.equal(lowerFirst("Password changed"), "password changed");
    assert.equal(lowerFirst("Role assigned"), "role assigned");
  });

  test("an acronym keeps its capitals", () => {
    assert.equal(lowerFirst("SSH key added"), "SSH key added");
    assert.equal(lowerFirst("PHP settings updated"), "PHP settings updated");
    assert.equal(lowerFirst("API token created"), "API token created");
  });

  test("text that does not start with a letter is left alone", () => {
    assert.equal(lowerFirst("2FA enabled"), "2FA enabled");
    assert.equal(lowerFirst("· started"), "· started");
    assert.equal(lowerFirst("लॉग इन किया"), "लॉग इन किया");
  });

  test("already lowercase text is returned unchanged", () => {
    assert.equal(lowerFirst("logged in"), "logged in");
  });

  test("empty or single-letter labels are safe to display", () => {
    assert.equal(lowerFirst(""), "");
    assert.equal(lowerFirst("A"), "A");
    assert.equal(lowerFirst(null), "");
    assert.equal(lowerFirst(undefined), "");
  });

  // German nouns keep their capitals mid-sentence.
  test("German text is never lower-cased", () => {
    assert.equal(lowerFirst("Sicherungsziel Archiv entfernt", "de"), "Sicherungsziel Archiv entfernt");
    assert.equal(lowerFirst("Angemeldet", "de-DE"), "Angemeldet");
    assert.equal(lowerFirst("Logged in", "en"), "logged in");
    assert.equal(lowerFirst("Connecté", "fr"), "connecté");
    assert.equal(lowerFirst("A sauvegardé boutique", "fr"), "a sauvegardé boutique");
    assert.equal(lowerFirst("SSH key added", "en"), "SSH key added");
  });
});

describe("Missing translations", () => {
  test("a snake_case identifier from the API becomes a sentence fragment", () => {
    assert.equal(getMessageFallback({ key: "a.b.set_ownership" }), "Set ownership");
    assert.equal(getMessageFallback({ key: "x.restart_workers" }), "Restart workers");
  });

  test("the namespace is dropped — only the last segment says anything", () => {
    assert.equal(
      getMessageFallback({ key: "applications.details.steps.seed_env" }),
      "Seed env",
    );
  });

  test("camelCase keys are split into words", () => {
    assert.equal(getMessageFallback({ key: "x.thisKeyDoesNotExist" }), "This key does not exist");
  });

  test("only the first letter is capitalised", () => {
    assert.equal(getMessageFallback({ key: "x.cache_warm_up" }), "Cache warm up");
  });

  test("a single word still works", () => {
    assert.equal(getMessageFallback({ key: "x.verify" }), "Verify");
  });

  test("a key with nothing to say falls back to itself rather than empty", () => {
    assert.equal(getMessageFallback({ key: "e." }), "e.");
    assert.equal(getMessageFallback({ key: "" }), "");
  });
});

describe("Panel messages", () => {
  const messages = Object.fromEntries(locales.map((locale) => [
    locale, JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8")),
  ]));
  const { en } = messages;
  const get = (dictionary, key) => key.split(".").reduce((value, part) => value?.[part], dictionary);

  function translated(keys, { distinct = false } = {}) {
    for (const locale of locales) {
      for (const key of keys) {
        const value = get(messages[locale], key);
        assert.equal(typeof value, "string", `${locale}: ${key}`);
        assert.ok(value.trim(), `${locale}: ${key} is empty`);
        if (distinct && locale !== "en") assert.notEqual(value, get(en, key), `${locale}: ${key} is untranslated`);
      }
    }
  }

  test("process totals and backup copy actions are localized", () => {
    translated(["serverDashboard.processes.summaryOfTotal", "backups.history.copyUid"]);
    for (const locale of locales) assert.match(messages[locale].serverDashboard.processes.summaryOfTotal, /\{total\}/, locale);
  });

  test("the cleanup schedule explains how to turn it off", () => {
    assert.match(en.diskCleaner.schedule.pickSomething, /off/i);
  });

  test("certificate warnings, Supervisor installation and unknown passwords are localized", () => {
    const ssl = ["servingStale", "servingStaleDetail", "reloadWebServer", "reloaded", "reloadFailed", "nameStale"];
    const supervisor = ["install", "installing", "installFailed"];
    translated([
      ...ssl.map((key) => `applications.domains.ssl.${key}`),
      ...supervisor.map((key) => `applications.workers.supervisor.${key}`),
      "databases.users.passwordUnknown",
    ]);
    translated(["applications.workers.supervisor.missing"], { distinct: true });
  });

  test("the system user deletion option names the sessions it ends", () => {
    assert.equal(en.systemUsers.delete.endSessions, "End sessions");
  });

  test("file breakdown headers, states and categories are localized", () => {
    const keys = ["title", "subtitle", "unavailable", "empty", "truncated", "columnType", "columnSize", "columnFiles"];
    const types = ["images", "video", "audio", "code", "documents", "archives", "database", "logs", "fonts", "other"];
    translated([
      ...keys.map((key) => `applications.files.breakdown.${key}`),
      ...types.map((type) => `applications.files.breakdown.types.${type}`),
    ]);
  });

  test("monitor axes and security indicators have labels, including the load interval", () => {
    translated([
      "databases.monitor.axisQps", "databases.monitor.axisCount", "serverDashboard.charts.loadShort",
      "settings.tabs.rootLoginHint", "applications.noSslBadge",
    ]);
    for (const locale of locales) assert.match(messages[locale].serverDashboard.charts.loadShort, /\{minutes\}/, locale);
  });

  test("filtered lists omit descriptions that only repeated the title", () => {
    for (const locale of locales) {
      for (const key of [
        "applications.empty.filteredDescription", "applications.files.empty.filteredDescription",
        "databases.empty.filteredDesc", "systemUsers.empty.filteredDesc",
      ]) assert.equal(get(messages[locale], key), undefined, `${locale}: ${key}`);
    }
  });

  test("the filtered database title names the missing results", () => {
    translated(["databases.empty.filteredTitle"]);
    assert.equal(en.databases.empty.filteredTitle, "No matching databases");
  });

  test("empty list descriptions add information to their titles", () => {
    const stop = new Set(
      "a an the and or of for to in on is are this that your you it its with by from as at be can will into per each all any".split(" "),
    );
    const words = (text) => text.toLowerCase().replace(/\{[^}]*\}|<[^>]*>/g, " ").replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/).filter((word) => word && !stop.has(word))
      .map((word) => word.replace(/ies$/, "y").replace(/(es|s)$/, "").replace(/(ing|ed)$/, ""));

    function check(node) {
      for (const [key, copy] of Object.entries(node)) {
        if (!copy || typeof copy !== "object") continue;
        if (key === "empty" || key === "emptyFiltered") {
          for (const [title, body] of [
            [copy.title, copy.description ?? copy.desc ?? copy.body],
            [copy.filteredTitle, copy.filteredDescription ?? copy.filteredDesc],
          ]) {
            if (!title || !body) continue;
            const subject = new Set(words(title));
            const details = new Set(words(body));
            const repeats = subject.size && [...subject].every((word) => details.has(word));
            assert.ok(!repeats || details.difference(subject).size > 1, `${title}: ${body}`);
          }
        }
        check(copy);
      }
    }
    check(en);
  });

  test("a failed Redis password removal does not use the success message", () => {
    for (const locale of locales) {
      const redis = messages[locale].settings.performance.redis;
      assert.ok(redis.removeFailed?.trim(), locale);
      assert.notEqual(redis.removeFailed, redis.removed, locale);
    }
  });

  test("an unknown certificate has a separate status label", () => {
    translated(["applications.domains.tabs.sslUnknown"]);
  });

  test("an unavailable backup history has its own message", () => {
    translated(["backups.application.historyFailed"]);
  });

  test("an unavailable activity feed has its own message", () => {
    translated(["admin.feed.failed"]);
  });

  test("an unknown database engine list has a dashboard label", () => {
    translated(["serverDashboard.info.enginesUnknown"]);
  });

  test("form length errors name the limit", () => {
    for (const locale of locales) {
      for (const key of ["max255", "max63", "max60", "max1000"]) {
        assert.match(messages[locale].validation[key], /\d/, `${locale}: ${key}`);
      }
    }
  });

  test("duplicate integration messages interpolate the saved account or destination name", () => {
    for (const locale of locales) {
      const { git, storage } = messages[locale];
      assert.ok(git.connect.alreadyConnected.includes("{label}"), locale);
      assert.ok(storage.connect.alreadyAdded.includes("{name}"), locale);
      assert.doesNotMatch(git.connect.alreadyConnected + storage.connect.alreadyAdded, /'\{(label|name)\}'/, locale);
    }
  });

  test("Git and storage failures are translated for each operation", () => {
    translated([
      "validation.hostForbidden", "storage.connect.failed", "storage.connect.testNotRun", "storage.edit.failed",
      "storage.replace.failed", "storage.replace.replacedNotTested", "storage.row.testNotRun",
      "git.connect.failed", "git.edit.failed", "git.replace.failed",
    ], { distinct: true });
    assert.doesNotMatch(en.storage.connect.credentialsNote, /^Keys/);
  });

  test("German feed sentences separate the actor and action with a colon", () => {
    const { sentenceOnce, sentenceRepeated } = messages.de.admin.feed;
    assert.equal(sentenceOnce, "{who}: {what}");
    assert.match(sentenceRepeated, /^\{who\}: \{what\} /);
  });
});

test("the load failure check reports how many error boxes it verified", () => {
  const result = execFileSync(process.execPath, ["scripts/check-load-failed.mjs"], { encoding: "utf8" });
  assert.match(result, /load-failed ok/);
  assert.match(result, /\d+ error boxes/);
});

describe("Server logs", () => {
  const small = { readable: true, size: 4096 };
  const huge = { readable: true, size: AUTO_FOLLOW_MAX_BYTES + 1 };

  test("turning it off stays off across a refresh", () => {
    assert.equal(resolveFollow("off", small), false);
  });

  test("no stored choice keeps the size-based default", () => {
    assert.equal(resolveFollow(null, small), true);
    assert.equal(resolveFollow(null, huge), false);
  });

  test("an explicit yes is still refused on a file past the limit", () => {
    assert.equal(resolveFollow("on", huge), false);
    assert.equal(resolveFollow("on", small), true);
  });

  test("a log that cannot be read is never followed", () => {
    assert.equal(resolveFollow("on", { readable: false, size: 10 }), false);
    assert.equal(resolveFollow(null, null), false);
  });

  test("log lines lose their terminal colour codes", () => {
    assert.deepEqual(cleanLines(["\u001b[36m2026\u001b[0m [\u001b[38;5;117mDB\u001b[0m] ok"]), ["2026 [DB] ok"]);
  });
});

describe("Server status", () => {
  test("the panel's own status query is not counted as a running query", () => {
    assert.equal(othersRunning(1), 0);
    assert.equal(othersRunning(3), 2);
    assert.equal(othersRunning(0), 0);
    assert.equal(othersRunning(null), null);
    assert.equal(othersRunning(undefined), null);
  });

  test("a synced cron job uses evidence.name when the backend sends it", () => {
    const withName = syncItemName({
      resource_type: "cronjob", resource_key: "reports:abc123hash", evidence: { name: "Nightly report" },
    });
    assert.equal(withName.name, "Nightly report");
    assert.equal(withName.owner, "reports");
    const without = syncItemName({ resource_type: "cronjob", resource_key: "reports:backup-job" });
    assert.equal(without.name, "backup-job");
  });
});

describe("File size breakdown", () => {
  const cat = (key, bytes, count = 1) => ({ key, bytes, count });

  test("a list that already fits is left alone", () => {
    const list = [cat("images", 5), cat("code", 3)];

    assert.deepEqual(foldCategories(list), { slices: list, folded: [] });
  });

  test("exactly six categories still fit", () => {
    const list = Array.from({ length: 6 }, (_, i) => cat(`k${i}`, 10 - i));

    assert.equal(foldCategories(list).slices.length, 6);
    assert.equal(MAX_SLICES, 6);
  });

  test("categories beyond the first five share an Other slice when the list overflows", () => {
    const list = Array.from({ length: 9 }, (_, i) => cat(`k${i}`, 100 - i, 2));

    const { slices, folded } = foldCategories(list);

    assert.equal(slices.length, MAX_SLICES);
    assert.equal(slices.at(-1).key, "other");
    assert.equal(slices.at(-1).isTail, true);
    assert.equal(folded.length, 4);
  });

  test("the folded slice carries the tail's whole size and count", () => {
    const list = Array.from({ length: 8 }, (_, i) => cat(`k${i}`, 10, 3));

    const { slices } = foldCategories(list);

    assert.equal(slices.at(-1).bytes, 30);
    assert.equal(slices.at(-1).count, 9);
  });

  test("a missing list produces no slices", () => {
    assert.deepEqual(foldCategories(undefined), { slices: [], folded: [] });
  });

  test("slices take the categorical tokens in fixed order", () => {
    const tokens = Object.fromEntries(
      SERIES_TOKENS.map((token, i) => [token, `#00000${i}`]),
    );
    tokens[OTHER_TOKEN] = "#999999";

    const { slices } = foldCategories(
      Array.from({ length: 9 }, (_, i) => cat(`k${i}`, 100 - i)),
    );

    const option = breakdownOption({ slices, tokens, label: (k) => k });
    const colours = option.series[0].data.map((d) => d.itemStyle.color);

    assert.deepEqual(colours.slice(0, 5), SERIES_TOKENS.map((tk) => tokens[tk]));
    assert.equal(colours.at(-1), "#999999");
  });

  test("slice labels are hidden", () => {
    const option = breakdownOption({
      slices: [cat("images", 5)],
      tokens: {},
      label: (k) => k,
    });

    assert.equal(option.series[0].label.show, false);
  });

  test("segments are separated by a surface-coloured gap", () => {
    const option = breakdownOption({
      slices: [cat("images", 5), cat("code", 3)],
      tokens: { card: "#ffffff" },
      label: (k) => k,
    });

    assert.equal(option.series[0].itemStyle.borderColor, "#ffffff");
    assert.equal(option.series[0].itemStyle.borderWidth, 2);
  });

  test("the chart has a nonzero inner radius", () => {
    const option = breakdownOption({
      slices: [cat("images", 5)],
      tokens: {},
      label: (k) => k,
    });

    assert.equal(option.series[0].type, "pie");
    assert.ok(Array.isArray(option.series[0].radius));
    assert.notEqual(option.series[0].radius[0], 0);
  });
});

describe("Installation recovery links", () => {
  test("a failed database engine goes to the databases page, not setup", () => {
    for (const engine of ["mongodb", "mysql", "mariadb"]) {
      assert.equal(installHome(engine).href, "/databases", engine);
    }
  });

  test("a failed PHP version goes to the PHP page", () => {
    for (const key of ["php8.5-fpm", "php8.4-fpm", "php7.4-fpm"]) {
      assert.equal(installHome(key).href, "/php");
    }
  });

  test("fail2ban goes to its own page", () => {
    assert.equal(installHome("fail2ban").href, "/fail2ban");
  });

  test("services without a dedicated recovery page fall back to setup", () => {
    for (const key of ["nginx", "redis", "supervisor", "something-new", "", undefined]) {
      assert.equal(installHome(key).href, "/setup");
    }
  });

  test("PHP, database and phpMyAdmin services have distinct recovery links", () => {
    assert.notEqual(installHome("php8.5-fpm").href, "/databases");
    assert.notEqual(installHome("mysql").href, "/php");
    assert.equal(installHome("phpmyadmin").href, "/setup");
  });

  test("installable services have recovery pages outside the setup wizard", () => {
    for (const key of ["mariadb", "mysql", "mongodb", "postgresql", "php8.4-fpm", "fail2ban", "docker"]) {
      assert.notEqual(installHome(key).href, "/setup", key);
    }
  });
});

describe("Runtime version picker", () => {
  const OFFERED = [
    { version: "26.8.1", lifecycle: { status: "current" } },
    { version: "25.9.0", lifecycle: { status: "eol" } },
    { version: "24.20.0", lifecycle: { status: "lts" } },
  ];
  const INSTALLED = [{ version: "25.9.0" }, { version: "24.20.0", is_default: true }];

  test("an offered version that is already on the server is marked", () => {
    const options = installOptions(OFFERED, INSTALLED);

    assert.deepEqual(
      options.map((o) => [o.version, o.installed]),
      [["26.8.1", false], ["25.9.0", true], ["24.20.0", true]],
    );
    assert.equal(options.length, OFFERED.length);
    assert.deepEqual(options[0].lifecycle, { status: "current" });
  });

  test("plain version strings work as the installed list too", () => {
    const options = installOptions(OFFERED, ["24.20.0"]);
    assert.deepEqual(options.map((o) => o.installed), [false, false, true]);
  });

  test("matching is exact, so a newer patch of an installed major is still offered", () => {
    // fnm offers the latest patch of each major version.
    const options = installOptions([{ version: "24.20.1" }], [{ version: "24.20.0" }]);
    assert.equal(options[0].installed, false);
  });

  test("the dialog opens on something you can actually install", () => {
    assert.equal(firstInstallable(installOptions(OFFERED, INSTALLED)), "26.8.1");
    assert.equal(
      firstInstallable(installOptions(OFFERED, [{ version: "26.8.1" }])),
      "25.9.0",
    );
  });

  test("everything installed is its own answer, not 'nothing available'", () => {
    const all = installOptions(OFFERED, OFFERED);
    assert.equal(allInstalled(all), true);
    assert.equal(firstInstallable(all), "");

    assert.equal(allInstalled(installOptions([], INSTALLED)), false);
    assert.equal(allInstalled(installOptions(OFFERED, [])), false);
  });

  test("missing versions and incomplete entries are ignored", () => {
    assert.deepEqual(installOptions(), []);
    assert.deepEqual(installOptions(null, null), []);
    assert.deepEqual(installOptions([{ lifecycle: {} }, { version: "8.5" }], []).length, 1);
    assert.equal(firstInstallable(), "");
    assert.equal(allInstalled(), false);
  });

  test("the picker recovers when its choice leaves the list", () => {
    // Radix shows a blank trigger when the selected value no longer matches an option.
    const before = installOptions(OFFERED, INSTALLED);
    assert.equal(resolveVersion(null, before), "26.8.1");

    // The API removes a version from the offered list while it installs.
    const offeredDuring = [...OFFERED.slice(1), { version: "22.23.2", lifecycle: {} }];
    const during = installOptions(offeredDuring, INSTALLED);
    assert.equal(resolveVersion("26.8.1", during), "22.23.2", "must fall back, not blank");

    const after = installOptions(
      [...OFFERED, { version: "22.23.2", lifecycle: {} }],
      [...INSTALLED, { version: "26.8.1" }],
    );
    assert.equal(resolveVersion("26.8.1", after), "22.23.2");
  });

  test("a choice that is still installable is left alone", () => {
    const options = installOptions(OFFERED, INSTALLED);
    assert.equal(resolveVersion("26.8.1", options), "26.8.1");
  });

  test("nothing selectable resolves to empty, which disables Install", () => {
    assert.equal(resolveVersion("8.4", installOptions(OFFERED, OFFERED)), "");
    assert.equal(resolveVersion(null, []), "");
    assert.equal(resolveVersion(undefined, undefined), "");
  });

  test("a failed install is not installed, so it can be retried", () => {
    const options = installOptions(
      [{ version: "8.2" }, { version: "8.3" }],
      [{ version: "8.2", status: "failed" }, { version: "8.3", status: "ready" }],
    );
    assert.equal(options.find((o) => o.version === "8.2").installed, false);
    assert.equal(options.find((o) => o.version === "8.3").installed, true);
    assert.equal(firstInstallable(options), "8.2");
  });

  test("installing or removing a version prevents a second installation", () => {
    const options = installOptions(
      [{ version: "8.4" }, { version: "8.5" }],
      [{ version: "8.4", status: "installing" }, { version: "8.5", status: "removing" }],
    );
    assert.equal(options.find((o) => o.version === "8.4").installed, true);
    assert.equal(options.find((o) => o.version === "8.5").installed, true);
  });

  test("a plain list of version strings still works", () => {
    const options = installOptions([{ version: "22" }, { version: "24" }], ["22"]);
    assert.equal(options.find((o) => o.version === "22").installed, true);
    assert.equal(options.find((o) => o.version === "24").installed, false);
  });
});

describe("Gateway retries", () => {
  let waits;
  beforeEach((t) => {
    // Record the backoff without sleeping through server restarts.
    waits = [];
    t.mock.method(globalThis, "setTimeout", (callback, delay, ...args) => {
      waits.push(delay);
      return setImmediate(callback, ...args);
    });
  });

  function scripted(statuses, bodies = {}) {
    const calls = [];
    const adapter = async (config) => {
      calls.push(config.method);
      const status = statuses[Math.min(calls.length - 1, statuses.length - 1)];
      const response = { status, statusText: "", headers: {}, config, data: bodies[status] ?? {} };
      if (status >= 400) {
        const error = new Error(`status ${status}`);
        error.response = response;
        error.config = config;
        throw error;
      }
      return response;
    };
    return { adapter, calls };
  }

  test("the backoff is 1 s, 2 s, 3 s and covers 502, 504 and a bare 503 only", () => {
    assert.deepEqual(GATEWAY_BACKOFFS_MS, [1000, 2000, 3000]);
    assert.equal(isGatewayBlip({ response: { status: 502 } }), true);
    assert.equal(isGatewayBlip({ response: { status: 504 } }), true);
    assert.equal(isGatewayBlip({ response: { status: 503, data: {} } }), true);
    assert.equal(isGatewayBlip({ response: { status: 503, data: { message: "Updates are running." } } }), false);
    assert.equal(isGatewayBlip({ response: { status: 500 } }), false);
  });

  test("a GET succeeds after two temporary gateway failures", async () => {
    const { adapter, calls } = scripted([502, 502, 200]);
    const res = await api.get("/x", { adapter });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 3);
  });

  test("a GET still failing after three retries shows the error", async () => {
    const { adapter, calls } = scripted([502, 502, 502, 502, 200]);
    await assert.rejects(api.get("/x", { adapter }), (error) => error.response.status === 502);
    assert.equal(calls.length, 4);
    assert.deepEqual(waits, [1000, 2000, 3000]);
  });

  test("a POST is not repeated after a 502", async () => {
    const { adapter, calls } = scripted([502, 200]);
    await assert.rejects(api.post("/x", {}, { adapter }), (error) => error.response.status === 502);
    assert.equal(calls.length, 1);
  });

  test("an opted-in POST gets one retry on a bare 503", async () => {
    const { adapter, calls } = scripted([503, 200]);
    const res = await api.post("/x", {}, { adapter, retryRestart: true });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 2);
  });

  const fetchScript = (statuses) => {
    let n = 0;
    return {
      run: async () => new Response("{}", { status: statuses[Math.min(n++, statuses.length - 1)] }),
      count: () => n,
    };
  };

  test("server-side reads recover from gateway errors and stop after three retries", async () => {
    const ok = fetchScript([502, 504, 200]);
    assert.equal((await fetchWithRetry(ok.run)).status, 200);
    assert.equal(ok.count(), 3);

    const list = fetchScript([502, 200]);
    assert.equal((await readWithRetry(list.run)).status, 200);

    const down = fetchScript([502, 502, 502, 502, 200]);
    assert.equal((await readWithRetry(down.run)).status, 502);
    assert.equal(down.count(), 4);
  });

  test("a 503 with a panel message and a plain 500 return immediately", async () => {
    let n = 0;
    const busy = async () => {
      n++;
      return new Response(JSON.stringify({ message: "Updates are running." }), { status: 503 });
    };
    assert.equal((await readWithRetry(busy)).status, 503);
    assert.equal(n, 1);
    const failed = fetchScript([500, 200]);
    assert.equal((await readWithRetry(failed.run)).status, 500);
    assert.equal(failed.count(), 1);
  });
});

test("Clear filters removes event kind and security from the server activity log", async () => {
  installDom();
  const { createElement } = await import("react");
  const { render, fireEvent } = await import("@testing-library/react");
  const { IntlProvider } = await import("use-intl");
  const { MyActivityTable } = await loadComponent("components/activity-log/my-activity-table.jsx", {
    "next/navigation": "tests/support/query-navigation-stub.js",
  });
  const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
  window.history.replaceState(null, "", "/activity-log?search=missing&type=user&action=test&kind=created&security=1&page=3&per_page=20");
  const view = render(createElement(IntlProvider, { locale: "en", messages, timeZone: "UTC" },
    createElement(MyActivityTable, { data: [], hasFilters: true }),
  ));
  fireEvent.click(view.getByRole("button", { name: messages.activity.empty.clear }));
  view.unmount();
  assert.equal(window.location.search, "?per_page=20");
});

test("Clear filters removes event kind and security from the admin activity log", async () => {
  installDom();
  const { createElement } = await import("react");
  const { render, fireEvent } = await import("@testing-library/react");
  const { IntlProvider } = await import("use-intl");
  const { ActivityTable } = await loadComponent("components/admin/activity/activity-table.jsx", {
    "next/navigation": "tests/support/query-navigation-stub.js",
  });
  const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
  window.history.replaceState(null, "", "/admin/activity-log?search=missing&type=user&action=test&kind=created&security=1&page=3&per_page=20");
  const view = render(createElement(IntlProvider, { locale: "en", messages, timeZone: "UTC" },
    createElement(ActivityTable, { data: [], hasFilters: true }),
  ));
  fireEvent.click(view.getByRole("button", { name: messages.activity.empty.clear }));
  view.unmount();
  assert.equal(window.location.search, "?per_page=20");
});
