import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, beforeEach, describe, test } from "node:test";
import { IntlMessageFormat } from "intl-messageformat";
import { locales } from "../i18n/routing.js";
import { retentionCutoff } from "../lib/activity-log/retention.js";
import {
  addressIn, failedSignIns, isMachineActor, neverSignedIn, parseActivityTime, SIGN_IN_ACTIONS,
} from "../lib/admin/sign-in-facts.js";
import { safeNext } from "../lib/auth/safe-next.js";
import { accessCounts, countAccess } from "../lib/roles/granted-count.js";
import { roleDescription, roleName } from "../lib/roles/role-label.js";
import { activityRetentionSchema } from "../lib/schemas/activity.js";
import { aiBotPoliciesResponseSchema } from "../lib/schemas/application.js";
import { centralStatusResponseSchema } from "../lib/schemas/central.js";
import { ACCESS_MANAGE, ACCESS_NONE, ACCESS_VIEW } from "../lib/schemas/role.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement, StrictMode } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);
const en = messages.en;

let ui;
before(async () => {
  ui = await loadComponent("tests/support/admin-harness.jsx", {
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/lib/api/activity-log": "tests/support/admin-api-stub.js",
    "@/lib/api/central": "tests/support/admin-api-stub.js",
    "@/lib/api/docker": "tests/support/first-run-api-stub.js",
    "@/lib/auth/auth-actions": "tests/support/admin-api-stub.js",
    "next-intl/server": "tests/support/dashboard-intl-stub.js",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});

beforeEach(() => {
  globalThis.__adminApi = {};
  globalThis.__toasts = [];
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  delete globalThis.__adminApi;
  delete globalThis.__firstRunApi;
});

function show(element) {
  return render(element, { wrapper: ui.AdminProviders });
}

test("repeated activity uses the Russian plural forms for each count", () => {
  const say = (locale, count) => new IntlMessageFormat(
    messages[locale].admin.feed.sentenceRepeated, locale,
  ).format({ who: "a", what: "b", count });
  assert.equal(say("ru", 2), "a b 2 раза");
  assert.equal(say("ru", 5), "a b 5 раз");
  assert.equal(say("ru", 21), "a b 21 раз");
  assert.equal(say("ru", 22), "a b 22 раза");
  assert.equal(say("en", 3), "a b 3 times");
});

test("retention accepts unlimited history and defaults to four periods", () => {
  const r = activityRetentionSchema.parse({ retention: { months: null, choices: [3, 6, 12, 24], entries: 12840, oldest_at: "14-03-2026 09:12:00" } }).retention;
  assert.equal(r.months, null);
  assert.deepEqual(r.choices, [3, 6, 12, 24]);
  assert.equal(r.entries, 12840);
  assert.equal(activityRetentionSchema.parse({ retention: { months: 12 } }).retention.choices.length, 4);
});

test("the cutoff is now minus whole months, a missing day falling back to the month's last", () => {
  assert.equal(retentionCutoff(Date.UTC(2026, 10, 20, 12), 12).toISOString(), "2025-11-20T12:00:00.000Z");
  assert.equal(retentionCutoff(Date.UTC(2026, 4, 31, 0), 3).toISOString(), "2026-02-28T00:00:00.000Z");
  assert.equal(retentionCutoff(Date.UTC(2026, 0, 15, 0), 3).toISOString(), "2025-10-15T00:00:00.000Z");
});

test("every locale explains retention choices and their consequences", () => {
  const keys = [
    "title", "description", "label", "months", "recommended", "forever", "keptForever", "kept",
    "previewNever", "previewDelete", "previewNone", "previewEmpty", "inLog", "hint", "entries",
    "entriesSince", "save", "saved", "saveFailed", "loadFailed",
  ];
  for (const locale of locales) {
    const retention = messages[locale].activity.retention;
    for (const key of keys) assert.ok(retention[key], `${locale}: ${key}`);
  }
  assert.equal(en.activity.retention.label, "Keep activity log entries for");
  assert.equal(en.activity.retention.hint, "Checked once a day. Entries from the last 30 days are always kept.");
});

test("the built-in Administrator role is shown translated; other roles as written", () => {
  const t = (key) => `t:${key}`;
  const admin = { name: "Administrator", description: "Full access", slug: "administrator", is_system: true };
  assert.equal(roleName(admin, t), "t:builtIn.administrator.name");
  assert.equal(roleDescription(admin, t), "t:builtIn.administrator.description");
  const own = { name: "Support", description: "Our team", slug: "support", is_system: false };
  assert.equal(roleName(own, t), "Support");
  assert.equal(roleDescription(own, t), "Our team");
  assert.ok(en.roles.builtIn.administrator.name);
});

test("the sync dialog speaks plainly and role delete says when it is refused", () => {
  assert.doesNotMatch(en.roles.sync.description, /seeder/i);
  assert.match(en.roles.delete.description, /only role/);
});

test("view and manage are counted apart; manage implies view", () => {
  assert.deepEqual(countAccess([ACCESS_VIEW, ACCESS_MANAGE, ACCESS_NONE, undefined]), { view: 2, manage: 1 });
  assert.deepEqual(countAccess([]), { view: 0, manage: 0 });
});

test("a view-only role no longer reads like Administrator", () => {
  const viewOnly = { permissions: Array.from({ length: 38 }, () => ({ access: ACCESS_VIEW })) };
  const admin = { permissions: Array.from({ length: 38 }, () => ({ access: ACCESS_MANAGE })) };
  assert.deepEqual(accessCounts(viewOnly), { view: 38, manage: 0 });
  assert.deepEqual(accessCounts(admin), { view: 38, manage: 38 });
  // Some API versions return two flags instead of access.
  assert.deepEqual(accessCounts({ permissions: [{ permissions: { view: true, manage: true } }, { permissions: { view: true, manage: false } }] }), { view: 2, manage: 1 });
});

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const at = (hoursAgo) => {
  const d = new Date(NOW - hoursAgo * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};
const fail = (hoursAgo, ip, username) => ({
  id: hoursAgo,
  action: username ? "login_failed" : "login_failed_unknown",
  description: `Failed sign-in from ${ip}`,
  user: username ? { id: 1, username } : null,
  created_at: at(hoursAgo),
  created_at_human: `${hoursAgo} hours ago`,
});

test("the API's d-m-Y time is read as UTC", () => {
  assert.equal(parseActivityTime("20-11-2026 12:00:00"), NOW);
  assert.equal(parseActivityTime("2026-11-20"), null);
});

test("the address is found in any language's sentence", () => {
  assert.equal(addressIn("Échec de connexion depuis 203.0.113.9"), "203.0.113.9");
  assert.equal(addressIn("Failed sign-in from 2001:db8::1 with a username"), "2001:db8::1");
  assert.equal(addressIn("Logged in"), null);
});

test("failed sign-ins: last 7 days, last 24 hours, the most frequent address", () => {
  const facts = failedSignIns(
    [fail(1, "203.0.113.9", "admin"), fail(2, "203.0.113.9", null), fail(30, "198.51.100.4", "admin"), fail(200, "203.0.113.9", "old")],
    { now: NOW },
  );
  assert.equal(facts.week, 3);
  assert.equal(facts.day, 2);
  assert.deepEqual(facts.address, { value: "203.0.113.9", count: 2 });
  assert.equal(facts.capped, false);
});

test("a full page inside the window is a floor, shown as N+", () => {
  const page = Array.from({ length: 100 }, (_, i) => fail(i / 10, "203.0.113.9", "admin"));
  assert.equal(failedSignIns(page, { now: NOW, reads: [page, []] }).capped, true);
  assert.equal(failedSignIns([], { now: NOW, reads: [[], []] }).week, 0);
});

test("people who never signed in are counted", () => {
  assert.equal(neverSignedIn([{ last_login_at: "2026-11-19T10:00:00+00:00" }, { last_login_at: null }, {}]), 2);
  assert.equal(neverSignedIn(), 0);
});

test("the Central machine account is an actor missing from the complete people list", () => {
  const people = [{ id: 1 }, { id: 2 }];
  assert.equal(isMachineActor({ user: { id: 9, username: "central" } }, people), true);
  assert.equal(isMachineActor({ user: { id: 1, username: "central" } }, people), false);
  assert.equal(isMachineActor({ user: { id: null, username: "gone", deleted: true } }, people), false);
  assert.equal(isMachineActor({ is_system: true, user: null }, people), false);
  assert.equal(isMachineActor({ user: { id: 9, username: "central" } }, null), false);
});

test("sign-in activity includes successful, failed and unknown user attempts", () => {
  assert.deepEqual(SIGN_IN_ACTIONS, ["logged_in", "login_failed", "login_failed_unknown"]);
});

test("the one-time sign-in redirect must stay on the panel and avoid login loops", () => {
  assert.equal(safeNext("/applications/3/backups"), "/applications/3/backups");
  assert.equal(safeNext("//evil.example"), null);
  assert.equal(safeNext("https://evil.example"), null);
  assert.equal(safeNext("/magic-login"), null);
  assert.equal(safeNext(null), null);
});

test("one-time sign-in messages stay unbranded in every locale", () => {
  const keys = ["working", "workingBody", "secure", "invalidTitle", "invalidBody", "limitedTitle", "limitedBody", "offlineTitle", "offlineBody", "tryAgain", "usePassword"];
  for (const locale of locales) {
    const magic = messages[locale].auth.magic;
    for (const key of keys) {
      assert.ok(typeof magic?.[key] === "string" && magic[key].trim(), `${locale}: auth.magic.${key}`);
      assert.doesNotMatch(magic[key], /ServerAvatar|Central/, `${locale}: auth.magic.${key}`);
    }
  }
});

test("Central distinguishes a generated key from a completed connection", () => {
  const waiting = centralStatusResponseSchema.parse({
    central: { enabled: true, token: "sv_central_8***", connected: false, last_used_at: null },
  });
  assert.equal(waiting.central.connected, false);
  const linked = centralStatusResponseSchema.parse({
    central: { enabled: true, token: "sv_central_g***", connected: true, last_used_at: "2026-10-05T06:18:15+00:00" },
  });
  assert.equal(linked.central.connected, true);
  assert.equal(linked.central.last_used_at, "2026-10-05T06:18:15+00:00");
  // A token alone doesn't prove that Central has connected.
  assert.equal(centralStatusResponseSchema.parse({ central: { enabled: true, token: "x" } }).central.connected, false);
});

test("robots.txt lines and the per-policy flag survive the schema", () => {
  const parsed = aiBotPoliciesResponseSchema.parse({
    ai_bot_policies: {
      allow_all: { title: "Allow", description: "", blocked_bots: [], blocked_count: 0, robots_txt_recommended: false },
      block_training: { title: "Block", description: "", blocked_bots: ["GPTBot"], blocked_count: 1, robots_txt_recommended: true },
    },
    robots_txt: { note: "Add these lines:", lines: "User-agent: Google-Extended\nDisallow: /\n" },
  });
  assert.equal(parsed.ai_bot_policies.block_training.robots_txt_recommended, true);
  assert.equal(parsed.ai_bot_policies.allow_all.robots_txt_recommended, false);
  assert.match(parsed.robots_txt.lines, /Google-Extended/);
  assert.equal(aiBotPoliciesResponseSchema.parse({ ai_bot_policies: {} }).robots_txt, undefined);
});

test("the activity feed distinguishes a failed read from a log containing only sign-ins", async () => {
  const entries = SIGN_IN_ACTIONS.map((action, id) => ({ id, action }));
  const view = show(await ui.ActivityFeed({ entries }));
  assert.ok(screen.getByText(en.admin.feed.onlySignIns));
  assert.equal(screen.queryByRole("listitem"), null);
  assert.equal(screen.getByRole("link", { name: en.admin.feed.viewAll }).getAttribute("href"), "/admin/activity-log");

  view.rerender(await ui.ActivityFeed({ failed: true }));
  assert.ok(screen.getByText(en.admin.feed.failed));
  assert.equal(screen.queryByText(en.admin.feed.empty), null);
});

test("the sign-in summary marks capped counts and never treats a failed read as zero", async () => {
  const signIns = { week: 100, capped: true, address: { value: "203.0.113.9" } };
  const view = show(await ui.AdminSummary({ signIns }));
  const tile = screen.getByRole("link", { name: /Failed sign-ins/ });
  assert.equal(tile.getAttribute("href"), "/admin/activity-log?security=1");
  assert.ok(within(tile).getByText("100+ in the last 7 days"));
  assert.ok(within(tile).getByText("Most from 203.0.113.9"));

  view.rerender(await ui.AdminSummary({ signIns: null }));
  assert.ok(screen.getByText(en.admin.signIns.failed));
  assert.equal(screen.queryByText(en.admin.signIns.none), null);
});

test("retention previews deletions and saves Forever as an unlimited period", async () => {
  const retention = { months: 12, choices: [6, 12], entries: 42, oldest_at: "01-01-2001 00:00:00" };
  const saved = [];
  globalThis.__adminApi.updateActivityRetention = async (months) => {
    saved.push(months);
    return { data: { retention: { ...retention, months } } };
  };
  show(createElement(ui.RetentionButton, { retention }));
  fireEvent.click(screen.getByRole("button", { name: "Kept 12 months" }));
  assert.ok(screen.getByText(/will be deleted at the next daily check/));
  assert.ok(screen.getByText(/42 entries, oldest from Jan 1, 2001/));
  fireEvent.keyDown(screen.getByRole("combobox", { name: en.activity.retention.label }), { key: "ArrowDown" });
  const options = await screen.findAllByRole("option");
  assert.deepEqual(options.map((option) => option.textContent), ["Forever", "6 months", "12 months (recommended)"]);
  fireEvent.keyDown(options[0], { key: "Enter" });
  assert.ok(screen.getByText(en.activity.retention.previewNever));
  assert.deepEqual(saved, []);
  fireEvent.click(screen.getByRole("button", { name: en.activity.retention.save }));
  await screen.findByRole("button", { name: "Kept forever" });
  assert.deepEqual(saved, [null]);
});

test("permission groups show separate counts and granting Manage also grants View", () => {
  const groups = [{
    level: "server",
    sub_level_title: "Server tools",
    permissions: [{ level: "server", name: "database", title: "Database access" }],
  }];
  let value = {};
  const editor = () => createElement(ui.PermissionMatrix, { groups, value, onChange: (next) => { value = next; } });
  const view = show(editor());
  assert.equal(screen.queryByText("Database access"), null);
  const group = screen.getByRole("button", { name: /Server tools/ });
  assert.ok(within(group).getByText("0 of 1 view · 0 manage"));
  fireEvent.click(group);
  assert.ok(screen.getByText("Database access"));
  const manage = screen.getAllByRole("checkbox", { name: "Manage" }).at(-1);
  fireEvent.click(manage);
  assert.deepEqual(value, { "server:database": ACCESS_MANAGE });
  view.rerender(editor());
  assert.ok(within(group).getByText("1 of 1 view · 1 manage"));
  assert.equal(screen.getAllByRole("checkbox", { name: "View", checked: true }).length, 3);
  fireEvent.click(screen.getAllByRole("checkbox", { name: "View" }).at(-1));
  assert.deepEqual(value, { "server:database": ACCESS_NONE });
});

describe("one-time sign-in", () => {
  test("a missing sign-in code offers password login without contacting the server", () => {
    const calls = [];
    globalThis.__adminApi.magicLogin = (code) => calls.push(code);
    show(createElement(ui.CentralSignIn));
    assert.ok(screen.getByRole("heading", { name: "Link expired" }));
    assert.equal(screen.getByRole("link", { name: "Sign in with password" }).getAttribute("href"), "/login");
    assert.deepEqual(calls, []);
  });

  test("an expired code is removed from the address bar and submitted only once", async () => {
    window.history.replaceState(null, "", "/magic-login#code=one%2Btime");
    const calls = [];
    globalThis.__adminApi.magicLogin = async (code) => {
      calls.push([code, window.location.hash]);
      throw { response: { status: 422 } };
    };
    show(createElement(StrictMode, null, createElement(ui.CentralSignIn)));
    await screen.findByRole("heading", { name: "Link expired" });
    assert.deepEqual(calls, [["one+time", ""]]);
    assert.equal(window.location.pathname, "/magic-login");
    assert.equal(screen.queryByRole("button", { name: "Try again" }), null);
  });

  test("an offline sign-in can be retried but a rate-limited one cannot", async () => {
    window.history.replaceState(null, "", "/magic-login#code=retry");
    const calls = [];
    globalThis.__adminApi.magicLogin = async (code) => {
      calls.push(code);
      if (calls.length === 1) throw new Error("offline");
      throw { response: { status: 429 } };
    };
    show(createElement(ui.CentralSignIn));
    await screen.findByRole("heading", { name: "Can't reach the panel" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Too many attempts" });
    assert.deepEqual(calls, ["retry", "retry"]);
    assert.equal(screen.queryByRole("button", { name: "Try again" }), null);
    assert.ok(screen.getByRole("link", { name: "Sign in with password" }));
  });
});

describe("Central access", () => {
  function confirmAfterOpening(t, button) {
    // Advance past the dialog's accidental-click guard without sleeping.
    const later = Date.now() + 1000;
    const clock = t.mock.method(Date, "now", () => later);
    fireEvent.click(button);
    clock.mock.restore();
  }

  test("a generated key shows waiting until Central actually connects", () => {
    const status = { enabled: true, token: "fixture***", connected: false };
    const view = show(createElement(ui.CentralPanel, { status }));
    assert.ok(screen.getByText("Waiting for Central"));
    assert.ok(screen.getByText(en.central.steps.pasteWaiting));
    assert.equal(screen.queryByText("Connected"), null);
    view.rerender(createElement(ui.CentralPanel, { status: { ...status, connected: true } }));
    assert.ok(screen.getByText("Connected"));
    assert.ok(screen.getByText(en.central.steps.managed));
    assert.equal(screen.queryByText(en.central.steps.pasteWaiting), null);
  });

  test("key generation requires acknowledgement and reveals the key only until dismissed", async (t) => {
    const enable = t.mock.fn(async () => ({ data: { central_token: "fixture-key" } }));
    globalThis.__adminApi.enableCentral = enable;
    show(createElement(ui.CentralPanel, { status: { enabled: false } }));
    fireEvent.click(screen.getByRole("button", { name: "Generate connection key" }));
    const dialog = within(screen.getByRole("alertdialog", { name: en.central.confirmGenerate.title }));
    const confirm = dialog.getByRole("button", { name: "Generate connection key" });
    assert.equal(confirm.disabled, true);
    assert.equal(enable.mock.callCount(), 0);
    fireEvent.click(dialog.getByRole("checkbox"));
    assert.equal(confirm.disabled, false);
    confirmAfterOpening(t, confirm);
    await screen.findByText("fixture-key");
    assert.equal(enable.mock.callCount(), 1);
    fireEvent.click(screen.getByRole("button", { name: "I've saved it" }));
    assert.equal(screen.queryByText("fixture-key"), null);
  });

  test("disconnecting requires confirmation and stays open if Central refuses the request", async (t) => {
    const request = Promise.withResolvers();
    const disconnect = t.mock.fn(() => request.promise);
    globalThis.__adminApi.disableCentral = disconnect;
    show(createElement(ui.CentralPanel, { status: { enabled: true, connected: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Disconnect Central?" }));
    assert.equal(disconnect.mock.callCount(), 0);
    const confirm = dialog.getByRole("button", { name: "Disconnect" });
    confirmAfterOpening(t, confirm);
    assert.equal(disconnect.mock.callCount(), 1);
    assert.equal(confirm.disabled, true);
    assert.equal(dialog.getByRole("button", { name: "Cancel" }).disabled, true);
    await act(async () => request.reject({ response: { status: 403, data: { message: "Connection is locked" } } }));
    assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "Connection is locked" }]);
    assert.equal(confirm.disabled, false);
    assert.ok(screen.getByRole("alertdialog"));
  });
});

describe("first-run credentials", () => {
  const application = { id: 7, container_secret_keys: ["ADMIN_PASSWORD", "DB_ROOT_PASSWORD"] };
  const text = en.applications.container.firstRun;
  let reads;
  let acknowledgements;

  beforeEach(() => {
    reads = [];
    acknowledgements = [];
    globalThis.__firstRunApi = {
      acknowledge: async (id) => { acknowledgements.push(id); },
    };
  });

  function credentials(items, app = application) {
    globalThis.__firstRunApi.secrets = async (id) => {
      reads.push(id);
      return {
        data: {
          secrets: { ADMIN_PASSWORD: "legacy-value", DB_ROOT_PASSWORD: "db-private-fixture" },
          credentials: items,
        },
      };
    };
    return show(createElement(ui.FirstRunCredentials, { application: app }));
  }

  function acknowledgeButton() {
    return screen.getByRole("button", { name: text.acknowledge });
  }

  test("curated credentials hide raw keys and let the user copy a masked password", async (t) => {
    credentials([
      { label: "username", value: "admin", secret: false },
      { label: "password", value: "<x>", secret: true },
    ]);
    await screen.findByText("admin");
    const username = screen.getByText("Username").closest("li");
    const password = screen.getByText("Password").closest("li");
    assert.equal(username.textContent, "Usernameadmin");
    assert.equal(password.textContent, "Password••••••••••••");
    assert.equal(within(username).queryByRole("button", { name: "Show password" }), null);
    assert.equal(screen.queryByText("ADMIN_PASSWORD"), null);
    assert.equal(screen.queryByText("DB_ROOT_PASSWORD"), null);
    assert.equal(screen.queryByText("db-private-fixture"), null);
    assert.deepEqual(reads, [7]);
    assert.deepEqual(acknowledgements, []);

    const copies = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value) => copies.push(value) },
    });
    t.after(() => { delete navigator.clipboard; });
    fireEvent.click(within(password).getByRole("button", { name: "Copy" }));
    await waitFor(() => assert.deepEqual(copies, ["<x>"]));
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    assert.equal(password.textContent, "Password<x>");
    assert.equal(document.querySelector("x"), null, "credential values are escaped text");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    assert.equal(screen.queryByText("<x>"), null);
  });

  for (const [kind, value] of [["missing", undefined], ["null", null], ["malformed", { invalid: true }]]) {
    test(`${kind} credentials fall back to masked legacy rows`, async () => {
      credentials(value);
      await screen.findAllByRole("button", { name: "Show password" });
      const row = screen.getByText("ADMIN_PASSWORD").closest("li");
      assert.equal(row.textContent, "ADMIN_PASSWORD••••••••••••");
      fireEvent.click(within(row).getByRole("button", { name: "Show password" }));
      assert.equal(row.textContent, "ADMIN_PASSWORDlegacy-value");
      assert.ok(screen.getByText("DB_ROOT_PASSWORD"));
    });
  }

  test("an empty curated array never exposes legacy secrets", async () => {
    credentials([]);
    await waitFor(() => assert.equal(acknowledgeButton().disabled, false));
    assert.equal(screen.queryAllByRole("listitem").length, 0);
    assert.equal(screen.queryByText("db-private-fixture"), null);
  });

  test("all five curated labels are translated and tokens are masked", async () => {
    credentials(["username", "password", "email", "url", "token"].map((label) => ({
      label, value: `fixture-${label}`, secret: label === "password" || label === "token",
    })));
    await screen.findByText("fixture-url");
    assert.equal(screen.queryByText("fixture-token"), null);
    for (const label of ["Username", "Password", "Email", "Admin URL", "Token"]) assert.ok(screen.getByText(label));
  });

  test("acknowledgement waits for the secrets and an explicit click", async () => {
    const request = Promise.withResolvers();
    globalThis.__firstRunApi.secrets = () => request.promise;
    show(createElement(ui.FirstRunCredentials, { application }));
    assert.equal(acknowledgeButton().disabled, true);
    assert.ok(screen.getAllByLabelText(text.loading).length);
    await act(async () => request.resolve({
      data: { secrets: { ADMIN_PASSWORD: "shown" }, credentials: [{ label: "password", value: "shown" }] },
    }));
    assert.ok(screen.getByRole("button", { name: "Show password" }));
    assert.equal(acknowledgeButton().disabled, false);
    assert.deepEqual(acknowledgements, []);
    fireEvent.click(acknowledgeButton());
    await waitFor(() => assert.deepEqual(acknowledgements, [7]));
  });

  test("refused secrets show an error and keep acknowledgement disabled", async () => {
    globalThis.__firstRunApi.secrets = async () => {
      throw { response: { status: 403, data: { message: "Synthetic refusal" } } };
    };
    show(createElement(ui.FirstRunCredentials, { application }));
    await screen.findByText("Synthetic refusal");
    assert.equal(acknowledgeButton().disabled, true);
  });

  test("without secret keys the card stays hidden even if the API returns curated rows", async () => {
    const view = credentials([{ label: "username", value: "admin" }], { ...application, container_secret_keys: [] });
    await waitFor(() => assert.equal(reads.length, 1));
    assert.equal(view.container.textContent, "");
  });
});
