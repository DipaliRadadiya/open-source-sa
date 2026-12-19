import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { groupErrorLogs } from "../lib/admin/group-error-logs.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
let h;

before(async () => {
  h = await loadComponent("tests/support/logs-harness.jsx", {
    "@/lib/api/client": "tests/support/logs-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
  // The virtual list needs a nonzero viewport; jsdom has no layout engine.
  const { get } = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  mock.getter(HTMLElement.prototype, "offsetHeight", function () {
    return this.getAttribute("role") === "log" ? 320 : get.call(this);
  });
});

beforeEach(() => {
  h.api.get = mock.fn();
  h.api.delete = mock.fn();
  globalThis.__toasts = [];
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  delete globalThis.__toasts;
});
after(() => mock.restoreAll());

const audit = {
  key: "auth", label: "Authentication", group: "security", readable: true,
  clearable: true, clear_sensitive: true, size: 320,
};
const access = { key: "access", label: "Access log", kind: "file", exists: true };
const requestLine = (status) => `203.0.113.5 - - [12/Apr/2026:10:00:00 +0000] "GET /${status} HTTP/1.1" ${status} 512`;

function renderPanel(Component, props) {
  return render(createElement(h.LogsHarness, { messages }, createElement(Component, props)));
}

function renderSystem(props = {}) {
  return renderPanel(h.LogsPanel, {
    sources: [audit], selected: audit.key, initialLines: 200, followPreference: "off",
    initial: { log: { lines: ["info first entry", "error second entry"], cursor: 320 } },
    renderedAt: Date.UTC(2026, 3, 12, 10), ...props,
  });
}

function renderApplication(props = {}) {
  return renderPanel(h.ApplicationLogsPanel, {
    appId: 42, sources: [access], selected: access.key, initialLines: 200,
    initial: { log: { lines: [200, 404, 502].map(requestLine) } }, ...props,
  });
}

function button(name, scope = screen) {
  return scope.getByRole("button", { name });
}

function confirmClear(t, dialog) {
  // Advance past the dialog's guard against clicks that opened it.
  const later = Date.now() + 500;
  const clock = t.mock.method(Date, "now", () => later);
  try {
    fireEvent.click(button("Clear log", within(dialog)));
  } finally {
    clock.mock.restore();
  }
}

test("system log viewers can reorder and filter lines but cannot clear the file", () => {
  renderSystem();
  assert.equal(screen.queryByRole("button", { name: "Clear log" }), null);
  assert.ok(screen.getByRole("link", { name: "Download" }));
  assert.equal(screen.getByRole("textbox", { name: "Filter lines…" }).maxLength, 200);
  const log = screen.getByRole("log");
  assert.match(log.textContent, /first entry.*second entry/);
  fireEvent.click(button("Newest first"));
  assert.match(log.textContent, /second entry.*first entry/);
  fireEvent.click(button("Oldest first"));
  assert.match(log.textContent, /first entry.*second entry/);
  const filters = within(screen.getByRole("group", { name: "Filter by severity" }));
  fireEvent.click(button("Errors", filters));
  assert.equal(button("Errors", filters).getAttribute("aria-pressed"), "true");
  assert.match(log.textContent, /second entry/);
  assert.doesNotMatch(log.textContent, /first entry/);
});

test("application access logs filter by HTTP status and keep file actions read-only for viewers", () => {
  renderApplication();
  assert.equal(screen.queryByRole("button", { name: "Clear log" }), null);
  assert.match(screen.getByRole("link", { name: "Download" }).href, /applications\/42\/logs\/access\/download$/);
  const filters = within(screen.getByRole("group", { name: "Filter by HTTP status" }));
  const log = screen.getByRole("log");
  fireEvent.click(button("5xx", filters));
  assert.match(log.textContent, /GET \/502/);
  assert.doesNotMatch(log.textContent, /GET \/(200|404)/);
  assert.ok(screen.getByText(/1 of 3 loaded/));
  fireEvent.click(button("4xx + 5xx", filters));
  assert.match(log.textContent, /GET \/404.*GET \/502/);
  assert.doesNotMatch(log.textContent, /GET \/200/);
  fireEvent.click(button("Newest first"));
  assert.match(log.textContent, /GET \/502.*GET \/404/);
  fireEvent.click(button("All", filters));
  assert.match(log.textContent, /GET \/200/);
  assert.equal(h.api.get.mock.callCount(), 0);
});

test("a journal explains why download and clear are disabled even for a manager", async () => {
  const journal = { key: "journal", label: "System journal", group: "system", readable: true, downloadable: false, clearable: false };
  renderSystem({ sources: [journal], selected: journal.key, canManage: true });
  assert.equal(screen.queryByRole("link", { name: "Download" }), null);
  assert.equal(screen.queryByText(/the whole file/), null);
  for (const [name, reason] of [["Download", messages.logs.notDownloadable], ["Clear log", messages.logs.notClearable]]) {
    const action = button(name);
    assert.equal(action.disabled, true);
    const trigger = action.closest('[tabindex="0"]');
    fireEvent.focus(trigger);
    assert.equal((await screen.findByRole("tooltip")).textContent, reason);
    fireEvent.blur(trigger);
  }
});

test("clearing an audit log requires confirmation and Live resumes from the start", async (t) => {
  const clear = Promise.withResolvers();
  h.api.delete.mock.mockImplementation(() => clear.promise);
  h.api.get.mock.mockImplementation(async (path) => path === "/logs"
    ? { data: { logs: [{ ...audit, size: 0 }] } }
    : { data: { log: { lines: ["new sign-in"], cursor: 12 } } });
  renderSystem({ canManage: true });
  fireEvent.click(button("Clear log"));
  const dialog = screen.getByRole("alertdialog", { name: "Clear the Authentication log?" });
  assert.match(dialog.textContent, /sign-ins, blocks and bans/);
  assert.match(dialog.textContent, /Cannot be undone/);
  fireEvent.click(button("Cancel", within(dialog)));
  assert.equal(h.api.delete.mock.callCount(), 0);
  assert.match(screen.getByRole("log").textContent, /first entry/);

  fireEvent.click(button("Clear log"));
  const pending = screen.getByRole("alertdialog");
  confirmClear(t, pending);
  assert.deepEqual(h.api.delete.mock.calls[0].arguments, ["/logs/auth"]);
  assert.equal(button("Clear log", within(pending)).disabled, true);
  assert.equal(button("Cancel", within(pending)).disabled, true);
  fireEvent.keyDown(pending, { key: "Escape" });
  assert.ok(screen.getByRole("alertdialog"));
  await act(async () => clear.resolve({ data: {} }));
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.ok(screen.getByText("This log is empty"));
  fireEvent.click(screen.getByRole("switch", { name: "Live" }));
  fireEvent(document, new Event("visibilitychange"));
  await screen.findByText("new sign-in");
  const [path, { params }] = h.api.get.mock.calls.at(-1).arguments;
  assert.equal(path, "/logs/auth");
  assert.deepEqual(params, { after: 0 });
});

test("application log Reload updates file metadata and reads the selected log only once", async () => {
  h.api.get.mock.mockImplementation(async (path) => path.endsWith("/logs")
    ? { data: { logs: [{ ...access, size: 512 }] } }
    : { data: { log: { lines: ["fresh access entry"] } } });
  renderApplication();
  await act(async () => fireEvent.click(button("Reload")));
  assert.ok(screen.getByText("512 B"));
  assert.ok(screen.getByText("fresh access entry"));
  assert.deepEqual(h.api.get.mock.calls.map(({ arguments: [path] }) => path), [
    "/applications/42/logs/access", "/applications/42/logs",
  ]);
});

test("clearing an application log refreshes only metadata until Live reads again", async (t) => {
  h.api.delete.mock.mockImplementation(async () => ({ data: {} }));
  h.api.get.mock.mockImplementation(async (path) => path.endsWith("/logs")
    ? { data: { logs: [{ ...access, size: 0 }] } }
    : { data: { log: { lines: ["new request"] } } });
  renderApplication({ canManage: true });
  fireEvent.click(button("Clear log"));
  await act(async () => confirmClear(t, screen.getByRole("alertdialog")));
  assert.deepEqual(h.api.delete.mock.calls[0].arguments, ["/applications/42/logs/access"]);
  assert.ok(screen.getByText("0 B"));
  assert.deepEqual(h.api.get.mock.calls.map(({ arguments: [path] }) => path), ["/applications/42/logs"]);
  assert.ok(screen.getByText("This log is empty"));
  fireEvent.click(screen.getByRole("switch", { name: "Live" }));
  await act(async () => fireEvent(document, new Event("visibilitychange")));
  assert.ok(screen.getByText("new request"));
  assert.equal(h.api.get.mock.callCount(), 2);
});

test("a failed application log clear keeps the entries and lets the manager retry", async (t) => {
  h.api.delete.mock.mockImplementation(async () => {
    throw { response: { status: 500, data: { message: "The file is read-only." } } };
  });
  renderApplication({ canManage: true });
  fireEvent.click(button("Clear log"));
  const dialog = screen.getByRole("alertdialog", { name: "Clear the Access log?" });
  assert.equal(h.api.delete.mock.callCount(), 0);
  confirmClear(t, dialog);
  await waitFor(() => assert.equal(button("Clear log", within(dialog)).disabled, false));
  assert.deepEqual(h.api.delete.mock.calls[0].arguments, ["/applications/42/logs/access"]);
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "The file is read-only." }]);
  fireEvent.click(button("Cancel", within(dialog)));
  assert.match(screen.getByRole("log").textContent, /GET \/502/);
});

test("switching system logs shows a failed read once and Reload recovers in place", async () => {
  const other = { ...audit, key: "worker", label: "Worker output" };
  const read = Promise.withResolvers();
  h.api.get.mock.mockImplementationOnce(() => read.promise);
  h.api.get.mock.mockImplementation(async () => ({ data: { log: { lines: ["worker ready"] } } }));
  renderSystem({ sources: [audit, other] });
  fireEvent.click(button(/Worker output/));
  assert.ok(screen.getByText("Loading Worker output…"));
  assert.equal(new URL(window.location.href).searchParams.get("source"), "worker");
  await act(async () => read.reject({ response: { status: 500, data: { message: "Read failed on disk.", reference: "ref-1" } } }));
  assert.ok(screen.getByText("Read failed on disk. · ref-1"));
  assert.equal(screen.queryByText(messages.logs.readFailed.body), null);
  assert.deepEqual(globalThis.__toasts, []);
  assert.equal(button("Reload").disabled, false);
  fireEvent.click(button("Reload"));
  await screen.findByText("worker ready");
  assert.equal(screen.queryByText("Read failed on disk. · ref-1"), null);
  assert.deepEqual(h.api.get.mock.calls.map(({ arguments: [path] }) => path), ["/logs/worker", "/logs/worker"]);
});

test("application request filters omit blank fields and reset when switching sources", async () => {
  const secure = { ...access, key: "access_ssl", label: "HTTPS access" };
  const output = { key: "application", label: "Application output", kind: "journal", exists: true };
  h.api.get.mock.mockImplementation(async (path) => ({ data: { log: { lines: [`loaded ${path}`] } } }));
  renderApplication({ sources: [access, secure, output], canManage: true, followPrefs: { application: false } });
  assert.ok(screen.getByText(messages.applications.logs.proxyHint));
  fireEvent.click(button("Filters"));
  fireEvent.change(screen.getByRole("textbox", { name: "Status" }), { target: { value: "4XX" } });
  fireEvent.click(button("Apply"));
  await screen.findByText("loaded /applications/42/logs/access");
  assert.deepEqual(h.api.get.mock.calls[0].arguments[1].params, { lines: 200, status: "4xx" });
  assert.ok(button("Filters (1)"));

  fireEvent.mouseDown(screen.getByRole("tab", { name: "HTTPS access" }), { button: 0 });
  await screen.findByText("loaded /applications/42/logs/access_ssl");
  assert.deepEqual(h.api.get.mock.calls[1].arguments[1].params, { lines: 200 });
  fireEvent.click(button("Filters"));
  assert.ok(screen.getByRole("textbox", { name: "From line" }));
  assert.equal(screen.queryByRole("textbox", { name: "Status" }), null);
  fireEvent.click(button("Filters"));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Application output" }), { button: 0 });
  await screen.findByText("loaded /applications/42/logs/application");
  assert.equal(screen.queryByText(messages.applications.logs.proxyHint), null);
  assert.equal(screen.queryByRole("button", { name: "Filters" }), null);
  assert.equal(screen.queryByRole("button", { name: "Clear log" }), null);
  assert.equal(screen.queryByRole("link", { name: "Download" }), null);
});

test("a large recently written log explains why Live starts off and lets the reader opt in", () => {
  renderSystem({
    sources: [{ ...audit, size: 3 * 1024 * 1024, modified: "12-04-2026 09:59:00" }],
    followPreference: undefined,
  });
  assert.ok(screen.getByText(messages.logs.activeLegend));
  assert.ok(screen.getByText(/Live is off for logs over 2 MB/));
  const live = screen.getByRole("switch", { name: "Live" });
  assert.equal(live.getAttribute("aria-checked"), "false");
  fireEvent.click(live);
  assert.equal(live.getAttribute("aria-checked"), "true");
  assert.equal(screen.getByRole("log").getAttribute("aria-live"), "polite");
  assert.equal(screen.queryByText(/Live is off for logs over 2 MB/), null);
});

test("a failed application read keeps Reload available without enabling destructive actions", async () => {
  h.api.get.mock.mockImplementation(async (path) => path.endsWith("/logs")
    ? { data: { logs: [access] } }
    : { data: { log: { lines: ["access restored"] } } });
  renderApplication({ canManage: true, initial: { status: "failed", message: "Storage did not respond." } });
  assert.ok(screen.getByText("Storage did not respond."));
  assert.equal(button("Clear log").disabled, true);
  assert.equal(button("Reload").disabled, false);
  fireEvent.click(button("Reload"));
  await screen.findByText("access restored");
  assert.equal(button("Clear log").disabled, false);
  assert.equal(screen.queryByText("Storage did not respond."), null);
});

test("admin errors show readable names, support ID search and keep reference lookup separate", () => {
  const entry = { feature: "pm2", feature_label: "PM2", operation: "pm2_jlist_user", operation_label: "List PM2 processes", exit_code: 1 };
  const groups = groupErrorLogs([entry, { feature: "log", operation: "old_operation", exit_code: 2 }]);
  renderPanel(h.ErrorLogPanel, { groups, lines: 100 });
  assert.ok(screen.getByText("PM2 · List PM2 processes"));
  assert.ok(screen.getByText("log · old_operation"));
  fireEvent.change(screen.getByPlaceholderText(messages.errorLogs.searchPlaceholder), { target: { value: "pm2_jlist_user" } });
  assert.equal(screen.queryByText("log · old_operation"), null);
  fireEvent.click(button(/Server operation: List PM2 processes/));
  fireEvent.click(button("Raw response"));
  assert.deepEqual(JSON.parse(screen.getByText(/"operation": "pm2_jlist_user"/).textContent), entry);
  assert.equal(screen.queryByRole("textbox", { name: "Look up a reference" }), null);
  fireEvent.click(button("Find by reference"));
  const input = screen.getByRole("textbox", { name: "Look up a reference" });
  fireEvent.change(input, { target: { value: "bad reference" } });
  assert.equal(button("Look up").disabled, true);
  assert.ok(screen.getByText(messages.errorLogs.referenceInvalid));
  fireEvent.change(input, { target: { value: "7122f589-6ba2-47d0-bc00-72e1321f8652" } });
  assert.equal(button("Look up").disabled, false);
});

test("an application log the backend can't clear has no Clear button", () => {
  const output = { key: "container", label: "Container output", kind: "file", exists: true, clearable: false };
  renderApplication({ sources: [output], selected: output.key, canManage: true });
  assert.equal(screen.queryByRole("button", { name: "Clear log" }), null);
  cleanup();
  renderApplication({ sources: [{ ...access, clearable: true }], canManage: true });
  assert.ok(button("Clear log"));
});

test("an application log's last write is shown on the server's clock", () => {
  // 10:00 UTC is 15:30 in Kolkata, next to the toolbar's "server clock" note.
  renderApplication({ sources: [{ ...access, modified: "19-12-2026 10:00:00" }], timeZone: "Asia/Kolkata" });
  assert.match(document.body.textContent, /Dec\s19,\s2026,\s3:30\sPM/);
});
