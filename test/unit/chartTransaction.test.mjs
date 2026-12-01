import test from "node:test";
import assert from "node:assert/strict";
import { assertChartState, changeChartState, withTemporaryChartState } from "../../build/chartTransaction.js";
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
