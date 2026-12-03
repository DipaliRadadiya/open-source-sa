import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (p) => fs.readFileSync(path.join(import.meta.dirname, "..", p), "utf8");

// 3 Dec (Nishant via Krishna): "some have a green dot, some don't, what does it mean?"
test("the green dot is explained on screen and in its hover text", () => {
  const list = read("components/logs/log-source-list.jsx");
  assert.match(list, /sources\.some\(\(source\) => source\.readable && isRecentlyActive\(source\.modified, now\)\) \?/);
  assert.match(list, /t\("activeLegend"\)/);
  assert.match(list, /t\("lastWrittenActive", \{ ago: format\.relativeTime\(modified, now\) \}\)/);
  const { locales } = { locales: ["en", "es", "de", "fr", "hi", "pt", "ja", "ru"] };
  for (const locale of locales) {
    const logs = JSON.parse(read(`messages/${locale}.json`)).logs;
    assert.ok(logs.activeLegend, locale);
    assert.ok(logs.lastWrittenActive?.includes("{ago}"), locale);
  }
});
