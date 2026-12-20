import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, before, beforeEach, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const { schedule, keep, confirm } = messages.diskCleaner;
const redisText = messages.settings.performance.redis;
let ui, api, SwapForm;

before(async () => {
  ({ SwapForm } = await loadComponent("components/settings/swap-form.jsx", {
    "@/lib/api/server-metrics": "tests/support/swap-api-stub.js",
    "@/lib/api/settings": "tests/support/swap-api-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  }));
  ui = await loadComponent("tests/support/settings-harness.jsx", {
    "@/lib/api/disk-cleaner": "tests/support/settings-api-stub.js",
    "@/lib/api/settings": "tests/support/settings-api-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});

beforeEach((t) => {
  api = {
    cleanDisk: t.mock.fn(),
    saveCleanerSchedule: t.mock.fn(),
    deleteCleanerSchedule: t.mock.fn(),
    updateRedisSettings: t.mock.fn(),
    updateSwapSettings: t.mock.fn(),
    updateGeneralSettings: t.mock.fn(),
  };
  globalThis.__settingsApi = api;
  globalThis.__toasts = [];
});

afterEach(() => {
  cleanup();
  delete globalThis.__settingsApi;
});

function mount(Component, props) {
  return render(createElement(ui.SettingsHarness, { messages }, createElement(Component, props)));
}

const button = (name) => screen.getByRole("button", { name });
const checkbox = (name) => screen.getByRole("checkbox", { name });

const redis = {
  running: true,
  maxmemory: "268435456",
  memory_used: 64 * 1024 * 1024,
  maxmemory_policy: "noeviction",
  has_password: true,
  password_manageable: true,
};

test("settings tabs link to existing sections and announce security warnings", () => {
  mount(ui.SettingsTabs, { badges: { security: "warning" } });
  const tabs = within(screen.getByRole("navigation", { name: "Settings sections" }));
  const links = tabs.getAllByRole("link");
  assert.deepEqual(links.map((link) => link.pathname), [
    "/settings/server", "/settings/security", "/settings/performance", "/settings/maintenance",
  ]);
  for (const link of links) {
    assert.ok(["page.js", "page.jsx"].some((page) => existsSync(`app/(app)${link.pathname}/${page}`)), link.pathname);
  }
  assert.ok(tabs.getByRole("link", { name: /Access & security.*Root can sign in with a password/ }));
});

test("an empty custom swap size shows a whole-number error; only Off opens confirmation", async () => {
  const text = messages.settings.performance.swap;
  mount(SwapForm, { canManage: true, swap: { enabled: true, size: 1024 ** 3, used: 0, used_human: "0 B" } });
  fireEvent.click(screen.getByText(text.custom));
  const input = screen.getByDisplayValue("1024");
  for (const value of ["", "   "]) {
    fireEvent.change(input, { target: { value } });
    await act(async () => fireEvent.blur(input));
    await act(async () => fireEvent.click(button(text.save)));
    assert.equal(Boolean(screen.queryByRole("alertdialog")), false);
    assert.ok(screen.getByText(messages.settings.validation.invalidNumber));
    assert.equal(input.getAttribute("aria-invalid"), "true");
  }
  await act(async () => fireEvent.click(screen.getByText(text.off)));
  assert.equal(screen.queryByText(messages.settings.validation.invalidNumber), null);
  await act(async () => fireEvent.click(button(text.save)));
  assert.ok(screen.getByRole("alertdialog", { name: text.confirmTitle }));
  assert.equal(api.updateSwapSettings.mock.callCount(), 0);
});

test("Redis viewers see usage and a readable limit but cannot edit or reveal a password", () => {
  mount(ui.RedisForm, { redis: { ...redis, password: "test-only" }, canManage: false });
  assert.equal(screen.getByRole("progressbar", { name: "64 MB of 256 MB" }).getAttribute("aria-valuenow"), "25");
  assert.equal(screen.getByDisplayValue("256mb").disabled, true);
  assert.equal(screen.getByRole("combobox").disabled, true);
  assert.ok(screen.getByText(redisText.passwordSet));
  assert.equal(screen.queryByText(redisText.currentPassword), null);
  assert.equal(screen.queryByRole("button", { name: redisText.removePassword }), null);
  assert.equal(screen.queryByRole("button", { name: redisText.save }), null);
});

test("an unreadable Redis password is locked with an explanation", () => {
  mount(ui.RedisForm, { redis: { ...redis, has_password: null }, canManage: true });
  assert.equal(screen.getByPlaceholderText(redisText.passwordUnknownShort).disabled, true);
  assert.ok(screen.getByText(redisText.passwordUnknown));
  assert.equal(screen.queryByRole("button", { name: redisText.removePassword }), null);
  assert.equal(screen.getByDisplayValue("256mb").disabled, false);
});

test("canceling Redis password removal leaves the password untouched", () => {
  mount(ui.RedisForm, { redis, canManage: true });
  fireEvent.click(button(redisText.removePassword));
  const dialog = screen.getByRole("alertdialog", { name: redisText.removeTitle });
  assert.ok(within(dialog).getByText(/Redis accepts connections without a password/));
  fireEvent.click(button(redisText.removeCancel));
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.equal(api.updateRedisSettings.mock.callCount(), 0);
});

const keepDays = { choices: [0, 7], recommended: 7 };
const logs = {
  key: "site_logs", label: "Application logs", available: true, safe: true, keeps_days: true,
  paths: ["/var/log/shop"], reclaimable: 0, reclaimable_human: "0 B",
  reclaimable_by_keep_days: [
    { keep_days: 7, reclaimable: 0, reclaimable_human: "0 B" },
    { keep_days: 0, reclaimable: 24 * 1024 * 1024, reclaimable_human: "24 MB" },
  ],
};
const packages = {
  key: "apt_orphans", label: "Unused packages", available: true, safe: false, keeps_days: false,
  paths: ["/var/cache/apt"], reclaimable: 1024 * 1024, reclaimable_human: "1 MB",
};
const cleaner = { categories: [logs, packages], keepDays, canManage: true };

async function chooseRetention(name) {
  const combo = screen.getByRole("combobox", { name: keep.label });
  act(() => combo.focus());
  fireEvent.keyDown(combo, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name }));
}

test("viewers can inspect exact folders but cannot select or clean anything", () => {
  mount(ui.Cleanup, { ...cleaner, keepDays: null, canManage: false });
  assert.equal(screen.queryByRole("combobox"), null);
  assert.equal(screen.queryByRole("checkbox"), null);
  assert.equal(screen.queryByRole("button", { name: /Clean up/ }), null);
  assert.equal(screen.queryByText(packages.paths[0]), null);
  fireEvent.click(button("Show exact folders"));
  assert.ok(screen.getByText(packages.paths[0]));
  fireEvent.click(button("Hide exact folders"));
  assert.equal(screen.queryByText(packages.paths[0]), null);
});

test("changing retention updates both the reclaimable total and the selectable items", async () => {
  mount(ui.Cleanup, cleaner);
  assert.ok(screen.getByText("Already clean: Application logs"));
  assert.equal(screen.queryByRole("checkbox", { name: logs.label }), null);
  assert.ok(screen.getByText("1.0 MB"));
  assert.equal(button("Clean up").disabled, true);
  await chooseRetention(keep.deleteAll);
  assert.ok(screen.getByText("25 MB"));
  assert.ok(screen.getByText(keep.hintDeleteAll));
  fireEvent.click(checkbox(logs.label));
  assert.equal(checkbox("Select all cleanable").getAttribute("aria-checked"), "mixed");
  assert.ok(button("Clean up 24 MB"));
  fireEvent.click(checkbox("Select all cleanable"));
  assert.ok(button("Clean up 25 MB"));
  assert.equal(checkbox(packages.label).getAttribute("aria-checked"), "true");
});

test("Delete all confirms only the chosen logs and shows the failure reference once in the dialog and toast", async (t) => {
  const request = Promise.withResolvers();
  api.cleanDisk.mock.mockImplementation(() => request.promise);
  mount(ui.Cleanup, cleaner);
  await chooseRetention(keep.deleteAll);
  fireEvent.click(checkbox(logs.label));
  fireEvent.click(button("Clean up 24 MB"));
  const dialog = within(screen.getByRole("alertdialog", { name: confirm.title }));
  assert.ok(dialog.getByText(/Everything in Application logs is removed/));
  assert.ok(dialog.getByText(/Applications lose their visitor and error history/));
  assert.ok(dialog.getByText(logs.paths[0]));
  assert.equal(dialog.queryByText(packages.label), null);
  assert.equal(api.cleanDisk.mock.callCount(), 0);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 500);
  const submit = dialog.getByRole("button", { name: confirm.submit });
  fireEvent.click(submit);
  assert.deepEqual(api.cleanDisk.mock.calls[0].arguments, [["site_logs"], 0]);
  assert.equal(submit.disabled, true);
  assert.ok(dialog.getByText(confirm.working));
  await act(async () => request.reject({ response: { status: 500, data: { message: "Cleanup failed.", reference: "ref-42" } } }));
  const message = "Cleanup failed. · ref-42";
  assert.equal(dialog.getByText(/Cleanup failed/).textContent, message);
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message }]);
  assert.equal(submit.disabled, false);
});

test("viewers see the next cleanup in project time without an edit button", () => {
  mount(ui.ScheduleCard, {
    ...cleaner,
    canManage: false,
    schedule: {
      enabled: true, frequency: "weekly", categories: [logs.key], keep_days: 7,
      timezone: "Asia/Kolkata", next_run_at: "20-09-2026 03:00:00", next_run_at_human: "tomorrow",
    },
  });
  assert.ok(screen.getByText("Runs every week · 1 item"));
  assert.ok(screen.getByText(/Next clean tomorrow.*3:00.*Asia\/Kolkata.*Keep 7 days/));
  assert.equal(screen.queryByRole("button", { name: schedule.setUp }), null);
});

test("automatic cleanup explains the off state and requires a safe category before saving", () => {
  mount(ui.ScheduleCard, cleaner);
  assert.ok(screen.getByText(schedule.summaryOff));
  fireEvent.click(button(schedule.setUp));
  assert.ok(screen.getByText(schedule.turnOnFirst));
  assert.equal(screen.queryByRole("combobox"), null);
  fireEvent.click(screen.getByRole("switch"));
  assert.ok(screen.getByText(schedule.pickSomething));
  assert.equal(button(schedule.save).disabled, true);
  assert.equal(screen.queryByText(packages.label), null);
  fireEvent.click(checkbox(/Application logs/));
  assert.equal(button(schedule.save).disabled, false);
  assert.equal(screen.queryByText(schedule.pickSomething), null);
});

test("a Delete all schedule suggests an 85% threshold and preserves notifications", async () => {
  mount(ui.ScheduleCard, {
    ...cleaner,
    schedule: { enabled: true, frequency: "daily", categories: [logs.key], notify: true, keep_days: 0 },
  });
  fireEvent.click(button(schedule.setUp));
  fireEvent.click(button("Use 85%"));
  assert.equal(screen.getByRole("combobox", { name: /Disk usage/ }).textContent, "Over 85%");
  fireEvent.click(button(schedule.save));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  assert.deepEqual(api.saveCleanerSchedule.mock.calls[0].arguments, [{
    enabled: true, frequency: "daily", categories: [logs.key], keep_days: 0, threshold_percent: 85, notify: true,
  }]);
});

const zones = [{ region: "Asia", zones: [{ value: "UTC", label: "UTC" }, { value: "Asia/Kolkata", label: "Kolkata" }] }];
const general = { hostname: "srv", timezone: "UTC", ntp: true };

test("viewers get a permission reason on disabled server and memory settings", async () => {
  for (const [component, props, getFields] of [
    [ui.GeneralForm, { general, timezones: zones }, () => [screen.getByDisplayValue("srv"), screen.getByRole("combobox")]],
    [ui.RedisForm, { redis }, () => [screen.getByDisplayValue("256mb"), screen.getByRole("combobox")]],
    [SwapForm, { swap: { enabled: false, size: 0 } }, () => [screen.getByText(messages.settings.performance.swap.custom)]],
  ]) {
    mount(component, { ...props, canManage: false });
    for (const field of getFields()) {
      assert.equal(field.disabled, true);
      const trigger = field.closest('[tabindex="0"]');
      assert.ok(trigger, "A disabled setting needs a focusable reason");
      fireEvent.focus(trigger);
      assert.equal((await screen.findByRole("tooltip")).textContent, messages.settings.common.noPermission);
      fireEvent.blur(trigger);
    }
    assert.equal(screen.queryByRole("switch"), null);
    cleanup();
  }
});

function clickAfterGuard(t, element) {
  // ConfirmDialog ignores clicks in the first moments after it opens.
  const later = Date.now() + 500;
  const clock = t.mock.method(Date, "now", () => later);
  try {
    fireEvent.click(element);
  } finally {
    clock.mock.restore();
  }
}

test("changing the server time zone asks first and saves only on confirm", async (t) => {
  mount(ui.GeneralForm, { general, canManage: true, timezones: zones });
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(await screen.findByRole("option", { name: /Kolkata/ }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save server details" })));

  const dialog = await screen.findByRole("alertdialog");
  assert.match(dialog.textContent, /Backup and Disk Cleaner schedules keep running in UTC/);
  assert.match(dialog.textContent, /Change to Asia\/Kolkata\?/);
  assert.equal(api.updateGeneralSettings.mock.callCount(), 0);

  await act(async () => clickAfterGuard(t, within(dialog).getByRole("button", { name: "Change time zone" })));
  await waitFor(() => assert.equal(api.updateGeneralSettings.mock.callCount(), 1));
  assert.equal(api.updateGeneralSettings.mock.calls[0].arguments[0].timezone, "Asia/Kolkata");
});

test("keeping the zone saves nothing; other server changes don't ask", async (t) => {
  mount(ui.GeneralForm, { general, canManage: true, timezones: zones });
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(await screen.findByRole("option", { name: /Kolkata/ }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save server details" })));
  await act(async () => clickAfterGuard(t, within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep current zone" })));
  await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
  assert.equal(api.updateGeneralSettings.mock.callCount(), 0);
  cleanup();

  mount(ui.GeneralForm, { general, canManage: true, timezones: zones });
  const name = screen.getByRole("textbox", { name: /Server name/ });
  fireEvent.change(name, { target: { value: "srv2" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save server details" })));
  await waitFor(() => assert.equal(api.updateGeneralSettings.mock.callCount(), 1));
  assert.equal(screen.queryByRole("alertdialog"), null);
});
