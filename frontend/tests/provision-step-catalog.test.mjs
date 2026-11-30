import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { PROVISION_STEPS } from "../lib/applications/provision-steps.js";

// The backend's step names, read from its English `steps` array: a step added there without a
// label here showed as "Queue" or "Write env" in every language, and a list row failed at one
// showed only its reference.
const backendSteps = () => {
  const php = readFileSync(new URL("../../backend/lang/en/application.php", import.meta.url), "utf8");
  const block = php.match(/'steps' => \[([\s\S]*?)\n {4}\],/)?.[1] ?? "";
  return [...block.matchAll(/^\s*'([a-z_]+)' =>/gm)].map((m) => m[1]);
};

const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];

test("the backend's step list is read", () => {
  const steps = backendSteps();
  assert.ok(steps.length > 20, `only ${steps.length} steps found`);
  assert.ok(steps.includes("queue") && steps.includes("write_env"));
});

test("every step the backend records is in the catalog", () => {
  for (const step of backendSteps()) assert.ok(PROVISION_STEPS.has(step), `${step} is missing from PROVISION_STEPS`);
});

test("every step the backend records has a label in all 8 locales", () => {
  const en = JSON.parse(readFileSync(new URL("../messages/en.json", import.meta.url), "utf8")).applications.details.steps;
  for (const locale of LOCALES) {
    const steps = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8")).applications.details.steps;
    for (const step of backendSteps()) {
      assert.ok(steps[step], `${locale} has no label for ${step}`);
      if (locale !== "en" && ["queue", "write_env", "write_unit", "dependencies"].includes(step)) {
        assert.notEqual(steps[step], en[step], `${locale} left ${step} in English`);
      }
    }
  }
});
