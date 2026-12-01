import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// OLS check on .79 (1 Dec): LSPHP has no FPM pools, so the pm.* settings saved but nothing applied
// them (OLS ran 35 LSAPI children while the page offered 12 workers and a memory sum built on 12).
const src = fs.readFileSync(new URL("../components/applications/php/php-panel.jsx", import.meta.url), "utf8");
const locales = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];

test("worker count, worker presets and the memory sum only show where pools exist", () => {
  assert.match(src, /const pools = php\.isolation_supported;/);
  assert.match(src, /\{pools \? \(\s*<Stack label=\{t\("fields\.children"\)\}/);
  assert.match(src, /\{pools && php\.presets\.length > 0 \?/);
  assert.match(src, /\{pools \? <MemoryBudget /);
});

test("Advanced hides pm, pm.max_requests and the spare/idle fields without pools", () => {
  const advanced = src.slice(src.indexOf('value="advanced"'), src.indexOf('name="max_input_time"'));
  const gate = advanced.indexOf("{pools ? (");
  assert.ok(gate > 0, "Advanced has a pools gate");
  for (const name of ["pm_type", "pm_max_requests", "pm_start_servers", "pm_process_idle_timeout"]) {
    assert.ok(advanced.indexOf(`name="${name}"`) > gate, `${name} sits inside the gate`);
  }
});

test("no 'PHP pool' wording where there is no pool", () => {
  assert.match(src, /note=\{t\(pools \? "saveNote" : "saveNoteNoPool"\)\}/);
  assert.match(src, /\{unknown && php\.isolation_supported \? \(/);
  for (const l of locales) {
    const php = JSON.parse(fs.readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8")).applications.php;
    assert.ok(php.saveNoteNoPool, `${l} has saveNoteNoPool`);
    assert.doesNotMatch(php.saveNoteNoPool, /pool|プール|пул/i, `${l} saveNoteNoPool says no pool`);
  }
});

// Same pass: System Logs showed raw "cache", "cronjob", "worker" headings, and cut
// "OpenLiteSpeed — Access" / "— Error" to the same "OpenLiteSpeed — A…" at 1280px.
test("every log group the backend sends has a name in all 8 languages and an icon", async () => {
  const { LOG_GROUPS } = await import("../lib/schemas/log.js");
  const { GROUP_META } = await import("../lib/logs/groups.js");
  for (const group of ["web", "database", "php", "cache", "system", "security", "daemon", "cronjob", "worker"]) {
    assert.ok(LOG_GROUPS.includes(group), `${group} is ordered`);
    assert.ok(GROUP_META[group]?.icon, `${group} has an icon`);
    for (const l of locales) {
      const groups = JSON.parse(fs.readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8")).logs.groups;
      assert.ok(groups[group], `${l} names ${group}`);
    }
  }
});

test("log source names wrap instead of being cut", () => {
  const list = fs.readFileSync(new URL("../components/logs/log-source-list.jsx", import.meta.url), "utf8");
  assert.match(list, /min-w-0 flex-1 break-words">\{source\.label\}/);
  assert.doesNotMatch(list, /truncate">\{source\.label\}/);
});

test("dashboard software names are never cut (OpenLiteSpeed was 'OpenLiteSpe…' at 390px)", () => {
  const card = fs.readFileSync(new URL("../components/dashboard/server-info-card.jsx", import.meta.url), "utf8");
  assert.match(card, /block break-words text-sm font-medium">\{name\}/);
  assert.match(card, /gap-2 px-3 py-3 sm:gap-3 sm:px-4/);
});

test("the cron hint names the PHP binary the server really has, never a fixed /usr/bin/php", () => {
  const field = fs.readFileSync(new URL("../components/cron-jobs/command-field.jsx", import.meta.url), "utf8");
  assert.match(field, /selectedSite\?\.php_binary \|\| applications\.find\(\(application\) => application\.php_binary\)\?\.php_binary \|\| null/);
  assert.match(field, /example: phpExample \?\? ""/);
  for (const l of locales) {
    const hint = JSON.parse(fs.readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8")).cronJobs.form.commandHint;
    assert.match(hint, /<code>\{example\}<\/code>/, `${l} uses {example}`);
    assert.doesNotMatch(hint, /\/usr\/bin\/php/, `${l} has no fixed path`);
  }
});
