import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, before, beforeEach, mock, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { riskyExposure } from "../lib/firewall/exposure.js";
import { unreachablePorts } from "../lib/firewall/listening.js";
import { protectedReasonFor } from "../lib/firewall/protected-rule.js";
import { isPortOpen, matchRule, quickTileState } from "../lib/firewall/quick-tiles.js";
import { firewallState } from "../lib/firewall/state.js";
import { normalizeLineCount, MIN_LINES, MAX_LINES } from "../lib/schemas/log.js";
import { installDom, loadComponent } from "./support/dom.mjs";

const dictionaries = readdirSync("messages").filter((file) => file.endsWith(".json"));
const messages = Object.fromEntries(dictionaries.map((file) => [
  file.slice(0, -5), JSON.parse(readFileSync(`messages/${file}`, "utf8")),
]));
const f = messages.en.firewall;

test("a firewall that is on but allows everything in is not 'on'", () => {
  assert.equal(firewallState(true, { incoming: "allow", outgoing: "allow" }), "exposed");
});

test("a deny policy is protected only while the firewall is enabled", () => {
  assert.equal(firewallState(true, { incoming: "deny", outgoing: "allow" }), "on");
  assert.equal(firewallState(false, { incoming: "deny", outgoing: "allow" }), "off");
  assert.equal(firewallState(false, { incoming: "allow" }), "off");
});

test("an unrecognised policy does not raise an alarm", () => {
  // The API permits free-form policies, so an unknown value need not mean allow.
  for (const incoming of [null, undefined, "", "reject", "disabled", 42, {}]) {
    assert.equal(
      firewallState(true, { incoming }),
      "on",
      `${JSON.stringify(incoming)} must not be reported as exposed`,
    );
  }
  assert.equal(firewallState(true, undefined), "on");
  assert.equal(firewallState(true, {}), "on");
});

test("casing and stray whitespace cannot hide an exposed firewall", () => {
  for (const incoming of ["ALLOW", "Allow", " allow", "allow "]) {
    assert.equal(firewallState(true, { incoming }), "exposed");
  }
});

test("every firewall state has a title and a body in every dictionary", () => {
  assert.ok(Object.keys(messages).length >= 3);
  for (const [locale, dictionary] of Object.entries(messages)) {
    const { status } = dictionary.firewall;
    for (const state of ["off", "on", "exposed", "unknown"]) {
      assert.equal(typeof status[`${state}Title`], "string", locale);
      assert.equal(typeof status[`${state}Body`], "string", locale);
    }
    for (const key of ["secureNow", "secured"]) assert.equal(typeof status[key], "string", locale);
  }
});

test("a protected rule can always be switched back on", () => {
  const labels = { noPermission: "no permission", protectedReason: "keeps you connected" };
  const rule = { id: 1, port_from: 80, protected: true, enabled: false };

  for (const enabled of [true, false]) {
    assert.equal(
      protectedReasonFor({ rule, enabled, canManage: true, labels, turningOff: false }),
      null,
      `opening a seeded port cannot cut anyone off (firewall enabled=${enabled})`,
    );
  }
});

test("a protected rule cannot be switched off even when the firewall is inactive", () => {
  const labels = { noPermission: "no permission", protectedReason: "keeps you connected" };
  const rule = { id: 1, port_from: 22, protected: true, enabled: true };

  // Rule changes persist when the firewall is switched back on.
  for (const enabled of [true, false]) {
    assert.equal(
      protectedReasonFor({ rule, enabled, canManage: true, labels, turningOff: true }),
      labels.protectedReason,
      `switching a seeded rule off is what sets the trap (firewall enabled=${enabled})`,
    );
  }
});

test("managers can turn off their own rules", () => {
  const labels = { noPermission: "no permission", protectedReason: "keeps you connected" };
  const rule = { id: 2, port_from: 3306, protected: false, enabled: true };
  assert.equal(protectedReasonFor({ rule, enabled: true, canManage: true, labels, turningOff: true }), null);
});

test("permission outranks the guard, so the reason names the real blocker", () => {
  const labels = { noPermission: "no permission", protectedReason: "keeps you connected" };
  const rule = { id: 1, port_from: 22, protected: true, enabled: true };
  assert.equal(
    protectedReasonFor({ rule, enabled: true, canManage: false, labels, turningOff: true }),
    labels.noPermission,
  );
});

test("the protected rule hint never suggests turning off the firewall", () => {
  for (const locale of locales) {
    const text = messages[locale].firewall.rules.protectedReason;
    assert.doesNotMatch(
      text,
      /firewall off|desactiva.*firewall|फ़ायरवॉल.*बंद/i,
      `${locale} still advises turning the firewall off, which is step 1 of the lockout`,
    );
  }
});

const HTTP = { key: "http", label: "HTTP", port: 80, protocol: "tcp" };
const rule = (over = {}) => ({
  id: 1,
  action: "allow",
  port_from: 80,
  protocol: "tcp",
  enabled: true,
  ...over,
});

test("a rule that exists but is switched off is not an open port", () => {
  const rules = [rule({ enabled: false })];

  assert.equal(quickTileState(HTTP, rules), "off");
  assert.equal(isPortOpen(HTTP, rules), false);
  // Re-enabling a disabled rule still requires its ID.
  assert.equal(matchRule(HTTP, rules)?.id, 1);
});

test("a missing rule is distinct from an enabled or disabled rule", () => {
  assert.equal(quickTileState(HTTP, []), "missing");
  assert.equal(quickTileState(HTTP, [rule()]), "on");
  assert.equal(quickTileState(HTTP, [rule({ enabled: false })]), "off");
});

test("a missing `enabled` counts as on, because most rules omit it", () => {
  const bare = { id: 2, action: "allow", port_from: 80, protocol: "tcp" };
  assert.equal(quickTileState(HTTP, [bare]), "on");
});

test("only a rule that actually covers the tile counts", () => {
  assert.equal(quickTileState(HTTP, [rule({ protocol: "udp" })]), "missing");
  assert.equal(quickTileState(HTTP, [rule({ protocol: "all" })]), "on");
  assert.equal(quickTileState(HTTP, [rule({ action: "deny" })]), "missing");
  assert.equal(quickTileState(HTTP, [rule({ source_ip: "1.2.3.4" })]), "missing");
  assert.equal(quickTileState(HTTP, [rule({ port_to: 90 })]), "missing");
  assert.equal(quickTileState(HTTP, [rule({ port_from: 8080 })]), "missing");
});

test("the port is compared by value, not by type", () => {
  // The API may serialize ports as strings.
  assert.equal(quickTileState(HTTP, [rule({ port_from: "80" })]), "on");
});

test("a missing rule list reports the port as closed", () => {
  assert.equal(quickTileState(HTTP), "missing");
  assert.equal(isPortOpen(HTTP), false);
  assert.equal(matchRule(HTTP), undefined);
});

test("an allow rule only clears warnings for listeners on the covered protocol", () => {
  const tcp = { port: 80, protocol: "tcp" };
  const udp = { port: 80, protocol: "udp" };
  const unspecified = { port: 80 };
  const warnings = (overrides) => unreachablePorts({
    enabled: true, listening: [tcp, udp, unspecified], rules: [rule(overrides)],
  });
  assert.deepEqual(warnings({}), [udp]);
  assert.deepEqual(warnings({ protocol: null }), [udp]);
  assert.deepEqual(warnings({ protocol: "udp", port_from: 79, port_to: 81 }), [tcp, unspecified]);
  assert.deepEqual(warnings({ protocol: "all" }), []);
  assert.deepEqual(warnings({ protocol: "all", enabled: false }), [tcp, udp, unspecified]);
  assert.deepEqual(warnings({ protocol: "all", action: "deny" }), [tcp, udp, unspecified]);
});

test("a single port is not a range from 0: no SMTP/Docker warning on port 3004", () => {
  const risky = [{ port: 25, label: "SMTP" }, { port: 2375, label: "Docker" }, { port: 3306, label: "mariadb" }];
  // parsePorts uses a null upper bound for a single port.
  assert.equal(riskyExposure({ port: 3004, portTo: null, riskyPorts: risky }), null);
  const labels = (args) => riskyExposure(args)?.map((entry) => entry.label).join(", ");
  assert.equal(labels({ port: 3306, portTo: null, riskyPorts: risky }), "mariadb");
  assert.equal(labels({ port: 3306, portTo: "", riskyPorts: risky }), "mariadb");
  assert.equal(labels({ port: 20, portTo: 30, riskyPorts: risky }), "SMTP");
});

test("retired quick-add labels are absent in every language", () => {
  for (const locale of locales) assert.equal(messages[locale].firewall.quick, undefined, locale);
});

test("protected rules and private port actions are translated in every locale", () => {
  for (const l of locales) {
    const f = messages[l].firewall;
    assert.ok(f.rules.protectedTag, l);
    assert.ok(f.rules.allowPort.includes("{port}"), l);
    assert.equal(f.add.action, f.add.submit, l);
    assert.doesNotMatch(f.add.description, /tile|ficha|atalho|Schnellfeld|быстр|タイル|टाइल|tuile/i, l);
  }
});

test("opposite rules have a conflict message in every locale", () => {
  for (const l of locales) assert.ok(messages[l].firewall.add.conflict, l);
});

test("a custom line count is clamped to what the API accepts", () => {
  assert.equal(normalizeLineCount("40"), 40);
  assert.equal(normalizeLineCount(" 2500 "), 2500);
  assert.equal(normalizeLineCount("9000"), MAX_LINES);
  assert.equal(normalizeLineCount("0"), MIN_LINES);
  assert.equal(normalizeLineCount("-5"), MIN_LINES);

  for (const junk of ["", "   ", "abc", null, undefined]) {
    assert.equal(normalizeLineCount(junk), null, `${JSON.stringify(junk)} is not a line count`);
  }
});

test("the order toggle and the custom option exist in every locale", () => {
  for (const locale of locales) {
    const logs = messages[locale].logs;
    for (const key of ["orderNewestFirst", "orderOldestFirst", "linesCustom", "linesUnit"]) {
      assert.ok(logs[key], `${locale}.logs.${key}`);
    }
  }
});

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
let h;
before(async () => {
  h = await loadComponent("tests/support/firewall-harness.jsx", {
    "@/lib/api/client": "tests/support/firewall-client-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});
beforeEach(() => {
  globalThis.__firewallApi = { post: mock.fn(), put: mock.fn() };
  globalThis.__toasts = [];
});
afterEach(cleanup);

function mount(component, props) {
  return render(createElement(h.FirewallHarness, { messages: messages.en }, createElement(component, props)));
}
const button = (name) => screen.getByRole("button", { name });
const status = (props) => mount(h.FirewallStatusCard, { enabled: true, ruleCount: 3, canManage: true, ...props });
const rules = (props) => mount(h.RulesCard, { rules: [], presets: [HTTP], enabled: true, canManage: true, ...props });
const addRule = (props) => mount(h.AddRuleDialog, { canManage: true, initial: { ports: "80" }, ...props });

test("a failed firewall check shows its reference instead of a toggle", () => {
  status({ enabled: null, reference: "FW-123" });
  assert.ok(screen.getByText(f.status.unknownTitle));
  assert.ok(screen.getByText("Reference: FW-123"));
  assert.equal(screen.queryByRole("button"), null);
});

test("viewers see the exposed policy and rule count without controls to change them", () => {
  status({ policy: { incoming: "allow", outgoing: "deny" }, canManage: false });
  assert.ok(screen.getByText(f.status.exposedTitle));
  assert.ok(screen.getByText(f.status.exposedBody));
  assert.ok(screen.getByText(f.status.policyAllow));
  assert.ok(screen.getByText(f.status.policyDeny));
  assert.ok(screen.getByText("3"));
  assert.equal(screen.queryByRole("button", { name: f.status.secureNow }), null);
  assert.equal(screen.queryByRole("button", { name: f.status.turnOff }), null);
});

test("turning off the firewall asks first and keeps the confirmation open on failure", async (t) => {
  const response = Promise.withResolvers();
  const { put } = globalThis.__firewallApi;
  put.mock.mockImplementation(() => response.promise);
  status({ policy: { incoming: "deny", outgoing: "allow" } });
  fireEvent.click(button(f.status.turnOff));
  const dialog = within(screen.getByRole("alertdialog", { name: f.confirmOff.title }));
  assert.ok(dialog.getByText("Every open port is reachable from the internet"));
  assert.equal(put.mock.callCount(), 0);
  const confirm = dialog.getByRole("button", { name: f.status.turnOff });
  // Advance past the dialog's accidental double-click guard.
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 500);
  fireEvent.click(confirm);
  assert.deepEqual(put.mock.calls[0].arguments, ["/firewall/toggle", { enabled: false }]);
  assert.equal(confirm.disabled, true);
  assert.equal(dialog.getByRole("button", { name: f.common.cancel }).disabled, true);
  await act(async () => response.reject({ response: { status: 500, data: {} } }));
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: f.status.toggleFailed }]);
  assert.equal(screen.getByRole("alertdialog").contains(confirm), true);
  assert.equal(confirm.disabled, false);
});

test("viewers see the rule state but no add, toggle or edit controls", () => {
  rules({ rules: [rule({ description: "Public web" })], canManage: false });
  const table = within(screen.getByRole("table"));
  assert.ok(table.getByText("Public web"));
  assert.ok(table.getByText(messages.en.common.on));
  assert.equal(screen.queryByRole("switch"), null);
  assert.equal(screen.queryByRole("button", { name: f.rules.actions }), null);
  assert.equal(screen.queryByRole("button", { name: f.add.action }), null);
});

test("a protected rule cannot be switched off or deleted in the table or cards", async () => {
  rules({ rules: [rule({ protected: true })] });
  for (const surface of [screen.getByRole("table"), screen.getByRole("list")]) {
    const row = within(surface);
    assert.ok(row.getByRole("button", { name: f.rules.protectedTag }));
    assert.equal(row.queryByRole("switch"), null);
    fireEvent.keyDown(row.getByRole("button", { name: f.rules.actions }), { key: "Enter" });
    const remove = await screen.findByRole("menuitem", { name: f.rules.delete });
    assert.equal(remove.getAttribute("aria-disabled"), "true");
    fireEvent.keyDown(remove, { key: "Escape" });
    await waitFor(() => assert.ok(!screen.queryByRole("menu")));
  }
});

test("a disabled protected rule can be turned back on and then becomes locked", async () => {
  rules({ rules: [rule({ protected: true, enabled: false })] });
  const table = within(screen.getByRole("table"));
  const toggle = table.getByRole("switch", { name: f.rules.toggle });
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  fireEvent.click(toggle);
  await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: f.rules.enabled }]));
  assert.deepEqual(globalThis.__firewallApi.put.mock.calls[0].arguments, ["/firewall/rules/1", { enabled: true }]);
  assert.ok(table.getByRole("button", { name: f.rules.protectedTag }));
  assert.equal(table.queryByRole("switch"), null);
});

test("allowing a private port prefills its protocol and port but not the process name", () => {
  rules({ listening: [{ port: 8125, protocol: "udp", program: "statsd", public: true }] });
  assert.ok(screen.getByText("statsd"));
  fireEvent.click(button("Allow 8125"));
  const dialog = within(screen.getByRole("dialog", { name: f.add.title }));
  assert.equal(dialog.getByPlaceholderText(f.add.portsPlaceholder).value, "8125");
  assert.equal(dialog.getByRole("combobox").textContent, "UDP");
  assert.equal(dialog.getByLabelText(f.add.nameLabel).value, "");
});

test("protected rule edits hide service presets and submit only the description", async () => {
  addRule({ rule: rule({ protected: true, port_from: 22 }), presets: [HTTP] });
  assert.ok(!screen.queryByRole("radio", { name: "HTTP" }));
  assert.equal(screen.getByPlaceholderText(f.add.portsPlaceholder).disabled, true);
  assert.equal(screen.getByRole("combobox").disabled, true);
  fireEvent.change(screen.getByLabelText(f.add.nameLabel), { target: { value: "  SSH access  " } });
  fireEvent.click(button(f.edit.submit));
  const { put } = globalThis.__firewallApi;
  await waitFor(() => assert.equal(put.mock.callCount(), 1));
  assert.deepEqual(put.mock.calls[0].arguments, ["/firewall/rules/1", { description: "SSH access" }]);
});

test("ordinary rule edits can still switch port and protocol with a service preset", async () => {
  addRule({ rule: rule({ port_from: 8125, protocol: "udp" }), presets: [HTTP] });
  fireEvent.click(screen.getByRole("radio", { name: "HTTP" }));
  fireEvent.click(button(f.edit.submit));
  const { put } = globalThis.__firewallApi;
  await waitFor(() => assert.equal(put.mock.callCount(), 1));
  assert.deepEqual(put.mock.calls[0].arguments, ["/firewall/rules/1", {
    port_from: 80, port_to: null, protocol: "tcp", action: "allow", source_ip: null, description: "HTTP",
  }]);
});

test("duplicate and opposite rules block submission until the source changes", () => {
  addRule({ presets: [HTTP], rules: [rule()], yourIp: "203.0.113.10" });
  assert.ok(screen.getByText(f.add.duplicate));
  assert.equal(button(f.add.submit).disabled, true);
  assert.equal(screen.getByRole("radio", { name: "HTTP" }).disabled, true);
  fireEvent.click(screen.getByRole("radio", { name: f.add.actionDeny }));
  assert.ok(screen.getByText(f.add.conflict));
  assert.equal(button(f.add.submit).disabled, true);
  fireEvent.change(screen.getByPlaceholderText(f.add.sourcePlaceholder), { target: { value: "198.51.100.5" } });
  assert.equal(screen.queryByText(f.add.conflict), null);
  assert.equal(button(f.add.submit).disabled, false);
  assert.equal(screen.getByRole("radio", { name: "HTTP" }).disabled, false);
});

test("a port range using both protocols shows a translated validation error", async () => {
  addRule({ initial: { ports: "8000-8090", protocol: "all" } });
  fireEvent.click(button(f.add.submit));
  assert.equal((await screen.findByRole("alert")).textContent, f.add.errors.rangeNeedsProtocol);
  assert.equal(globalThis.__firewallApi.post.mock.callCount(), 0);
});

test("a rule refused without field errors keeps the draft and reports the server message", async () => {
  const message = "This rule would block access to the panel.";
  globalThis.__firewallApi.post.mock.mockImplementation(async () => {
    throw { response: { status: 422, data: { errors: {}, message } } };
  });
  addRule({ initial: { ports: "8080", description: "Web panel" } });
  fireEvent.click(button(f.add.submit));
  await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "error", message }]));
  assert.equal(screen.getByLabelText(f.add.nameLabel).value, "Web panel");
  assert.equal(button(f.add.submit).disabled, false);
});

test("the web firewall log keeps whether each flagged request was blocked or only recorded", async () => {
  const { parseDetectLog } = await import("../lib/firewall/parse-detect-log.js");
  const line = (path, action) =>
    `203.0.113.9 - - [19/Dec/2026:02:20:40 +0530] "GET ${path} HTTP/2.0" 403 153 "-" "curl/8" waf=scanner action=${action}`;
  const rows = parseDetectLog([line("/a", "detected"), line("/b", "blocked"), line("/c", "").replace(" action=", "")]);
  assert.deepEqual(rows.map((row) => [row.target, row.action]), [["/c", null], ["/b", "blocked"], ["/a", "detected"]]);
  const en = JSON.parse(readFileSync("messages/en.json", "utf8")).applications.firewall.detect;
  assert.doesNotMatch(en.subtitle, /nothing was refused/i);
  assert.ok(en.blocked);
});
