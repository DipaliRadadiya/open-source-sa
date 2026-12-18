import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// LAMP test on .71, 7 Dec.
test("Update staging starts on 'Files only', like Push to production", () => {
  assert.match(read("components/applications/staging/pull-staging-dialog.jsx"), /const \[mode, setMode\] = useState\("files"\);/);
  assert.match(read("components/applications/staging/push-staging-dialog.jsx"), /const \[mode, setMode\] = useState\("files"\);/);
});

test("PHP Settings tabs are one row that scrolls on phones, as every tab bar (Krishna, 17 Dec)", () => {
  const panel = read("components/applications/php/php-panel.jsx");
  // Since 17 Dec all three fit across a phone, equal widths; natural widths from sm.
  assert.match(panel, /<TabsList className="!h-auto w-full min-w-max gap-1 p-1 sm:w-fit">/);
  assert.match(panel, /<Icon className="hidden size-4 shrink-0 sm:block" \/>/);
});

// Sagar, 7 Dec: the restore list showed 5 copies with no word that older ones are deleted.
test("the restore list says how many saved copies are kept", async () => {
  const { KEPT_FILE_COPIES, KEPT_ENV_COPIES } = await import("../lib/applications/kept-copies.js");
  assert.equal(KEPT_FILE_COPIES, 5);
  assert.equal(KEPT_ENV_COPIES, 20);
  assert.match(read("components/applications/files/restore-file-backup-dialog.jsx"), /keptCount=\{KEPT_FILE_COPIES\}/);
  assert.match(read("components/applications/environment/restore-backup-dialog.jsx"), /keptCount=\{KEPT_ENV_COPIES\}/);
  assert.match(read("components/backups/restore-version-dialog.jsx"), /tc\("keptCopies", \{ count: keptCount \}\)/);
  for (const locale of ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    assert.match(JSON.parse(read(`messages/${locale}.json`)).common.keptCopies, /\{count, plural/, locale);
  }
});
