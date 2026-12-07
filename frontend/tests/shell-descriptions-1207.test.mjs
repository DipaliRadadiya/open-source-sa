import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Dipali's support team, 7 Dec: the shell pickers named each shell but never said what it is for.
test("both shell pickers show each shell's description from the API", () => {
  assert.match(read("components/system-users/shell-option.jsx"), /\{shell\.description\}/);
  for (const file of ["components/system-users/shell-select.jsx", "components/system-users/create-system-user-dialog.jsx"]) {
    assert.match(read(file), /<ShellOption shell=\{shell\} \/>/, file);
  }
});

test("the create form says what the chosen shell does, and its menu stays the field's width", () => {
  const dialog = read("components/system-users/create-system-user-dialog.jsx");
  assert.match(dialog, /<FormDescription>\{chosenShellEntry\.description\}<\/FormDescription>/);
  assert.match(dialog, /<SelectContent className="max-w-\(--radix-select-trigger-width\)">/);
});
