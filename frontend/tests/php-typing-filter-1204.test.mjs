import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keepInteger, keepPhpSize } from "../lib/schemas/php-settings.js";

// Nishant: PHP number fields took "e-." (type="number" lets e, -, ., + through).

test("number fields keep digits only", () => {
  assert.equal(keepInteger("e-."), "");
  assert.equal(keepInteger("1e3"), "13");
  assert.equal(keepInteger("1,440"), "1440");
  assert.equal(keepInteger("-1"), "1");
});

// Typed one key at a time, the way the browser hands it over.
const typed = (keys, keep) => [...keys].reduce((value, key) => keep(value + key), "");

test("a field that accepts -1 takes a leading minus only as the start of -1", () => {
  assert.equal(keepInteger("-", { negative: true }), "-");
  assert.equal(keepInteger("-1", { negative: true }), "-1");
  assert.equal(keepInteger("-12", { negative: true }), "-1");
  assert.equal(keepInteger("5-", { negative: true }), "5");
  assert.equal(keepInteger("-30", { negative: true }), "30");
  assert.equal(typed("e-.30", (v) => keepInteger(v, { negative: true })), "30");
  assert.equal(typed("e-.15", (v) => keepInteger(v, { negative: true })), "-1");
});

test("size fields keep digits and one K/M/G unit at the end", () => {
  assert.equal(keepPhpSize("e-."), "");
  assert.equal(keepPhpSize("M"), "");
  assert.equal(keepPhpSize("128"), "128");
  assert.equal(keepPhpSize("128M"), "128M");
  assert.equal(keepPhpSize("128m"), "128m");
  assert.equal(keepPhpSize("128 MB"), "128M");
  assert.equal(keepPhpSize("1G2"), "1G");
  assert.equal(keepPhpSize("12.5M"), "125M");
  assert.equal(keepPhpSize("-1"), "1");
  assert.equal(typed("e-.300 MB", keepPhpSize), "300M");
});

test("server sizes also accept -1 (no limit), and nothing else after the minus", () => {
  assert.equal(keepPhpSize("-", { unlimited: true }), "-");
  assert.equal(keepPhpSize("-1", { unlimited: true }), "-1");
  assert.equal(keepPhpSize("-12", { unlimited: true }), "-1");
  assert.equal(keepPhpSize("-5", { unlimited: true }), "5");
  assert.equal(typed("e-.512 MB", (v) => keepPhpSize(v, { unlimited: true })), "512M");
  assert.equal(typed("e-.64m", (v) => keepPhpSize(v, { unlimited: true })), "64m");
  assert.equal(typed("-1", (v) => keepPhpSize(v, { unlimited: true })), "-1");
});

test("no PHP settings input is type=number any more, and every one filters", () => {
  const app = readFileSync(new URL("../components/applications/php/php-panel.jsx", import.meta.url), "utf8");
  const server = readFileSync(new URL("../components/php/php-common-settings.jsx", import.meta.url), "utf8");
  for (const source of [app, server]) assert.doesNotMatch(source, /"number"/);
  assert.match(app, /keep=\{keepPhpSize\}/);
  assert.equal(server.match(/keepPhpSize\(event\.target\.value, \{ unlimited: true \}\)/g)?.length, 2);
  assert.equal(server.match(/keepInteger\(/g)?.length, 3);
});
