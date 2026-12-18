import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const stubs = {
  "@/lib/api/applications": "tests/support/deployment-api-stub.js",
  "@/lib/api/deployment": "tests/support/deployment-api-stub.js",
  "@/lib/api/git": "tests/support/deployment-api-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "next/navigation": "tests/support/next-navigation-stub.js",
  sonner: "tests/support/sonner-stub.js",
};
let h;

before(async () => {
  h = await loadComponent("tests/support/deployment-harness.jsx", stubs);
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  delete globalThis.__deploymentLog;
  delete globalThis.__polledApplication;
  delete globalThis.__toasts;
});

const firstDeployFailed = {
  id: 77,
  name: "shop",
  status: "failed",
  site_type: "git",
  repository_url: "https://github.com/example/shop",
  branch: "main",
  failed_step: "script",
  failed_reason_title: null,
  reference: "f1e2d3c4-0000-4000-8000-000000000000",
  last_deployed_at: null,
  code_on_disk: { state: "incomplete", commit: "d0dd1f61b3", message: null },
};

const active = {
  id: 77,
  name: "shop",
  site_type: "git",
  status: "active",
  branch: "main",
  repository: "example/shop",
  repository_url: firstDeployFailed.repository_url,
  last_deployed_at: "2026-11-30 08:20:34",
  code_on_disk: { state: "deployed", commit: "abc123456789" },
  settings: {},
};
const failedRun = {
  id: 16,
  status: "failed",
  status_title: "Failed",
  branch: "main",
  commit_short: "d0dd1f6",
  failed_step: "script",
  failed_reason_title: "The deploy script exited with an error.",
  steps: [],
  in_flight: false,
};
const settings = {
  branch: "main",
  deploy_script: "cd old && make",
  placeholders: ["{path}", "{branch}", "{php}"],
  placeholder_values: { "{path}": "/home/shop/public_html", "{php}": "/usr/bin/php8.4" },
};
const provider = { name: "gitlab", title: "GitLab", secret_source: "either", instructions: "Paste the URL into your project settings." };
const webhook = {
  enabled: true, provider: provider.name, verification: "signature", url: "https://panel.example.com/webhook",
};

function panel(props = {}) {
  return createElement(h.PanelHarness, { messages, application: active, providers: [provider], ...props });
}

function chooseTab(name) {
  const tab = screen.getByRole("tab", { name });
  fireEvent.mouseDown(tab, { button: 0 });
  assert.equal(tab.getAttribute("aria-selected"), "true");
  return within(screen.getByRole("tabpanel", { name }));
}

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
  globalThis.__deploymentLog = { ...failedRun, output: "$ script\nbuilding the site" };
  render(createElement(h.HistoryHarness, { messages, deployments: [failedRun] }));
  fireEvent.click(screen.getByRole("button", { name: /d0dd1f6|Failed|main/ }));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => assert.match(dialog.textContent, /Stopped at: Running the setup script/));
  assert.match(dialog.textContent, /exited with an error/);
});

test("a new deploy starts with an empty step list, not the last run's finished one", async () => {
  const lastRun = ["init", "fetch", "checkout", "set_ownership", "seed_env", "script", "verify"];
  globalThis.__polledApplication = { ...active, status: "provisioning", steps: ["init"] };
  render(panel({ application: { ...active, steps: lastRun } }));
  fireEvent.click(screen.getByRole("button", { name: /Deploy now/ }));
  await screen.findByText("Starting…");
  assert.equal(screen.queryByText("Checking the application responds"), null);
});

test("viewers can inspect deployment settings and webhook status without changing them", () => {
  render(panel({ canManage: false, application: { ...active, webhook }, settings }));
  assert.equal(screen.queryByRole("button", { name: "Deploy now" }), null);
  assert.equal(screen.getByRole("tab", { name: "History" }).getAttribute("aria-selected"), "true");
  const form = chooseTab("Settings");
  assert.equal(form.getByDisplayValue("main").disabled, true);
  assert.equal(form.getByDisplayValue(settings.deploy_script).disabled, true);
  assert.ok(form.getByText("{path}"));
  assert.equal(form.queryByRole("button", { name: "{path}" }), null);
  assert.equal(form.queryByRole("button", { name: "Save deploy settings" }), null);
  const automation = chooseTab("Automation");
  assert.ok(automation.getByText("On"));
  assert.ok(automation.getByText(messages.applications.deployment.webhook.secretWithheld));
  assert.equal(automation.queryByRole("switch"), null);
  assert.equal(automation.queryByRole("button", { name: "Rotate secret" }), null);
});

test("a deploy in progress blocks another run until fresh history and the live commit arrive", () => {
  const running = { id: 17, status: "running", status_title: "Running", in_flight: true };
  const { rerender } = render(panel({ deployments: [running] }));
  assert.equal(screen.getByRole("button", { name: "Deploying…" }).disabled, true);
  assert.ok(screen.getByText(messages.applications.deployment.deploy.keepsRunning));
  assert.ok(screen.getByRole("link", { name: "abc1234567" }));
  const updated = { ...active, branch: "release", code_on_disk: { state: "deployed", commit: "ef9876543210" } };
  rerender(panel({ application: updated, deployments: [{ ...running, status: "succeeded", status_title: "Succeeded", in_flight: false }] }));
  assert.equal(screen.getByRole("button", { name: "Deploy now" }).disabled, false);
  assert.ok(screen.getByText("Succeeded"));
  assert.ok(screen.getByText("release"));
  assert.equal(screen.queryByRole("link", { name: "abc1234567" }), null);
  assert.equal(screen.getByRole("link", { name: "ef98765432" }).href, `${active.repository_url}/commit/ef9876543210`);
});

test("opening the failed build log from Settings returns to History and shows that run", async (t) => {
  const application = { ...firstDeployFailed, last_commit: "oldversion" };
  const fetchLog = t.mock.method(h.requests, "fetchDeployment", async () => ({
    data: { deployment: { ...failedRun, output: "Build stopped at npm ci" } },
  }));
  render(panel({ application, settings, deployments: [failedRun] }));
  assert.ok(screen.getByText("Not fully deployed"));
  assert.ok(screen.getByRole("link", { name: "d0dd1f61b3" }));
  assert.equal(screen.queryByText("oldversion"), null);
  chooseTab("Settings");
  const history = screen.getByRole("tab", { name: "History" });
  fireEvent.click(screen.getByRole("button", { name: "View the build log" }));
  const dialog = await screen.findByRole("dialog");
  assert.ok(await within(dialog).findByText("Build stopped at npm ci"));
  assert.deepEqual(fetchLog.mock.calls[0].arguments, [application.id, failedRun.id]);
  assert.equal(history.getAttribute("aria-selected"), "true");
  assert.equal(new URL(window.location.href).searchParams.get("tab"), "history");
});

test("unavailable history shows the server reason and a retry instead of an empty list", () => {
  render(panel({ history: { failed: true, status: 500, message: "History storage is unavailable." } }));
  const history = within(screen.getByRole("tabpanel", { name: "History" }));
  assert.match(history.getByRole("alert").textContent, /History storage is unavailable\./);
  assert.equal(history.getByRole("button", { name: messages.errors.retry }).disabled, false);
  assert.equal(history.queryByText("No deploys yet"), null);
});

test("a disconnected Git account disables deployment and offers a replacement account", () => {
  render(panel({
    application: { ...active, git_account_missing: true },
    gitAccounts: [{ id: 5, label: "Team repository", provider_title: "GitHub" }],
  }));
  assert.ok(screen.getByText(messages.applications.source.accountMissing));
  assert.equal(screen.getByRole("button", { name: "Deploy now" }).disabled, true);
  fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
  const dialog = screen.getByRole("alertdialog", { name: messages.applications.source.relink.title });
  assert.match(dialog.textContent, /example\/shop/);
  assert.match(within(dialog).getByRole("combobox").textContent, /Team repository · GitHub/);
  assert.equal(within(dialog).getByRole("button", { name: "Reconnect" }).disabled, false);
});

test("verification failures link to the appropriate log only with log access", () => {
  const application = { ...firstDeployFailed, failed_step: "verify" };
  const { rerender } = render(panel({ application, deployments: [failedRun] }));
  assert.equal(screen.queryByRole("link", { name: "View the error log" }), null);
  assert.equal(screen.queryByRole("button", { name: "View the build log" }), null);
  rerender(panel({ application, canViewLogs: true }));
  assert.equal(screen.getByRole("link", { name: "View the error log" }).getAttribute("href"), "/applications/77/logs?source=error");
  rerender(panel({ application: { ...application, has_process: true }, canViewLogs: true }));
  assert.equal(screen.getByRole("link", { name: "View application errors" }).getAttribute("href"), "/applications/77/logs?source=application_error");
});

test("a rejected deployment reports the API reason and re-enables Deploy now", async (t) => {
  const request = Promise.withResolvers();
  const deploy = t.mock.method(h.requests, "deployApplication", () => request.promise);
  render(panel());
  fireEvent.click(screen.getByRole("button", { name: "Deploy now" }));
  assert.equal(screen.getByRole("button", { name: "Deploying…" }).disabled, true);
  assert.deepEqual(deploy.mock.calls[0].arguments, [active.id]);
  await act(async () => request.reject({ response: { status: 409, data: { message: "A backup is running." } } }));
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "A backup is running." }]);
  assert.equal(screen.getByRole("button", { name: "Deploy now" }).disabled, false);
});

test("a build log read failure is distinct from a deploy that produced no output", async (t) => {
  t.mock.method(h.requests, "fetchDeployment", async () => { throw new Error("Unavailable"); });
  render(panel({ deployments: [failedRun] }));
  fireEvent.click(screen.getByRole("button", { name: /d0dd1f6/ }));
  const dialog = within(await screen.findByRole("dialog"));
  assert.ok(await dialog.findByText(messages.applications.deployment.history.logFailed));
  assert.equal(dialog.queryByText(messages.applications.deployment.history.noOutput), null);
});

test("the script editor inserts a placeholder at the selection and previews the server values", async () => {
  const application = { ...active, php_version: "8.4", rendering_type: "php", document_root: "/home/shop/public_html/web" };
  render(panel({ application, settings }));
  const form = chooseTab("Settings");
  assert.ok(form.getByText("/home/shop/public_html"));
  assert.ok(form.getByText("/usr/bin/php8.4"));
  const script = form.getByDisplayValue(settings.deploy_script);
  script.setSelectionRange(3, 6);
  fireEvent.click(form.getByRole("button", { name: "{path}" }));
  assert.equal(script.value, "cd {path} && make");
  await waitFor(() => assert.ok(document.activeElement === script));
  assert.equal(script.selectionStart, 9);
  assert.equal(script.selectionEnd, 9);
  assert.equal(form.getByRole("button", { name: "Save deploy settings" }).disabled, false);
});

test("a missing saved branch is flagged without removing it from the picker", async (t) => {
  t.mock.method(h.requests, "getBranches", async () => ({ data: { branches: [{ name: "main" }] } }));
  render(panel({ application: { ...active, git_account_id: 7 }, settings: { ...settings, branch: "retired" } }));
  const form = chooseTab("Settings");
  assert.ok(await form.findByText(messages.applications.deployment.settings.branchNotice.missing));
  const picker = form.getByRole("combobox");
  assert.match(picker.textContent, /retired/);
  fireEvent.click(picker);
  assert.ok(screen.getByRole("option", { name: "retired", selected: true }));
  assert.ok(screen.getByRole("option", { name: "main" }));
});

test("webhook setup validates the token and explains when manual registration is required", async (t) => {
  const reason = "GitLab refused automatic registration.";
  const update = t.mock.method(h.requests, "updateWebhook", async () => ({
    data: { application: { ...active, webhook }, webhook_registration: { status: "manual", message: reason } },
  }));
  render(panel());
  const automation = chooseTab("Automation");
  assert.equal(automation.queryByText(provider.instructions), null);
  const input = automation.getByPlaceholderText(messages.applications.deployment.webhook.gitlabTokenPlaceholder);
  const enable = () => automation.getByRole("button", { name: "Enable deploy on push" });
  fireEvent.change(input, { target: { value: "short" } });
  assert.equal(enable().disabled, true);
  assert.equal(update.mock.callCount(), 0);
  fireEvent.change(input, { target: { value: "  example-signing-token  " } });
  assert.equal(enable().disabled, false);
  fireEvent.click(enable());
  assert.ok(await automation.findByText(reason));
  assert.deepEqual(update.mock.calls[0].arguments, [active.id, { enabled: true, provider: "gitlab", secret: "example-signing-token" }]);
  assert.ok(automation.getByText(provider.instructions));
  assert.ok(automation.getByDisplayValue(webhook.url));
  assert.equal(automation.getByRole("switch", { name: "Deploy on push" }).getAttribute("aria-checked"), "true");
});

test("a managed webhook hides paste instructions and asks before rotating its secret", (t) => {
  const update = t.mock.method(h.requests, "updateWebhook");
  render(panel({ application: { ...active, webhook: { ...webhook, registered: true } } }));
  const automation = chooseTab("Automation");
  assert.ok(automation.getByText("Webhook added to the repository"));
  assert.ok(automation.getByText("Verified by signature"));
  assert.equal(automation.queryByText(provider.instructions), null);
  assert.equal(automation.queryByDisplayValue(webhook.url), null);
  fireEvent.click(automation.getByRole("button", { name: "Rotate secret" }));
  const dialog = screen.getByRole("alertdialog", { name: "Rotate the webhook secret?" });
  assert.match(dialog.textContent, /current secret stops working/);
  assert.match(dialog.textContent, /panel updates GitLab for you/);
  assert.doesNotMatch(dialog.textContent, /until you update/);
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.equal(update.mock.callCount(), 0);
});
