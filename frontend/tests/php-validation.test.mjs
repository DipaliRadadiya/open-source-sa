import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { locales } from "../i18n/routing.js";
import {
  applicationPhpSchema,
  budgetWith,
  derivedSpareServers,
  keepInteger,
  keepPhpSize,
  memoryCeilingBytes,
  phpSettingsFormSchema,
  phpSettingsFormSchemaFor,
  phpSizeToBytes,
  spareServersAgree,
} from "../lib/schemas/php-settings.js";
import { ionCubeSchema, phpExtensionsResponseSchema, phpGroupSchema } from "../lib/schemas/php.js";
import { shownSizeBytes, sizeMeasuredDuringSetup } from "../lib/applications/size-measurement.js";
import { dockerMemoryText } from "../lib/docker/memory-text.js";

const MB = 1024 * 1024;
const poolSettings = {
  php_version: "8.4", memory_limit: "256M", upload_max_filesize: "64M", post_max_size: "64M",
  max_execution_time: 30, max_input_time: 60, max_input_vars: 1000, session_gc_maxlifetime: 1440,
  pm_type: "dynamic", pm_max_children: 10, pm_max_requests: 500,
};

test("reads PHP's own size vocabulary", () => {
  assert.equal(phpSizeToBytes("128M"), 128 * MB);
  assert.equal(phpSizeToBytes("1G"), 1024 * MB);
  assert.equal(phpSizeToBytes("512K"), 512 * 1024);
  assert.equal(phpSizeToBytes("1048576"), 1048576);
  assert.equal(phpSizeToBytes("256m"), 256 * MB);
});

test("unlimited is budgeted as 128M, not as nothing", () => {
  assert.equal(phpSizeToBytes("-1"), 128 * MB);
});

test("the ceiling is memory per request times workers", () => {
  assert.equal(memoryCeilingBytes("256M", 6), 6 * 256 * MB);
  assert.equal(memoryCeilingBytes("256M", 0), 0);
});

test("the budget takes this site's saved ceiling back out before adding the proposed one", () => {
  const memory = { total: 4096 * MB, committed: 1024 * MB, this_site: 512 * MB, sites: 3 };
  const budget = budgetWith(memory, "256M", 4);

  assert.equal(budget.others, 512 * MB);
  assert.equal(budget.thisSite, 1024 * MB);
  assert.equal(budget.committed, 1536 * MB);
  assert.equal(budget.available, 2560 * MB);
  assert.equal(budget.overCommitted, false);
});

test("over-commitment is reported when the numbers exceed the machine", () => {
  const memory = { total: 1024 * MB, committed: 512 * MB, this_site: 256 * MB, sites: 2 };
  assert.equal(budgetWith(memory, "512M", 4).overCommitted, true);
});

test("a server that did not report its memory is never called over-committed", () => {
  assert.equal(budgetWith({ total: 0 }, "512M", 8).overCommitted, false);
});

const sizeError = (value) => {
  const result = phpSettingsFormSchema.shape.memory_limit.safeParse(value);
  return result.success ? null : result.error.issues[0].message;
};

test("memory takes a size with a unit, from 32M up — not -1, 0 or a bare number of bytes", () => {
  for (const value of ["128M", "1G", "32768K", "32M"]) {
    assert.equal(sizeError(value), null, value);
  }
  for (const value of ["128 M", "128MB", "1.5G", "M", "-2"]) {
    assert.equal(sizeError(value), "phpSizeUnit", value);
  }
  for (const value of ["-1", "0", "64", "268435456"]) {
    assert.notEqual(sizeError(value), null, value);
  }
  for (const value of ["8M", "16M", "24M", "32767K"]) {
    assert.equal(sizeError(value), "phpMemoryMin", value);
  }
});

test("a saved memory limit below 32M does not block unrelated PHP settings", () => {
  const schema = phpSettingsFormSchemaFor(1024 * MB, "", "16M");
  assert.equal(schema.safeParse({ ...poolSettings, memory_limit: "16M", max_input_time: 120 }).success, true);
  assert.equal(schema.safeParse({ ...poolSettings, memory_limit: "24M" }).success, false);
});

test("memory above the server and post below upload are refused", () => {
  const base = { ...poolSettings, pm_type: "ondemand", pm_max_children: 5 };
  const schema = phpSettingsFormSchemaFor(4 * 1024 ** 3);
  assert.equal(schema.safeParse(base).success, true);
  assert.equal(schema.safeParse({ ...base, memory_limit: "99999G" }).error?.issues[0]?.message, "phpMemoryMax");
  assert.equal(schema.safeParse({ ...base, upload_max_filesize: "100000M", post_max_size: "1M" }).error?.issues[0]?.message, "postBelowUpload");
  assert.equal(schema.safeParse({ ...base, upload_max_filesize: "0" }).error?.issues[0]?.message, "phpSizeUnit");
});

test("a [section] header is refused — it would start a second pool", () => {
  const field = phpSettingsFormSchema.shape.additional_directives;
  assert.equal(field.safeParse("php_admin_value[opcache.enable] = 1").success, true);
  assert.equal(field.safeParse("[www]\nphp_admin_value[opcache.enable] = 1").success, false);
  assert.equal(field.safeParse("php_admin_value[opcache.enable] = 1\n [pool]").success, false);
});

test("extra directives take PHP setting lines in either form, and nothing else", () => {
  // The API writes these as PHP directives, not raw pool configuration.
  const field = phpSettingsFormSchema.shape.additional_directives;
  for (const ok of ["display_errors = Off", "php_flag[display_errors] = off\n; a comment", "opcache.enable=1", "# note\nshort_open_tag = On"]) {
    assert.equal(field.safeParse(ok).success, true, ok);
  }
  for (const line of ["rm -rf /", "display_errors", "1abc = x", "php_admin_value[] = 1"]) {
    assert.equal(field.safeParse(line).error?.issues[0]?.message, "directivesPhpOnly", line);
  }
});

test("disable_functions takes function names and nothing else", () => {
  const field = phpSettingsFormSchema.shape.disable_functions;
  assert.equal(field.safeParse("exec,passthru, shell_exec").success, true);
  assert.equal(field.safeParse("exec; rm -rf /").success, false);
});

test("auto_prepend_file cannot climb out of the site", () => {
  const field = phpSettingsFormSchema.shape.auto_prepend_file;
  assert.equal(field.safeParse("prepend.php").success, true);
  assert.equal(field.safeParse("../../etc/passwd").success, false);
});

test("a pool file that could not be checked is neither managed nor hand-edited", () => {
  const parsed = applicationPhpSchema.safeParse({ application_id: 1, isolated: true, managed: null, settings: {} });
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.managed, null);
  assert.equal(applicationPhpSchema.parse({ application_id: 1, settings: {} }).managed, true);
});

test("number fields keep digits only", () => {
  assert.equal(keepInteger("e-."), "");
  assert.equal(keepInteger("1e3"), "13");
  assert.equal(keepInteger("1,440"), "1440");
  assert.equal(keepInteger("-1"), "1");
});

const typed = (keys, keep) => [...keys].reduce((value, key) => keep(value + key), "");

test("a field that accepts -1 takes a leading minus only as the start of -1", () => {
  assert.equal(keepInteger("-", { negative: true }), "-");
  assert.equal(keepInteger("-1", { negative: true }), "-1");
  assert.equal(keepInteger("-12", { negative: true }), "-1");
  assert.equal(keepInteger("5-", { negative: true }), "5");
  assert.equal(keepInteger("-30", { negative: true }), "30");
  assert.equal(typed("e-.30", (v) => keepInteger(v, { negative: true })), "30");
  assert.equal(typed("e-.15", (v) => keepInteger(v, { negative: true })), "-1");
});

test("size fields keep digits and one K/M/G unit at the end", () => {
  assert.equal(keepPhpSize("e-."), "");
  assert.equal(keepPhpSize("M"), "");
  assert.equal(keepPhpSize("128"), "128");
  assert.equal(keepPhpSize("128M"), "128M");
  assert.equal(keepPhpSize("128m"), "128m");
  assert.equal(keepPhpSize("128 MB"), "128M");
  assert.equal(keepPhpSize("1G2"), "1G");
  assert.equal(keepPhpSize("12.5M"), "125M");
  assert.equal(keepPhpSize("-1"), "1");
  assert.equal(typed("e-.300 MB", keepPhpSize), "300M");
});

test("server sizes also accept -1 (no limit), and nothing else after the minus", () => {
  assert.equal(keepPhpSize("-", { unlimited: true }), "-");
  assert.equal(keepPhpSize("-1", { unlimited: true }), "-1");
  assert.equal(keepPhpSize("-12", { unlimited: true }), "-1");
  assert.equal(keepPhpSize("-5", { unlimited: true }), "5");
  assert.equal(typed("e-.512 MB", (v) => keepPhpSize(v, { unlimited: true })), "512M");
  assert.equal(typed("e-.64m", (v) => keepPhpSize(v, { unlimited: true })), "64m");
  assert.equal(typed("-1", (v) => keepPhpSize(v, { unlimited: true })), "-1");
});

const parse = (extra) => phpSettingsFormSchemaFor(0, "/home/u/app").safeParse({ ...poolSettings, ...extra });

test("automatic spare server counts follow the worker limit", () => {
  assert.deepEqual(derivedSpareServers(10), { pm_start_servers: 5, pm_min_spare_servers: 3, pm_max_spare_servers: 8 });
  assert.deepEqual(derivedSpareServers(1), { pm_start_servers: 1, pm_min_spare_servers: 1, pm_max_spare_servers: 2 });
});

test("empty means automatic and is sent as null", () => {
  const r = parse({ pm_start_servers: "", pm_min_spare_servers: "", pm_max_spare_servers: "", pm_process_idle_timeout: "", pm_max_spawn_rate: "" });
  assert.ok(r.success);
  assert.equal(r.data.pm_start_servers, null);
  assert.equal(r.data.pm_process_idle_timeout, null);
});

test("spare servers: all three or none, in php-fpm's order", () => {
  assert.ok(parse({ pm_start_servers: 3, pm_min_spare_servers: 2, pm_max_spare_servers: 6 }).success);
  for (const bad of [
    { pm_start_servers: 3 },
    { pm_start_servers: 5, pm_min_spare_servers: 6, pm_max_spare_servers: 8 },
    { pm_start_servers: 5, pm_min_spare_servers: 2, pm_max_spare_servers: 12 },
  ]) {
    const r = parse(bad);
    assert.equal(r.success, false);
    assert.deepEqual(r.error.issues.map((i) => [i.path.join("."), i.message]), [["pm_start_servers", "pmSpareOrder"]]);
  }
  assert.equal(spareServersAgree({ pm_max_children: 4, pm_start_servers: 2, pm_min_spare_servers: 1, pm_max_spare_servers: 4 }), true);
});

test("idle timeout and spawn rate enforce their upper bounds", () => {
  assert.equal(parse({ pm_process_idle_timeout: 0 }).error.issues[0].message, "rangeIdleTimeout");
  assert.equal(parse({ pm_process_idle_timeout: 86401 }).error.issues[0].message, "rangeIdleTimeout");
  assert.equal(parse({ pm_max_spawn_rate: 1025 }).error.issues[0].message, "rangeSpawnRate");
  assert.ok(parse({ pm_process_idle_timeout: 86400, pm_max_spawn_rate: 1024 }).success);
});

test("pool lines pass the client directive check", () => {
  assert.ok(parse({ additional_directives: "env[APP_ENV] = production\nrequest_terminate_timeout = 300\ncatch_workers_output = yes" }).success);
  assert.equal(parse({ additional_directives: "[www]\nuser = root" }).success, false);
});

test("PHP versions keep the full release number and server default", () => {
  const parsed = phpGroupSchema.parse({
    default: "8.4",
    default_full_version: "8.4.14",
    versions: [
      { version: "8.4", full_version: "8.4.14", status: "ready" },
      { version: "8.3", full_version: null, status: "installing" },
    ],
  });
  assert.equal(parsed.default_full_version, "8.4.14");
  assert.equal(parsed.versions[0].full_version, "8.4.14");
  assert.equal(parsed.versions[1].full_version, null);
});

test("older PHP responses can omit the patch release", () => {
  const parsed = phpGroupSchema.parse({ default: "8.4", versions: [{ version: "8.4" }] });
  assert.equal(parsed.versions[0].full_version, undefined);
});

test("the extensions response keeps toggle_supported and each row's progress", () => {
  const parsed = phpExtensionsResponseSchema.parse({
    extensions: [{ name: "imagick", installed: false, status: "failed", output: "E: Unable to locate package", current_step: null, reason: "install_failed", message: null, reference: "abc" }],
    panel_required: [],
    toggle_supported: false,
  });
  assert.equal(parsed.toggle_supported, false);
  assert.equal(parsed.extensions[0].status, "failed");
  assert.equal(parsed.extensions[0].output, "E: Unable to locate package");
  // APIs that omit toggle_supported allow switching.
  assert.equal(phpExtensionsResponseSchema.parse({ extensions: [] }).toggle_supported, true);
});

test("an unsupported PHP version is a normal answer, not a failure", () => {
  // Unsupported versions return 422 before the API creates an install record.
  const parsed = ionCubeSchema.parse({
    supported: false,
    installed: false,
    php_version: "8.0",
    loader_version: null,
  });
  assert.equal(parsed.supported, false);
});

test("the ionCube schema preserves the external installation source", () => {
  // The API rejects both install and remove for externally managed loaders.
  const parsed = ionCubeSchema.parse({
    supported: false,
    installed: true,
    source: "external",
    php_version: "7.4",
    loader_version: "14.4.0",
  });
  assert.equal(parsed.source, "external", "the schema must not strip `source`");
});

test("the ionCube schema keeps the server message on failure", () => {
  const parsed = ionCubeSchema.parse({
    supported: true,
    installed: false,
    status: "failed",
    reason: "ioncube_download_failed",
    message: "The ionCube Loader could not be downloaded.",
    reference: "ERR-1",
  });
  assert.equal(parsed.message, "The ionCube Loader could not be downloaded.", "the schema must not strip `message`");
});

test("ionCube loader details can be absent", () => {
  const parsed = ionCubeSchema.parse({ supported: true, installed: false });
  assert.equal(parsed.installed, false);
  assert.equal(parsed.loader_version ?? null, null);
});

test("application size stays unknown until measured after setup", () => {
  const during = { directory_size_bytes: 5120, created_at: "24-11-2026 06:40:02", directory_size_measured_at: "24-11-2026 06:40:30" };
  const after = { ...during, directory_size_measured_at: "24-11-2026 06:46:04" };
  assert.equal(sizeMeasuredDuringSetup(during), true);
  assert.equal(shownSizeBytes(during), null);
  assert.equal(sizeMeasuredDuringSetup(after), false);
  assert.equal(shownSizeBytes(after), 5120);
  assert.equal(shownSizeBytes({ directory_size_bytes: null }), null);
});

test("Docker memory displays gigabytes and megabytes", () => {
  assert.equal(dockerMemoryText("1g"), "1 GB");
  assert.equal(dockerMemoryText("512m"), "512 MB");
  assert.equal(dockerMemoryText("n/a"), "n/a");
});

const messages = locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]);

test("shared system user warnings include the number of other applications", () => {
  for (const [locale, { applications }] of messages) {
    assert.match(applications.delete.systemUserShared, /\{count, plural,/, locale);
  }
});

test("PHP memory warnings compare the required memory with the server total", () => {
  for (const [locale, { applications }] of messages) {
    for (const key of ["overSelf", "overShared"]) {
      assert.match(applications.php.budget[key], /\{required\}[\s\S]*\{total\}/, `${locale}.${key}`);
    }
  }
});
