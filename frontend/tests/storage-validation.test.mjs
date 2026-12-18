import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  createStorageDestinationSchema,
  editStorageDestinationSchema,
  storageDestinationsResponseSchema,
} from "../lib/schemas/storage.js";
import { localStorageSettings } from "../lib/storage/local-settings.js";
import { isTakenName, markTakenName } from "../lib/storage/name-taken.js";
import {
  FIELDS,
  PRESETS,
  defaultConfig,
  describeDestination,
  fieldsFor,
  hasCredentials,
  isRequired,
  keyDocsUrl,
  presetForProvider,
  providerForPreset,
  s3ServiceFor,
  secretFieldsFor,
} from "../lib/storage/providers.js";
import { usageByDestination } from "../lib/storage/usage.js";

describe("Storage providers", () => {
  test("every preset maps to a provider the form knows how to render", () => {
    for (const preset of PRESETS) {
      const provider = providerForPreset(preset.value);
      assert.ok(FIELDS[provider], `preset ${preset.value} maps to unknown provider ${provider}`);
      assert.ok(fieldsFor(provider).length > 0, `provider ${provider} has no fields`);
    }
  });

  test("the S3 services are presets of one provider, not providers of their own", () => {
    for (const value of ["aws", "r2", "b2", "wasabi", "spaces", "other"]) {
      assert.equal(providerForPreset(value), "s3");
    }

    assert.equal(providerForPreset("ftp"), "ftp");
    assert.equal(providerForPreset("sftp"), "sftp");
  });

  test("an unknown preset falls back to s3 rather than throwing", () => {
    assert.equal(providerForPreset("dropbox"), "s3");
    assert.equal(providerForPreset(undefined), "s3");
  });

  test("editing an S3 destination does not re-guess which S3 service it is", () => {
    assert.equal(presetForProvider("s3"), "other");
    assert.equal(presetForProvider("ftp"), "ftp");
    assert.equal(presetForProvider("sftp"), "sftp");
  });

  test("AWS needs a region and no endpoint; everything else is the other way round", () => {
    const fields = fieldsFor("s3");
    const region = fields.find((f) => f.name === "region");
    const endpoint = fields.find((f) => f.name === "endpoint");

    // The S3 driver uses AWS when no endpoint is specified.
    assert.equal(isRequired(region, "aws"), true);
    assert.equal(isRequired(endpoint, "aws"), false);

    for (const preset of ["r2", "b2", "wasabi", "spaces", "other"]) {
      assert.equal(isRequired(region, preset), false, `region should be optional for ${preset}`);
      assert.equal(isRequired(endpoint, preset), true, `endpoint should be required for ${preset}`);
    }
  });

  test("neither SFTP credential is marked required on its own", () => {
    // The schema requires either a password or a key, not both.
    const fields = fieldsFor("sftp");
    const password = fields.find((f) => f.name === "password");
    const key = fields.find((f) => f.name === "private_key");

    assert.equal(isRequired(password, "sftp"), false);
    assert.equal(isRequired(key, "sftp"), false);
    assert.equal(password.oneOf, "auth");
    assert.equal(key.oneOf, "auth");
  });

  test("FTP defaults to TLS and passive mode", () => {
    assert.deepEqual(defaultConfig("ftp"), {
      host: "",
      port: "",
      username: "",
      password: "",
      root: "",
      ssl: true,
      passive: true,
    });

    const ssl = fieldsFor("ftp").find((f) => f.name === "ssl");
    // Plain FTP exposes both the password and the backup contents.
    assert.equal(ssl.warnWhenOff, "plainFtpWarning");
  });

  test("every field a provider renders starts with a value", () => {
    // Undefined defaults make React mount uncontrolled inputs and bypass custom Zod errors.
    for (const provider of ["s3", "ftp", "sftp", "google_drive"]) {
      const defaults = defaultConfig(provider);
      assert.deepEqual(
        Object.keys(defaults).sort(),
        fieldsFor(provider).map((f) => f.name).sort(),
        `${provider} leaves a rendered field with no initial value`,
      );
    }

    assert.equal(defaultConfig("ftp").ssl, true);
    assert.equal(defaultConfig("s3").bucket, "");
  });

  test("rotation asks for the credentials this provider actually has", () => {
    assert.deepEqual(
      secretFieldsFor("s3").map((f) => f.name),
      ["access_key", "secret_key"],
    );
    assert.deepEqual(
      secretFieldsFor("ftp").map((f) => f.name),
      ["password"],
    );
    assert.deepEqual(
      secretFieldsFor("sftp").map((f) => f.name),
      ["password", "private_key", "passphrase"],
    );
  });

  test("a row describes an S3 bucket and an FTP host differently", () => {
    assert.deepEqual(
      describeDestination({
        provider: "s3",
        prefix: "app1",
        config: { bucket: "backups-prod", endpoint: "https://s3.wasabisys.com" },
      }),
      { location: "backups-prod/app1", address: "https://s3.wasabisys.com" },
    );

    assert.deepEqual(
      describeDestination({
        provider: "ftp",
        prefix: "shop.example.com",
        config: { host: "backup.example.com", port: 21, username: "backups", root: "archive" },
      }),
      { location: "archive/shop.example.com", address: "backups@backup.example.com:21" },
    );
  });

  test("an S3 destination with no endpoint reports no address, so the row can say AWS default", () => {
    const described = describeDestination({ provider: "s3", prefix: "", config: { bucket: "b" } });

    assert.equal(described.location, "b");
    assert.equal(described.address, null);
  });

  test("describing a half-loaded destination does not throw", () => {
    assert.deepEqual(describeDestination({}), { location: "", address: null });
    assert.deepEqual(describeDestination(undefined), { location: "", address: null });
  });

  test("key docs exist for the services that have a console, and not for the ones that do not", () => {
    for (const preset of ["aws", "r2", "b2", "wasabi", "spaces"]) {
      assert.match(keyDocsUrl(preset), /^https:\/\//);
    }

    for (const preset of ["other", "ftp", "sftp"]) {
      assert.equal(keyDocsUrl(preset), null);
    }
  });

  test("an S3 destination's badge names its service from the endpoint", () => {
    const s3 = (endpoint) => ({ provider: "s3", config: { endpoint } });
    assert.equal(s3ServiceFor(s3("")), "aws");
    assert.equal(s3ServiceFor(s3(undefined)), "aws");
    assert.equal(s3ServiceFor(s3("https://s3.eu-west-1.amazonaws.com")), "aws");
    assert.equal(s3ServiceFor(s3("https://abc123.r2.cloudflarestorage.com")), "r2");
    assert.equal(s3ServiceFor(s3("https://s3.us-west-004.backblazeb2.com")), "b2");
    assert.equal(s3ServiceFor(s3("https://s3.eu-central-1.wasabisys.com")), "wasabi");
    assert.equal(s3ServiceFor(s3("https://fra1.digitaloceanspaces.com")), "spaces");
    assert.equal(s3ServiceFor(s3("https://minio.example.com")), null);
    assert.equal(s3ServiceFor(s3("not a url")), null);
    assert.equal(s3ServiceFor(s3("https://amazonaws.com.evil.example")), null);
    assert.equal(s3ServiceFor({ provider: "ftp", config: {} }), null);
  });

  test("the legacy Drive preset is hidden from the picker but still resolves", () => {
    const offered = PRESETS.filter((p) => !p.legacy).map((p) => p.value);

    assert.equal(offered.includes("google_drive"), false, "legacy Drive is still offered for new destinations");
    assert.equal(offered.includes("google_drive_oauth"), true, "OAuth Drive is not offered");

    assert.equal(presetForProvider("google_drive"), "google_drive");
    assert.equal(presetForProvider("google_drive_oauth"), "google_drive_oauth");
  });

  test("the preset list includes every supported destination type", () => {
    const offered = PRESETS.filter((preset) => !preset.legacy).map((preset) => preset.value);
    for (const value of ["aws", "r2", "b2", "wasabi", "spaces", "other", "ftp", "sftp", "google_drive_oauth", "local"]) {
      assert.ok(offered.includes(value), value);
    }
    // The picker excludes the service-account version of Google Drive.
    assert.ok(!offered.includes("google_drive"));
  });
});

describe("Destination form validation", () => {
  function formValues(preset, config = {}) {
    return {
      name: "My destination",
      prefix: "",
      config: { ...defaultConfig(providerForPreset(preset)), ...config },
    };
  }

  const FILLED = {
    s3: { bucket: "backups", region: "us-east-1", endpoint: "", access_key: "AKIA", secret_key: "s3cret" },
    ftp: { host: "ftp.example.com", username: "u", password: "p" },
    sftp: { host: "sftp.example.com", username: "u", password: "p" },
    google_drive: { service_account_json: '{"type":"service_account"}', folder_id: "abc123" },
    // The OAuth flow creates the folder and supplies the refresh token.
    google_drive_oauth: { client_id: "123-abc.apps.googleusercontent.com", client_secret: "shh" },
  };

  test("the schema validates the shape the form actually submits", () => {
    for (const { value: preset, provider } of PRESETS) {
      // The S3 driver treats a blank endpoint as AWS.
      const filled =
        provider === "s3" && preset !== "aws"
          ? { ...FILLED.s3, endpoint: "https://s3.example.com" }
          : FILLED[provider];
      const result = createStorageDestinationSchema(preset).safeParse(formValues(preset, filled));
      assert.equal(
        result.success,
        true,
        `${preset} rejects a complete form: ${JSON.stringify(result.error?.issues?.map((i) => [i.path.join("."), i.message]))}`,
      );
    }
  });

  test("a missing field is reported at that field, in words we translate", () => {
    // Zod skips refinements when the base type already rejects an untouched input.
    const empty = { name: "", prefix: "", config: {} };
    const result = createStorageDestinationSchema("other").safeParse(empty);

    assert.equal(result.success, false);
    const issues = result.error.issues.filter((i) => i.path[0] === "config");
    assert.ok(issues.length >= 3, "the empty config fields are reported");
    for (const issue of issues) {
      assert.equal(issue.message, "requiredField", `${issue.path.join(".")} reports a raw Zod message`);
    }
  });

  test("an optional field left blank is still accepted", () => {
    const result = createStorageDestinationSchema("other").safeParse(
      formValues("other", { bucket: "b", endpoint: "https://s3.example.com", access_key: "k", secret_key: "s" }),
    );
    assert.equal(result.success, true);
  });

  test("a blank field is told it is blank, not that its format is wrong", () => {
    const blank = createStorageDestinationSchema("other").safeParse(formValues("other"));
    const messages = Object.fromEntries(
      blank.error.issues.filter((i) => i.path[0] === "config").map((i) => [i.path[1], i.message]),
    );
    assert.deepEqual(messages, {
      bucket: "requiredField",
      endpoint: "requiredField",
      access_key: "requiredField",
      secret_key: "requiredField",
    });

    const typed = createStorageDestinationSchema("other").safeParse(
      formValues("other", {
        bucket: "Not A Bucket!",
        endpoint: "notaurl",
        access_key: "k",
        secret_key: "s",
      }),
    );
    assert.deepEqual(
      typed.error.issues.map((i) => i.message),
      ["bucketFormat", "endpointFormat"],
      "a typed value still answers with the field's own rule",
    );
  });

  test("a taken name is one another destination already has, whatever the case or spaces", () => {
    assert.ok(isTakenName(" localbackup ", ["LocalBackup", "S3"]));
    assert.ok(!isTakenName("New", ["LocalBackup"]));
    assert.ok(!isTakenName("", [""]));
  });

  test("only a 422 on the name for a taken name gets the friendlier message", () => {
    const calls = [];
    const form = { setError: (field, value) => calls.push([field, value.message]) };
    const refused = { response: { status: 422, data: { errors: { name: ["The name has already been taken."] } } } };
    markTakenName(refused, form, "LocalBackup", ["LocalBackup"]);
    markTakenName(refused, form, "Other", ["LocalBackup"]);
    markTakenName({ response: { status: 500, data: {} } }, form, "LocalBackup", ["LocalBackup"]);
    assert.deepEqual(calls, [["name", "nameTaken"]]);
  });
});

describe("Local backup folders", () => {
  const CUSTOM = { allowed_roots: ["/srv/archive", "/data/backups"], default_path: "/srv/archive/panel" };
  const values = (path) => ({ name: "Backups", config: { path } });

  test("a local destination needs a folder but no credentials", () => {
    assert.equal(providerForPreset("local"), "local");
    assert.equal(presetForProvider("local"), "local");
    assert.deepEqual(defaultConfig("local"), { path: "/var/backups/panel" });
    assert.deepEqual(secretFieldsFor("local"), []);
    assert.equal(hasCredentials("local"), false);
    assert.equal(hasCredentials("sftp"), true);
  });

  test("local paths must be absolute and cannot traverse parent directories", () => {
    const schema = createStorageDestinationSchema("local");
    const ok = (path) => schema.safeParse({ name: "Here", config: { path } }).success;
    assert.ok(ok("/var/backups/panel"));
    assert.ok(ok("/mnt/disk2/backups"));
    assert.ok(!ok(""));
    assert.ok(!ok("var/backups"));
    assert.ok(!ok("/var/backups/../etc"));
  });

  test("the row names the folder, not an empty remote address", () => {
    assert.deepEqual(describeDestination({ provider: "local", config: { path: "/mnt/disk2/backups" } }), { location: "/mnt/disk2/backups", address: null });
  });

  test("a bare root (/var/backups, /mnt, /media) is refused on the form; a folder inside it passes", () => {
    const schema = createStorageDestinationSchema("local");
    const issue = (path) => schema.safeParse({ name: "x", config: { path } }).error?.issues?.[0]?.message ?? null;
    for (const root of ["/var/backups", "/var/backups/", "/mnt", "/media//"]) assert.equal(issue(root), "localPathRoot", root);
    for (const ok of ["/var/backups/panel", "/mnt/disk2/backups"]) assert.equal(issue(ok), null, ok);
  });

  test("local storage metadata survives response parsing; an older response stays valid", () => {
    assert.deepEqual(storageDestinationsResponseSchema.parse({ local: CUSTOM }).local, CUSTOM);
    assert.equal(storageDestinationsResponseSchema.parse({}).local, undefined);
    assert.equal(storageDestinationsResponseSchema.parse({ local: null }).local, null);
  });

  test("the server's default wins; older APIs have one compatibility fallback", () => {
    assert.deepEqual(defaultConfig("local", CUSTOM), { path: "/srv/archive/panel" });
    assert.deepEqual(defaultConfig("local"), { path: "/var/backups/panel" });
    assert.deepEqual(defaultConfig("ftp", CUSTOM), defaultConfig("ftp"));
    assert.deepEqual(defaultConfig("aws", CUSTOM), defaultConfig("aws"));
    assert.deepEqual(localStorageSettings(CUSTOM), CUSTOM);
  });

  test("create and edit validate the advertised roots, not the previous fixed list", () => {
    const destination = { provider: "local", config: { path: "/srv/archive/existing" } };
    const schemas = [createStorageDestinationSchema("local", CUSTOM), editStorageDestinationSchema(destination, CUSTOM)];
    for (const schema of schemas) {
      for (const path of ["/srv/archive/panel", "/srv/archive/existing", "/data/backups/panel", "/data/backups/panel/"]) {
        assert.ok(schema.safeParse(values(path)).success, path);
      }
      for (const path of ["/var/backups/panel", "/srv/archive-other/panel", "/srv/archives/panel", "/etc/backups"]) {
        const result = schema.safeParse(values(path));
        assert.equal(result.success, false, path);
        assert.ok(result.error.issues.some((issue) => issue.message === "localPathAllowed"), path);
      }
      for (const path of ["/srv/archive", "/srv/archive/", "/data/backups///"]) {
        const result = schema.safeParse(values(path));
        assert.equal(result.success, false, path);
        assert.equal(result.error.issues[0].message, "localPathRoot", path);
      }
      for (const path of ["srv/archive/panel", "/srv/archive/../etc", "/srv/archive/./panel", ""]) {
        assert.equal(schema.safeParse(values(path)).success, false, path);
      }
    }
  });

  test("empty advertised roots are not replaced with the old defaults", () => {
    const settings = { allowed_roots: [], default_path: "" };
    assert.deepEqual(localStorageSettings(settings), settings);
    assert.deepEqual(defaultConfig("local", settings), { path: "" });
    assert.equal(createStorageDestinationSchema("local", settings).safeParse(values("/var/backups/panel")).success, false);
  });

  test("older APIs still decide unadvertised custom roots themselves", () => {
    assert.ok(createStorageDestinationSchema("local").safeParse(values("/custom/backups")).success);
  });
});

describe("Backup usage", () => {
  test("usage counts the applications per destination and keeps the newest backup", () => {
    const usage = usageByDestination({
      failed: false,
      inUse: [1, 2],
      targets: [1, 1, 2],
      lastBackups: [
        { id: 10, status: "verified", created_at_human: "1 hour ago", storage_destination_id: 1 },
        { id: 12, status: "failed", created_at_human: "5 minutes ago", storage_destination_id: 1 },
        { id: 11, status: "verified", created_at_human: "2 hours ago", storage_destination_id: 2 },
      ],
    });
    assert.equal(usage[1].applications, 2);
    assert.equal(usage[1].lastBackup.id, 12);
    assert.equal(usage[2].applications, 1);
    assert.equal(usage[3], undefined);
  });

  test("a failed read gives no usage, never 'unused'", () => {
    assert.equal(usageByDestination({ failed: true }), null);
    assert.equal(usageByDestination(null), null);
  });
});
