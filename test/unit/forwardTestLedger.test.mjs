import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { ForwardTestLedger } from "../../build/forwardTestLedger.js";

const base = Date.parse("2026-12-11T01:20:00Z");
const minute = 60_000;
const target = {
  test_id: "demo", layout: "Lab", chart_index: 1, study_id: "abc", pine_id: "USER;abcdefgh",
  pine_version: "1.0", symbol: "FX_IDC:GBPJPY", resolution: "1", currency: "JPY", mode_input_id: "in_0",
  plots: { close_ms: "Close", balance: "Cash", position: "Units", cooldown_minutes: "Wait" },
};
function bar(i, balance = 500000, position = 0, cooldown = null) {
  return { time: (base + i * minute) / 1000,
    values: { Close: base + (i + 1) * minute, Cash: balance, Units: position, Wait: cooldown } };
}
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "forward-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "ledger.sqlite");
  const state = {
    now: base + 1000, replay: { started: false, autoplay: false, toolbarVisible: false },
    context: { layoutName: "Lab", charts: [{ index: 1, symbol: target.symbol, resolution: "1", studies: [{ id: "abc" }] }] },
    study: { studyId: "abc", chartIndex: 1, pineId: target.pine_id, pineVersion: "1.0",
      symbol: target.symbol, resolution: "1", loading: false, barsCount: 100 },
    inputs: [{ id: "in_0", value: "Realtime" }, { id: "risk", value: 1 }],
    rows: [], reads: 0,
  };
  const tv = {
    getReplayStatus: async () => state.replay,
    getChartContext: async () => state.context,
    getPineStudyStatus: async () => ({ ...state.study, latestTime: Math.floor(state.now / minute) * 60 }),
    getIndicatorInputs: async () => [{ id: "abc", inputs: state.inputs }],
    getIndicatorValues: async ({ studyId, chartIndex, count, plotTitles }) => {
      assert.deepEqual([studyId, chartIndex, count], ["abc", 1, 500]);
      state.reads++;
      const live = bar(Math.floor((state.now - base) / minute));
      live.values.Close = null;
      live.values.Cash = state.reads;
      return [{ id: "abc", hasError: false, plots: plotTitles.map(title => ({ title })),
        bars: structuredClone([...state.rows, live]) }];
    },
  };
  const fresh = () => new ForwardTestLedger(file, () => state.now);
  const ledger = fresh();
  const start = async (args = target) => {
    const { binding_sha256 } = await ledger.start(tv, args);
    const write = { test_id: args.test_id, confirm: true, binding_sha256 };
    await ledger.start(tv, { ...args, ...write });
    return write;
  };
  return { state, tv, fresh, ledger, start, dir };
}
const key = { test_id: "demo" };

test("preview and missing status create no storage; confirmation pins visible inputs", async t => {
  const { ledger, tv, state, dir } = await fixture(t);
  await assert.rejects(ledger.status(key), /unknown_test/);
  const preview = await ledger.start(tv, target);
  assert.equal(preview.state, "preview");
  state.inputs[1].value++;
  await assert.rejects(ledger.start(tv, { ...target, binding_sha256: preview.binding_sha256, confirm: true }), /binding_mismatch/);
  assert.deepEqual(await readdir(dir), []);
});
test("ignore history and forming bar, persist closed snapshots, reopen, retry, stop and preserve history", async t => {
  const { state, ledger, start, tv, fresh } = await fixture(t);
  state.rows = [bar(-1)];
  const write = await start();
  assert.equal((await ledger.record(tv, write)).added, 0);
  state.now += 2 * minute;
  state.rows.push(bar(0, 500000, -3000), bar(1, 500500, 0, 60));
  const result = await ledger.record(tv, write);
  assert.equal(result.added, 2);
  assert.equal((await fresh().record(tv, write)).added, 0);
  assert.equal((await ledger.start(tv, { ...target, ...write })).started, base + 1000);
  const rows = (await fresh().status({ ...key, limit: 2 })).recent;
  assert.deepEqual(rows.map(r => [r.close_ms, r.balance, r.position, r.cooldown_minutes]), [
    [base + minute, 500000, -3000, null], [base + 2 * minute, 500500, 0, 60],
  ]);
  const stopped = await fresh().stop(write);
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.recorded_bars, 2);
  state.now += minute;
  assert.deepEqual(await ledger.stop(write), stopped);
  await assert.rejects(ledger.record(tv, write), /inactive/);
  await assert.rejects(ledger.start(tv, { ...target, ...write }), /id_conflict/);
});
test("parallel requests share one row; revised history cannot replace it", async t => {
  const { state, ledger, tv, start, fresh } = await fixture(t);
  const write = await start();
  state.now += minute;
  state.rows = [bar(0)];
  const results = await Promise.all([ledger.record(tv, write), fresh().record(tv, write)]);
  assert.deepEqual(results.map(x => x.added).sort(), [0, 1]);
  state.rows = [bar(0, 10), bar(1)];
  state.now += minute;
  await assert.rejects(ledger.record(tv, write), /observation_conflict/);
  assert.equal((await ledger.status(key)).recorded_bars, 1);
});
test("a gap rolls back earlier inserts and a complete reread succeeds", async t => {
  const { state, ledger, tv, start } = await fixture(t);
  const write = await start();
  state.now += 3 * minute;
  state.rows = [bar(0), bar(2)];
  await assert.rejects(ledger.record(tv, write), /gap/);
  assert.equal((await ledger.status(key)).recorded_bars, 0);
  state.rows = [bar(0), bar(1), bar(2)];
  assert.equal((await ledger.record(tv, write)).added, 3);
});
test("an interior hole in the historical overlap rejects new rows even when the last row matches", async t => {
  const { state, ledger, tv, start } = await fixture(t);
  const write = await start();
  state.now += 3 * minute;
  state.rows = [bar(0), bar(1), bar(2)];
  await ledger.record(tv, write);
  state.now += minute;
  state.rows = [bar(0), bar(2), bar(3)];
  await assert.rejects(ledger.record(tv, write), /gap/);
  assert.equal((await ledger.status(key)).recorded_bars, 3);
});
test("a read crossing the next close must not claim the earlier snapshot is current", async t => {
  const { state, ledger, tv, start } = await fixture(t);
  const write = await start();
  state.now += minute;
  state.rows = [bar(0)];
  const read = tv.getIndicatorInputs;
  let n = 0;
  tv.getIndicatorInputs = async opt => {
    if (++n === 3) state.now = base + 2 * minute;
    return read(opt);
  };
  await assert.rejects(ledger.record(tv, write), /clock_or_bar_changed/);
  assert.equal((await ledger.status(key)).recorded_bars, 0);
});
test("independent tests on different studies, balances and currencies cannot share a binding", async t => {
  const { state, ledger, tv, start } = await fixture(t);
  const a = await start();
  state.now += minute;
  state.rows = [bar(0)];
  await ledger.record(tv, a);
  state.study.pineId = "USER;top5abcd";
  state.study.pineVersion = "13.0";
  const other = { ...target, test_id: "top5", currency: "USD", pine_id: state.study.pineId, pine_version: "13.0" };
  const b = await start(other);
  await assert.rejects(start({ ...other, ...key }), /id_conflict/);
  await assert.rejects(ledger.stop({ ...b, binding_sha256: a.binding_sha256 }), /mismatch/);
  state.now += minute;
  state.rows = [bar(1, 100000, 1000)];
  assert.equal((await ledger.record(tv, b)).recent[0].balance, 100000);
  assert.equal((await ledger.status(key)).recent[0].balance, 500000);
});
for (const [reason, mutate] of [
  ["wrong_chart", s => s.context.layoutName = "another"],
  ["wrong_chart", s => s.context.charts[0].studies = []],
  ["wrong_or_loading_study", s => s.study.pineVersion = "2.0"],
  ["wrong_or_loading_study", s => s.study.loading = true],
  ["replay_or_unknown", s => s.replay.started = true],
  ["mode_or_inputs", s => s.inputs[0].value = "Validation"],
  ["incomplete_input", s => s.inputs[1].value = "x".repeat(201)],
  ["binding_mismatch", s => s.inputs[1].value = 2],
  ["unconfirmed_close", s => s.rows[0].values.Close = null],
  ["unconfirmed_close", s => s.rows[0].values.Close--],
  ["invalid_state", s => s.rows[0].values.Cash = null],
  ["bad_bar_time", s => s.rows.push(bar(0))],
  ["gap", s => s.rows = []],
]) test("refuse " + reason + " " + mutate, async t => {
  const { state, ledger, start, tv } = await fixture(t);
  const write = await start();
  state.now += minute;
  state.rows = [bar(0)];
  mutate(state);
  await assert.rejects(ledger.record(tv, write), new RegExp(reason));
  assert.equal((await ledger.status(key)).recorded_bars, 0);
});
test("a changed closed bar between reads holds the whole observation", async t => {
  const { state, ledger, start, tv } = await fixture(t);
  const write = await start();
  state.now += minute;
  state.rows = [bar(0)];
  const read = tv.getIndicatorValues;
  tv.getIndicatorValues = opt => { state.rows[0].values.Cash++; return read(opt); };
  await assert.rejects(ledger.record(tv, write), /changed_during_read/);
});
test("the final identity check catches a setting change during the second plot read", async t => {
  const { state, ledger, start, tv } = await fixture(t);
  const write = await start();
  state.now += minute;
  state.rows = [bar(0)];
  const read = tv.getIndicatorValues;
  let n = 0;
  tv.getIndicatorValues = async opt => {
    const result = await read(opt);
    if (++n === 2) state.inputs[1].value = 2;
    return result;
  };
  await assert.rejects(ledger.record(tv, write), /changed_during_read/);
  assert.equal((await ledger.status(key)).recorded_bars, 0);
});
test("a new session must show the last persisted observation before appending", async t => {
  const { state, ledger, start, tv, fresh } = await fixture(t);
  const write = await start();
  state.now += minute;
  state.rows = [bar(0)];
  await ledger.record(tv, write);
  state.now += minute;
  state.rows = [bar(1)];
  await assert.rejects(fresh().record(tv, write), /missing_overlap/);
  assert.equal((await ledger.status(key)).recorded_bars, 1);
});
test("stop while reading wins over in-flight record", async t => {
  const { state, ledger, start, tv, fresh } = await fixture(t);
  const write = await start();
  state.now += minute;
  state.rows = [bar(0)];
  const read = tv.getIndicatorValues;
  tv.getIndicatorValues = async opt => { await fresh().stop(write); return read(opt); };
  await assert.rejects(ledger.record(tv, write), /inactive/);
  assert.equal((await ledger.status(key)).recorded_bars, 0);
});
test("MCP lifecycle, mandatory confirmations, no file paths or supplied balances, no chart reads on status or stop", async t => {
  const { state, ledger, tv } = await fixture(t);
  let locked = false;
  const read = tv.getChartContext;
  tv.getChartContext = () => { assert.ok(locked); return read(); };
  const server = createServer({ tv, forwardTests: ledger, chartOperationLock: {
    acquire: async () => { assert.ok(!locked); locked = true; return async () => { locked = false; }; },
  } });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "forward-test", version: "1" });
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(() => client.close());
  const call = (name, args) => client.callTool({ name, arguments: args });
  const ok = async (name, args) => {
    const r = await call(name, args);
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const preview = await ok("start_forward_test", target);
  const write = { ...key, binding_sha256: preview.binding_sha256, confirm: true };
  await ok("start_forward_test", { ...target, ...write });
  for (const extra of [{ confirm: false }, { path: "/tmp/test" }, { balance: 100 }]) {
    assert.equal((await call("record_forward_test", { ...write, ...extra })).isError, true);
  }
  state.now += minute;
  state.rows = [bar(0)];
  assert.equal((await ok("record_forward_test", write)).added, 1);
  const reads = state.reads;
  assert.equal((await ok("get_forward_test_status", key)).recorded_bars, 1);
  assert.equal((await ok("stop_forward_test", write)).state, "stopped");
  assert.equal(state.reads, reads);
  assert.equal(locked, false);
});
