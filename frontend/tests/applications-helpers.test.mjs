import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { describe, test } from "node:test";
import { mayStillBeRunning } from "../lib/api/error-message.js";
import { backupIsFresh, parseBackupStamp, updateBlockedKey, updateCardState } from "../lib/applications/app-update.js";
import { applicationIconDataUri, imageRepository } from "../lib/applications/application-icon.js";
import { issueItems, localKeysSupersededBy } from "../lib/applications/issue-items.js";
import { pauseControl } from "../lib/applications/pause-control.js";
import { firstDeployPending, isRedeploying } from "../lib/applications/settled.js";
import { siteTitleFrom, TITLE_FIELDS } from "../lib/applications/site-title.js";
import { SITE_TYPE_LOGOS, siteTypeLogo } from "../lib/applications/site-type-logo.js";
import { switchTarget } from "../lib/applications/switch-target.js";
import { switcherRows } from "../lib/applications/switcher-list.js";
import { CATEGORY_GROUPS, groupForType, groupsWithTypes } from "../lib/applications/type-categories.js";
import { unavailableOnServer } from "../lib/permissions/stack-feature.js";
import { applicationIssuesResponseSchema, applicationSchema } from "../lib/schemas/application.js";
import {
  applicationStagingResponseSchema,
  createStagingFormSchema,
  pushStagingFormSchema,
  PUSH_MODES,
} from "../lib/schemas/application-staging.js";
import { applicationUpdateResponseSchema } from "../lib/schemas/application-update.js";

describe("Application updates", () => {
  test("the update response accepts version details and a completed run", () => {
    const body = {
      update: {
        supported: true,
        installed_version: "5.0.9",
        latest_version: "5.0.11",
        newest_version: "5.3.0",
        update_available: true,
        newer_major: "5.3.0",
        blocked_reason: null,
        last_backup_at: "2026-10-13 09:10:02",
      },
      history: [{
        id: 3,
        from_version: "5.0.8",
        to_version: "5.0.9",
        status: "completed",
        status_title: "Updated",
        reason: null,
        reason_title: null,
        step: null,
        reference: null,
        user: "admin",
        started_at: "13-10-2026 09:00:00",
        finished_at: "13-10-2026 09:03:00",
        created_at: "13-10-2026 09:00:00",
      }],
    };
    assert.deepEqual(applicationUpdateResponseSchema.parse(body), body);
  });

  test("a pending or running update takes priority over availability", () => {
    const available = { update_available: true, blocked_reason: null };
    assert.equal(updateCardState(available, []), "available");
    assert.equal(updateCardState({ ...available, blocked_reason: "running" }, [{ status: "completed" }]), "running");
    assert.equal(updateCardState(available, [{ status: "pending" }]), "running");
    assert.equal(updateCardState(available, [{ status: "failed" }]), "failed");
    const current = { update_available: false, blocked_reason: "up_to_date" };
    assert.equal(updateCardState(current, [{ status: "failed" }]), "up_to_date");
    for (const reason of ["lookup_failed", "version_unknown", "not_active"]) {
      assert.equal(updateCardState({ update_available: false, blocked_reason: reason }, []), reason);
    }
  });

  test("the update action distinguishes permission and server restrictions", () => {
    assert.equal(updateBlockedKey({ blocked_reason: null }, { canManage: false }), "noPermission");
    assert.equal(updateBlockedKey({ blocked_reason: null }, { canManage: true }), null);
    assert.equal(updateBlockedKey({ blocked_reason: "running" }, { canManage: true }), "running");
    assert.equal(updateBlockedKey({ blocked_reason: "something_new" }, { canManage: true }), "unsupported");
  });

  test("both backup date formats parse and a fresh backup is under a day old", () => {
    assert.equal(parseBackupStamp("2026-10-13 09:10:02").getDate(), 13);
    assert.equal(parseBackupStamp("13-10-2026 09:10:02").getMonth(), 9);
    assert.equal(parseBackupStamp(null), null);
    const now = new Date("2026-10-13T12:00:00").getTime();
    assert.equal(backupIsFresh("2026-10-13 09:10:02", now), true);
    assert.equal(backupIsFresh("2026-10-11 09:10:02", now), false);
    assert.equal(backupIsFresh(null, now), false);
  });

  test("an installation in progress remains in the running state", () => {
    const run = { status: "running", from_version: "2.5.9", to_version: "2.5.11" };
    assert.equal(updateCardState({ supported: true, blocked_reason: "running" }, [run]), "running");
  });
});

describe("Health checks", () => {
  const certificate = { type: "certificate", severity: "critical", message: "The SSL certificate expired 2 days ago.", meta: {} };
  const php = { type: "php_eol", severity: "warning", message: "PHP 7.4 no longer receives security updates.", meta: {} };
  const disk = { type: "disk", severity: "critical", message: "The disk is 94% full.", meta: {} };
  const items = (issues) => issueItems(issues, 30, (type) => `go:${type}`);

  test("critical findings appear before warnings", () => {
    assert.deepEqual(items([php, certificate]).map((item) => item.label), [certificate.message, php.message]);
  });

  test("the server's message retains its exact expiry information", () => {
    assert.equal(items([certificate])[0].label, certificate.message);
  });

  test("each finding links to the right application or server page", () => {
    assert.equal(items([certificate])[0].href, "/applications/30/domains?tab=ssl");
    assert.equal(items([php])[0].href, "/applications/30/php");
    assert.equal(items([disk])[0].href, "/disk-cleaner");
  });

  test("unrecognised issues keep their message without a dead action", () => {
    const [item] = items([{ type: "something_new", severity: "warning", message: "Something new." }]);
    assert.equal(item.label, "Something new.");
    assert.equal(item.href, undefined);
    assert.equal(item.action, undefined);
  });

  test("multiple issues of the same kind get distinct keys", () => {
    const [first, second] = items([certificate, { ...certificate, message: "Another one." }]);
    assert.notEqual(first.key, second.key);
  });

  test("missing data and blank messages produce no rows", () => {
    for (const input of [undefined, null, "boom", [{ type: "dns", severity: "warning", message: "" }]]) {
      assert.deepEqual(items(input), []);
    }
  });

  test("only a certificate finding supersedes the local SSL warning", () => {
    assert.equal(localKeysSupersededBy([certificate]).has("ssl"), true);
    assert.equal(localKeysSupersededBy([php]).has("ssl"), false);
    assert.equal(localKeysSupersededBy(undefined).size, 0);
  });

  test("parsing a failed check preserves its metadata", () => {
    const parsed = applicationIssuesResponseSchema.parse({
      issues: [{ type: "worker", severity: "critical", message: "queue is stopped", meta: { worker: "queue" } }],
      healthy: false,
    });
    assert.equal(parsed.issues[0].meta.worker, "queue");
    assert.equal(parsed.healthy, false);
  });

  test("an unknown severity falls back to a warning", () => {
    const parsed = applicationIssuesResponseSchema.parse({
      issues: [{ type: "dns", severity: "notice", message: "x" }],
      healthy: false,
    });
    assert.equal(parsed.issues[0].severity, "warning");
  });

  test("a healthy response produces no findings", () => {
    const parsed = applicationIssuesResponseSchema.parse({ issues: [], healthy: true });
    assert.deepEqual(items(parsed.issues), []);
  });
});

describe("Application details", () => {
  const site = { id: 1, name: "Site", domain: "example.com", site_type: "wordpress", status: "active" };

  test("parsing preserves the directory size and measurement time", () => {
    const parsed = applicationSchema.parse({
      ...site,
      directory_size_bytes: 1048576,
      directory_size_measured_at_human: "2 hours ago",
    });
    assert.equal(parsed.directory_size_bytes, 1048576);
    assert.equal(parsed.directory_size_measured_at_human, "2 hours ago");
  });

  test("an unmeasured directory keeps a null size", () => {
    assert.equal(applicationSchema.parse({ ...site, directory_size_bytes: null }).directory_size_bytes, null);
  });

  test("only a Git site awaiting its first deployment counts as queued", () => {
    const queued = {
      status: "active",
      deployed: true,
      repository_url: "https://github.com/heroku/node-js-getting-started",
      last_deployed_at: null,
      code_on_disk: { commit: null },
      has_process: true,
      process: { state: "inactive" },
    };
    assert.equal(firstDeployPending(queued), true);
    assert.equal(isRedeploying(queued), true);
    assert.equal(firstDeployPending({ ...queued, last_deployed_at: "03-11-2026 12:49:16" }), false);
    assert.equal(firstDeployPending({ ...queued, repository_url: null, repository: null }), false);
    assert.equal(firstDeployPending({ ...queued, status: "failed" }), false);
  });
});

describe("Staging", () => {
  test("a site with no staging copy parses to null", () => {
    assert.equal(applicationStagingResponseSchema.parse({ staging: null }).staging, null);
  });

  test("a staging copy keeps its domain, ID and status", () => {
    const staging = {
      id: 10,
      name: "Company Blog (Staging)",
      domain: "staging-blog.demo.test",
      site_type: "wordpress",
      status: "active",
    };
    const parsed = applicationStagingResponseSchema.parse({ staging });
    assert.equal(parsed.staging.domain, "staging-blog.demo.test");
    assert.equal(parsed.staging.id, 10);
    assert.equal(parsed.staging.status, "active");
  });

  test("an omitted staging field also means no copy", () => {
    assert.equal(applicationStagingResponseSchema.parse({}).staging, null);
  });

  test("staging accepts hostnames without a protocol, path or port", () => {
    for (const domain of ["staging.example.com", "a-b.co", "deep.sub.example.co.uk"]) {
      assert.equal(createStagingFormSchema.safeParse({ domain }).success, true, domain);
    }
    for (const domain of ["https://example.com", "example.com/path", "example.com:8080", "localhost", ""]) {
      assert.equal(createStagingFormSchema.safeParse({ domain }).success, false, domain);
    }
  });

  test("staging domains are trimmed and lowercased", () => {
    const parsed = createStagingFormSchema.parse({ domain: "  STAGING.Example.COM  " });
    assert.equal(parsed.domain, "staging.example.com");
  });

  test("pushing to live requires an explicit valid mode", () => {
    for (const input of [{}, { mode: "" }, { mode: "everything" }]) {
      assert.equal(pushStagingFormSchema.safeParse(input).success, false);
    }
  });

  test("a push can include files, the database or both", () => {
    assert.deepEqual(PUSH_MODES, ["files", "database", "full"]);
    for (const mode of PUSH_MODES) assert.equal(pushStagingFormSchema.safeParse({ mode }).success, true, mode);
  });
});

describe("Switching applications", () => {
  const item = (url, view = true) => ({ level: "application", url, permissions: { view } });
  const php = [item(""), item("/files"), item("/logs"), item("/backups")];
  const wordpress = [...php, item("/staging")];

  test("the same section opens when available", () => {
    assert.equal(switchTarget("/applications/2/files", 2, 5, php), "/applications/5/files");
    assert.equal(switchTarget("/applications/2/logs", 2, 5, wordpress), "/applications/5/logs");
  });

  test("a missing section falls back to the destination dashboard", () => {
    assert.equal(switchTarget("/applications/2/staging", 2, 1, php), "/applications/1");
    assert.equal(switchTarget("/applications/2", 2, 1, php), "/applications/1");
  });

  test("switching never carries over a nested path or an inaccessible section", () => {
    assert.equal(switchTarget("/applications/2/files/wp-content/uploads", 2, 5, php), "/applications/5/files");
    assert.equal(switchTarget("/applications/2/logs", 2, 5, [item(""), item("/logs", false)]), "/applications/5");
    assert.equal(switchTarget("/applications/2/files", 2, 5, null), "/applications/5");
    assert.equal(switchTarget("/applications/20/files", 2, 5, php), "/applications/5");
  });

  test("only an unfiltered list pins the current application above the first page", () => {
    const page = [{ id: 4, name: "Shop" }, { id: 1, name: "Blog" }, { id: 6, name: "API" }];
    const ids = (rows) => rows.map((row) => row.id);
    assert.deepEqual(ids(switcherRows(page, page[1], "")), [1, 4, 6]);
    assert.deepEqual(ids(switcherRows(page, { id: "2", name: "News" }, "")), ["2", 4, 1, 6]);
    assert.deepEqual(ids(switcherRows(page, { id: 2 }, "api")), [4, 1, 6]);
    assert.deepEqual(switcherRows([], { id: 2 }, null), []);
    assert.deepEqual(switcherRows([], { id: 2 }, ""), []);
  });
});

describe("Pause and resume", () => {
  const manage = { canManage: true };

  test("a running site offers Pause and a paused site offers Resume", () => {
    assert.equal(pauseControl({ status: "active", is_disabled: false }, manage), "pause");
    assert.equal(pauseControl({ status: "active", is_disabled: true }, manage), "resume");
  });

  test("a paused site can resume regardless of its provisioning status", () => {
    for (const status of ["active", "installing", "failed"]) {
      assert.equal(pauseControl({ status, is_disabled: true }, manage), "resume");
    }
  });

  test("a site that is not serving yet offers neither action", () => {
    for (const status of ["installing", "queued", "failed"]) {
      assert.equal(pauseControl({ status, is_disabled: false }, manage), null);
    }
  });

  test("read-only access offers neither action", () => {
    assert.equal(pauseControl({ status: "active", is_disabled: false }, { canManage: false }), null);
    assert.equal(pauseControl({ status: "active", is_disabled: true }, { canManage: false }), null);
    assert.equal(pauseControl({ status: "active", is_disabled: false }), null);
  });

  test("missing applications and older responses without a pause flag are safe", () => {
    assert.equal(pauseControl(null, manage), null);
    assert.equal(pauseControl(undefined, manage), null);
    assert.equal(pauseControl({ status: "active" }, manage), "pause");
  });
});

describe("Site titles", () => {
  test("the installer can ask for a site, shop or company name", () => {
    for (const field of ["site_title", "site_name", "shop_name", "company_name"]) {
      assert.equal(TITLE_FIELDS.has(field), true, field);
    }
  });

  test("a person's name and an abbreviation are not site titles", () => {
    assert.equal(TITLE_FIELDS.has("admin_name"), false);
    assert.equal(TITLE_FIELDS.has("short_name"), false);
  });

  test("separators become spaces and words are capitalised", () => {
    assert.equal(siteTitleFrom("my-shop"), "My Shop");
    assert.equal(siteTitleFrom("acme_blog"), "Acme Blog");
    assert.equal(siteTitleFrom("client.staging.site"), "Client Staging Site");
    assert.equal(siteTitleFrom("my-shop_uk.v2"), "My Shop Uk V2");
  });

  test("human-readable names pass through", () => {
    assert.equal(siteTitleFrom("Acme Consulting"), "Acme Consulting");
    assert.equal(siteTitleFrom("The Daily Ledger"), "The Daily Ledger");
  });

  test("existing capitals survive", () => {
    assert.equal(siteTitleFrom("iPhone-repair"), "IPhone Repair");
    assert.equal(siteTitleFrom("ACME"), "ACME");
    assert.equal(siteTitleFrom("nextcloud-GmbH"), "Nextcloud GmbH");
  });

  test("whitespace and repeated separators collapse", () => {
    assert.equal(siteTitleFrom("  my--shop  "), "My Shop");
    assert.equal(siteTitleFrom("a___b"), "A B");
    assert.equal(siteTitleFrom("shop . uk"), "Shop Uk");
  });

  test("empty names and lone separators produce an empty title", () => {
    for (const name of ["", null, undefined, "   ", "---"]) assert.equal(siteTitleFrom(name), "");
  });

  test("non-Latin names retain their original characters", () => {
    assert.equal(siteTitleFrom("मेरी-दुकान"), "मेरी दुकान");
    assert.equal(siteTitleFrom("お店"), "お店");
  });
});

describe("Site types and icons", () => {
  test("Docker Hub images compare without the default registry, library prefix, tag or digest", () => {
    assert.equal(imageRepository("docker.io/library/nginx:1.27@sha256:abc"), "nginx");
    assert.equal(imageRepository("neosmemo/memos:0.31.0"), "neosmemo/memos");
    assert.equal(imageRepository("ghcr.io/org/app:1"), "ghcr.io/org/app");
    assert.equal(imageRepository("localhost:5000/app"), "localhost:5000/app");
  });

  test("a recipe icon matches the site type or main image, never a shared database image", () => {
    const types = [
      { name: "memos", recipe: { icon_data_uri: "data:memos", images: [{ role: "app", ref: "neosmemo/memos:0.31.0" }] } },
      { name: "ghost", recipe: { icon_data_uri: "data:ghost", images: [{ role: "app", ref: "ghost:5" }, { role: "db", ref: "mysql:8.4" }] } },
      { name: "grafana", recipe: { icon_data_uri: "data:grafana", images: [] } },
    ];
    const icon = (image) => applicationIconDataUri({ site_type: "docker", origin: { kind: "image", image } }, types);
    assert.equal(applicationIconDataUri({ site_type: "grafana" }, types), "data:grafana");
    assert.equal(icon("neosmemo/memos:0.30.0"), "data:memos");
    assert.equal(icon("docker.io/library/ghost:latest"), "data:ghost");
    assert.equal(icon("mysql:8.4"), null);
    assert.equal(applicationIconDataUri({ site_type: "docker", origin: { kind: "compose" } }, types), null);
  });

  test("Docker image and Compose sites fall back to the Docker logo", () => {
    assert.equal(siteTypeLogo("docker"), "/site-types/docker.svg");
    assert.ok(existsSync("public/site-types/docker.svg"));
  });

  test("every mapped logo file exists", () => {
    for (const [name, file] of Object.entries(SITE_TYPE_LOGOS)) {
      assert.ok(existsSync(`public/site-types/${file}`), `${name} points to missing file ${file}`);
    }
  });

  test("unmapped types have no guessed image path", () => {
    for (const name of ["ghost", "", undefined]) assert.equal(siteTypeLogo(name), null);
  });

  test("product names can differ from their logo filenames", () => {
    assert.equal(siteTypeLogo("craftcms"), "/site-types/craft.svg");
    assert.equal(siteTypeLogo("uptimekuma"), "/site-types/uptime-kuma.svg");
    assert.equal(siteTypeLogo("nodered"), "/site-types/node-red.svg");
  });

  test("static sites use the HTML5 logo", () => {
    assert.equal(siteTypeLogo("static"), "/site-types/html5.svg");
  });

  test("no site logo is left unused", () => {
    const mapped = new Set(Object.values(SITE_TYPE_LOGOS));
    assert.deepEqual(readdirSync("public/site-types").filter((file) => !mapped.has(file)), []);
  });

  test("picker categories belong to one group and unknown types appear last", () => {
    assert.equal(groupForType({ category: "cms" }), "cms");
    assert.equal(groupForType({ category: "ecommerce" }), "cms");
    assert.equal(groupForType({ category: "monitoring" }), "tools");
    assert.equal(groupForType({ category: "CMS" }), "cms");
    assert.equal(groupForType({ category: "quantum-computing" }), "others");
    assert.equal(groupForType({}), "others");
    const seen = new Set();
    for (const group of CATEGORY_GROUPS) {
      for (const category of group.categories) {
        assert.equal(seen.has(category), false, `${category} is in two groups`);
        seen.add(category);
      }
    }
    const groups = groupsWithTypes([{ category: "cms" }, { category: "cms" }, { category: "developer" }]);
    assert.deepEqual(groups.map(({ key, count }) => [key, count]), [["cms", 2], ["development", 1]]);
    const withUnknown = groupsWithTypes([{ category: "cms" }, { category: "nothing-we-know" }]);
    assert.equal(withUnknown.at(-1).key, "others");
  });
});

test("stack-only features follow the server's serving profiles", () => {
  for (const feature of ["php", "node", "database"]) assert.equal(unavailableOnServer(feature, ["docker"]), true, feature);
  for (const feature of ["docker", "registry"]) assert.equal(unavailableOnServer(feature, ["docker"]), false, feature);
  assert.equal(unavailableOnServer("node", ["node", "static"]), false);
  assert.equal(unavailableOnServer("php", ["node"]), true);
  assert.equal(unavailableOnServer("docker", ["php"]), true);
  assert.equal(unavailableOnServer("php", null), false);
  assert.equal(unavailableOnServer("cronjob", ["docker"]), false);
});

describe("Interrupted requests", () => {
  const write = (extra) => ({ isAxiosError: true, config: { method: "post" }, ...extra });

  test("a gateway timeout can leave a push or update running", () => {
    assert.equal(mayStillBeRunning(write({ response: { status: 504 } })), true);
  });

  test("a write whose answer never arrived may still be running", () => {
    assert.equal(mayStillBeRunning(write({ code: "ERR_NETWORK" })), true);
  });

  test("a refusal or server failure is definitive", () => {
    for (const status of [422, 409, 500, 502]) {
      assert.equal(mayStillBeRunning(write({ response: { status } })), false, String(status));
    }
  });

  test("a cancelled request is not reported as still running", () => {
    assert.equal(mayStillBeRunning(write({ code: "ERR_CANCELED" })), false);
  });
});
