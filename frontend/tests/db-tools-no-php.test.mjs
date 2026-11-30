import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";
import { toolInstallable, toolsInstallable } from "../lib/databases/tool-installable.js";
import { phpmyadminState } from "../lib/databases/phpmyadmin-state.js";
import { adminerState } from "../lib/databases/adminer-state.js";

// A MERN server has no PHP, so phpMyAdmin and Adminer cannot be installed there, yet every MySQL
// database offered "Install phpMyAdmin" / "Install Adminer", which led to a greyed-out card.

installDom();
const { createElement } = await import("react");
const { cleanup, render, screen } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
let h;
before(async () => {
  h = await loadComponent("tests/support/db-tools-harness.jsx", {
    "@/lib/api/databases": "tests/support/db-tools-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
  });
});
afterEach(cleanup);

// What the site-types API answers on a MERN server: a type the stack can never host is left out of
// the catalogue (SiteTypeManager::catalog, BLOCKED_STACK), so neither PHP tool is listed at all.
const MERN = [{ name: "git", available: true }, { name: "nodejs", available: true }];
const LEMP = [{ name: "phpmyadmin", available: true }, { name: "adminer", available: true }];
const mysql = { id: 1, name: "shop", engine: "mysql", driver: "sql", users: [{ id: 1 }] };

test("the catalogue decides; an unloaded catalogue leaves the button as it was", () => {
  assert.deepEqual(toolsInstallable(MERN), { phpmyadmin: false, adminer: false });
  assert.deepEqual(toolsInstallable(LEMP), { phpmyadmin: true, adminer: true });
  assert.equal(toolInstallable([], "phpmyadmin"), null);
  assert.equal(toolInstallable(undefined, "adminer"), null);
  assert.equal(toolInstallable([{ name: "phpmyadmin", available: false }], "phpmyadmin"), false);
});

test("not installed and not installable is hidden; installed stays usable", () => {
  for (const state of [phpmyadminState, adminerState]) {
    assert.equal(state({ engine: "mysql", driver: "sql", installed: false, installable: false }), "hidden");
    assert.equal(state({ engine: "mysql", driver: "sql", installed: false, installable: null }), "install");
    assert.equal(state({ engine: "mysql", driver: "sql", installed: true, installable: false, users: 1 }), "open");
  }
});

test("a MySQL database on a MERN server offers no Install button", () => {
  render(createElement(h.RowActionsHarness, { messages, database: mysql, phpmyadminSites: [], adminerSites: [], installable: toolsInstallable(MERN) }));
  assert.equal(screen.queryByRole("link", { name: /Install phpMyAdmin/ }), null);
  assert.equal(screen.queryByRole("link", { name: /Install Adminer/ }), null);
});

test("on a server with PHP the Install buttons are still there", () => {
  render(createElement(h.RowActionsHarness, { messages, database: mysql, phpmyadminSites: [], adminerSites: [], installable: toolsInstallable(LEMP) }));
  assert.ok(screen.getByRole("link", { name: /Install phpMyAdmin/ }));
  assert.ok(screen.getByRole("link", { name: /Install Adminer/ }));
});
