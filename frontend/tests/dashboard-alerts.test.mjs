import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createTranslator } from "use-intl";
import { locales } from "../i18n/routing.js";
import { dominantReason, firstLine, summarizeAttention } from "../lib/admin/attention-summary.js";
import { centralState, updateAttention } from "../lib/admin/dashboard-facts.js";
import { containerState, describeWarnings, healthWarnings } from "../lib/applications/container-state.js";
import { attentionFindings } from "../lib/dashboard/attention.js";

const messages = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

test("Central reads connected only once Central has used the key", () => {
  assert.equal(centralState(null), null, "a failed read gives no verdict");
  assert.equal(centralState({ enabled: false }), "off");
  // A key can exist before Central makes its first connection.
  assert.equal(centralState({ enabled: true, connected: false }), "waiting");
  assert.equal(centralState({ enabled: true, connected: true }), "on");
});

test("a failed update and an update that cannot start each get an attention row", () => {
  const blocked = updateAttention({
    update_available: true,
    available: { version: "7.1.0" },
    preflight: {
      ready: false,
      checks: [
        { key: "clean_working_tree", passed: false },
        { key: "free_memory", passed: false, advisory: true },
        { key: "free_disk", passed: true },
      ],
    },
  });
  assert.deepEqual(blocked.blocked, { version: "7.1.0", keys: ["clean_working_tree"] }, "advisory checks never block");
  assert.equal(blocked.failed, null);

  const failed = updateAttention({ latest_run: { status: "failed", reason_title: "Migrations failed" }, update_available: false });
  assert.deepEqual(failed.failed, { reason: "Migrations failed" });
  assert.equal(failed.blocked, null);

  assert.deepEqual(updateAttention({ update_available: false, preflight: { ready: false, checks: [] } }), { failed: null, blocked: null });
  assert.deepEqual(updateAttention({ update_available: true, preflight: { ready: true, checks: [] } }), { failed: null, blocked: null });
  assert.deepEqual(updateAttention(null), { failed: null, blocked: null });
});

const check = (key, status, title) => ({ key, status, title });
const group = (count, error) => ({
  count,
  occurrences: Array.from({ length: count }, () => ({ error })),
});

test("stderr is reduced to its first meaningful line", () => {
  assert.equal(firstLine("sudo: a password is required\nusage: sudo -h"), "sudo: a password is required");
  assert.equal(firstLine("\n\n  spaced  \nsecond"), "spaced");
  assert.equal(firstLine(""), null);
  assert.equal(firstLine(null), null);
  assert.equal(firstLine(123), null);
});

test("a long line is cut, and says that it was", () => {
  const line = firstLine("x".repeat(200), 20);
  assert.equal(line.length, 20);
  assert.ok(line.endsWith("…"));
});

test("a reason shared by most failures is quoted", () => {
  const groups = [group(8, "sudo: a password is required"), group(2, "no such file")];
  assert.equal(dominantReason(groups), "sudo: a password is required");
});

test("failures that disagree get no claim about the cause", () => {
  const groups = [group(2, "a"), group(2, "b"), group(2, "c")];
  assert.equal(dominantReason(groups), null);
  assert.equal(dominantReason([group(2, "a"), group(2, "b")]), null);
});

test("failures with no stderr yield no reason rather than an empty quote", () => {
  assert.equal(dominantReason([group(3, null)]), null);
  assert.equal(dominantReason([]), null);
});

test("the summary counts occurrences but totals distinct problems", () => {
  const summary = summarizeAttention({
    checks: [
      check("a", "fail", "Privileged commands"),
      check("b", "fail", "Services"),
      check("c", "warn", "Required tools"),
      check("d", "pass", "Database"),
    ],
    errorGroups: [group(8, "sudo: a password is required"), group(3, "sudo: a password is required")],
  });

  assert.deepEqual(summary.failed, { count: 2, names: ["Privileged commands", "Services"] });
  assert.deepEqual(summary.warnings, { count: 1, names: ["Required tools"] });
  assert.equal(summary.failures.count, 11);
  assert.equal(summary.failures.distinct, 2);
  assert.equal(summary.failures.reason, "sudo: a password is required");
  assert.equal(summary.total, 5);
});

test("a healthy panel summarises to nothing at all", () => {
  const summary = summarizeAttention({ checks: [check("a", "pass", "Database")], errorGroups: [] });
  assert.equal(summary.total, 0);
  assert.equal(summary.failures.count, 0);
  assert.equal(summary.failures.reason, null);
});

test("called with nothing it does not throw", () => {
  assert.equal(summarizeAttention().total, 0);
});

const site = (over = {}) => ({
  id: 1,
  name: "my-blog",
  status: "active",
  is_disabled: false,
  deployed: true,
  url: "https://my-blog.example.com",
  ...over,
});

test("a healthy server produces nothing at all", () => {
  assert.deepEqual(attentionFindings([site(), site({ id: 2, name: "shop" })]), []);
});

test("a live site on plain http is found", () => {
  const [finding] = attentionFindings([site({ name: "github", url: "http://github.example.com" })]);
  assert.equal(finding.kind, "insecure");
  assert.equal(finding.site, "github");
  assert.equal(finding.href, "/applications/1/domains");
});

test("a site still provisioning is not accused of having no certificate", () => {
  // HTTP is expected while the site's first certificate is being issued.
  const found = attentionFindings([
    site({ status: "provisioning", url: "http://new.example.com" }),
  ]);
  assert.deepEqual(found.filter((f) => f.kind === "insecure"), []);
});

test("a paused site is left alone", () => {
  const found = attentionFindings([
    site({ is_disabled: true, url: "http://paused.example.com" }),
  ]);
  assert.deepEqual(found, []);
});

test("a failed site carries the API's own reason, not ours", () => {
  const [finding] = attentionFindings([
    site({ status: "failed", failed_reason_title: "Composer install failed" }),
  ]);
  assert.equal(finding.kind, "failed");
  assert.equal(finding.detail, "Composer install failed");
});

test("a failure with no reason from the API says nothing extra", () => {
  const [finding] = attentionFindings([site({ status: "failed" })]);
  assert.equal(finding.detail, null);
});

test("a lost git account points at the deployment screen", () => {
  const [finding] = attentionFindings([site({ git_account_missing: true })]);
  assert.equal(finding.kind, "git");
  assert.equal(finding.href, "/applications/1/deployment");
});

test("the worst thing is listed first", () => {
  const found = attentionFindings([
    site({ id: 1, name: "insecure-one", url: "http://a.example.com" }),
    site({ id: 2, name: "broken-one", status: "failed" }),
  ]);
  assert.deepEqual(found.map((f) => f.kind), ["failed", "insecure"]);
});

test("one site with two problems is reported twice, with distinct ids", () => {
  const found = attentionFindings([
    site({ url: "http://a.example.com", git_account_missing: true }),
  ]);
  assert.equal(found.length, 2);
  assert.equal(new Set(found.map((f) => f.id)).size, 2);
});

test("a running application with a failed deploy is not called a failed install", () => {
  // Provisioning and deployment failures both set failed_step.
  const deploy = attentionFindings([
    site({ failed_step: "composer_install", repository: "git@github.com:x/y.git" }),
  ]);
  assert.equal(deploy.length, 1);
  assert.equal(deploy[0].kind, "deployFailed");
  assert.match(deploy[0].href, /\/deployment$/, "it links to the deploy log, not the overview");

  const provisioning = attentionFindings([site({ status: "failed", url: null })]);
  assert.equal(provisioning[0].kind, "failed");

  assert.deepEqual(attentionFindings([site({ failed_step: "composer_install" })]), []);
});

test("a stopped process is reported, because that one is an outage", () => {
  const down = attentionFindings([
    site({ has_process: true, process: { state: "failed" } }),
  ]);
  assert.equal(down[0].kind, "processDown");
  assert.match(down[0].href, /\/workers$/);

  for (const over of [
    { has_process: true, process: { state: "active" } },
    { has_process: true, process: { state: "activating" } },
    { has_process: true, process: { state: "failed" }, deployed: false },
    { has_process: true, process: { state: "failed" }, is_disabled: true },
    { has_process: false, process: { state: "failed" } },
  ]) {
    assert.deepEqual(attentionFindings([site(over)]), [], JSON.stringify(over));
  }
});

test("a deliberate choice is never reported as a problem", () => {
  assert.deepEqual(attentionFindings([site({ is_disabled: true, disabled_at: "01-01-2026" })]), []);
  assert.deepEqual(
    attentionFindings([site({ basic_auth_enabled: false, waf_enabled: false, fail2ban_enabled: false })]),
    [],
  );
  assert.deepEqual(attentionFindings([site({ status: "provisioning", url: null })]), []);
});

const kinds = ["failed", "deployFailed", "processDown", "insecure", "git"];

test("each kind of alert has a translated chip naming the application, detail and action", () => {
  const findings = attentionFindings([
    site({ status: "failed" }),
    site({
      id: 2, url: "http://shop.test", git_account_missing: true,
      repository: "shop", failed_step: "install",
    }),
    site({ id: 3, has_process: true, process: { state: "failed" } }),
  ]);
  assert.deepEqual(new Set(findings.map(({ kind }) => kind)), new Set(kinds));
  for (const locale of locales) {
    const attention = messages[locale].serverDashboard.attention;
    for (const kind of kinds) {
      for (const part of ["chip", "detail", "action"]) {
        assert.ok(attention[kind]?.[part]?.trim(), `${locale} attention.${kind}.${part}`);
      }
      assert.match(attention[kind].chip, /\{site\}/, `${locale} attention.${kind}.chip`);
    }
  }
});

test("grouped alerts and navigation links have labels in every locale", () => {
  for (const locale of locales) {
    const attention = messages[locale].serverDashboard.attention;
    for (const key of ["title", "viewApplications", "servicesAction"]) {
      assert.equal(typeof attention[key], "string", `${locale} attention.${key}`);
    }
    for (const kind of kinds) {
      for (const part of ["chip", "detail", "action", "many"]) {
        assert.equal(typeof attention[kind][part], "string", `${locale} attention.${kind}.${part}`);
      }
    }
  }
});

test("the admin and server dashboards use the same attention heading", () => {
  for (const locale of locales) {
    const { admin, serverDashboard } = messages[locale];
    if (admin.attention?.title) assert.equal(serverDashboard.attention.title, admin.attention.title, locale);
  }
});

const t = createTranslator({ locale: "en", messages: messages.en, namespace: "applications" });

const app = (container_status, health_warnings) => ({ serving_profile: "docker", status: "active", container_status, health_warnings });

test("a running container without warnings is healthy", () => {
  assert.equal(containerState(app("running", [])), "running");
});

test("a helper warning names the failing service and marks the application degraded", () => {
  const a = app("running", [{ service: "functions", state: "unhealthy" }]);
  assert.equal(containerState(a), "degraded");
  assert.equal(describeWarnings(healthWarnings(a), t), "functions (unhealthy)");
  assert.equal(messages.en.applications.containerState.degraded, "Running with warnings");
});

test("an unhealthy main container is reported as failed", () => {
  const a = app("unhealthy", [{ service: "kong", state: "unhealthy" }]);
  assert.equal(containerState(a), "failed");
  assert.equal(t("markers.mainUnhealthy", { service: "kong", state: t("helperState.unhealthy") }), "Not working: kong (unhealthy)");
});

test("a stopped main container takes precedence over helper warnings", () => {
  const a = app("exited", [{ service: "kong", state: "exited" }, { service: "functions", state: "unhealthy" }]);
  assert.equal(containerState(a), "failed");
  assert.equal(t(`helperState.${healthWarnings(a)[0].state}`), "stopped");
  assert.equal(describeWarnings(healthWarnings(a).slice(1), t), "functions (unhealthy)");
});

test("starting stays Starting; exited/unhealthy with no list stay as before", () => {
  assert.equal(containerState(app("starting", [{ service: "storage", state: "created" }])), "starting");
  assert.equal(containerState(app("exited", [])), "failed");
  assert.equal(containerState(app("unhealthy", [])), "failed");
});

test("an unknown future state is shown raw; an older API without the field reads as no warnings", () => {
  assert.equal(describeWarnings([{ service: "worker", state: "oom_killed" }], t), "worker (oom_killed)");
  assert.deepEqual(healthWarnings({ serving_profile: "docker" }), []);
  assert.equal(containerState({ serving_profile: "docker", status: "active", container_status: "running" }), "running");
});
