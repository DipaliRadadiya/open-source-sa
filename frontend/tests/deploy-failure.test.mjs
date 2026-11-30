import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";

// QA 30 Nov on .111: a git app whose FIRST deploy failed (status "failed", code on disk) showed
// only "Not fully deployed" on its Deploy cards — no step, no reason, no build log button.

installDom();
const { createElement } = await import("react");
const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const stubs = {
  "@/lib/api/applications": "tests/support/deploy-api-stub.js",
  "@/lib/api/deployment": "tests/support/deploy-api-stub.js",
  "@/lib/api/git": "tests/support/deploy-api-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "next/navigation": "tests/support/next-navigation-stub.js",
};
let h;
before(async () => {
  h = await loadComponent("tests/support/deploy-failure-harness.jsx", stubs);
});
afterEach(cleanup);

const firstDeployFailed = {
  id: 77,
  name: "qa-g3",
  status: "failed",
  site_type: "git",
  repository_url: "https://github.com/octocat/Spoon-Knife",
  branch: "main",
  failed_step: "script",
  failed_reason_title: null,
  reference: "f1e2d3c4-0000-4000-8000-000000000000",
  last_deployed_at: null,
  code_on_disk: { state: "incomplete", commit: "d0dd1f61b3", message: null },
};

test("a failed first deploy shows its step and the build log button on the Deployment page", async () => {
  render(createElement(h.DeployCardHarness, { messages, application: firstDeployFailed, onShowBuildLog: () => {} }));
  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent, /Running the setup script/);
  assert.ok(screen.getByRole("button", { name: /View the build log/ }));
});

test("the backend's reason is shown with the step", async () => {
  const reason = "The repository has no package-lock.json, so npm cannot install it.";
  render(createElement(h.DeployCardHarness, { messages, application: { ...firstDeployFailed, failed_reason_title: reason } }));
  assert.match((await screen.findByRole("alert")).textContent, /no package-lock\.json/);
});

test("the overview's Source card shows the same failure", async () => {
  render(createElement(h.SourceCardHarness, { messages, application: firstDeployFailed }));
  assert.match((await screen.findByRole("alert")).textContent, /Running the setup script/);
});

test("a setup that failed before any code arrived is not called a failed deploy", () => {
  const early = { ...firstDeployFailed, failed_step: "create_directory", code_on_disk: null };
  render(createElement(h.DeployCardHarness, { messages, application: early }));
  assert.equal(screen.queryByRole("alert"), null);
});

test("the build log of a failed deploy says which step failed and why", async () => {
  const failed = { id: 16, status: "failed", status_title: "Failed", branch: "main", commit_short: "d0dd1f6", failed_step: "script", failed_reason_title: "The deploy script exited with an error.", steps: [], in_flight: false };
  globalThis.__deploymentLog = { ...failed, output: "$ script\nbuilding the site" };
  render(createElement(h.HistoryHarness, { messages, deployments: [failed] }));
  fireEvent.click(screen.getByRole("button", { name: /d0dd1f6|Failed|main/ }));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => assert.match(dialog.textContent, /Stopped at: Running the setup script/));
  assert.match(dialog.textContent, /exited with an error/);
});

test("a new deploy starts with an empty step list, not the last run's finished one", async () => {
  const lastRun = ["init", "fetch", "checkout", "set_ownership", "seed_env", "script", "verify"];
  const active = { ...firstDeployFailed, status: "active", failed_step: null, steps: lastRun, code_on_disk: { state: "complete", commit: "d0dd1f61b3" }, last_deployed_at: "2026-11-30 08:20:34" };
  globalThis.__polledApplication = { ...active, status: "provisioning", steps: ["init"] };
  render(createElement(h.PanelHarness, { messages, application: active, deployments: [] }));
  fireEvent.click(screen.getByRole("button", { name: /Deploy now/ }));
  await screen.findByText("Starting…");
  assert.equal(screen.queryByText("Checking the application responds"), null);
});
