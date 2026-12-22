import { canonicalDefinitionHash } from "../canonicalDefinition.js";
import { createHash } from "node:crypto";
import type { OhlcvBar } from "../tradingview.js";
import { analyzeMarketStructure } from "./index.js";
import type { MarketStructureAnalysis } from "./index.js";
import type { StructureState } from "./swings.js";
import type { KeyLevel } from "./levels.js";
import { computeCostAdjustedRiskReward } from "../costAdjustedRiskReward.js";
import { computePositionSize } from "../positionSize.js";
import { getInstrumentMetadata, type InstrumentMetadata } from "../instrumentMetadata.js";

export type PlanDirection = "long" | "short";

export type PlanQuote = {
  bid: number;
  ask: number;
  mid: number;
  spread_price: number;
  source: string;
  observed_at: string | null;
  age_ms: number | null;
};

export type HigherTimeframeState = {
  timeframe: string;
  state: StructureState;
  weight: number;
};

export type TradePlanInput = {
  symbol: string;
  timeframe: string;
  bars: OhlcvBar[];
  /** Requested history length, before excluding open or unavailable bars. */
  count?: number;
  higherTimeframes?: HigherTimeframeState[];
  quote?: PlanQuote | null;
  pipSize?: number | null;
  account?: {
    equity: number;
    currency: string;
    quantity_step: number;
    minimum_quantity: number;
    quote_currency?: string | null;
  };
  riskPercent?: number;
  minRewardRisk?: number;
  /** Overrides of the plan thresholds; a rule that is left out keeps its default. */
  rules?: Partial<TradePlanRules> | null;
  allowCounterBias?: boolean;
  maxQuoteAgeMs?: number;
  roundTripFeePrice?: number;
  /** Analysis of the same bars, when the caller already ran it; validated before use. */
  analysis?: MarketStructureAnalysis;
};

export type PlanEntry = {
  style: "market" | "limit";
  price: number;
  basis: string;
  trigger: string | null;
  risk_distance: number;
  stop_distance_pips: number | null;
  chase: boolean;
};

export type PlanTarget = {
  label: "tp1" | "tp2";
  price: number;
  basis: string;
  level_id: string | null;
  level_score: number | null;
  distance_pips: number | null;
  r_multiple: number | null;
  cost_adjusted_r: number | null;
  profitability_after_costs: boolean | null;
  allocation_percent: number;
};

// Fingerprint the effective calculation inputs separately from the bar/quote snapshot and drawing id.
function planSettings(input: TradePlanInput, rules: TradePlanRules, metadata: InstrumentMetadata) {
  const account = input.account;
  const pipSize = input.pipSize === undefined ? metadata.pip_size : input.pipSize;
  return {
    symbol: input.symbol,
    timeframe: input.timeframe,
    count: input.count ?? input.bars.length,
    higher_timeframes: (input.higherTimeframes ?? []).map(({ timeframe, weight }) => ({ timeframe, weight })),
    pip_size: pipSize !== null && Number.isFinite(pipSize) && pipSize > 0 ? pipSize : null,
    risk_percent: input.riskPercent ?? DEFAULT_RISK_PERCENT,
    min_reward_risk: input.minRewardRisk ?? DEFAULT_MIN_RR,
    allow_counter_bias: input.allowCounterBias ?? false,
    max_quote_age_ms: input.maxQuoteAgeMs ?? 60_000,
    round_trip_fee_price: input.roundTripFeePrice ?? 0,
    account: account == null ? null : {
      equity: account.equity,
      currency: account.currency.toUpperCase(),
      quantity_step: account.quantity_step,
      minimum_quantity: account.minimum_quantity,
      quote_currency: (account.quote_currency ?? metadata.quote_currency)?.toUpperCase() ?? null,
    },
    rules,
  };
}

export type TradePlanResult = {
  schema_version: "1.0";
  plan_id: string;
  settings: ReturnType<typeof planSettings>;
  settings_sha256: string;
  status: "plan" | "conditional" | "no_plan";
  reason: string | null;
  reason_detail: string | null;
  direction: PlanDirection | null;
  data_use: { mode: "analysis_assist_only"; order_execution: "not_supported"; automated_trading_decision: "not_permitted" };
  /** Every threshold this plan was built with, and the names of those that differ from the default. */
  rules: { applied: TradePlanRules; overridden: string[] };
  snapshot: {
    symbol: string;
    timeframe: string;
    last_bar_at: string | null;
    last_close: number | null;
    bars_used: number;
    quote: PlanQuote | null;
    quote_stale: boolean | null;
  };
  bias: {
    state: "bullish" | "bearish" | "neutral";
    score: number;
    aligned_with_direction: boolean | null;
    inputs: Array<{ timeframe: string; state: StructureState; weight: number; signed: number }>;
  };
  structure: {
    state: StructureState;
    state_basis: string;
    atr: number | null;
    atr_fraction_of_price: number | null;
    latest_break: { kind: string; direction: string; level: number; bars_ago: number; confirmed_at: string } | null;
    pending: { above: number | null; below: number | null };
    signature: string;
    analysis_quality_issues: string[];
  } | null;
  entries: { market: PlanEntry | null; limit: PlanEntry | null };
  stop: { price: number; basis: string; swing_id: string; atr_multiple: number | null; distance_pips: number | null } | null;
  targets: PlanTarget[];
  risk_reward: {
    gross: number | null;
    cost_adjusted: number | null;
    breakeven_win_rate_percent: number | null;
    bid: number | null;
    ask: number | null;
    spread_price: number | null;
    assumptions: string[];
  };
  size: {
    status: "computed" | "unavailable";
    entry_used: number | null;
    quantity: number | null;
    quantity_unit: string;
    risk_amount: number | null;
    risk_percent: number | null;
    estimated_loss_at_stop: number | null;
    reason: string | null;
  };
  invalidation: { price: number; condition: string; structural_condition: string } | null;
  confidence: {
    score: number;
    label: "strong" | "moderate" | "weak";
    components: Record<string, number>;
    disclaimer: string;
  };
  warnings: string[];
  evidence: { level_ids: string[]; swing_ids: string[]; break_id: string | null };
  limitations: string[];
};

const DEFAULT_RISK_PERCENT = 0.5;
const DEFAULT_MIN_RR = 1;

/** The thresholds a plan is built with. Each can be overridden per call through `rules`. */
export type TradePlanRules = {
  range_break_inherit_bars: number;
  opposing_break_block_bars: number;
  fresh_break_bars: number;
  stop_buffer_atr: number;
  min_stop_atr: number;
  min_stop_spreads: number;
  max_stop_atr: number;
  chase_atr: number;
  target_min_distance_atr: number;
  target_min_level_score: number;
  target_min_separation_atr: number;
  fallback_target_r: number;
  entry_slippage_spreads: number;
  stop_slippage_spreads: number;
  target_slippage_spreads: number;
};

export type TradePlanRuleSpec = { default: number; min: number; max: number; integer: boolean; description: string };

/** Default, allowed range and meaning of every rule. The MCP input schema is generated from this. */
export const TRADE_PLAN_RULE_SPECS: Readonly<Record<keyof TradePlanRules, TradePlanRuleSpec>> = Object.freeze({
  range_break_inherit_bars: { default: 10, min: 0, max: 200, integer: true,
    description: "In a range, take the direction from a break that is at most this many bars old." },
  opposing_break_block_bars: { default: 3, min: 0, max: 50, integer: true,
    description: "Refuse the plan when a break against its direction is at most this many bars old." },
  fresh_break_bars: { default: 60, min: 1, max: 500, integer: true,
    description: "A break in the plan's direction at most this many bars old counts as fresh in the confidence score." },
  stop_buffer_atr: { default: 0.25, min: 0, max: 5, integer: false,
    description: "Distance of the stop beyond the invalidating swing, in ATR. The spread stays the floor." },
  min_stop_atr: { default: 1, min: 0, max: 10, integer: false,
    description: "Refuse the plan when the stop is closer to the entry than this many ATR. A retest limit that close is left out." },
  min_stop_spreads: { default: 3, min: 0, max: 50, integer: false,
    description: "Refuse the plan when the stop is closer to the entry than this many spreads. A retest limit that close is left out." },
  max_stop_atr: { default: 6, min: 0.1, max: 50, integer: false,
    description: "Warn when the stop is wider than this many ATR." },
  chase_atr: { default: 1.5, min: 0, max: 20, integer: false,
    description: "Flag a market entry as chasing when price is more than this many ATR beyond the break level." },
  target_min_distance_atr: { default: 0.25, min: 0, max: 10, integer: false,
    description: "A level qualifies as a target only when it is more than this many ATR beyond the entry." },
  target_min_level_score: { default: 25, min: 0, max: 100, integer: false,
    description: "Lowest level score that qualifies as a target." },
  target_min_separation_atr: { default: 0.2, min: 0, max: 10, integer: false,
    description: "Smallest distance between the two targets, in ATR." },
  fallback_target_r: { default: 2, min: 0.1, max: 20, integer: false,
    description: "R multiple of the first target when no level qualifies." },
  entry_slippage_spreads: { default: 0.25, min: 0, max: 5, integer: false,
    description: "Assumed slippage of a market entry, in spreads." },
  stop_slippage_spreads: { default: 0.5, min: 0, max: 5, integer: false,
    description: "Assumed slippage at the stop, in spreads." },
  target_slippage_spreads: { default: 0.25, min: 0, max: 5, integer: false,
    description: "Assumed slippage at a target, in spreads." },
});

export const TRADE_PLAN_RULE_NAMES = Object.freeze(Object.keys(TRADE_PLAN_RULE_SPECS) as Array<keyof TradePlanRules>);

export const DEFAULT_TRADE_PLAN_RULES: Readonly<TradePlanRules> = Object.freeze(
  Object.fromEntries(TRADE_PLAN_RULE_NAMES.map((name) => [name, TRADE_PLAN_RULE_SPECS[name].default])) as TradePlanRules,
);

/**
 * Merge rule overrides over the defaults. An unknown name or a value outside its range is an
 * error, never a silent fallback: a plan must not look as if it used a rule it ignored.
 * `overridden` lists the names whose applied value differs from the default, sorted.
 */
export function resolveTradePlanRules(overrides?: unknown): { applied: TradePlanRules; overridden: string[] } {
  const applied: TradePlanRules = { ...DEFAULT_TRADE_PLAN_RULES };
  const overridden: string[] = [];
  if (overrides === undefined || overrides === null) return { applied, overridden };
  if (typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new Error("rules must be an object of rule names and numbers");
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (!Object.prototype.hasOwnProperty.call(TRADE_PLAN_RULE_SPECS, name)) {
      throw new Error(`unknown trade plan rule: ${name}`);
    }
    if (value === undefined) continue;
    const key = name as keyof TradePlanRules;
    const spec = TRADE_PLAN_RULE_SPECS[key];
    if (
      typeof value !== "number" || !Number.isFinite(value) || value < spec.min || value > spec.max ||
      (spec.integer && !Number.isInteger(value))
    ) {
      throw new Error(`rule ${name} must be ${spec.integer ? "an integer" : "a number"} in [${spec.min}, ${spec.max}]`);
    }
    applied[key] = value;
    if (value !== spec.default) overridden.push(name);
  }
  overridden.sort();
  return { applied, overridden };
}

function planHash(parts: unknown): string {
  return createHash("sha1").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
}

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function pips(distance: number | null, pipSize: number | null | undefined): number | null {
  if (distance === null || !pipSize || !Number.isFinite(pipSize) || pipSize <= 0) return null;
  return Number((distance / pipSize).toFixed(1));
}

function biasOf(higher: HigherTimeframeState[]) {
  const inputs = higher.map((item) => ({
    timeframe: item.timeframe,
    state: item.state,
    weight: item.weight,
    signed: item.state === "bullish" ? item.weight : item.state === "bearish" ? -item.weight : 0,
  }));
  const score = inputs.reduce((sum, item) => sum + item.signed, 0);
  const state = score > 0 ? "bullish" : score < 0 ? "bearish" : "neutral";
  return { state, score, inputs } as const;
}

/** Nearest level strictly beyond `entry` in the trade direction, filtered to those worth drawing. */
function targetCandidates(levels: KeyLevel[], entry: number, direction: PlanDirection, atr: number, rules: TradePlanRules) {
  const distance = atr * rules.target_min_distance_atr;
  return levels
    .filter((level) => (direction === "long" ? level.price > entry + distance : level.price < entry - distance))
    .filter((level) => level.score >= rules.target_min_level_score)
    .sort((left, right) =>
      direction === "long" ? left.price - right.price : right.price - left.price,
    );
}

function confidenceOf(input: {
  state: StructureState;
  freshBreak: boolean;
  conditional: boolean;
  firstTarget: PlanTarget | null;
  riskAtr: number | null;
  biasAligned: boolean | null;
}) {
  const components: Record<string, number> = {
    structure: input.state === "range" ? 8 : 20,
    break: input.freshBreak ? 20 : input.conditional ? 12 : 6,
    target:
      input.firstTarget?.level_score == null
        ? 5
        : input.firstTarget.level_score >= 65
          ? 20
          : input.firstTarget.level_score >= 45
            ? 14
            : 8,
    stop: input.riskAtr === null ? 6 : input.riskAtr <= 3 ? 20 : input.riskAtr <= 5 ? 14 : 6,
    bias: input.biasAligned === null ? 10 : input.biasAligned ? 20 : 4,
  };
  const score = Object.values(components).reduce((sum, value) => sum + value, 0);
  return {
    score,
    label: score >= 75 ? ("strong" as const) : score >= 50 ? ("moderate" as const) : ("weak" as const),
    components,
    disclaimer: "Evidence completeness for this setup, not a probability of profit or an expected return.",
  };
}

/**
 * Structure-derived trade plan: entry, stop and targets on one closed-bar snapshot.
 *
 * The stop is always beyond the swing that would invalidate the idea, never a fixed pip count.
 * Targets are the nearest opposing confirmed levels, and the plan is refused when the first one
 * does not clear the reward/risk floor after costs. Every price of a plan is above zero, as the
 * analysed bars are: a wide stop can put a measured move below it. Nothing here sizes a position
 * unless the caller supplies account equity, and nothing here can place an order.
 */
export function buildTradePlan(input: TradePlanInput): TradePlanResult {
  const { applied: rules, overridden } = resolveTradePlanRules(input.rules);
  // Only the overridden rules enter the plan id, so default plans keep their ids when a rule is added.
  const ruleIdentity = overridden.length === 0
    ? {}
    : { rules: Object.fromEntries(overridden.map((name) => [name, rules[name as keyof TradePlanRules]])) };
  const metadata = getInstrumentMetadata(input.symbol);
  const settings = planSettings(input, rules, metadata);
  const { risk_percent: riskPercent, min_reward_risk: minRr, round_trip_fee_price: roundTripFee } = settings;
  if (!Number.isFinite(riskPercent) || riskPercent <= 0 || riskPercent > 10) {
    throw new Error("risk_percent must be in (0, 10]");
  }
  if (!Number.isFinite(minRr) || minRr < 0 || minRr > 20) throw new Error("min_reward_risk must be in [0, 20]");
  if (!Number.isFinite(roundTripFee) || roundTripFee < 0) throw new Error("round_trip_fee_price must be non-negative");

  const analysis: MarketStructureAnalysis = input.analysis ?? analyzeMarketStructure({
    symbol: input.symbol,
    timeframe: input.timeframe,
    bars: input.bars,
  });
  if (analysis.timeframe !== input.timeframe) {
    throw new Error(`the supplied analysis is for ${analysis.timeframe}, not ${input.timeframe}`);
  }
  if (analysis.history.to !== null && analysis.history.to !== input.bars.at(-1)!.timeIso) {
    throw new Error("the supplied analysis does not end on the last bar of this plan");
  }
  const bars = input.bars;
  const lastBar = bars.at(-1)!;
  const lastClose = lastBar.close;
  const atr = analysis.atr;
  const quote = input.quote ?? null;
  const spread = quote?.spread_price ?? null;
  const maxQuoteAge = settings.max_quote_age_ms;
  const quoteStale = quote?.age_ms == null ? null : quote.age_ms > maxQuoteAge;
  const bias = biasOf(input.higherTimeframes ?? []);
  const warnings: string[] = [];
  if (settings.pip_size === null) warnings.push("pip_size_unavailable");
  // Position sizing independently resolves the currency from this same registry.
  if (settings.account) {
    if (metadata.quote_currency === null) warnings.push("quote_currency_unavailable");
    else if (metadata.quote_currency !== settings.account.quote_currency) warnings.push("quote_currency_mismatch");
  }

  const base = {
    schema_version: "1.0" as const,
    data_use: {
      mode: "analysis_assist_only" as const,
      order_execution: "not_supported" as const,
      automated_trading_decision: "not_permitted" as const,
    },
    settings,
    settings_sha256: canonicalDefinitionHash(settings),
    rules: { applied: rules, overridden },
    snapshot: {
      symbol: input.symbol,
      timeframe: input.timeframe,
      last_bar_at: lastBar.timeIso,
      last_close: lastClose,
      bars_used: bars.length,
      quote,
      quote_stale: quoteStale,
    },
    bias: { ...bias, aligned_with_direction: null as boolean | null },
    structure: {
      state: analysis.swings.state,
      state_basis: analysis.swings.state_basis,
      atr,
      atr_fraction_of_price: atr === null || lastClose === 0 ? null : atr / lastClose,
      latest_break: analysis.breaks.latest === null
        ? null
        : {
            kind: analysis.breaks.latest.kind,
            direction: analysis.breaks.latest.direction,
            level: analysis.breaks.latest.level,
            bars_ago: bars.length - 1 - analysis.breaks.latest.bar_index,
            confirmed_at: analysis.breaks.latest.confirmed_at,
          },
      pending: {
        above: analysis.breaks.pending.above?.price ?? null,
        below: analysis.breaks.pending.below?.price ?? null,
      },
      signature: analysis.signature,
      analysis_quality_issues: analysis.quality_issues,
    },
    warnings,
    evidence: {
      level_ids: analysis.levels.levels.map((level) => level.id),
      swing_ids: analysis.swings.swings.map((swing) => swing.id),
      break_id: analysis.breaks.latest?.id ?? null,
    },
    limitations: [
      "Levels are structural references on one closed-bar snapshot, not broker order prices.",
      "Gaps, slippage, spread widening, swap and financing can exceed the modelled stop scenario.",
      "This is not a recommendation to trade and not evidence of an edge. No order is placed or modified.",
    ],
  };

  const noPlan = (reason: string, detail: string | null, direction: PlanDirection | null = null): TradePlanResult => ({
    ...base,
    plan_id: planHash({ symbol: input.symbol, timeframe: input.timeframe, last: lastBar.time, reason, direction, ...ruleIdentity }),
    status: "no_plan",
    reason,
    reason_detail: detail,
    direction,
    entries: { market: null, limit: null },
    stop: null,
    targets: [],
    risk_reward: {
      gross: null,
      cost_adjusted: null,
      breakeven_win_rate_percent: null,
      bid: quote?.bid ?? null,
      ask: quote?.ask ?? null,
      spread_price: spread,
      assumptions: [],
    },
    size: {
      status: "unavailable",
      entry_used: null,
      quantity: null,
      quantity_unit: "units",
      risk_amount: null,
      risk_percent: riskPercent,
      estimated_loss_at_stop: null,
      reason: "no plan to size",
    },
    invalidation: null,
    confidence: confidenceOf({
      state: analysis.swings.state,
      freshBreak: false,
      conditional: false,
      firstTarget: null,
      riskAtr: null,
      biasAligned: null,
    }),
  });

  if (atr === null || atr <= 0) return noPlan("atr_unavailable", "not enough closed bars for a 14-period ATR");
  if (analysis.swings.state === "range") {
    const fresh = analysis.breaks.latest;
    const freshBars = fresh === null ? null : bars.length - 1 - fresh.bar_index;
    if (fresh === null || freshBars === null || freshBars > rules.range_break_inherit_bars) {
      return noPlan(
        "no_directional_structure",
        `${analysis.swings.state_basis}; no break inside the last ${rules.range_break_inherit_bars} bars to inherit direction from`,
      );
    }
  }

  // Direction: the swing sequence decides it, a very fresh break can supply it from a range.
  const latest = analysis.breaks.latest;
  const barsSinceBreak = latest === null ? null : bars.length - 1 - latest.bar_index;
  let direction: PlanDirection;
  if (analysis.swings.state === "bullish") direction = "long";
  else if (analysis.swings.state === "bearish") direction = "short";
  else direction = latest!.direction === "bullish" ? "long" : "short";

  const oppositeFresh =
    latest !== null && barsSinceBreak !== null && barsSinceBreak <= rules.opposing_break_block_bars &&
    (direction === "long" ? latest.direction === "bearish" : latest.direction === "bullish");
  if (oppositeFresh) {
    return noPlan(
      "fresh_opposing_break",
      `the last closed bars produced a ${latest!.kind} ${latest!.direction}, opposing the ${direction} structure`,
      direction,
    );
  }

  const aligned = bias.state === "neutral" ? null : (bias.state === "bullish") === (direction === "long");
  if (aligned === false && input.allowCounterBias !== true) {
    return noPlan(
      "counter_higher_timeframe_bias",
      `1h/4h bias is ${bias.state}; pass allow_counter_bias to plan against it`,
      direction,
    );
  }
  base.bias.aligned_with_direction = aligned;

  const sameDirectionBreak =
    latest !== null && (latest.direction === "bullish" ? "long" : "short") === direction ? latest : null;
  const freshBreak = sameDirectionBreak !== null && barsSinceBreak !== null && barsSinceBreak <= rules.fresh_break_bars;
  const breakLevel = sameDirectionBreak?.level ?? (direction === "long" ? base.structure.pending.above : base.structure.pending.below);
  if (breakLevel === null || breakLevel === undefined) {
    return noPlan(
      "no_structural_reference",
      `no confirmed ${direction === "long" ? "swing high above" : "swing low below"} price to break or retest`,
      direction,
    );
  }

  const stopSwing = direction === "long" ? analysis.swings.last_low : analysis.swings.last_high;
  if (stopSwing === null) {
    return noPlan("no_swing_for_stop", `no confirmed ${direction === "long" ? "swing low" : "swing high"} to invalidate`, direction);
  }
  if (direction === "long" ? stopSwing.price >= lastClose : stopSwing.price <= lastClose) {
    return noPlan(
      "structure_already_invalidated",
      `price is already beyond the last confirmed ${direction === "long" ? "swing low" : "swing high"} at ${stopSwing.price}`,
      direction,
    );
  }

  const buffer = Math.max(atr * rules.stop_buffer_atr, spread ?? 0);
  const stopPrice = direction === "long" ? stopSwing.price - buffer : stopSwing.price + buffer;
  if (stopPrice <= 0) {
    return noPlan("invalid_stop_geometry", `the stop would be ${stopPrice.toFixed(5)}, at or below zero`, direction);
  }

  // Entry: market only once the break is fact; otherwise a limit at the level that would confirm it.
  const brokeAlready = direction === "long" ? lastClose > breakLevel : lastClose < breakLevel;
  const chaseDistance = atr * rules.chase_atr;
  const chase =
    direction === "long" ? lastClose > breakLevel + chaseDistance : lastClose < breakLevel - chaseDistance;

  const entryOf = (style: "market" | "limit", price: number, basis: string, trigger: string | null): PlanEntry | null => {
    const riskDistance = direction === "long" ? price - stopPrice : stopPrice - price;
    if (!Number.isFinite(riskDistance) || riskDistance <= 0) return null;
    return {
      style,
      price,
      basis,
      trigger,
      risk_distance: riskDistance,
      stop_distance_pips: pips(riskDistance, settings.pip_size),
      chase: style === "market" ? chase : false,
    };
  };

  const marketEntry = brokeAlready
    ? entryOf("market", lastClose, "last closed bar close, after the break", null)
    : null;
  const limitPrice = breakLevel;
  const retestEntry =
    direction === "long"
      ? limitPrice < lastClose ? entryOf("limit", limitPrice, "retest of the broken swing high", null) : null
      : limitPrice > lastClose ? entryOf("limit", limitPrice, "retest of the broken swing low", null) : null;
  const conditionalEntry = brokeAlready
    ? null
    : entryOf(
        "limit",
        breakLevel,
        direction === "long"
          ? "breakout entry at the unbroken swing high"
          : "breakout entry at the unbroken swing low",
        direction === "long"
          ? `requires a ${input.timeframe} close above ${breakLevel}`
          : `requires a ${input.timeframe} close below ${breakLevel}`,
      );

  // The retest sits nearer the stop than the market entry, so it needs the noise check of its own.
  const minimumRisk = Math.max(atr * rules.min_stop_atr, (spread ?? 0) * rules.min_stop_spreads);
  const retestInsideNoise = retestEntry !== null && retestEntry.risk_distance < minimumRisk;
  const limitEntry = retestInsideNoise ? null : retestEntry;

  const primary = marketEntry ?? limitEntry ?? conditionalEntry;
  if (primary === null) {
    return noPlan(
      "no_valid_entry",
      "the structural entry would sit at or beyond the invalidation level",
      direction,
    );
  }
  const riskDistance = primary.risk_distance;
  const riskAtr = riskDistance / atr;
  if (riskDistance < minimumRisk) {
    return noPlan(
      "stop_inside_noise",
      `stop distance ${riskDistance.toFixed(5)} is below ${rules.min_stop_atr} ATR ` +
        `(${(atr * rules.min_stop_atr).toFixed(5)}) or ${rules.min_stop_spreads} spreads`,
      direction,
    );
  }
  if (riskAtr > rules.max_stop_atr) {
    warnings.push(`stop_wide:${riskAtr.toFixed(1)}_atr`);
  }
  if (chase) warnings.push("market_entry_chasing_extension");
  if (retestInsideNoise) warnings.push("retest_limit_omitted_stop_inside_noise");

  const candidates = targetCandidates(analysis.levels.levels, primary.price, direction, atr, rules);
  const picked: KeyLevel[] = [];
  for (const candidate of candidates) {
    if (picked.length >= 2) break;
    const previous = picked.at(-1);
    if (previous !== undefined && Math.abs(candidate.price - previous.price) < atr * rules.target_min_separation_atr) continue;
    picked.push(candidate);
  }

  const targetPrice = (level: KeyLevel | null, fallbackR: number): { price: number; basis: string; level: KeyLevel | null } => {
    if (level !== null) {
      return {
        price: level.price,
        basis: `${level.side} level, score ${level.score}, ${level.touch_episodes} touch episode(s)`,
        level,
      };
    }
    const price = direction === "long" ? primary.price + riskDistance * fallbackR : primary.price - riskDistance * fallbackR;
    return { price, basis: `${fallbackR}R measured-move fallback: no qualifying structural level`, level: null };
  };

  const tp1 = targetPrice(picked[0] ?? null, rules.fallback_target_r);
  const tp2 = picked[1] !== undefined
    ? targetPrice(picked[1], 3)
    : {
        price: direction === "long" ? tp1.price + (tp1.price - primary.price) : tp1.price - (primary.price - tp1.price),
        basis: "equal extension of the tp1 move: no second structural level",
        level: null,
      };

  if (!Number.isFinite(tp1.price) || (direction === "long" ? tp1.price <= primary.price : tp1.price >= primary.price)) {
    return noPlan("invalid_target_geometry", "tp1 does not sit beyond the entry in the trade direction", direction);
  }
  if (tp1.price <= 0) {
    return noPlan(
      "invalid_target_geometry",
      `tp1 would be ${tp1.price.toFixed(5)}, at or below zero, with the stop ${riskAtr.toFixed(1)} ATR from the entry`,
      direction,
    );
  }
  const secondTarget = tp2.price > 0;
  if (!secondTarget) warnings.push("second_target_omitted_not_above_zero");

  const toTarget = (label: "tp1" | "tp2", target: { price: number; basis: string; level: KeyLevel | null }, allocation: number): PlanTarget => {
    const reward = direction === "long" ? target.price - primary.price : primary.price - target.price;
    // TP1's fallback was specified in R. Inverting its floating-point price can
    // move an exact match below the floor, or a genuinely lower value onto it.
    const grossR = label === "tp1" && target.level === null ? rules.fallback_target_r : reward / riskDistance;
    let costAdjusted: number | null = null;
    let profitable: boolean | null = null;
    if (quote !== null) {
      try {
        const modelled = computeCostAdjustedRiskReward({
          symbol: input.symbol,
          direction,
          price_basis: "bid",
          price_unit: "native_price",
          entry_price: primary.price,
          stop_price: stopPrice,
          target_price: target.price,
          bid: quote.bid,
          ask: quote.ask,
          entry_slippage_price: primary.style === "market" ? quote.spread_price * rules.entry_slippage_spreads : 0,
          stop_slippage_price: quote.spread_price * rules.stop_slippage_spreads,
          target_slippage_price: quote.spread_price * rules.target_slippage_spreads,
          round_trip_fee_price: roundTripFee,
        });
        const { stop_round_trip_price, target_round_trip_price } = modelled.costs;
        costAdjusted = stop_round_trip_price === 0 && target_round_trip_price === 0
          ? grossR : modelled.net.reward_to_risk;
        profitable = modelled.net.target_profitable_after_costs;
      } catch {
        costAdjusted = null;
      }
    }
    return {
      label,
      price: target.price,
      basis: target.basis,
      level_id: target.level?.id ?? null,
      level_score: target.level?.score ?? null,
      distance_pips: pips(Math.abs(target.price - primary.price), settings.pip_size),
      r_multiple: grossR,
      cost_adjusted_r: costAdjusted,
      profitability_after_costs: profitable,
      allocation_percent: allocation,
    };
  };

  const rawTargets = secondTarget
    ? [toTarget("tp1", tp1, 50), toTarget("tp2", tp2, 50)]
    : [toTarget("tp1", tp1, 100)];
  const firstRr = rawTargets[0].cost_adjusted_r ?? rawTargets[0].r_multiple ?? 0;
  if (firstRr < minRr) {
    return noPlan(
      "first_target_below_min_reward_risk",
      `tp1 ${rawTargets[0].price} is ${firstRr}R${rawTargets[0].cost_adjusted_r === null ? " gross" : " after costs"}, below the ${minRr}R floor`,
      direction,
    );
  }

  // Only round for the response, after evaluating the floor.
  const targets = rawTargets.map((target) => ({
    ...target,
    r_multiple: target.r_multiple === null ? null : Number(target.r_multiple.toFixed(3)),
    cost_adjusted_r: target.cost_adjusted_r === null ? null : Number(target.cost_adjusted_r.toFixed(3)),
  }));
  const stopAtr = riskDistance / atr;
  const confidence = confidenceOf({
    state: analysis.swings.state,
    freshBreak,
    conditional: !brokeAlready,
    firstTarget: targets[0],
    riskAtr: stopAtr,
    biasAligned: aligned,
  });

  if (quote === null) warnings.push("quote_unavailable_costs_not_adjusted");
  if (quoteStale === true) warnings.push("quote_stale");
  if (spread !== null && spread / riskDistance > 0.15) warnings.push("spread_is_large_fraction_of_stop");
  if (atr / lastClose < 0.0005) warnings.push("low_volatility_relative_to_price");
  // Compare the actual prices, independently of pip metadata and display rounding.
  if (direction === "long" ? targets[0].price < primary.price + atr : targets[0].price > primary.price - atr) {
    warnings.push("first_target_within_one_atr");
  }
  if (!brokeAlready) warnings.push("conditional_requires_break_close");

  let size: TradePlanResult["size"] = {
    status: "unavailable",
    entry_used: null,
    quantity: null,
    quantity_unit: "units",
    risk_amount: null,
    risk_percent: riskPercent,
    estimated_loss_at_stop: null,
    reason: "account_equity_not_supplied",
  };
  if (input.account) {
    try {
      if (metadata.quote_currency === null || settings.account?.quote_currency !== metadata.quote_currency
        || settings.account.currency !== metadata.quote_currency) {
        size = {
          ...size,
          reason: "quote_to_account_conversion_not_available",
        };
      } else {
        const sized = computePositionSize({
          symbol: input.symbol,
          account_currency: input.account.currency,
          account_equity: input.account.equity,
          risk_percent: riskPercent,
          entry_price: primary.price,
          stop_price: stopPrice,
          round_trip_cost_price_per_unit: spread ?? 0,
          quantity_step: input.account.quantity_step,
          minimum_quantity: input.account.minimum_quantity,
        });
        size = {
          status: "computed",
          entry_used: primary.price,
          quantity: sized.quantity,
          quantity_unit: "units",
          risk_amount: Number(((input.account.equity * riskPercent) / 100).toFixed(2)),
          risk_percent: riskPercent,
          estimated_loss_at_stop: sized.estimated_loss_at_stop,
          reason: null,
        };
        if (sized.quantity === null) size.reason = "position_size_rejected_by_constraints";
      }
    } catch (err) {
      size = { ...size, reason: err instanceof Error ? err.message : "position_size_failed" };
    }
  }

  const breakeven = targets[0].cost_adjusted_r === null || targets[0].cost_adjusted_r <= 0
    ? null
    : Number((100 / (1 + targets[0].cost_adjusted_r)).toFixed(1));

  const result: TradePlanResult = {
    ...base,
    plan_id: planHash({
      symbol: input.symbol,
      timeframe: input.timeframe,
      last: lastBar.time,
      direction,
      entries: [marketEntry?.price ?? null, limitEntry?.price ?? null, conditionalEntry?.price ?? null],
      stop: stopPrice,
      targets: targets.map((target) => target.price),
      ...ruleIdentity,
    }),
    status: brokeAlready ? "plan" : "conditional",
    reason: null,
    reason_detail: null,
    direction,
    entries: { market: marketEntry, limit: limitEntry ?? conditionalEntry },
    stop: {
      price: stopPrice,
      basis: `${direction === "long" ? "below" : "above"} confirmed ${direction === "long" ? "swing low" : "swing high"} ${stopSwing.price} plus ${buffer.toFixed(5)} buffer`,
      swing_id: stopSwing.id,
      atr_multiple: Number(stopAtr.toFixed(2)),
      distance_pips: pips(riskDistance, settings.pip_size),
    },
    targets,
    risk_reward: {
      gross: targets[0].r_multiple,
      cost_adjusted: targets[0].cost_adjusted_r,
      breakeven_win_rate_percent: breakeven,
      bid: quote?.bid ?? null,
      ask: quote?.ask ?? null,
      spread_price: spread,
      assumptions: [
        "Targets are priced at the level itself, not at the first touch of a zone.",
        `Cost-adjusted R uses the supplied bid/ask with entry slippage ${rules.entry_slippage_spreads} spread ` +
          `(market entries only), stop ${rules.stop_slippage_spreads} spread, target ${rules.target_slippage_spreads} spread.`,
        "Breakeven win rate is cost-adjusted tp1 R only; it ignores tp2 and partial-fill behaviour.",
      ],
    },
    size,
    invalidation: {
      price: stopPrice,
      condition: `close ${direction === "long" ? "below" : "above"} ${stopPrice.toFixed(5)}`,
      structural_condition:
        direction === "long"
          ? `a closed bar back below the broken level ${breakLevel} weakens the thesis before the stop`
          : `a closed bar back above the broken level ${breakLevel} weakens the thesis before the stop`,
    },
    confidence,
    warnings: [...new Set(warnings)],
  };
  return result;
}
