import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const msgs = (l) => JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8"));

// Krishna, 9 Dec: Docker backup choices had no hint line, and an app type without a database
// showed the same long sentence on two disabled cards.
test("every backup type has a hint, Docker ones included", () => {
  for (const l of LOCALES) {
    const types = msgs(l).backups.form.types;
    for (const t of ["full", "filesystem", "database", "volumes_config", "volumes", "config"]) assert.ok(types[t]?.hint, `${l} ${t}`);
  }
});

test("a disabled card says only 'No database'", () => {
  const fields = readFileSync(new URL("../components/backups/backup-settings-fields.jsx", import.meta.url), "utf8");
  assert.match(fields, /filesOnly && option !== "filesystem"\s*\? t\("noDatabase\.short"\)/);
  for (const l of LOCALES) assert.equal(msgs(l).backups.form.noDatabase.short, msgs(l).applications.noDatabaseBadge, l);
});
