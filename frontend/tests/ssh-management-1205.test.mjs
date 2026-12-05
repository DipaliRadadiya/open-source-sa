import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { groupSshKeys, shortFingerprint, privateKeyFileName, addSshKeyFormSchema, keyCountsByUser } from "../lib/schemas/ssh-key.js";
import { withSshItem, resolveNavItems, groupNavItems, isServerNavBuilt } from "../lib/navigation.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Krishna, 5 Dec: SSH Management as its own page under Security, as in Central.

const users = { name: "system_user", url: "/system-users", title: "System Users", level: "server", icon: "users", permissions: { view: true, manage: false } };
const firewall = { name: "firewall", url: "/firewall", title: "Firewall", level: "server", permissions: { view: true, manage: true } };

test("the sidebar gets SSH Management right after System Users, with the same permission", () => {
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

test("no System Users item (no permission), no SSH item; a backend ssh item is used as is", () => {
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

test("fingerprints are shortened at both ends, private keys get the OpenSSH file name", () => {
  assert.equal(shortFingerprint("SHA256:abcdefghijklmnopqrstuvwxyz0123456789"), "SHA256:abcdef…456789");
  assert.equal(shortFingerprint("SHA256:short"), "SHA256:short");
  assert.equal(privateKeyFileName("rsa"), "id_rsa");
  assert.equal(privateKeyFileName("ed25519"), "id_ed25519");
});

test("the add form: paste needs a real public key and a user; generate needs neither; passphrase 8+", () => {
  const base = { name: "laptop", type: "ed25519", passphrase: "", system_user_ids: [1] };
  assert.ok(addSshKeyFormSchema.safeParse({ ...base, mode: "paste", public_key: "ssh-ed25519 AAAAC3Nza" }).success);
  const bad = addSshKeyFormSchema.safeParse({ ...base, mode: "paste", public_key: "-----BEGIN OPENSSH PRIVATE KEY-----" });
  assert.equal(bad.error.issues[0].message, "sshKey");
  assert.equal(addSshKeyFormSchema.safeParse({ ...base, mode: "paste", public_key: "" }).error.issues[0].message, "requiredField");
  assert.ok(addSshKeyFormSchema.safeParse({ ...base, mode: "generate", public_key: "" }).success);
  assert.equal(addSshKeyFormSchema.safeParse({ ...base, mode: "generate", passphrase: "short" }).error.issues[0].message, "min8");
  assert.ok(addSshKeyFormSchema.safeParse({ ...base, mode: "generate", passphrase: "longenough" }).success);
  // Krishna, 5 Dec: a pair can be generated for use elsewhere, so users are optional there; a pasted key needs someone.
  assert.ok(addSshKeyFormSchema.safeParse({ ...base, mode: "generate", system_user_ids: [] }).success);
  assert.equal(
    addSshKeyFormSchema.safeParse({ ...base, mode: "paste", public_key: "ssh-ed25519 AAAAC3Nza", system_user_ids: [] }).error.issues[0].message,
    "pickSystemUsers",
  );
});

test("the private key never leaves component state and closing unsaved asks first", () => {
  const dialog = read("components/ssh/add-ssh-key-dialog.jsx");
  assert.doesNotMatch(dialog, /localStorage|sessionStorage|document\.cookie/);
  assert.match(dialog, /holdsPrivateKey && !saved/);
  assert.match(dialog, /onCopied=\{onSaved\}/);
  assert.match(dialog, /link\.download = privateKeyFileName/);
  // A 500 with per-user results is the "installed nowhere" answer: show it, not a bare toast.
  assert.match(dialog, /status === 500 && Array\.isArray\(body\?\.results\)/);
});

test("without manage, the page shows no add, remove or add-to-users controls", () => {
  const page = read("components/ssh/ssh-management.jsx");
  assert.match(page, /const addButton = canManage \?/);
  assert.match(page, /\{canManage \? \(\s*<>\s*\{dialog\?\.kind === "add" \? \(\s*<AddSshKeyDialog/);
  assert.match(page, /if \(!canManage && !sshKey\.publicKey\) return null;/);
});

test("every ssh string exists in all 8 languages", () => {
  const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
  const en = flat(JSON.parse(read("messages/en.json")).ssh).sort();
  for (const locale of ["es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    const messages = JSON.parse(read(`messages/${locale}.json`));
    assert.deepEqual(flat(messages.ssh).sort(), en, locale);
    assert.ok(messages.common.navTitles.ssh, locale);
    assert.ok(messages.validation.pickSystemUsers && messages.validation.max1024, locale);
  }
});

// Krishna, 5 Dec (after the panel survey, memory/research-ssh-management.md): keys have one home.
test("SSH Management is one keys list: no SSH access tab, no per-user keys dialog anywhere", () => {
  const page = read("components/ssh/ssh-management.jsx");
  assert.doesNotMatch(page, /TabsTrigger|AccessSwitch|SshKeysDialog/);
  assert.match(page, /defaultUserIds=\{!dialog\.key && filter \? \[filter\] : \[\]\}/);
  assert.match(page, /openAdd && canManage/);
  const actions = read("components/system-users/system-user-row-actions.jsx");
  assert.doesNotMatch(actions, /sshKeysAction|SshKeysDialog/);
});

test("System Users shows each user's key count, leading to SSH Management for that user", () => {
  const rows = [
    { id: 1, name: "a", fingerprint: "SHA256:a", system_user: { id: 1, username: "alice" } },
    { id: 2, name: "a", fingerprint: "SHA256:a", system_user: { id: 2, username: "bob" } },
    { id: 3, name: "b", fingerprint: "SHA256:b", system_user: { id: 1, username: "alice" } },
  ];
  assert.deepEqual(keyCountsByUser(rows), { 1: 2, 2: 1 });
  const link = read("components/system-users/keys-link.jsx");
  assert.match(link, /href=\{`\/ssh\?user=\$\{user\.id\}`\}/);
  assert.match(link, /href=\{`\/ssh\?user=\$\{user\.id\}&add=1`\}/);
  assert.match(read("components/system-users/system-users-table.jsx"), /id: "keys"/);
  assert.match(read("components/system-users/system-users-cards.jsx"), /<KeysLink/);
});

test("a user whose SSH login is off is marked on every key they hold", () => {
  const page = read("components/ssh/ssh-management.jsx");
  assert.match(page, /const loginOff = \(id\) => users\.find\(\(u\) => u\.id === id\)\?\.ssh_access === false;/);
  assert.match(page, /item\.off \?/);
  assert.match(page, /filteredUser\.ssh_access === false/);
});

test("pasting a key while creating a user turns SSH login on until the switch is flipped by hand", () => {
  const src = read("components/system-users/create-system-user-dialog.jsx");
  assert.match(src, /if \(sshTouched \|\| noLoginShell\) return;\s*form\.setValue\("ssh_access", value\.trim\(\) !== ""/);
  assert.match(src, /syncSshWithKey\(event\.target\.value\)/);
  assert.match(src, /if \(toggle\.name === "ssh_access"\) setSshTouched\(true\);/);
  for (const locale of ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    const m = JSON.parse(read(`messages/${locale}.json`));
    assert.ok(m.systemUsers.create.keyLoginOn && m.systemUsers.create.keyLoginOff, locale);
    assert.match(m.systemUsers.keys.count, /\{count, plural/, locale);
    assert.doesNotMatch(m.ssh.accessOff, /SSH (access|アクセス)|SSH-Zugang|Acceso SSH|Accès SSH|Acesso SSH|SSH एक्सेस|Доступ по SSH/, locale);
  }
});

test("the page is called SSH Keys: it holds only keys (Krishna, 5 Dec)", () => {
  for (const locale of ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    const m = JSON.parse(read(`messages/${locale}.json`));
    assert.equal(m.common.navTitles.ssh, m.ssh.title, locale);
  }
  assert.equal(JSON.parse(read("messages/en.json")).ssh.title, "SSH Keys");
});

test("a key made for use elsewhere ends with its public key to copy, and the Key type explains both types", () => {
  const dialog = read("components/ssh/add-ssh-key-dialog.jsx");
  assert.match(dialog, /standalone: system_user_ids\.length === 0/);
  assert.match(dialog, /outcome\.standalone && outcome\.publicKey \?/);
  // Krishna, 7 Dec: each type has its own (i) inside its card, none on the "Key type" label.
  assert.match(dialog, /<TypeLabel name="Ed25519" info=\{t\("typeInfo\.ed25519"\)\} \/>/);
  assert.match(dialog, /<TypeLabel name="RSA 4096" info=\{t\("typeInfo\.rsa"\)\} \/>/);
  assert.match(dialog, /<FormLabel>\{t\("type"\)\}<\/FormLabel>/);
  assert.match(dialog, /hint: t\("typeEd25519"\)/);
  assert.match(dialog, /hint: t\("typeRsa"\)/);
  assert.match(read("lib/api/ssh-keys.js"), /\.\.\.\(system_user_ids\?\.length \? \{ system_user_ids \} : \{\}\)/);
});
