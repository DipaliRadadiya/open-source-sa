import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

// Panel-wide design checks, as Central's design-guards: each one names the file and line that
// breaks it, so a fixed look can't quietly come back.
const root = path.join(import.meta.dirname, "..");

function files(dir) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(rel));
    else if (entry.name.endsWith(".jsx")) out.push(rel);
  }
  return out;
}
const SOURCES = [...files("components"), ...files("app")].map((file) => ({
  file,
  lines: fs.readFileSync(path.join(root, file), "utf8").split("\n"),
}));

function offenders(pattern, allow = []) {
  const hits = [];
  for (const { file, lines } of SOURCES) {
    if (allow.includes(file)) continue;
    lines.forEach((line, index) => {
      if (pattern.test(line)) hits.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  return hits;
}

test("colours come from the theme: no palette classes (text-blue-600, bg-zinc-950, …)", () => {
  const palette =
    /\b(?:text|bg|border|ring|from|via|to|fill|stroke|decoration|outline)-(?:red|blue|green|emerald|amber|yellow|orange|slate|gray|zinc|neutral|stone|sky|indigo|violet|purple|fuchsia|pink|rose|teal|cyan|lime)-\d{2,3}\b/;
  assert.deepEqual(offenders(palette), []);
});

test("no hex, rgb() or hsl() colours in class names", () => {
  // The avatar's two-tone fallback mixes the brand with a fixed violet on purpose.
  const allow = ["components/account/account-identity.jsx", "components/sections/user-menu.jsx"];
  assert.deepEqual(offenders(/className=.*(?:\[#[0-9a-fA-F]{3,8}\]|\[(?:rgb|hsl)a?\(|,#[0-9a-fA-F]{3,8}_)/, allow), []);
});

test("an icon button is sized by its size prop, never a size-9 patch on size=\"icon\"", () => {
  assert.deepEqual(offenders(/size="icon"[^>]*className="[^"]*\bsize-9\b/), []);
});

test("a selected option has one thin border, never a ring on top of it", () => {
  assert.deepEqual(offenders(/(?:data-\[state=(?:checked|on)\]|aria-checked|aria-selected):ring\b/), []);
});

test("every row ⋯ menu sits on the light row tile (ROW_ICON), as every row action", () => {
  // The breadcrumb's collapsed-trail dots and the overview's inline Type menu are not row actions.
  const allow = ["components/ui/breadcrumb.jsx", "components/applications/site-facts-card.jsx"];
  const missing = SOURCES.filter(
    ({ file, lines }) =>
      !allow.includes(file) &&
      lines.some((line) => /<MoreHorizontal\b/.test(line)) &&
      !lines.some((line) => /\bROW_ICON\b/.test(line)),
  ).map(({ file }) => file);
  assert.deepEqual(missing, []);
});

test("no red-text-only destructive buttons: a destructive action is a real button", () => {
  assert.deepEqual(offenders(/--destructive-ink/, ["components/applications/files/files-panel.jsx"]), []);
});
