import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, chmod, stat, writeFile, link, symlink, copyFile } from "node:fs/promises";
import { renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { execFileSync, spawnSync } from "node:child_process";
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
  return { state, tv, fresh, ledger, start, dir, file };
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
  assert.equal((await ok("audit_forward_continuity", key)).reason, "observation_only");
  assert.equal((await call("recover_forward_test", write)).isError, true);
  assert.equal((await call("recover_forward_test", { ...write, confirm: false })).isError, true);
  const reads = state.reads;
  assert.equal((await ok("get_forward_test_status", key)).recorded_bars, 1);
  assert.equal((await ok("stop_forward_test", write)).state, "stopped");
  assert.equal(state.reads, reads);
  assert.equal(locked, false);
});

const recovery = { ...target, recovery_plots: {
  continuity_id: "Origin", entry_ms: "Opened", entry_price: "Entry", initial_r: "Risk",
  stop_loss: "Stop", take_profit: "Limit", pending_units: "Pending", pending_due_ms: "Due",
  cooldown_until_ms: "Until",
} };
function snap(i, fields = {}) {
  const row = bar(i, 500000, 0, 0);
  Object.assign(row.values, { Origin: 100, Opened: null, Entry: null, Risk: null, Stop: null,
    Limit: null, Pending: 0, Due: null, Until: 0 }, fields);
  return row;
}
const long = { Units: 3000, Opened: base + minute, Entry: 192, Risk: 0.2, Stop: 191.8, Limit: 192.3 };
async function seeded(t, first = snap(0)) {
  const f = await fixture(t);
  const write = await f.start(recovery);
  f.state.now += minute;
  f.state.rows = [first];
  assert.equal((await f.ledger.record(f.tv, write)).restored, null);
  return { ...f, write };
}
test("restart with pending order, position, trailed stop and wait, without sending orders", async t => {
  const { state, fresh, tv, write } = await seeded(t, snap(0, { Pending: 3000, Due: base + minute }));
  const pending = await fresh().record(tv, write, true);
  assert.equal(pending.restored.pending_units, 3000);
  assert.equal(pending.restored.pending_due_ms, base + minute);
  assert.equal(pending.added, 0);
  state.now += 2 * minute;
  state.rows.push(snap(1, long), snap(2, { ...long, Stop: 192.1 }));
  const before = await fresh().audit(key);
  assert.equal(before.unobserved_intervals, 2);
  assert.equal(before.reason, "unobserved_intervals");
  assert.equal(before.chart_verified, false);
  const result = await fresh().record(tv, write);
  assert.equal(result.added, 2);
  assert.deepEqual(result.restored, {
    verified_from_ms: base + minute, close_ms: base + 3 * minute, balance: 500000, position: 3000,
    cooldown_minutes: 0, continuity_id: 100, entry_ms: base + minute, entry_price: 192, initial_r: 0.2,
    stop_loss: 192.1, take_profit: 192.3, pending_units: 0, pending_due_ms: null, cooldown_until_ms: 0,
  });
  state.now += minute;
  state.rows.push(snap(3, { Cash: 500900, Wait: 60, Until: base + 64 * minute }));
  const closed = await fresh().record(tv, write, true);
  assert.equal(closed.restored.position, 0);
  assert.equal(closed.restored.balance, 500900);
  assert.equal(closed.restored.cooldown_until_ms, base + 64 * minute);
  assert.equal((await fresh().audit(key)).reason, "chart_check_required");
  assert.equal((await fresh().record(tv, write, true)).added, 0);
});
test("a short position retains its initial risk after crossing breakeven", async t => {
  const short = { ...long, Units: -3000, Stop: 192.2, Limit: 191.7 };
  const { state, fresh, tv, write } = await seeded(t, snap(0, short));
  state.rows.push(snap(1, { ...short, Stop: 191.9 }));
  state.now += minute;
  const result = await fresh().record(tv, write, true);
  assert.equal(result.restored.initial_r, 0.2);
  assert.equal(result.restored.stop_loss, 191.9);
});
test("no recovery without a prior checkpoint or after stopping", async t => {
  const { state, fresh, tv, start } = await fixture(t);
  const write = await start(recovery);
  const reads = state.reads;
  await assert.rejects(fresh().record(tv, write, true), /no_checkpoint/);
  assert.equal((await fresh().audit(key)).reason, "no_checkpoint");
  await fresh().stop(write);
  state.now += 10 * minute;
  await assert.rejects(fresh().record(tv, write, true), /inactive/);
  assert.equal((await fresh().audit(key)).unobserved_intervals, 0);
  assert.equal(state.reads, reads);
});
for (const [reason, fields] of [
  ["continuity_reset", { Origin: 101 }],
  ["invalid_checkpoint", { Origin: null }],
  ["invalid_position", { ...long, Risk: null }],
  ["invalid_position", { ...long, Stop: 192.5 }],
  ["entry_changed", { ...long, Risk: 0.3 }],
  ["entry_changed", { ...long, Units: -3000, Stop: 192.2, Limit: 191.7 }],
  ["entry_backdated", { ...long, Opened: base - minute }],
  ["invalid_cooldown", { Wait: null }],
  ["invalid_cooldown", { Wait: 15, Until: base + 2 * minute }],
  ["invalid_pending", { Pending: 3000, Due: base }],
  ["flat_with_position_data", { Entry: 192 }],
]) test("hold recovery on " + reason + " " + JSON.stringify(fields), async t => {
  const { state, fresh, tv, write } = await seeded(t, snap(0, long));
  state.now += minute;
  state.rows.push(snap(1, fields));
  await assert.rejects(fresh().record(tv, write, true), new RegExp(reason));
  assert.equal((await fresh().status(key)).recorded_bars, 1);
});
test("unchanged balance and units cannot hide a revised stop on the overlap", async t => {
  const { state, fresh, tv, write } = await seeded(t, snap(0, long));
  state.rows[0].values.Stop = 191.9;
  await assert.rejects(fresh().record(tv, write, true), /checkpoint_conflict/);
});
test("saved gap outside the current chart window blocks automatic append before chart reads", async t => {
  const { state, ledger, fresh, tv, write, file } = await seeded(t);
  state.now += 2 * minute;
  state.rows.push(snap(1), snap(2));
  await ledger.record(tv, write);
  const db = new DatabaseSync(file);
  try {
    db.prepare("DELETE FROM checkpoints WHERE close_ms=?").run(base + 2 * minute);
    db.prepare("DELETE FROM observations WHERE close_ms=?").run(base + 2 * minute);
  } finally { db.close(); }
  state.rows = [snap(2)];
  const reads = state.reads;
  assert.equal((await fresh().audit(key)).first_gap_ms, base + 2 * minute);
  await assert.rejects(fresh().record(tv, write), /stored_gap/);
  assert.equal(state.reads, reads);
});
test("equal counts cannot hide a misplaced checkpoint outside the chart overlap", async t => {
  const { state, fresh, tv, write, file } = await seeded(t);
  state.now += minute;
  state.rows.push(snap(1));
  await fresh().record(tv, write);
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA foreign_keys=OFF");
    db.prepare("UPDATE checkpoints SET close_ms=? WHERE close_ms=?").run(base, base + minute);
  } finally { db.close(); }
  state.rows = [snap(1)];
  await assert.rejects(fresh().audit(key), /checkpoint_missing/);
  await assert.rejects(fresh().record(tv, write, true), /checkpoint_missing/);
});
test("checkpoint signature covers both saved observations and recovery fields", async t => {
  const { fresh, tv, write, file } = await seeded(t);
  const db = new DatabaseSync(file);
  try { db.exec("UPDATE checkpoints SET payload='{}'"); } finally { db.close(); }
  await assert.rejects(fresh().audit(key), /checkpoint_conflict/);
  await assert.rejects(fresh().record(tv, write, true), /checkpoint_conflict/);
});
test("two fresh Node processes recover a checkpoint from disk and append the next close only once", async t => {
  const { file, tv, write, state, ledger } = await seeded(t, snap(0, long));
  state.now += minute;
  state.rows.push(snap(1, { ...long, Stop: 192.1 }));
  const responses = {};
  for (const method of Object.keys(tv)) {
    responses[method] = await tv[method]({ studyId: "abc", chartIndex: 1, count: 500,
      plotTitles: [...Object.values(target.plots), ...Object.values(recovery.recovery_plots)] });
  }
  const source = `
    import {readFileSync} from "node:fs";
    import {ForwardTestLedger} from ${JSON.stringify(new URL("../../build/forwardTestLedger.js", import.meta.url).href)};
    const {file, now, write, responses} = JSON.parse(readFileSync(0, "utf8"));
    const tv = Object.fromEntries(Object.entries(responses).map(([k,v]) => [k, async () => v]));
    const store = new ForwardTestLedger(file, () => now);
    const result = await store.record(tv, write, true);
    process.stdout.write(JSON.stringify(result));`;
  const run = () => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", source], {
    input: JSON.stringify({ file, now: state.now, write, responses }), encoding: "utf8", timeout: 10000,
  }));
  const a = run(), b = run();
  assert.deepEqual([a.added, b.added], [1, 0]);
  assert.equal(a.restored.position, 3000);
  assert.equal(b.restored.stop_loss, 192.1);
  assert.equal((await ledger.status(key)).recorded_bars, 2);
});

test("ledger must be a regular file even when ownership and link count are valid", async t => {
  const { ledger, file } = await fixture(t);
  // A symlink has link count one on all supported platforms.
  await writeFile(file + ".target", "");
  const { symlink } = await import("node:fs/promises");
  try { await symlink(file + ".target", file); }
  catch (err) { if (err.code === "EPERM") { t.skip("symlink privilege unavailable"); return; } throw err; }
  await assert.rejects(ledger.status(key), /forward_invalid_store/);
});

test("new ledgers are private; writable-by-others files are refused", {skip:process.platform === "win32"}, async t => {
  const { ledger, start, file } = await fixture(t);
  await start();
  assert.equal((await stat(file)).mode & 0o077, 0);
  await chmod(file, 0o666);
  await assert.rejects(ledger.status(key), /forward_invalid_store/);
});

for (const phase of ["start", "record"]) test("stale chart rejected at " + phase, async t => {
  const { ledger, state, tv, start } = await fixture(t);
  const write = phase === "record" ? await start() : null;
  const stale = bar(0);
  state.now = base + (phase === "record" ? 2 : 1)*minute;
  tv.getPineStudyStatus = async () => ({ ...state.study, latestTime:stale.time });
  tv.getIndicatorValues = async ({plotTitles}) => [{ id:"abc", hasError:false, plots:plotTitles.map(title => ({title})), bars:[stale] }];
  await assert.rejects(write ? ledger.record(tv, write) : ledger.start(tv,target), /forward_stale_chart/);
  if (write) assert.equal((await ledger.status(key)).recorded_bars, 0);
});

test("read-only status recovers a real interrupted SQLite transaction exactly once", async t => {
  const { ledger, start, file } = await fixture(t);
  await start();
  const before = await ledger.status(key);
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA cache_size=2; BEGIN IMMEDIATE; UPDATE runs SET stopped=1; CREATE TABLE spill(payload);");
    const insert = db.prepare("INSERT INTO spill VALUES (zeroblob(8192))");
    for(let n=0;n<80;n++) insert.run();
    process.kill(process.pid, "SIGKILL");
  `, file]);
  assert.ok(child.signal === "SIGKILL" || (process.platform === "win32" && child.status !== 0), child.stderr.toString());
  const ro = new DatabaseSync(file, {readOnly:true});
  try { assert.throws(() => ro.prepare("SELECT * FROM runs").all(), e => e.errcode === 776); }
  finally { ro.close(); }
  const prepare = DatabaseSync.prototype.prepare;
  let verifiedReadOnly = false;
  const probe = t.mock.method(DatabaseSync.prototype, "prepare", function(sql) {
    // The fallback has reopened the file writable so SQLite could roll back.
    // Verify the application callback cannot write on that same handle.
    if (!verifiedReadOnly) {
      assert.throws(() => prepare.call(this, "CREATE TABLE forbidden(x)").run(), e => e.errcode === 8);
      verifiedReadOnly = true;
    }
    return prepare.call(this, sql);
  });
  assert.deepEqual(await ledger.status(key), before);
  assert.ok(verifiedReadOnly);
  probe.mock.restore();
  const clean = new DatabaseSync(file, {readOnly:true});
  try { assert.equal(clean.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='spill'").get().n, 0); }
  finally { clean.close(); }
});

test("MCP returns distinct safe causes without exposing upstream details", async t => {
  const { TradingViewNotAvailableError } = await import("../../build/cdp.js");
  let failure;
  const fake = {status: async () => { throw failure; }};
  const server = createServer({forwardTests:fake});
  const [a,b] = InMemoryTransport.createLinkedPair();
  const client = new Client({name:"diagnostic-errors",version:"1"});
  await Promise.all([server.connect(b),client.connect(a)]);
  t.after(() => client.close());
  for (const [error, code] of [
    [new TradingViewNotAvailableError("private detail"), "forward_tradingview_unavailable"],
    [Object.assign(new Error("private detail"), {errcode:26}), "forward_store_corrupt"],
    [Object.assign(new Error("private detail"), {errcode:5}), "forward_store_busy"],
    [Object.assign(new Error("private detail"), {errcode:6}), "forward_store_busy"],
    [new Error("timed out acquiring chart operation lock at private detail"), "forward_chart_lock_unavailable"],
    [new Error("Page evaluation failed: ambiguous requested plot title private detail"), "forward_ambiguous_plots"],
  ]) {
    failure = error;
    const result = await client.callTool({name:"get_forward_test_status",arguments:key});
    assert.equal(result.isError,true);
    assert.ok(result.content[0].text.includes(code));
    assert.ok(!result.content[0].text.includes("private detail"));
  }
});

test("ledger refuses an additional hard link to an otherwise trusted file", async t => {
  const { ledger, start, file } = await fixture(t);
  await start();
  await link(file, file + ".alias");
  await assert.rejects(ledger.status(key), /forward_invalid_store/);
});

test("ledger checks the immediate parent even when the database is valid", async t => {
  const { start, dir } = await fixture(t);
  await start();
  const alias = join(dir, "parent-alias");
  await symlink(dir, alias, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(new ForwardTestLedger(join(alias,"ledger.sqlite")).status(key), /forward_invalid_store/);
});

test("ledger rejects a group-writable parent of a private regular file", {skip:process.platform === "win32"}, async t => {
  const { ledger, start, dir } = await fixture(t);
  await start();
  await chmod(dir, 0o770);
  await assert.rejects(ledger.status(key), /forward_invalid_store/);
});

test("recovery refuses a different regular database at the same path", async t => {
  const { ledger, start, file } = await fixture(t);
  await start();
  await copyFile(file, file + ".replacement");
  const originalExec = DatabaseSync.prototype.exec, originalClose = DatabaseSync.prototype.close;
  let interrupted, replaced = false;
  t.mock.method(DatabaseSync.prototype, "exec", function(sql) {
    if (!interrupted && sql.includes("SELECT count(*) FROM sqlite_schema")) {
      interrupted = this;
      throw Object.assign(new Error("rollback required"), {errcode:776});
    }
    return originalExec.call(this, sql);
  });
  t.mock.method(DatabaseSync.prototype, "close", function() {
    originalClose.call(this);
    if (this === interrupted && !replaced) {
      renameSync(file + ".replacement", file);
      replaced = true;
    }
  });
  await assert.rejects(ledger.status(key), /forward_invalid_store/);
  assert.ok(replaced);
});
