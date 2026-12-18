import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { memoryBytes, memoryInput } from "../lib/settings/redis-memory.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const LOCALES = ["en", "es", "de", "fr", "pt", "ja", "ru", "hi"];

// Server Settings polish, 12 Oct (Krishna).

test("every settings card shows its icon, and colour lives in the chip, not the title", () => {
  const row = read("components/settings/setting-row.jsx");
  assert.match(row, /export function Section\(\{\s*icon: Icon,/);
  // Steel UI (14 Oct): the chip is a toned square; the colour still lives in the chip.
  // 23 Nov: the chip moved to components/ui/head-icon.jsx so every card heading shares it.
  assert.match(row, /<HeadIcon icon=\{Icon\} tone=\{destructive \? "destructive" : "default"\} \/>/);
  const chip = read("components/ui/head-icon.jsx");
  // 15 Dec: Central's gradient tile; the colour still lives in the chip.
  assert.match(chip, /default: ICON_TILE_TONES\.info,/);
  assert.match(chip, /destructive: ICON_TILE_TONES\.destructive,/);
  assert.match(chip, /destructive: "from-destructive\/20 to-destructive\/\[0\.06\] ring-destructive\/20 text-destructive"/);
  assert.doesNotMatch(row, /destructive && "text-destructive"/, "a red title reads as an error");
});

test("the clock switch spans the card under name and timezone", () => {
  assert.match(read("components/settings/general-form.jsx"), /toggle\s*\n\s*wide\s*\n\s*label=\{t\("ntp"\)\}/);
});

test("SSH answers are cards, one question per row, and the port has its own ruled row", () => {
  const ssh = read("components/settings/ssh-form.jsx");
  assert.equal((ssh.match(/variant="card"/g) ?? []).length, 2);
  assert.match(ssh, /className="grid gap-2 @md\/section:grid-cols-2"/);
  assert.match(ssh, /className="grid gap-2 @xl\/section:grid-cols-3"/);
  // Beside the cards the port read as a third sign-in choice; a rule sets it apart, and it
  // keeps the label-on-top, one-column shape every other field has (Krishna, 12 Oct).
  assert.match(ssh, /<hr className="border-border" \/>\s*\n\s*<FormField\s*\n\s*control=\{form\.control\}\s*\n\s*name="port"/);
  assert.match(ssh, /<Row\s*\n\s*label=\{t\("port\.label"\)\}/);
  const order = ["password_authentication", "permit_root_login", "port"].map((n) => ssh.indexOf(`name="${n}"`));
  assert.ok(order[0] < order[1] && order[1] < order[2], "fields out of order");
});

test("Redis shows its limit in words a person uses, not raw bytes", () => {
  assert.equal(memoryInput("268435456"), "256mb");
  assert.equal(memoryInput("1073741824"), "1gb");
  assert.equal(memoryInput("0"), "0");
  assert.equal(memoryInput("256mb"), "256mb");
  assert.equal(memoryInput("1000"), "1000", "not a whole unit: left as it is");
  assert.equal(memoryBytes("256mb"), 268435456);
  assert.equal(memoryBytes("nonsense"), null);
  const form = read("components/settings/redis-form.jsx");
  assert.match(form, /maxmemory: memoryInput\(redis\?\.maxmemory \?\? "0"\)/);
  assert.match(form, /t\(`redis\.policies\.\$\{policy\}`\)/);
  assert.doesNotMatch(form, /className="w-full font-mono"/, "the policy is shown in words now");
  // The code name is for the open list only; in the closed box it split the label (Krishna, 12 Oct).
  assert.match(form, /in-\[\.redis-policy-trigger\]:hidden/);
  assert.match(form, /<SelectTrigger className="redis-policy-trigger /);
});

test("swap and Redis usage carry a bar", () => {
  assert.match(read("components/settings/swap-form.jsx"), /<Progress\s*\n\s*value=\{Math\.min\(100, \(swap\.used \/ swap\.size\) \* 100\)\}/);
  assert.match(read("components/settings/redis-form.jsx"), /value=\{Math\.min\(100, \(redis\.memory_used \/ limitBytes\) \* 100\)\}/);
});

test("Install sits in the header of the card it acts on, filled when updates wait; Next restart says when it isn't scheduled", () => {
  // 2 Dec redesign: one card per topic, the action in its header.
  const card = read("components/settings/maintenance-card.jsx");
  assert.match(card, /headerAction=\{install\}/);
  assert.match(card, /variant=\{head\.kind === "waiting" \? "default" : "outline"\}/, "filled only when there is something to install");
  assert.match(card, /\{schedule\?\.enabled && schedule\?\.next_run_human \? schedule\.next_run_human : t\("schedule\.notScheduled"\)\}/);
});

// Since 17 Dec as on Central: the current password and the new one side by side, Remove under them.
test("the Redis current and new password sit side by side", () => {
  const form = read("components/settings/redis-form.jsx");
  assert.match(form, /<Row label=\{t\("redis.currentPassword"\)\}/);
  assert.match(form, /label=\{showStored && canManage \? t\("redis.newPassword"\) : t\("redis.password"\)\}/);
  assert.match(form, /setRemoving\(true\)/);
});

test("every locale names all eight Redis policies in plain words", () => {
  const POLICIES = ["noeviction", "allkeys-lru", "allkeys-lfu", "allkeys-random", "volatile-lru", "volatile-lfu", "volatile-random", "volatile-ttl"];
  for (const locale of LOCALES) {
    const redis = JSON.parse(read(`messages/${locale}.json`)).settings.performance.redis;
    for (const p of POLICIES) assert.ok(redis.policies?.[p], `${locale} redis.policies.${p}`);
    assert.doesNotMatch(redis.policyHint, /allkeys|volatile/, `${locale} hint still speaks Redis config`);
  }
});
