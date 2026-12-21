import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { locales } from "../i18n/routing.js";
import { safeNext } from "../lib/auth/safe-next.js";
import {
  beginNavigation,
  currentNavigation,
  holdUntilPageChanges,
  pageChanged,
  subscribeNavigation,
} from "../lib/browser/navigation-pending.js";
import {
  OPEN_GROUP,
  SIDEBAR_GROUPS_COOKIE,
  groupNavItems,
  isServerNavBuilt,
  parseSidebarGroups,
} from "../lib/navigation.js";
import { outOfRangeHref } from "../lib/tables/out-of-range-href.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { IntlProvider } = await import("use-intl");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messagesFor = (locale) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
const messages = messagesFor("en");
let nav;
let AppLayout;

before(async () => {
  const stubs = {
    "next/navigation": "tests/support/navigation-stubs.js",
    "next/link": "tests/support/navigation-stubs.js",
    "lucide-react/dynamic": "tests/support/navigation-stubs.js",
    "@/hooks/use-server-identity": "tests/support/navigation-stubs.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  };
  nav = await loadComponent("tests/support/navigation-harness.jsx", stubs);
  const shell = "tests/support/shell-stubs.js";
  ({ default: AppLayout } = await loadComponent("app/(app)/layout.jsx", {
    ...stubs,
    "next/headers": shell,
    "@/lib/i18n/server-locale": "tests/support/ssr-stubs.js",
    "@/lib/auth/signed-out-path": "tests/support/ssr-stubs.js",
    "@/lib/api/retry": shell,
    "@/lib/server/get-reboot-required": shell,
    "@/hooks/use-branding": shell,
    "@/hooks/use-server-identity": shell,
    "@/components/sections/server-restart-overlay": shell,
    "@/components/applications/reload-pending-provider": shell,
    "@/components/sections/app-header": shell,
    "@/components/ui/sidebar": "tests/support/sidebar-stubs.js",
  }));
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
  document.cookie = "sidebar_state=; path=/; max-age=0";
});

test("a recorded path is re-checked, because anything on the origin can write it", () => {
  for (const evil of [
    "https://evil.example.com/",
    "//evil.example.com/x",
    "javascript:alert(1)",
    "/login?x=1",
    "/register",
    "",
    null,
  ]) {
    assert.equal(safeNext(evil), null, `must refuse ${JSON.stringify(evil)}`);
  }
  assert.equal(safeNext("/applications?search=moodle"), "/applications?search=moodle");
  window.sessionStorage.setItem(nav.LAST_PATH_KEY, "//evil.test");
  assert.equal(nav.takeRememberedPath(), null);
  assert.equal(window.sessionStorage.getItem(nav.LAST_PATH_KEY), null);
});

test("next= cannot be turned into an open redirect", () => {
  assert.equal(safeNext("/applications/40/backups"), "/applications/40/backups");
  assert.equal(safeNext("/php"), "/php");

  assert.equal(safeNext("https://evil.test"), null);
  assert.equal(safeNext("//evil.test"), null, "protocol-relative leaves the site");
  assert.equal(safeNext("http://evil.test/x"), null);
  assert.equal(safeNext("javascript:alert(1)"), null);
  assert.equal(safeNext("evil.test"), null);

  // A browser reads each of these as https://evil.test, although it starts with a single "/".
  for (const evil of ["/\\evil.test", "/\\/evil.test", "/\t/evil.test", "/\n/evil.test", "/\r\n/evil.test", "/\t\\evil.test"]) {
    assert.equal(new URL(evil, "https://panel.test").origin, "https://evil.test", JSON.stringify(evil));
    assert.equal(safeNext(evil), null, `must refuse ${JSON.stringify(evil)}`);
  }
  assert.equal(safeNext("\\\\evil.test"), null);
  for (const evil of ["/.//evil.test", "/x/..//evil.test", "/%2e//evil.test"]) {
    assert.equal(new URL(evil, "https://panel.test").pathname, "//evil.test", evil);
    assert.equal(safeNext(evil), null, `must refuse ${evil}`);
  }
  assert.equal(safeNext("/files?path=a%5Cb&q=%2F%2Fevil.test"), "/files?path=a%5Cb&q=%2F%2Fevil.test", "encoded characters stay in the path");
  assert.equal(safeNext("/applications/3/files?path=/ブログ"), "/applications/3/files?path=/ブログ");

  assert.equal(safeNext("/login"), null);
  assert.equal(safeNext("/register"), null);
  assert.equal(safeNext("/setup"), null);

  assert.equal(safeNext(null), null);
  assert.equal(safeNext(undefined), null);
  assert.equal(safeNext(42), null);
});

test("returning after sign-in restores the last path and filters only once", () => {
  window.history.replaceState(null, "", "/applications?search=store&page=2");
  render(createElement(nav.RememberPath));
  assert.equal(nav.takeRememberedPath(), "/applications?search=store&page=2");
  assert.equal(nav.takeRememberedPath(), null);
});

test("a wait is visible until its link lets go, and each wait has its own number", () => {
  assert.equal(currentNavigation(), null);
  const release = beginNavigation();
  const first = currentNavigation();
  assert.notEqual(first, null);
  release();
  release();
  assert.equal(currentNavigation(), null);

  const again = beginNavigation();
  assert.ok(currentNavigation() > first);
  again();
});

test("a link that unmounts mid-wait keeps the bar until the page changes", (t) => {
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (...args) => schedule(...args).unref());
  let calls = 0;
  const off = subscribeNavigation(() => calls++);
  holdUntilPageChanges(beginNavigation());
  assert.notEqual(currentNavigation(), null);
  pageChanged();
  assert.equal(currentNavigation(), null);
  assert.equal(calls, 2);
  off();
});

test("the restart confirmation names the service", () => {
  assert.equal(messages.services.confirm.restart.title, "Restart {name}?");
});

test("the restart notice can shrink beside the sidebar and wrap long translated actions on phones", async () => {
  const { RestartNotice } = await loadComponent("tests/support/operations-poll-shell.jsx", {
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "@/lib/api/client": "tests/support/operations-client-stub.js",
  });
  for (const locale of ["en", "de", "pt", "ru"]) {
    const dictionary = messagesFor(locale);
    const { message, waitForInstalls, action, options } = dictionary.rebootBanner;
    const view = render(createElement(RestartNotice, { locale, messages: dictionary }));
    const text = screen.getByText(message).parentElement;
    assert.ok(text.contains(screen.getByText(waitForInstalls)));
    assert.ok(text.classList.contains("min-w-0"));
    const row = text.parentElement;
    assert.ok(row.classList.contains("min-w-0"));
    assert.doesNotMatch(row.className, /(?:^|\s)(?:\w+:)?(?:flex-none|shrink-0)(?:\s|$)/);
    assert.ok(row.parentElement.classList.contains("flex-wrap"));
    const actions = screen.getByRole("button", { name: action }).parentElement;
    assert.ok(actions.contains(screen.getByRole("link", { name: options })));
    assert.ok(actions.classList.contains("flex-wrap"));
    view.unmount();
  }
});

test("goes to the end of the list, not back to page 1", () => {
  assert.equal(outOfRangeHref("page=3", 2), "?page=2");
  assert.equal(outOfRangeHref("page=9", 4), "?page=4");
});

test("page 1 is the bare URL, matching how the pager writes it", () => {
  assert.equal(outOfRangeHref("page=3", 1), "?");
  assert.equal(outOfRangeHref("", 1), "?");
});

test("filters survive; only the page moves", () => {
  assert.equal(outOfRangeHref("page=3&status=active", 2), "?status=active&page=2");
  assert.equal(outOfRangeHref("page=3&search=abc", 1), "?search=abc");
});

test("a missing or odd lastPage falls back to the start rather than guessing", () => {
  assert.equal(outOfRangeHref("page=3"), "?");
  assert.equal(outOfRangeHref("page=3", 0), "?");
});

test("only a page beyond the last page redirects, and failed reads stay put", () => {
  const visit = (page, last_page, failed) =>
    nav.redirectOutOfRange("/logs", { page, search: "error" }, { last_page }, failed);
  assert.throws(() => visit("3", 2), /Redirect: \/logs\?search=error&page=2$/);
  assert.throws(() => visit("99", 0), /Redirect: \/logs\?search=error$/);
  assert.doesNotThrow(() => visit("2", 2));
  assert.doesNotThrow(() => visit("1", 1));
  assert.doesNotThrow(() => visit("abc", 2));
  assert.doesNotThrow(() => visit(undefined, 5));
  assert.doesNotThrow(() => visit("3", 2, true));
});

const serverRoutes = [
  "/activity-log", "/applications", "/backups", "/cron-jobs", "/dashboard", "/databases",
  "/disk-cleaner", "/docker", "/fail2ban", "/firewall", "/integrations/git",
  "/integrations/registries", "/integrations/storage", "/logs", "/node", "/php",
  "/services", "/settings", "/ssh", "/sync", "/system-users",
];

function pageExists(url) {
  return ["page.jsx", "page.js"].some((page) => existsSync(`app/(app)${url}/${page}`));
}

test("the sidebar offers every server screen that has a page", () => {
  const root = readdirSync("app/(app)").filter((name) => name !== "account");
  const integrations = readdirSync("app/(app)/integrations").map((name) => `integrations/${name}`);
  const pages = [...root, ...integrations].map((name) => `/${name}`).filter(pageExists);
  assert.ok(pages.length > 5);
  assert.ok(pages.includes("/dashboard"));
  assert.deepEqual(pages.filter((url) => !isServerNavBuilt(url)), []);
});

test("server menu destinations have a landing page", () => {
  assert.deepEqual(serverRoutes.filter((url) => isServerNavBuilt(url) && !pageExists(url)), []);
});

test("the dashboard is available but an unknown catalog destination is not", () => {
  assert.ok(isServerNavBuilt("/dashboard"));
  assert.equal(isServerNavBuilt("/not-yet-available"), false);
});

test("every locale names the web firewall without the ruleset version", () => {
  assert.ok(locales.length >= 8, "the locale list should not be empty");
  for (const locale of locales) {
    const messages = messagesFor(locale);
    const value = messages.common?.navTitles?.app_firewall;
    assert.ok(value, `${locale} is missing common.navTitles.app_firewall`);
    assert.doesNotMatch(value, /\b8G\b/, `${locale} still shows the ruleset name`);
  }
});

function item(name, level = "server", url = `/${name}`, title = name) {
  return { name, level, url, title, permissions: { view: true }, icon: "folder" };
}

function setupShell(t, width) {
  const media = window.matchMedia;
  t.mock.method(window, "matchMedia", (query) => ({
    ...media(query), matches: query === "(max-width: 767px)" && width < 768,
  }));
  t.mock.method(globalThis, "fetch", async (url) => Response.json(url.endsWith("/auth/me")
    ? { user: { id: 1, username: "admin" } }
    : { permissions: [item("dashboard"), item("system_user", "server", "/system-users", "System Users")] }));
  return async () => {
    const layout = await AppLayout({ children: null });
    const view = render(createElement(IntlProvider, { locale: "en", messages, timeZone: "UTC" }, layout));
    if (width < 768) await waitFor(() => assert.equal(screen.queryByRole("navigation") === null, true));
    return view;
  };
}

test("the mobile trigger announces the drawer's actual open and closed states", async (t) => {
  const view = await setupShell(t, 390)();
  const trigger = view.container.querySelector('[data-sidebar="trigger"]');
  assert.equal(trigger.textContent, messages.common.expandSidebar);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  fireEvent.click(trigger);
  assert.ok(screen.getByRole("dialog"));
  assert.equal(trigger.textContent, messages.common.collapseSidebar);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
});

for (const name of ["System Users", "server.example"]) {
  test(`one Escape from ${name} closes the mobile drawer and restores trigger focus`, async (t) => {
    const view = await setupShell(t, 390)();
    const trigger = view.container.querySelector('[data-sidebar="trigger"]');
    fireEvent.click(trigger);
    const link = within(screen.getByRole("dialog")).getByRole("link", { name });
    act(() => link.focus());
    if (name === "server.example") await screen.findByRole("tooltip");
    fireEvent.keyDown(link, { key: "Escape" });
    assert.equal(screen.queryByRole("dialog") === null, true);
    await waitFor(() => assert.equal(document.activeElement === trigger, true));
  });
}

test("a desktop reload respects the sidebar preference without overwriting the cookie", async (t) => {
  const load = setupShell(t, 1440);
  const view = await load();
  const state = () => screen.getByRole("navigation").dataset.state;
  assert.equal(state(), "expanded");
  fireEvent.click(view.container.querySelector('[data-sidebar="trigger"]'));
  assert.equal(state(), "collapsed");
  assert.match(document.cookie, /sidebar_state=false/);
  view.unmount();
  await load();
  assert.equal(state(), "collapsed");
  assert.match(document.cookie, /sidebar_state=false/);
});

test("Databases, Cron jobs and Backups are top-level links, not a Data group", () => {
  const groups = groupNavItems(["dashboard", "application", "database", "cronjob", "backup", "firewall"].map((n) => item(n)));
  assert.deepEqual(groups[0].items.map((i) => i.name), ["dashboard", "application", "database", "cronjob", "backup"]);
  assert.equal(groups[0].title ?? null, null);
  assert.equal(groups.some((g) => g.key === "data"), false);
});

test("an application's website links are top-level, not a Website group", () => {
  const groups = groupNavItems(["app_dashboard", "app_domain", "app_file", "app_log", "app_backup"].map((n) => item(n, "application")));
  assert.deepEqual(groups[0].items.map((i) => i.name), ["app_dashboard", "app_domain", "app_file", "app_log"]);
  assert.equal(groups.some((g) => g.key === "website"), false);
});

test("only Security (server) and Backups & copies (application) open by default", () => {
  assert.deepEqual(OPEN_GROUP, { server: "security", application: "copies" });
});

test("a stored choice survives only as booleans; anything else is ignored", () => {
  assert.deepEqual(parseSidebarGroups(JSON.stringify({ "server:software": true, "server:data": false })), { "server:software": true, "server:data": false });
  assert.deepEqual(parseSidebarGroups(JSON.stringify({ "server:software": "yes", ["x".repeat(65)]: true })), {});
  for (const bad of [undefined, "", "not json", "[true]", "null", "3"]) assert.deepEqual(parseSidebarGroups(bad), {});
});

test("a named group with a single link shows the link on its own", () => {
  const groups = groupNavItems([
    { name: "app_dashboard", level: "application" },
    { name: "app_backup", level: "application" },
    { name: "app_php", level: "application" },
    { name: "app_web_config", level: "application" },
  ]);
  const copies = groups.find((group) => group.key === "copies");
  assert.equal(copies.named, false);
  assert.equal(groups.find((group) => group.key === "configuration").named, true);
});

test("the group heading stays when it holds two or more links", () => {
  const groups = groupNavItems([
    { name: "app_backup", level: "application" },
    { name: "app_clone", level: "application" },
  ]);
  assert.equal(groups.find((group) => group.key === "copies").named, true);
});

const software = [item("php", "server", "/php", "PHP"), item("node", "server", "/node", "Node.js")];
const site = { id: 42, name: "Store", domain: "shop.example", url: "https://shop.example", status: "active" };

function menu(pathname, items, props = {}) {
  window.history.replaceState(null, "", pathname);
  return createElement(nav.Navigation, { messages, items, ...props });
}

test("the sidebar hides denied items and marks unfinished screens as unavailable", () => {
  render(menu("/applications", [
    item("application", "server", "/applications", "Applications"),
    { ...item("backup", "server", "/backups", "Backups"), permissions: { view: false } },
    item("future", "server", "/future", "Reports"),
  ]));
  assert.equal(screen.getByRole("link", { name: "Applications" }).getAttribute("href"), "/applications");
  assert.equal(screen.queryByText("Backups"), null);
  assert.equal(screen.queryByRole("link", { name: /Reports/ }), null);
  assert.ok(screen.getByText("Reports"));
  assert.ok(screen.getByText("Soon"));
});

test("a saved server group can be closed again and stays closed on reload", () => {
  const initialGroups = { "server:software": true };
  const view = render(menu("/applications", software, { initialGroups }));
  assert.ok(screen.getByRole("link", { name: "PHP" }));
  fireEvent.click(screen.getByRole("button", { name: "Software", expanded: true }));
  assert.equal(screen.queryByRole("link", { name: "PHP" }), null);
  assert.equal(SIDEBAR_GROUPS_COOKIE, "sidebar_groups");
  const cookie = document.cookie.split("; ").find((entry) => entry.startsWith(`${SIDEBAR_GROUPS_COOKIE}=`));
  const saved = parseSidebarGroups(decodeURIComponent(cookie.split("=")[1]));
  assert.deepEqual(saved, { "server:software": false });
  view.unmount();
  render(menu("/php", software, { initialGroups: saved }));
  assert.ok(screen.getByRole("button", { name: "Software", expanded: false }));
  assert.equal(screen.queryByRole("link", { name: "PHP" }), null);
});

test("switching applications resets the menu and updates the links to the new site", () => {
  const items = [
    item("app_backup", "application", "/backups", "Backups"),
    item("app_clone", "application", "/clone", "Clone"),
  ];
  const view = render(menu("/applications/42", items, { application: site }));
  fireEvent.click(screen.getByRole("button", { name: "Backups & copies", expanded: true }));
  assert.equal(screen.queryByRole("link", { name: "Clone" }), null);
  view.rerender(menu("/applications/43", items, { application: { ...site, id: 43, name: "Blog" } }));
  assert.equal(screen.getByRole("link", { name: "Clone" }).getAttribute("href"), "/applications/43/clone");
  assert.equal(screen.queryByText("Store"), null);
  assert.ok(screen.getByText("Blog"));
});

test("the breadcrumb and application menu use the same web firewall title", () => {
  const items = [item("app_firewall", "application", "/firewall", "8G Firewall")];
  render(menu("/applications/42/firewall", items, { application: site, breadcrumb: true }));
  const breadcrumb = within(screen.getByRole("navigation", { name: "breadcrumb" }));
  assert.ok(breadcrumb.getByRole("link", { name: "Web Firewall", current: "page" }));
  const link = screen.getByRole("link", { name: "Web Firewall", current: false });
  assert.equal(link.getAttribute("href"), "/applications/42/firewall");
  assert.equal(screen.queryByText("8G Firewall"), null);
});

test("the application card shows status and only links out to a running site", () => {
  const view = render(menu("/applications/42", [], { application: site }));
  const switcher = within(screen.getByRole("button", { name: "Store: switch application" }));
  assert.ok(switcher.getByText("Running"));
  assert.ok(switcher.getByText(site.domain));
  const visit = screen.getByRole("link", { name: "Open shop.example in a new tab" });
  assert.equal(visit.getAttribute("href"), site.url);
  assert.equal(visit.getAttribute("target"), "_blank");
  view.rerender(menu("/applications/42", [], { application: { ...site, status: "failed" } }));
  assert.ok(screen.getByText("Failed"));
  assert.equal(screen.queryByRole("link", { name: /Open shop.example/ }), null);
  assert.equal(screen.getByRole("link", { name: "Back to applications" }).getAttribute("href"), "/applications");
});

test("Ctrl+B and Command+B toggle the rail without losing access to collapsed groups", () => {
  render(menu("/applications", software));
  assert.equal(screen.queryByRole("link", { name: "Node.js" }), null);
  fireEvent.keyDown(window, { key: "b", ctrlKey: true });
  assert.ok(screen.getByRole("button", { name: "Expand sidebar" }));
  assert.ok(screen.getByRole("link", { name: "Node.js" }));
  fireEvent.keyDown(window, { key: "b", metaKey: true });
  assert.ok(screen.getByRole("button", { name: "Collapse sidebar" }));
  assert.equal(screen.queryByRole("link", { name: "Node.js" }), null);
});

test("shortcut hints show the platform modifier without reading punctuation aloud", () => {
  const view = render(createElement(nav.ShortcutHint, { letter: "B" }));
  assert.equal(view.container.textContent, "Ctrl+B");
  assert.equal(view.container.querySelector("kbd").getAttribute("aria-hidden"), "true");
  Object.defineProperty(navigator, "userAgentData", { configurable: true, value: { platform: "macOS" } });
  try {
    view.rerender(createElement(nav.ShortcutHint, { letter: "B" }));
    assert.equal(view.container.textContent, "⌘B");
  } finally {
    delete navigator.userAgentData;
  }
});
