import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// n8n on a server without Node 24 (LAMP test, 4 Dec): Review and create said "READY · 6 of 6" while
// Create was blocked, and the Node.js box said "offered no choices" instead of "not installed".
const form = readFileSync(new URL("../components/applications/create-application-form.jsx", import.meta.url), "utf8");
const services = readFileSync(new URL("../components/applications/required-services.jsx", import.meta.url), "utf8");
const locales = ["en", "de", "es", "fr", "hi", "ja", "pt", "ru"];

test("an outstanding service is a not-ready line in Review and create", () => {
  assert.match(form, /key: "services",[\s\S]{0,500}action: t\("form\.servicesInstallFirst"[\s\S]{0,200}ready: false/);
  assert.match(readFileSync(new URL("../components/applications/create-readiness-panel.jsx", import.meta.url), "utf8"), /item\.action \?\? t\(/);
  assert.match(form, /requiredServiceNames\(selected, \{ phpInstallable, nodeInstallable \}\)/);
  assert.match(services, /export function requiredServiceNames\(type, installable\)/);
});

test("an empty runtime chooser says the version is not installed", () => {
  assert.match(form, /const noOptionsText = isRuntime\s*\? t\("form\.runtimeNotInstalled"/);
  assert.doesNotMatch(form, /disabledReason=\{t\("form\.noOptions"\)\}/);
});

test("the new strings exist in every locale with their placeholders", () => {
  for (const locale of locales) {
    const f = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8")).applications.form;
    assert.match(f.servicesInstallFirst, /\{names\}/, locale);
    assert.ok(f.runtimeNotInstalled, locale);
    assert.ok(f.servicesItem, locale);
  }
});
