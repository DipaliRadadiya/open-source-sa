import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_BRANDING, mergeBranding, usableAsset } from "../lib/branding/merge-branding.js";
import { isAuthorizedRevalidate, MIN_SECRET_LENGTH } from "../lib/branding/revalidate-auth.js";
import { brandingStamp } from "../lib/branding/stamp.js";
import { brandingSchema } from "../lib/schemas/branding.js";
import { buildThemeStyles } from "../lib/theme/apply-theme.js";
import { generatePalette } from "../lib/theme/generate-palette.js";

test("a single unusable field does not discard the rest of the branding", () => {
  const merged = mergeBranding({
    name: "Acme Cloud",
    logo: "https://acme.test/logo.png",
    favicon: null,
    primary_color: "#ff0000",
  });

  assert.equal(merged.name, "Acme Cloud");
  assert.equal(merged.logo, "https://acme.test/logo.png");
  assert.equal(merged.primary_color, "#ff0000");
  assert.equal(merged.favicon, DEFAULT_BRANDING.favicon);
});

test("a self-hosted panel may serve its own assets from a relative path", () => {
  const merged = mergeBranding({ favicon: "/storage/brand/favicon.png" });
  assert.equal(merged.favicon, "/storage/brand/favicon.png");
});

test("branding wins even when the value is unexpected but usable", () => {
  const merged = mergeBranding({
    favicon: "  https://acme.test/icon.svg  ",
    primary_color: "rebeccapurple",
  });
  assert.equal(merged.favicon, "https://acme.test/icon.svg");
  assert.equal(merged.primary_color, "rebeccapurple");
});

test("blank and absent values fall back rather than blanking the tab icon", () => {
  for (const favicon of ["", "   ", null, undefined, 42, {}, []]) {
    assert.equal(mergeBranding({ favicon }).favicon, DEFAULT_BRANDING.favicon);
  }
  assert.deepEqual(mergeBranding(null), DEFAULT_BRANDING);
  assert.deepEqual(mergeBranding("nonsense"), DEFAULT_BRANDING);
});

test("an asset that could not be fetched or rendered is refused", () => {
  // These values go directly into link and image URLs.
  for (const value of [
    "logo.png",
    "javascript:alert(1)",
    "data:image/png;base64,AAA",
    "//evil.test/logo.png",
    "ftp://acme.test/logo.png",
  ]) {
    assert.equal(usableAsset(value), false, value);
  }

  for (const value of ["https://acme.test/a.png", "http://acme.test/a.png", "/a.png"]) {
    assert.equal(usableAsset(value), true, value);
  }
});

test("an unreadable colour falls back to the default", () => {
  // An unparseable colour makes generatePalette drop the entire theme override.
  assert.equal(mergeBranding({ primary_color: "not-a-colour" }).primary_color,
    DEFAULT_BRANDING.primary_color);
});

test("the schema degrades one bad field instead of failing the response", () => {
  const parsed = brandingSchema.safeParse({
    name: "Acme Cloud",
    favicon: 42,
    primary_color: "#ff0000",
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.favicon, null);
  assert.equal(mergeBranding(parsed.data).name, "Acme Cloud");
});

test("the default branding matches the bundled assets and colours", () => {
  const merged = mergeBranding({
    name: "ServerAvatar",
    logo: "/brand/serveravatar-horizontal-light.svg",
    logo_dark: "/brand/serveravatar-horizontal-dark.svg",
    icon: "/brand/serveravatar-mark-light.svg",
    icon_dark: "/brand/serveravatar-mark-dark.svg",
    favicon: "/brand/serveravatar-favicon.svg",
    primary_color: "#35B87A",
    central_name: "ServerAvatar Central",
  });

  assert.deepEqual(merged, DEFAULT_BRANDING);
});

test("every default logo is a file the panel ships", () => {
  for (const field of ["logo", "logo_dark", "icon", "icon_dark", "favicon"]) {
    const path = DEFAULT_BRANDING[field];
    assert.ok(path.startsWith("/brand/"), field);
    assert.ok(existsSync(new URL(`../public${path}`, import.meta.url)), `${field}: public${path}`);
  }
  assert.ok(existsSync(new URL("../public/brand/serveravatar-favicon-32.png", import.meta.url)));
});

test("a blue brand colour gives a blue primary", () => {
  const css = buildThemeStyles(generatePalette("#1030d1"));
  const hue = Number(css.match(/--primary: oklch\([\d.]+ [\d.]+ ([\d.]+)\)/)[1]);
  assert.ok(Math.abs(hue - 265.3) < 1, `hue ${hue}`);
});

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

// Next sets X-Forwarded-For to the socket address even on direct local calls.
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

test("the stamp changes with the branding and stays the same otherwise", () => {
  const a = { name: "Panel", logo: "/a.svg", primary_color: "#16a34a" };
  assert.equal(brandingStamp(a), brandingStamp({ ...a }));
  assert.notEqual(brandingStamp(a), brandingStamp({ ...a, logo: "/b.svg" }));
  assert.match(brandingStamp(a), /^[0-9a-f]{16}$/);
});
