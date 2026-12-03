import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (p) => fs.readFileSync(path.join(import.meta.dirname, "..", p), "utf8");

// Backend 2d51fd750: a MySQL/MariaDB user found on the server (password_known false) moved to
// "From one address" needs a new password, or the API answers 422 on a field the dialog never showed.
test("moving a found-on-server user to one address asks for a new password", () => {
  const dialog = read("components/databases/edit-user-dialog.jsx");
  assert.match(dialog, /database\?\.driver === "sql" &&\s*user\?\.password_known === false &&\s*defaults\.connection_preference === "localhost" &&\s*values\.connection_preference === "remote"/);
  assert.match(dialog, /const askPassword = \(isMongo && renaming\) \|\| remoteNeedsPassword;/);
  // The "password is not changed here" line would contradict the field.
  assert.match(dialog, /\{askPassword \? null : <p className="text-xs text-muted-foreground">\{t\("editHint"\)\}<\/p>\}/);
  // A local user's host is "localhost", which is not an address to connect from.
  assert.match(dialog, /host: user\?\.connection_preference === "remote" \? \(user\?\.host \?\? ""\) : "",/);
});

test("the new strings exist in every locale", async () => {
  const { locales } = await import("../i18n/routing.js");
  for (const locale of locales) {
    const m = JSON.parse(read(`messages/${locale}.json`));
    assert.ok(m.databases.users.remotePasswordWarning, locale);
    assert.ok(m.databases.users.newPasswordForRemote, locale);
    assert.ok(m.common.remoteNeedsPassword, locale);
  }
});
