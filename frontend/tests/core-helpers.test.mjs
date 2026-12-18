import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { z } from "zod";
import { actionsForScope, typesForScope } from "../lib/activity-log/labels.js";
import { pickFeedRows } from "../lib/activity-log/pick-feed-rows.js";
import { readErrorBody } from "../lib/api/error-body.js";
import { genericErrorMessage, setGenericErrorMessage } from "../lib/api/generic-error.js";
import { ResponseShapeError, parsedOr, parsedOrThrow } from "../lib/api/parse-response.js";
import { RequestFailedError } from "../lib/api/request-failed.js";
import { TRANSPORT_RETRY_DELAY_MS } from "../lib/api/retry.js";
import { isPanelUnavailable } from "../lib/api/unavailable.js";
import { phpVersionShown } from "../lib/applications/php-version-shown.js";
import { withServableRenderingTypes } from "../lib/applications/rendering-options.js";
import { sortDirection } from "../lib/data-table/sort-direction.js";
import { banAgeSeconds } from "../lib/fail2ban/ban-age.js";
import { deleteRuleBodyKey } from "../lib/firewall/state.js";
import { formatDockerSize, formatMemoryBudget, localizeSizeText } from "../lib/format/bytes.js";
import { keepInteger } from "../lib/format/keep-integer.js";
import { lineLevel, matchesSeverity } from "../lib/logs/severity.js";
import { siteTypesResponseSchema } from "../lib/schemas/application.js";
import {
  createDatabaseSchema, databaseUserFormSchema, databaseUsernameProblem, hostProblem, passwordFormSchema,
} from "../lib/schemas/database.js";
import { addDomainFormSchema } from "../lib/schemas/domain.js";
import { workerFormSchema, WORKER_FORM_DEFAULTS } from "../lib/schemas/worker.js";
import { nextSearchValue } from "../lib/tables/search-sync.js";
import { loadComponent } from "./support/dom.mjs";

describe("API responses", () => {
  const schema = z.object({ rolled_back: z.boolean(), name: z.string() });

  test("valid responses pass through without a warning", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    const response = { rolled_back: false, name: "ok" };
    assert.deepEqual(parsedOr(schema, response, "source"), response);
    assert.equal(warn.mock.callCount(), 0);
  });

  test("a malformed response returns the fallback and identifies the broken field", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    const fallback = { fallback: true };
    assert.deepEqual(parsedOr(schema, { rolled_back: null, name: "x" }, "getExports", fallback), fallback);
    assert.equal(warn.mock.callCount(), 1);
    const warning = warn.mock.calls[0].arguments.join(" ");
    assert.match(warning, /getExports/);
    assert.match(warning, /rolled_back/);
  });

  test("invalid action responses throw a named error with the source of the request", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    assert.throws(
      () => parsedOrThrow(schema, { rolled_back: null, name: "x" }, "startPanelUpdate"),
      (error) => error instanceof ResponseShapeError && error.source === "startPanelUpdate",
    );
    assert.equal(warn.mock.callCount(), 1);
    assert.match(warn.mock.calls[0].arguments.join(" "), /rolled_back/);
  });

  test("one warning lists at most five invalid fields", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    const wide = z.object(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, z.string()])));
    parsedOr(wide, {}, "wide");
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(warn.mock.calls[0].arguments.join(" ").match(/f\d: /g).length, 5);
  });

  test("a blank or missing translation cannot erase the fallback error", (t) => {
    const original = genericErrorMessage();
    t.after(() => setGenericErrorMessage(original));
    setGenericErrorMessage("");
    assert.equal(genericErrorMessage(), original);
    setGenericErrorMessage(null);
    assert.equal(genericErrorMessage(), original);
    setGenericErrorMessage("Algo salió mal");
    assert.equal(genericErrorMessage(), "Algo salió mal");
  });

  test("network, gateway, server and rejected requests have distinct explanations", () => {
    for (const [kind, statuses] of Object.entries({
      network: [null], rejected: [301, 400, 405, 422], forbidden: [403], notFound: [404],
      server: [500, 507], gateway: [502, 504],
    })) {
      for (const status of statuses) {
        assert.equal(new RequestFailedError({ url: "https://api.example.test/auth/me", status }).kind, kind, String(status));
      }
    }
  });

  test("error messages ignore HTML, prefer field errors and truncate long replies", async () => {
    const html = new Response("<h1>Bad gateway</h1>", { headers: { "content-type": "text/html" } });
    assert.deepEqual(await readErrorBody(html), { message: null, debug: false });
    const validation = Response.json({ message: "Invalid data", errors: { name: ["Name is taken"] } });
    assert.deepEqual(await readErrorBody(validation), { message: "Name is taken", debug: false });
    const long = await readErrorBody(Response.json({ message: "a".repeat(350) }));
    assert.equal(long.message, `${"a".repeat(299)}…`);
  });
});

describe("Server-side reads", () => {
  const originalUrl = process.env.NEXT_PUBLIC_API_URL;
  const schema = z.object({ ok: z.boolean() });
  let read, getPermissions;

  before(async () => {
    const stubs = {
      "next/headers": "tests/support/ssr-stubs.js",
      "next/navigation": "tests/support/ssr-stubs.js",
      "@/lib/i18n/server-locale": "tests/support/ssr-stubs.js",
      "@/lib/applications/get-applications": "tests/support/ssr-stubs.js",
      "@/lib/auth/signed-out-path": "tests/support/ssr-stubs.js",
    };
    process.env.NEXT_PUBLIC_API_URL = "https://api.example.test";
    ({ read } = await loadComponent("lib/api/read.js", stubs));
    ({ getPermissions } = await loadComponent("lib/permissions/get-permissions.js", stubs));
  });

  after(() => {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = originalUrl;
  });

  function stubFetch(t, ...answers) {
    const calls = [];
    const memo = new Map();
    const network = async () => {
      const answer = answers[Math.min(calls.length, answers.length - 1)];
      calls.push(Date.now());
      if (answer instanceof Error) throw answer;
      const body = answer === 503 ? { message: "Applying an update." } : { permissions: [{ key: "application" }], ok: true };
      return Response.json(body, { status: answer });
    };
    // Next reuses even a rejected GET within a render unless the retry has a signal.
    t.mock.method(globalThis, "fetch", (url, init) => {
      if (init?.signal) return network();
      if (!memo.has(String(url))) memo.set(String(url), network());
      return memo.get(String(url)).then((res) => res.clone());
    });
    return calls;
  }

  const timeout = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });

  test("a page read retries a connection timeout after a delay", async (t) => {
    const calls = stubFetch(t, timeout(), 200);
    const result = await read("/site-types", schema);
    assert.equal(result.failed, false);
    assert.equal(result.data.ok, true);
    assert.equal(calls.length, 2);
    assert.ok(calls[1] - calls[0] >= TRANSPORT_RETRY_DELAY_MS - 20);
  });

  test("two connection failures stop retries and report a network failure", async (t) => {
    t.mock.method(console, "error", () => {});
    const calls = stubFetch(t, timeout(), timeout());
    const result = await read("/site-types", schema);
    assert.equal(result.failure, "network");
    assert.equal(calls.length, 2);
  });

  test("identical reads in one render share a request", async (t) => {
    const calls = stubFetch(t, 200);
    await Promise.all([read("/site-types", schema), read("/site-types", schema)]);
    assert.equal(calls.length, 1);
  });

  test("a page read does not retry an HTTP 500 response", async (t) => {
    t.mock.method(console, "error", () => {});
    const calls = stubFetch(t, 500);
    const result = await read("/site-types", schema);
    assert.equal(result.status, 500);
    assert.equal(calls.length, 1);
  });

  test("a permission read backs off and recovers from a connection timeout", async (t) => {
    const calls = stubFetch(t, timeout(), 200);
    assert.deepEqual(await getPermissions(), [{ key: "application" }]);
    assert.equal(calls.length, 2);
    assert.ok(calls[1] - calls[0] >= 900);
  });

  test("a permission retry bypasses a cached gateway error", async (t) => {
    const calls = stubFetch(t, 502, 200);
    assert.deepEqual(await getPermissions(), [{ key: "application" }]);
    assert.equal(calls.length, 2);
  });

  test("maintenance during a permission lookup is not mistaken for missing permissions", async (t) => {
    stubFetch(t, 503);
    await assert.rejects(getPermissions(), isPanelUnavailable);
  });

  test("an expired permission lookup redirects to sign-in", async (t) => {
    stubFetch(t, 419);
    await assert.rejects(getPermissions(), /redirect \/login/);
  });
});

describe("Application setup", () => {
  const gitSite = {
    name: "git",
    fields: [
      { name: "repository", type: "select" },
      { name: "php_version", type: "select", source: "php_versions" },
      {
        name: "rendering_type", type: "select",
        options: [
          { value: "php", label: "PHP application" },
          { value: "ssr", label: "Server-side rendering" },
          { value: "csr", label: "Client-side rendering" },
          { value: "static", label: "Static site" },
        ],
      },
    ],
  };
  const fields = (profiles) => withServableRenderingTypes([gitSite], profiles)[0].fields;
  const names = (profiles) => fields(profiles).map((field) => field.name);
  const options = (profiles) => fields(profiles).find((field) => field.name === "rendering_type").options.map((o) => o.value);

  test("Node and static servers do not offer PHP", () => {
    assert.deepEqual(options(["node", "static"]), ["ssr", "csr", "static"]);
  });

  test("a server with PHP, Node and static support offers all four rendering modes", () => {
    assert.deepEqual(options(["php", "node", "static"]), ["php", "ssr", "csr", "static"]);
  });

  test("the PHP version picker is removed only when PHP is known to be unavailable", () => {
    assert.deepEqual(names(["node", "static"]), ["repository", "rendering_type"]);
    assert.deepEqual(names(["php", "node", "static"]), ["repository", "php_version", "rendering_type"]);
    assert.deepEqual(names(null), ["repository", "php_version", "rendering_type"]);
  });

  test("a static server supports client-side rendering without Node", () => {
    assert.deepEqual(options(["static"]), ["csr", "static"]);
  });

  test("unknown serving profiles leave the rendering options intact", () => {
    for (const profiles of [null, []]) assert.deepEqual(options(profiles), ["php", "ssr", "csr", "static"]);
  });

  test("an unsupported profile does not leave an empty rendering selector", () => {
    assert.deepEqual(options(["docker"]), ["php", "ssr", "csr", "static"]);
  });

  test("unrelated site types and repository fields are unchanged", () => {
    const wordpress = { name: "wordpress", fields: [{ name: "php_version", type: "select", source: "php_versions" }] };
    const [out] = withServableRenderingTypes([wordpress], ["node", "static"]);
    assert.equal(out, wordpress);
    assert.deepEqual(fields(["node", "static"])[0], { name: "repository", type: "select" });
  });

  test("Git build templates survive parsing, including empty template lists", () => {
    const fields = [
      { name: "package_manager", label: "PM", build_templates: { npm: "npm ci\nnpm run build" } },
      { name: "x", label: "X", build_templates: [] },
    ];
    const parsed = siteTypesResponseSchema.parse({ site_types: [{ name: "git", title: "Git", fields }] });
    assert.equal(parsed.site_types[0].fields[0].build_templates.npm, "npm ci\nnpm run build");
    assert.deepEqual(parsed.site_types[0].fields[1].build_templates, {});
  });

  test("a Node Git app does not advertise a PHP version", () => {
    assert.equal(phpVersionShown({ site_type: "git", rendering_type: "ssr", php_version: "8.4" }), null);
    assert.equal(phpVersionShown({ site_type: "git", rendering_type: "php", php_version: "8.4" }), "8.4");
    assert.equal(phpVersionShown({ site_type: "wordpress", php_version: "8.3" }), "8.3");
  });
});

describe("Form inputs", () => {
  test("integer inputs discard punctuation, signs and exponents", () => {
    assert.equal(keepInteger("e-.8080"), "8080");
    assert.equal(keepInteger("80.80"), "8080");
    assert.equal(keepInteger(""), "");
    assert.equal(keepInteger(null), "");
  });

  test("domain aliases are trimmed and lowercased without accepting invalid names", () => {
    const parse = (domain) => addDomainFormSchema.safeParse({ domain, type: "alias", redirect_to: "", redirect_status: 301 });
    for (const input of ["Example.com", "EXAMPLE.COM", "  Example.Com  "]) {
      const result = parse(input);
      assert.ok(result.success, input);
      assert.equal(result.data.domain, "example.com");
    }
    for (const bad of ["bad_host", "-nope.com", "no-dot", "", "exa mple.com"]) assert.equal(parse(bad).success, false, bad);
  });

  test("extra worker configuration rejects environment directives but allows process settings", () => {
    const base = { ...WORKER_FORM_DEFAULTS, name: "q", command: "sleep 1" };
    assert.equal(workerFormSchema.safeParse({ ...base, extra_config: "  Environment = A=1" }).success, false);
    assert.equal(workerFormSchema.safeParse({ ...base, extra_config: "startsecs=5\nstopsignal=INT" }).success, true);
  });

  test("database forms enforce username, host and password restrictions", () => {
    assert.equal(databaseUsernameProblem("u".repeat(32)), null);
    assert.equal(databaseUsernameProblem("u".repeat(33)), "max32");
    assert.equal(databaseUsernameProblem("root"), "databaseUsernameReserved");
    assert.equal(databaseUsernameProblem("a-b"), "databaseUsername");
    assert.equal(hostProblem("203.0.113.0/24"), null);
    assert.equal(hostProblem("example.com"), "databaseHost");
    assert.equal(hostProblem("2001:db8::1"), "databaseHost");
    assert.equal(hostProblem(""), "required_host");
    const user = { username: "ok_user", connection_preference: "localhost" };
    assert.equal(databaseUserFormSchema.safeParse({ ...user, password: "short" }).success, false);
    assert.equal(databaseUserFormSchema.safeParse({ ...user, password: "" }).success, true);
    const create = createDatabaseSchema(new Set()).safeParse({
      name: "db1", engine: "mariadb", create_user: true, username: "root", connection_preference: "remote", host: "example.com",
    });
    assert.deepEqual(create.error.issues.map((i) => i.message).sort(), ["databaseHost", "databaseUsernameReserved"]);
    assert.equal(passwordFormSchema.safeParse({ password: "x".repeat(256) }).success, false);
  });
});

describe("Activity feed", () => {
  const group = (action, id) => ({ key: String(id), newest: { id, action }, count: 1 });

  test("frequent logins leave room for other events", () => {
    const groups = [
      group("logged_in", 9), group("logged_in", 8), group("logged_in", 7),
      group("role_assigned", 6), group("logged_in", 5), group("password_changed", 4),
    ];
    const rows = pickFeedRows(groups, { max: 6 });
    assert.deepEqual(rows.map((r) => r.newest.action), ["logged_in", "logged_in", "role_assigned", "password_changed"]);
  });

  test("filtering quiet events preserves their order", () => {
    const groups = [group("logged_in", 5), group("deleted", 4), group("logged_in", 3), group("created", 2)];
    assert.deepEqual(pickFeedRows(groups, { max: 4, maxQuiet: 1 }).map((r) => r.newest.id), [5, 4, 2]);
  });

  test("the row limit applies even when every event is important", () => {
    const groups = Array.from({ length: 20 }, (_, i) => group("created", 100 - i));
    assert.equal(pickFeedRows(groups, { max: 6 }).length, 6);
  });

  test("a feed containing only logins still shows them", () => {
    const groups = [group("logged_in", 3), group("logged_in", 2), group("logged_in", 1)];
    assert.equal(pickFeedRows(groups, { max: 6, maxQuiet: 0 }).length, 3);
  });

  test("callers can choose which actions to limit", () => {
    const groups = [group("synced", 3), group("synced", 2), group("created", 1)];
    const rows = pickFeedRows(groups, { max: 6, quiet: ["synced"], maxQuiet: 1 });
    assert.deepEqual(rows.map((r) => r.newest.id), [3, 1]);
  });

  test("empty and missing activity yield an empty feed", () => {
    assert.deepEqual(pickFeedRows([]), []);
    assert.deepEqual(pickFeedRows(), []);
  });

  test("server log filters exclude account actions", () => {
    const types = ["user", "central"];
    const actions = { all: ["logged_in", "enabled"], user: ["logged_in"], central: ["enabled"] };
    assert.deepEqual(typesForScope(types, "server"), []);
    assert.deepEqual(actionsForScope(actions, types, "server").all, []);
    assert.deepEqual(actionsForScope({ all: ["created"] }, [], "server").all, ["created"]);
  });
});

describe("Table queries", () => {
  test("clearing the URL empties the search field", () => {
    assert.equal(nextSearchValue({ urlValue: "", seenUrlValue: "zzz", value: "zzz" }), "");
  });

  test("following a search link adopts the new term", () => {
    assert.equal(nextSearchValue({ urlValue: "nginx", seenUrlValue: "", value: "" }), "nginx");
  });

  test("a debounced URL update preserves trailing spaces in the search field", () => {
    assert.equal(nextSearchValue({ urlValue: "abc", seenUrlValue: "", value: "abc" }), "abc");
    assert.equal(nextSearchValue({ urlValue: "abc", seenUrlValue: "", value: "abc " }), "abc ");
  });

  test("typing between URL updates is left alone", () => {
    assert.equal(nextSearchValue({ urlValue: "ab", seenUrlValue: "ab", value: "abcd" }), "abcd");
  });

  test("sort direction applies only to the exact column in the URL", () => {
    assert.equal(sortDirection("name", "name"), "ascending");
    assert.equal(sortDirection("-name", "name"), "descending");
    assert.equal(sortDirection(null, "name"), "none");
    assert.equal(sortDirection("created_at", "name"), "none");
    assert.equal(sortDirection("-names", "name"), "none");
  });
});

describe("Size formatting", () => {
  const format = (locale) => ({ number: (value, options) => new Intl.NumberFormat(locale, options).format(value) });

  test("API sizes keep their digits and use the reader's separators", () => {
    assert.equal(localizeSizeText("1.6 GB", format("en")), "1.6 GB");
    assert.equal(localizeSizeText("1.6 GB", format("de")), "1,6 GB");
    assert.equal(localizeSizeText("1,000 MB", format("de")), "1.000 MB");
    assert.equal(localizeSizeText("408 MB", format("fr")), "408 MB");
    assert.equal(localizeSizeText("0 B", format("ru")), "0 B");
  });

  test("placeholders and unknown sizes pass through unchanged", () => {
    assert.equal(localizeSizeText("—", format("de")), "—");
    assert.equal(localizeSizeText("not measured", format("de")), "not measured");
    assert.equal(localizeSizeText(null, format("de")), null);
  });

  test("Docker sizes use localized file size units and rounding", () => {
    assert.equal(formatDockerSize("1.618MB", format("en")), "1.6 MB");
    assert.equal(formatDockerSize("1.618MB", format("de")), "1,6 MB");
    assert.equal(formatDockerSize("0B", format("en")), "0 B");
    assert.equal(formatDockerSize("12.3kB", format("fr")), "12,3 KB");
    assert.equal(formatDockerSize("", format("en")), null);
  });

  test("the PHP memory budget uses the reader's decimal separator", () => {
    const gb = 1024 ** 3;
    assert.equal(formatMemoryBudget(3.8 * gb, format("en")), "3.8 GB");
    assert.equal(formatMemoryBudget(3.8 * gb, format("de")), "3,8 GB");
    assert.equal(formatMemoryBudget(7.5 * gb, format("ru")), "7,5 GB");
    assert.equal(formatMemoryBudget(4 * gb, format("fr")), "4 GB");
    assert.equal(formatMemoryBudget(512 * 1024 ** 2, format("es")), "512 MB");
    assert.equal(formatMemoryBudget(0, format("pt")), "0 MB");
  });
});

test("web logs classify denied requests as warnings and gateway failures as errors", () => {
  const line = '192.0.2.1 - - [13/Aug/2026:05:12:33 +0000] "GET /wp-admin?a=b HTTP/1.1" 403 512 "-" "curl/8"';
  assert.equal(lineLevel(line, "system"), null);
  assert.equal(lineLevel(line, "web"), "warn");
  assert.equal(matchesSeverity(line, "web", "warnings"), true);
  assert.equal(matchesSeverity(line, "system", "warnings"), false);
  const failing = line.replace(" 403 ", " 502 ");
  assert.equal(lineLevel(failing, "web"), "error");
  assert.equal(matchesSeverity(failing, "web", "errors"), true);
});

test("ban age uses the duration and remaining time, not the browser time zone", () => {
  const banned_at = "2026-10-14 03:50:55";
  assert.equal(banAgeSeconds({ banned_at, expires_at: "2026-10-14 04:50:55", seconds_left: 180 }), 3420);
  assert.equal(banAgeSeconds({ banned_at, expires_at: null, seconds_left: null }), null);
});

test("deleting a firewall rule explains the effect of its action and enabled state", () => {
  assert.equal(deleteRuleBodyKey(true, { action: "allow" }), "rules.confirmBodyOn");
  assert.equal(deleteRuleBodyKey(true, { action: "deny" }), "rules.confirmBodyOnDeny");
  assert.equal(deleteRuleBodyKey(true, { action: "allow", enabled: false }), "rules.confirmBodyRuleOff");
  assert.equal(deleteRuleBodyKey(false, { action: "deny" }), "rules.confirmBodyOff");
});

describe("Panel style checks", () => {
  const run = (script) => execFileSync(process.execPath, [`scripts/${script}.mjs`], { encoding: "utf8" });

  test("panel pages pass the shared heading check", () => {
    assert.match(run("check-page-header"), /page headers ok/);
  });

  test("the panel passes the minimum text size check", () => {
    assert.match(run("check-type-floor"), /type floor ok/);
  });

  test("the card padding check accounts for cards padded by their content", () => {
    const result = run("check-card-padding");
    assert.match(result, /card padding ok/);
    assert.match(result, /\d+ content-padded cards/);
  });
});
