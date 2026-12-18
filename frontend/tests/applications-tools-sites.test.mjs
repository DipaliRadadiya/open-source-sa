import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, describe, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { actorOf, changedKeys, unrestorableReason } from "../lib/applications/environment-history.js";
import { KEPT_ENV_COPIES, KEPT_FILE_COPIES } from "../lib/applications/kept-copies.js";
import { GROUP_META } from "../lib/logs/groups.js";
import { installedNodeVersions } from "../lib/node/installed-node-versions.js";
import { securityFormSchema } from "../lib/schemas/application.js";
import { createStagingFormSchema, PUSH_MODES, pushStagingFormSchema } from "../lib/schemas/application-staging.js";
import {
  CLONE_DROPS,
  cloneBlockedReason,
  cloneCarries,
  cloneDrops,
  cloneFailureTitle,
  cloneFormSchema,
  defaultCloneName,
  suggestCloneDomain,
} from "../lib/schemas/clone.js";
import { LOG_GROUPS } from "../lib/schemas/log.js";
import { webConfigResponseSchema, webConfigRevisionsResponseSchema } from "../lib/schemas/web-config.js";
import { errorLocations, errorOutput } from "../lib/web-config/error-lines.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, within } = await import("@testing-library/react");
const messages = Object.fromEntries(locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]));
const app = messages.en.applications;

let tools;
before(async () => {
  tools = await loadComponent("tests/support/applications-tools-harness.jsx", {
    "@/lib/api/client": "tests/support/applications-tools-api-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    "next/dynamic": "tests/support/next-dynamic-stub.jsx",
    sonner: "tests/support/sonner-stub.js",
  });
});
afterEach(cleanup);

function mount(component, props) {
  return render(createElement(tools.Harness, { messages: messages.en }, createElement(component, props)));
}

describe("Cloning", () => {
  const domainError = (value) => {
    const result = cloneFormSchema.shape.domain.safeParse(value);
    return result.success ? null : result.error.issues[0].message;
  };

  test("accepts subdomains and hyphenated domains", () => {
    for (const value of ["copy.blog.demo.test", "a-b.example.com", "x.co"]) {
      assert.equal(domainError(value), null, value);
    }
  });

  test("trims and lowercases the domain before validation", () => {
    const parsed = cloneFormSchema.shape.domain.parse("  COPY.Blog.Demo.TEST  ");
    assert.equal(parsed, "copy.blog.demo.test");
  });

  test("rejects malformed domains and missing top-level domains", () => {
    for (const value of ["", "localhost", "example.", "exa mple.com", "under_score.com", "a.b"]) {
      assert.notEqual(domainError(value), null, value);
    }
  });

  test("suggests copy.<domain> and never one already in use", () => {
    assert.equal(suggestCloneDomain("blog.demo.test", []), "copy.blog.demo.test");
    assert.equal(
      suggestCloneDomain("blog.demo.test", ["copy.blog.demo.test"]),
      "copy-2.blog.demo.test",
    );
    assert.equal(
      suggestCloneDomain("blog.demo.test", ["COPY.blog.demo.test", "copy-2.blog.demo.test"]),
      "copy-3.blog.demo.test",
    );
    assert.equal(suggestCloneDomain("", []), "");
  });

  test("the suggested domain passes validation", () => {
    assert.equal(domainError(suggestCloneDomain("blog.demo.test", [])), null);
  });

  test("cloning is blocked for failed, provisioning and unsupported sites", () => {
    const wordpress = { name: "wordpress", needs_database: true };
    const laravel = { name: "laravel", needs_database: true };
    const staticSite = { name: "static", needs_database: false };

    assert.equal(cloneBlockedReason({ status: "failed" }, staticSite), "sourceFailed");
    assert.equal(cloneBlockedReason({ status: "installing" }, staticSite), "provisioning");
    // Laravel has no clone recipe for rewriting URLs in the database.
    assert.equal(cloneBlockedReason({ status: "active" }, laravel), "noRecipe");
    assert.equal(cloneBlockedReason({ status: "active" }, wordpress), null);
    assert.equal(cloneBlockedReason({ status: "active" }, staticSite), null);
  });

  test("only database-backed sites include a database in the copy", () => {
    assert.ok(cloneCarries({ needs_database: true }).includes("database"));
    assert.ok(!cloneCarries({ needs_database: false }).includes("database"));
    assert.ok(!cloneCarries(null).includes("database"));
  });

  test("clones do not inherit SSL or password protection", () => {
    assert.ok(CLONE_DROPS.includes("passwordProtection"));
    assert.ok(CLONE_DROPS.includes("ssl"));
  });

  test("suggested clone names skip existing copies", () => {
    assert.equal(defaultCloneName("my-blog", ["my-blog"]), "my-blog (Clone)");
    assert.equal(defaultCloneName("my-blog", ["my-blog (Clone)", "my-blog (Clone) 2"]), "my-blog (Clone) 3");
  });

  test("WordPress copies are not promised a repository or told to reconnect deploys", () => {
    assert.deepEqual(
      cloneCarries({ needs_database: true }, { repository: null, php_version: "8.4" }),
      ["files", "database", "phpVersion", "webRoot"],
    );
    assert.deepEqual(
      cloneCarries({ needs_database: false }, { repository: "a/b", php_version: "8.4" }),
      ["files", "phpVersion", "webRoot", "buildCommand", "repository"],
    );
    assert.deepEqual(
      cloneCarries({ needs_database: false }, { repository: "a/b", node_version: "26.13.1" }),
      ["files", "nodeVersion", "webRoot", "buildCommand", "repository"],
    );
    assert.ok(!cloneDrops({ repository: null }).includes("deploys"));
    assert.ok(cloneDrops({ repository: "a/b" }).includes("deploys"));
  });

  test("raw keys and raw SQL are never shown as the failure reason", () => {
    assert.equal(cloneFailureTitle({ reason_title: "clone.cloning_errors." }), null);
    assert.equal(cloneFailureTitle({ reason_title: "SQLSTATE[23000]: … (Connection: sqlite, Database: /var/www/panel/backend/database/database.sqlite" }), null);
    assert.equal(cloneFailureTitle({ reason_title: "The database could not be copied." }), "The database could not be copied.");
  });

  test("overlong names and domains report the 255-character limit", () => {
    const r = cloneFormSchema.safeParse({ domain: "a".repeat(250) + ".nip.io", name: "x".repeat(256) });
    const codes = r.error.issues.map((i) => i.message);
    assert.ok(codes.includes("max255"), codes.join(","));
  });

  test("clone warnings and recovery instructions are translated", () => {
    for (const locale of locales) {
      const clone = messages[locale].applications.clone;
      assert.ok(clone.blocked.typeNotSupported.body.includes("{type}"), locale);
      assert.ok(clone.progress.stopWatching && clone.progress.notStarting && clone.progress.notStartingBody, locale);
      assert.match(clone.result.next.subtitle, /\{count, plural/, locale);
      assert.doesNotMatch(clone.warnings.dns, /plain HTTP|einfaches HTTP|HTTP sin cifrar|HTTP brut|HTTP puro|सादे HTTP|обычному HTTP/, locale);
    }
  });

  test("the webhook instructions explain where to register it for pushes", () => {
    const webhook = app.clone.result.next.webhook;
    assert.match(webhook.title, /repository/i);
    assert.match(webhook.body, /push/i);
  });

  test("webhook fields use the same secret label as deployment in every locale", () => {
    for (const locale of locales) {
      const { clone, deployment } = messages[locale].applications;
      const webhook = clone.result.next.webhook;
      for (const key of ["title", "body", "secret", "copyUrl", "copySecret"]) {
        assert.equal(typeof webhook[key], "string", `${locale} ${key}`);
        assert.ok(webhook[key].length > 0, `${locale} ${key}`);
      }
      assert.equal(webhook.secret, deployment.webhook.secret, locale);
    }
  });

  test("a clone with a webhook offers its URL and secret instead of a reconnect step", () => {
    const webhook = { url: "https://hooks.example.test/deploy", secret: "example-secret" };
    const next = app.clone.result.next;
    mount(tools.CloneNextSteps, { applicationId: 42, sourceProtected: true, sourceHasRepository: true, webhook });
    assert.ok(screen.getByText(webhook.url));
    assert.ok(screen.getByText(webhook.secret));
    assert.ok(screen.getByRole("button", { name: next.webhook.copyUrl }));
    assert.ok(screen.getByRole("button", { name: next.webhook.copySecret }));
    assert.equal(screen.queryByText(next.items.deploys.title), null);
    assert.equal(screen.getByRole("link", { name: /Turn password protection back on/ }).getAttribute("href"), "/applications/42/security");
  });

  test("a clone without a repository skips deployment instructions", () => {
    const next = app.clone.result.next;
    mount(tools.CloneNextSteps, { applicationId: 42, sourceProtected: false });
    assert.ok(screen.getByText(next.items.ssl.title));
    assert.ok(screen.getByText(next.items.backups.title));
    assert.equal(screen.queryByText(next.items.password.title), null);
    assert.equal(screen.queryByText(next.items.deploys.title), null);
    assert.equal(screen.queryByText(next.webhook.title), null);
  });
});

describe("Environment history", () => {
  test("a first save is distinguished from a version that was pruned", () => {
    assert.equal(unrestorableReason({ backup: null, restorable: false }), "first");
    assert.equal(
      unrestorableReason({ backup: ".env.bak-20260907-120000", restorable: false }),
      "pruned",
    );
  });

  test("a restorable row gives no reason to block it", () => {
    assert.equal(
      unrestorableReason({ backup: ".env.bak-20260907-120000", restorable: true }),
      null,
    );
  });

  test("changed keys come back as a list", () => {
    assert.deepEqual(changedKeys({ keys: "APP_ENV, DB_PASSWORD" }), [
      "APP_ENV",
      "DB_PASSWORD",
    ]);
    assert.deepEqual(changedKeys({ keys: "APP_ENV" }), ["APP_ENV"]);
  });

  test("a save that changed nothing is an empty list, not a phantom key", () => {
    // The API uses an em dash when a save changes no keys.
    assert.deepEqual(changedKeys({ keys: "—" }), []);
    assert.deepEqual(changedKeys({ keys: "" }), []);
    assert.deepEqual(changedKeys({}), []);
  });

  test("automated changes are credited to the panel", () => {
    assert.deepEqual(actorOf({ is_system: true, user: null }), { kind: "system" });
  });

  test("a deleted account is not mistaken for a system change", () => {
    // A null user without the system flag means the account was deleted.
    assert.deepEqual(actorOf({ is_system: false, user: null }), { kind: "unknown" });
  });

  test("a named user is credited", () => {
    assert.deepEqual(actorOf({ is_system: false, user: { username: "editor" } }), {
      kind: "user",
      username: "editor",
    });
  });

  test("history entries and restore actions are translated in every locale", () => {
    const keys = Object.keys(app.environment.history).filter((key) => typeof app.environment.history[key] === "string");
    assert.ok(keys.length >= 10);
    for (const locale of locales) {
      const history = messages[locale].applications.environment.history;
      for (const key of keys) assert.equal(typeof history[key], "string", `${locale} history.${key}`);
    }
  });

  test("restore messages pluralize the limits for files and environment backups", () => {
    assert.equal(KEPT_FILE_COPIES, 5);
    assert.equal(KEPT_ENV_COPIES, 20);
    for (const locale of locales) assert.match(messages[locale].common.keptCopies, /\{count, plural/, locale);
  });

  const entry = {
    id: 5, keys: "DB_PASSWORD, APP_ENV", user: { username: "editor" },
    backup: ".env.bak-1", restorable: true, created_at_human: "Yesterday",
  };
  const history = app.environment.history;

  test("viewers see changed environment keys but not values or restore controls", () => {
    const row = { ...entry, value: "private-value", raw: "DB_PASSWORD=private-value" };
    mount(tools.EnvironmentHistoryCard, { appId: 4, entries: [row], canManage: false });
    assert.ok(screen.getByText("editor"));
    assert.ok(screen.getByText("DB_PASSWORD"));
    assert.ok(screen.getByText("APP_ENV"));
    assert.equal(screen.queryByText(/private-value/), null);
    assert.equal(screen.queryByRole("button", { name: history.showChanges }), null);
    assert.equal(screen.queryByRole("button", { name: history.restore }), null);
  });

  test("a pruned environment backup cannot be restored or inspected", () => {
    mount(tools.EnvironmentHistoryCard, { appId: 4, entries: [{ ...entry, restorable: false }], canManage: true });
    assert.equal(screen.getByRole("button", { name: history.restore }).disabled, true);
    assert.equal(screen.queryByRole("button", { name: history.showChanges }), null);
  });

  test("a missing backup is distinguished from an empty environment diff", async (t) => {
    const get = t.mock.method(tools.api, "get", async () => ({ data: { diff: { available: false, changes: [] } } }));
    mount(tools.EnvironmentHistoryCard, { appId: 4, entries: [entry], canManage: true });
    assert.equal(get.mock.callCount(), 0);
    fireEvent.click(screen.getByRole("button", { name: history.showChanges }));
    assert.ok(await screen.findByText(history.diffUnavailable));
    assert.equal(get.mock.calls[0].arguments[0], "/applications/4/environment/history/5/diff");
    assert.equal(screen.queryByText(history.noKeysNote), null);
  });
});

describe("Staging", () => {
  test("staging domains report the 255-character limit", () => {
    const result = createStagingFormSchema.safeParse({ domain: "a".repeat(250) + ".nip.io" });
    assert.ok(result.error.issues.some((issue) => issue.message === "max255"));
  });

  test("push warnings describe what survives a push and what can be undone", () => {
    for (const locale of locales) {
      const staging = messages[locale].applications.staging;
      assert.ok(staging.noPermission, locale);
      assert.ok(staging.push.notReady && staging.pushDialog.whileRunning, locale);
      for (const mode of ["files", "database", "full"]) assert.ok(staging.pushDialog.modes[mode].consequence, `${locale} ${mode}`);
    }
    const dialog = app.staging.pushDialog;
    assert.match(dialog.modes.files.consequence, /Uploads are kept/);
    assert.match(dialog.whileRunning, /put back as it was/);
    assert.match(dialog.backupFirst, /no undo/);
  });

  test("a push can copy files, the database, or both", () => {
    assert.deepEqual([...PUSH_MODES].sort(), ["database", "files", "full"]);
  });

  test("each push mode has a label, summary and warning in every locale", () => {
    for (const locale of locales) {
      const dialog = messages[locale].applications.staging.pushDialog;
      assert.equal(dialog.facts, undefined, locale);
      for (const mode of PUSH_MODES) {
        for (const key of ["label", "summary", "consequence"]) {
          assert.ok(dialog.modes[mode]?.[key], `${locale} ${mode}.${key}`);
        }
      }
      assert.ok(dialog.whileRunning && dialog.backupFirst.includes("<link>"), locale);
    }
  });

  test("the schema accepts each mode and refuses anything else", () => {
    for (const mode of PUSH_MODES) {
      assert.equal(pushStagingFormSchema.safeParse({ mode }).success, true, mode);
    }

    assert.equal(pushStagingFormSchema.safeParse({ mode: "everything" }).success, false);
    // Each mode overwrites different data, so there's no safe default.
    assert.equal(pushStagingFormSchema.safeParse({}).success, false);
  });

  test("a database-only push warns about missing plugins and themes", () => {
    const note = app.staging.pushDialog.modes.database.consequence;
    assert.match(note, /plugin/i);
    assert.match(note, /theme/i);
  });

  test("each locale explains how to remove the staging copy", () => {
    for (const locale of locales) {
      const remove = messages[locale].applications.staging.remove;
      assert.ok(remove.title && remove.action && remove.body, locale);
    }
  });

  const production = { id: 4, name: "Shop", domain: "shop.example.test" };
  const staging = { id: 5, name: "Preview", domain: "preview.example.test", status: "active", status_title: "Active" };
  const labels = app.staging;
  function showStaging(options = {}) {
    return mount(tools.StagingPanel, { appId: production.id, production, staging, canManage: true, ...options });
  }

  test("staging viewers can open the copy without push, update or delete actions", () => {
    showStaging({ canManage: false });
    assert.ok(screen.getByText(staging.status_title));
    assert.equal(screen.getByRole("link", { name: labels.manageAction }).getAttribute("href"), "/applications/5");
    for (const name of [labels.push.action, labels.pull.action, labels.remove.action]) {
      assert.equal(screen.queryByRole("button", { name }), null);
    }
  });

  test("an unfinished staging copy explains why push and update are unavailable", () => {
    showStaging({ staging: { ...staging, status: "provisioning", status_title: "Installing" } });
    assert.ok(screen.getByText("Installing"));
    assert.ok(screen.getByText(labels.push.notReady));
    assert.equal(screen.queryByRole("button", { name: labels.push.action }), null);
    assert.equal(screen.queryByRole("button", { name: labels.pull.action }), null);
  });

  test("a queued staging run disables both transfer directions", () => {
    showStaging({ latestRun: { id: 12, kind: "push", status: "queued" } });
    assert.ok(screen.getByText(labels.run.queued));
    assert.equal(screen.getByRole("button", { name: labels.push.action }).disabled, true);
    assert.equal(screen.getByRole("button", { name: labels.pull.action }).disabled, true);
  });

  test("a production push defaults to files and requires the live domain to unlock", () => {
    showStaging();
    fireEvent.click(screen.getByRole("button", { name: labels.push.action }));
    const push = labels.pushDialog;
    const dialog = within(screen.getByRole("alertdialog", { name: push.title }));
    const submit = () => dialog.getByRole("button", { name: push.submit });
    assert.equal(submit().disabled, true);
    const backup = dialog.getByRole("link", { name: /take a backup first/i });
    assert.equal(backup.getAttribute("href"), "/applications/4/backups");
    assert.equal(backup.target, "_blank");
    assert.ok(dialog.getByRole("radio", { name: push.modes.files.label, checked: true }));
    assert.ok(dialog.getByText(push.modes.files.consequence));
    fireEvent.click(dialog.getByRole("radio", { name: push.modes.database.label }));
    assert.equal(dialog.queryByText(push.modes.files.consequence), null);
    assert.ok(dialog.getByText(push.modes.database.consequence));
    assert.ok(dialog.getByRole("switch", { checked: true }));
    const field = dialog.getByRole("textbox");
    fireEvent.change(field, { target: { value: staging.domain } });
    assert.equal(submit().disabled, true);
    fireEvent.change(field, { target: { value: production.domain } });
    assert.equal(submit().disabled, false);
  });

  test("deleting a staging copy lists affected jobs and requires the copy's domain", async (t) => {
    const get = t.mock.method(tools.api, "get", async (url) => ({
      data: url === "/cronjobs"
        ? { cronjobs: [{ id: 21, name: "Nightly import" }] }
        : { databases: [{ id: 8, name: "preview_db", engine: "mysql" }] },
    }));
    const remove = t.mock.method(tools.api, "delete");
    showStaging({ canManage: false, canDelete: true });
    fireEvent.click(screen.getByRole("button", { name: labels.remove.action }));
    const dialog = within(screen.getByRole("alertdialog", { name: /Delete Preview/ }));
    assert.ok(await dialog.findByText(/Nightly import/));
    assert.ok(await dialog.findByText(/preview_db/));
    for (const call of get.mock.calls) assert.equal(call.arguments[1].params["filter[application_id]"], staging.id);
    assert.equal(dialog.getAllByRole("checkbox", { checked: true }).length, 2);
    const submit = dialog.getByRole("button", { name: app.delete.submit });
    const field = dialog.getByRole("textbox");
    fireEvent.change(field, { target: { value: production.domain } });
    assert.equal(submit.disabled, true);
    fireEvent.change(field, { target: { value: staging.domain } });
    assert.equal(submit.disabled, false);
    fireEvent.click(dialog.getByRole("button", { name: app.delete.cancel }));
    assert.equal(remove.mock.callCount(), 0);
  });
});

describe("Web configuration", () => {
  const files = [
    { path: "/etc/nginx/sites-available/shop.conf", name: "shop.conf" },
    { path: "/etc/apache2/sites-available/shop-le-ssl.conf", name: "shop-le-ssl.conf" },
  ];

  test("nginx and Apache errors identify the affected file and line", () => {
    assert.deepEqual(errorLocations('nginx: [emerg] unknown directive "foo" in /etc/nginx/sites-enabled/shop.conf:12', files), [
      { path: files[0].path, name: "shop.conf", line: 12 },
    ]);
    assert.deepEqual(errorLocations("AH00526: Syntax error on line 7 of /etc/apache2/sites-available/shop-le-ssl.conf:", files), [
      { path: files[1].path, name: "shop-le-ssl.conf", line: 7 },
    ]);
    // Global config files have no matching editor tab.
    assert.deepEqual(errorLocations("nginx: configuration file /etc/nginx/nginx.conf:3 test failed", files), []);
    assert.deepEqual(errorLocations("", files), []);
  });

  test("web configuration and revision schemas retain file contents and nullable authors", () => {
    const config = webConfigResponseSchema.parse({
      web_config: {
        mode: "custom",
        web_server: "nginx",
        current_revision_id: 4,
        files: [{ path: "/a.conf", name: "a.conf", kind: "main", kind_title: "Main", contents: "x\n" }],
        default_files: [],
      },
    });
    assert.equal(config.web_config.files[0].contents, "x\n");
    const list = webConfigRevisionsResponseSchema.parse({
      revisions: [{
        id: 1, source: "outside", source_title: "Changed outside the panel", current: true,
        user: null, file_names: ["a.conf"], created_at_human: "1 minute ago",
      }],
    });
    assert.equal(list.revisions[0].user, null);
  });

  test("the error summary omits warnings for other sites", () => {
    const nginx = [
      "2026/12/03 09:41:39 [warn] 1#1: protocol options redefined for 0.0.0.0:443 in /etc/nginx/sites-enabled/other-le-ssl.conf:3",
      '2026/12/03 09:41:39 [emerg] 1#1: unknown directive "qa_bad" in /etc/nginx/sites-enabled/shop.conf:38',
      "nginx: configuration file /etc/nginx/nginx.conf test failed",
    ].join("\n");
    assert.equal(errorOutput(nginx), nginx.split("\n").slice(1).join("\n"));
    const apache = "AH00526: Syntax error on line 7 of /etc/apache2/sites-enabled/shop.conf:\nInvalid command 'Foo', perhaps misspelled";
    assert.equal(errorOutput(apache), apache);
    assert.equal(errorOutput("something odd"), "something odd");
  });

  test("panel validation messages identify the affected line", () => {
    assert.deepEqual(errorLocations("shop.conf line 37: including other files is not allowed here (include /etc/passwd;).", files), [
      { path: files[0].path, name: "shop.conf", line: 37 },
    ]);
  });

  test("web configuration translations retain every placeholder", () => {
    function check(reference, translated, path) {
      for (const [key, value] of Object.entries(reference)) {
        const text = translated?.[key];
        const name = `${path}.${key}`;
        if (typeof value === "object") {
          check(value, text, name);
        } else {
          assert.ok(typeof text === "string" && text.trim(), name);
          for (const token of value.match(/\{\w+\}/g) ?? []) assert.ok(text.includes(token), `${name} keeps ${token}`);
        }
      }
    }
    for (const locale of locales) check(app.webConfig, messages[locale].applications.webConfig, locale);
  });

  const config = {
    mode: "custom",
    files: [{ ...files[0], kind: "main", contents: "server {}\n" }],
    default_files: [],
  };

  test("viewers can read custom web configuration without test, save or reset actions", () => {
    mount(tools.WebConfigEditor, { appId: 4, config, canManage: false });
    const editor = screen.getByRole("textbox", { name: files[0].name });
    assert.equal(editor.readOnly, true);
    assert.equal(editor.value, config.files[0].contents);
    for (const name of [app.webConfig.test, app.webConfig.save, app.webConfig.reset]) {
      assert.equal(screen.queryByRole("button", { name }), null);
    }
  });

  test("Ctrl+S sends the exact draft and a failed reload leaves it available for correction", async (t) => {
    const put = t.mock.method(tools.api, "put", async () => {
      throw { response: { status: 500, data: { message: "Reload rejected by nginx." } } };
    });
    mount(tools.WebConfigEditor, { appId: 4, config, canManage: true });
    const editor = screen.getByRole("textbox", { name: files[0].name });
    const contents = "  server { listen 8080; }\n\n";
    fireEvent.change(editor, { target: { value: contents } });
    fireEvent.keyDown(editor, { ctrlKey: true, key: "s" });
    const notice = within(await screen.findByRole("alert"));
    assert.ok(notice.getByText(app.webConfig.reloadFailed));
    assert.ok(notice.getByText("Reload rejected by nginx."));
    assert.deepEqual(put.mock.calls[0].arguments, ["/applications/4/web-config", { files: [{ path: files[0].path, contents }] }]);
    assert.equal(editor.value, contents);
    assert.equal(editor.readOnly, false);
  });

  test("pausing a custom site warns that the panel will replace its configuration", () => {
    const application = { id: 4, name: "Shop", web_config_mode: "custom" };
    mount(tools.PauseApplicationDialog, { application, open: true });
    const dialog = within(screen.getByRole("alertdialog", { name: "Pause Shop?" }));
    assert.ok(dialog.getByText(/default web configuration replaces the one you edited/));
    assert.ok(dialog.getByText(/edited version stays in History/));
    assert.ok(dialog.getByRole("button", { name: app.pause.cancel }));
  });
});

describe("Magic Login", () => {
  test("Magic Login prompts and failures have translations in every locale", () => {
    const keys = ["action", "title", "subtitle", "signIn", "cancel", "none", "listFailed", "failed", "redirecting", "auditNote", "fetchingUsers"];
    for (const locale of locales) {
      const login = messages[locale].applications.magicLogin;
      for (const key of keys) {
        assert.equal(typeof login[key], "string", `${locale} ${key}`);
        assert.ok(login[key].length > 0, `${locale} ${key}`);
      }
    }
  });

  test("the audit note explains that sign-in is logged and the link expires", () => {
    assert.match(app.magicLogin.auditNote, /activity log/i);
    assert.match(app.magicLogin.auditNote, /once|expires/i);
  });

  test("the application list has a Magic Login action label", () => {
    assert.equal(typeof app.magicLogin.action, "string");
  });

  const login = app.magicLogin;

  test("a single administrator signs in by POST only after the one-time link is ready", async (t) => {
    const admins = Promise.withResolvers();
    const session = Promise.withResolvers();
    t.mock.method(tools.api, "get", () => admins.promise);
    const post = t.mock.method(tools.api, "post", () => session.promise);
    const submit = t.mock.method(window.HTMLFormElement.prototype, "submit", () => {});
    mount(tools.MagicLoginLauncher, { appId: 4 });
    fireEvent.click(screen.getByRole("button", { name: login.action }));
    assert.equal(screen.getByRole("button", { name: login.fetchingUsers }).disabled, true);
    await act(async () => admins.resolve({ data: { administrators: [{ id: 7 }] } }));
    assert.equal(screen.getByRole("button", { name: login.redirecting }).disabled, true);
    assert.deepEqual(post.mock.calls[0].arguments, ["/applications/4/magic-login", { wp_user_id: 7 }]);
    assert.equal(submit.mock.callCount(), 0);
    const link = { url: "https://shop.example.test/wp-login.php", token: "one-time-token" };
    await act(async () => session.resolve({ data: { magic_login: link } }));
    assert.equal(submit.mock.callCount(), 1);
    const form = submit.mock.calls[0].this;
    assert.equal(form.action, link.url);
    assert.equal(form.method, "post");
    assert.equal(form.target, "_blank");
    assert.equal(form.rel, "noopener");
    assert.equal(new window.FormData(form).get("sv_magic_login"), link.token);
    assert.equal(form.isConnected, false);
    assert.equal(screen.getByRole("button", { name: login.action }).disabled, false);
  });

  test("Magic Login reloads the administrator list after an empty result", async (t) => {
    const admins = [{ id: 7, name: "Editor One", login: "editor1" }, { id: 8, name: "Editor Two", login: "editor2" }];
    const get = t.mock.method(tools.api, "get", async () => ({ data: { administrators: admins } }));
    get.mock.mockImplementationOnce(async () => ({ data: { administrators: [] } }));
    mount(tools.MagicLoginLauncher, { appId: 4 });
    fireEvent.click(screen.getByRole("button", { name: login.action }));
    assert.ok(await screen.findByText(login.none));
    assert.equal(screen.queryByRole("button", { name: login.signIn }), null);
    fireEvent.click(screen.getByRole("button", { name: login.cancel }));
    fireEvent.click(screen.getByRole("button", { name: login.action }));
    assert.ok(await screen.findByText(admins[0].name));
    assert.ok(screen.getByText(admins[1].name));
    assert.ok(screen.getByText(login.auditNote));
    assert.equal(screen.getAllByRole("button", { name: login.signIn }).length, 2);
    assert.equal(get.mock.callCount(), 2);
  });
});

describe("Application settings and messages", () => {
  test("password protection validates credentials only when enabled", () => {
    const issue = (values) => securityFormSchema.safeParse({ enabled: true, password: "longenough", username: "qa", ...values }).error?.issues[0]?.message;
    assert.equal(issue({ username: "qa user" }), "securityUsernameSpaces");
    assert.equal(issue({ username: "qa:user" }), "securityUsernameColon");
    assert.equal(issue({ username: "a".repeat(256) }), "max255");
    assert.equal(issue({ password: "x".repeat(256) }), "max255");
    assert.equal(issue({}), undefined);
    assert.equal(securityFormSchema.safeParse({ enabled: false, username: "", password: "" }).success, true);
  });

  test("each locale explains why spaces in usernames are rejected", () => {
    for (const locale of locales) assert.ok(messages[locale].validation.securityUsernameSpaces, locale);
  });

  test("each locale explains conflicting protection and password re-entry", () => {
    for (const locale of locales) {
      const { security } = messages[locale].applications;
      assert.ok(security.unsupportedProtected && security.passwordAgainHint, locale);
    }
  });

  test("the delete warning names affected cron jobs and pluralizes their count", () => {
    for (const locale of locales) {
      const line = messages[locale].applications.delete.cronjobsGo;
      assert.match(line, /\{names\}/, locale);
      assert.match(line, /^\{count, plural,/, locale);
    }
  });

  test("queued setup does not promise an immediate start", () => {
    for (const locale of locales) assert.ok(messages[locale].applications.details.pending.length > 10, locale);
    assert.doesNotMatch(app.details.pending, /moment/);
  });

  test("the OpenLiteSpeed warning names .htaccess and links to web configuration", () => {
    for (const locale of locales) {
      const warning = messages[locale].applications.files.editor.htaccessIgnored;
      assert.match(warning, /<link>.+<\/link>/, locale);
      assert.match(warning, /\.htaccess/, locale);
    }
  });

  test("the PHP save note does not mention pools on servers without them", () => {
    for (const locale of locales) {
      const note = messages[locale].applications.php.saveNoteNoPool;
      assert.ok(note, locale);
      assert.doesNotMatch(note, /pool|プール|пул/i, locale);
    }
  });

  test("every log group has an icon and a translated name", () => {
    for (const group of ["web", "database", "php", "cache", "system", "security", "daemon", "cronjob", "worker"]) {
      assert.ok(LOG_GROUPS.includes(group), group);
      assert.ok(GROUP_META[group]?.icon, group);
      for (const locale of locales) assert.ok(messages[locale].logs.groups[group], `${locale} ${group}`);
    }
  });

  test("the cron command hint accepts a server-specific PHP binary", () => {
    for (const locale of locales) {
      const hint = messages[locale].cronJobs.form.commandHint;
      assert.match(hint, /<code>\{example\}<\/code>/, locale);
      assert.doesNotMatch(hint, /\/usr\/bin\/php/, locale);
    }
  });

  test("the paused status filter and badge use the same label", () => {
    for (const locale of locales) {
      const { applications } = messages[locale];
      assert.equal(applications.status.paused, applications.paused, locale);
    }
  });

  test("installed Node versions: ready ones, plus the system Node once", () => {
    const list = installedNodeVersions({
      versions: [{ version: "24.21.0", status: "ready" }, { version: "26.1.0", status: "installing" }],
      system: { version: "24.21.0" },
    });
    assert.deepEqual(list.map((v) => v.version), ["24.21.0"]);
    assert.deepEqual(installedNodeVersions({ versions: [], system: { version: "20.1.0" } }).map((v) => v.version), ["20.1.0"]);
    assert.deepEqual(installedNodeVersions(null), []);
  });

  test("runtime changes, insecure protection and managed environment keys have translated explanations", () => {
    for (const locale of locales) {
      const { nodeVersion, security, environment } = messages[locale].applications;
      for (const key of ["title", "switching", "noneInRange", "restartNote", "failed"]) assert.ok(nodeVersion[key], `${locale} nodeVersion.${key}`);
      assert.ok(security.unencrypted.includes("<link>"), locale);
      assert.ok(environment.protectedTitle, locale);
    }
  });
});
