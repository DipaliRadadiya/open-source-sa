import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { errorLocations } from "../lib/web-config/error-lines.js";
import { webConfigResponseSchema, webConfigRevisionsResponseSchema } from "../lib/schemas/web-config.js";
import { locales } from "../i18n/routing.js";

const root = path.join(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const files = [
  { path: "/etc/nginx/sites-available/shop.conf", name: "shop.conf" },
  { path: "/etc/apache2/sites-available/shop-le-ssl.conf", name: "shop-le-ssl.conf" },
];

test("a refused test points at the file and line, for nginx and Apache wording", () => {
  assert.deepEqual(errorLocations('nginx: [emerg] unknown directive "foo" in /etc/nginx/sites-enabled/shop.conf:12', files), [
    { path: files[0].path, name: "shop.conf", line: 12 },
  ]);
  assert.deepEqual(errorLocations("AH00526: Syntax error on line 7 of /etc/apache2/sites-available/shop-le-ssl.conf:", files), [
    { path: files[1].path, name: "shop-le-ssl.conf", line: 7 },
  ]);
  // A server-wide file is not one of the editor's tabs, so there is nothing to jump to.
  assert.deepEqual(errorLocations("nginx: configuration file /etc/nginx/nginx.conf:3 test failed", files), []);
  assert.deepEqual(errorLocations("", files), []);
});

test("the schemas read the API's shapes", () => {
  const config = webConfigResponseSchema.parse({ web_config: { mode: "custom", web_server: "nginx", current_revision_id: 4, files: [{ path: "/a.conf", name: "a.conf", kind: "main", kind_title: "Main", contents: "x\n" }], default_files: [] } });
  assert.equal(config.web_config.files[0].contents, "x\n");
  const list = webConfigRevisionsResponseSchema.parse({ revisions: [{ id: 1, source: "outside", source_title: "Changed outside the panel", current: true, user: null, file_names: ["a.conf"], created_at_human: "1 minute ago" }] });
  assert.equal(list.revisions[0].user, null);
});

test("text goes to the backend byte-exact: path and contents, nothing trimmed", () => {
  const api = read("lib/api/web-config.js");
  assert.match(api, /files\.map\(\(\{ path, contents \}\) => \(\{ path, contents \}\)\)/);
  assert.doesNotMatch(api, /trim\(/);
});

test("the page is gated on app_web_config and the editor only edits for managers", () => {
  const page = read("app/(app)/applications/[application]/web-config/page.jsx");
  assert.match(page, /can\(appPermissions, "app_web_config", "view", "application"\)/);
  assert.match(page, /can\(appPermissions, "app_web_config", "manage", "application"\)/);
  const editor = read("components/applications/web-config/web-config-editor.jsx");
  assert.match(editor, /readOnly=\{!canManage \|\| busy\}/);
  assert.match(editor, /\{canManage \? \(\s*<div className="flex flex-wrap items-center justify-end/);
  // The version in use can't be deleted (the API answers 422), so the menu never offers it.
  const history = read("components/applications/web-config/web-config-history.jsx");
  assert.match(history, /canManage && !revision\.current \?/);
});

test("the sidebar entry sits under Configuration with its icon", () => {
  assert.match(read("lib/navigation.js"), /app_web_config: "configuration"/);
  assert.match(read("components/nav-icon.jsx"), /"file-cog": FileCog/);
});

test("every screen that rewrites the vhost asks first when it is custom", () => {
  const guarded = {
    "components/applications/domains/add-domain-dialog.jsx": 1,
    "components/applications/domains/edit-domain-dialog.jsx": 1,
    "components/applications/domains/domains-section.jsx": 2,
    "components/applications/domains/issue-cert-dialog.jsx": 1,
    "components/applications/domains/ssl-section.jsx": 2,
    "components/applications/web-root-dialog.jsx": 1,
    "components/applications/security/security-section.jsx": 1,
    "components/applications/firewall/firewall-section.jsx": 1,
    "components/applications/bot-blocker/bot-blocker-section.jsx": 1,
  };
  for (const [file, count] of Object.entries(guarded)) {
    assert.equal(read(file).split("if (!(await confirmVhost())) return;").length - 1, count, file);
  }
  const php = read("components/applications/php/php-panel.jsx");
  assert.match(php, /values\.php_version !== php\.php_version && !\(await confirmVhost\(\)\)/);
  const layout = read("app/(app)/applications/[application]/layout.jsx");
  assert.match(layout, /<VhostGuardProvider custom=\{result\?\.application\?\.web_config_mode === "custom"\}>/);
  assert.match(read("lib/schemas/application.js"), /web_config_mode: z\.enum\(\["managed", "custom"\]\)/);
});

test("the Web Configuration strings exist in every locale with their placeholders", () => {
  const en = JSON.parse(read("messages/en.json")).applications.webConfig;
  const walk = (node, prefix = "") => Object.entries(node).flatMap(([k, v]) => (typeof v === "object" ? walk(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]));
  const get = (node, key) => key.split(".").reduce((n, part) => n?.[part], node);
  for (const locale of locales) {
    const own = JSON.parse(read(`messages/${locale}.json`)).applications.webConfig;
    for (const [key, value] of walk(en)) {
      const text = get(own, key);
      assert.ok(typeof text === "string" && text.trim(), `${locale} ${key}`);
      for (const name of value.match(/\{\w+\}/g) ?? []) assert.ok(text.includes(name), `${locale} ${key} keeps ${name}`);
    }
  }
});

test("a refused test shows the errors, not every other site's warnings", async () => {
  const { errorOutput } = await import("../lib/web-config/error-lines.js");
  const nginx = [
    "2026/12/03 09:41:39 [warn] 1#1: protocol options redefined for 0.0.0.0:443 in /etc/nginx/sites-enabled/other-le-ssl.conf:3",
    '2026/12/03 09:41:39 [emerg] 1#1: unknown directive "qa_bad" in /etc/nginx/sites-enabled/shop.conf:38',
    "nginx: configuration file /etc/nginx/nginx.conf test failed",
  ].join("\n");
  assert.equal(errorOutput(nginx), nginx.split("\n").slice(1).join("\n"));
  const apache = "AH00526: Syntax error on line 7 of /etc/apache2/sites-enabled/shop.conf:\nInvalid command 'Foo', perhaps misspelled";
  assert.equal(errorOutput(apache), apache);
  assert.equal(errorOutput("something odd"), "something odd");
});

test("the panel's own refusal sentence also gets a jump to its line", () => {
  assert.deepEqual(errorLocations("shop.conf line 37: including other files is not allowed here (include /etc/passwd;).", files), [
    { path: files[0].path, name: "shop.conf", line: 37 },
  ]);
});

test("History says where a restore came from, and names files only when they differ", () => {
  const history = read("components/applications/web-config/web-config-history.jsx");
  assert.match(history, /revisions\.find\(\(other\) => other\.id === revision\.restored_from_id\)/);
  assert.match(history, /t\("restoredFromGone"\)/);
  assert.match(history, /sameFiles\(revision\) \? null : revision\.file_names\.join\(", "\)/);
  // As on Central: View and Compare as row icons, Restore and Delete in the ⋯ menu.
  assert.match(history, /<RowAction icon=\{Eye\} label=\{t\("view"\)\}/);
  assert.match(history, /<RowAction icon=\{GitCompare\} label=\{t\("compare"\)\}/);
  assert.doesNotMatch(history, /<div className="sm:hidden">/);
});

test("a failed reload stays on screen, and Ctrl+S saves", () => {
  const editor = read("components/applications/web-config/web-config-editor.jsx");
  assert.match(editor, /error\.response\?\.status >= 500\) setResult\(\{ ok: false, reloadFailed: true/);
  assert.match(editor, /result\.reloadFailed \? t\("reloadFailed"\) : t\("refused"\)/);
  assert.match(editor, /\(event\.ctrlKey \|\| event\.metaKey\) && event\.key\.toLowerCase\(\) === "s" && canManage/);
  assert.match(editor, /if \(dirty && !busy\) save\(\);/);
});
