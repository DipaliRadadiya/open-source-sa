import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { IntlMessageFormat } from "intl-messageformat";
import { locales } from "../i18n/routing.js";
import { RequestFailedError } from "../lib/api/request-failed.js";

const dictionaries = locales.map((locale) => [
  locale, JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8")),
]);
const { en, es, de, ru, ja } = Object.fromEntries(dictionaries);

function expectTranslations(...paths) {
  for (const [locale, messages] of dictionaries) {
    for (const path of paths) {
      const text = path.split(".").reduce((m, key) => m?.[key], messages);
      assert.equal(typeof text, "string", `${locale}: ${path}`);
      assert.ok(text.trim(), `${locale}: ${path} is empty`);
    }
  }
}

describe("Sign-in and navigation", () => {
  test("expired sessions have a sign-in notice", () => {
    expectTranslations("auth.sessionExpired");
  });

  test("login throttling has a form error", () => {
    expectTranslations("auth.tooManyAttempts");
  });

  test("a failed sign-out has an explanation", () => {
    expectTranslations("common.logOutFailed");
  });

  test("setup can explain why installation is not permitted", () => {
    expectTranslations("setup.installNotPermitted");
  });

  test("keyboard navigation and connection recovery have accessible labels", () => {
    expectTranslations("common.skipToContent", "serverDashboard.recovered");
  });

  test("the server, admin and pagination landmarks have names", () => {
    expectTranslations("common.serverNavigation", "admin.navigationLabel", "pagination.label");
  });

  test("English headings use the same names as the breadcrumbs", () => {
    assert.equal(en.cronJobs.title, "Cron Jobs");
    assert.equal(en.sync.title, "Server Sync");
    assert.equal(en.logs.title, "System Logs");
    assert.equal(en.activity.server.title, "Activity Log");
  });

  test("Spanish and Russian activity headings keep sentence case", () => {
    assert.equal(es.activity.server.title, "Registro de actividad");
    assert.equal(ru.activity.server.title, "Журнал активности");
  });

  test("the activity page and admin navigation agree on its name", () => {
    for (const [locale, m] of dictionaries) assert.equal(m.admin.nav.activityLog, m.activity.server.title, locale);
  });

  test("the server activity log and its firewall shortcut have descriptions", () => {
    expectTranslations("activity.server.subtitle", "firewall.history.openLog");
    for (const [locale, m] of dictionaries) assert.equal(m.activity.mine.subtitle, undefined, locale);
  });

  test("activity types have localized names", () => {
    const types = [
      "application", "backup", "build_tools", "central", "cronjob", "database", "disk_cleaner", "fail2ban",
      "firewall", "git_account", "log", "node", "panel_update", "permission", "php", "role", "server", "service",
      "setting", "storage_destination", "sync", "system_user", "user",
    ];
    expectTranslations(...types.map((key) => `activity.types.${key}`));
  });

  test("the Central connection summary includes the time since the key was used", () => {
    for (const [locale, m] of dictionaries) assert.match(m.central.state.lastUsedShort, /\{ago\}/, locale);
  });

  test("role descriptions explain application and container permissions", () => {
    for (const key of ["app_dashboard", "app_container", "app_compose", "docker", "registry", "app_magic_login"]) {
      assert.ok(en.roles.form.permDesc[key], key);
    }
  });
});

describe("Request errors", () => {
  test("the fallback error has a translated title", () => {
    expectTranslations("errors.title");
  });

  test("maintenance advice leaves the recovery command out of translated text", () => {
    expectTranslations("errors.unavailable.title", "errors.unavailable.body", "errors.unavailable.stuck");
    for (const [locale, m] of dictionaries) assert.doesNotMatch(m.errors.unavailable.stuck, /artisan/, locale);
  });

  test("common failure reasons have a heading and explanation", () => {
    for (const kind of ["network", "forbidden", "notFound", "server"]) {
      expectTranslations(`errors.reason.${kind}.title`, `errors.reason.${kind}.body`);
    }
  });

  test("every request failure category has an explanation and next step", () => {
    const kinds = new Set([null, 400, 403, 404, 500, 502].map((status) =>
      new RequestFailedError({ url: "https://api.example.test/auth/me", status }).kind,
    ));
    assert.equal(kinds.size, 6);
    for (const kind of kinds) {
      expectTranslations(`errors.why.${kind}.title`, `errors.why.${kind}.body`, `errors.why.${kind}.next`);
    }
  });

  test("the main error cards describe both the problem and the recovery step", () => {
    for (const [locale, m] of dictionaries) {
      for (const kind of ["network", "server", "forbidden", "notFound"]) {
        const { title, body, next } = m.errors.why[kind];
        assert.ok(title.trim() && body.trim() && next.trim(), `${locale}: ${kind}`);
        assert.notEqual(body, next, `${locale}: ${kind}`);
      }
    }
  });

  test("request details label the endpoint, status, host and missing reply", () => {
    expectTranslations("errors.request.endpoint", "errors.request.status", "errors.request.host",
      "errors.request.noResponse", "errors.request.details");
  });

  test("the server's own message has an attribution", () => {
    expectTranslations("errors.request.serverSaid");
  });

  test("debug mode has a disclosure warning", () => {
    expectTranslations("errors.request.debugWarning");
  });

  test("recovery advice does not assume a service name or web server", () => {
    for (const [locale, m] of dictionaries) {
      for (const kind of ["network", "server", "forbidden", "notFound"]) {
        assert.doesNotMatch(m.errors.why[kind].next, /systemctl|sv-oss-api|nginx -t/, `${locale}: ${kind}`);
      }
    }
  });
});

describe("Applications and files", () => {
  test("Git onboarding points to the form that opens", () => {
    assert.doesNotMatch(en.git.empty.step2, /form above/);
    assert.match(en.git.empty.step2, /the form that opens/);
  });

  test("application setup has a distinct retry failure message", () => {
    expectTranslations("applications.details.retryFailed");
  });

  test("setup progress names the steps reported by the server", () => {
    const steps = ["ensure_account", "build", "create_admin", "schedule_cron", "start_app", "verify_install", "verify_serving"];
    for (const step of steps) assert.ok(en.applications.details.steps[step], step);
  });

  test("a stopped process has its own application status label", () => {
    expectTranslations("applications.processStoppedBadge");
  });

  test("certificate uploads explain that both PEM blocks are required", () => {
    expectTranslations("applications.domains.ssl.uploadNeedsBoth");
  });

  test("the folder lock warning explains what stays public", () => {
    expectTranslations("applications.rootLock.effectPublic");
    for (const [locale, m] of dictionaries) assert.ok(!m.applications.rootLock.body, locale);
  });

  test("environment restores promise a backup, not an immediate restart", () => {
    expectTranslations("applications.environment.history.confirmBody");
    const body = en.applications.environment.history.confirmBody;
    assert.doesNotMatch(body, /keeps running with the restored values/i);
    assert.match(body, /backed up first/i);
  });

  test("folders containing only hidden files have a pluralized heading", () => {
    expectTranslations("applications.files.empty.hiddenOnlyTitle", "applications.files.empty.hiddenOnlyDescription");
    for (const [locale, m] of dictionaries) assert.match(m.applications.files.empty.hiddenOnlyTitle, /\{count, plural,/, locale);
  });

  test("the file manager and application overview agree on unmeasured sizes", () => {
    for (const [locale, { applications }] of dictionaries) {
      assert.equal(applications.files.sizes.notMeasured, applications.size.notMeasured, locale);
      assert.equal(applications.files.size, undefined, locale);
      assert.equal(applications.files.actions.folderSize, undefined, locale);
    }
  });

  test("a failed folder measurement is distinct from a folder that is too large", () => {
    expectTranslations("applications.files.breakdown.measureFailed");
    for (const [locale, { applications }] of dictionaries) {
      const { measureFailed, unavailable } = applications.files.breakdown;
      assert.notEqual(measureFailed, unavailable, locale);
    }
    assert.doesNotMatch(en.applications.files.breakdown.measureFailed, /too large/i);
  });

  test("duplicate folder errors include the existing name", () => {
    for (const [locale, m] of dictionaries) assert.match(m.applications.files.newFolder.taken, /\{name\}/, locale);
  });

  test("generic worker guidance does not assume queues or Horizon", () => {
    assert.doesNotMatch(en.applications.workers.empty.descriptionGeneric, /Horizon|queue/i);
  });

  test("disabled worker labels describe the current state, not behavior at boot", () => {
    for (const [locale, m] of dictionaries) {
      assert.doesNotMatch(m.applications.workers.disabledTag, /boot|arrancar|बूट|Systemstart|démarr|inicializ|起動時|загрузк/i, locale);
    }
  });
});

describe("Security and validation", () => {
  test("the application page uses Fail2ban as its name without a navigation override", () => {
    for (const [locale, m] of dictionaries) {
      assert.ok(!m.common.navTitles?.app_fail2ban, locale);
      assert.equal(m.applications.fail2ban.pageTitle, "Fail2ban", locale);
    }
  });

  test("Fail2ban keeps its product name in every locale", () => {
    for (const [locale, m] of dictionaries) {
      const f = m.applications.fail2ban;
      for (const text of [f.empty.title, f.empty.action, f.state.on, f.saved, f.removeTitle, f.createAction]) {
        assert.match(text, /Fail2ban/, locale);
      }
    }
  });

  test("English Fail2ban copy avoids the generic attack protection label", () => {
    assert.doesNotMatch(JSON.stringify(en.applications.fail2ban), /attack protection/i);
  });

  test("Fail2ban settings explain retry and time limits", () => {
    expectTranslations("fail2ban.settings.maxretryRange", "fail2ban.settings.findtimeRange");
  });

  test("repeat offender jails have translated names and the Russian settings tab identifies ban rules", () => {
    expectTranslations("fail2ban.jails.names.recidive");
    assert.equal(ru.fail2ban.tabs.settings, "Параметры блокировки");
  });

  test("system users no longer have a duplicate SSH key removal prompt", () => {
    for (const [locale, m] of dictionaries) assert.equal(m.systemUsers.sshForm.removeConfirm, undefined, locale);
  });

  test("view-only users can distinguish withheld passwords and webhook secrets", () => {
    expectTranslations("databases.credentials.passwordWithheld", "applications.deployment.webhook.secretWithheld");
  });

  test("an unknown firewall state has a title", () => {
    expectTranslations("firewall.status.unknownTitle");
  });

  test("firewall removal warnings identify blocked and inactive rules", () => {
    for (const [locale, m] of dictionaries) {
      assert.match(m.firewall.rules.confirmBodyOnDeny, /\{rule\}/, locale);
      assert.match(m.firewall.rules.confirmBodyRuleOff, /\{rule\}/, locale);
    }
  });

  test("exposure warnings name the affected service instead of assuming a database", () => {
    for (const [locale, m] of dictionaries) {
      const warning = m.firewall.add.riskyExposure;
      assert.doesNotMatch(warning, /Databases|bases de datos|Datenbanken|bases de données|डेटाबेस|Bancos de dados|データベース|Базы данных/, locale);
      assert.match(warning, /\{name\}/, locale);
    }
  });

  test("port range messages do not exclude the last valid port", () => {
    for (const [locale, m] of dictionaries) assert.doesNotMatch(JSON.stringify(m), /65534/, locale);
  });

  test("firewall rule filters have accessible labels", () => {
    expectTranslations("firewall.rules.filters.stateLabel", "firewall.rules.filters.actionLabel",
      "firewall.rules.filters.originLabel", "firewall.rules.filters.sortLabel");
  });

  test("validation messages cover field limits, formats and worker configuration", () => {
    const codes = [
      "integer", "portRange", "stagingDomainRequired", "stagingDomainInvalid", "max12", "max4000", "max16384",
      "phpSize", "range", "functionList", "noSections", "hostIsUrl", "rootFormat", "rootTraversal", "noEnvironmentLine", "sftpAuthRequired",
    ];
    expectTranslations(...codes.map((code) => `validation.${code}`), "settings.validation.invalidHour");
  });

  test("database username, host and length validation errors are translated", () => {
    expectTranslations("validation.databaseUsernameReserved", "validation.databaseHost", "validation.max32", "validation.max255");
  });

  test("Japanese questions use full-width punctuation", () => {
    assert.doesNotMatch(JSON.stringify(ja), /[぀-ヿ㐀-鿿]\?/);
  });
});

describe("Databases and backups", () => {
  test("database status messages name the affected engine or user", () => {
    expectTranslations("databases.monitor.loadFailed");
    for (const [locale, { databases }] of dictionaries) {
      assert.match(databases.detail.engineDown, /\{engine\}/, locale);
      assert.match(databases.tables.unavailable, /\{engine\}/, locale);
      assert.match(databases.monitor.health.unknownBody, /\{engine\}/, locale);
      assert.match(databases.created.userTitle, /\{username\}/, locale);
    }
  });

  test("a failed restore status check has a message", () => {
    expectTranslations("backups.progress.checkFailed");
  });

  test("manual backups have the same label on the overview and application pages", () => {
    for (const [locale, { applications, backups }] of dictionaries) {
      assert.equal(backups.coverage.status.paused, backups.form.automaticOffShort, locale);
      assert.equal(applications.backups.state.paused, backups.form.automaticOffShort, locale);
    }
    assert.equal(en.backups.application.state.paused.title, "Manual backups only");
  });

  test("failed backup deletion avoids a double negative in singular and plural forms", () => {
    const message = new IntlMessageFormat(en.backups.history.delete.noneDeleted, "en");
    assert.equal(message.format({ count: 1 }), "The backup could not be deleted.");
    assert.equal(message.format({ count: 3 }), "None of the 3 backups could be deleted.");
    assert.doesNotMatch(de.backups.history.delete.noneDeleted, /Keines[^}]*nicht/);
  });

  test("timeouts and empty states describe what happened in the user's language", () => {
    assert.doesNotMatch(en.errors.noAnswer, /may or may not/);
    assert.doesNotMatch(en.services.error.noAnswer, /may or may not/);
    assert.doesNotMatch(en.applications.deployment.settings.scriptFallbackHint, /today/);
    assert.equal(en.backups.history.sizeNone, "No file");
    assert.equal(en.applications.logs.empty.badge, "Empty");
    expectTranslations("errors.noAnswer", "services.error.noAnswer", "diskCleaner.keep.nothingAtChoice", "backups.application.state.empty.body");
    for (const [locale, m] of dictionaries) {
      assert.match(m.services.error.noAnswer, /\{name\}/, locale);
      if (locale !== "en") assert.notEqual(m.backups.application.state.empty.body, en.backups.application.state.empty.body, locale);
    }
  });
});

test("Portuguese uses Brazilian wording", () => {
  const flatten = (value, path = "") =>
    typeof value === "string" ? [[path, value]] : Object.entries(value).flatMap(([key, child]) => flatten(child, path ? `${path}.${key}` : key));
  const european = /ficheir|contentor|utilizador|palavras?-passe|\bregistos?\b|\bseparador|anfitri|telemóvel|\becrã|\bequipa\b|tem a certeza|\bpelo que\b|\bIntroduza|\belimin|\bdefiniç|\bguard(?:ar|ad[oa]s?)\b|\best(?:á|ão) a [a-zà-ú]+[aei]r\b|(?:^|[.…—:]\s*)A (?:iniciar|obter|carregar|instalar|guardar|criar|remover|verificar)\b/;
  const pt = JSON.parse(readFileSync("messages/pt.json", "utf8"));
  const found = flatten(pt).filter(([, text]) => european.test(text)).map(([key, text]) => `${key}: ${text}`);
  assert.deepEqual(found, []);
});
