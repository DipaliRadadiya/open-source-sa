import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unavailableOnServer } from "../lib/permissions/stack-feature.js";

// A Docker server has no databases, so the database permission check fails even for an admin.
// Every database page must say "not available on this server", not "you don't have access".

test("database is unavailable on a Docker-only server and available on PHP or Node stacks", () => {
  assert.equal(unavailableOnServer("database", ["docker"]), true);
  assert.equal(unavailableOnServer("database", ["php"]), false);
  assert.equal(unavailableOnServer("database", ["node"]), false);
});

test("every database page passes feature=\"database\" to PermissionDenied", () => {
  for (const file of [
    "app/(app)/databases/page.jsx",
    "app/(app)/databases/monitor/page.jsx",
    "app/(app)/databases/[database]/page.jsx",
  ]) {
    const source = readFileSync(file, "utf8");
    const denials = source.match(/<PermissionDenied[^>]*\/>/g) ?? [];
    assert.ok(denials.length > 0, file);
    for (const denial of denials) assert.match(denial, /feature="database"/, `${file}: ${denial}`);
  }
});
