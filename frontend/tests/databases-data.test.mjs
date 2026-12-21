import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { backupSubject } from "../lib/backups/backup-subject.js";
import {
  applicationOptions,
  countByApplication,
  hasNoDatabase,
  siteNeedsDatabase,
  sitesMissingDatabase,
} from "../lib/backups/database-availability.js";
import { restoreBlocker } from "../lib/backups/restore-blocker.js";
import { adminerState } from "../lib/databases/adminer-state.js";
import { acceptedEnginesFor, engineAccepted } from "../lib/databases/engine-acceptance.js";
import {
  engineMismatch,
  fileEngineFamily,
  hasImportAccount,
  importFormat,
  importStage,
  IMPORT_STEPS,
} from "../lib/databases/import-formats.js";
import { phpmyadminState, userCount } from "../lib/databases/phpmyadmin-state.js";
import { toolInstallable, toolsInstallable } from "../lib/databases/tool-installable.js";
import { untrackedList } from "../lib/databases/untracked.js";
import { parseApiWallClock } from "../lib/format/api-date.js";
import { rootLockResponseSchema } from "../lib/schemas/application.js";
import { backupSchema, databaseBackupTargetResponseSchema } from "../lib/schemas/backup.js";
import {
  connectionSchema,
  databasesResponseSchema,
  enginesResponseSchema,
  exportSchema,
  exportsResponseSchema,
  importSchema,
  RESERVED_NAMES,
  rootPasswordSchema,
  untrackedResponseSchema,
} from "../lib/schemas/database.js";

const translations = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

describe("Application links and database requirements", () => {
  test("databases are counted against the site that owns them", () => {
    const counts = countByApplication([
      { id: 1, name: "shop", application_id: 26 },
      { id: 2, name: "shop_logs", application_id: 26 },
      { id: 3, name: "blog", application_id: 31 },
    ]);
    assert.deepEqual(counts, { 26: 2, 31: 1 });
  });

  test("unattached databases do not count toward any site", () => {
    assert.deepEqual(
      countByApplication([
        { id: 1, name: "scratch", application_id: null },
        { id: 2, name: "adhoc" },
        { id: 3, name: "shop", application_id: 26 },
      ]),
      { 26: 1 },
    );
  });

  test("missing and empty database lists produce empty counts", () => {
    assert.deepEqual(countByApplication([]), {});
    assert.deepEqual(countByApplication(undefined), {});
    assert.deepEqual(countByApplication(null), {});
  });

  test("a site absent from the counts has no database", () => {
    const counts = { 26: 2 };
    assert.equal(hasNoDatabase(counts, true, 26), false);
    assert.equal(hasNoDatabase(counts, true, 31), true);
    assert.equal(hasNoDatabase({ 26: 1 }, true, "26"), false);
  });

  test("unknown is never reported as 'no database'", () => {
    // Counts are unknown if the list was truncated or the request failed.
    assert.equal(hasNoDatabase({}, false, 26), null);
    assert.equal(hasNoDatabase(null, false, 26), null);
    assert.equal(hasNoDatabase({ 26: 1 }, true, null), null);
    assert.equal(hasNoDatabase({ 26: 1 }, true, undefined), null);
  });

  const APPS = [
    { id: 26, name: "prestashop", domain: "shop.example.com" },
    { id: 31, name: "static-site", domain: "static.example.com" },
  ];

  test("a site that already has a database is offered, but blocked with the reason", () => {
    const options = applicationOptions(APPS, { 26: 1 }, true, "Already has a database");

    assert.equal(options.length, 2);
    assert.equal(options[0].disabledReason, "Already has a database");
    assert.equal(options[1].disabledReason, undefined);
  });

  test("options carry the domain as a hint, and string values for the picker", () => {
    const [first] = applicationOptions(APPS, {}, true, "x");
    assert.equal(first.value, "26");
    assert.equal(first.label, "prestashop");
    assert.equal(first.hint, "shop.example.com");
  });

  test("unknown counts block nothing", () => {
    const options = applicationOptions(APPS, { 26: 1 }, false, "Already has a database");
    assert.deepEqual(options.map((o) => o.disabledReason), [undefined, undefined]);
  });

  test("no applications, no options", () => {
    assert.deepEqual(applicationOptions([], {}, true, "x"), []);
    assert.deepEqual(applicationOptions(undefined, null, true, "x"), []);
  });

  const TYPES = [
    { name: "wordpress", needs_database: true },
    { name: "static", needs_database: false },
    { name: "php-blank" },
  ];

  test("only explicit database requirements count", () => {
    assert.equal(siteNeedsDatabase(TYPES, "wordpress"), true);
    assert.equal(siteNeedsDatabase(TYPES, "static"), false);
    assert.equal(siteNeedsDatabase(TYPES, "php-blank"), false);
  });

  test("an unknown type never raises the warning", () => {
    assert.equal(siteNeedsDatabase(TYPES, "laravel"), false);
    assert.equal(siteNeedsDatabase([], "wordpress"), false);
    assert.equal(siteNeedsDatabase(undefined, "wordpress"), false);
    assert.equal(siteNeedsDatabase(TYPES, null), false);
    assert.equal(siteNeedsDatabase(TYPES, undefined), false);
  });

  const SITES = [
    { id: 1, name: "shop", site_type: "wordpress" },
    { id: 2, name: "brochure", site_type: "static" },
    { id: 3, name: "blog", site_type: "wordpress" },
  ];

  test("only sites missing a required database are marked", () => {
    const missing = sitesMissingDatabase(SITES, TYPES, { 1: 1 }, true);
    assert.deepEqual([...missing], [3]);
  });

  test("a static site is never marked, however many databases it lacks", () => {
    const missing = sitesMissingDatabase(SITES, TYPES, {}, true);
    assert.equal(missing.has(2), false);
    assert.deepEqual([...missing].sort(), [1, 3]);
  });

  test("unknown counts mark nothing at all", () => {
    assert.equal(sitesMissingDatabase(SITES, TYPES, { 1: 1 }, false).size, 0);
    assert.equal(sitesMissingDatabase(SITES, TYPES, null, false).size, 0);
  });

  test("missing and empty site lists produce no warnings", () => {
    assert.equal(sitesMissingDatabase([], TYPES, {}, true).size, 0);
    assert.equal(sitesMissingDatabase(undefined, undefined, {}, true).size, 0);
  });

  test("sites accept only their declared database engines", () => {
    const types = [
      { name: "wordpress", needs_database: true, accepted_engines: ["mysql", "mariadb"] },
      { name: "nodebb", needs_database: true, accepted_engines: ["mongodb"] },
      { name: "custom", needs_database: false, accepted_engines: [] },
    ];
    const wp = { id: 1, site_type: "wordpress" };
    const forum = { id: 2, site_type: "nodebb" };
    const custom = { id: 3, site_type: "custom" };

    assert.equal(engineAccepted({ application: wp, siteTypes: types, engine: "mongodb" }), false);
    assert.equal(engineAccepted({ application: wp, siteTypes: types, engine: "mariadb" }), true);
    assert.equal(engineAccepted({ application: forum, siteTypes: types, engine: "mongodb" }), true);
    assert.equal(
      engineAccepted({ application: custom, siteTypes: types, engine: "mongodb" }),
      true,
      "a type that needs no database accepts anything — the backend's own rule",
    );

    assert.deepEqual(acceptedEnginesFor({ application: wp, siteTypes: types }), ["mysql", "mariadb"]);
  });

  test("nothing is blocked on a catalogue we could not load", () => {
    const wp = { id: 1, site_type: "wordpress" };
    assert.equal(engineAccepted({ application: wp, siteTypes: [], engine: "mongodb" }), true);
    assert.equal(engineAccepted({ application: wp, siteTypes: null, engine: "mongodb" }), true);
    assert.equal(engineAccepted({ application: wp, siteTypes: [], engine: null }), true);
  });

  test("'already has one' outranks the engine reason", () => {
    const options = applicationOptions(
      [{ id: 1, name: "shop", domain: "shop.test" }],
      { 1: 1 },
      true,
      "taken",
      () => "wrong engine",
    );
    assert.equal(options[0].disabledReason, "taken", "the more actionable of the two wins");
  });
});

describe("Database backups", () => {
  const t = (key) => key;
  const verified = { id: 1, type: "database", status: "verified" };

  test("backups retain their original subject after deletion", () => {
    assert.deepEqual(backupSubject({ ...verified, database_id: 7, database_name: "shop" }), {
      kind: "database",
      name: "shop",
      href: "/databases/7?tab=backups",
      archived: false,
    });
    const gone = backupSubject({ ...verified, database_id: null, database_name: "shop", archived: true });
    assert.equal(gone.kind, "database");
    assert.equal(gone.href, null);
    assert.equal(gone.archived, true);

    const site = backupSubject({ ...verified, type: "full", application_id: 3, application_name: "Shop", application_domain: "shop.test" });
    assert.equal(site.kind, "application");
    assert.equal(site.href, "/applications/3/backups");

    const deletedSite = backupSubject({ ...verified, type: "full", application_id: null, site_name: "old.test", archived: true });
    assert.deepEqual([deletedSite.kind, deletedSite.name, deletedSite.archived], ["application", "old.test", true]);
  });

  test("the main backup list explains why a database or deleted site cannot be restored", () => {
    assert.equal(restoreBlocker({ ...verified, database_id: 7, database_name: "shop" }, t), "blocked.onDatabasePage");
    assert.equal(restoreBlocker({ ...verified, database_name: "shop", archived: true }, t), "blocked.databaseDeleted");
    assert.equal(restoreBlocker({ ...verified, type: "full", site_name: "old.test", archived: true }, t), "blocked.siteDeleted");
    assert.equal(restoreBlocker({ ...verified, type: "full", application_domain: "shop.test" }, t), null);
  });

  test("database pages allow verified backups unless a restore is already running", () => {
    assert.equal(restoreBlocker({ ...verified, database_id: 7, database_name: "shop" }, t, false, true), null);
    assert.equal(restoreBlocker({ ...verified, database_name: "old", archived: true }, t, false, true), null);
    assert.equal(restoreBlocker({ ...verified, database_id: 7 }, t, true, true), "blocked.alreadyRunning");
    assert.equal(restoreBlocker({ ...verified, status: "failed", database_id: 7 }, t, false, true), "blocked.failed");
  });

  test("the database schedule response parses with and without a schedule, and for a site's database", () => {
    assert.deepEqual(databaseBackupTargetResponseSchema.parse({ backup_target: null }), { backup_target: null, backed_up_with: null });
    const owned = databaseBackupTargetResponseSchema.parse({ backup_target: null, backed_up_with: { application_id: 3, application_name: "Shop" } });
    assert.equal(owned.backed_up_with.application_id, 3);
    assert.equal(backupSchema.parse({ id: 1, type: "full", status: "verified" }).archived, false);
  });

  test("deletion notices tell users where to find archived backups", () => {
    assert.match(translations.en.applications.delete.removeFilesOff, /Archived/);
    assert.match(translations.en.databases.delete.backupsKept, /Archived/);
  });
});

describe("Import and export records", () => {
  test("file pickers accept the formats supported by their engine", () => {
    assert.equal(importFormat({ driver: "sql" }).key, "sql");
    assert.equal(importFormat({ driver: "pgsql" }).key, "pgsql");
    assert.equal(importFormat({ driver: "mongo" }).key, "mongo");
    assert.equal(importFormat({ engine: "postgresql" }).key, "pgsql");
    assert.equal(importFormat({ engine: "mongodb" }).key, "mongo");
    assert.match(importFormat({ driver: "sql" }).accept, /\.sql/);
  });

  test("import steps distinguish queued work from a rollback", () => {
    assert.deepEqual(IMPORT_STEPS, ["uploading", "checking", "backing_up", "importing"]);
    assert.equal(importStage({ status: "uploading" }), "uploading");
    assert.equal(importStage({ status: "queued" }), "checking");
    assert.equal(importStage({ status: "running", step: "backing_up" }), "backing_up");
    assert.equal(importStage({ status: "running", step: "rolling_back" }), "importing");
    assert.equal(importStage({ status: "completed" }), null);
    assert.equal(importStage(null), null);
  });

  test("the import row and the export's purpose parse from the documented payload", () => {
    const row = importSchema.parse({
      id: 7, database_id: 1, database: "shop_db", engine: "mariadb", file_name: "shop.sql.gz",
      size_bytes: 10485760, size_human: "10 MB", received_bytes: 10485760, status: "running", step: "importing",
      reason: null, message: null, line: null, reference: null, restored: false, safety_export_id: 41,
      requested_by: { id: 1, username: "admin" }, created_at: "14-10-2026 11:02:10", finished_at: null,
    });
    assert.equal(row.step, "importing");
    assert.equal(exportSchema.parse({ id: 1, status: "completed", purpose: "import_safety" }).purpose, "import_safety");
  });

  test("dump names warn only about a different engine family", () => {
    assert.equal(engineMismatch("staging-my-blog-ctdzfn-mariadb-20260930-080934-dytwsg.sql", { driver: "pgsql" }), "sql");
    assert.equal(engineMismatch("shop-postgresql-2026.sql.gz", { driver: "sql" }), "pgsql");
    assert.equal(engineMismatch("app.archive.gz", { driver: "sql" }), "mongo");
    assert.equal(engineMismatch("site-mysql.sql", { engine: "mariadb", driver: "sql" }), null);
    assert.equal(engineMismatch("dump.sql", { driver: "pgsql" }), null);
    assert.equal(fileEngineFamily("mongoose-backup.sql"), null);
  });

  test("an import needs a user with a known password that does not connect only remotely", () => {
    assert.equal(hasImportAccount({ users: [] }), false);
    assert.equal(hasImportAccount({ users: [{ password_known: false, connection_preference: "localhost" }] }), false);
    assert.equal(hasImportAccount({ users: [{ password_known: true, connection_preference: "remote" }] }), false);
    assert.equal(hasImportAccount({ users: [{ password_known: true, connection_preference: "localhost" }] }), true);
    assert.equal(hasImportAccount({ users: [{ password_known: true, connection_preference: "anywhere" }] }), true);
    assert.equal(hasImportAccount({}), true, "an unknown list never blocks; the server still checks");
  });

  test("each locale explains the import account requirement and links to Users", () => {
    for (const locale of locales) {
      const imp = translations[locale].databases.import;
      assert.ok(imp.noAccount && imp.openUsers, locale);
    }
  });

  test("API wall-clock timestamps preserve the server's date and time", () => {
    const when = parseApiWallClock("16-11-2026 09:16:41");
    const format = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
    assert.equal(format.format(when), "Nov 16, 2026, 9:16 AM");
  });

  const ROW = {
    id: 1,
    database_id: 52,
    database: "shop",
    engine: "mysql",
    file: "shop-mysql-20260820-082444-diwlgp.sql",
    status: "completed",
    size_bytes: 94995,
    size_human: "93 KB",
    reason: null,
    message: null,
    reference: null,
    available: true,
    download_url: "https://panel.example/api/databases/exports/shop.sql",
    created_at: "20-08-2026 08:24:41",
    finished_at: "20-08-2026 08:24:45",
  };

  test("parses a row started by a signed-in user", () => {
    // The API expands requested_by to a user object, not a username.
    const parsed = exportsResponseSchema.safeParse({
      exports: [{ ...ROW, requested_by: { id: 6, username: "operator" } }],
    });

    assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
    assert.equal(parsed.data.exports[0].download_url, ROW.download_url);
  });

  test("exports may omit the requesting user", () => {
    // Scheduled and system exports have no requesting user.
    const parsed = exportsResponseSchema.safeParse({
      exports: [{ ...ROW, requested_by: null }, { ...ROW, id: 2 }],
    });

    assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
    assert.equal(parsed.data.exports.length, 2);
  });
});

describe("Adminer", () => {
  test("MongoDB is not supported", () => {
    assert.equal(adminerState({ driver: "mongo", installed: true, users: 2 }), "hidden");
    assert.equal(adminerState({ engine: "mongodb", installed: true, users: 2 }), "hidden");
  });

  test("PostgreSQL opens in Adminer, and is offered the install when there is none", () => {
    assert.equal(adminerState({ driver: "pgsql", installed: true, users: 1 }), "open");
    assert.equal(adminerState({ driver: "pgsql", installed: false, users: 1 }), "install");
    // A failed lookup must not prompt a second installation.
    assert.equal(adminerState({ driver: "pgsql", installed: null, users: 1 }), "open");
    assert.equal(adminerState({ engine: "postgresql", installed: true, users: 1 }), "open");
  });

  test("MySQL and MariaDB offer Install Adminer too, but not after a failed lookup", () => {
    assert.equal(adminerState({ driver: "sql", installed: true, users: 1 }), "open");
    assert.equal(adminerState({ driver: "sql", installed: false, users: 1 }), "install");
    assert.equal(adminerState({ driver: "sql", installed: null, users: 1 }), "hidden");
  });

  test("sign-in requires a database user", () => {
    assert.equal(adminerState({ driver: "pgsql", installed: true, users: 0 }), "needs-user");
    assert.equal(adminerState({ driver: "pgsql", installed: true, users: null }), "open");
  });
});

describe("phpMyAdmin", () => {
  test("MongoDB gets no button at all", () => {
    assert.equal(phpmyadminState({ engine: "mongodb", installed: true, users: 3 }), "hidden");
    assert.equal(phpmyadminState({ engine: "mongodb", installed: false, users: 0 }), "hidden");
  });

  test("a missing installation offers setup", () => {
    assert.equal(phpmyadminState({ engine: "mysql", installed: false, users: 2 }), "install");
  });

  test("a database with no users cannot sign in to phpMyAdmin", () => {
    assert.equal(phpmyadminState({ engine: "mysql", installed: true, users: 0 }), "needs-user");
  });

  test("MySQL and MariaDB users can sign in", () => {
    assert.equal(phpmyadminState({ engine: "mysql", installed: true, users: 1 }), "open");
    assert.equal(phpmyadminState({ engine: "mariadb", installed: true, users: 5 }), "open");
  });

  test("a failed lookup must not offer to install a second copy", () => {
    assert.equal(phpmyadminState({ engine: "mysql", installed: null, users: 2 }), "open");
    assert.equal(phpmyadminState({ engine: "mysql", users: 2 }), "open");
  });

  test("an unknown user count is not zero users", () => {
    assert.equal(phpmyadminState({ engine: "mysql", installed: true, users: null }), "open");
    assert.equal(phpmyadminState({ engine: "mysql", installed: true }), "open");
  });

  test("the user count is read from either payload shape", () => {
    // The list sends a count, the detail page sends the array.
    assert.equal(userCount({ users_count: 0 }), 0);
    assert.equal(userCount({ users_count: 3 }), 3);
    assert.equal(userCount({ users: [] }), 0);
    assert.equal(userCount({ users: [{ id: 1 }, { id: 2 }] }), 2);
    assert.equal(userCount({}), null);
    assert.equal(userCount(undefined), null);
  });

  test("loaded users take precedence over stale counts", () => {
    assert.equal(userCount({ users: [{ id: 1 }] }), 1, "a loaded user was not counted");
    assert.equal(userCount({ users: [{ id: 1 }], users_count: 0 }), 1, "a stale zero outranked the real rows");
    assert.equal(
      phpmyadminState({ engine: "mysql", installed: true, users: userCount({ users: [{ id: 1 }], users_count: 0 }) }),
      "open",
      "the detail page still refuses a database that has a user",
    );

    assert.equal(userCount({ users_count: 4 }), 4);
    assert.equal(userCount({ users_count: 0 }), 0, "a counted zero must stay zero");
    assert.equal(userCount({}), null);
    assert.equal(userCount({ users: [] }), 0);
  });

  test("only the SQL driver is supported", () => {
    // IssuePhpmyadminSsoToken accepts only the sql driver.
    assert.equal(phpmyadminState({ engine: "postgresql", driver: "pgsql", users: 1 }), "hidden");
    assert.equal(phpmyadminState({ engine: "mongodb", driver: "mongo", users: 1 }), "hidden");
    assert.equal(
      phpmyadminState({ engine: "cockroach", driver: "crdb", users: 1 }),
      "hidden",
      "a driver we have never heard of is still not sql",
    );
    assert.equal(phpmyadminState({ engine: "mariadb", driver: "sql", installed: true, users: 1 }), "open");
  });

  test("a payload with no driver still hides MongoDB", () => {
    assert.equal(phpmyadminState({ engine: "mongodb", users: 1 }), "hidden");
    assert.equal(phpmyadminState({ engine: "mariadb", installed: true, users: 1 }), "open");
  });
});

describe("Database tool availability", () => {
  const MERN = [{ name: "git", available: true }, { name: "nodejs", available: true }];
  const LEMP = [{ name: "phpmyadmin", available: true }, { name: "adminer", available: true }];

  test("the catalogue decides; an unloaded catalogue leaves the button as it was", () => {
    assert.deepEqual(toolsInstallable(MERN), { phpmyadmin: false, adminer: false });
    assert.deepEqual(toolsInstallable(LEMP), { phpmyadmin: true, adminer: true });
    assert.equal(toolInstallable([], "phpmyadmin"), null);
    assert.equal(toolInstallable(undefined, "adminer"), null);
    assert.equal(toolInstallable([{ name: "phpmyadmin", available: false }], "phpmyadmin"), false);
  });

  test("not installed and not installable is hidden; installed stays usable", () => {
    for (const state of [phpmyadminState, adminerState]) {
      assert.equal(state({ engine: "mysql", driver: "sql", installed: false, installable: false }), "hidden");
      assert.equal(state({ engine: "mysql", driver: "sql", installed: false, installable: null }), "install");
      assert.equal(state({ engine: "mysql", driver: "sql", installed: true, installable: false, users: 1 }), "open");
    }
  });
});

describe("Account and folder access", () => {
  const check = (password, confirmation = password) =>
    rootPasswordSchema.safeParse({ password, password_confirmation: confirmation });
  const errors = (result) => result.error.issues.map((i) => i.message);

  test("root passwords must match and contain 12–128 characters without line breaks", () => {
    assert.ok(check("a".repeat(12)).success);
    assert.ok(check(`it's "quoted" and spaced`).success, "quotes and spaces are allowed");
    assert.deepEqual(errors(check("a".repeat(11))), ["min12"]);
    assert.deepEqual(errors(check("a".repeat(129))), ["max128"]);
    assert.deepEqual(errors(check("abcdefghijkl\nmnop")), ["noControlChars"]);
    assert.deepEqual(errors(check("a".repeat(12), "b".repeat(12))), ["passwordsMismatch"]);
  });

  test("connections preserve the root password flag, including null", () => {
    assert.equal(connectionSchema.parse({ engine: "mariadb", has_root_password: true }).has_root_password, true);
    assert.equal(connectionSchema.parse({ engine: "postgresql", has_root_password: null }).has_root_password, null);
  });

  test("system databases are reserved across engines", () => {
    for (const name of ["mysql", "information_schema", "admin", "postgres", "template0", "template1"]) {
      assert.ok(RESERVED_NAMES.includes(name), `${name} is a name the server owns`);
    }
  });

  test("unknown folder lock states are not treated as unlocked", () => {
    const ok = rootLockResponseSchema.parse({ root_lock: { status: "unlocked", path: "/home/brown/brownsite" } });
    assert.equal(ok.root_lock.status, "unlocked");
    assert.equal(rootLockResponseSchema.parse({ root_lock: { status: "weird" } }).root_lock.status, "unknown");
  });

  test("all locales explain why remote access needs a new password", () => {
    for (const locale of locales) {
      const m = translations[locale];
      assert.ok(m.databases.users.remotePasswordWarning, locale);
      assert.ok(m.databases.users.newPasswordForRemote, locale);
      assert.ok(m.common.remoteNeedsPassword, locale);
    }
  });

  test("the current password hint is translated and names the engine", () => {
    for (const locale of locales) {
      const r = translations[locale].databases.rootPassword;
      assert.ok(r.current && r.currentPlaceholder && r.currentHint.includes("{engine}"), locale);
      if (locale !== "en") assert.notEqual(r.currentHint, translations.en.databases.rootPassword.currentHint, locale);
    }
  });

  test("folder lock controls, warnings and sync summaries are translated", () => {
    const labels = [
      "lock", "title", "intro", "folderLabel", "effectOwner", "effectNoChanges", "effectPublic",
      "cancel", "confirm", "locking", "done", "failed",
    ];
    for (const locale of locales) {
      const m = translations[locale];
      for (const key of labels) assert.ok(m.applications.rootLock[key], `${locale} rootLock.${key}`);
      assert.ok(m.applications.protection.folder && m.applications.attention.folderUnlocked && m.sync.results.wholeType, locale);
    }
  });
});

describe("Databases page answers", () => {
  const engines = [
    { engine: "mysql", running: true },
    { engine: "postgresql", running: true },
    { engine: "mongodb", running: false },
  ];
  const list = (untracked) => untrackedList(untrackedResponseSchema.parse({ untracked }).untracked, engines);

  test("untracked databases keep their engine, and null is unreadable rather than none", () => {
    assert.deepEqual(list({ mysql: ["old_blog", "old_shop"], postgresql: [] }), {
      untracked: [
        { name: "old_blog", engine: "mysql" },
        { name: "old_shop", engine: "mysql" },
      ],
      unreadable: [],
    });
    assert.deepEqual(list({ mysql: ["old_blog"], postgresql: null }), {
      untracked: [{ name: "old_blog", engine: "mysql" }],
      unreadable: ["postgresql"],
    });
    assert.deepEqual(list({}), { untracked: [], unreadable: [] });
  });

  test("a failed request leaves every running engine unreadable", () => {
    assert.deepEqual(untrackedList(undefined, engines), { untracked: [], unreadable: ["mysql", "postgresql"] });
  });

  test("remote access is read from the engine list and cannot fail it", () => {
    const state = { engine: "mysql", available: true, listening_remotely: true, opened_by_panel: true, remote_users: 0, can_close: true };
    const parsed = enginesResponseSchema.parse({
      engines: [
        { engine: "mysql", remote_access: state },
        { engine: "mongodb", remote_access: null },
        { engine: "mariadb", remote_access: { engine: "mariadb" } },
        { engine: "postgresql" },
      ],
    });
    assert.deepEqual(parsed.engines.map((engine) => engine.remote_access), [state, null, null, undefined]);
  });

  test("the count of databases without an application survives the schema", () => {
    const meta = { current_page: 1, per_page: 10, total: 1, last_page: 1, unlinked_total: 4 };
    assert.equal(databasesResponseSchema.parse({ databases: [], meta }).meta.unlinked_total, 4);
  });
});
