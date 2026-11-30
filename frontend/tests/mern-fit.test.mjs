import test from "node:test";
import assert from "node:assert/strict";
import { offersDatabaseTypes } from "../lib/applications/database-readiness.js";
import { cloneCarries } from "../lib/schemas/clone.js";

// MERN check on a fresh server (30 Nov): the Create page warned that "WordPress, Joomla and others"
// need a database on a server that offers neither, and Clone promised to copy a PHP version for a
// Node app.

const MERN = [
  { name: "git", needs_database: false, available: true },
  { name: "n8n", needs_database: false, available: true },
  { name: "static", needs_database: false, available: true },
];
const LEMP = [...MERN, { name: "wordpress", needs_database: true, available: true }];

test("the no-database notice shows only where an offered type needs a database", () => {
  assert.equal(offersDatabaseTypes(MERN), false);
  assert.equal(offersDatabaseTypes(LEMP), true);
  assert.equal(offersDatabaseTypes([{ name: "wordpress", needs_database: true, available: false }]), false);
  assert.equal(offersDatabaseTypes(undefined), false);
});

test("the create page asks for both conditions", async () => {
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync("app/(app)/applications/create/page.jsx", "utf8"), /noDatabaseEngine\(engines\) && offersDatabaseTypes\(siteTypes\)/);
});

test("clone lists the runtime the application has", () => {
  assert.ok(!cloneCarries({}, { node_version: "26.13.1" }).includes("phpVersion"));
  assert.ok(cloneCarries({}, { node_version: "26.13.1" }).includes("nodeVersion"));
  assert.ok(cloneCarries({}, { php_version: "8.4" }).includes("phpVersion"));
});
