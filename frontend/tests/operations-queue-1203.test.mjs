import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { queueText, jobLabel } from "../lib/operations/queue-line.js";
import { operationSchema } from "../lib/schemas/operation.js";
import { locales } from "../i18n/routing.js";
import { IntlMessageFormat } from "intl-messageformat";

const root = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const en = JSON.parse(read("messages/en.json")).operations;

// A stand-in for next-intl's t(): looks the key up in en.json and formats it as ICU.
const t = (key, values = {}) => {
  const text = key.split(".").reduce((node, part) => node?.[part], en);
  return new IntlMessageFormat(text, "en").format(values);
};
t.has = (key) => key.split(".").reduce((node, part) => node?.[part], en) !== undefined;

const waiting = (extra) => ({ kind: "application_install", id: 2, state: "waiting", subject: { type: "application", id: 9, name: "phpMyAdmin" }, ...extra });

test("a waiting job says how many jobs are ahead, and 1 reads as next (Krishna, 7 Dec: short and plain)", () => {
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: null })).place, "Starts next");
  assert.equal(queueText(t, waiting({ queue_position: 3, waiting_for: null })).place, "2 jobs ahead");
  const running = { kind: "application_install", subject: { name: "n8n" }, started_at: null };
  assert.equal(queueText(t, waiting({ queue_position: 2, waiting_for: running })).place, "2 jobs ahead");
  assert.equal(queueText(t, waiting({ queue_position: 2, waiting_for: null })).place, "1 job ahead");
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: running })).place, "Starts next");
  assert.equal(queueText(t, waiting({ queue_position: null, waiting_for: null })).place, null);
});

test("it names what holds the worker, hides what the role can't see, and says nothing when unknown", () => {
  const holder = { kind: "application_install", subject: { type: "application", id: 4, name: "n8n" }, started_at: "03-12-2026 08:00:00" };
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: holder })).behind, "Now running: Application install · n8n");
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: { ...holder, subject: null } })).behind, "Another job is running");
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: null })).behind, null);
  assert.equal(jobLabel(t, { kind: "runtime_install", subject: { name: "PHP 8.3" } }), "Software install · PHP 8.3");
});

test("the schema keeps both fields, including a hidden subject", () => {
  const row = operationSchema.parse(waiting({ queue_position: 2, waiting_for: { kind: "backup", subject: null, started_at: "03-12-2026 08:00:00" } }));
  assert.equal(row.queue_position, 2);
  assert.equal(row.waiting_for.subject, null);
});

test("a waiting row shows a clock, not a spinner, and the line behind it", () => {
  const row = read("components/sections/operations-indicator.jsx");
  assert.match(row, /const StateIcon = waiting \? Clock :/);
  assert.match(row, /isActive\(operation\) && !waiting && "animate-spin"/);
  assert.match(row, /\{queue\?\.behind \?/);
  // The running job first, then the line by place, not newest first.
  assert.match(row, /row\.state === "running" \? 0 : 1/);
  assert.match(row, /\(a\.row\.queue_position \?\? Infinity\) - \(b\.row\.queue_position \?\? Infinity\)/);
});

test("an app waiting to be installed shows its place on its own setup card", () => {
  const card = read("components/applications/provisioning-card.jsx");
  assert.match(card, /row\.kind === "application_install" && row\.state === "waiting" && String\(row\.subject\?\.id\) === String\(application\.id\)/);
  assert.match(card, /const queued = application\.status === "pending";/);
  // The title row is a flex row since 17 Dec (centred on its icon), so the gap is a margin, not a space.
  assert.match(card, /<span className="ms-1 font-normal whitespace-nowrap text-muted-foreground">· \{queue\.place\}<\/span>/);
  assert.match(card, /\{queue\?\.behind \? <p/);
});

test("the queue strings exist in every locale with their placeholders", () => {
  for (const locale of locales) {
    const q = JSON.parse(read(`messages/${locale}.json`)).operations.queue;
    for (const key of Object.keys(en.queue)) {
      assert.ok(q?.[key], `${locale} queue.${key}`);
      for (const name of en.queue[key].match(/\{\w+\}/g) ?? []) assert.ok(q[key].includes(name), `${locale} queue.${key} keeps ${name}`);
      if (locale !== "en") assert.notEqual(q[key], en.queue[key], `${locale} queue.${key} is still English`);
    }
  }
});
