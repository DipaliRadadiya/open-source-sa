import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { locales } from "../i18n/routing.js";

const messages = Object.fromEntries(locales.map((locale) => [
  locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")),
]));
const files = (locale) => messages[locale].applications.files;

test("only a uniform selection describes the current mode and its symbolic form", () => {
  for (const locale of locales) {
    const bulk = files(locale).bulk;
    assert.ok(bulk.permissionsDescriptionCurrent, locale);
    for (const token of ["{mode}", "{symbolic}"]) {
      assert.ok(bulk.permissionsDescriptionCurrent.includes(token), `${locale}: ${token}`);
    }
    assert.ok(bulk.permissionsDescriptionMixed, locale);
    assert.doesNotMatch(bulk.permissionsDescriptionMixed, /\{mode\}|\{symbolic\}/, locale);
    assert.ok(bulk.permissionsChooseMode, locale);
  }
});

test("compression explains that the destination folder must already exist", () => {
  const { subtitle, folderMustExist } = files("en").compressDialog;
  assert.doesNotMatch(subtitle, /next to it/i);
  assert.ok(folderMustExist);
  assert.match(folderMustExist, /already exist/i);
});

test("extraction warns that overwrites cannot be undone", () => {
  const { warning } = files("en").extractDialog;
  assert.match(warning, /overwrite/i);
  assert.match(warning, /no undo/i);
});

test("the extraction destination and copy action have labels in every locale", () => {
  for (const locale of locales) {
    const { destination, copyDestination } = files(locale).targetDialog;
    assert.ok(destination, locale);
    assert.ok(copyDestination, locale);
  }
});

test("each archive operation has separate queued, running and completed messages", () => {
  for (const locale of locales) {
    const { archiveJobs, compressDialog, extractDialog } = files(locale);
    assert.ok(compressDialog.done, locale);
    assert.ok(extractDialog.done, locale);
    assert.ok(archiveJobs, locale);
    for (const operation of ["compress", "extract"]) {
      assert.ok(archiveJobs.running[operation], `${locale}: ${operation}`);
      assert.ok(archiveJobs.done[operation], `${locale}: ${operation}`);
    }
    assert.ok(archiveJobs.failed, locale);
  }
});

test("running archive messages name the target", () => {
  for (const locale of locales) {
    for (const operation of ["compress", "extract"]) {
      assert.match(files(locale).archiveJobs.running[operation], /\{target\}/, `${locale}: ${operation}`);
    }
  }
});

test("exact byte counts support plural forms in every locale", () => {
  for (const locale of locales) assert.match(files(locale).exactBytes, /^\{bytes, plural, /, locale);
});

test("Japanese clear-log questions use a full-width question mark", () => {
  assert.equal(messages.ja.applications.logs.clear.title, "{label}をクリアしますか？");
  assert.equal(messages.ja.logs.clearTitle, "{label} ログをクリアしますか？");
});

test("upload instructions never promise to overwrite a file with a matching name", () => {
  for (const locale of locales) {
    assert.doesNotMatch(
      files(locale).uploadDialog.subtitle,
      /overwrit|sobrescri|überschrieben|écrasé|अधिलेखित|上書き|перезаписан/i,
      locale,
    );
  }
});

test("each locale labels both hidden-file actions and the hidden count", () => {
  for (const locale of locales) {
    for (const key of ["hide", "show", "count"]) {
      assert.equal(typeof files(locale).hidden[key], "string", `${locale}: ${key}`);
    }
  }
});
