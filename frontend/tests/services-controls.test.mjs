import { afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { locales } from "../i18n/routing.js";
import { serviceSchema } from "../lib/schemas/service.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const { CircleAlert, CircleCheck, CircleHelp, CircleMinus, Loader2 } = await import("lucide-react");
const translations = Object.fromEntries(locales.map((locale) => [
  locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")),
]));
const messages = translations.en;
const en = messages.services;
let services;

before(async () => {
  services = await loadComponent("tests/support/services-harness.jsx", {
    "@/lib/api/client": "tests/support/services-client-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
  Object.assign(services.SCHEDULED_TIMING, { firstCheckMs: 1, everyMs: 1, giveUpMs: 2000 });
});

beforeEach(() => {
  globalThis.__servicesApi = {};
  globalThis.__toasts = [];
  globalThis.__toastDescriptions = [];
});
afterEach(cleanup);

const nginx = serviceSchema.parse({
  key: "nginx", label: "Nginx", unit: "nginx.service", status: "active", enabled: true,
  actions: ["start", "reload", "restart", "stop", "enable", "disable"],
});

function show(Component, props) {
  const view = (values) => createElement(services.ServicesHarness, { messages }, createElement(Component, values));
  const { rerender } = render(view(props));
  return (values) => rerender(view(values));
}

function table(data, canManage = false) {
  show(services.ServicesTable, { data, canManage, busy: {}, setRowBusy() {} });
  return screen.getByRole("table");
}

const button = (name) => screen.getByRole("button", { name });
function openMenu() {
  fireEvent.keyDown(button("More actions for Nginx"), { key: "Enter" });
  return within(screen.getByRole("menu"));
}

describe("Service status", () => {
  function checkIcon(badge, icon) {
    const reference = render(createElement(icon));
    assert.equal(badge.querySelector("svg").innerHTML, reference.container.querySelector("svg").innerHTML);
    reference.unmount();
  }

  test("running, stopped and failed services use distinct status badges and icons", () => {
    const update = show(services.ServiceStatusBadge, { status: "active" });
    for (const [status, variant, icon] of [
      ["active", "success", CircleCheck], ["inactive", "muted", CircleMinus], ["failed", "destructive", CircleAlert],
    ]) {
      update({ status });
      const badge = screen.getByText(en.status[status]);
      const reference = render(createElement(services.Badge, { variant }, "Reference"));
      assert.equal(badge.className, reference.container.firstChild.className);
      assert.equal(badge.dataset.variant, variant);
      checkIcon(badge, icon);
      reference.unmount();
    }
  });

  test("pending service actions take priority over the last reported status", () => {
    const update = show(services.ServiceStatusBadge, { status: "active" });
    for (const [busyAction, label] of Object.entries(en.busy)) {
      update({ status: "active", state: "installing", busyAction });
      const badge = screen.getByText(label);
      assert.equal(badge.dataset.variant, "muted");
      checkIcon(badge, Loader2);
      assert.ok(badge.querySelector("svg").classList.contains("animate-spin"));
    }
    update({ status: "active", busyAction: "not-an-action" });
    assert.equal(screen.getByText(en.status.active).dataset.variant, "success");
  });

  test("install progress replaces stale status and unknown states appear as plain text", () => {
    const update = show(services.ServiceStatusBadge, { status: "inactive", state: "installing" });
    const installing = screen.getByText(en.state.installing);
    assert.equal(installing.dataset.variant, "muted");
    checkIcon(installing, Loader2);
    assert.ok(!screen.queryByText(en.status.inactive));
    update({ status: "failed", state: "install_failed" });
    assert.equal(screen.getByText(en.status.failed).dataset.variant, "destructive");
    update({ status: "activating" });
    const unknown = screen.getByText("activating");
    assert.equal(unknown.dataset.variant, "muted");
    checkIcon(unknown, CircleHelp);
    update({ status: "<script>unsafe</script>" });
    assert.ok(screen.getByText("<script>unsafe</script>"));
    assert.ok(!document.querySelector("script"));
  });
});

describe("Installed services table", () => {
  test("six ordered columns share the table width and leave room for translated statuses", () => {
    const grid = table([nginx]);
    const headers = within(grid).getAllByRole("columnheader");
    assert.deepEqual(headers.map((header) => header.textContent), ["Service", "Status", "Memory", "CPU", "Start on boot", "Actions"]);
    const shares = headers.map((header) => Number(header.className.match(/w-\[(\d+)%\]/)[1]));
    assert.deepEqual(shares, [15, 22, 12, 10, 16, 25]);
    assert.ok(900 * shares[1] / 100 - 32 >= 160);
    assert.equal(shares.reduce((sum, value) => sum + value, 0), 100);
    assert.ok(grid.classList.contains("table-fixed"));
    assert.ok(grid.closest('[class*="tbody_tr:last-child"]'));
  });

  test("status and boot are centered while usage and actions align right", () => {
    const grid = table([nginx, { ...nginx, key: "panel", protected: true }]);
    const headers = within(grid).getAllByRole("columnheader");
    const [, normal, protectedRow] = within(grid).getAllByRole("row");
    const cells = within(normal).getAllByRole("cell");
    for (const index of [1, 4]) {
      assert.ok(headers[index].classList.contains("text-center"));
      assert.ok(cells[index].classList.contains("text-center"));
    }
    for (const index of [2, 3, 5]) {
      assert.ok(headers[index].classList.contains("text-right"));
      assert.ok(headers[index].firstChild.classList.contains("text-right"));
      assert.ok(cells[index].classList.contains("text-right"));
    }
    assert.ok(!cells[3].classList.contains("pr-8"));
    assert.ok(cells[4].querySelector(".w-6.shrink-0"));
    assert.ok(!within(protectedRow).getAllByRole("cell")[4].querySelector(".w-6.shrink-0"));
  });

  test("long service names, package details and the PHP retry link stay readable", async () => {
    const name = "VeryLongServiceNameWithoutBreaks".repeat(4);
    table([
      { ...nginx, label: name, unit: "php8.4-fpm" },
      { ...nginx, key: "redis", label: "Redis", unit: "redis-server", version: "7.0.15", package_version: "5:7.0.15-1ubuntu0.24.04.5" },
      { ...nginx, key: "postfix", label: "Postfix", unit: "postfix", version: null },
      { ...nginx, key: "php8.3-fpm", label: "PHP", state: "install_failed", install_reason: "package", install_message: "Package missing", retryable: true },
    ]);
    assert.match(screen.getByText(name).className, /font-medium whitespace-normal wrap-anywhere/);
    assert.match(screen.getByText("php8.4-fpm").className, /font-mono text-xs whitespace-normal wrap-anywhere/);
    const release = screen.getByText("· 7.0.15");
    assert.equal(release.parentElement.textContent, "redis-server · 7.0.15");
    assert.ok(release.classList.contains("whitespace-nowrap"));
    assert.equal(screen.getByText("postfix").textContent, "postfix");
    assert.ok(screen.getByText("Package missing"));
    assert.equal(screen.getByRole("link", { name: en.state.retryOnPhp }).getAttribute("href"), "/php");
    fireEvent.focus(release);
    assert.equal((await screen.findByRole("tooltip")).textContent, "Package 5:7.0.15-1ubuntu0.24.04.5");
  });

  test("unknown usage is distinct from zero and CPU is shown as a percentage", () => {
    table([
      { ...nginx, usage: null },
      { ...nginx, key: "redis", usage: { memory_human: "0 B", cpu_percent: 0 } },
      { ...nginx, key: "php", usage: { cpu_percent: 100 } },
    ]);
    const [, unknown, zero, full] = screen.getAllByRole("row");
    const readings = (row) => within(row).getAllByRole("cell").slice(2, 4).map((cell) => cell.textContent);
    assert.deepEqual(readings(unknown), ["—", "—"]);
    assert.deepEqual(readings(zero), ["0 B", "0.0%"]);
    assert.equal(readings(full)[1], "100.0%");
  });

  test("only a failed installed service gets the failure highlight", () => {
    table([nginx, { ...nginx, key: "redis", status: "failed" }, { ...nginx, key: "php", status: "failed", state: "install_failed" }]);
    const [, running, failed, failedInstall] = screen.getAllByRole("row");
    assert.match(running.className, /py-2/);
    assert.match(failed.className, /bg-destructive/);
    assert.doesNotMatch(failedInstall.className, /bg-destructive/);
  });
});

describe("Service actions", () => {
  test("viewers can test configuration and see errors but cannot change or stop a service", async (t) => {
    const result = Promise.withResolvers();
    const post = t.mock.method(services.api, "post", () => result.promise);
    table([{ ...nginx, testable: true }]);
    assert.ok(!screen.queryByRole("button", { name: "Restart Nginx" }));
    assert.ok(!screen.queryByRole("switch"));
    const menu = openMenu();
    assert.ok(!menu.queryByRole("menuitem", { name: "Stop" }));
    assert.ok(!menu.queryByRole("menuitem", { name: "Reload" }));
    fireEvent.click(menu.getByRole("menuitem", { name: en.configTest.action }));
    assert.ok(screen.getByRole("dialog", { name: "Testing Nginx configuration…" }));
    assert.deepEqual(post.mock.calls[0].arguments, ["/services/nginx/config-test"]);
    await act(async () => result.resolve({ data: { config_test: { ok: false, output: "Unknown directive on line 7" } } }));
    const dialog = screen.getByRole("dialog", { name: "Nginx configuration has a problem" });
    assert.ok(within(dialog).getByText("Unknown directive on line 7"));
    assert.ok(within(dialog).getByText(en.configTest.failBody));
  });

  test("dismissing a pending configuration check ignores its late result", async (t) => {
    const result = Promise.withResolvers();
    t.mock.method(services.api, "post", () => result.promise);
    show(services.ServiceActions, { service: { ...nginx, testable: true }, canManage: false });
    fireEvent.click(openMenu().getByRole("menuitem", { name: en.configTest.action }));
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    assert.ok(!screen.queryByRole("dialog"));
    await act(async () => result.resolve({ data: { config_test: { ok: true, output: "OK" } } }));
    assert.ok(!screen.queryByRole("dialog"));
  });

  test("restarting a running service requires confirmation and locks actions until it finishes", async (t) => {
    const result = Promise.withResolvers();
    const put = t.mock.method(services.api, "put", () => result.promise);
    show(services.ServiceActions, { service: nginx, canManage: true });
    fireEvent.click(button("Restart Nginx"));
    const dialog = within(screen.getByRole("alertdialog", { name: "Restart Nginx?" }));
    assert.ok(dialog.getByText(en.confirm.restart.description));
    assert.equal(put.mock.callCount(), 0);
    const now = Date.now();
    t.mock.method(Date, "now", () => now + 500);
    fireEvent.click(dialog.getByRole("button", { name: "Restart" }));
    assert.deepEqual(put.mock.calls.map((call) => call.arguments), [["/services/nginx", { action: "restart" }]]);
    assert.equal(button("Restart Nginx").getAttribute("aria-busy"), "true");
    assert.equal(button("Restart Nginx").disabled, true);
    assert.equal(button("More actions for Nginx").disabled, true);
    await act(async () => result.resolve({ status: 200 }));
    assert.equal(button("Restart Nginx").disabled, false);
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: "Nginx restarted" }]);
  });

  test("stopping a service is a menu action that can be cancelled", (t) => {
    const put = t.mock.method(services.api, "put");
    show(services.ServiceActions, { service: nginx, canManage: true });
    assert.ok(!screen.queryByRole("button", { name: /Stop/ }));
    fireEvent.click(openMenu().getByRole("menuitem", { name: "Stop" }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Stop Nginx?" }));
    fireEvent.click(dialog.getByRole("button", { name: en.confirm.cancel }));
    assert.ok(!screen.queryByRole("alertdialog"));
    assert.equal(put.mock.callCount(), 0);
  });

  test("a start request without a response offers retry without claiming the service stayed stopped", async (t) => {
    const put = t.mock.method(services.api, "put", async () => { throw new Error("No response"); });
    show(services.ServiceActions, { service: { ...nginx, status: "inactive" }, canManage: true });
    fireEvent.click(button("Start Nginx"));
    await waitFor(() => assert.deepEqual(globalThis.__toasts, [
      { kind: "error", message: en.error.noAnswer.replace("{name}", "Nginx") },
    ]));
    assert.equal(button("Start Nginx").disabled, false);
    render(globalThis.__toastDescriptions[0]);
    put.mock.mockImplementation(async () => ({ status: 200 }));
    fireEvent.click(button(en.retry));
    await waitFor(() => assert.deepEqual(globalThis.__toasts.at(-1), { kind: "success", message: "Nginx started" }));
    assert.equal(put.mock.callCount(), 2);
  });

  test("protected services stay on at boot and disabling a regular service asks first", (t) => {
    const put = t.mock.method(services.api, "put");
    const update = show(services.ServiceBootSwitch, { service: { ...nginx, protected: true }, canManage: true });
    assert.ok(screen.getByText(en.alwaysOn));
    assert.ok(!screen.queryByRole("switch"));
    update({ service: nginx, canManage: true });
    const toggle = screen.getByRole("switch", { name: en.columns.boot });
    assert.equal(toggle.getAttribute("aria-checked"), "true");
    fireEvent.click(toggle);
    const dialog = within(screen.getByRole("alertdialog", { name: "Stop Nginx starting on boot?" }));
    assert.ok(dialog.getByText(en.confirm.disable.description));
    fireEvent.click(dialog.getByRole("button", { name: en.confirm.cancel }));
    assert.equal(toggle.getAttribute("aria-checked"), "true");
    assert.equal(put.mock.callCount(), 0);
  });

  test("the summary separates stopped and failed services from running ones", () => {
    const props = { initialCheckedAt: "10:45", phpVersions: [], canManage: false };
    const update = show(services.ServicesPanel, { ...props, initialServices: [nginx] });
    assert.ok(screen.getByText("1 of 1 running"));
    assert.ok(screen.getByText("checked 10:45"));
    assert.ok(!screen.queryByText(en.tiles.checked));
    update({ ...props, initialServices: [
      nginx,
      { ...nginx, key: "redis", label: "Redis", status: "inactive" },
      { ...nginx, key: "mysql", label: "MySQL", status: "failed" },
    ] });
    assert.ok(screen.getByText("1 of 3"));
    assert.equal(screen.getAllByText("1 service").length, 2);
    assert.ok(screen.getByRole("heading", { name: en.sections.attention.title }));
    assert.ok(screen.getByText(en.attention.unitFailedNoLog));
    assert.ok(!screen.queryByText(en.attention.unitFailed));
    assert.equal(screen.getAllByRole("button", { name: messages.common.refresh }).length, 1);
  });
});

describe("Scheduled service actions", () => {
  function server(status, states) {
    let lists = 0;
    globalThis.__servicesApi = {
      put: async () => status === 202
        ? { status, data: { service: { key: "nginx", scheduled: "restart" } } }
        : { status, data: { service: { key: "redis", status: "active" } } },
      get: async () => {
        const next = states[Math.min(lists++, states.length - 1)];
        if (next instanceof Error) throw next;
        return { status: 200, data: { services: [{ key: "nginx", status: next }] } };
      },
    };
    return () => lists;
  }

  test("a scheduled restart waits until the unit is running again", async () => {
    const lists = server(202, [new Error("down"), "activating", "active"]);
    await services.runServiceAction("nginx", "restart");
    assert.equal(lists(), 3);
  });

  test("a scheduled restart that leaves the unit failed is not reported as done", async () => {
    server(202, ["failed"]);
    await assert.rejects(services.runServiceAction("nginx", "restart"), (error) => !error.response);
  });

  test("a synchronous restart does not poll the service list", async () => {
    const lists = server(200, ["active"]);
    await services.runServiceAction("redis", "restart");
    assert.equal(lists(), 0);
  });
});

test("the service schema accepts version and package details from both new and older servers", () => {
  const base = { key: "nginx", label: "Nginx", unit: "nginx.service", status: "running", enabled: true };
  const row = serviceSchema.parse({ ...base, version: "1.24.0", package_version: "1.24.0-2ubuntu7.5" });
  assert.equal(row.version, "1.24.0");
  assert.equal(row.package_version, "1.24.0-2ubuntu7.5");
  assert.equal(serviceSchema.parse({ ...base, version: null, package_version: null }).version, null);
  assert.equal(serviceSchema.parse(base).version, undefined);
});

test("the installed services heading includes stopped units", () => {
  assert.equal(en.sections.running.title, "Installed services");
});

test("unanswered requests and failed units without logs have separate explanations", () => {
  assert.ok(en.error.noAnswer && en.attention.unitFailedNoLog);
});

test("package version hints include the full version in every locale", () => {
  for (const locale of locales) assert.match(translations[locale].services.packageVersion, /\{version\}/, locale);
});

test("service counts and last checked times are translated in every locale", () => {
  for (const locale of locales) {
    const service = translations[locale].services;
    for (const key of ["running", "runningValue", "stopped", "attention", "count", "checked"]) {
      assert.ok(service.tiles?.[key], `${locale} tiles.${key}`);
    }
    assert.equal(service.checkedAt, undefined, locale);
    assert.match(service.summary.healthyLine, /\{active\}[\s\S]*\{total\}|\{total\}[\s\S]*\{active\}/, locale);
    assert.match(service.summary.checkedAt, /\{time\}/, locale);
  }
});
