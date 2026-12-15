import test from "node:test";
import assert from "node:assert/strict";
import { buildTradePlanForChart, withChartOnAnalysisTimeframe } from "../../build/marketStructure/service.js";

const SYMBOL = "FX_IDC:AUDUSD";
const BASE_TIME = 1_700_000_000;

// 15-minute bars through a rising staircase, as in the plan tests.
function bars() {
  const waypoints = [100, 110, 104, 118, 108, 126, 112, 132];
  const closes = [];
  for (let segment = 0; segment < waypoints.length - 1; segment++) {
    for (let step = 0; step < 4; step++) closes.push(waypoints[segment] + (waypoints[segment + 1] - waypoints[segment]) * (step / 4));
  }
  closes.push(waypoints.at(-1));
  return closes.map((close, index) => {
    const time = BASE_TIME + index * 900;
    return { time, timeIso: new Date(time * 1000).toISOString(), open: close, high: close + 0.05, low: close - 0.05, close, volume: null };
  });
}

// A two-chart layout. Chart 0 shows the weekly timeframe; like TradingView, switching a pane's
// timeframe selects that pane.
function layout({ active = 1, selectable = true } = {}) {
  const state = { active, resolution: "1W", calls: [] };
  const BARS = bars();
  const tv = {
    getChartContext: async () => ({
      layoutName: "test",
      activeChartIndex: state.active,
      chartsCount: 2,
      charts: [
        { index: 0, symbol: SYMBOL, resolution: state.resolution, studies: [] },
        { index: 1, symbol: "FX_IDC:GBPJPY", resolution: "1", studies: [] },
      ],
    }),
    getReplayStatus: async () => ({ available: true, started: false, toolbarVisible: false }),
    getOhlcv: async () => ({ symbol: SYMBOL, resolution: state.resolution, count: BARS.length, bars: BARS }),
    getExecutionQuotes: async () => [],
    setSymbol: async () => { throw new Error("the symbol is never switched in these tests"); },
    setResolution: async (resolution, index) => {
      state.calls.push(`resolution:${index}:${resolution}`);
      state.resolution = resolution;
      state.active = index;
      return { symbol: SYMBOL, resolution, bars: BARS.length, dataReady: true };
    },
    setActiveChart: async (index) => {
      state.calls.push(`select:${index}`);
      if (selectable) state.active = index;
      return { active_index: index, changed: true };
    },
  };
  return { tv, state };
}

test("a temporary read on another timeframe selects the earlier chart again", async () => {
  const { tv, state } = layout({ active: 1 });
  const result = await buildTradePlanForChart(tv, { symbol: SYMBOL, timeframe: "15", higherTimeframes: [], chartIndex: 0, confirm: true });
  assert.equal(result.status, "evaluated");
  assert.equal(result.chart_restored, true);
  assert.deepEqual(state.calls, ["resolution:0:15", "resolution:0:1W", "select:1"]);
  assert.deepEqual([state.resolution, state.active], ["1W", 1]);
});

test("a temporary switch for drawing selects the earlier chart again, after the timeframe is back", async () => {
  const { tv, state } = layout({ active: 1 });
  const seen = [];
  const result = await withChartOnAnalysisTimeframe(tv, { symbol: SYMBOL, timeframe: "15", chartIndex: 0, confirm: true }, async () => {
    seen.push([state.resolution, state.active]);
    return "drawn";
  });
  assert.deepEqual(result, { value: "drawn", switched: true, restored: true });
  assert.deepEqual(seen, [["15", 0]], "the operation runs on the switched, selected pane");
  assert.deepEqual(state.calls, ["resolution:0:15", "resolution:0:1W", "select:1"]);
  assert.deepEqual([state.resolution, state.active], ["1W", 1]);
});

test("a chart that was already selected, or needs no switch, is not selected again", async () => {
  const selected = layout({ active: 0 });
  await withChartOnAnalysisTimeframe(selected.tv, { symbol: SYMBOL, timeframe: "15", chartIndex: 0, confirm: true }, async () => "drawn");
  assert.deepEqual(selected.state.calls, ["resolution:0:15", "resolution:0:1W"]);

  const shown = layout({ active: 1 });
  await withChartOnAnalysisTimeframe(shown.tv, { symbol: SYMBOL, timeframe: "1W", chartIndex: 0, confirm: false }, async () => "drawn");
  assert.deepEqual(shown.state.calls, []);
  assert.equal(shown.state.active, 1);
});

test("a selection that cannot be restored fails the call, after the timeframe is restored", async () => {
  const drawing = layout({ active: 1, selectable: false });
  await assert.rejects(
    () => withChartOnAnalysisTimeframe(drawing.tv, { symbol: SYMBOL, timeframe: "15", chartIndex: 0, confirm: true }, async () => "drawn"),
    /^Error: the chart was not restored after drawing on the analysis timeframe: the chart selection was not restored: chart 1 is not selected$/,
  );
  assert.deepEqual(drawing.state.calls, ["resolution:0:15", "resolution:0:1W", "select:1"]);
  assert.equal(drawing.state.resolution, "1W");

  const reading = layout({ active: 1, selectable: false });
  await assert.rejects(
    () => buildTradePlanForChart(reading.tv, { symbol: SYMBOL, timeframe: "15", higherTimeframes: [], chartIndex: 0, confirm: true }),
    /^Error: the chart was not restored after the temporary timeframe read: the chart selection was not restored: chart 1 is not selected$/,
  );
  assert.equal(reading.state.resolution, "1W");
});

test("a failure of the operation itself is reported first, and the selection is still restored", async () => {
  const { tv, state } = layout({ active: 1 });
  await assert.rejects(
    () => withChartOnAnalysisTimeframe(tv, { symbol: SYMBOL, timeframe: "15", chartIndex: 0, confirm: true }, async () => { throw new Error("the chart refused the shapes"); }),
    /^Error: the chart refused the shapes$/,
  );
  assert.deepEqual(state.calls, ["resolution:0:15", "resolution:0:1W", "select:1"]);
  assert.deepEqual([state.resolution, state.active], ["1W", 1]);

  // Both failures must be visible.
  const both = layout({ active: 1, selectable: false });
  await assert.rejects(
    () => withChartOnAnalysisTimeframe(both.tv, { symbol: SYMBOL, timeframe: "15", chartIndex: 0, confirm: true }, async () => { throw new Error("the chart refused the shapes"); }),
    /^Error: the chart refused the shapes.*selection was not restored.*chart 1 is not selected$/,
  );
});

test("temporary changes require a known active pane before any read switch or drawing", async () => {
  const options = { symbol: SYMBOL, timeframe: "15", higherTimeframes: [], chartIndex: 0, confirm: true };
  for (const active of [null, -1, 8]) {
    const { tv, state } = layout({ active });
    await assert.rejects(() => buildTradePlanForChart(tv, options), /active chart/);
    await assert.rejects(() => withChartOnAnalysisTimeframe(tv, options, async () => "drawn"), /active chart/);
    assert.deepEqual(state.calls, []);
  }
  const { tv } = layout({ active: 1, selectable: false });
  tv.getOhlcv = async () => { throw new Error("bars unavailable"); };
  await assert.rejects(() => buildTradePlanForChart(tv, options), /bars unavailable.*selection was not restored/);
});

test("simultaneous operation and resolution restoration failures retain both causes", async () => {
  const { tv } = layout();
  const change = tv.setResolution;
  tv.setResolution = async (resolution, index) => {
    if (resolution === "1W") throw new Error("restore refused");
    return change(resolution, index);
  };
  await assert.rejects(() => withChartOnAnalysisTimeframe(tv,
    { symbol: SYMBOL, timeframe: "15", chartIndex: 0, confirm: true },
    async () => { throw new Error("drawing failed"); }), /drawing failed.*not restored.*restore refused/);
});
