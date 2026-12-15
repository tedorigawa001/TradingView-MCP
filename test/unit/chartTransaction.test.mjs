import test from "node:test";
import assert from "node:assert/strict";
import { assertChartState, changeChartState, paneBindingLost, selectedChartIndex, withTemporaryChartState } from "../../build/chartTransaction.js";
import { ChartSwitchError } from "../../build/tradingview.js";

function fakeCharts() {
  const charts = [
    { index: 0, symbol: "OANDA:USDJPY", resolution: "240", studies: [] },
    { index: 1, symbol: "OANDA:XAUUSD", resolution: "60", studies: [] },
  ];
  const api = {
    getChartContext: async () => ({ layoutName: "two", activeChartIndex: 0, chartsCount: 2, charts }),
    setSymbol: async (symbol, chartIndex) => {
      charts[chartIndex].symbol = symbol;
      return { symbol, resolution: charts[chartIndex].resolution, changed: true, bars: 100 };
    },
    setResolution: async (resolution, chartIndex) => {
      charts[chartIndex].resolution = resolution;
      return { symbol: charts[chartIndex].symbol, resolution, changed: true, bars: 100 };
    },
  };
  return { charts, api };
}

test("changeChartState changes only the explicitly selected pane", async () => {
  const { charts, api } = fakeCharts();
  const result = await changeChartState(api, 1, { symbol: "OANDA:EURUSD", resolution: "15" });
  assert.deepEqual([charts[0].symbol, charts[0].resolution], ["OANDA:USDJPY", "240"]);
  assert.deepEqual([charts[1].symbol, charts[1].resolution], ["OANDA:EURUSD", "15"]);
  assert.equal(result.changed, true);
  assert.equal(result.bars, 100);
});

test("changeChartState rolls the selected pane back after a partial failure", async () => {
  const { charts, api } = fakeCharts();
  api.setResolution = async (resolution, chartIndex) => {
    if (resolution === "15") throw new Error("unsupported timeframe");
    charts[chartIndex].resolution = resolution;
    return { symbol: charts[chartIndex].symbol, resolution, changed: true, bars: 100 };
  };
  await assert.rejects(
    changeChartState(api, 1, { symbol: "OANDA:EURUSD", resolution: "15" }),
    /unsupported timeframe/,
  );
  assert.deepEqual([charts[1].symbol, charts[1].resolution], ["OANDA:XAUUSD", "60"]);
  assert.deepEqual([charts[0].symbol, charts[0].resolution], ["OANDA:USDJPY", "240"]);
});

test("withTemporaryChartState restores after operation failure and reports restore failure", async () => {
  const { charts, api } = fakeCharts();
  const failed = await withTemporaryChartState(
    api,
    1,
    { symbol: "OANDA:EURUSD", resolution: "15" },
    async () => { throw new Error("evidence failed"); },
  );
  assert.match(failed.operationError.message, /evidence failed/);
  assert.equal(failed.restored, true);
  assert.deepEqual([charts[1].symbol, charts[1].resolution], ["OANDA:XAUUSD", "60"]);

  const originalSetSymbol = api.setSymbol;
  api.setSymbol = async (symbol, chartIndex) => {
    if (symbol === "OANDA:XAUUSD") throw new Error("restore failed");
    return originalSetSymbol(symbol, chartIndex);
  };
  const restoreFailed = await withTemporaryChartState(
    api,
    1,
    { symbol: "OANDA:EURUSD" },
    async () => "ok",
  );
  assert.equal(restoreFailed.value, "ok");
  assert.equal(restoreFailed.restored, false);
  assert.match(restoreFailed.restoreError.message, /restore failed/);
});

test("a later step that fails before writing still lets the earlier step be restored", async () => {
  const { charts, api } = fakeCharts();
  api.setResolution = async (resolution, chartIndex) => {
    if (resolution === "1D") throw new ChartSwitchError("native series generation or bar store is unavailable", true);
    charts[chartIndex].resolution = resolution;
    return { symbol: charts[chartIndex].symbol, resolution, changed: true, bars: 100 };
  };
  await assert.rejects(changeChartState(api, 1, { symbol: "OANDA:EURUSD", resolution: "1D" }), /native series/);
  assert.deepEqual([charts[1].symbol, charts[1].resolution], ["OANDA:XAUUSD", "60"]);
});

test("a temporary chart transaction cannot verify or retry restoration after the pane binding is lost", async () => {
  const { charts, api } = fakeCharts();
  let writes = 0;
  const error = new ChartSwitchError("target chart pane changed", false);
  api.setSymbol = async () => { writes++; charts[1].symbol = "OANDA:EURUSD"; throw error; };
  const run = await withTemporaryChartState(api, 1, { symbol: "OANDA:EURUSD" }, async () => {
    assert.fail("ran a dependent operation without series readiness");
  });
  assert.equal(run.operationError, error);
  assert.equal(run.restoreError, error);
  assert.equal(run.restored, false);
  assert.equal(writes, 1);
});

test("an exchange-optional request cannot transfer readiness to a different listing during readback", async () => {
  const { charts, api } = fakeCharts();
  let writes = 0;
  api.setSymbol = async (_symbol, index) => {
    writes++;
    charts[index].symbol = "FXCM:EURUSD";
    return { symbol: "OANDA:EURUSD", resolution: "60", changed: true, bars: 100, dataReady: true };
  };
  await assert.rejects(changeChartState(api, 1, { symbol: "EURUSD" }, { exchangeOptional: true }),
    /data readiness no longer matches/);
  assert.equal(writes, 1);
  assert.equal(charts[1].symbol, "FXCM:EURUSD");
});

// BACKLOG 102-21: TradingView resolves a symbol requested without its exchange to a default one.
function resolvingCharts(resolve = (symbol) => (symbol.includes(":") ? symbol : `OANDA:${symbol.toUpperCase()}`)) {
  const { charts, api } = fakeCharts();
  const calls = [];
  api.setSymbol = async (symbol, chartIndex) => {
    calls.push(symbol);
    charts[chartIndex].symbol = resolve(symbol);
    return { symbol: charts[chartIndex].symbol, resolution: charts[chartIndex].resolution, changed: true, bars: 100 };
  };
  return { charts, api, calls };
}

test("a change the user asks for takes a symbol without its exchange, bound to the one it resolves to", async () => {
  const { charts, api, calls } = resolvingCharts();
  const result = await changeChartState(api, 1, { symbol: "eurusd", resolution: "15" }, { exchangeOptional: true });
  assert.deepEqual(result.current, { symbol: "OANDA:EURUSD", resolution: "15" });
  assert.deepEqual([charts[1].symbol, charts[1].resolution], ["OANDA:EURUSD", "15"]);
  assert.deepEqual(calls, ["eurusd"]);
  // A chart already showing that ticker is left alone.
  const again = await changeChartState(api, 1, { symbol: "EURUSD" }, { exchangeOptional: true });
  assert.equal(again.changed, false);
  assert.deepEqual(calls, ["eurusd"]);
  // Tickers with the marks listings use, a "/" among them; one already shown is left alone.
  for (const [requested, listing] of [["ES1!", "CME_MINI:ES1!"], ["BRK.B", "NYSE:BRK.B"], ["BAC/PL", "NYSE:BAC/PL"]]) {
    const { charts: shown, api: other, calls: made } = resolvingCharts((symbol) => (symbol === requested ? listing : symbol));
    const listed = await changeChartState(other, 1, { symbol: requested }, { exchangeOptional: true });
    assert.deepEqual([listed.current.symbol, listed.changed, made], [listing, true, [requested]], requested);
    assert.equal(shown[1].symbol, listing, requested);
    const kept = await changeChartState(other, 1, { symbol: requested }, { exchangeOptional: true });
    assert.deepEqual([kept.current.symbol, kept.changed, made], [listing, false, [requested]], requested);
  }
});

test("a formula chart is no listing of a ticker it contains, so it is switched rather than kept", async () => {
  for (const [shown, requested] of [
    ["OANDA:EURUSD/OANDA:USDJPY", "USDJPY"],
    ["OANDA:EURUSD/OANDA:USDJPY", "EURUSD"],
    ["2*OANDA:EURUSD", "EURUSD"],
    ["USDJPY/OANDA:EURUSD", "EURUSD"],
  ]) {
    const { charts, api, calls } = resolvingCharts();
    charts[1].symbol = shown;
    const result = await changeChartState(api, 1, { symbol: requested }, { exchangeOptional: true });
    assert.deepEqual([result.current.symbol, result.changed, calls], [`OANDA:${requested}`, true, [requested]], shown);
  }
});

test("a symbol resolved to another instrument, or off the exchange it names, is refused and rolled back", async () => {
  for (const [requested, resolved] of [
    ["EURUSD", "OANDA:EURJPY"],
    ["EURUSD", "OANDA:EURUSD.P"],
    ["USD", "OANDA:EURUSD"],
    ["FX:EURUSD", "OANDA:EURUSD"],
    // A formula that ends in, or contains, the requested ticker.
    ["USDJPY", "OANDA:EURUSD/OANDA:USDJPY"],
    ["EURUSD", "OANDA:EURUSD/OANDA:USDJPY"],
    ["EURUSD", "2*OANDA:EURUSD"],
    // A formula is matched only as the chart writes it, an exchange before each ticker.
    ["EURUSD/USDJPY", "OANDA:EURUSD/OANDA:USDJPY"],
    // A request that names its exchange is matched exactly, even behind another name.
    ["NYSE:BAC/PL", "X:NYSE:BAC/PL"],
  ]) {
    const { charts, api, calls } = resolvingCharts((symbol) => (symbol === requested ? resolved : symbol));
    await assert.rejects(
      changeChartState(api, 1, { symbol: requested, resolution: "15" }, { exchangeOptional: true }),
      new RegExp(`did not verify: requested ${requested}, chart shows ${resolved.replace(/[.*/]/g, "\\$&")}`),
      requested,
    );
    assert.deepEqual([charts[1].symbol, charts[1].resolution], ["OANDA:XAUUSD", "60"], requested);
    assert.deepEqual(calls, [requested, "OANDA:XAUUSD"], requested);
  }
});

test("a research binding still needs the exact symbol it names", async () => {
  const { charts, api } = resolvingCharts();
  await assert.rejects(changeChartState(api, 1, { symbol: "EURUSD" }), /did not verify/);
  assert.equal(charts[1].symbol, "OANDA:XAUUSD");
  const temporary = await withTemporaryChartState(api, 1, { symbol: "EURUSD" }, async () => "ran");
  assert.equal(temporary.value, null);
  assert.match(String(temporary.operationError), /did not verify/);
  assert.equal(temporary.restored, true);
  assert.equal(charts[1].symbol, "OANDA:XAUUSD");
  // A chart showing that ticker on some exchange does not satisfy a binding to the bare name.
  charts[1].symbol = "OANDA:EURUSD";
  await assert.rejects(assertChartState(api, 1, { symbol: "EURUSD", resolution: "60" }), /does not match expected EURUSD/);
});

// A layout that behaves like TradingView: switching a pane also selects it.
function selectingLayout({ active = 1, selectable = true } = {}) {
  const state = { active, calls: [] };
  const charts = [
    { index: 0, symbol: "OANDA:USDJPY", resolution: "240", studies: [] },
    { index: 1, symbol: "OANDA:XAUUSD", resolution: "60", studies: [] },
    { index: 2, symbol: "TVC:DXY", resolution: "1D", studies: [] },
  ];
  const api = {
    getChartContext: async () => structuredClone({ layoutName: "three", activeChartIndex: state.active, chartsCount: 3, charts }),
    setSymbol: async (symbol, index) => {
      state.calls.push(`symbol:${index}:${symbol}`);
      charts[index].symbol = symbol;
      state.active = index;
      return { symbol, resolution: charts[index].resolution, changed: true, bars: 100 };
    },
    setResolution: async (resolution, index) => {
      state.calls.push(`timeframe:${index}:${resolution}`);
      charts[index].resolution = resolution;
      state.active = index;
      return { symbol: charts[index].symbol, resolution, changed: true, bars: 100 };
    },
    setActiveChart: async (index) => {
      state.calls.push(`select:${index}`);
      if (selectable) state.active = index;
      return { active_index: index, changed: true };
    },
  };
  return { api, charts, state };
}

test("a temporary switch selects the earlier chart again, after the switched chart is restored", async () => {
  for (const [target, switched, back] of [
    [{ resolution: "15" }, ["timeframe:0:15"], ["timeframe:0:240"]],
    [{ symbol: "OANDA:EURUSD" }, ["symbol:0:OANDA:EURUSD"], ["symbol:0:OANDA:USDJPY"]],
    [{ symbol: "OANDA:EURUSD", resolution: "15" }, ["symbol:0:OANDA:EURUSD", "timeframe:0:15"], ["symbol:0:OANDA:USDJPY", "timeframe:0:240"]],
  ]) {
    const { api, charts, state } = selectingLayout({ active: 2 });
    const before = structuredClone(charts);
    const run = await withTemporaryChartState(api, 0, target, async () => {
      state.calls.push("operation");
      return state.active;
    });
    assert.deepEqual([run.value, run.restored, run.restoreError, run.operationError], [0, true, null, null]);
    assert.deepEqual(state.calls, [...switched, "operation", ...back, "select:2"]);
    assert.equal(state.active, 2);
    assert.deepEqual(charts, before);
  }
});

test("a chart that stayed selected is not selected again", async () => {
  // The switched chart was the selected one.
  const own = selectingLayout({ active: 0 });
  assert.equal((await withTemporaryChartState(own.api, 0, { resolution: "15" }, async () => "ran")).restored, true);
  assert.deepEqual([own.state.calls, own.state.active], [["timeframe:0:15", "timeframe:0:240"], 0]);
  // The target was already shown, so no pane was switched.
  const shown = selectingLayout({ active: 2 });
  assert.equal((await withTemporaryChartState(shown.api, 0, { resolution: "240" }, async () => "ran")).restored, true);
  assert.deepEqual([shown.state.calls, shown.state.active], [[], 2]);
});

test("a failed operation or a failed switch still gives the selection back", async () => {
  const failing = selectingLayout({ active: 2 });
  const run = await withTemporaryChartState(failing.api, 0, { resolution: "15" }, async () => { throw new Error("evidence failed"); });
  assert.match(run.operationError.message, /^evidence failed$/);
  assert.deepEqual([run.restored, run.restoreError, failing.state.active], [true, null, 2]);

  const refused = selectingLayout({ active: 2 });
  const setResolution = refused.api.setResolution;
  refused.api.setResolution = async (resolution, index) => {
    if (resolution === "15") { refused.state.active = index; throw new Error("unsupported timeframe"); }
    return setResolution(resolution, index);
  };
  const switched = await withTemporaryChartState(refused.api, 0, { symbol: "OANDA:EURUSD", resolution: "15" }, async () => assert.fail("ran"));
  assert.match(switched.operationError.message, /^unsupported timeframe$/);
  assert.deepEqual([switched.restored, refused.state.active, refused.charts[0].symbol], [true, 2, "OANDA:USDJPY"]);
});

test("a selection that cannot be given back is a failed restoration that keeps the value", async () => {
  const stuck = selectingLayout({ active: 2, selectable: false });
  const run = await withTemporaryChartState(stuck.api, 0, { resolution: "15" }, async () => "kept");
  assert.deepEqual([run.value, run.operationError, run.restored], ["kept", null, false]);
  assert.equal(run.restoreError.message, "the chart selection was not restored: chart 2 is not selected");
  assert.equal(stuck.charts[0].resolution, "240");

  const refusing = selectingLayout({ active: 2 });
  const cause = new Error("this TradingView build cannot select a chart");
  refusing.api.setActiveChart = async () => { throw cause; };
  const refused = await withTemporaryChartState(refusing.api, 0, { resolution: "15" }, async () => "kept");
  assert.equal(refused.restoreError.message, "the chart selection was not restored: this TradingView build cannot select a chart");
  assert.equal(refused.restoreError.cause, cause);

  // Both the timeframe and the selection fail: neither failure hides the other.
  const both = selectingLayout({ active: 2, selectable: false });
  const setResolution = both.api.setResolution;
  const refusal = new Error("restore refused");
  both.api.setResolution = async (resolution, index) => {
    if (resolution === "240") throw refusal;
    return setResolution(resolution, index);
  };
  const failed = await withTemporaryChartState(both.api, 0, { resolution: "15" }, async () => "kept");
  assert.equal(failed.restored, false);
  assert.equal(failed.restoreError.message, "restore refused; the chart selection was not restored: chart 2 is not selected");
  assert.equal(failed.restoreError.cause, refusal);

  // The timeframe fails but the selection can still be given back.
  const half = selectingLayout({ active: 2 });
  const change = half.api.setResolution;
  half.api.setResolution = async (resolution, index) => {
    if (resolution === "240") throw refusal;
    return change(resolution, index);
  };
  const partly = await withTemporaryChartState(half.api, 0, { resolution: "15" }, async () => "kept");
  assert.equal(partly.restoreError, refusal);
  assert.deepEqual([partly.restored, half.state.active], [false, 2]);
});

test("a selection that was unknown before the switch is left alone", async () => {
  for (const active of [null, undefined, -1, 8]) {
    const { api, state } = selectingLayout();
    state.active = active;
    const run = await withTemporaryChartState(api, 0, { resolution: "15" }, async () => "ran");
    assert.deepEqual([run.value, run.restored, run.restoreError], ["ran", true, null], String(active));
    assert.deepEqual(state.calls, ["timeframe:0:15", "timeframe:0:240"], String(active));
  }
  for (const index of [-1, 0.5, "0"]) {
    const { api, state } = selectingLayout();
    await assert.rejects(() => withTemporaryChartState(api, index, { resolution: "15" }, async () => "ran"), /chartIndex must be a non-negative integer/);
    assert.deepEqual(state.calls, []);
  }
  assert.equal(selectedChartIndex({ activeChartIndex: 1, charts: [{ index: 0 }, { index: 1 }] }), 1);
  assert.equal(selectedChartIndex({ activeChartIndex: 2, charts: [{ index: 0 }, { index: 1 }] }), null);
  assert.equal(selectedChartIndex({ activeChartIndex: null, charts: [{ index: 0 }] }), null);
});

test("nothing is selected once the pane being switched is no longer known", async () => {
  const lost = new ChartSwitchError("target chart pane changed", false);
  const duringSwitch = selectingLayout({ active: 2 });
  duringSwitch.api.setResolution = async (_resolution, index) => { duringSwitch.state.active = index; throw lost; };
  const run = await withTemporaryChartState(duringSwitch.api, 0, { resolution: "15" }, async () => assert.fail("ran"));
  assert.deepEqual([run.operationError, run.restoreError, run.restored], [lost, lost, false]);
  assert.deepEqual(duringSwitch.state.calls, []);

  const duringRestore = selectingLayout({ active: 2 });
  const setResolution = duringRestore.api.setResolution;
  duringRestore.api.setResolution = async (resolution, index) => {
    if (resolution === "240") throw lost;
    return setResolution(resolution, index);
  };
  const restored = await withTemporaryChartState(duringRestore.api, 0, { resolution: "15" }, async () => "ran");
  assert.deepEqual([restored.value, restored.restoreError, restored.restored], ["ran", lost, false]);
  assert.deepEqual(duringRestore.state.calls, ["timeframe:0:15"]);
  assert.deepEqual([paneBindingLost(lost), paneBindingLost(new ChartSwitchError("rolled back", true)), paneBindingLost(new Error("x")), paneBindingLost(null)],
    [true, false, false, false]);
});

test("a switch inside another returns to the outer chart, and the outer one to the first selection", async () => {
  const { api, state } = selectingLayout({ active: 2 });
  const selected = [];
  const outer = await withTemporaryChartState(api, 0, { resolution: "60" }, async () => {
    selected.push(state.active);
    const inner = await withTemporaryChartState(api, 1, { resolution: "15" }, async () => { selected.push(state.active); });
    assert.equal(inner.restored, true);
    selected.push(state.active);
  });
  assert.equal(outer.restored, true);
  assert.deepEqual(selected, [0, 1, 0]);
  assert.equal(state.active, 2);
  assert.deepEqual(state.calls, ["timeframe:0:60", "timeframe:1:15", "timeframe:1:60", "select:0", "timeframe:0:240", "select:2"]);
});
