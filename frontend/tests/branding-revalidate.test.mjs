import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { isAuthorizedRevalidate, MIN_SECRET_LENGTH } from "../lib/branding/revalidate-auth.js";
import { brandingStamp } from "../lib/branding/stamp.js";

const read = (p) => fs.readFileSync(p, "utf8");
const SECRET = "s".repeat(MIN_SECRET_LENGTH);
const headers = (h) => new Headers(h);

test("the backend's call with the right secret is accepted", () => {
  assert.ok(isAuthorizedRevalidate(headers({ "X-Branding-Revalidate-Secret": SECRET }), SECRET));
});

test("a wrong, missing or empty secret is refused", () => {
  assert.ok(!isAuthorizedRevalidate(headers({ "X-Branding-Revalidate-Secret": `${SECRET}x` }), SECRET));
  assert.ok(!isAuthorizedRevalidate(headers({ "X-Branding-Revalidate-Secret": "short" }), SECRET));
  assert.ok(!isAuthorizedRevalidate(headers({}), SECRET));
  assert.ok(!isAuthorizedRevalidate(headers({ "X-Branding-Revalidate-Secret": "" }), SECRET));
});

test("with no secret set up (or a short one) the route stays off, whatever is sent", () => {
  for (const secret of [undefined, "", "too-short"]) {
    assert.ok(!isAuthorizedRevalidate(headers({ "X-Branding-Revalidate-Secret": secret ?? "" }), secret));
  }
});

// Next adds X-Forwarded-For with the socket address, so a direct local call arrives with exactly that.
test("a direct call from the server itself is accepted", () => {
  for (const ip of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    assert.ok(isAuthorizedRevalidate(headers({ "X-Branding-Revalidate-Secret": SECRET, "X-Forwarded-For": ip }), SECRET), ip);
  }
});

test("a request that came through the web server is refused even with the right secret", () => {
  for (const extra of [
    { "X-Forwarded-For": "203.0.113.9" },
    { "X-Forwarded-For": "127.0.0.1, 203.0.113.9" },
    { "X-Forwarded-For": "127.0.0.1", "X-Real-IP": "203.0.113.9" },
    { Forwarded: "for=203.0.113.9" },
  ]) {
    assert.ok(!isAuthorizedRevalidate(headers({ "X-Branding-Revalidate-Secret": SECRET, ...extra }), SECRET), JSON.stringify(extra));
  }
});

test("the route answers 404 to everything it refuses and to every other method", () => {
  const route = read("app/api/internal/branding-revalidate/route.js");
  assert.match(route, /isAuthorizedRevalidate\(request\.headers, process\.env\.BRANDING_REVALIDATE_SECRET\)\) return notFound\(\)/);
  assert.match(route, /revalidateTag\("branding", \{ expire: 0 \}\)/);
  assert.match(route, /export \{ notFound as GET, notFound as PUT, notFound as PATCH, notFound as DELETE, notFound as OPTIONS \}/);
});

test("the branding copy it clears is the one get-branding keeps for an hour", () => {
  assert.match(read("lib/branding/get-branding.js"), /next: \{ revalidate: 3600, tags: \["branding"\] \}/);
});

test("the stamp changes with the branding and stays the same otherwise", () => {
  const a = { name: "Panel", logo: "/a.svg", primary_color: "#16a34a" };
  assert.equal(brandingStamp(a), brandingStamp({ ...a }));
  assert.notEqual(brandingStamp(a), brandingStamp({ ...a, logo: "/b.svg" }));
  assert.match(brandingStamp(a), /^[0-9a-f]{16}$/);
});

test("open tabs compare the stamp they were rendered with against the server's", () => {
  assert.match(read("app/layout.jsx"), /<BrandingWatcher stamp=\{brandingStamp\(branding\)\} \/>/);
  const watcher = read("components/branding-watcher.jsx");
  assert.match(watcher, /addEventListener\("visibilitychange", check\)/);
  assert.match(watcher, /fetch\("\/api\/branding-stamp", \{ cache: "no-store" \}\)/);
  assert.match(watcher, /router\.refresh\(\)/);
});
