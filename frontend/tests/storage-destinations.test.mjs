import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement, StrictMode } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const { card, connect, form, oauth, row } = messages.storage;
const settings = { allowed_roots: ["/srv/archive"], default_path: "/srv/archive/panel" };
const remote = {
  id: 12, name: "Nightly", provider: "sftp", has_credentials: true,
  config: { host: "backup.example.com", username: "shop" },
};
let h;

before(async () => {
  h = await loadComponent("tests/support/storage-harness.jsx", {
    "@/lib/api/client": "tests/support/storage-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});

afterEach(() => {
  cleanup();
  delete globalThis.__toasts;
  delete globalThis.__refreshes;
});

function view(Component, props) {
  return createElement(h.StorageHarness, { messages }, createElement(Component, props));
}

const button = (name) => screen.getByRole("button", { name });
const pathInput = () => screen.getByLabelText(/^Folder on this server/);
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label, { selector: "input" }), { target: { value } });
const table = () => within(screen.getByRole("table"));

test("create shows the advertised default and hint, and cancelling restores that default", async () => {
  const props = { open: true, initialPreset: "local", localSettings: settings, onOpenChange() {} };
  const dialog = render(view(h.ConnectDestinationDialog, props));
  assert.equal(pathInput().value, settings.default_path);
  assert.equal(pathInput().placeholder, settings.default_path);
  assert.ok(document.body.textContent.includes("/srv/archive"));
  assert.ok(!document.body.textContent.includes("/var/backups"));
  fireEvent.change(pathInput(), { target: { value: "/srv/archive/other" } });
  fireEvent.click(button(connect.cancel));
  dialog.rerender(view(h.ConnectDestinationDialog, { ...props, open: false }));
  dialog.rerender(view(h.ConnectDestinationDialog, props));
  await waitFor(() => assert.equal(pathInput().value, settings.default_path));
});

test("edit keeps the saved path, advertises the current default and preserves the move warning", () => {
  render(view(h.EditDestinationDialog, {
    open: true, onOpenChange() {}, localSettings: settings,
    destination: { id: 10, name: "Existing", provider: "local", config: { path: "/srv/archive/saved" } },
  }));
  assert.equal(pathInput().value, "/srv/archive/saved");
  assert.equal(pathInput().placeholder, settings.default_path);
  assert.ok(screen.getByText(form.localPathChangeWarning));
});

test("a response without local metadata still opens a working local form", () => {
  render(view(h.ConnectDestinationDialog, { open: true, initialPreset: "local", onOpenChange() {} }));
  assert.equal(pathInput().value, "/var/backups/panel");
  assert.ok(document.body.textContent.includes("/var/backups, /mnt, /media"));
  assert.ok(!document.body.textContent.includes("{roots}"));
});

test("a viewer sees existing destinations without controls to add, test or change them", async () => {
  const panel = render(view(h.DestinationsCard, { canManage: false }));
  assert.ok(screen.getByText(messages.storage.empty.title));
  assert.equal(screen.queryByRole("button", { name: /^Add / }), null);
  panel.rerender(view(h.DestinationsCard, { canManage: false, destinations: [remote] }));
  assert.ok(table().getByText(remote.name));
  assert.equal(screen.queryByRole("button", { name: card.add }), null);
  assert.equal(screen.queryByRole("button", { name: row.test }), null);
  fireEvent.keyDown(table().getByRole("button", { name: row.actions }), { key: "Enter" });
  const menu = within(await screen.findByRole("menu"));
  for (const name of [row.edit, row.replace, row.delete]) {
    assert.equal(menu.getByRole("menuitem", { name }).getAttribute("aria-disabled"), "true");
  }
});

test("choosing Google Drive opens the OAuth form with the exact redirect URI and setup links", () => {
  const uri = "https://panel.example.com/integrations/storage/oauth/callback";
  render(view(h.DestinationsCard, { canManage: true, oauthRedirectUri: uri }));
  assert.equal(screen.queryByRole("button", { name: /service account/i }), null);
  assert.ok(button("Add Other S3-compatible"));
  fireEvent.click(button("Add Google Drive"));
  const dialog = within(screen.getByRole("dialog", { name: connect.title }));
  assert.ok(dialog.getByLabelText(/^Client ID/));
  assert.ok(dialog.getByLabelText(/^Client secret/));
  assert.equal(dialog.queryByLabelText(/^Bucket/), null);
  assert.ok(dialog.getByText(uri));
  assert.ok(dialog.getByRole("button", { name: oauth.copyRedirectUri }));
  const paths = ["projectcreate", "apis/library/drive.googleapis.com", "apis/credentials/consent", "apis/credentials"];
  for (const [index, path] of paths.entries()) {
    const name = oauth.setup[`step${index + 1}`].link;
    assert.equal(dialog.getByRole("link", { name }).href, `https://console.cloud.google.com/${path}`);
  }
});

test("Drive exchanges a single-use code once and only offers a return link after the exchange", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  const exchange = t.mock.method(h.api, "post", () => promise);
  render(createElement(StrictMode, null, view(h.GoogleDriveCallback, { code: "one-use", state: "signed-state" })));
  assert.ok(screen.getByRole("heading", { name: oauth.callbackTitle }));
  assert.ok(screen.getByText(oauth.finishing));
  assert.equal(screen.queryByRole("link"), null);
  assert.equal(exchange.mock.callCount(), 1);
  assert.deepEqual(exchange.mock.calls[0].arguments, [
    "/integrations/storage/oauth/callback", { code: "one-use", state: "signed-state" },
  ]);
  await act(async () => resolve({ data: { oauth: { status: "connected" } } }));
  assert.ok(screen.getByRole("heading", { name: oauth.connected }));
  assert.ok(screen.getByText(oauth.scopeNote));
  assert.equal(screen.getByRole("link", { name: oauth.backToStorage }).getAttribute("href"), "/integrations/storage");
  assert.equal(exchange.mock.callCount(), 1);
});

test("a refused or incomplete Drive sign-in explains the failure without contacting the API", (t) => {
  const exchange = t.mock.method(h.api, "post");
  const callback = render(view(h.GoogleDriveCallback, { deniedError: "access_denied" }));
  assert.ok(screen.getByRole("heading", { name: oauth.callbackFailed }));
  assert.ok(screen.getByText(oauth.denied));
  assert.ok(screen.getByRole("link", { name: oauth.backToStorage }));
  callback.rerender(view(h.GoogleDriveCallback, { code: "missing-state" }));
  assert.ok(screen.getByText(oauth.state_invalid));
  assert.equal(exchange.mock.callCount(), 0);
});

test("a failed connection test keeps the remote form open and never saves the destination", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  const post = t.mock.method(h.api, "post", () => promise);
  render(view(h.ConnectDestinationDialog, { open: true, initialPreset: "ftp" }));
  fill(/^Name/, "Nightly");
  fill(/^Host/, "backup.example.com");
  fill(/^Username/, "shop");
  fill(/^Password/, "example");
  fireEvent.click(button(connect.submit));
  const pending = await screen.findByRole("button", { name: connect.testing });
  assert.equal(pending.disabled, true);
  assert.equal(button(connect.cancel).disabled, true);
  assert.equal(screen.getByLabelText(/^Host/).disabled, true);
  const message = "Login refused by the FTP server.";
  await act(async () => resolve({ data: { test: { success: false, message } } }));
  const alert = within(screen.getByRole("alert"));
  assert.ok(alert.getByText(connect.notSavedTitle));
  assert.ok(alert.getByText(message));
  assert.equal(screen.getByLabelText(/^Host/).value, "backup.example.com");
  assert.equal(button(connect.submit).disabled, false);
  assert.equal(post.mock.callCount(), 1);
  assert.equal(post.mock.calls[0].arguments[0], "/integrations/storage/destinations/test");
});

test("a newly created local destination is removed if its folder fails the write test", async (t) => {
  const base = "/integrations/storage/destinations";
  const message = "This folder is read-only.";
  const post = t.mock.method(h.api, "post", async (url) => url === base
    ? { data: { storage_destination: { id: 42 } } }
    : { data: { test: { success: false, message } } });
  const remove = t.mock.method(h.api, "delete", async () => ({ data: {} }));
  render(view(h.DestinationsCard, { canManage: true, localSettings: settings }));
  fireEvent.click(button("Add This server (local folder)"));
  assert.equal(pathInput().value, settings.default_path);
  assert.equal(screen.queryByLabelText(form.prefix), null);
  fill(/^Name/, "Local backups");
  fireEvent.click(button(connect.submit));
  assert.ok(await screen.findByText(message));
  assert.deepEqual(post.mock.calls.map(({ arguments: [url] }) => url), [base, `${base}/42/test`]);
  assert.deepEqual(post.mock.calls[0].arguments[1].config, { path: settings.default_path });
  assert.deepEqual(remove.mock.calls[0].arguments, [`${base}/42`]);
  assert.ok(screen.getByText(connect.notSavedTitle));
  assert.equal(button(connect.submit).disabled, false);
});

test("a test in progress disables repeated requests and replaces the old verdict with its latency", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  const post = t.mock.method(h.api, "post", () => promise);
  render(view(h.DestinationsCard, { canManage: true, destinations: [remote] }));
  assert.ok(table().getByText(row.neverTested));
  fireEvent.click(table().getByRole("button", { name: row.test }));
  assert.ok(table().getByText(row.testing));
  assert.equal(table().getByRole("button", { name: row.test }).disabled, true);
  assert.equal(table().queryByText(row.neverTested), null);
  await act(async () => resolve({ data: { test: { success: true, latency_ms: 84 } } }));
  assert.ok(table().getByText("Connection works · 84 ms"));
  assert.equal(table().getByRole("button", { name: row.test }).disabled, false);
  assert.deepEqual(post.mock.calls[0].arguments, ["/integrations/storage/destinations/12/test"]);
});

test("stored test failures distinguish rejected credentials, changed host keys and unknown errors", () => {
  const failed = (error, canManage = true) => view(h.DestinationCard, {
    canManage,
    destination: { ...remote, status: "failed", last_test_success: false, last_test_error: error, last_tested_at_human: "yesterday" },
  });
  const card = render(failed("invalid_credentials"));
  assert.ok(screen.getByText(/yesterday — the credentials were rejected/));
  assert.ok(button(row.replace));
  card.rerender(failed("invalid_credentials", false));
  assert.equal(screen.queryByRole("button", { name: row.replace }), null);
  card.rerender(failed("host_key_mismatch"));
  assert.ok(screen.getByText(row.failedHostKey.replace("{when}", "yesterday")));
  assert.equal(screen.queryByRole("button", { name: row.replace }), null);
  card.rerender(failed("unknown"));
  assert.ok(screen.getByText("The last test failed yesterday."));
});

test("local storage shows disk capacity and backup status without requesting credentials", () => {
  const destination = {
    id: 8, name: "Archive", provider: "local", has_credentials: true,
    config: { path: "/srv/archive", free_bytes: 15 * 1024 ** 3, total_bytes: 40 * 1024 ** 3 },
  };
  const local = (usage) => view(h.DestinationCard, { destination, canManage: true, usage });
  const card = render(local(null));
  assert.ok(screen.getByText("/srv/archive"));
  assert.ok(screen.getByText("15 GB free of 40 GB"));
  assert.ok(screen.getByText(row.neverTestedFolder));
  assert.equal(screen.queryByText(row.credentialsSet), null);
  assert.equal(screen.queryByText(row.credentialsMissing), null);
  assert.equal(screen.queryByText(row.notUsed), null);
  card.rerender(local({ applications: 2, lastBackup: { status: "running" } }));
  assert.ok(screen.getByText("Backs up 2 applications"));
  assert.ok(screen.getByText(row.backingUp));
  card.rerender(local({ applications: 2, lastBackup: { status: "failed", created_at_human: "an hour ago" } }));
  assert.ok(screen.getByText("Last backup failed an hour ago"));
  assert.equal(screen.queryByText(row.backingUp), null);
});

test("deleting a destination names it, explains the backup restriction and shows server refusals", async (t) => {
  const message = "A backup still uses this destination.";
  const remove = t.mock.method(h.api, "delete", async () => {
    throw { response: { status: 409, data: { message } } };
  });
  render(view(h.DestinationsCard, { canManage: true, destinations: [remote] }));
  fireEvent.keyDown(table().getByRole("button", { name: row.actions }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: row.delete }));
  const dialog = within(await screen.findByRole("alertdialog", { name: "Delete Nightly?" }));
  assert.ok(dialog.getByText(messages.storage.delete.warning));
  assert.ok(dialog.getByText(messages.storage.delete.description));
  assert.equal(remove.mock.callCount(), 0);
  // The confirmation guard ignores the click that opened the dialog.
  const later = Date.now() + 1000;
  t.mock.method(Date, "now", () => later);
  fireEvent.click(dialog.getByRole("button", { name: messages.storage.delete.confirm }));
  assert.ok(await dialog.findByText(message));
  assert.deepEqual(remove.mock.calls[0].arguments, ["/integrations/storage/destinations/12"]);
  fireEvent.click(dialog.getByRole("button", { name: messages.storage.delete.cancel }));
  assert.equal(screen.queryByRole("alertdialog"), null);
});

test("relative backup downloads use the API host while absolute storage URLs are kept", async (t) => {
  const original = process.env.NEXT_PUBLIC_API_URL;
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test";
  t.after(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = original;
  });
  const relative = "/api/storage-destinations/3/local-file?key=a&signature=b";
  const absolute = "https://bucket.s3.amazonaws.com/x?X-Amz-Signature=1";
  const urls = [relative, absolute];
  t.mock.method(h.api, "get", async () => ({ data: { download: { url: urls.shift() } } }));
  const opened = [];
  t.mock.method(HTMLAnchorElement.prototype, "click", function () { opened.push(this.href); });
  render(view(h.DownloadBackupButton, { backup: { id: 3, status: "verified" }, canDownload: true }));
  await act(async () => fireEvent.click(button(messages.backups.download.label)));
  await act(async () => fireEvent.click(button(messages.backups.download.label)));
  assert.deepEqual(opened, ["https://api.example.test/api/storage-destinations/3/local-file?key=a&signature=b", absolute]);
});
