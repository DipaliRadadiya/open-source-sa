import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// Krishna, 17 Dec, after the Docker and OLS test rounds.
const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];

test("on OpenLiteSpeed, editing .htaccess of a non-WordPress app says it has no effect and where rules go", () => {
  const page = read("app/(app)/applications/[application]/files/page.jsx");
  assert.match(page, /htaccessIgnored=\{capabilities\?\.webServer === "openlitespeed" && application\.site_type !== "wordpress"/);
  assert.match(page, /webConfigHref=\{can\(appPermissions, "app_web_config", "view", "application"\)/);
  const editor = read("components/applications/files/file-editor-dialog.jsx");
  assert.match(editor, /htaccessIgnored && file\?\.name === "\.htaccess" && !loading \? \(/);
  for (const l of LOCALES) {
    const v = JSON.parse(read(`messages/${l}.json`)).applications.files.editor.htaccessIgnored;
    assert.match(v, /<link>.+<\/link>/, l);
    assert.match(v, /\.htaccess/, l);
  }
});

test("a view-only Docker role gets no row menu on networks and volumes (hide, don't grey)", () => {
  assert.match(read("components/docker/docker-resources-panel.jsx"), /!canManageSites \? DENIED : resource\.application_id/);
});
