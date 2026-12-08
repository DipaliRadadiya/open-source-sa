import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Nishant, 8 Dec: "15 hours ago" on every row of the history read alike; show the date and time.
test("web config history shows when each version was saved as a date and time", () => {
  const history = read("components/applications/web-config/web-config-history.jsx");
  assert.match(history, /parseApiWallClock\(revision\.created_at\)/);
  assert.match(history, /format\.dateTime\(date, \{ dateStyle: "medium", timeStyle: "short", timeZone: "UTC" \}\)/);
  assert.doesNotMatch(history, /\[who\(revision\), revision\.created_at_human/);
});
