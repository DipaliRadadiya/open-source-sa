import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// RC-52: the API now says "starting" while supervisor brings processes up; it used to read "Stopped".
test("a starting worker keeps its state instead of falling back to stopped", async () => {
  const { workerSchema } = await import("../lib/schemas/worker.js");
  const base = { id: 1, name: "q", command: "php artisan queue:work", processes: 2, running: 0, auto_restart: true, restart_on_deploy: true, enabled: true };
  assert.equal(workerSchema.parse({ ...base, state: "starting" }).state, "starting");
  assert.equal(workerSchema.parse({ ...base, state: "backoff" }).state, "stopped");
});

test("starting shows a spinner, keeps Restart/Stop, and polls quickly until it settles", () => {
  const badge = read("components/applications/workers/worker-status-badge.jsx");
  assert.match(badge, /starting: \{ icon: Loader2, variant: "outline", spin: true \}/);
  assert.match(badge, /meta\.spin && "animate-spin"/);
  assert.match(read("components/applications/workers/worker-actions.jsx"), /starting: \["restart", "stop"\]/);
  const panel = read("components/applications/workers/workers-panel.jsx");
  assert.match(panel, /setInterval\(tick, anyStarting \? STARTING_POLL_MS : POLL_MS\)/);
  assert.match(panel, /\["running", "starting", "degraded", "stopped"\]/);
  for (const locale of ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    const workers = JSON.parse(read(`messages/${locale}.json`)).applications.workers;
    assert.ok(workers.state.starting, locale);
    assert.match(workers.toast.stillStarting, /\{name\}/, locale);
  }
});
