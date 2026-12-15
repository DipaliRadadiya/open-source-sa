import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IntlMessageFormat } from "intl-messageformat";

const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const load = (l) => JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8"));
const get = (m, k) => k.split(".").reduce((o, p) => o?.[p], m);

test("no-backup-deleted toast is not a double negative", () => {
  const en = load("en");
  const msg = (n) => new IntlMessageFormat(get(en, "backups.history.delete.noneDeleted"), "en").format({ count: n });
  assert.equal(msg(1), "The backup could not be deleted.");
  assert.equal(msg(3), "None of the 3 backups could be deleted.");
  const de = load("de");
  assert.doesNotMatch(get(de, "backups.history.delete.noneDeleted"), /Keines[^}]*nicht/);
});

test("reworded texts say what happened, in every locale", () => {
  const en = load("en");
  assert.doesNotMatch(get(en, "errors.noAnswer"), /may or may not/);
  assert.doesNotMatch(get(en, "services.error.noAnswer"), /may or may not/);
  assert.doesNotMatch(get(en, "applications.deployment.settings.scriptFallbackHint"), /today/);
  assert.equal(get(en, "backups.history.sizeNone"), "No file");
  assert.equal(get(en, "applications.logs.empty.badge"), "Empty");
  for (const l of LOCALES) {
    const m = load(l);
    for (const k of ["errors.noAnswer", "services.error.noAnswer", "diskCleaner.keep.nothingAtChoice", "backups.application.state.empty.body"]) {
      assert.ok(get(m, k), `${l}: ${k}`);
    }
    assert.match(get(m, "services.error.noAnswer"), /\{name\}/, l);
    assert.notEqual(l === "en" ? null : get(m, "backups.application.state.empty.body"), get(en, "backups.application.state.empty.body"), l);
  }
});
