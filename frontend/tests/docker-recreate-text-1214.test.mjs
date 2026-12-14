import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// OF-1 (14 Dec): pull/redeploy run `compose pull` + `up -d` and saving the compose file runs `up -d`,
// with no forced recreate, so a container is only recreated when its image or settings changed.
// The messages must not promise a recreate that may not happen.
test("docker app messages say a recreate happens only when something changed", () => {
  for (const locale of ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"]) {
    const a = JSON.parse(fs.readFileSync(`messages/${locale}.json`, "utf8")).applications;
    assert.equal(a.container.pulled, a.redeploy.succeeded, locale);
    for (const text of [a.container.pulled, a.redeploy.runningHint, a.compose.saved]) assert.ok(text, locale);
  }
  const en = JSON.parse(fs.readFileSync("messages/en.json", "utf8")).applications;
  assert.match(en.container.pulled, /recreated if the image changed/);
  assert.match(en.redeploy.runningHint, /recreated if the image changed/);
  assert.match(en.compose.saved, /whose settings changed were recreated/);
  const supervisor = "/var/www/sv-oss/backend/app/Services/Server/Applications/ContainerSupervisor.php";
  if (fs.existsSync(supervisor)) {
    const pull = fs.readFileSync(supervisor, "utf8").split("public function pull(")[1].split("public function")[0];
    assert.doesNotMatch(pull, /--force-recreate/, "the backend now forces a recreate: the old wording is true again");
  }
});
