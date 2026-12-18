import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { messageShape, shapeProblems } from "../scripts/icu-shape.mjs";

const APPS_COUNT = "{count, plural, =0 {No apps} one {1 app} other {# apps}}";
const VERSIONS_ADDED = "{runtime} {versions} {count, plural, one {is} other {are}} now available.";

test("a plain placeholder is found, and a branch keyword is not", () => {
  const { args } = messageShape("Server default PHP {version} is required for {name}.");
  assert.deepEqual([...args.keys()].sort(), ["name", "version"]);
});

test("a plural's branch text is text, not arguments", () => {
  // Braces around a plural branch contain a message, not an argument name.
  const { args } = messageShape(APPS_COUNT);
  assert.deepEqual([...args], [["count", "plural"]]);
});

test("an argument nested inside a branch is still an argument", () => {
  const { args } = messageShape(
    "{count, plural, one {one site on {server}} other {# sites on {server}}}",
  );
  assert.deepEqual([...args].sort(), [["count", "plural"], ["server", ""]]);
});

test("apostrophes quote braces, as ICU says and every Romance locale needs", () => {
  assert.deepEqual([...messageShape("Le mot '{name}' est litteral").args.keys()], []);
  assert.deepEqual([...messageShape("L'application {name} est prête").args.keys()], ["name"]);
});

test("rich-text tags are collected from both ends", () => {
  const { tags } = messageShape("This <strong>cannot</strong> be undone.");
  assert.deepEqual([...tags], ["strong"]);
});

test("identical messages have no problems, translated ones included", () => {
  assert.deepEqual(shapeProblems(APPS_COUNT, "{count, plural, =0 {Keine Apps} one {1 App} other {# Apps}}"), []);
  assert.deepEqual(
    shapeProblems(VERSIONS_ADDED, "{runtime} {versions} {count, plural, one {ist} other {sind}} jetzt verfügbar."),
    [],
  );
});

test("a language with different plural rules is not punished for them", () => {
  // Russian uses few and many, while Japanese needs only other.
  assert.deepEqual(
    shapeProblems(APPS_COUNT, "{count, plural, =0 {Нет приложений} one {# приложение} few {# приложения} many {# приложений} other {# приложения}}"),
    [],
  );
  assert.deepEqual(shapeProblems(APPS_COUNT, "{count, plural, other {# 個のアプリ}}"), []);
});

test("a dropped placeholder is caught", () => {
  const problems = shapeProblems("PHP {version} is required.", "PHP wird benötigt.");
  assert.deepEqual(problems, ["{version} is missing"]);
});

test("a translated placeholder NAME is caught", () => {
  const problems = shapeProblems("{count} sites", "{anzahl} Seiten");
  assert.deepEqual(problems.sort(), ["{anzahl} is not in the English string", "{count} is missing"]);
});

test("a plural flattened into a plain placeholder is caught", () => {
  const problems = shapeProblems(APPS_COUNT, "{count} Apps");
  assert.deepEqual(problems, ["{count} is a plain placeholder but English has plural"]);
});

test("a plural that lost its other branch is caught", () => {
  const problems = shapeProblems(APPS_COUNT, "{count, plural, =0 {Keine Apps} one {1 App}}");
  assert.ok(problems.some((p) => p.includes('has no "other" branch')), problems.join(" | "));
});

test("a lost or invented tag is caught", () => {
  assert.deepEqual(shapeProblems("<strong>Careful</strong>", "Vorsicht"), ["<strong> is missing"]);
  assert.deepEqual(shapeProblems("Careful", "<b>Vorsicht</b>"), ["<b> is not in the English string"]);
});

test("every string in every shipped locale matches English", () => {
  const dir = path.join(import.meta.dirname, "..", "messages");
  const en = JSON.parse(fs.readFileSync(path.join(dir, "en.json"), "utf8"));

  const flatten = (obj, prefix = "") =>
    Object.entries(obj).flatMap(([k, v]) =>
      v && typeof v === "object" ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]],
    );
  const englishStrings = flatten(en);
  const at = (obj, key) =>
    key.split(".").reduce((o, part) => (o && typeof o === "object" ? o[part] : undefined), obj);

  const failures = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "en.json")) {
    const messages = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    for (const [key, source] of englishStrings) {
      const translated = at(messages, key);
      if (typeof source !== "string" || typeof translated !== "string") continue;
      for (const problem of shapeProblems(source, translated)) {
        failures.push(`${file} ${key} — ${problem}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});
