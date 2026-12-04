import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A refused php.ini save (422) carries PHP's own reason in php_errors; the editor must show it,
// or the user is left hunting through a 69 KB file for "something" that is wrong (LAMP test, 4 Dec).
const source = readFileSync(new URL("../components/php/ini-editor.jsx", import.meta.url), "utf8");

test("the refused-save alert shows PHP's own error lines", () => {
  assert.match(source, /error\.response\?\.data\?\.php_errors/);
  assert.match(source, /phpError\.details\.map/);
  assert.match(source, /phpError\.message/);
});

test("the PHP: prefix is dropped from each line", () => {
  assert.match(source, /replace\(\/\^PHP:\\s\*\/, ""\)/);
});
