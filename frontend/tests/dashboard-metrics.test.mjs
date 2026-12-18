import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, describe, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";
import { locales } from "../i18n/routing.js";
import { axisMax, seriesDataTable, timeSeriesOption } from "../lib/charts/time-series-option.js";
import { shortVersion } from "../lib/databases/short-version.js";
import { usageStatus, usageTone } from "../lib/metrics/usage-level.js";
import { historySeries, sampleTime } from "../lib/server/history-series.js";

const messages = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

test("usage labels and bar colours change at the same thresholds", () => {
  const expected = { normal: "primary", watch: "warning", high: "destructive" };
  for (let p = 0; p <= 100; p += 1) {
    assert.equal(usageTone(p), expected[usageStatus(p)], `they disagree at ${p}%`);
  }

  assert.equal(usageStatus(74.9), "normal");
  assert.equal(usageStatus(75), "watch");
  assert.equal(usageStatus(89.9), "watch");
  assert.equal(usageStatus(90), "high");
});

test("missing usage has no status", () => {
  // Both disabled swap and unreadable disk usage arrive as null.
  assert.equal(usageStatus(null), null);
  assert.equal(usageStatus(undefined), null);
  assert.equal(usageTone(null), "primary");
});

test("translations distinguish disabled, unknown and measured usage", () => {
  for (const l of locales) {
    const s = messages[l].serverDashboard.status;
    assert.notEqual(s.off, s.unknown, `${l} uses one word for Off and Unknown`);
    assert.notEqual(s.normal, s.high, `${l} uses one word for Normal and High`);
    assert.notEqual(s.normal, s.watch, `${l} uses one word for Normal and Watch`);
  }
});

test("the empty-services wording is the one the Services page already ships", () => {
  for (const l of locales) {
    assert.equal(
      messages[l].serverDashboard.info.noServices,
      messages[l].services.empty.title,
      `${l} says this two ways`,
    );
  }
});

describe("Dashboard processes", () => {
  const text = messages.en.serverDashboard.processes;
  let cleanup, fireEvent, screen, mount;
  before(async () => {
    installDom();
    const { createElement } = await import("react");
    const { IntlProvider } = await import("use-intl");
    const testing = await import("@testing-library/react");
    ({ cleanup, fireEvent, screen } = testing);
    const { TooltipProvider } = await loadComponent("components/ui/tooltip.jsx");
    const { ProcessesCard } = await loadComponent("components/dashboard/processes-card.jsx", {
      "@/lib/api/server-metrics": "tests/support/dashboard-api-stub.js",
      "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
      "next/navigation": "tests/support/next-navigation-stub.js",
      sonner: "tests/support/sonner-stub.js",
    });
    const data = Array.from({ length: 25 }, (_, i) => ({ command: `task-${i}`, pid: i + 101, user: "ubuntu", cpu: 25 - i, memory: 1 }));
    mount = () => testing.render(createElement(IntlProvider, { locale: "en", timeZone: "UTC", messages: messages.en },
      createElement(TooltipProvider, null, createElement(ProcessesCard, { data, total: 184 }))));
  });
  afterEach(() => cleanup());

  function searchMissing() {
    fireEvent.click(screen.getByRole("button", { name: text.viewAll }));
    fireEvent.change(screen.getByPlaceholderText(text.search), { target: { value: "not-running-here" } });
    assert.ok(screen.getByText(text.noMatch));
  }

  test("Show less clears the process search and restores the three-row preview", () => {
    mount();
    searchMissing();
    fireEvent.click(screen.getByRole("button", { name: text.showLess }));
    assert.equal(screen.queryAllByText(/^task-/).length, 3);
    assert.equal(screen.queryByRole("textbox"), null);
    fireEvent.click(screen.getByRole("button", { name: text.viewAll }));
    assert.equal(screen.getByRole("textbox").value, "");
  });

  test("a process search with no matches still identifies the searchable top CPU sample", () => {
    mount();
    searchMissing();
    assert.match(document.body.textContent, /Top 25 of 184 by CPU/);
    assert.match(document.body.textContent, /search only covers the processes shown/i);
    fireEvent.click(screen.getByRole("button", { name: text.showLess }));
    assert.match(screen.getByRole("button", { name: text.viewAll }).textContent, /top processes/i);
  });
});

test("process list errors and empty results have distinct explanations", () => {
  const p = messages.en.serverDashboard.processes;
  assert.doesNotMatch(p.empty, /threshold/i);
  assert.doesNotMatch(p.emptyDetail, /threshold/i);

  assert.doesNotMatch(p.emptyDetail, /could not (read|reach)/i);
  assert.match(p.unavailableDetail, /could not reach/i);
  assert.notEqual(p.empty, p.unavailable);
});

test("all locales include dashboard statuses, process messages and chart labels", () => {
  const english = messages.en.serverDashboard;

  for (const l of locales) {
    const d = messages[l].serverDashboard;
    assert.ok(d.liveLabel, `${l} is missing liveLabel`);

    for (const key of ["normal", "watch", "high", "off", "unknown"]) {
      assert.ok(d.status?.[key], `${l} is missing status.${key}`);
    }
    for (const key of ["empty", "emptyDetail", "unavailable", "unavailableDetail"]) {
      assert.ok(d.processes?.[key], `${l} is missing processes.${key}`);
    }
    assert.ok(d.charts.noHistoryTitle, `${l} is missing charts.noHistoryTitle`);

    if (l === "en") continue;

    // Other labels, such as Normal, share their English spelling in several locales.
    assert.notEqual(
      d.status.watch,
      english.status.watch,
      `${l} still carries the English "Watch"`,
    );
  }
});

test("the Japanese live heading describes current readings, not reboot timing", () => {
  assert.equal(messages.ja.serverDashboard.liveLabel, "現在");
  assert.notEqual(
    messages.ja.serverDashboard.liveLabel,
    messages.ja.settings.maintenance.reboot.now,
    "the heading took the reboot-scheduling wording",
  );
});

test("database versions omit package suffixes", () => {
  assert.equal(shortVersion("10.11.14-MariaDB-0ubuntu0.24.04.1"), "10.11.14");
  assert.equal(shortVersion("16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)"), "16.15");
  assert.equal(shortVersion("8.0.31"), "8.0.31");
  assert.equal(shortVersion(null), null);
  assert.equal(shortVersion(undefined), null);
});

test("sampled_at is read as UTC whatever the browser's zone", () => {
  // A UTC test environment would hide accidental local-time parsing.
  const zone = process.env.TZ;
  process.env.TZ = "Asia/Kolkata";
  try {
    assert.equal(new Date(sampleTime("03-10-2026 09:35:00")).toISOString(), "2026-10-03T09:35:00.000Z");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
  assert.equal(new Date(sampleTime("03-10-2026 09:35:00")).toISOString(), "2026-10-03T09:35:00.000Z");
  assert.equal(sampleTime("2026-10-03 09:35:00"), null);
  assert.equal(sampleTime(null), null);
});

test("a stretch without samples becomes a break; regular samples do not", () => {
  const at = (h, m) => `29-09-2026 ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`;
  const points = [[11, 40], [11, 45], [11, 50], [11, 55], [13, 50], [13, 55]].map(([h, m]) => ({ sampled_at: at(h, m), cpu: 10 }));
  const series = historySeries(points);
  assert.equal(series.length, 7);
  const gap = series.find((point) => point.gap);
  assert.ok(gap, "a break point is inserted");
  assert.equal(gap.cpu, undefined, "the break carries no value, so the line stops");
  assert.equal(new Date(gap.t).toISOString(), "2026-09-29T12:00:00.000Z");
  assert.equal(historySeries(points.slice(0, 4)).filter((p) => p.gap).length, 0);
});

const TOKENS = {
  "chart-1": "oklch(0.62 0.19 260)",
  "chart-2": "oklch(0.68 0.15 165)",
  border: "oklch(0.9 0 0)",
  "muted-foreground": "oklch(0.5 0 0)",
  popover: "oklch(1 0 0)",
  "popover-foreground": "oklch(0.2 0 0)",
};

const DATA = [
  { t: 1000, cpu: 10, memory: 40 },
  { t: 2000, cpu: null, memory: 42 },
  { t: 3000, cpu: 30, memory: 44 },
];

const SERIES = [
  { key: "cpu", label: "CPU", token: "chart-1", kind: "area" },
  { key: "memory", label: "Memory", token: "chart-2", kind: "area" },
];

function build(overrides = {}) {
  return timeSeriesOption({
    data: DATA,
    series: SERIES,
    tokens: TOKENS,
    xLabel: (v) => `t${v}`,
    value: (v) => `${v}%`,
    ...overrides,
  });
}

test("a missing sample stays a gap rather than being joined across", () => {
  const option = build();
  const cpu = option.series[0];

  assert.equal(cpu.connectNulls, false);
  // Replacing null with zero would make a collector outage look like idle CPU time.
  assert.deepEqual(
    cpu.data.map(([, v]) => v),
    [10, null, 30],
  );
});

test("legend order follows declaration, not the library's own ordering", () => {
  const option = build();

  assert.deepEqual(option.legend.data, ["CPU", "Memory"]);
  assert.deepEqual(
    option.series.map((s) => s.name),
    ["CPU", "Memory"],
  );
});

test("colours come from the resolved tokens, never from literals", () => {
  const option = build();

  assert.equal(option.series[0].lineStyle.color, TOKENS["chart-1"]);
  assert.equal(option.series[1].lineStyle.color, TOKENS["chart-2"]);
  const stops = option.series[0].areaStyle.color.colorStops;
  assert.equal(stops.length, 2);
  assert.ok(stops.every((stop) => String(stop.color).length > 0));

  const unresolved = timeSeriesOption({ data: DATA, series: SERIES, tokens: {} });
  assert.equal(unresolved.series[0].lineStyle.color, "currentColor");
});

test("a line series gets no area fill", () => {
  const option = build({
    series: [{ key: "cpu", label: "CPU", token: "chart-1", kind: "line" }],
  });

  assert.equal(option.series[0].areaStyle, undefined);
});

test("animation is off — these redraw on a poll", () => {
  assert.equal(build().animation, false);
});

test("zoom is opt-in, and moves the legend out of the slider's way", () => {
  const without = build();
  assert.equal(without.dataZoom, undefined);
  assert.equal(without.legend.bottom, 4);

  const withZoom = build({ zoom: true });
  assert.deepEqual(
    withZoom.dataZoom.map((z) => z.type),
    ["inside", "slider"],
  );

  const slider = withZoom.dataZoom.find((z) => z.type === "slider");
  const sliderTop = slider.bottom + slider.height;
  assert.ok(
    withZoom.legend.bottom > sliderTop,
    `legend (${withZoom.legend.bottom}) must clear the slider (top ${sliderTop})`,
  );

  // Axis labels extend about 20px below the grid.
  const LABEL_BAND = 20;
  assert.ok(
    withZoom.grid.bottom - LABEL_BAND > withZoom.legend.bottom,
    `grid (${withZoom.grid.bottom}) must leave room for labels above the legend`,
  );
  assert.ok(withZoom.grid.bottom > without.grid.bottom);
});

test("a capacity line hangs off a series so it never enters the legend", () => {
  const option = build({
    markLine: { value: 8, label: "8 cores", token: "muted-foreground" },
  });

  assert.equal(option.series[0].markLine.data[0].yAxis, 8);
  assert.equal(option.series[0].markLine.silent, true);
  assert.equal(option.legend.data.length, 2);
});

test("a second axis sits on the right and draws no grid of its own", () => {
  const option = build({
    axes: [{}, { minInterval: 1 }],
    series: [
      { key: "cpu", label: "CPU", token: "chart-1", axis: 0 },
      { key: "memory", label: "Memory", token: "chart-2", axis: 1 },
    ],
  });

  assert.equal(option.yAxis.length, 2);
  assert.equal(option.yAxis[0].position, "left");
  assert.equal(option.yAxis[1].position, "right");
  assert.deepEqual(option.yAxis[1].splitLine, { show: false });
  assert.equal(option.yAxis[1].minInterval, 1);
  assert.equal(option.series[1].yAxisIndex, 1);
});

test("an axis maximum is only set when one was asked for", () => {
  assert.equal("max" in build().yAxis[0], false);
  assert.equal(build({ axes: [{ max: 100 }] }).yAxis[0].max, 100);
  assert.equal(build().yAxis[0].min, 0);
});

test("the tooltip drops series with no reading at that moment", () => {
  const option = build();
  const html = option.tooltip.formatter([
    { value: [2000, null], seriesName: "CPU", marker: "M" },
    { value: [2000, 42], seriesName: "Memory", marker: "M" },
  ]);

  assert.match(html, /t2000/);
  assert.match(html, /Memory/);
  assert.doesNotMatch(html, /CPU/);
});

test("axisMax respects a floor so an idle series does not look dramatic", () => {
  const quiet = [{ x: 10 }, { x: 20 }];

  assert.equal(axisMax(quiet, ["x"], { floor: 65536 }), 65536);
  assert.equal(axisMax([{ x: 100000 }], ["x"], { floor: 65536 }), 120000);
  // An all-zero series still needs a nonzero axis range.
  assert.equal(axisMax([{ x: 0 }], ["x"]), 1);
  assert.equal(axisMax([{ x: null }, { x: "n/a" }, { x: 5 }], ["x"], { headroom: 1 }), 5);
});

test("the hidden table carries the same series, in the same order, as the plot", () => {
  const table = seriesDataTable({
    caption: "Resource usage",
    timeLabel: "Time",
    data: DATA,
    series: SERIES,
    xLabel: (v) => `t${v}`,
    value: (v) => `${v}%`,
  });

  assert.deepEqual(table.columns, ["Time", "CPU", "Memory"]);
  assert.equal(table.rows.length, DATA.length);
  assert.deepEqual(table.rows[0], ["t1000", "10%", "40%"]);
  assert.deepEqual(table.rows[1], ["t2000", "—", "42%"]);
});
