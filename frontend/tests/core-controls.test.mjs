import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, describe, test } from "node:test";
import { readErrorBody } from "../lib/api/error-body.js";
import { RequestFailedError, requestFailureProps } from "../lib/api/request-failed.js";
import { backupStartedWithin, markBackupStarted } from "../lib/backups/just-started.js";
import { applicationSchema } from "../lib/schemas/application.js";
import { LIST_PER_PAGE_OPTIONS, PER_PAGE_COOKIE } from "../lib/schemas/list.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement: el } = await import("react");
const { act, cleanup, fireEvent, render, renderHook, screen, within } = await import("@testing-library/react");
const { usePendingKeys } = await import("../hooks/use-pending-keys.js");
const messages = JSON.parse(readFileSync(new URL("../messages/en.json", import.meta.url), "utf8"));
let panel;

before(async () => {
  panel = await loadComponent("tests/support/core-harness.jsx", {
    "@/lib/api/server-metrics": "tests/support/core-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  document.cookie = `${PER_PAGE_COOKIE}=; path=/; max-age=0`;
  panel.killProcess.mock.resetCalls();
  delete globalThis.__toasts;
});

function mount(Component, props) {
  const wrapper = ({ children }) => el(panel.Providers, { messages }, children);
  return render(el(Component, props), { wrapper });
}

const button = (name) => screen.getByRole("button", { name });

function allowConfirmation(t) {
  // A newly opened confirmation ignores clicks that could have opened it.
  const later = Date.now() + 500;
  t.mock.method(Date, "now", () => later);
}

describe("Application origins", () => {
  const recipe = { kind: "recipe", recipe: { slug: "ghost", title: "Ghost", version: 1, deprecated: false }, image: null };
  const origins = [
    [recipe, "One-click app", "Installed from the tested Ghost recipe (version 1)."],
    [{ kind: "image", image: "nginx:1.27" }, "Docker image", "Deployed from the image nginx:1.27."],
    [{ kind: "compose" }, "Docker Compose", "Runs the compose file you provided."],
  ];

  for (const [origin, label, tooltip] of origins) {
    test(`${label} has a neutral badge with a label and icon`, () => {
      mount(panel.ApplicationOriginBadge, { origin });
      const badge = screen.getByLabelText(label);
      assert.equal(badge.dataset.variant, "muted");
      assert.equal(badge.dataset.slot, "badge");
      assert.equal(badge.textContent, label);
      assert.ok(badge.querySelector("svg.size-3"));
    });

    test(`${label} explains its source on keyboard focus`, async () => {
      mount(panel.ApplicationOriginBadge, { origin });
      fireEvent.focus(screen.getByLabelText(label));
      assert.equal((await screen.findByRole("tooltip")).textContent, tooltip);
    });
  }

  for (const origin of [undefined, null, { kind: "other" }, { kind: "future" }]) {
    test(`no badge is shown for ${origin?.kind ?? String(origin)} origin`, () => {
      const { container } = mount(panel.ApplicationOriginBadge, { origin });
      assert.equal(container.textContent, "");
      assert.equal(container.querySelector('[data-slot="badge"]'), null);
    });
  }

  test("the compact origin badge keeps a focusable accessible label", () => {
    mount(panel.ApplicationOriginBadge, { origin: recipe, compact: true });
    const badge = screen.getByLabelText("One-click app");
    assert.equal(badge.tabIndex, 0);
    assert.equal(badge.querySelector("span").className, "hidden sm:inline");
  });

  test("the application schema preserves origin metadata and defaults recipe deprecation", () => {
    const base = { id: 1, name: "Ghost", site_type: "ghost" };
    const parse = (origin) => applicationSchema.parse({ ...base, origin }).origin;
    assert.deepEqual(parse(recipe), recipe);
    assert.equal(parse({ kind: "recipe", recipe: { slug: "ghost", title: "Ghost", version: 1 } }).recipe.deprecated, false);
    assert.equal(parse({ kind: "future", recipe: null, image: null }).kind, "other");
    assert.equal(applicationSchema.parse(base).origin, undefined);
    assert.equal(parse(null), null);
  });
});

describe("Submit buttons", () => {
  const pressKeepsFocus = (name) => !fireEvent.mouseDown(button(name));

  test("pressing Save keeps focus in the field until the click", () => {
    mount("form", {
      children: [el("input", { key: "field" }), el(panel.Button, { key: "save", type: "submit" }, "Save")],
    });
    const field = screen.getByRole("textbox");
    field.focus();
    assert.equal(pressKeepsFocus("Save"), true);
    assert.equal(document.activeElement, field);
  });

  test("ordinary buttons allow focus on press", () => {
    mount("form", {
      children: [el(panel.Button, { key: "discard", type: "button" }, "Discard"), el(panel.Button, { key: "plain" }, "Plain")],
    });
    assert.equal(pressKeepsFocus("Discard"), false);
    assert.equal(pressKeepsFocus("Plain"), false);
  });

  test("a submit button still calls its own mouse handler", (t) => {
    const onMouseDown = t.mock.fn();
    mount(panel.Button, { type: "submit", onMouseDown, children: "Save" });
    pressKeepsFocus("Save");
    assert.equal(onMouseDown.mock.callCount(), 1);
  });

  test("a click submits the form exactly once", (t) => {
    const onSubmit = t.mock.fn((event) => event.preventDefault());
    mount("form", { onSubmit, children: el(panel.Button, { type: "submit" }, "Save") });
    const save = button("Save");
    fireEvent.mouseDown(save);
    fireEvent.mouseUp(save);
    fireEvent.click(save);
    assert.equal(onSubmit.mock.callCount(), 1);
  });
});

describe("Permissions and confirmations", () => {
  const process = { pid: 141, command: "/usr/bin/postgres -D data", user: "postgres", stoppable: true };

  test("only managers can follow the Create application link", () => {
    const { rerender } = mount(panel.CreateApplicationButton, { canManage: false });
    assert.equal(screen.queryByRole("link"), null);
    rerender(el(panel.CreateApplicationButton, { canManage: true }));
    assert.equal(screen.getByRole("link", { name: "Create application" }).getAttribute("href"), "/applications/create");
  });

  test("viewers cannot stop processes and managers can inspect a protected process's reason", async () => {
    const { rerender } = mount(panel.KillProcessButton, { process, canManage: false });
    assert.equal(screen.queryByRole("button", { name: "Stop this process" }), null);
    const reason = "This process runs the panel.";
    rerender(el(panel.KillProcessButton, { process: { ...process, stoppable: false, reason }, canManage: true }));
    const stop = button("Stop this process");
    assert.equal(stop.disabled, true);
    fireEvent.focus(stop.closest('[tabindex="0"]'));
    assert.equal((await screen.findByRole("tooltip")).textContent, reason);
    assert.equal(panel.killProcess.mock.callCount(), 0);
  });

  test("stopping a database asks for confirmation and cancelling sends no signal", () => {
    mount(panel.KillProcessButton, { process, canManage: true });
    fireEvent.click(button("Stop this process"));
    const dialog = screen.getByRole("alertdialog", { name: "Stop postgres?" });
    assert.match(dialog.textContent, /process 141 \(postgres\)/);
    assert.match(dialog.textContent, /PostgreSQL database server/);
    assert.match(dialog.textContent, /Cannot be undone/);
    assert.equal(panel.killProcess.mock.callCount(), 0);
    fireEvent.click(button("Cancel"));
    assert.equal(screen.queryByRole("alertdialog"), null);
    assert.equal(panel.killProcess.mock.callCount(), 0);
  });

  test("a confirmed stop disables both actions until the request finishes", async (t) => {
    const pending = Promise.withResolvers();
    panel.killProcess.mock.mockImplementationOnce(() => pending.promise);
    mount(panel.KillProcessButton, { process, canManage: true });
    fireEvent.click(button("Stop this process"));
    allowConfirmation(t);
    fireEvent.click(button("Stop"));
    assert.deepEqual(panel.killProcess.mock.calls.map((call) => call.arguments), [[141, "TERM"]]);
    assert.equal(button("Stop").disabled, true);
    assert.equal(button("Cancel").disabled, true);
    assert.equal(globalThis.__toasts, undefined);
    await act(async () => pending.resolve());
    assert.equal(screen.queryByRole("alertdialog"), null);
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: "postgres stopped" }]);
  });

  test("a failed stop offers a separate force confirmation without sending another signal", async (t) => {
    panel.killProcess.mock.mockImplementationOnce(async () => { throw new Error("Request failed"); });
    mount(panel.KillProcessButton, { process, canManage: true });
    fireEvent.click(button("Stop this process"));
    allowConfirmation(t);
    fireEvent.click(button("Stop"));
    assert.ok(await screen.findByRole("button", { name: "Force stop" }));
    assert.ok(screen.getByText("Unsaved work is lost"));
    assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: messages.serverDashboard.kill.failed }]);
    assert.deepEqual(panel.killProcess.mock.calls.map((call) => call.arguments), [[141, "TERM"]]);
  });

  test("unsaved edits block sign-out until the user chooses to discard them", (t) => {
    const onLeave = t.mock.fn();
    mount(panel.GuardedForm, { dirty: true, onLeave });
    fireEvent.click(button("Sign out"));
    assert.ok(screen.getByRole("alertdialog", { name: "Leave without saving?" }));
    fireEvent.click(button("Stay on this page"));
    assert.equal(screen.queryByRole("alertdialog"), null);
    assert.equal(onLeave.mock.callCount(), 0);
    fireEvent.click(button("Sign out"));
    allowConfirmation(t);
    fireEvent.click(button("Leave and lose changes"));
    assert.equal(onLeave.mock.callCount(), 1);
    assert.equal(screen.queryByRole("alertdialog"), null);
  });
});

describe("Application and session state", () => {
  test("both application indicators show a stopped process instead of Running", () => {
    const application = { status: "active", has_process: true, deployed: true, process: { state: "inactive" } };
    const indicators = (app) => [panel.ApplicationStatusBadge, panel.ApplicationStatusDot].map((Component, key) =>
      el(Component, { key, application: app }),
    );
    const { rerender } = mount("div", { children: indicators(application) });
    assert.equal(screen.getAllByText("Stopped").length, 2);
    assert.equal(screen.queryByText("Running"), null);
    rerender(el("div", null, indicators({ ...application, process: { state: "active" } })));
    assert.equal(screen.getAllByText("Running").length, 2);
    assert.equal(screen.queryByText("Stopped"), null);
  });

  test("the expired session notice leaves the return path available for sign-in", () => {
    const { rerender } = mount(panel.SessionExpiredNote);
    assert.equal(screen.queryByRole("alert"), null);
    panel.rememberPath("/applications/7");
    rerender(el(panel.SessionExpiredNote));
    assert.equal(screen.getByRole("alert").textContent, messages.auth.sessionExpired);
    assert.equal(panel.takeRememberedPath(), "/applications/7");
    rerender(el(panel.SessionExpiredNote));
    assert.equal(screen.queryByRole("alert"), null);
  });

  test("the runtime usage list links each application to its own search", async () => {
    const version = { version: "8.4", in_use_by: 3, sites: ["Shop & Blog", "Docs"], sites_truncated: true };
    mount(panel.UsedByCell, { version, namespace: "php", label: "Used by" });
    assert.equal(screen.queryByRole("link"), null);
    fireEvent.click(button("3 applications"));
    const list = within(await screen.findByRole("list"));
    assert.equal(list.getAllByRole("listitem").length, 2);
    assert.equal(list.getByRole("link", { name: "Shop & Blog" }).getAttribute("href"), "/applications?search=Shop%20%26%20Blog");
    assert.equal(list.getByRole("link", { name: "Docs" }).getAttribute("href"), "/applications?search=Docs");
    assert.ok(screen.getByText("+1 more"));
  });

  test("a newly started backup is remembered in this tab", () => {
    assert.equal(backupStartedWithin(90_000), false);
    markBackupStarted();
    assert.equal(backupStartedWithin(90_000), true);
  });
});

describe("Request failures", () => {
  const url = "https://api.example.test/api/auth/me?next=private";

  test("a network failure offers a retry and keeps request details collapsed", () => {
    const failure = new RequestFailedError({ url, status: null });
    mount(panel.RequestFailedCard, requestFailureProps(failure));
    assert.ok(screen.getByText("Your server is not answering"));
    assert.ok(screen.getByText(/tried to reach api\.example\.test/));
    assert.ok(button("Try again"));
    const summary = screen.getByText("Technical details");
    const details = summary.closest("details");
    assert.equal(details.open, false);
    fireEvent.click(summary);
    assert.equal(details.open, true);
    assert.match(details.textContent, /GET \/api\/auth\/me/);
    assert.ok(within(details).getByText("no reply"));
    assert.ok(within(details).getByText("api.example.test"));
    assert.doesNotMatch(details.textContent, /next=private/);
  });

  test("the failure card quotes the server and warns about debug mode without exposing a trace", async () => {
    const body = await readErrorBody(Response.json({ message: "Could not load the account.", trace: ["private-stack-frame"], file: "private.php" }));
    const failure = new RequestFailedError({ url, status: 500, serverMessage: body.message, debug: body.debug });
    const props = requestFailureProps(failure);
    assert.doesNotMatch(JSON.stringify(props), /private-stack-frame|private\.php/);
    mount(panel.RequestFailedCard, props);
    assert.ok(screen.getByText("Your server returned an error"));
    assert.ok(screen.getByText("Your server said"));
    assert.equal(screen.getByRole("blockquote").textContent, "Could not load the account.");
    assert.ok(screen.getByText(messages.errors.request.debugWarning));
    assert.doesNotMatch(screen.getByRole("alert").textContent, /private-stack-frame|private\.php/);
    fireEvent.click(screen.getByText("Technical details"));
    assert.ok(screen.getByText("500"));
  });

  test("the maintenance card offers retry and copies the recovery command", async (t) => {
    const writeText = t.mock.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    t.after(() => { delete navigator.clipboard; });
    mount(panel.PanelUnavailableCard);
    assert.ok(screen.getByText("The panel is updating"));
    assert.ok(screen.getByText(messages.errors.unavailable.stuck));
    assert.ok(button("Try again"));
    assert.equal(screen.getByRole("code").textContent, "php artisan up");
    await act(async () => fireEvent.click(button("Copy command")));
    assert.deepEqual(writeText.mock.calls.map((call) => call.arguments), [["php artisan up"]]);
  });
});

describe("List controls", () => {
  const pagination = (meta) => mount(panel.DataTablePagination, { meta: { current_page: 1, ...meta } });
  const perPage = () => screen.queryByRole("combobox", { name: "Per page" });
  const pages = () => screen.queryByRole("navigation", { name: "Pages" });

  test("a single page of fifteen rows lets the user switch back to ten", async () => {
    pagination({ total: 15, last_page: 1, per_page: 20 });
    assert.equal(pages(), null);
    assert.equal(perPage().textContent, "20");
    fireEvent.keyDown(perPage(), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: "10" }));
    assert.match(document.cookie, /list_per_page=10/);
  });

  test("fifteen rows at ten per page show a selector and a numbered pager", () => {
    pagination({ total: 15, last_page: 2, per_page: 10 });
    assert.equal(perPage().textContent, "10");
    assert.ok(pages());
    assert.equal(button("Go to page 1").getAttribute("aria-current"), "page");
    assert.equal(button("Previous").disabled, true);
    assert.equal(button("Next").disabled, false);
  });

  test("lists that fit at every page size hide both controls", () => {
    for (const total of [3, 10]) {
      const { unmount } = pagination({ total, last_page: 1, per_page: 10 });
      assert.equal(perPage(), null);
      assert.equal(pages(), null);
      unmount();
    }
  });

  test("the eleventh row makes the page size selector available", () => {
    pagination({ total: 11, per_page: 20, last_page: 1 });
    assert.ok(perPage());
  });

  test("unknown list counts leave both pagination controls available", () => {
    pagination({ total: null, last_page: null });
    assert.ok(perPage());
    assert.ok(pages());
  });

  test("only supported page sizes can be remembered", () => {
    assert.equal(PER_PAGE_COOKIE, "list_per_page");
    assert.deepEqual(LIST_PER_PAGE_OPTIONS, [10, 20, 50, 100]);
    assert.equal(panel.readPerPage(), 10);
    panel.savePerPage("50");
    assert.equal(panel.readPerPage(), 50);
    panel.savePerPage(13);
    assert.equal(panel.readPerPage(), 50);
    document.cookie = "list_per_page=13; path=/";
    assert.equal(panel.readPerPage(), 10);
  });

  test("sorting changes the order and announces the direction on the named column", () => {
    const columns = [{ accessorKey: "name", header: "Application" }];
    mount(panel.DataTable, { columns, data: [{ name: "Shop" }, { name: "Blog" }], sortable: true });
    const header = screen.getByRole("columnheader", { name: "Application" });
    const rows = () => screen.getAllByRole("cell").map((cell) => cell.textContent);
    assert.equal(header.getAttribute("aria-sort"), "none");
    fireEvent.click(button("Application"));
    assert.equal(header.getAttribute("aria-sort"), "ascending");
    assert.deepEqual(rows(), ["Blog", "Shop"]);
    fireEvent.click(button("Application"));
    assert.equal(header.getAttribute("aria-sort"), "descending");
    assert.deepEqual(rows(), ["Shop", "Blog"]);
  });

  test("finishing one row leaves other pending rows busy", () => {
    const { result } = renderHook(usePendingKeys);
    act(() => {
      result.current.start(1);
      result.current.start(2);
      result.current.start(1);
    });
    assert.deepEqual(result.current.pendingKeys, [1, 2]);
    act(() => result.current.finish(1));
    assert.equal(result.current.isPending(1), false);
    assert.equal(result.current.isPending(2), true);
  });
});
