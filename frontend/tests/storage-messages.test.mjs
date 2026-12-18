import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { locales } from "../i18n/routing.js";
import { FIELDS, secretFieldsFor } from "../lib/storage/providers.js";

const messages = Object.fromEntries(locales.map((locale) => [
  locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")),
]));
const en = messages.en.storage;

test("each Drive connection outcome has a title and explanation", () => {
  for (const locale of locales) {
    const { oauth } = messages[locale].storage;
    for (const key of ["callbackTitle", "connected", "callbackFailed", "scopeNote", "finishing"]) {
      assert.equal(typeof oauth[key], "string", `${locale}: ${key}`);
    }
  }
});

test("the Drive setup guide covers enabling the API and publishing the app", () => {
  const { setup } = en.oauth;
  assert.match(setup.step2.body, /most common mistake/i);
  assert.match(setup.step3.publish, /seven days/i);
  assert.match(setup.step3.publish, /publish/i);
  assert.match(setup.step4.body, /Web application/);
  assert.doesNotMatch(JSON.stringify(setup), /Limited Input/i);
});

test("the empty state distinguishes other S3 services and explains local and Drive access", () => {
  for (const locale of locales) {
    const { empty, form } = messages[locale].storage;
    assert.ok(empty.otherS3 && empty.otherS3 !== form.providers.other, locale);
    for (const provider of ["aws", "r2", "b2", "wasabi", "spaces", "ftp", "sftp", "google_drive_oauth", "local"]) {
      assert.ok(form.providers[provider], `${locale}: ${provider}`);
    }
  }
  assert.match(en.empty.step1, /:$/);
  assert.match(en.empty.step2, /Google account; this server needs none\./);
});

test("Git and storage actions include the selected provider's name", () => {
  for (const locale of locales) {
    const { git, storage } = messages[locale];
    assert.ok(git.empty.connectNamed.includes("{name}"), locale);
    assert.ok(storage.empty.addNamed.includes("{name}"), locale);
    assert.doesNotMatch(git.empty.step1, /\{provider\}/, locale);
  }
});

test("every connection failure identifies when the test ran", () => {
  const keys = [
    "failed", "failedCredentials", "failedUnreachable", "failedHostKey", "failedPrivateKey",
    "failedRootMissing", "failedMismatch", "failedDrivePersonal", "failedDriveNotShared",
    "failedDriveFolderMissing", "failedDriveNotAFolder", "failedDriveBadKey", "failedDriveQuota",
    "failedDriveIncomplete",
  ];
  assert.equal(locales.length, 8);
  for (const locale of locales) {
    const { row } = messages[locale].storage;
    for (const key of keys) {
      assert.ok(row[key], `${locale}: ${key}`);
      assert.notEqual(row[key].trim(), "", `${locale}: ${key}`);
      assert.match(row[key], /\{when\}/, `${locale}: ${key}`);
    }
  }
});

test("a changed host key is not described as an unreachable host", () => {
  assert.match(en.row.failedHostKey, /host key/i);
  assert.doesNotMatch(en.row.failedHostKey, /could not be reached/i);
});

test("storage instructions do not offer pCloud", () => {
  for (const locale of locales) assert.doesNotMatch(JSON.stringify(messages[locale].storage), /pcloud/i, locale);
});

test("local folders have translated fields, warnings and disk checks", () => {
  for (const locale of locales) {
    const { storage: { row, form }, validation } = messages[locale];
    assert.ok(form.providers.local && form.fields.path && form.help.path, locale);
    assert.ok(form.localWarning && form.localPathChangeWarning && validation.localPathAbsolute, locale);
    for (const key of [
      "diskFree", "neverTestedFolder", "failedLocalMissing", "failedLocalForeign",
      "failedLocalNotWritable", "failedLocalNoSpace", "failedLocalPath",
    ]) assert.ok(row[key], `${locale}: ${key}`);
  }
});

test("folder hints use the server's allowed roots and default path", () => {
  for (const locale of locales) {
    const { storage: { form }, validation } = messages[locale];
    assert.ok(form.help.path.includes("{roots}"), locale);
    assert.equal(form.placeholders.path, "{path}", locale);
    assert.ok(form.help.noLocalRoots && validation.localPathAllowed, locale);
    for (const text of [form.help.path, validation.localPathRoot, validation.localPathAbsolute]) {
      assert.doesNotMatch(text, /\/var\/backups|\/mnt|\/media/, locale);
    }
  }
});

test("duplicate names and bare storage roots have translated validation errors", () => {
  for (const locale of locales) {
    const { validation, storage } = messages[locale];
    assert.ok(validation.nameTaken && validation.localPathRoot, locale);
    assert.ok(storage.form.help.path.includes("{roots}"), locale);
  }
});

test("the form distinguishes an unsuccessful test from one that could not run", () => {
  for (const locale of locales) {
    const { connect } = messages[locale].storage;
    for (const key of ["testing", "notSavedTitle", "testFailedHere", "testNotRunUnsaved"]) {
      assert.ok(connect[key], `${locale}: ${key}`);
    }
  }
});

test("each locale explains the minimum permission for a role", () => {
  for (const locale of locales) assert.ok(messages[locale].roles.form.atLeastOne, locale);
});

test("permanent deletion and domain reissue instructions describe the actual next step", () => {
  for (const locale of locales) {
    const { files, domains } = messages[locale].applications;
    assert.doesNotMatch(files.delete.permanent.label, /instead|en su lugar|Stattdessen|代わりに/i, locale);
    assert.match(domains.toast.addedNeedsReissue, /\{domain\}/, locale);
  }
  const { files, domains } = messages.en.applications;
  assert.equal(files.delete.permanent.label, "Delete permanently (skip the Trash)");
  assert.match(domains.toast.addedNeedsReissue, /Once its DNS points to this server/);
});

test("every credential field has a placeholder", () => {
  for (const provider of Object.keys(FIELDS)) {
    for (const field of secretFieldsFor(provider)) {
      assert.ok(en.form.placeholders[field.name], `${field.name} has no placeholder`);
    }
  }
});

test("credential rotation explains how to keep the current value", () => {
  assert.ok(en.replace.keepCurrent);
});

test("the deletion prompt names the destination", () => {
  assert.equal(en.delete.titleNamed, "Delete {name}?");
  assert.equal(en.delete.title, undefined);
});

test("the failure message has no redundant credential hint", () => {
  assert.equal(en.row.replaceHint, undefined);
});

test("legacy bots and PHP pool directives have specific descriptions", () => {
  const { botBlocker, php } = messages.en.applications;
  assert.equal(botBlocker.traffic.kinds.legacy, "v7 list");
  assert.match(php.hints.directivesPool, /env\[APP_ENV\]/);
});

test("backup usage keeps its application count and last backup time in every locale", () => {
  for (const locale of locales) {
    const { row } = messages[locale].storage;
    for (const key of ["usedBy", "notUsed", "lastBackup", "lastBackupFailed", "backingUp", "colBackups", "colTest"]) {
      assert.ok(row[key], `${locale}: ${key}`);
    }
    assert.match(row.usedBy, /\{count, plural,/, locale);
    for (const key of ["lastBackup", "lastBackupFailed"]) assert.match(row[key], /\{when\}/, `${locale}: ${key}`);
  }
});
