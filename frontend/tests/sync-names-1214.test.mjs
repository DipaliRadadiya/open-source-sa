import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { syncItemName } from "../lib/server/sync-names.js";

// Krishna, 14 Dec: "mariadb:qa_adopt_u@localhost:qa_shop" was hard to read in Server Sync.
test("sync keys split into a readable name and a quiet detail line", () => {
  assert.deepEqual(syncItemName({ resource_type: "database_user", resource_key: "mariadb:qa_adopt_u@localhost:qa_shop" }),
    { kind: "dbUser", user: "qa_adopt_u", database: "qa_shop", detail: "MariaDB · localhost" });
  assert.deepEqual(syncItemName({ resource_type: "ssh_key", resource_key: "qa:SHA256:abc" }), { kind: "sshKey", user: "qa", detail: "SHA256:abc" });
  assert.equal(syncItemName({ resource_type: "ssh_key", resource_key: "qa:unparsed:1a2b3c4d" }), null);
  assert.deepEqual(syncItemName({ resource_type: "cronjob", resource_key: "qa:nightly-backup" }), { kind: "cronjob", name: "nightly-backup", owner: "qa" });
  assert.deepEqual(syncItemName({ resource_type: "worker", resource_key: "shop.example.com:queue" }), { kind: "worker", name: "queue", owner: "shop.example.com" });
  assert.equal(syncItemName({ resource_type: "application", resource_key: "shop.example.com" }), null);
});

test("every locale has the readable-name sentences", () => {
  for (const locale of ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    const names = JSON.parse(fs.readFileSync(`messages/${locale}.json`, "utf8")).sync.results.names;
    for (const key of ["dbUser", "sshKey", "cronjob", "worker"]) assert.ok(names[key], `${locale} ${key}`);
    assert.match(names.dbUser, /\{user\}/); assert.match(names.dbUser, /\{database\}/);
  }
});
