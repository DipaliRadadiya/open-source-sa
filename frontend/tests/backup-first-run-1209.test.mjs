import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];

// Krishna, 9 Dec: a new schedule's first backup starts by itself within a minute (the server
// counts a never-run schedule as due), so the saved popup must not offer a second "Back up now".
test("a new automatic schedule says the first backup starts soon and offers only Done", () => {
  const dialog = readFileSync(new URL("../components/backups/setup-backups-dialog.jsx", import.meta.url), "utf8");
  assert.match(dialog, /due: typeof data\?\.backup_target\?\.is_due === "boolean" \? data\.backup_target\.is_due : null,/);
  assert.match(dialog, /const firstRunsSoon =\s*saved\.due \?\? \(!target && saved\.enabled && saved\.frequency !== "manual"\);/);
  assert.match(dialog, /firstRunsSoon \? t\("savedFirstSoon"\)/);
  assert.match(dialog, /firstRunsSoon \? \(\s*<Button type="button" onClick=\{doneFirst\}/);
  for (const l of LOCALES) {
    const setup = JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8")).backups.setup;
    assert.ok(setup.savedFirstSoon, l);
  }
});

test("re-enabling a schedule that missed a slot says a backup starts soon", () => {
  const dialog = readFileSync(new URL("../components/backups/setup-backups-dialog.jsx", import.meta.url), "utf8");
  assert.match(dialog, /const dueNow = data\?\.backup_target\?\.is_due === true;/);
  assert.match(dialog, /toast\.success\(t\(dueNow \? "savedDueSoon" : "savedChanges"\)\);/);
  for (const l of LOCALES) {
    const setup = JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8")).backups.setup;
    assert.ok(setup.savedDueSoon, l);
  }
});
