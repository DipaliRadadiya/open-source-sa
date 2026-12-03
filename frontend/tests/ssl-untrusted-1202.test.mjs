import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { certificateSchema } from "../lib/schemas/domain.js";
import { locales } from "../i18n/routing.js";

const root = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const ssl = read("components/applications/domains/ssl-section.jsx");
const tabs = read("components/applications/domains/domains-ssl-tabs.jsx");
const rows = read("components/applications/domains/domains-section.jsx");
const page = read("app/(app)/applications/[application]/domains/page.jsx");
const card = read("components/applications/domains-card.jsx");

test("the certificate keeps the API's trusted flag, and null stays 'not known'", () => {
  assert.equal(certificateSchema.parse({ trusted: false }).trusted, false);
  assert.equal(certificateSchema.parse({ trusted: true }).trusted, true);
  assert.equal(certificateSchema.parse({ trusted: null }).trusted, null);
  assert.equal(certificateSchema.parse({}).trusted, undefined);
});

test("a self-signed certificate is not shown as healthy on the SSL tab", () => {
  // Only an explicit false warns: null means the panel can't tell (older uploads), shown as today.
  assert.match(ssl, /const untrusted = cert\.trusted === false;/);
  assert.match(ssl, /const healthy = !expired && !servingStale && !hasCoverageGap && !untrusted;/);
  // "1 of 1 secured" under a self-signed certificate would repeat the claim the tile withdrew.
  assert.match(ssl, /t\(untrusted \? "ssl\.namesCountUntrusted" : "ssl\.namesCount"/);
  assert.match(ssl, /\{untrusted && !expired \? \(\s*<Note icon=\{ShieldAlert\}>\s*<p>\{t\("ssl\.untrusted"\)\}<\/p>/);
});

test("the SSL tab icon and every domain row say 'browser warning' instead of the green claim", () => {
  assert.match(page, /cert\.trusted === false\s*\?\s*"untrusted"/);
  // Links to the site still use https: the certificate is served, it just warns.
  assert.match(page, /secured=\{sslStatus === "active" \|\| sslStatus === "untrusted"\}/);
  assert.match(tabs, /status === "untrusted"\) return <ShieldAlert className="size-4 text-warning"/);
  assert.match(tabs, /t\("tabs\.untrusted"\)/);
  const untrustedRow = rows.indexOf('certificate.trusted === false) return { key: "untrusted"');
  const securedRow = rows.indexOf('return { key: "secured"');
  assert.ok(untrustedRow > 0 && untrustedRow < securedRow, "the untrusted check runs before the green one");
  assert.match(card, /untrusted = secure && certificate\.trusted === false/);
  // On the dashboard it is a line under the domains: a badge beside the button overflowed in Russian.
  assert.match(card, /\{untrusted \? \(\s*<li[^>]*>\s*<ShieldAlert[^>]*\/>\s*\{t\("tabs\.untrusted"\)\}/);
});

test("the three new strings exist and are translated in every locale", () => {
  const en = JSON.parse(read("messages/en.json")).applications.domains;
  for (const locale of locales) {
    const d = JSON.parse(read(`messages/${locale}.json`)).applications.domains;
    for (const [group, key] of [["ssl", "untrusted"], ["ssl", "namesCountUntrusted"], ["sslRow", "untrusted"], ["tabs", "untrusted"]]) {
      const value = d[group]?.[key];
      assert.ok(typeof value === "string" && value.trim(), `${locale} ${group}.${key}`);
      if (locale !== "en") assert.notEqual(value, en[group][key], `${locale} ${group}.${key} is still English`);
    }
  }
});

test("the applications list warns too, from the list's own certificate_trusted", async () => {
  const { applicationSchema } = await import("../lib/schemas/application.js");
  const base = { id: 1, name: "a", site_type: "php", status: "active" };
  // Not a passthrough schema: without the field declared it would be dropped silently.
  assert.equal(applicationSchema.parse({ ...base, certificate_trusted: false }).certificate_trusted, false);

  const mark = read("components/applications/tls-mark.jsx");
  assert.match(mark, /isServedOverTls\(application\) && application\?\.certificate_trusted === false/);
  assert.match(mark, /if \(browsersWarn\(application\)\) return "domains\.tabs\.untrusted";/);
});
