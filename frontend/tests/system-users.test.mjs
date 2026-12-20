import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { installDom, loadComponent } from "./support/dom.mjs";
import { generatePassword } from "../lib/applications/generate-password.js";
import { fallbackSystemUsername, suggestSystemUsername as suggest } from "../lib/applications/system-username.js";
import { passwordRules, passwordMeetsRules, DEFAULT_PASSWORD_POLICY } from "../lib/auth/password-rules.js";
import { changePasswordSchema } from "../lib/schemas/account.js";
import { applicationSchema, systemUsersResponseSchema } from "../lib/schemas/application.js";
import { registerSchema } from "../lib/schemas/auth.js";
import { addSshKeyFormSchema } from "../lib/schemas/ssh-key.js";
import { sshKeySchema } from "../lib/schemas/system-user.js";
import { BULK_FIXES, BULK_REASONS, bulkDeleteOutcome } from "../lib/system-users/bulk-delete.js";
import { offeredShells } from "../lib/system-users/offered-shells.js";

installDom();
const { createElement } = await import("react");
const { cleanup, render, screen, fireEvent, waitFor, act } = await import("@testing-library/react");
const { Providers, AccessSwitch, KeysLink, BulkDeleteDialog, SystemUserPasswordDialog, CreateSystemUserDialog, api } =
  await loadComponent("tests/support/system-users-harness.jsx", {
    "@/lib/api/client": "tests/support/system-users-client-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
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

test("generated passwords contain uppercase, lowercase and numeric characters", () => {
  for (let i = 0; i < 5000; i += 1) {
    const p = generatePassword();
    assert.match(p, /[A-Z]/, `no uppercase: ${p}`);
    assert.match(p, /[a-z]/, `no lowercase: ${p}`);
    assert.match(p, /[0-9]/, `no digit: ${p}`);
    assert.equal(p.length, 20);
  }
});

test("generated passwords avoid easily confused characters", () => {
  for (let i = 0; i < 2000; i += 1) {
    assert.doesNotMatch(generatePassword(), /[0O1lI]/);
  }
});

test("a shorter password is still exactly the length asked for", () => {
  assert.equal(generatePassword(10).length, 10);
  assert.equal(generatePassword(4).length, 4);
  assert.equal(generatePassword(2).length, 2);
});

// Fixed positions for required characters reduce the password search space.
test("the guaranteed characters are not always in the same position", () => {
  const firstIsUpper = new Set();
  for (let i = 0; i < 500; i += 1) firstIsUpper.add(/[A-Z]/.test(generatePassword()[0]));
  assert.equal(firstIsUpper.size, 2, "first character was always the same class");
});

const ok = (value) => Object.fromEntries(passwordRules(value).map((r) => [r.key, r.ok]));

test("password length, case and number checks report independently", () => {
  assert.deepEqual(ok(""), { length: false, case: false, number: false });
  assert.deepEqual(ok("short1A"), { length: false, case: true, number: true });
  assert.deepEqual(ok("alllowercase1"), { length: true, case: false, number: true });
  assert.deepEqual(ok("ALLUPPERCASE1"), { length: true, case: false, number: true });
  assert.deepEqual(ok("NoDigitsHere"), { length: true, case: true, number: false });
  assert.deepEqual(ok("CorrectHorse1"), { length: true, case: true, number: true });
});

test("null and undefined passwords fail all rules without throwing", () => {
  // field.value is undefined on first render.
  assert.deepEqual(ok(undefined), { length: false, case: false, number: false });
  assert.deepEqual(ok(null), { length: false, case: false, number: false });
});

test("the default minimum password length is ten characters", () => {
  assert.equal(passwordRules("Abcdefghi1")[0].ok, true);
  assert.equal(passwordRules("Abcdefgh1")[0].ok, false);
});

test("the checklist agrees with both schemas it describes", () => {
  const candidates = [
    "",
    "short1A",
    "alllowercase1",
    "ALLUPPERCASE1",
    "NoDigitsHere",
    "Abcdefghi1",
    "CorrectHorse1",
    "  Padded  1A  ",
  ];

  for (const password of candidates) {
    const expected = passwordMeetsRules(password);

    const register = registerSchema.safeParse({
      name: "A",
      username: "a",
      password,
      password_confirmation: password,
    });
    assert.equal(register.success, expected, `register disagreed on ${JSON.stringify(password)}`);

    const change = changePasswordSchema.safeParse({
      current_password: "whatever",
      password,
      password_confirmation: password,
    });
    assert.equal(change.success, expected, `change disagreed on ${JSON.stringify(password)}`);
  }
});

test("only the rules the policy asks for are shown", () => {
  const relaxed = { min_length: 8, requires_mixed_case: false, requires_number: false, requires_symbol: false };
  assert.deepEqual(passwordRules("abcdefgh", relaxed).map((r) => r.key), ["length"]);
  assert.equal(passwordMeetsRules("abcdefgh", relaxed), true);
});

test("a symbol requirement appears only when the policy sets it", () => {
  const strict = { min_length: 10, requires_mixed_case: true, requires_number: true, requires_symbol: true };
  assert.equal(passwordRules("CorrectHorse1", strict).some((r) => r.key === "symbol"), true);
  assert.equal(passwordMeetsRules("CorrectHorse1", strict), false);
  assert.equal(passwordMeetsRules("CorrectHorse1!", strict), true);
  assert.equal(passwordMeetsRules("CorrectHorse1"), true);
});

test("the length rule carries the number it is checking", () => {
  const [length] = passwordRules("", { ...DEFAULT_PASSWORD_POLICY, min_length: 16 });
  assert.equal(length.min, 16);
  assert.equal(passwordMeetsRules("Abcdefghijklmno1", { ...DEFAULT_PASSWORD_POLICY, min_length: 16 }), true);
  assert.equal(passwordMeetsRules("Abcdefghi1", { ...DEFAULT_PASSWORD_POLICY, min_length: 16 }), false);
});

test("a missing or partial policy falls back rather than showing nothing", () => {
  assert.deepEqual(passwordRules("", null).map((r) => r.key), ["length", "case", "number"]);
  assert.deepEqual(passwordRules("", {}).map((r) => r.key), ["length", "case", "number"]);
  assert.equal(passwordRules("", { min_length: undefined })[0].min, DEFAULT_PASSWORD_POLICY.min_length);
});

test("suggested usernames strip leading digits and prefix reserved names", () => {
  assert.equal(suggest("QA WordPress"), "qa-wordpress");
  assert.equal(suggest("Café Blog"), "cafe-blog");
  assert.equal(suggest("2024 Campaign"), "campaign");
  assert.equal(suggest("root"), "app-root");
  assert.equal(suggest("日本語"), "");
});

test("a taken name gets a suffix and stays within 32 characters", () => {
  assert.equal(suggest("My Blog", ["my-blog", "my-blog-2"]), "my-blog-3");
  const long = suggest("a".repeat(40), ["a".repeat(32)]);
  assert.ok(long.length <= 32 && long.endsWith("-2"));
  assert.match(long, /^[a-z_][a-z0-9_-]{0,31}$/);
});

test("the fallback username uses the app-xxxx format and avoids taken names", () => {
  const name = fallbackSystemUsername(["app-aaaa"]);
  assert.match(name, /^app-[a-z0-9]{4}$/);
  assert.notEqual(name, "app-aaaa");
});

test("system user creation and selection are translated in every locale", () => {
  const keys = [
    "generateSystemUser",
    "generateSystemUserHint",
    "pickSystemUser",
    "pickSystemUserHint",
    "systemUserNew",
    "systemUserUsername",
    "systemUserPassword",
    "systemUserPasswordHint",
  ];

  for (const locale of locales) {
    const messages = dictionaries[locale];
    for (const key of keys) {
      const value = messages.applications?.form?.[key];
      assert.equal(typeof value, "string", `${locale}: form.${key} must exist`);
      assert.ok(value.length > 0, `${locale}: form.${key} must not be empty`);
    }
  }
});

test("an application with a missing system user and null paths still parses", () => {
  const parsed = applicationSchema.safeParse({
    id: 7, name: "orphan", site_type: "wordpress", status: "active", system_user: null, document_root: null, path: null,
  });
  assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues));
  assert.equal(parsed.data.system_user, null, "null must survive: it is what tells the layout");
});

test("bulk deletion preserves each failure reason by user ID", () => {
  const outcome = bulkDeleteOutcome({
    deleted: false,
    succeeded: [16],
    failed: [
      { id: 1, username: "qawp", reason: "has_applications" },
      { id: 17, username: "qabulkb", reason: "has_processes" },
      { id: 18, username: "x", reason: "something_new", reference: "abc123" },
    ],
  });
  assert.deepEqual(outcome.succeeded, [16]);
  assert.deepEqual(outcome.failures[1], { reason: "has_applications", reference: null });
  assert.deepEqual(outcome.failures[17], { reason: "has_processes", reference: null });
  assert.deepEqual(outcome.failures[18], { reason: "failed", reference: "abc123" });
});

test("the outcome survives an empty or odd reply", () => {
  assert.deepEqual(bulkDeleteOutcome(), { succeeded: [], failures: {} });
  assert.deepEqual(bulkDeleteOutcome({ succeeded: null, failed: [{ reason: "failed" }] }), { succeeded: [], failures: {} });
});

test("bulk deletion reasons and fixes are translated in every locale", () => {
  for (const locale of locales) {
    const { reason, fix } = dictionaries[locale].systemUsers.bulk;
    for (const key of BULK_REASONS) assert.ok(reason[key], `${locale}: reason.${key}`);
    for (const key of BULK_FIXES) assert.ok(fix[key], `${locale}: fix.${key}`);
  }
});

test("both forms limit SSH key labels to 255 characters", () => {
  const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl test";
  assert.equal(sshKeySchema.safeParse({ name: "x".repeat(255), public_key: key }).success, true);
  const long = sshKeySchema.safeParse({ name: "x".repeat(256), public_key: key });
  assert.equal(long.success, false);
  assert.equal(long.error.issues[0].message, "max255");
  const add = addSshKeyFormSchema.safeParse({ mode: "paste", name: "x".repeat(256), public_key: key, system_user_ids: [1] });
  assert.equal(add.error.issues[0].message, "max255");
});

test("the list keeps ssh_access_enforced instead of stripping it", () => {
  const meta = { current_page: 1, per_page: 10, total: 0, last_page: 1 };
  for (const value of [false, true, null]) {
    const parsed = systemUsersResponseSchema.parse({ system_users: [], meta: { ...meta, ssh_access_enforced: value } });
    assert.equal(parsed.meta.ssh_access_enforced, value);
  }
});

const msgs = (locale) => dictionaries[locale].systemUsers;

test("account notices name deleted users and avoid shell commands", () => {
  for (const locale of locales) {
    const s = dictionaries[locale].systemUsers;
    assert.doesNotMatch(s.create.subtitle, /useradd/, locale);
    assert.doesNotMatch(s.delete.description, /userdel/, locale);
    assert.match(s.toast.alreadyGone, /\{username\}/, locale);
    assert.ok(s.toast.sshOffNotEnforced, locale);
  }
});

test("every locale explains why sudo users have SSH access", () => {
  for (const l of locales) assert.ok(msgs(l).sshViaSudo, l);
});

test("password labels agree and SSH notices stay short", () => {
  const en = msgs("en");
  assert.doesNotMatch(en.create.passwordHint, /Set password/);
  assert.doesNotMatch(en.create.passwordHint, /⋯/);
  assert.ok(en.create.passwordHint.length < 70);
  assert.equal(en.password.title, en.password.open);
  assert.equal(en.create.publicKey, "SSH public key");
  assert.ok(en.sshNotEnforced.body.length < 140);
  for (const l of locales) {
    const m = msgs(l);
    assert.equal(m.password.title, m.password.open, `${l}: dialog title matches the menu item`);
    assert.ok(m.sshNotEnforced.body.length < 200, l);
  }
});

test("the legacy no-login shell is offered only to an account that has it", () => {
  const shells = [
    { value: "/bin/bash" },
    { value: "/usr/sbin/nologin" },
    { value: "/bin/false" },
  ];
  assert.deepEqual(offeredShells(shells, "/bin/bash").map((s) => s.value), ["/bin/bash", "/usr/sbin/nologin"]);
  assert.equal(offeredShells(shells, "/bin/false").length, 3);
  assert.equal(offeredShells(shells.slice(0, 2), "/bin/bash").length, 2);
});

const user = { id: 7, username: "alex", sudo: false, ssh_access: false, shell_allows_login: true };
const show = (Component, props) => render(createElement(Component, props), { wrapper: Providers });

test("viewers can open assigned keys but cannot add the first key", () => {
  const { rerender } = show(KeysLink, { user, count: 2, canManage: false });
  assert.equal(screen.getByRole("link", { name: "2 keys" }).getAttribute("href"), "/ssh?user=7");
  rerender(createElement(KeysLink, { user, count: 0, canManage: false }));
  assert.ok(screen.getByText("No keys"));
  assert.equal(screen.queryByRole("link"), null);
  rerender(createElement(KeysLink, { user, count: 0, canManage: true }));
  assert.equal(screen.getByRole("link", { name: "Add key" }).getAttribute("href"), "/ssh?user=7&add=1");
});

test("sudo forces SSH login on and explains the locked switch", async () => {
  show(AccessSwitch, { user: { ...user, sudo: true }, field: "ssh" });
  const ssh = screen.getByRole("switch", { name: "SSH login" });
  assert.equal(ssh.disabled, true);
  assert.equal(ssh.getAttribute("aria-checked"), "true");
  fireEvent.focus(ssh.closest("[tabindex='0']"));
  assert.match((await screen.findByRole("tooltip")).textContent, /Turn off sudo to control SSH/);
});

test("a shell that refuses login keeps SSH off and names the blocking shell", async () => {
  show(AccessSwitch, { user: { ...user, shell_allows_login: false, shell: "/bin/false" }, field: "ssh" });
  const ssh = screen.getByRole("switch", { name: "SSH login" });
  assert.equal(ssh.disabled, true);
  assert.equal(ssh.getAttribute("aria-checked"), "false");
  fireEvent.focus(ssh.closest("[tabindex='0']"));
  assert.match((await screen.findByRole("tooltip")).textContent, /\/bin\/false.*refuses login/);
});

test("cancelling the root access warning leaves sudo off without saving", () => {
  show(AccessSwitch, { user, field: "sudo" });
  const sudo = screen.getByRole("switch", { name: "Sudo access" });
  fireEvent.click(sudo);
  const dialog = screen.getByRole("alertdialog", { name: "Grant root access?" });
  assert.match(dialog.textContent, /alex can run commands as root/);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.equal(sudo.getAttribute("aria-checked"), "false");
  assert.equal(api.put.mock.callCount(), 0);
});

test("an account deleted elsewhere reverts the pending SSH change and names the user", async () => {
  const request = Promise.withResolvers();
  api.put.mock.mockImplementationOnce(() => request.promise);
  show(AccessSwitch, { user, field: "ssh" });
  const ssh = screen.getByRole("switch", { name: "SSH login" });
  fireEvent.click(ssh);
  assert.equal(ssh.getAttribute("aria-busy"), "true");
  fireEvent.click(ssh);
  assert.equal(api.put.mock.callCount(), 1);
  await act(async () => request.reject({ response: { status: 404 } }));
  assert.equal(ssh.getAttribute("aria-checked"), "false");
  assert.equal(ssh.getAttribute("aria-busy"), "false");
  assert.deepEqual(globalThis.__toasts, [{ kind: "info", message: "alex had already been deleted." }]);
});

test("turning off unenforced SSH access explains when the change takes effect", async () => {
  api.put.mock.mockImplementationOnce(async () => ({ data: {} }));
  show(AccessSwitch, { user: { ...user, ssh_access: true }, field: "ssh", sshEnforced: false });
  await act(async () => fireEvent.click(screen.getByRole("switch", { name: "SSH login" })));
  assert.deepEqual(api.put.mock.calls[0].arguments, ["/system-users/7/ssh", { ssh_access: false }]);
  assert.match(globalThis.__toasts[0].message, /takes effect once you save Settings/);
});

test("password generation fills both fields and keeps the SSH restriction visible", async () => {
  show(SystemUserPasswordDialog, { user, open: true, sshPasswordOff: true, canOpenSecurity: false });
  const password = screen.getByLabelText(/New password/);
  assert.equal(document.activeElement, password);
  assert.ok(screen.getByText(/Use an SSH key instead/));
  assert.equal(screen.queryByRole("link"), null);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Generate" })));
  assert.ok(passwordMeetsRules(password.value));
  assert.equal(screen.getByLabelText(/Confirm password/).value, password.value);
});

test("bulk deletion confirms the accounts and sends the session choice in one request", async () => {
  const request = Promise.withResolvers();
  api.delete.mock.mockImplementationOnce(() => request.promise);
  let outcome;
  show(BulkDeleteDialog, {
    users: [user, { id: 9, username: "sam" }], open: true, onDone: (value) => { outcome = value; },
  });
  assert.ok(screen.getByRole("alertdialog", { name: "Delete 2 system users?" }));
  assert.deepEqual(screen.getAllByRole("listitem").map((row) => row.textContent).slice(-2), ["alex", "sam"]);
  const sessions = screen.getByRole("checkbox", { name: "End sessions" });
  assert.equal(sessions.getAttribute("aria-checked"), "false");
  fireEvent.click(sessions);
  assert.equal(api.delete.mock.callCount(), 0);
  await new Promise((resolve) => setTimeout(resolve, 450)); // ConfirmDialog guards against accidental double clicks.
  fireEvent.click(screen.getByRole("button", { name: "Delete 2 users" }));
  assert.equal(screen.getByRole("button", { name: "Deleting…" }).disabled, true);
  assert.equal(api.delete.mock.callCount(), 1);
  assert.deepEqual(api.delete.mock.calls[0].arguments, ["/system-users", { data: { ids: [7, 9], end_sessions: true } }]);
  request.resolve({ data: { succeeded: [7], failed: [{ id: 9, reason: "has_applications" }] } });
  await waitFor(() => assert.deepEqual(outcome, {
    succeeded: [7], failures: { 9: { reason: "has_applications", reference: null } },
  }));
  assert.deepEqual(globalThis.__toasts ?? [], []);
});

test("a pasted key enables login until the new account's SSH switch is set manually", async () => {
  const shell = { value: "/bin/bash", title: "Bash", allows_login: true, description: "Interactive login shell" };
  api.get.mock.mockImplementationOnce(async () => ({ data: { shells: [shell] } }));
  await act(async () => { show(CreateSystemUserDialog, { open: true }); });
  const key = screen.getByRole("textbox", { name: /SSH public key/ });
  fireEvent.change(key, { target: { value: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA" } });
  assert.ok(screen.getByText("SSH login turns on, so this key works."));
  fireEvent.click(screen.getByRole("button", { name: "More options" }));
  assert.ok(screen.getByText(shell.description));
  const login = screen.getByRole("switch", { name: "Allow SSH login" });
  assert.equal(login.getAttribute("aria-checked"), "true");
  fireEvent.click(login);
  fireEvent.change(key, { target: { value: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA laptop" } });
  assert.equal(login.getAttribute("aria-checked"), "false");
  assert.ok(screen.getByText("SSH login is off, so this key won't work yet."));
});

test("a new user's key hint explains when the SSH switch is not enforced", async () => {
  api.get.mock.mockImplementationOnce(async () => ({ data: { shells: [] } }));
  await act(async () => { show(CreateSystemUserDialog, { open: true, sshEnforced: false }); });
  fireEvent.change(screen.getByRole("textbox", { name: /SSH public key/ }), { target: { value: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA" } });
  fireEvent.click(screen.getByRole("button", { name: "More options" }));
  fireEvent.click(screen.getByRole("switch", { name: "Allow SSH login" }));
  assert.ok(!screen.queryByText(dictionaries.en.systemUsers.create.keyLoginOff));
  assert.ok(screen.getByText(dictionaries.en.systemUsers.sshNotEnforced.body));
});
