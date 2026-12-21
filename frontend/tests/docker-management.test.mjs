import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";
import { dictionaries, locales, messages, stubs } from "./support/docker-fixtures.mjs";
import {
  defaultContainer, hostSshStillOn, shellCommandFor, showsContainerAccess, turnOnNeeds,
} from "../lib/applications/container-access.js";
import { breaksDockerLimit, dockerLimitRule } from "../lib/applications/docker-limit-rules.js";
import { confirmNotes, keepApplicable } from "../lib/disk-cleaner/confirm-notes.js";
import { moveOutcome, offersKeepChoice, ownNetworkName } from "../lib/docker/previous-network.js";
import {
  REGISTRY_PROVIDERS, registryProvider, providerForAddress, issuesTemporaryTokens,
} from "../lib/docker/registry-providers.js";
import {
  containerSettingsFormSchema, dockerNameSchema, dockerDatabaseFormSchema, dockerDatabasesResponseSchema,
  dockerNetworkSchema, dockerVolumeSchema,
} from "../lib/schemas/docker.js";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const { ManagementHarness, DockerDatabasesPanel, DockerResourcesPanel, ContainerAccessCard } =
  await loadComponent("tests/support/docker-management-harness.jsx", {
    ...stubs,
    "@/lib/api/docker": "tests/support/docker-management-api-stub.js",
    "@/lib/api/system-users": "tests/support/system-users-api-stub.js",
  });

function renderPanel(Panel, props) {
  return render(createElement(ManagementHarness, { messages }, createElement(Panel, props)));
}

async function openActions(label) {
  const table = within(screen.getByRole("table"));
  fireEvent.keyDown(table.getByRole("button", { name: label }), { key: "ArrowDown" });
  return within(await screen.findByRole("menu"));
}

beforeEach(() => {
  globalThis.__dockerApiCalls = {};
  globalThis.__dockerApi = {};
  globalThis.__toasts = [];
});
afterEach(cleanup);

describe("Docker databases", () => {
  const database = {
    id: 7, name: "shop-db", engine: "postgres", engine_label: "PostgreSQL", version: "17", running: false,
    internal_host: "shop-db", internal_port: 5432, network: "shared", host_port: 3001,
  };
  const labels = messages.docker.databases;
  function showDatabase(canManage) {
    renderPanel(DockerDatabasesPanel, { databases: [database], engines: [], networks: [], canManage });
  }

  test("database viewers see the engine, addresses and stopped status but no management actions", () => {
    showDatabase(false);
    const table = within(screen.getByRole("table"));
    for (const text of ["shop-db", "PostgreSQL 17", "shop-db:5432", "network shared", "127.0.0.1:3001", labels.stopped]) {
      assert.ok(table.getByText(text));
    }
    assert.ok(!screen.queryByRole("button", { name: labels.createAction }));
    assert.ok(!screen.queryByRole("button", { name: "Actions for shop-db" }));
  });

  test("everyone who can see the list is told these databases are not backed up", () => {
    for (const canManage of [false, true]) {
      showDatabase(canManage);
      assert.ok(screen.getByText(labels.notBackedUp), `canManage ${canManage}`);
      cleanup();
    }
  });

  test("the create dialog says it before the first database exists", async () => {
    renderPanel(DockerDatabasesPanel, { databases: [], engines: [], networks: [], canManage: true });
    assert.equal(screen.queryByText(labels.notBackedUp), null);
    fireEvent.click(screen.getByRole("button", { name: labels.createAction }));
    assert.ok(within(await screen.findByRole("dialog")).getByText(labels.notBackedUp));
  });

  test("the delete dialog says the panel holds no backup of the data", async () => {
    showDatabase(true);
    fireEvent.click((await openActions("Actions for shop-db")).getByRole("menuitem", { name: labels.remove }));
    assert.ok(within(await screen.findByRole("alertdialog")).getByText(labels.removeDataNoBackup));
  });

  test("deleting a database requires its name and keeps the data and image by default", async () => {
    const request = Promise.withResolvers();
    const sent = [];
    globalThis.__dockerApi.deleteDatabase = (...args) => {
      sent.push(args);
      return request.promise;
    };
    showDatabase(true);
    const menu = await openActions("Actions for shop-db");
    fireEvent.click(menu.getByRole("menuitem", { name: labels.remove }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "Delete database shop-db?" }));
    const confirm = dialog.getByRole("button", { name: labels.remove });
    const name = dialog.getByRole("textbox");
    for (const option of [labels.removeData, labels.removeImage]) {
      assert.equal(dialog.getByRole("checkbox", { name: option }).getAttribute("aria-checked"), "false");
    }
    assert.equal(confirm.disabled, true);
    fireEvent.change(name, { target: { value: "shop" } });
    assert.equal(confirm.disabled, true);
    fireEvent.change(name, { target: { value: "shop-db" } });
    assert.equal(confirm.disabled, false);
    assert.deepEqual(sent, []);
    // ConfirmDialog ignores accidental double-clicks for the first 400 ms.
    await new Promise((resolve) => setTimeout(resolve, 450));
    fireEvent.click(confirm);
    assert.deepEqual(sent, [[7, { removeData: false, removeImage: false }]]);
    assert.equal(dialog.getByRole("button", { name: labels.deleting }).disabled, true);
    const warning = "The image is still in use.";
    await act(async () => request.resolve({ status: 200, data: { warning } }));
    assert.ok(!screen.queryByRole("alertdialog"));
    assert.deepEqual(globalThis.__toasts.at(-1), { kind: "warning", message: warning });
  });

  test("a refused password request shows the server message inside the dialog", async () => {
    const request = Promise.withResolvers();
    const reads = [];
    globalThis.__dockerApi.databaseCredentials = (id) => {
      reads.push(id);
      return request.promise;
    };
    showDatabase(true);
    const menu = await openActions("Actions for shop-db");
    assert.deepEqual(reads, []);
    fireEvent.click(menu.getByRole("menuitem", { name: labels.showPasswords }));
    const dialog = within(await screen.findByRole("dialog"));
    assert.equal(dialog.getByRole("status").textContent, labels.passwordsLoading);
    assert.deepEqual(reads, [7]);
    const message = "Access to these credentials was revoked.";
    await act(async () => request.reject({ response: { status: 403, data: { message } } }));
    assert.equal(dialog.getByRole("alert").textContent, message);
    assert.ok(!dialog.queryByRole("status"));
  });

  test("the create form refuses a bad name or limit before sending", () => {
    const ok = { name: "shop-db", engine: "postgres", version: "17", docker_network: "__none", cpu_limit: "", memory_limit: "" };
    assert.equal(dockerDatabaseFormSchema.safeParse(ok).success, true);
    assert.equal(dockerDatabaseFormSchema.safeParse({ ...ok, name: "bad name" }).success, false);
    assert.equal(dockerDatabaseFormSchema.safeParse({ ...ok, name: "x".repeat(64) }).success, false);
    assert.equal(dockerDatabaseFormSchema.safeParse({ ...ok, memory_limit: "lots" }).success, false);
    assert.equal(dockerDatabaseFormSchema.safeParse({ ...ok, cpu_limit: "0.5", memory_limit: "1g" }).success, true);
  });

  test("the list schema reads the backend's shape and tolerates missing optional fields", () => {
    const parsed = dockerDatabasesResponseSchema.safeParse({
      databases: [{ id: 1, name: "sv-db", engine: "postgres", engine_label: "PostgreSQL", version: "17", host_port: 3000, network: null, running: true }],
      engines: [{ name: "postgres", label: "PostgreSQL", port: 5432, versions: ["17", "16"] }],
    });
    assert.equal(parsed.success, true);
  });

  test("database labels and placeholders are translated in every locale", () => {
    const en = messages;
    for (const l of locales) {
      const m = dictionaries[l];
      for (const [k, v] of Object.entries(en.docker.databases)) {
        assert.ok(m.docker.databases[k], `${l} docker.databases.${k}`);
        for (const ph of v.match(/\{\w+\}/g) ?? []) assert.ok(m.docker.databases[k].includes(ph), `${l} ${k} keeps ${ph}`);
      }
      for (const k of ["databases", "networks", "volumes"]) assert.ok(m.docker.tabs[k], `${l} tabs.${k}`);
      assert.ok(m.common.permissionDenied.openDockerDatabases, l);
      assert.ok(m.databases.unavailable.action, l);
    }
  });
});

describe("Networks and volumes", () => {
  const network = (name, extra = {}) => dockerNetworkSchema.parse({
    id: name, name, driver: "bridge", built_in: false, ...extra,
  });
  const volume = (name, extra = {}) => dockerVolumeSchema.parse({
    name, driver: "local", in_use: false, dangling: true, ...extra,
  });

  function showResources(props) {
    renderPanel(DockerResourcesPanel, { initialNetworks: [], initialVolumes: [], canManage: true, ...props });
  }

  for (const [kind, method] of [["network", "createNetwork"], ["volume", "createVolume"]]) {
    test(`a duplicate ${kind} name stays on the Name field after a message-only 422`, async () => {
      const message = `A ${kind} called shop already exists.`;
      globalThis.__dockerApi[method] = async () => { throw { response: { status: 422, data: { message } } }; };
      showResources({ only: `${kind}s` });
      const name = messages.docker[`${kind}s`].createAction;
      fireEvent.click(screen.getByRole("button", { name }));
      const dialog = within(screen.getByRole("dialog"));
      const input = dialog.getByRole("textbox", { name: /Name/ });
      fireEvent.change(input, { target: { value: "shop" } });
      await act(async () => fireEvent.click(dialog.getByRole("button", { name })));
      assert.equal(input.getAttribute("aria-invalid"), "true");
      assert.ok(input.getAttribute("aria-describedby").split(" ").includes(dialog.getByText(message).id));
      assert.equal(input.value, "shop");
      assert.deepEqual(globalThis.__toasts, []);
    });
  }

  test("built-in networks are listed separately and have no actions menu", () => {
    showResources({
      only: "networks",
      initialNetworks: [network("bridge", { built_in: true }), network("private", { application_id: 8 })],
      applicationNames: { 8: "Shop" },
    });
    assert.ok(screen.getByText(/built-in networks \(bridge\) can.t be changed/));
    assert.ok(!screen.queryByRole("button", { name: "Actions for network bridge" }));
    const table = within(screen.getByRole("table"));
    assert.ok(table.getByText("Shop's own network"));
    assert.ok(table.getByRole("button", { name: "Actions for network private" }));
  });

  test("an application that still references an idle network blocks removal with a reason", async () => {
    showResources({
      only: "networks",
      initialNetworks: [network("shared", { sites: [{ id: 8, name: "Shop" }] })],
    });
    assert.ok(within(screen.getByRole("table")).getByText("Joined by Shop"));
    const menu = await openActions("Actions for network shared");
    assert.ok(!menu.queryByRole("menuitem", { name: messages.docker.attach.action }));
    assert.equal(menu.getByRole("menuitem", { name: messages.docker.remove }).getAttribute("aria-disabled"), "true");
    assert.ok(menu.getByText(/applications are set to join this network: Shop/));
  });

  test("volume viewers see ownership, usage and paths without create or row actions", () => {
    const mountpoint = "/var/lib/docker/volumes/store/_data";
    showResources({
      only: "volumes", canManage: false, applicationNames: { 8: "Shop" },
      initialVolumes: [
        volume("store", { application_id: 8, mountpoint, in_use: true, container_names: ["shop-web", "shop-db"], containers: 2 }),
        volume("cache", { in_use: true, containers: 3 }),
        volume("spare"),
      ],
    });
    const table = within(screen.getByRole("table"));
    for (const text of ["Shop's data", mountpoint, "shop-web, shop-db", "3 container(s) — names unavailable", "Not in use"]) {
      assert.ok(table.getByText(text));
    }
    assert.ok(!screen.queryByRole("button", { name: /Actions for volume/ }));
    assert.ok(!screen.queryByRole("button", { name: messages.docker.volumes.createAction }));
  });

  test("volume sites retain distinct mount paths for the same application and default missing paths", () => {
    const store = volume("store", { sites: [
      { id: 8, name: "Shop", path: "/srv/data" },
      { id: 8, name: "Shop", path: "/srv/archive" },
      { id: 9, name: "Blog" },
    ] });
    assert.deepEqual(store.sites.map((site) => site.path), ["/srv/data", "/srv/archive", ""]);
    showResources({ only: "volumes", initialVolumes: [store] });
    const table = within(screen.getByRole("table"));
    assert.ok(table.getByText("→ /srv/data"));
    assert.ok(table.getByText("→ /srv/archive"));
  });

  test("volume removal warns about data loss before sending and keeps the dialog open on refusal", async () => {
    const removed = [];
    const message = "A container has just mounted this volume.";
    globalThis.__dockerApi.deleteVolume = async (name) => {
      removed.push(name);
      throw { response: { status: 409, data: { message } } };
    };
    showResources({ only: "volumes", initialVolumes: [volume("spare")] });
    const menu = await openActions("Actions for volume spare");
    fireEvent.click(menu.getByRole("menuitem", { name: messages.docker.remove }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "Remove volume spare?" }));
    assert.ok(dialog.getByText(/The data inside it is deleted/));
    assert.deepEqual(removed, []);
    await new Promise((resolve) => setTimeout(resolve, 450));
    fireEvent.click(dialog.getByRole("button", { name: messages.docker.remove }));
    await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "error", message }]));
    assert.deepEqual(removed, ["spare"]);
    assert.ok(screen.getByRole("alertdialog"));
  });

  const own = { name: "sv-app-12_default" };
  const qa = { name: "qa-net" };

  test("the choice is offered only on a move to another network while the app's own network exists", () => {
    assert.equal(ownNetworkName(12), "sv-app-12_default");
    assert.equal(offersKeepChoice({ applicationId: 12, current: null, next: "qa-net", networks: [own, qa] }), true);
    assert.equal(offersKeepChoice({ applicationId: 12, current: "qa-net", next: "qa-net2", networks: [own, qa] }), true, "kept earlier, still removable");
    assert.equal(offersKeepChoice({ applicationId: 12, current: null, next: null, networks: [own] }), false, "no move");
    assert.equal(offersKeepChoice({ applicationId: 12, current: "qa-net", next: null, networks: [own, qa] }), false, "back to its own network");
    assert.equal(offersKeepChoice({ applicationId: 12, current: "qa-net", next: "qa-net", networks: [own, qa] }), false, "same network");
    assert.equal(offersKeepChoice({ applicationId: 12, current: null, next: "qa-net", networks: [qa] }), false, "its own network is already gone");
  });

  test("the message says what happened, read from the networks after the save", () => {
    assert.equal(moveOutcome({ applicationId: 12, removeRequested: true, networksAfter: [qa] }), "removed");
    assert.equal(moveOutcome({ applicationId: 12, removeRequested: false, networksAfter: [own, qa] }), "kept");
    assert.equal(moveOutcome({ applicationId: 12, removeRequested: true, networksAfter: [own, qa] }), "inUse", "asked to remove, still there");
  });

  test("network move messages name both networks in every language", () => {
    for (const locale of locales) {
      const t = dictionaries[locale].docker.previousNetwork;
      for (const key of ["label", "hint", "removed", "kept", "inUse"]) assert.ok(t[key], `${locale}: docker.previousNetwork.${key}`);
      assert.match(t.label, /\{name\}/, locale);
      for (const key of ["removed", "kept", "inUse"]) assert.match(t[key], /\{network\}.*\{name\}|\{name\}.*\{network\}/s, `${locale}.${key}`);
    }
  });
});

describe("Registry sign-in", () => {
  test("every provider names where to get the token, in every locale", () => {
    for (const locale of locales) {
      const providers = dictionaries[locale].docker.registries.providers;

      for (const { id } of REGISTRY_PROVIDERS) {
        const copy = providers[id];
        assert.ok(copy, `${locale} is missing provider ${id}`);

        for (const key of [
          "label",
          "usernameHint",
          "tokenHint",
        ]) {
          assert.ok(
            typeof copy[key] === "string" && copy[key].trim().length > 0,
            `${locale}.${id}.${key} is empty`,
          );
        }
      }
    }
  });

  test("provider hints distinguish token types and account names", () => {
    const providers = messages.docker.registries.providers;

    // GitHub's fine-grained tokens don't support read:packages.
    assert.match(providers.ghcr.tokenHint, /read:packages/);
    assert.match(providers.ghcr.tokenHint, /classic/i);

    assert.match(providers.gitlab.usernameHint, /deploy token/i);

    assert.match(providers.dockerhub.usernameHint, /Docker ID/);
  });

  test("hosted providers pin their address; self-hosted ones do not", () => {
    assert.equal(registryProvider("dockerhub").address, "docker.io");
    assert.equal(registryProvider("dockerhub").addressFixed, true);
    assert.equal(registryProvider("ghcr").address, "ghcr.io");
    assert.equal(registryProvider("ghcr").addressFixed, true);

    // Self-managed GitLab instances can use a custom registry host.
    assert.equal(registryProvider("gitlab").addressFixed, false);
    assert.equal(registryProvider("other").addressFixed, false);
  });

  test("an unknown provider id falls back rather than crashing the form", () => {
    assert.equal(registryProvider("nope").id, "dockerhub");
    assert.equal(registryProvider(undefined).id, "dockerhub");
  });

  test("editing a saved row opens on the provider its address looks like", () => {
    assert.equal(providerForAddress("ghcr.io"), "ghcr");
    assert.equal(providerForAddress("https://ghcr.io/"), "ghcr");
    assert.equal(providerForAddress("docker.io"), "dockerhub");
    assert.equal(providerForAddress("index.docker.io"), "dockerhub");
    assert.equal(providerForAddress("registry.gitlab.com"), "gitlab");
    assert.equal(providerForAddress("registry.example.com:5000"), "other");
    assert.equal(providerForAddress(""), "other");
    assert.equal(providerForAddress(null), "other");
  });

  test("registries that issue short-lived tokens are recognised", () => {
    // ECR authorization tokens expire after 12 hours.
    assert.equal(
      issuesTemporaryTokens("123456789012.dkr.ecr.us-east-1.amazonaws.com"),
      true,
    );
    assert.equal(issuesTemporaryTokens("europe-west1-docker.pkg.dev"), true);
    assert.equal(issuesTemporaryTokens("gcr.io"), true);
    assert.equal(issuesTemporaryTokens("myorg.azurecr.io"), true);

    assert.equal(issuesTemporaryTokens("docker.io"), false);
    assert.equal(issuesTemporaryTokens("ghcr.io"), false);
    assert.equal(issuesTemporaryTokens("registry.gitlab.com"), false);
    assert.equal(issuesTemporaryTokens(""), false);
  });

  test("the warning says the panel will not refresh the token", () => {
    assert.match(
      messages.docker.registries.temporaryToken,
      /does not refresh|not refresh/i,
    );
  });

  test("the empty state says what to have ready and that public images need none", () => {
    const registries = messages.docker.registries;

    assert.match(registries.emptyBody, /access token/i);
    assert.match(registries.emptyBody, /not your account password/i);
    assert.match(registries.emptyBody, /public images/i);
  });

  test("the card says what to do after saving one", () => {
    assert.match(
      messages.docker.registries.hint,
      /Container settings|create form/i,
    );
  });
});

describe("Names, limits and cleanup", () => {
  const issues = (schema, value) => schema.safeParse(value).error?.issues.map((i) => i.message) ?? [];

  test("Docker name, memory, CPU and port errors are translated keys, never Zod's English", () => {
    const base = { container_port: 80, registry_id: "", memory_limit: "", cpu_limit: "", docker_network: "" };
    const got = [
      ...issues(dockerNameSchema, "x$(id)"),
      ...issues(dockerNameSchema, "../x"),
      ...issues(dockerNameSchema, ""),
      ...issues(dockerNameSchema, "a".repeat(129)),
      ...issues(containerSettingsFormSchema, { ...base, memory_limit: "abc" }),
      ...issues(containerSettingsFormSchema, { ...base, cpu_limit: "1.234" }),
      ...issues(containerSettingsFormSchema, { ...base, container_port: "x" }),
      ...issues(containerSettingsFormSchema, { ...base, container_port: 70000 }),
    ];
    assert.deepEqual([...new Set(got)].sort(), ["dockerCpu", "dockerMemory", "dockerName", "dockerNameLength", "portRange", "requiredField"]);
    for (const locale of locales) {
      for (const key of ["dockerCpu", "dockerMemory", "dockerName", "dockerNameLength", "portRange"]) {
        assert.ok(dictionaries[locale].validation[key], `${locale}: validation.${key}`);
      }
    }
    assert.deepEqual(issues(dockerNameSchema, "qa-net_1.2"), []);
    assert.deepEqual(issues(containerSettingsFormSchema, { ...base, memory_limit: "512m", cpu_limit: "0.5" }), []);
  });

  test("container limits: the create form's rule matches what the server takes", () => {
    for (const value of ["512m", "2g", "1024", "256M", ""]) assert.equal(breaksDockerLimit("memory_limit", value), false, value);
    for (const value of ["abc", "2gb", "-1", "1.5g"]) assert.equal(breaksDockerLimit("memory_limit", value), true, value);
    for (const value of ["1", "0.5", "2.25", ""]) assert.equal(breaksDockerLimit("cpu_limit", value), false, value);
    for (const value of ["1.234", "abc", "-1", "1,5"]) assert.equal(breaksDockerLimit("cpu_limit", value), true, value);
    assert.equal(breaksDockerLimit("name", "abc"), false, "only the two limit fields have a rule");
    assert.equal(dockerLimitRule("memory_limit").scope, "validation");
  });

  test("Disk Cleaner confirm: the keep line and the log note only for what they apply to", () => {
    const docker = { key: "docker_images", keeps_days: false, method: "command" };
    const journal = { key: "journal", keeps_days: true, method: "command" };
    const serviceLogs = { key: "service_logs", keeps_days: true, method: "truncate" };
    assert.deepEqual(confirmNotes([docker]), { keepApplies: false, truncates: false });
    assert.deepEqual(confirmNotes([journal]), { keepApplies: true, truncates: false });
    assert.deepEqual(confirmNotes([serviceLogs]), { keepApplies: true, truncates: true });
    assert.deepEqual(confirmNotes([docker, journal]), { keepApplies: true, truncates: false });
    assert.deepEqual(confirmNotes([]), { keepApplies: false, truncates: false });
    assert.deepEqual(keepApplicable([docker, journal]), [journal]);
    // A missing keeps_days flag defaults to keeping recent files.
    assert.deepEqual(confirmNotes([{ key: "old" }]), { keepApplies: true, truncates: false });
    for (const locale of locales) {
      const confirm = dictionaries[locale].diskCleaner.confirm;
      assert.ok(confirm.truncateNote, locale);
      assert.ok(!confirm.description.includes(confirm.truncateNote), locale);
    }
  });
});

describe("Command-line access", () => {
  const m = messages.applications.containerAccess;
  const v = messages.validation;
  const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const dockerApp = { id: 12, serving_profile: "docker" };
  const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleOnlyNotARealKey card@test";
  const owner = {
    username: "oc-app",
    ssh_access: false,
    container_login: false,
    has_password: false,
    ssh_keys: 0,
    other_apps: 0,
  };
  const commands = {
    shell: "ssh -t oc-app@203.0.113.10",
    exec_example: "ssh oc-app@203.0.113.10 'ls -la'",
    logs: "ssh oc-app@203.0.113.10 @logs --tail 100",
  };
  const off = {
    app: "openclaw",
    host: "203.0.113.10",
    ssh_port: 22,
    password_login: true,
    owner,
    commands: null,
    cli_examples: [],
    containers: [{ service: "openclaw", name: "sv-app-12-openclaw-1", main: true }],
    ssh_users: [],
  };
  const on = {
    ...off,
    owner: { ...owner, ssh_access: true, container_login: true, ssh_keys: 1 },
    commands,
  };
  const multi = {
    ...on,
    app: "ghost",
    containers: [
      { service: "ghost", name: "sv-app-12-ghost-1", main: true },
      { service: "db", name: "sv-app-12-db-1", main: false },
    ],
  };
  const examples = [
    { label: "List pending browsers", command: "ssh oc-app@203.0.113.10 'openclaw devices list'" },
    { label: "Approve a browser", command: "ssh oc-app@203.0.113.10 'openclaw devices approve <request-id>'" },
  ];

  beforeEach(() => {
    globalThis.__dockerApi = { access: async () => ({ data: off }) };
  });

  const admin = { canSeeSystemUsers: true, canManageSystemUsers: true, canOpenSecurity: true };
  function show(props = admin) {
    return renderPanel(ContainerAccessCard, { application: dockerApp, ...props });
  }
  const text = (id) => screen.getByTestId(id).textContent;
  // The hint button shares the field's accessible name.
  const keyField = () => screen.getByLabelText(m.turnOn.key, { selector: "textarea" });
  const passwordField = () => screen.getByLabelText(m.turnOn.password, { selector: "input" });
  const answer = (data) => async () => ({ data });
  // ConfirmDialog ignores clicks for 400 ms to guard against double-clicks.
  async function confirmTurnOff() {
    const dialog = await screen.findByRole("alertdialog");
    await new Promise((resolve) => setTimeout(resolve, 450));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: m.turnOffDialog.submit }));
    });
    return dialog;
  }
  async function openTurnOn() {
    fireEvent.click(await screen.findByRole("button", { name: m.turnOn.open }));
    return screen.findByRole("button", { name: m.turnOn.submit });
  }
  async function showMore() {
    fireEvent.click(await screen.findByRole("button", { name: m.commands.more }));
  }
  function recordPost(result = async () => ({ data: {} })) {
    const sent = [];
    globalThis.__dockerApi.enableAccess = async (id, payload) => {
      sent.push({ id, payload });
      return result();
    };
    return sent;
  }

  test("shell commands, default container and login requirements follow the owner settings", () => {
    assert.equal(shellCommandFor(on, on.containers[0]), "ssh -t oc-app@203.0.113.10");
    assert.equal(shellCommandFor(multi, multi.containers[1]), "ssh -t oc-app@203.0.113.10 @db");
    assert.equal(
      shellCommandFor({ ...multi, commands: { ...commands, shell: "ssh -t -p 2222 oc-app@203.0.113.10 @ghost" } }, multi.containers[1]),
      "ssh -t -p 2222 oc-app@203.0.113.10 @ghost/db",
      "an owner of several apps already picks one; the service goes after it",
    );
    assert.equal(shellCommandFor(off, off.containers[0]), "", "no line while it is off");
    assert.equal(defaultContainer(multi.containers).service, "ghost");
    assert.equal(defaultContainer([{ service: "a", name: "a-1", main: false }]).name, "a-1");

    assert.equal(turnOnNeeds(off), "keyOrPassword");
    assert.equal(turnOnNeeds({ ...off, owner: { ...owner, has_password: true } }), "nothing");
    assert.equal(turnOnNeeds({ ...off, owner: { ...owner, ssh_keys: 2 }, password_login: false }), "nothing");
    assert.equal(turnOnNeeds({ ...off, password_login: false }), "key");
    assert.equal(turnOnNeeds({ ...off, password_login: null }), "nothing", "an unread sshd setting is not refused here");

    // Disabling container login doesn't revoke host SSH access.
    assert.equal(hostSshStillOn(on), false, "on: the login lands in the container");
    assert.equal(hostSshStillOn(off), false, "no SSH access");
    assert.equal(hostSshStillOn({ ...off, owner: { ...owner, ssh_access: true, ssh_keys: 1 } }), true);
    assert.equal(hostSshStillOn({ ...off, owner: { ...owner, ssh_access: true } }), true, "password login on");
    assert.equal(hostSshStillOn({ ...off, password_login: null, owner: { ...owner, ssh_access: true } }), true, "unread sshd: not assumed off");
    assert.equal(hostSshStillOn({ ...off, password_login: false, owner: { ...owner, ssh_access: true } }), false, "no key and no password login: no way in");
    assert.equal(hostSshStillOn({ ...off, owner: { ...owner, ssh_access: false, ssh_keys: 1 } }, false), true, "not enforced: ssh_access stops nobody");
    assert.equal(hostSshStillOn({ ...off, owner: { ...owner, ssh_access: false, ssh_keys: 1 } }, true), false, "enforced: ssh_access off is off");
    assert.equal(hostSshStillOn({ ...off, owner: { ...owner, ssh_access: false, ssh_keys: 1 } }, null), false, "unknown: as before");

    assert.equal(showsContainerAccess(dockerApp), true);
    for (const profile of ["php", "node", null, undefined]) {
      assert.equal(showsContainerAccess({ serving_profile: profile }), false);
    }
  });

  test("non-Docker applications never request container login details", async () => {
    for (const profile of ["php", "node", null]) {
      const rendered = show({ ...admin, application: { id: 3, serving_profile: profile } });
      assert.equal(rendered.container.textContent, "");
      cleanup();
    }
    assert.equal(globalThis.__dockerApiCalls.access ?? 0, 0);
  });

  test("the login form opens in a dialog after the owner details load", async () => {
    let finish;
    globalThis.__dockerApi.access = () => new Promise((resolve) => { finish = resolve; });
    show();
    assert.ok(screen.getByLabelText(m.loading));
    finish({ data: off });
    await screen.findByRole("button", { name: m.turnOn.open });

    assert.equal(text("container-access-owner"), `${m.systemUser}oc-app`);
    assert.equal(text("container-access-state"), m.stateOff);
    assert.equal(screen.getByRole("link", { name: "oc-app" }).getAttribute("href"), "/system-users?search=oc-app");
    assert.ok(screen.getByText(fill(m.offBody, { username: "oc-app" })));
    assert.ok(!screen.queryByRole("textbox"), "no form on the dashboard itself");

    await openTurnOn();
    const dialog = screen.getByRole("dialog");
    assert.ok(dialog.textContent.includes(fill(m.turnOn.title, { username: "oc-app" })));
    assert.ok(keyField());
    assert.ok(passwordField());
    assert.ok(!screen.queryByTestId("container-access-shell"), "no command before it is on");
    assert.ok(!screen.queryByText(/sudo docker exec|your-user/));
    assert.ok(!screen.queryByRole("combobox"), "no user picker");
    assert.ok(!screen.queryByRole("checkbox"), "no confirm without other apps");
  });

  test("an owner with an SSH key can enable login without new credentials", async () => {
    globalThis.__dockerApi.access = answer({ ...off, owner: { ...owner, ssh_keys: 1 } });
    const sent = recordPost(async () => ({ data: on }));
    show();
    const button = await openTurnOn();
    assert.ok(!screen.queryByLabelText(m.turnOn.key, { selector: "textarea" }), "nothing to ask for");
    fireEvent.click(button);
    await screen.findByTestId("container-access-shell");
    await waitFor(() => assert.ok(!screen.queryByRole("dialog"), "the dialog closes once it is on"));
    assert.equal(text("container-access-state"), m.stateOn);
    assert.deepEqual(sent, [{ id: 12, payload: {} }]);
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: fill(m.turnOn.done, { username: "oc-app" }) }]);
    assert.equal(globalThis.__dockerApiCalls.access, 1, "the POST answer switched the card, no re-read");
  });

  test("owners without credentials must provide a key or password", async () => {
    const sent = recordPost();
    // The POST response lacks the fields the card needs.
    let reads = 0;
    globalThis.__dockerApi.access = async () => ({ data: reads++ === 0 ? off : on });
    show();
    const button = await openTurnOn();
    fireEvent.click(button);
    await screen.findByText(v.sshKeyOrPassword);
    assert.equal(sent.length, 0);

    fireEvent.change(keyField(), { target: { value: `  ${KEY}\n` } });
    fireEvent.click(button);
    await screen.findByTestId("container-access-shell");
    assert.deepEqual(sent, [{ id: 12, payload: { ssh_key: KEY } }], "trimmed, no password, no confirm");
    assert.equal(reads, 2);
  });

  test("password login accepts a password that meets the system user rules", async () => {
    const sent = recordPost(async () => ({ data: on }));
    show();
    await openTurnOn();
    fireEvent.change(passwordField(), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: m.turnOn.submit }));
    await screen.findByText(v.min10);
    assert.equal(sent.length, 0);

    fireEvent.change(passwordField(), { target: { value: "Container-Login-42" } });
    fireEvent.click(screen.getByRole("button", { name: m.turnOn.submit }));
    await screen.findByTestId("container-access-shell");
    assert.deepEqual(sent, [{ id: 12, payload: { password: "Container-Login-42" } }]);
  });

  test("disabling password login requires a key and links to security settings", async () => {
    globalThis.__dockerApi.access = answer({ ...off, password_login: false });
    const sent = recordPost();
    show();
    await openTurnOn();
    assert.ok(!screen.queryByLabelText(m.turnOn.password, { selector: "input" }));
    assert.equal(screen.getByRole("link", { name: "Access & security" }).getAttribute("href"), "/settings/security");
    fireEvent.click(screen.getByRole("button", { name: m.turnOn.submit }));
    await screen.findByText(v.sshKeyRequired);
    assert.equal(sent.length, 0);
  });

  test("users without settings access see the security notice without a link", async () => {
    globalThis.__dockerApi.access = answer({ ...off, password_login: false });
    show({ ...admin, canOpenSecurity: false });
    await openTurnOn();
    assert.ok(!screen.queryByRole("link", { name: "Access & security" }));
    assert.ok(screen.getByText(/Access & security/));
  });

  test("owners of multiple apps must confirm the login restriction", async () => {
    globalThis.__dockerApi.access = answer({ ...off, owner: { ...owner, ssh_keys: 1, other_apps: 2 } });
    const sent = recordPost(async () => ({ data: on }));
    show();
    await openTurnOn();
    assert.ok(screen.getByText(/oc-app also owns 2 other apps\. Its SSH login will open this container only/));
    fireEvent.click(screen.getByRole("button", { name: m.turnOn.submit }));
    await screen.findByText(v.confirmContainerOnly);
    assert.equal(sent.length, 0);

    fireEvent.click(screen.getByRole("checkbox", { name: fill(m.turnOn.confirm, { username: "oc-app" }) }));
    fireEvent.click(screen.getByRole("button", { name: m.turnOn.submit }));
    await screen.findByTestId("container-access-shell");
    assert.deepEqual(sent, [{ id: 12, payload: { confirm_container_only: true } }]);
  });

  test("the restriction warning uses the singular for one other app", async () => {
    globalThis.__dockerApi.access = answer({ ...off, owner: { ...owner, ssh_keys: 1, other_apps: 1 } });
    show();
    await openTurnOn();
    await screen.findByText(/oc-app also owns 1 other app\./);
  });

  test("viewers without system user access see a read-only login notice", async () => {
    show({ canSeeSystemUsers: false, canManageSystemUsers: false });
    await screen.findByTestId("container-access-read-only");
    assert.equal(text("container-access-read-only"), fill(m.readOnly, { username: "oc-app" }));
    assert.ok(!screen.queryByRole("button", { name: m.turnOn.open }));
    assert.ok(!screen.queryByRole("link", { name: "oc-app" }), "no System Users link without view");
    assert.ok(screen.getByText("oc-app").tagName === "STRONG");
  });

  test("login errors distinguish invalid keys, server restrictions and outages", async () => {
    const sent = recordPost(async () => {
      const error = new Error("422");
      error.response = { status: 422, data: { message: "invalid", errors: { ssh_key: ["That key is already used."] } } };
      error.config = { data: JSON.stringify({ ssh_key: KEY }) };
      throw error;
    });
    show();
    await openTurnOn();
    fireEvent.change(keyField(), { target: { value: KEY } });
    fireEvent.click(screen.getByRole("button", { name: m.turnOn.submit }));
    await screen.findByText("That key is already used.");
    assert.equal(sent.length, 1);

    globalThis.__dockerApi.enableAccess = async () => {
      const error = new Error("422");
      error.response = { status: 422, data: { message: "x", errors: { container_login: ["sshd on this server cannot apply it."] } } };
      error.config = { data: JSON.stringify({ ssh_key: KEY }) };
      throw error;
    };
    fireEvent.click(screen.getByRole("button", { name: m.turnOn.submit }));
    assert.equal((await screen.findByRole("alert")).textContent, "sshd on this server cannot apply it.");

    globalThis.__dockerApi.enableAccess = async () => { throw { response: { status: 500, data: {} } }; };
    fireEvent.click(screen.getByRole("button", { name: m.turnOn.submit }));
    await waitFor(() => assert.deepEqual(globalThis.__toasts.at(-1), { kind: "error", message: m.turnOn.failed }));
    assert.ok(screen.getByRole("button", { name: m.turnOn.submit }), "still off, still offered");
  });

  test("login shows the supplied shell command and expands to show execution and log commands", async () => {
    globalThis.__dockerApi.access = answer({ ...on, commands: { ...commands, shell: "ssh -t -p 2222 oc-app@203.0.113.10" } });
    show();
    await screen.findByTestId("container-access-shell");
    assert.equal(text("container-access-shell"), "ssh -t -p 2222 oc-app@203.0.113.10");
    assert.ok(!screen.queryByTestId("container-access-exec"), "folded until asked for");
    await showMore();
    assert.equal(text("container-access-exec"), commands.exec_example);
    assert.equal(text("container-access-logs"), commands.logs);
    for (const label of [m.commands.shell, m.commands.exec, m.commands.logs]) assert.ok(screen.getByText(label));
    assert.ok(!screen.queryByRole("combobox"), "one container, no select");
    assert.ok(!screen.queryByText(m.commands.appCommands), "no app commands without examples");
    assert.ok(screen.getByText(/No sudo needed\. Without an SSH key it asks for oc-app's password once\./));
    assert.equal(
      screen.getByRole("link", { name: "For normal server SSH, create a separate system user." }).getAttribute("href"),
      "/system-users",
    );
    assert.ok(!screen.queryByRole("button", { name: m.turnOn.open }));
  });

  test("choosing a different container changes only the shell command", async () => {
    globalThis.__dockerApi.access = answer(multi);
    show();
    await screen.findByTestId("container-access-shell");
    assert.equal(text("container-access-shell"), "ssh -t oc-app@203.0.113.10");
    fireEvent.click(screen.getByRole("combobox", { name: m.commands.container }));
    assert.deepEqual(screen.getAllByRole("option").map((o) => o.textContent), ["ghost", "db"]);
    fireEvent.click(screen.getByRole("option", { name: "db" }));
    await waitFor(() => assert.equal(text("container-access-shell"), "ssh -t oc-app@203.0.113.10 @db"));
    await showMore();
    assert.equal(text("container-access-exec"), commands.exec_example, "only the shell line follows the select");
  });

  test("application command examples include the full command", async () => {
    globalThis.__dockerApi.access = answer({ ...on, cli_examples: examples });
    show();
    await screen.findByText(m.commands.appCommands);
    assert.ok(screen.getByText("Approve a browser"));
    assert.deepEqual(
      screen.getAllByTestId("container-access-example").map((node) => node.textContent),
      examples.map((example) => example.command),
    );
  });

  test("copying a command preserves the full line and reports success", async () => {
    const copies = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value) => copies.push(value) } });
    globalThis.__dockerApi.access = answer({ ...on, cli_examples: examples });
    show();
    await screen.findByTestId("container-access-shell");
    fireEvent.click(screen.getByRole("button", { name: `Copy: ${m.commands.shell}` }));
    fireEvent.click(screen.getByRole("button", { name: "Copy: Approve a browser" }));
    await waitFor(() => assert.deepEqual(copies, [commands.shell, examples[1].command]));
    assert.deepEqual(globalThis.__toasts, [
      { kind: "success", message: m.copied },
      { kind: "success", message: m.copied },
    ]);
  });

  test("turning off container login asks before leaving host SSH enabled", async () => {
    let reads = 0;
    const hostOnly = { ...off, owner: { ...owner, ssh_access: true, ssh_keys: 1 } };
    globalThis.__dockerApi.access = async () => ({ data: reads++ === 0 ? on : hostOnly });
    globalThis.__dockerApi.findUser = async () => ({ user: { id: 7, username: "oc-app" }, enforced: true });
    globalThis.__dockerApi.disableAccess = async () => ({ data: { message: "ok" } });
    show();
    assert.ok(!screen.queryByTestId("container-access-host-ssh"));
    fireEvent.click(await screen.findByRole("button", { name: m.commands.turnOff }));
    const dialog = await screen.findByRole("alertdialog");
    assert.ok(dialog.textContent.includes(fill(m.turnOffDialog.title, { username: "oc-app" })));
    assert.ok(dialog.textContent.includes(fill(m.turnOffDialog.alsoSshHint, { username: "oc-app" })), "says it applies to the whole server");
    const box = within(dialog).getByRole("checkbox", { name: fill(m.turnOffDialog.alsoSsh, { username: "oc-app" }) });
    assert.equal(box.getAttribute("aria-checked"), "false", "host SSH is kept by default");
    assert.equal(globalThis.__dockerApiCalls.disableAccess ?? 0, 0, "nothing is sent before the confirm");
    await confirmTurnOff();
    await screen.findByRole("button", { name: m.turnOn.open });
    assert.equal(globalThis.__dockerApiCalls.disableAccess, 1);
    assert.equal(globalThis.__dockerApiCalls.setSsh ?? 0, 0, "server SSH untouched");
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: fill(m.commands.turnedOffHostSsh, { username: "oc-app" }) }]);
    assert.equal(text("container-access-state"), m.stateOff);
    const note = screen.getByTestId("container-access-host-ssh");
    assert.equal(note.textContent, fill(m.hostSshOn, { username: "oc-app" }).replace(/<\/?link>/g, ""));
    assert.equal(note.querySelector("a").getAttribute("href"), "/system-users?search=oc-app");
  });

  test("disabling both logins turns off container access before host SSH", async () => {
    let reads = 0;
    const allOff = { ...off, owner: { ...owner, ssh_access: false, ssh_keys: 1 } };
    globalThis.__dockerApi.access = async () => ({ data: reads++ === 0 ? on : allOff });
    globalThis.__dockerApi.findUser = async () => ({ user: { id: 7, username: "oc-app" }, enforced: true });
    const order = [];
    globalThis.__dockerApi.disableAccess = async () => { order.push("container"); return { data: { message: "ok" } }; };
    globalThis.__dockerApi.setSsh = async (id, value) => { order.push(`ssh:${id}:${value}`); return { data: {} }; };
    show();
    fireEvent.click(await screen.findByRole("button", { name: m.commands.turnOff }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("checkbox"));
    await confirmTurnOff();
    await screen.findByRole("button", { name: m.turnOn.open });
    assert.deepEqual(order, ["container", "ssh:7:false"], "container login first, then the user's SSH");
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: fill(m.commands.turnedOffBoth, { username: "oc-app" }) }]);
    assert.ok(!screen.queryByTestId("container-access-host-ssh"), "no host-SSH note once it is off");
  });

  test("a host SSH failure leaves container login off and reports the partial change", async () => {
    let reads = 0;
    const hostOnly = { ...off, owner: { ...owner, ssh_access: true, ssh_keys: 1 } };
    globalThis.__dockerApi.access = async () => ({ data: reads++ === 0 ? on : hostOnly });
    globalThis.__dockerApi.findUser = async () => ({ user: { id: 7, username: "oc-app" }, enforced: true });
    globalThis.__dockerApi.disableAccess = async () => ({ data: { message: "ok" } });
    globalThis.__dockerApi.setSsh = async () => { throw { response: { status: 500, data: {} } }; };
    show();
    fireEvent.click(await screen.findByRole("button", { name: m.commands.turnOff }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("checkbox"));
    await confirmTurnOff();
    await screen.findByRole("button", { name: m.turnOn.open });
    assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: fill(m.commands.sshOffFailed, { username: "oc-app" }) }]);
    assert.ok(screen.getByTestId("container-access-host-ssh"), "the card still says server SSH works");
  });

  test("unenforced SSH rules hide the host switch and explain why", async () => {
    let reads = 0;
    // The ssh_access flag alone doesn't guarantee enforcement.
    const unenforced = { ...off, owner: { ...owner, ssh_access: false, ssh_keys: 1 } };
    globalThis.__dockerApi.access = async () => ({ data: reads++ === 0 ? { ...on, owner: { ...on.owner, ssh_access: false } } : unenforced });
    let lookedUp;
    const lookup = new Promise((resolve) => (lookedUp = resolve));
    globalThis.__dockerApi.findUser = async () => {
      lookedUp();
      return { user: { id: 7, username: "oc-app" }, enforced: false };
    };
    globalThis.__dockerApi.disableAccess = async () => ({ data: { message: "ok" } });
    show();
    const turnOff = await screen.findByRole("button", { name: m.commands.turnOff });
    // Wait for the lookup to determine whether SSH restrictions apply.
    await act(() => lookup);
    fireEvent.click(turnOff);
    const dialog = await screen.findByRole("alertdialog");
    assert.ok(!within(dialog).queryByRole("checkbox"), "nothing to tick: it would not stop SSH");
    assert.ok(dialog.textContent.includes(fill(m.turnOffDialog.notEnforced, { username: "oc-app" }).replace(/<\/?link>/g, "")));
    assert.equal(within(dialog).getByRole("link").getAttribute("href"), "/settings/security");
    await confirmTurnOff();
    await screen.findByRole("button", { name: m.turnOn.open });
    assert.equal(globalThis.__dockerApiCalls.setSsh ?? 0, 0);
    const note = screen.getByTestId("container-access-host-ssh");
    assert.equal(note.textContent, fill(m.hostSshNotEnforced, { username: "oc-app" }).replace(/<\/?link>/g, ""));
  });

  test("owners without host SSH can disable container login without a second prompt", async () => {
    let reads = 0;
    const noSsh = { ...on, owner: { ...on.owner, ssh_access: false } };
    globalThis.__dockerApi.access = async () => ({ data: reads++ === 0 ? noSsh : { ...off, owner: { ...owner, ssh_keys: 1 } } });
    globalThis.__dockerApi.findUser = async () => ({ user: { id: 7, username: "oc-app" }, enforced: true });
    globalThis.__dockerApi.disableAccess = async () => ({ data: { message: "ok" } });
    show();
    fireEvent.click(await screen.findByRole("button", { name: m.commands.turnOff }));
    await screen.findByRole("button", { name: m.turnOn.open });
    assert.ok(!screen.queryByRole("alertdialog"), "one click, no question");
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: fill(m.commands.turnedOff, { username: "oc-app" }) }]);
    assert.ok(!screen.queryByTestId("container-access-host-ssh"));
  });

  test("a failed turn-off shows the error in the dialog and keeps the commands", async () => {
    globalThis.__dockerApi.access = answer(on);
    globalThis.__dockerApi.disableAccess = async () => { throw { response: { status: 500, data: {} } }; };
    show();
    fireEvent.click(await screen.findByRole("button", { name: m.commands.turnOff }));
    const dialog = await confirmTurnOff();
    await waitFor(() => assert.equal(within(dialog).getByRole("alert").textContent, m.commands.turnOffFailed));
    assert.deepEqual(globalThis.__toasts, []);
    assert.ok(screen.getByTestId("container-access-shell"));
  });

  test("viewers can read commands but cannot turn off login", async () => {
    globalThis.__dockerApi.access = answer(on);
    show({ canSeeSystemUsers: true, canManageSystemUsers: false });
    await screen.findByTestId("container-access-shell");
    assert.ok(!screen.queryByRole("button", { name: m.commands.turnOff }));
  });

  for (const [label, reply] of [
    ["a refused request", async () => { throw { response: { status: 403 } }; }],
    ["a server error", async () => { throw { response: { status: 500 } }; }],
    ["a response that breaks the contract", async () => ({ data: { host: "203.0.113.10", containers: [] } })],
    ["container login on with no commands", async () => ({ data: { ...on, commands: null } })],
  ]) {
    test(`hides quietly with a console warning on ${label}`, async (t) => {
      const warn = t.mock.method(console, "warn", () => {});
      globalThis.__dockerApi.access = reply;
      const rendered = show();
      await waitFor(() => assert.equal(rendered.container.textContent, ""));
      assert.equal(warn.mock.callCount(), 1);
    });
  }

  test("SSH card names container login and says when host SSH still works, in every locale", () => {
    for (const locale of locales) {
      const access = dictionaries[locale].applications.containerAccess;
      assert.notEqual(access.stateOn, access.stateOff, locale);
      assert.match(access.hostSshOn, /\{username\}/, locale);
      assert.match(access.hostSshOn, /<link>[^<]+<\/link>/, locale);
      assert.match(access.hostSshOn, /SSH/, locale);
      assert.match(access.commands.turnedOffHostSsh, /\{username\}/, locale);
    }
    assert.equal(messages.applications.containerAccess.stateOff, "Container login off");
  });
});

describe("Resource labels and safety warnings", () => {
  function checkKeys(getMessages) {
    const expected = Object.keys(getMessages(messages)).sort();
    for (const locale of locales) {
      assert.deepEqual(Object.keys(getMessages(dictionaries[locale]) ?? {}).sort(), expected, locale);
    }
  }

  test("network and volume screens have complete labels in every locale", () => {
    const labels = [
      "title", "remove", "failed", "loadFailed", "unavailable.title", "unavailable.body",
      "columns.name", "columns.size", "columns.usedBy", "columns.attached",
      "networks.title", "networks.builtInLine", "networks.createAction", "networks.removeTitle",
      "networks.removeBody", "networks.removeBusy", "networks.hint",
      "volumes.title", "volumes.inUseUnnamed", "volumes.createAction", "volumes.removeTitle",
      "volumes.removeBody", "volumes.removeBusy", "volumes.hint",
    ];
    for (const locale of locales) {
      for (const path of labels) {
        const value = path.split(".").reduce((node, key) => node?.[key], dictionaries[locale].docker);
        assert.ok(typeof value === "string" && value.length > 0, `${locale}: docker.${path}`);
      }
    }
  });

  test("busy volume warnings describe the risk of losing data", () => {
    for (const locale of locales) assert.ok(dictionaries[locale].docker.volumes.removeBusy.length > 40, locale);
  });

  test("every locale explains why an application can prevent removal", () => {
    for (const locale of locales) {
      for (const resource of ["networks", "volumes"]) {
        assert.ok(dictionaries[locale].docker[resource].removeUsedBySites, `${locale}: ${resource}`);
      }
    }
  });

  test("every locale warns about restarts when saving container settings", () => {
    for (const locale of locales) assert.ok(dictionaries[locale].applications.container.restartNote, locale);
  });

  test("container settings have the same labels across locales", () => {
    checkKeys((m) => m.applications.container);
  });

  test("volumes have a translated fallback when container names are unavailable", () => {
    for (const locale of locales) assert.ok(dictionaries[locale].docker.volumes.inUseUnnamed, locale);
  });

  test("mounted volume labels are complete across locales", () => {
    assert.ok(Object.keys(messages.applications.container.volumes).length > 10);
    checkKeys((m) => m.applications.container.volumes);
  });

  test("every locale warns that attaching an application recreates its container", () => {
    for (const locale of locales) assert.ok(dictionaries[locale].docker.attach.restartWarning, locale);
  });

  test("the attach dialog has the same labels across locales", () => {
    checkKeys((m) => m.docker.attach);
  });

  test("generated credentials have the same labels across locales", () => {
    checkKeys((m) => m.applications.container.credentials);
  });

  test("the action to copy a volume path is translated", () => {
    for (const locale of locales) assert.ok(dictionaries[locale].docker.volumes.copyPath, locale);
  });

  test("application deletion explains both choices for Docker resources", () => {
    for (const locale of locales) {
      const d = dictionaries[locale].applications.delete;
      for (const key of ["removeDocker", "removeDockerOn", "removeDockerOff"]) assert.ok(d[key], `${locale}: ${key}`);
    }
  });

  test("image removal explains that shared images are kept", () => {
    for (const locale of locales) {
      const d = dictionaries[locale].applications.delete;
      assert.ok(d.removeDockerImages && d.removeDockerImagesHint, locale);
    }
    const en = messages.applications.delete;
    assert.equal(en.removeDockerImages, "Also remove its Docker images");
    assert.equal(en.removeDockerImagesHint, "Only images no other app uses are removed. They are downloaded again if needed.");
  });

  test("blank memory uses a default while blank CPU has no limit", () => {
    const en = messages.applications.container;
    assert.match(en.memoryLimitHint, /server default/);
    assert.match(en.cpuLimitHint, /no limit/);
    assert.doesNotMatch(en.cpuLimitHint, /default/);
    assert.equal(en.cpuLimitPlaceholder, "No limit");
  });

  test("the memory hint distinguishes bytes from megabytes", () => {
    assert.match(messages.applications.container.memoryLimitHint, /bytes, not megabytes/);
  });

  test("limit warnings distinguish termination from slowdowns", () => {
    const body = messages.applications.container.limitsBody;
    assert.match(body, /killed/);
    assert.match(body, /slow/);
    assert.match(body, /not reservations/);
  });

  test("translated limit hints preserve the CPU and memory placeholders", () => {
    for (const locale of locales) {
      const container = dictionaries[locale].applications.container;
      assert.match(container.cpuLimitHint, /\{cores\}/, locale);
      assert.match(container.memoryLimitHint, /\{default\}/, locale);
    }
  });

  test("failed first-run credentials warn against dismissing the card", () => {
    assert.match(messages.applications.container.firstRun.failed, /Don't dismiss this/);
  });

  test("first-run credentials have the same labels across locales", () => {
    checkKeys((m) => m.applications.container.firstRun);
  });

  test("volume size translations preserve the size placeholder", () => {
    checkKeys((m) => m.applications.size);
    for (const locale of locales) assert.match(dictionaries[locale].applications.size.inVolumes, /\{size\}/, locale);
  });
});
