import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";
import { dictionaries, locales, messages, stubs } from "./support/docker-fixtures.mjs";
import { containerState, hasContainerFailure, portFixFor } from "../lib/applications/container-state.js";
import { containerRedeployFailure, containerRedeployInFlight, isRedeploying } from "../lib/applications/settled.js";
import { offersDatabaseTypes } from "../lib/applications/database-readiness.js";
import { deployTokens } from "../lib/applications/deploy-tokens.js";
import { appBackupCoverage } from "../lib/databases/app-backup-coverage.js";
import { operationHref } from "../lib/operations/href.js";
import { rangeLabel } from "../lib/runtime/version-range.js";
import { applicationSchema } from "../lib/schemas/application.js";
import { cloneCarries, cloneCopiesDatabase } from "../lib/schemas/clone.js";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const {
  ApplicationHarness, BackupCardHarness, CommandFieldHarness, ContainerCardHarness, ComposeEditor,
  EnvironmentEditor, EnvironmentHistoryCard, CloneProgress, CreateWorkerDialog, Fail2banPanel,
} = await loadComponent("tests/support/docker-applications-harness.jsx", {
  ...stubs,
  "@/lib/api/docker": "tests/support/docker-management-api-stub.js",
  "@/lib/api/environment": "tests/support/environment-api-stub.js",
  "@/lib/api/applications": "tests/support/app-fail2ban-api-stub.js",
  "@/lib/api/workers": "tests/support/workers-api-stub.js",
  "@/lib/api/clone": "tests/support/clone-api-stub.js",
  "@/lib/api/backups": "tests/support/docker-fit-api-stub.js",
  "next/dynamic": "tests/support/next-dynamic-stub.jsx",
});

const wrap = (child) => createElement(ApplicationHarness, { messages }, child);
beforeEach(() => {
  globalThis.__toasts = [];
  globalThis.__dockerApi = {};
  globalThis.__dockerApiCalls = {};
  globalThis.__refreshes = 0;
});
afterEach(cleanup);

describe("Container status", () => {
  const docker = (over = {}) => ({ serving_profile: "docker", status: "active", container_status: null, last_failure: null, ...over });
  const mismatch = { reason: "container_port_mismatch", message: "Nothing answers on container port 8082 — the image listens on 5230.", log: "x", at: "2026-10-07T18:40:00+00:00" };

  test("only container sites get a container state", () => {
    assert.equal(containerState({ serving_profile: "php", status: "failed" }), null);
    assert.equal(containerState(null), null);
    assert.equal(containerState(docker()), null);
  });

  test("pending, live, restarting and failed sites have distinct states", () => {
    assert.equal(containerState(docker({ status: "provisioning" })), "starting");
    assert.equal(containerState(docker({ status: "pending" })), "starting");
    assert.equal(containerState(docker({ container_status: "running" })), "running");
    assert.equal(containerState(docker({ container_status: "restarting", last_failure: { reason: "container_restarting" } })), "restarting");
    assert.equal(containerState(docker({ status: "failed", container_status: "not_answering", last_failure: mismatch })), "failed");
    assert.equal(containerState(docker({ container_status: "exited" })), "failed");
  });

  test("the image's own healthcheck reaches the badge", () => {
    assert.equal(containerState(docker({ container_status: "starting" })), "starting");
    // Docker can report an unhealthy container before a failure is recorded.
    assert.equal(containerState(docker({ container_status: "unhealthy" })), "failed");
  });

  test("an active site with a failure is failed, not Running", () => {
    // A failed image pull can leave the application status active.
    const app = docker({ container_status: "not_answering", last_failure: mismatch });
    assert.equal(containerState(app), "failed");
    assert.equal(hasContainerFailure(app), true);
  });

  test("a retry in progress hides the old failure", () => {
    assert.equal(hasContainerFailure(docker({ status: "provisioning", last_failure: mismatch })), false);
  });

  test("the one-click port fix only for a mismatch with a known, different port", () => {
    const app = docker({ status: "failed", container_port: 8082, last_failure: mismatch });
    assert.equal(portFixFor(app, 5230), 5230);
    assert.equal(portFixFor(app, null), null);
    assert.equal(portFixFor(app, 8082), null);
    assert.equal(portFixFor(app, 70000), null);
    assert.equal(portFixFor(docker({ last_failure: { reason: "container_exited" } }), 5230), null);
  });

  test("the schema keeps container_status and last_failure, and survives a bad one", () => {
    const base = { id: 1, name: "memos", domain: "memos.test", site_type: "docker", status: "failed" };
    const parsed = applicationSchema.parse({ ...base, container_status: "not_answering", last_failure: mismatch });
    assert.equal(parsed.container_status, "not_answering");
    assert.equal(parsed.last_failure.reason, "container_port_mismatch");
    assert.equal(applicationSchema.parse({ ...base, last_failure: "oops" }).last_failure, null);
  });

  test("every locale has the panel and badge strings with their placeholders", () => {
    for (const locale of locales) {
      const a = dictionaries[locale].applications;
      assert.ok(a.containerState.starting && a.containerState.restarting, locale);
      assert.match(a.containerFailure.usePort, /\{port\}/, locale);
      assert.match(a.containerFailure.portDialog.descriptionDetected, /\{port\}/, locale);
      assert.match(a.containerFailure.checkedAt, /\{time\}/, locale);
    }
  });
});

describe("Image redeployment", () => {
  const docker = (redeploy) => ({ serving_profile: "docker", status: "active", last_deployed_at: null, container_redeploy: redeploy });
  const run = (over = {}) => ({ id: 7, kind: "container_redeploy", status: "running", in_flight: true, failed_step: null, failed_reason: null, failed_reason_title: null, reference: null, ...over });

  test("a queued or running redeploy reads as redeploying while status stays active", () => {
    assert.equal(containerRedeployInFlight(docker(run())), true);
    assert.equal(isRedeploying(docker(run({ status: "queued" }))), true);
    assert.equal(isRedeploying(docker(run({ status: "succeeded", in_flight: false }))), false);
    assert.equal(isRedeploying(docker(null)), false);
  });

  test("the schema keeps container_redeploy, and a malformed one becomes null rather than failing the app", () => {
    const field = applicationSchema.shape.container_redeploy;
    const kept = field.parse(run({ status: "failed", in_flight: false, failed_reason_title: "The image could not be pulled.", reference: "R-1" }));
    assert.equal(kept.failed_reason_title, "The image could not be pulled.");
    assert.equal(kept.reference, "R-1");
    assert.equal(kept.in_flight, false);
    assert.equal(field.parse("nope"), null);
    assert.equal(field.parse(undefined), undefined);
  });

  test("a failed pull is worded even when the API names no reason", () => {
    assert.equal(containerRedeployFailure(run({ failed_step: "image_pull" }), "The image could not be pulled."), "The image could not be pulled.");
    assert.equal(containerRedeployFailure(run({ failed_step: "image_pull", failed_reason_title: "Docker Hub refused the login." }), "x"), "Docker Hub refused the login.");
    assert.equal(containerRedeployFailure(run({ failed_step: "container_start" }), "x"), null);
  });

  test("Background jobs link an install to the app and a redeploy to its Container page", () => {
    const subject = { type: "application", id: 5, name: "supa" };
    assert.equal(operationHref({ kind: "application_install", subject }, { canOpenApplications: true }), "/applications/5");
    assert.equal(operationHref({ kind: "container_redeploy", subject }, { canOpenApplications: true }), "/applications/5/container");
    assert.equal(operationHref({ kind: "container_redeploy", subject }, { canOpenApplications: false }), null);
    assert.equal(messages.operations.kinds.application_install, "Application install");
    assert.equal(messages.operations.kinds.container_redeploy, "Pull and redeploy");
  });

  function showRedeploy(container_redeploy) {
    render(createElement(ContainerCardHarness, {
      messages,
      canManage: true,
      application: { id: 7, slug: "notes", container_redeploy },
    }));
  }

  test("a queued redeploy disables another pull and shows the running hint", () => {
    showRedeploy(run({ status: "queued" }));
    const button = screen.getByRole("button", { name: messages.applications.container.pulling });
    assert.equal(button.disabled, true);
    assert.equal(screen.getByRole("status").textContent, messages.applications.redeploy.runningHint);
  });

  test("a failed image pull shows the reason and reference and offers a retry", () => {
    showRedeploy(run({ status: "failed", in_flight: false, failed_reason_title: "Registry login refused.", reference: "R-23" }));
    const status = screen.getByRole("status").textContent;
    assert.match(status, /Registry login refused/);
    assert.match(status, /Reference: R-23/);
    assert.equal(screen.getByRole("button", { name: messages.applications.container.pull }).disabled, false);
  });

  test("a pull accepted for background processing reports that it started", async () => {
    const request = Promise.withResolvers();
    globalThis.__dockerApi.pull = () => request.promise;
    showRedeploy(null);
    fireEvent.click(screen.getByRole("button", { name: messages.applications.container.pull }));
    assert.equal(screen.getByRole("button", { name: messages.applications.container.pulling }).disabled, true);
    assert.deepEqual(globalThis.__toasts, []);
    await act(async () => request.resolve({ status: 202 }));
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: messages.applications.redeploy.started }]);
  });
});

describe("Compose files", () => {
  const copy = messages.applications.compose;
  const initialCompose = "services:\n  web:\n    image: nginx:1";
  const edited = initialCompose.replace("nginx:1", "nginx:2");
  const saveButton = () => screen.getByRole("button", { name: copy.save });

  function editor(props = {}) {
    render(wrap(createElement(ComposeEditor, {
      application: { id: 9, status: "active" }, canManage: true, initialCompose, initialGenerated: false, ...props,
    })));
    return screen.getByRole("textbox", { name: copy.title });
  }

  test("viewers can copy a Compose file but cannot edit or save it", () => {
    const file = editor({ canManage: false, initialGenerated: true });
    assert.equal(file.value, initialCompose);
    assert.equal(file.readOnly, true);
    assert.ok(screen.getByRole("button", { name: copy.copy }));
    assert.ok(!screen.queryByRole("checkbox"));
    assert.ok(!screen.queryByRole("button", { name: copy.save }));
  });

  test("replacing a generated Compose file requires both an edit and acknowledgement", async () => {
    const sent = [];
    globalThis.__dockerApi.saveCompose = async (...args) => {
      sent.push(args);
      return { data: { application: { status: "active", is_disabled: false } } };
    };
    const file = editor({ initialGenerated: true });
    assert.equal(saveButton().disabled, true);
    fireEvent.change(file, { target: { value: edited } });
    assert.ok(screen.getByText(copy.unsaved));
    assert.equal(saveButton().disabled, true);
    fireEvent.click(screen.getByRole("checkbox", { name: copy.acknowledge }));
    assert.equal(saveButton().disabled, false);
    fireEvent.click(saveButton());
    await waitFor(() => assert.ok(!screen.queryByRole("checkbox")));
    assert.deepEqual(sent, [[9, edited]]);
    assert.equal(globalThis.__refreshes, 1);
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: copy.saved }]);
  });

  test("saving a failed setup stores Compose for Retry setup without promising a restart", async () => {
    const application = { id: 9, status: "failed", is_disabled: false };
    globalThis.__dockerApi.saveCompose = async () => ({ data: { application } });
    const file = editor({ application });
    assert.ok(!screen.queryByText(copy.safety));
    fireEvent.change(file, { target: { value: edited } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: messages.common.saveFooter.save })));
    assert.match(globalThis.__toasts[0].message, /saved.*Retry setup/i);
    assert.doesNotMatch(globalThis.__toasts[0].message, /was applied|recreated/);
  });

  test("a site paused during editing uses the returned application to report a save without applying", async () => {
    globalThis.__dockerApi.saveCompose = async () => ({ data: { application: { status: "active", is_disabled: true } } });
    const file = editor();
    fireEvent.change(file, { target: { value: edited } });
    await act(async () => fireEvent.click(saveButton()));
    assert.match(globalThis.__toasts[0].message, /saved.*not applied/i);
    assert.doesNotMatch(globalThis.__toasts[0].message, /Retry setup|recreated/);
  });

  test("a rejected Compose port mapping explains the one-port fix instead of a missing field", async () => {
    globalThis.__dockerApi.saveCompose = async () => {
      throw { response: { status: 422, data: {
        reason: "compose_port_ambiguous", message: "Set Container port to the port inside the container.", rolled_back: true,
      } } };
    };
    const file = editor();
    fireEvent.change(file, { target: { value: edited } });
    await act(async () => fireEvent.click(saveButton()));
    assert.match(document.body.textContent, /publish exactly one port/i);
    assert.doesNotMatch(document.body.textContent, /Set Container port/);
    assert.equal(file.value, edited);
  });

  test("a rejected Compose save keeps the edits and shows each validation error until reverted", async () => {
    const errors = ["The volume path is not allowed.", "Port 80 is reserved."];
    globalThis.__dockerApi.saveCompose = async () => {
      throw { response: { status: 422, data: { errors: { compose: errors } } } };
    };
    const file = editor();
    assert.ok(!screen.queryByRole("checkbox"));
    fireEvent.change(file, { target: { value: edited } });
    fireEvent.click(saveButton());
    for (const error of errors) assert.ok(await screen.findByText(error));
    assert.equal(file.value, edited);
    assert.deepEqual(globalThis.__toasts, []);
    assert.equal(globalThis.__refreshes, 0);
    fireEvent.click(screen.getByRole("button", { name: copy.revert }));
    assert.equal(file.value, initialCompose);
    for (const error of errors) assert.ok(!screen.queryByText(error));
    assert.equal(saveButton().disabled, true);
  });

  test("a running redeploy blocks Compose saves and explains why", async () => {
    const file = editor({ application: { id: 9, status: "active", container_redeploy: { in_flight: true } } });
    fireEvent.change(file, { target: { value: edited } });
    assert.equal(saveButton().disabled, true);
    fireEvent.focus(saveButton().parentElement);
    assert.equal((await screen.findByRole("tooltip")).textContent, messages.applications.redeploy.busy);
  });

  test("all locales describe the Compose editor and its safety checks", () => {
    const keys = Object.keys(copy).filter((key) => typeof copy[key] === "string");
    assert.ok(keys.length > 8);
    for (const locale of locales) {
      const translated = dictionaries[locale].applications.compose;
      for (const key of keys) assert.ok(translated[key]?.trim(), `${locale}: applications.compose.${key}`);
      for (const key of Object.keys(copy.rules)) assert.ok(translated.rules[key]?.trim(), `${locale}: compose.rules.${key}`);
    }
  });

  test("the save warning explains downtime and rollback", () => {
    assert.match(
      copy.safety,
      /puts the previous one back/i,
    );
    assert.match(copy.safety, /briefly down/i);
  });

  test("taking over a generated file is described as one-way", () => {
    const takeover = copy.takeover;

    assert.match(takeover, /stop driving it|stops driving it/i);
    assert.match(takeover, /no way back/i);
  });
});

describe("Generated credentials", () => {
  const labels = messages.applications.container.credentials;
  function showCard(canManage) {
    render(createElement(ContainerCardHarness, {
      messages, canManage, application: { id: 12, slug: "blog", container_secret_keys: ["APP_TOKEN"] },
    }));
  }

  test("viewers cannot see credential names or request their values", () => {
    showCard(false);
    assert.ok(!screen.queryByText("APP_TOKEN"));
    assert.ok(!screen.queryByRole("button", { name: labels.reveal }));
    assert.equal(globalThis.__dockerApiCalls.secrets ?? 0, 0);
  });

  test("managers see a mask until they request the credentials and the server responds", async () => {
    const request = Promise.withResolvers();
    globalThis.__dockerApi.secrets = () => request.promise;
    showCard(true);
    assert.ok(screen.getByText("APP_TOKEN"));
    assert.ok(screen.getByText(/^•+$/));
    assert.equal(globalThis.__dockerApiCalls.secrets ?? 0, 0);
    fireEvent.click(screen.getByRole("button", { name: labels.reveal }));
    assert.equal(screen.getByRole("button", { name: labels.revealing }).disabled, true);
    await act(async () => request.resolve({ data: { secrets: { APP_TOKEN: "example-value" } } }));
    assert.ok(screen.getByText("example-value"));
    assert.ok(screen.getByText(labels.shownWarning));
    assert.ok(!screen.queryByRole("button", { name: labels.reveal }));
    assert.equal(globalThis.__dockerApiCalls.secrets, 1);
  });
});

describe("Container ports", () => {
  for (const reason of ["compose_port_missing", "compose_port_ambiguous"]) {
    test(`${reason} directs the user to publish exactly one port in the Compose file`, () => {
      render(createElement(ContainerCardHarness, {
        messages, canManage: true, ownCompose: true,
        application: { id: 9, status: "failed", failed_reason: reason, origin: { kind: "compose" } },
      }));
      assert.match(document.body.textContent, /publish exactly one port/i);
      assert.equal(screen.getByRole("link", { name: messages.applications.container.ownCompose.link }).getAttribute("href"), "/applications/9/compose");
      assert.equal(screen.queryByText(messages.applications.container.containerPort), null);
    });
  }

  test("a failed site's unloaded registries are not described as empty or deleted", () => {
    const c = messages.applications.container;
    const card = (status) => createElement(ContainerCardHarness, {
      messages, canManage: true, ownCompose: true, registries: [],
      application: { id: 9, status, registry_id: 4 },
    });
    const { rerender } = render(card("failed"));
    assert.ok(!screen.queryByText(c.noRegistries));
    assert.doesNotMatch(document.body.textContent, /Deleted credential/);
    assert.match(document.body.textContent, /registry credentials.*unavailable/i);
    rerender(card("active"));
    assert.ok(screen.getByText(c.noRegistries));
  });

  function renderCard({ port, detected, canManage = true }) {
    globalThis.__dockerApi = {
      inspect: async () => ({
        data: detected
          ? { found: true, suggested_port: detected, port_confidence: "declared" }
          : { found: true, suggested_port: null, port_confidence: "none" },
      }),
    };
    render(
      createElement(ContainerCardHarness, {
        messages,
        canManage,
        application: { id: 6, slug: "memos", image: "usememos/memos:0.31.0", container_port: port },
      }),
    );
  }

  const portField = () => within(screen.getByText("Container port").closest("[data-slot=form-item]"));

  test("a saved port that matches the image is a plain input with no warning", async () => {
    renderCard({ port: 5230, detected: 5230 });
    const input = await portField().findByRole("textbox");
    assert.equal(input.value, "5230");
    assert.ok(!portField().queryByRole("button", { name: "Change" }));
    assert.ok(!portField().queryByText(/The image uses port/));
  });

  test("without manage permission the port input is disabled", async () => {
    renderCard({ port: 5230, detected: 5230, canManage: false });
    assert.equal((await portField().findByRole("textbox")).disabled, true);
  });

  test("a saved port the image does not declare stays editable, with a fix to the declared one", async () => {
    renderCard({ port: 8082, detected: 5230 });
    const fix = await portField().findByRole("button", { name: "Use 5230" });
    assert.ok(portField().getByText(/The image uses port 5230/));
    assert.equal(portField().getByRole("textbox").value, "8082");

    fireEvent.click(fix);
    await waitFor(() => assert.ok(!portField().queryByText(/The image uses port/)));
    assert.equal(portField().getByRole("textbox").value, "5230");
  });

  test("an image that declares no port leaves a plain input and no warning", async () => {
    renderCard({ port: 8080, detected: null });
    const input = await portField().findByRole("textbox");
    assert.equal(input.value, "8080");
    assert.ok(!portField().queryByText(/The image uses port/));
    assert.ok(portField().getByText(messages.applications.container.containerPortHint));
  });
});

describe("Recipe limits", () => {
  const c = messages.applications.container;
  const v = messages.validation;
  const ghost = { id: 9, slug: "ghost", image: null, container_port: 2368, memory_limit: "512m", cpu_limit: null, origin: { kind: "recipe", recipe: { slug: "ghost", title: "Ghost", version: 1 } } };

  function renderCard(application, { canManage = true } = {}) {
    const sent = [];
    globalThis.__dockerApi = {
      inspect: async () => ({ data: { found: true, suggested_port: null, port_confidence: "none" } }),
      update: async (id, payload) => { sent.push([id, payload]); return { data: {} }; },
    };
    render(createElement(ContainerCardHarness, { messages, canManage, ownCompose: true, limits: { defaultMemoryLimit: "512m", cpus: 4 }, application }));
    return sent;
  }

  test("a recipe shows Memory and CPU, says they cover its own container, and keeps port/network in the compose file", () => {
    renderCard(ghost);
    assert.ok(screen.getByText(c.recipeLimits.title));
    assert.ok(screen.getByText(c.recipeLimits.hint), "the limit is the app container's; the database keeps its own");
    assert.equal(screen.getByLabelText(c.memoryLimit).value, "512m");
    assert.equal(screen.getByLabelText(c.cpuLimit).value, "");
    assert.ok(!screen.queryByLabelText(c.network), "network stays in the compose file");
    assert.ok(!screen.queryByText(c.containerPort), "port stays in the compose file");
    assert.ok(screen.getByText(c.recipeLimits.composeTitle));
    assert.ok(!screen.queryByText(c.ownCompose.body), "not the old 'changed in the compose file' note");
  });

  test("saving a recipe sends only memory and CPU", async () => {
    const sent = renderCard(ghost);
    fireEvent.change(screen.getByLabelText(c.memoryLimit), { target: { value: "768m" } });
    fireEvent.change(screen.getByLabelText(c.cpuLimit), { target: { value: "0.5" } });
    fireEvent.click(screen.getByRole("button", { name: c.saveAction }));
    await waitFor(() => assert.equal(sent.length, 1));
    assert.deepEqual(sent[0], [9, { memory_limit: "768m", cpu_limit: "0.5" }]);
  });

  test("a recipe uses the same validation as a simple app", async () => {
    const sent = renderCard(ghost);
    fireEvent.change(screen.getByLabelText(c.memoryLimit), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: c.saveAction }));
    await screen.findByText(v.dockerMemory);
    assert.equal(sent.length, 0);
  });

  test("a compose file taken over by hand keeps the note and has no limit fields", () => {
    renderCard({ ...ghost, origin: { kind: "compose" } });
    assert.ok(screen.getByText(c.ownCompose.body));
    assert.ok(!screen.queryByLabelText(c.memoryLimit));
  });

  test("without manage permission the recipe limits are read-only", () => {
    renderCard(ghost, { canManage: false });
    assert.equal(screen.getByLabelText(c.memoryLimit).disabled, true);
    assert.equal(screen.getByLabelText(c.cpuLimit).disabled, true);
  });
});

describe("Environment files", () => {
  const m = messages.applications.environment;
  const dockerEnv = {
    raw: "APP_ENV=production\n",
    path: "/home/qa/freshapp/.env",
    framework: "unknown",
    framework_title: "Unknown",
    requires_restart: true,
    backups: [],
  };

  test("a container's .env is labelled Docker, never Unknown", () => {
    render(wrap(createElement(EnvironmentEditor, { appId: 2, initialEnv: dockerEnv, canManage: true, isContainer: true })));
    assert.equal(document.body.textContent.includes(m.frameworkDocker), true);
    assert.equal(document.body.textContent.includes("Unknown"), false);
  });

  test("any other app keeps the framework the backend names", () => {
    render(wrap(createElement(EnvironmentEditor, { appId: 1, initialEnv: { ...dockerEnv, framework: "laravel", framework_title: "Laravel", requires_restart: false }, canManage: true })));
    assert.equal(document.body.textContent.includes("Laravel"), true);
    assert.equal(document.body.textContent.includes(m.frameworkDocker), false);
  });

  const entry = {
    id: 9,
    action: "saved",
    keys: "APP_ENV",
    backup: ".env.bak-20261208-101500",
    restorable: true,
    created_at: "08-12-2026 10:15:00",
    created_at_human: "1 hour ago",
    user: { name: "admin" },
  };

  test("restoring an environment defaults to restarting an app that needs it", async () => {
    globalThis.__envApiCalls = [];
    globalThis.__envApi = { restoreEnvironment: async () => ({ data: {} }) };
    render(wrap(createElement(EnvironmentHistoryCard, { appId: 2, entries: [entry], meta: { total: 1, last_page: 1 }, canManage: true, requiresRestart: true })));
    fireEvent.click(screen.getAllByRole("button", { name: new RegExp(m.history.restore ?? "Restore", "i") })[0]);
    const box = await screen.findByRole("checkbox", { name: m.restore.restart });
    assert.equal(box.getAttribute("aria-checked"), "true");
    // ConfirmDialog ignores clicks in its first 400 ms.
    await new Promise((resolve) => setTimeout(resolve, 450));
    fireEvent.click(screen.getByRole("button", { name: m.history.confirmSubmit }));
    await waitFor(() => assert.equal(globalThis.__envApiCalls.filter((c) => c.name === "restoreEnvironment").length, 1));
    const [, payload] = globalThis.__envApiCalls.find((c) => c.name === "restoreEnvironment").args;
    assert.equal(payload.restart, true);
  });

  test("restoring an environment hides the restart option when unnecessary", async () => {
    globalThis.__envApiCalls = [];
    render(wrap(createElement(EnvironmentHistoryCard, { appId: 1, entries: [entry], meta: { total: 1, last_page: 1 }, canManage: true, requiresRestart: false })));
    fireEvent.click(screen.getAllByRole("button", { name: new RegExp(m.history.restore ?? "Restore", "i") })[0]);
    await screen.findByRole("button", { name: m.history.confirmSubmit });
    assert.ok(!screen.queryByRole("checkbox", { name: m.restore.restart }));
  });

  test("every locale uses Docker as the framework label", () => {
    for (const locale of locales) assert.equal(dictionaries[locale].applications.environment.frameworkDocker, "Docker", locale);
  });
});

describe("Backups and scheduled commands", () => {
  const container = { id: 6, name: "wpppp", serving_profile: "docker", directory_size_bytes: 5400, volume_size_bytes: 267000000 };
  const phpSite = { id: 7, name: "blog", serving_profile: "php", directory_size_bytes: 5400 };

  test("a container app's card lists its volumes and compose, not a database", () => {
    render(createElement(BackupCardHarness, { messages, application: container }));
    assert.ok(screen.getByText("Docker volumes"));
    assert.ok(screen.getByText("Compose and config"));
    assert.ok(!screen.queryByText("Database"));
  });

  test("a PHP site keeps Files and Database", () => {
    render(createElement(BackupCardHarness, { messages, application: phpSite }));
    assert.ok(screen.getByText("Files"));
    assert.ok(screen.getByText("Database"));
    assert.ok(!screen.queryByText("Docker volumes"));
  });

  test("no PHP presets (MERN, Docker): the cron example is not PHP", () => {
    render(createElement(CommandFieldHarness, { messages, presets: [] }));
    const hint = screen.getByText(/Use full paths/);
    assert.match(hint.textContent, /\/usr\/bin\/curl/);
    assert.doesNotMatch(document.querySelector("textarea").placeholder, /php/);
  });

  test("with PHP presets the PHP example names the site's own PHP binary", () => {
    // OpenLiteSpeed uses versioned PHP binaries rather than /usr/bin/php.
    const applications = [{ id: 3, name: "blog", path: "/home/qa/blog/public_html", php_version: "8.4", php_binary: "/usr/local/lsws/lsphp84/bin/php" }];
    render(createElement(CommandFieldHarness, { messages, presets: [{ key: "laravel", command: "{php} {path}/artisan schedule:run" }], applications }));
    assert.match(screen.getByText(/Use full paths/).textContent, /\/usr\/local\/lsws\/lsphp84\/bin\/php/);
    assert.match(document.querySelector("textarea").placeholder, /^\/usr\/local\/lsws\/lsphp84\/bin\/php /);
  });

  test("with PHP presets but no site to name a binary, the example stays generic", () => {
    render(createElement(CommandFieldHarness, { messages, presets: [{ key: "laravel", command: "{php} {path}/artisan schedule:run" }] }));
    assert.match(screen.getByText(/Use full paths/).textContent, /\/usr\/bin\/curl/);
    assert.doesNotMatch(screen.getByText(/Use full paths/).textContent, /\/usr\/bin\/php/);
  });
});

describe("Runtime-specific application options", () => {
  const MERN = [
    { name: "git", needs_database: false, available: true },
    { name: "n8n", needs_database: false, available: true },
    { name: "static", needs_database: false, available: true },
  ];
  const LEMP = [...MERN, { name: "wordpress", needs_database: true, available: true }];

  test("the no-database notice shows only where an offered type needs a database", () => {
    assert.equal(offersDatabaseTypes(MERN), false);
    assert.equal(offersDatabaseTypes(LEMP), true);
    assert.equal(offersDatabaseTypes([{ name: "wordpress", needs_database: true, available: false }]), false);
    assert.equal(offersDatabaseTypes(undefined), false);
  });

  test("clone lists the runtime the application has", () => {
    assert.ok(!cloneCarries({}, { node_version: "26.13.1" }).includes("phpVersion"));
    assert.ok(cloneCarries({}, { node_version: "26.13.1" }).includes("nodeVersion"));
    assert.ok(cloneCarries({}, { php_version: "8.4" }).includes("phpVersion"));
  });

  const w = messages.applications.workers;
  const FROM_API = ["{path}", "{branch}", "{domain}", "{php}", "{PHP84}", "{PHP83}"];

  test("a Node app's deploy script offers no PHP placeholders", () => {
    const node = { site_type: "git", rendering_type: "ssr", node_version: "24.23.0", php_version: "8.4" };
    assert.deepEqual(deployTokens(FROM_API, node), ["{path}", "{branch}", "{domain}"]);
  });

  test("a PHP app keeps them", () => {
    assert.deepEqual(deployTokens(FROM_API, { site_type: "git", rendering_type: "php", php_version: "8.4" }), FROM_API);
  });

  test("the database step is kept only where the copy clones one", () => {
    assert.equal(cloneCopiesDatabase({ needs_database: true }, { site_type: "wordpress" }, 0), true);
    assert.equal(cloneCopiesDatabase({ needs_database: false }, { site_type: "git" }, 0), false);
    assert.equal(cloneCopiesDatabase({ needs_database: false }, { site_type: "git" }, 1), true);
    assert.equal(cloneCopiesDatabase({ needs_database: false }, { site_type: "git" }, null), true);
    assert.equal(cloneCopiesDatabase({ needs_database: false }, { site_type: "static" }, 2), false);
  });

  const running = { id: 3, status: "running", domain: "copy.example.test", step_number: 2, total_steps: 4 };

  test("a copy without a database shows three numbered steps, no database step", () => {
    globalThis.__clone = running;
    render(wrap(createElement(CloneProgress, { clone: running, copiesDatabase: false, sourceApplication: { has_process: true } })));
    const items = [...document.querySelectorAll("ol li")].map((li) => li.textContent);
    assert.equal(items.length, 3);
    assert.ok(!items.some((text) => /Cloning the database/.test(text)));
    assert.match(items[2], /^3/);
  });

  test("a static site's copy has no 'Starting the application' step", () => {
    globalThis.__clone = running;
    render(wrap(createElement(CloneProgress, { clone: running, copiesDatabase: false, sourceApplication: { has_process: false } })));
    const items = [...document.querySelectorAll("ol li")].map((li) => li.textContent);
    assert.equal(items.length, 2);
  });

  test("with a database all four steps show", () => {
    globalThis.__clone = running;
    render(wrap(createElement(CloneProgress, { clone: running, copiesDatabase: true, sourceApplication: { has_process: true } })));
    assert.equal(document.querySelectorAll("ol li").length, 4);
  });

  const mount = (presets) => render(wrap(createElement(CreateWorkerDialog, { open: true, onOpenChange: () => {}, appId: 1, presets, workers: [], siteUser: "app" })));

  test("a Node app's Add worker has no template button, no Type field and no 'pick a template' line", () => {
    mount([{ key: "custom", kind: "custom", title: "Custom command", command: "" }]);
    const dialog = screen.getByRole("dialog");
    assert.ok(!screen.queryByRole("button", { name: w.form.useTemplate }));
    assert.ok(!screen.queryByText(w.form.kind));
    assert.ok(!dialog.textContent.includes(w.create.subtitle));
    assert.ok(dialog.textContent.includes(w.create.subtitleCustom));
  });

  test("a Laravel app keeps the templates and the Type field", () => {
    mount([
      { key: "queue", kind: "queue", title: "Laravel queue", command: "php artisan queue:work" },
      { key: "custom", kind: "custom", title: "Custom", command: "" },
    ]);
    assert.ok(screen.getByRole("button", { name: w.form.useTemplate }));
    assert.ok(screen.getByText(w.form.kind));
    assert.ok(screen.getByRole("dialog").textContent.includes(w.create.subtitle));
  });

  test("a range that is one whole major line reads as that major", () => {
    assert.equal(rangeLabel({ min: "24.0.0", max: "24" }), "24");
    assert.equal(rangeLabel({ min: "24.2.0", max: "24" }), "24.2.0 – 24");
    assert.equal(rangeLabel({ min: "8.1", max: "8.4" }), "8.1 – 8.4");
  });

  test("Clone names workers the way the Workers page does, in every language", () => {
    for (const locale of locales) {
      const m = dictionaries[locale];
      const page = m.applications.workers.title ?? m.applications.workers.pageTitle;
      assert.equal(m.applications.clone.what.dropsItems.workers, page, locale);
    }
  });

  test("Russian says воркер on the Add worker button too, like the dialog and the page", () => {
    const w = dictionaries.ru.applications.workers;
    for (const value of [w.addWorker, w.create.submit, w.create.title]) assert.match(value, /воркер/, value);
    assert.doesNotMatch(w.addWorker + w.create.submit, /worker/);
  });
});

describe("Security and backup coverage", () => {
  const f = messages.applications.fail2ban.empty;
  const panel = (props) => render(wrap(createElement(Fail2banPanel, {
    appId: 1, config: null, jailTemplate: "[x]\n", filterTemplate: "[Definition]\n", canManage: true, ...props,
  })));

  test("without fail2ban on the server the app page says so and links to the install, no setup form", () => {
    panel({ notInstalled: true, installHref: "/fail2ban" });
    assert.ok(screen.getByText(f.notInstalledTitle));
    assert.ok(!screen.queryByRole("button", { name: f.action }));
    const link = screen.getByRole("link", { name: f.notInstalledAction });
    assert.equal(link.getAttribute("href"), "/fail2ban");
  });

  test("someone who can't install it is told to ask an administrator", () => {
    panel({ notInstalled: true, installHref: null });
    assert.ok(screen.getByText(f.notInstalledAskAdmin));
    assert.ok(!screen.queryByRole("link", { name: f.notInstalledAction }));
  });

  test("with fail2ban installed the setup button is back", () => {
    panel({ notInstalled: false });
    assert.ok(screen.getByRole("button", { name: f.action }));
  });

  test("a linked database is backed up only when the app's backups include databases", () => {
    assert.equal(appBackupCoverage({ target: { type: "full" } }), "included");
    assert.equal(appBackupCoverage({ target: { type: "database" } }), "included");
    assert.equal(appBackupCoverage({ target: { type: "filesystem" } }), "filesOnly");
    assert.equal(appBackupCoverage({ target: null }), "none");
    assert.equal(appBackupCoverage({ failed: true }), "unknown");
    assert.equal(appBackupCoverage(null), "unknown");
  });

  test("backup coverage and Fail2ban notices are translated with the application name", () => {
    for (const locale of locales) {
      const m = dictionaries[locale];
      for (const key of ["filesOnly", "notSetUp", "openBackups"]) assert.ok(m.databases.usedBy[key], `${locale} usedBy.${key}`);
      const w = m.backups.database.backedUpWith;
      assert.match(w.notTitle, /\{application\}/, locale);
      assert.ok(w.filesOnlyBody && w.noneBody, locale);
      for (const key of ["notInstalledTitle", "notInstalledBody", "notInstalledAskAdmin", "notInstalledAction"]) {
        assert.ok(m.applications.fail2ban.empty[key], `${locale} fail2ban.empty.${key}`);
      }
    }
  });
});

describe("Installation and redeploy messages", () => {
  const each = (pick) => locales.forEach((locale) => assert.ok(pick(dictionaries[locale]), locale));

  test("install messages explain that provisioning continues", () => {
    each((m) => m.applications.details.keepsGoing);
  });

  test("every locale has progress text for a running redeploy", () => {
    each((m) => m.applications.container.pulling && m.applications.redeploy.runningHint);
  });

  test("every locale mentions automatic HTTPS on creation", () => {
    each((m) => m.applications.form.httpsAutomatic);
  });

  test("the protection summary has room for the names of active protections", () => {
    each((m) => /\{names\}/.test(m.applications.protection.summaryNamed));
  });

  test("the restart banner and confirmation warn about running installs", () => {
    each((m) => m.rebootBanner.confirmDescription.split("\n").length === 2);
    assert.match(messages.rebootBanner.confirmDescription, /installs and deploys/);
    each((m) => m.rebootBanner.waitForInstalls);
  });

  test("every locale explains why regular databases are unavailable on a Docker server", () => {
    each((m) => m.common.permissionDenied.unavailableDatabaseDocker);
  });

  test("redeploy messages say containers are recreated only when something changes", () => {
    for (const locale of locales) {
      const a = dictionaries[locale].applications;
      assert.equal(a.container.pulled, a.redeploy.succeeded, locale);
      for (const text of [a.container.pulled, a.redeploy.runningHint, a.compose.saved]) assert.ok(text, locale);
    }
    const en = messages.applications;
    assert.match(en.container.pulled, /recreated if the image changed/);
    assert.match(en.redeploy.runningHint, /recreated if the image changed/);
    assert.match(en.compose.saved, /whose settings changed were recreated/);
  });
});
