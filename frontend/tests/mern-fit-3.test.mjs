import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";
import { appBackupCoverage } from "../lib/databases/app-backup-coverage.js";

// MERN pass 3 on .35 (1 Dec): the app Fail2ban form on a server without fail2ban, and a linked
// database called "included in this application's backups" while those backups were files only.

installDom();
const { createElement } = await import("react");
const { cleanup, render, screen } = await import("@testing-library/react");
const { IntlProvider } = await import("use-intl");
const read = (p) => readFileSync(p, "utf8");
const messages = JSON.parse(read("messages/en.json"));
const f = messages.applications.fail2ban.empty;

let Fail2banPanel, TooltipProvider;
before(async () => {
  const stubs = {
    "@/lib/api/applications": "tests/support/app-fail2ban-api-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    "next/dynamic": "tests/support/next-dynamic-stub.jsx",
  };
  ({ Fail2banPanel } = await loadComponent("components/applications/fail2ban/fail2ban-panel.jsx", stubs));
  ({ TooltipProvider } = await loadComponent("components/ui/tooltip.jsx"));
});
afterEach(cleanup);

const panel = (props) =>
  render(createElement(IntlProvider, { locale: "en", messages, timeZone: "UTC" },
    createElement(TooltipProvider, null,
      createElement(Fail2banPanel, { appId: 1, config: null, jailTemplate: "[x]\n", filterTemplate: "[Definition]\n", canManage: true, ...props }))));

test("without fail2ban on the server the app page says so and links to the install, no setup form", () => {
  panel({ notInstalled: true, installHref: "/fail2ban" });
  assert.ok(screen.getByText(f.notInstalledTitle));
  assert.equal(screen.queryByRole("button", { name: f.action }), null);
  const link = screen.getByRole("link", { name: f.notInstalledAction });
  assert.equal(link.getAttribute("href"), "/fail2ban");
});

test("someone who can't install it is told to ask an administrator", () => {
  panel({ notInstalled: true, installHref: null });
  assert.ok(screen.getByText(f.notInstalledAskAdmin));
  assert.equal(screen.queryByRole("link", { name: f.notInstalledAction }), null);
});

test("with fail2ban installed the setup button is back", () => {
  panel({ notInstalled: false });
  assert.ok(screen.getByRole("button", { name: f.action }));
});

test("the page only trusts a confirmed 'not installed'", () => {
  const page = read("app/(app)/applications/[application]/fail2ban/page.jsx");
  assert.match(page, /const notInstalled = server\?\.data\?\.installed === false/);
  assert.match(page, /installHref=\{can\(permissions, "fail2ban", "manage"\) \? "\/fail2ban" : null\}/);
});

test("a linked database is backed up only when the app's backups include databases", () => {
  assert.equal(appBackupCoverage({ target: { type: "full" } }), "included");
  assert.equal(appBackupCoverage({ target: { type: "database" } }), "included");
  assert.equal(appBackupCoverage({ target: { type: "filesystem" } }), "filesOnly");
  assert.equal(appBackupCoverage({ target: null }), "none");
  assert.equal(appBackupCoverage({ failed: true }), "unknown");
  assert.equal(appBackupCoverage(null), "unknown");
});

test("the details card and the Backups tab read the coverage, not just the link", () => {
  const card = read("components/databases/database-details-card.jsx");
  assert.match(card, /appCoverage === "filesOnly"\s*\? tu\("filesOnly"\)/);
  assert.match(card, /appCoverage === "none"\s*\? tu\("notSetUp"\)/);
  const tab = read("components/databases/database-backups.jsx");
  assert.match(tab, /notBackedUp \? "backedUpWith\.notTitle" : "backedUpWith\.title"/);
  const page = read("app/(app)/databases/[database]/page.jsx");
  assert.match(page, /appBackupCoverage\(await getBackupTarget\(data\.application_id\)\)/);
  assert.equal((page.match(/appCoverage=\{appCoverage\}/g) ?? []).length, 2);
});

test("the new sentences exist in every language and keep {application}", () => {
  for (const locale of ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    const m = JSON.parse(read(`messages/${locale}.json`));
    for (const key of ["filesOnly", "notSetUp", "openBackups"]) assert.ok(m.databases.usedBy[key], `${locale} usedBy.${key}`);
    const w = m.backups.database.backedUpWith;
    assert.match(w.notTitle, /\{application\}/, locale);
    assert.ok(w.filesOnlyBody && w.noneBody, locale);
    for (const key of ["notInstalledTitle", "notInstalledBody", "notInstalledAskAdmin", "notInstalledAction"]) {
      assert.ok(m.applications.fail2ban.empty[key], `${locale} fail2ban.empty.${key}`);
    }
  }
});
