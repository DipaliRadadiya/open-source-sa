import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { installDom, loadComponent } from "./support/dom.mjs";
import { canOpenApplication, firstAllowedScreen } from "../lib/permissions/app-screens.js";
import { landingPath } from "../lib/permissions/landing-path.js";
import { attentionFindings } from "../lib/dashboard/attention.js";
import { symbolicMode } from "../lib/files/describe-mode.js";

installDom();
const { createElement } = await import("react");
const { IntlProvider } = await import("use-intl");
const { cleanup, render, screen, fireEvent } = await import("@testing-library/react");
const server = "tests/support/permissions-server-stub.js";
const { PermissionDenied, SettingsHarness, getCurrentUser } = await loadComponent("tests/support/permissions-harness.jsx", {
  "next-intl/server": server,
  "@/lib/auth/get-current-user": server,
  "@/lib/applications/get-applications": server,
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
});
afterEach(cleanup);

const dictionaries = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

const grant = (name, url, view = true) => ({ level: "application", name, url, permissions: { view, manage: false } });

const boundary = await loadComponent("tests/support/rate-limit-stubs.js", {
  "next/navigation": "tests/support/navigation-stubs.js",
  "next/headers": "tests/support/ssr-stubs.js",
  "@/lib/i18n/server-locale": "tests/support/ssr-stubs.js",
  "@/lib/auth/signed-out-path": "tests/support/ssr-stubs.js",
  "@/lib/api/retry": "tests/support/shell-stubs.js",
});

function renderBoundary(error, reset, locale) {
  render(createElement(IntlProvider, { locale, messages: dictionaries[locale], timeZone: "UTC" },
    createElement(boundary.AppError, { error, reset })));
}

for (const [path, read, locale, seconds, expected] of [
  ["/applications?sort=-name&status=paused", boundary.getPermissions, "en", 8, /try again in 8 seconds/i],
  ["/activity-log", boundary.getPermissions, "de", null, dictionaries.de.errors.rateLimited.body],
  ["/account", boundary.getCurrentUser, "en", 1, /try again in 1 second\b/i],
]) {
  test(`a throttled SSR read on ${path} keeps retry guidance after production error redaction`, async (t) => {
    window.history.replaceState(null, "", path);
    t.after(() => window.history.replaceState(null, "", "/"));
    t.mock.method(globalThis, "fetch", async () => new Response(null, {
      status: 429, headers: seconds ? { "Retry-After": String(seconds) } : {},
    }));
    const reset = t.mock.fn();
    const refresh = t.mock.method(boundary.useRouter(), "refresh");
    const error = await read().catch((err) => err);
    assert.equal(error.name, "RateLimitedError");
    // Production Server Components only expose the digest, not the original error type.
    renderBoundary({ digest: error.digest ?? "2141648824" }, reset, locale);
    const { rateLimited, retry } = dictionaries[locale].errors;
    assert.ok(screen.getByText(rateLimited.title));
    assert.ok(screen.getByText(expected));
    fireEvent.click(screen.getByRole("button", { name: retry }));
    assert.equal(refresh.mock.callCount(), 1);
    assert.equal(reset.mock.callCount(), 1);
    assert.equal(window.location.pathname + window.location.search, path);
  });
}

test("an unrelated server digest keeps the standard failure panel", () => {
  renderBoundary({ digest: "123456429" }, undefined, "en");
  assert.ok(screen.getByText(dictionaries.en.errors.title));
  assert.ok(screen.getByText("123456429"));
});

test("the first screen a role may open, in sidebar order", () => {
  assert.equal(firstAllowedScreen([grant("app_dashboard", "", false), grant("app_domain", "/domains"), grant("app_log", "/logs")]), "/domains");
  assert.equal(firstAllowedScreen([grant("app_dashboard", "")]), "");
  assert.equal(firstAllowedScreen([grant("app_domain", "/domains", false)]), null);
  assert.equal(firstAllowedScreen([]), null);
});

test("a role with no screen inside applications cannot open one; unknown grants can", () => {
  assert.equal(canOpenApplication([]), false);
  assert.equal(canOpenApplication([grant("app_domain", "/domains", false)]), false);
  assert.equal(canOpenApplication([grant("app_log", "/logs")]), true);
  assert.equal(canOpenApplication(null), true);
  assert.equal(canOpenApplication([], { serverView: true }), true);
});

test("dashboard findings link only to screens the role may open", () => {
  const insecure = { id: 7, name: "shop", status: "active", is_disabled: false, url: "http://shop.test" };
  assert.equal(attentionFindings([insecure], [grant("app_log", "/logs")])[0].href, null);
  assert.equal(attentionFindings([insecure], [grant("app_domain", "/domains")])[0].href, "/applications/7/domains");
  assert.equal(attentionFindings([insecure])[0].href, "/applications/7/domains");
});

test("every locale explains when no application screen is available", () => {
  for (const l of locales) {
    assert.ok(dictionaries[l].applications.noScreens, l);
  }
});

test("the landing path uses the first accessible server page", () => {
  const catalog = (entries) =>
    entries.map(([name, url, view]) => ({
      level: "server", name, url, permissions: { view, manage: false },
    }));

  const restricted = catalog([
    ["dashboard", "/dashboard", false],
    ["application", "/applications", true],
    ["database", "/databases", true],
    ["php", "/php", false],
  ]);
  assert.equal(landingPath(restricted), "/applications");

  const admin = catalog([["dashboard", "/dashboard", true], ["application", "/applications", true]]);
  assert.equal(landingPath(admin), "/dashboard", "an administrator still lands where they always did");

  // Manage permission implies view access.
  assert.equal(
    landingPath([{ level: "server", name: "php", url: "/php", permissions: { view: false, manage: true } }]),
    "/php",
  );

  // Application paths are relative to an application ID, not the site root.
  assert.equal(
    landingPath([
      { level: "application", name: "app_domain", url: "/domains", permissions: { view: true } },
      { level: "server", name: "database", url: "/databases", permissions: { view: true } },
    ]),
    "/databases",
  );

  assert.equal(
    landingPath([
      { level: "server", name: "activity_log", url: "", permissions: { view: true } },
      { level: "server", name: "php", url: "/php", permissions: { view: true } },
    ]),
    "/php",
  );

  // The dashboard can explain a lack of access even when no pages are available.
  assert.equal(landingPath([]), "/dashboard");
  assert.equal(landingPath(null), "/dashboard");
});

test("every locale names the denied screen and explains the refusal", () => {
  for (const locale of locales) {
    const ns = dictionaries[locale].common?.permissionDenied;
    assert.ok(ns, `${locale} common.permissionDenied`);
    assert.match(ns.title, /\{feature\}/, `${locale} must name the screen`);
    assert.ok(ns.description?.trim(), `${locale} description`);
  }
});

test("dashboard messages do not duplicate the shared refusal", () => {
  for (const locale of locales) {
    const dash = dictionaries[locale].serverDashboard;
    assert.equal(dash.noPermission, undefined, `${locale} still carries serverDashboard.noPermission`);
  }
});

test("Activity Log has a consistent title", () => {
  const en = dictionaries.en.activity;
  assert.equal(en.title, "Activity Log");
  assert.equal(en.title, en.server.title);
});

test("application filters use the shared clear-filters translation", () => {
  for (const locale of locales) {
    const m = dictionaries[locale];
    assert.ok(m.common.clearFilters?.trim(), `${locale} common.clearFilters`);
    assert.equal(m.applications.empty.clearSearch, undefined, `${locale} still carries the old key`);
  }
});

test("application deletion notices name the system user being kept", () => {
  for (const locale of locales) {
    const s = dictionaries[locale].applications.delete.systemUserStays;
    assert.ok(s?.trim(), `${locale} delete.systemUserStays`);
    assert.match(s, /\{username\}/, `${locale} must name the account`);
  }
});

test("every locale explains when a screen does not apply to an application type", () => {
  for (const l of locales) {
    const pd = dictionaries[l].common.permissionDenied;
    assert.ok(pd.notForTypeTitle && pd.notForTypeDescription, l);
  }
});

test("every locale labels both read-only switch states", () => {
  for (const l of locales) {
    const c = dictionaries[l].common;
    assert.ok(c.on && c.off, l);
  }
});

test("octal file permissions convert to symbolic notation", () => {
  assert.equal(symbolicMode("644", "file"), "-rw-r--r--");
  assert.equal(symbolicMode("755", "dir"), "drwxr-xr-x");
  assert.equal(symbolicMode("600", "file"), "-rw-------");
  // The leading 1 sets the sticky bit, represented by the final t.
  assert.equal(symbolicMode("1777", "dir"), "drwxrwxrwt");
  assert.equal(symbolicMode("nonsense", "file"), null);
});

test("permission dialog translations support octal and symbolic modes", () => {
  for (const locale of locales) {
    const d = dictionaries[locale].applications.files.permissionsDialog;
    assert.ok(d.subtitleWithCurrent, `${locale}: subtitleWithCurrent missing`);
    const both = d.subtitleWithCurrentBoth;
    assert.ok(both, `${locale}: subtitleWithCurrentBoth missing`);
    for (const token of ["{mode}", "{symbolic}"]) {
      assert.ok(both.includes(token), `${locale}: subtitleWithCurrentBoth needs ${token}`);
    }
  }
});

test("a refused screen names the feature and tells the viewer who can grant access", async () => {
  render(await PermissionDenied({ title: "PHP", typeFeature: true }));
  assert.ok(screen.getByRole("heading", { name: "PHP" }));
  assert.ok(screen.getByText("You don't have access to PHP"));
  assert.ok(screen.getByText(/Ask an administrator to grant it/));
  assert.equal(screen.queryByRole("link"), null);
});

test("admins see an unsupported application type instead of a request for access", async () => {
  getCurrentUser.mock.mockImplementationOnce(async () => ({ is_admin: true }));
  render(await PermissionDenied({ title: "Container", typeFeature: true }));
  assert.ok(screen.getByText("Not used for this application"));
  assert.equal(screen.queryByText(/Ask an administrator/), null);
});

test("database access on a Docker server points to the container database list", async () => {
  render(await PermissionDenied({ title: "Databases", feature: "database" }));
  assert.ok(screen.getByText("Not available on this server"));
  const link = screen.getByRole("link", { name: "Open Docker databases" });
  assert.equal(link.getAttribute("href"), "/docker?tab=databases");
});

test("view-only controls show the saved values without edit or save actions", () => {
  const { rerender } = render(createElement(SettingsHarness, { denied: true }));
  const name = screen.getByRole("textbox", { name: "Server name" });
  assert.equal(name.disabled, true);
  assert.equal(name.value, "staging");
  assert.equal(screen.queryByRole("switch"), null);
  assert.ok(screen.getByText("On"));
  assert.equal(screen.queryByRole("button"), null);
  assert.equal(screen.queryByText("Not saved yet"), null);
  rerender(createElement(SettingsHarness, { denied: true, enabled: false }));
  assert.ok(screen.getByText("Off"));
});

test("a temporary blocker keeps Save visible and explains why it is disabled", async () => {
  render(createElement(SettingsHarness, { blockedReason: "Wait for the current update" }));
  const save = screen.getByRole("button", { name: "Save" });
  assert.equal(save.disabled, true);
  fireEvent.focus(save.parentElement);
  assert.equal((await screen.findByRole("tooltip")).textContent, "Wait for the current update");
  assert.equal(screen.getByRole("button", { name: "Discard" }).disabled, false);
});

test("managers can change settings and see the actions hidden from viewers", () => {
  render(createElement(SettingsHarness));
  assert.equal(screen.getByRole("switch", { name: "Logging" }).disabled, false);
  assert.equal(screen.getByRole("textbox", { name: "Server name" }).disabled, false);
  for (const name of ["Reset settings", "Delete", "Discard", "Save"]) {
    assert.equal(screen.getByRole("button", { name }).disabled, false);
  }
});
