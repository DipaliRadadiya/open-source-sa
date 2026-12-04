import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { keepInteger } from "../lib/format/keep-integer.js";

// type="number" lets e, -, . and + be typed into a box that only takes whole numbers (Nishant, 4 Dec).

const sources = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : /\.jsx?$/.test(entry.name) ? [join(dir, entry.name)] : [],
  );

test("no input in the panel is type=number", () => {
  const offenders = [...sources("components"), ...sources("app")].filter((file) => /type="number"/.test(readFileSync(file, "utf8")));
  assert.deepEqual(offenders, []);
});

test("every former number box filters what is typed", () => {
  for (const file of [
    "components/logs/log-toolbar.jsx",
    "components/applications/container-failure-panel.jsx",
    "components/applications/container-card.jsx",
    "components/applications/fail2ban/ban-rule-fields.jsx",
    "components/applications/workers/worker-advanced-fields.jsx",
    "components/applications/docker-image-setup.jsx",
    "components/applications/workers/worker-dialog.jsx",
    "components/applications/create-application-form.jsx",
    "components/fail2ban/ban-rules-card.jsx",
    "components/backups/backup-settings-fields.jsx",
  ]) {
    assert.match(readFileSync(file, "utf8"), /keepInteger\(/, file);
  }
});

test("a port typed with junk keeps its digits", () => {
  assert.equal(keepInteger("e-.8080"), "8080");
  assert.equal(keepInteger("80.80"), "8080");
  assert.equal(keepInteger(""), "");
  assert.equal(keepInteger(null), "");
});
