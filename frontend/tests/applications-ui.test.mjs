import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { issueItems } from "../lib/applications/issue-items.js";
import { applicationSchema, siteTypeSchema } from "../lib/schemas/application.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const ui = await loadComponent("tests/support/application-overview-harness.jsx", {
  "@/lib/api/read": "tests/support/application-overview-server.js",
  "@/lib/api/server-fetch": "tests/support/application-overview-server.js",
  "@/lib/permissions/get-permissions": "tests/support/application-overview-server.js",
  "@/components/applications/protection-card": "tests/support/application-overview-server.js",
  "@/lib/auth/get-current-user": "tests/support/permissions-server-stub.js",
  "next/headers": "tests/support/ssr-stubs.js",
  "next-intl/server": "tests/support/dashboard-intl-stub.js",
  "@/lib/api/client": "tests/support/applications-client-stub.js",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "next/dynamic": "tests/support/next-dynamic-stub.jsx",
  "next/navigation": "tests/support/application-overview-server.js",
  sonner: "tests/support/sonner-stub.js",
});

const site = {
  id: 7,
  name: "Shop",
  domain: "shop.example.test",
  url: "https://shop.example.test",
  site_type: "wordpress",
  site_type_title: "WordPress",
  serving_profile: "php",
  status: "active",
};

function renderApp(Component, props) {
  return render(createElement(Component, props), {
    wrapper: ({ children }) => createElement(ui.ApplicationProviders, { messages }, children),
  });
}

async function renderPage(Page, permission, responses, manage = true) {
  ui.fixture.permissions = [
    { level: "server", name: "application", permissions: { view: true } },
    { level: "application", name: permission, permissions: { view: true, manage } },
  ];
  ui.fixture.responses = { "/applications/7": { application: site }, ...responses };
  const page = await Page({ params: { application: "7" } });
  return render(createElement(ui.ApplicationProviders, { messages }, page));
}

beforeEach(() => {
  globalThis.__toasts = [];
});
afterEach(cleanup);

async function confirm(dialog, name) {
  // ConfirmDialog ignores accidental clicks during its first 400 ms.
  await delay(450);
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name })));
}

describe("Application list", () => {
  function renderTable(applications, props = {}) {
    renderApp(ui.ApplicationsTable, {
      applications,
      meta: { current_page: 1, per_page: 10, last_page: 1, total: applications.length },
      ...props,
    });
    return within(screen.getByRole("table"));
  }

  test("long system user and backup headings can wrap before the next column", () => {
    const table = renderTable([site], { backupStanding: {} });
    for (const name of ["System user", "Last backup"]) {
      const header = table.getByRole("columnheader", { name });
      assert.ok(header.classList.contains("whitespace-normal!"), name);
      assert.ok(header.classList.contains("wrap-anywhere"), name);
    }
  });

  test("an image-origin row identifies its source as a Docker image", () => {
    const table = renderTable([{
      id: 1,
      name: "Docker fixture",
      site_type: "docker",
      site_type_title: "Docker container",
      status: "active",
      domain: "image.example.test",
      deployed: true,
      origin: { kind: "image", recipe: null, image: "nginx:1.27" },
    }]);
    const row = table.getByRole("row", { name: /Docker fixture/ });
    assert.ok(within(row).getByText("Docker image"));
    assert.equal(within(row).getByLabelText("Docker image").getAttribute("data-variant"), "muted");
  });

  test("the list distinguishes trusted HTTPS, browser warnings and plain HTTP", () => {
    const table = renderTable([
      applicationSchema.parse({ ...site, php_version: "8.3", certificate_trusted: true }),
      applicationSchema.parse({ ...site, id: 8, name: "Preview", certificate_trusted: false }),
      applicationSchema.parse({ ...site, id: 9, name: "Archive", url: "http://archive.example.test" }),
    ], { backupStanding: {} });
    const shop = within(table.getByRole("row", { name: /Shop/ }));
    assert.ok(shop.getByRole("img", { name: "WordPress" }));
    assert.ok(shop.getByRole("img", { name: "HTTPS" }));
    assert.ok(shop.getByText("PHP 8.3"));
    assert.equal(shop.getByRole("link", { name: "Not set up" }).getAttribute("href"), "/applications/7/backups");
    const preview = within(table.getByRole("row", { name: /Preview/ }));
    assert.ok(preview.getByRole("img", { name: "HTTPS works, but browsers warn visitors" }));
    assert.equal(preview.queryByText("No SSL"), null);
    const archive = within(table.getByRole("row", { name: /Archive/ }));
    assert.ok(archive.getByRole("img", { name: "No certificate" }));
    assert.ok(archive.getByText("No SSL"));
  });

  test("a failed setup shows the server's explanation instead of a support reference", () => {
    const table = renderTable([{
      ...site,
      status: "failed",
      reference: "setup-ref",
      failed_step: "create_database",
      failed_reason_title: "Setup did not finish",
      last_failure: { message: "The database engine is not running." },
    }]);
    assert.ok(table.getByText("Failed"));
    assert.ok(table.getByText("The database engine is not running."));
    assert.equal(table.queryByText("setup-ref"), null);
    assert.equal(table.queryByText("Setup did not finish"), null);
  });
});

describe("Application actions", () => {
  async function openActions(props = {}) {
    renderApp(ui.ApplicationRowActions, { application: site, ...props });
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions" }), { key: "ArrowDown" });
    return within(await screen.findByRole("menu"));
  }

  test("viewers can visit the site and dashboard but cannot manage the application", async () => {
    const menu = await openActions({ canManage: false });
    assert.deepEqual(menu.getAllByRole("menuitem").map((item) => item.textContent), ["Open dashboard", "Visit application"]);
    assert.equal(menu.getByRole("menuitem", { name: "Open dashboard" }).getAttribute("href"), "/applications/7");
    assert.equal(menu.getByRole("menuitem", { name: "Visit application" }).getAttribute("href"), site.url);
  });

  test("pausing requires confirmation and keeps the server refusal in the dialog", async (t) => {
    const pending = Promise.withResolvers();
    const post = t.mock.method(ui.api, "post", () => pending.promise);
    const menu = await openActions({ canManage: true });
    fireEvent.click(menu.getByRole("menuitem", { name: "Pause application" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Pause Shop?" });
    assert.equal(post.mock.callCount(), 0);
    await confirm(dialog, "Pause application");
    assert.deepEqual(post.mock.calls[0].arguments, ["/applications/7/disable"]);
    assert.equal(within(dialog).getByRole("button", { name: "Pausing…" }).disabled, true);
    assert.equal(within(dialog).getByRole("button", { name: "Cancel" }).disabled, true);
    const message = "Another operation is in progress.";
    await act(async () => pending.reject({ response: { status: 409, data: { message } } }));
    assert.equal(within(dialog).getByRole("alert").textContent, message);
    assert.equal(within(dialog).getByRole("button", { name: "Pause application" }).disabled, false);
  });

  test("resuming a paused site runs immediately and prevents duplicate requests", async (t) => {
    const pending = Promise.withResolvers();
    const post = t.mock.method(ui.api, "post", () => pending.promise);
    const menu = await openActions({ application: { ...site, is_disabled: true }, canManage: true });
    fireEvent.click(menu.getByRole("menuitem", { name: "Resume application" }));
    assert.equal(screen.queryByRole("alertdialog"), null);
    assert.deepEqual(post.mock.calls[0].arguments, ["/applications/7/enable"]);
    assert.equal(menu.getByRole("menuitem", { name: "Resuming…" }).getAttribute("aria-disabled"), "true");
    await act(async () => pending.resolve({ data: {} }));
    assert.equal(screen.queryByRole("menu"), null);
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: "Shop is back online." }]);
  });

  async function openDelete(t, overrides = {}) {
    const databases = [{ id: 1, name: "orders", engine: "mysql" }, { id: 2, name: "stock", engine: "mysql" }];
    t.mock.method(ui.api, "get", async (url) => ({ data: url === "/databases" ? { databases } : { cronjobs: [] } }));
    const application = { ...site, system_user: { id: 3, username: "store" }, ...overrides };
    const menu = await openActions({ canManage: true, application });
    await act(async () => fireEvent.click(menu.getByRole("menuitem", { name: "Delete application" })));
    const dialog = await screen.findByRole("alertdialog", { name: `Delete ${application.name}?`.replace(/\s+/g, " ") });
    const checkbox = await within(dialog).findByRole("checkbox", { name: /2 databases/ });
    const input = within(dialog).getByRole("textbox", { name: "Type this to confirm" });
    return { dialog, checkbox, input };
  }

  test("deleting a Docker application skips the host database lookup", async (t) => {
    const get = t.mock.method(ui.api, "get", async () => ({ data: { cronjobs: [] } }));
    const application = { ...site, site_type: "docker", serving_profile: "docker" };
    const menu = await openActions({ canManage: true, application });
    await act(async () => fireEvent.click(menu.getByRole("menuitem", { name: "Delete application" })));
    assert.ok(screen.getByRole("alertdialog", { name: "Delete Shop?" }));
    assert.deepEqual(get.mock.calls.map((call) => call.arguments[0]), ["/cronjobs"]);
  });

  test("deletion requires the domain and lets the user keep the named databases", async (t) => {
    const remove = t.mock.method(ui.api, "delete");
    const { dialog, checkbox, input } = await openDelete(t);
    const submit = within(dialog).getByRole("button", { name: "Delete application" });
    assert.equal(submit.disabled, true);
    assert.ok(within(dialog).getByText(/orders, stock will be dropped/));
    assert.equal(within(dialog).queryByRole("checkbox", { name: /system user/ }), null);
    fireEvent.click(checkbox);
    assert.ok(within(dialog).getByText(/orders, stock stay on the server, unlinked/));
    fireEvent.change(input, { target: { value: "Shop" } });
    assert.equal(submit.disabled, true);
    assert.equal(remove.mock.callCount(), 0);
    fireEvent.change(input, { target: { value: site.domain } });
    assert.equal(submit.disabled, false);
    await confirm(dialog, "Delete application");
    await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
    assert.deepEqual(remove.mock.calls[0].arguments, ["/applications/7", { params: { remove_files: true } }]);
  });

  test("deletion without a domain requires the trimmed application name", async (t) => {
    const remove = t.mock.method(ui.api, "delete");
    const { dialog, input } = await openDelete(t, { domain: null, name: "  Shop  " });
    const submit = within(dialog).getByRole("button", { name: "Delete application" });
    assert.equal(submit.disabled, true);
    assert.ok(within(dialog).getByText("Shop stops being served"));
    assert.ok(within(dialog).getByRole("button", { name: messages.common.copy }));
    assert.equal(input.placeholder, "Shop");
    fireEvent.change(input, { target: { value: "Other" } });
    assert.equal(submit.disabled, true);
    assert.equal(remove.mock.callCount(), 0);
    fireEvent.change(input, { target: { value: "Shop" } });
    assert.equal(submit.disabled, false);
    await confirm(dialog, "Delete application");
    assert.equal(remove.mock.callCount(), 1);
  });

  test("deletion stays disabled when neither domain nor name has a confirmation value", async (t) => {
    const { dialog, input } = await openDelete(t, { domain: "", name: "   " });
    const submit = within(dialog).getByRole("button", { name: "Delete application" });
    assert.equal(submit.disabled, true);
    fireEvent.change(input, { target: { value: "   " } });
    assert.equal(submit.disabled, true);
  });

  test("a partial deletion warns which database could not be removed", async (t) => {
    const remove = t.mock.method(ui.api, "delete", async () => ({ data: { databases: { failed: [{ name: "stock" }] } } }));
    const { dialog, input } = await openDelete(t);
    fireEvent.change(input, { target: { value: site.domain } });
    await confirm(dialog, "Delete application");
    await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
    assert.deepEqual(remove.mock.calls[0].arguments, [
      "/applications/7", { params: { remove_files: true, remove_databases: true } },
    ]);
    assert.deepEqual(globalThis.__toasts, [{ kind: "warning", message: "The application was deleted, but stock could not be removed." }]);
  });
});

describe("Staging and cloning", () => {
  test("production safety copies can be put back after staging has been deleted", async () => {
    const responses = {
      "/applications/7/staging": { staging: null },
      "/applications/7/staging/safety-copies": { safety_copies: [{ name: "pre-push.sql", size_bytes: 4096 }] },
    };
    const view = await renderPage(ui.StagingPage, "app_staging", responses);
    assert.ok(screen.getByText("No staging copy yet"));
    assert.ok(screen.queryByText(/pre-push.sql/));
    fireEvent.click(screen.getByRole("button", { name: "Put back" }));
    assert.ok(screen.getByRole("alertdialog", { name: "Put this database copy back?" }));
    view.unmount();
    await renderPage(ui.StagingPage, "app_staging", responses, false);
    assert.equal(screen.queryByRole("button", { name: "Put back" }), null);
  });

  for (const [type, siteTypes, linked] of [["wordpress", null, 1], ["git", [{ name: "git", method: "git" }], 1], ["git", [], 0]]) {
    test(`${type} clone preview ${linked ? "with" : "without"} a linked database matches the copy scope`, async () => {
      await renderPage(ui.ClonePage, "app_clone", {
        "/applications/7": { application: { ...site, site_type: type } },
        "/applications": { applications: [site] },
        "/site-types": siteTypes && { site_types: siteTypes },
        "/databases": { databases: Array.from({ length: linked }, () => ({ id: 1 })) },
      });
      assert.ok(screen.getByText("What gets copied"));
      assert.equal(Boolean(screen.queryByText("Database")), linked > 0);
    });
  }

  test("a clone with unavailable site type and database data flags the unknown database scope", async () => {
    await renderPage(ui.ClonePage, "app_clone", {
      "/applications/7": { application: { ...site, site_type: "other" } },
      "/applications": { applications: [site] },
    });
    assert.ok(screen.queryByText(/could not confirm whether the database will be copied/i));
  });

  for (const canBackUp of [false, true]) {
    test(`push warning follows the database safety switch with full backup ${canBackUp ? "unchecked" : "unavailable"}`, () => {
      renderApp(ui.PushStagingDialog, {
        appId: 7, production: site, staging: { domain: "staging.example.test" }, open: true, canBackUp,
      });
      const dialog = within(screen.getByRole("alertdialog"));
      if (canBackUp) fireEvent.click(dialog.getByRole("checkbox"));
      for (const mode of ["Database only", "Files and database"]) {
        fireEvent.click(dialog.getByRole("radio", { name: mode }));
        assert.equal(Boolean(dialog.queryByText(/no undo/i)), false);
        assert.ok(dialog.getByText(/only the database/i));
        fireEvent.click(dialog.getByRole("switch", { checked: true }));
        assert.ok(dialog.getByText(/no undo/i));
        fireEvent.click(dialog.getByRole("switch", { checked: false }));
      }
    });
  }
});

describe("Application dashboard", () => {
  for (const secure of [false, true]) {
    test(`domain viewers get no management prompts ${secure ? "with" : "without"} SSL`, async () => {
      const responses = {
        "/applications/7": { application: { ...site, site_type: "static" } },
        "/applications/7/domains": { domains: [] },
        "/applications/7/certificate": { certificate: secure ? { status: "active" } : null },
        "/applications/7/root-lock": { root_lock: null },
      };
      const view = await renderPage(ui.ApplicationPage, "app_domain", responses, false);
      assert.equal(screen.queryAllByRole("link", { name: /Set up SSL|Manage domains/ }).length, 0);
      assert.equal(screen.getByRole("link", { name: "View domains" }).getAttribute("href"), "/applications/7/domains");
      if (!secure) assert.equal(screen.getByRole("link", { name: "Check SSL" }).getAttribute("href"), "/applications/7/domains?tab=ssl");
      view.unmount();
      await renderPage(ui.ApplicationPage, "app_domain", responses);
      const name = secure ? "Manage domains" : "Set up SSL";
      const links = screen.getAllByRole("link", { name });
      assert.ok(links.every((link) => link.getAttribute("href") === `/applications/7/domains${secure ? "" : "?tab=ssl"}`));
    });
  }

  test("a queued first Git deploy is starting, not stopped, and viewers get no process controls", () => {
    const application = {
      ...site,
      site_type: "git",
      repository_url: "https://github.com/octocat/Spoon-Knife",
      deployed: true,
      has_process: true,
      process: { state: "inactive" },
    };
    renderApp(ui.ApplicationStatusBadge, { application });
    renderApp(ui.ProcessCard, { application, canManage: false });
    assert.ok(screen.getByText("Deploying"));
    assert.ok(screen.getByText("Starting…"));
    assert.equal(screen.queryByText(/stopped/i), null);
    assert.equal(screen.queryByRole("button", { name: /^(Start|Restart|Stop)$/ }), null);
  });

  test("stopping a running process asks first and an intentional stop is not a failure", async (t) => {
    const post = t.mock.method(ui.api, "post");
    const application = { ...site, deployed: true, process: { state: "active" } };
    const view = renderApp(ui.ProcessCard, { application, canManage: true });
    const start = screen.getByRole("button", { name: "Start" });
    assert.equal(start.disabled, true);
    fireEvent.focus(start.parentElement);
    assert.equal((await screen.findByRole("tooltip")).textContent, "The process is already running.");
    fireEvent.blur(start.parentElement);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Stop Shop?" });
    assert.equal(post.mock.callCount(), 0);
    await confirm(dialog, "Stop");
    await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
    assert.deepEqual(post.mock.calls[0].arguments, ["/applications/7/process/stop"]);
    view.rerender(createElement(ui.ProcessCard, {
      application: { ...application, process: { state: "failed" } },
      canManage: true,
    }));
    assert.ok(screen.getByText("Process stopped"));
    assert.equal(screen.queryByText("Process failed"), null);
    assert.equal(screen.getByRole("button", { name: "Start" }).disabled, false);
    assert.equal(screen.getByRole("button", { name: "Stop" }).disabled, true);
  });

  test("an update in progress keeps the previous installed version and hides the update button", () => {
    renderApp(ui.UpdateCard, {
      appId: site.id,
      appTitle: "Moodle",
      canManage: true,
      initial: {
        update: { supported: true, installed_version: "5.0.11", latest_version: "5.0.11", blocked_reason: "running" },
        history: [{ id: 3, status: "running", from_version: "5.0.9", to_version: "5.0.11" }],
      },
    });
    assert.ok(screen.getByText("Updating…"));
    assert.ok(within(screen.getByText("Installed").parentElement).getByText("5.0.9"));
    assert.match(screen.getByRole("status").textContent, /Updating to 5\.0\.11/);
    assert.equal(screen.queryByRole("button", { name: /^Update/ }), null);
  });

  test("each health check keeps its own action and unknown issues have no dead link", () => {
    const alerts = issueItems([
      { type: "certificate", severity: "critical", message: "The certificate expired yesterday." },
      { type: "unknown", severity: "warning", message: "Additional checks are unavailable." },
    ], site.id, (type) => messages.applications.attention.issueAction[type]);
    renderApp(ui.AttentionList, { alerts });
    const list = screen.getByRole("list", { name: "Needs attention" });
    const [certificate, unknown] = within(list).getAllByRole("listitem");
    assert.ok(within(certificate).getByText("The certificate expired yesterday."));
    assert.equal(within(certificate).getByRole("link", { name: "Check SSL" }).getAttribute("href"), "/applications/7/domains?tab=ssl");
    assert.ok(within(unknown).getByText("Additional checks are unavailable."));
    assert.equal(within(unknown).queryByRole("link"), null);
  });
});

describe("Creating an application", () => {
  const git = siteTypeSchema.parse({
    name: "git",
    title: "From Git repo",
    method: "git",
    fields: [
      {
        name: "git_source", label: "Source", type: "select", required: true, default: "public_url",
        options: [{ value: "account", label: "Account" }, { value: "public_url", label: "Public URL" }],
      },
      { name: "repository_url", label: "Repository URL", type: "url", depends_on: "git_source" },
      { name: "branch", label: "Branch", type: "select", required: true },
    ],
  });

  async function enterRepository(value, props = {}) {
    renderApp(ui.CreateApplicationForm, {
      siteTypes: [git], initialType: "git", initialName: "store", systemUsers: [{ id: 1, username: "store" }],
      ...props,
    });
    fireEvent.click(await screen.findByText(messages.applications.usePublicUrl));
    const input = await screen.findByRole("textbox", { name: /Public repository URL/ });
    fireEvent.change(input, { target: { value } });
    await act(async () => fireEvent.blur(input));
  }

  const createButton = () => screen.getByRole("button", { name: messages.applications.createAction });

  test("review excludes an invalid system username until it is corrected", async () => {
    renderApp(ui.CreateApplicationForm, {
      siteTypes: [siteTypeSchema.parse({ name: "wordpress", title: "WordPress" })],
      initialType: "wordpress", initialName: "store", canCreateSystemUser: true, systemUsers: [],
    });
    fireEvent.change(screen.getByRole("textbox", { name: /^Domain/ }), { target: { value: site.domain } });
    const username = screen.getByRole("textbox", { name: /^Username/ });
    fireEvent.change(username, { target: { value: "store!" } });
    await act(async () => fireEvent.blur(username));
    assert.equal(screen.queryAllByText("3 of 4 ready").length, 2);
    assert.equal(createButton().disabled, true);
    fireEvent.change(username, { target: { value: "store" } });
    assert.equal(screen.getAllByText("4 of 4 ready").length, 2);
    assert.equal(createButton().disabled, false);
  });

  test("review excludes an invalid public Git URL even with a branch", async () => {
    await enterRepository("not-a-url", { canCreateSystemUser: true });
    fireEvent.change(screen.getByRole("textbox", { name: /^Domain/ }), { target: { value: site.domain } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Branch/ }), { target: { value: "main" } });
    assert.equal(screen.queryAllByText("4 of 5 ready").length, 2);
    assert.equal(createButton().disabled, true);
    fireEvent.change(screen.getByRole("textbox", { name: /Public repository URL/ }), { target: { value: "https://example.test/store.git" } });
    assert.equal(screen.getAllByText("5 of 5 ready").length, 2);
    assert.equal(createButton().disabled, false);
  });

  for (const [value, key] of [
    ["not a url", "repositoryUrlMalformed"],
    ["git@github.com:octocat/Spoon-Knife.git", "repositoryUrlNotHttps"],
  ]) {
    test(`the repository field explains why “${value}” is invalid on blur`, async () => {
      await enterRepository(value);
      const error = messages.applications.form[key];
      assert.ok(await screen.findByText(error));
      // A later form validation must not erase the field error.
      await delay(300);
      assert.ok(screen.getByText(error));
    });
  }

  test("a public HTTPS repository needs no correction", async () => {
    await enterRepository("https://github.com/octocat/Spoon-Knife");
    assert.equal(screen.queryByText(messages.applications.form.repositoryUrlMalformed), null);
    assert.equal(screen.queryByText(messages.applications.form.repositoryUrlNotHttps), null);
  });

  test("category search explains hidden matches and can show them without clearing the query", () => {
    const types = [
      { name: "wordpress", title: "WordPress", category: "cms", available: true },
      { name: "grafana", title: "Grafana", category: "monitoring", available: true },
    ];
    renderApp(ui.SiteTypePicker, { types, onChange() {} });
    const input = screen.getByRole("textbox", { name: /Search application types/ });
    fireEvent.change(input, { target: { value: "Grafana" } });
    fireEvent.click(screen.getByRole("button", { name: "CMS" }));
    assert.ok(screen.getByText(/“Grafana” in CMS — 1 match is in other categories/));
    assert.equal(screen.queryByRole("button", { name: "Grafana" }), null);
    fireEvent.click(screen.getByRole("button", { name: "Search all categories" }));
    assert.equal(input.value, "Grafana");
    assert.ok(screen.getByRole("button", { name: "Grafana" }));
    fireEvent.change(input, { target: { value: "no-such-site" } });
    assert.ok(screen.getByText("No application types match “no-such-site”."));
    assert.equal(screen.queryByRole("button", { name: "Search all categories" }), null);
  });
});

describe("Site facts", () => {
  const layouts = { strip: { strip: true }, list: { list: true }, card: {} };
  const examples = [
    { serving_profile: "php", web_root: "/", document_root: "/home/php/public_html" },
    { serving_profile: "static", web_root: "/public", document_root: "/home/static/public_html/public" },
    { serving_profile: "node", web_root: "/dist", document_root: "/srv/releases/current/dist" },
  ];
  let copied;
  beforeEach(() => {
    copied = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value) => { copied.push(value); } },
    });
  });

  function mount(application = {}, layout = "strip", canManage = false) {
    return renderApp(ui.SiteFactsCard, {
      application: {
        ...site,
        site_type: "php",
        site_type_title: "PHP",
        path: "/home/example/public_html",
        web_root: "/",
        document_root: "/home/example/public_html",
        ...application,
      },
      canManage,
      ...layouts[layout],
    });
  }

  function fact(label, layout = "strip") {
    const parent = screen.getByText(label).parentElement;
    return layout === "card" ? parent.parentElement : parent;
  }

  async function copyFrom(element) {
    await act(async () => fireEvent.click(within(element).getByRole("button", { name: "Copy" })));
  }

  test("a container shows its internal port alongside the panel proxy port", () => {
    mount({ serving_profile: "docker", container_port: 5230, app_port: 3000 }, "card");
    assert.equal(screen.queryByText("Application port"), null);
    assert.equal(fact("Container port").textContent, "Container port5230Panel proxy: 3000");
  });

  test("a non-container application shows its application port", () => {
    mount({ serving_profile: "node", container_port: null, app_port: 3001 }, "card");
    assert.equal(screen.queryByText("Container port"), null);
    assert.equal(fact("Application port").textContent, "Application port3001");
  });

  test("containers omit the type and web root facts", () => {
    mount({ serving_profile: "docker", container_port: 80, app_port: 3003, site_type_title: "Docker container", web_root: "/" }, "card");
    assert.equal(screen.queryByText("Type"), null);
    assert.equal(screen.queryByText("Web root"), null);
    assert.ok(screen.getByText("Container port"));
  });

  test("PHP applications keep their type and web root", () => {
    mount({ ...site, web_root: "/public", container_port: null, app_port: null }, "card");
    assert.ok(fact("Type").textContent.startsWith("TypeWordPress"));
    assert.ok(screen.getByText("Web root"));
  });

  for (const layout of Object.keys(layouts)) {
    for (const application of examples) {
      test(`${layout}: ${application.serving_profile} shows the relative web root and copies the resolved path`, async () => {
        mount(application, layout);
        const root = fact("Web root", layout);
        assert.ok(within(root).getByText(application.web_root));
        await copyFrom(root);
        assert.deepEqual(copied, [application.document_root]);
      });
    }

    for (const documentRoot of [undefined, null, ""]) {
      test(`${layout}: Copy is hidden when the document root is ${JSON.stringify(documentRoot)}`, () => {
        mount({ document_root: documentRoot }, layout);
        const root = fact("Web root", layout);
        assert.ok(within(root).getByText("/"));
        assert.equal(within(root).queryByRole("button", { name: "Copy" }), null);
        assert.deepEqual(copied, []);
      });
    }

    test(`${layout}: Docker has no web root or copy action`, () => {
      mount({ serving_profile: "docker", site_type: "docker" }, layout);
      assert.equal(screen.queryByText("Web root"), null);
      assert.equal(screen.queryByRole("button", { name: "Copy" }), null);
    });
  }

  test("viewers can copy the full path without getting an edit control", async () => {
    mount();
    const root = fact("Web root");
    await copyFrom(root);
    assert.deepEqual(copied, ["/home/example/public_html"]);
    assert.equal(within(root).queryByRole("button", { name: messages.applications.webRoot.title }), null);
  });

  test("the web root editor opens with the relative setting rather than the copied path", async () => {
    mount({ web_root: "/public", document_root: "/home/example/public_html/public" }, "strip", true);
    const root = fact("Web root");
    await copyFrom(root);
    fireEvent.click(within(root).getByRole("button", { name: messages.applications.webRoot.title }));
    const dialog = await screen.findByRole("dialog");
    assert.equal(within(dialog).getByRole("textbox").value, "/public");
    assert.deepEqual(copied, ["/home/example/public_html/public"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  });

  test("a missing full path hides Copy but still lets a manager edit the relative setting", () => {
    mount({ document_root: null }, "strip", true);
    const root = fact("Web root");
    assert.equal(within(root).queryByRole("button", { name: "Copy" }), null);
    assert.ok(within(root).getByRole("button", { name: messages.applications.webRoot.title }));
  });

  test("copying a container port and image reference preserves their individual values", async () => {
    mount({
      serving_profile: "docker",
      site_type: "docker",
      container_port: 5230,
      app_port: 3000,
      origin: { kind: "image", image: "registry.example.test/application:1.0" },
    });
    await copyFrom(fact("Container port"));
    await copyFrom(fact(messages.applications.origin.factLabel));
    assert.deepEqual(copied, ["5230", "registry.example.test/application:1.0"]);
  });

  test("only managers of non-Git sites can request detection and a pending check locks the menu", async (t) => {
    const pending = Promise.withResolvers();
    const post = t.mock.method(ui.api, "post", () => pending.promise);
    const options = { name: "Application type options" };
    const view = mount();
    assert.equal(screen.queryByRole("button", options), null);
    view.rerender(createElement(ui.SiteFactsCard, { application: { ...site, site_type: "git" }, canManage: true }));
    assert.equal(screen.queryByRole("button", options), null);
    view.rerender(createElement(ui.SiteFactsCard, { application: site, canManage: true }));
    assert.equal(post.mock.callCount(), 0);
    fireEvent.keyDown(screen.getByRole("button", options), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Check what is installed" }));
    assert.deepEqual(post.mock.calls[0].arguments, ["/applications/7/detect-type"]);
    assert.equal(screen.getByRole("button", options).disabled, true);
    await act(async () => pending.resolve({ data: { site_type_detection: { detected: null } } }));
    assert.equal(screen.getByRole("button", options).disabled, false);
    assert.deepEqual(globalThis.__toasts, [{ kind: "info", message: messages.applications.siteTypeDetection.detectedNothing }]);
  });

  test("reviewing a detected type names the matching file and explains what stays unchanged", async () => {
    const application = applicationSchema.parse({
      ...site,
      site_type: "php",
      site_type_title: "PHP",
      site_type_detection: {
        detected: "wordpress", detected_title: "WordPress", confidence: 90, matched: "wp-config.php",
        checked_at: "2026-01-01 12:00:00", suggested: "wordpress",
      },
    });
    mount(application, "strip", true);
    assert.ok(screen.getByText("Looks like WordPress — wp-config.php found"));
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Treat this application as WordPress?" });
    assert.ok(within(dialog).getByText(/wp-config\.php is present/));
    assert.ok(within(dialog).getByText("The panel shows its WordPress screens."));
    assert.ok(within(dialog).getByText(messages.applications.siteTypeDetection.unchangedBody));
    assert.ok(within(dialog).getByText("You can set it back to PHP at any time."));
  });
});

describe("Site logos", () => {
  const uri = "data:image/svg+xml;base64,PHN2Zy8+";

  test("a recipe icon takes precedence in the decorative logo slot", () => {
    const { container } = renderApp(ui.SiteTypeLogo, { name: "wordpress_container", iconDataUri: uri });
    const image = container.querySelector("img");
    assert.equal(image.getAttribute("src"), uri);
    assert.equal(image.getAttribute("alt"), "");
    assert.equal(image.getAttribute("aria-hidden"), "true");
    assert.ok(container.firstChild.classList.contains("h-7"));
    assert.ok(container.firstChild.classList.contains("w-12"));
  });

  for (const iconDataUri of [undefined, null, ""]) {
    test(`the built-in logo is used when the recipe icon is ${JSON.stringify(iconDataUri)}`, () => {
      const { container } = renderApp(ui.SiteTypeLogo, { name: "wordpress", iconDataUri });
      assert.equal(container.querySelector("img").getAttribute("src"), "/site-types/wordpress.svg");
    });
  }

  test("an unknown site type uses the generic glyph", () => {
    const { container } = renderApp(ui.SiteTypeLogo, { name: "unknown" });
    assert.equal(container.querySelector("img"), null);
    assert.ok(container.querySelector("svg"));
  });

  test("only the recipe logo wrapper has an accessible name", () => {
    const { container } = renderApp(ui.SiteTypeLogo, { name: "ghost", iconDataUri: uri, label: "Ghost" });
    assert.equal(container.firstChild.getAttribute("role"), "img");
    assert.equal(container.firstChild.getAttribute("aria-label"), "Ghost");
    assert.equal(container.querySelector("img").getAttribute("alt"), "");
  });

  test("a Git provider supplies the logo when no recipe icon exists", () => {
    const { container } = renderApp(ui.SiteTypeLogo, { name: "git", provider: "github" });
    assert.ok(container.querySelector("svg"));
    assert.equal(container.querySelector("img"), null);
  });

  test("a recipe icon takes precedence over the Git provider", () => {
    const { container } = renderApp(ui.SiteTypeLogo, { name: "ghost", provider: "github", iconDataUri: uri });
    assert.equal(container.querySelector("img").getAttribute("src"), uri);
  });
});

describe("Overview requests", () => {
  const grants = [
    { level: "server", name: "application", permissions: { view: true, manage: true } },
    { level: "server", name: "database", permissions: { view: true, manage: true } },
    ...["app_dashboard", "app_domain", "app_backup"].map((name) => ({ level: "application", name, permissions: { view: true, manage: true } })),
  ];
  const base = {
    "/applications/7/domains": { domains: [] },
    "/applications/7/certificate": { certificate: { status: "active" } },
    "/applications/7/backup-target": { backup_target: null },
    "/applications/7/backups": { backups: [], meta: { current_page: 1, last_page: 1, per_page: 5, total: 0 } },
    "/applications/7/issues": { issues: [], healthy: true },
    "/applications/7/root-lock": { root_lock: null },
    "/site-types": { site_types: [{ name: "wordpress", title: "WordPress", needs_database: true }] },
  };
  async function overview(databases, application = site) {
    const { prerender } = await import("react-dom/static");
    ui.fixture.permissions = grants;
    ui.fixture.reads = [];
    ui.fixture.responses = { ...base, "/applications/7": { application }, "/databases": { databases, meta: {} } };
    const page = await ui.ApplicationPage({ params: { application: "7" } });
    const first = [...ui.fixture.reads];
    const { prelude } = await prerender(createElement(ui.ApplicationProviders, { messages }, page));
    const html = (await new Response(prelude).text()).replace(/<[^>]+>/g, " ");
    const all = ui.fixture.reads;
    delete ui.fixture.reads;
    return { first, all, html };
  }
  const LATER = ["/site-types", "/node", "/databases/engines"];

  test("an application with a database never reads the catalogue, Node versions or engines", async () => {
    const { all, html } = await overview([{ id: 3, name: "shop_db", size_human: "1 MB" }], { ...site, node_version: "24.0.0" });
    assert.deepEqual(all.filter((path) => LATER.includes(path.split("?")[0])), []);
    assert.ok(!all.some((path) => path.includes("attached")));
    assert.match(html, /shop_db/);
    assert.doesNotMatch(html, new RegExp(messages.applications.attention.noDatabase));
  });

  test("a missing database is reported without holding back the page", async () => {
    const { first, all, html } = await overview([]);
    assert.ok(!first.includes("/site-types"));
    assert.ok(all.includes("/site-types"));
    assert.match(html, new RegExp(messages.applications.attention.noDatabase));
    assert.match(html, new RegExp(messages.applications.databaseCard.notBackedUp));
  });

  test("Node versions are requested when the dialog opens", async (t) => {
    const answer = Promise.withResolvers();
    const get = t.mock.method(ui.api, "get", async (path) => ({
      data: path === "/node"
        ? await answer.promise && { node: { versions: [{ version: "22.1.0", status: "ready" }, { version: "24.0.0", status: "ready" }], system: null } }
        : path === "/site-types" ? { site_types: [{ name: "git", title: "Git" }] } : {},
    }));
    renderApp(ui.SiteFactsCard, { application: { ...site, site_type: "git", serving_profile: "node", node_version: "24.0.0" }, canManage: true, strip: true });
    const asked = () => get.mock.calls.map((call) => call.arguments[0]).filter((path) => path !== "/system-users");
    assert.ok(!asked().includes("/node"));
    fireEvent.click(screen.getAllByRole("button", { name: messages.applications.nodeVersion.title })[0]);
    const dialog = await screen.findByRole("dialog");
    assert.ok(dialog.querySelector("[aria-busy=true]"));
    answer.resolve(true);
    assert.ok(await within(dialog).findByRole("combobox"));
    assert.deepEqual(asked().filter((path) => LATER.includes(path)).sort(), ["/node", "/site-types"]);
  });
});

describe("Pages that don't wait for their slowest read", () => {
  const never = new Promise(() => {});
  const listMeta = { current_page: 1, per_page: 10, last_page: 1, total: 1 };
  const grant = (level, names) => names.map((name) => ({ level, name, permissions: { view: true, manage: true } }));

  test("the application list appears while the catalogue, databases and backups are still loading", async () => {
    ui.fixture.permissions = [...grant("server", ["application", "database", "backup"]), ...grant("application", ["app_dashboard"])];
    ui.fixture.responses = {
      "/applications": { applications: [{ ...site, system_user: { id: 1, username: "shop" } }], meta: listMeta },
      "/site-types": never, "/databases": never, "/backup-targets": never,
    };
    const page = await ui.ApplicationsPage({ searchParams: Promise.resolve({}) });
    render(createElement(ui.ApplicationProviders, { messages }, page));
    assert.ok(screen.getAllByText("Shop").length);
    assert.ok(within(screen.getByRole("table")).getByRole("columnheader", { name: "Last backup" }));
    assert.equal(screen.queryByText(messages.applications.noDatabaseBadge), null);
    assert.equal(screen.queryByText(messages.applications.backups.notSetUp), null);
  });

  test("the badge, Backups column and filter fill in when their answers arrive", async () => {
    const answers = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
    renderApp(ui.ApplicationsTable, {
      applications: [site], meta: listMeta,
      siteTypes: answers[0].promise, missingDatabase: answers[1].promise, backupStanding: answers[2].promise,
    });
    const table = within(screen.getByRole("table"));
    assert.equal(table.queryByText(messages.applications.noDatabaseBadge), null);
    await act(async () => {
      answers[0].resolve([{ name: "wordpress", title: "WordPress" }]);
      answers[1].resolve(new Set([7]));
      answers[2].resolve({});
    });
    assert.ok(table.getByText(messages.applications.noDatabaseBadge));
    assert.ok(table.getByText(messages.applications.backups.notSetUp));
  });

  test("backups that could not be read are not reported as missing", async () => {
    renderApp(ui.ApplicationsTable, { applications: [site], meta: listMeta, backupStanding: false });
    assert.equal(within(screen.getByRole("table")).queryByText(messages.applications.backups.notSetUp), null);
  });

  test("the dashboard appears while applications, services and engines are still loading", async () => {
    ui.fixture.permissions = grant("server", ["dashboard", "application", "service", "database", "firewall", "setting"]);
    ui.fixture.responses = Object.fromEntries(["/applications", "/services", "/databases/engines", "/firewall", "/setup", "/databases"].map((path) => [path, never]));
    assert.ok(await ui.DashboardPage());
  });
});

