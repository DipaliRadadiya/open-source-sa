import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { siteTypeSchema, siteTypesResponseSchema } = await import("../lib/schemas/application.js");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
let harness;
const stubs = {
  "@/lib/api/docker": "tests/support/docker-api-stub.js",
  "@/lib/api/applications": "tests/support/applications-api-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "next/navigation": "tests/support/next-navigation-stub.js",
};

before(async () => {
  harness = await loadComponent("tests/support/deploy-source-harness.jsx", stubs);
});

beforeEach(() => {
  globalThis.__dockerApi = {
    search: async () => ({ data: { results: [] } }),
    tags: async () => ({ data: { tags: [{ name: "1.0" }], recommended: "1.0" } }),
    inspect: async () => ({ data: { found: true, suggested_port: 3000, port_confidence: "declared" } }),
  };
});

afterEach(cleanup);

const DOCKER = siteTypeSchema.parse({
  name: "docker", title: "Docker container", method: "docker", recipe: null,
  fields: [
    { name: "docker_mode", label: "Mode", type: "select", default: "simple", options: [{ value: "simple", label: "Image" }, { value: "compose", label: "Compose" }] },
    { name: "image", label: "Image", type: "text", depends_on: "docker_mode:simple" },
    { name: "container_port", label: "Container port", type: "number", default: 80, depends_on: "docker_mode:simple" },
    { name: "compose", label: "Compose file", type: "textarea", required: true, depends_on: "docker_mode:compose" },
  ],
});

function recipeType(name, extra = {}) {
  return siteTypeSchema.parse({
    name, title: name === "ghost" ? "Ghost" : "Vaultwarden", tagline: `${name} application`,
    popular: true, category: name === "ghost" ? "cms" : "tools", method: "one_click", fields: [],
    recipe: {
      slug: name, version: 1,
      services: [{ name, role: "app" }, { name: "db", role: "database" }],
      volumes: [{ role: "content", path: "/var/lib/ghost/content" }, { role: "db", path: "/var/lib/mysql" }],
      images: [{ role: "app", ref: "ghost:5-alpine", tested: ["5.100.0"] }],
      memory_floor: "1g", first_run: { kind: "setup_wizard" }, docs_url: "https://ghost.org/docs/",
      ...extra,
    },
  });
}

const GHOST = recipeType("ghost");
const VAULTWARDEN = recipeType("vaultwarden");
const TYPES = [DOCKER, GHOST, VAULTWARDEN];
const PHP = siteTypeSchema.parse({ name: "php", title: "Custom PHP", method: "custom", fields: [] });

function renderForm(props = {}) {
  harness.sent.length = 0;
  render(createElement(harness.CreateFormHarness, {
    messages,
    siteTypes: TYPES,
    initialName: "recipeapp",
    systemUsers: [{ id: 1, username: "recipeapp" }],
    ...props,
  }));
}

function renderPicker(props = {}) {
  render(createElement(harness.DeploySourceHarness, { messages, siteTypes: TYPES, ...props }));
}

function chooseTab(name) {
  fireEvent.mouseDown(screen.getByRole("tab", { name, exact: true }), { button: 0, ctrlKey: false });
}

function pickerValues() {
  return JSON.parse(screen.getByTestId("deploy-values").textContent);
}

function fillDetails() {
  fireEvent.change(screen.getByRole("textbox", { name: /Domain/ }), { target: { value: "recipeapp.example.com" } });
  fireEvent.click(screen.getByRole("combobox", { name: "System user" }));
  fireEvent.click(screen.getByRole("option", { name: "recipeapp" }));
}

async function submit() {
  // Removing the disabled wrapper replaces the button, so query it again on each retry.
  await waitFor(() => assert.equal(screen.getAllByRole("button", { name: "Create application" })[0].disabled, false), { timeout: 5000 });
  fireEvent.click(screen.getAllByRole("button", { name: "Create application" })[0]);
  await waitFor(() => assert.equal(harness.sent.length, 1));
  return harness.sent[0];
}

test("Docker servers open on recipes without a duplicate container card", () => {
  renderForm();
  assert.equal(screen.getByRole("tab", { name: "1-Click Recipes" }).getAttribute("aria-selected"), "true");
  assert.ok(screen.getByRole("button", { name: /Ghost/ }));
  assert.ok(screen.getByRole("button", { name: /Vaultwarden/ }));
  assert.equal(screen.queryByRole("button", { name: /Docker container/ }), null);
  assert.equal(screen.getAllByText("2 containers · Needs at least 1 GB RAM").length, 2);
});

test("a recipe search with no matches can continue in the container picker", async () => {
  renderForm();
  fireEvent.change(screen.getByRole("textbox", { name: "Search 1-Click Recipes" }), { target: { value: "zzz" } });
  assert.ok(screen.getByText("No 1-Click Recipe matches “zzz”."));
  fireEvent.click(screen.getByRole("button", { name: "Search in Container for “zzz”" }));
  assert.equal(screen.getByRole("tab", { name: "Container", exact: true }).getAttribute("aria-selected"), "true");
  assert.equal((await screen.findByRole("combobox", { name: /^Docker image/ })).value, "zzz");
  assert.equal(harness.sent.length, 0);
});

test("choosing Ghost shows its resources and submits only the recipe fields", async () => {
  renderForm();
  fireEvent.click(screen.getByRole("button", { name: /Ghost/ }));
  assert.ok(screen.getByRole("heading", { name: "What you get" }));
  assert.ok(screen.getByText("Runs"));
  assert.ok(screen.getByText("ghost, db"));
  assert.ok(screen.getByText("/var/lib/ghost/content"));
  assert.ok(screen.getByText(messages.applications.recipes.firstRunSetupWizard));
  fillDetails();
  const body = await submit();
  assert.equal(body.site_type, "ghost");
  assert.equal("docker_source" in body, false);
  assert.equal("docker_search_query" in body, false);
});

test("a PHP server shows the application types without source tabs", () => {
  renderForm({ siteTypes: [PHP] });
  assert.equal(screen.queryByRole("tab"), null);
  assert.ok(screen.getByRole("textbox", { name: messages.applications.form.typeSearch }));
  assert.ok(screen.getByRole("button", { name: "Custom PHP" }));
});

test("a Compose link opens the container tab and submits the Compose file", async () => {
  renderForm({ initialType: "docker", initialDockerSource: "compose" });
  assert.equal(screen.getByRole("tab", { name: "Container", exact: true }).getAttribute("aria-selected"), "true");
  const compose = "services:\n  app:\n    image: nginx:alpine\n";
  fireEvent.change(await screen.findByRole("textbox", { name: /^Compose file/ }), { target: { value: compose } });
  assert.equal(screen.queryByRole("combobox", { name: /^Docker image/ }), null);
  fillDetails();
  const body = await submit();
  assert.equal(body.site_type, "docker");
  assert.equal(body.docker_mode, "compose");
  assert.equal(body.compose, compose);
  assert.equal("docker_source" in body, false);
  assert.equal("docker_search_query" in body, false);
});

test("an image deployment submits the detected port without search fields", async () => {
  renderForm({ initialType: "docker" });
  fillDetails();
  const input = screen.getAllByRole("combobox").find((element) => element.tagName === "INPUT");
  fireEvent.change(input, { target: { value: "usememos/memos:1.0" } });
  fireEvent.click(await screen.findByRole("option", { name: /as typed/ }));
  const body = await submit();
  assert.equal(body.site_type, "docker");
  assert.equal(body.image, "usememos/memos:1.0");
  assert.equal(body.container_port, 3000);
  assert.equal("docker_source" in body, false);
  assert.equal("docker_search_query" in body, false);
});

test("switching tabs preserves an image but starting a new search replaces it", async () => {
  renderForm({ initialType: "docker" });
  const input = screen.getByRole("combobox", { name: /^Docker image/ });
  fireEvent.change(input, { target: { value: "usememos/memos:1.0" } });
  fireEvent.click(await screen.findByRole("option", { name: /as typed/ }));
  await waitFor(() => assert.ok(screen.getAllByText("3000").length));
  chooseTab("1-Click Recipes");
  chooseTab("Container");
  assert.ok(screen.getByText("usememos/memos", { exact: true }));
  assert.equal(screen.queryByRole("combobox", { name: /^Docker image/ }), null);
  chooseTab("1-Click Recipes");
  fireEvent.change(screen.getByRole("textbox", { name: "Search 1-Click Recipes" }), { target: { value: "new-query" } });
  fireEvent.click(screen.getByRole("button", { name: "Search in Container for “new-query”" }));
  assert.equal((await screen.findByRole("combobox", { name: /^Docker image/ })).value, "new-query");
  assert.equal(screen.queryByText("usememos/memos", { exact: true }), null);
  await waitFor(() => assert.ok(document.activeElement === screen.getByRole("tab", { name: "Container", exact: true })));
  assert.equal(harness.sent.length, 0);
});

test("tabs restore the last selected recipe, or clear when none was chosen", () => {
  renderPicker();
  chooseTab("Container");
  assert.equal(pickerValues().site_type, "docker");
  chooseTab("1-Click Recipes");
  assert.equal(pickerValues().site_type, "");
  fireEvent.click(screen.getByRole("button", { name: /Ghost/ }));
  chooseTab("Container");
  chooseTab("1-Click Recipes");
  assert.equal(pickerValues().site_type, "ghost");
  assert.ok(screen.getByText("ghost, db"));
});

test("the container picker remembers Compose mode on entry", () => {
  renderPicker({ initialType: "docker", initialSource: "compose" });
  assert.equal(screen.getByRole("tab", { name: "Container", exact: true }).getAttribute("aria-selected"), "true");
  assert.equal(pickerValues().docker_source, "compose");
});

test("searching for a missing recipe leaves Compose mode without selecting an image", () => {
  renderPicker({ initialType: "docker", initialSource: "compose" });
  chooseTab("1-Click Recipes");
  fireEvent.change(screen.getByRole("textbox", { name: "Search 1-Click Recipes" }), { target: { value: "  missing-app  " } });
  fireEvent.click(screen.getByRole("button", { name: "Search in Container for “missing-app”" }));
  assert.deepEqual(pickerValues(), {
    site_type: "docker", docker_source: "search", docker_mode: "simple", docker_search_query: "missing-app",
    image: "", container_port: "", docker_image_state: "", docker_volumes: [], docker_env: [], docker_required_env: [],
  });
});

test("recipe search includes matches outside Popular", () => {
  const unpopular = { ...VAULTWARDEN, popular: false };
  renderPicker({ siteTypes: [DOCKER, GHOST, unpopular] });
  fireEvent.change(screen.getByRole("textbox", { name: "Search 1-Click Recipes" }), { target: { value: "vaultwarden" } });
  assert.equal(screen.queryByRole("button", { name: /Search in Container/ }), null);
  assert.equal(screen.queryByRole("button", { name: "Search all categories" }), null);
  assert.ok(screen.getByRole("button", { name: /Vaultwarden/ }));
});

test("blank searches stay idle and markup in the query stays plain text", () => {
  renderPicker();
  const input = screen.getByRole("textbox", { name: "Search 1-Click Recipes" });
  fireEvent.change(input, { target: { value: "   " } });
  assert.equal(screen.queryByRole("button", { name: /Search in Container/ }), null);
  fireEvent.change(input, { target: { value: "<script>bad()</script>" } });
  assert.ok(screen.getByText('No 1-Click Recipe matches “<script>bad()</script>”.'));
  assert.equal(document.querySelector("script"), null);
});

test("recipe metadata defaults missing lists and rejects nonnumeric versions", () => {
  const parsed = siteTypesResponseSchema.parse({ site_types: [DOCKER, { name: "demo", title: "Demo", recipe: { slug: "demo", version: 1, first_run: { kind: "none" } } }] });
  assert.equal(parsed.site_types[0].recipe, null);
  assert.deepEqual(parsed.site_types[1].recipe.services, []);
  assert.deepEqual(parsed.site_types[1].recipe.images, []);
  assert.deepEqual(parsed.site_types[1].recipe.volumes, []);
  assert.deepEqual(parsed.site_types[1].recipe.first_run.credential_labels, []);
  assert.equal(siteTypeSchema.safeParse({ ...GHOST, recipe: { ...GHOST.recipe, version: "1" } }).success, false);
});

for (const [kind, key] of [
  ["credentials", "firstRunCredentials"], ["claimed", "firstRunClaimed"], ["setup_wizard", "firstRunSetupWizard"],
  ["open_registration", "firstRunOpenRegistration"], ["default_login", "firstRunDefaultLogin"], ["none", "firstRunNone"],
]) {
  test(`the recipe summary explains the ${kind} first run`, () => {
    render(createElement(harness.RecipeSummaryHarness, { messages, type: recipeType("ghost", { first_run: { kind } }) }));
    assert.ok(screen.getByText(messages.applications.recipes[key]));
  });
}

test("the recipe summary omits missing documentation and unknown first-run steps", () => {
  render(createElement(harness.RecipeSummaryHarness, { messages, type: recipeType("ghost", { volumes: [], images: [], first_run: { kind: "future_kind" }, docs_url: null, memory_floor: null }) }));
  assert.ok(screen.getByText(messages.applications.recipes.noStorage));
  assert.equal(screen.queryByText("After install"), null);
  assert.equal(screen.queryByText(messages.applications.recipes.firstRunNone), null);
  assert.equal(screen.queryByRole("button", { name: "Tested versions" }), null);
  assert.equal(screen.queryByRole("link"), null);
});

test("expanding Tested versions shows the image reference and links safely to documentation", () => {
  renderPicker();
  fireEvent.click(screen.getByRole("button", { name: /Ghost/ }));
  assert.equal(screen.queryByText(/ghost:5-alpine/), null);
  fireEvent.click(screen.getByRole("button", { name: "Tested versions" }));
  assert.ok(screen.getByText(/ghost:5-alpine/));
  assert.ok(screen.getByText(/5.100.0/));
  const docs = screen.getByRole("link", { name: "Documentation" });
  assert.equal(docs.getAttribute("href"), "https://ghost.org/docs/");
  assert.equal(docs.getAttribute("target"), "_blank");
  assert.equal(docs.getAttribute("rel"), "noreferrer");
});

test("a new recipe without a built-in logo uses the catalog's data URI", () => {
  const uri = "data:image/svg+xml;base64,PHN2Zy8+";
  const demo = { ...recipeType("demo", { icon_data_uri: uri }), title: "Demo" };
  renderPicker({ siteTypes: [DOCKER, demo] });
  const image = document.querySelector(`img[src="${uri}"]`);
  assert.ok(image);
  assert.equal(image.getAttribute("alt"), "");
});

test("the WordPress recipe card and summary prefer the catalog logo", () => {
  const uri = "data:image/svg+xml;base64,PHN2Zy8+";
  const wordpress = { ...recipeType("wordpress_container", { icon_data_uri: uri }), title: "WordPress" };
  renderPicker({ siteTypes: [DOCKER, wordpress] });
  const card = screen.getByRole("button", { name: /WordPress/ });
  const cardLogo = card.querySelector("img");
  assert.equal(cardLogo.getAttribute("src"), uri);
  assert.equal(cardLogo.getAttribute("aria-hidden"), "true");
  fireEvent.click(card);
  const heading = screen.getByRole("heading", { name: "What you get" });
  assert.equal(heading.querySelector("img").getAttribute("src"), uri);
  assert.equal(heading.querySelector("img").getAttribute("alt"), "");
  assert.equal(heading.querySelector("img").getAttribute("aria-hidden"), "true");
});
