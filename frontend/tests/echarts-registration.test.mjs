import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (p) => fs.readFileSync(p, "utf8");
const echart = read("components/ui/echart.jsx");

// ECharts silently ignores options for unregistered modules.
const NEEDS = {
  markLine: "MarkLineComponent",
  markPoint: "MarkPointComponent",
  markArea: "MarkAreaComponent",
  dataZoom: "DataZoomComponent",
  legend: "LegendComponent",
  tooltip: "TooltipComponent",
  grid: "GridComponent",
  aria: "AriaComponent",
};

const registered = (() => {
  const block = echart.match(/echarts\.use\(\[([\s\S]*?)\]\)/);
  assert.ok(block, "echarts.use([...]) not found");
  // Strip comments before splitting because they can contain commas.
  return new Set(
    block[1]
      .replace(/\/\/.*$/gm, "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => /^[A-Za-z]+$/.test(name)),
  );
})();

test("every chart feature the panel configures is actually registered", () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!/node_modules|\.next/.test(p)) walk(p);
      } else if (/\.jsx?$/.test(entry.name)) files.push(p);
    }
  };
  walk("components");
  walk("lib/charts");

  const missing = [];
  for (const file of files) {
    if (file.endsWith("components/ui/echart.jsx")) continue;
    const src = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const [key, component] of Object.entries(NEEDS)) {
      if (!new RegExp(`\\b${key}\\s*[:=]`).test(src)) continue;
      if (registered.has(component)) continue;
      missing.push(`${file} configures \`${key}\` but ${component} is not in echarts.use([...])`);
    }
  }
  assert.deepEqual(missing, [], `\n${missing.join("\n")}`);
});

test("the capacity line on the load chart is one of them", () => {
  assert.ok(registered.has("MarkLineComponent"), "MarkLineComponent must stay registered");
});

test("a forced ceiling lands on a tick, instead of printing one beside it", async () => {
  const { niceCeiling } = await import("../lib/charts/time-series-option.js");
  assert.equal(niceCeiling(4.2), 5);
  assert.equal(niceCeiling(1), 1);
  assert.equal(niceCeiling(2.1), 2.5);
  assert.equal(niceCeiling(67.2), 100, "a 64-core box still gets a round ceiling");
  assert.equal(niceCeiling(0), 1, "never zero — an axis with max 0 has no scale");
});
