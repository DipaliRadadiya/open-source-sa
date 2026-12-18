import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const config = fs.readFileSync("next.config.mjs", "utf8");

test("a standalone build copies public/ and .next/static into itself", () => {
  // Next.js omits both asset directories from standalone builds by default.
  assert.match(config, /output:\s*['"]standalone['"]/, "the premise of this test");
  // npm skips postbuild hooks when --ignore-scripts is set.
  assert.match(
    pkg.scripts?.build ?? "",
    /next build && node scripts\/copy-standalone-assets\.mjs/,
    "the copy must be part of the build command, not a skippable hook",
  );
  assert.equal(pkg.scripts?.postbuild, undefined, "one mechanism, not two");
  assert.equal(fs.existsSync("scripts/copy-standalone-assets.mjs"), true);
});

test("the copy replaces rather than merges", () => {
  // Merging would keep assets deleted since the previous build.
  const script = fs.readFileSync("scripts/copy-standalone-assets.mjs", "utf8");
  assert.match(script, /rmSync\(to, \{ recursive: true, force: true \}\)/);
});

test("it is a no-op when there is no standalone build", () => {
  const script = fs.readFileSync("scripts/copy-standalone-assets.mjs", "utf8");
  assert.match(script, /existsSync\(standalone\)/);
  assert.match(script, /process\.exit\(0\)/);
});
