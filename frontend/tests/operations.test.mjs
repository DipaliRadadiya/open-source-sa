import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { installDom, loadComponent } from "./support/dom.mjs";
import { zodResolver } from "@hookform/resolvers/zod";
import { createTranslator } from "use-intl";
import { backupSubject } from "../lib/backups/backup-subject.js";
import { attachedApplication } from "../lib/backups/database-availability.js";
import { filterDatabases } from "../lib/backups/filter-databases.js";
import { applicationStagingResponseSchema, stagingRunActive } from "../lib/schemas/application-staging.js";
import { databaseBackupTargetsResponseSchema, restoresResponseSchema } from "../lib/schemas/backup.js";
import { databaseSchema } from "../lib/schemas/database.js";
import { operationHref } from "../lib/operations/href.js";
import { queueText, jobLabel } from "../lib/operations/queue-line.js";
import { operationSchema, operationsResponseSchema, isActive } from "../lib/schemas/operation.js";
import { phpCommonSettingsFormSchema } from "../lib/schemas/php.js";

installDom();
const { createElement } = await import("react");
const { cleanup, render, renderHook, screen, fireEvent, act } = await import("@testing-library/react");
const { Providers, OperationsIndicator, usePoll, api } = await loadComponent("tests/support/operations-harness.jsx", {
  "@/lib/api/client": "tests/support/operations-client-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "next/navigation": "tests/support/next-navigation-stub.js",
  sonner: "tests/support/sonner-stub.js",
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  globalThis.__toasts = [];
  api.get.mock.resetCalls();
});

const dictionaries = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

const app = { type: "application", id: 3, name: "qa-memos" };

test("each job links to its own screen, and an application screen needs Applications access", () => {
  const can = { canOpenApplications: true };
  assert.equal(operationHref({ kind: "backup", subject: app }, can), "/applications/3/backups");
  assert.equal(operationHref({ kind: "restore", subject: { type: "database", id: 7 } }, can), "/backups");
  assert.equal(operationHref({ kind: "deployment", subject: app }, can), "/applications/3/deployment");
  assert.equal(operationHref({ kind: "database_import", subject: { type: "database", id: 7 } }, can), "/databases/7");
  assert.equal(operationHref({ kind: "runtime_install", subject: { type: "server", id: null, name: "Node.js 22" } }, can), "/node");
  assert.equal(operationHref({ kind: "runtime_install", subject: { type: "server", id: null, name: "PHP 8.3" } }, can), "/php");
  assert.equal(operationHref({ kind: "panel_update", subject: null }, can), "/admin/panel-update");
  assert.equal(operationHref({ kind: "backup", subject: app }, { canOpenApplications: false }), null);
  assert.equal(operationHref({ kind: "something_new", subject: app }, can), null);
});

test("a job kind added later still parses, and only waiting/running count as active", () => {
  const parsed = operationsResponseSchema.parse({ operations: [{ kind: "future_kind", id: 1, state: "running" }], meta: { running: 1, hours: null } });
  assert.equal(parsed.operations[0].kind, "future_kind");
  assert.equal(isActive({ state: "waiting" }), true);
  assert.equal(isActive({ state: "done" }), false);
  assert.equal(isActive({ state: "failed" }), false);
});

const en = dictionaries.en.operations;

const t = createTranslator({ locale: "en", messages: en });

const waiting = (extra) => ({ kind: "application_install", id: 2, state: "waiting", subject: { type: "application", id: 9, name: "phpMyAdmin" }, ...extra });

test("a waiting job says how many jobs are ahead, and 1 reads as next", () => {
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: null })).place, "Starts next");
  assert.equal(queueText(t, waiting({ queue_position: 3, waiting_for: null })).place, "2 jobs ahead");
  const running = { kind: "application_install", subject: { name: "n8n" }, started_at: null };
  assert.equal(queueText(t, waiting({ queue_position: 2, waiting_for: running })).place, "2 jobs ahead");
  assert.equal(queueText(t, waiting({ queue_position: 2, waiting_for: null })).place, "1 job ahead");
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: running })).place, "Starts next");
  assert.equal(queueText(t, waiting({ queue_position: null, waiting_for: null })).place, null);
});

test("the queue names the running job only when its subject is visible", () => {
  const holder = { kind: "application_install", subject: { type: "application", id: 4, name: "n8n" }, started_at: "03-12-2026 08:00:00" };
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: holder })).behind, "Now running: Application install · n8n");
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: { ...holder, subject: null } })).behind, "Another job is running");
  assert.equal(queueText(t, waiting({ queue_position: 1, waiting_for: null })).behind, null);
  assert.equal(jobLabel(t, { kind: "runtime_install", subject: { name: "PHP 8.3" } }), "Software install · PHP 8.3");
});

test("queue positions survive parsing even when the running job is hidden", () => {
  const row = operationSchema.parse(waiting({ queue_position: 2, waiting_for: { kind: "backup", subject: null, started_at: "03-12-2026 08:00:00" } }));
  assert.equal(row.queue_position, 2);
  assert.equal(row.waiting_for.subject, null);
});

test("the queue strings exist in every locale with their placeholders", () => {
  for (const locale of locales) {
    const q = dictionaries[locale].operations.queue;
    for (const key of Object.keys(en.queue)) {
      assert.ok(q?.[key], `${locale} queue.${key}`);
      for (const name of en.queue[key].match(/\{\w+\}/g) ?? []) assert.ok(q[key].includes(name), `${locale} queue.${key} keeps ${name}`);
      if (locale !== "en") assert.notEqual(q[key], en.queue[key], `${locale} queue.${key} is still English`);
    }
  }
});

test("PHP settings: empty means unchanged, and values follow the API's rules", () => {
  const ok = phpCommonSettingsFormSchema.safeParse({ memory_limit: "512M", upload_max_filesize: "", max_execution_time: "120", max_input_time: "-1", max_input_vars: "" });
  assert.equal(ok.success, true);
  assert.equal(phpCommonSettingsFormSchema.safeParse({ memory_limit: "512MB", upload_max_filesize: "", max_execution_time: "", max_input_time: "", max_input_vars: "" }).success, false);
  assert.equal(phpCommonSettingsFormSchema.safeParse({ memory_limit: "", upload_max_filesize: "", max_execution_time: "9999", max_input_time: "", max_input_vars: "" }).success, false);
  assert.equal(phpCommonSettingsFormSchema.safeParse({ memory_limit: "", upload_max_filesize: "", max_execution_time: "", max_input_time: "", max_input_vars: "50" }).success, false);
});

test("PHP settings: a wrong number names the allowed range in the reader's language", async () => {
  const blank = { memory_limit: "", upload_max_filesize: "", max_execution_time: "", max_input_time: "", max_input_vars: "" };
  const messages = (values) => phpCommonSettingsFormSchema.safeParse({ ...blank, ...values }).error.issues.map((i) => i.message);
  const validation = dictionaries.en.validation;
  assert.deepEqual(messages({ max_execution_time: "9999" }), ["rangeSeconds3600"]);
  assert.deepEqual(messages({ max_input_time: "-5" }), ["rangeInputTime"]);
  assert.deepEqual(messages({ max_input_vars: "50" }), ["rangeInputVars"]);
  assert.deepEqual(messages({ max_execution_time: "abc", max_input_vars: "1.5" }), ["integer", "integer"]);
  // The resolver reports the first branch's error for a failed union.
  const shown = await zodResolver(phpCommonSettingsFormSchema)({ ...blank, max_input_time: "abc" }, undefined, { fields: {} });
  assert.equal(shown.errors.max_input_time.message, "integer");
  for (const key of ["rangeSeconds3600", "rangeInputTime", "rangeInputVars", "integer"]) assert.ok(validation[key], key);
});

test("staging runs preserve errors and distinguish queued work from completion", () => {
  const parsed = applicationStagingResponseSchema.parse({
    staging: null,
    latest_run: { id: 7, kind: "push", mode: "files", backup: false, status: "failed", error: { message: "Backup failed", code: "staging_failed" }, error_status: 409, backup_id: null },
  });
  assert.equal(parsed.latest_run.error.message, "Backup failed");
  assert.equal(stagingRunActive({ status: "queued" }), true);
  assert.equal(stagingRunActive({ status: "succeeded" }), false);
});

test("a standalone database can have no backup target", () => {
  const parsed = databaseBackupTargetsResponseSchema.parse({
    backup_targets: [
      { database_id: 4, database_name: "shop", database_engine: "mariadb", backup_target: null, last_backup: null },
    ],
    meta: { total: 1 },
  });
  assert.equal(parsed.backup_targets[0].backup_target, null);
});

test("standalone database restores retain their subject and filter choices", () => {
  const parsed = restoresResponseSchema.parse({
    restores: [{ id: 5, application_id: null, database_id: 6, database_name: "qa_small", database_engine: "mariadb", type: "database", status: "succeeded" }],
  });
  assert.deepEqual(backupSubject(parsed.restores[0]), { kind: "database", name: "qa_small", href: "/databases/6?tab=backups", archived: false });
  assert.deepEqual(filterDatabases([{ database: { id: 6, name: "qa_small" } }], { id: "9", name: "gone" }), [{ id: 6, name: "qa_small" }, { id: "9", name: "gone" }]);
});

// View-only roles cannot access the separate application picker.
test("the database list names the attached application from the list itself", () => {
  assert.equal(attachedApplication({ application_id: null }, []), null);
  assert.deepEqual(attachedApplication({ application_id: 19, application_name: "akaunting" }, []), { id: 19, name: "akaunting" });
  assert.deepEqual(attachedApplication({ application_id: 19, application_name: null }, [{ id: 19, name: "renamed" }]), { id: 19, name: "renamed" });
  assert.deepEqual(attachedApplication({ application_id: 7 }, []), { id: 7, name: null });
  assert.equal(databaseSchema.parse({ id: 1, name: "x", engine: "mariadb", application_id: 19, application_name: "akaunting" }).application_name, "akaunting");
});

const deployment = { kind: "deployment", id: 1, state: "running", subject: { type: "application", id: 3, name: "Shop" } };

async function showJobs(rows, canOpenApplications = false) {
  api.get.mock.mockImplementation(async () => ({ data: { operations: rows } }));
  await act(async () => {
    render(createElement(OperationsIndicator, { canOpenApplications }), { wrapper: Providers });
  });
}

async function openJobs(name) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name })));
}

async function refreshJobs() {
  await act(async () => fireEvent(document, new Event("visibilitychange")));
}

test("slow active jobs polls skip timer and visibility ticks and recover after a 422", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  await showJobs([deployment]);
  const slow = Promise.withResolvers();
  api.get.mock.mockImplementationOnce(() => slow.promise);
  await act(async () => context.mock.timers.tick(5000));
  assert.ok(api.get.mock.calls[1].arguments[1].params.finished_after);
  await act(async () => context.mock.timers.tick(15000));
  await refreshJobs();
  assert.equal(api.get.mock.callCount(), 2);

  await act(async () => slow.reject({ response: { status: 422 } }));
  await act(async () => context.mock.timers.tick(5000));
  assert.equal(api.get.mock.callCount(), 3);
  assert.deepEqual(api.get.mock.calls[2].arguments[1].params, { active: 1 });
});

test("a slow jobs history request survives menu toggles without overlapping the next poll", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  await showJobs([]);
  const slow = Promise.withResolvers();
  const history = context.mock.fn(() => slow.promise);
  api.get.mock.mockImplementation((_path, { params }) => params?.active ? { data: { operations: [] } } : history());
  await openJobs("Background jobs");
  await act(async () => context.mock.timers.tick(15000));
  await openJobs("Background jobs");
  await openJobs("Background jobs");
  assert.equal(history.mock.callCount(), 1);

  await act(async () => slow.resolve({ data: { operations: [deployment] } }));
  assert.ok(screen.getByText("Deployment · Shop"));
  await act(async () => context.mock.timers.tick(5000));
  assert.equal(history.mock.callCount(), 2);
});

test("a job that disappears during a menu poll is announced from fresh history without a parallel request", async () => {
  await showJobs([deployment]);
  const slow = Promise.withResolvers();
  api.get.mock.mockImplementationOnce(() => slow.promise);
  await openJobs("1 job running");
  api.get.mock.mockImplementation(async (_path, { params }) => ({
    data: { operations: params?.active ? [] : [{ ...deployment, state: "done" }] },
  }));
  await refreshJobs();
  assert.equal(api.get.mock.callCount(), 3);
  await act(async () => slow.resolve({ data: { operations: [deployment] } }));
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: "Deployment · Shop finished" }]);
});

test("the jobs menu shows an empty history when nothing ran", async () => {
  await showJobs([]);
  await openJobs("Background jobs");
  assert.ok(screen.getByText("No jobs in the last 24 hours."));
  assert.equal(screen.queryByRole("listitem"), null);
});

test("the active count excludes finished work and the queue follows the running job", async () => {
  const next = waiting({ queue_position: 1, waiting_for: deployment });
  const later = { ...waiting({ queue_position: 3 }), id: 4, subject: { type: "application", id: 4, name: "Blog" } };
  const failed = { kind: "sync", id: 5, state: "failed", finished_at_human: "an hour ago" };
  await showJobs([later, failed, next, deployment], true);
  await openJobs("3 jobs running");
  const rows = screen.getAllByRole("listitem");
  assert.equal(rows.length, 4);
  assert.match(rows[0].textContent, /Deployment · Shop.*Running/);
  assert.match(rows[1].textContent, /phpMyAdmin.*Waiting to start · Starts next/);
  assert.match(rows[1].textContent, /Now running: Deployment · Shop/);
  assert.match(rows[2].textContent, /Blog.*2 jobs ahead/);
  assert.match(rows[3].textContent, /Server sync.*Failed an hour ago/);
  assert.ok(screen.getByText("Last 24 hours"));
  assert.equal(screen.getByRole("link", { name: /^Deployment · Shop/ }).getAttribute("href"), "/applications/3/deployment");
  assert.deepEqual(globalThis.__toasts ?? [], []);
});

test("a viewer without application access sees progress without a link or a hidden job name", async () => {
  await showJobs([waiting({ queue_position: 1, waiting_for: { kind: "backup", subject: null } })]);
  await openJobs("1 job running");
  assert.ok(screen.getByText("Application install · phpMyAdmin"));
  assert.ok(screen.getByText("Another job is running"));
  assert.equal(screen.queryByRole("link"), null);
  assert.equal(screen.queryByText(/Backup/), null);
});

test("a completed job is announced just once across overlapping updates", async () => {
  const jobs = [deployment];
  await showJobs(jobs, true);
  jobs[0] = { ...deployment, state: "done" };
  await refreshJobs();
  await refreshJobs();
  assert.ok(screen.getByRole("button", { name: "Background jobs" }));
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: "Deployment · Shop finished" }]);
});

test("a failed job is not announced twice on the page already following it", async () => {
  window.history.replaceState(null, "", "/applications/3/deployment");
  const jobs = [deployment];
  await showJobs(jobs, true);
  jobs[0] = { ...deployment, state: "failed", finished_at_human: "just now" };
  await refreshJobs();
  await openJobs("Background jobs");
  assert.ok(screen.getByText("Failed just now"));
  assert.deepEqual(globalThis.__toasts ?? [], []);
});

test("jobs that disappear from the active list are checked in history before reporting failure", async () => {
  await showJobs([deployment]);
  api.get.mock.mockImplementation(async (_path, { params }) => ({
    data: { operations: params?.active ? [] : [{ ...deployment, state: "failed" }] },
  }));
  await refreshJobs();
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "Deployment · Shop failed" }]);
});

test("polling waits for the previous reply and backs off after a slow response", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const first = Promise.withResolvers();
  const poll = context.mock.fn(() => false);
  poll.mock.mockImplementationOnce(() => first.promise);
  const { unmount } = renderHook(() => usePoll(poll, { every: 100 }));
  context.mock.timers.tick(100);
  assert.equal(poll.mock.callCount(), 1);
  context.mock.timers.tick(500);
  assert.equal(poll.mock.callCount(), 1);
  first.resolve();
  await first.promise;
  context.mock.timers.tick(999);
  assert.equal(poll.mock.callCount(), 1);
  context.mock.timers.tick(1);
  assert.equal(poll.mock.callCount(), 2);
  await Promise.resolve();
  context.mock.timers.tick(1000);
  assert.equal(poll.mock.callCount(), 2);
  unmount();
});
