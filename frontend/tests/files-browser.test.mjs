import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const files = messages.applications.files;
let h;

before(async () => {
  h = await loadComponent("tests/support/files-harness.jsx", {
    "@/lib/api/client": "tests/support/files-api-stub.js",
    "@/components/ui/app-link": "tests/support/files-link-stub.jsx",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "next/navigation": "tests/support/next-navigation-stub.js",
    "next/dynamic": "tests/support/next-dynamic-stub.jsx",
    sonner: "tests/support/sonner-stub.js",
  });
});

afterEach(() => {
  cleanup();
  delete globalThis.__toasts;
  delete navigator.clipboard;
});

function view(Component, props, root) {
  return createElement(h.FilesHarness, { messages, root }, createElement(Component, { appId: 7, ...props }));
}

const button = (name) => screen.getByRole("button", { name });
const file = { name: "index.php", path: "site/index.php", type: "file", size: 1850, mode: "644" };

test("a viewer can copy the full server path but cannot select, edit, download or upload files", async (t) => {
  const writeText = t.mock.fn(async () => {});
  navigator.clipboard = { writeText };
  await act(async () => {
    render(view(h.FilesPanel, {
      initialPath: "site", initialFiles: [file], openName: file.name, canManage: false,
    }, "/home/shop/public_html"));
  });
  const table = within(screen.getByRole("table"));
  assert.ok(table.getByText(file.name));
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(screen.queryByRole("checkbox"), null);
  assert.equal(screen.queryByRole("link", { name: files.actions.download }), null);
  for (const name of [file.name, files.actions.label, files.newFile.action, files.newFolder.action, files.uploadDialog.action]) {
    assert.equal(screen.queryByRole("button", { name }), null, name);
  }
  await act(async () => fireEvent.click(table.getByRole("button", { name: files.actions.copyPath })));
  assert.deepEqual(writeText.mock.calls[0].arguments, ["/home/shop/public_html/site/index.php"]);
});

test("a hidden-only folder offers to reveal its files without leaving the current folder", async () => {
  const props = { initialPath: "site/assets", initialFiles: [], canManage: false, showHidden: false };
  let panel;
  await act(async () => { panel = render(view(h.FilesPanel, props)); });
  assert.ok(screen.getByText(files.empty.descriptionReadOnly));
  panel.rerender(view(h.FilesPanel, { ...props, hiddenCount: 2 }));
  assert.ok(screen.getByText("Nothing here but 2 hidden files"));
  assert.equal(screen.queryByText(files.empty.title), null);
  const reveal = screen.getByRole("link", { name: files.hidden.show });
  assert.equal(reveal.getAttribute("href"), "/applications/7/files?path=site%2Fassets&hidden=1");
});

test("sorting by size keeps folders first and uses their measured contents, not directory entry sizes", () => {
  const folders = ["cache", "uploads"].map((name) => ({ name, path: name, type: "dir", size: 4096 }));
  render(view(h.FilesTable, {
    canManage: false,
    data: [...folders, { ...file, owner: "shop", group: "web", size: 10_000_000 }],
    folderSizes: { sizes: { uploads: { size: 1_500_000, size_human: "1.4 MB" } } },
  }));
  fireEvent.click(button(files.columns.size));
  const [, uploads, cache, index] = screen.getAllByRole("row");
  assert.ok(within(uploads).getByRole("link", { name: "uploads" }));
  assert.ok(within(uploads).getByText("1.5 MB"));
  assert.ok(within(cache).getByRole("link", { name: "cache" }));
  assert.equal(screen.queryByText("4.1 KB"), null);
  for (const text of ["shop", "web", "-rw-r--r--", "10.0 MB"]) assert.ok(within(index).getByText(text));
  assert.equal(screen.queryByRole("button", { name: files.columns.owner }), null);
});

test("bulk deletion confirms only visible selections and can move them to the trash instead", async (t) => {
  const remove = t.mock.method(h.api, "delete", async () => ({ data: {} }));
  await act(async () => {
    render(view(h.FilesPanel, {
      initialPath: "site", canManage: true, initialFiles: [file, { ...file, name: "config.php" }],
    }));
  });
  fireEvent.click(screen.getByRole("checkbox", { name: files.bulk.selectAll }));
  assert.ok(screen.getByText("2 selected"));
  fireEvent.change(screen.getByPlaceholderText(files.searchPlaceholder), { target: { value: "index" } });
  assert.ok(screen.getByText("1 selected"));
  fireEvent.click(button(files.bulk.delete));
  const dialog = within(screen.getByRole("alertdialog", { name: "Delete 1 item?" }));
  assert.ok(dialog.getByText(file.path));
  assert.equal(dialog.queryByText("site/config.php"), null);
  assert.ok(dialog.getByText(files.bulk.deleteDescriptionPermanent));
  fireEvent.click(dialog.getByRole("checkbox", { name: files.delete.permanent.label }));
  assert.ok(dialog.getByText(files.bulk.deleteDescription));
  assert.equal(remove.mock.callCount(), 0);
  // The confirmation guard ignores the click that opened the dialog.
  const later = Date.now() + 1000;
  t.mock.method(Date, "now", () => later);
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: files.bulk.deleteSubmit })));
  assert.deepEqual(remove.mock.calls[0].arguments, [
    "/applications/7/files", { data: { paths: [file.path], count: 1, confirm: true } },
  ]);
  assert.equal(screen.queryByRole("alertdialog"), null);
});

test("a refused bulk delete shows the path error in the open confirmation and allows retry", async (t) => {
  const message = "The selected files include a protected path.";
  const remove = t.mock.method(h.api, "delete", async () => {
    throw { response: { status: 422, data: { errors: { paths: [message] } } } };
  });
  const onOpenChange = t.mock.fn();
  render(view(h.BulkDialogs, { action: "delete", paths: [file.path, "site/config.php"], onOpenChange }));
  const dialog = within(screen.getByRole("alertdialog"));
  const submit = dialog.getByRole("button", { name: files.bulk.deleteSubmitForever });
  const later = Date.now() + 1000;
  t.mock.method(Date, "now", () => later);
  await act(async () => fireEvent.click(submit));
  assert.equal(remove.mock.callCount(), 1);
  assert.equal(onOpenChange.mock.callCount(), 0);
  assert.equal(dialog.getByRole("alert").textContent, message);
  assert.equal(submit.disabled, false);
});

test("mixed permissions cannot be saved until the user chooses a mode", async (t) => {
  const update = t.mock.method(h.api, "put", async () => ({ data: {} }));
  const selection = [file, { ...file, path: "site/private.php", mode: "600" }];
  const paths = selection.map((entry) => entry.path);
  render(view(h.BulkDialogs, {
    action: "permissions", files: selection, paths, onOpenChange() {}, onResult() {},
  }));
  assert.ok(screen.getByText(files.bulk.permissionsDescriptionMixed));
  assert.equal(button(files.permissionsDialog.submit).disabled, true);
  assert.equal(screen.queryByRole("checkbox", { checked: true }), null);
  fireEvent.click(button(files.permissionsDialog.preset600));
  assert.ok(screen.getByText("600"));
  await act(async () => fireEvent.click(button(files.permissionsDialog.submit)));
  assert.deepEqual(update.mock.calls[0].arguments, ["/applications/7/files/permissions", { paths, mode: "600" }]);
});

test("editing a shared sticky mode preserves the special bit and updates the world-write warning", () => {
  const selection = ["cache", "temp"].map((path) => ({ path, type: "dir", mode: "1777" }));
  render(view(h.BulkDialogs, {
    action: "permissions", files: selection, paths: ["cache", "temp"], onOpenChange() {},
  }));
  assert.ok(screen.getByText(/Currently 1777 \(drwxrwxrwt\)/));
  assert.ok(screen.getByText(files.columns.worldWritableHint));
  fireEvent.click(screen.getByRole("checkbox", { name: "Everyone else can write", checked: true }));
  assert.ok(screen.getByText("1775"));
  assert.equal(screen.queryByText(files.columns.worldWritableHint), null);
});

test("extraction previews the destination and shows a rejected target under the path field", async (t) => {
  const error = "The destination folder does not exist.";
  const extract = t.mock.method(h.api, "post", async () => {
    throw { response: { status: 422, data: { errors: { target: [error] } } } };
  });
  render(view(h.ExtractDialog, { open: true, file: { name: "backup.zip", path: "site/backup.zip" } }));
  const input = screen.getByRole("textbox");
  assert.equal(input.value, "site");
  assert.ok(screen.getByText("site"));
  assert.ok(screen.getByText(files.extractDialog.warning));
  fireEvent.change(input, { target: { value: "/" } });
  assert.ok(screen.getByText(files.root));
  assert.equal(screen.queryByRole("button", { name: files.targetDialog.copyDestination }), null);
  fireEvent.change(input, { target: { value: "restore" } });
  assert.ok(screen.getByText("site / restore"));
  fireEvent.click(button(files.extractDialog.submit));
  assert.ok(await screen.findByText(error));
  assert.equal(input.getAttribute("aria-invalid"), "true");
  assert.deepEqual(extract.mock.calls[0].arguments, [
    "/applications/7/files/extract", { path: "site/backup.zip", target: "site/restore" },
  ]);
  assert.equal(globalThis.__toasts, undefined);
});

test("uploads skip existing names and oversized files without blocking a smaller file", async (t) => {
  t.mock.method(h.api, "get", async () => ({ data: { usable: 4 } }));
  const upload = t.mock.method(h.api, "post", async () => ({ data: {} }));
  const initialFiles = [new File(["a"], "index.php"), new File(["12345"], "large.txt")];
  render(view(h.UploadDialog, { open: true, path: "site", existingNames: [file.name], initialFiles }));
  assert.ok(await screen.findByText(files.uploadDialog.noSpace));
  assert.ok(screen.getByText(files.uploadDialog.exists));
  assert.equal(button(files.uploadDialog.submit).disabled, true);
  await act(async () => fireEvent.drop(screen.getByText(files.uploadDialog.dropHint), {
    dataTransfer: { files: [new File(["1234"], "small.txt")] },
  }));
  await act(async () => fireEvent.click(button(files.uploadDialog.submit)));
  assert.equal(upload.mock.callCount(), 1);
  const [url, form] = upload.mock.calls[0].arguments;
  assert.equal(url, "/applications/7/files/upload");
  assert.equal(form.get("path"), "site/small.txt");
  assert.equal(button(files.uploadDialog.submit).disabled, true);
  assert.deepEqual(globalThis.__toasts, [{ kind: "warning", message: "1 uploaded, 1 skipped, 1 failed." }]);
});

test("stopping an upload during a rate-limit pause cancels the retry and re-enables upload", async (t) => {
  t.mock.method(h.api, "get", async () => ({ data: { usable: 1000 } }));
  const upload = t.mock.method(h.api, "post", async () => {
    throw { response: { status: 429, headers: { "retry-after": "60" } } };
  });
  await act(async () => {
    render(view(h.UploadDialog, { open: true, path: "", initialFiles: [new File(["body"], "notes.txt")] }));
  });
  fireEvent.click(button(files.uploadDialog.submit));
  assert.ok(await screen.findByText(/Paused by the server's upload limit/));
  assert.equal(button(files.uploadDialog.submit).disabled, true);
  await act(async () => fireEvent.click(button(files.uploadDialog.stop)));
  assert.equal(upload.mock.calls[0].arguments[2].signal.aborted, true);
  assert.equal(upload.mock.callCount(), 1);
  assert.equal(button(files.uploadDialog.submit).disabled, false);
  assert.equal(screen.queryByRole("button", { name: files.uploadDialog.stop }), null);
});

test("a file above the editor limit offers a download without reading its contents", (t) => {
  const read = t.mock.method(h.api, "get");
  render(view(h.FileEditorDialog, { open: true, canManage: true, file: { ...file, size: 6 * 1024 * 1024 } }));
  const download = screen.getByRole("link", { name: files.actions.download });
  assert.equal(download.download, file.name);
  assert.match(download.href, /\/files\/download\?path=site%2Findex.php$/);
  assert.equal(screen.queryByRole("textbox"), null);
  assert.equal(screen.queryByRole("button", { name: /^Save/ }), null);
  assert.equal(read.mock.callCount(), 0);
});

test("an edit conflict blocks another save until the latest file is reloaded", async (t) => {
  const read = t.mock.method(h.api, "get", async () => ({
    data: { path: file.path, content: "original", version: "version-1" },
  }));
  const save = t.mock.method(h.api, "put", async () => {
    throw { response: { status: 409, data: { reason: "changed_on_disk", message: "File changed on disk." } } };
  });
  render(view(h.FileEditorDialog, { open: true, canManage: true, file }));
  const editor = await screen.findByRole("textbox", { name: file.name });
  assert.equal(editor.value, "original");
  fireEvent.change(editor, { target: { value: "my edits" } });
  fireEvent.click(button(/^Save/));
  const alert = await screen.findByRole("alert");
  assert.ok(within(alert).getByText("File changed on disk."));
  assert.equal(button(/^Save/).disabled, true);
  assert.deepEqual(save.mock.calls[0].arguments[1], {
    path: file.path, content: "my edits", version: "version-1", safety_copy: true,
  });
  read.mock.mockImplementation(async () => ({ data: { path: file.path, content: "new on disk", version: "version-2" } }));
  fireEvent.click(button(files.editor.reload));
  const latest = await screen.findByDisplayValue("new on disk");
  assert.equal(screen.queryByRole("alert"), null);
  fireEvent.change(latest, { target: { value: "updated" } });
  assert.equal(button(/^Save/).disabled, false);
});

test("archive progress names the target and only newly finished jobs are announced", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const previous = { id: 1, operation: "compress", target: "old.zip", status: "completed" };
  const running = { id: 2, operation: "extract", target: "", status: "running", size_bytes: 1_500_000 };
  let jobs = [previous, running];
  t.mock.method(h.api, "get", async () => ({ data: { data: jobs } }));
  await act(async () => { render(view(h.ArchiveJobsBanner)); });
  assert.match(screen.getByRole("alert").textContent, /Extracting into "Application folder"… — 1\.5 MB/);
  assert.equal(globalThis.__toasts, undefined);
  jobs = [previous, { ...running, status: "failed", message: "The archive is corrupt." }];
  await act(async () => t.mock.timers.tick(15_000));
  assert.equal(screen.queryByRole("alert"), null);
  await act(async () => t.mock.timers.tick(15_000));
  assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "The archive is corrupt." }]);
});
