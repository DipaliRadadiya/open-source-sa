import { afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { locales } from "../i18n/routing.js";
import { phpExtensionSchema, phpVersionSchema } from "../lib/schemas/php.js";
import { applicationPhpSchema } from "../lib/schemas/php-settings.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const translations = Object.fromEntries(locales.map((locale) => [
  locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")),
]));
const messages = translations.en;
let panel;

before(async () => {
  panel = await loadComponent("tests/support/application-php-harness.jsx", {
    "@/lib/api/client": "tests/support/php-panel-client.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});

beforeEach(() => {
  globalThis.__toasts = [];
  globalThis.__refreshes = 0;
});
afterEach(() => {
  cleanup();
  for (const method of Object.keys(panel.api)) delete panel.api[method];
});

function show(Component, props = {}) {
  const view = (values) => createElement(panel.RuntimeHarness, { messages },
    createElement(Component, { version: "8.4", canManage: true, ...values }));
  const { rerender } = render(view(props));
  return (values) => rerender(view(values));
}

const button = (name) => screen.getByRole("button", { name });

describe("Application PHP settings", () => {
  const text = messages.applications.php;
  const php = applicationPhpSchema.parse({
    application_id: 9, isolated: true, php_version: "8.4", available_versions: ["8.4"],
    settings: {}, overridden: { memory_limit: true },
    presets: [{ key: "small", title: "Small pool", pm_type: "ondemand", pm_max_children: 2 }],
  });
  const showPhp = (canManage = true) => show(panel.PhpPanel, { appId: 9, php, canManage });
  const select = (name) => screen.getByRole("combobox", { name: new RegExp(name) });
  async function custom(name) {
    const trigger = select(name);
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: text.custom }));
    return trigger;
  }

  test("custom PHP memory shows the 32M minimum before saving, including on OpenLiteSpeed", async () => {
    show(panel.PhpPanel, { appId: 9, php: { ...php, isolation_supported: false } });
    await custom(text.fields.memory);
    const input = screen.getByRole("textbox", { name: text.fields.memory });
    for (const value of ["15M", "24M", "32M"]) {
      fireEvent.change(input, { target: { value } });
      await act(async () => fireEvent.blur(input));
      assert.equal(Boolean(screen.queryByText(/Use at least 32M/)), value !== "32M", value);
    }
    for (const locale of locales) assert.match(translations[locale].validation.phpMemoryMin, /32M/, locale);
  });

  test("negative PHP time limits stay as typed and report the field's range on blur", async () => {
    showPhp();
    fireEvent.mouseDown(screen.getByRole("tab", { name: text.tabs.advanced }), { button: 0 });
    const input = screen.getByRole("textbox", { name: /max_input_time/ });
    for (const value of ["-12", "-20", "-2", "-1"]) {
      fireEvent.change(input, { target: { value: "" } });
      for (const key of value) fireEvent.change(input, { target: { value: input.value + key } });
      assert.equal(input.value, value);
      await act(async () => fireEvent.blur(input));
      assert.equal(Boolean(screen.queryByText(messages.validation.rangeInputTime)), value !== "-1");
    }
    fireEvent.mouseDown(screen.getByRole("tab", { name: new RegExp(text.tabs.basic) }), { button: 0 });
    await custom(text.fields.executionTime);
    const execution = screen.getByPlaceholderText(text.maxExecutionTimePlaceholder);
    fireEvent.change(execution, { target: { value: "-20" } });
    await act(async () => fireEvent.blur(execution));
    assert.equal(execution.value, "-20");
    assert.ok(screen.getByText(messages.validation.rangeSeconds3600));
  });

  test("each custom PHP limit and its preset have distinct IDs and share the field name", async () => {
    showPhp();
    const ids = new Set();
    for (const field of ["memory", "children", "upload", "executionTime", "inputVars"]) {
      const label = text.fields[field];
      const trigger = await custom(label);
      const input = trigger.closest('[data-slot="form-item"]').querySelector("input:not([type=hidden])");
      assert.ok(input.id && trigger.id);
      assert.notEqual(input.id, trigger.id, label);
      assert.equal(screen.getByRole("textbox", { name: label }), input);
      assert.equal(select(label), trigger);
      ids.add(input.id);
      ids.add(trigger.id);
    }
    assert.equal(ids.size, 10);
  });

  test("view-only PHP hides worker presets and explains all six disabled selectors", async () => {
    showPhp(false);
    assert.equal(Boolean(screen.queryByText(text.presetsLabel)), false);
    assert.equal(screen.queryByRole("button", { name: text.reset }), null);
    assert.equal(screen.queryByRole("button", { name: text.saveAction }), null);
    const selectors = screen.getAllByRole("combobox");
    assert.equal(selectors.length, 6);
    for (const selector of selectors) {
      assert.equal(selector.disabled, true);
      const hint = selector.parentElement;
      assert.equal(hint.tabIndex, 0);
      await act(async () => hint.focus());
      assert.match(screen.getByRole("tooltip").textContent, /permission to change/);
      await act(async () => hint.blur());
    }
  });
});

describe("Common PHP settings", () => {
  const settings = {
    memory_limit: "128M", upload_max_filesize: "2M", max_execution_time: 30,
    max_input_time: 60, max_input_vars: null, post_max_size: "8M",
  };
  let saves;
  beforeEach(async () => {
    saves = [];
    panel.api.get = async () => ({ data: { version: "8.4", settings } });
    panel.api.put = async (url, { safety_copy, ...payload }) => {
      assert.equal(url, "/php/versions/8.4/settings");
      assert.equal(safety_copy, true);
      saves.push(payload);
      return { data: { version: "8.4", settings: { ...settings, ...payload } } };
    };
    show(panel.PhpCommonSettings);
    await screen.findByDisplayValue("128M");
  });

  const memory = () => screen.getByRole("textbox", { name: /memory_limit/ });
  const type = (value) => fireEvent.change(memory(), { target: { value } });
  const save = () => fireEvent.click(button(messages.php.common.saveAction));
  const errors = () => [...document.querySelectorAll("[data-slot=form-message]")].map((e) => e.textContent).filter(Boolean);

  test("clearing a saved PHP setting reports a required field without blocking unset defaults", async () => {
    type("");
    await act(async () => save());
    assert.deepEqual(errors(), [messages.common.requiredField]);
    assert.equal(memory().getAttribute("aria-invalid"), "true");
    assert.deepEqual(saves, []);
    type("256M");
    await act(async () => save());
    assert.deepEqual(saves, [{ memory_limit: "256M" }]);
  });

  test("an invalid size explains the rule and prevents saving", async () => {
    type("-");
    save();
    await waitFor(() => assert.deepEqual(errors(), [messages.validation.phpSize]));
    assert.deepEqual(saves, []);
  });

  test("a size input filters invalid characters while typing", () => {
    type("abc");
    assert.equal(memory().value, "");
    type("e-.512 MB");
    assert.equal(memory().value, "512M");
  });

  test("correcting an invalid size clears the error and saves just that setting", async () => {
    type("-");
    save();
    await waitFor(() => assert.equal(errors().length, 1));
    type("256M");
    await waitFor(() => assert.deepEqual(errors(), []));
    save();
    await waitFor(() => assert.deepEqual(saves, [{ memory_limit: "256M" }]));
  });
});

describe("php.ini", () => {
  const file = { version: "8.4", path: "/etc/php/8.4/fpm/php.ini", contents: "memory_limit = 128M" };
  beforeEach(() => {
    panel.api.get = async () => ({ data: { php_ini: file } });
  });

  test("viewers can read and copy php.ini but cannot save or discard changes", async () => {
    show(panel.IniEditor, { canManage: false });
    const editor = await screen.findByRole("textbox", { name: /php.ini.*8.4/ });
    assert.equal(editor.value, file.contents);
    assert.equal(editor.readOnly, true);
    assert.ok(button(messages.services.phpIni.copy));
    assert.ok(!screen.queryByRole("button", { name: messages.services.phpIni.save }));
    assert.ok(!screen.queryByRole("button", { name: messages.php.ini.discard }));
  });

  test("saving requires acknowledgement and shows PHP diagnostics without discarding the edit", async () => {
    const contents = "memory_limit = [";
    const error = { message: "Configuration rejected.", php_errors: ["PHP: Syntax error on line 1", "PHP: Unexpected bracket"] };
    const writes = [];
    panel.api.put = async (url, body) => {
      writes.push({ url, body });
      throw { response: { status: 422, data: error } };
    };
    show(panel.IniEditor);
    const editor = await screen.findByRole("textbox");
    fireEvent.change(editor, { target: { value: contents } });
    const save = () => button(messages.services.phpIni.save);
    assert.equal(save().disabled, true);
    fireEvent.click(screen.getByRole("checkbox", { name: /I understand/ }));
    assert.equal(save().disabled, false);
    fireEvent.click(save());
    const alert = within(await screen.findByRole("alert"));
    assert.ok(alert.getByText(error.message));
    assert.ok(alert.getByText("Syntax error on line 1"));
    assert.ok(alert.getByText("Unexpected bracket"));
    assert.equal(editor.value, contents);
    assert.deepEqual(writes, [{ url: "/php/versions/8.4/ini", body: { contents, acknowledged: true, safety_copy: true } }]);
  });

  test("switching tabs preserves an unsaved php.ini edit", async () => {
    show(panel.PhpVersionTabs, {
      ini: createElement(panel.IniEditor, { version: "8.4", canManage: true }),
      initial: "ini", settings: "PHP configuration",
    });
    const editor = await screen.findByRole("textbox");
    fireEvent.change(editor, { target: { value: "memory_limit = 512M" } });
    const select = (name) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
    select(messages.php.tabs.settings);
    assert.ok(screen.getByText("PHP configuration"));
    select(messages.php.tabs.ini);
    assert.equal(screen.getByRole("textbox").value, "memory_limit = 512M");
  });
});

describe("PHP extensions", () => {
  const extensions = [
    phpExtensionSchema.parse({ name: "curl", installed: true, enabled: true }),
    phpExtensionSchema.parse({ name: "imagick", enabled: false }),
  ];
  const toggle = (name) => screen.getByRole("switch", { name: new RegExp(name) });

  test("viewers see which extensions are on without any switches", () => {
    show(panel.ExtensionsCard, { extensions, canManage: false });
    const list = within(screen.getByRole("list", { name: "Extensions" }));
    assert.ok(list.getByText("On"));
    assert.ok(list.getByText("Off"));
    assert.ok(!list.queryByRole("switch"));
  });

  test("required and installing extensions cannot be switched off", () => {
    show(panel.ExtensionsCard, {
      panelRequired: ["curl"],
      extensions: [extensions[0], { ...extensions[1], status: "installing", output: "Starting\nUnpacking imagick\n" }],
    });
    assert.ok(screen.getByText(messages.php.extensions.panelNeedsShort));
    assert.ok(!screen.queryByRole("switch", { name: /curl/ }));
    assert.equal(toggle("imagick").disabled, true);
    assert.ok(screen.getByText("Unpacking imagick"));
    assert.ok(screen.getByText(messages.php.extensions.installingNow));
  });

  test("enabling an extension locks other switches until the server replies", async () => {
    const request = Promise.withResolvers();
    const writes = [];
    panel.api.put = (url, body) => {
      writes.push({ url, body });
      return request.promise;
    };
    show(panel.ExtensionsCard, { extensions });
    fireEvent.click(toggle("imagick"));
    assert.ok(screen.getByText(messages.php.extensions.enabling));
    assert.equal(toggle("imagick").getAttribute("aria-busy"), "true");
    assert.equal(toggle("imagick").disabled, true);
    assert.equal(toggle("curl").disabled, true);
    assert.deepEqual(writes, [{ url: "/php/versions/8.4/extensions/imagick", body: { enabled: true } }]);
    await act(async () => request.resolve({ status: 200 }));
    assert.equal(toggle("curl").disabled, false);
    assert.equal(toggle("imagick").hasAttribute("aria-busy"), false);
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: "imagick turned on." }]);
  });

  test("OpenLiteSpeed allows installing missing extensions but not disabling installed ones", () => {
    show(panel.ExtensionsCard, { extensions, toggleSupported: false });
    assert.ok(!screen.queryByRole("switch"));
    assert.ok(screen.getByText(messages.php.extensions.noToggleNote));
    assert.ok(screen.getByText(messages.php.extensions.alwaysOn));
    assert.equal(button("Install").disabled, false);
  });
});

describe("ionCube Loader", () => {
  test("unsupported and externally managed loaders explain why no action is offered", () => {
    const update = show(panel.IonCubeCard, { ioncube: { supported: false, installed: false } });
    assert.ok(screen.getByText(/no loader for PHP 8.4/));
    assert.ok(!screen.queryByRole("button", { name: "Install" }));
    update({ ioncube: { installed: true, source: "external", loader_version: "14.4.0" } });
    assert.ok(screen.getByText("Loader 14.4.0"));
    assert.ok(screen.getByText(/Installed outside the panel/));
    assert.ok(!screen.queryByRole("button", { name: "Remove" }));
  });

  test("a failed loader install shows the server message, reference and retry action", () => {
    const ioncube = { supported: true, installed: false, status: "failed", message: "Download interrupted.", reason: "download_failed", reference: "ERR-1" };
    show(panel.IonCubeCard, { ioncube });
    assert.ok(screen.getByText(ioncube.message));
    assert.ok(screen.getByText(ioncube.reference));
    assert.ok(!screen.queryByText(ioncube.reason));
    assert.equal(button(messages.php.versions.retry).disabled, false);
  });

  test("removing the loader asks for confirmation and keeps a safety copy by default", async (t) => {
    const remove = t.mock.fn(async () => ({ status: 200 }));
    panel.api.delete = remove;
    show(panel.IonCubeCard, { ioncube: { supported: true, installed: true } });
    fireEvent.click(button("Remove"));
    const dialog = within(screen.getByRole("alertdialog", { name: messages.php.ioncube.removeConfirmTitle }));
    assert.equal(remove.mock.callCount(), 0);
    assert.ok(dialog.getByText(/Encrypted software on PHP 8.4 stops working/));
    assert.equal(dialog.getByRole("switch").getAttribute("aria-checked"), "true");
    const now = Date.now();
    t.mock.method(Date, "now", () => now + 500);
    fireEvent.click(dialog.getByRole("button", { name: "Remove" }));
    await waitFor(() => assert.equal(screen.queryAllByRole("alertdialog").length, 0));
    assert.deepEqual(remove.mock.calls.map((call) => call.arguments), [
      ["/php/versions/8.4/ioncube", { data: { safety_copy: true } }],
    ]);
  });

  test("the ionCube tab distinguishes idle, installed, installing and removing", () => {
    const update = show(panel.PhpVersionTabs);
    for (const [status, installed, label] of [["idle", false, "Off"], ["ready", true, "On"], ["installing", false, "Installing"], ["removing", true, "Removing"]]) {
      update({ ionCubeState: { supported: true, installed, status } });
      const tab = screen.getByRole("tab", { name: /ionCube/ });
      assert.ok(within(tab).getByText(label));
    }
  });
});

describe("Runtime versions", () => {
  test("incomplete PHP releases list missing packages and can be repaired but not made default", async (t) => {
    const install = t.mock.fn(async () => ({ status: 202 }));
    panel.api.post = install;
    const version = phpVersionSchema.parse({ version: "8.4", full_version: "8.4.14", missing_packages: ["curl", "zip"] });
    show(panel.PhpVersion, { version });
    assert.ok(screen.getByText("PHP 8.4.14"));
    assert.ok(screen.getByText("Incomplete"));
    assert.ok(screen.getByText(/Missing curl, zip\./));
    const makeDefault = button("Make default");
    assert.equal(makeDefault.disabled, true);
    fireEvent.focus(makeDefault.parentElement);
    assert.equal((await screen.findByRole("tooltip")).textContent, messages.php.versions.incompleteDefault);
    fireEvent.blur(makeDefault.parentElement);
    fireEvent.click(button("Complete install"));
    await waitFor(() => assert.equal(globalThis.__refreshes, 1));
    assert.deepEqual(install.mock.calls[0].arguments.slice(0, 2), ["/php/versions", { version: "8.4" }]);
  });

  test("failed PHP and Node installations with no files offer retry instead of removal", () => {
    for (const Component of [panel.PhpVersion, panel.NodeVersion]) {
      const version = { version: Component === panel.PhpVersion ? "8.4" : "22.0.0", status: "failed", output: "Package missing\n" };
      show(Component, { version });
      assert.ok(screen.getByText("Package missing"));
      assert.ok(button("Try again"));
      assert.ok(!screen.queryByRole("button", { name: "Remove" }));
      cleanup();
    }
  });

  test("npm is only marked current when the latest release is known and the API agrees", () => {
    const version = { version: "22.0.0", npm_version: "9.8.1", npm_update_available: false };
    const update = show(panel.NodeVersion, { version });
    assert.ok(button("Update npm"));
    assert.ok(!screen.queryByText(messages.node.table.npmCurrent));
    update({ version: { ...version, npm_latest: "9.8.0" } });
    assert.ok(screen.getByText(messages.node.table.npmCurrent));
    assert.ok(!screen.queryByRole("button", { name: "Update npm" }));
    update({ version: { ...version, npm_latest: "10.2.4", npm_update_available: true } });
    assert.ok(screen.getByText("npm 9.8.1 → 10.2.4"));
    assert.equal(button("Update npm").disabled, false);
  });
});

describe("Runtime messages", () => {
  test("an empty Node catalog points to a fetch problem at nodejs.org", () => {
    assert.match(messages.node.install.noneAvailable, /could not be fetched/);
    assert.match(messages.node.install.noneAvailable, /nodejs\.org/);
  });

  test("the npm action label omits version numbers", () => {
    assert.equal(messages.node.npm.action, "Update npm");
    assert.doesNotMatch(messages.node.npm.action, /\{version\}|\{current\}|\{latest\}/);
  });

  test("the installed npm label includes the version", () => {
    assert.match(messages.node.npm.installed, /\{version\}/);
  });

  test("pending extension labels distinguish enabling from disabling", () => {
    assert.equal(messages.php.extensions.enabling, "Enabling…");
    assert.equal(messages.php.extensions.disabling, "Disabling…");
  });

  test("on and off labels differ in every locale", () => {
    for (const [locale, { php }] of Object.entries(translations)) {
      const { stateOn, stateOff } = php.extensions;
      assert.ok(stateOn && stateOff && stateOn !== stateOff, locale);
    }
  });

  test("the incomplete installation note describes the missing packages", () => {
    assert.equal(messages.php.versions.incompleteDetail, "Missing {packages}. Complete the install to add them.");
  });

  test("all locales name the missing packages rather than counting them", () => {
    for (const [locale, { php }] of Object.entries(translations)) {
      assert.match(php.versions.incompleteDetail, /\{packages\}/, locale);
    }
  });

  test("all locales explain why an incomplete version cannot be the default", () => {
    for (const [locale, { php }] of Object.entries(translations)) {
      assert.ok(php.versions.incompleteDefault?.trim(), locale);
    }
  });

  test("repair actions and application warnings are translated in every locale", () => {
    for (const [locale, { php, applications }] of Object.entries(translations)) {
      for (const key of ["incomplete", "incompleteDetail", "completeInstall", "completing", "incompleteDefault"]) {
        assert.ok(php.versions[key]?.trim(), `${locale} php.versions.${key}`);
      }
      assert.ok(applications.form.runtimeIncomplete?.trim(), locale);
    }
  });

  test("every locale labels the tabs and each ionCube state", () => {
    for (const [locale, { php }] of Object.entries(translations)) {
      assert.ok(php.tabs?.extensions && php.tabs?.ioncube, locale);
      for (const key of ["onShort", "offShort", "unavailableShort", "installingShort", "removingShort", "failedShort"]) {
        assert.ok(php.ioncube[key], `${locale} php.ioncube.${key}`);
      }
      assert.notEqual(php.ioncube.onShort, php.ioncube.offShort, locale);
    }
  });

  test("ionCube has no obsolete layout hint", () => {
    assert.equal(messages.php.ioncube.hint, undefined);
  });
});
