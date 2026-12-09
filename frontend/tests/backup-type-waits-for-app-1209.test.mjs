import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Krishna, 9 Dec: on a Docker server the server-wide "Set up backups" showed Files / Database
// before any application was picked. The server's own site types decide the choices then.
test("before an application is picked, the server's type decides the backup choices", () => {
  const fields = readFileSync(new URL("../components/backups/backup-settings-fields.jsx", import.meta.url), "utf8");
  assert.match(fields, /const serverFamily = serverProfiles\.size === 1 \? \(serverProfiles\.has\(true\) \? "container" : "hosted"\) : null;/);
  assert.match(fields, /\(!applicationId && serverFamily === "container"\) \|\|/);
  assert.match(fields, /const awaitingApplication = Boolean\(applications\?\.length\) && !applicationId && !serverFamily;/);
});

test("before an application is picked, no card claims the application has no database", async () => {
  const { hasNoDatabase } = await import("../lib/backups/database-availability.js");
  assert.equal(hasNoDatabase({ 5: 0 }, true, ""), null);
  assert.equal(hasNoDatabase({ 5: 0 }, true, 5), true);
});
