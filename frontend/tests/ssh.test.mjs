import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { installDom, loadComponent } from "./support/dom.mjs";
import { groupSshKeys, shortFingerprint, privateKeyFileName, addSshKeyFormSchema, keyCountsByUser } from "../lib/schemas/ssh-key.js";
import { sshKeySchema } from "../lib/schemas/system-user.js";
import { withSshItem, resolveNavItems, groupNavItems, isServerNavBuilt } from "../lib/navigation.js";
import { SSH_RISKS, SEVERE_SSH_RISKS, isSevereSshChange } from "../lib/settings/ssh-risks.js";
import { keyType } from "../lib/system-users/key-type.js";

installDom();
const { createElement } = await import("react");
const { cleanup, render, screen, fireEvent, within, act } = await import("@testing-library/react");
const { Providers, SshManagement, RemoveSshKeyDialog, SshForm, api } = await loadComponent("tests/support/ssh-harness.jsx", {
  "@/lib/api/client": "tests/support/ssh-client-stub.js",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "next/navigation": "tests/support/next-navigation-stub.js",
  sonner: "tests/support/sonner-stub.js",
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  for (const method of Object.values(api)) method.mock.resetCalls();
  globalThis.__toasts = [];
});

const dictionaries = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

test("the key type label distinguishes hardware keys and omits unknown types", () => {
  assert.deepEqual(keyType("ssh-ed25519"), { algo: "Ed25519", securityKey: false });
  assert.deepEqual(keyType("ssh-rsa"), { algo: "RSA", securityKey: false });
  assert.deepEqual(keyType("ecdsa-sha2-nistp384"), { algo: "ECDSA", securityKey: false });
  assert.deepEqual(keyType("sk-ssh-ed25519@openssh.com"), { algo: "Ed25519", securityKey: true });
  assert.deepEqual(keyType("sk-ecdsa-sha2-nistp256@openssh.com"), { algo: "ECDSA", securityKey: true });
  for (const none of [undefined, null, "", "x-unknown"]) assert.equal(keyType(none), null);
});

test("hardware security keys pass public key validation but arbitrary text fails", () => {
  const ok = (public_key) => sshKeySchema.safeParse({ name: "k", public_key }).success;
  assert.ok(ok("sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29t user@yubikey"));
  assert.ok(ok("sk-ecdsa-sha2-nistp256@openssh.com AAAAInNrLWVjZHNh user@yubikey"));
  assert.ok(ok("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA me"));
  assert.ok(!ok("not a key"));
});

test("every locale labels existing keys and hardware security keys", () => {
  for (const locale of locales) {
    const su = dictionaries[locale].systemUsers;
    assert.ok(su.toast.keyExists, `${locale}: keyExists`);
    assert.ok(su.sshKeys.securityKey.includes("{algo}"), `${locale}: securityKey`);
  }
});

const users = { name: "system_user", url: "/system-users", title: "System Users", level: "server", icon: "users", permissions: { view: true, manage: false } };
const firewall = { name: "firewall", url: "/firewall", title: "Firewall", level: "server", permissions: { view: true, manage: true } };

test("the SSH Keys sidebar item follows System Users and inherits its permissions", () => {
  const items = withSshItem([firewall, users]);
  assert.deepEqual(items.map((i) => i.name), ["firewall", "system_user", "ssh"]);
  const ssh = items[2];
  assert.equal(ssh.url, "/ssh");
  assert.equal(ssh.icon, "key-round");
  assert.deepEqual(ssh.permissions, users.permissions);
  assert.ok(isServerNavBuilt("/ssh"));
  const security = groupNavItems(resolveNavItems([firewall, users])).find((g) => g.key === "security");
  assert.deepEqual(security.items.map((i) => i.name), ["firewall", "system_user", "ssh"]);
});

test("SSH navigation requires System Users and respects an existing SSH item", () => {
  assert.deepEqual(withSshItem([firewall]).map((i) => i.name), ["firewall"]);
  const own = { ...users, name: "ssh", url: "/ssh", title: "SSH" };
  assert.deepEqual(withSshItem([users, own]).map((i) => i.title), ["System Users", "SSH"]);
});

test("keys are grouped by fingerprint, with each user's own name for it", () => {
  const rows = [
    { id: 1, name: "laptop", fingerprint: "SHA256:aaa", type: "ssh-ed25519", system_user: { id: 1, username: "alice" }, created_at_human: "2 days ago" },
    { id: 2, name: "work", fingerprint: "SHA256:aaa", type: "ssh-ed25519", system_user: { id: 2, username: "bob" } },
    { id: 3, name: "ci", fingerprint: "SHA256:bbb", type: "ssh-rsa", public_key: "ssh-rsa AAAA", system_user: { id: 1, username: "alice" } },
    { id: 4, name: "orphan", fingerprint: "SHA256:ccc", system_user: null },
  ];
  const keys = groupSshKeys(rows);
  assert.equal(keys.length, 2);
  assert.equal(keys[0].name, "laptop / work");
  assert.deepEqual(keys[0].users.map((u) => [u.username, u.keyName]), [["alice", "laptop"], ["bob", "work"]]);
  assert.equal(keys[0].publicKey, null);
  assert.equal(keys[1].publicKey, "ssh-rsa AAAA");
});

test("short fingerprints preserve both ends and private keys use OpenSSH filenames", () => {
  assert.equal(shortFingerprint("SHA256:abcdefghijklmnopqrstuvwxyz0123456789"), "SHA256:abcdef…456789");
  assert.equal(shortFingerprint("SHA256:short"), "SHA256:short");
  assert.equal(privateKeyFileName("rsa"), "id_rsa");
  assert.equal(privateKeyFileName("ed25519"), "id_ed25519");
});

test("SSH forms require a user and validate pasted keys and optional passphrases", () => {
  const base = { name: "laptop", type: "ed25519", passphrase: "", system_user_ids: [1] };
  assert.ok(addSshKeyFormSchema.safeParse({ ...base, mode: "paste", public_key: "ssh-ed25519 AAAAC3Nza" }).success);
  const bad = addSshKeyFormSchema.safeParse({ ...base, mode: "paste", public_key: "-----BEGIN OPENSSH PRIVATE KEY-----" });
  assert.equal(bad.error.issues[0].message, "sshKey");
  assert.equal(addSshKeyFormSchema.safeParse({ ...base, mode: "paste", public_key: "" }).error.issues[0].message, "requiredField");
  assert.ok(addSshKeyFormSchema.safeParse({ ...base, mode: "generate", public_key: "" }).success);
  assert.equal(addSshKeyFormSchema.safeParse({ ...base, mode: "generate", passphrase: "short" }).error.issues[0].message, "min8");
  assert.ok(addSshKeyFormSchema.safeParse({ ...base, mode: "generate", passphrase: "longenough" }).success);
  assert.equal(addSshKeyFormSchema.safeParse({ ...base, mode: "generate", system_user_ids: [] }).error.issues[0].message, "pickSystemUsers");
  assert.equal(
    addSshKeyFormSchema.safeParse({ ...base, mode: "paste", public_key: "ssh-ed25519 AAAAC3Nza", system_user_ids: [] }).error.issues[0].message,
    "pickSystemUsers",
  );
});

test("SSH strings and validation messages are present in every locale", () => {
  const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
  const en = flat(dictionaries.en.ssh).sort();
  for (const locale of locales) {
    const messages = dictionaries[locale];
    assert.deepEqual(flat(messages.ssh).sort(), en, locale);
    assert.ok(messages.common.navTitles.ssh, locale);
    assert.ok(messages.validation.pickSystemUsers && messages.validation.max1024, locale);
  }
});

test("key counts include shared keys for each holder", () => {
  const rows = [
    { id: 1, name: "a", fingerprint: "SHA256:a", system_user: { id: 1, username: "alice" } },
    { id: 2, name: "a", fingerprint: "SHA256:a", system_user: { id: 2, username: "bob" } },
    { id: 3, name: "b", fingerprint: "SHA256:b", system_user: { id: 1, username: "alice" } },
  ];
  assert.deepEqual(keyCountsByUser(rows), { 1: 2, 2: 1 });
});

test("key counts and login hints are localized separately from access settings", () => {
  for (const locale of locales) {
    const m = dictionaries[locale];
    assert.ok(m.systemUsers.create.keyLoginOn && m.systemUsers.create.keyLoginOff, locale);
    assert.match(m.systemUsers.keys.count, /\{count, plural/, locale);
    assert.doesNotMatch(m.ssh.accessOff, /SSH (access|アクセス)|SSH-Zugang|Acceso SSH|Accès SSH|Acesso SSH|SSH एक्सेस|Доступ по SSH/, locale);
  }
});

test("the SSH Keys page and navigation titles match", () => {
  for (const locale of locales) {
    const m = dictionaries[locale];
    assert.equal(m.common.navTitles.ssh, m.ssh.title, locale);
  }
  assert.equal(dictionaries.en.ssh.title, "SSH Keys");
});

test("changing only the SSH port is not a severe risk", () => {
  // The panel opens the new firewall port before switching SSH to it.
  assert.equal(isSevereSshChange(["port"]), false);
  assert.equal(isSevereSshChange([]), false);
  assert.equal(isSevereSshChange(), false);
});

test("sign-in changes that risk losing access are severe", () => {
  assert.equal(isSevereSshChange(["passwordOff"]), true);
  assert.equal(isSevereSshChange(["rootOff"]), true);
  assert.equal(isSevereSshChange(["rootPassword"]), true);
});

test("one severe change makes the entire SSH update severe", () => {
  assert.equal(isSevereSshChange(["port", "passwordOff"]), true);
  assert.equal(isSevereSshChange(["port", "rootOff", "passwordOff"]), true);
});

test("severe risks are a subset of the known risks", () => {
  for (const risk of SEVERE_SSH_RISKS) {
    assert.ok(SSH_RISKS.includes(risk), `"${risk}" is severe but not a known risk`);
  }
});

test("every consequence has wording in every locale", () => {
  for (const locale of locales) {
    const confirm = dictionaries[locale].settings.security.confirm;
    for (const risk of SSH_RISKS) {
      assert.equal(typeof confirm[risk], "string", `${locale}: settings.security.confirm.${risk}`);
    }
  }
});

const alex = { id: 5, username: "alex", ssh_access: true };
const sam = { id: 8, username: "sam", ssh_access: false };
const laptop = { id: 1, name: "Laptop", fingerprint: "SHA256:abc", type: "ssh-ed25519", system_user: alex };
const desktop = { id: 2, name: "Desktop", fingerprint: "SHA256:def", type: "ssh-rsa", system_user: sam };

function showKeys(props = {}) {
  return render(createElement(SshManagement, {
    keyRows: [laptop, desktop], keysRead: {}, users: [alex, sam], usersRead: {}, canManage: true, ...props,
  }), { wrapper: Providers });
}

test("viewers see key details but cannot open the add dialog or a management menu", () => {
  showKeys({ canManage: false, openAdd: true });
  const table = within(screen.getByRole("table"));
  assert.ok(table.getByText("Laptop"));
  assert.ok(table.getByText("Ed25519"));
  assert.ok(table.getByText("SHA256:abc"));
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(screen.queryByRole("button", { name: "Add a key" }), null);
  assert.equal(screen.queryByRole("button", { name: /Actions for/ }), null);
});

test("filtering by a user with SSH off shows only their keys and links to their account", () => {
  showKeys({ userFilter: sam.id, sshEnforced: true });
  const table = within(screen.getByRole("table"));
  assert.ok(table.getByText("Desktop"));
  assert.equal(table.queryByText("Laptop"), null);
  assert.ok(screen.getByText(/SSH login is off for sam, so their keys/));
  assert.equal(screen.getByRole("link", { name: "Open System Users" }).getAttribute("href"), "/system-users?search=sam");
  assert.ok(table.getByRole("link", { name: /SSH login is off for sam/ }));
});

test("unenforced SSH switches never mark a filtered user's keys as unusable", () => {
  showKeys({ userFilter: sam.id, sshEnforced: false });
  assert.ok(!screen.queryByText(/SSH login is off/));
  assert.ok(!screen.queryByRole("link", { name: /SSH login is off/ }));
  assert.ok(screen.getByText(dictionaries.en.systemUsers.sshNotEnforced.body));
});

test("an added key reports unenforced SSH switches instead of the API's access-off warning", async () => {
  api.post.mock.mockImplementationOnce(async () => ({ data: {
    results: [{ status: "added", system_user: sam, warnings: ["ssh_access_off"] }],
    warnings: ["ssh_port_closed"],
  } }));
  showKeys({ userFilter: sam.id, openAdd: true, sshEnforced: false });
  fireEvent.change(screen.getByRole("textbox", { name: /Label/ }), { target: { value: "Laptop" } });
  fireEvent.change(screen.getByRole("textbox", { name: /Public key/ }), { target: { value: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA" } });
  fireEvent.click(screen.getByRole("button", { name: "Add to 1 user" }));
  const dialog = within(await screen.findByRole("dialog", { name: dictionaries.en.ssh.addedTitle }));
  assert.ok(!dialog.queryByText(/SSH login is off/));
  assert.ok(dialog.getByText(dictionaries.en.systemUsers.sshNotEnforced.body));
  assert.ok(dialog.getByText(dictionaries.en.ssh.portClosed));
});

test("adding a key is disabled with a reason until a system user exists", async () => {
  showKeys({ keyRows: [], users: [] });
  const button = screen.getByRole("button", { name: "Add a key" });
  assert.equal(button.disabled, true);
  fireEvent.focus(button.parentElement);
  assert.equal((await screen.findByRole("tooltip")).textContent, "Add a system user first.");
});

test("a failed key list offers retry instead of an empty list", () => {
  showKeys({ keyRows: [], keysRead: { failed: true, status: 503, message: "Key store unavailable" } });
  const alert = screen.getByRole("alert");
  assert.match(alert.textContent, /Key store unavailable/);
  assert.ok(within(alert).getByRole("button", { name: "Try again" }));
  assert.equal(screen.queryByText("No SSH keys yet"), null);
});

test("adding an existing key reports the holder without announcing a new installation", async () => {
  api.post.mock.mockImplementationOnce(async () => ({ data: { results: [{ status: "existing", system_user: alex }] } }));
  showKeys({ openAdd: true, userFilter: alex.id });
  assert.equal(screen.getByRole("checkbox", { name: "alex" }).getAttribute("aria-checked"), "true");
  assert.equal(screen.getByRole("checkbox", { name: "sam" }).getAttribute("aria-checked"), "false");
  fireEvent.change(screen.getByRole("textbox", { name: /Label/ }), { target: { value: "Laptop" } });
  fireEvent.change(screen.getByRole("textbox", { name: /Public key/ }), { target: { value: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA" } });
  fireEvent.click(screen.getByRole("button", { name: "Add to 1 user" }));
  assert.ok(await screen.findByText("alex already has it"));
  assert.ok(screen.getByRole("dialog", { name: "SSH key not added" }));
  assert.deepEqual(api.post.mock.calls[0].arguments[1].system_user_ids, [alex.id]);
  assert.deepEqual(globalThis.__toasts ?? [], []);
});

test("closing a newly generated key asks before discarding the only private copy", async () => {
  api.post.mock.mockImplementationOnce(async () => ({
    data: { private_key: "fixture private copy", type: "ed25519", results: [{ status: "added", system_user: alex }] },
  }));
  showKeys({ users: [alex], openAdd: true });
  fireEvent.click(screen.getByRole("radio", { name: "Generate a new key" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Label/ }), { target: { value: "Laptop" } });
  fireEvent.click(screen.getByRole("button", { name: "Generate key" }));
  assert.ok(await screen.findByText("fixture private copy"));
  assert.ok(screen.getByRole("button", { name: "Download id_ed25519" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  assert.ok(screen.getByRole("alertdialog", { name: "Close without saving?" }));
  fireEvent.click(screen.getByRole("button", { name: "Go back" }));
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.ok(screen.getByText("fixture private copy"));
});

test("removal requires at least one holder and reports failures without closing", async () => {
  const request = Promise.withResolvers();
  api.delete.mock.mockImplementationOnce(() => request.promise);
  const [sshKey] = groupSshKeys([laptop, { ...laptop, id: 3, system_user: sam }]);
  render(createElement(RemoveSshKeyDialog, { sshKey, onOpenChange() {} }), { wrapper: Providers });
  assert.ok(screen.getByRole("alertdialog", { name: /Remove .*Laptop/ }));
  const first = screen.getByRole("checkbox", { name: "alex" });
  const second = screen.getByRole("checkbox", { name: "sam" });
  fireEvent.click(first);
  fireEvent.click(second);
  assert.equal(screen.getByRole("button", { name: "Remove from 0 users" }).disabled, true);
  fireEvent.click(second);
  assert.equal(api.delete.mock.callCount(), 0);
  await new Promise((resolve) => setTimeout(resolve, 450)); // ConfirmDialog ignores clicks during opening.
  fireEvent.click(screen.getByRole("button", { name: "Remove from 1 user" }));
  assert.equal(screen.getByRole("button", { name: "Removing…" }).disabled, true);
  assert.deepEqual(api.delete.mock.calls[0].arguments, ["/ssh-keys", { data: { fingerprint: laptop.fingerprint, system_user_ids: [sam.id] } }]);
  await act(async () => request.resolve({ data: { results: [{ status: "failed", system_user: sam }] } }));
  assert.match(screen.getByRole("alert").textContent, /Couldn't remove it from sam/);
  assert.equal(screen.getByRole("button", { name: "Remove from 1 user" }).disabled, false);
});

function showSignIn(security) {
  render(createElement(SshForm, { security, canManage: true }), { wrapper: Providers });
  return screen.getByRole("radio", { name: "With an SSH key only" });
}

test("the root password warning requires both password authentication and unrestricted root login", () => {
  for (const [permit_root_login, password_authentication, expected] of [
    ["yes", false, false], ["yes", true, true], ["prohibit-password", true, false], ["no", true, false],
  ]) {
    showSignIn({ permit_root_login, password_authentication });
    assert.equal(Boolean(screen.queryByText(dictionaries.en.settings.security.rootPasswordWarning)), expected);
    cleanup();
  }
});

test("unrestricted root login does not promise a password when only SSH keys are allowed", () => {
  showSignIn({ permit_root_login: "yes", password_authentication: false });
  const root = screen.getByRole("radio", { name: dictionaries.en.settings.security.rootLogin.option.yes.label });
  assert.equal(root.getAttribute("aria-checked"), "true");
  assert.doesNotMatch(root.closest("label").textContent, /with a password/i);
});

test("enabling password login when root is already permitted warns before saving", async () => {
  showSignIn({ permit_root_login: "yes", password_authentication: false });
  fireEvent.click(screen.getByRole("radio", { name: "With a password or an SSH key" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save SSH settings" })));
  assert.equal(api.put.mock.callCount(), 0);
  assert.ok(within(screen.getByRole("alertdialog")).getByText(dictionaries.en.settings.security.confirm.rootPassword));
});

test("viewers can focus the disabled SSH port and sign-in choices for a permission explanation", async () => {
  render(createElement(SshForm, { security: { port: 2222 }, canManage: false }), { wrapper: Providers });
  for (const control of [screen.getByDisplayValue("2222"), screen.getByRole("radio", { name: "With an SSH key only" })]) {
    assert.equal(control.disabled, true);
    const trigger = control.closest('[tabindex="0"]');
    assert.ok(trigger, "A disabled control needs a focusable reason");
    fireEvent.focus(trigger);
    assert.equal((await screen.findByRole("tooltip")).textContent, dictionaries.en.settings.common.noPermission);
    fireEvent.blur(trigger);
  }
  assert.equal(screen.queryByRole("button", { name: "Save SSH settings" }), null);
});

test("a server with no keys explains why password login cannot be switched off", () => {
  const keyOnly = showSignIn({ has_ssh_key: false, password_authentication: true });
  assert.equal(keyOnly.disabled, true);
  assert.ok(screen.getByText(/add one first, or you would lock yourself out/));
  assert.equal(screen.getByRole("button", { name: "Save SSH settings" }).disabled, true);
});

test("a server already using key-only login lets the user undo a draft password change", () => {
  const keyOnly = showSignIn({ has_ssh_key: false, password_authentication: false });
  fireEvent.click(screen.getByRole("radio", { name: "With a password or an SSH key" }));
  assert.equal(keyOnly.disabled, false);
  fireEvent.click(keyOnly);
  assert.equal(keyOnly.getAttribute("aria-checked"), "true");
  assert.equal(screen.getByRole("button", { name: "Save SSH settings" }).disabled, true);
});

test("saving key-only login warns about password lockout before changing the server", async () => {
  const keyOnly = showSignIn({ has_ssh_key: true, password_authentication: true });
  fireEvent.click(keyOnly);
  fireEvent.click(screen.getByRole("button", { name: "Save SSH settings" }));
  const warning = await screen.findByRole("alertdialog", { name: "Check this before you save" });
  assert.match(warning.textContent, /Password logins stop working/);
  assert.match(warning.textContent, /Test in another terminal/);
  fireEvent.click(screen.getByRole("button", { name: "Go back" }));
  assert.equal(api.put.mock.callCount(), 0);
});
