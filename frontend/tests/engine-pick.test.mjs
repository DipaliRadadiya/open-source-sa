import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";

// 30 Nov: the Setup page pre-selected MariaDB (the backend's choice, and v8's documented default)
// while the Databases page badged MySQL "Recommended", and both reasons were about WordPress and
// PHP apps, which a MERN server cannot run.

installDom();
const { createElement } = await import("react");
const { cleanup, render, screen } = await import("@testing-library/react");
const LOCALES = ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"];
const read = (locale) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
const messages = read("en");
let h;
before(async () => {
  h = await loadComponent("tests/support/engine-pick-harness.jsx", {
    "@/lib/api/databases": "tests/support/engine-pick-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  });
});
afterEach(cleanup);

const engine = (name) => ({ engine: name, installable: true, installed: false, running: false });
const fresh = ["mysql", "mariadb", "postgresql", "mongodb"].map(engine);

test("the Databases page recommends MariaDB, the engine Setup pre-selects", () => {
  render(createElement(h.EngineStateHarness, { messages, engines: fresh }));
  const badges = screen.getAllByText("Recommended");
  assert.equal(badges.length, 1);
  const card = badges[0].closest("button");
  assert.ok(card.textContent.includes(messages.databases.engineList.purpose.mariadb), card.textContent);
});

test("no badge once an engine is installed", () => {
  render(createElement(h.EngineStateHarness, { messages, engines: [{ ...engine("mariadb"), installed: true, running: true }, engine("mysql")] }));
  assert.equal(screen.queryByText("Recommended"), null);
});

test("neither page gives a PHP-only reason for MySQL or MariaDB, in any language", () => {
  for (const locale of LOCALES) {
    const m = read(locale);
    const texts = [m.databases.engineList.purpose.mysql, m.databases.engineList.purpose.mariadb, m.setup.purposeMysql, m.setup.purposeMariadb];
    for (const text of texts) {
      assert.doesNotMatch(text, /WordPress|Laravel|PHP/, `${locale}: "${text}"`);
    }
  }
});

test("both pages give MySQL and MariaDB the same reason", () => {
  for (const locale of LOCALES) {
    const m = read(locale);
    const bare = (s) => s.replace(/[.।。]$/, "");
    assert.equal(bare(m.databases.engineList.purpose.mariadb), m.setup.purposeMariadb, locale);
    assert.ok(m.databases.engineList.purpose.mysql.includes("MySQL"), locale);
  }
});
