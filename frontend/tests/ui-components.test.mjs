import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, describe, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync(new URL("../messages/en.json", import.meta.url), "utf8"));
let ui;

before(async () => {
  ui = await loadComponent("tests/support/ui-harness.jsx", {
    "@/lib/api/client": "tests/support/ui-api-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});

afterEach(() => {
  cleanup();
  delete globalThis.__toasts;
  delete globalThis.__refreshes;
  delete globalThis.__plainRefreshes;
});

function show(Component, props) {
  const wrapper = ({ children }) => createElement(ui.Providers, { messages }, children);
  const view = render(createElement(Component, props), { wrapper });
  return (changes) => view.rerender(createElement(Component, { ...props, ...changes }));
}

const button = (name) => screen.getByRole("button", { name });
const fill = (input, value) => fireEvent.change(input, { target: { value } });

describe("Read failures", () => {
  test("a permission error explains who can help and lets the user retry", () => {
    show(ui.LoadFailed, { status: 403, description: "No databases yet", message: "Database access denied." });
    const alert = within(screen.getByRole("alert"));
    assert.ok(alert.getByText("You do not have access"));
    assert.ok(alert.getByText(/Ask an administrator/));
    assert.ok(alert.getByText("Database access denied."));
    assert.ok(alert.getByText("Error 403"));
    assert.equal(alert.queryByText("No databases yet"), null);
    fireEvent.click(alert.getByRole("button", { name: "Try again" }));
    assert.equal(globalThis.__plainRefreshes, 1);
  });

  test("offline, invalid response and rate limit errors give different advice", () => {
    const update = show(ui.LoadFailed, { failure: "network" });
    assert.ok(screen.getByText("Could not reach the server"));
    assert.ok(screen.getByText(/It may be restarting/));
    update({ failure: "shape", status: 200 });
    assert.ok(screen.getByText("The panel could not read this"));
    assert.ok(screen.getByText(/not the shape this page expects/));
    update({ failure: null, status: 429 });
    assert.ok(screen.getByText("Too many requests"));
    assert.ok(screen.getByText(/Wait a moment and try again/));
    assert.equal(screen.queryByText("Error 429"), null);
  });

  test("an unknown certificate is not labeled as an unsecured site", () => {
    const update = show(ui.DomainsSslTabs, { sslStatus: "unknown" });
    assert.ok(screen.getByLabelText("Certificate status unknown"));
    assert.equal(screen.queryByLabelText("Not secured"), null);
    update({ sslStatus: "none" });
    assert.ok(screen.getByLabelText("Not secured"));
    update({ sslStatus: "active" });
    assert.ok(screen.getByLabelText("Secured over HTTPS"));
  });
});

describe("Settings controls", () => {
  test("read-only settings hide save and discard even with unsaved changes", () => {
    show(ui.CardSaveFooter, { dirty: true, saveReason: ui.DENIED, onDiscard() {} });
    assert.equal(screen.queryByRole("button"), null);
    assert.equal(screen.queryByText("Not saved yet"), null);
  });

  test("the save footer explains a blocked save and prevents edits while saving", (t) => {
    const onSave = t.mock.fn();
    const onDiscard = t.mock.fn();
    const update = show(ui.CardSaveFooter, { showReason: true, saveReason: "No changes to save", onSave, onDiscard });
    assert.ok(screen.getByText("No changes to save"));
    assert.ok(button("Save").disabled);
    fireEvent.click(button("Save"));
    assert.equal(onSave.mock.callCount(), 0);

    update({ dirty: true, saveReason: null });
    assert.ok(screen.getByText("Not saved yet"));
    fireEvent.click(button("Save"));
    assert.equal(onSave.mock.callCount(), 1);
    update({ dirty: true, saveReason: null, saving: true, savingNote: "Applying settings" });
    assert.ok(screen.getByText("Applying settings"));
    assert.equal(screen.queryByText("Not saved yet"), null);
    assert.ok(button("Saving…").disabled);
    assert.ok(button("Discard").disabled);
    fireEvent.click(button("Discard"));
    assert.equal(onDiscard.mock.callCount(), 0);
  });

  test("an info hint opens on keyboard focus and closes on blur without taking focus", async (t) => {
    const media = window.matchMedia;
    t.mock.method(window, "matchMedia", (query) => ({ ...media(query), matches: query === "(hover: hover)" }));
    show(ui.InfoHint, { label: "About retention", children: "How many copies to keep" });
    const trigger = button("About retention");
    assert.equal(screen.queryByRole("dialog"), null);
    fireEvent.keyDown(document.body, { key: "Tab" });
    act(() => trigger.focus());
    const hint = await screen.findByRole("dialog");
    assert.ok(within(hint).getByText("How many copies to keep"));
    assert.equal(document.activeElement, trigger);
    act(() => trigger.blur());
    await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  });
});

describe("Database and backup actions", () => {
  test("MongoDB shows Collections instead of Tables with the same count", () => {
    const update = show(ui.DatabaseTabs, {
      mongo: true, initial: "tables", counts: { users: 1, exports: 0 }, tablesBadge: 5, tables: "Products",
    });
    assert.ok(screen.getByRole("tab", { name: /^Collections\s*5$/, selected: true }));
    assert.ok(screen.getByText("Products"));
    assert.equal(screen.queryByRole("tab", { name: /Tables/ }), null);
    update({ mongo: false });
    assert.ok(screen.getByRole("tab", { name: /^Tables\s*5$/, selected: true }));
  });

  test("Backups is requested when first opened, and its answer doesn't pull back someone who moved on", (t) => {
    const asked = [];
    globalThis.__routerReplace = (href) => asked.push(href);
    t.after(() => delete globalThis.__routerReplace);
    const props = { counts: { users: 1, exports: null }, overview: "Facts", users: "People", tables: "Rows", exports: null, backups: null };
    const update = show(ui.DatabaseTabs, props);
    const open = (name) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
    open(/^Backups/);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /tab=backups/);
    assert.ok(screen.getByRole("tabpanel").querySelector("[aria-busy=true]"));
    open(/^Users/);
    update({ initial: "backups", backups: "Copies" });
    assert.ok(screen.getByText("People"));
    open(/^Backups/);
    assert.ok(screen.getByText("Copies"));
    assert.equal(asked.length, 1);
    // A link to another tab still switches to it.
    update({ initial: "users", backups: "Copies" });
    assert.ok(screen.getByText("People"));
  });

  test("deleting a database names the affected site and requires the exact database name", async (t) => {
    const request = Promise.withResolvers();
    const remove = t.mock.method(ui.api, "delete", () => request.promise);
    const close = t.mock.fn();
    show(ui.DeleteDatabaseDialog, {
      database: { id: 7, name: "orders", application_id: 4, users_count: 2 },
      application: { name: "Bookshop" }, open: true, onOpenChange: close,
    });
    assert.ok(screen.getByRole("alertdialog", { name: "Delete orders?" }));
    assert.ok(screen.getByText(/Bookshop uses this database and will stop working/));
    assert.ok(screen.getByText(/its data and 2 users are deleted/));
    const input = screen.getByRole("textbox", { name: "Type this to confirm" });
    assert.equal(input.value, "");
    fill(input, "Orders");
    assert.ok(button("Delete database").disabled);
    fireEvent.click(button("Delete database"));
    assert.equal(remove.mock.callCount(), 0);

    fill(input, "orders");
    assert.equal(button("Delete database").disabled, false);
    // Advance past the dialog's accidental double-click guard.
    const later = Date.now() + 500;
    t.mock.method(Date, "now", () => later);
    fireEvent.click(button("Delete database"));
    assert.deepEqual(remove.mock.calls.map((call) => call.arguments), [["/databases/7"]]);
    assert.ok(button("Deleting…").disabled);
    assert.ok(button("Cancel").disabled);
    await act(async () => request.reject(new Error("unavailable")));
    assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: messages.databases.delete.failed }]);
    assert.equal(close.mock.callCount(), 0);
    assert.equal(button("Delete database").disabled, false);
  });

  test("a staging push starts with files only and requires the production domain", () => {
    show(ui.PushStagingDialog, {
      appId: 4, production: { domain: "shop.example.com" }, staging: { domain: "test.example.com" }, open: true,
    });
    assert.ok(screen.getByRole("radio", { name: "Files only", checked: true }));
    assert.equal(screen.queryByRole("checkbox"), null);
    assert.equal(screen.getByRole("link", { name: "take a backup first" }).getAttribute("href"), "/applications/4/backups");
    const input = screen.getByRole("textbox", { name: "Type this to confirm" });
    fill(input, "test.example.com");
    assert.ok(button("Push to production").disabled);
    fill(input, "shop.example.com");
    assert.equal(button("Push to production").disabled, false);
  });

  test("staging enables a backup by default and warns before replacing the database without a copy", () => {
    show(ui.PushStagingDialog, {
      appId: 4, production: { domain: "shop.example.com" }, staging: { domain: "test.example.com" },
      open: true, canBackUp: true,
    });
    assert.ok(screen.getByRole("checkbox", { name: "Back up the live application first", checked: true }));
    assert.equal(screen.queryByRole("switch"), null);
    fireEvent.click(screen.getByRole("radio", { name: "Database only" }));
    const safety = screen.getByRole("switch", { name: /Create a copy of the production database first/, checked: true });
    assert.equal(screen.queryByText(/Without a copy/), null);
    fireEvent.click(safety);
    assert.ok(screen.getByText(/Without a copy, this can't be undone/));
  });

  test("only authorized users can download verified backups, and in-progress backups stay disabled", () => {
    const backup = { id: 2, status: "verified" };
    const update = show(ui.DownloadBackupButton, { backup, canDownload: false });
    const label = messages.backups.download.label;
    assert.equal(screen.queryByRole("button", { name: label }), null);
    update({ canDownload: true });
    assert.equal(button(label).disabled, false);
    for (const status of ["running", "verifying", "failed"]) {
      update({ canDownload: true, backup: { ...backup, status } });
      assert.ok(button(label).disabled, status);
    }
  });
});

describe("Storage connections", () => {
  const destination = { id: 5, name: "Nightly copies", provider: "s3", config: { bucket: "archive" }, has_credentials: true };

  test("view-only users see the storage failure but cannot test or replace credentials", () => {
    show(ui.DestinationCard, {
      destination: { ...destination, status: "failed", last_test_error: "invalid_credentials", last_tested_at_human: "today" },
      canManage: false,
    });
    assert.ok(screen.getByText("Nightly copies"));
    assert.ok(screen.getByText(/the credentials were rejected/));
    assert.equal(screen.queryByRole("button", { name: "Test" }), null);
    assert.equal(screen.queryByRole("button", { name: "Replace credentials" }), null);
  });

  test("a storage test that never ran does not suggest replacing valid credentials", async (t) => {
    const post = t.mock.method(ui.api, "post", async () => { throw new Error("offline"); });
    const { testFailed, testNotRun } = messages.storage.row;
    const probe = () => ui.probeDestination(destination.id, testFailed, testNotRun);
    const update = show(ui.DestinationCard, { destination, canManage: true, result: await probe() });
    assert.ok(screen.getByText(testNotRun));
    assert.equal(screen.queryByRole("button", { name: "Replace credentials" }), null);

    post.mock.mockImplementation(async () => ({ data: { test: { success: false, message: "Credentials rejected" } } }));
    update({ result: await probe() });
    assert.ok(screen.getByText("Credentials rejected"));
    assert.ok(button("Replace credentials"));
    update({ testing: true });
    assert.ok(button("Test").disabled);
    assert.ok(screen.getByText("Checking the connection…"));
    assert.equal(screen.queryByRole("button", { name: "Replace credentials" }), null);
  });
});

describe("Git accounts", () => {
  const provider = {
    name: "github", title: "GitHub", fields: [{ name: "token", type: "password", label: "Access token", required: true }],
  };

  function connect(props) {
    show(ui.ConnectForm, { provider, open: true, ...props });
    fill(screen.getByRole("textbox", { name: /Name/ }), "Work");
    fill(screen.getByLabelText(/Access token/), "example-token");
    fireEvent.click(button("Connect"));
  }

  test("an existing Git account uses the saved label and is not announced as new", async (t) => {
    const request = Promise.withResolvers();
    t.mock.method(ui.api, "post", () => request.promise);
    const connected = t.mock.fn();
    connect({ onAccountConnected: connected });
    assert.ok((await screen.findByRole("button", { name: "Checking with GitHub…" })).disabled);
    assert.ok(button("Change").disabled);
    await act(async () => request.resolve({ data: { existing: true, git_account: { id: 12, label: "Team" } } }));
    assert.deepEqual(connected.mock.calls[0].arguments, [{ id: 12, label: "Team", provider: "github" }]);
    assert.deepEqual(globalThis.__toasts, [{ kind: "info", message: "This git account is already connected as “Team”." }]);
  });

  test("Git token rejection is distinguished from a service error on retry", async (t) => {
    const respond = t.mock.method(ui.api, "post", async () => {
      throw Object.assign(new Error(), { response: { status: 422, data: {} } });
    });
    connect();
    assert.ok(await screen.findByText(/GitHub rejected this token/));
    respond.mock.mockImplementation(async () => {
      throw Object.assign(new Error(), { response: { status: 500, data: { message: "Server Error" } } });
    });
    fireEvent.click(button("Connect"));
    assert.ok(await screen.findByText("The account could not be connected."));
    assert.equal(screen.queryByText(/GitHub rejected this token/), null);
    assert.equal(button("Connect").disabled, false);
  });
});

describe("Database installation warnings", () => {
  const idle = [{ engine: "mariadb", install_status: null }, { engine: "mongodb", install_status: null }];
  const installing = (engine) => [{ engine, install_status: "installing" }];

  test("idle and empty engine lists show neither warning", () => {
    const { result, rerender } = renderHook(ui.useEngineInstallPolling, { initialProps: idle });
    assert.equal(result.current.slow, false);
    assert.equal(result.current.pollIssue, false);
    rerender([]);
    assert.equal(result.current.slow, false);
    assert.equal(result.current.pollIssue, false);
  });

  async function slowInstall(t, engine) {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    t.mock.method(ui.api, "get", async () => { throw new Error("unavailable"); });
    const view = renderHook(ui.useEngineInstallPolling, { initialProps: installing(engine) });
    for (const delay of [5000, 5000, 180000]) await act(async () => t.mock.timers.tick(delay));
    return view;
  }

  test("a long installation with repeated polling failures shows both warnings", async (t) => {
    const { result } = await slowInstall(t, "mysql");
    assert.equal(result.current.slow, true);
    assert.equal(result.current.pollIssue, true);
  });

  test("warnings from a previous installation do not follow the next engine", async (t) => {
    const { result, rerender } = await slowInstall(t, "mariadb");
    assert.equal(result.current.slow, true);
    assert.equal(result.current.pollIssue, true);
    rerender(installing("mysql"));
    assert.equal(result.current.slow, false);
    assert.equal(result.current.pollIssue, false);
  });
});

test("a logo of any shape is capped in height and width, and the collapsed sidebar uses the icon", async () => {
  const { createElement } = await import("react");
  const { cleanup, render } = await import("@testing-library/react");
  const branding = { name: "Acme", logo: "/logo.png", logo_dark: "/dark.png", icon: "/icon.png", icon_dark: "/icon-dark.png" };
  globalThis.__branding = branding;
  const { Logo } = await loadComponent("components/logo.jsx", { "@/hooks/use-branding": "tests/support/branding-stub.js" });
  const images = (props) => {
    cleanup();
    return [...render(createElement(Logo, props)).container.querySelectorAll("img")];
  };
  for (const [props, height, width] of [[{}, "h-10", "w-[170px]"], [{ size: "card" }, "h-11", "w-48"]]) {
    for (const image of images(props)) {
      for (const name of [height, width, "max-w-full", "object-contain"]) assert.ok(image.classList.contains(name), name);
      assert.equal(image.classList.contains("w-auto"), false);
    }
  }
  assert.deepEqual(images({}).map((image) => image.getAttribute("src")), ["/logo.png", "/dark.png"]);
  assert.deepEqual(images({ size: "icon" }).map((image) => image.getAttribute("src")), ["/icon.png", "/icon-dark.png"]);
  cleanup();
  delete globalThis.__branding;
});
