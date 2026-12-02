import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Krishna, 2 Dec: on Access & security the three explanation lines move behind the label's (i) icon.
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("SSH sign-in, root login and port explain themselves behind the info icon", () => {
  const form = read("components/settings/ssh-form.jsx");
  for (const key of ["signIn.hint", "rootLogin.hint", "port.hint"]) {
    assert.match(form, new RegExp(`info=\\{t\\("${key.replace(".", "\\.")}"\\)\\}`), key);
    assert.doesNotMatch(form, new RegExp(`\\bhint=\\{t\\("${key.replace(".", "\\.")}"\\)\\}`), key);
  }
});

test("a settings row passes info to the label's hint (the touch-friendly popover)", () => {
  const row = read("components/settings/setting-row.jsx");
  assert.match(row, /<As className="text-sm font-medium" required=\{required\} hint=\{info\}>/);
  assert.match(row, /export function Row\(\{ label, hint, info,/);
  assert.match(read("components/ui/label.jsx"), /Popover, not tooltip: Radix tooltips don't open on touch\./);
});
