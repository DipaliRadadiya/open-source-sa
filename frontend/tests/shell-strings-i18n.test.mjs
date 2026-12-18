import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(p, "utf8");
const LOCALES = read("i18n/routing.js")
  .match(/export const locales = \[([^\]]+)\]/)[1]
  .split(",")
  .map((c) => c.trim().replace(/['"]/g, ""))
  .filter(Boolean);
const messages = Object.fromEntries(
  LOCALES.map((l) => [l, JSON.parse(read(`messages/${l}.json`))]),
);

test("no English is baked into the shell chrome", () => {
  for (const [file, strings] of [
    ["components/ui/sidebar.jsx", ['"Toggle Sidebar"']],
    ["components/theme-toggle.jsx", ['"Toggle theme"', ">Light<", ">Dark<", ">System<"]],
  ]) {
    const src = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const literal of strings) {
      assert.doesNotMatch(src, new RegExp(literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${file}: ${literal}`);
    }
  }
});

test("the sidebar toggle names itself in the reader's language, in both places", () => {
  for (const locale of LOCALES) {
    for (const key of ["expandSidebar", "collapseSidebar"]) {
      assert.ok(messages[locale].common[key]?.trim(), `${locale} common.${key}`);
    }
  }
});

test("every item in the theme menu is translated, including the closed ones", () => {
  for (const locale of LOCALES) {
    const theme = messages[locale].common?.theme;
    assert.ok(theme, `${locale} common.theme`);
    for (const key of ["label", "light", "dark", "system"]) {
      assert.ok(theme[key]?.trim(), `${locale} common.theme.${key}`);
    }
  }
  // Russian uses an adjective for the system theme but a noun for a system record.
  assert.match(read("scripts/one-voice.mjs"), /System: \{[\s\S]*?locales: \["ru"\]/);
});
