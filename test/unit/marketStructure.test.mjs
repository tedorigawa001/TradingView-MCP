import test from "node:test";
import assert from "node:assert/strict";
import { findConfirmedPivots, clusterPivots } from "../../build/marketStructure/pivots.js";
import { buildSwingStructure } from "../../build/marketStructure/swings.js";
import { buildKeyLevels } from "../../build/marketStructure/levels.js";
import { buildStructureBreaks } from "../../build/marketStructure/breaks.js";
import { analyzeMarketStructure } from "../../build/marketStructure/index.js";
import { buildTradePlan } from "../../build/marketStructure/plan.js";
import { buildTradePlanForChart } from "../../build/marketStructure/service.js";

const BASE_TIME = 1_700_000_000;
const STEP = 900;
const SEGMENT = 4;

function bar(index, open, high, low, close) {
  const time = BASE_TIME + index * STEP;
  return { time, timeIso: new Date(time * 1000).toISOString(), open, high, low, close, volume: null };
}

/**
 * Linear interpolation through waypoints; waypoint k lands on bar index k*SEGMENT.
 *
 * Bars are flat-open (open === close) with a symmetric wick, so a bar's high is a strict
 * function of its own close. Chaining `open = previous close` would make the bar after a peak
 * carry the peak's high in its body, and no strict pivot high could ever exist.
 */
function seriesFrom(waypoints, wick = 0.05) {
  const closes = [];
  for (let segment = 0; segment < waypoints.length - 1; segment++) {
    const from = waypoints[segment];
    const to = waypoints[segment + 1];
    for (let step = 0; step < SEGMENT; step++) closes.push(from + (to - from) * (step / SEGMENT));
  }
  closes.push(waypoints.at(-1));
  return closes.map((close, index) => bar(index, close, close + wick, close - wick, close));
}

const node = (waypoint) => waypoint * SEGMENT;
const pivotsOf = (bars) => findConfirmedPivots(bars, bars, { left_bars: 3, right_bars: 3 });

test("a pivot is withheld until the bar after its last right flank exists", () => {
  const bars = seriesFrom([100, 104, 110, 102, 108]);
  const peak = node(2);
  assert.ok(bars[peak].high > bars[peak - 1].high);
  assert.ok(bars[peak].high > bars[peak + 1].high);

  const before = bars.slice(0, peak + 4);
  assert.equal(pivotsOf(before).pivots.some((pivot) => pivot.bar_index === peak), false);

  const after = bars.slice(0, peak + 5);
  const found = pivotsOf(after).pivots.find((pivot) => pivot.bar_index === peak);
  assert.ok(found, "pivot appears once its confirmation bar exists");
  assert.equal(found.confirmed_at, after[peak + 4].timeIso);
  assert.equal(found.confirmed_index, peak + 4);
});

test("trade-plan structure analysis uses the successor series to confirm the final pivot", async () => {
  const symbol = "OANDA:EURUSD";
  const bars = seriesFrom([100, 110, 102, 118, 106, 126, 110, 132]);
  const context = {
    activeChartIndex: 0,
    charts: [{ index: 0, symbol, resolution: "15", studies: [] }],
  };
  const tv = {
    getChartContext: async () => context,
    getReplayStatus: async () => ({ available: true, started: false, toolbarVisible: false }),
    getOhlcv: async () => ({ symbol, resolution: "15", count: bars.length, bars }),
    getExecutionQuotes: async () => [],
  };

  const result = await buildTradePlanForChart(tv, { symbol, timeframe: "15", higherTimeframes: [] });
  const expected = analyzeMarketStructure({
    symbol,
    timeframe: "15",
    bars: bars.slice(0, -1),
    eligible: bars,
  });
  const withoutSuccessor = analyzeMarketStructure({
    symbol,
    timeframe: "15",
    bars: bars.slice(0, -1),
  });

  assert.deepEqual(result.structure_analysis, expected);
  assert.ok(expected.swings.swings.some((swing) => swing.bar_index === node(6)));
  assert.equal(withoutSuccessor.swings.swings.some((swing) => swing.bar_index === node(6)), false);
});

test("equal extrema are not pivots", () => {
  const bars = seriesFrom([100, 104, 110, 102, 108]);
  const flat = bars.map((row) => ({ ...row, high: 120, low: 80 }));
  assert.equal(findConfirmedPivots(flat, flat, { left_bars: 3, right_bars: 3 }).pivots.length, 0);
});

test("bullish sequence labels HH and HL", () => {
  const bars = seriesFrom([100, 110, 102, 118, 106, 126, 110, 132]);
  const { pivots } = pivotsOf(bars);
  const swings = buildSwingStructure(pivots, bars);
  const highs = swings.swings.filter((swing) => swing.kind === "high");
  const lows = swings.swings.filter((swing) => swing.kind === "low");
  assert.ok(highs.length >= 3, JSON.stringify(highs));
  assert.ok(lows.length >= 2);
  assert.equal(highs.at(-1).label, "HH");
  assert.equal(lows.at(-1).label, "HL");
  assert.equal(swings.state, "bullish");
  assert.ok(swings.atr > 0);
});

test("bearish sequence labels LH and LL", () => {
  const bars = seriesFrom([140, 128, 134, 116, 124, 104, 112]);
  const { pivots } = pivotsOf(bars);
  const swings = buildSwingStructure(pivots, bars);
  assert.equal(swings.state, "bearish", swings.state_basis);
  assert.equal(swings.swings.filter((swing) => swing.kind === "high").at(-1).label, "LH");
  assert.equal(swings.swings.filter((swing) => swing.kind === "low").at(-1).label, "LL");
});

test("swings always alternate high and low", () => {
  const bars = seriesFrom([100, 110, 104, 112, 108, 120, 112]);
  const { pivots } = pivotsOf(bars);
  const swings = buildSwingStructure(pivots, bars);
  assert.ok(swings.swings.length >= 3);
  for (let index = 1; index < swings.swings.length; index++) {
    assert.notEqual(swings.swings[index].kind, swings.swings[index - 1].kind);
  }
});

test("clusters merge touching pivots and never move the seed price", () => {
  const bars = seriesFrom([100, 108, 104, 108.02, 106, 110]);
  const { pivots } = pivotsOf(bars);
  const clusters = clusterPivots(pivots, 5);
  const merged = clusters.filter((cluster) => cluster.seed.kind === "swing_high" && cluster.origins.length > 1);
  assert.ok(merged.length >= 1, JSON.stringify(clusters.map((cluster) => cluster.origins.length)));
  for (const cluster of clusters) {
    for (const origin of cluster.origins) {
      assert.ok(Math.abs(origin.price - cluster.seed.price) <= cluster.seed.price * 5e-4);
    }
  }
});

test("levels classify side by the current close and keep the earliest seed", () => {
  const bars = seriesFrom([100, 110, 102, 110.01, 106, 110.02, 104]);
  const { pivots } = pivotsOf(bars);
  const levels = buildKeyLevels(clusterPivots(pivots, 5), bars);
  assert.ok(levels.levels.length >= 1);
  const level = levels.levels.find((row) => row.original_role === "swing_high");
  assert.ok(level);
  assert.equal(level.price, 110.05);
  assert.equal(level.side, "resistance");
  assert.equal(level.role_flip, false);
  assert.ok(level.score > 0);
});

test("BOS fires once per swing and CHoCH is reported against the prevailing sequence", () => {
  const bullish = seriesFrom([100, 110, 104, 118, 108, 126, 112, 132]);
  const bullishSwings = buildSwingStructure(pivotsOf(bullish).pivots, bullish);
  const bullishBreaks = buildStructureBreaks(bullishSwings.swings, bullish);
  const bullBos = bullishBreaks.events.filter((event) => event.direction === "bullish" && event.kind === "bos");
  assert.ok(bullBos.length >= 1);
  const perSwing = new Set();
  for (const event of bullBos) {
    assert.equal(event.close > event.level, true);
    assert.ok(Date.parse(event.confirmed_at) > Date.parse(event.time_iso));
    assert.equal(perSwing.has(event.level_swing_id), false, "one break per swing");
    perSwing.add(event.level_swing_id);
  }

  const falling = [120, 104, 102, 100].map((price, step) => {
    const index = bullish.length + step;
    const previous = step === 0 ? bullish.at(-1).close : [120, 104, 102][step - 1];
    return bar(index, previous, Math.max(previous, price) + 0.05, Math.min(previous, price) - 0.05, price);
  });
  const reversal = bullish.concat(falling);
  const reversalSwings = buildSwingStructure(pivotsOf(reversal).pivots, reversal);
  const reversalBreaks = buildStructureBreaks(reversalSwings.swings, reversal);
  assert.equal(
    reversalBreaks.events.some((event) => event.kind === "choch" && event.direction === "bearish"),
    true,
    JSON.stringify(reversalBreaks.events),
  );
});

test("analysis is deterministic and its signature changes with new closed bars", () => {
  const bars = seriesFrom([100, 110, 104, 118, 108, 126, 112]);
  const first = analyzeMarketStructure({ symbol: "OANDA:EURUSD", timeframe: "15", bars });
  const second = analyzeMarketStructure({ symbol: "OANDA:EURUSD", timeframe: "15", bars });
  assert.equal(first.signature, second.signature);
  assert.deepEqual(first.swings.swings.map((swing) => swing.id), second.swings.swings.map((swing) => swing.id));

  const grown = analyzeMarketStructure({ symbol: "OANDA:EURUSD", timeframe: "15", bars: seriesFrom([100, 110, 104, 118, 108, 126, 112, 130]) });
  assert.notEqual(grown.signature, first.signature);
});

test("analysis refuses forming bars instead of guessing", () => {
  const bars = seriesFrom([100, 110, 104, 118, 108, 126, 112]);
  const dirty = bars.map((row, index) => (index === bars.length - 1 ? { ...row, forming: true } : row));
  assert.throws(
    () => analyzeMarketStructure({ symbol: "OANDA:EURUSD", timeframe: "15", bars: dirty }),
    /closed bars only/,
  );
});

const quote = (bid, ask) => ({
  bid,
  ask,
  mid: (bid + ask) / 2,
  spread_price: ask - bid,
  source: "test",
  observed_at: new Date(BASE_TIME * 1000).toISOString(),
  age_ms: 1000,
});

function bullishPlanInput(overrides = {}) {
  return {
    symbol: "OANDA:EURUSD",
    timeframe: "15",
    bars: seriesFrom([100, 110, 104, 118, 108, 126, 112, 132]),
    higherTimeframes: [
      { timeframe: "60", state: "bullish", weight: 1 },
      { timeframe: "240", state: "bullish", weight: 2 },
    ],
    quote: quote(131.98, 132.02),
    pipSize: 0.0001,
    ...overrides,
  };
}

test("a bullish structure produces a plan with the stop beyond the invalidating swing", () => {
  const plan = buildTradePlan(bullishPlanInput());
  assert.ok(["plan", "conditional"].includes(plan.status), JSON.stringify(plan.reason));
  assert.equal(plan.direction, "long");
  const entry = plan.entries.market?.price ?? plan.entries.limit.price;
  assert.ok(plan.stop);
  assert.equal(plan.stop.price < entry, true);
  assert.ok(plan.targets.length >= 1);
  assert.ok(plan.targets[0].price > entry);
  assert.ok(plan.confidence.score > 0 && plan.confidence.score <= 100);
  assert.equal(plan.data_use.order_execution, "not_supported");
  assert.equal(plan.data_use.automated_trading_decision, "not_permitted");
  assert.match(plan.stop.basis, /confirmed swing low/);
});

test("the same snapshot yields the same plan id", () => {
  const input = bullishPlanInput();
  const first = buildTradePlan(input);
  const second = buildTradePlan(input);
  assert.equal(first.plan_id, second.plan_id);
  assert.deepEqual(first.targets.map((target) => target.price), second.targets.map((target) => target.price));
});

test("counter higher-timeframe bias is refused unless explicitly allowed", () => {
  const bearishBias = bullishPlanInput({
    higherTimeframes: [
      { timeframe: "60", state: "bearish", weight: 1 },
      { timeframe: "240", state: "bearish", weight: 2 },
    ],
  });
  assert.equal(buildTradePlan(bearishBias).reason, "counter_higher_timeframe_bias");
  assert.notEqual(buildTradePlan({ ...bearishBias, allowCounterBias: true }).reason, "counter_higher_timeframe_bias");
});

test("choppy structure returns no plan rather than an invented level", () => {
  const plan = buildTradePlan({
    symbol: "OANDA:EURUSD",
    timeframe: "15",
    bars: seriesFrom([100, 100.4, 99.8, 100.2, 99.9, 100.1, 99.95, 100.05, 100]),
    higherTimeframes: [
      { timeframe: "60", state: "range", weight: 1 },
      { timeframe: "240", state: "range", weight: 2 },
    ],
    quote: quote(99.99, 100.01),
    pipSize: 0.0001,
  });
  assert.equal(plan.status, "no_plan");
  assert.ok(typeof plan.reason === "string" && plan.reason.length > 0);
});

test("sizing falls back to the instrument's quote currency when the caller omits it", () => {
  const sized = buildTradePlan(bullishPlanInput({
    account: { equity: 50_000, currency: "USD", quantity_step: 1, minimum_quantity: 1 },
  }));
  assert.equal(sized.size.status, "computed", JSON.stringify(sized.size));

  const mismatched = buildTradePlan(bullishPlanInput({
    account: { equity: 50_000, currency: "USD", quantity_step: 1, minimum_quantity: 1, quote_currency: "JPY" },
  }));
  assert.equal(mismatched.size.status, "unavailable");
  assert.equal(mismatched.size.reason, "quote_to_account_conversion_not_available");
});

test("position size is omitted without account equity and computed with it", () => {
  const omitted = buildTradePlan(bullishPlanInput());
  assert.equal(omitted.size.status, "unavailable");
  assert.equal(omitted.size.reason, "account_equity_not_supplied");

  const sized = buildTradePlan(bullishPlanInput({
    account: { equity: 50_000, currency: "USD", quantity_step: 1, minimum_quantity: 1, quote_currency: "USD" },
  }));
  assert.equal(sized.size.status, "computed", JSON.stringify(sized.size));
  assert.ok(sized.size.quantity > 0);
  assert.ok(sized.size.estimated_loss_at_stop <= sized.size.risk_amount + 1e-6);
});

const breaksOf = (bars) => buildStructureBreaks(buildSwingStructure(pivotsOf(bars).pivots, bars).swings, bars);
const breakRows = (result) => result.events.map((event) => [event.direction, event.kind, event.structural_context, event.level]);

test("a close through the last higher low is a CHoCH while an older, lower low still holds", () => {
  // Lows 103.95 and 109.95, then a fall that ends at 107: only the last low is lost. The series
  // ends before 107 can be confirmed as a low itself.
  const result = breaksOf(seriesFrom([100, 110, 104, 118, 110, 126, 107, 107.4]).slice(0, -2));
  assert.deepEqual(breakRows(result).at(-1), ["bearish", "choch", "reversal", 109.95]);
  assert.equal(result.events.filter((event) => event.direction === "bearish").length, 1);
  assert.equal(result.latest.state_before, "bullish");
  assert.equal(result.pending.below, null, "nothing is pending until a new low is confirmed");
  assert.equal(result.pending.above.price, 126.05);
  assert.equal(result.rule.version, "structure_breaks_v2");
});

test("a close through the last lower high is a CHoCH while an older, higher high still holds", () => {
  const result = breaksOf(seriesFrom([200, 190, 196, 182, 190, 174, 193, 192.6]).slice(0, -2));
  assert.deepEqual(breakRows(result).at(-1), ["bullish", "choch", "reversal", 190.05]);
  assert.equal(result.events.filter((event) => event.direction === "bullish").length, 1);
  assert.equal(result.latest.state_before, "bearish");
  assert.equal(result.pending.above, null, "nothing is pending until a new high is confirmed");
  assert.equal(result.pending.below.price, 173.95);
});

test("the pending swings are the last confirmed ones, not the most extreme ones", () => {
  const rising = breaksOf(seriesFrom([100, 110, 104, 118, 110, 126, 116, 122]));
  assert.deepEqual([rising.pending.below.price, rising.pending.above.price], [115.95, 126.05]);
  const falling = breaksOf(seriesFrom([200, 190, 196, 182, 190, 174, 184, 178]));
  assert.deepEqual([falling.pending.above.price, falling.pending.below.price], [184.05, 173.95]);
});

test("one fall through several older lows is one break, and the next one needs a new swing", () => {
  // The fall from 126 to 98 passes the lows 109.95 and 103.95; the bounce to 106 confirms a new low.
  const once = breaksOf(seriesFrom([100, 110, 104, 118, 110, 126, 98, 106]));
  assert.deepEqual(breakRows(once).filter(([direction]) => direction === "bearish"), [["bearish", "choch", "reversal", 109.95]]);
  const again = breaksOf(seriesFrom([100, 110, 104, 118, 110, 126, 98, 106, 90, 91]));
  assert.deepEqual(breakRows(again).filter(([direction]) => direction === "bearish").map((row) => row[3]), [109.95, 97.95]);
});

test("a trade plan is refused right after the last higher low is lost", () => {
  // Same shape; the bar that closes at 106 is the break, two bars before the end.
  const bars = seriesFrom([100, 110, 104, 118, 110, 126, 106, 106.5]).slice(0, -2);
  const analysis = analyzeMarketStructure({ symbol: "OANDA:EURUSD", timeframe: "15", bars });
  assert.equal(analysis.swings.state, "bullish");
  const plan = buildTradePlan(bullishPlanInput({ bars, quote: null }));
  assert.deepEqual([plan.status, plan.reason], ["no_plan", "fresh_opposing_break"], plan.reason_detail);
  assert.equal(plan.structure.latest_break.level, 109.95);
});
