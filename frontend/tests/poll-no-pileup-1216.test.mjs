import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// 16 Dec: each Docker app install froze the whole panel while its page was open. setInterval kept
// asking every 4-5 s while Docker took longer than that to answer, so requests stacked up until
// every PHP worker was busy. With the page closed the same install left the panel at 1.6 s.
const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("usePoll asks again only after the last answer, and waits longer when the server was slow", () => {
  const hook = read("hooks/use-poll.js");
  assert.match(hook, /stop = \(await tickRef\.current\(\)\) === false;/);
  assert.match(hook, /timer = window\.setTimeout\(run, Math\.min\(max, Math\.max\(every, \(Date\.now\(\) - before\) \* 2\)\)\);/);
  assert.doesNotMatch(hook, /setInterval\(/);
  // A refresh that never reports back can't stop the loop.
  assert.match(hook, /window\.setTimeout\(resolve, capMs\);/);
});

test("install and redeploy watchers poll through usePoll, never setInterval", () => {
  for (const file of [
    "components/applications/application-status-watcher.jsx",
    "components/applications/provisioning-card.jsx",
    "components/applications/applications-table.jsx",
  ]) {
    const src = read(file);
    assert.doesNotMatch(src, /setInterval\(/, file);
    assert.match(src, /usePoll\(/, file);
  }
  const card = read("components/applications/provisioning-card.jsx");
  assert.match(card, /usePoll\(quietRefresh, \{\s*enabled: working,/);
  assert.match(card, /onLimit: \(\) => setStalled\(true\)/);
  assert.match(read("components/applications/applications-table.jsx"), /usePoll\(quietRefresh, \{ enabled: hasWorkingApplication, every: 4000 \}\);/);
});
