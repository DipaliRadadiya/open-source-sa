import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (p) => fs.readFileSync(p, "utf8");
const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const msgs = (l) => JSON.parse(read(`messages/${l}.json`));

// Krishna, 16 Dec — decisions after the final QA.
test("adding storage tests it before the popup closes; a refused login is shown there and nothing is kept", () => {
  const s = read("components/integrations/storage/connect-dialog.jsx");
  assert.match(s, /setPhase\("testing"\);\n\s+verdict = await probeDestination\(created\.id/);
  assert.match(s, /if \(!verdict\.ok && !verdict\.notRun\) \{\n\s+const removed = await deleteDestination\(created\.id\)/);
  assert.match(s, /setTestError\(verdict\.message\);\n\s+return;/);
  // the popup only closes after the test
  assert.ok(s.indexOf("setPhase(\"testing\")") < s.indexOf("toast.success(t(\"added\"), data?.folder"));
  for (const l of LOCALES) {
    const c = msgs(l).storage.connect;
    for (const k of ["testing", "notSavedTitle", "testFailedHere"]) assert.ok(c[k], `${l} ${k}`);
  }
});

test("a role must grant at least one permission, like Central", () => {
  const s = read("components/admin/roles/role-form.jsx");
  assert.match(s, /if \(counts\.view \+ counts\.manage === 0\) \{\n\s+setNoAccessError\(true\);/);
  for (const l of LOCALES) assert.ok(msgs(l).roles.form.atLeastOne, l);
});

test("file delete label and the new-domain toast say what really happens", () => {
  for (const l of LOCALES) {
    const m = msgs(l);
    assert.doesNotMatch(m.applications.files.delete.permanent.label, /instead|en su lugar|Stattdessen|代わりに/i, l);
    assert.match(m.applications.domains.toast.addedNeedsReissue, /\{domain\}/, l);
  }
  assert.equal(msgs("en").applications.files.delete.permanent.label, "Delete permanently (skip the Trash)");
  assert.match(msgs("en").applications.domains.toast.addedNeedsReissue, /Once its DNS points to this server/);
});
