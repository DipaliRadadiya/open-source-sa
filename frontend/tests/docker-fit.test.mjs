import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";

// Docker server check on .85 (30 Nov): a container app's Backups card said "Files / Database —"
// though its backup is volumes plus compose and config, and the cron form's example was
// /usr/bin/php on a server that hosts no PHP sites.

installDom();
const { createElement } = await import("react");
const { cleanup, render, screen } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
let h;
before(async () => {
  h = await loadComponent("tests/support/docker-fit-harness.jsx", {
    "@/lib/api/backups": "tests/support/docker-fit-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
  });
});
afterEach(cleanup);

const container = { id: 6, name: "wpppp", serving_profile: "docker", directory_size_bytes: 5400, volume_size_bytes: 267000000 };
const phpSite = { id: 7, name: "blog", serving_profile: "php", directory_size_bytes: 5400 };

test("a container app's card lists its volumes and compose, not a database", () => {
  render(createElement(h.BackupCardHarness, { messages, application: container }));
  assert.ok(screen.getByText("Docker volumes"));
  assert.ok(screen.getByText("Compose and config"));
  assert.equal(screen.queryByText("Database"), null);
});

test("a PHP site keeps Files and Database", () => {
  render(createElement(h.BackupCardHarness, { messages, application: phpSite }));
  assert.ok(screen.getByText("Files"));
  assert.ok(screen.getByText("Database"));
  assert.equal(screen.queryByText("Docker volumes"), null);
});

test("no PHP presets (MERN, Docker): the cron example is not PHP", () => {
  render(createElement(h.CommandFieldHarness, { messages, presets: [] }));
  const hint = screen.getByText(/Use full paths/);
  assert.match(hint.textContent, /\/usr\/bin\/curl/);
  assert.doesNotMatch(document.querySelector("textarea").placeholder, /php/);
});

test("with PHP presets the PHP example names the site's own PHP binary", () => {
  // OpenLiteSpeed has no /usr/bin/php (1 Dec, .79): the example is the binary a site really runs.
  const applications = [{ id: 3, name: "blog", path: "/home/qa/blog/public_html", php_version: "8.4", php_binary: "/usr/local/lsws/lsphp84/bin/php" }];
  render(createElement(h.CommandFieldHarness, { messages, presets: [{ key: "laravel", command: "{php} {path}/artisan schedule:run" }], applications }));
  assert.match(screen.getByText(/Use full paths/).textContent, /\/usr\/local\/lsws\/lsphp84\/bin\/php/);
  assert.match(document.querySelector("textarea").placeholder, /^\/usr\/local\/lsws\/lsphp84\/bin\/php /);
});

test("with PHP presets but no site to name a binary, the example stays generic", () => {
  render(createElement(h.CommandFieldHarness, { messages, presets: [{ key: "laravel", command: "{php} {path}/artisan schedule:run" }] }));
  assert.match(screen.getByText(/Use full paths/).textContent, /\/usr\/bin\/curl/);
  assert.doesNotMatch(screen.getByText(/Use full paths/).textContent, /\/usr\/bin\/php/);
});
