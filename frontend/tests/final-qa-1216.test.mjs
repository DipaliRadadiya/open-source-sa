import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (p) => fs.readFileSync(p, "utf8");
const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];

// Final QA, 16 Dec: a length error names its limit; "Too long" alone left people guessing.
test("form length errors name the limit", () => {
  for (const f of ["role", "database", "account", "git", "application"]) {
    assert.doesNotMatch(read(`lib/schemas/${f}.js`), /\.max\(\d+, "tooLong"\)/, f);
  }
  for (const l of LOCALES) {
    const v = JSON.parse(read(`messages/${l}.json`)).validation;
    for (const k of ["max255", "max63", "max60", "max1000"]) assert.match(v[k], /\d/, `${l} ${k}`);
  }
});

// The Reissue popup's own button said "Set up SSL" on a site that already has HTTPS.
test("the reissue popup's button says Reissue", () => {
  const s = read("components/applications/domains/issue-cert-dialog.jsx");
  assert.match(s, /\{replacing \? t\("ssl\.reissue"\) : t\("ssl\.issue"\)\}/);
});

// Extracting into the top folder toasted 'Extracted into "".'
test("archive job toasts name the application folder instead of empty quotes", () => {
  const s = read("components/applications/files/archive-jobs-banner.jsx");
  assert.equal((s.match(/target: job\.target \|\| tFiles\("root"\)/g) ?? []).length, 2);
});

// A Git/static app's .env showed an "UNKNOWN" chip beside its path.
test("the .env editor hides the framework chip when the framework is unknown", () => {
  const s = read("components/applications/environment/environment-editor.jsx");
  assert.match(s, /isContainer \|\| \(env\.framework_title && env\.framework !== "unknown"\)/);
});

// A MongoDB database's tab said "Tables" over a card titled "Collections".
test("a MongoDB database's tab says Collections", () => {
  const tabs = read("components/databases/database-tabs.jsx");
  assert.match(tabs, /label: mongo \? tTables\("titleMongo"\) : t\("tables"\)/);
  assert.match(read("app/(app)/databases/[database]/page.jsx"), /mongo=\{data\.engine === "mongodb"\}/);
});

// Renaming the server left the old name in the sidebar and breadcrumb for up to 10 minutes.
test("saving server details drops the cached server name", () => {
  const hook = read("hooks/use-server-identity.js");
  assert.match(hook, /export function forgetServerIdentity\(\)/);
  assert.match(hook, /window\.addEventListener\(CHANGED, load\)/);
  const form = read("components/settings/general-form.jsx");
  assert.match(form, /await refreshAndWait\(\);\n\s+forgetServerIdentity\(\);/);
});

// The Dismissed sheet still showed "qasftp:SHA256:…" while the results said "Key of qasftp".
test("the Dismissed sheet names items like the results list", () => {
  const sheet = read("components/sync/ignored-sheet.jsx");
  assert.match(sheet, /<SyncItemName item=\{ignore\} \/>/);
  assert.doesNotMatch(sheet, /\{ignore\.resource_key\}<\/p>/);
  assert.match(read("components/sync/sync-results.jsx"), /export function SyncItemName/);
});

// OF-2 (backend 15 Dec): a previewed cron job carries evidence.name; show that, not a slice of the key.
test("a synced cron job uses evidence.name when the backend sends it", async () => {
  const { syncItemName } = await import("../lib/server/sync-names.js");
  const withName = syncItemName({ resource_type: "cronjob", resource_key: "qacron:abc123hash", evidence: { name: "Nightly report" } });
  assert.equal(withName.name, "Nightly report");
  assert.equal(withName.owner, "qacron");
  const without = syncItemName({ resource_type: "cronjob", resource_key: "qacron:backup-job" });
  assert.equal(without.name, "backup-job");
});

// "Все статусы" / "すべての状態" were cut to "Все статус" / "すべての状" in a fixed 160px filter.
test("the Applications list filters grow to fit their label in every language", () => {
  const s = read("components/applications/applications-table.jsx");
  assert.match(s, /className="w-full sm:w-auto sm:min-w-40 sm:shrink-0"/);
  assert.match(s, /className="w-full sm:w-auto sm:min-w-44 sm:shrink-0"/);
});
