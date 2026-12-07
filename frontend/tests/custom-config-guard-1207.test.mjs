import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// oss-api, 7 Dec: Pause and Change site type also write the panel's config over a custom one.
// (Pausing already makes the site managed, so Resume never meets a custom one: checked on .71.)
test("Pause says a custom web configuration is replaced", () => {
  const dialog = read("components/applications/pause-application-dialog.jsx");
  assert.match(dialog, /const custom = application\?\.web_config_mode === "custom";/);
  assert.match(dialog, /description=\{custom \? `\$\{t\("description"\)\}\\n\$\{tg\("body"\)\}` : t\("description"\)\}/);
});

test("Change site type warns when the configuration is custom", () => {
  const dialog = read("components/applications/site-type-relabel-dialog.jsx");
  assert.match(dialog, /application\.web_config_mode === "custom" \? \(\s+<PointList text=\{tg\("body"\)\}/);
});
