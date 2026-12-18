import assert from "node:assert/strict";
import { afterEach, before, beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { locales } from "../i18n/routing.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { IntlProvider } = await import("use-intl");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const c = messages.cronJobs;
const v = messages.validation;

let ui, calls, closes, answer, api;

before(async () => {
  ui = await loadComponent("tests/support/cron-jobs-harness.jsx", {
    "@/lib/api/cronjobs": "tests/support/cron-jobs-api-stub.js",
    "@/lib/api/applications": "tests/support/cron-jobs-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});

beforeEach((t) => {
  calls = [];
  closes = [];
  answer = () => ({ data: {} });
  globalThis.__toasts = [];
  globalThis.__plainRefreshes = 0;
  api = {
    deleteCronjob: t.mock.fn(),
    setCronjobActive: t.mock.fn(),
    runCronjob: t.mock.fn(),
    getCronjobRuns: t.mock.fn(async () => ({ data: { runs: [] } })),
    switchApplicationCronjobsPhp: t.mock.fn(),
    createCronjob: async (...args) => {
      calls.push({ name: "createCronjob", args });
      return answer(args[0]);
    },
    updateCronjob: async (...args) => {
      calls.push({ name: "updateCronjob", args });
      return answer(args[1]);
    },
  };
  globalThis.__cronApi = api;
});

afterEach(() => {
  cleanup();
  delete globalThis.__cronApi;
});

const USERS = [
  { id: 2, username: "qa" },
  { id: 3, username: "deploy" },
];
const PRESETS = [{ key: "phpv", label: "PHP version", command: "php -v", expression: "*/5 * * * *" }];
const JOB = {
  id: 41,
  name: "Backup",
  username: "qa",
  system_user: { id: 2, username: "qa" },
  command: "/usr/bin/backup",
  expression: "0 2 * * *",
  active: true,
  application_id: null,
};

const wrap = (child) =>
  createElement(IntlProvider, { locale: "en", messages, timeZone: "UTC" }, createElement(ui.TooltipProvider, null, child));

function mount(Dialog, base, props) {
  const all = { open: true, onOpenChange: (next) => closes.push(next), systemUsers: USERS, timezone: "UTC", ...base, ...props };
  const view = render(wrap(createElement(Dialog, all)));
  return { ...view, rerender: (p) => view.rerender(wrap(createElement(Dialog, { ...all, ...p }))) };
}
const mountCreate = (props = {}) => mount(ui.CreateCronjobDialog, {}, props);
const mountEdit = (props = {}) => mount(ui.EditCronjobDialog, { job: JOB }, props);

const field = (name) => document.querySelector(`[role=dialog] [name="${name}"]`);
const type = (name, value) => fireEvent.change(field(name), { target: { value } });
const button = (name) => screen.getByRole("button", { name });
const runAs = () => screen.getAllByRole("combobox")[0];
const errors = () => [...document.querySelectorAll("[role=dialog] [data-slot=form-message]")].map((e) => e.textContent);

async function choose(combo, optionName) {
  act(() => combo.focus());
  fireEvent.keyDown(combo, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

async function fillValid() {
  type("name", "  Nightly backup ");
  await choose(runAs(), "qa");
  type("command", "  /usr/bin/backup --all ");
  type("expression", " 0 3 * * * ");
}

const serverError = (sent, status, data) => ({ config: { data: JSON.stringify(sent) }, response: { status, data } });

test("create: opens empty and active, with the add title", () => {
  mountCreate();
  assert.ok(screen.getByRole("dialog", { name: c.create.title }));
  for (const name of ["name", "command", "expression"]) assert.equal(field(name).value, "", name);
  assert.equal(screen.getByRole("switch").getAttribute("aria-checked"), "true");
  assert.equal(field("username"), null);
});

test("create: an empty form names every missing field and sends nothing", async () => {
  mountCreate();
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.ok(errors().length >= 4, errors().join(" | ")));
  for (const key of ["required_name", "required_runAs", "required_command", "required_expression"]) {
    assert.ok(errors().includes(v[key]), key);
  }
  assert.equal(calls.length, 0);
});

test("create: a valid job is sent trimmed with the picked system user, then closes", async () => {
  mountCreate();
  await fillValid();
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.deepEqual(closes, [false]));
  assert.deepEqual(calls, [{
    name: "createCronjob",
    args: [{ name: "Nightly backup", command: "/usr/bin/backup --all", expression: "0 3 * * *", active: true, system_user_id: 2 }],
  }]);
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: c.toast.created }]);
});

test("create: the other-user hint points to panel System Users and gives a regular username example", async () => {
  mountCreate();
  await choose(runAs(), c.form.otherUser);
  const username = field("username");
  fireEvent.click(within(username.labels[0]).getByRole("button", { name: messages.common.whatIsThis }));
  assert.ok(await screen.findByText(c.form.usernameHint));
  assert.equal(username.placeholder, "deploy");
  for (const locale of locales) {
    const translated = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
    const hint = translated.cronJobs.form.usernameHint;
    assert.doesNotMatch(hint, /root|www-data/i, locale);
    assert.ok(hint.includes(translated.systemUsers.title), locale);
  }
});

test("create: another system user is typed, checked, and sent by name", async () => {
  mountCreate();
  await fillValid();
  await choose(runAs(), c.form.otherUser);
  assert.ok(field("username"));
  type("username", "root");
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.ok(errors().includes(v.cronRootRefused)));
  type("username", "Bad User");
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.ok(errors().includes(v.linuxUsername)));
  assert.equal(calls.length, 0);
  type("username", " www-data ");
  fireEvent.click(screen.getByRole("switch"));
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0].args[0], { name: "Nightly backup", command: "/usr/bin/backup --all", expression: "0 3 * * *", active: false, username: "www-data" });
});

test("create: schedule, name and command rules apply before sending", async () => {
  mountCreate();
  await fillValid();
  type("expression", "every day");
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.ok(errors().includes(v.cronExpression)));
  type("expression", "@reboot");
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.ok(errors().includes(v.cronReboot)));
  type("expression", "@daily");
  type("name", "certbot");
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.ok(errors().includes(v.cronNameReserved)));
  assert.equal(calls.length, 0);
});

test("create: a duplicated job opens filled in and keeps its site", async () => {
  const initialValues = { name: "Backup (copy)", run_as: "3", command: "/usr/bin/backup", expression: "@daily", active: false, application_id: 7 };
  mountCreate({ initialValues });
  await waitFor(() => assert.equal(field("name").value, "Backup (copy)"));
  assert.match(runAs().textContent, /deploy/);
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0].args[0], { name: "Backup (copy)", command: "/usr/bin/backup", expression: "@daily", active: false, application_id: 7, system_user_id: 3 });
});

test("create: a quick start fills command and schedule", async () => {
  mountCreate({ commandPresets: PRESETS, starterKey: "phpv" });
  await waitFor(() => assert.equal(field("command").value, "php -v"));
  assert.equal(field("expression").value, "*/5 * * * *");
});

test("create: the account list failing says how to carry on", () => {
  mountCreate({ systemUsers: [], systemUsersFailed: true });
  assert.ok(screen.getByText(c.form.runAsUnavailable));
});

test("create: a server field error lands under the field; a failure shows the create fallback", async () => {
  answer = (sent) => {
    throw serverError(sent, 422, { message: "Invalid.", errors: { name: ["A job with this name already exists."] } });
  };
  mountCreate();
  await fillValid();
  fireEvent.click(button(c.create.submit));
  const message = await screen.findByText("A job with this name already exists.");
  assert.ok(message.closest("[data-slot=form-item]")?.querySelector('[name="name"]'));
  assert.deepEqual(closes, []);
  answer = () => {
    throw { response: { status: 500, data: {} } };
  };
  fireEvent.click(button(c.create.submit));
  await waitFor(() => assert.equal(globalThis.__toasts.length, 1));
  assert.deepEqual(globalThis.__toasts[0], { kind: "error", message: c.toast.createFailed });
  assert.deepEqual(closes, []);
});

test("create: Cancel closes, and reopening starts empty", async () => {
  const view = mountCreate();
  await fillValid();
  fireEvent.click(button(c.cancel));
  assert.deepEqual(closes, [false]);
  view.rerender({ open: false });
  view.rerender({ open: true });
  await waitFor(() => assert.equal(field("name").value, ""));
  assert.equal(field("command").value, "");
});

test("edit: opens with the job's values and Save waits for a change", async () => {
  mountEdit();
  assert.ok(screen.getByRole("dialog", { name: c.edit.title }));
  assert.equal(field("name").value, "Backup");
  assert.equal(field("command").value, "/usr/bin/backup");
  assert.equal(field("expression").value, "0 2 * * *");
  assert.match(runAs().textContent, /qa/);
  assert.equal(button(c.edit.submit).disabled, true);
  type("name", "Backup nightly");
  await waitFor(() => assert.equal(button(c.edit.submit).disabled, false));
});

test("edit: saving sends the fields but not an unchanged user or site", async () => {
  mountEdit();
  type("name", " Backup nightly ");
  await waitFor(() => assert.equal(button(c.edit.submit).disabled, false));
  fireEvent.click(button(c.edit.submit));
  await waitFor(() => assert.deepEqual(closes, [false]));
  assert.deepEqual(calls, [{ name: "updateCronjob", args: [41, { name: "Backup nightly", command: "/usr/bin/backup", expression: "0 2 * * *", active: true }] }]);
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: c.toast.updated }]);
});

test("edit: a new system user is sent by id", async () => {
  mountEdit();
  await choose(runAs(), "deploy");
  await waitFor(() => assert.equal(button(c.edit.submit).disabled, false));
  fireEvent.click(button(c.edit.submit));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.equal(calls[0].args[1].system_user_id, 3);
  assert.equal("username" in calls[0].args[1], false);
});

test("edit: a job run by a typed user opens on Other and sends the new name", async () => {
  const job = { ...JOB, system_user: null, username: "www-data" };
  mountEdit({ job });
  await waitFor(() => assert.equal(field("username")?.value, "www-data"));
  type("username", "nginx");
  await waitFor(() => assert.equal(button(c.edit.submit).disabled, false));
  fireEvent.click(button(c.edit.submit));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0].args[1], { name: "Backup", command: "/usr/bin/backup", expression: "0 2 * * *", active: true, system_user_id: null, username: "nginx" });
});

test("edit: a site-linked job keeps its site unless it changes", async () => {
  mountEdit({ job: { ...JOB, application_id: 7 } });
  fireEvent.click(screen.getByRole("switch"));
  await waitFor(() => assert.equal(button(c.edit.submit).disabled, false));
  fireEvent.click(button(c.edit.submit));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(calls[0].args[1], { name: "Backup", command: "/usr/bin/backup", expression: "0 2 * * *", active: false });
});

test("edit: a job removed elsewhere is reported as gone and the list re-read", async () => {
  answer = () => {
    throw { response: { status: 404, data: {} } };
  };
  mountEdit();
  type("name", "Backup 2");
  await waitFor(() => assert.equal(button(c.edit.submit).disabled, false));
  fireEvent.click(button(c.edit.submit));
  await waitFor(() => assert.deepEqual(closes, [false]));
  assert.deepEqual(globalThis.__toasts, [{ kind: "info", message: c.toast.alreadyGone.replace("{name}", "Backup") }]);
  assert.equal(globalThis.__plainRefreshes, 1);
});

test("edit: a field error lands under the field; a failure shows the edit fallback", async () => {
  answer = (sent) => {
    throw serverError(sent, 422, { message: "Invalid.", errors: { command: ["That binary does not exist."] } });
  };
  mountEdit();
  type("command", "/usr/bin/nope");
  await waitFor(() => assert.equal(button(c.edit.submit).disabled, false));
  fireEvent.click(button(c.edit.submit));
  const message = await screen.findByText("That binary does not exist.");
  assert.ok(message.closest("[data-slot=form-item]")?.querySelector('[name="command"]'));
  answer = () => {
    throw { response: { status: 500, data: { message: "crontab refused the file." } } };
  };
  fireEvent.click(button(c.edit.submit));
  await waitFor(() => assert.equal(globalThis.__toasts.length, 1));
  assert.deepEqual(globalThis.__toasts[0], { kind: "error", message: "crontab refused the file." });
  assert.deepEqual(closes, []);
});

test("edit: Cancel drops typed changes, and another job opens with its own values", async () => {
  const view = mountEdit();
  type("name", "typed");
  fireEvent.click(button(c.cancel));
  assert.deepEqual(closes, [false]);
  view.rerender({ open: false });
  view.rerender({ open: true });
  await waitFor(() => assert.equal(field("name").value, "Backup"));
  view.rerender({ open: false });
  view.rerender({ open: true, job: { ...JOB, id: 42, name: "Cleanup", command: "/usr/bin/clean", expression: "@hourly" } });
  await waitFor(() => assert.equal(field("name").value, "Cleanup"));
  assert.equal(field("expression").value, "@hourly");
});

test("a long cron command keeps its program and its useful end", () => {
  const { shortCommand } = ui;
  assert.equal(shortCommand("php -v"), "php -v");
  assert.equal(
    shortCommand("/usr/bin/php8.4 -d memory_limit=512M -f /home/u/mautic-app/public_html/bin/console mautic:webhooks:process"),
    "php8.4 … mautic:webhooks:process",
  );
  assert.equal(
    shortCommand("/usr/bin/php8.4 /home/u/mautic-app/public_html/bin/console mautic:custom-field:create-column"),
    "php8.4 … custom-field:create-column",
  );
  assert.equal(shortCommand("/usr/bin/php -f /home/qa/phpsite/public_html/index.php"), "php … phpsite/public_html/index.php");
  for (const cmd of ["/usr/bin/php8.4 /home/u/mautic-app/public_html/bin/console mautic:custom-field:create-column", "wget -q -O - https://example.com/wp-cron.php?doing_wp_cron"]) {
    assert.ok(shortCommand(cmd).length <= 36, cmd);
  }
});

const schedulePresets = [
  { key: "nightly", label: "Every night", expression: "0 2 * * *" },
  { key: "hourly", label: "Every hour", expression: "0 * * * *" },
  { key: "custom", label: "Custom", expression: null },
];

test("choosing a different schedule enables Save and submits the new expression", async () => {
  mountEdit({ schedulePresets });
  assert.equal(button(c.edit.submit).disabled, true);
  await choose(screen.getByRole("combobox", { name: /Schedule/ }), /Every hour/);
  await waitFor(() => assert.equal(button(c.edit.submit).disabled, false));
  fireEvent.click(button(c.edit.submit));
  await waitFor(() => assert.deepEqual(closes, [false]));
  assert.equal(calls[0].args[1].expression, "0 * * * *");
});

test("Custom focuses the expression without changing an existing schedule", async () => {
  mountEdit({ schedulePresets });
  await choose(screen.getByRole("combobox", { name: /Schedule/ }), "Custom");
  await waitFor(() => assert.ok(field("expression") === document.activeElement));
  assert.equal(field("expression").value, JOB.expression);
  assert.equal(button(c.edit.submit).disabled, true);
});

test("a server with no matching templates offers a generic command example", () => {
  mountCreate({ commandPresets: [{ key: "custom", label: "Custom", command: null }] });
  assert.equal(screen.queryByRole("button", { name: c.form.useTemplate }), null);
  assert.match(field("command").placeholder, /^\/usr\/bin\/curl /);
});

test("a template follows the selected application's PHP binary, path and system user", async () => {
  const site = {
    id: 7, name: "Shop", site_type: "wordpress", serving_profile: "php", path: "/home/deploy/shop",
    php_binary: "/usr/bin/php8.4", php_version: "8.4", system_user: USERS[1],
  };
  mountEdit({
    commandPresets: [{ key: "wordpress", label: "WordPress", command: "{php} {path}/wp-cron.php" }],
    applications: [site, { ...site, id: 8, name: "Docs", site_type: "static", serving_profile: "static" }],
  });
  fireEvent.keyDown(button(c.form.useTemplate), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "WordPress" }));
  const paths = screen.getByRole("combobox", { name: /Application path/ });
  act(() => paths.focus());
  fireEvent.keyDown(paths, { key: "Enter" });
  const shop = await screen.findByRole("option", { name: /Shop/ });
  assert.equal(screen.queryByRole("option", { name: /Docs/ }), null);
  fireEvent.click(shop);
  assert.equal(field("command").value, "/usr/bin/php8.4 /home/deploy/shop/wp-cron.php");
  assert.match(runAs().textContent, /deploy/);
  assert.ok(screen.getByText(/application's PHP 8.4/));
  fireEvent.click(button(c.edit.submit));
  await waitFor(() => assert.deepEqual(closes, [false]));
  assert.equal(calls[0].args[1].application_id, site.id);
  assert.equal(calls[0].args[1].system_user_id, site.system_user.id);
});

async function openActions(props = {}) {
  render(wrap(createElement(ui.CronjobRowActions, { job: JOB, historySupported: true, ...props })));
  fireEvent.keyDown(button(c.actions.label), { key: "Enter" });
  return within(await screen.findByRole("menu"));
}

const mismatch = { ...JOB, application_id: 7, php_version: "8.3", matches_site_php: false };
const applications = [{ id: 7, php_version: "8.4" }];

test("view-only users can read history but cannot run, change or delete the job", async () => {
  const menu = await openActions({ canManage: false, job: mismatch, applications });
  assert.ok(menu.getByRole("menuitem", { name: c.history.action }));
  for (const name of [c.actions.edit, c.actions.duplicate, c.actions.delete, c.runNow.action, /Switch to PHP/]) {
    assert.equal(menu.queryByRole("menuitem", { name }), null);
  }
});

test("without log access the legacy output action explains why it is unavailable", async () => {
  const menu = await openActions({ historySupported: false, canViewLogs: false, job: { ...JOB, log_key: "backup" } });
  const output = menu.getByRole("menuitem", { name: c.actions.viewOutput });
  assert.equal(output.getAttribute("aria-disabled"), "true");
  assert.equal(output.getAttribute("href"), null);
  assert.ok(menu.getByText(c.actions.noLogsPermission));
  assert.ok(menu.getByRole("menuitem", { name: c.actions.edit }));
});

test("a paused job explains why Run now is disabled", async () => {
  const menu = await openActions({ job: { ...JOB, active: false } });
  const run = menu.getByRole("menuitem", { name: c.runNow.action });
  assert.equal(run.getAttribute("aria-disabled"), "true");
  assert.ok(menu.getByText(c.runNow.paused));
  fireEvent.click(run);
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.equal(api.runCronjob.mock.callCount(), 0);
});

function confirmAfterDelay(t, label) {
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 500);
  fireEvent.click(button(label));
}

test("Run now shows the command before starting and blocks another start while busy", async (t) => {
  const pending = Promise.withResolvers();
  api.runCronjob.mock.mockImplementation(() => pending.promise);
  const menu = await openActions();
  fireEvent.click(menu.getByRole("menuitem", { name: c.runNow.action }));
  const dialog = await screen.findByRole("alertdialog", { name: "Run Backup now?" });
  assert.ok(within(dialog).getByText(JOB.command));
  assert.ok(within(dialog).getByText(/Runs now as qa/));
  assert.equal(api.runCronjob.mock.callCount(), 0);
  confirmAfterDelay(t, c.runNow.confirm);
  assert.deepEqual(api.runCronjob.mock.calls[0].arguments, [JOB.id]);
  assert.equal(button(c.runNow.starting).disabled, true);
  assert.equal(button(c.cancel).disabled, true);
  await act(async () => pending.resolve());
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: "Backup started." }]);
});

test("canceling deletion leaves the named cron job in place", async () => {
  const menu = await openActions();
  fireEvent.click(menu.getByRole("menuitem", { name: c.actions.delete }));
  const dialog = await screen.findByRole("alertdialog", { name: c.delete.title });
  assert.ok(within(dialog).getByText(/Backup.*stops running/));
  fireEvent.click(button(c.cancel));
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.equal(api.deleteCronjob.mock.callCount(), 0);
});

test("switching PHP confirms the target version and reports a failure on the same dialog", async (t) => {
  api.switchApplicationCronjobsPhp.mock.mockImplementation(async () => {
    throw { response: { status: 409, data: { message: "The application version changed." } } };
  });
  const menu = await openActions({ job: mismatch, applications });
  fireEvent.click(menu.getByRole("menuitem", { name: "Switch to PHP 8.4" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Switch Backup to PHP 8.4?" });
  assert.equal(api.switchApplicationCronjobsPhp.mock.callCount(), 0);
  confirmAfterDelay(t, "Switch to PHP 8.4");
  assert.ok(await within(dialog).findByText("The application version changed."));
  assert.deepEqual(api.switchApplicationCronjobsPhp.mock.calls[0].arguments, [7, { version: "8.4", cronjobIds: [JOB.id] }]);
  assert.equal(button("Switch to PHP 8.4").disabled, false);
});

test("a failed history read can be retried without reporting an empty list", async () => {
  api.getCronjobRuns.mock.mockImplementationOnce(async () => { throw new Error("unavailable"); });
  mount(ui.RunHistoryDialog, { job: { ...JOB, log_key: "cron/backup" }, canViewLogs: false });
  assert.ok(await screen.findByText(c.history.failed));
  assert.equal(screen.queryByText(c.history.empty), null);
  assert.equal(screen.queryByRole("link", { name: c.history.fullLog }), null);
  fireEvent.click(button(c.history.retry));
  assert.ok(await screen.findByText(c.history.empty));
  assert.equal(screen.queryByText(c.history.failed), null);
  assert.equal(api.getCronjobRuns.mock.callCount(), 2);
});

test("history shows exit status and reveals truncated output on request", async () => {
  api.getCronjobRuns.mock.mockImplementation(async () => ({ data: {
    timezone: "Etc/UTC",
    runs: [{ status: "failed", exit_code: 127, manual: true, output: "command not found", output_truncated: true }],
  } }));
  mount(ui.RunHistoryDialog, { job: { ...JOB, log_key: "cron/backup" }, canViewLogs: true });
  assert.ok(await screen.findByText(c.lastRun.failed));
  assert.ok(screen.getByText("exit 127"));
  assert.ok(screen.getByText(c.lastRun.manual));
  assert.ok(screen.getByText(/clock \(UTC\)/));
  assert.equal(screen.queryByText("command not found"), null);
  fireEvent.click(button(/Show output/));
  assert.ok(screen.getByText("command not found"));
  assert.ok(screen.getByText(c.history.truncated));
  assert.equal(screen.getByRole("link", { name: c.history.fullLog }).getAttribute("href"), "/logs?source=cron%2Fbackup");
});

test("a failed pause restores the active switch and does not send a second request", async () => {
  const pending = Promise.withResolvers();
  api.setCronjobActive.mock.mockImplementation(() => pending.promise);
  render(wrap(createElement(ui.CronjobActiveSwitch, { job: JOB })));
  const toggle = screen.getByRole("switch", { name: "Active: Backup" });
  fireEvent.click(toggle);
  assert.equal(toggle.getAttribute("aria-busy"), "true");
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  fireEvent.click(toggle);
  assert.equal(api.setCronjobActive.mock.callCount(), 1);
  assert.deepEqual(api.setCronjobActive.mock.calls[0].arguments, [JOB.id, false]);
  await act(async () => pending.reject(new Error("unavailable")));
  assert.equal(toggle.getAttribute("aria-checked"), "true");
  assert.equal(toggle.getAttribute("aria-busy"), "false");
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: c.toast.pauseFailed }]);
});

test("the panel warns only when the server reports that cron is down", () => {
  const panel = (meta) => wrap(createElement(ui.CronjobsPanel, {
    cronjobs: [], commandPresets: [], schedulePresets: [], canManage: false, systemUsers: USERS, meta,
  }));
  const view = render(panel({}));
  assert.equal(screen.queryByText(c.cronDown.title), null);
  assert.equal(screen.queryByRole("button", { name: c.addJob }), null);
  view.rerender(panel({ cron_running: false }));
  const alert = screen.getByRole("alert");
  assert.ok(within(alert).getByText(c.cronDown.title));
  assert.ok(within(alert).getByText(c.cronDown.body));
  view.rerender(panel({ cron_running: true }));
  assert.equal(screen.queryByText(c.cronDown.title), null);
});
