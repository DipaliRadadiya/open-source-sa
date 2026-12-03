import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { groupNavItems, OPEN_GROUP } from "../lib/navigation.js";

const root = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const item = (name, level = "server") => ({ name, level, url: `/${name}`, permissions: { view: true } });

test("Databases, Cron jobs and Backups are top-level links, not a Data group", () => {
  const groups = groupNavItems(["dashboard", "application", "database", "cronjob", "backup", "firewall"].map((n) => item(n)));
  assert.deepEqual(groups[0].items.map((i) => i.name), ["dashboard", "application", "database", "cronjob", "backup"]);
  assert.equal(groups[0].title ?? null, null);
  assert.equal(groups.some((g) => g.key === "data"), false);
});

test("an application's website links are top-level, not a Website group", () => {
  const groups = groupNavItems(["app_dashboard", "app_domain", "app_file", "app_log", "app_backup"].map((n) => item(n, "application")));
  assert.deepEqual(groups[0].items.map((i) => i.name), ["app_dashboard", "app_domain", "app_file", "app_log"]);
  assert.equal(groups.some((g) => g.key === "website"), false);
});

test("only Security (server) and Backups & copies (application) open by default", () => {
  assert.deepEqual(OPEN_GROUP, { server: "security", application: "copies" });
  const sidebar = read("components/sections/app-sidebar.jsx");
  // A closed group still opens when it holds the page you are on.
  assert.match(sidebar, /\?\? \(OPEN_GROUP\[currentPanel\] === group\.key \|\| holdsActive\)/);
  // Collapsed to icons, every link shows flat with its icon.
  assert.match(sidebar, /const nested = Boolean\(title\) && !iconOnly;/);
});
