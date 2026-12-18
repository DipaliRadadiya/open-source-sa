import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { apiMessage } from "../lib/api/error-message.js";
import { rateLimitedMessage, setRateLimitedMessage } from "../lib/api/generic-error.js";
import { appShortcuts } from "../lib/files/app-shortcuts.js";
import { CHUNK_THRESHOLD_BYTES, MAX_CHUNK_BYTES, chunkSizeFor } from "../lib/files/chunk-size.js";
import {
  describeMode,
  hasPermission,
  isWorldWritable,
  modeParts,
  symbolicMode,
  withPermission,
} from "../lib/files/describe-mode.js";
import { measuredSize, sizeSortKey } from "../lib/files/folder-sizes.js";
import { hiddenToggleHref } from "../lib/files/hidden-href.js";
import { FILE_NAME } from "../lib/files/name-style.js";
import { canOpenFile, EDITOR_MAX_BYTES } from "../lib/files/openable.js";
import { compressSuggestion, copySuggestion, inFolder, placeTarget } from "../lib/files/path-helpers.js";
import { filesRoot, serverPath } from "../lib/files/server-path.js";
import { selectedFiles, sharedMode } from "../lib/files/shared-mode.js";
import { parseSort, resolveShowHidden, serializeSort } from "../lib/files/view-prefs.js";
import { parseApiWallClock } from "../lib/format/api-date.js";
import { formatBytes, formatFileSize } from "../lib/format/bytes.js";
import { fileContentSchema, fileEntrySchema, filesResponseSchema, folderSizesResponseSchema } from "../lib/schemas/file.js";
import { logReadResponseSchema } from "../lib/schemas/log.js";

describe("File permissions", () => {
  test("a mode has three permission digits and an optional special digit", () => {
    assert.deepEqual(modeParts("1777"), { special: "1", permissions: "777" });
    assert.deepEqual(modeParts("755"), { special: "", permissions: "755" });
    assert.equal(modeParts("77"), null);
    assert.equal(modeParts("12345"), null);
    assert.equal(modeParts("8777"), null);
    assert.equal(modeParts(null), null);
  });

  test("toggling a permission never discards the special-bits digit", () => {
    assert.equal(withPermission("1777", "group", "write", true), "1777");
    assert.equal(withPermission("1777", "other", "write", false), "1775");
    assert.equal(withPermission("4755", "group", "write", true), "4775");
    assert.equal(withPermission("755", "group", "write", true), "775");
  });

  test("world-writable is read off the last permission digit", () => {
    for (const mode of ["777", "666", "757", "1777", "4777", "2707"]) {
      assert.equal(isWorldWritable(mode), true, `${mode} should be world-writable`);
    }
    for (const mode of ["755", "644", "600", "1755", "4755", "2775"]) {
      assert.equal(isWorldWritable(mode), false, `${mode} should not be`);
    }
    assert.equal(isWorldWritable(""), false);
    assert.equal(isWorldWritable(null), false);
  });

  test("checkboxes read the right audience on a four-digit mode", () => {
    assert.equal(hasPermission("1777", "owner", "read"), true);
    assert.equal(hasPermission("1644", "owner", "write"), true);
    assert.equal(hasPermission("1644", "group", "write"), false);
    assert.equal(hasPermission("644", "group", "write"), false);
    assert.equal(hasPermission("664", "group", "write"), true);
  });

  test("special bits do not change what an audience may do", () => {
    assert.deepEqual(describeMode("1777"), describeMode("777"));
    assert.deepEqual(describeMode("4755"), describeMode("755"));
    assert.equal(describeMode("7"), null);
    assert.equal(describeMode("75"), null);
  });

  test("symbolic modes distinguish files and directories", () => {
    assert.equal(symbolicMode("755", "dir"), "drwxr-xr-x");
    assert.equal(symbolicMode("644", "file"), "-rw-r--r--");
    assert.equal(symbolicMode("600", "file"), "-rw-------");
    assert.equal(symbolicMode("777", "dir"), "drwxrwxrwx");
  });

  test("symbolic modes include setuid, setgid and sticky bits", () => {
    assert.equal(symbolicMode("4755", "file"), "-rwsr-xr-x");
    assert.equal(symbolicMode("2755", "file"), "-rwxr-sr-x");
    assert.equal(symbolicMode("1777", "dir"), "drwxrwxrwt");
  });

  test("uppercases a special bit that cannot take effect", () => {
    // ls uses uppercase S or T when the corresponding execute bit is missing.
    assert.equal(symbolicMode("4644", "file"), "-rwSr--r--");
    assert.equal(symbolicMode("1666", "dir"), "drw-rw-rwT");
  });

  test("returns null for anything that is not a mode, so the caller can fall back", () => {
    assert.equal(symbolicMode("", "file"), null);
    assert.equal(symbolicMode(null, "file"), null);
    assert.equal(symbolicMode("89", "file"), null);
    assert.equal(symbolicMode("75", "file"), null);
  });

  test("one selected item reports its own mode", () => {
    assert.equal(sharedMode([{ mode: "755" }]), "755");
    assert.equal(sharedMode([{ mode: "1777" }]), "1777");
  });

  test("agreeing items report the shared mode, disagreeing ones report none", () => {
    assert.equal(sharedMode([{ mode: "644" }, { mode: "644" }]), "644");
    assert.equal(sharedMode([{ mode: "644" }, { mode: "755" }]), null);
  });

  test("an unknown mode is not treated as agreement", () => {
    assert.equal(sharedMode([{ mode: "644" }, {}]), null);
    assert.equal(sharedMode([{ mode: "644" }, { mode: null }]), null);
    assert.equal(sharedMode([]), null);
  });

  test("only the checked rows are considered", () => {
    const files = [
      { path: "a.txt", mode: "644" },
      { path: "b.sh", mode: "755" },
      { path: "c.txt", mode: "600" },
    ];
    assert.deepEqual(
      selectedFiles(files, ["a.txt", "c.txt"]).map((f) => f.path),
      ["a.txt", "c.txt"],
    );
    assert.equal(sharedMode(selectedFiles(files, ["b.sh"])), "755");
    assert.equal(sharedMode(selectedFiles(files, ["a.txt", "b.sh"])), null);
  });
});

describe("Paths and archive names", () => {
  test("the File Manager's folder is document_root without web_root", () => {
    assert.equal(filesRoot({ document_root: "/home/qa/qa-php/public_html", web_root: null }), "/home/qa/qa-php/public_html");
    assert.equal(filesRoot({ document_root: "/home/qa/qa-php/public_html", web_root: "" }), "/home/qa/qa-php/public_html");
    assert.equal(filesRoot({ document_root: "/home/u/laravel/public_html/public", web_root: "public" }), "/home/u/laravel/public_html");
    assert.equal(filesRoot({ document_root: "/home/u/craft/public_html/web", web_root: "/web/" }), "/home/u/craft/public_html");
    assert.equal(filesRoot({ document_root: "/home/u/a/public_html/x/y", web_root: "x/y" }), "/home/u/a/public_html");
  });

  test("an unknown folder copies the relative path rather than a wrong one", () => {
    assert.equal(filesRoot({ document_root: null, web_root: null }), null);
    assert.equal(filesRoot(null), null);
    assert.equal(filesRoot({ document_root: "/home/u/a/public_html/public", web_root: "web" }), null);
    assert.equal(serverPath(null, "wp-admin/index.php"), "wp-admin/index.php");
  });

  test("a server path joins the folder and the relative path", () => {
    const base = "/home/qa/qa-wp/public_html";
    assert.equal(serverPath(base, "index.php"), `${base}/index.php`);
    assert.equal(serverPath(base, "wp-admin/css"), `${base}/wp-admin/css`);
    assert.equal(serverPath(base, ""), base);
  });

  test("extracting into the default folder does not repeat its name", () => {
    assert.equal(placeTarget("wp-content", "wp-content/a.zip", "wp-content"), "wp-content");
    assert.equal(placeTarget("", "a.zip", ""), "");
    assert.equal(placeTarget("wp-content/plugins", "wp-content/plugins/a.zip", "wp-content/plugins"), "wp-content/plugins");
  });

  test("a bare name the user types still stays in the item's folder", () => {
    assert.equal(placeTarget("plugins", "wp-content/a.zip", "wp-content"), "wp-content/plugins");
    assert.equal(placeTarget("b.txt", "qa/sub/a.txt", "qa/sub/a.txt"), "qa/sub/b.txt");
    assert.equal(placeTarget("/top", "wp-content/a.zip", "wp-content"), "top");
    assert.equal(placeTarget("x/y", "wp-content/a.zip", "wp-content"), "x/y");
  });

  test("a bare archive name stays in the folder being looked at", () => {
    assert.equal(inFolder("backup.zip", "wp-content/uploads"), "wp-content/uploads/backup.zip");
    assert.equal(inFolder("other/backup.zip", "wp-content"), "other/backup.zip");
    assert.equal(inFolder("backup.zip", ""), "backup.zip");
    // A leading slash means the application's top folder.
    assert.equal(inFolder("/backup.zip", "wp-content"), "backup.zip");
  });

  test("archive suggestions check for conflicts with the requested extension", () => {
    const taken = new Set(["src.zip"]);
    assert.equal(compressSuggestion("src", ".zip", taken), "src-2.zip");
    assert.equal(compressSuggestion("src", ".tar.gz", taken), "src.tar.gz");
  });

  test("copy and compress suggest a name that is not already taken", () => {
    assert.equal(copySuggestion("qa/config.json"), "qa/config-copy.json");
    assert.equal(copySuggestion("qa/config.json", new Set(["qa/config-copy.json"])), "qa/config-copy-2.json");
    assert.equal(
      copySuggestion("qa/config.json", new Set(["qa/config-copy.json", "qa/config-copy-2.json"])),
      "qa/config-copy-3.json",
    );
    assert.equal(copySuggestion("site.tar.gz", new Set(["site-copy.tar.gz"])), "site-copy-2.tar.gz");
    assert.equal(compressSuggestion("qa/sub", ".zip", new Set(["qa/sub.zip"])), "qa/sub-2.zip");
    assert.equal(compressSuggestion("qa/archive", ".zip", new Set()), "qa/archive.zip");
  });
});

describe("Directory listings and editor metadata", () => {
  test("journal logs accept a null cursor", () => {
    const journal = { log: { key: "journal", label: "System — Journal", group: "system", kind: "journal", lines: ["a"], cursor: null, truncated: false } };
    assert.equal(logReadResponseSchema.safeParse(journal).success, true);
  });

  test("the listing keeps where a symlink points and whether it is broken", () => {
    const e = fileEntrySchema.parse({ name: "l", type: "symlink", link_target: "target.txt", link_broken: true });
    assert.equal(e.link_target, "target.txt");
    assert.equal(e.link_broken, true);
    assert.equal(filesResponseSchema.safeParse({ files: [e] }).success, false);
    assert.deepEqual(filesResponseSchema.parse({ hidden_count: 0, files: [e] }).files, [e]);
  });

  test("opening a file preserves its version for conflict detection", () => {
    assert.equal(fileContentSchema.parse({ path: "a", content: "", version: "x".repeat(40) }).version, "x".repeat(40));
  });

  test("a name can reach its second line inside a nowrap table cell", () => {
    assert.match(FILE_NAME, /\bwhitespace-normal\b/);
    assert.match(FILE_NAME, /\bline-clamp-2\b/);
    assert.match(FILE_NAME, /\[overflow-wrap:anywhere\]/);
    assert.ok(!/\btruncate\b/.test(FILE_NAME), "a name is wrapped, not cut to one line");
  });

  test("shortcuts exist only for layouts confirmed from a real listing", () => {
    assert.deepEqual(
      appShortcuts("wordpress").map((s) => s.path),
      ["wp-content/uploads", "wp-content/themes", "wp-content/plugins", "wp-config.php"],
    );
    for (const type of ["laravel", "joomla", "php", "static", null, undefined]) {
      assert.deepEqual(appShortcuts(type), [], `${type} must not get invented shortcuts`);
    }
  });

  test("the editor size limit is five MiB", () => {
    assert.equal(EDITOR_MAX_BYTES, 5 * 1024 * 1024);
  });

  test("backup timestamps use the server clock, not a date inferred from the file name", () => {
    const when = parseApiWallClock("23-09-2026 08:50:23");
    assert.equal(when.toISOString(), "2026-09-23T08:50:23.000Z");
    assert.equal(parseApiWallClock("notes.txt.bak-20260923-085023"), null);
  });
});

describe("Openable files", () => {
  test("archives are not openable", () => {
    for (const name of [
      "site.tar",
      "backup.tar.gz",
      "backup.tgz",
      "files.zip",
      "dump.sql.gz",
      "old.7z",
    ]) {
      assert.equal(canOpenFile(name), false, name);
    }
  });

  test("binaries, media and container documents are not openable", () => {
    for (const name of ["invoice.pdf", "clip.mp4", "font.woff2", "app.so", "db.sqlite"]) {
      assert.equal(canOpenFile(name), false, name);
    }
  });

  test("text and images stay openable", () => {
    for (const name of [
      "index.php",
      "wp-config.php",
      ".env",
      "README",
      "composer.lock",
      "error.log",
      "logo.png",
      "icon.svg",
      "dump.sql",
    ]) {
      assert.equal(canOpenFile(name), true, name);
    }
  });

  test("the check ignores case", () => {
    assert.equal(canOpenFile("BACKUP.TAR.GZ"), false);
    assert.equal(canOpenFile("Notes.TXT"), true);
  });
});

describe("Listing preferences", () => {
  test("the toggle turns hiding on from a showing listing", () => {
    assert.equal(
      hiddenToggleHref({ appId: 7, path: "", showHidden: true }),
      "/applications/7/files?hidden=0",
    );
  });

  test("showing hidden files overrides the saved preference", () => {
    // A bare URL would reuse the saved preference.
    assert.equal(
      hiddenToggleHref({ appId: 7, path: "", showHidden: false }),
      "/applications/7/files?hidden=1",
    );
  });

  test("the current folder is carried, not dropped", () => {
    assert.equal(
      hiddenToggleHref({ appId: 7, path: "wp-content/uploads", showHidden: true }),
      "/applications/7/files?path=wp-content%2Fuploads&hidden=0",
    );

    assert.equal(
      hiddenToggleHref({ appId: 7, path: "wp-content/uploads", showHidden: false }),
      "/applications/7/files?path=wp-content%2Fuploads&hidden=1",
    );
  });

  test("sort and hidden files are remembered", () => {
    assert.deepEqual(parseSort("size:desc"), [{ id: "size", desc: true }]);
    assert.deepEqual(parseSort("bogus:asc"), [{ id: "name", desc: false }]);
    assert.deepEqual(parseSort(undefined), [{ id: "name", desc: false }]);
    assert.equal(serializeSort([{ id: "modified", desc: false }]), "modified:asc");
    assert.equal(resolveShowHidden(undefined, "hide"), false, "remembered across folders");
    assert.equal(resolveShowHidden("1", "hide"), true, "an explicit URL wins");
    assert.equal(resolveShowHidden(undefined, undefined), true);
  });
});

describe("Folder measurements", () => {
  const answer = {
    path: "wp-content",
    sizes: { plugins: { size: 9579803, size_human: "9.1 MB" }, uploads: { size: 52428800, size_human: "50 MB" } },
    total: { size: 62012699, size_human: "59 MB" },
    complete: true,
    measured_at: "01-10-2026 11:50:00",
  };
  const dir = (name) => ({ type: "dir", name, size: 4096 });

  test("folder measurements accept empty maps and incomplete totals", () => {
    assert.equal(folderSizesResponseSchema.parse(answer).sizes.uploads.size_human, "50 MB");
    const empty = folderSizesResponseSchema.parse({ path: "", sizes: [], total: { size: 4096, size_human: "4 KB" }, complete: true, measured_at: "01-10-2026 11:50:00" });
    assert.deepEqual(empty.sizes, {});
    assert.equal(folderSizesResponseSchema.parse({ ...answer, total: null, complete: false }).total, null);
  });

  test("a folder missing from sizes is not measured (null), never 0", () => {
    const sizes = folderSizesResponseSchema.parse(answer);
    assert.equal(measuredSize(dir("plugins"), sizes).size_human, "9.1 MB");
    assert.equal(measuredSize(dir("themes"), sizes), null);
    assert.equal(measuredSize({ type: "file", name: "plugins" }, sizes), null);
    assert.equal(measuredSize(dir("plugins"), null), null);
  });

  test("biggest first puts unmeasured folders last and ignores the 4 KB entry size", () => {
    const sizes = folderSizesResponseSchema.parse(answer);
    const rows = [dir("themes"), dir("plugins"), dir("uploads")];
    const sorted = [...rows].sort((a, b) => sizeSortKey(b, sizes) - sizeSortKey(a, sizes)).map((r) => r.name);
    assert.deepEqual(sorted, ["uploads", "plugins", "themes"]);
    assert.equal(sizeSortKey({ type: "file", name: "a", size: 10 }, sizes), 10);
  });
});

describe("File sizes", () => {
  const format = (locale) => ({
    number: (value, options) => new Intl.NumberFormat(locale, options).format(value),
  });
  const en = format("en");

  test("file sizes use decimal units rather than binary units", () => {
    assert.equal(formatFileSize(243_616_768, en), "243.6 MB");
    assert.equal(formatBytes(243_616_768, en), "232 MB");
    assert.equal(formatFileSize(3_900, en), "3.9 KB");
    assert.equal(formatFileSize(26_100_000, en), "26.1 MB");
    assert.equal(formatFileSize(1_000_000, en), "1.0 MB");
    assert.equal(formatFileSize(2_500_000_000, en), "2.5 GB");
  });

  test("unit boundaries step on the rounded figure", () => {
    assert.equal(formatFileSize(0, en), "0 B");
    assert.equal(formatFileSize(999, en), "999 B");
    assert.equal(formatFileSize(999.6, en), "1.0 KB");
    assert.equal(formatFileSize(1_000, en), "1.0 KB");
    assert.equal(formatFileSize(1_024, en), "1.0 KB");
    assert.equal(formatFileSize(999_949, en), "999.9 KB");
    assert.equal(formatFileSize(999_960, en), "1.0 MB");
    assert.equal(formatFileSize(5e15, en), "5,000.0 TB");
  });

  test("not a byte count renders nothing, never 0 B or NaN", () => {
    for (const value of [null, undefined, "", "abc", -1, Number.NaN, Infinity]) {
      assert.equal(formatFileSize(value, en), null, String(value));
    }
    assert.equal(formatFileSize("2048", en), "2.0 KB");
  });

  test("the number follows the locale", () => {
    assert.equal(formatFileSize(243_616_768, format("de")), "243,6 MB");
    assert.equal(formatFileSize(1_500, format("fr")), "1,5 KB");
  });
});

describe("Upload chunks", () => {
  const MB = 1024 * 1024;
  const GB = 1024 * MB;

  test("small files use the smallest chunk", () => {
    assert.equal(chunkSizeFor(40 * MB), 8 * MB);
    assert.equal(chunkSizeFor(512 * MB), 8 * MB);
  });

  test("chunk size steps up with the file, because each chunk costs a round trip", () => {
    assert.equal(chunkSizeFor(512 * MB + 1), 16 * MB);
    assert.equal(chunkSizeFor(5 * GB), 16 * MB);
    assert.equal(chunkSizeFor(5 * GB + 1), 32 * MB);
    assert.equal(chunkSizeFor(50 * GB), 32 * MB);
  });

  test("never exceeds what nginx will buffer in memory", () => {
    // Keep this in sync with client_body_buffer_size in install.sh to avoid disk buffering.
    const NGINX_BODY_BUFFER = 36 * MB;

    for (const size of [1, 40 * MB, 512 * MB, 2 * GB, 5 * GB, 50 * GB, 500 * GB]) {
      assert.ok(
        chunkSizeFor(size) < NGINX_BODY_BUFFER,
        `chunk for ${size} bytes must stay under the nginx buffer`,
      );
    }

    assert.ok(MAX_CHUNK_BYTES < NGINX_BODY_BUFFER);
  });

  test("chunks fit under the nginx request limit", () => {
    // nginx returns 413 for requests above client_max_body_size (64M).
    assert.ok(MAX_CHUNK_BYTES < 64 * MB);
  });

  test("larger files never use smaller chunks", () => {
    let previous = 0;
    for (const size of [1, 100 * MB, 512 * MB, 513 * MB, 5 * GB, 6 * GB, 100 * GB]) {
      const chunk = chunkSizeFor(size);
      assert.ok(chunk >= previous, `chunk shrank at ${size} bytes`);
      previous = chunk;
    }
  });

  test("the chunking threshold is 32 MiB", () => {
    assert.equal(CHUNK_THRESHOLD_BYTES, 32 * MB);
  });
});

describe("API errors", () => {
  test("Laravel's own 'Server Error' is not shown as a reason", () => {
    const err = { response: { status: 500, data: { message: "Server Error" } } };
    assert.equal(apiMessage(err, "Couldn't create the folder."), "Couldn't create the folder.");
    const real = { response: { status: 500, data: { message: "Could not write to the disk.", reference: "r1" } } };
    assert.equal(apiMessage(real, "x"), "Could not write to the disk. · r1");
  });

  test("a throttled request says so in the reader's language", (t) => {
    const original = rateLimitedMessage();
    t.after(() => setRateLimitedMessage(original));
    setRateLimitedMessage("Zu viele Anfragen.");
    const err = { response: { status: 429, data: { message: "Too Many Attempts." } } };
    assert.equal(apiMessage(err, "fallback"), "Zu viele Anfragen.");
    assert.equal(rateLimitedMessage(), "Zu viele Anfragen.");
    const own = { response: { status: 429, data: { message: "Wait 30 seconds before the next upload." } } };
    assert.equal(apiMessage(own, "fallback"), "Wait 30 seconds before the next upload.");
  });
});
