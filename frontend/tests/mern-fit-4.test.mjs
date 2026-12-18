import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Screen pass on .35 (1 Dec): phones, 8 languages, dark mode on the MERN screens.
const read = (p) => readFileSync(p, "utf8");

test("an overview fact wraps on a touch screen instead of being cut (its hint can't open there)", () => {
  const card = read("components/applications/site-facts-card.jsx");
  // Never below its longest word on touch (17 Dec: "WordPres s"); the buttons wrap under it instead.
  assert.match(card, /min-w-0 truncate text-sm font-medium pointer-coarse:max-w-full pointer-coarse:min-w-auto pointer-coarse:overflow-visible pointer-coarse:whitespace-normal pointer-coarse:break-words/);
  assert.match(card, /<dd className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">/);
});

test("app type cards show their description on two lines, not one cut mid-word", () => {
  const picker = read("components/applications/site-type-picker.jsx");
  assert.match(picker, /line-clamp-2 text-xs leading-4 text-muted-foreground">\s*\{type\.tagline\}/);
  assert.doesNotMatch(picker, /<TruncatedText className="mt-0\.5 text-xs leading-4 text-muted-foreground">\s*\{type\.tagline\}/);
});

test("Russian says воркер on the Add worker button too, like the dialog and the page", () => {
  const w = JSON.parse(read("messages/ru.json")).applications.workers;
  for (const value of [w.addWorker, w.create.submit, w.create.title]) assert.match(value, /воркер/, value);
  assert.doesNotMatch(w.addWorker + w.create.submit, /worker/);
});
