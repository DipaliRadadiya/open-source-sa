import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const card = read("components/forms/central-sign-in.jsx");
const page = read("app/(auth)/magic-login/page.jsx");
const actions = read("lib/auth/auth-actions.js");
const { safeNext } = await import("../lib/auth/safe-next.js");
const { locales } = await import("../i18n/routing.js");

test("the page sits in the signed-out group at the path the backend's link uses", () => {
  assert.match(page, /CentralSignIn/);
  assert.match(page, /force-dynamic/);
});

test("the code is posted to /auth/magic after the CSRF cookie, and the redirect is returned", () => {
  const fn = actions.slice(actions.indexOf("export async function magicLogin"));
  assert.match(fn, /await ensureCsrfCookie\(\);\s*const res = await api\.post\("\/auth\/magic", \{ code \}\)/);
  assert.match(fn, /redirect: res\.data\?\.redirect \?\? null/);
});

test("the code is read from the fragment once, then removed from the address bar", () => {
  assert.match(card, /if \(started\.current\) return;\s*started\.current = true;/);
  assert.match(card, /new URLSearchParams\(window\.location\.hash\.slice\(1\)\)\.get\("code"\)/);
  assert.match(card, /window\.history\.replaceState\(null, "", window\.location\.pathname\)/);
});

test("success is a full load to a same-site path, replacing this page in history", () => {
  assert.match(card, /window\.location\.replace\(safeNext\(redirect\) \?\? "\/"\)/);
  assert.equal(safeNext("/applications/3/backups"), "/applications/3/backups");
  assert.equal(safeNext("//evil.example"), null);
  assert.equal(safeNext("https://evil.example"), null);
  assert.equal(safeNext("/magic-login"), null);
  assert.equal(safeNext(null), null);
});

test("each failure has its own screen: used/expired (422), too many (429), anything else = unreachable", () => {
  assert.match(card, /status === 429\) setState\("limited"\)/);
  assert.match(card, /status === 422\) setState\("invalid"\)/);
  assert.match(card, /else setState\("offline"\)/);
  assert.match(card, /if \(!code\.current\) \{\s*setState\("invalid"\);/);
  // Only the unreachable screen retries; every failure offers the password sign-in.
  assert.match(card, /state === "offline" \? \(\s*<>\s*<Button type="button" onClick=\{attempt\}>/);
  assert.match(card, /href="\/login" prefetch=\{false\}/);
});

test("every locale has the texts, and none names the product (white label)", () => {
  const keys = ["working", "workingBody", "secure", "invalidTitle", "invalidBody", "limitedTitle", "limitedBody", "offlineTitle", "offlineBody", "tryAgain", "usePassword"];
  for (const locale of locales) {
    const magic = JSON.parse(read(`messages/${locale}.json`)).auth.magic;
    for (const key of keys) {
      assert.ok(typeof magic?.[key] === "string" && magic[key].trim(), `${locale}: auth.magic.${key}`);
      assert.doesNotMatch(magic[key], /ServerAvatar|Central/, `${locale}: auth.magic.${key}`);
    }
  }
});
