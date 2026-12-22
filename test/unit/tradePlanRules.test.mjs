import { canonicalDefinitionHash } from "../../build/canonicalDefinition.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeMarketStructure } from "../../build/marketStructure/index.js";
import {
  DEFAULT_TRADE_PLAN_RULES,
  TRADE_PLAN_RULE_NAMES,
  TRADE_PLAN_RULE_SPECS,
  buildTradePlan,
  resolveTradePlanRules,
} from "../../build/marketStructure/plan.js";
import { buildPlanAnnotations } from "../../build/chartAnnotations.js";
import { buildTradePlanForChart } from "../../build/marketStructure/service.js";

const BASE_TIME = 1_700_000_000;
const STEP = 900;
const SEGMENT = 4;
const SYMBOL = "OANDA:EURUSD";

function bar(index, close, wick = 0.05) {
  const time = BASE_TIME + index * STEP;
  return { time, timeIso: new Date(time * 1000).toISOString(), open: close, high: close + wick, low: close - wick, close, volume: null };
}

// Linear interpolation through waypoints; waypoint k lands on bar index k * SEGMENT.
function seriesFrom(waypoints) {
  const closes = [];
  for (let segment = 0; segment < waypoints.length - 1; segment++) {
    const from = waypoints[segment];
    const to = waypoints[segment + 1];
    for (let step = 0; step < SEGMENT; step++) closes.push(from + (to - from) * (step / SEGMENT));
  }
  closes.push(waypoints.at(-1));
  return closes.map((close, index) => bar(index, close));
}

const quote = (bid, ask) => ({
  bid, ask, mid: (bid + ask) / 2, spread_price: ask - bid, source: "test",
  observed_at: new Date(BASE_TIME * 1000).toISOString(), age_ms: 1000,
});

// A rising staircase: the last close 132 is above the swing high 126.05, broken one bar ago,
// and the last confirmed swing low is 111.95.
const BARS = seriesFrom([100, 110, 104, 118, 108, 126, 112, 132]);
const ANALYSIS = analyzeMarketStructure({ symbol: SYMBOL, timeframe: "15", bars: BARS });
const ATR = ANALYSIS.atr;
const ENTRY = 132;
const SWING_LOW = 111.95;
const BREAK_LEVEL = 126.05;

function input(overrides = {}) {
  return {
    symbol: SYMBOL,
    timeframe: "15",
    bars: BARS,
    higherTimeframes: [{ timeframe: "60", state: "bullish", weight: 1 }, { timeframe: "240", state: "bullish", weight: 2 }],
    quote: quote(131.98, 132.02),
    pipSize: 0.0001,
    ...overrides,
  };
}

// The same analysis with one part replaced, so a rule can be tested without a second price series.
function analysisWith(change) {
  const copy = structuredClone(ANALYSIS);
  change(copy);
  return copy;
}

function level(id, price, score) {
  return {
    ...structuredClone(ANALYSIS.levels.levels[0]),
    id, price, score, side: "resistance", zone: { lower: price - 0.01, upper: price + 0.01 },
  };
}

// Three resistance levels above the entry: 1 ATR (score 30), 1.1 ATR (score 80) and 3 ATR (score 50).
const NEAR = ENTRY + ATR;
const CLOSE_TO_NEAR = ENTRY + ATR * 1.1;
const FAR = ENTRY + ATR * 3;
const withLevels = (rules) => buildTradePlan(input({
  analysis: analysisWith((copy) => {
    copy.levels.levels = [level("level:near", NEAR, 30), level("level:close", CLOSE_TO_NEAR, 80), level("level:far", FAR, 50)];
  }),
  minRewardRisk: 0,
  rules,
}));

test("the fixture is the one these tests assume", () => {
  assert.equal(ANALYSIS.swings.state, "bullish");
  assert.equal(ANALYSIS.swings.last_low.price, SWING_LOW);
  assert.equal(ANALYSIS.breaks.latest.direction, "bullish");
  assert.equal(ANALYSIS.breaks.latest.level, BREAK_LEVEL);
  assert.equal(BARS.length - 1 - ANALYSIS.breaks.latest.bar_index, 1);
  assert.equal(BARS.at(-1).close, ENTRY);
  assert.ok(ATR > 3.6 && ATR < 3.7, String(ATR));
});

test("the default rules are the values the plan used before they became configurable", () => {
  assert.deepEqual({ ...DEFAULT_TRADE_PLAN_RULES }, {
    range_break_inherit_bars: 10,
    opposing_break_block_bars: 3,
    fresh_break_bars: 60,
    stop_buffer_atr: 0.25,
    min_stop_atr: 1,
    min_stop_spreads: 3,
    max_stop_atr: 6,
    chase_atr: 1.5,
    target_min_distance_atr: 0.25,
    target_min_level_score: 25,
    target_min_separation_atr: 0.2,
    fallback_target_r: 2,
    entry_slippage_spreads: 0.25,
    stop_slippage_spreads: 0.5,
    target_slippage_spreads: 0.25,
  });
  assert.deepEqual(TRADE_PLAN_RULE_NAMES, Object.keys(DEFAULT_TRADE_PLAN_RULES));
  assert.equal(Object.isFrozen(DEFAULT_TRADE_PLAN_RULES), true);
  assert.equal(Object.isFrozen(TRADE_PLAN_RULE_SPECS), true);
});

test("the README lists every rule with its default, range and meaning", () => {
  // Split on either line ending: a Windows checkout can hold the README with CRLF.
  const lines = readFileSync(new URL("../../README.md", import.meta.url), "utf8").split(/\r?\n/);
  for (const name of TRADE_PLAN_RULE_NAMES) {
    const spec = TRADE_PLAN_RULE_SPECS[name];
    const row = `| \`${name}\` | ${spec.default} | ${spec.min} to ${spec.max} | ${spec.description} |`;
    assert.equal(lines.filter((line) => line === row).length, 1, row);
  }
  assert.equal(lines.filter((line) => /^\| `[a-z_]+` \| [\d.]+ \| [\d.]+ to [\d.]+ \| /.test(line)).length, TRADE_PLAN_RULE_NAMES.length);
});

test("a plan reports every applied rule, and leaving rules out changes nothing", () => {
  const plain = buildTradePlan(input());
  assert.equal(plain.status, "plan");
  assert.deepEqual(plain.rules, { applied: { ...DEFAULT_TRADE_PLAN_RULES }, overridden: [] });
  for (const rules of [undefined, null, {}, { stop_buffer_atr: 0.25 }, { stop_buffer_atr: undefined }, { ...DEFAULT_TRADE_PLAN_RULES }]) {
    assert.deepEqual(buildTradePlan(input({ rules })), plain);
  }
});

test("only the rules that differ from the default are listed as overridden, sorted", () => {
  const plan = buildTradePlan(input({ rules: { target_min_level_score: 40, chase_atr: 1.5, stop_buffer_atr: 0.3 } }));
  assert.deepEqual(plan.rules.overridden, ["stop_buffer_atr", "target_min_level_score"]);
  assert.deepEqual(plan.rules.applied, { ...DEFAULT_TRADE_PLAN_RULES, target_min_level_score: 40, stop_buffer_atr: 0.3 });
});

test("an unknown rule or a value outside its range is an error, never a silent default", () => {
  assert.throws(() => buildTradePlan(input({ rules: { stop_bufer_atr: 0.3 } })), /^Error: unknown trade plan rule: stop_bufer_atr$/);
  assert.throws(() => buildTradePlan(input({ rules: { toString: 1 } })), /unknown trade plan rule: toString/);
  assert.throws(() => buildTradePlan(input({ rules: [0.3] })), /rules must be an object of rule names and numbers/);
  assert.throws(() => buildTradePlan(input({ rules: "stop_buffer_atr=0.3" })), /rules must be an object/);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, "0.3", null, true]) {
    assert.throws(() => resolveTradePlanRules({ stop_buffer_atr: value }), /^Error: rule stop_buffer_atr must be a number in \[0, 5\]$/);
  }
  assert.throws(() => resolveTradePlanRules({ fresh_break_bars: 2.5 }), /^Error: rule fresh_break_bars must be an integer in \[1, 500\]$/);
  for (const name of TRADE_PLAN_RULE_NAMES) {
    const spec = TRADE_PLAN_RULE_SPECS[name];
    assert.equal(resolveTradePlanRules({ [name]: spec.min }).applied[name], spec.min);
    assert.equal(resolveTradePlanRules({ [name]: spec.max }).applied[name], spec.max);
    const step = spec.integer ? 1 : 0.001;
    assert.throws(() => resolveTradePlanRules({ [name]: spec.min - step }), new RegExp(`rule ${name} must be`));
    assert.throws(() => resolveTradePlanRules({ [name]: spec.max + step }), new RegExp(`rule ${name} must be`));
    assert.ok(spec.default >= spec.min && spec.default <= spec.max, name);
    assert.ok(spec.description.length > 20, name);
  }
});

test("stop_buffer_atr moves the stop beyond the swing, and the spread stays the floor", () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} vs ${expected}`);
  near(buildTradePlan(input()).stop.price, SWING_LOW - ATR * 0.25);
  near(buildTradePlan(input({ rules: { stop_buffer_atr: 0.5 } })).stop.price, SWING_LOW - ATR * 0.5);
  const spread = 0.04;
  near(buildTradePlan(input({ quote: quote(132 - spread / 2, 132 + spread / 2), rules: { stop_buffer_atr: 0 } })).stop.price, SWING_LOW - spread);
});

test("min_stop_atr and min_stop_spreads decide when a stop is inside the noise", () => {
  // The default stop is 5.72 ATR from the entry.
  assert.equal(buildTradePlan(input()).stop.atr_multiple, 5.72);
  const tooClose = buildTradePlan(input({ rules: { min_stop_atr: 6 } }));
  assert.deepEqual([tooClose.status, tooClose.reason], ["no_plan", "stop_inside_noise"]);
  assert.ok(tooClose.reason_detail.endsWith(`is below 6 ATR (${(ATR * 6).toFixed(5)}) or 3 spreads`), tooClose.reason_detail);
  assert.deepEqual(tooClose.rules.overridden, ["min_stop_atr"]);
  assert.equal(buildTradePlan(input({ rules: { min_stop_atr: 5.7 } })).status, "plan");

  // A 2.0 spread: the buffer becomes the spread, so the stop is 22.05 from the entry.
  const wide = { quote: quote(131, 133) };
  assert.equal(buildTradePlan(input(wide)).status, "plan");
  const spreads = buildTradePlan(input({ ...wide, rules: { min_stop_spreads: 12 } }));
  assert.deepEqual([spreads.status, spreads.reason], ["no_plan", "stop_inside_noise"]);
  assert.ok(spreads.reason_detail.endsWith("or 12 spreads"), spreads.reason_detail);
  assert.equal(buildTradePlan(input({ ...wide, rules: { min_stop_spreads: 11 } })).status, "plan");
});

test("two refusals for the same reason under different rules have different plan ids", () => {
  const six = buildTradePlan(input({ rules: { min_stop_atr: 6 } }));
  const seven = buildTradePlan(input({ rules: { min_stop_atr: 7 } }));
  assert.deepEqual([six.reason, seven.reason], ["stop_inside_noise", "stop_inside_noise"]);
  assert.notEqual(six.plan_id, seven.plan_id);
});

test("max_stop_atr only moves the wide-stop warning", () => {
  const plain = buildTradePlan(input());
  assert.equal(plain.warnings.some((item) => item.startsWith("stop_wide:")), false);
  const strict = buildTradePlan(input({ rules: { max_stop_atr: 5 } }));
  assert.ok(strict.warnings.includes("stop_wide:5.7_atr"), JSON.stringify(strict.warnings));
  assert.deepEqual([strict.stop, strict.targets, strict.entries], [plain.stop, plain.targets, plain.entries]);
});

test("chase_atr decides when a market entry is flagged as chasing", () => {
  // The close is 5.95 above the break level, which is 1.62 ATR.
  const plain = buildTradePlan(input());
  assert.equal(plain.entries.market.chase, true);
  assert.ok(plain.warnings.includes("market_entry_chasing_extension"));
  const relaxed = buildTradePlan(input({ rules: { chase_atr: 1.7 } }));
  assert.equal(relaxed.entries.market.chase, false);
  assert.equal(relaxed.warnings.includes("market_entry_chasing_extension"), false);
  assert.equal(buildTradePlan(input({ rules: { chase_atr: 1.6 } })).entries.market.chase, true);
});

test("the target rules choose which levels become tp1 and tp2", () => {
  const ids = (plan) => plan.targets.map((target) => target.level_id);
  assert.deepEqual(ids(withLevels()), ["level:near", "level:far"], "the level 0.1 ATR after tp1 is too close by default");
  assert.deepEqual(ids(withLevels({ target_min_separation_atr: 0.05 })), ["level:near", "level:close"]);
  assert.deepEqual(ids(withLevels({ target_min_separation_atr: 0.11 })), ["level:near", "level:far"]);
  assert.deepEqual(ids(withLevels({ target_min_level_score: 31 })), ["level:close", "level:far"]);
  assert.deepEqual(ids(withLevels({ target_min_level_score: 30 })), ["level:near", "level:far"]);
  assert.deepEqual(ids(withLevels({ target_min_distance_atr: 0.99 })), ["level:near", "level:far"]);

  const beyond = withLevels({ target_min_distance_atr: 2 });
  assert.deepEqual(ids(beyond), ["level:far", null]);
  assert.match(beyond.targets[1].basis, /^equal extension of the tp1 move/);
});

test("fallback_target_r sets the first target when no level qualifies", () => {
  const none = withLevels({ target_min_level_score: 90 });
  const risk = none.entries.market.risk_distance;
  assert.equal(none.targets[0].level_id, null);
  assert.match(none.targets[0].basis, /^2R measured-move fallback/);
  assert.ok(Math.abs(none.targets[0].price - (ENTRY + risk * 2)) < 1e-9);

  const three = withLevels({ target_min_level_score: 90, fallback_target_r: 3 });
  assert.match(three.targets[0].basis, /^3R measured-move fallback/);
  assert.ok(Math.abs(three.targets[0].price - (ENTRY + risk * 3)) < 1e-9);
  assert.equal(three.targets[0].r_multiple, 3);
});

test("each slippage rule changes the cost-adjusted R and the stated assumption", () => {
  const wide = { quote: quote(131, 133) };
  const costAdjusted = (rules) => buildTradePlan(input({ ...wide, rules })).targets[0].cost_adjusted_r;
  const base = costAdjusted();
  assert.ok(Number.isFinite(base));
  for (const name of ["entry_slippage_spreads", "stop_slippage_spreads", "target_slippage_spreads"]) {
    assert.ok(costAdjusted({ [name]: 0 }) > base, `${name}=0 must cost less than the default`);
    assert.ok(costAdjusted({ [name]: 2 }) < base, `${name}=2 must cost more than the default`);
  }
  assert.equal(buildTradePlan(input(wide)).risk_reward.assumptions[1],
    "Cost-adjusted R uses the supplied bid/ask with entry slippage 0.25 spread (market entries only), stop 0.5 spread, target 0.25 spread.");
  assert.equal(buildTradePlan(input({ ...wide, rules: { entry_slippage_spreads: 0, stop_slippage_spreads: 1, target_slippage_spreads: 0.1 } })).risk_reward.assumptions[1],
    "Cost-adjusted R uses the supplied bid/ask with entry slippage 0 spread (market entries only), stop 1 spread, target 0.1 spread.");
});

test("range_break_inherit_bars decides how old a break may be to give a range its direction", () => {
  // The same bars read as a range whose last break is 15 bars old.
  const ranging = analysisWith((copy) => {
    copy.swings.state = "range";
    copy.breaks.latest.bar_index = BARS.length - 1 - 15;
  });
  const plain = buildTradePlan(input({ analysis: ranging }));
  assert.deepEqual([plain.status, plain.reason], ["no_plan", "no_directional_structure"]);
  assert.ok(plain.reason_detail.endsWith("no break inside the last 10 bars to inherit direction from"), plain.reason_detail);

  const stillTooOld = buildTradePlan(input({ analysis: ranging, rules: { range_break_inherit_bars: 14 } }));
  assert.equal(stillTooOld.reason, "no_directional_structure");
  assert.ok(stillTooOld.reason_detail.endsWith("no break inside the last 14 bars to inherit direction from"));

  const inherited = buildTradePlan(input({ analysis: ranging, rules: { range_break_inherit_bars: 15 } }));
  assert.equal(inherited.status, "plan");
  assert.equal(inherited.direction, "long");
});

test("opposing_break_block_bars decides how long a break against the direction blocks the plan", () => {
  // The same bars with a bearish break five bars ago.
  const opposed = analysisWith((copy) => {
    copy.breaks.latest = { ...copy.breaks.latest, kind: "choch", direction: "bearish", bar_index: BARS.length - 1 - 5 };
  });
  const reason = (rules) => buildTradePlan(input({ analysis: opposed, rules })).reason;
  assert.notEqual(reason(), "fresh_opposing_break");
  assert.notEqual(reason({ opposing_break_block_bars: 4 }), "fresh_opposing_break");
  assert.equal(reason({ opposing_break_block_bars: 5 }), "fresh_opposing_break");
});

test("fresh_break_bars changes the confidence score and the plan id, not the prices", () => {
  // The same bars with the bullish break five bars ago instead of one.
  const older = analysisWith((copy) => {
    copy.breaks.latest.bar_index = BARS.length - 1 - 5;
  });
  const plain = buildTradePlan(input({ analysis: older }));
  const stale = buildTradePlan(input({ analysis: older, rules: { fresh_break_bars: 4 } }));
  assert.equal(plain.confidence.components.break, 20);
  assert.equal(stale.confidence.components.break, 6);
  assert.equal(buildTradePlan(input({ analysis: older, rules: { fresh_break_bars: 5 } })).confidence.components.break, 20);
  assert.deepEqual([stale.stop, stale.targets, stale.entries], [plain.stop, plain.targets, plain.entries]);
  assert.notEqual(stale.plan_id, plain.plan_id);
});

function chartFake(symbol = SYMBOL) {
  const calls = [];
  const tv = {
    getChartContext: async () => { calls.push("context"); return { activeChartIndex: 0, charts: [{ index: 0, symbol, resolution: "15", studies: [] }] }; },
    getReplayStatus: async () => { calls.push("replay"); return { available: true, started: false, toolbarVisible: false }; },
    getOhlcv: async () => { calls.push("ohlcv"); return { symbol, resolution: "15", count: BARS.length, bars: BARS }; },
    getExecutionQuotes: async () => { calls.push("quotes"); return []; },
  };
  return { tv, calls };
}

test("chart and direct GBPJPY plans use the same pip distances, JPY sizing and feed-bound settings", async () => {
  const account = { equity: 500000, currency: "JPY", quantity_step: 1, minimum_quantity: 1 };
  const hashes = new Set();
  for (const feed of ["FX_IDC", "FXTF", "OANDA"]) {
    const symbol = feed + ":GBPJPY";
    const options = { symbol, timeframe: "15", higherTimeframes: [], count: 300, account };
    const { plan } = await buildTradePlanForChart(chartFake(symbol).tv, options);
    const bars = BARS.slice(0, -1);
    const analysis = analyzeMarketStructure({ symbol, timeframe: "15", bars, eligible: BARS });
    const direct = buildTradePlan({ ...options, bars, analysis });
    assert.equal(plan.status, "plan");
    assert.equal(plan.settings.pip_size, 0.01);
    assert.equal(plan.settings.account.quote_currency, "JPY");
    assert.ok(plan.size.quantity > 0);
    assert.equal(plan.settings_sha256, direct.settings_sha256);
    assert.equal(plan.stop.distance_pips, Number((plan.entries.market.risk_distance / 0.01).toFixed(1)));
    assert.deepEqual(plan.targets, direct.targets);
    assert.ok(plan.targets.every(t => t.distance_pips > 0));
    assert.ok(!plan.warnings.includes("pip_size_unavailable"));
    hashes.add(plan.settings_sha256);
  }
  assert.equal(hashes.size, 3);
});

test("unregistered symbols warn on plans and refusals without guessing pips or JPY sizing", async () => {
  const symbol = "OTHER:GBPJPY";
  const account = { equity: 500000, currency: "JPY", quantity_step: 1, minimum_quantity: 1 };
  for (const minRewardRisk of [0, 20]) {
    const { plan } = await buildTradePlanForChart(chartFake(symbol).tv, {
      symbol, timeframe: "15", higherTimeframes: [], account, minRewardRisk,
    });
    assert.equal(plan.status, minRewardRisk === 0 ? "plan" : "no_plan");
    assert.equal(plan.settings.pip_size, null);
    assert.equal(plan.settings.account.quote_currency, null);
    assert.ok(plan.warnings.includes("pip_size_unavailable"));
    assert.ok(plan.warnings.includes("quote_currency_unavailable"));
    assert.equal(plan.size.status, "unavailable");
    assert.equal(plan.size.quantity, null);
    if (plan.status === "plan") {
      assert.equal(plan.stop.distance_pips, null);
      assert.equal(plan.entries.market.stop_distance_pips, null);
      assert.ok(plan.targets.every(t => t.distance_pips === null));
    }
  }
  const gold = buildTradePlan(input({ symbol: "OANDA:XAUUSD", pipSize: undefined, account: { ...account, currency: "USD" } }));
  assert.ok(gold.warnings.includes("pip_size_unavailable"));
  assert.ok(!gold.warnings.includes("quote_currency_unavailable"));
});

test("a currency supplied by the caller cannot silently authorize unverified sizing", () => {
  const account = { equity: 500000, currency: "USD", quote_currency: "USD", quantity_step: 1, minimum_quantity: 1 };
  for (const [symbol, warning] of [["OTHER:GBPJPY", "quote_currency_unavailable"], ["FXTF:GBPJPY", "quote_currency_mismatch"]]) {
    const plan = buildTradePlan(input({ symbol, pipSize: undefined, account }));
    assert.ok(plan.warnings.includes(warning));
    assert.equal(plan.size.status, "unavailable");
    assert.equal(plan.size.quantity, null);
  }
});

test("first target ATR warning uses raw price distance even with missing or rounded pips", () => {
  for (const pipSize of [null, 0.01]) {
    for (const difference of [-0.00001, 0, 0.00001]) {
      const plan = buildTradePlan(input({
        pipSize, minRewardRisk: 0,
        analysis: analysisWith(copy => {
          copy.levels.levels = [level("level:near", ENTRY + ATR + difference, 80)];
        }),
      }));
      assert.equal(plan.status, "plan");
      assert.equal(plan.warnings.includes("first_target_within_one_atr"), difference < 0);
      assert.equal(plan.warnings.includes("pip_size_unavailable"), pipSize === null);
    }
  }
});

test("the chart service passes rules to the plan and refuses a bad rule before it touches the chart", async () => {
  const good = chartFake();
  const result = await buildTradePlanForChart(good.tv, { symbol: SYMBOL, timeframe: "15", higherTimeframes: [], rules: { min_stop_atr: 2, stop_buffer_atr: 0.5 } });
  assert.deepEqual(result.plan.rules.overridden, ["min_stop_atr", "stop_buffer_atr"]);
  assert.equal(result.plan.rules.applied.stop_buffer_atr, 0.5);
  assert.ok(good.calls.includes("ohlcv"));

  const bad = chartFake();
  await assert.rejects(
    () => buildTradePlanForChart(bad.tv, { symbol: SYMBOL, timeframe: "15", higherTimeframes: [], rules: { min_stop_atr: 11 } }),
    /^Error: rule min_stop_atr must be a number in \[0, 10\]$/,
  );
  assert.deepEqual(bad.calls, []);
});

test("the minimum reward risk gate precedes display rounding with and without costs", () => {
  for (const q of [null, quote(132, 132.00001)]) {
    const trial = fallback_target_r => buildTradePlan(input({ quote: q, minRewardRisk: 1.35, rules: { fallback_target_r } }));
    assert.equal(trial(1.3496).reason, "first_target_below_min_reward_risk");
    assert.equal(trial(1.3504).status, "plan");
  }
});

test("minimum reward risk gate accepts the exact fallback floor without hiding costs or a lower multiple", () => {
  for (const floor of [1.35, 1.5]) {
    const trial = (q, multiple = floor, fee = 0) => buildTradePlan(input({
      quote: q, minRewardRisk: floor, roundTripFeePrice: fee,
      rules: { stop_buffer_atr: 0.15, fallback_target_r: multiple },
    }));
    for (const q of [null, quote(132, 132)]) {
      assert.equal(trial(q).status, "plan");
      assert.equal(trial(q, floor - Number.EPSILON).reason, "first_target_below_min_reward_risk");
    }
    assert.equal(trial(quote(132, 132), floor, 0.00001).reason, "first_target_below_min_reward_risk");
    assert.equal(trial(quote(132, 132.00001)).reason, "first_target_below_min_reward_risk");
  }
});

test("settings digest covers all 64 combinations including refusals and ignores changes in market data", () => {
  const hashes = new Set();
  const statuses = new Set();
  for (const stop_buffer_atr of [0.15, 0.25, 0.35, 0.5]) {
    for (const target_min_level_score of [25, 35, 45, 55]) {
      for (const minRewardRisk of [1, 1.35, 1.5, 2]) {
        const result = buildTradePlan(input({ minRewardRisk, rules: { stop_buffer_atr, target_min_level_score } }));
        assert.deepEqual(result.settings.rules, result.rules.applied);
        assert.equal(result.settings.min_reward_risk, minRewardRisk);
        assert.equal(result.settings_sha256, canonicalDefinitionHash(result.settings));
        hashes.add(result.settings_sha256);
        statuses.add(result.status);
      }
    }
  }
  assert.equal(hashes.size, 64);
  assert.ok(statuses.has("plan") && statuses.has("no_plan"));
  const digest = changes => buildTradePlan(input(changes)).settings_sha256;
  assert.equal(digest({}), digest({ rules: { ...DEFAULT_TRADE_PLAN_RULES }, quote: null, minRewardRisk: 1 }));
  const account = { equity: 50000, currency: "USD", minimum_quantity: 1, quantity_step: 1 };
  for (const change of [{ riskPercent: 3 }, { allowCounterBias: true }, { maxQuoteAgeMs: 123 }, { roundTripFeePrice: 0.1 },
    { account }, { pipSize: 0.01 }, { count: 99 }, { higherTimeframes: [] }]) {
    assert.notEqual(digest(change), digest({}), JSON.stringify(change));
  }
  assert.equal(digest({ account }), digest({ account: { ...account, quote_currency: "USD" } }));
});

// The same bars with round numbers, so a limit of a rule can be hit exactly: the ATR is 10, the
// entry 132, the broken level 110 and the invalidating low 100. Without a buffer the stop is 100.
const round = (change = () => {}) => ({
  quote: null,
  analysis: analysisWith((copy) => {
    copy.atr = 10;
    copy.levels.levels = [];
    copy.swings.last_low.price = 100;
    copy.breaks.latest.level = 110;
    change(copy);
  }),
});
const RETEST_OMITTED = "retest_limit_omitted_stop_inside_noise";
const SECOND_OMITTED = "second_target_omitted_not_above_zero";

test("a retest limit whose stop is inside the noise is left out, and the market entry stands", () => {
  const rules = { stop_buffer_atr: 0 };
  const kept = buildTradePlan(input({ ...round(), rules }));
  assert.equal(kept.entries.limit.price, 110);
  assert.equal(kept.entries.limit.risk_distance, 10, "exactly one ATR is enough");
  assert.equal(kept.warnings.includes(RETEST_OMITTED), false);

  const omitted = buildTradePlan(input({ ...round((copy) => { copy.breaks.latest.level = 109; }), rules }));
  assert.equal(omitted.status, "plan");
  assert.equal(omitted.entries.limit, null);
  assert.ok(omitted.warnings.includes(RETEST_OMITTED), JSON.stringify(omitted.warnings));
  assert.deepEqual([omitted.stop, omitted.targets], [kept.stop, kept.targets]);
  assert.deepEqual([omitted.entries.market.price, omitted.entries.market.risk_distance], [132, 32]);
  assert.notEqual(omitted.plan_id, kept.plan_id);
});

test("both noise rules apply to the retest limit", () => {
  // Unchanged fixture: the market entry is 5.72 ATR from the stop, the retest limit 4.09 ATR.
  const limit = (overrides) => buildTradePlan(input(overrides)).entries.limit;
  assert.equal(limit({}).price, BREAK_LEVEL);
  assert.equal(limit({ rules: { min_stop_atr: 4 } }).price, BREAK_LEVEL);
  assert.equal(limit({ rules: { min_stop_atr: 5 } }), null);
  // With a 2.0 spread the stop is 109.95: the market entry is 11.0 spreads away, the limit 8.05.
  const wide = { quote: quote(131, 133) };
  assert.equal(limit({ ...wide, rules: { min_stop_spreads: 8 } }).price, BREAK_LEVEL);
  assert.equal(limit({ ...wide, rules: { min_stop_spreads: 9 } }), null);
});

// A falling staircase: the last close 100 is below the swing low 114.95, and the last confirmed
// swing high is 128.05. A short's measured moves run towards zero.
const FALLING = seriesFrom([200, 170, 190, 140, 165, 115, 128, 100]);
function shortPlan(stopSwing, rules = {}, overrides = {}) {
  const analysis = analyzeMarketStructure({ symbol: SYMBOL, timeframe: "15", bars: FALLING });
  assert.equal(analysis.swings.state, "bearish");
  assert.equal(analysis.swings.last_high.price, 128.05);
  if (stopSwing !== null) analysis.swings.last_high.price = stopSwing;
  return buildTradePlan(input({
    bars: FALLING, analysis, higherTimeframes: [], quote: null,
    rules: { stop_buffer_atr: 0, target_min_level_score: 100, ...rules }, ...overrides,
  }));
}

test("a first target at or below zero refuses the plan", () => {
  for (const [stopSwing, price] of [[150, "0.00000"], [170, "-40.00000"]]) {
    const plan = shortPlan(stopSwing);
    assert.deepEqual([plan.status, plan.reason, plan.direction], ["no_plan", "invalid_target_geometry", "short"]);
    assert.match(plan.reason_detail, new RegExp(`^tp1 would be ${price}, at or below zero, with the stop [\\d.]+ ATR from the entry$`));
    assert.deepEqual([plan.targets, plan.stop], [[], null]);
  }
});

test("a second target at or below zero is left out and tp1 carries the whole allocation", () => {
  const two = shortPlan(124);
  assert.deepEqual(two.targets.map((target) => [target.label, target.price, target.allocation_percent]), [["tp1", 52, 50], ["tp2", 4, 50]]);
  assert.equal(two.warnings.includes(SECOND_OMITTED), false);

  for (const [stopSwing, first] of [[125, 50], [149, 2]]) {
    const plan = shortPlan(stopSwing);
    assert.equal(plan.status, "plan");
    assert.deepEqual(plan.targets.map((target) => [target.label, target.price, target.allocation_percent]), [["tp1", first, 100]]);
    assert.ok(plan.warnings.includes(SECOND_OMITTED), JSON.stringify(plan.warnings));
    assert.equal(plan.risk_reward.gross, 2);
  }

  // The real series, with the default buffer and nothing replaced.
  const natural = shortPlan(null, { stop_buffer_atr: 0.25 });
  assert.equal(natural.targets.length, 1);
  assert.ok(natural.targets[0].price > 0);
  const drawn = buildPlanAnnotations(natural, { symbol: SYMBOL, timeframe: "15", chartIndex: 0, anchorTime: BASE_TIME, pipSize: 0.0001 });
  assert.deepEqual(drawn.specs.map((spec) => spec.key), ["plan:entry", "plan:stop", "plan:tp1"]);
  assert.match(drawn.specs.at(-1).text, / · 100%$/);
});

test("a stop at or below zero refuses the plan", () => {
  const at = (low) => buildTradePlan(input({ ...round((copy) => { copy.swings.last_low.price = low; }) }));
  // The buffer is a quarter of the ATR of 10.
  for (const [low, price] of [[2.5, "0.00000"], [2, "-0.50000"]]) {
    const plan = at(low);
    assert.deepEqual([plan.status, plan.reason], ["no_plan", "invalid_stop_geometry"]);
    assert.equal(plan.reason_detail, `the stop would be ${price}, at or below zero`);
  }
  assert.deepEqual([at(3).status, at(3).stop.price], ["plan", 0.5]);
});
