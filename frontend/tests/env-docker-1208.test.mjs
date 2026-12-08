// Environment on a Docker app (Dipali, 8 Dec): restore restarts by default; the file is labelled Docker, not "Unknown".
import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { IntlProvider } = await import("use-intl");
const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");

const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const all = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(readFileSync(`messages/${l}.json`, "utf8"))]));
const messages = all.en;
const m = messages.applications.environment;
const STUBS = {
  "@/lib/api/environment": "tests/support/environment-api-stub.js",
  "next/navigation": "tests/support/next-navigation-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  sonner: "tests/support/sonner-stub.js",
};

let EnvironmentEditor, EnvironmentHistoryCard, TooltipProvider;
before(async () => {
  ({ EnvironmentEditor } = await loadComponent("components/applications/environment/environment-editor.jsx", STUBS));
  ({ EnvironmentHistoryCard } = await loadComponent("components/applications/environment/environment-history-card.jsx", STUBS));
  ({ TooltipProvider } = await loadComponent("components/ui/tooltip.jsx"));
});
afterEach(() => cleanup());

const wrap = (child) =>
  render(createElement(IntlProvider, { locale: "en", messages, timeZone: "UTC" }, createElement(TooltipProvider, null, child)));

const dockerEnv = {
  raw: "APP_ENV=production\n",
  path: "/home/qa/freshapp/.env",
  framework: "unknown",
  framework_title: "Unknown",
  requires_restart: true,
  backups: [],
};

test("a container's .env is labelled Docker, never Unknown", () => {
  wrap(createElement(EnvironmentEditor, { appId: 2, initialEnv: dockerEnv, canManage: true, isContainer: true }));
  assert.equal(document.body.textContent.includes(m.frameworkDocker), true);
  assert.equal(document.body.textContent.includes("Unknown"), false);
});

test("any other app keeps the framework the backend names", () => {
  wrap(createElement(EnvironmentEditor, { appId: 1, initialEnv: { ...dockerEnv, framework: "laravel", framework_title: "Laravel", requires_restart: false }, canManage: true }));
  assert.equal(document.body.textContent.includes("Laravel"), true);
  assert.equal(document.body.textContent.includes(m.frameworkDocker), false);
});

test("the page tells the editor when the app is a container", () => {
  const page = readFileSync("app/(app)/applications/[application]/environment/page.jsx", "utf8");
  assert.match(page, /isContainer=\{application\.serving_profile === "docker"\}/);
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

test("History → Restore on an app that needs a restart: ticked, and sent", async () => {
  globalThis.__envApiCalls = [];
  globalThis.__envApi = { restoreEnvironment: async () => ({ data: {} }) };
  wrap(createElement(EnvironmentHistoryCard, { appId: 2, entries: [entry], meta: { total: 1, last_page: 1 }, canManage: true, requiresRestart: true }));
  fireEvent.click(screen.getAllByRole("button", { name: new RegExp(messages.applications.environment.history.restore ?? "Restore", "i") })[0]);
  const box = await screen.findByRole("checkbox", { name: m.restore.restart });
  assert.equal(box.getAttribute("aria-checked"), "true");
  // ConfirmDialog ignores clicks in its first 400 ms.
  await new Promise((resolve) => setTimeout(resolve, 450));
  fireEvent.click(screen.getByRole("button", { name: messages.applications.environment.history.confirmSubmit }));
  await waitFor(() => assert.equal(globalThis.__envApiCalls.filter((c) => c.name === "restoreEnvironment").length, 1));
  const [, payload] = globalThis.__envApiCalls.find((c) => c.name === "restoreEnvironment").args;
  assert.equal(payload.restart, true);
});

test("History → Restore on an app that needs no restart: no choice, nothing sent", async () => {
  globalThis.__envApiCalls = [];
  wrap(createElement(EnvironmentHistoryCard, { appId: 1, entries: [entry], meta: { total: 1, last_page: 1 }, canManage: true, requiresRestart: false }));
  fireEvent.click(screen.getAllByRole("button", { name: new RegExp(messages.applications.environment.history.restore ?? "Restore", "i") })[0]);
  await screen.findByRole("button", { name: messages.applications.environment.history.confirmSubmit });
  assert.equal(screen.queryByRole("checkbox", { name: m.restore.restart }), null);
});

test("frameworkDocker exists in every language", () => {
  for (const locale of LOCALES) assert.equal(all[locale].applications.environment.frameworkDocker, "Docker", locale);
});
