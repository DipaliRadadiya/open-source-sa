// Password protection forces https whatever the Force HTTPS switch says; the screens say so.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const { certificateSchema } = await import("../lib/schemas/domain.js");
const { locales } = await import("../i18n/routing.js");
const ssl = read("components/applications/domains/ssl-section.jsx");
const security = read("components/applications/security/security-section.jsx");

test("the certificate keeps https_forced and https_forced_by, and old answers without them still parse", () => {
  const cert = certificateSchema.parse({ force_https: false, https_forced: true, https_forced_by: "password_protection" });
  assert.equal(cert.force_https, false);
  assert.equal(cert.https_forced_by, "password_protection");
  assert.equal(certificateSchema.parse({ force_https: true }).https_forced_by, undefined);
});

test("the switch still shows the user's own setting; the note shows only when the password forces https", () => {
  assert.match(ssl, /checked=\{cert\.force_https\}/);
  assert.match(ssl, /cert\.https_forced_by === "password_protection" \? t\("ssl\.forcedByPassword"\) : t\("ssl\.forceHttpsHint"\)/);
});

test("Password Protection lists its notes in one block; the https line only when the saved protection is on and the site has a certificate", () => {
  assert.match(security, /<Note title=\{t\("goodToKnow"\)\}>[\s\S]{0,400}serverProtected && application\.basic_auth_unencrypted === false \? \[t\("httpsRedirect"\)\]/);
});

test("both lines exist in every locale and are filled in", () => {
  for (const locale of locales) {
    const m = JSON.parse(read(`messages/${locale}.json`));
    assert.ok(m.applications.domains.ssl.forcedByPassword?.trim(), `${locale} forcedByPassword`); assert.ok(m.applications.security.goodToKnow?.trim(), `${locale} goodToKnow`);
    assert.ok(m.applications.security.httpsRedirect?.includes("https://"), `${locale} httpsRedirect`);
  }
});
