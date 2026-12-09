import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const form = (l) => JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8")).backups.form;

// 9 Dec (beta report via oss-api, Krishna: shorter): the field keeps N BACKUPS, not days, and manual ones count.
test("the retention field says it keeps backups, manual ones included, in one short line", () => {
  assert.equal(form("en").retention, "Backups to keep");
  assert.equal(form("en").retentionHintCount, "Keeps {count, plural, one {the latest backup} other {the latest # backups}}, manual ones included.");
  for (const l of LOCALES) {
    assert.match(form(l).retentionHintCount, /\{count, plural/, l);
    assert.equal(form(l).retentionHint, undefined, l);
  }
  const fields = readFileSync(new URL("../components/backups/backup-settings-fields.jsx", import.meta.url), "utf8");
  assert.match(fields, /t\("retentionHintCount", \{ count: Number\(retention\) \|\| 0 \}\)/);
});
