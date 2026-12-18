import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, beforeEach, mock, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const { jails, lockout, banned, ban, settings } = messages.fail2ban;
const defaults = { bantime: 3600, findtime: 300, maxretry: 6, ignore_ips: ["127.0.0.1"] };
const ssh = { name: "sshd", label: "SSH", enabled: true, lockout_risk: true };
const myIp = "203.0.113.5";
const serverIp = "203.0.113.10";
const blocked = { ip: "198.51.100.8", jail: "sshd" };
const presets = [{ key: "forever", seconds: -1 }];
let h, api;

before(async () => {
  h = await loadComponent("tests/support/fail2ban-harness.jsx", {
    "@/lib/api/client": "tests/support/fail2ban-client-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});
beforeEach(() => {
  api = { post: mock.fn(), put: mock.fn(), delete: mock.fn() };
  globalThis.__fail2banApi = api;
  globalThis.__refreshes = 0;
  globalThis.__toasts = [];
});
afterEach(cleanup);

function mount(component, props) {
  const child = createElement(component, { canManage: true, ...props });
  return render(createElement(h.Fail2banHarness, { messages }, child));
}
const button = (name) => screen.getByRole("button", { name });
const change = (input, value) => fireEvent.change(input, { target: { value } });
const renderJails = (items, props) => mount(h.Jails, { jails: items, settings: defaults, yourIp: myIp, ...props });
const renderBans = (props) => mount(h.BannedCard, { banned: [blocked], jails: [ssh], yourIp: myIp, serverIp, ...props });
const renderIgnoreList = (ips, props) => mount(h.IgnoreListCard, { settings: { ignore_ips: ips }, ...props });

function confirm(t, name) {
  const dialog = within(screen.getByRole("alertdialog"));
  // Advance past the dialog's accidental double-click guard.
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 500);
  fireEvent.click(dialog.getByRole("button", { name }));
}

test("jail badges distinguish off, quiet and unavailable activity for viewers", () => {
  renderJails([
    { ...ssh, enabled: false, stats: { currently_failed: 9 } },
    { name: "web", enabled: true, stats: null },
    { name: "recidive", enabled: true, stats: {} },
  ], { canManage: false });
  for (const [state, label, variant] of [
    [jails.stateOff, jails.badgeOff, "muted"],
    [jails.stateUnknown, jails.badgeEnabled, "muted"],
    [jails.stateQuiet, jails.badgeEnabled, "success"],
  ]) {
    const badge = screen.getByLabelText(state);
    assert.equal(badge.textContent, label);
    assert.equal(badge.dataset.variant, variant);
  }
  assert.ok(screen.getByText(jails.about.sshd));
  assert.ok(screen.getByText(jails.about.recidive));
  assert.equal(screen.queryByRole("switch"), null);
});

test("live failures take priority over the banned count on a jail badge", () => {
  renderJails([
    { ...ssh, stats: { currently_failed: 2, currently_banned: 8 } },
    { name: "web", enabled: true, stats: { currently_failed: 0, currently_banned: 1 } },
  ]);
  const failing = screen.getByLabelText("2 addresses failing right now");
  const activeBan = screen.getByLabelText("1 address banned");
  assert.equal(failing.textContent, "2 failing");
  assert.equal(failing.dataset.variant, "warning");
  assert.equal(activeBan.textContent, "1 banned");
  assert.equal(activeBan.dataset.variant, "success");
  assert.equal(screen.queryByText("8 banned"), null);
});

test("enabling a risky jail asks first and excludes the chosen address before activation", async () => {
  const calls = [];
  api.post = async (...args) => calls.push(args);
  api.put = async (...args) => calls.push(args);
  renderJails([{ ...ssh, enabled: false }]);
  fireEvent.click(screen.getByRole("switch", { name: "Enable SSH" }));
  const dialog = within(screen.getByRole("dialog", { name: lockout.title }));
  assert.deepEqual(calls, []);
  assert.equal(dialog.getByRole("textbox").value, myIp);
  fireEvent.click(dialog.getByRole("button", { name: lockout.addIp }));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  assert.deepEqual(calls, [
    ["/fail2ban/ignore-ips", { ip: myIp }],
    ["/fail2ban", { bantime: 3600, findtime: 300, maxretry: 6, jails: { sshd: true }, acknowledged: true }],
  ]);
  assert.equal(screen.getByRole("switch").getAttribute("aria-checked"), "true");
});

test("disabling SSH and enabling a non-risky jail do not ask for a lockout acknowledgement", async () => {
  renderJails([ssh, { name: "web", enabled: false, label: "Web" }]);
  fireEvent.click(screen.getByRole("switch", { name: "Enable SSH" }));
  await waitFor(() => assert.equal(globalThis.__refreshes, 1));
  fireEvent.click(screen.getByRole("switch", { name: "Enable Web" }));
  await waitFor(() => assert.equal(globalThis.__refreshes, 2));
  assert.equal(screen.queryByRole("dialog"), null);
  assert.deepEqual(api.put.mock.calls.map((call) => call.arguments[1].jails), [{ sshd: false }, { web: true }]);
  assert.equal(api.post.mock.callCount(), 0);
});

test("ban rules describe defaults and the Repeat offenders exception", () => {
  mount(h.BanRulesCard, { settings: defaults, presets });
  const description = screen.getByText(settings.description).textContent;
  assert.match(description, /default/i);
  assert.match(description, /Repeat offenders/);
  assert.doesNotMatch(description, /every jail/i);
});

test("invalid attempts and counting windows block Save and replace the rule preview", () => {
  mount(h.BanRulesCard, { settings: defaults, presets });
  const attempts = screen.getByLabelText(settings.maxretry);
  const window = screen.getByLabelText(settings.findtime);
  const save = () => button(settings.saveRules);
  for (const value of ["", "1", "101", "-1", "abc"]) {
    change(attempts, value);
    assert.ok(screen.getByText(settings.maxretryRange));
    assert.ok(screen.getByText(settings.previewInvalid));
    assert.equal(save().disabled, true);
  }
  for (const value of ["2", "5", "100"]) {
    change(attempts, value);
    assert.equal(save().disabled, false);
  }
  for (const value of ["29", "86401"]) {
    change(window, value);
    assert.ok(screen.getByText(settings.findtimeRange));
    assert.equal(save().disabled, true);
  }
  for (const value of ["30", "86400"]) {
    change(window, value);
    assert.equal(save().disabled, false);
    assert.equal(screen.queryByText(settings.previewInvalid), null);
  }
});

async function editRules() {
  mount(h.BanRulesCard, { settings: defaults, presets });
  change(screen.getByLabelText(settings.maxretry), "5");
  change(screen.getByLabelText(settings.findtime), "600");
  const duration = screen.getByRole("combobox");
  fireEvent.keyDown(duration, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: settings.permanent }));
  assert.ok(screen.getByText("for good"));
}

test("saving permanent ban rules sends all three numbers without overwriting the ignore list", async () => {
  const response = Promise.withResolvers();
  api.put.mock.mockImplementation(() => response.promise);
  await editRules();
  fireEvent.click(button(settings.saveRules));
  assert.deepEqual(api.put.mock.calls[0].arguments, ["/fail2ban", { bantime: -1, findtime: 600, maxretry: 5 }]);
  assert.ok(screen.getByText(settings.savingNote));
  assert.equal(screen.getByLabelText(settings.maxretry).disabled, true);
  assert.deepEqual(globalThis.__toasts, []);
  assert.equal(globalThis.__refreshes, 0);
  await act(async () => response.resolve({}));
  assert.equal(globalThis.__refreshes, 1);
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: settings.saved }]);
  assert.equal(screen.getByLabelText(settings.maxretry).disabled, false);
});

test("a rejected settings change keeps the draft for another attempt", async () => {
  await editRules();
  for (const status of [403, 500, null]) {
    api.put.mock.mockImplementation(async () => {
      throw status ? { response: { status } } : new Error("Network error");
    });
    globalThis.__toasts = [];
    fireEvent.click(button(settings.saveRules));
    await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: settings.failed }]));
    assert.equal(globalThis.__refreshes, 0);
    assert.equal(screen.getByRole("combobox").textContent, settings.permanent);
    assert.equal(screen.getByLabelText(settings.maxretry).value, "5");
    assert.equal(button(settings.saveRules).disabled, false);
  }
});

function enterAddress(ip) {
  const input = screen.getByRole("textbox", { name: settings.inputLabel });
  change(input, ip);
  fireEvent.keyDown(input, { key: "Enter" });
  return input;
}

test("the ignore list rejects invalid addresses locally and sends just the trimmed entry", async () => {
  renderIgnoreList([]);
  enterAddress("not an IP");
  assert.equal(screen.getByRole("alert").textContent, settings.invalidIp);
  assert.equal(api.post.mock.callCount(), 0);
  const input = enterAddress(` ${myIp} `);
  assert.equal(input.disabled, true);
  await waitFor(() => assert.equal(input.value, ""));
  assert.deepEqual(api.post.mock.calls.map((call) => call.arguments), [["/fail2ban/ignore-ips", { ip: myIp }]]);
  assert.equal(globalThis.__refreshes, 1);
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: settings.ignoreAdded.replace("{ip}", myIp) }]);
  assert.equal(input.disabled, false);
});

test("a full ignore list distinguishes an existing address from a new entry", () => {
  renderIgnoreList(Array.from({ length: 100 }, (_, i) => `203.0.113.${i}`));
  enterAddress("198.51.100.1");
  assert.equal(screen.getByRole("alert").textContent, settings.ignoreLimit.replace("{max}", "100"));
  const input = enterAddress(myIp);
  assert.equal(screen.getByRole("alert").textContent, settings.alreadyListed.replace("{ip}", myIp));
  assert.equal(input.value, myIp);
  assert.equal(api.post.mock.callCount(), 0);
});

test("a refused ignore entry shows the server reason and refreshes the list", async () => {
  const message = "That address is already on the ignore list.";
  api.post = async () => { throw { response: { status: 422, data: { message } } }; };
  renderIgnoreList([]);
  const input = enterAddress(myIp);
  assert.equal((await screen.findByRole("alert")).textContent, message);
  assert.equal(input.value, myIp);
  assert.equal(globalThis.__refreshes, 1);
  assert.deepEqual(globalThis.__toasts, []);
});

test("a lockout response asks for confirmation before removing an ignored network", async (t) => {
  const ip = "203.0.113.0/24";
  api.delete.mock.mockImplementationOnce(async () => {
    throw { response: { status: 422, data: { message: "Lockout risk" } } };
  });
  renderIgnoreList([ip]);
  fireEvent.click(button(`Remove ${ip}`));
  const dialog = await screen.findByRole("alertdialog", { name: settings.removeYouTitle });
  assert.ok(dialog.textContent.includes(ip));
  assert.deepEqual(api.delete.mock.calls[0].arguments, ["/fail2ban/ignore-ips", { params: { ip } }]);
  assert.equal(api.delete.mock.callCount(), 1);
  assert.equal(globalThis.__refreshes, 0);
  confirm(t, settings.removeYouConfirm);
  await waitFor(() => assert.ok(!screen.queryByRole("alertdialog")));
  assert.deepEqual(api.delete.mock.calls[1].arguments, ["/fail2ban/ignore-ips", { params: { ip, acknowledged: 1 } }]);
  assert.equal(globalThis.__refreshes, 1);
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: settings.ignoreRemoved.replace("{ip}", ip) }]);
});

test("an already missing ignore entry refreshes the list without asking about lockout", async () => {
  api.delete = async () => {
    throw { response: { status: 404, data: { message: "Address not found." } } };
  };
  renderIgnoreList([myIp]);
  fireEvent.click(button(`Remove ${myIp}`));
  await waitFor(() => assert.equal(globalThis.__refreshes, 1));
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "Address not found." }]);
  assert.equal(screen.queryByRole("alertdialog"), null);
});

test("viewers can read excluded addresses but cannot add or remove them", () => {
  renderIgnoreList([myIp], { canManage: false });
  assert.ok(within(screen.getByRole("list", { name: settings.ignore })).getByText(myIp));
  assert.equal(screen.queryByRole("textbox"), null);
  assert.equal(screen.queryByRole("button"), null);
});

test("the bans toolbar orders refresh, log and permitted actions for empty and populated lists", () => {
  for (const logHref of [null, "/logs?source=fail2ban"]) {
    for (const count of [0, 3]) {
      const entries = Array.from({ length: count }, (_, i) => ({ ...blocked, ip: `198.51.100.${i + 1}` }));
      for (const canManage of [false, true]) {
        const view = renderBans({ banned: entries, logHref, canManage });
        const header = button(messages.common.refresh).closest('[data-slot="card-header"]');
        const controls = [...header.querySelectorAll("button, a")];
        assert.deepEqual(controls.map((item) => item.getAttribute("aria-label") || item.textContent), [
          messages.common.refresh,
          ...(logHref ? [banned.seeLog] : []),
          ...(count && canManage ? [banned.unbanAll] : []),
          ...(canManage ? [ban.action] : []),
        ]);
        assert.ok(controls.every((item) => !item.disabled));
        if (!canManage) assert.equal(screen.queryByRole("button", { name: /^Unban / }), null);
        view.unmount();
      }
    }
  }
});

test("the ban dialog protects the browser and server addresses and resets on cancel", () => {
  renderBans();
  fireEvent.click(button(ban.action));
  const input = screen.getByRole("textbox");
  change(input, myIp);
  assert.ok(screen.getByText(ban.selfWarning));
  assert.equal(button(ban.submit).disabled, true);
  change(input, serverIp);
  fireEvent.click(button(ban.submit));
  assert.equal(screen.getByRole("alert").textContent, ban.ownServer);
  assert.equal(api.post.mock.callCount(), 0);
  fireEvent.click(button(ban.cancel));
  fireEvent.click(button(ban.action));
  assert.equal(screen.getByRole("textbox").value, "");
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(button(ban.submit).disabled, true);
});

test("a successful ban uses the active jail and clears the address before reopening", async () => {
  renderBans({ banned: [], jails: [{ name: "web", enabled: false }, ssh] });
  fireEvent.click(button(ban.action));
  change(screen.getByRole("textbox"), ` ${blocked.ip} `);
  fireEvent.click(button(ban.submit));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  assert.deepEqual(api.post.mock.calls[0].arguments, ["/fail2ban/bans", blocked]);
  assert.equal(globalThis.__refreshes, 1);
  fireEvent.click(button(ban.action));
  assert.equal(screen.getByRole("textbox").value, "");
});

test("a failed unban names the address and leaves the dialog open to retry", async (t) => {
  api.delete.mock.mockImplementation(async () => { throw { response: { status: 500 } }; });
  renderBans();
  const table = within(screen.getByRole("table"));
  fireEvent.click(table.getByRole("button", { name: `Unban ${blocked.ip}` }));
  assert.equal(api.delete.mock.callCount(), 0);
  assert.ok(screen.getByRole("alertdialog", { name: `Unban ${blocked.ip}?` }));
  confirm(t, banned.unban);
  await waitFor(() => assert.deepEqual(globalThis.__toasts, [
    { kind: "error", message: banned.unbanFailed.replace("{ip}", blocked.ip) },
  ]));
  assert.deepEqual(api.delete.mock.calls[0].arguments, [`/fail2ban/bans/${blocked.ip}`, { params: { jail: blocked.jail } }]);
  const dialog = within(screen.getByRole("alertdialog"));
  assert.equal(dialog.getByRole("button", { name: banned.unban }).disabled, false);
});
