import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";
import { dictionaries, locales, messages, stubs } from "./support/docker-fixtures.mjs";
import { groupForType, groupsWithTypes } from "../lib/applications/type-categories.js";
import { siteTypeSchema } from "../lib/schemas/application.js";
import { imageTagsResponseSchema } from "../lib/schemas/docker.js";
import { beforeDeployWarnings } from "../lib/docker/inspect-warnings.js";
import {
  DOCKER_LIMITS,
  dockerCreateFields,
  dockerEnvProblem,
  dockerServerErrors,
  dockerVolumeProblem,
  envRowProblem,
  setDockerSource,
} from "../lib/docker/create-request.js";
import {
  dockerCreateExtras,
  joinImageRef,
  looksLikeImageRef,
  splitImageRef,
  volumeNameFor,
} from "../lib/docker/image-ref.js";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const harness = await loadComponent("tests/support/docker-modes-harness.jsx", {
  ...stubs,
  "@/lib/api/applications": "tests/support/applications-api-stub.js",
  "@/lib/api/docker": "tests/support/docker-api-stub.js",
});
const { DockerPickerHarness } = await loadComponent("tests/support/docker-picker-harness.jsx", {
  "@/lib/api/docker": "tests/support/docker-api-stub.js",
});
const { SiteTypePickerHarness } = await loadComponent("tests/support/site-type-picker-harness.jsx", stubs);

afterEach(cleanup);

describe("Image references and defaults", () => {
  test("a colon before the last slash is a registry port, not a tag", () => {
    assert.deepEqual(splitImageRef("memos"), { repository: "memos", tag: "", digest: "" });
    assert.deepEqual(splitImageRef("nginx:1.27-alpine"), { repository: "nginx", tag: "1.27-alpine", digest: "" });
    assert.deepEqual(splitImageRef("ghcr.io/org/app:1.2"), { repository: "ghcr.io/org/app", tag: "1.2", digest: "" });
    assert.deepEqual(splitImageRef("localhost:5000/app"), { repository: "localhost:5000/app", tag: "", digest: "" });
    assert.deepEqual(splitImageRef("localhost:5000/app:2"), { repository: "localhost:5000/app", tag: "2", digest: "" });
    assert.equal(splitImageRef("app@sha256:abc").digest, "sha256:abc");
    assert.equal(joinImageRef("usememos/memos", "0.31.0"), "usememos/memos:0.31.0");
  });

  test("a reference with shell characters or spaces is refused, like the API's rule", () => {
    assert.equal(looksLikeImageRef("ghcr.io/org/app:1.2"), true);
    assert.equal(looksLikeImageRef("nginx; rm -rf /"), false);
    assert.equal(looksLikeImageRef("my image"), false);
    assert.equal(looksLikeImageRef("-flag"), false);
  });

  test("volume names are per application and never collide with each other", () => {
    assert.equal(volumeNameFor("My Memos", "/var/opt/memos"), "my-memos-memos");
    assert.equal(volumeNameFor("jelly", "/config", ["jelly-config"]), "jelly-config-2");
    assert.equal(volumeNameFor("", "/"), "app-data");
  });

  test("only ticked folders become mounts; blank env rows are dropped", () => {
    const { mounts, env } = dockerCreateExtras({
      applicationName: "jelly",
      volumes: [
        { path: "/config", checked: true },
        { path: "/cache", checked: false },
        { path: "/media/config", checked: true },
      ],
      env: [{ key: "TZ", value: "UTC" }, { key: " ", value: "x" }],
    });
    assert.deepEqual(mounts, [
      { volume: "jelly-config", path: "/config" },
      { volume: "jelly-config-2", path: "/media/config" },
    ]);
    assert.deepEqual(env, [{ key: "TZ", value: "UTC" }]);
  });

  test("all locales include the image picker labels", () => {
    const keys = Object.keys(messages.applications.dockerImage);
    assert.ok(keys.length > 40);
    for (const locale of locales) {
      const strings = dictionaries[locale].applications.dockerImage;
      for (const key of keys) assert.ok(strings?.[key], `${locale}: applications.dockerImage.${key}`);
    }
  });

  test("Before you deploy drops what the Port field and env rows already say", () => {
    const unknownPort = { port_confidence: "none", exposed_ports: [], env: [], warnings: ["large", "no port"] };
    assert.deepEqual(beforeDeployWarnings(unknownPort), ["large"]);
    const severalPorts = { port_confidence: "declared", exposed_ports: [80, 443], env: [], warnings: ["several ports"] };
    assert.deepEqual(beforeDeployWarnings(severalPorts), []);
    const requiredEnv = { port_confidence: "declared", exposed_ports: [80], env: [{ key: "DB_PASS", required: true }], warnings: ["needs DB_PASS", "no arm64 build"] };
    assert.deepEqual(beforeDeployWarnings(requiredEnv), ["no arm64 build"]);
    assert.deepEqual(beforeDeployWarnings(null), []);
  });
});

describe("Create request", () => {
  const row = (key, value = "", extra = {}) => ({ id: `r-${key}`, key, value, original: "", required: false, fromImage: false, ...extra });

  test("a required environment variable must have a nonblank value", () => {
    const required = row("DATABASE_URL", "", { required: true, fromImage: true });
    assert.equal(dockerEnvProblem([required], ["DATABASE_URL"]), true);
    assert.equal(dockerEnvProblem([{ ...required, value: "   " }], ["DATABASE_URL"]), true);
    assert.equal(dockerEnvProblem([{ ...required, value: "postgres://db" }], ["DATABASE_URL"]), false);
  });

  test("removing a required variable does not bypass validation", () => {
    assert.equal(dockerEnvProblem([row("TZ", "UTC")], ["DATABASE_URL"]), true);
    assert.equal(dockerEnvProblem([row("DATABASE_URL", "x"), row("TZ", "UTC")], ["DATABASE_URL"]), false);
    assert.equal(dockerEnvProblem([], []), false);
  });

  test("invalid names, orphan values and oversized variables block creation", () => {
    assert.equal(envRowProblem(row("MY-VAR", "x")), "badKey");
    assert.equal(envRowProblem(row("", "orphan")), "badKey");
    assert.equal(envRowProblem(row("A".repeat(DOCKER_LIMITS.envKey + 1), "x")), "badKey");
    assert.equal(envRowProblem(row("BIG", "x".repeat(DOCKER_LIMITS.envValue + 1))), "valueTooLong");
    assert.equal(envRowProblem(row("", "")), null);
    const many = Array.from({ length: DOCKER_LIMITS.envRows + 1 }, (_, i) => row(`K${i}`, "v"));
    assert.equal(dockerEnvProblem(many), true);
    assert.equal(dockerEnvProblem(many.slice(1)), false);
  });

  test("only selected folders count toward the volume limit", () => {
    const folders = (n) => Array.from({ length: n }, (_, i) => ({ path: `/d${i}`, checked: true }));
    assert.equal(dockerVolumeProblem(folders(DOCKER_LIMITS.volumes)), false);
    assert.equal(dockerVolumeProblem(folders(DOCKER_LIMITS.volumes + 1)), true);
    assert.equal(dockerVolumeProblem([...folders(DOCKER_LIMITS.volumes), { path: "/x", checked: false }]), false);
  });

  // Omitting the volume keys lets the API use the image's default volumes.
  test("deselecting all folders sends an empty mount list", () => {
    const { fields } = dockerCreateFields({
      applicationName: "jelly",
      volumes: [
        { path: "/config", checked: false },
        { path: "/cache", checked: false },
      ],
    });
    assert.deepEqual(fields.volume_mounts, []);
    assert.equal("volume_new" in fields, false);
  });

  test("single and multiple mounts use their respective request formats", () => {
    const one = dockerCreateFields({ applicationName: "jelly", volumes: [{ path: "/config", checked: true }, { path: "/cache", checked: false }] });
    assert.deepEqual(one.fields, { volume_new: "jelly-config", volume_path: "/config" });
    const two = dockerCreateFields({ applicationName: "jelly", volumes: [{ path: "/config", checked: true }, { path: "/cache", checked: true }] });
    assert.deepEqual(two.fields.volume_mounts, [
      { volume: "jelly-config", path: "/config" },
      { volume: "jelly-cache", path: "/cache" },
    ]);
  });

  test("creation sends required variables and overrides but omits unchanged defaults", () => {
    const envRows = [
      row("APP_SECRET", "x", { fromImage: true, original: "x" }),
      row("DATABASE_URL", "postgres://db", { fromImage: true, required: true }),
      row("TZ", "UTC"),
      row("", ""),
    ];
    const { fields, sentEnvIds } = dockerCreateFields({ applicationName: "umami", envRows });
    assert.deepEqual(fields.env, [
      { key: "DATABASE_URL", value: "postgres://db" },
      { key: "TZ", value: "UTC" },
    ]);
    assert.deepEqual(sentEnvIds, ["r-DATABASE_URL", "r-TZ"]);
  });

  test("a 422 on a sent setting or folder is placed on the row it came from", () => {
    const envRows = [row("APP_SECRET", "x", { fromImage: true, original: "x" }), row("DATABASE_URL", "bad"), row("TZ", "UTC")];
    const volumes = [{ path: "/config", checked: false }, { path: "/cache", checked: true }, { path: "/data", checked: true }];
    const sent = dockerCreateFields({ applicationName: "a", envRows, volumes });
    const { set, rest } = dockerServerErrors(
      {
        "env.0.value": ["Not a URL"],
        "env.1.key": ["Taken"],
        env: ["DATABASE_URL is required"],
        "volume_mounts.1.path": ["Reserved path"],
        volume_mounts: ["Too many"],
        name: ["Taken"],
      },
      { ...sent, envRows, volumes },
    );
    assert.deepEqual(set, [
      ["docker_env.1.value", "Not a URL"],
      ["docker_env.2.key", "Taken"],
      ["docker_env_list", "DATABASE_URL is required"],
      ["docker_volumes.2", "Reserved path"],
      ["docker_volumes_list", "Too many"],
    ]);
    assert.deepEqual(rest, { name: ["Taken"] });
  });

  test("the single-folder pair's errors land on that folder", () => {
    const volumes = [{ path: "/config", checked: false }, { path: "/cache", checked: true }];
    const sent = dockerCreateFields({ applicationName: "a", volumes });
    const { set } = dockerServerErrors({ volume_path: ["Reserved path"] }, { ...sent, volumes });
    assert.deepEqual(set, [["docker_volumes.1", "Reserved path"]]);
  });
});

describe("Recipe categories", () => {
  const recipe = (name, title, category, popular = false) => ({
    name,
    title,
    category,
    popular,
    available: true,
    tagline: `${title} tagline`,
  });

  const CATALOG = [
    recipe("wordpress-docker", "WordPress", "cms", true),
    recipe("gitea", "Gitea", "development"),
    recipe("n8n", "n8n", "automation", true),
    recipe("langflow", "Langflow", "ai"),
  ];

  function chipNames() {
    return [...document.querySelectorAll("button[aria-pressed]")].map((el) => el.textContent);
  }

  test("ai and development categories map to their own buckets", () => {
    assert.equal(groupForType({ category: "ai" }), "ai");
    assert.equal(groupForType({ category: "AI" }), "ai");
    assert.equal(groupForType({ category: "development" }), "development");
    assert.equal(groupForType({ category: "developer" }), "development");
  });

  test("the AI bucket comes first among the category buckets", () => {
    const groups = groupsWithTypes(CATALOG);
    assert.equal(groups[0].key, "ai");
    assert.deepEqual(groups.map((g) => g.key), ["ai", "cms", "development", "tools"]);
  });

  test("the AI chip renders right after Popular and filters to AI recipes", () => {
    render(createElement(SiteTypePickerHarness, { messages, types: CATALOG }));
    assert.deepEqual(chipNames(), ["Popular", "AI", "CMS", "Development", "Tools", "All"]);

    fireEvent.click(screen.getByRole("button", { name: "AI" }));
    assert.equal(screen.getByRole("button", { name: "AI" }).getAttribute("aria-pressed"), "true");
    assert.ok(screen.getByText("Langflow"));
    assert.ok(!screen.queryByText("WordPress"));
    assert.ok(!screen.queryByText("Gitea"));
  });

  test("Gitea is under Development, not Others", () => {
    render(createElement(SiteTypePickerHarness, { messages, types: CATALOG }));
    assert.ok(!screen.queryByRole("button", { name: "Others" }));
    fireEvent.click(screen.getByRole("button", { name: "Development" }));
    assert.ok(screen.getByText("Gitea"));
  });

  test("no AI chip when no recipe is in the ai category", () => {
    render(createElement(SiteTypePickerHarness, {
      messages,
      types: CATALOG.filter((type) => type.category !== "ai"),
    }));
    assert.ok(!screen.queryByRole("button", { name: "AI" }));
    assert.deepEqual(chipNames(), ["Popular", "CMS", "Development", "Tools", "All"]);
  });

  test("every locale labels the AI chip", () => {
    const expected = { en: "AI", es: "IA", de: "KI", fr: "IA", pt: "IA", ja: "AI", ru: "ИИ", hi: "AI" };
    for (const [locale, label] of Object.entries(expected)) {
      const m = dictionaries[locale];
      assert.equal(m.applications.form.categoryAi, label, locale);
    }
  });
});

describe("Deployment source", () => {
  const mode = messages.applications.dockerModes;

  beforeEach(() => {
    globalThis.__dockerApiCalls = {};
    globalThis.__dockerApi = {
      search: async () => ({ data: { results: [] } }),
      tags: async () => ({ data: { tags: [{ name: "1.2.3" }], recommended: "1.2.3" } }),
      inspect: async () => ({ data: { found: true, suggested_port: 3000, port_confidence: "declared", env: [{ key: "CUSTOM", default: "original", required: false }] } }),
    };
  });

  const DOCKER = siteTypeSchema.parse({
    name: "docker", title: "Docker", method: "docker", recipe: null,
    fields: [
      { name: "docker_mode", label: "Mode", type: "select", default: "simple", options: [{ value: "simple", label: "Image" }, { value: "compose", label: "Compose" }] },
      { name: "image", label: "Image", type: "text", required: true, depends_on: "docker_mode:simple" },
      { name: "container_port", label: "Container port", type: "number", depends_on: "docker_mode:simple" },
      { name: "registry_id", label: "Registry login", type: "select", options: [{ value: "7", label: "Private registry fixture" }], depends_on: "docker_mode:simple" },
      { name: "compose", label: "Compose file", type: "textarea", required: true, depends_on: "docker_mode:compose" },
    ],
  });
  const GHOST = siteTypeSchema.parse({ name: "ghost", title: "Ghost", method: "one_click", popular: true, fields: [], recipe: { slug: "ghost", version: 1, first_run: { kind: "setup_wizard" } } });
  const GHOST_SECOND = siteTypeSchema.parse({ ...GHOST, name: "ghost_second", title: "Ghost Second", recipe: { ...GHOST.recipe, slug: "ghost_second" } });
  function renderForm(props = {}) {
    harness.sent.length = 0;
    render(createElement(harness.CreateFormHarness, {
      messages, siteTypes: [DOCKER, GHOST], initialType: "docker", initialName: "modeapp",
      systemUsers: [{ id: 1, username: "modeapp" }], ...props,
    }));
  }
  function changeTab(name) {
    fireEvent.mouseDown(screen.getByRole("tab", { name, exact: true }), { button: 0, ctrlKey: false });
  }
  function changeMode(name) { fireEvent.click(screen.getByRole("radio", { name, exact: true })); }
  const searchInput = () => screen.getByRole("combobox", { name: /^Docker image/ });
  const manualInput = () => screen.getByRole("textbox", { name: /^Image reference/ });
  async function fillDetails() {
    fireEvent.change(screen.getByRole("textbox", { name: /Domain/ }), { target: { value: "modeapp.example.com" } });
    fireEvent.click(screen.getByRole("combobox", { name: "System user" }));
    fireEvent.click(screen.getByRole("option", { name: "modeapp" }));
  }
  async function submit() {
    await waitFor(() => assert.equal(screen.getAllByRole("button", { name: "Create application" })[0].disabled, false), { timeout: 5000 });
    fireEvent.click(screen.getAllByRole("button", { name: "Create application" })[0]);
    await waitFor(() => assert.equal(harness.sent.length, 1));
    return harness.sent[0];
  }
  async function chooseManual(reference = "ghcr.io/acme/app:1.2.3") {
    fireEvent.change(manualInput(), { target: { value: reference } });
    fireEvent.click(screen.getByRole("button", { name: mode.manualUse }));
    await screen.findByRole("textbox", { name: "Value for CUSTOM" });
  }

  for (const source of ["search", "compose", "manual"]) {
    test(`setDockerSource maps ${source} to its backend mode and marks both fields dirty`, () => {
      const writes = [];
      setDockerSource({ setValue: (...args) => writes.push(args) }, source);
      assert.deepEqual(writes, [
        ["docker_source", source, { shouldDirty: true }],
        ["docker_mode", source === "compose" ? "compose" : "simple", { shouldDirty: true }],
      ]);
    });
  }

  test("Search is the default, and its first local Ghost hint selects the recipe and One-click tab", async () => {
    renderForm({ siteTypes: [DOCKER, GHOST, GHOST_SECOND] });
    assert.equal(screen.getByRole("radio", { name: mode.search }).getAttribute("aria-checked"), "true");
    assert.ok(screen.getByRole("radiogroup", { name: mode.label }));
    fireEvent.change(searchInput(), { target: { value: "  gHoSt  " } });
    assert.ok(screen.getByText(messages.applications.recipes.recipeAvailable.replace("{title}", "Ghost")));
    assert.ok(!screen.queryByRole("button", { name: "Use Ghost Second in 1-Click Recipes" }));
    fireEvent.click(screen.getByRole("button", { name: "Use Ghost in 1-Click Recipes", exact: true }));
    await waitFor(() => assert.equal(screen.getByRole("tab", { name: "1-Click Recipes" }).getAttribute("aria-selected"), "true"));
    assert.ok(screen.getByRole("heading", { name: "What you get" }));
    await fillDetails();
    const body = await submit();
    assert.equal(body.site_type, "ghost");
    assert.equal("docker_source" in body, false);
    assert.equal("image" in body, false);
  });

  test("local recipe hint needs two characters, accepts title prefixes, and leaves unmatched search alone", () => {
    renderForm();
    fireEvent.change(searchInput(), { target: { value: "g" } });
    assert.ok(!screen.queryByRole("button", { name: /in 1-Click Recipes/ }));
    fireEvent.change(searchInput(), { target: { value: "gh" } });
    assert.ok(screen.getByRole("button", { name: "Use Ghost in 1-Click Recipes" }));
    fireEvent.change(searchInput(), { target: { value: "nginx" } });
    assert.ok(!screen.queryByRole("button", { name: /in 1-Click Recipes/ }));
  });

  test("clicking the active mode cannot deselect it", () => {
    renderForm();
    changeMode(mode.search);
    assert.equal(screen.getByRole("radio", { name: mode.search }).getAttribute("aria-checked"), "true");
    assert.ok(searchInput());
  });

  test("Compose sends compose and docker_mode only, never a stale image or docker_source", async () => {
    renderForm();
    changeMode(mode.compose);
    const compose = "services:\n  app:\n    image: nginx:alpine\n";
    fireEvent.change(await screen.findByRole("textbox", { name: /^Compose file/ }), { target: { value: compose } });
    assert.ok(!screen.queryByRole("combobox", { name: /^Docker image/ }));
    await fillDetails();
    const body = await submit();
    assert.equal(body.docker_mode, "compose");
    assert.equal(body.compose, compose);
    for (const key of ["image", "container_port", "docker_source", "docker_search_query"]) assert.equal(key in body, false, key);
  });

  test("Manual opens registry credentials, validates the reference, then tags/inspects without ever searching", async () => {
    renderForm();
    changeMode(mode.manual);
    assert.ok(screen.getByRole("combobox", { name: messages.applications.dockerImage.privateRegistry }));
    assert.ok(!screen.queryByRole("listbox"));
    assert.ok(!screen.queryByRole("button", { name: "memos", exact: true }));
    fireEvent.change(manualInput(), { target: { value: "bad ref" } });
    fireEvent.click(screen.getByRole("button", { name: mode.manualUse }));
    assert.ok(await screen.findByText(mode.manualInvalid));
    assert.equal(manualInput().getAttribute("aria-invalid"), "true");
    assert.equal(globalThis.__dockerApiCalls.tags ?? 0, 0);
    assert.equal(globalThis.__dockerApiCalls.inspect ?? 0, 0);
    await chooseManual("  ghcr.io/acme/app:1.2.3  ");
    await fillDetails();
    const body = await submit();
    assert.equal(body.image, "ghcr.io/acme/app:1.2.3");
    assert.equal(body.docker_mode, "simple");
    assert.equal(body.container_port, 3000);
    assert.ok(globalThis.__dockerApiCalls.tags > 0);
    assert.ok(globalThis.__dockerApiCalls.inspect > 0);
    assert.equal(globalThis.__dockerApiCalls.search ?? 0, 0);
    assert.equal("docker_source" in body, false);
    assert.equal("compose" in body, false);
  });

  test("Manual uses the saved registry credential for inspection and the simple create request", async () => {
    const inspected = [];
    globalThis.__dockerApi.inspect = async (reference, options) => {
      inspected.push({ reference, registryId: options.registryId });
      return { data: { found: true, suggested_port: 3000, port_confidence: "declared", env: [{ key: "CUSTOM", default: "original" }] } };
    };
    renderForm({ initialDockerSource: "manual" });
    fireEvent.click(screen.getByRole("combobox", { name: messages.applications.dockerImage.privateRegistry }));
    fireEvent.click(screen.getByRole("option", { name: "Private registry fixture" }));
    await chooseManual();
    assert.deepEqual(inspected, [{ reference: "ghcr.io/acme/app:1.2.3", registryId: "7" }]);
    await fillDetails();
    const body = await submit();
    assert.equal(body.registry_id, "7");
    assert.equal(body.docker_mode, "simple");
    assert.equal(globalThis.__dockerApiCalls.search ?? 0, 0);
  });

  test("Manual URL props start with no Hub search, and Enter uses the image without submitting", async () => {
    renderForm({ initialDockerSource: "manual" });
    assert.equal(screen.getByRole("radio", { name: mode.manual }).getAttribute("aria-checked"), "true");
    fireEvent.change(manualInput(), { target: { value: "ghcr.io/acme/app:1.2.3" } });
    fireEvent.keyDown(manualInput(), { key: "Enter" });
    await screen.findByRole("textbox", { name: "Value for CUSTOM" });
    assert.equal(harness.sent.length, 0);
    assert.equal(globalThis.__dockerApiCalls.search ?? 0, 0);
  });

  test("empty manual input is invalid and editing it clears the inline error", async () => {
    renderForm({ initialDockerSource: "manual" });
    fireEvent.click(screen.getByRole("button", { name: mode.manualUse }));
    assert.ok(await screen.findByText(mode.manualInvalid));
    fireEvent.change(manualInput(), { target: { value: "ghcr.io/acme/app:1.2.3" } });
    assert.ok(!screen.queryByText(mode.manualInvalid));
  });

  test("moving to Manual cancels a debounced search, hides recipe hints and opens the registry section", async () => {
    renderForm();
    fireEvent.change(searchInput(), { target: { value: "ghost" } });
    changeMode(mode.manual);
    assert.ok(!screen.queryByRole("button", { name: /in 1-Click Recipes/ }));
    assert.ok(!screen.queryByRole("listbox"));
    assert.ok(screen.getByRole("combobox", { name: messages.applications.dockerImage.privateRegistry }));
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(globalThis.__dockerApiCalls.search ?? 0, 0);
  });

  test("changing modes keeps a chosen image and edited settings without inspecting again", async () => {
    renderForm({ initialDockerSource: "manual" });
    await chooseManual();
    fireEvent.change(screen.getByRole("textbox", { name: "Value for CUSTOM" }), { target: { value: "user setting" } });
    const inspections = globalThis.__dockerApiCalls.inspect;
    changeMode(mode.search);
    assert.equal(screen.getByRole("textbox", { name: "Value for CUSTOM" }).value, "user setting");
    changeMode(mode.manual);
    assert.equal(screen.getByRole("textbox", { name: "Value for CUSTOM" }).value, "user setting");
    assert.equal(globalThis.__dockerApiCalls.inspect, inspections);
  });

  test("Compose survives a recipe tab round-trip even though type reset unregisters backend fields", async () => {
    renderForm({ initialType: "ghost" });
    changeTab("Container");
    changeMode(mode.compose);
    changeTab("1-Click Recipes");
    assert.ok(screen.getByRole("heading", { name: "What you get" }));
    changeTab("Container");
    assert.equal(screen.getByRole("radio", { name: mode.compose }).getAttribute("aria-checked"), "true");
    assert.ok(await screen.findByRole("textbox", { name: /^Compose file/ }));
    assert.ok(!screen.queryByRole("combobox", { name: /^Docker image/ }));
  });

  test("the mode cards are the only switch: compose shows the file first and no image fields", async () => {
    renderForm();
    assert.ok(!screen.queryByRole("button", { name: /compose file instead/i }));
    changeMode(mode.compose);
    assert.equal(screen.getByRole("radio", { name: mode.compose }).getAttribute("aria-checked"), "true");
    assert.ok(await screen.findByRole("textbox", { name: /^Compose file/ }));
    assert.ok(!screen.queryByText(/You are writing your own compose file/));
    changeMode(mode.search);
    assert.equal(screen.getByRole("radio", { name: mode.search }).getAttribute("aria-checked"), "true");
    assert.ok(searchInput());
  });

  test("manual discovery failure keeps the existing explicit-port fallback with no Hub call", async () => {
    globalThis.__dockerApi.inspect = async () => { throw new Error("offline fixture"); };
    renderForm({ initialDockerSource: "manual" });
    fireEvent.change(manualInput(), { target: { value: "ghcr.io/acme/app:1.2.3" } });
    fireEvent.click(screen.getByRole("button", { name: mode.manualUse }));
    const port = await screen.findByRole("textbox", { name: /Port/ });
    assert.equal(port.value, "");
    assert.ok(screen.getByText(messages.applications.dockerImage.inspectUnavailableTitle));
    fireEvent.change(port, { target: { value: "8080" } });
    await fillDetails();
    const body = await submit();
    assert.equal(body.container_port, 8080);
    assert.equal(body.docker_mode, "simple");
    assert.equal(globalThis.__dockerApiCalls.search ?? 0, 0);
  });
});

describe("Image selection", () => {
  const UMAMI = {
    found: true,
    suggested_port: 3000,
    exposed_ports: [3000],
    port_confidence: "declared",
    env: [
      { key: "DATABASE_URL", default: null, required: true },
      { key: "APP_SECRET", default: "change-me", required: false },
    ],
  };
  const JELLYFIN = {
    found: true,
    suggested_port: 8096,
    exposed_ports: [8096],
    port_confidence: "declared",
    suggested_volumes: [{ path: "/config" }, { path: "/cache" }],
  };

  function stubApi({ inspect = UMAMI, search } = {}) {
    globalThis.__dockerApi = {
      tags: async () => ({ data: { tags: [{ name: "1.0" }], recommended: "1.0" } }),
      inspect: async () => ({ data: inspect }),
      search: search ?? (async () => ({ data: { results: [] } })),
    };
  }

  function renderPicker(defaultValues) {
    let form;
    render(
      createElement(DockerPickerHarness, {
        messages,
        defaultValues: { name: "app", docker_env: [], docker_volumes: [], ...defaultValues },
        onForm: (value) => {
          form = value;
        },
      }),
    );
    return () => form;
  }

  test("Umami requires a database URL and prevents removing the field", async () => {
    stubApi({ inspect: UMAMI });
    const form = renderPicker({ name: "umami", image: "ghcr.io/umami-software/umami:1.0" });
    await screen.findByRole("textbox", { name: "Value for DATABASE_URL" });

    assert.ok(screen.getByRole("button", { name: "Remove APP_SECRET" }));
    assert.ok(!screen.queryByRole("button", { name: "Remove DATABASE_URL" }));

    const values = () => [form().getValues("docker_env"), form().getValues("docker_required_env")];
    assert.equal(dockerEnvProblem(...values()), true);

    fireEvent.click(screen.getByRole("button", { name: "Remove APP_SECRET" }));
    assert.equal(dockerEnvProblem(...values()), true);

    fireEvent.change(screen.getByRole("textbox", { name: "Value for DATABASE_URL" }), {
      target: { value: "postgresql://umami:pw@db:5432/umami" },
    });
    assert.equal(dockerEnvProblem(...values()), false);
  });

  test("deselecting both Jellyfin folders sends an empty list", async () => {
    stubApi({ inspect: JELLYFIN });
    const form = renderPicker({ name: "jelly", image: "jellyfin/jellyfin:1.0" });
    const boxes = await screen.findAllByRole("checkbox");
    assert.equal(boxes.length, 2);
    assert.ok(boxes.every((box) => box.getAttribute("aria-checked") === "true"));

    boxes.forEach((box) => fireEvent.click(box));
    await waitFor(() => assert.equal(screen.getAllByText(messages.applications.dockerImage.storageOff).length, 2));

    const { fields } = dockerCreateFields({
      applicationName: form().getValues("name"),
      volumes: form().getValues("docker_volumes"),
      envRows: form().getValues("docker_env"),
    });
    assert.deepEqual(fields.volume_mounts, []);
  });

  test("a newer query never shows the previous query's results", async () => {
    const pending = {};
    stubApi({
      search: (query) =>
        new Promise((resolve) => {
          pending[query] = () => resolve({ data: { results: [{ image: query }] } });
        }),
    });
    renderPicker({ image: "" });
    const input = screen.getByRole("combobox");

    fireEvent.change(input, { target: { value: "nginx" } });
    await waitFor(() => assert.ok(pending.nginx));
    await act(async () => pending.nginx());
    assert.ok(screen.getByRole("option", { name: /nginx/ }));
    assert.match(screen.getByRole("status").textContent, /1 image found/);

    fireEvent.change(input, { target: { value: "wordpress" } });
    assert.ok(!screen.queryByRole("option", { name: /nginx/ }));
    assert.match(screen.getByRole("status").textContent, /Searching Docker Hub/);

    await waitFor(() => assert.ok(pending.wordpress));
    await act(async () => pending.wordpress());
    assert.ok(screen.getByRole("option", { name: /wordpress/ }));
  });

  test("the Version label points at the version control", async () => {
    stubApi({ inspect: JELLYFIN });
    renderPicker({ image: "jellyfin/jellyfin:1.0" });
    await screen.findAllByRole("checkbox");
    const label = screen.getByText("Version").closest("label");
    const control = document.getElementById(label.htmlFor);
    assert.ok(control, `label points at "${label.htmlFor}", which does not exist`);
    assert.equal(control.getAttribute("role"), "combobox");
  });

  test("a server error on a setting shows beside that row and describes its input", async () => {
    stubApi({ inspect: UMAMI });
    const form = renderPicker({ name: "umami", image: "ghcr.io/umami-software/umami:1.0" });
    const input = await screen.findByRole("textbox", { name: "Value for APP_SECRET" });
    act(() => form().setError("docker_env.1.value", { type: "server", message: "Must be 32 characters." }));
    const message = await screen.findByText("Must be 32 characters.");
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.equal(input.getAttribute("aria-describedby"), message.id);

    fireEvent.change(input, { target: { value: "x".repeat(32) } });
    await waitFor(() => assert.ok(!screen.queryByText("Must be 32 characters.")));
  });

  test("the settings list stops at the API's 100 rows", async () => {
    stubApi({ inspect: { found: true, suggested_port: 80, port_confidence: "declared" } });
    const form = renderPicker({ image: "nginx:1.0" });
    await screen.findByRole("button", { name: "Add variable" });
    const rows = Array.from({ length: 100 }, (_, i) => ({ id: `u${i}`, key: `K${i}`, value: "v", original: "", required: false, fromImage: false }));
    act(() => form().setValue("docker_env", rows));
    await waitFor(() => assert.ok(!screen.queryByRole("button", { name: "Add variable" })));
    assert.ok(screen.getByText("You can add up to 100 variables."));
  });

  test("a declared port is shown as a fact; Change opens an input and Use puts it back", async () => {
    stubApi({ inspect: UMAMI });
    const form = renderPicker({ name: "umami", image: "ghcr.io/umami-software/umami:1.0" });
    await screen.findByText("detected from the image");
    const portField = within(document.querySelector('[data-field-name="container_port"]'));
    const change = portField.getByRole("button", { name: "Change" });
    assert.equal(screen.queryAllByRole("textbox", { name: /Port/ }).length, 0);
    assert.equal(form().getValues("container_port"), "3000");

    fireEvent.click(change);
    const input = screen.getByRole("textbox", { name: /Port/ });
    assert.equal(input.value, "3000");
    fireEvent.change(input, { target: { value: "8082" } });
    assert.equal(form().getValues("container_port"), "8082");

    fireEvent.click(screen.getByRole("button", { name: "Use 3000" }));
    assert.equal(form().getValues("container_port"), "3000");
    assert.equal(screen.queryAllByRole("textbox", { name: /Port/ }).length, 0);
  });

  test("an image that declares no port asks for one, with no Change link", async () => {
    stubApi({ inspect: { found: true, suggested_port: null, port_confidence: "none" } });
    const form = renderPicker({ image: "example/app:1.0" });
    const input = await screen.findByRole("textbox", { name: /Port/ });
    assert.equal(input.value, "");
    const portField = within(document.querySelector('[data-field-name="container_port"]'));
    assert.ok(!portField.queryByRole("button", { name: "Change" }));
    assert.equal(form().getValues("docker_image_state"), "ok");
  });

  test("a failed inspect is 'we could not ask', never 'the image declares nothing'", async () => {
    stubApi({ inspect: UMAMI });
    globalThis.__dockerApi.inspect = async () => {
      throw Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" });
    };
    const form = renderPicker({ image: "example/app:1.0", container_port: "80" });
    assert.ok(await screen.findByText(messages.applications.dockerImage.inspectUnavailableTitle));
    const input = screen.getByRole("textbox", { name: /Port/ });
    assert.equal(input.value, "");
    assert.equal(form().getValues("docker_image_state"), "unknown");
    assert.deepEqual(form().getValues("docker_required_env"), []);
  });

  test("a reset that keeps dirty values keeps the required keys with their rows", async () => {
    stubApi({ inspect: UMAMI });
    const form = renderPicker({ name: "umami", image: "ghcr.io/umami-software/umami:1.0" });
    await screen.findByRole("textbox", { name: "Value for DATABASE_URL" });
    act(() =>
      form().reset(
        { name: "umami", docker_env: [], docker_volumes: [], docker_required_env: [] },
        { keepDirtyValues: true },
      ),
    );
    assert.deepEqual(form().getValues("docker_required_env"), ["DATABASE_URL"]);
    assert.equal(dockerEnvProblem(form().getValues("docker_env"), form().getValues("docker_required_env")), true);
  });

  // changedetection.io also parses as a registry reference.
  const CHANGEDETECTION = { image: "dgtlmoon/changedetection.io", description: "Website change detection", stars: 900, pulls: 5000000 };

  function pendingSearch() {
    const pending = {};
    stubApi({
      search: (query) =>
        new Promise((resolve) => {
          pending[query] = (results) => resolve({ data: { results } });
        }),
    });
    return pending;
  }
  // Selecting an image replaces the search box.
  const chosenRepository = () =>
    screen.queryByRole("combobox", { name: /Docker image/ })
      ? null
      : document.querySelector('[data-field-name="image"] .font-mono')?.textContent ?? null;

  test("registry matches are listed above 'Use … as typed', and Enter picks the top match", async () => {
    const pending = pendingSearch();
    renderPicker({ image: "" });
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "changedetection.io" } });
    await waitFor(() => assert.ok(pending["changedetection.io"]));
    await act(async () => pending["changedetection.io"]([CHANGEDETECTION]));

    const options = screen.getAllByRole("option").map((option) => option.textContent);
    assert.equal(options.length, 2);
    assert.match(options[0], /^dgtlmoon\/changedetection\.io/);
    assert.match(options[1], /Use changedetection\.io as typed/);

    fireEvent.keyDown(input, { key: "Enter" });
    assert.equal(chosenRepository(), "dgtlmoon/changedetection.io");
  });

  test("Enter while results are loading does not take the literal term; it waits for a match", async () => {
    const pending = pendingSearch();
    renderPicker({ image: "" });
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "changedetection.io" } });
    assert.equal(screen.getAllByRole("option").length, 1);
    fireEvent.keyDown(input, { key: "Enter" });
    assert.equal(chosenRepository(), null);
    assert.ok(screen.queryByRole("combobox"), "still searching, nothing chosen");

    await waitFor(() => assert.ok(pending["changedetection.io"]));
    await act(async () => pending["changedetection.io"]([CHANGEDETECTION]));
    fireEvent.keyDown(input, { key: "Enter" });
    assert.equal(chosenRepository(), "dgtlmoon/changedetection.io");
  });

  test("the typed term is still one deliberate keypress away", async () => {
    const pending = pendingSearch();
    renderPicker({ image: "" });
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "ghcr.io/acme/app" } });
    await waitFor(() => assert.ok(pending["ghcr.io/acme/app"]));
    await act(async () => pending["ghcr.io/acme/app"]([{ image: "acme/app" }]));

    fireEvent.keyDown(input, { key: "ArrowUp" });
    assert.match(screen.getAllByRole("option").at(-1).getAttribute("aria-selected"), /true/);
    fireEvent.keyDown(input, { key: "Enter" });
    assert.equal(chosenRepository(), "ghcr.io/acme/app");
  });

  test("with no matches, Enter takes the term as typed", async () => {
    const pending = pendingSearch();
    renderPicker({ image: "" });
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "registry.example/app" } });
    await waitFor(() => assert.ok(pending["registry.example/app"]));
    await act(async () => pending["registry.example/app"]([]));
    fireEvent.keyDown(input, { key: "Enter" });
    assert.equal(chosenRepository(), "registry.example/app");
  });
});

describe("Version recommendations", () => {
  const m = messages.applications.dockerImage;

  function show(tags) {
    globalThis.__dockerApi = {
      tags: async () => ({ data: tags }),
      inspect: async () => ({ data: { found: true, suggested_port: 8080, exposed_ports: [8080], port_confidence: "declared" } }),
      search: async () => ({ data: { results: [] } }),
    };
    render(
      createElement(DockerPickerHarness, {
        messages,
        defaultValues: { name: "app", image: "openjdk", docker_env: [], docker_volumes: [] },
        onForm: () => {},
      }),
    );
  }

  const text = () => document.body.textContent;

  test("prerelease is read, and an older API without it means not a pre-release", () => {
    const parsed = imageTagsResponseSchema.parse({ recommended: null, tags: [{ name: "28-ea", prerelease: true }, { name: "21" }] });
    assert.deepEqual(parsed.tags.map((tag) => tag.prerelease), [true, false]);
  });

  test("only pre-releases: the newest is preselected but never called recommended or stable", async () => {
    show({ recommended: null, tags: [{ name: "28-ea-oraclelinux9", prerelease: true }, { name: "27-ea", prerelease: true }] });
    await waitFor(() => assert.equal(text().includes(m.prereleaseHelp), true));
    assert.equal(screen.getByRole("combobox", { name: m.versionLabel }).textContent.includes("28-ea-oraclelinux9"), true);
    assert.equal(text().includes(m.versionHelp), false, "no 'We picked the newest stable version'");
  });

  test("the recommended stable tag shows stable version help", async () => {
    show({ recommended: "21", tags: [{ name: "28-ea", prerelease: true }, { name: "21" }] });
    await waitFor(() => assert.equal(text().includes(m.versionHelp), true));
    assert.equal(text().includes(m.prereleaseHelp), false);
  });

  test("each locale distinguishes pre-release versions from stable releases", () => {
    for (const locale of locales) {
      const d = dictionaries[locale].applications.dockerImage;
      assert.ok(d.prerelease && d.prereleaseHelp, locale);
      if (locale !== "en") assert.notEqual(d.prereleaseHelp, m.prereleaseHelp, locale);
    }
  });
});

describe("Application creation", () => {
  // A type-level port default must not override the selected image's port.
  const DOCKER = siteTypeSchema.parse({
    name: "docker",
    title: "Docker",
    method: "docker",
    fields: [
      {
        name: "docker_mode",
        label: "Mode",
        type: "select",
        default: "simple",
        options: [
          { value: "simple", label: "Image" },
          { value: "compose", label: "Compose" },
        ],
      },
      { name: "image", label: "Image", type: "text", depends_on: "docker_mode:simple" },
      { name: "container_port", label: "Container port", type: "number", default: 80, depends_on: "docker_mode:simple" },
    ],
  });

  function stubApi(inspect) {
    globalThis.__dockerApi = {
      tags: async () => ({ data: { tags: [{ name: "1.0" }], recommended: "1.0" } }),
      inspect: async () => ({ data: inspect }),
      search: async () => ({ data: { results: [] } }),
    };
  }

  function renderForm(name) {
    harness.sent.length = 0;
    render(
      createElement(harness.CreateFormHarness, {
        messages,
        siteTypes: [DOCKER],
        initialType: "docker",
        initialName: name,
        systemUsers: [{ id: 1, username: name }],
      }),
    );
  }

  async function fillDetailsAndImage(name, image) {
    fireEvent.change(screen.getByRole("textbox", { name: /Domain/ }), { target: { value: `${name}.example.com` } });
    fireEvent.click(screen.getByRole("combobox", { name: "System user" }));
    fireEvent.click(screen.getByRole("option", { name }));
    const imageInput = screen.getAllByRole("combobox").find((element) => element.tagName === "INPUT");
    fireEvent.change(imageInput, { target: { value: image } });
    fireEvent.click(await screen.findByRole("option", { name: /as typed/ }));
  }

  async function submit() {
    fireEvent.click(screen.getAllByRole("button", { name: "Create application" })[0]);
    await waitFor(() => assert.equal(harness.sent.length, 1));
    return harness.sent[0];
  }

  test("choosing Docker does not fill the port with the type's default of 80", async () => {
    stubApi({ found: true, suggested_port: 3000, port_confidence: "declared" });
    renderForm("memos");
    assert.ok((await screen.findAllByRole("button", { name: "Missing: Container port" })).length > 0);
    assert.equal(screen.queryAllByDisplayValue("80").length, 0);
  });

  test("an image that declares no port leaves the port empty and asked for", async () => {
    stubApi({ found: true, suggested_port: null, port_confidence: "none" });
    renderForm("memos");
    await fillDetailsAndImage("memos", "usememos/memos:1.0");
    const port = await screen.findByRole("textbox", { name: /Port/ });
    assert.equal(port.value, "");
    assert.ok(screen.getAllByRole("button", { name: "Missing: Container port" }).length > 0);
  });

  test("the request carries the detected port, the image's volume and the required setting", async () => {
    stubApi({
      found: true,
      suggested_port: 3000,
      exposed_ports: [3000],
      port_confidence: "declared",
      suggested_volumes: [{ path: "/data" }],
      env: [
        { key: "DATABASE_URL", default: null, required: true },
        { key: "APP_SECRET", default: "change-me", required: false },
      ],
    });
    renderForm("umami");
    await fillDetailsAndImage("umami", "ghcr.io/umami-software/umami:1.0");
    fireEvent.change(await screen.findByRole("textbox", { name: "Value for DATABASE_URL" }), {
      target: { value: "postgresql://umami:pw@db/umami" },
    });

    const body = await submit();
    assert.equal(body.image, "ghcr.io/umami-software/umami:1.0");
    assert.equal(body.container_port, 3000);
    assert.equal(body.volume_new, "umami-data");
    assert.equal(body.volume_path, "/data");
    assert.equal("volume_mounts" in body, false);
    assert.deepEqual(body.env, [{ key: "DATABASE_URL", value: "postgresql://umami:pw@db/umami" }]);
    for (const key of ["docker_env", "docker_volumes", "docker_required_env", "docker_image_state"]) {
      assert.equal(key in body, false, key);
    }
  });

  test("the request includes only the two selected volume mounts", async () => {
    stubApi({
      found: true,
      suggested_port: 8096,
      port_confidence: "declared",
      suggested_volumes: [{ path: "/config" }, { path: "/cache" }, { path: "/media" }],
    });
    renderForm("jelly");
    await fillDetailsAndImage("jelly", "jellyfin/jellyfin:1.0");
    const boxes = await screen.findAllByRole("checkbox");
    fireEvent.click(boxes[1]);

    const body = await submit();
    assert.equal(body.container_port, 8096);
    assert.deepEqual(body.volume_mounts, [
      { volume: "jelly-config", path: "/config" },
      { volume: "jelly-media", path: "/media" },
    ]);
    assert.equal("volume_new" in body, false);
  });
});
