import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { errorTarget } from "../lib/api/error-target.js";
import { declaredDefault, toggleValue } from "../lib/applications/field-default.js";
import { orphanFieldNames, sharedFieldNames } from "../lib/applications/form-reset.js";
import { supportsRemoteUsers } from "../lib/databases/engine-capabilities.js";
import { changePasswordSchema } from "../lib/schemas/account.js";
import { applicationSchema, isValidApplicationDomain, securityFormSchema } from "../lib/schemas/application.js";
import { applicationBansResponseSchema } from "../lib/schemas/application-fail2ban.js";
import { stagingSafetyCopiesSchema } from "../lib/schemas/application-staging.js";
import {
  backupHasArchive,
  backupSchema,
  backupTargetFormSchema,
  restoreSchema,
  restoresResponseSchema,
} from "../lib/schemas/backup.js";
import { botRuleError } from "../lib/schemas/bot-rule.js";
import { createCronjobSchema, cronjobSchema, OTHER_USER } from "../lib/schemas/cronjob.js";
import {
  createDatabaseSchema,
  engineSchema,
  hostProblem,
  RESERVED_NAMES,
  reservedNames,
} from "../lib/schemas/database.js";
import { memoryCeilingBytes, PHP_SIZE_PATTERN, phpSizeToBytes } from "../lib/schemas/php-settings.js";
import { createStorageDestinationSchema, editStorageDestinationSchema } from "../lib/schemas/storage.js";
import { syncHandoverSchema } from "../lib/schemas/sync.js";
import { workerFormSchemaFor, WORKER_FORM_DEFAULTS } from "../lib/schemas/worker.js";

describe("Database engine capabilities", () => {
  const ENGINES = [
    {
      engine: "mariadb", driver: "sql", running: true, supports_remote_users: true,
      system_schemas: ["information_schema", "mysql", "performance_schema", "sys"],
    },
    {
      engine: "mongodb", driver: "mongo", running: true, supports_remote_users: true,
      system_schemas: ["admin", "config", "local"],
    },
    {
      engine: "postgresql", driver: "pgsql", running: true, supports_remote_users: false,
      system_schemas: ["postgres", "template0", "template1"],
    },
  ];

  test("the engine's system databases survive parsing", () => {
    const parsed = engineSchema.parse(ENGINES[2]);
    assert.deepEqual(parsed.system_schemas, ["postgres", "template0", "template1"]);
  });

  test("the reserved names include each server engine’s system databases", () => {
    const names = reservedNames(ENGINES);
    for (const owned of ["mysql", "information_schema", "admin", "postgres", "template0"]) {
      assert.ok(names.has(owned), `${owned} is a name the server owns`);
    }
    assert.equal(names.has("wordpress"), false);
  });

  test("an unfamiliar engine can reserve its own system databases", () => {
    const names = reservedNames([{ engine: "cockroach", system_schemas: ["crdb_internal"] }]);
    assert.ok(names.has("crdb_internal"));
  });

  test("missing server metadata falls back to the built-in reserved names", () => {
    const names = reservedNames([{ engine: "mariadb" }, { engine: "mongodb" }]);
    for (const owned of RESERVED_NAMES) assert.ok(names.has(owned), `${owned} fell out of the fallback`);
    assert.equal(reservedNames([]).size, RESERVED_NAMES.length);
  });

  test("the create form refuses a name the chosen server owns", () => {
    const schema = createDatabaseSchema(reservedNames(ENGINES));
    const base = { engine: "postgresql", create_user: false, connection_preference: "localhost" };
    const codes = (name) => {
      const result = schema.safeParse({ ...base, name });
      return result.success ? [] : result.error.issues.map((i) => i.message);
    };
    assert.ok(codes("template1").includes("databaseNameReserved"));
    assert.ok(codes("information_schema").includes("databaseNameReserved"));
    assert.deepEqual(codes("shop_live"), []);
  });

  test("without an engine list the form still rejects reserved names", () => {
    const schema = createDatabaseSchema();
    const result = schema.safeParse({
      name: "postgres",
      engine: "mariadb",
      create_user: false,
      connection_preference: "localhost",
    });
    assert.equal(result.success, false);
  });

  test("remote access follows the engine capabilities in a wrapped or plain list", () => {
    const wrapped = { engines: ENGINES, failed: false };
    assert.equal(supportsRemoteUsers(wrapped, "postgresql"), false);
    assert.equal(supportsRemoteUsers(wrapped, "mariadb"), true);

    assert.equal(supportsRemoteUsers(ENGINES, "postgresql"), false);

    for (const empty of [undefined, null, [], { engines: [] }, { failed: true }]) {
      assert.equal(supportsRemoteUsers(empty, "postgresql"), true, JSON.stringify(empty));
    }
    assert.equal(supportsRemoteUsers(wrapped, "cockroach"), true);
    assert.equal(supportsRemoteUsers({ engines: [{ engine: "mysql" }] }, "mysql"), true);
  });
});

describe("Application form defaults", () => {
  test("a toggle's default survives every shape PHP encodes it as", () => {
    // Boolean("false") is true in JavaScript.
    assert.equal(toggleValue(false), false);
    assert.equal(toggleValue("false"), false);
    assert.equal(toggleValue("0"), false);
    assert.equal(toggleValue(0), false);
    assert.equal(toggleValue(""), false);
    assert.equal(toggleValue(true), true);
    assert.equal(toggleValue("true"), true);
    assert.equal(toggleValue(1), true);
  });

  test("a missing default leaves the field unset", () => {
    // Radix can echo an empty string through onValueChange and clear the form value.
    assert.equal(declaredDefault({ type: "text" }), undefined);
    assert.equal(declaredDefault({ type: "text", default: null }), undefined);
    assert.equal(declaredDefault({ type: "text", default: "" }), undefined);
  });

  test("false and zero are valid defaults", () => {
    assert.equal(declaredDefault({ type: "toggle", default: false }), false);
    assert.equal(declaredDefault({ type: "toggle", default: "false" }), false);
    assert.equal(declaredDefault({ type: "number", default: 0 }), 0);
  });

  test("defaults are coerced to their declared types", () => {
    assert.equal(declaredDefault({ type: "number", default: "8" }), 8);
    assert.equal(declaredDefault({ type: "select", default: "mariadb" }), "mariadb");
    assert.equal(declaredDefault({ type: "text", default: "/web" }), "/web");
    assert.equal(declaredDefault({ type: "toggle", default: 1 }), true);
  });
});

describe("Switching application types", () => {
  const PRESTASHOP = ["name", "domain", "system_user_id", "shop_name", "admin_first_name",
    "admin_last_name", "admin_email", "admin_password", "country", "language", "timezone",
    "table_prefix", "php_version", "web_root"].map((name) => ({ name }));
  const WORDPRESS = ["name", "domain", "system_user_id", "site_title", "admin_user",
    "admin_email", "admin_password", "site_language", "timezone", "table_prefix",
    "php_version", "web_root"].map((name) => ({ name }));

  const COMMON = new Set(["site_type", "name", "domain", "system_user_id", "git_source",
    "git_account_id", "repository", "repository_url", "branch"]);

  test("PrestaShop's own answers do not follow you to WordPress", () => {
    const orphans = orphanFieldNames(PRESTASHOP, WORDPRESS, COMMON);
    assert.deepEqual(orphans.sort(), [
      "admin_first_name", "admin_last_name", "country", "language", "shop_name",
    ]);
    assert.ok(orphans.includes("shop_name"));
    assert.ok(orphans.includes("admin_first_name"));
  });

  test("a question both types ask keeps its answer", () => {
    const shared = sharedFieldNames(PRESTASHOP, WORDPRESS, COMMON);
    assert.deepEqual(shared.sort(), [
      "admin_email", "admin_password", "php_version", "table_prefix", "timezone", "web_root",
    ]);
    const orphans = new Set(orphanFieldNames(PRESTASHOP, WORDPRESS, COMMON));
    for (const name of shared) assert.ok(!orphans.has(name), `${name} was dropped as well as kept`);
  });

  test("the form's own fields belong to no type and are never touched", () => {
    const both = [
      ...orphanFieldNames(PRESTASHOP, WORDPRESS, COMMON),
      ...sharedFieldNames(PRESTASHOP, WORDPRESS, COMMON),
    ];
    for (const name of COMMON) assert.ok(!both.includes(name), `${name} would be reset`);
  });

  test("switching from WordPress to NodeBB drops PHP settings but keeps shared credentials", () => {
    const nodebb = ["name", "domain", "system_user_id", "admin_username", "admin_email",
      "admin_password", "node_version", "app_port"].map((name) => ({ name }));
    const orphans = orphanFieldNames(WORDPRESS, nodebb, COMMON);
    assert.ok(orphans.includes("site_title"));
    assert.ok(orphans.includes("php_version"), "a PHP version has no meaning on a Node app");
    assert.deepEqual(sharedFieldNames(WORDPRESS, nodebb, COMMON).sort(), ["admin_email", "admin_password"]);
  });

  test("missing and malformed fields are ignored and duplicate names are returned once", () => {
    assert.deepEqual(orphanFieldNames(undefined, undefined), []);
    assert.deepEqual(orphanFieldNames(null, WORDPRESS, COMMON), []);
    assert.deepEqual(sharedFieldNames(PRESTASHOP, null, COMMON), []);
    assert.deepEqual(orphanFieldNames([{}, { name: "" }, { name: "x" }], [], new Set()), ["x"]);
    assert.deepEqual(orphanFieldNames([{ name: "x" }, { name: "x" }], [], new Set()), ["x"]);
  });
});

describe("Validation errors", () => {
  // React Hook Form nests indexed errors where the list's FormMessage can't read them.
  test("a list item error is attached to the visible list field", () => {
    const fields = { file_excludes: ["a", "b", "c", "d"] };
    assert.equal(errorTarget("file_excludes.3", fields, fields), "file_excludes");
    assert.equal(errorTarget("database_excludes.0", { database_excludes: [] }, { database_excludes: [] }), "database_excludes");
  });

  test("a nested field keeps its own error", () => {
    const shape = { settings: { token: "" } };
    assert.equal(errorTarget("settings.token", shape, shape), "settings.token");
  });

  test("a plain field is unchanged", () => {
    assert.equal(errorTarget("name", { name: "" }, { name: "" }), "name");
  });

  test("a key the form does not have is refused", () => {
    assert.equal(errorTarget("port_from", { ports: "" }, { port_from: 22 }), null);
  });

  test("a key the request did not carry is refused", () => {
    const fields = { username: "", system_user_id: "" };
    assert.equal(errorTarget("username", fields, { system_user_id: 4 }), null);
  });

  // A preset sets the worker kind without rendering an input for it.
  test("a field the form holds but never renders is refused", () => {
    const fields = { name: "queue", kind: "horizon" };
    const sent = { name: "queue", kind: "horizon" };
    assert.equal(errorTarget("kind", fields, sent), "kind", "without the list it still lands on kind");
    assert.equal(errorTarget("kind", fields, sent, ["kind"]), null);
    assert.equal(errorTarget("name", fields, sent, ["kind"]), "name");
  });
});

describe("Form input rules", () => {
  test("database hosts require valid IPv4 addresses and prefixes from 0 to 32", () => {
    for (const bad of ["999.999.999.999", "1.2.3.4/99", "999.1.1.1", "1.2.3.4/33"]) {
      assert.equal(hostProblem(bad), "databaseHost", bad);
    }
    for (const good of ["10.0.0.1", "10.0.0.0/8", "0.0.0.0/0"]) {
      assert.equal(hostProblem(good), null, good);
    }
  });

  test("an IP address is not a domain", () => {
    for (const bad of ["127.0.0.1", "203.0.113.86", "-bad-.example.com", "qa..example.com", "localhost"]) {
      assert.equal(isValidApplicationDomain(bad), false, bad);
    }
    assert.equal(isValidApplicationDomain("1password.com"), true);
  });

  test("cron jobs cannot use reserved filenames or run as root", () => {
    const base = { name: "x", run_as: "1", command: "ls", expression: "@daily", active: true };
    for (const name of ["panel-scheduler", "Panel Scheduler", "php"]) {
      assert.equal(createCronjobSchema.safeParse({ ...base, name }).error?.issues[0]?.message, "cronNameReserved", name);
    }
    const runAs = (username) => createCronjobSchema.safeParse({ ...base, run_as: OTHER_USER, username });
    assert.equal(runAs("root").error?.issues[0]?.message, "cronRootRefused");
    assert.equal(runAs("www-data").success, true);
  });

  test("workers cannot override the user or write outside the application", () => {
    const schema = workerFormSchemaFor("/home/u/app");
    const base = { ...WORKER_FORM_DEFAULTS, name: "w", command: "php artisan queue:work" };
    assert.equal(schema.safeParse(base).success, true);
    assert.equal(schema.safeParse({ ...base, extra_config: "user=root" }).error?.issues[0]?.message, "noManagedWorkerKeys");
    assert.equal(schema.safeParse({ ...base, log_file: "/etc/x.log" }).error?.issues[0]?.message, "insideApplication");
    assert.equal(schema.safeParse({ ...base, directory: "/etc" }).error?.issues[0]?.message, "insideApplication");
    assert.equal(schema.safeParse({ ...base, log_file: "/home/u/app/logs/w.log" }).success, true);
  });

  test("bot blocker refuses words inside browser and search user agents", () => {
    for (const word of ["Chrome", "Safari", "Firefox", "Edg", "Windows", "Android", "AppleWebKit"]) {
      assert.equal(botRuleError(word), "browserWord", word);
    }
    assert.equal(botRuleError("Googlebot/2.1"), "searchEngine");
    for (const bot of ["GPTBot", "ClaudeBot", "CCBot", "Applebot-Extended"]) {
      assert.equal(botRuleError(bot), null, bot);
    }
  });

  test("the new password must differ from the current one", () => {
    const password = "Example123!";
    const result = changePasswordSchema.safeParse({ current_password: password, password, password_confirmation: password });
    assert.ok(result.error?.issues.some((issue) => issue.message === "passwordSameAsCurrent"));
  });

  test("storage rejects path traversal and requires a region or endpoint", () => {
    const add = createStorageDestinationSchema("aws");
    const cfg = { bucket: "b", region: "ap-south-1", access_key: "k", secret_key: "s" };
    assert.equal(add.safeParse({ name: "n", prefix: "../etc", config: cfg }).error?.issues[0]?.message, "prefixTraversal");
    const edit = editStorageDestinationSchema({ provider: "s3" });
    const save = (region) => edit.safeParse({ name: "n", prefix: "", config: { bucket: "b", region, endpoint: "" } });
    assert.equal(save("ap-south-1").success, true);
    assert.equal(save("").success, false);
  });

  test("password protection usernames are ASCII", () => {
    const result = securityFormSchema.safeParse({ enabled: true, username: "ünïcode", password: "longenough" });
    assert.equal(result.error?.issues[0]?.message, "securityUsernameAscii");
  });

  test("domain labels accept mixed case and punycode but not malformed names", () => {
    for (const domain of ["copy.blog.demo.test", "A-B.Example.COM", "x.co", "shop.xn--p1ai", "xn--d1acj3b.xn--p1ai"]) {
      assert.equal(isValidApplicationDomain(domain), true, domain);
    }
    for (const domain of [
      "localhost", "example.", "exa mple.com", "under_score.com", "a.b", "", "-shop.com", "shop-.com",
      "shop..com", "1.2.3.4", "shop.c0m", "shop.123", `${"a".repeat(64)}.com`,
    ]) {
      assert.equal(isValidApplicationDomain(domain), false, domain);
    }
  });

  test("bot rules accept short product names and versions, but not spaces or wildcards", () => {
    for (const value of ["My_Bot/1.0-beta", "xy", "x".repeat(100)]) {
      assert.equal(botRuleError(value), null);
    }
    for (const value of ["x", "a b", "bot*", "x".repeat(101)]) {
      assert.equal(botRuleError(value), "invalid");
    }
  });

  test("catch-all user agents are too broad to block", () => {
    for (const word of ["bot", "Bots", "crawler", "crawl", "spider", "agent", "search", "Mozilla", "http", "www"]) {
      assert.equal(botRuleError(word), "tooBroad", word);
    }
    for (const word of ["*", ".*", ".", "a"]) {
      assert.equal(botRuleError(word), "invalid", word);
    }
  });

  test("search engine crawlers are protected from blocking", () => {
    for (const bot of ["Googlebot", "google", "Bingbot", "bing", "DuckDuckBot", "YandexBot", "Baiduspider", "Slurp", "Applebot"]) {
      assert.equal(botRuleError(bot), "searchEngine", bot);
    }
  });

  test("PHP sizes accept whole numbers, K/M/G units and the unlimited sentinel", () => {
    for (const size of ["0", "10", "64K", "128m", "1G", "-1"]) {
      assert.equal(PHP_SIZE_PATTERN.test(size), true, size);
    }
    for (const size of ["1.5G", "-2", "64MB", "1T", ""]) {
      assert.equal(PHP_SIZE_PATTERN.test(size), false, size);
    }
  });

  test("the memory budget allows 128 MiB per child for an unlimited PHP setting", () => {
    assert.equal(phpSizeToBytes("-1"), 128 * 1024 * 1024);
    assert.equal(memoryCeilingBytes("-1", 3), 3 * 128 * 1024 * 1024);
    assert.equal(memoryCeilingBytes("64M", 2), 2 * 64 * 1024 * 1024);
  });

  test("a daily backup defaults to 02:00 when no schedule time is specified", () => {
    const schema = backupTargetFormSchema({ frequencies: [{ value: "daily" }], types: [{ value: "full" }] });
    const target = schema.parse({
      application_id: 1, storage_destination_id: 2, type: "full", retention_count: 3, frequency: "daily",
    });
    assert.equal(target.schedule_time, "02:00");
  });
});

describe("API response fields", () => {
  test("a verified backup can be downloaded and retains its optional storage identifier", () => {
    // The bucket uses uid because id is local to one panel.
    const parsed = backupSchema.parse({
      id: 21,
      uid: "494acc3d-634b-4ae5-be7b-e6b347afb595",
      type: "full",
      status: "verified",
      storage_destination_name: "Cloudflare",
    });
    assert.equal(backupHasArchive(parsed.status), true);
    for (const status of ["completed", "running", "verifying", "failed"]) {
      assert.equal(backupHasArchive(status), false);
    }
    assert.equal(parsed.uid, "494acc3d-634b-4ae5-be7b-e6b347afb595");
    assert.equal(backupSchema.parse({ id: 3, type: "full", status: "verified" }).uid, undefined);
  });

  test("a restore survives the backup it came from being deleted", () => {
    const row = {
      id: 7,
      backup_id: null,
      application_id: 3,
      type: "full",
      status: "succeeded",
    };
    assert.equal(restoreSchema.safeParse(row).success, true);

    // Deleting a backup sets backup_id to null on its restores.
    const response = restoresResponseSchema.safeParse({
      restores: [
        { id: 1, backup_id: 12, application_id: 3, type: "full", status: "succeeded" },
        row,
      ],
      meta: { current_page: 1, per_page: 20, total: 2, last_page: 1 },
    });
    assert.equal(response.success, true, "one orphan must not reject the list");
    assert.equal(response.data.restores.length, 2);
  });

  test("a site with no domain does not reject the applications list", () => {
    const parsed = applicationSchema.safeParse({
      id: 1,
      name: "staging copy",
      domain: null,
      site_type: "php",
      status: "active",
    });
    assert.equal(parsed.success, true);
  });

  test("a cron job with no slug does not reject the list", () => {
    const parsed = cronjobSchema.safeParse({
      id: 1,
      name: "nightly",
      slug: null,
      command: "php artisan schedule:run",
      expression: "* * * * *",
      username: "site",
      active: true,
    });
    assert.equal(parsed.success, true);
  });

  test("staging safety copies keep the filename, size and creation time", () => {
    const copy = { name: "pre-push-x.sql", size_bytes: 1, created_at: "2026-10-09T06:33:34+00:00" };
    const parsed = stagingSafetyCopiesSchema.parse({ safety_copies: [copy], kept: 3 });
    assert.deepEqual(parsed.safety_copies, [copy]);
  });

  test("a missing application jail can have an empty ban list", () => {
    const result = { jail: null, banned: [] };
    assert.deepEqual(applicationBansResponseSchema.parse(result), result);
  });

  test("a server without a running sync agent may not require a handover", () => {
    const result = syncHandoverSchema.parse({ needed: false, agent: { unit: null, running: false }, users: [] });
    assert.equal(result.needed, false);
  });
});
