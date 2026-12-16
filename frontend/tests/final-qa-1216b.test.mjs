import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (p) => fs.readFileSync(p, "utf8");
const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const msgs = (l) => JSON.parse(read(`messages/${l}.json`));

// Krishna, 16 Dec — decisions after the final QA.
test("adding storage tests the details first and saves only when they pass (Dipali, 16 Dec)", () => {
  const s = read("components/integrations/storage/connect-dialog.jsx");
  // POST /destinations/test before POST /destinations; a failed or unrun test returns before anything is saved.
  assert.match(s, /const verdict = await probeDetails\(payload, t\("testFailedHere"\), t\("testNotRunUnsaved"\)\);\n\s+if \(!verdict\.ok\) \{\n\s+setTestError\(verdict\.message\);\n\s+return;/);
  assert.ok(s.indexOf("probeDetails(payload") < s.indexOf("await createDestination(payload)"));
  // "This server" and Google sign-in can't be pre-tested; only "This server" is still taken away on a failure.
  assert.match(s, /const testFirst = provider !== "local" && provider !== "google_drive_oauth";/);
  assert.match(s, /if \(provider === "local" && !verdict\.ok && !verdict\.notRun\) \{\n\s+const removed = await deleteDestination\(created\.id\)/);
  // The popup scrolls up to the message; it was above the fold while the user sat at the button.
  assert.match(s, /if \(testError\) testErrorRef\.current\?\.scrollIntoView\(/);
  assert.match(s, /<div ref=\{testErrorRef\} role="alert"/);
  assert.match(read("lib/api/storage.js"), /api\.post\(`\$\{BASE\}\/test`, payload\)/);
  assert.match(read("lib/storage/probe.js"), /if \(error\?\.response\?\.status === 422\) throw error;/);
  for (const l of LOCALES) {
    const c = msgs(l).storage.connect;
    for (const k of ["testing", "notSavedTitle", "testFailedHere", "testNotRunUnsaved"]) assert.ok(c[k], `${l} ${k}`);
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
