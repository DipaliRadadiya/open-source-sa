import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { withAvailability } from "../lib/applications/blockers.js";
import {
  acceptedEngines,
  databaseBlock,
  engineInstalling,
  noDatabaseEngine,
} from "../lib/applications/database-readiness.js";
import { ENGINE_LOGOS, engineLogo } from "../lib/databases/engine-logo.js";
import {
  activeQueries,
  isBackgroundWorker,
  isIdle,
  slowQueriesTone,
  slowQueryRate,
} from "../lib/databases/health.js";
import {
  engineInstallCanRetry,
  engineIsPresent,
  findInstallCandidate,
  findInstallCandidates,
  findPresentSqlEngine,
  installingEngineName,
  isSqlEngine,
  markEngineInstalling,
} from "../lib/databases/install-lifecycle.js";
import { unavailableOnServer } from "../lib/permissions/stack-feature.js";
import { engineSchema, enginesResponseSchema } from "../lib/schemas/database.js";
import { setupResponseSchema } from "../lib/schemas/setup.js";
import { historySeries, sampleTime } from "../lib/server/history-series.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { renderToString } = await import("react-dom/server");
const { hydrateRoot } = await import("react-dom/client");
const { act, fireEvent, screen } = await import("@testing-library/react");
const { EngineStateHarness } = await loadComponent("tests/support/engine-pick-harness.jsx", {
  "@/lib/api/databases": "tests/support/engine-pick-api-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  "next/navigation": "tests/support/next-navigation-stub.js",
  sonner: "tests/support/sonner-stub.js",
});

const translations = locales.map((locale) => [
  locale,
  JSON.parse(fs.readFileSync(`messages/${locale}.json`, "utf8")),
]);

describe("Database availability for applications", () => {
  test("database is unavailable on a Docker-only server and available on PHP or Node stacks", () => {
    assert.equal(unavailableOnServer("database", ["docker"]), true);
    assert.equal(unavailableOnServer("database", ["php"]), false);
    assert.equal(unavailableOnServer("database", ["node"]), false);
  });

  test("the missing engine warning requires a successful lookup and no installed engines", () => {
    assert.equal(noDatabaseEngine({ engines: [] }), true);
    assert.equal(
      noDatabaseEngine({ engines: [{ engine: "mariadb", installed: false, installable: true }] }),
      true,
    );
    assert.equal(noDatabaseEngine({ engines: [{ engine: "mariadb", installed: true }] }), false);
    assert.equal(
      noDatabaseEngine({
        engines: [{ engine: "mongodb", installed: false }, { engine: "mariadb", installed: true }],
      }),
      false,
    );
  });

  test("installed, not running, is still installed", () => {
    // The running flag reflects a connection attempt with the configured credentials.
    assert.equal(
      noDatabaseEngine({ engines: [{ engine: "mariadb", installed: true, running: false }] }),
      false,
    );
  });

  test("a failed lookup does not trigger a missing engine warning", () => {
    assert.equal(noDatabaseEngine({ engines: [], failed: true }), false);
    assert.equal(noDatabaseEngine({ failed: true }), false);
    assert.equal(noDatabaseEngine({}), false);
    assert.equal(noDatabaseEngine(), false);
    assert.equal(noDatabaseEngine({ engines: null }), false);
  });

  test("an engine mid-install is coming, not missing", () => {
    const engines = [{ engine: "mariadb", installed: false, install_status: "installing" }];
    assert.equal(noDatabaseEngine({ engines }), true);
    assert.equal(engineInstalling({ engines }), true);
  });

  test("a failed install is not an install in progress", () => {
    const engines = [{ engine: "mariadb", installed: false, install_status: "failed" }];
    assert.equal(engineInstalling({ engines }), false);
    assert.equal(noDatabaseEngine({ engines }), true);
    assert.equal(engineInstalling(), false);
    assert.equal(engineInstalling({ engines: null }), false);
  });

  const MONGO_ONLY = [
    { engine: "mysql", installed: false, running: false },
    { engine: "mariadb", installed: false, running: false },
    { engine: "mongodb", installed: true, running: true },
  ];
  const wordpress = { name: "wordpress", needs_database: true, available: true };
  const staticSite = { name: "static", needs_database: false, available: true };

  test("An SQL site type is blocked on a MongoDB-only server", () => {
    const block = databaseBlock({ type: wordpress, engines: MONGO_ONLY });
    assert.equal(block?.state, "missing");
    assert.deepEqual(block.engines, ["mysql", "mariadb"]);
  });

  test("every database-backed type is blocked, not just WordPress", () => {
    for (const name of ["wordpress", "joomla", "moodle", "prestashop", "craftcms"]) {
      const block = databaseBlock({
        type: { name, needs_database: true, available: true },
        engines: MONGO_ONLY,
      });
      assert.equal(block?.state, "missing", `${name} was left creatable`);
    }
  });

  test("sites without a database requirement are never blocked", () => {
    assert.equal(databaseBlock({ type: staticSite, engines: MONGO_ONLY }), null);
    assert.equal(databaseBlock({ type: staticSite, engines: [] }), null);
  });

  test("one usable SQL engine is enough", () => {
    const engines = [
      { engine: "mysql", installed: false, running: false },
      { engine: "mariadb", installed: true, running: true },
      { engine: "mongodb", installed: true, running: true },
    ];
    assert.equal(databaseBlock({ type: wordpress, engines }), null);
  });

  test("installed but unreachable is its own state, not 'install it'", () => {
    const engines = [{ engine: "mariadb", installed: true, running: false }];
    assert.equal(databaseBlock({ type: wordpress, engines })?.state, "stopped");
  });

  test("an install in progress says wait, not install", () => {
    const engines = [{ engine: "mysql", installed: false, install_status: "installing" }];
    assert.equal(databaseBlock({ type: wordpress, engines })?.state, "installing");
  });

  test("unknown never blocks the catalogue", () => {
    assert.equal(databaseBlock({ type: wordpress, engines: [], failed: true }), null);
    assert.equal(databaseBlock({ type: wordpress, engines: [] }), null);
  });

  test("a type the backend already blocked keeps the backend's reason", () => {
    const nodebb = {
      name: "nodebb",
      needs_database: true,
      available: false,
      unavailable_reason: "Needs MongoDB.",
      accepted_engines: ["mongodb"],
    };
    assert.equal(databaseBlock({ type: nodebb, engines: MONGO_ONLY }), null);
  });

  test("a declared engine list is preferred over the fallback", () => {
    // Only a missing field calls for the SQL fallback, not an explicit empty list.
    assert.deepEqual(acceptedEngines({}), ["mysql", "mariadb"]);
    assert.deepEqual(acceptedEngines({ accepted_engines: ["mongodb"] }), ["mongodb"]);
    const mongoType = { name: "nodebb", needs_database: true, available: true, accepted_engines: ["mongodb"] };
    assert.equal(databaseBlock({ type: mongoType, engines: MONGO_ONLY }), null);
  });

  test("the application picker gets a database-specific reason, not a runtime suggestion", () => {
    const marked = withAvailability(
      [wordpress, staticSite],
      { engines: { engines: MONGO_ONLY } },
      (block) => `blocked:${block.state}`,
    );

    assert.equal(marked[0].available, false);
    assert.equal(marked[0].unavailable_code, "database");
    assert.equal(marked[0].unavailable_reason, "blocked:missing");
    // A non-null runtime would make the picker offer an unrelated install.
    assert.equal(marked[0].installable_runtime, null);
    assert.deepEqual(marked[1], staticSite);
  });

  test("an empty engine list is an answer, not a missing one", () => {
    // An empty list means the installer has no engine requirement to check.
    assert.equal(acceptedEngines({ accepted_engines: [] }), null);
    assert.equal(
      databaseBlock({
        type: { name: "php", needs_database: true, available: true, accepted_engines: [] },
        engines: MONGO_ONLY,
      }),
      null,
      "a type the catalogue names no engines for was blocked anyway",
    );
  });
});

describe("Engine installation", () => {
  const engine = (name, values = {}) => ({
    engine: name,
    driver: name === "mongodb" ? "mongo" : "sql",
    installable: true,
    installed: false,
    running: false,
    install_status: null,
    ...values,
  });

  const liveProgress = {
    status: "installing",
    started_at: "27-08-2026 04:00:00",
    started_at_human: "a few seconds ago",
    reason: null,
    message: null,
    reference: null,
    current_step: "starting_service",
    current_step_title: "Starting the database service",
    output: "Setting up mariadb-server ...",
    retryable: false,
  };

  const messages = Object.fromEntries(translations).en;
  const failed = engine("mariadb", {
    install_status: "failed",
    install_progress: { ...liveProgress, status: "failed", retryable: true },
  });

  async function hydrateCards(t, engines, canManage) {
    const tree = createElement(EngineStateHarness, { messages, engines, canManage });
    const container = document.createElement("div");
    container.innerHTML = renderToString(tree);
    document.body.append(container);
    const errors = [];
    let root;
    t.after(() => {
      act(() => root.unmount());
      container.remove();
    });
    await act(async () => {
      root = hydrateRoot(container, tree, { onRecoverableError: (error) => errors.push(error.message) });
    });
    assert.deepEqual(errors, []);
    assert.equal(container.querySelector("button button"), null);
  }

  test("viewers can inspect failed installation output but cannot retry or open install confirmation", async (t) => {
    await hydrateCards(t, [failed], false);
    const retry = screen.queryByRole("button", { name: "Try again" });
    if (retry) fireEvent.click(retry);
    assert.equal(screen.queryAllByRole("alertdialog").length, 0);
    assert.ok(!retry || retry.disabled);
    fireEvent.click(screen.getByRole("button", { name: "Installation output" }));
    assert.equal(screen.queryAllByRole("alertdialog").length, 0);
  });

  test("failed engine cards hydrate with one retry and an independent output toggle", async (t) => {
    await hydrateCards(t, [failed, engine("mongodb")], true);
    const purpose = messages.databases.engineList.purpose;
    assert.equal(screen.getByText(purpose.mariadb).closest("button"), null);
    assert.ok(screen.getByText(purpose.mongodb).closest("button"));
    assert.equal(screen.getAllByText("Try again").length, 1);
    const output = screen.getByRole("button", { name: "Installation output" });
    assert.equal(output.getAttribute("aria-expanded"), "true");
    fireEvent.click(output);
    assert.equal(output.getAttribute("aria-expanded"), "false");
    assert.equal(screen.queryByRole("alertdialog"), null);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    assert.ok(screen.getByRole("alertdialog", { name: "Install MariaDB?" }));
  });

  test("managers can still retry a partially installed engine", async (t) => {
    await hydrateCards(t, [{ ...failed, installed: true, installable: false }], true);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    assert.ok(screen.getByRole("alertdialog", { name: "Install MariaDB?" }));
  });

  test("SQL identity does not depend on a driver field", () => {
    assert.equal(isSqlEngine(engine("mysql", { driver: null })), true);
    assert.equal(isSqlEngine(engine("mariadb", { driver: "anything" })), true);
    assert.equal(isSqlEngine(engine("mongodb", { driver: "sql" })), false);
  });

  test("an installed but unreachable SQL engine still owns the SQL slot", () => {
    const mysql = engine("mysql", { installed: true, running: false });
    const found = findPresentSqlEngine([mysql, engine("mariadb")]);

    assert.equal(engineIsPresent(mysql), true);
    assert.equal(found, mysql);
  });

  test("an active installation blocks a second engine", () => {
    const rows = [
      engine("mysql", { install_status: "installing" }),
      engine("mongodb"),
    ];

    assert.equal(installingEngineName(rows), "mysql");
    assert.equal(findInstallCandidate(rows), null);
  });

  test("a running SQL engine leaves MongoDB as the addable engine", () => {
    const rows = [
      engine("mysql", { installed: true, running: true }),
      engine("mariadb"),
      engine("mongodb"),
    ];

    assert.equal(findInstallCandidate(rows)?.engine, "mongodb");
  });

  test("an installed but unreachable SQL engine blocks every other SQL install", () => {
    const rows = [
      engine("mongodb", { installed: true, running: true }),
      engine("mysql", { installed: true, running: false }),
      engine("mariadb"),
    ];

    assert.equal(findInstallCandidate(rows), null);
  });

  test("a failed secondary install is preferred so Retry cannot disappear", () => {
    const rows = [
      engine("mysql", { installed: true, running: true }),
      engine("mariadb"),
      engine("mongodb", {
        install_status: "failed",
        install_reason: "worker",
        install_message: "The worker stopped.",
      }),
    ];

    assert.equal(findInstallCandidate(rows)?.engine, "mongodb");
  });

  test("the progress contract is authoritative about retryability", () => {
    assert.equal(
      engineInstallCanRetry(
        engine("mongodb", {
          install_reason: "worker",
          install_progress: { ...liveProgress, status: "failed", retryable: false },
        }),
      ),
      false,
    );
    assert.equal(
      engineInstallCanRetry(
        engine("mysql", {
          install_reason: "root_unreachable",
          install_progress: { ...liveProgress, status: "failed", retryable: true },
        }),
      ),
      true,
    );
    assert.equal(
      engineInstallCanRetry(engine("mysql", { install_reason: "root_unreachable" })),
      false,
    );
  });

  test("both API schemas preserve database installation progress", () => {
    const engines = enginesResponseSchema.parse({
      engines: [
        engine("mariadb", {
          install_status: "installing",
          install_progress: liveProgress,
        }),
      ],
    });
    const setup = setupResponseSchema.parse({
      setup: {
        components: [
          {
            key: "database",
            title: "Database",
            state: "installing",
            progress: liveProgress,
          },
        ],
      },
    });

    assert.deepEqual(engines.engines[0].install_progress, liveProgress);
    assert.deepEqual(setup.setup.components[0].progress, liveProgress);
  });

  test("marking a queued engine is immediate and clears the previous failure", () => {
    const rows = [
      engine("mysql"),
      engine("mongodb", {
        install_status: "failed",
        install_reason: "worker",
        install_message: "The worker stopped.",
      }),
    ];
    const next = markEngineInstalling(rows, "mongodb");

    assert.equal(next[0], rows[0]);
    assert.equal(next[1].install_status, "installing");
    assert.equal(next[1].install_reason, null);
    assert.equal(next[1].install_message, null);
    assert.equal(next[1].install_progress.current_step, "queued");
    assert.equal(next[1].install_progress.output, null);
    assert.equal(rows[1].install_status, "failed");
  });

  const FRESH = [engine("mysql"), engine("mariadb"), engine("mongodb")];
  const WITH_MARIADB = [
    engine("mysql"),
    engine("mariadb", { installed: true, running: true }),
    engine("mongodb"),
  ];

  test("a fresh server offers all eligible engines", () => {
    assert.deepEqual(
      findInstallCandidates(FRESH).map((e) => e.engine),
      ["mysql", "mariadb", "mongodb"],
    );
  });

  test("once a SQL engine is present the other SQL engine is not offered", () => {
    assert.deepEqual(
      findInstallCandidates(WITH_MARIADB).map((e) => e.engine),
      ["mongodb"],
    );
  });

  test("a retryable failure is offered first", () => {
    const list = [
      engine("mongodb"),
      engine("mysql", { install_status: "failed", install_reason: "network" }),
      engine("mariadb"),
    ];
    assert.equal(findInstallCandidates(list)[0].engine, "mysql");
  });

  test("nothing is offered while an install is running", () => {
    const busy = [engine("mysql", { install_status: "installing" }), engine("mongodb")];
    assert.deepEqual(findInstallCandidates(busy), []);
  });

  test("the default install choice is the first available engine", () => {
    assert.equal(findInstallCandidate(FRESH).engine, "mysql");
    assert.equal(findInstallCandidate(WITH_MARIADB).engine, "mongodb");
    assert.equal(findInstallCandidate([]), null);
  });

  test("the reason an engine cannot be installed survives parsing", () => {
    const parsed = engineSchema.parse({
      engine: "mongodb",
      installable: false,
      unavailable: {
        code: "os_unsupported",
        reason: "MongoDB has not published packages for Ubuntu 26.04 yet.",
      },
    });

    assert.equal(parsed.unavailable?.code, "os_unsupported");
    assert.match(parsed.unavailable?.reason, /26\.04/);
  });

  test("an engine that can be installed carries no reason", () => {
    const parsed = engineSchema.parse({ engine: "mariadb", installable: true });
    assert.equal(parsed.unavailable ?? null, null);
  });

  test("remote access remains available when older servers omit the capability", () => {
    const pg = engineSchema.parse({ engine: "postgresql", driver: "pgsql", supports_remote_users: false });
    assert.equal(pg.supports_remote_users, false);

    const older = engineSchema.parse({ engine: "mariadb", driver: "sql" });
    assert.equal(
      older.supports_remote_users,
      true,
      "an API that predates the field must not hide a control that works",
    );
  });
});

describe("Query monitoring", () => {
  const PG_PROCESSES = [
    { id: "61039", user: "nodebb_pg", host: "127.0.0.1/32", db: "nodebb_pg", command: "idle", time: 6, state: "Client", query: "COMMIT" },
    { id: "1329", user: "nodebb_pg", host: "127.0.0.1/32", db: "nodebb_pg", command: "idle", time: 0, state: "Client", query: null },
    { id: "951", user: "postgres", host: "local", db: null, command: "", time: 0, state: "Activity", query: null },
    { id: "950", user: "", host: "local", db: null, command: "", time: 0, state: "Activity", query: null },
    { id: "937", user: "", host: "local", db: null, command: "", time: 0, state: "Activity", query: null },
    // The monitoring query itself appears in pg_stat_activity.
    { id: "4242", user: "panel_sdiulnzek9", host: "127.0.0.1/32", db: "postgres", command: "active", time: 0, state: "active", query: "SELECT count(*) FROM pg_stat_activity" },
  ];

  const MYSQL_PROCESSES = [
    { id: "1", user: "wp", host: "localhost", db: "wp", command: "Sleep", time: 40, state: "", query: null },
    { id: "2", user: "wp", host: "localhost", db: "wp", command: "Query", time: 3, state: "Sending data", query: "SELECT 1" },
  ];

  test("an idle connection is idle in either engine's words", () => {
    assert.equal(isIdle({ command: "Sleep" }), true);
    assert.equal(isIdle({ command: "idle" }), true);
    assert.equal(isIdle({ command: "Idle" }), true, "the engine's casing is not ours to rely on");
    assert.equal(isIdle({ command: "Query" }), false);
    assert.equal(isIdle({ command: "active" }), false);
    assert.equal(isIdle({}), false);
  });

  test("PostgreSQL's background workers are not connections anyone made", () => {
    assert.equal(isBackgroundWorker({ user: "", db: null, query: null }), true);
    // The autovacuum launcher can run as postgres even without a client connection.
    assert.equal(isBackgroundWorker({ user: "postgres", db: null, query: null }), true);
    assert.equal(isBackgroundWorker({ user: "wp", db: "wp", query: "SELECT 1" }), false);
    assert.equal(isBackgroundWorker({ user: "nodebb_pg", db: "nodebb_pg", query: null }), false);
  });

  test("only active client queries appear in the PostgreSQL process list", () => {
    const running = activeQueries(PG_PROCESSES);
    assert.deepEqual(
      running.map((p) => p.id),
      ["4242"],
      "idle clients and background workers are being counted as work",
    );
  });

  test("the MySQL process list omits sleeping connections", () => {
    const running = activeQueries(MYSQL_PROCESSES);
    assert.deepEqual(running.map((p) => p.id), ["2"]);
    assert.equal(MYSQL_PROCESSES.filter(isIdle).length, 1);
  });

  test("a missing slow query counter differs from a measured zero", () => {
    // Number(null) turns an unmeasured counter into zero.
    assert.equal(slowQueryRate({ slow_queries: null, uptime_seconds: 26509 }), null);
    assert.equal(slowQueryRate({ slow_queries: 0, uptime_seconds: 3600 }), 0);
  });

  test("health stays neutral for unmeasured slow queries", () => {
    assert.equal(slowQueryRate({ slow_queries: null, uptime_seconds: 3600 }), null);
    assert.equal(slowQueryRate({ uptime_seconds: 3600 }), null);
    assert.equal(slowQueriesTone({ slow_queries: null, uptime_seconds: 3600 }), "normal");

    assert.equal(slowQueryRate({ slow_queries: 0, uptime_seconds: 3600 }), 0);
    assert.equal(slowQueryRate({ slow_queries: 10, uptime_seconds: 3600 }), 10);
  });

  test("database history accepts the API's day-first sample timestamps", () => {
    const timestamp = sampleTime("28-07-2026 00:00:00");
    const date = new Date(timestamp);

    assert.equal(Number.isFinite(timestamp), true);
    assert.equal(date.getFullYear(), 2026);
    assert.equal(date.getMonth(), 6);
    assert.equal(date.getDate(), 28);
    assert.equal(date.getHours(), 0);
  });

  test("database history rejects bad timestamps and sorts valid samples", () => {
    const series = historySeries([
      { sampled_at: "29-07-2026 00:00:00", qps: 3 },
      { sampled_at: "not-a-date", qps: 99 },
      { sampled_at: "28-07-2026 00:00:00", qps: 1 },
    ]);

    assert.deepEqual(
      series.map((point) => point.sampled_at),
      ["28-07-2026 00:00:00", "29-07-2026 00:00:00"],
    );
    assert.equal(series.every((point) => Number.isFinite(point.t)), true);
  });
});

describe("Engine logos", () => {
  test("both variants of every engine are on disk", () => {
    for (const [engine, pair] of Object.entries(ENGINE_LOGOS)) {
      for (const variant of ["light", "dark"]) {
        assert.equal(
          fs.existsSync(`public/db-engines/${pair[variant]}`),
          true,
          `${engine}'s ${variant} logo (${pair[variant]}) is missing`,
        );
      }
    }
  });

  test("each engine provides light and dark artwork", () => {
    // Near-black wordmarks disappear on dark backgrounds.
    for (const [engine, pair] of Object.entries(ENGINE_LOGOS)) {
      assert.ok(pair.light, `${engine} has no light variant`);
      assert.ok(pair.dark, `${engine} has no dark variant`);
    }
  });

  test("an engine we have no artwork for resolves to null, not a guessed path", () => {
    // pgsql is the driver name, not the engine name.
    assert.equal(engineLogo("pgsql"), null);
    assert.equal(engineLogo("cockroachdb"), null);
    assert.equal(engineLogo(""), null);
    assert.equal(engineLogo(null), null);
    assert.equal(engineLogo(undefined), null);
  });

  test("PostgreSQL uses the same artwork in both themes", () => {
    // The blue elephant has enough contrast on both backgrounds.
    const pg = engineLogo("postgresql");
    assert.equal(pg.light, "/db-engines/postgresql.svg");
    assert.equal(pg.dark, pg.light);
    assert.ok(pg.size, "the elephant is square and needs its own height");
  });

  test("the engine name is matched however the API cases it", () => {
    assert.equal(engineLogo("MySQL").light, "/db-engines/mysql.svg");
    assert.equal(engineLogo("MariaDB").dark, "/db-engines/mariadb-white.png");
    assert.equal(engineLogo("PostgreSQL").light, "/db-engines/postgresql.svg");
  });

  test("no engine logo file is left unused", () => {
    const mapped = new Set(Object.values(ENGINE_LOGOS).flatMap((p) => [p.light, p.dark]));
    const orphans = fs.readdirSync("public/db-engines").filter((f) => !mapped.has(f));
    assert.deepEqual(orphans, [], `unused engine logos: ${orphans.join(", ")}`);
  });

  test("light and dark SVG logos have matching proportions", () => {
    // Exports can differ in scale, but not in aspect ratio.
    const ratio = (file) => {
      const svg = fs.readFileSync(`public/db-engines/${file}`, "utf8").slice(0, 400);
      const w = Number(svg.match(/width="(\d+(?:\.\d+)?)/)?.[1]);
      const h = Number(svg.match(/height="(\d+(?:\.\d+)?)/)?.[1]);
      return w && h ? w / h : null;
    };
    for (const [engine, pair] of Object.entries(ENGINE_LOGOS)) {
      if (!pair.light.endsWith(".svg") || !pair.dark.endsWith(".svg")) continue;
      const [a, b] = [ratio(pair.light), ratio(pair.dark)];
      if (a === null || b === null) continue;
      assert.ok(
        Math.abs(a - b) / a < 0.05,
        `${engine}'s variants are different shapes: ${a.toFixed(2)} vs ${b.toFixed(2)}`,
      );
    }
  });
});

describe("Engine translations", () => {
  test("installation updates name the engine and progress includes the step", () => {
    for (const [locale, m] of translations) {
      const title = m.databaseInstallProgress?.titleWithEngine;
      assert.equal(typeof title, "string", `${locale}: titleWithEngine must exist`);
      assert.ok(title.includes("{name}"), `${locale}: titleWithEngine must keep {name}`);
      assert.ok(title.includes("{step}"), `${locale}: titleWithEngine must keep {step}`);

      for (const key of ["queued", "already"]) {
        const value = m.databases?.install?.[key];
        assert.equal(typeof value, "string", `${locale}: install.${key} must exist`);
        assert.ok(value.includes("{name}"), `${locale}: install.${key} must keep {name}`);
      }
    }
  });

  test("installation failures have a translated retry label", () => {
    for (const [locale, m] of translations) {
      assert.ok(m.databaseInstallProgress.retry, `${locale} missing the retry label`);
    }
  });

  test("engine descriptions are not limited to PHP applications", () => {
    for (const [locale, m] of translations) {
      const texts = [m.databases.engineList.purpose.mysql, m.databases.engineList.purpose.mariadb, m.setup.purposeMysql, m.setup.purposeMariadb];
      for (const text of texts) {
        assert.doesNotMatch(text, /WordPress|Laravel|PHP/, `${locale}: "${text}"`);
      }
    }
  });

  test("Setup and Databases describe MariaDB consistently and name MySQL", () => {
    for (const [locale, m] of translations) {
      const bare = (s) => s.replace(/[.।。]$/, "");
      assert.equal(bare(m.databases.engineList.purpose.mariadb), m.setup.purposeMariadb, locale);
      assert.ok(m.databases.engineList.purpose.mysql.includes("MySQL"), locale);
    }
  });

  test("each engine has a label in every locale", () => {
    for (const [locale, m] of translations) {
      for (const engine of ["mysql", "mariadb", "mongodb", "postgresql"]) {
        assert.ok(m.databases.engines[engine], `${locale} is missing a label for ${engine}`);
      }
    }
  });

  test("database creation distinguishes PostgreSQL encoding from SQL character sets", () => {
    for (const [locale, m] of translations) {
      const create = m.databases.create;
      for (const words of ["sqlWords", "pgsqlWords"]) {
        assert.ok(create[words]?.charset, `${locale}.${words}.charset`);
        assert.ok(create[words]?.collation, `${locale}.${words}.collation`);
      }
      if (locale === "en") assert.notEqual(create.pgsqlWords.charset, "Character set");
    }
  });
});
