import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { dockerDatabaseFormSchema, dockerDatabasesResponseSchema } from "../lib/schemas/docker.js";

// Krishna, 16 Dec: the OSS Docker page gets Central's Databases list, as a tab beside Networks and Volumes.
const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];

test("the Docker page has Databases, Networks and Volumes tabs, Databases first, and ?tab= opens one", () => {
  const tabs = read("components/docker/docker-tabs.jsx");
  assert.match(tabs, /const TABS = \["databases", "networks", "volumes"\];/);
  assert.match(tabs, /TABS\.includes\(searchParams\.get\("tab"\)\) \? searchParams\.get\("tab"\) : "databases"/);
  assert.match(tabs, /window\.history\.replaceState\(null, "", `\?\$\{params\.toString\(\)\}`\)/);
  const page = read("app/(app)/docker/page.jsx");
  assert.match(page, /getDockerDatabases\(\),\s*getDockerLimits\(\),/);
  assert.match(page, /<DockerTabs/);
  assert.match(page, /only=\{only\}/);
  // A failed database list stays in its own tab; networks and volumes still show.
  assert.match(page, /databases: databases\.failed \? \(\s*<LoadFailed/);
});

test("create, show passwords and delete call the backend's Docker database endpoints", () => {
  const api = read("lib/api/docker.js");
  assert.match(api, /api\.post\("\/docker\/databases", payload\)/);
  assert.match(api, /api\.get\(`\/docker\/databases\/\$\{id\}\/credentials`\)/);
  assert.match(api, /api\.delete\(`\/docker\/databases\/\$\{id\}`, \{\s*data: \{ remove_data: removeData, \.\.\.\(removeImage \? \{ remove_image: true \} : \{\}\) \},/);
});

test("without Docker manage the Create button and the row menu are hidden, not greyed", () => {
  const panel = read("components/docker/docker-databases-panel.jsx");
  assert.match(panel, /const createButton = canManage \? \(/);
  assert.match(panel, /canManage \? \(\s*<RowMenu/);
  assert.match(panel, /\.\.\.\(canManage\s*\? \[/);
});

test("delete needs the name typed, keeps data and image unless ticked, and shows the API's image warning", () => {
  const panel = read("components/docker/docker-databases-panel.jsx");
  assert.match(panel, /confirmDisabled=\{confirm\.trim\(\) !== name\}/);
  assert.match(panel, /useState\(false\);\s*const \[removeImage, setRemoveImage\] = useState\(false\);/);
  assert.match(panel, /if \(data\?\.warning\) toast\.warning\(data\.warning/);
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

test("on a Docker server the Databases page points to the Docker page's Databases tab", () => {
  assert.match(read("components/docker/docker-databases-link.jsx"), /href="\/docker\?tab=databases"/);
  assert.match(read("components/sections/permission-denied.jsx"), /action=\{dockerDatabases \? <DockerDatabasesLink/);
  assert.match(read("app/(app)/databases/page.jsx"), /action=\{<DockerDatabasesLink label=\{t\("unavailable\.action"\)\} \/>\}/);
});

test("every new string exists in all 8 languages with its placeholders", () => {
  const en = JSON.parse(read("messages/en.json"));
  for (const l of LOCALES) {
    const m = JSON.parse(read(`messages/${l}.json`));
    for (const [k, v] of Object.entries(en.docker.databases)) {
      assert.ok(m.docker.databases[k], `${l} docker.databases.${k}`);
      for (const ph of v.match(/\{\w+\}/g) ?? []) assert.ok(m.docker.databases[k].includes(ph), `${l} ${k} keeps ${ph}`);
    }
    for (const k of ["databases", "networks", "volumes"]) assert.ok(m.docker.tabs[k], `${l} tabs.${k}`);
    assert.ok(m.common.permissionDenied.openDockerDatabases, l);
    assert.ok(m.databases.unavailable.action, l);
  }
});
