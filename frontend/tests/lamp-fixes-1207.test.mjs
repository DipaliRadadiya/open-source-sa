import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// LAMP test on .71, 7 Dec.
test("Update staging starts on 'Files only', like Push to production", () => {
  assert.match(read("components/applications/staging/pull-staging-dialog.jsx"), /const \[mode, setMode\] = useState\("files"\);/);
  assert.match(read("components/applications/staging/push-staging-dialog.jsx"), /const \[mode, setMode\] = useState\("files"\);/);
});

test("PHP Settings tabs wrap to a second row on phones instead of hiding off-screen", () => {
  const panel = read("components/applications/php/php-panel.jsx");
  assert.match(panel, /<TabsList className="!h-auto w-full flex-wrap justify-start gap-1 p-1 sm:w-fit sm:flex-nowrap">/);
  assert.match(panel, /<Icon className="hidden size-4 shrink-0 sm:block" \/>/);
});
