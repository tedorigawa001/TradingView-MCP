import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { TradingView } from "../../build/tradingview.js";
import { runInNewContext } from "node:vm";
import { getStrategyDiagnostics, diagnosticTitles } from "../../build/strategyDiagnostics.js";

const minute = 60000;
test("raw duplicate MCP titles are rejected before display suffixes hide the ambiguity", async () => {
  const chart = {
    getAllStudies: () => [{ id: "top5" }],
    chartModel: () => ({ dataSources: () => [{
      id: () => "top5", data: () => ({ _items: [] }),
      metaInfo: () => ({ plots: [{ id: "a" }, { id: "b" }],
        styles: { a: { title: "MCP1.balance" }, b: { title: "MCP1.balance" } } }),
    }] }),
  };
  const tv = new TradingView({ evaluate: async source => runInNewContext(source, {
    window: { TradingViewApi: { chart: () => chart } },
  }) });
  const options = { studyId: "top5", chartIndex: 0, plotTitles: ["MCP1.balance"] };
  assert.equal((await tv.getIndicatorValues(options))[0].plots.length, 1);
  await assert.rejects(tv.getIndicatorValues({ ...options, requireUniqueTitles: true }), /ambiguous/);
});
test("the Pine integration example publishes exactly the reader's MCP1 titles", () => {
  const md = readFileSync(new URL("../../docs/STRATEGY_DIAGNOSTICS.md", import.meta.url), "utf8");
  const plots = [...md.matchAll(/^plot\(.*?"(MCP1\.\w+)"/gm)].map(m => m[1]);
  assert.equal(plots.length, 20);
  assert.deepEqual(plots, diagnosticTitles);
});
function fixture(resolution = "1", mode = "Realtime") {
  const span = resolution === "1W" ? 7 * 86400000 : resolution === "1D" ? 86400000 : minute;
  const close = Math.floor(Date.now() / span) * span;
  const args = { layout: "Lab", chart_index: 0, study_id: "top5", pine_id: "USER;testabcd",
    pine_version: "13.0", symbol: "FX_IDC:AUDUSD", currency: "USD", resolution, mode_input_id: "in_4", mode };
  const row = {
    close_ms: close, end_ms: close, mode: mode === "Realtime" ? 1 : 0, balance: 100000, position: 0,
    cooldown_minutes: 0, continuity_id: 100, entry_ms: null, entry_price: null, initial_r: null,
    stop_loss: null, take_profit: null, pending_units: 0, pending_due_ms: null, cooldown_until_ms: 0,
    entry_allowed: 1, reason: 0, calendar_valid: 1, calendar_until_ms: close + span * 2, ledger_consistent: 1,
  };
  const state = { now: close + 1000, reads: 0, id: 0, replay: false, latest: close, version: args.pine_version,
    input: mode, titles: [...diagnosticTitles], end: close + span, liveClose: null, open: close - span };
  const tv = {
    getReplayStatus: async () => ({ started: state.replay, autoplay: false, toolbarVisible: false }),
    getChartContext: async () => ({ layoutName: "Lab", charts: [{ index: 0, symbol: args.symbol, resolution,
      studies: [{ id: "other" }, { id: "top5" }] }] }),
    getIndicatorInputs: async () => [{ id: "top5", inputs: [{ id: "in_4", value: state.input }] }],
    getPineStudyStatus: async () => {
      state.id++;
      return { studyId: "top5", chartIndex: 0, symbol: args.symbol, resolution, pineId: args.pine_id,
        pineVersion: state.version, loading: false, latestTime: state.latest / 1000, barsCount: 50 };
    },
    getIndicatorValues: async opt => {
      state.reads++;
      assert.deepEqual(opt, { studyId: "top5", chartIndex: 0, count: 2, plotTitles: diagnosticTitles, requireUniqueTitles: true });
      const values = Object.fromEntries(Object.entries(row).map(([k,v]) => ["MCP1." + k, v]));
      return [{ id: "top5", hasError: false, plots: state.titles.map(title => ({ title })), bars: [
        { time: state.open / 1000, values },
        { time: state.latest / 1000, values: { "MCP1.close_ms": state.liveClose, "MCP1.end_ms": state.end,
          "MCP1.balance": state.reads * 123 } },
      ] }];
    },
  };
  return { tv, state, args, row, close, read: () => getStrategyDiagnostics(tv, args, () => state.now) };
}
test("only the closed bar contributes; returned input hash can be required", async () => {
  const { read, state, args, close } = fixture();
  const observed = await read();
  assert.equal(observed.status, "observed");
  assert.equal(observed.execution_authorized, false);
  assert.equal(observed.reported_entry_allowed, true);
  assert.equal(observed.reason, "eligible");
  assert.equal(observed.balance, 100000);
  assert.equal(observed.position, 0);
  assert.equal(observed.close_ms, close);
  assert.equal(state.reads, 2);
  assert.equal(state.id, 3);
  args.expected_inputs_sha256 = observed.inputs_sha256;
  assert.deepEqual(await read(), observed);
  args.expected_inputs_sha256 = "0".repeat(64);
  await assert.rejects(read(), /inputs_changed/);
});
for (const resolution of ["1W", "1D"]) test(resolution + " uses Pine boundaries across DST and holds non-adjacent bars", async () => {
  const { read, row, state } = fixture(resolution, "Validation");
  state.open -= 3600000;
  state.end -= 3600000;
  const x = await read();
  assert.equal(x.status, "observed");
  assert.equal(x.mode, "Validation");
  assert.equal(x.execution_authorized, false);
  row.close_ms -= 3600000;
  row.end_ms = row.close_ms;
  assert.deepEqual((await read()).holds, ["non_adjacent_bars"]);
});
test("a confirmed rejection includes its reason and wait deadline", async () => {
  const { read, row, close } = fixture();
  Object.assign(row, { entry_allowed: 0, reason: 3, cooldown_minutes: 60, cooldown_until_ms: close + 60 * minute });
  const result = await read();
  assert.equal(result.reason, "cooldown");
  assert.equal(result.reported_entry_allowed, false);
  assert.equal(result.cooldown_minutes, 60);
  assert.equal(result.status, "observed");
});
for (const [name, updates] of [
  ["missing_state", { balance: null }], ["missing_state", { position: null }], ["missing_state", { pending_units: null }],
  ["missing_decision", { reason: null }], ["missing_decision", { entry_allowed: null }],
  ["ledger_unknown", { ledger_consistent: null }], ["ledger_mismatch", { ledger_consistent: 0 }],
  ["calendar_unverified", { calendar_valid: null }], ["calendar_unverified", { calendar_until_ms: null }],
  ["decision_conflict", { entry_allowed: 0 }], ["state_conflict", { reason: 1, entry_allowed: 0 }],
  ["state_conflict", { reason: 5, entry_allowed: 0 }],
]) test("hold " + name + " " + JSON.stringify(updates), async () => {
  const { row, read } = fixture();
  Object.assign(row, updates);
  const result = await read();
  assert.equal(result.status, "held");
  assert.ok(result.holds.includes(name));
  assert.equal(result.execution_authorized, false);
  if ("balance" in updates) assert.equal(result.balance, null);
  if ("entry_allowed" in updates && updates.entry_allowed === null) assert.equal(result.reported_entry_allowed, null);
});
test("expiry reached during the final read overrides the reported permission", async () => {
  const { row, state, tv, read } = fixture();
  row.calendar_until_ms = state.now + 100;
  const original = tv.getIndicatorInputs;
  tv.getIndicatorInputs = async () => {
    if (state.id === 3) state.now = row.calendar_until_ms;
    return original();
  };
  const result = await read();
  assert.equal(result.reported_entry_allowed, true);
  assert.deepEqual(result.holds, ["calendar_expired"]);
});
for (const [name, change] of [
  ["mode_mismatch", ({ row }) => row.mode = 0],
  ["mode_or_inputs", ({ state }) => state.input = "Validation"],
  ["wrong_or_loading_study", ({ state }) => state.version = "14.0"],
  ["missing_schema", ({ state }) => state.titles.pop()],
  ["bar_boundary", ({ state }) => state.liveClose = state.end],
  ["bar_boundary", ({ row }) => row.end_ms--],
  ["bar_boundary", ({ state }) => state.end = state.now],
  ["bar_length", ({ state }) => state.end++],
  ["replay_or_unknown", ({ state }) => state.replay = true],
  ["unknown_reason", ({ row }) => row.reason = 99],
  ["invalid_flag", ({ row }) => row.entry_allowed = -1],
  ["invalid_value", ({ row }) => delete row.position],
  ["invalid_value", ({ row }) => row.balance = Infinity],
  ["invalid_position", ({ row }) => row.position = 3000],
  ["invalid_position", ({ row }) => { row.position = 3000; row.balance = null; }],
]) test("reject " + name + " " + change, async () => {
  const f = fixture();
  change(f);
  await assert.rejects(f.read(), new RegExp(name));
});
test("a changing closed state and crossing the current close reject the entire sample", async () => {
  for (const changeTime of [false, true]) {
    const { tv, read, state, row } = fixture();
    const readPlots = tv.getIndicatorValues;
    tv.getIndicatorValues = async opt => {
      const r = await readPlots(opt);
      if (changeTime) state.now = state.end;
      else row.balance++;
      return r;
    };
    await assert.rejects(read(), changeTime ? /clock_or_bar_changed/ : /changed_during_read/);
  }
});
test("MCP diagnostics hold the shared lock, reject supplied decisions and never access the ledger", async t => {
  const { args, tv, state } = fixture("1D");
  let locked = false;
  const plots = tv.getIndicatorValues;
  tv.getIndicatorValues = opt => { assert.equal(locked, true); return plots(opt); };
  const server = createServer({ tv, forwardTests: new Proxy({}, { get() { throw Error("ledger touched"); } }),
    chartOperationLock: { acquire: async () => { locked = true; return async () => { locked = false; }; } } });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "diagnostics-test", version: "1" });
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(() => client.close());
  const call = input => client.callTool({ name: "get_strategy_diagnostics", arguments: input });
  assert.equal((await call({ ...args, entry_allowed: true })).isError, true);
  assert.equal(state.reads, 0);
  const result = await call(args);
  assert.ok(!result.isError, result.content[0].text);
  assert.equal(JSON.parse(result.content[0].text).status, "observed");
  assert.equal(locked, false);
});

for (const resolution of ["1D","1W"]) test(resolution + " recognizes only a provider-confirmed weekend closure across DST", async () => {
  const f = fixture(resolution);
  const close = Date.parse("2026-03-06T22:00:00Z"), reopen = Date.parse("2026-03-08T21:00:00Z");
  Object.assign(f.state, { open: close - (resolution === "1W" ? 5 : 1)*86400000, latest: reopen,
    now: reopen+1000, end: reopen+86400000 });
  Object.assign(f.row, {close_ms: close, end_ms: close, calendar_until_ms: reopen+86400000});
  const meta = {source:"tradingview_symbol_info", chartIndex:0, symbol:f.args.symbol, fullName:f.args.symbol,
    resolution, timezone:"America/New_York", session:"1700-1700:23456", sessionHolidays:null,
    corrections:null, subsessionId:null, subsessions:[]};
  f.tv.getTradingSessionMetadata = async () => meta;
  assert.equal((await f.read()).status, "observed");
  meta.session = "24x7";
  assert.deepEqual((await f.read()).holds, ["non_adjacent_bars"]);
});
test("diagnostics require the independently reported latest bar time", async () => {
  const f = fixture();
  const status = f.tv.getPineStudyStatus;
  f.tv.getPineStudyStatus = async () => ({...await status(), latestTime:f.state.latest/1000 + 60});
  await assert.rejects(f.read(), /diagnostics_bar_boundary/);
});

test("continuous futures symbols are accepted by the shared target validator", async () => {
  const f = fixture();
  f.args.symbol = "CME:6B1!";
  assert.equal((await f.read()).target.symbol, f.args.symbol);
});
