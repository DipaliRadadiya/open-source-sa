import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { offeredShells } from "../lib/system-users/offered-shells.js";

// System Users UX review, 2026-09-29 (reports/server/system-users.md, UX-1 … UX-11).
const root = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const su = (f) => read(`components/system-users/${f}`);
const locales = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const msgs = (l) => JSON.parse(read(`messages/${l}.json`)).systemUsers;

test("UX-1: a sudo user's SSH switch shows on, locked, with the reason", () => {
  const src = su("access-switch.jsx");
  assert.match(src, /const viaSudo = field === "ssh" && user\.sudo && user\.shell_allows_login !== false/);
  assert.match(src, /checked=\{viaSudo \? true : shown\}/);
  assert.match(src, /disabled=\{!canManage \|\| locked\}/);
  assert.match(src, /t\("sshViaSudo"\)/);
  const create = su("create-system-user-dialog.jsx");
  assert.match(create, /: sshViaSudo\s*\?\s*t\("sshViaSudo"\)/);
  assert.match(create, /checked=\{toggle\.locked \? toggle\.lockedValue : field\.value\}/);
  assert.match(create, /lockedValue: !noLoginShell/);
  for (const l of locales) assert.ok(msgs(l).sshViaSudo, l);
});

test("UX-2/3/7/10: wording", () => {
  const en = msgs("en");
  assert.doesNotMatch(en.create.passwordHint, /Set password/);
  // One line (Krishna 5 Oct): the password is already visible in the Password column.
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

test("UX-4: the legacy no-login shell is offered only to an account that has it", () => {
  const shells = [
    { value: "/bin/bash" },
    { value: "/usr/sbin/nologin" },
    { value: "/bin/false" },
  ];
  assert.deepEqual(offeredShells(shells, "/bin/bash").map((s) => s.value), ["/bin/bash", "/usr/sbin/nologin"]);
  assert.equal(offeredShells(shells, "/bin/false").length, 3);
  assert.equal(offeredShells(shells.slice(0, 2), "/bin/bash").length, 2);
});

test("UX-5/6: zero applications is plain text; the popup links to each application", () => {
  assert.match(su("apps-cell.jsx"), /<span className="text-xs text-muted-foreground">\{t\("appsCount", \{ count: 0 \}\)\}<\/span>/);
  const dialog = su("system-user-apps-dialog.jsx");
  assert.match(dialog, /href=\{`\/applications\/\$\{app\.id\}`\}/);
  assert.match(dialog, /prefetch=\{false\}/);
});

test("UX-9: the password dialog can generate, filling both fields", () => {
  const src = su("system-user-password-dialog.jsx");
  assert.match(src, /generatePassword\(\)/);
  assert.match(src, /setValue\("password_confirmation", value/);
});

test("UX-11: a locked switch carries a marker; the spinner sits on the switch, no empty slot beside it", () => {
  const ps = read("components/ui/pending-switch.jsx");
  assert.match(ps, /absolute inset-0 flex items-center justify-center/);
  assert.match(ps, /\{aside\}/);
  assert.doesNotMatch(ps, /size-4 shrink-0 items-center justify-center/);
  assert.match(su("access-switch.jsx"), /aside=\{canManage && locked \?/);
});

test("UX-11: every disabled switch lets the tap through to its reason (phones)", () => {
  assert.match(read("components/ui/switch.jsx"), /data-disabled:pointer-events-none/);
});

// 23 Nov (Krishna): no "no permission" tooltips; the switch just shows the state.
test("Services: the boot switch shows its state read-only without the permission", () => {
  const src = read("components/services/service-boot-switch.jsx");
  assert.match(src, /disabled=\{!canToggle\}/);
  assert.doesNotMatch(src, /noPermission|ReasonTooltip/);
});

// Krishna, 4 Nov: the popup's two narrow columns cut every domain and broke long names
// into six lines. One column with the app's logo, a status dot and a search for long lists.
test("the applications popup is one column with logos, status dots and a search for long lists", () => {
  const dialog = su("system-user-apps-dialog.jsx");
  assert.doesNotMatch(dialog, /sm:grid-cols-2/);
  assert.match(dialog, /<ul className="divide-y overflow-hidden rounded-lg border">/);
  assert.match(dialog, /<SiteTypeLogo name=\{app\.site_type\}/);
  assert.match(dialog, /<ApplicationStatusDot application=\{app\}/);
  assert.match(dialog, /shown\.length >= SEARCH_FROM \?/);
  assert.match(dialog, /ta\("noMatch", \{ query: query\.trim\(\) \}\)/);
  assert.match(dialog, /line-clamp-2/);
  // A tooltip never opens on a phone, so a long domain wraps instead of being cut.
  // A failed detail read leaves names only, and says so.
  assert.match(dialog, /\{detailFailed \? <p role="status" className="text-xs text-muted-foreground">\{t\("appsDetailFailed"\)\}<\/p> : null\}/);
  assert.match(dialog, /block break-all font-mono text-xs text-muted-foreground">\{app\.domain\}/);
});
