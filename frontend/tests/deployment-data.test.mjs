import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { getMessageFallback } from "../i18n/message-fallback.js";
import { locales } from "../i18n/routing.js";
import { branchFieldMode, branchFieldNotice, branchOptions } from "../lib/applications/branch-picker.js";
import { nextBuildCommand } from "../lib/applications/build-command.js";
import { isDeployIncomplete, liveCommit } from "../lib/applications/code-on-disk.js";
import { isNewPush, latestChanged, watchDelay, WATCH_BUSY_MS, WATCH_MS } from "../lib/applications/latest-deploy.js";
import { PROVISION_STEPS, provisionStepLabel } from "../lib/applications/provision-steps.js";
import { normalizeRepositoryUrl, repositoryUrlProblem } from "../lib/applications/repository-url.js";
import { hasBeenDeployed, isRedeploying, isSettled } from "../lib/applications/settled.js";
import { applicationSchema } from "../lib/schemas/application.js";
import { cloneBlockedReason } from "../lib/schemas/clone.js";
import { deploySettingsSchema, latestDeploymentResponseSchema } from "../lib/schemas/deploy-history.js";

const messages = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

describe("Repository URLs", () => {
  test("a Bitbucket clone URL loses its username and nothing else", () => {
    const { url, strippedCredentials } = normalizeRepositoryUrl(
      "https://dev@bitbucket.org/team/repo.git",
    );
    assert.equal(url, "https://bitbucket.org/team/repo.git");
    assert.equal(strippedCredentials, true);
  });

  test("a URL with no username is returned untouched", () => {
    for (const input of [
      "https://github.com/owner/repo.git",
      "https://gitlab.example.com/group/sub/project.git",
      "https://bitbucket.org/team/repo.git",
    ]) {
      const { url, strippedCredentials } = normalizeRepositoryUrl(input);
      assert.equal(url, input, `${input} was altered`);
      assert.equal(strippedCredentials, false);
    }
  });

  test("a password is dropped along with the username", () => {
    // Credentials must never reach git clone through the URL.
    const { url, strippedCredentials } = normalizeRepositoryUrl(
      "https://user:example@example.com/team/repo.git",
    );
    assert.equal(url, "https://example.com/team/repo.git");
    assert.equal(strippedCredentials, true);
  });

  test("surrounding whitespace is trimmed, and blank stays blank", () => {
    assert.equal(normalizeRepositoryUrl("  https://github.com/a/b.git  ").url, "https://github.com/a/b.git");
    assert.deepEqual(normalizeRepositoryUrl("   "), { url: "", strippedCredentials: false });
    assert.deepEqual(normalizeRepositoryUrl(null), { url: "", strippedCredentials: false });
  });

  test("an @ inside the path is not mistaken for a username", () => {
    const input = "https://example.com/team/repo@v2.git";
    assert.equal(normalizeRepositoryUrl(input).url, input);
    assert.equal(normalizeRepositoryUrl(input).strippedCredentials, false);
  });

  test("only HTTPS repositories pass client validation", () => {
    assert.equal(repositoryUrlProblem("https://bitbucket.org/team/repo.git"), null);
    assert.equal(repositoryUrlProblem("https://dev@bitbucket.org/team/repo.git"), null);
    assert.equal(repositoryUrlProblem("http://bitbucket.org/team/repo.git"), "notHttps");
    assert.equal(repositoryUrlProblem("git@github.com:owner/repo.git"), "notHttps");
    assert.equal(repositoryUrlProblem("ssh://git@github.com/owner/repo.git"), "notHttps");
    assert.equal(repositoryUrlProblem("not a url"), "malformed");
    assert.equal(repositoryUrlProblem(""), null);
  });
});

describe("Branch selection", () => {
  const LINKED = { git_account_id: 7, repository: "acme/site" };
  const READY = ["main", "develop"];

  test("a linked site with a loaded list gets the picker", () => {
    assert.equal(
      branchFieldMode({ application: LINKED, state: "ready", branches: READY }),
      "picker",
    );
  });

  test("branch names remain editable without a usable branch list", () => {
    const cases = [
      ["request failed", { application: LINKED, state: "error", branches: [] }],
      ["still loading", { application: LINKED, state: "loading", branches: [] }],
      ["provider returned none", { application: LINKED, state: "ready", branches: [] }],
      ["no linked account", { application: { repository: "acme/site" }, state: "ready", branches: READY }],
      ["no repository", { application: { git_account_id: 7 }, state: "ready", branches: READY }],
      [
        "account deleted or token revoked",
        { application: { ...LINKED, git_account_missing: true }, state: "ready", branches: READY },
      ],
      ["nothing at all", {}],
      ["no argument", undefined],
    ];

    for (const [why, input] of cases) {
      assert.equal(branchFieldMode(input), "text", `${why} must stay editable`);
    }
  });

  test("branch notices distinguish unlinked accounts from empty, loading and failed lists", () => {
    // Public repositories can have no linked account to list branches with.
    assert.equal(branchFieldNotice({ application: {}, state: "error" }), null);
    assert.equal(
      branchFieldNotice({ application: { repository: "acme/site" }, state: "error" }),
      null,
    );

    assert.equal(branchFieldNotice({ application: LINKED, state: "loading" }), "loading");
    assert.equal(branchFieldNotice({ application: LINKED, state: "error" }), "error");
    assert.equal(branchFieldNotice({ application: LINKED, state: "empty" }), "empty");
    assert.equal(branchFieldNotice({ application: LINKED, state: "ready" }), null);

    assert.equal(
      branchFieldNotice({ application: { ...LINKED, git_account_missing: true }, state: "ready" }),
      "unlinked",
    );
    // The API clears the account ID on deletion.
    assert.equal(
      branchFieldNotice({ application: { ...LINKED, git_account_id: null, git_account_missing: true }, state: "idle" }),
      "unlinked",
    );
  });

  test("a saved branch the repository no longer has is flagged", () => {
    assert.equal(branchFieldNotice({ application: LINKED, state: "ready", branches: ["main"], current: "release/2.0" }), "missing");
    assert.equal(branchFieldNotice({ application: LINKED, state: "ready", branches: [{ name: "main" }], current: "main" }), null);
  });

  test("the saved branch survives being deleted upstream", () => {
    assert.deepEqual(branchOptions(["main", "develop"], "release/2.0"), [
      { value: "release/2.0", label: "release/2.0" },
      { value: "main", label: "main" },
      { value: "develop", label: "develop" },
    ]);
  });

  test("a branch already in the list is not duplicated", () => {
    assert.deepEqual(
      branchOptions([{ name: "main" }, { name: "develop" }], "main").map((o) => o.value),
      ["main", "develop"],
    );
  });

  test("branch options accept names or objects and skip invalid entries", () => {
    assert.deepEqual(branchOptions([{ name: "main" }, "develop"]).map((o) => o.value), [
      "main",
      "develop",
    ]);
    assert.deepEqual(branchOptions([{}, null, "main"]).map((o) => o.value), ["main"]);
    assert.deepEqual(branchOptions(), []);
    assert.deepEqual(branchOptions(null, null), []);
  });
});

describe("Build commands and script placeholders", () => {
  const templates = {
    npm: "npm ci\nnpm run build --if-present\n",
    yarn: "yarn install --frozen-lockfile\ngrep -q '\"build\"' package.json && yarn build\n",
  };

  test("a static or PHP git app gets no npm build command", () => {
    for (const renderingType of ["static", "php", undefined]) {
      assert.equal(nextBuildCommand({ renderingType, packageManager: "npm", templates, current: "" }), undefined, String(renderingType));
    }
  });

  test("switching from client-side rendering to static clears the filled npm command", () => {
    assert.equal(nextBuildCommand({ renderingType: "static", packageManager: "npm", templates, current: templates.npm }), "");
    assert.equal(nextBuildCommand({ renderingType: "php", packageManager: "yarn", templates, current: templates.yarn }), "");
  });

  test("a command the user typed is never replaced or cleared", () => {
    const typed = "hugo --minify";
    for (const renderingType of ["static", "csr", "ssr"]) {
      assert.equal(nextBuildCommand({ renderingType, packageManager: "npm", templates, current: typed }), undefined, renderingType);
    }
  });

  test("a Node app gets its package manager's command, and follows a change of manager", () => {
    assert.equal(nextBuildCommand({ renderingType: "csr", packageManager: "npm", templates, current: "" }), templates.npm);
    assert.equal(nextBuildCommand({ renderingType: "ssr", packageManager: "yarn", templates, current: templates.npm }), templates.yarn);
    assert.equal(nextBuildCommand({ renderingType: "ssr", packageManager: "yarn", templates, current: templates.yarn }), undefined);
  });

  test("the deploy script's {path} has a value to show", () => {
    const parsed = applicationSchema.parse({
      id: 1, name: "x", domain: "x.example.com", site_type: "git", status: "active", settings: {},
      document_root: "/home/deploy/site/public_html/web",
      path: "/home/deploy/site/public_html",
    });
    assert.equal(parsed.document_root, "/home/deploy/site/public_html/web");
    assert.equal(parsed.path, "/home/deploy/site/public_html");
  });

  test("script values come from the server and an empty PHP map is accepted", () => {
    const values = { "{path}": "/home/u/shop/public_html", "{php}": "/usr/bin/php8.4", "{PHP83}": "/usr/bin/php8.3" };
    assert.deepEqual(deploySettingsSchema.parse({ placeholder_values: values }).placeholder_values, values);
    // PHP sends an empty map as [].
    assert.deepEqual(deploySettingsSchema.parse({ placeholder_values: [] }).placeholder_values, {});
  });
});

describe("Deployment status", () => {
  test("code_on_disk survives the schema and names the live commit", () => {
    const code = applicationSchema.shape.code_on_disk.parse({ commit: "new", state: "incomplete", message: "m" });
    assert.deepEqual(code, { commit: "new", state: "incomplete", message: "m" });
    assert.equal(applicationSchema.shape.code_on_disk.parse({ commit: "x", state: "weird" }).state, null);
    assert.equal(liveCommit({ last_commit: "old", code_on_disk: code }), "new");
    assert.equal(isDeployIncomplete({ code_on_disk: code }), true);
    // The application list omits code_on_disk.
    assert.equal(liveCommit({ last_commit: "old" }), "old");
    assert.equal(liveCommit({ last_commit: { sha: "abc" } }), "abc");
    assert.equal(isDeployIncomplete({ code_on_disk: { state: "deployed" } }), false);
  });

  test("a redeploy of a live site is not a site being set up", () => {
    // A redeploy returns to provisioning but keeps last_deployed_at.
    const live = { status: "provisioning", last_deployed_at: "25-09-2026 06:33:00", code_on_disk: { commit: "10acbe4" } };
    const first = { status: "provisioning", last_deployed_at: null, code_on_disk: { commit: null } };
    assert.equal(isSettled(live), true);
    assert.equal(isRedeploying(live), true);
    assert.equal(isSettled(first), false);
    assert.equal(isRedeploying(first), false);
    assert.equal(isSettled({ status: "active", last_deployed_at: null }), true);
    assert.equal(isRedeploying({ status: "active", last_deployed_at: "x" }), false);
    assert.equal(hasBeenDeployed({ code_on_disk: { commit: "abc" } }), true);
  });

  test("clone waits for a running deploy, and says that is why", () => {
    const live = { status: "provisioning", last_deployed_at: "x" };
    assert.equal(cloneBlockedReason(live, null), "deploying");
    assert.equal(cloneBlockedReason({ status: "provisioning" }, null), "provisioning");
    for (const l of locales) {
      const m = messages[l].applications;
      assert.ok(m.clone.blocked.deploying.title && m.clone.blocked.deploying.body, l);
      assert.ok(m.deploying, l);
    }
  });

  const top = { id: 12, status: "succeeded", in_flight: false, trigger: "manual" };

  test("a new run or a status change triggers a refresh", () => {
    assert.equal(latestChanged({ ...top }, top), false);
    assert.equal(latestChanged({ ...top, id: 13, status: "running" }, top), true);
    assert.equal(latestChanged({ ...top, status: "failed" }, top), true);
    assert.equal(latestChanged(null, top), false);
    assert.equal(latestChanged({ ...top }, null), true);
  });

  test("only a new run started by a push gets the toast", () => {
    assert.equal(isNewPush({ ...top, id: 13, trigger: "webhook" }, top), true);
    assert.equal(isNewPush({ ...top, id: 13, trigger: "manual" }, top), false);
    assert.equal(isNewPush({ ...top, trigger: "webhook" }, top), false);
  });

  test("checks every 5s, every 2.5s while a deploy runs", () => {
    assert.equal(watchDelay({ in_flight: false }, false), WATCH_MS);
    assert.equal(watchDelay({ in_flight: true }, false), WATCH_BUSY_MS);
    assert.equal(watchDelay(null, true), WATCH_BUSY_MS);
    assert.equal(WATCH_MS, 5000);
    assert.equal(WATCH_BUSY_MS, 2500);
  });

  test("{ latest: null } for a site that never deployed parses", () => {
    assert.equal(latestDeploymentResponseSchema.parse({ latest: null }).latest, null);
  });
});

describe("Deployment steps", () => {
  const DEPLOY_STEPS = [
    "init",
    "fetch",
    "checkout",
    "set_ownership",
    "seed_env",
    "script",
    "restart_app",
    "restart_workers",
  ];

  // A successful verification has no step row; failures appear only in failed_step.
  const DEPLOY_FAILURE_ONLY = ["verify"];

  test("every step a deploy can record has a label", () => {
    for (const step of [...DEPLOY_STEPS, ...DEPLOY_FAILURE_ONLY]) {
      assert.ok(PROVISION_STEPS.has(step), `${step} is missing from the catalog`);
    }
  });

  test("deployment step labels are translated in every language", () => {
    for (const locale of locales) {
      const steps = messages[locale].applications.details.steps;
      for (const step of [...DEPLOY_STEPS, ...DEPLOY_FAILURE_ONLY]) {
        assert.ok(steps[step], `${locale} has no label for ${step}`);
      }
      if (locale !== "en") {
        const en = messages.en.applications.details.steps;
        // These labels contain no brand names or technical terms that could stay in English.
        for (const step of ["init", "fetch", "checkout", "seed_env", "verify"]) {
          assert.notEqual(steps[step], en[step], `${locale} left ${step} in English`);
        }
      }
    }
  });

  const translate = (key) => {
    const found = key
      .split(".")
      .reduce((o, part) => (o && typeof o === "object" ? o[part] : undefined), messages.en.applications.details);
    return typeof found === "string" ? found : getMessageFallback({ key });
  };

  test("known steps describe the operation in progress", () => {
    assert.equal(provisionStepLabel("set_ownership", translate), "Setting file permissions");
    assert.equal(provisionStepLabel("verify", translate), "Checking the application responds");
  });

  test("a step the backend adds later reads as prose, never as an identifier", () => {
    assert.equal(provisionStepLabel("brand_new_step", translate), "Brand new step");
  });

  test("an unknown step never claims the step succeeded", () => {
    assert.notEqual(provisionStepLabel("brand_new_step", translate), "Completed a step");
  });

  test("no step at all is the one case the generic phrase still fits", () => {
    assert.equal(provisionStepLabel(null, translate), "Completed a step");
    assert.equal(provisionStepLabel(undefined, translate), "Completed a step");
  });
});

describe("Deployment translations", () => {
  test("every language explains failed history reads", () => {
    for (const locale of locales) assert.ok(messages[locale].applications.deployment.history.loadFailed, locale);
  });

  test("every language explains when a branch has disappeared", () => {
    for (const locale of locales) assert.ok(messages[locale].applications.deployment.settings.branchNotice.missing, locale);
  });

  test("webhook rotation names the provider and short tokens have an explanation", () => {
    for (const locale of locales) {
      const { webhook } = messages[locale].applications.deployment;
      assert.ok(webhook.rotateConfirmBodyRegistered.includes("{provider}") && webhook.tokenTooShort, locale);
    }
  });

  test("the settings card has a heading of its own", () => {
    for (const locale of locales) {
      const s = messages[locale].applications.deployment.settings;
      assert.equal(typeof s.title, "string", `${locale} settings.title`);
      assert.equal(typeof s.subtitle, "string", `${locale} settings.subtitle`);
    }
  });

  test("deployment settings have translated field labels", () => {
    const NEEDED = ["branch", "branchHint", "script", "scriptHint", "placeholders", "resetScript", "save", "branchNotice"];
    for (const locale of locales) {
      const s = messages[locale].applications.deployment.settings;
      for (const key of NEEDED) {
        assert.ok(s[key], `${locale} lost settings.${key}`);
      }
    }
  });

  test("deployment tabs use the same history and settings labels as the rest of the panel", () => {
    for (const locale of locales) {
      const { applications, firewall, common } = messages[locale];
      const { tabs } = applications.deployment;
      assert.equal(typeof tabs.automation, "string", locale);
      assert.equal(tabs.history, firewall.history.action, locale);
      assert.equal(tabs.settings, common.navGroups.configuration, locale);
    }
  });

  test("incomplete deployments and webhook setup have translated explanations", () => {
    for (const l of locales) {
      const a = messages[l].applications;
      for (const k of ["failedAtStep", "incomplete", "liveCommit", "notFullyDeployed"]) assert.ok(a.deployment.deploy[k], `${l} deploy.${k}`);
      for (const k of ["failedAtStep", "incomplete", "notFullyDeployed"]) assert.ok(a.source[k], `${l} source.${k}`);
      assert.match(a.deployment.webhook.addedBody, /\{provider\}/, l);
      assert.doesNotMatch(a.deployment.webhook.disabledBodyNamed, /next step|siguiente paso|nächsten Schritt/, l);
    }
  });

  test("the Git onboarding prompt names the connected account", () => {
    for (const locale of locales) assert.match(messages[locale].git.onboarding.title, /\{label\}/, locale);
  });

  test("environment editing and older history have translated messages", () => {
    for (const l of locales) {
      const e = messages[l].applications.environment;
      for (const k of ["pageSubtitleReadOnly", "emptyFilePlaceholder", "tooLargeTitle", "tooLarge"]) assert.ok(e[k], `${l} ${k}`);
      assert.ok(e.history.showOlder.includes("{count, plural,") && e.history.olderFailed, l);
    }
  });
});
