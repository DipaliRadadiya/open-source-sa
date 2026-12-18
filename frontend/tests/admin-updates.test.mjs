import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acknowledgePanelUpdate,
  isPanelUpdateAcknowledged,
} from "../lib/admin/panel-update-acknowledgement.js";
import { isUnknownDetail, megabytes, sizeFromValues } from "../lib/admin/preflight-detail.js";
import { shouldRecoverPanelUpdate } from "../lib/admin/recover-panel-update.js";
import { releaseNotesText } from "../lib/admin/release-notes-text.js";
import { beforeDeployWarnings } from "../lib/docker/inspect-warnings.js";
import { applicationUpdateRunSchema } from "../lib/schemas/application-update.js";
import { imageInspectResponseSchema } from "../lib/schemas/docker.js";
import { panelUpdateRunSchema } from "../lib/schemas/panel-update.js";

const freshlyQueued = {
  id: 10,
  status: "pending",
  status_title: "Starting",
  current_step: null,
  current_step_title: null,
  step_number: null,
  total_steps: 16,
  from_version: "1.0.6",
  to_version: "1.0.7",
  from_commit: "e8a7efcf14c8a0b98653be3ca93369b659ea7844",
  to_commit: null,
  reason: null,
  reason_title: null,
  rolled_back: null,
  reference: null,
  started_at: "22-08-2026 13:02:06",
  started_at_human: "0 seconds ago",
  finished_at: null,
  finished_at_human: null,
};

test("a freshly queued run parses", () => {
  // Zod defaults apply to undefined, not null.
  const result = panelUpdateRunSchema.safeParse(freshlyQueued);

  assert.ok(result.success, result.success ? "" : result.error?.issues?.[0]?.message);
  assert.equal(result.data.rolled_back, false);
});

test("every poll during a run parses", () => {
  const midRun = { ...freshlyQueued, status: "running", current_step: "frontend_build", step_number: 12 };

  assert.ok(panelUpdateRunSchema.safeParse(midRun).success);
});

test("a real rollback is still reported as one", () => {
  const rolledBack = { ...freshlyQueued, status: "failed", reason: "health_check", rolled_back: true };
  const result = panelUpdateRunSchema.safeParse(rolledBack);

  assert.ok(result.success);
  assert.equal(result.data.rolled_back, true);
});

test("sanitized update output survives parsing and remains optional for old releases", () => {
  const withOutput = panelUpdateRunSchema.parse({
    ...freshlyQueued,
    output: "Health check attempt 1/30 failed",
    output_truncated: true,
  });
  const withoutOutput = panelUpdateRunSchema.parse(freshlyQueued);

  assert.equal(withOutput.output, "Health check attempt 1/30 failed");
  assert.equal(withOutput.output_truncated, true);
  assert.equal(withoutOutput.output, "");
  assert.equal(withoutOutput.output_truncated, false);
});

test("an active run is recovered even when the start reply was lost", () => {
  assert.equal(shouldRecoverPanelUpdate({ id: "12", status: "pending" }, "12"), true);
  assert.equal(shouldRecoverPanelUpdate({ id: "12", status: "running" }, "12"), true);
});

test("a newly settled run is recovered after an ambiguous start response", () => {
  assert.equal(shouldRecoverPanelUpdate({ id: "13", status: "failed" }, "12"), true);
  assert.equal(shouldRecoverPanelUpdate({ id: "13", status: "succeeded" }, "12"), true);
});

test("an old settled run does not disguise a genuine start failure", () => {
  assert.equal(shouldRecoverPanelUpdate({ id: "12", status: "failed" }, "12"), false);
  assert.equal(shouldRecoverPanelUpdate(null, "12"), false);
});

function memoryStorage() {
  const values = new Map();

  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

test("only the run reloaded for is acknowledged", () => {
  const storage = memoryStorage();

  assert.equal(isPanelUpdateAcknowledged(storage, 41), false);
  acknowledgePanelUpdate(storage, 41);
  assert.equal(isPanelUpdateAcknowledged(storage, 41), true);
  assert.equal(isPanelUpdateAcknowledged(storage, 42), false);
});

test("disabled browser storage does not break reload handling", () => {
  const storage = {
    getItem: () => {
      throw new Error("disabled");
    },
    setItem: () => {
      throw new Error("disabled");
    },
  };

  assert.doesNotThrow(() => acknowledgePanelUpdate(storage, 41));
  assert.equal(isPanelUpdateAcknowledged(storage, 41), false);
});

test("the disk and memory figures are read from values", () => {
  assert.deepEqual(sizeFromValues({ free_mb: 261887, required_mb: 2048 }), { haveMb: 261887, kind: "free", swapMb: null, needMb: 2048 });
  assert.deepEqual(sizeFromValues({ available_mb: 1097, swap_mb: null, required_mb: 768 }), { haveMb: 1097, kind: "available", swapMb: null, needMb: 768 });
});

test("swap is counted toward what the build can use", () => {
  assert.deepEqual(sizeFromValues({ available_mb: 700, swap_mb: 2400, required_mb: 2560 }), { haveMb: 3100, kind: "available", swapMb: 2400, needMb: 2560 });
  assert.equal(sizeFromValues({ available_mb: 700, swap_mb: 0, required_mb: 2560 }).haveMb, 700);
});

test("no values, no figure", () => {
  for (const values of [null, undefined, {}, { free_mb: 5 }, { required_mb: 5 }]) assert.equal(sizeFromValues(values), null);
});

test("unknown is the one detail every check can report", () => {
  assert.equal(isUnknownDetail("unknown"), true);
  assert.equal(isUnknownDetail(" unknown "), true);
  assert.equal(isUnknownDetail("Unknown"), false);
  assert.equal(isUnknownDetail(null), false);
  assert.equal(isUnknownDetail("2048MB free, 1MB required"), false);
});

test("megabytes are shown in the unit a person would say", () => {
  assert.deepEqual(megabytes(261887), { value: 261887 / 1024, unit: "GB", maximumFractionDigits: 0 });
  assert.deepEqual(megabytes(768), { value: 768, unit: "MB", maximumFractionDigits: 0 });
  assert.deepEqual(megabytes(2048), { value: 2, unit: "GB", maximumFractionDigits: 1 });
  assert.equal(megabytes(1024).unit, "GB");
  assert.equal(megabytes(1023).unit, "MB");
});

test("small sizes keep a decimal so the figure stays honest", () => {
  assert.equal(megabytes(1536).maximumFractionDigits, 1);
  assert.equal(megabytes(10 * 1024).maximumFractionDigits, 0);
});

test("a size that is not a size yields nothing to format", () => {
  for (const value of [NaN, Infinity, -1, null, undefined]) {
    assert.equal(megabytes(value), null);
  }
});

test("release notes strip Markdown emphasis from the changelog", () => {
  assert.equal(
    releaseNotesText(
      "**Full Changelog**: https://github.com/example/panel/compare/v1.0.1...v1.0.2",
    ),
    "Full Changelog: https://github.com/example/panel/compare/v1.0.1...v1.0.2",
  );
});

test("headings and bullets become text a person would write", () => {
  assert.equal(releaseNotesText("## What's Changed\n- Fixed a thing\n* And another"),
    "What's Changed\n• Fixed a thing\n• And another");
  assert.equal(releaseNotesText("### Deep heading"), "Deep heading");
  assert.equal(releaseNotesText("- one\n  - nested"), "• one\n  • nested");
});

test("a link keeps both its label and its address", () => {
  assert.equal(releaseNotesText("See [the diff](https://example.com/x) for more"),
    "See the diff (https://example.com/x) for more");
  assert.equal(releaseNotesText("[](https://example.com/x)"), "https://example.com/x");
});

test("backticked code loses only the backticks", () => {
  assert.equal(releaseNotesText("Run `npm ci` first"), "Run npm ci first");
});

test("an unpaired marker is left exactly as written", () => {
  assert.equal(releaseNotesText("rm -rf build/*"), "rm -rf build/*");
  assert.equal(releaseNotesText("2 ** 8 is 256"), "2 ** 8 is 256");
  assert.equal(releaseNotesText("a_variable_name stays"), "a_variable_name stays");
});

test("runs of blank lines collapse, and the edges are trimmed", () => {
  assert.equal(releaseNotesText("\n\nfirst\n\n\n\nsecond\n\n"), "first\n\nsecond");
});

test("anything that is not text yields nothing to show", () => {
  for (const value of [null, undefined, 42, {}]) {
    assert.equal(releaseNotesText(value), "");
  }
});

test("deployment warnings omit issues already explained by the environment and port fields", () => {
  const detected = {
    port_confidence: "none",
    exposed_ports: [],
    env: [{ key: "DB_PASS", required: true }],
    warnings: ["needs DB_PASS", "empty FOO", "no arm64 build", "large", "no port"],
    warning_codes: ["required_env", "empty_env", "no_build", "large", "no_port"],
  };
  assert.deepEqual(beforeDeployWarnings(detected), ["empty FOO", "no arm64 build", "large"]);
  // Warning codes correspond to messages by index, so mismatched lengths are unsafe.
  assert.deepEqual(beforeDeployWarnings({ ...detected, warning_codes: ["required_env"] }), ["empty FOO", "no arm64 build", "large"]);
  assert.deepEqual(beforeDeployWarnings({ ...detected, warnings: ["several ports"], warning_codes: ["several_ports"], env: [] }), []);
});

test("image inspection accepts responses with and without warning codes", () => {
  const schema = imageInspectResponseSchema;
  assert.ok(schema, "imageInspectResponseSchema is exported");
  assert.deepEqual(schema.parse({ found: true, warnings: ["x"], warning_codes: ["large"] }).warning_codes, ["large"]);
  assert.deepEqual(schema.parse({ found: true, warnings: [] }).warning_codes, []);
});

test("a running application update retains its current phase title", () => {
  const run = applicationUpdateRunSchema.parse({ id: 4, status: "running", step: "upgrade", step_title: "Running the application's own upgrade" });
  assert.equal(run.step_title, "Running the application's own upgrade");
});
