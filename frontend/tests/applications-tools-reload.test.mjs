import assert from "node:assert/strict";
import { afterEach, before, beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { can } from "../lib/permissions/can.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement: h } = await import("react");
const { renderToString } = await import("react-dom/server");
const { act, render, screen, cleanup, fireEvent, waitFor } = await import("@testing-library/react");
const {
  RELOAD_PENDING_COOKIE,
  clearsReloadPending,
  isReloadFailed,
  parseReloadPending,
  readReloadPending,
  recordsForUser,
  reloadReference,
  serializeReloadPending,
  settleReloadPending,
  withReloadPending,
  withoutTokens,
  writeReloadPending,
} = await import("../lib/applications/reload-pending.js");

const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const m = messages.applications;
const p = m.reloadPending;
const REF = "3f2b8c1e-9a4d-4e57-8b0a-1c2d3e4f5a6b";
const PASSWORD = "Tr0ub4dor-and-3-horses";

const STUBS = {
  "@/lib/api/applications": "tests/support/reload-pending-api-stub.js",
  "@/lib/api/files": "tests/support/reload-pending-api-stub.js",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "next/navigation": "tests/support/next-navigation-stub.js",
  sonner: "tests/support/sonner-stub.js",
};

let H;
before(async () => {
  H = await loadComponent("tests/support/reload-pending-harness.jsx", STUBS);
});
beforeEach(() => {
  document.cookie = `${RELOAD_PENDING_COOKIE}=; path=/; max-age=0`;
  globalThis.__toasts = [];
  globalThis.__apiCalls = [];
  globalThis.__apiRespond = undefined;
});
afterEach(cleanup);

const reloadError = (data = {}) => ({
  isAxiosError: true,
  response: { status: 500, data: { code: "web_server_reload_failed", message: "Saved, not reloaded.", reference: REF, ...data } },
});

test("only a reload-specific HTTP 500 means saved but not live", () => {
  assert.equal(isReloadFailed(reloadError()), true);
  assert.equal(isReloadFailed({ response: { status: 503, data: { code: "web_server_reload_failed" } } }), false);
  assert.equal(isReloadFailed({ response: { status: 500, data: { code: "server_operation_failed" } } }), false);
  assert.equal(isReloadFailed({ response: { status: 500, data: { message: "Server Error" } } }), false);
  assert.equal(isReloadFailed({ response: { status: 504, data: {} } }), false);
  assert.equal(isReloadFailed({ response: { status: 422, data: { code: "web_server_reload_failed", errors: { web_root: ["x"] } } } }), false);
  assert.equal(isReloadFailed({ isAxiosError: true, code: "ECONNABORTED", config: { method: "put" } }), false);
  assert.equal(isReloadFailed(null), false);
});

test("reload references reject markup, excessive length and non-strings", () => {
  assert.equal(reloadReference(reloadError()), REF);
  assert.equal(reloadReference(reloadError({ reference: "<script>" })), "");
  assert.equal(reloadReference(reloadError({ reference: "x".repeat(65) })), "");
  assert.equal(reloadReference(reloadError({ reference: 42 })), "");
});

test("malformed, oversized or tampered cookies yield nothing unsafe", () => {
  assert.deepEqual(parseReloadPending(undefined), []);
  assert.deepEqual(parseReloadPending("not json"), []);
  assert.deepEqual(parseReloadPending('{"u":"1"}'), []);
  assert.deepEqual(parseReloadPending(`[${'{"u":"1","a":"2","r":"","t":"a"},'.repeat(200)}{}]`), []);
  const kept = parseReloadPending(
    JSON.stringify([
      { u: "1", a: "2", r: REF, t: "abc", password: "hunter2", name: "Shop" },
      { u: "1", a: "../etc", r: "", t: "abd" },
      { u: "1", a: "3", r: "<b>", t: "abe" },
      { u: 1, a: "3", r: "", t: "abf" },
      { u: "1", a: "4", r: "", t: "ABC!" },
    ]),
  );
  assert.deepEqual(kept, [{ u: "1", a: "2", r: REF, t: "abc" }]);
  const many = Array.from({ length: 40 }, (_, i) => ({ u: "1", a: String(i), r: "", t: `t${i}` }));
  assert.equal(parseReloadPending(JSON.stringify(many)).length, 20);
});

test("records are per user and per application; the newest replaces the older", () => {
  let records = withReloadPending([], { userId: 7, appId: 12, reference: REF, token: "one" });
  records = withReloadPending(records, { userId: 8, appId: 12, reference: "", token: "two" });
  records = withReloadPending(records, { userId: 7, appId: 12, reference: "", token: "three" });
  assert.deepEqual(recordsForUser(records, 7), [{ u: "7", a: "12", r: "", t: "three" }]);
  assert.deepEqual(recordsForUser(records, 8), [{ u: "8", a: "12", r: "", t: "two" }]);
  assert.deepEqual(recordsForUser(records, null), []);
  assert.equal(withReloadPending(records, { userId: "7 ", appId: 1, token: "x" }), records);
});

test("the serialized cookie carries only IDs, reference and token", () => {
  const raw = serializeReloadPending([{ u: "7", a: "12", r: REF, t: "abc", password: "hunter2", username: "admin" }]);
  assert.equal(raw, JSON.stringify([{ u: "7", a: "12", r: REF, t: "abc" }]));
  writeReloadPending(parseReloadPending(raw));
  assert.doesNotMatch(document.cookie, /hunter2|admin/);
  assert.deepEqual(readReloadPending(), [{ u: "7", a: "12", r: REF, t: "abc" }]);
  writeReloadPending([]);
  assert.deepEqual(readReloadPending(), []);
  assert.deepEqual(withoutTokens([{ t: "a" }, { t: "b" }], new Set(["a"])), [{ t: "b" }]);
});

test("only a web server restart or reload clears a pending record", () => {
  for (const key of ["nginx", "apache", "openlitespeed"]) {
    for (const action of ["restart", "reload"]) assert.equal(clearsReloadPending(key, action), true, `${key} ${action}`);
    // Starting an already running unit doesn't reload its configuration.
    for (const action of ["start", "stop", "enable", "disable"]) assert.equal(clearsReloadPending(key, action), false, `${key} ${action}`);
  }
  for (const key of ["php8.4-fpm", "redis", "mysql", "apache2", "lshttpd"]) assert.equal(clearsReloadPending(key, "restart"), false, key);
});

test("a successful start keeps the warning", async () => {
  writeReloadPending([{ u: "7", a: "12", r: "", t: "old" }]);
  await settleReloadPending("nginx", "start", async () => ({ status: 200, data: {} }));
  assert.deepEqual(readReloadPending().map((record) => record.t), ["old"]);
});

function seed(...records) {
  writeReloadPending(records.map(([u, a, t]) => ({ u, a, r: "", t })));
}

test("a confirmed reload clears what was pending before it, nothing newer", async () => {
  seed(["7", "12", "old"], ["8", "13", "other"]);
  await settleReloadPending("nginx", "reload", async () => {
    // A later save can trigger its own failed reload while the first is still in flight.
    writeReloadPending(withReloadPending(readReloadPending(), { userId: 7, appId: 14, token: "newer" }));
    return { status: 200, data: {} };
  });
  assert.deepEqual(readReloadPending().map((record) => record.t), ["newer"]);
});

test("a failed, unanswered, non-2xx or irrelevant action clears nothing", async () => {
  seed(["7", "12", "old"]);
  await assert.rejects(settleReloadPending("nginx", "restart", async () => {
    throw { response: { status: 500, data: { code: "server_operation_failed" } } };
  }));
  await assert.rejects(settleReloadPending("nginx", "reload", async () => {
    throw { isAxiosError: true, code: "ERR_NETWORK", config: { method: "put" } };
  }));
  await settleReloadPending("nginx", "reload", async () => ({ status: 304 }));
  await settleReloadPending("nginx", "reload", async () => undefined);
  await settleReloadPending("nginx", "stop", async () => ({ status: 200 }));
  await settleReloadPending("php8.4-fpm", "restart", async () => ({ status: 200 }));
  await settleReloadPending("redis", "restart", async () => ({ status: 200 }));
  assert.deepEqual(readReloadPending().map((record) => record.t), ["old"]);
});

test("failed service requests and enabling a service leave pending records intact", async () => {
  const { runServiceAction } = await loadComponent("lib/api/services.js", {
    "@/lib/api/client": "tests/support/reload-pending-api-stub.js",
  });
  seed(["7", "12", "old"]);

  globalThis.__apiRespond = async () => {
    throw { response: { status: 422, data: { message: "Config test failed" } } };
  };
  await assert.rejects(runServiceAction("nginx", "reload"));
  assert.equal(readReloadPending().length, 1);

  globalThis.__apiRespond = async () => ({ status: 200, data: { service: {} } });
  await runServiceAction("nginx", "enable");
  assert.equal(readReloadPending().length, 1);

  await runServiceAction("apache", "restart");
  assert.deepEqual(readReloadPending(), []);
  assert.deepEqual(globalThis.__apiCalls.at(-1), { name: "put", payload: { url: "/services/apache", action: "restart" } });
});

test("service managers have view access but viewers cannot restart services", () => {
  const manager = [{ level: "server", name: "service", permissions: { view: false, manage: true } }];
  assert.equal(can(manager, "service", "view"), true, "manage implies view: no access-denied page");
  const viewer = [{ level: "server", name: "service", permissions: { view: true, manage: false } }];
  assert.equal(can(viewer, "service", "manage"), false, "view only gets the administrator text");
});

test("a full cookie stays under the browser's size limit and keeps the newest", () => {
  const big = (i) => ({ u: "u".repeat(60) + String(i).padStart(4, "0"), a: "a".repeat(64), r: "r".repeat(64), t: "t".repeat(32) });
  const records = Array.from({ length: 20 }, (_, i) => big(i));
  const value = serializeReloadPending(records);
  assert.ok(encodeURIComponent(value).length <= 3500, String(encodeURIComponent(value).length));
  const back = parseReloadPending(value);
  assert.ok(back.length > 0 && back.length < 20);
  assert.equal(back.at(-1).u, records.at(-1).u);
  const small = Array.from({ length: 20 }, (_, i) => ({ u: "7", a: String(i + 1), r: "3f2b8c1e-9a4d-4e57-8b0a-1c2d3e4f5a6b", t: `t${i}` }));
  assert.equal(parseReloadPending(serializeReloadPending(small)).length, 20);
});

const reloadFailed = () => Promise.reject(reloadError());
const otherFailure = () =>
  Promise.reject({
    isAxiosError: true,
    response: { status: 500, data: { code: "server_operation_failed", message: "It could not be changed.", reference: REF } },
  });

// The layout seeds the provider from the request cookie.
function serverInitial(userId = "7") {
  const pair = document.cookie.split("; ").find((part) => part.startsWith(`${RELOAD_PENDING_COOKIE}=`));
  const raw = pair ? decodeURIComponent(pair.slice(RELOAD_PENDING_COOKIE.length + 1)) : undefined;
  return recordsForUser(parseReloadPending(raw), userId);
}

const mount = (child, options = {}) => render(h(H.Harness, { messages, ...options }, child));
const toasts = (kind) => globalThis.__toasts.filter((toast) => toast.kind === kind).map((toast) => toast.message);
const button = (name) => screen.getByRole("button", { name });
const queryButton = (name) => screen.queryByRole("button", { name });

function assertCookieSafe(...secrets) {
  const records = readReloadPending();
  assert.equal(records.length, 1);
  assert.deepEqual(Object.keys(records[0]).sort(), ["a", "r", "t", "u"]);
  assert.equal(records[0].u, "7");
  assert.equal(records[0].a, "12");
  assert.equal(records[0].r, REF);
  for (const secret of secrets) assert.equal(decodeURIComponent(document.cookie).includes(secret), false, secret);
}

const catalog = [
  { value: "query_string", title: "Query string" },
  { value: "user_agent", title: "User agent" },
];
const modes = [
  { value: "detect", title: "Watch" },
  { value: "enforce", title: "Block" },
];
const wafApp = {
  waf_enabled: true,
  waf_mode: "enforce",
  waf_categories: ["query_string", "user_agent"],
  waf_exceptions: [],
  waf_custom_rules: [],
};
const firewall = (application = wafApp) =>
  h(H.FirewallSection, { appId: "12", application, categories: catalog, modes, canManage: true });

test("firewall: a reload failure becomes the saved state without claiming Blocking", async () => {
  mount(firewall());
  assert.ok(screen.getByText(m.firewall.statusBlocking));

  fireEvent.click(screen.getByRole("switch", { name: m.firewall.enable }));
  assert.ok(queryButton(messages.common.saveFooter.discard), "the edit is unsaved");

  globalThis.__apiRespond = reloadFailed;
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.deepEqual(toasts("warning"), [p.toast]));

  assert.deepEqual(toasts("success"), []);
  assert.deepEqual(toasts("error"), []);
  assert.equal(globalThis.__apiCalls[0].payload.enabled, false);
  assert.equal(queryButton(messages.common.saveFooter.discard), null);
  assert.ok(screen.getByText(p.badge));
  assert.ok(screen.getByText(p.hint));
  assert.equal(screen.queryByText(m.firewall.statusBlocking), null);
  assert.equal(screen.queryByText(m.firewall.statusOff), null);
  assertCookieSafe("query_string", "enforce");
});

test("firewall: the warning survives a remount and a server render", async () => {
  writeReloadPending(withReloadPending([], { userId: 7, appId: 12, reference: REF, token: "abc" }));
  const saved = { ...wafApp };
  const html = renderToString(h(H.Harness, { messages, initial: serverInitial() }, firewall(saved)));
  assert.ok(html.includes(p.badge));
  assert.equal(html.includes(m.firewall.statusBlocking), false);

  mount(firewall(saved), { initial: serverInitial() });
  assert.ok(screen.getByText(p.badge));
  cleanup();
  mount(firewall(saved), { userId: "8", initial: serverInitial("8") });
  assert.ok(screen.getByText(m.firewall.statusBlocking));
});

test("firewall: all submitted categories become the baseline, not an unsaved empty list", async () => {
  mount(firewall({ ...wafApp, waf_enabled: false, waf_categories: [] }));
  fireEvent.click(screen.getByRole("switch", { name: m.firewall.enable }));
  globalThis.__apiRespond = reloadFailed;
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.deepEqual(toasts("warning"), [p.toast]));
  assert.deepEqual(globalThis.__apiCalls[0].payload.categories, ["query_string", "user_agent"]);
  assert.equal(queryButton(messages.common.saveFooter.discard), null);
});

test("firewall: any other failure is still an ordinary failed save", async () => {
  mount(firewall());
  fireEvent.click(screen.getByRole("switch", { name: m.firewall.enable }));
  globalThis.__apiRespond = otherFailure;
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.equal(toasts("error").length, 1));
  assert.match(toasts("error")[0], /It could not be changed\./);
  assert.deepEqual(toasts("warning"), []);
  assert.ok(queryButton(messages.common.saveFooter.discard), "still unsaved");
  assert.ok(screen.getByText(m.firewall.statusBlocking));
  assert.deepEqual(readReloadPending(), []);
});

const policies = {
  allow_all: { title: "Allow all", description: "Nothing blocked.", blocked_bots: [] },
  block_training: { title: "Block training", description: "Training crawlers.", blocked_bots: ["GPTBot", "CCBot"] },
};
const bots = () =>
  h(H.BotBlockerSection, { appId: "12", policies, currentPolicy: "allow_all", currentBlocked: [], currentAllowed: [], canManage: true });

test("bot blocker: the saved policy is marked waiting, not Active now", async () => {
  mount(bots());
  assert.ok(screen.getByText(m.botBlocker.activeNow));
  await act(async () => fireEvent.click(document.getElementById("ai-bot-block_training")));
  globalThis.__apiRespond = reloadFailed;
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.deepEqual(toasts("warning"), [p.toast]));

  assert.deepEqual(toasts("success"), []);
  assert.deepEqual(toasts("error"), []);
  assert.equal(globalThis.__apiCalls[0].payload.policy, "block_training");
  assert.equal(screen.queryByText(m.botBlocker.activeNow), null);
  assert.ok(screen.getByText(p.badge));
  assert.equal(queryButton(messages.common.saveFooter.discard), null);
  assertCookieSafe("block_training", "GPTBot");
});

const securityApp = { basic_auth_enabled: false, basic_auth_username: "", basic_auth_supported: true, url: "https://shop.test" };
const security = (application = securityApp) =>
  h(H.SecuritySection, { appId: "12", application, domain: "shop.test", canManage: true });

test("viewers see the saved protection status without an enable switch", () => {
  mount(h(H.SecuritySection, { appId: "12", application: securityApp, domain: "shop.test", canManage: false }));
  assert.ok(screen.getByText(m.security.statusNotProtected));
  assert.equal(screen.queryByRole("switch", { name: m.security.enable }), null);
  assert.equal(queryButton(messages.common.saveFooter.save), null);
});

test("enabling protection on an HTTP site links to SSL without changing the saved badge", () => {
  mount(security({ ...securityApp, url: "http://shop.test" }));
  assert.equal(screen.queryByRole("link"), null);
  fireEvent.click(screen.getByRole("switch", { name: m.security.enable }));
  assert.equal(screen.getByRole("link", { name: "Add a certificate" }).getAttribute("href"), "/applications/12/domains?tab=ssl");
  assert.ok(screen.getByText(m.security.statusNotProtected));
  assert.equal(screen.queryByText(m.security.statusProtected), null);
});

test("password protection: credentials stay in memory only and nothing says Protected", async () => {
  mount(security());
  fireEvent.click(screen.getByRole("switch", { name: m.security.enable }));
  fireEvent.change(screen.getByPlaceholderText(m.security.usernamePlaceholder), { target: { value: "guard" } });
  fireEvent.change(screen.getByPlaceholderText(m.security.passwordPlaceholder), { target: { value: PASSWORD } });

  globalThis.__apiRespond = reloadFailed;
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.deepEqual(toasts("warning"), [p.toast]));

  assert.deepEqual(toasts("success"), []);
  assert.deepEqual(toasts("error"), []);
  assert.equal(globalThis.__apiCalls[0].payload.password, PASSWORD);
  assert.equal(screen.getByPlaceholderText(m.security.passwordPlaceholder).value, "");
  assert.ok(screen.getByText(m.security.savedCredentials));
  assert.equal(screen.queryByText(m.security.statusProtected), null);
  assert.ok(screen.getByText(p.badge));
  assert.equal(queryButton(messages.common.saveFooter.discard), null);
  assertCookieSafe(PASSWORD, "guard");
});

test("password protection: switching off over a failed reload is not shown as Not protected", async () => {
  mount(security({ ...securityApp, basic_auth_enabled: true, basic_auth_username: "guard" }));
  assert.ok(screen.getByText(m.security.statusProtected));
  fireEvent.click(screen.getByRole("switch", { name: m.security.enable }));
  globalThis.__apiRespond = reloadFailed;
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.deepEqual(toasts("warning"), [p.toast]));
  assert.deepEqual(globalThis.__apiCalls[0].payload, { enabled: false });
  assert.equal(screen.queryByText(m.security.statusNotProtected), null);
  assert.equal(screen.queryByText(m.security.statusProtected), null);
  assert.ok(screen.getByText(p.badge));
});

test("password protection: a validation error keeps its field message", async () => {
  mount(security());
  fireEvent.click(screen.getByRole("switch", { name: m.security.enable }));
  fireEvent.change(screen.getByPlaceholderText(m.security.usernamePlaceholder), { target: { value: "guard" } });
  fireEvent.change(screen.getByPlaceholderText(m.security.passwordPlaceholder), { target: { value: PASSWORD } });
  globalThis.__apiRespond = (_name, payload) =>
    Promise.reject({
      config: { data: JSON.stringify(payload) },
      response: { status: 422, data: { message: "Invalid.", errors: { username: ["That name is taken."] } } },
    });
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.ok(screen.getByText("That name is taken.")));
  assert.deepEqual(toasts("warning"), []);
  assert.deepEqual(readReloadPending(), []);
  assert.ok(screen.getByText(m.security.statusNotProtected));
});

const webApp = { id: 12, web_root: "", path: "/home/owner/apps/shop" };

test("web root: the dialog stays open with the warning, reference and Services link", async () => {
  const closes = [];
  mount(h(H.WebRootDialog, { application: webApp, open: true, onOpenChange: (next) => closes.push(next) }));
  fireEvent.change(screen.getByPlaceholderText("/public"), { target: { value: "public" } });
  globalThis.__apiRespond = reloadFailed;
  await act(async () => fireEvent.click(button(m.webRoot.submit)));
  await waitFor(() => assert.ok(screen.getByText(p.title)));

  assert.deepEqual(closes, []);
  assert.deepEqual(toasts("success"), []);
  assert.deepEqual(toasts("error"), []);
  assert.equal(screen.getByPlaceholderText("/public").value, "public");
  assert.ok(screen.getByText(REF));
  assert.ok(button(p.copyReference));
  assert.equal(screen.getByRole("link", { name: p.openServices }).getAttribute("href"), "/services");
  assert.equal(queryButton(m.webRoot.cancel), null);
  assert.ok(screen.getAllByRole("button", { name: m.webRoot.close }).length >= 2);
  assertCookieSafe("public");

  cleanup();
  mount(h(H.WebRootDialog, { application: { ...webApp, web_root: "public" }, open: true }), { initial: serverInitial() });
  assert.ok(screen.getByText(p.title));
});

test("notice: without service rights it asks for an administrator instead of linking", () => {
  writeReloadPending(withReloadPending([], { userId: 7, appId: 12, reference: "", token: "abc" }));
  mount(h(H.ReloadPendingNotice, { appId: "12" }), { canManageServices: false, initial: serverInitial() });
  assert.ok(screen.getByRole("status").textContent.includes(p.askAdmin));
  assert.equal(screen.queryByRole("link"), null);
  assert.equal(queryButton(p.copyReference), null);
});

test("notice: only that application's warning shows", () => {
  writeReloadPending(withReloadPending([], { userId: 7, appId: 13, reference: REF, token: "abc" }));
  mount(h(H.ReloadPendingNotice, { appId: "12" }), { initial: serverInitial() });
  assert.equal(screen.queryByText(p.title), null);
});

test("notice: a confirmed reload clears it; a failed one does not", async () => {
  writeReloadPending(withReloadPending([], { userId: 7, appId: 12, reference: REF, token: "abc" }));
  mount(h(H.ReloadPendingNotice, { appId: "12" }), { initial: serverInitial() });
  assert.ok(screen.getByText(p.title));

  await act(async () => {
    await settleReloadPending("nginx", "reload", () => Promise.reject({ response: { status: 500, data: {} } })).catch(() => {});
  });
  assert.ok(screen.getByText(p.title));

  await act(async () => {
    await settleReloadPending("nginx", "reload", async () => ({ status: 200, data: {} }));
  });
  assert.equal(screen.queryByText(p.title), null);
});

test("notice: a change made in another tab shows on focus", async () => {
  mount(h(H.ReloadPendingNotice, { appId: "12" }));
  assert.equal(screen.queryByText(p.title), null);
  document.cookie = `${RELOAD_PENDING_COOKIE}=${encodeURIComponent(
    serializeReloadPending([{ u: "7", a: "12", r: REF, t: "abc" }]),
  )}; path=/`;
  await act(async () => window.dispatchEvent(new Event("focus")));
  assert.ok(screen.getByText(p.title));
});

// A later HTTP 200 does not confirm that a pending reload succeeded.
const pendingFor12 = () =>
  writeReloadPending(withReloadPending([], { userId: 7, appId: 12, reference: REF, token: "abc" }));

test("web root: a normal save while a warning waits says a reload is still needed", async () => {
  pendingFor12();
  const closes = [];
  mount(h(H.WebRootDialog, { application: webApp, open: true, onOpenChange: (next) => closes.push(next) }), {
    initial: serverInitial(),
  });
  fireEvent.change(screen.getByPlaceholderText("/public"), { target: { value: "public" } });
  await act(async () => fireEvent.click(button(m.webRoot.submit)));
  await waitFor(() => assert.deepEqual(toasts("warning"), [p.stillPendingToast]));
  assert.deepEqual(toasts("success"), []);
  assert.deepEqual(closes, [false]);
  assert.equal(readReloadPending().length, 1, "a 200 save never clears the warning");
});

test("web root: a normal save with nothing waiting is still a plain success", async () => {
  mount(h(H.WebRootDialog, { application: webApp, open: true, onOpenChange: () => {} }));
  fireEvent.change(screen.getByPlaceholderText("/public"), { target: { value: "public" } });
  await act(async () => fireEvent.click(button(m.webRoot.submit)));
  await waitFor(() => assert.deepEqual(toasts("success"), [m.webRoot.saved]));
  assert.deepEqual(toasts("warning"), []);
});

test("bot blocker: a normal save while a warning waits is not Active now", async () => {
  pendingFor12();
  mount(bots(), { initial: serverInitial() });
  assert.ok(screen.getByText(p.badge));
  await act(async () => fireEvent.click(document.getElementById("ai-bot-block_training")));
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.deepEqual(toasts("warning"), [p.stillPendingToast]));
  assert.deepEqual(toasts("success"), []);
  assert.equal(screen.queryByText(m.botBlocker.activeNow), null);
  assert.ok(screen.getByText(p.badge));
});

test("firewall: a normal save while a warning waits is not Blocking", async () => {
  pendingFor12();
  mount(firewall({ ...wafApp, waf_enabled: false }), { initial: serverInitial() });
  fireEvent.click(screen.getByRole("switch", { name: m.firewall.enable }));
  await act(async () => fireEvent.click(button(messages.common.saveFooter.save)));
  await waitFor(() => assert.deepEqual(toasts("warning"), [p.stillPendingToast]));
  assert.deepEqual(toasts("success"), []);
  assert.equal(screen.queryByText(m.firewall.statusBlocking), null);
  assert.ok(screen.getByText(p.badge));
});

test("notice: props from a refresh that started before the last write do not win", () => {
  const notice = h(H.ReloadPendingNotice, { appId: "12" });
  const { rerender } = mount(notice);
  act(() => pendingFor12());
  assert.ok(screen.getByText(p.title));
  // A refresh can read the cookie before the browser writes it.
  rerender(h(H.Harness, { messages, initial: [{ u: "7", a: "99", r: "", t: "old" }] }, notice));
  assert.ok(screen.getByText(p.title));

  // Stale props can also arrive after the cookie is cleared.
  const stale = serverInitial();
  act(() => writeReloadPending([]));
  rerender(h(H.Harness, { messages, initial: [...stale, { u: "7", a: "98", r: "", t: "old2" }] }, notice));
  assert.equal(screen.queryByText(p.title), null);
});

test("watch-mode claims are hidden while that application's reload is pending", async () => {
  pendingFor12();
  mount(h(H.HideWhileReloadPending, { appId: "12" }, h("p", null, "Current watch-mode summary")), { initial: serverInitial() });
  assert.equal(screen.queryByText("Current watch-mode summary"), null);
  await act(async () => writeReloadPending([]));
  assert.ok(screen.getByText("Current watch-mode summary"));
});

test("another application's pending reload does not hide the current summary", () => {
  pendingFor12();
  mount(h(H.HideWhileReloadPending, { appId: "99" }, h("p", null, "Unaffected summary")), { initial: serverInitial() });
  assert.ok(screen.getByText("Unaffected summary"));
});
