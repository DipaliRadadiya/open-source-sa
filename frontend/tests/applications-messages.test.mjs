import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { UPDATABLE_SITE_TYPES } from "../lib/applications/app-update.js";
import { issueItems } from "../lib/applications/issue-items.js";
import { PROVISION_STEPS } from "../lib/applications/provision-steps.js";
import { groupForType } from "../lib/applications/type-categories.js";

const messages = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);
const en = messages.en.applications;

function checkTranslations(check) {
  for (const locale of locales) check(messages[locale].applications, locale);
}

describe("Application dashboard", () => {
  test("supported application updates have labels for every state and blocked action", () => {
    assert.deepEqual([...UPDATABLE_SITE_TYPES].sort(), [
      "adminer", "craftcms", "mautic", "moodle", "n8n", "nodered", "phpmyadmin", "statamic", "uptimekuma",
    ]);
    const states = ["running", "failed", "available", "up_to_date", "lookup_failed", "version_unknown", "not_active"];
    const reasons = ["noPermission", "not_active", "version_unknown", "lookup_failed", "up_to_date", "running", "unsupported"];
    checkTranslations(({ update }, locale) => {
      for (const state of states) assert.ok(update.state[state], `${locale} state.${state}`);
      for (const reason of reasons) assert.ok(update.blocked[reason], `${locale} blocked.${reason}`);
    });
  });

  test("health checks, backup status, deployments and process controls have labels", () => {
    const keys = {
      attention: ["checksFailed"],
      backups: ["noneKept"],
      source: ["inFlightReason", "inFlightNote"],
      process: ["stopTitle", "stopBody", "stopping", "alreadyRunning", "notRunning", "cancel"],
    };
    checkTranslations((app, locale) => {
      for (const [section, names] of Object.entries(keys)) {
        for (const name of names) assert.ok(app[section][name], `${locale} ${section}.${name}`);
      }
    });
  });

  test("each routed issue has a translated action", () => {
    const types = ["certificate", "dns", "worker", "php_eol", "deploy_failed", "disk"];
    const issues = types.map((type) => ({ type, message: type, severity: "warning" }));
    checkTranslations(({ attention }, locale) => {
      const items = issueItems(issues, 30, (type) => attention.issueAction[type]);
      assert.equal(items.length, types.length);
      for (const item of items) {
        assert.ok(item.href, item.label);
        assert.ok(item.action, `${locale} missing action for ${item.label}`);
      }
    });
  });

  test("domain, security and detection errors are translated without guessing the cause", () => {
    const fields = [
      (app) => app.domains.ssl.coverageGapManual,
      (app) => app.domains.toast.addFailed,
      (app) => app.domains.toast.updateFailed,
      (app) => app.security.saveFailed,
      (app) => app.siteTypeDetection.detectFailed,
    ];
    checkTranslations((app, locale) => {
      for (const field of fields) {
        assert.equal(typeof field(app), "string", locale);
        if (locale !== "en") assert.notEqual(field(app), field(en), `${locale}: ${field(en)}`);
      }
    });
    assert.doesNotMatch(en.siteTypeDetection.detectFailed, /directory/);
    assert.notEqual(messages.pt.applications.clone.what.dropsItems.workers, "Queue workers");
    assert.notEqual(messages.ru.applications.clone.what.dropsItems.workers, "Queue workers");
    assert.notEqual(messages.pt.applications.firewall.pageTitle, "Web Firewall");
  });

  test("TLS labels distinguish HTTPS, no certificate and browser warnings", () => {
    checkTranslations(({ domains }, locale) => {
      assert.ok(domains.secured, locale);
      assert.ok(domains.noCertificate, locale);
      assert.ok(domains.tabs.untrusted, locale);
    });
  });

  test("PHP and its version placeholder are preserved in every locale", () => {
    checkTranslations(({ columns, phpFact }, locale) => {
      assert.equal(columns.php, "PHP", locale);
      assert.equal(phpFact, "PHP {version}", locale);
    });
  });

  test("the panel error page distinguishes a panel failure from an application failure", () => {
    assert.equal(messages.en.errors.reason.server.title, "The panel could not load this");
    assert.match(messages.en.errors.reason.server.body, /not in your applications/);
  });

  test("deletion warnings pluralise linked databases and explain a partial failure", () => {
    checkTranslations(({ delete: copy }, locale) => {
      for (const key of ["removeDatabases", "removeDatabasesOn", "removeDatabasesOff"]) {
        assert.ok(copy[key], `${locale} missing ${key}`);
        assert.match(copy[key], /\{count, plural,/, `${locale} ${key}`);
      }
      assert.ok(copy.databasesFailed && copy.goToDatabases, locale);
      assert.equal(copy.databaseNote, undefined, locale);
    });
  });
});

describe("Creating an application", () => {
  test("a failed version lookup names the runtime", () => {
    checkTranslations(({ form }, locale) => assert.match(form.runtimeLoadFailed, /\{runtime\}/, locale));
  });

  test("the setup banner names the remaining steps", () => {
    for (const locale of locales) assert.match(messages[locale].setup.bannerBodyNamed, /\{names\}/, locale);
  });

  test("the review can explain which services and runtimes still need installing", () => {
    checkTranslations(({ form }, locale) => {
      assert.match(form.servicesInstallFirst, /\{names\}/, locale);
      assert.ok(form.runtimeNotInstalled, locale);
      assert.ok(form.servicesItem, locale);
    });
  });

  test("every picker group has a category label", () => {
    const categories = [
      "ai", "cms", "ecommerce", "developer", "development", "utility", "automation", "monitoring",
      "productivity", "business", "education", "marketing", "community", "made-up",
    ];
    const groups = new Set(["popular", "all", "others", ...categories.map((category) => groupForType({ category }))]);
    checkTranslations(({ form }, locale) => {
      for (const group of groups) {
        const name = `category${group.charAt(0).toUpperCase()}${group.slice(1)}`;
        assert.ok(form[name], `${locale} missing ${name}`);
      }
    });
  });

  test("a filtered search can name the category and count results elsewhere", () => {
    checkTranslations(({ form }, locale) => {
      const hint = form.typeNoResultsInCategory;
      assert.ok(hint, locale);
      for (const token of ["{query}", "{category}"]) assert.ok(hint.includes(token), `${locale} needs ${token}`);
      assert.match(hint, /\{count,\s*plural,/, locale);
      assert.ok(form.typeSearchAllCategories, locale);
    });
  });

  test("recipe hints use the visible tab names and retain the search and title placeholders", () => {
    checkTranslations(({ recipes }, locale) => {
      assert.match(recipes.tabOneClick, /^1-Click/, locale);
      assert.notEqual(recipes.tabDocker, "Docker", locale);
      assert.ok(recipes.tabOneClickShort && recipes.tabDockerShort, locale);
      assert.ok(recipes.searchDockerInstead.includes(recipes.tabDocker), locale);
      assert.ok(recipes.searchDockerInstead.includes("{query}"), locale);
      assert.ok(recipes.recipeAvailable.includes("{title}"), locale);
      assert.ok(recipes.useRecipe.includes("{title}"), locale);
    });
  });
});

describe("Site type detection", () => {
  test("changing a type changes the available screens without installing or moving files", () => {
    const copy = en.siteTypeDetection;
    assert.match(copy.changesBody, /screens/i);
    assert.match(copy.unchangedBody, /Nothing is installed/i);
    assert.match(copy.unchangedBody, /files/i);
    assert.ok(!("notAnInstall" in copy));
  });

  test("translations retain every detection message and its placeholders", () => {
    const keys = Object.keys(en.siteTypeDetection);
    const placeholders = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
    assert.ok(keys.length >= 13);
    checkTranslations(({ siteTypeDetection }, locale) => {
      assert.ok(siteTypeDetection, locale);
      for (const key of keys) {
        assert.ok(siteTypeDetection[key], `${locale} missing ${key}`);
        assert.deepEqual(placeholders(siteTypeDetection[key]), placeholders(en.siteTypeDetection[key]), `${locale} ${key}`);
      }
    });
  });
});

test("the staging badge uses the same word as the staging page", () => {
  checkTranslations(({ stagingBadge, staging }, locale) => {
    assert.ok(staging.pageTitle.toLowerCase().includes(stagingBadge.toLowerCase()), `${locale}: ${stagingBadge} vs ${staging.pageTitle}`);
  });
});

describe("Provisioning labels", () => {
  // The server publishes its translation catalogue as a PHP array.
  const catalogue = readFileSync(new URL("../../backend/lang/en/application.php", import.meta.url), "utf8");
  const section = catalogue.match(/'steps' => \[([\s\S]*?)\n {4}\],/)?.[1] ?? "";
  const steps = [...section.matchAll(/^\s*'([a-z_]+)' =>/gm)].map((match) => match[1]);

  test("the provisioning catalogue includes queueing and writing the environment", () => {
    assert.ok(steps.length > 20);
    assert.ok(steps.includes("queue") && steps.includes("write_env"));
  });

  test("the panel recognises every step in the server catalogue", () => {
    for (const step of steps) assert.ok(PROVISION_STEPS.has(step), step);
  });

  test("every step the server can fail at has a translated label", () => {
    // Steps thrown in code but missing from the catalogue showed as English words in every language.
    const root = new URL("../../backend/app/", import.meta.url);
    const source = readdirSync(root, { recursive: true })
      .filter((file) => file.endsWith(".php"))
      .map((file) => readFileSync(new URL(file, root), "utf8"))
      .join("\n");
    const failed = new Set([
      ...[...source.matchAll(/ProvisioningFailedException\(\s*'([a-z_]+)'/g)].map((match) => match[1]),
      ...[...source.matchAll(/'failed_step' => '([a-z_]+)'/g)].map((match) => match[1]),
    ]);
    assert.ok(failed.has("compose_no_port") && failed.has("container_exited"));
    checkTranslations(({ details }, locale) => {
      for (const step of failed) {
        assert.ok(details.steps[step], `${locale} missing ${step}`);
        if (locale !== "en") assert.notEqual(details.steps[step], en.details.steps[step], `${locale} left ${step} in English`);
      }
    });
  });

  test("every provisioning step has a label in every locale", () => {
    checkTranslations(({ details }, locale) => {
      for (const step of steps) {
        assert.ok(details.steps[step], `${locale} missing ${step}`);
        if (locale !== "en" && ["queue", "write_env", "write_unit", "dependencies"].includes(step)) {
          assert.notEqual(details.steps[step], en.details.steps[step], `${locale} left ${step} in English`);
        }
      }
    });
  });
});
