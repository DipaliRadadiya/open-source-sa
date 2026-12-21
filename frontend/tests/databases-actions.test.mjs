import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { remoteAccessNote, remoteAccessStates } from "../lib/databases/remote-access.js";
import { toolsInstallable } from "../lib/databases/tool-installable.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const {
  AdminerButton,
  ConnectionDialog,
  CreateDatabaseDialog,
  DatabaseExports,
  DatabaseHarness,
  DatabaseImport,
  DatabaseInstallProgress,
  DatabaseRowActions,
  DatabasesCards,
  DatabasesTable,
  EditUserDialog,
  EngineBar,
  EngineState,
  PhpmyadminButton,
  RemoteAccessNotes,
  RootLockButton,
  RootPasswordDialog,
  UntrackedBanner,
} = await loadComponent("tests/support/databases-harness.jsx", {
  "@/lib/api/client": "tests/support/databases-client-stub.js",
  "@/lib/api/databases": "tests/support/databases-api-stub.js",
  "@/lib/api/applications": "tests/support/databases-api-stub.js",
  "@/lib/api/server-metrics": "tests/support/databases-api-stub.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  "next/navigation": "tests/support/next-navigation-stub.js",
  sonner: "tests/support/sonner-stub.js",
});

const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const db = messages.databases;
const MYSQL = { engine: "mysql", driver: "sql", running: true, supports_remote_users: true, charsets: {} };
const PG = { engine: "postgresql", driver: "pgsql", running: true, supports_remote_users: false, charsets: {} };
const mysql = { id: 7, name: "shop", engine: "mysql", driver: "sql", users_count: 1 };
let api;

beforeEach(() => {
  api = {};
  globalThis.__databaseActionsApi = api;
  globalThis.__toasts = [];
  globalThis.__refreshes = 0;
});
afterEach(cleanup);

function show(Component, props) {
  const tree = (changes) => createElement(DatabaseHarness, { messages }, createElement(Component, { ...props, ...changes }));
  const view = render(tree());
  return { ...view, rerender: (changes) => view.rerender(tree(changes)) };
}

const { DatabaseDetailsCard } = await loadComponent("components/databases/database-details-card.jsx", {
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  "next/navigation": "tests/support/next-navigation-stub.js",
});
const { DatabaseTables } = await loadComponent("components/databases/database-tables.jsx", {
  "next/navigation": "tests/support/next-navigation-stub.js",
});

test("an unlinked database with a verified standalone backup is not labeled unprotected", () => {
  const view = show(DatabaseDetailsCard, { database: mysql, engineName: "MySQL", hasStandaloneBackup: true });
  assert.ok(screen.getByText("This database has a separate backup."));
  view.rerender({ hasStandaloneBackup: false });
  assert.ok(screen.getByText(db.usedBy.noneWarning));
  assert.doesNotMatch(db.usedBy.noneWarning, /no backup includes/i);
  assert.doesNotMatch(db.unlinked.description, /in no backup|backups only include/i);
});

test("table totals pluralize the numeric row count in English and Russian", async () => {
  const { IntlProvider } = await import("use-intl");
  for (const [locale, rows, expected, driver = "sql"] of [
    ["en", 1, "about 1 row"], ["en", 1000, "about 1,000 rows"], ["en", 1, "about 1 document", "mongo"],
    ["ru", 2, "примерно 2 строки"], ["ru", 5, "примерно 5 строк"], ["ru", 21, "примерно 21 строка"],
  ]) {
    const dictionary = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
    const view = render(createElement(DatabaseHarness, { messages: dictionary },
      createElement(IntlProvider, { locale, messages: dictionary, timeZone: "UTC" },
        createElement(DatabaseTables, { database: { ...mysql, driver }, tables: [{ name: "orders", rows }] }),
      ),
    ));
    assert.ok(view.getByText((value) => value.endsWith(` · ${expected}`)));
    view.unmount();
  }
});

async function confirm(label) {
  const dialog = await screen.findByRole("alertdialog");
  // ConfirmDialog ignores accidental clicks for the first 400 ms.
  await wait(450);
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: label })));
}

describe("Creating a database", () => {
  const v = messages.validation;
  let calls, closes, answers;

  beforeEach(() => {
    calls = [];
    closes = [];
    answers = [];
    api.createDatabase = async (payload) => {
      calls.push(payload);
      const next = answers.shift();
      if (next) return next(payload);
      const users = payload.create_user ? [{ ...payload.create_user, id: 1 }] : [];
      return { data: { database: { id: 9, name: payload.name, engine: payload.engine, users } } };
    };
  });

  function mount(props = {}) {
    return show(CreateDatabaseDialog, {
      open: true,
      onOpenChange: (next) => closes.push(next),
      engines: [MYSQL, PG],
      ...props,
    });
  }

  const field = (name) => document.querySelector(`[role=dialog] [name="${name}"]`);
  const type = (name, value) => fireEvent.change(field(name), { target: { value } });
  const submit = () => fireEvent.click(screen.getByRole("button", { name: db.create.submit }));
  const access = (key) => screen.queryByRole("radio", { name: db.access[key].label });
  const userSwitch = () => screen.getByRole("switch", { name: db.create.withUser });

  async function pickEngine(name) {
    const combo = screen.getAllByRole("combobox")[0];
    act(() => combo.focus());
    fireEvent.keyDown(combo, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name }));
  }

  test("new databases default to a generated username and local access", async () => {
    mount();
    await waitFor(() => assert.match(field("username").value, /^[a-z0-9_]{4,}$/));
    assert.equal(field("username").disabled, false);
    assert.equal(userSwitch().getAttribute("aria-checked"), "true");
    assert.equal(access("localhost").getAttribute("aria-checked"), "true");
    assert.ok(access("remote") && access("anywhere"));
    assert.equal(field("host"), null);
  });

  test("creating a database with a local user refreshes the list and shows the credentials", async () => {
    mount();
    await waitFor(() => assert.ok(field("username").value));
    type("name", "shop");
    type("username", "shop_user");
    submit();
    await waitFor(() => assert.equal(calls.length, 1));
    assert.deepEqual(calls[0], { name: "shop", engine: "mysql", create_user: { username: "shop_user", connection_preference: "localhost" } });
    await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: db.create.created.replace("{name}", "shop") }]));
    assert.equal(globalThis.__refreshes, 1);
    await waitFor(() => assert.equal(screen.queryByRole("button", { name: db.create.submit }), null));
    assert.ok(screen.getByRole("dialog", { name: "shop is ready" }));
    assert.ok(screen.getByText("shop_user"));
  });

  test("single-address access requires a valid IP and trims whitespace", async () => {
    mount();
    type("name", "shop");
    type("username", "shop_user");
    fireEvent.click(access("remote"));
    await waitFor(() => assert.ok(field("host")));
    submit();
    await screen.findByText(v.required_host);
    type("host", "300.1.1.1");
    submit();
    await screen.findByText(v.databaseHost);
    assert.equal(calls.length, 0);
    type("host", " 203.0.113.10 ");
    submit();
    await waitFor(() => assert.equal(calls.length, 1));
    assert.deepEqual(calls[0].create_user, { username: "shop_user", connection_preference: "remote", host: "203.0.113.10" });
  });

  test("switching to access from anywhere clears the previous host", async () => {
    mount();
    type("name", "shop");
    type("username", "shop_user");
    fireEvent.click(access("remote"));
    await waitFor(() => assert.ok(field("host")));
    type("host", "203.0.113.10");
    fireEvent.click(access("anywhere"));
    await waitFor(() => assert.equal(field("host"), null));
    submit();
    await waitFor(() => assert.equal(calls.length, 1));
    assert.deepEqual(calls[0].create_user, { username: "shop_user", connection_preference: "anywhere" });
  });

  test("empty, malformed and reserved usernames are rejected before submission", async () => {
    mount();
    type("name", "shop");
    type("username", "");
    submit();
    await screen.findByText(v.required_username);
    type("username", "shop-user");
    submit();
    await screen.findByText(v.databaseUsername);
    type("username", "root");
    submit();
    await screen.findByText(v.databaseUsernameReserved);
    assert.equal(calls.length, 0);
  });

  test("opting out of user creation hides the fields and omits the account", async () => {
    mount();
    type("name", "shop");
    type("username", "");
    fireEvent.click(userSwitch());
    await waitFor(() => assert.equal(field("username"), null));
    assert.equal(access("localhost"), null);
    submit();
    await waitFor(() => assert.equal(calls.length, 1));
    assert.deepEqual(calls[0], { name: "shop", engine: "mysql" });
  });

  test("switching to PostgreSQL clears remote access and the old host", async () => {
    mount();
    type("name", "shop");
    type("username", "shop_user");
    fireEvent.click(access("remote"));
    await waitFor(() => assert.ok(field("host")));
    type("host", "203.0.113.10");
    await pickEngine(db.engines.postgresql);
    await waitFor(() => assert.equal(access("remote"), null));
    assert.equal(access("anywhere"), null);
    assert.equal(access("localhost").getAttribute("aria-checked"), "true");
    assert.equal(field("host"), null);
    submit();
    await waitFor(() => assert.equal(calls.length, 1));
    assert.deepEqual(calls[0], { name: "shop", engine: "postgresql", create_user: { username: "shop_user", connection_preference: "localhost" } });
  });

  test("the username field shows validation errors from the server", async () => {
    answers.push((payload) => {
      throw { config: { data: JSON.stringify(payload) }, response: { status: 422, data: { message: "Invalid.", errors: { "create_user.username": ["That user already exists."] } } } };
    });
    mount();
    type("name", "shop");
    type("username", "taken_user");
    submit();
    const message = await screen.findByText("That user already exists.");
    assert.ok(message.closest("[data-slot=form-item]")?.querySelector('[name="username"]'));
  });

  test("remote access retries with a cluster restart only after confirmation", async () => {
    answers.push(() => {
      throw { response: { status: 409, data: { code: "restart_required", message: "Restart needed." } } };
    });
    mount();
    type("name", "shop");
    type("username", "shop_user");
    fireEvent.click(access("anywhere"));
    submit();
    await confirm(db.restartForRemote.confirm);
    await waitFor(() => assert.equal(calls.length, 2));
    assert.equal(calls[1].create_user.restart_cluster, true);
    assert.equal(calls[1].create_user.connection_preference, "anywhere");
  });

  test("reopening after cancellation resets the name, username and access", async () => {
    const view = mount();
    type("name", "half");
    type("username", "typed_user");
    fireEvent.click(access("anywhere"));
    fireEvent.click(screen.getByRole("button", { name: db.cancel }));
    assert.deepEqual(closes, [false]);
    view.rerender({ open: false });
    view.rerender({ open: true });
    await waitFor(() => assert.equal(field("name").value, ""));
    await waitFor(() => assert.ok(field("username").value && field("username").value !== "typed_user"));
    assert.equal(access("localhost").getAttribute("aria-checked"), "true");
  });

  test("the username field shows its translated placeholder", async () => {
    mount();
    await waitFor(() => assert.ok(field("username")));
    assert.equal(field("username").getAttribute("placeholder"), db.create.usernamePlaceholder);
  });
});

describe("Database clients", () => {
  const database = { id: 17, name: "store", engine: "mariadb", driver: "sql", users_count: 1 };
  const site = { id: 11, domain: "db.example.test" };
  let calls, tabs, deletes, ssoAnswer;

  beforeEach((t) => {
    calls = [];
    tabs = [];
    deletes = [];
    ssoAnswer = (name) => ({ data: { redirect_url: `https://tool.example.test/${name}` } });
    for (const name of ["phpmyadminSso", "adminerSso"]) {
      api[name] = async (...args) => {
        calls.push({ name, args });
        return ssoAnswer(name);
      };
    }
    t.mock.method(window, "open", (...args) => {
      tabs.push(args);
      return {};
    });
  });

  describe("Row and card actions", () => {
    function mount(props = {}) {
      return show(DatabaseRowActions, { database, menu: true, ...props });
    }

    async function openMenu() {
      const trigger = screen.getByRole("button", { name: "Actions: store" });
      act(() => trigger.focus());
      fireEvent.keyDown(trigger, { key: "Enter" });
      return screen.findByRole("menu");
    }

    const manageProps = () => ({
      canManage: true,
      phpmyadminSites: [],
      adminerSites: [],
      onDelete: (db) => deletes.push(db.id),
    });

    test("each card has its own actions menu instead of separate installation links", () => {
      show(DatabasesCards, {
        databases: [database, { ...database, id: 18, name: "second", users_count: 0 }],
        engineName: (name) => name,
        ...manageProps(),
      });
      assert.equal(screen.queryAllByRole("link", { name: "Manage" }).length, 0);
      assert.equal(screen.getAllByRole("button", { name: /^Actions:/ }).length, 2);
      assert.equal(screen.queryAllByText(/Install (phpMyAdmin|Adminer)/).length, 0);
    });

    test("install links remain available inside the card menu", async () => {
      mount(manageProps());
      await openMenu();
      assert.equal(screen.getByRole("menuitem", { name: "Install phpMyAdmin" }).getAttribute("href"), "/applications/create?type=phpmyadmin");
      assert.equal(screen.getByRole("menuitem", { name: "Install Adminer" }).getAttribute("href"), "/applications/create?type=adminer");
      assert.equal(calls.length, 0);
    });

    test("Delete sends the selected database to the confirmation handler", async () => {
      mount(manageProps());
      await openMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: messages.databases.delete.action }));
      assert.deepEqual(deletes, [17]);
      assert.equal(calls.length, 0);
    });

    test("viewers can open a database but cannot install tools, sign in or delete it", () => {
      mount({ ...manageProps(), canManage: false });
      assert.equal(screen.getByRole("link", { name: "Manage" }).getAttribute("href"), "/databases/17");
      assert.equal(screen.getByRole("link", { name: db.created.open }).getAttribute("href"), "/databases/17");
      assert.equal(screen.queryAllByRole("button").length, 0);
    });

    test("MongoDB offers Open and Delete, not incompatible database clients", async () => {
      mount({ ...manageProps(), database: { ...database, engine: "mongodb", driver: "mongo" } });
      await openMenu();
      assert.deepEqual(screen.getAllByRole("menuitem").map((item) => item.textContent.trim()), [messages.databases.created.open, messages.databases.delete.action]);
    });

    test("a card with no supported secondary action has no empty menu", () => {
      mount({ canManage: true, database: { ...database, engine: "mongodb", driver: "mongo" } });
      assert.equal(screen.queryAllByRole("button").length, 0);
    });

    test("PostgreSQL offers Adminer but not phpMyAdmin", async () => {
      mount({ ...manageProps(), database: { ...database, engine: "postgresql", driver: "pgsql" } });
      await openMenu();
      assert.ok(screen.getByRole("menuitem", { name: "Install Adminer" }));
      assert.equal(screen.queryByRole("menuitem", { name: "Install phpMyAdmin" }), null);
    });

    test("a failed installation lookup does not claim that a client needs installing", async () => {
      mount({ ...manageProps(), phpmyadminSites: null, adminerSites: null });
      await openMenu();
      assert.ok(screen.getByRole("menuitem", { name: "Open in phpMyAdmin" }));
      assert.equal(screen.queryAllByText(/Install (phpMyAdmin|Adminer)/).length, 0);
    });

    test("installed clients are disabled when there are no database users", async () => {
      mount({ ...manageProps(), database: { ...database, users_count: 0 }, phpmyadminSites: [site], adminerSites: [site] });
      await openMenu();
      for (const name of ["Open in phpMyAdmin", "Open in Adminer"]) {
        assert.equal(screen.getByRole("menuitem", { name }).getAttribute("aria-disabled"), "true");
      }
      assert.equal(calls.length, 0);
    });

    for (const [name, endpoint] of [["phpMyAdmin", "phpmyadminSso"], ["Adminer", "adminerSso"]]) {
      test(`${name} blocks repeated clicks until sign-in returns a URL`, async () => {
        let complete;
        api[endpoint] = (...args) => {
          calls.push({ name: endpoint, args });
          return new Promise((resolve) => { complete = resolve; });
        };
        mount({ ...manageProps(), phpmyadminSites: [site], adminerSites: [site] });
        await openMenu();
        fireEvent.click(screen.getByRole("menuitem", { name: `Open in ${name}` }));
        assert.equal(screen.getByRole("menuitem", { name: "Signing you in…" }).getAttribute("aria-disabled"), "true");
        assert.equal(tabs.length, 0);
        assert.deepEqual(calls, [{ name: endpoint, args: [17, undefined, undefined] }]);
        await act(async () => complete({ data: { redirect_url: "https://db.example.test/sso" } }));
        await waitFor(() => assert.deepEqual(tabs, [["https://db.example.test/sso", "_blank"]]));
      });

      test(`${name} opens the installation selected in its submenu`, async () => {
        const sites = [site, { id: 22, domain: "other.example.test" }];
        mount({ ...manageProps(), phpmyadminSites: sites, adminerSites: sites });
        await openMenu();
        const trigger = screen.getByRole("menuitem", { name: `Open in ${name}` });
        act(() => trigger.focus());
        fireEvent.keyDown(trigger, { key: "ArrowRight" });
        const choice = await screen.findByRole("menuitem", { name: "other.example.test" });
        fireEvent.click(choice);
        await waitFor(() => assert.deepEqual(calls, [{ name: endpoint, args: [17, undefined, 22] }]));
        await waitFor(() => assert.equal(tabs.length, 1));
      });
    }

    test("sign-in errors keep the menu usable and show the backend's reason", async () => {
      api.adminerSso = async () => {
        throw { response: { data: { message: "Fixture sign-in refused" } } };
      };
      mount({ ...manageProps(), adminerSites: [site] });
      await openMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: "Open in Adminer" }));
      await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: "Fixture sign-in refused" }]));
      assert.equal(screen.getByRole("menuitem", { name: "Open in Adminer" }).getAttribute("aria-disabled"), null);
      assert.equal(tabs.length, 0);
    });

    test("Escape closes the menu and returns keyboard focus to its trigger", async () => {
      mount(manageProps());
      const menu = await openMenu();
      fireEvent.keyDown(menu, { key: "Escape" });
      await waitFor(() => assert.equal(screen.queryByRole("menu"), null));
      await waitFor(() => assert.equal(document.activeElement, screen.getByRole("button", { name: "Actions: store" })));
    });

    test("the table shows client and delete actions directly", () => {
      mount({ ...manageProps(), menu: false, showManage: false });
      assert.ok(screen.getByRole("link", { name: "Install phpMyAdmin" }));
      assert.ok(screen.getByRole("link", { name: "Install Adminer" }));
      assert.ok(screen.getByRole("button", { name: "Delete store" }));
      assert.equal(screen.queryByRole("button", { name: "Actions: store" }), null);
    });
  });

  describe("Tool buttons", () => {
    const tools = [
      { name: "phpMyAdmin", Button: PhpmyadminButton, sso: "phpmyadminSso", type: "phpmyadmin" },
      { name: "Adminer", Button: AdminerButton, sso: "adminerSso", type: "adminer" },
    ];
    const one = [{ id: 11, domain: "tool-a.example.test" }];
    const two = [...one, { id: 12, domain: "tool-b.example.test" }];

    function mount(Button, props) {
      return show(Button, { database: mysql, canManage: true, sites: one, ...props });
    }

    for (const tool of tools) {
      const m = db[tool.type];

      test(`${tool.name}: hidden from viewers`, () => {
        const { container } = mount(tool.Button, { canManage: false });
        assert.equal(container.textContent, "");
      });

      test(`${tool.name}: hidden for MongoDB`, () => {
        const { container } = mount(tool.Button, { database: { ...mysql, engine: "mongodb", driver: "mongodb" } });
        assert.equal(container.textContent, "");
      });

      test(`${tool.name}: the install link preselects the tool`, () => {
        mount(tool.Button, { sites: [] });
        const link = screen.getByRole("link", { name: m.install });
        assert.equal(link.getAttribute("href"), `/applications/create?type=${tool.type}`);
      });

      test(`${tool.name}: the disabled button explains why a database user is required`, async () => {
        mount(tool.Button, { database: { ...mysql, users_count: 0 } });
        const button = screen.getByRole("button", { name: m.open });
        assert.equal(button.disabled, true);
        act(() => button.parentElement.focus());
        assert.ok((await screen.findAllByText(m.needsUser)).length > 0);
        assert.equal(calls.length, 0);
      });

      test(`${tool.name}: compact buttons use the tool name`, () => {
        mount(tool.Button, { compact: true });
        assert.ok(screen.getByRole("button", { name: tool.name }));
      });

      test(`${tool.name}: one installation signs in directly and opens a new tab`, async () => {
        mount(tool.Button, {});
        fireEvent.click(screen.getByRole("button", { name: m.open }));
        assert.ok(screen.getByRole("button", { name: m.signingShort }).disabled, "busy while signing in");
        await waitFor(() => assert.equal(tabs.length, 1));
        assert.deepEqual(calls, [{ name: tool.sso, args: [7, undefined, undefined] }]);
        assert.deepEqual(tabs[0], [`https://tool.example.test/${tool.sso}`, "_blank"]);
        await waitFor(() => assert.equal(screen.getByRole("button", { name: m.open }).disabled, false));
      });

      test(`${tool.name}: multiple installations prompt for a choice`, async () => {
        mount(tool.Button, { sites: two });
        const trigger = screen.getByRole("button", { name: m.open });
        act(() => trigger.focus());
        fireEvent.keyDown(trigger, { key: "Enter" });
        await screen.findByText(m.choose);
        fireEvent.click(screen.getByRole("menuitem", { name: "tool-b.example.test" }));
        await waitFor(() => assert.equal(tabs.length, 1));
        assert.deepEqual(calls, [{ name: tool.sso, args: [7, undefined, 12] }]);
      });

      test(`${tool.name}: a refused sign-in shows the API's reason and opens no tab`, async () => {
        ssoAnswer = () => {
          throw { response: { status: 422, data: { message: "No HTTPS on this site." } } };
        };
        mount(tool.Button, {});
        fireEvent.click(screen.getByRole("button", { name: m.open }));
        await waitFor(() => assert.equal(globalThis.__toasts.length, 1));
        assert.equal(globalThis.__toasts[0].kind, "error");
        assert.match(globalThis.__toasts[0].message, /No HTTPS on this site\./);
        assert.equal(tabs.length, 0);
        assert.equal(screen.getByRole("button", { name: m.open }).disabled, false);
      });

      test(`${tool.name}: an answer without a URL is an error, not a blank tab`, async () => {
        ssoAnswer = () => ({ data: {} });
        mount(tool.Button, {});
        fireEvent.click(screen.getByRole("button", { name: m.open }));
        await waitFor(() => assert.equal(globalThis.__toasts.length, 1));
        assert.equal(globalThis.__toasts[0].message, m.failed);
        assert.equal(tabs.length, 0);
      });
    }

    test("PostgreSQL: Adminer is offered, phpMyAdmin is not", () => {
      const pg = { ...mysql, engine: "postgresql", driver: "pgsql" };
      const { container } = mount(PhpmyadminButton, { database: pg });
      assert.equal(container.textContent, "");
      cleanup();
      mount(AdminerButton, { database: pg });
      assert.ok(screen.getByRole("button", { name: messages.databases.adminer.open }));
    });

    test("a failed installation lookup never offers a second installation", () => {
      mount(PhpmyadminButton, { sites: null });
      assert.equal(screen.queryByRole("link", { name: messages.databases.phpmyadmin.install }), null);
      assert.ok(screen.getByRole("button", { name: messages.databases.phpmyadmin.open }));
      cleanup();
      const { container } = mount(AdminerButton, { sites: null });
      assert.equal(container.textContent, "");
      cleanup();
      mount(AdminerButton, { sites: null, database: { ...mysql, engine: "postgresql", driver: "pgsql" } });
      assert.ok(screen.getByRole("button", { name: messages.databases.adminer.open }));
    });

    const MERN = [{ name: "git", available: true }, { name: "nodejs", available: true }];
    const LEMP = [{ name: "phpmyadmin", available: true }, { name: "adminer", available: true }];
    const row = { database: { ...mysql, users: [{ id: 1 }] }, canManage: true, showManage: false, phpmyadminSites: [], adminerSites: [] };

    test("a MySQL database on a MERN server offers no Install button", () => {
      show(DatabaseRowActions, { ...row, installable: toolsInstallable(MERN) });
      assert.equal(screen.queryByRole("link", { name: /Install phpMyAdmin/ }), null);
      assert.equal(screen.queryByRole("link", { name: /Install Adminer/ }), null);
    });

    test("on a server with PHP the Install buttons are still there", () => {
      show(DatabaseRowActions, { ...row, installable: toolsInstallable(LEMP) });
      assert.ok(screen.getByRole("link", { name: /Install phpMyAdmin/ }));
      assert.ok(screen.getByRole("link", { name: /Install Adminer/ }));
    });
  });
});

describe("Databases outside the panel", () => {
  const unreadable = (names) => db.adopt.unreadable.replace("{names}", names);

  test("an engine that could not be read is named, not shown as having none", () => {
    show(UntrackedBanner, { untracked: [], unreadable: ["mysql", "postgresql"], canManage: true });
    assert.ok(screen.getByText(unreadable("MySQL and PostgreSQL")));
    assert.equal(screen.queryByRole("button", { name: db.adopt.action }), null);
  });

  test("the engines that did answer can still be added", () => {
    show(UntrackedBanner, { untracked: [{ name: "old_shop", engine: "mysql" }], unreadable: ["postgresql"], canManage: true });
    assert.ok(screen.getByRole("button", { name: db.adopt.action }));
    assert.ok(screen.getByText(unreadable("PostgreSQL")));
  });

  test("nothing renders when every engine answered and has none", () => {
    const { container } = show(UntrackedBanner, { untracked: [], unreadable: [], canManage: true });
    assert.equal(container.textContent, "");
  });
});

describe("Remote access", () => {
  const ra = db.remoteAccess;
  let calls, answer, refreshesAtCall, refreshesAtToast;

  beforeEach(() => {
    calls = [];
    answer = async () => ({ data: { remote_access: { ...CLOSABLE, listening_remotely: false, can_close: false } } });
    refreshesAtToast = [];
    const push = globalThis.__toasts.push.bind(globalThis.__toasts);
    globalThis.__toasts.push = (entry) => {
      refreshesAtToast.push(globalThis.__refreshes);
      return push(entry);
    };
    api.closeRemoteAccess = async (engine) => {
      calls.push(engine);
      refreshesAtCall = globalThis.__refreshes;
      return answer(engine);
    };
  });

  const CLOSABLE = { engine: "mariadb", available: true, listening_remotely: true, opened_by_panel: true, remote_users: 0, can_close: true };
  const SERVER_OPENED = { engine: "postgresql", available: true, listening_remotely: true, opened_by_panel: false, remote_users: 0, can_close: false };

  const mount = (props) => show(RemoteAccessNotes, props);
  const fill = (s, name) => s.replace("{name}", name);
  const closeButton = () => screen.queryByRole("button", { name: ra.close });

  test("the note distinguishes panel-managed access from server settings", () => {
    assert.equal(remoteAccessNote(CLOSABLE), "close");
    assert.equal(remoteAccessNote(SERVER_OPENED), "server");
    assert.equal(remoteAccessNote({ ...CLOSABLE, can_close: false, remote_users: 1 }), null, "a remote user still needs it");
    assert.equal(remoteAccessNote({ ...SERVER_OPENED, remote_users: 2 }), null, "open on purpose for its remote users");
    assert.equal(remoteAccessNote({ ...CLOSABLE, can_close: false, listening_remotely: false }), null, "already local");
    assert.equal(remoteAccessNote({ ...CLOSABLE, can_close: false, listening_remotely: null, opened_by_panel: null }), null, "engine not answering");
    assert.equal(remoteAccessNote(null), null);
  });

  test("an engine that could not be asked is unknown, but one without the setting is not", () => {
    const states = remoteAccessStates([
      { engine: "mariadb", running: true, remote_access: CLOSABLE },
      { engine: "mysql", running: true, remote_access: null },
      { engine: "postgresql", running: true, remote_access: { ...SERVER_OPENED, available: false, listening_remotely: null, opened_by_panel: null } },
      { engine: "mongodb", running: true, remote_access: null },
    ]);
    assert.deepEqual(states, [CLOSABLE, { engine: "mysql", unknown: true }, { engine: "postgresql", unknown: true }]);
    assert.deepEqual(remoteAccessStates([{ engine: "mysql", running: false, remote_access: null }]), []);
    mount({ states, canManage: true });
    assert.ok(screen.getByText(fill(ra.unknown, "MySQL")));
    assert.ok(screen.getByText(fill(ra.unknown, "PostgreSQL")));
  });

  test("nothing renders when no engine needs a note", () => {
    const { container } = mount({ states: [{ ...CLOSABLE, can_close: false, listening_remotely: false }], canManage: true });
    assert.equal(container.textContent, "");
  });

  test("managers can close access opened by the panel", () => {
    mount({ states: [CLOSABLE], canManage: true });
    assert.ok(screen.getByText(fill(ra.stillOpen, "MariaDB")));
    assert.ok(closeButton());
  });

  test("viewers see the open port warning without a close action", () => {
    mount({ states: [CLOSABLE], canManage: false });
    assert.ok(screen.getByText(fill(ra.stillOpen, "MariaDB")));
    assert.equal(closeButton(), null);
  });

  test("server-managed access is informational even for managers", () => {
    mount({ states: [SERVER_OPENED], canManage: true });
    assert.ok(screen.getByText(fill(ra.openedByServer, "PostgreSQL")));
    assert.equal(closeButton(), null);
  });

  test("Close asks first, and Cancel sends nothing", async () => {
    mount({ states: [CLOSABLE], canManage: true });
    fireEvent.click(closeButton());
    const dialog = await screen.findByRole("alertdialog");
    assert.match(dialog.textContent, new RegExp(fill(ra.confirmTitle, "MariaDB").replace("?", "\\?")));
    assert.match(dialog.textContent, /restarts/);
    fireEvent.click(screen.getByRole("button", { name: messages.databases.cancel }));
    await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
    assert.deepEqual(calls, []);
  });

  async function confirmClose() {
    fireEvent.click(closeButton());
    await confirm(ra.confirm);
  }

  test("confirming closes access once and refreshes before reporting success", async () => {
    mount({ states: [CLOSABLE], canManage: true });
    await confirmClose();
    await waitFor(() => assert.equal(globalThis.__toasts.length, 1));
    assert.deepEqual(refreshesAtToast, [1], "the page is re-read before the toast");
    assert.equal(refreshesAtCall, 0, "and only after the close answered");
    assert.deepEqual(calls, ["mariadb"]);
    assert.deepEqual([...globalThis.__toasts], [{ kind: "success", message: fill(ra.closed, "MariaDB") }]);
    await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
  });

  test("a refusal shows the server's reason and keeps the page as it is", async () => {
    const reason = "Remote users still need MariaDB to accept outside connections: app_remote. Delete them or set them to Local first.";
    answer = async () => {
      const error = new Error("422");
      error.response = { status: 422, data: { message: reason, errors: { engine: [reason] } } };
      throw error;
    };
    mount({ states: [CLOSABLE], canManage: true });
    await confirmClose();
    await waitFor(() => assert.equal(globalThis.__toasts.length, 1));
    assert.deepEqual([...globalThis.__toasts], [{ kind: "error", message: reason }]);
    assert.equal(globalThis.__refreshes, 0);
  });
});

describe("Root password", () => {
  const m = messages.databases.rootPassword;
  const NEW = "a-new-root-password-1";
  const refuse = (reason, message) => {
    const error = new Error("422");
    error.response = { status: 422, data: { message, reason, errors: { current_password: [message] } } };
    throw error;
  };

  beforeEach(() => {
    globalThis.__rootPasswordCalls = [];
  });

  function mount() {
    show(RootPasswordDialog, {
      engine: "mariadb",
      connection: { has_root_password: false },
      open: true,
      onOpenChange: () => {},
    });
  }

  const fill = (label, value) => fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
  const submit = () => act(async () => fireEvent.click(screen.getByRole("button", { name: m.submitSet })));

  test("the current password is requested only when the server needs it", async () => {
    globalThis.__rootPassword = () => refuse("root_unreachable", "Root refused the panel. Enter root's current password.");
    mount();
    assert.equal(screen.queryByLabelText(new RegExp(`^${m.current}`)), null);
    fill(m.new, NEW);
    fill(m.confirm, NEW);
    await submit();
    await waitFor(() => assert.ok(screen.getByLabelText(new RegExp(`^${m.current}`))));
    assert.equal(globalThis.__rootPasswordCalls[0].values.current_password, undefined, "first try sends no current password");
    assert.ok(document.body.textContent.includes(m.currentHint.replace("{engine}", "MariaDB")));
    assert.equal(document.body.textContent.includes("Root refused the panel"), false, "the question is not shown as a mistake");
    assert.deepEqual(globalThis.__toasts, []);
  });

  test("the requested current password must be entered before retrying", async () => {
    let calls = 0;
    globalThis.__rootPassword = () => (calls++ === 0 ? refuse("root_unreachable", "Enter it.") : { data: { message: "ok" } });
    mount();
    fill(m.new, NEW);
    fill(m.confirm, NEW);
    await submit();
    await waitFor(() => screen.getByLabelText(new RegExp(`^${m.current}`)));
    await submit();
    assert.equal(globalThis.__rootPasswordCalls.length, 1, "an empty current password is not sent");
    assert.ok(document.body.textContent.includes(messages.common.requiredFieldNamed.replace("{field}", m.current)));
    fill(m.current, "old-root-secret");
    await submit();
    await waitFor(() => assert.equal(globalThis.__rootPasswordCalls.length, 2));
    assert.deepEqual(globalThis.__rootPasswordCalls[1].values, { password: NEW, password_confirmation: NEW, current_password: "old-root-secret" });
  });

  test("an incorrect current password shows the error without hiding the field", async () => {
    let calls = 0;
    globalThis.__rootPassword = () =>
      calls++ === 0 ? refuse("root_unreachable", "Enter it.") : refuse("current_password_wrong", "That password did not sign in as root.");
    mount();
    fill(m.new, NEW);
    fill(m.confirm, NEW);
    await submit();
    await waitFor(() => screen.getByLabelText(new RegExp(`^${m.current}`)));
    fill(m.current, "wrong");
    await submit();
    await waitFor(() => assert.ok(document.body.textContent.includes("That password did not sign in as root.")));
    assert.ok(screen.getByLabelText(new RegExp(`^${m.current}`)));
  });
});

describe("Database engines", () => {
  const engine = (name) => ({ engine: name, installable: true, installed: false, running: false });
  const fresh = ["mysql", "mariadb", "postgresql", "mongodb"].map(engine);

  test("a fresh server recommends MariaDB", () => {
    show(EngineState, { canManage: true, engines: fresh });
    const badges = screen.getAllByText("Recommended");
    assert.equal(badges.length, 1);
    const card = badges[0].closest("button");
    assert.ok(card.textContent.includes(messages.databases.engineList.purpose.mariadb), card.textContent);
  });

  test("an installed engine removes the recommendation", () => {
    show(EngineState, { canManage: true, engines: [{ ...engine("mariadb"), installed: true, running: true }, engine("mysql")] });
    assert.equal(screen.queryByText("Recommended"), null);
  });

  test("an unavailable engine shows the server's reason instead of an install action", () => {
    const reason = "This operating system has no MongoDB packages.";
    const unavailable = { ...engine("mongodb"), installable: false, unavailable: { reason } };
    show(EngineState, { engines: [unavailable], canManage: true });
    assert.ok(screen.getByText(reason));
    assert.equal(screen.queryByText(db.install.notInstallable), null);
    assert.equal(screen.queryByRole("button"), null);
  });

  test("installation progress announces the engine and the current step", () => {
    const progress = { status: "installing", current_step_title: "Starting the service" };
    show(DatabaseInstallProgress, { label: "MariaDB", progress });
    const title = "MariaDB · Starting the service";
    assert.ok(screen.getByText(title).closest('[aria-live="polite"]'));
    const bar = screen.getByRole("progressbar", { name: "MariaDB installation progress" });
    assert.equal(bar.getAttribute("aria-valuetext"), title);
    assert.ok(screen.getByText(messages.databaseInstallProgress.safeToLeave));
  });

  test("failed installations show their output and only retryable failures offer another attempt", (t) => {
    const onRetry = t.mock.fn();
    const progress = { status: "failed", message: "Package installation failed.", output: "Package unavailable", retryable: false };
    const view = show(DatabaseInstallProgress, { label: "MySQL", progress, onRetry });
    const retry = () => screen.queryByRole("button", { name: messages.databaseInstallProgress.retry });
    assert.ok(screen.getByText(progress.message));
    assert.ok(screen.getByText(progress.output));
    assert.equal(retry(), null);
    view.rerender({ progress: { ...progress, retryable: true } });
    fireEvent.click(retry());
    assert.equal(onRetry.mock.callCount(), 1);
    view.rerender({ progress: { ...progress, retryable: true }, retrying: true });
    assert.equal(retry().disabled, true);
  });

  test("only managers with a running MySQL or MariaDB engine can change the root password", () => {
    const root = () => screen.queryByRole("button", { name: db.rootPassword.action });
    const view = show(EngineBar, { engines: [MYSQL], canManage: false });
    assert.equal(root(), null);
    view.rerender({ engines: [PG, { ...MYSQL, installed: true, running: false }], canManage: true });
    assert.equal(root(), null);
    assert.ok(screen.getByText(db.engineList.unreachable));
    view.rerender({ engines: [PG, MYSQL], canManage: true });
    fireEvent.click(root());
    assert.ok(screen.getByRole("dialog", { name: "MySQL root password" }));
  });

  test("PostgreSQL connections suggest port 5432 and only test saved settings", () => {
    show(ConnectionDialog, { engine: PG, open: true });
    const port = screen.getByRole("textbox", { name: /^Port/ });
    assert.equal(port.placeholder, "5432");
    assert.equal(port.value, "5432");
    const check = () => screen.getByRole("button", { name: db.connection.test });
    assert.equal(check().disabled, false);
    fireEvent.change(port, { target: { value: "5433" } });
    assert.equal(check().disabled, true);
  });
});

test("moving an imported local user to one address requires a new password", async (t) => {
  api.updateDatabaseUser = t.mock.fn(async () => ({}));
  const user = { id: 13, username: "reader", password_known: false, connection_preference: "localhost", host: "localhost" };
  show(EditUserDialog, { database: mysql, user, open: true });
  assert.ok(screen.getByText(db.users.editHint));
  fireEvent.click(screen.getByRole("radio", { name: db.access.remote.label }));
  assert.ok(screen.getByText(db.users.remotePasswordWarning));
  assert.equal(screen.queryByText(db.users.editHint), null);
  const host = screen.getByPlaceholderText("203.0.113.10");
  assert.equal(host.value, "");
  fireEvent.change(host, { target: { value: "192.0.2.42" } });
  const save = () => screen.getByRole("button", { name: db.users.save });
  assert.equal(save().disabled, true);
  fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: "example-value" } });
  assert.equal(save().disabled, false);
  fireEvent.click(save());
  await waitFor(() => assert.equal(api.updateDatabaseUser.mock.callCount(), 1));
  assert.deepEqual(api.updateDatabaseUser.mock.calls[0].arguments, [
    mysql.id, user.id, { connection_preference: "remote", host: "192.0.2.42", password: "example-value" },
  ]);
});

test("locking the site folder requires confirmation and keeps a refusal in the dialog", async (t) => {
  const text = messages.applications.rootLock;
  const message = "The site folder is still in use.";
  api.lockApplicationRoot = t.mock.fn(async () => {
    throw { response: { status: 422, data: { message } } };
  });
  const view = show(RootLockButton, { applicationId: 8, path: "/home/site", canManage: false });
  assert.equal(screen.queryByRole("button", { name: text.lock }), null);
  view.rerender({ canManage: true });
  fireEvent.click(screen.getByRole("button", { name: text.lock }));
  const dialog = screen.getByRole("alertdialog", { name: text.title });
  assert.ok(within(dialog).getByText("/home/site"));
  assert.equal(api.lockApplicationRoot.mock.callCount(), 0);
  await confirm(text.confirm);
  assert.equal((await within(dialog).findByRole("alert")).textContent, message);
  assert.deepEqual(api.lockApplicationRoot.mock.calls[0].arguments, [8]);
  assert.equal(screen.getByRole("button", { name: text.confirm }).disabled, false);
});

describe("Database imports and exports", () => {
  const imp = db.import;
  const exp = db.exports;
  const backup = {
    id: 41,
    database_id: mysql.id,
    file: "shop.sql",
    status: "completed",
    purpose: "import_safety",
    available: true,
    size_bytes: 1024,
    download_url: "/downloads/shop.sql",
  };
  const imported = { id: 9, status: "completed", file_name: "incoming.sql", safety_export_id: backup.id };

  function showImport(props = {}) {
    return show(DatabaseImport, { database: mysql, imports: [], canManage: true, ...props });
  }

  function selectDump(name) {
    const file = new window.File(["SELECT 1;"], name);
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [file] } });
    return file;
  }

  test("a queued import waits until the worker starts checking the file", () => {
    const view = showImport({ imports: [{ ...imported, status: "queued", step: null }] });
    assert.ok(!screen.queryByText(imp.steps.checking), "checking is shown before a worker starts");
    assert.equal(screen.getByRole("listitem", { current: "step" }).textContent, imp.status.queued);
    assert.ok(screen.getByText(imp.steps.uploading));
    view.rerender({ imports: [{ ...imported, status: "running", step: "checking" }] });
    assert.equal(screen.queryByText(imp.status.queued), null);
    assert.equal(screen.getByRole("listitem", { current: "step" }).textContent, imp.steps.checking);
  });

  test("import polling waits for Retry-After on a 429 before checking progress again", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
    api.getImports = t.mock.fn(async () => ({ data: { imports: [imported] } }));
    api.getImports.mock.mockImplementationOnce(async () => {
      throw { response: { status: 429, headers: { "retry-after": "21" } } };
    });
    showImport({ imports: [{ ...imported, status: "queued" }] });
    await act(async () => t.mock.timers.tick(2500));
    assert.equal(api.getImports.mock.callCount(), 1);
    await act(async () => t.mock.timers.tick(20999));
    assert.equal(api.getImports.mock.callCount(), 1);
    await act(async () => t.mock.timers.tick(1));
    assert.equal(api.getImports.mock.callCount(), 2);
    await act(async () => t.mock.timers.tick(5000));
    assert.equal(api.getImports.mock.callCount(), 2);
  });

  test("an import without a usable local account points to Users and blocks file selection", () => {
    const database = { ...mysql, users: [{ connection_preference: "remote", password_known: true }] };
    showImport({ database });
    assert.ok(screen.getByText(imp.noAccount));
    assert.equal(screen.getByRole("button", { name: imp.choose }).disabled, true);
    assert.equal(screen.getByRole("link", { name: imp.openUsers }).getAttribute("href"), "/databases/7?tab=users");
    selectDump("incoming.sql");
    assert.equal(screen.queryByRole("alertdialog"), null);
  });

  test("a mismatched dump warns before replacement and cancelling sends nothing", (t) => {
    api.uploadAndStartImport = t.mock.fn();
    showImport();
    selectDump("shop-postgresql.sql");
    const dialog = screen.getByRole("alertdialog", { name: "Replace everything in shop?" });
    assert.ok(within(dialog).getByText("shop-postgresql.sql"));
    assert.ok(within(dialog).getByText(/PostgreSQL dump.*MySQL database/));
    const safety = within(dialog).getByRole("checkbox");
    assert.equal(safety.getAttribute("aria-checked"), "true");
    fireEvent.click(safety);
    assert.ok(within(dialog).getByText(imp.noSafetyCopyWarning));
    fireEvent.click(within(dialog).getByRole("button", { name: imp.cancel }));
    assert.equal(screen.queryByRole("alertdialog"), null);
    assert.equal(api.uploadAndStartImport.mock.callCount(), 0);
  });

  test("a confirmed upload requests a safety copy and guards navigation until it finishes", async (t) => {
    const upload = Promise.withResolvers();
    api.uploadAndStartImport = t.mock.fn(() => upload.promise);
    showImport();
    const file = selectDump("backup.sql");
    assert.equal(api.uploadAndStartImport.mock.callCount(), 0);
    await confirm(imp.confirmLabel);
    const [id, sent, options] = api.uploadAndStartImport.mock.calls[0].arguments;
    assert.equal(id, mysql.id);
    assert.equal(sent, file);
    assert.equal(options.safetyCopy, true);
    assert.ok(screen.getByText(imp.keepOpen));
    assert.equal(window.dispatchEvent(new Event("beforeunload", { cancelable: true })), false);
    await act(async () => upload.resolve({ data: { import: { id: 5, status: "queued", file_name: file.name } } }));
    assert.ok(screen.getByText(imp.serverNote));
    assert.equal(window.dispatchEvent(new Event("beforeunload", { cancelable: true })), true);
  });

  test("only complete uploads can be retried and a refused start leaves the file available", async (t) => {
    const message = "The server needs more disk space.";
    api.startImport = t.mock.fn(async () => {
      throw { response: { status: 422, data: { message } } };
    });
    const complete = { id: 2, file_name: "full.sql", status: "uploading", size_bytes: 20, received_bytes: 20 };
    showImport({ imports: [complete, { ...complete, id: 3, file_name: "partial.sql", received_bytes: 10 }] });
    assert.ok(screen.getByText(imp.uploadUnfinished));
    const retry = screen.getByRole("button", { name: imp.startAgain });
    fireEvent.click(retry);
    assert.equal(retry.disabled, true);
    await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "error", message }]));
    assert.deepEqual(api.startImport.mock.calls[0].arguments, [mysql.id, complete.id, { safetyCopy: true }]);
    assert.ok(screen.getByText(complete.file_name));
    assert.equal(screen.getByRole("button", { name: imp.startAgain }).disabled, false);
  });

  test("viewers can read transfer history without upload, download or delete actions", () => {
    showImport({ canManage: false, imports: [imported], exports: [backup] });
    show(DatabaseExports, { database: mysql, canManage: false, exports: [backup] });
    assert.ok(screen.getByText(imported.file_name));
    assert.ok(screen.getByText(backup.file));
    assert.ok(screen.getByText(exp.importSafety));
    assert.equal(screen.queryByRole("button", { name: imp.choose }), null);
    assert.equal(screen.queryByRole("button", { name: exp.action }), null);
    assert.equal(screen.queryByRole("button", { name: exp.delete }), null);
    assert.equal(screen.queryByRole("link"), null);
  });

  test("import history shows three rows first and only links available safety copies", () => {
    const imports = [imported, ...[1, 2, 3].map((id) => ({ ...imported, id, file_name: `${id}.sql`, safety_export_id: id }))];
    showImport({ imports, exports: [backup, { ...backup, id: 1, available: false }, { ...backup, id: 2, status: "failed" }] });
    assert.ok(screen.getByText("2.sql"));
    assert.equal(screen.queryByText("3.sql"), null);
    assert.equal(screen.getByRole("link", { name: imp.backupDownload }).getAttribute("href"), backup.download_url);
    fireEvent.click(screen.getByRole("button", { name: "Show all (4)" }));
    assert.ok(screen.getByText("3.sql"));
    fireEvent.click(screen.getByRole("button", { name: imp.showLess }));
    assert.equal(screen.queryByText("3.sql"), null);
  });

  test("exports show five rows first and count only files kept for this database", () => {
    const rows = Array.from({ length: 6 }, (_, id) => ({ ...backup, id, file: `copy-${id}.sql`, available: id !== 1 }));
    const other = { ...backup, database_id: mysql.id + 1, file: "other.sql" };
    show(DatabaseExports, { database: mysql, exports: [other, ...rows], canManage: true });
    assert.ok(screen.getByText("copy-4.sql"));
    assert.equal(screen.queryByText("copy-5.sql"), null);
    assert.ok(screen.getByText(exp.fileGone));
    assert.ok(screen.getByText(/5 exports kept here/));
    assert.equal(screen.getAllByRole("link", { name: exp.download }).length, 4);
    fireEvent.click(screen.getByRole("button", { name: "Show all (6)" }));
    assert.ok(screen.getByText("copy-5.sql"));
    assert.equal(screen.queryByText(other.file), null);
  });

  test("a completed export stays downloadable until a fresh server list replaces it", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    api.getExports = t.mock.fn(async () => ({ data: { exports: [backup] } }));
    const queued = { id: backup.id, database_id: mysql.id, status: "queued" };
    const view = show(DatabaseExports, { database: mysql, canManage: true, exports: [queued] });
    assert.equal(screen.getByRole("button", { name: exp.inProgress }).disabled, true);
    assert.equal(screen.queryByRole("link", { name: exp.download }), null);
    await act(async () => t.mock.timers.tick(3000));
    assert.ok(screen.getByText(exp.status.completed));
    assert.equal(screen.getByRole("link", { name: exp.download }).getAttribute("href"), backup.download_url);
    await act(async () => t.mock.timers.tick(6000));
    assert.equal(api.getExports.mock.callCount(), 1);
    view.rerender({ exports: [] });
    assert.ok(screen.getByText(exp.empty));
    assert.equal(screen.queryByRole("link", { name: exp.download }), null);
  });

  test("deleting an export asks first and prevents a second request while pending", async (t) => {
    const deletion = Promise.withResolvers();
    api.deleteExport = t.mock.fn(() => deletion.promise);
    show(DatabaseExports, { database: mysql, canManage: true, exports: [backup] });
    fireEvent.click(screen.getByRole("button", { name: exp.delete }));
    assert.ok(screen.getByRole("alertdialog", { name: exp.deleteTitle }));
    assert.ok(screen.getByText(exp.deleteDescription));
    assert.equal(api.deleteExport.mock.callCount(), 0);
    await confirm(exp.deleteSubmit);
    assert.equal(screen.getByRole("button", { name: exp.deleting }).disabled, true);
    assert.equal(globalThis.__refreshes, 0);
    await act(async () => deletion.resolve());
    assert.equal(api.deleteExport.mock.callCount(), 1);
    assert.deepEqual(api.deleteExport.mock.calls[0].arguments, [backup.id]);
    assert.equal(globalThis.__refreshes, 1);
    assert.equal(screen.queryByRole("alertdialog"), null);
    assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: exp.deleted }]);
  });
});

describe("Databases page requests", () => {
  const site = (over) => ({ id: 1, name: "blog", domain: "blog.test", site_type: "wordpress", status: "active", ...over });
  const row = { ...mysql, application_id: null, size_bytes: 10, size_human: "10 B" };
  const meta = (total) => ({ current_page: 1, last_page: 1, per_page: 100, total });
  const listProps = { data: [row], meta: { current_page: 1, last_page: 1, per_page: 10, total: 1 }, engines: [MYSQL], canManage: true };
  let asked, answers;

  beforeEach(() => {
    asked = [];
    answers = {
      "/applications": { applications: [site(), site({ id: 2, name: "pma", domain: "pma.test", site_type: "phpmyadmin" })], meta: meta(2) },
      "/site-types": { site_types: [] },
      "/databases": { databases: [{ ...row, id: 9, name: "taken", application_id: 1 }], meta: meta(1) },
    };
    globalThis.__databaseClient = async (path) => {
      asked.push(path);
      const answer = await answers[path];
      if (!answer) throw new Error("offline");
      return { data: answer };
    };
  });

  const openMenu = () => fireEvent.keyDown(screen.getAllByRole("button", { name: "Actions: shop" })[0], { key: "Enter" });

  test("the list asks for nothing until a menu or dialog opens", () => {
    show(DatabasesTable, listProps);
    assert.ok(screen.getAllByText("shop").length);
    assert.deepEqual(asked, []);
  });

  test("the row menu shows the tools as loading, then offers the installed one", async () => {
    let answer;
    answers["/applications"] = new Promise((resolve) => { answer = resolve; });
    show(DatabasesTable, listProps);
    openMenu();
    const loading = await screen.findByRole("menuitem", { name: db.phpmyadmin.open });
    assert.equal(loading.getAttribute("aria-busy"), "true");
    assert.equal(loading.getAttribute("aria-disabled"), "true");
    await act(async () => answer({ applications: [site({ site_type: "phpmyadmin" })], meta: meta(1) }));
    await waitFor(() => assert.equal(screen.getByRole("menuitem", { name: db.phpmyadmin.open }).getAttribute("aria-busy"), null));
    // Adminer isn't on this server, so the menu offers to install it.
    assert.ok(await screen.findByRole("menuitem", { name: db.adminer.install }));
    assert.equal(asked.filter((path) => path === "/applications").length, 1);
  });

  test("a MongoDB row has no tools to look up", async () => {
    show(DatabasesTable, { ...listProps, data: [{ ...row, engine: "mongodb", driver: "mongo" }] });
    openMenu();
    await screen.findByRole("menuitem", { name: db.delete.action });
    assert.deepEqual(asked, []);
  });

  test("tools are looked up on their own when the server has more applications than one page", async () => {
    const calls = [];
    globalThis.__databaseClient = async (path, params) => {
      calls.push(params?.["filter[site_type]"] ?? path);
      return { data: path === "/site-types" ? { site_types: [] } : { applications: [site()], meta: meta(250) } };
    };
    show(DatabasesTable, listProps);
    openMenu();
    await waitFor(() => assert.ok(calls.includes("phpmyadmin") && calls.includes("adminer")));
  });

  test("the picker waits for its data, marks linked applications and reuses the answers", async () => {
    const list = show(DatabasesTable, listProps);
    fireEvent.click(screen.getByRole("button", { name: db.create.action }));
    assert.ok(screen.getByText(messages.common.applicationContext.loading).closest("button").disabled);
    await waitFor(() => assert.deepEqual([...asked].sort(), ["/applications", "/databases", "/site-types"]));
    await waitFor(() => assert.equal(screen.queryByText(messages.common.applicationContext.loading), null));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getAllByText(db.columns.notLinked)[0]);
    await screen.findByText(db.attach.hint);
    assert.equal(asked.length, 3);
    fireEvent.click(document.getElementById("attach-application"));
    assert.equal((await screen.findByRole("option", { name: /blog/ })).disabled, true);
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: db.attach.cancel }));
    list.rerender({ data: [{ ...row }] });
    fireEvent.click(screen.getAllByText(db.columns.notLinked)[0]);
    await waitFor(() => assert.equal(asked.filter((path) => path === "/databases").length, 2));
    assert.equal(asked.filter((path) => path === "/applications").length, 1);
  });

  test("a failed picker says so and can be tried again without closing the dialog", async () => {
    const working = answers["/applications"];
    answers["/applications"] = null;
    show(DatabasesTable, listProps);
    fireEvent.click(screen.getAllByText(db.columns.notLinked)[0]);
    const alert = await screen.findByText(messages.common.applicationContext.loadFailed);
    answers["/applications"] = working;
    fireEvent.click(within(alert).getByRole("button", { name: messages.common.applicationContext.retry }));
    await waitFor(() => assert.equal(screen.queryByText(messages.common.applicationContext.loadFailed), null));
  });

  test("root password details are requested when its dialog opens", async () => {
    let calls = 0;
    api.getConnections = async () => {
      calls += 1;
      return { data: { connections: [{ engine: "mysql", has_root_password: true }] } };
    };
    show(EngineBar, { engines: [MYSQL], canManage: true });
    assert.equal(calls, 0);
    fireEvent.click(screen.getByRole("button", { name: db.rootPassword.action }));
    assert.ok(await screen.findByText(db.rootPassword.descriptionKnown));
    assert.equal(calls, 1);
  });

  test("the page waits only for the engines, the list and the last exports", async () => {
    globalThis.__databasePage = {
      reads: [],
      permissions: ["database", "application"].map((name) => ({ level: "server", name, permissions: { view: true, manage: true } })),
      responses: {
        "/databases/engines": { engines: [MYSQL, PG] },
        "/databases": { databases: [row], meta: listProps.meta },
        "/databases/exports": { exports: [] },
      },
    };
    const stubs = "tests/support/databases-page-stubs.js";
    const { default: DatabasesPage } = await loadComponent("app/(app)/databases/page.jsx", {
      "@/lib/api/read": stubs,
      "@/lib/permissions/get-permissions": stubs,
      "@/lib/tables/remembered-per-page": stubs,
      "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
      "next-intl/server": "tests/support/dashboard-intl-stub.js",
      "next/headers": "tests/support/ssr-stubs.js",
      "next/navigation": stubs,
    });
    const { prerender } = await import("react-dom/static");
    globalThis.__databasePage.responses["/databases"].meta = { ...listProps.meta, unlinked_total: 4 };
    globalThis.__databasePage.responses["/databases/untracked"] = { untracked: { mysql: ["old_shop"], postgresql: null } };
    const page = await DatabasesPage({ searchParams: Promise.resolve({}) });
    const asked = () => globalThis.__databasePage.reads.map((url) => url.split("?")[0]).sort();
    assert.deepEqual(asked(), ["/databases", "/databases/engines", "/databases/exports"]);
    const { prelude } = await prerender(createElement(DatabaseHarness, { messages }, page));
    const html = (await new Response(prelude).text()).replace(/<[^>]+>/g, "");
    assert.match(html, /4 databases are not linked/);
    assert.ok(html.includes("check PostgreSQL for databases created outside the panel"));
    assert.ok(html.includes("check whether MySQL accepts connections"), "the answer had no remote access state");
    // One request each for untracked databases and remote access, however many engines run.
    assert.deepEqual(asked(), ["/databases", "/databases/engines", "/databases/engines", "/databases/exports", "/databases/untracked"]);
  });
});

describe("Single database page requests", () => {
  const stubs = "tests/support/databases-page-stubs.js";
  const site = (over) => ({ id: 4, name: "Bookshop", domain: "shop.test", site_type: "wordpress", status: "active", system_user: { id: 1, username: "shop" }, ...over });
  const meta = { current_page: 1, last_page: 1, per_page: 100, total: 1 };
  const linked = { ...mysql, application_id: 4, users: [], size_human: "1 MB" };
  let page;

  beforeEach(async () => {
    globalThis.__databasePage = {
      reads: [],
      permissions: ["database", "application", "backup"].map((name) => ({ level: "server", name, permissions: { view: true, manage: true } })),
      responses: {
        "/databases/7": { database: linked },
        "/databases/engines": { engines: [MYSQL] },
        "/databases/exports": { exports: [] },
        "/databases/7/tables": { tables: [{ name: "a" }, { name: "b" }] },
        "/databases/7/imports": { imports: [] },
        "/databases/7/backups": { backups: [], meta },
        "/databases/7/backup-target": { backup_target: null, backed_up_with: { application_id: 4, application_name: "Bookshop" } },
        "/applications": { applications: [site(), site({ id: 5, site_type: "phpmyadmin" }), site({ id: 6, site_type: "adminer" })], meta: { ...meta, total: 3 } },
        "/applications/4": { application: site() },
        "/applications/4/backup-target": { backup_target: { type: "full" } },
        "/integrations/storage/destinations": { destinations: [] },
        "/backup-targets/options": { options: null },
      },
    };
    page ??= await loadComponent("app/(app)/databases/[database]/page.jsx", {
      "@/lib/api/read": stubs,
      "@/lib/api/server-fetch": stubs,
      "@/lib/permissions/get-permissions": stubs,
      "@/lib/tables/remembered-per-page": stubs,
      "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
      "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
      "next-intl/server": "tests/support/dashboard-intl-stub.js",
      "next/headers": stubs,
      "next/navigation": stubs,
    });
  });

  const paths = () => globalThis.__databasePage.reads.map((url) => url.split("?")[0]).sort();
  const BASE = ["/databases/7", "/databases/engines", "/databases/exports"];
  async function whole(tab) {
    const { prerender } = await import("react-dom/static");
    const element = await page.default({ params: Promise.resolve({ database: "7" }), searchParams: Promise.resolve(tab ? { tab } : {}) });
    const { prelude } = await prerender(createElement(DatabaseHarness, { messages }, element));
    return new Response(prelude).text();
  }

  test("the page appears after the database, its engine and the exports", async () => {
    await page.default({ params: Promise.resolve({ database: "7" }), searchParams: Promise.resolve({}) });
    assert.deepEqual(paths(), BASE);
  });

  test("Overview never reads imports, backups, storage or application types", async () => {
    const html = await whole();
    assert.deepEqual(paths(), [...BASE, "/applications", "/applications/4", "/applications/4/backup-target", "/databases/7/tables"].sort());
    assert.match(html, /Bookshop/);
    assert.match(html, new RegExp(db.usedBy.included.slice(0, 20)));
    assert.match(html, new RegExp(db.phpmyadmin.open));
  });

  test("each heavy tab reads its own data only when the address asks for it", async () => {
    await whole("exports");
    assert.ok(paths().includes("/databases/7/imports"));
    assert.ok(!paths().includes("/integrations/storage/destinations"));
    globalThis.__databasePage.reads = [];
    await whole("backups");
    assert.ok(["/databases/7/backup-target", "/databases/7/backups", "/backup-targets/options", "/integrations/storage/destinations"].every((path) => paths().includes(path)));
    assert.ok(!paths().includes("/databases/7/imports"));
  });

  test("app types are read only when a tool is missing", async () => {
    globalThis.__databasePage.responses["/applications"] = { applications: [site(), site({ id: 5, site_type: "phpmyadmin" })], meta: { ...meta, total: 2 } };
    globalThis.__databasePage.responses["/site-types"] = { site_types: [] };
    const html = await whole();
    assert.ok(paths().includes("/site-types"));
    assert.match(html, new RegExp(db.adminer.install));
  });

  test("an unlinked database looks at its own backups instead of an application's", async () => {
    globalThis.__databasePage.responses["/databases/7"] = { database: { ...linked, application_id: null } };
    await whole();
    assert.ok(paths().includes("/databases/7/backups"));
    assert.ok(!paths().some((path) => path.startsWith("/applications/")));
  });

  test("Change and Delete wait until the page knows who uses the database", () => {
    show(DatabaseDetailsCard, { database: linked, engineName: "MySQL", canManage: true, pending: true });
    assert.equal(screen.getByRole("button", { name: db.usedBy.change }).disabled, true);
    assert.equal(screen.queryByText(db.usedBy.unknownSite), null);
    assert.equal(screen.queryByText(db.usedBy.noneWarning), null);
  });
});

