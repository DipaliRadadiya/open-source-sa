import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const css = fs.readFileSync("app/globals.css", "utf8");

// 15 Dec (Krishna): OSS matches Central's 13 Dec look — one corner, a light card shadow.
test("cards carry the light shadow in both themes", () => {
  assert.match(css, /--shadow-e1: var\(--card-shadow\);/);
  assert.match(css, /:root \{\n\s+--card-shadow: 0 1px 2px 0 rgb\(0 0 0 \/ 0\.05\);/);
  assert.match(css, /\.dark \{\n\s+--card-shadow: 0 1px 2px 0 rgb\(0 0 0 \/ 0\.35\);/);
  assert.match(css, /\[data-slot="card"\] \{ box-shadow: var\(--card-shadow\); \}/);
});

test("hand-built bordered boxes take the card corner, shadcn parts and form fields don't", () => {
  const rule = css.match(/:where\(\.border:is\([^{]+\)\) \{\s*border-radius: var\(--radius-2xl\);/);
  assert.ok(rule, "corner rule present");
  // shadcn parts keep their corners; only panel-like slots (notes, alerts) join in.
  assert.match(rule[0], /:not\(\[data-slot\]:not\(\[data-slot="notice"\], \[data-slot="caution"\], \[data-slot="alert"\]/);
  assert.match(rule[0], /input, textarea, select, kbd\)/);
});
