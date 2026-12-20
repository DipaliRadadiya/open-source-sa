import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, beforeEach, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync(new URL("../messages/en.json", import.meta.url), "utf8"));
const { common, backups } = messages;
let ui, navigation, requests, reply;

before(async () => {
  const stubs = {
    "@/lib/api/client": "tests/support/backups-api-stub.js",
    "@/lib/api/environment": "tests/support/restore-api-stub.js",
    "@/lib/api/files": "tests/support/restore-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  };
  ui = await loadComponent("tests/support/application-backups-harness.jsx", {
    ...stubs,
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  });
  navigation = await loadComponent("tests/support/backups-navigation-harness.js", stubs);
});

beforeEach(() => {
  globalThis.__toasts = [];
  requests = [];
  reply = () => ({ data: {} });
  globalThis.__backupRequest = async (...args) => {
    requests.push(args);
    return reply(...args);
  };
});

afterEach(() => {
  cleanup();
  delete globalThis.__backupRequest;
  delete globalThis.__restoreApi;
  delete globalThis.__toasts;
});

function show(Component, props) {
  const tree = (values) => createElement(ui.BackupsHarness, { messages }, createElement(Component, values));
  const view = render(tree(props));
  return { ...view, rerender: (next) => view.rerender(tree({ ...props, ...next })) };
}

// ConfirmDialog ignores clicks for the first 400 ms after it opens.
const settle = () => delay(450);

describe("File and environment versions", () => {
  let calls, closes, restored, answer;

  beforeEach(() => {
    calls = [];
    closes = [];
    restored = [];
    answer = () => ({ environment: { raw: "APP_ENV=production" } });
    globalThis.__restoreApi = {
      restoreEnvironment: async (...args) => {
        calls.push({ name: "restoreEnvironment", args });
        return answer();
      },
      restoreFileContent: async (...args) => {
        calls.push({ name: "restoreFileContent", args });
        return answer();
      },
    };
  });

  const BACKUPS = [
    { name: ".env.bak-20261120-101500", created_at: "20-11-2026 10:15:00" },
    { name: ".env.bak-20261119-093000", created_at: "19-11-2026 09:30:00" },
  ];

  const KINDS = [
    {
      label: "environment",
      m: messages.applications.environment,
      Dialog: () => ui.RestoreBackupDialog,
      props: { appId: 5 },
      api: "restoreEnvironment",
      sent: (backup, safetyCopy) => [5, { backup, restart: false, safetyCopy }],
    },
    {
      label: "file",
      m: messages.applications.files,
      Dialog: () => ui.RestoreFileBackupDialog,
      props: { appId: 5, path: "public_html/index.php" },
      api: "restoreFileContent",
      sent: (backup, safetyCopy) => [5, "public_html/index.php", backup, { safetyCopy }],
    },
  ];

  function mount(kind, props = {}) {
    return show(kind.Dialog(), {
      ...kind.props,
      backups: BACKUPS,
      open: true,
      onOpenChange: (next) => closes.push(next),
      onRestored: (...args) => restored.push(args),
      ...props,
    });
  }

  const restoreButton = (kind) => screen.getByRole("button", { name: kind.m.restore.action });
  const option = (i) => screen.getAllByRole("radio")[i];

  for (const kind of KINDS) {
    test(`${kind.label}: lists every backup; Restore stays off until one is picked`, () => {
      mount(kind);
      assert.ok(screen.getByText(kind.m.restore.title));
      assert.equal(screen.getAllByRole("radio").length, 2);
      assert.equal(restoreButton(kind).disabled, true);
      fireEvent.click(option(1));
      assert.equal(option(1).getAttribute("aria-checked"), "true");
      assert.equal(option(0).getAttribute("aria-checked"), "false");
      assert.equal(restoreButton(kind).disabled, false);
    });

    test(`${kind.label}: restoring sends the picked backup with a safety copy, then closes`, async () => {
      mount(kind);
      fireEvent.click(option(1));
      await settle();
      fireEvent.click(restoreButton(kind));
      await waitFor(() => assert.deepEqual(closes, [false]));
      assert.deepEqual(calls, [{ name: kind.api, args: kind.sent(BACKUPS[1].name, true) }]);
      assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: kind.m.restore.done }]);
      assert.equal(restored.length, 1);
    });

    test(`${kind.label}: turning the safety copy off says so and sends it`, async () => {
      mount(kind);
      assert.ok(screen.getByText(kind.m.restore.subtitle));
      fireEvent.click(screen.getByRole("switch", { name: common.keepFileCopy }));
      assert.ok(screen.getByText(kind.m.restore.subtitleNoCopy));
      assert.ok(screen.getByText(common.keepFileCopyOff));
      fireEvent.click(option(0));
      await settle();
      fireEvent.click(restoreButton(kind));
      await waitFor(() => assert.equal(calls.length, 1));
      assert.deepEqual(calls[0].args, kind.sent(BACKUPS[0].name, false));
    });

    test(`${kind.label}: a refused restore shows the API's reason and keeps the dialog open`, async () => {
      answer = () => {
        throw { response: { status: 422, data: { message: "That backup is gone." } } };
      };
      mount(kind);
      fireEvent.click(option(0));
      await settle();
      fireEvent.click(restoreButton(kind));
      await waitFor(() => assert.equal(globalThis.__toasts.length, 1));
      assert.equal(globalThis.__toasts[0].kind, "error");
      assert.match(globalThis.__toasts[0].message, /That backup is gone\./);
      assert.deepEqual(closes, []);
      assert.equal(restored.length, 0);
      await waitFor(() => assert.equal(restoreButton(kind).disabled, false));
    });

    test(`${kind.label}: cannot be closed while the restore runs`, async () => {
      let finish;
      answer = () => new Promise((resolve) => (finish = resolve));
      mount(kind);
      fireEvent.click(option(0));
      await settle();
      fireEvent.click(restoreButton(kind));
      await waitFor(() => assert.equal(calls.length, 1));
      fireEvent.click(screen.getByRole("button", { name: kind.m.cancel }));
      fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
      assert.deepEqual(closes, []);
      await act(async () => finish({}));
      await waitFor(() => assert.deepEqual(closes, [false]));
    });

    test(`${kind.label}: closing forgets the pick and turns the safety copy back on`, async () => {
      const view = mount(kind);
      fireEvent.click(option(0));
      fireEvent.click(screen.getByRole("switch", { name: common.keepFileCopy }));
      fireEvent.click(screen.getByRole("button", { name: kind.m.cancel }));
      assert.deepEqual(closes, [false]);
      view.rerender({ open: false });
      view.rerender({ open: true });
      await waitFor(() => assert.equal(restoreButton(kind).disabled, true));
      assert.equal(screen.getByRole("switch", { name: common.keepFileCopy }).getAttribute("aria-checked"), "true");
    });
  }

  test("environment: the row shows the date and the file name under it", () => {
    mount(KINDS[0]);
    assert.match(option(0).textContent, /\.env\.bak-20261120-101500/);
    assert.match(option(0).textContent, /2026/);
  });

  test("file: the row shows the date; the file name is in a hover hint", async () => {
    mount(KINDS[1]);
    assert.doesNotMatch(option(0).textContent, /\.env\.bak/);
    assert.match(option(0).textContent, /2026/);
    const date = within(option(0)).getByText(/2026/);
    fireEvent.pointerMove(date, { pointerType: "mouse" });
    assert.ok((await screen.findAllByText(BACKUPS[0].name)).length > 0);
  });

  test("file: onRestored gets no arguments; the file editor reloads on its own", async () => {
    mount(KINDS[1]);
    fireEvent.click(option(0));
    await settle();
    fireEvent.click(restoreButton(KINDS[1]));
    await waitFor(() => assert.equal(restored.length, 1));
    assert.deepEqual(restored, [[]]);
  });

  test("environment: an answer without an environment passes null", async () => {
    answer = () => ({});
    mount(KINDS[0]);
    fireEvent.click(option(0));
    await settle();
    fireEvent.click(restoreButton(KINDS[0]));
    await waitFor(() => assert.equal(restored.length, 1));
    assert.deepEqual(restored, [[null]]);
  });

  test("a backup with no readable date shows its file name", () => {
    const odd = [{ name: ".env.bak-old", created_at: null }];
    mount(KINDS[0], { backups: odd });
    assert.match(option(0).textContent, /\.env\.bak-old/);
    cleanup();
    mount(KINDS[1], { backups: odd });
    assert.equal(option(0).textContent, ".env.bak-old");
  });

  test("environment: the restart choice appears only when the app needs it, ticked, and is sent", async () => {
    mount(KINDS[0]);
    assert.equal(screen.queryByRole("checkbox"), null);
    cleanup();
    mount(KINDS[0], { requiresRestart: true });
    const box = screen.getByRole("checkbox", { name: messages.applications.environment.restore.restart });
    // Running containers keep their old environment until restarted.
    assert.equal(box.getAttribute("aria-checked"), "true");
    fireEvent.click(option(0));
    await settle();
    fireEvent.click(restoreButton(KINDS[0]));
    await waitFor(() => assert.equal(calls.length, 1));
    assert.deepEqual(calls[0].args, [5, { backup: BACKUPS[0].name, restart: true, safetyCopy: true }]);
    assert.deepEqual(restored, [[{ raw: "APP_ENV=production" }]]);
  });

  test("environment: unticked by hand, restart is not sent", async () => {
    mount(KINDS[0], { requiresRestart: true });
    fireEvent.click(screen.getByRole("checkbox", { name: messages.applications.environment.restore.restart }));
    fireEvent.click(option(0));
    await settle();
    fireEvent.click(restoreButton(KINDS[0]));
    await waitFor(() => assert.equal(calls.length, 1));
    assert.deepEqual(calls[0].args, [5, { backup: BACKUPS[0].name, restart: false, safetyCopy: true }]);
  });

  test("environment: closing puts restart back to ticked", async () => {
    const view = mount(KINDS[0], { requiresRestart: true });
    fireEvent.click(screen.getByRole("checkbox", { name: messages.applications.environment.restore.restart }));
    fireEvent.click(screen.getByRole("button", { name: messages.applications.environment.cancel }));
    view.rerender({ open: false });
    view.rerender({ open: true });
    await waitFor(() =>
      assert.equal(
        screen.getByRole("checkbox", { name: messages.applications.environment.restore.restart }).getAttribute("aria-checked"),
        "true",
      ),
    );
  });
});

const application = { id: 8, name: "Shop", domain: "shop.example" };
const destination = { id: 3, name: "Offsite" };
const target = {
  enabled: true,
  storage_destination_id: destination.id,
  storage_destination_name: destination.name,
  type: "full",
  type_title: "Files and database",
  retention_count: 14,
  frequency: "hourly",
  frequency_title: "Every hour",
  schedule_time: "03:25",
  file_excludes: ["cache"],
  database_excludes: ["sessions"],
};
const archive = {
  id: 42,
  application_id: application.id,
  application_name: application.name,
  application_domain: application.domain,
  storage_destination_name: destination.name,
  type: "full",
  type_title: "Files and database",
  status: "verified",
  created_at_human: "yesterday",
  size_bytes: 16 * 1024 * 1024,
};
const failed = { ...archive, id: 43, status: "failed", reason_title: "The storage server was unreachable." };
const options = {
  default_frequency: "daily",
  frequencies: [
    { value: "manual", label: "Manual only", time: null },
    { value: "daily", label: "Daily", time: "time" },
    { value: "hourly", label: "Every hour", time: "minute" },
  ],
  types: [
    { value: "full", label: "Files and database", family: "hosted" },
    { value: "filesystem", label: "Files only", family: "hosted" },
    { value: "database", label: "Database only", family: "hosted" },
    { value: "volumes_config", label: "Volumes and config", family: "container" },
    { value: "volumes", label: "Volumes", family: "container" },
    { value: "config", label: "Compose and config", family: "container" },
  ],
  retention: { min: 1, max: 365 },
};
const button = (name) => screen.getByRole("button", { name });

describe("Coverage and setup", () => {
  const rows = [
    { application, target, state: "failing", lastBackup: failed },
    { application: { id: 9, name: "Blog", domain: "blog.example" }, target: null, state: "unprotected" },
  ];

  function checkViewerCoverage(Component) {
    show(Component, { rows, options, canManage: false, scheduleTimezone: "UTC" });
    assert.ok(screen.getByText(backups.coverage.status.failing));
    assert.ok(screen.getByText(/Schedule · UTC/));
    assert.ok(screen.getByText(/:25 past each hour/));
    assert.ok(screen.getByRole("link", { name: application.name }));
    assert.ok(screen.getByRole("link", { name: "Blog" }));
    assert.equal(screen.queryByRole("button", { name: backups.coverage.runBackup }), null);
    assert.equal(screen.queryByRole("button", { name: backups.coverage.setUpShort }), null);
  }

  test("the coverage table shows viewers the schedule and failure without setup or run actions", () => {
    checkViewerCoverage(ui.CoverageTable);
    assert.ok(screen.getByRole("img", { name: "failed" }));
  });

  test("coverage cards show viewers the failed run without setup or run actions", () => {
    checkViewerCoverage(ui.CoverageCards);
    assert.ok(screen.getByText(backups.history.statuses.failed));
  });

  test("a running restore explains why the application cannot be backed up", async () => {
    const view = show(ui.CoverageTable, { rows, options, canManage: true, restoringId: application.id });
    const run = button(backups.coverage.runBackup);
    assert.equal(run.disabled, true);
    fireEvent.focus(run.parentElement);
    assert.equal((await screen.findByRole("tooltip")).textContent, backups.application.restoreRunning);
    assert.equal(button(backups.coverage.setUpShort).disabled, false);
    view.rerender({ restoringId: null });
    assert.equal(button(backups.coverage.runBackup).disabled, false);
  });

  test("starting a backup disables repeat clicks until the worker reports a new run", async () => {
    const labels = messages.applications.backups;
    const view = show(ui.BackupCard, {
      applicationId: application.id, application, target, backups: [failed], canManage: true, href: "/applications/8/backups",
    });
    assert.ok(screen.getByText("Failed yesterday"));
    assert.ok(screen.getByText("The last 14 backups"));
    assert.ok(screen.getByText(destination.name));
    fireEvent.click(button(labels.backUpNow));
    assert.ok(await screen.findByText(labels.queuedNote));
    assert.equal(button(labels.starting).disabled, true);
    assert.deepEqual(requests, [["POST", "/applications/8/backups"]]);
    view.rerender({ backups: [{ ...archive, id: 44, status: "running" }, failed] });
    assert.ok(screen.getByText(labels.runningNote));
    assert.equal(button(labels.starting).disabled, true);
    view.rerender({ backups: [{ ...archive, id: 44 }, failed] });
    assert.equal(button(labels.backUpNow).disabled, false);
  });

  test("deleting a newly observed backup does not requeue it on the overview", async () => {
    const labels = messages.applications.backups;
    const view = show(ui.BackupCard, {
      applicationId: application.id, target, backups: [], canManage: true, href: "/applications/8/backups",
    });
    fireEvent.click(button(labels.backUpNow));
    assert.ok(await screen.findByText(labels.queuedNote));
    view.rerender({ backups: [archive] });
    assert.equal(button(labels.backUpNow).disabled, false);
    view.rerender({ backups: [] });
    assert.ok(!screen.queryByText(labels.queuedNote));
    assert.equal(button(labels.backUpNow).disabled, false);
  });

  test("overview coverage follows the latest regular backup without hiding the schedule or overriding running and paused states", () => {
    const labels = messages.applications.backups;
    const scheduled = { ...target, next_run_at_human: "in an hour" };
    const view = show(ui.BackupCard, {
      applicationId: application.id, target: scheduled, href: "/applications/8/backups",
      backups: [{ ...archive, id: 44, is_safety: true }, failed, archive],
    });
    assert.equal(screen.queryByText(backups.coverage.status.failing)?.dataset.variant, "destructive");
    assert.ok(screen.getByText("Failed yesterday"));
    assert.ok(screen.getByText(scheduled.next_run_at_human));
    assert.ok(!screen.queryByText(labels.state.protected));

    view.rerender({ backups: [{ ...failed, is_safety: true }, archive] });
    assert.ok(screen.getByText(labels.state.protected));
    assert.ok(!screen.queryByText("Failed yesterday"));
    view.rerender({ backups: [{ ...archive, id: 44, status: "running" }, failed] });
    assert.ok(screen.getByText(labels.state.running));
    for (const change of [{ enabled: false }, { frequency: "manual" }]) {
      view.rerender({ target: { ...scheduled, ...change }, backups: [failed] });
      assert.ok(screen.getByText(labels.state.paused));
      assert.ok(!screen.queryByText(labels.nextRun));
    }
  });

  const setup = { open: true, applicationId: application.id, applicationName: application.name, destinations: [destination], options };

  test("a Docker application without volumes explains the unavailable choice and offers config instead", async () => {
    show(ui.SetupBackupsDialog, { ...setup, servingProfile: "docker", hasVolumes: false });
    const volumes = screen.getByRole("radio", { name: "Volumes" });
    assert.equal(volumes.disabled, true);
    assert.ok(screen.getByText(backups.form.noVolumes.blocked));
    assert.equal(screen.queryByRole("radio", { name: "Files only" }), null);
    assert.equal(screen.getByRole("radio", { name: "Compose and config" }).disabled, false);
    await waitFor(() => assert.equal(screen.getByRole("radio", { name: "Volumes and config" }).getAttribute("aria-checked"), "true"));
  });

  test("lowering retention warns only about backups that would actually be deleted", () => {
    show(ui.SetupBackupsDialog, { ...setup, target, keptCount: 6 });
    const retention = screen.getByRole("textbox", { name: /Backups to keep/ });
    fireEvent.change(retention, { target: { value: "7" } });
    assert.equal(screen.queryByText(/deleted as soon as you save/), null);
    fireEvent.change(retention, { target: { value: "3" } });
    assert.ok(screen.getByText("The 3 oldest backups will be deleted as soon as you save."));
    assert.deepEqual(requests, []);
  });

  test("a schedule due immediately offers Done rather than a duplicate manual backup", async () => {
    reply = () => ({ data: { backup_target: { is_due: true } } });
    show(ui.SetupBackupsDialog, setup);
    fireEvent.click(button(backups.setup.submit));
    assert.ok(await screen.findByText(backups.setup.savedFirstSoon));
    assert.ok(screen.getByText("Backups are on for Shop"));
    assert.ok(button(backups.setup.done));
    assert.equal(screen.queryByRole("button", { name: backups.setup.backUpNow }), null);
    assert.deepEqual(requests, [["PUT", "/applications/8/backup-target", {
      storage_destination_id: 3, retention_count: 7, frequency: "daily", schedule_time: "02:00",
      type: "full", enabled: true, file_excludes: [], database_excludes: [],
    }]]);
  });
});

describe("Backup history", () => {
  const history = {
    applications: [application], backups: [failed, archive],
    counts: { total: 2, verified: 1, failed: 1, running: 0 },
  };

  test("the type filters offer Docker backups even on pages with no container rows", async () => {
    for (const [Component, props, label] of [
      [ui.BackupsHistory, history, backups.history.columns.type],
      [ui.RestoresList, { restores: [] }, backups.restores.columns.type],
      [navigation.ArchivedBackups, { backups: [] }, backups.history.columns.type],
      [navigation.CoverageCard, { coverage: { rows: [], total: 0, protected: 0 }, destinations: [] }, backups.coverage.columns.type],
    ]) {
      const view = show(Component, props);
      fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "ArrowDown" });
      const options = within(await screen.findByRole("listbox")).getAllByRole("option").map((item) => item.textContent);
      for (const type of ["Files and database", "Volumes, compose and config", "Volumes", "Compose and config"]) {
        assert.ok(options.includes(type), `${Component.name}: missing ${type}`);
      }
      view.unmount();
    }
  });

  test("viewers can read the failure and safety badge but have no archive actions", () => {
    show(ui.BackupsHistory, {
      ...history, canRestore: false, canRun: false, backups: [failed, { ...archive, is_safety: true, has_database: false }],
    });
    const table = within(screen.getByRole("table"));
    assert.ok(table.getByText(failed.reason_title));
    assert.ok(table.getByText(backups.history.safetyBadge));
    assert.ok(table.getByText(backups.history.types.filesystem));
    for (const label of [backups.history.retry, backups.history.restoreShort, backups.download.label, backups.history.delete.action]) {
      assert.equal(screen.queryByRole("button", { name: label }), null);
    }
    assert.equal(screen.queryByRole("checkbox"), null);
  });

  test("only a stored archive offers its short filename and copies the full value", async () => {
    const uid = "ab12cd34-backup.tar.gz";
    const copied = [];
    navigator.clipboard = { writeText: async (value) => copied.push(value) };
    try {
      show(ui.BackupsHistoryTable, {
        backups: [{ ...archive, uid }, { ...failed, uid: "unwritten.tar.gz" }], showSite: false,
      });
      assert.ok(screen.getByText("ab12cd34…"));
      assert.equal(screen.queryByText(/unwritte/), null);
      await act(async () => fireEvent.click(button(backups.history.copyUid)));
      assert.deepEqual(copied, [uid]);
    } finally {
      delete navigator.clipboard;
    }
  });

  test("the destination column distinguishes an omitted field from a known missing destination", () => {
    const column = { name: backups.history.columns.destination };
    const view = show(ui.BackupsHistoryTable, { backups: [{ ...archive, storage_destination_name: undefined }] });
    assert.equal(screen.queryByRole("columnheader", column), null);
    view.rerender({ backups: [{ ...archive, storage_destination_name: null }] });
    assert.ok(screen.getByRole("columnheader", column));
    assert.ok(screen.getByRole("cell", { name: "—" }));
  });

  test("only the latest failure can be retried, after confirming the site and upload size", async () => {
    const view = show(ui.BackupsHistory, { ...history, canRun: true, newest: { "application:8": 44 } });
    assert.equal(screen.queryByRole("button", { name: backups.history.retry }), null);
    view.rerender({ newest: { "application:8": 43 } });
    const table = within(screen.getByRole("table"));
    fireEvent.click(table.getByRole("button", { name: backups.history.retry }));
    const dialog = screen.getByRole("alertdialog", { name: "Start a new backup of Shop?" });
    assert.match(dialog.textContent, /16 MB/);
    assert.match(dialog.textContent, /does not retry the restore/);
    assert.deepEqual(requests, []);
    await settle();
    fireEvent.click(button(backups.history.retryConfirm.confirm));
    assert.ok(await screen.findByText(/Backup queued for Shop/));
    assert.deepEqual(requests, [["POST", "/backups/43/retry"]]);
    assert.equal(table.getByRole("button", { name: backups.history.retry }).disabled, true);
  });

  test("history forgets a deleted retry but keeps a filtered application's retry pending", async () => {
    const blog = { id: 9, name: "Blog", domain: "blog.example" };
    const other = { ...failed, id: 45, application_id: blog.id, application_name: blog.name, application_domain: blog.domain };
    const view = show(ui.BackupsHistory, {
      ...history, canRun: true, hasFilters: true, applications: [application, blog], backups: [failed],
    });
    const retry = () => within(screen.getByRole("table")).getByRole("button", { name: backups.history.retry });
    async function confirmRetry() {
      fireEvent.click(retry());
      await settle();
      await act(async () => fireEvent.click(button(backups.history.retryConfirm.confirm)));
    }

    await confirmRetry();
    assert.ok(await screen.findByText(/Backup queued for Shop\./));
    view.rerender({ backups: [other] });
    await confirmRetry();
    assert.ok(await screen.findByText(/Backup queued for Shop, Blog\./));
    assert.deepEqual(requests, [["POST", "/backups/43/retry"], ["POST", "/backups/45/retry"]]);

    view.rerender({ backups: [{ ...archive, id: 46 }, failed] });
    assert.ok(screen.getByText(/Backup queued for Blog\./));
    view.rerender({ backups: [failed] });
    assert.equal(retry().disabled, false);
    assert.ok(screen.getByText(/Backup queued for Blog\./));
    view.rerender({ backups: [other] });
    assert.equal(retry().disabled, true);
  });

  test("a stuck run can only be cleared when the API marks it clearable", () => {
    const running = { ...archive, status: "running", is_stale: true };
    const view = show(ui.BackupsHistoryTable, { backups: [running], canClear: true });
    assert.equal(screen.queryByRole("button", { name: backups.history.clear.action }), null);
    view.rerender({ backups: [{ ...running, clearable: true }] });
    assert.equal(button(backups.history.clear.action).disabled, false);
    view.rerender({ backups: [{ ...running, clearable: true }], canClear: false });
    assert.equal(screen.queryByRole("button", { name: backups.history.clear.action }), null);
  });

  test("deleting a safety copy requires confirmation and reports storage failures", async () => {
    const labels = backups.history.delete;
    reply = () => ({ data: { succeeded: [], failed: [{ id: 42, reason: "artifact" }] } });
    show(ui.BackupsHistoryTable, { backups: [{ ...archive, is_safety: true }], canDelete: true });
    fireEvent.click(screen.getByRole("checkbox", { name: labels.selectRow }));
    fireEvent.click(button(labels.action));
    const dialog = screen.getByRole("alertdialog", { name: "Delete this backup?" });
    assert.match(dialog.textContent, /safety copy taken automatically before a restore/);
    assert.deepEqual(requests, []);
    await settle();
    fireEvent.click(within(dialog).getByRole("button", { name: labels.confirm }));
    assert.ok(await screen.findByText(labels.failures.reason.artifact));
    assert.deepEqual(requests, [["DELETE", "/backups", { data: { ids: [42] } }]]);
    assert.ok(screen.getByRole("alertdialog"));
  });

  test("a download that needs preparation explains an empty response and offers a retry", async () => {
    reply = (method) => {
      if (method === "GET") throw { response: { status: 409, data: { reason: "prepare_required" } } };
      return { data: {} };
    };
    show(ui.DownloadBackupButton, { backup: archive, canDownload: true });
    fireEvent.click(button(backups.download.label));
    assert.ok(await screen.findByText(backups.download.prepare.startFailed));
    assert.deepEqual(requests, [["GET", "/backups/42/download"], ["POST", "/backups/42/download/prepare"]]);
    reply = () => ({ data: { download_preparation: { status: "preparing" } } });
    fireEvent.click(button(backups.download.prepare.tryAgain));
    assert.ok(await screen.findByText(backups.download.prepare.preparingTitle));
    assert.deepEqual(requests.at(-1), ["POST", "/backups/42/download/prepare"]);
  });
});

describe("Restoring a backup", () => {
  test("a files-only restore requires the exact domain and keeps the dialog open on refusal", async () => {
    const pending = Promise.withResolvers();
    reply = () => pending.promise;
    const closes = [];
    show(ui.RestoreDialog, { backup: { ...archive, has_database: false }, open: true, onOpenChange: (open) => closes.push(open) });
    assert.ok(screen.getByText(backups.restore.types.filesystem.label));
    assert.ok(screen.getByText(backups.restore.overwriteWarning));
    assert.equal(screen.queryByRole("radio"), null);
    const input = screen.getByRole("textbox", { name: common.typeToConfirm });
    assert.equal(button(backups.restore.submit).disabled, true);
    fireEvent.change(input, { target: { value: "other.example" } });
    assert.equal(button(backups.restore.submit).disabled, true);
    fireEvent.change(input, { target: { value: application.domain } });
    assert.equal(button(backups.restore.submit).disabled, false);
    await settle();
    fireEvent.click(button(backups.restore.submit));
    assert.deepEqual(requests, [["POST", "/backups/42/restore", { type: "filesystem", confirm: application.domain, safety_copy: true }]]);
    assert.equal(input.disabled, true);
    assert.equal(button(backups.restore.starting).disabled, true);
    assert.equal(button(common.cancel).disabled, true);
    await act(async () => pending.reject({ response: { status: 422, data: { message: "That archive is no longer available." } } }));
    assert.equal(screen.getByRole("alert").textContent, "That archive is no longer available.");
    assert.equal(button(backups.restore.submit).disabled, false);
    assert.deepEqual(closes, []);
  });

  test("opting out of a database safety copy replaces the undo promise and sends the choice", async () => {
    const database = { id: 7, name: "orders" };
    const labels = backups.database.restore;
    const started = [];
    reply = () => ({ data: { restore: { id: 25 } } });
    show(ui.RestoreDialog, {
      open: true, subject: "database", database, backup: { id: 51, type: "database", database_name: "old_orders" },
      onStarted: (restore) => started.push(restore),
    });
    assert.ok(screen.getByText(labels.overwriteWarning));
    assert.ok(screen.getByText(labels.safetyPromise));
    const safety = screen.getByRole("switch");
    assert.equal(safety.getAttribute("aria-checked"), "true");
    fireEvent.click(safety);
    assert.equal(screen.queryByText(labels.safetyPromise), null);
    assert.ok(screen.getByText(`${labels.overwriteWarning} ${labels.noCopyWarning}`));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: database.name } });
    await settle();
    fireEvent.click(button(labels.submit));
    await waitFor(() => assert.deepEqual(started, [{ id: 25 }]));
    assert.deepEqual(requests, [["POST", "/databases/7/backups/51/restore", { confirm: "orders", safety_copy: false }]]);
  });

  const restore = { id: 35, status: "succeeded", safety_backup_id: 29, type: "database", application_domain: application.domain };

  test("undo opens the exact safety copy with the previous restore scope selected", async () => {
    reply = () => ({ data: { backup: { ...archive, id: 29, is_safety: true } } });
    show(ui.ActiveRestore, { restore });
    fireEvent.click(button(backups.progress.undo));
    const dialog = await screen.findByRole("alertdialog");
    assert.deepEqual(requests, [["GET", "/backups/29"]]);
    const database = within(dialog).getByRole("radio", { name: backups.restore.types.database.label });
    assert.equal(database.getAttribute("aria-checked"), "true");
    assert.equal(button(backups.restore.submit).disabled, true);
  });

  test("a restore without a safety copy has no undo and can be dismissed", () => {
    show(ui.ActiveRestore, { restore: { ...restore, safety_copy: false } });
    assert.ok(screen.getByText(backups.progress.succeeded));
    assert.equal(screen.queryByRole("button", { name: backups.progress.undo }), null);
    assert.equal(screen.queryByText(backups.progress.undoHint), null);
    fireEvent.click(button(backups.progress.dismiss));
    assert.equal(screen.queryByText(backups.progress.succeeded), null);
    assert.match(document.cookie, /sv_dismissed_restores=35/);
  });
});

describe("Queued application backups", () => {
  const labels = backups.application;
  const props = { application, target, backups: [], destinations: [destination], canManage: true, canTurnOff: true };
  afterEach(() => window.sessionStorage.clear());

  test("the first manual backup closes setup and shows the queue before refresh completes", async (t) => {
    const pending = Promise.withResolvers();
    const refresh = t.mock.method(navigation.getRouter(), "refresh", () => pending.promise);
    reply = (method) => method === "POST" ? { status: 202, data: {} } : { data: { backup_target: { is_due: false } } };
    const view = show(navigation.BackupsPanel, {
      ...props, application: { ...application, serving_profile: "docker" }, target: null, backupOptions: options,
    });
    fireEvent.click(button(labels.setUp));
    fireEvent.click(screen.getByRole("switch", { name: backups.form.automatic }));
    fireEvent.click(button(backups.setup.submit));
    const run = await screen.findByRole("button", { name: backups.setup.backUpNow });
    try {
      await act(async () => fireEvent.click(run));
      assert.deepEqual(requests.at(-1), ["POST", "/applications/8/backups"]);
      assert.equal(refresh.mock.callCount(), 1);
      assert.ok(!screen.queryByRole("dialog"), "setup is still open after the 202");
      assert.ok(screen.getByText(labels.queuedNote));
      assert.equal(JSON.parse(window.sessionStorage.getItem("sv:backup-queued:application:8")).after, 0);
    } finally {
      await act(async () => pending.resolve());
    }
    view.rerender({ target, backups: [archive] });
    assert.equal(screen.queryByText(labels.queuedNote), null);
    assert.equal(window.sessionStorage.getItem("sv:backup-queued:application:8"), null);
  });

  test("the queue survives a reload for this application only, and a deleted new backup stays cleared", async () => {
    const first = show(ui.BackupsPanel, props);
    await act(async () => fireEvent.click(button(labels.backUpNow)));
    assert.ok(screen.getByText(labels.queuedNote));
    first.unmount();
    const other = show(ui.BackupsPanel, { ...props, application: { ...application, id: 9 } });
    assert.equal(screen.queryByText(labels.queuedNote), null);
    other.unmount();
    const reloaded = show(ui.BackupsPanel, props);
    assert.ok(await screen.findByText(labels.queuedNote));
    assert.equal(button(labels.backUpNow).disabled, true);
    assert.equal(button(labels.turnOff.action).disabled, true);
    reloaded.rerender({ backups: [archive] });
    assert.equal(screen.queryByText(labels.queuedNote), null);
    reloaded.rerender({ backups: [] });
    assert.equal(screen.queryByText(labels.queuedNote), null);
    reloaded.unmount();
    await act(async () => { show(ui.BackupsPanel, props); });
    assert.equal(screen.queryByText(labels.queuedNote), null);
    assert.equal(button(labels.backUpNow).disabled, false);
  });

  test("a stalled queue expires from the original click rather than restarting its timer on reload", async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const first = show(ui.BackupsPanel, props);
    await act(async () => fireEvent.click(button(labels.backUpNow)));
    await act(async () => t.mock.timers.tick(2 * 60 * 1000));
    first.unmount();
    await act(async () => { show(ui.BackupsPanel, props); });
    await act(async () => t.mock.timers.tick(60 * 1000));
    assert.ok(screen.getByText(labels.queuedStalled));
    await act(async () => t.mock.timers.tick(12 * 60 * 1000));
    assert.equal(screen.queryByText(labels.queuedStalled), null);
    assert.equal(button(labels.backUpNow).disabled, false);
  });
});

test("global restore notices identify the actual target while queued and alongside Undo", () => {
  const queued = {
    id: 51, status: "pending", type: "database", application_id: application.id,
    application_name: application.name, application_domain: application.domain,
  };
  const view = show(ui.RestoreWatch, { initial: queued });
  assert.ok(screen.getByText(backups.progress.queued));
  assert.ok(screen.getByText(application.domain));
  view.rerender({ initial: { ...queued, id: 52, status: "succeeded", safety_backup_id: 29 } });
  assert.ok(screen.getByText(backups.progress.succeeded));
  assert.ok(screen.getByText(application.domain));
  assert.ok(button(backups.progress.undo));
  view.rerender({ initial: { ...queued, id: 54, application_domain: null } });
  assert.ok(screen.getByText(application.name));
  view.rerender({ initial: { id: 53, type: "database", status: "succeeded", database_id: 5, database_name: "orders" } });
  assert.ok(screen.getByText("orders"));
  assert.ok(screen.getByText(backups.database.progress.succeeded));
});

test("restore history distinguishes deleted databases from deleted applications on cards and in the table", () => {
  show(ui.RestoresList, { restores: [
    { id: 31, status: "succeeded", type: "database", database_id: null, application_id: null, backup_id: null },
    { id: 32, status: "succeeded", type: "full", application_id: null, backup_id: null },
  ] });
  assert.equal(screen.queryAllByText("Deleted database").length, 2);
  assert.equal(screen.queryAllByText(backups.restores.unknownApplication).length, 2);
});

describe("Turning off backups", () => {
  const props = { application, target, open: true, onOpenChange() {} };
  const labels = backups.application.turnOff;

  test("an unknown backup count still requires consent to delete the archives", async () => {
    show(ui.TurnOffBackupsDialog, { ...props, count: null });
    assert.equal(button(labels.confirm).disabled, true);
    assert.ok(screen.getByText(/removed from Offsite/));
    fireEvent.click(screen.getByRole("checkbox", { name: labels.deleteAll }));
    assert.equal(button(labels.confirm).disabled, false);
    assert.deepEqual(requests, []);
    await settle();
    fireEvent.click(button(labels.confirm));
    await waitFor(() => assert.deepEqual(requests, [["DELETE", "/applications/8/backup-target", { data: { delete_backups: true } }]]));
  });

  test("pausing instead keeps the original retention, schedule and exclusions", async () => {
    show(ui.TurnOffBackupsDialog, { ...props, count: 6 });
    assert.equal(button(labels.confirm).disabled, true);
    fireEvent.click(button(labels.pauseInstead));
    await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: labels.paused }]));
    assert.deepEqual(requests, [["PUT", "/applications/8/backup-target", {
      enabled: false, storage_destination_id: 3, retention_count: 14, frequency: "hourly", schedule_time: "03:25",
      type: "full", file_excludes: ["cache"], database_excludes: ["sessions"],
    }]]);
  });
});
