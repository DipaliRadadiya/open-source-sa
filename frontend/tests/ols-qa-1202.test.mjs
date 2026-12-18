import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// OLS check part 2 on .79 (2 Dec).
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const locales = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const msgs = (l) => JSON.parse(read(`messages/${l}.json`));

test("the delete dialog names the cron jobs the backend deletes with the site (d7cd1aea4)", () => {
  const dialog = read("components/applications/delete-application-dialog.jsx");
  assert.match(read("lib/api/cronjobs.js"), /export function getCronjobsForApplication\(applicationId[\s\S]{0,120}"filter\[application_id\]": applicationId/);
  assert.match(dialog, /getCronjobsForApplication\(application\.id, \{ signal: controller\.signal \}\)/);
  assert.match(dialog, /cronjobSchema\.pick\(\{ id: true, name: true \}\)/);
  assert.match(dialog, /\{cronjobs\.length \? \(\s*<p[\s\S]{0,120}t\("cronjobsGo", \{\s*count: cronjobs\.length,/);
  assert.match(dialog, /setDatabases\(\[\]\);\s*setCronjobs\(\[\]\);/);
  for (const l of locales) {
    const line = msgs(l).applications.delete.cronjobsGo;
    assert.match(line, /\{names\}/, `${l} names the jobs`);
    assert.match(line, /^\{count, plural,/, `${l} plural`);
  }
});

test("a certificate with a name out of line does not promise automatic renewal", () => {
  assert.match(read("components/applications/domains/ssl-section.jsx"), /t\(cert\.renewable && !hasCoverageGap \? "ssl\.expiresRenew" : "ssl\.expiresManual"/);
});

test("a queued setup no longer promises to start 'in a moment' (it waited 8 min behind n8n)", () => {
  for (const l of locales) {
    const pending = msgs(l).applications.details.pending;
    assert.ok(pending && pending.length > 10, l);
  }
  assert.doesNotMatch(msgs("en").applications.details.pending, /moment/);
});

test("Magic Login is hidden while the site is paused (it can only reach the 503 page)", () => {
  assert.match(read("app/(app)/applications/[application]/page.jsx"), /application\.status === "active" && canMagicLogin && !application\.is_disabled \? \([\s\S]{0,200}<MagicLoginLauncher/);
  assert.match(read("components/applications/application-row-actions.jsx"), /application\.status === "active" &&\s*!application\.is_disabled;/);
});

test("the change-type dialog never cuts a type name (de 390px showed 'Leere PH…' → 'Statisch…')", () => {
  const dialog = read("components/applications/site-type-relabel-dialog.jsx");
  assert.match(dialog, /"break-words text-sm",/);
  assert.doesNotMatch(dialog, /"truncate text-sm",/);
});

test("the php.ini path wraps on a phone instead of being cut", () => {
  assert.match(read("components/php/ini-editor.jsx"), /min-w-0 font-mono text-xs \[overflow-wrap:anywhere\] text-console-muted">\s*\{file\?\.path/);
});

test("a running scan counts what can be added, like the finished summary", () => {
  assert.match(read("components/sync/sync-summary.jsx"), /t\("summary\.foundSoFar", \{ count: addable \?\? loaded \}\)/);
});
