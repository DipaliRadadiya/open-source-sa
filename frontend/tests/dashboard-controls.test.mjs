import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, beforeEach, describe, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { attentionFindings } from "../lib/dashboard/attention.js";
import { applicationSchema } from "../lib/schemas/application.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement, Fragment } = await import("react");
const { prerender } = await import("react-dom/static");
const { act, cleanup, fireEvent, render, screen, within } = await import("@testing-library/react");
const messages = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);
const dashboard = messages.en.serverDashboard;
let ui;

before(async () => {
  ui = await loadComponent("tests/support/dashboard-harness.jsx", {
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/lib/api/firewall": "tests/support/dashboard-api-stub.js",
    "@/lib/api/server-metrics": "tests/support/dashboard-api-stub.js",
    "next-intl/server": "tests/support/dashboard-intl-stub.js",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});

beforeEach(() => {
  globalThis.__dashboardApi = {};
  globalThis.__toasts = [];
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  delete globalThis.__dashboardApi;
});

function show(element) {
  return render(element, { wrapper: ui.DashboardProviders });
}

function confirmAfterOpening(t, button) {
  // Advance past the dialog's accidental-click guard without sleeping.
  const later = Date.now() + 1000;
  const clock = t.mock.method(Date, "now", () => later);
  fireEvent.click(button);
  clock.mock.restore();
}

describe("getting started", () => {
  test("every checklist string exists in every locale", () => {
    for (const locale of locales) {
      const start = messages[locale].serverDashboard.start;
      for (const key of ["title", "hide", "stepOf"]) assert.equal(typeof start[key], "string", `${locale} start.${key}`);
      for (const step of ["server", "app", "domain", "https", "backups"]) {
        assert.equal(typeof start[step].title, "string", `${locale} start.${step}.title`);
        assert.equal(typeof start[step].body, "string", `${locale} start.${step}.body`);
      }
      assert.match(start.domain.body, /\{ip\}/, `${locale} lost {ip}`);
    }
  });

  test("the empty application list has translated next steps in every locale", () => {
    for (const locale of locales) {
      const { create, empty } = messages[locale].applications;
      assert.equal(typeof create, "string", `${locale} applications.create`);
      for (const key of ["title", "description", "guideTitle"]) {
        assert.equal(typeof empty[key], "string", `${locale} applications.empty.${key}`);
      }
      for (const step of ["choose", "configure", "provision"]) {
        assert.equal(typeof empty.steps[step].title, "string", `${locale} ${step}.title`);
        assert.equal(typeof empty.steps[step].description, "string", `${locale} ${step}.description`);
      }
    }
  });

  test("viewers can read the next step but only managers can create an application", () => {
    const view = show(createElement(ui.GettingStarted, { canCreate: false }));
    assert.ok(screen.getByRole("list", { name: "Step 2 of 3" }));
    assert.ok(screen.getByText(dashboard.start.app.body));
    assert.equal(screen.queryByText(dashboard.start.https.body), null);
    assert.equal(screen.queryByRole("link"), null);
    view.rerender(createElement(ui.GettingStarted, { canCreate: true }));
    assert.equal(screen.getByRole("link", { name: "Create application" }).getAttribute("href"), "/applications/create");
  });

  test("Hide dismisses the current checklist even when browser storage is blocked", (t) => {
    const blocked = () => { throw new DOMException("Storage blocked", "SecurityError"); };
    t.mock.method(window.Storage.prototype, "getItem", blocked);
    t.mock.method(window.Storage.prototype, "setItem", blocked);
    const view = show(createElement(ui.GettingStarted));
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    assert.ok(!screen.queryByRole("heading", { name: "Get started" }));
    view.unmount();
    show(createElement(ui.GettingStarted));
    assert.ok(screen.getByRole("heading", { name: "Get started" }));
  });

  test("the HTTPS step opens the site's SSL tab and stays hidden after dismissal", () => {
    const sslHref = "/applications/8/domains?tab=ssl";
    const props = { done: 2, canCreate: true, sslHref };
    const view = show(createElement(ui.GettingStarted, props));
    assert.ok(screen.getByRole("list", { name: "Step 3 of 3" }));
    assert.ok(screen.getByText(dashboard.start.https.body));
    assert.equal(screen.queryByText(dashboard.start.app.body), null);
    assert.equal(screen.getByRole("link", { name: "Set up SSL" }).getAttribute("href"), sslHref);
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    assert.equal(screen.queryByRole("heading", { name: "Get started" }), null);
    view.unmount();
    show(createElement(ui.GettingStarted, props));
    assert.equal(screen.queryByRole("heading", { name: "Get started" }), null);
  });
});

describe("server overview", () => {
  test("the overview omits unavailable sections, distinguishes zero from unknown and hides viewer controls", async () => {
    const overview = { databases: null, firewall: { state: "off", enabled: false, rules: 4 } };
    const view = show(await ui.DashboardOverview({ applications: [], overview }));
    assert.ok(within(screen.getByRole("link", { name: /Applications/ })).getByText("0"));
    assert.ok(within(screen.getByRole("link", { name: /Databases/ })).getByText("—"));
    assert.ok(within(screen.getByRole("link", { name: /Firewall/ })).getByText("Off"));
    assert.equal(screen.queryByText("4 rules"), null);
    assert.equal(screen.queryByRole("switch"), null);
    assert.equal(screen.queryByRole("link", { name: /Cron Jobs|System Users/ }), null);
    view.rerender(await ui.DashboardOverview({ overview: {} }));
    assert.equal(screen.queryByRole("region", { name: "Server overview" }), null);
  });

  test("a long tile label wraps instead of being cut off", async () => {
    show(await ui.DashboardOverview({ overview: { systemUsers: 3 } }));
    const label = within(screen.getByRole("link", { name: /System Users/ })).getByText("System Users");
    assert.ok(label.className.includes("line-clamp-2"));
    assert.ok(!label.className.split(/\s+/).includes("truncate"));
  });

  test("an unreadable firewall state disables the switch and explains why", async () => {
    const overview = { firewall: { state: "unknown", enabled: null, rules: null } };
    show(await ui.DashboardOverview({ overview, canManageFirewall: true }));
    assert.ok(within(screen.getByRole("link", { name: /Firewall/ })).getByText("Unknown"));
    const control = screen.getByRole("switch", { name: "Firewall" });
    assert.equal(control.disabled, true);
    fireEvent.focus(control.parentElement);
    const tooltip = await screen.findByRole("tooltip");
    assert.equal(tooltip.textContent, messages.en.firewall.status.unknownTitle);
    assert.equal(screen.queryByRole("alertdialog"), null);
  });

  test("turning off the firewall requires confirmation and blocks a second request while saving", async (t) => {
    const request = Promise.withResolvers();
    const toggle = t.mock.fn(() => request.promise);
    globalThis.__dashboardApi.toggleFirewall = toggle;
    const overview = { firewall: { state: "on", enabled: true, rules: 4 } };
    show(await ui.DashboardOverview({ overview, canManageFirewall: true }));
    const tile = within(screen.getByRole("link", { name: /Firewall/ }));
    assert.ok(tile.getByText("On"));
    assert.ok(tile.getByText("4 rules"));
    fireEvent.click(screen.getByRole("switch", { name: "Firewall", checked: true }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Turn the firewall off?" }));
    assert.equal(toggle.mock.callCount(), 0);
    const confirm = dialog.getByRole("button", { name: "Turn off firewall" });
    confirmAfterOpening(t, confirm);
    assert.deepEqual(toggle.mock.calls.map((call) => call.arguments), [[false]]);
    assert.equal(confirm.disabled, true);
    assert.equal(dialog.getByRole("button", { name: "Cancel" }).disabled, true);
    fireEvent.click(confirm);
    assert.equal(toggle.mock.callCount(), 1);
    await act(async () => request.reject({ response: { status: 403, data: { message: "Firewall is locked" } } }));
    assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "Firewall is locked" }]);
    assert.equal(confirm.disabled, false);
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    assert.ok(screen.getByRole("switch", { name: "Firewall", checked: true }));
  });
});

describe("processes", () => {
  const database = { command: "/usr/bin/postgres -D data", user: "postgres", pid: 123, cpu: 5, memory: 4 };

  test("a failed process read is different from an empty list or an unmatched search", () => {
    const view = show(createElement(ui.ProcessTable, { data: [], failed: true }));
    assert.ok(screen.getByText(dashboard.processes.unavailable));
    assert.ok(screen.getByText(dashboard.processes.unavailableDetail));
    assert.equal(screen.queryByText(dashboard.processes.empty), null);
    view.rerender(createElement(ui.ProcessTable, { data: [] }));
    assert.ok(screen.getByText(dashboard.processes.empty));
    assert.ok(screen.getByText(dashboard.processes.emptyDetail));
    assert.equal(screen.queryByText(dashboard.processes.unavailable), null);
    view.rerender(createElement(ui.ProcessTable, { data: [database], query: "nginx" }));
    assert.ok(screen.getByText(dashboard.processes.noMatch));
    assert.equal(screen.queryByText(dashboard.processes.empty), null);
  });

  test("viewers have no stop button and managers can see why a protected process cannot be stopped", async () => {
    const view = show(createElement(ui.ProcessTable, { data: [database], canManage: false }));
    assert.ok(screen.getByText(database.command));
    assert.equal(screen.queryByRole("button", { name: "Stop this process" }), null);
    const protectedProcess = { ...database, stoppable: false, reason: "Reserved by the server" };
    view.rerender(createElement(ui.ProcessTable, { data: [protectedProcess], canManage: true }));
    const stop = screen.getByRole("button", { name: "Stop this process" });
    assert.equal(stop.disabled, true);
    fireEvent.focus(stop.parentElement);
    assert.equal((await screen.findByRole("tooltip")).textContent, protectedProcess.reason);
    assert.equal(screen.queryByRole("alertdialog"), null);
  });

  test("stopping a database warns about dependent apps and does not offer force after a policy refusal", async (t) => {
    const kill = t.mock.fn(async () => {
      throw { response: { status: 422, data: { message: "Protected process" } } };
    });
    globalThis.__dashboardApi.killProcess = kill;
    show(createElement(ui.ProcessTable, { data: [database], canManage: true }));
    fireEvent.click(screen.getByRole("button", { name: "Stop this process" }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Stop postgres?" }));
    assert.ok(dialog.getByText(/PostgreSQL database server.*every application using it breaks/));
    assert.ok(dialog.getByText(/process 123 \(postgres\)/));
    assert.equal(kill.mock.callCount(), 0);
    await act(async () => confirmAfterOpening(t, dialog.getByRole("button", { name: "Stop" })));
    assert.deepEqual(kill.mock.calls.map((call) => call.arguments), [[123, "TERM"]]);
    assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "Protected process" }]);
    assert.equal(screen.queryByRole("alertdialog"), null);
    assert.equal(screen.queryByRole("button", { name: "Force stop" }), null);
  });
});

describe("needs attention", () => {
  test("stopped services come first and sites with the same issue share one row", async () => {
    const findings = attentionFindings([
      { id: 2, name: "shop", status: "active", url: "http://shop.test" },
      { id: 3, name: "blog", status: "active", url: "http://blog.test" },
    ]);
    const health = { total: 4, down: [{ label: "Nginx" }] };
    show(await ui.AttentionPanel({ findings, health, canViewServices: true }));
    assert.ok(screen.getByRole("heading", { name: "2 things need your attention" }));
    const rows = screen.getAllByRole("listitem");
    assert.equal(rows.length, 2);
    assert.ok(within(rows[0]).getByText("1 of 4 services is not running"));
    assert.equal(within(rows[0]).getByRole("link", { name: "Open Services" }).getAttribute("href"), "/services");
    assert.ok(within(rows[1]).getByText("2 applications have no SSL certificate"));
    assert.ok(within(rows[1]).getByText("shop, blog"));
    assert.equal(within(rows[1]).getByRole("link", { name: "View applications" }).getAttribute("href"), "/applications");
  });

  test("individual alerts only link to screens the reader can open", async () => {
    const site = { id: 7, name: "blog", status: "active", url: "http://blog.test" };
    const health = { total: 2, down: [{ label: "Redis" }] };
    const view = show(await ui.AttentionPanel({ findings: attentionFindings([site], []), health }));
    assert.ok(screen.getByText("blog has no SSL certificate"));
    assert.ok(screen.getByText("1 of 2 services is not running"));
    assert.equal(screen.queryByRole("link"), null);
    const permissions = [{ level: "application", name: "app_domain", permissions: { view: true } }];
    view.rerender(await ui.AttentionPanel({ findings: attentionFindings([site], permissions) }));
    assert.equal(screen.getByRole("link", { name: "View domains" }).getAttribute("href"), "/applications/7/domains");
    assert.equal(screen.queryByRole("link", { name: "Set up SSL" }), null);
    const managers = [{ level: "application", name: "app_domain", permissions: { view: true, manage: true } }];
    view.rerender(await ui.AttentionPanel({ findings: attentionFindings([site], managers) }));
    assert.equal(screen.getByRole("link", { name: "Set up SSL" }).getAttribute("href"), "/applications/7/domains");
  });

  test("failed application reads show an error instead of a clean verdict", async () => {
    const view = show(await ui.AttentionPanel({ applicationsKnown: false }));
    assert.ok(screen.getByRole("region", { name: "Needs attention" }));
    assert.ok(screen.getByText(dashboard.loadFailed));
    view.rerender(await ui.AttentionPanel({ applicationsKnown: true, findings: [] }));
    assert.equal(view.container.textContent, "");
  });
});

test("usage warnings wait for a CPU sample and distinguish disabled swap from missing disk readings", () => {
  const metrics = { cpu: { percent: 94 }, memory: { percent: 80 }, swap: { total: 0 }, disk: {} };
  const view = show(createElement(ui.StatCards, { metrics, ratesReady: false }));
  assert.ok(screen.getByText("Measuring…"));
  assert.ok(screen.getByText("Watch"));
  assert.ok(screen.getByText("Off"));
  assert.ok(screen.getByText("Not configured"));
  assert.ok(screen.getByText("Not reported"));
  assert.equal(screen.queryByText("High"), null);
  view.rerender(createElement(ui.StatCards, { metrics, ratesReady: true }));
  assert.ok(screen.getByText("High"));
  assert.equal(screen.queryByText("Measuring…"), null);
});

test("container badges distinguish a failed helper from a failed main service", () => {
  function status(container_status, health_warnings) {
    const application = applicationSchema.parse({
      id: 7, name: "shop", status: "active", serving_profile: "docker", site_type: "docker",
      container_status, health_warnings,
    });
    return createElement(Fragment, null,
      createElement(ui.ApplicationStatusBadge, { application }),
      createElement(ui.ApplicationStatusNotes, { application }),
    );
  }
  const helper = { service: "worker", state: "unhealthy" };
  const view = show(status("running", [helper]));
  assert.ok(screen.getByText("Running with warnings"));
  assert.ok(screen.getByText("Needs attention: worker (unhealthy)"));
  view.rerender(status("exited", [{ service: "web", state: "exited" }, helper]));
  assert.ok(screen.getByText("Failed"));
  assert.ok(screen.getByText("Not working: web (stopped) · Also: worker (unhealthy)"));
  view.rerender(status("running", [{ service: "missing-state" }]));
  assert.ok(screen.getByText("Running"));
  assert.equal(screen.queryByText(/Needs attention:/), null);
});

// ServerInfoCard includes an async child, so render both on the server before querying the HTML.
async function serverInfo(props) {
  const { prelude } = await prerender(createElement(ui.ServerInfoCard, props));
  const container = document.createElement("div");
  container.innerHTML = await new Response(prelude).text();
  return within(container);
}

test("server software shows installed engine versions, never the database client probe", async () => {
  const facts = { runtimes: { mysql: "client-only", nginx: "1.26" } };
  const info = await serverInfo({
    facts,
    engines: [
      { engine: "mariadb", installed: true, running: false, version: "10.11.14-MariaDB-0ubuntu0.24.04.1" },
      { engine: "postgresql", installed: false, version: "16.5" },
    ],
  });
  assert.ok(info.getByText("Nginx"));
  assert.ok(info.getByText("MariaDB"));
  assert.ok(info.getByText("10.11.14"));
  assert.equal(info.queryByText("PostgreSQL"), null);
  assert.equal(info.queryByText("client-only"), null);
  const unavailable = await serverInfo({ facts, enginesFailed: true });
  assert.ok(unavailable.getByText(dashboard.info.enginesUnknown));
  assert.equal(unavailable.queryByText("client-only"), null);
});

test("extra software fills the row and only readers with Services access get a link to the rest", async () => {
  const runtimes = { nginx: "1", php: "8", node: "22", redis: "7", python: "3" };
  const full = await serverInfo({ facts: { runtimes } });
  assert.ok(full.getByText("python"));
  assert.equal(full.queryByText(/more$/), null);
  const facts = { runtimes: { ...runtimes, ruby: "3" } };
  const viewer = await serverInfo({ facts, canViewServices: false });
  assert.ok(viewer.getByText("+2 more"));
  assert.equal(viewer.queryByRole("link"), null);
  const manager = await serverInfo({ facts, canViewServices: true });
  assert.equal(manager.getByRole("link", { name: "+2 more" }).getAttribute("href"), "/services");
});
