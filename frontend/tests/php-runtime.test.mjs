import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { locales } from "../i18n/routing.js";
import { blockersAreFixable, typeBlockers, withAvailability } from "../lib/applications/blockers.js";
import { runtimeBlocks } from "../lib/applications/runtime-readiness.js";
import { failedWithNothingInstalled } from "../lib/runtime/failed-install.js";
import { anyInFlight, isInFlight } from "../lib/runtime/in-flight.js";
import { preselectOption, preselectVersion } from "../lib/runtime/preselect-version.js";
import {
  compareVersions,
  highestInRange,
  installTarget,
  lowestInRange,
  rangeLabel,
  rangeUnsatisfied,
  versionWithin,
  versionsInRange,
} from "../lib/runtime/version-range.js";
import { installHome } from "../lib/services/install-home.js";
import { apiMessage } from "../lib/api/error-message.js";
import { noAnswerMessage } from "../lib/api/generic-error.js";

// The API lists versions newest first, not default first.
const NODE = [
  { version: "25.9.0", is_default: false },
  { version: "24.20.0", is_default: true },
];

test("the server's default version is the one preselected", () => {
  assert.equal(preselectVersion(NODE), "24.20.0");
});

test("without a default flag the newest listed version is selected", () => {
  const stripped = NODE.map(({ version }) => ({ version }));
  assert.equal(preselectVersion(stripped), "25.9.0");
});

test("a separately-declared preference wins when the list has it", () => {
  assert.equal(preselectVersion(NODE, "25.9.0"), "25.9.0");
});

test("a preference the server cannot install is ignored, not offered", () => {
  assert.equal(preselectVersion(NODE, "18.0.0"), "24.20.0");
  assert.equal(preselectVersion(NODE, ""), "24.20.0");
});

test("with no default marked, the first entry is used", () => {
  assert.equal(preselectVersion([{ version: "8.4" }]), "8.4");
});

test("an empty or missing list selects nothing rather than throwing", () => {
  assert.equal(preselectVersion([]), undefined);
  assert.equal(preselectVersion(), undefined);
  assert.equal(preselectVersion(null, "8.4"), undefined);
});

test("version options prefer the default and then the first entry", () => {
  const options = NODE.map((v) => ({ value: v.version, label: v.version, is_default: v.is_default }));
  assert.equal(preselectOption(options), "24.20.0");
  assert.equal(preselectOption(options.map(({ value, label }) => ({ value, label }))), "25.9.0");
  assert.equal(preselectOption([]), undefined);
  assert.equal(preselectOption(), undefined);
});

test("a failed install with nothing on disk is not offered a Remove that 404s", () => {
  assert.equal(failedWithNothingInstalled({ version: "8.2", status: "failed" }), true);

  // A failed apt install can still leave files on disk.
  assert.equal(
    failedWithNothingInstalled({ version: "8.2", status: "failed", path: "/usr/bin/php8.2" }),
    false,
  );

  for (const status of ["ready", "installing", "removing", undefined]) {
    assert.equal(
      failedWithNothingInstalled({ version: "8.4", status }),
      false,
      `${status} is not a failed install`,
    );
  }
  assert.equal(failedWithNothingInstalled(null), false);
});

test("only installation and removal are in progress", () => {
  assert.equal(isInFlight("idle"), false, "the common case: never touched");
  assert.equal(isInFlight("ready"), false);
  assert.equal(isInFlight(null), false);
  assert.equal(isInFlight(undefined), false);
  assert.equal(isInFlight("failed"), false);
  assert.equal(isInFlight("installing"), true);
  assert.equal(isInFlight("removing"), true);
});

test("ionCube installations count as work in progress until settled", () => {
  assert.equal(isInFlight("installing"), true);
  assert.equal(isInFlight("failed"), false, "failed is settled — polling it would never stop");
  assert.equal(isInFlight("idle"), false, "idle means nothing has ever run");
  assert.equal(anyInFlight([{ status: "installing" }]), true);
});

test("a change that got no answer never claims it failed", () => {
  const dropped = (method) => ({ isAxiosError: true, code: "ERR_NETWORK", config: { method } });
  assert.equal(apiMessage(dropped("put"), "That version could not be made the default."), noAnswerMessage());
  assert.equal(apiMessage(dropped("delete"), "x"), noAnswerMessage());
  assert.equal(apiMessage(dropped("get"), "The php.ini could not be read."), "The php.ini could not be read.");
  assert.equal(apiMessage({ ...dropped("post"), code: "ERR_CANCELED" }, "x"), "x");
  const answered = { isAxiosError: true, config: { method: "put" }, response: { status: 500, data: { message: "Server Error", reference: "R1" } } };
  assert.equal(apiMessage(answered, "That failed."), "That failed. · R1");
});

const v = (...list) => list.map((version) => ({ version }));

const NODEBB = { min: "22", max: null };
const N8N = { min: "20.19", max: "24" };
const PRESTASHOP = { min: "7.2", max: "8.1" };

test("both ends are inclusive, as the backend compares them", () => {
  assert.equal(versionWithin("22", NODEBB), true, "the minimum itself must qualify");
  assert.equal(versionWithin("24", N8N), true, "the maximum itself must qualify");
  assert.equal(versionWithin("8.1", PRESTASHOP), true);
  assert.equal(versionWithin("21", NODEBB), false);
  assert.equal(versionWithin("25", N8N), false);
  assert.equal(versionWithin("8.2", PRESTASHOP), false);
});

test("a missing segment counts as zero", () => {
  assert.equal(compareVersions("22", "22.0"), 0);
  assert.equal(versionWithin("20.19", N8N), true, "the exact n8n floor was excluded");
  assert.equal(versionWithin("20.18", N8N), false);
  assert.equal(versionWithin("20", N8N), false, "20 is below 20.19");
  // A string comparison would put 20.19 before 20.9.
  assert.equal(compareVersions("20.9", "20.19") < 0, true);
});

test("NodeBB accepts Node 22 and above", () => {
  const installed = v("24", "22", "20");
  const offered = versionsInRange(installed, NODEBB).map((x) => x.version);
  assert.deepEqual(offered, ["24", "22"]);
  assert.ok(!offered.includes("20"));
  assert.ok(offered.includes(preselectVersion(versionsInRange(installed, NODEBB), null)));
});

test("no range means every installed version, untouched", () => {
  const installed = v("8.4", "8.3");
  assert.equal(versionsInRange(installed, null), installed);
  assert.equal(versionsInRange(installed, undefined), installed);
  assert.equal(versionsInRange(installed, { min: null, max: null }), installed);
});

test("an unsatisfiable range offers nothing, never a version that will be refused", () => {
  const installed = v("8.4", "8.3");
  assert.deepEqual(versionsInRange(installed, PRESTASHOP), []);
});

test("missing lists and malformed versions are handled safely", () => {
  assert.deepEqual(versionsInRange(null, NODEBB), []);
  assert.deepEqual(versionsInRange(undefined, null), []);
  assert.equal(versionWithin(undefined, NODEBB), false);
  assert.equal(versionWithin("", NODEBB), false);
  assert.equal(versionsInRange(v("lts", "22"), NODEBB).length, 1);
});

test("an unsatisfiable range is reported, so the picker can say so before the click", () => {
  assert.equal(rangeUnsatisfied(v("8.4"), PRESTASHOP), true, "8.4 against 7.2–8.1");
  assert.equal(rangeUnsatisfied(v("20", "21"), NODEBB), true, "no installed Node reaches 22");
});

test("a missing runtime is not a version mismatch", () => {
  assert.equal(rangeUnsatisfied(v("8.4"), null), false, "most types run on anything installed");
  assert.equal(rangeUnsatisfied(v("8.4"), { min: null, max: null }), false);
  assert.equal(
    rangeUnsatisfied([], PRESTASHOP),
    false,
    "nothing installed is a different problem with a different fix, reported elsewhere",
  );
  assert.equal(rangeUnsatisfied(null, PRESTASHOP), false);
});

test("one usable version is enough", () => {
  assert.equal(rangeUnsatisfied(v("8.4", "8.0"), PRESTASHOP), false);
  assert.equal(rangeUnsatisfied(v("20", "22"), NODEBB), false);
  assert.equal(rangeUnsatisfied(v("20", "21"), NODEBB), true);
});

test("range labels distinguish upper and lower bounds", () => {
  assert.equal(rangeLabel(PRESTASHOP), "7.2 – 8.1");
  assert.equal(rangeLabel(NODEBB), "22+");
  assert.equal(rangeLabel({ min: null, max: "8.1" }), "≤ 8.1");
  assert.equal(rangeLabel(null), "");
});

test("only the incompatible site type receives a runtime blocker", () => {
  const prestashop = { name: "prestashop", available: true, php_version_range: PRESTASHOP };
  const wordpress = { name: "wordpress", available: true, php_version_range: null };
  const runtimes = { phpVersions: v("8.4"), nodeVersions: v("24") };

  const [block] = runtimeBlocks({ type: prestashop, ...runtimes });
  assert.equal(block.runtime, "php");
  assert.equal(block.label, "7.2 – 8.1");
  assert.deepEqual(block.installed, ["8.4"]);
  assert.deepEqual(runtimeBlocks({ type: wordpress, ...runtimes }), []);

  const marked = withAvailability([prestashop, wordpress], { runtimes }, () => "reason");
  assert.equal(marked[0].available, false);
  assert.equal(marked[0].unavailable_code, "runtime");
  assert.equal(marked[0].unavailable_reason, "reason");
  assert.equal(
    marked[0].installable_runtime,
    null,
    "PHP is installed — the fix is another version of it, not the runtime",
  );
  assert.equal(marked[1], wordpress, "an unaffected type is returned untouched");
});

test("a failed runtime lookup leaves site types available", () => {
  const type = { name: "prestashop", available: true, php_version_range: PRESTASHOP };
  assert.deepEqual(
    runtimeBlocks({ type, phpVersions: v("8.4"), failed: true }),
    [],
    "one endpoint's wobble must not empty the catalogue",
  );
});

test("Node version requirements are independent of PHP", () => {
  const nodebb = { name: "nodebb", available: true, node_version_range: NODEBB };
  assert.equal(
    runtimeBlocks({ type: nodebb, phpVersions: v("8.4"), nodeVersions: v("20") })[0].runtime,
    "node",
  );
  assert.deepEqual(
    runtimeBlocks({ type: nodebb, phpVersions: v("8.4"), nodeVersions: v("24") }),
    [],
  );
});

test("site types can report runtime and database blockers together", () => {
  const type = {
    name: "needy",
    available: true,
    needs_database: true,
    accepted_engines: ["mysql"],
    node_version_range: NODEBB,
  };

  const blockers = typeBlockers({
    type,
    runtimes: { phpVersions: v("8.4"), nodeVersions: v("20") },
    engines: { engines: [{ engine: "mysql", installed: false }] },
  });

  assert.deepEqual(
    blockers.map((blocker) => blocker.kind),
    ["runtime", "database"],
    "one visit, both errands",
  );
});

test("a type declaring two runtimes names both of them", () => {
  const both = runtimeBlocks({
    type: { php_version_range: PRESTASHOP, node_version_range: NODEBB },
    phpVersions: v("8.4"),
    nodeVersions: v("20"),
  });

  assert.deepEqual(
    both.map((blocker) => blocker.runtime),
    ["php", "node"],
    "returning on the first runtime hid the second until the first was fixed",
  );
});

test("the server's own blocker fills a gap, and never doubles one we computed", () => {
  const engines = { engines: [{ engine: "mysql", installed: false }] };
  const base = { name: "wp", needs_database: true, accepted_engines: ["mysql"] };

  // The local check distinguishes missing, stopped and installing databases.
  const ourDatabase = typeBlockers({
    type: {
      ...base,
      available: false,
      unavailable_code: "database",
      unavailable_reason: "server says database",
    },
    engines,
  });
  assert.deepEqual(ourDatabase.map((blocker) => blocker.kind), ["database"]);
  assert.equal(ourDatabase[0].state, "missing");

  const unknown = typeBlockers({
    type: {
      ...base,
      available: false,
      unavailable_code: "something_new",
      unavailable_reason: "server says something we have never seen",
    },
    engines,
  });
  assert.deepEqual(unknown.map((blocker) => blocker.kind), ["database", "server"]);
  assert.equal(unknown[1].reason, "server says something we have never seen");
});

test("an incompatible web server takes precedence over missing packages", () => {
  const blockers = typeBlockers({
    type: {
      name: "wp",
      available: false,
      needs_database: true,
      accepted_engines: ["mysql"],
      unavailable_code: "web_server",
      unavailable_reason: "OpenLiteSpeed does not serve this",
    },
    engines: { engines: [{ engine: "mysql", installed: false }] },
  });

  assert.deepEqual(
    blockers.map((blocker) => blocker.kind),
    ["web_server"],
    "nothing installable fixes it, so an errand underneath leads nowhere",
  );
});

test("a partial upper bound covers its whole line", () => {
  assert.equal(versionWithin("24.20.0", N8N), true, "24.20.0 IS Node 24");
  assert.equal(versionWithin("24.0.0", N8N), true);
  assert.equal(versionWithin("25.0.0", N8N), false, "the next line is still out");
  assert.equal(versionWithin("8.1.9", PRESTASHOP), true, "8.1.9 IS PHP 8.1");
  assert.equal(versionWithin("8.2.0", PRESTASHOP), false);
});

test("the card names a version on offer that satisfies the range", () => {
  // The Node installer omits end-of-life releases even if the app accepts them.
  const installable = v("24.20.0", "22.14.0");
  assert.equal(lowestInRange(installable, N8N), "22.14.0", "offered, and enough");

  const [block] = runtimeBlocks({
    type: { node_version_range: N8N },
    nodeVersions: v("18.20.0"),
    nodeInstallable: installable,
  });
  assert.equal(block.suggest, "22.14.0");

  const [dead] = runtimeBlocks({
    type: { node_version_range: { min: "10", max: "12" } },
    nodeVersions: v("18.20.0"),
    nodeInstallable: installable,
  });
  assert.equal(dead.suggest, null);
});

test("the suggested runtime is the lowest compatible release", () => {
  const N8N_TODAY = { min: "24", max: null };
  const offered = v("26.9.0", "24.12.0", "22.22.0");

  assert.equal(lowestInRange(offered, N8N_TODAY), "24.12.0", "what n8n asks for");
  assert.equal(highestInRange(offered, N8N_TODAY), "26.9.0", "what it used to name");

  assert.equal(rangeUnsatisfied(v("24.12.0"), N8N_TODAY), false, "24 already satisfies n8n");
  assert.equal(rangeUnsatisfied(v("22.22.0"), N8N_TODAY), true, "22 does not");
});

test("only a blocker with an install button behind it makes a card choosable", () => {
  assert.equal(
    blockersAreFixable({ blockers: [{ kind: "runtime" }, { kind: "database" }] }),
    true,
    "both have an install endpoint and a screen",
  );
  assert.equal(
    blockersAreFixable({ blockers: [{ kind: "web_server" }] }),
    false,
    "nothing installable fixes a web server that will not serve the type",
  );
  assert.equal(
    blockersAreFixable({ blockers: [{ kind: "runtime" }, { kind: "web_server" }] }),
    false,
    "one unfixable blocker is enough — choosing it would lead nowhere",
  );
  assert.equal(blockersAreFixable({ blockers: [] }), false);
  assert.equal(blockersAreFixable({}), false);
});

test("a failed PostgreSQL install lands on the databases page like the others", () => {
  for (const key of ["mysql", "mariadb", "mongodb", "postgresql"]) {
    assert.equal(installHome(key)?.href, "/databases", `${key} has a screen that handles its failure`);
  }
});

test("the version offered to install is one the language still supports", () => {
  // Unlike Node, the PHP installer lists end-of-life releases.
  const php = [
    { version: "8.3", lifecycle: { status: "security" } },
    { version: "8.2", lifecycle: { status: "security" } },
    { version: "8.1", lifecycle: { status: "eol" } },
    { version: "8.0", lifecycle: { status: "eol" } },
    { version: "7.4", lifecycle: { status: "eol" } },
    { version: "7.2", lifecycle: { status: "eol" } },
  ];

  // If every compatible release is unsupported, use the newest one.
  assert.deepEqual(installTarget(php, { min: "7.2", max: "8.1" }), { version: "8.1", eol: true });

  assert.deepEqual(installTarget(php, { min: "8.2", max: null }), { version: "8.2", eol: false });

  const node = [
    { version: "24.20.0", lifecycle: { status: "active" } },
    { version: "26.9.0", lifecycle: { status: "current" } },
  ];
  assert.deepEqual(installTarget(node, { min: "24", max: null }), { version: "24.20.0", eol: false });

  assert.equal(installTarget(php, { min: "9.0", max: null }), null);

  assert.deepEqual(
    installTarget([{ version: "8.4" }, { version: "8.3" }], { min: "8.3", max: null }),
    { version: "8.3", eol: false },
  );
});

test("adding a compatible PHP version makes the site type available", () => {
  const prestashop = {
    name: "prestashop",
    available: true,
    php_version_range: { min: "7.2", max: "8.1" },
  };
  const reason = () => "needs a PHP version it can run on";

  const [blocked] = withAvailability(
    [prestashop],
    { runtimes: { phpVersions: [{ version: "8.4" }], nodeVersions: [], failed: false } },
    reason,
  );
  assert.equal(blocked.available, false);
  assert.equal(blocked.unavailable_code, "runtime");

  const [freed] = withAvailability(
    [prestashop],
    {
      runtimes: {
        phpVersions: [{ version: "8.4" }, { version: "8.1" }],
        nodeVersions: [],
        failed: false,
      },
    },
    reason,
  );
  assert.equal(freed.available, true);
  assert.equal(freed.unavailable_code, undefined);
});

test("unrestricted runtimes have no range label", () => {
  assert.equal(rangeLabel({ min: null, max: null }), "");
  assert.equal(rangeLabel(null), "");
});

test("every range shape the API can send reads as a sentence", () => {
  assert.equal(rangeLabel({ min: "8.2", max: null }), "8.2+");
  assert.equal(rangeLabel({ min: "8.1", max: "8.3" }), "8.1 – 8.3");
  assert.equal(rangeLabel({ min: null, max: "8.2" }), "≤ 8.2");
});

const translations = Object.fromEntries(locales.map((locale) => [
  locale,
  JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")),
]));
const en = translations.en;

test("runtime requirements name the runtime and the application's version range", () => {
  const copy = en.applications.form.runtimeRequirement;
  assert.match(copy, /\{runtime\}/);
  assert.match(copy, /\{range\}/);
  assert.doesNotMatch(copy, /server default/i);
});

test("every locale translates the runtime and range placeholders", () => {
  for (const locale of locales) {
    const copy = translations[locale].applications.form.runtimeRequirement;
    assert.ok(copy, locale);
    assert.match(copy, /\{runtime\}/, locale);
    assert.match(copy, /\{range\}/, locale);
    if (locale !== "en") assert.notEqual(copy, en.applications.form.runtimeRequirement, locale);
  }
});

test("version refresh messages retain the runtime, count and versions", () => {
  for (const locale of locales) {
    const messages = translations[locale];
    const strings = messages.applications.form;

    for (const key of ["refreshVersions", "refreshVersionsHint", "versionsAdded", "versionsUnchanged"]) {
      assert.ok(strings[key], `${locale}: ${key}`);
    }
    assert.match(strings.refreshVersionsHint, /\{runtime\}/, locale);
    assert.match(strings.versionsUnchanged, /\{runtime\}/, locale);
    assert.match(strings.versionsAdded, /\{runtime\}/, locale);
    assert.match(strings.versionsAdded, /\{versions\}/, locale);
    assert.match(strings.versionsAdded, /\{count, plural,/, locale);
  }
});

test("runtime tables and PHP settings have labels in every locale", () => {
  for (const locale of locales) {
    const m = translations[locale];
    for (const key of ["title", "colVersion", "colSupport", "colUsedBy", "colActions", "usedByCount", "usedByNone", "usedByTitle"]) {
      assert.ok(m.php.table?.[key], `${locale} php.table.${key}`);
      assert.ok(m.node.table?.[key], `${locale} node.table.${key}`);
    }
    assert.ok(m.node.table.colNpm && m.node.table.npmCurrent, `${locale} node npm labels`);
    assert.ok(m.php.settings?.title?.includes("{version}"), `${locale} php.settings.title`);
    assert.ok(m.php.tabs?.ini, `${locale} php.tabs.ini`);
    for (const key of ["description", "retry", "discard"]) {
      assert.ok(m.php.ini?.[key], `${locale} php.ini.${key}`);
    }
    assert.equal(m.php.versions.switchLabel, undefined, `${locale} keeps the dead "Settings for:" label`);
  }
});

test("service requirements identify the application and range, including unsupported releases", () => {
  for (const locale of locales) {
    const requirements = translations[locale].applications.requiredServices;
    for (const key of ["needs", "needsEol"]) {
      for (const runtime of ["node", "php"]) {
        assert.match(requirements[key][runtime], /\{requirement\}/, `${locale} ${key}.${runtime}`);
        assert.match(requirements[key][runtime], /\{app\}/, `${locale} ${key}.${runtime}`);
      }
    }
  }
});

test("runtime blockers name a suggested release only when one is available", () => {
  for (const locale of locales) {
    const messages = translations[locale].applications;
    assert.ok(messages.form.installPhpVersion, `${locale} missing installPhpVersion`);
    assert.ok(messages.form.installNodeVersion, `${locale} missing installNodeVersion`);
    assert.ok(messages.form.needs, `${locale} missing the combined line`);

    for (const runtime of ["php", "node"]) {
      assert.match(
        messages.unavailableRuntime[runtime].install,
        /\{suggest\}/,
        `${locale} ${runtime} reason does not name the version to install`,
      );
      assert.doesNotMatch(
        messages.unavailableRuntime[runtime].none,
        /\{suggest\}/,
        `${locale} ${runtime} promises a version it has just said does not exist`,
      );
    }
  }
});

test("the database engine choice has a permanence warning in every locale", () => {
  for (const locale of locales) {
    assert.ok(translations[locale].applications.form.databaseEnginePermanent, locale);
  }
});
