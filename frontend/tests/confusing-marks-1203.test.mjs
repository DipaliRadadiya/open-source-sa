import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { othersRunning } from "../lib/databases/health.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const LOCALES = ["en", "de", "es", "fr", "hi", "pt", "ja", "ru"];

test("the panel's own status query is not counted as a running query", () => {
  assert.equal(othersRunning(1), 0);
  assert.equal(othersRunning(3), 2);
  assert.equal(othersRunning(0), 0);
  assert.equal(othersRunning(null), null);
  assert.equal(othersRunning(undefined), null);
  assert.match(read("components/databases/engine-status-cards.jsx"), /othersRunning\(status\.threads_running\) \?\? running\.length/);
});

test("engine dots: gone from the Health tabs, explained on the Databases chips", () => {
  assert.doesNotMatch(read("app/(app)/databases/monitor/page.jsx"), /rounded-full bg-success/);
  assert.match(read("components/databases/engine-bar.jsx"), /content=\{\[t\("status\.running"\), engine\.version\]/);
});

test("load chart names its averages in words, translated", () => {
  const chart = read("components/dashboard/server-load-chart.jsx");
  assert.doesNotMatch(chart, /"5m"|"15m"|`5m /);
  assert.match(chart, /t\("charts\.loadShort", \{ minutes: 5 \}\)/);
});

test("settings tab dots say why on hover", () => {
  const tabs = read("components/settings/settings-tabs.jsx");
  assert.match(tabs, /security: "tabs\.rootLoginHint", maintenance: "maintenance\.tiles\.restartNeeded"/);
  assert.match(tabs, /<HoverHint key=\{key\} content=\{hint\}>/);
});

test("applications without HTTPS say No SSL in words, table and cards", () => {
  for (const file of ["components/applications/applications-table.jsx", "components/applications/applications-cards.jsx"]) {
    assert.match(read(file), /\.url && !isServedOverTls\([^)]+\)[\s\S]{0,120}t\("noSslBadge"\)/);
  }
});

test("admin activity feed has no unexplained colour dots", () => {
  assert.doesNotMatch(read("components/admin/dashboard/activity-feed.jsx"), /actionDotClass|rounded-full/);
});

test("new strings exist in all 8 locales", () => {
  for (const locale of LOCALES) {
    const m = JSON.parse(read(`messages/${locale}.json`));
    for (const value of [
      m.databases.monitor.axisQps,
      m.databases.monitor.axisCount,
      m.serverDashboard.charts.loadShort,
      m.settings.tabs.rootLoginHint,
      m.applications.noSslBadge,
    ]) assert.ok(typeof value === "string" && value.length > 0, locale);
    assert.match(m.serverDashboard.charts.loadShort, /\{minutes\}/, locale);
  }
});
