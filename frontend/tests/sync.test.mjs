import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { installDom, loadComponent } from "./support/dom.mjs";
import { syncItemName } from "../lib/server/sync-names.js";
import { syncRunResponseSchema, syncRunSchema } from "../lib/schemas/sync.js";
import { serverSnapshot } from "../lib/sync/server-snapshot.js";

installDom();
const { createElement } = await import("react");
const { cleanup, render, screen, fireEvent, act } = await import("@testing-library/react");
const { Providers, SyncPanel, SyncResults, AdoptDialog, ignoreKeySet, typesPresent, api } =
  await loadComponent("tests/support/sync-harness.jsx", {
    "@/lib/api/client": "tests/support/sync-client-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
afterEach(() => {
  cleanup();
  for (const method of Object.values(api)) method.mock.resetCalls();
  globalThis.__toasts = [];
});

const dictionaries = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

test("sync keys split into a readable name and a quiet detail line", () => {
  assert.deepEqual(syncItemName({ resource_type: "database_user", resource_key: "mariadb:qa_adopt_u@localhost:qa_shop" }),
    { kind: "dbUser", user: "qa_adopt_u", database: "qa_shop", detail: "MariaDB · localhost" });
  assert.deepEqual(syncItemName({ resource_type: "ssh_key", resource_key: "qa:SHA256:abc" }), { kind: "sshKey", user: "qa", detail: "SHA256:abc" });
  assert.equal(syncItemName({ resource_type: "ssh_key", resource_key: "qa:unparsed:1a2b3c4d" }), null);
  assert.deepEqual(syncItemName({ resource_type: "cronjob", resource_key: "qa:nightly-backup" }), { kind: "cronjob", name: "nightly-backup", owner: "qa" });
  assert.deepEqual(syncItemName({ resource_type: "worker", resource_key: "shop.example.com:queue" }), { kind: "worker", name: "queue", owner: "shop.example.com" });
  assert.equal(syncItemName({ resource_type: "application", resource_key: "shop.example.com" }), null);
});

test("sync item names are translated with their user and database placeholders", () => {
  for (const locale of locales) {
    const names = dictionaries[locale].sync.results.names;
    for (const key of ["dbUser", "sshKey", "cronjob", "worker"]) assert.ok(names[key], `${locale} ${key}`);
    assert.match(names.dbUser, /\{user\}/);
    assert.match(names.dbUser, /\{database\}/);
  }
});

test("every sync outcome has an explanation in every locale", () => {
  for (const locale of locales) {
    const hints = dictionaries[locale].sync.outcomeHints;
    for (const k of ["found", "adopted", "skipped", "failed"]) assert.ok(hints[k], `${locale} ${k}`);
  }
});

// PHP serializes empty totals as [] and populated totals as an object keyed by resource type.
const FRESH_RUN = {
  sync: {
    id: 1,
    mode: "preview",
    status: "pending",
    finished: false,
    finished_at: null,
    options: { only: [], include_firewall: false, include_ignored: false },
    started_at: null,
    totals: [],
  },
};

test("a fresh run's empty totals parse", () => {
  const parsed = syncRunResponseSchema.safeParse(FRESH_RUN);
  assert.equal(parsed.success, true, parsed.error?.issues?.[0]?.message);
  assert.equal(parsed.data.sync.id, 1);
  assert.equal(parsed.data.sync.status, "pending");
});

test("empty totals arrive as an object, not an array", () => {
  const { totals } = syncRunResponseSchema.parse(FRESH_RUN).sync;
  assert.deepEqual(totals, {});
  assert.equal(Array.isArray(totals), false);
});

test("totals keyed by resource type still parse", () => {
  const run = syncRunSchema.parse({
    ...FRESH_RUN.sync,
    status: "completed",
    finished: true,
    totals: { application: { found: 3, adopted: 0, skipped: 1, failed: 0 } },
  });

  assert.equal(run.totals.application.found, 3);
  assert.equal(run.totals.application.skipped, 1);
});

test("a per-type total fills in the counters it omits", () => {
  const run = syncRunSchema.parse({ ...FRESH_RUN.sync, totals: { cronjob: { found: 2 } } });

  assert.deepEqual(run.totals.cronjob, { found: 2, adopted: 0, skipped: 0, failed: 0 });
});

test("an item whose evidence is an empty array survives", () => {
  const run = syncRunSchema.parse({
    ...FRESH_RUN.sync,
    items: [
      { id: 7, resource_type: "cronjob", resource_key: "0 3 * * * /usr/bin/foo", evidence: [] },
      { id: 8, resource_type: "application", resource_key: "example.com", evidence: { path: "/var/www" } },
    ],
  });

  assert.equal(run.items.length, 2);
  assert.deepEqual(run.items[0].evidence, {});
  assert.equal(run.items[1].evidence.path, "/var/www");
});

const run = { id: 1, status: "completed", finished: true, totals: { application: { found: 2 } } };
const items = [
  { id: 1, action: "skipped", model_id: null },
  { id: 2, action: "found", model_id: null },
];
const ignores = [{ resource_type: "application", resource_key: "old.example.com" }];

test("identical data in new objects produces the same snapshot", () => {
  // Comparing object identities would restart the scan on every poll.
  assert.equal(
    serverSnapshot(run, items, ignores),
    serverSnapshot(
      { ...run, totals: { application: { found: 2 } } },
      items.map((item) => ({ ...item })),
      ignores.map((ignore) => ({ ...ignore })),
    ),
  );
});

test("a row the browser has never seen changes the snapshot", () => {
  const withNew = [...items, { id: 3, action: "found", model_id: null }];
  assert.notEqual(serverSnapshot(run, items, ignores), serverSnapshot(run, withNew, ignores));
});

test("a row that changed underneath us changes the snapshot", () => {
  const adopted = [items[0], { id: 2, action: "adopted", model_id: 7 }];
  assert.notEqual(serverSnapshot(run, items, ignores), serverSnapshot(run, adopted, ignores));
});

test("a run that progressed changes the snapshot", () => {
  for (const changed of [
    { ...run, id: 2 },
    { ...run, status: "running" },
    { ...run, finished: false },
    { ...run, totals: { application: { found: 3 } } },
  ]) {
    assert.notEqual(
      serverSnapshot(run, items, ignores),
      serverSnapshot(changed, items, ignores),
      `${JSON.stringify(changed)} was treated as unchanged`,
    );
  }
});

test("ignoring something elsewhere changes the snapshot", () => {
  assert.notEqual(serverSnapshot(run, items, ignores), serverSnapshot(run, items, []));
  assert.notEqual(
    serverSnapshot(run, items, ignores),
    serverSnapshot(run, items, [{ resource_type: "system_user", resource_key: "old.example.com" }]),
  );
});

test("a server without a scan has a stable empty snapshot", () => {
  assert.equal(serverSnapshot(null, [], []), serverSnapshot(null, [], []));
  assert.equal(serverSnapshot(undefined, undefined, undefined), serverSnapshot(null, [], []));
});

const account = { id: 1, resource_type: "system_user", resource_key: "alex", action: "found" };
const site = { id: 2, resource_type: "application", resource_key: "shop.example.com", action: "found" };
const rule = { id: 3, resource_type: "firewall_rule", resource_key: "443/tcp", action: "found" };
const preview = { ...run, mode: "preview", totals: { system_user: { found: 1 }, application: { found: 1 } } };

async function showPanel(props = {}) {
  api.get.mock.mockImplementation(async () => ({ data: { sync: props.run ?? preview } }));
  await act(async () => {
    render(createElement(SyncPanel, { run: preview, items: [account, site], ignores: [], canManage: true, ...props }), {
      wrapper: Providers,
    });
  });
}

function choose(items, { dismissed = [], onConfirm } = {}) {
  render(createElement(AdoptDialog, {
    open: true, items, typesPresent: typesPresent(items), ignoredKeys: ignoreKeySet(dismissed), onConfirm,
  }), { wrapper: Providers });
}

test("viewers can inspect completed scans and dismissed items without editing them", async () => {
  await showPanel({ canManage: false, ignores: [site] });
  assert.ok(screen.getByText(site.resource_key));
  assert.ok(screen.getByText("Dismissed — this won't be added"));
  assert.ok(screen.getByRole("button", { name: "Refresh" }));
  assert.equal(screen.queryByRole("button", { name: /Scan again|Add to the panel|Dismiss alex|Undo dismissing/ }), null);
  fireEvent.click(screen.getByRole("button", { name: "Dismissed (1)" }));
  assert.ok(screen.getByRole("dialog", { name: "Dismissed items" }));
  assert.equal(screen.queryByRole("button", { name: /Undo dismissing/ }), null);
});

test("a queued scan only says it is scanning after the worker starts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await showPanel({ run: FRESH_RUN.sync, items: [] });
  assert.ok(screen.getByText("Scan waiting in the queue"));
  assert.equal(screen.queryByText(dictionaries.en.sync.summary.scanning), null);
  assert.equal(screen.queryByText("Nothing found yet"), null);
  assert.equal(screen.getByRole("button", { name: "Scan again" }).disabled, true);
  api.get.mock.mockImplementationOnce(async () => ({ data: {
    sync: { ...FRESH_RUN.sync, status: "running", started_at: "18-12-2026 20:46:17" },
  } }));
  await act(async () => t.mock.timers.tick(2000));
  assert.ok(screen.getByText(dictionaries.en.sync.summary.scanning));
  assert.equal(screen.queryByText("Scan waiting in the queue"), null);
});

test("everyone sees the stalled scan warning but only managers can scan again", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  async function stall(canManage) {
    await showPanel({ run: FRESH_RUN.sync, items: [], canManage });
    await act(async () => t.mock.timers.tick(10 * 60 * 1000 + 1));
    assert.ok(screen.getByText(dictionaries.en.sync.stalled));
    return screen.queryAllByRole("button", { name: "Scan again" });
  }

  const viewerActions = await stall(false);
  for (const action of viewerActions) await act(async () => fireEvent.click(action));
  assert.equal(api.post.mock.callCount(), 0);
  assert.equal(viewerActions.length, 0);

  cleanup();
  const managerActions = await stall(true);
  api.post.mock.mockImplementationOnce(async () => ({ data: FRESH_RUN }));
  await act(async () => fireEvent.click(managerActions.find((action) => !action.disabled)));
  assert.equal(api.post.mock.callCount(), 1);
  assert.equal(api.post.mock.calls[0].arguments[0], "/server/sync");
  assert.equal(api.post.mock.calls[0].arguments[1].mode, "preview");
  assert.equal(screen.queryByText(dictionaries.en.sync.stalled), null);
});

test("a scan previews firewall rules and allows a retry when it cannot start", async () => {
  const request = Promise.withResolvers();
  api.post.mock.mockImplementationOnce(() => request.promise);
  await showPanel({ run: null, items: [] });
  const start = screen.getByRole("button", { name: "Scan the server" });
  fireEvent.click(start);
  assert.equal(start.disabled, true);
  assert.deepEqual(api.post.mock.calls[0].arguments, ["/server/sync", {
    mode: "preview", only: [], include_firewall: true, include_ignored: false,
  }]);
  await act(async () => request.reject(new Error("unavailable")));
  assert.equal(start.disabled, false);
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "Couldn't start the scan." }]);
});

test("firewall rules require an explicit choice before they count or get submitted", async () => {
  let selection;
  choose([account, rule], { onConfirm: (value) => { selection = value; } });
  assert.ok(screen.getByRole("alertdialog", { name: "Add these to the panel?" }));
  const firewall = screen.getByRole("checkbox", { name: "Also add firewall rules" });
  assert.equal(firewall.getAttribute("aria-checked"), "false");
  assert.ok(screen.getByText(/could close the port you connect on/));
  assert.ok(screen.getByRole("button", { name: "Add 1 thing" }));
  fireEvent.click(firewall);
  assert.ok(screen.getByText("2 things will be added across 2 types."));
  assert.equal(selection, undefined);
  await new Promise((resolve) => setTimeout(resolve, 450)); // ConfirmDialog ignores clicks during opening.
  fireEvent.click(screen.getByRole("button", { name: "Add 2 things" }));
  assert.deepEqual(selection, { only: ["system_user", "firewall_rule"], includeFirewall: true });
});

test("dismissed resources are excluded from the total and cannot be added on their own", () => {
  choose([account, site], { dismissed: [account] });
  assert.ok(screen.getByText("1 dismissed item will be left alone."));
  assert.ok(screen.getByRole("button", { name: "Add 1 thing" }));
  assert.equal(screen.queryByRole("checkbox", { name: "Also add firewall rules" }), null);
  fireEvent.click(screen.getByRole("checkbox", { name: /Applications/ }));
  assert.ok(screen.getByText("Nothing will be added."));
  assert.equal(screen.getByRole("button", { name: "Add to the panel" }).disabled, true);
});

test("deselecting a required account warns that its application will be skipped", () => {
  choose([account, site]);
  fireEvent.click(screen.getByRole("checkbox", { name: /System users/ }));
  assert.ok(screen.getByText("Applications need System users too, or they're skipped."));
  assert.ok(screen.getByText("Nothing will be added."));
  assert.equal(screen.getByRole("button", { name: "Add to the panel" }).disabled, true);
});

test("search and resource filters combine and can be cleared together", async () => {
  await showPanel();
  fireEvent.click(screen.getByRole("button", { name: /^Applications\s*1$/ }));
  assert.ok(screen.getByText("Showing 1 of 2"));
  assert.equal(screen.queryByText("alex"), null);
  const search = screen.getByPlaceholderText("Search by name");
  fireEvent.change(search, { target: { value: "alex" } });
  assert.ok(screen.getByText("Nothing matches"));
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  assert.equal(search.value, "");
  assert.ok(screen.getByText("alex"));
  assert.ok(screen.getByText(site.resource_key));
});

test("a pending dismissal cannot be repeated and the saved item can be restored", async () => {
  const request = Promise.withResolvers();
  api.post.mock.mockImplementationOnce(() => request.promise);
  api.delete.mock.mockImplementationOnce(async () => ({}));
  await showPanel();
  const dismiss = screen.getByRole("button", { name: "Dismiss alex" });
  fireEvent.click(dismiss);
  assert.equal(dismiss.disabled, true);
  fireEvent.click(dismiss);
  assert.equal(api.post.mock.callCount(), 1);
  await act(async () => request.resolve({ data: { ignore: { id: 71 } } }));
  assert.ok(screen.getByText("Dismissed — this won't be added"));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Undo dismissing alex" })));
  assert.deepEqual(api.delete.mock.calls[0].arguments, ["/server/sync/ignores/71"]);
  assert.ok(screen.getByRole("button", { name: "Dismiss alex" }));
});

test("each scan outcome has a readable status and explanation", () => {
  const results = [account, { ...site, action: "adopted" }, { ...rule, action: "skipped" }, {
    id: 4, resource_type: "application", resource_key: "old.example.com", action: "failed", reason: "Missing files",
  }];
  render(createElement(SyncResults, { items: results, ignoredKeys: new Set(), canManage: false }), { wrapper: Providers });
  const rows = screen.getAllByRole("row").slice(1);
  assert.equal(rows.length, 4);
  assert.match(rows[0].textContent, /Found.*Can be added to the panel/);
  assert.match(rows[1].textContent, /Added.*Now in the panel/);
  assert.match(rows[2].textContent, /Skipped.*Left alone on purpose/);
  assert.match(rows[3].textContent, /Missing files.*Failed.*Couldn't be added/);
});
