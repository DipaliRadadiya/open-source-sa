import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";
import { deployTokens } from "../lib/applications/deploy-tokens.js";
import { cloneCopiesDatabase } from "../lib/schemas/clone.js";
import { rangeLabel } from "../lib/runtime/version-range.js";

// MERN pass 2 on .35 (1 Dec): five things a Node app showed that only fit a PHP app or read oddly.

installDom();
const { createElement } = await import("react");
const { IntlProvider } = await import("use-intl");
const { cleanup, render, screen } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const w = messages.applications.workers;

let CreateWorkerDialog, WorkerSiteProvider, TooltipProvider, CloneProgress;
before(async () => {
  const stubs = {
    "@/lib/api/workers": "tests/support/workers-api-stub.js",
    "@/lib/api/clone": "tests/support/clone-api-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  };
  ({ CreateWorkerDialog } = await loadComponent("components/applications/workers/create-worker-dialog.jsx", stubs));
  ({ WorkerSiteProvider } = await loadComponent("components/applications/workers/worker-site-context.js"));
  ({ TooltipProvider } = await loadComponent("components/ui/tooltip.jsx"));
  ({ CloneProgress } = await loadComponent("components/applications/clone/clone-progress.jsx", stubs));
});
afterEach(cleanup);

const wrap = (child) =>
  createElement(IntlProvider, { locale: "en", messages, timeZone: "UTC" },
    createElement(TooltipProvider, null,
      createElement(WorkerSiteProvider, { value: { appRoot: "/home/app/app" } }, child)));

// 1. Deploy script placeholders
const FROM_API = ["{path}", "{branch}", "{domain}", "{php}", "{PHP84}", "{PHP83}"];

test("a Node app's deploy script offers no PHP placeholders", () => {
  const node = { site_type: "git", rendering_type: "ssr", node_version: "24.23.0", php_version: "8.4" };
  assert.deepEqual(deployTokens(FROM_API, node), ["{path}", "{branch}", "{domain}"]);
});

test("a PHP app keeps them", () => {
  assert.deepEqual(deployTokens(FROM_API, { site_type: "git", rendering_type: "php", php_version: "8.4" }), FROM_API);
});

test("the settings card lists the filtered tokens", () => {
  const card = readFileSync("components/applications/deployment/deploy-settings-card.jsx", "utf8");
  assert.match(card, /const tokens = deployTokens\(settings\.placeholders, application\)/);
  assert.match(card, /tokens=\{tokens\}/);
});

// 2. Clone steps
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

// 3. Workers dialog
const mount = (presets) => render(wrap(createElement(CreateWorkerDialog, { open: true, onOpenChange: () => {}, appId: 1, presets, workers: [], siteUser: "app" })));

test("a Node app's Add worker has no template button, no Type field and no 'pick a template' line", () => {
  mount([{ key: "custom", kind: "custom", title: "Custom command", command: "" }]);
  const dialog = screen.getByRole("dialog");
  assert.equal(screen.queryByRole("button", { name: w.form.useTemplate }), null);
  assert.equal(screen.queryByText(w.form.kind), null);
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

// 4. Node range label
test("a range that is one whole major line reads as that major", () => {
  assert.equal(rangeLabel({ min: "24.0.0", max: "24" }), "24");
  assert.equal(rangeLabel({ min: "24.2.0", max: "24" }), "24.2.0 – 24");
  assert.equal(rangeLabel({ min: "8.1", max: "8.4" }), "8.1 – 8.4");
});

// 5. Clone "Will not copy"
test("Clone names workers the way the Workers page does, in every language", () => {
  for (const locale of ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    const m = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
    const page = m.applications.workers.title ?? m.applications.workers.pageTitle;
    assert.equal(m.applications.clone.what.dropsItems.workers, page, locale);
  }
});
