import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { TradingView } from "../../build/tradingview.js";
import { reconcileStrategyLedgers as compare } from "../../build/strategyReconciliation.js";

const t = i => 1700000000000 + i * 60000;
const leg = (open, close, qty, profit, fee, price = 101) => ({
  e: { tm: t(open), p: 100, c: "Long", tp: "le" },
  x: { tm: t(close ?? 10), p: price, c: close === null ? "" : "Exit", tp: "lx" },
  q: qty, tp: profit, cm: fee,
});

// Exercise the real report normalizer and its Web Crypto ledger digest offline.
async function fixture(trades = [leg(0,1,2000,-100,10,99),leg(2,3,1000,150,5)], splits = []) {
  const report = { currency: "JPY", settings: { dateRange: { backtest: { from: t(0), to: Math.max(t(10), ...trades.map(r => r.x.tm)) } } },
    performance: { all: { totalTrades: trades.filter(r => r.x.c).length } }, trades };
  const source = { id: () => "study", metaInfo: () => ({ description: "Test" }), reportData: () => report };
  const chart = {
    symbol: () => "OANDA:GBPJPY", resolution: () => "1", getAllStudies: () => [{ id: "study", name: "Test" }],
    getStudyById: () => ({
      getInputsInfo: () => [{ id: "capital", name: "Initial Capital" }],
      getInputValues: () => [{ id: "pineId", value: "USER;12345678" }, { id: "pineVersion", value: "1.0" },
        { id: "capital", value: 500000 }, { id: "length", value: 12 }],
    }),
    _chartWidget: { _lineToolsSynchronizer: { _chartModel: { activeStrategySource: () => ({ value: () => source }) } } },
  };
  const api = { activeChart: () => chart, activeChartIndex: () => 0 };
  const tv = new TradingView({ evaluate: expr => runInNewContext(expr, {
    crypto: webcrypto, TextEncoder, window: { TradingViewApi: api },
  }) });
  const tester = structuredClone(await tv.getStrategyTradeLedger({ chartIndex: 0, expectedStudyId: "study", limit: 500 }));
  tester.splitEntries = splits;
  const other = () => ({ ...structuredClone(tester), initialCapital: 500000 });
  return { moneyDecimals: 2, tester, internal: other(), python: other() };
}

test("tester digest, capital from Properties, initial drawdown and commission counted once", async () => {
  const data = await fixture();
  data.python.inputs.reverse();
  const r = compare(data);
  assert.equal(r.status, "matched", JSON.stringify(r));
  assert.equal(r.matchedEvents, 4);
  assert.deepEqual(r.summaries.internal, { entries: 2, closedRows: 2, openQuantity: 0, commission: 15,
    netProfit: 50, balance: 500050, maxDrawdown: 100, maxDrawdownPercent: 0.02, checkpointCount: 0 });
  assert.equal(r.execution_authorized, false);
  assert.equal(r.cause_confirmed, false);
});

test("two rows at one price match a single fill, decimal fees are exact", async () => {
  const data = await fixture([leg(0,1,1000,10,0.1), leg(0,1,1000,5,0.2)], [{ entryTime:t(0), originalQuantity:2000 }]);
  const p = data.python;
  p.splitEntries = [];
  p.totalTrades = p.availableTrades = 1;
  p.trades.pop();
  Object.assign(p.trades[0], { quantity:2000, profit:15, commission:0.3 });
  assert.equal(compare(data).status, "matched");
  p.trades[0].commission = 0.31;
  assert.deepEqual(compare(data).firstDifference.fields, ["commission"]);
});

test("same-bar exits at different prices retain price-level evidence without inventing an intrabar DD", async () => {
  const data = await fixture([leg(0,0,1000,-100,0,99),leg(0,0,1000,100,0)], [{ entryTime:t(0), originalQuantity:2000 }]);
  data.python.trades.reverse().forEach((r,i) => r.reportIndex = i);
  const r = compare(data);
  assert.equal(r.status, "matched");
  assert.equal(r.summaries.tester.maxDrawdown, 0);
  data.python.trades[0].exit.price++;
  assert.deepEqual(compare(data).firstDifference.fields, ["prices"]);
});

test("open marks do not realize PnL or charge commissions on the remaining position", async () => {
  const data = await fixture([leg(0,1,1000,100,5),leg(0,null,2000,200,25)], [{ entryTime:t(0), originalQuantity:3000 }]);
  data.internal.trades[1].profit = null;
  const r = compare(data);
  assert.equal(r.status, "matched");
  assert.equal(r.summaries.tester.balance, 500100);
  assert.equal(r.summaries.tester.openQuantity, 2000);
  assert.equal(r.summaries.tester.commission, 5);
});

test("first unmatched exit precedes a later fee difference and does not imply causation", async () => {
  const data = await fixture();
  data.python.trades[0].exit = { time:t(2), price:99 };
  data.internal.trades[1].commission++;
  const r = compare(data);
  assert.equal(r.firstDifference.time, t(1));
  assert.equal(r.firstDifference.observations.python, null);
  assert.deepEqual(r.firstDifference.fields, ["unmatched"]);
  assert.equal(r.cause_confirmed, false);
});
test("first net difference affects balance and drawdown even when final balances agree", async () => {
  const data = await fixture();
  data.internal.trades[0].profit -= 3;
  data.internal.trades[1].profit += 3;
  assert.deepEqual(compare(data).firstDifference.fields, ["netProfit","balance","maxDrawdown"]);
});
test("tester published net profit cannot contradict matching executions", async () => {
  const data = await fixture();
  data.tester.summary.netProfit = 116.11;
  const r = compare(data);
  assert.equal(r.status, "different");
  assert.deepEqual(r.firstDifference.fields, ["netProfit"]);
  assert.equal(r.firstDifference.kind, "tester_summary");
  assert.equal(r.cause_confirmed, false);
  data.python.trades[0].commission++;
  assert.equal(compare(data).firstDifference.kind, "exit");
});
test("sub-minor-unit fees cannot silently disappear", async () => {
  const data = await fixture();
  data.internal.trades[0].commission += 1e-9;
  assert.equal(compare(data).reason, "amount_precision");
});
test("an extra round trip on the exit bar does not create an earlier balance mismatch", async () => {
  const data = await fixture([leg(0,1,1000,10,1),leg(1,1,1000,-20,1)]);
  data.internal.trades.pop();
  data.internal.totalTrades = data.internal.availableTrades = 1;
  const r = compare(data);
  assert.equal(r.firstDifference.kind, "entry");
  assert.equal(r.firstDifference.entryTime, t(1));
  assert.equal(r.matchedEvents, 2);
});
test("independently reported balances and maximum DD require checkpoint coverage in every ledger", async () => {
  const data = await fixture();
  assert.equal(compare(data).reportedStatesComplete, false);
  for (const l of [data.tester,data.python,data.internal]) l.checkpoints = [
    {time:t(1),balance:499900,maxDrawdown:100}, {time:t(3),balance:500050,maxDrawdown:100}];
  const result = compare(data);
  assert.equal(result.reportedStatesComplete, true);
  assert.equal(result.status, "matched");
  data.internal.checkpoints[1].time = t(4);
  assert.equal(compare(data).reason, "unmatched_checkpoint");
});
test("incorrect reported checkpoints or cumulative profit fail even if all three repeat the same error", async () => {
  const data = await fixture();
  for (const l of [data.tester,data.internal,data.python]) l.checkpoints = [{time:t(1),balance:499901,maxDrawdown:99}];
  assert.deepEqual(compare(data).firstDifference.observations.internal.stateErrors, ["balance","maxDrawdown"]);
  data.internal.trades[0].cumulativeProfit = -101;
  assert.ok(compare(data).firstDifference.observations.internal.stateErrors.includes("cumulativeProfit"));
});

for (const [name, edit] of Object.entries({
  "changed tester contents": d => d.tester.trades[0].profit++,
  "last page only": d => d.tester.offset = 2,
  "missing row": d => d.internal.trades.pop(),
  "duplicate row index": d => d.python.trades[1].reportIndex = 0,
  "missing fee": d => d.internal.trades[0].commission = null,
  "fraction below precision": d => d.python.trades[0].profit = 1.001,
  "incorrect date": d => d.python.dateRange.to = new Date(t(9)).toISOString(),
  "changed version": d => d.internal.pineVersion = "2.0",
  "changed settings": d => d.internal.inputs[1].value++,
  "wrong capital": d => d.python.initialCapital++,
  "overlapping positions": d => d.internal.trades[0].exit = { time:t(3), price:99 },
  "duplicate input": d => d.python.inputs.push(d.python.inputs[0]),
  "time field disagreement": d => d.python.trades[0].entry.time++,
})) test("holds without a partial result for " + name, async () => {
  const data = await fixture();
  edit(data);
  const r = compare(data);
  assert.equal(r.status, "held");
  assert.equal(r.summaries, undefined);
});

test("repeated entry times require independent size evidence and an unambiguous entry", async () => {
  const d = await fixture([leg(0,1,1000,10,1),leg(0,2,2000,22,2)]);
  assert.equal(compare(d).reason, "unverified_split");
  for (const l of [d.tester,d.python,d.internal]) l.splitEntries = [{entryTime:t(0),originalQuantity:3000}];
  assert.equal(compare(d).status, "matched");
  d.internal.splitEntries[0].originalQuantity = 4000;
  assert.equal(compare(d).reason, "unverified_split");
  d.python.trades[1].entry.price++;
  d.internal.splitEntries[0].originalQuantity = 3000;
  assert.equal(compare(d).reason, "ambiguous_entry");
});

test("MCP transport accepts the supplied tester output without accessing a chart or the forward ledger", async context => {
  const blocked = new Proxy({}, { get() { throw Error("unexpected access"); } });
  const server = createServer({ tv: blocked, forwardTests: blocked });
  const [a,b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name:"reconciliation-test",version:"1" });
  await Promise.all([server.connect(b),client.connect(a)]);
  context.after(() => client.close());
  const result = await client.callTool({ name:"reconcile_strategy_ledgers",arguments:await fixture() });
  assert.ok(!result.isError, result.content[0].text);
  assert.equal(JSON.parse(result.content[0].text).status, "matched");
});

test("price arithmetic noise and report noise reconcile at the declared currency precision", async () => {
  const data = await fixture([leg(0,1,1000,(185.35-185.25)*1000,0.1)]);
  data.python.trades[0].profit = 100;
  assert.equal(compare(data).status, "matched");
  const small = await fixture([leg(0,1,1000,0.1,0.1),leg(2,3,1000,0.2,0.2)]);
  small.tester.summary = { netProfit: 0.1 + 0.2, commissionPaid: 0.1 + 0.2 };
  assert.equal(compare(small).status, "matched");
  small.tester.summary.netProfit = 1e-13;
  assert.equal(compare(small).reason, "amount_precision");
  small.tester.summary.netProfit = 0.31;
  assert.deepEqual(compare(small).firstDifference.fields, ["netProfit"]);
});

test("scaling cannot hide an out-of-tolerance difference in the original currency amount", async () => {
  const exact = 1000000.00000004, different = 1000000.0000000399;
  assert.notEqual(exact, different);
  assert.equal(exact * 1e8, different * 1e8);
  const data = await fixture([leg(0,1,1000,exact,0)]);
  data.moneyDecimals = 8;
  data.python.trades[0].profit = different;
  const result = compare(data);
  assert.deepEqual([result.status, result.reason, result.source], ["held", "amount_precision", "python"]);
});

test("million-unit price cancellation preserves a one-cent difference", async () => {
  const qty = 1_000_000;
  const row = leg(0,1,qty,(185.35 - 185.25) * qty,0,185.35);
  row.e.p = 185.25;
  const data = await fixture([row]);
  data.python.trades[0].profit = 100000;
  assert.equal(compare(data).status, "matched");
  data.python.trades[0].profit -= 0.01;
  assert.ok(compare(data).firstDifference.fields.includes("netProfit"));
});

test("500 decimal additions reconcile; one extra cent of reported fees is a difference", async () => {
  const amount = 1234.56;
  const data = await fixture(Array.from({length:500}, (_,i) => leg(i,i+1,1000,amount,amount)));
  const sum = Array.from({length:500}, () => amount).reduce((a,b) => a+b);
  data.tester.summary = {netProfit:sum, commissionPaid:sum};
  data.python.trades[499].cumulativeProfit = sum;
  assert.ok(Math.abs(sum - amount*500) > 1e-10);
  assert.equal(compare(data).status, "matched");
  data.tester.summary.commissionPaid += 0.01;
  assert.deepEqual(compare(data).firstDifference.fields, ["commissionPaid"]);
});

test("large notional alone cannot make a fractional-cent profit admissible", async () => {
  const entry = 1_000_000, exit = entry + 0.001, qty = 1_000_000;
  const profit = (exit - entry) * qty;
  assert.ok(Math.abs(profit - 1000) > 1e-4 / 100);
  const row = leg(0,1,qty,profit,0,exit);
  row.e.p = entry;
  assert.equal(compare(await fixture([row])).reason, "amount_precision");
});

test("hold when distinct integer-cent totals have the same reported currency value", async () => {
  const data = await fixture([leg(0,1,1000,40_000_000_000_000,0),
    leg(2,3,1000,40_000_000_000_000.01,0)]);
  // The fills total ...001 cents; the report is one cent higher. Both map to the same double.
  data.tester.summary.netProfit = 80_000_000_000_000.02;
  const result = compare(data);
  assert.equal(result.status, "held");
  assert.equal(result.reason, "amount_precision");
});
