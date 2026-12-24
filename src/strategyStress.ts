import { z } from "zod";
import { firstBarrier, verifyPathArtifact, type PathLedger } from "./backtestLedger.js";
import { exact, account, pathPricing, pathCostsSchema } from "./strategyCostStress.js";
import { createHash } from "node:crypto";
import { closedTradeEquityDrawdown, sequenceEquityDrawdown } from "./closedTradeEquity.js";
import type { StrategyLedgerTrade, StrategyTradeLedger } from "./tradingview.js";

export type StrategyStressScenario =
  | { scenarioId: string; kind: "additional_cost_per_trade"; value: number }
  | { scenarioId: string; kind: "commission_multiplier"; value: number }
  | { scenarioId: string; kind: "start_shift_bars"; value: number };

export interface StrategyStressInput {
  ledger: StrategyTradeLedger;
  evaluationFrom: string;
  evaluationTo: string;
  timeframe: string;
  minimumTrades: number;
  scenarios: StrategyStressScenario[];
  bootstrap: { seed: string; iterations: number; failureNetProfit: number } | null;
}

export interface StrategyRerunStressInput {
  baselineLedger: StrategyTradeLedger;
  evaluationFrom: string;
  evaluationTo: string;
  timeframe: string;
  minimumTrades: number;
  scenarios: Array<{
    scenarioId: string;
    ledger: StrategyTradeLedger | null;
    collectionIssue?: string | null;
  }>;
}

type StressTrade = { profit: number; commission: number | null; exitTime: number; exitPrice: number | null };

const parseTime = (value: string, label: string): number => {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    throw new Error(`${label} must be a canonical ISO timestamp`);
  }
  return parsed;
};

function resolutionMilliseconds(value: string): number {
  const match = value.toUpperCase().match(/^(\d*)([SHDW]?)$/);
  if (!match) throw new Error(`strategy stress does not support timeframe ${JSON.stringify(value)}`);
  const count = Number(match[1] || "1");
  const multiplier = match[2] === "S" ? 1_000
    : match[2] === "H" ? 3_600_000
      : match[2] === "D" ? 86_400_000
        : match[2] === "W" ? 604_800_000
          : 60_000;
  return count * multiplier;
}

/**
 * `exit_time` is the ledger's own sequence: closed-trade equity in the order trades closed. A bootstrap sample is a new
 * sequence, so it is taken as drawn.
 */
function metrics(trades: StressTrade[], drawdownOrder: "exit_time" | "as_drawn" = "exit_time") {
  const profits = trades.map((trade) => trade.profit);
  const gains = profits.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const losses = -profits.filter((value) => value < 0).reduce((sum, value) => sum + value, 0);
  const maximumDrawdown = drawdownOrder === "as_drawn" ? sequenceEquityDrawdown(profits) : closedTradeEquityDrawdown(trades)!;
  const netProfit = profits.reduce((sum, value) => sum + value, 0);
  return {
    totalTrades: profits.length,
    expectancy: profits.length === 0 ? null : netProfit / profits.length,
    netProfit,
    profitFactor: losses === 0 ? (gains > 0 ? null : 0) : gains / losses,
    winRate: profits.length === 0 ? null : profits.filter((value) => value > 0).length / profits.length,
    maxClosedTradeEquityDrawdown: maximumDrawdown,
  };
}

function quantile(values: number[], probability: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function seededRandom(seed: string): () => number {
  let state = createHash("sha256").update(seed, "utf8").digest().readUInt32LE(0) || 0x6d2b79f5;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function degradation(baseline: ReturnType<typeof metrics>, stressed: ReturnType<typeof metrics>) {
  const relative = (base: number | null, value: number | null) =>
    base === null || value === null || base === 0 ? null : (value - base) / Math.abs(base);
  return {
    expectancy: relative(baseline.expectancy, stressed.expectancy),
    netProfit: relative(baseline.netProfit, stressed.netProfit),
    profitFactor: relative(baseline.profitFactor, stressed.profitFactor),
  };
}

function windowTrades(ledger: StrategyTradeLedger, from: number, to: number) {
  const included: Array<StrategyLedgerTrade & { entry: NonNullable<StrategyLedgerTrade["entry"]>; exit: NonNullable<StrategyLedgerTrade["exit"]> }> = [];
  const excluded = { openTrades: 0, missingTimestamps: 0, crossingStart: 0, crossingEnd: 0 };
  for (const trade of ledger.trades) {
    if (trade.status !== "closed") { excluded.openTrades += 1; continue; }
    if (trade.entry?.time === null || trade.entry?.time === undefined ||
        trade.exit?.time === null || trade.exit?.time === undefined) {
      excluded.missingTimestamps += 1; continue;
    }
    if (trade.entry.time < from && trade.exit.time >= from) { excluded.crossingStart += 1; continue; }
    if (trade.entry.time < to && trade.exit.time >= to) { excluded.crossingEnd += 1; continue; }
    if (trade.entry.time >= from && trade.exit.time < to) included.push(trade as typeof included[number]);
  }
  return { included, excluded };
}

function evaluateLedgerWindow(input: {
  ledger: StrategyTradeLedger;
  evaluationFrom: string;
  evaluationTo: string;
  minimumTrades: number;
}) {
  if (!Number.isInteger(input.minimumTrades) || input.minimumTrades < 1) {
    throw new Error("minimumTrades must be a positive integer");
  }
  const from = parseTime(input.evaluationFrom, "evaluation_from");
  const to = parseTime(input.evaluationTo, "evaluation_to");
  if (from >= to) throw new Error("evaluation_to must be after evaluation_from");
  const ledgerFrom = input.ledger.dateRange?.from
    ? parseTime(input.ledger.dateRange.from, "ledger.dateRange.from")
    : null;
  const ledgerTo = input.ledger.dateRange?.to
    ? parseTime(input.ledger.dateRange.to, "ledger.dateRange.to")
    : null;
  const blockers = [
    ...(!input.ledger.complete ? ["ledger_incomplete"] : []),
    ...(input.ledger.countMatchesSummary === false ? ["report_trade_count_mismatch"] : []),
    ...input.ledger.qualityIssues.map((issue) => `ledger_quality:${issue}`),
    ...(ledgerFrom === null || ledgerTo === null || ledgerFrom > from || ledgerTo < to
      ? ["ledger_date_range_does_not_cover_evaluation"]
      : []),
  ];
  const selected = windowTrades(input.ledger, from, to);
  const trades: StressTrade[] = [];
  if (selected.included.some((trade) => typeof trade.profit !== "number" || !Number.isFinite(trade.profit))) {
    blockers.push("included_trade_profit_unavailable");
  } else {
    trades.push(...selected.included.map((trade) => ({ profit: trade.profit!, commission: trade.commission, exitTime: trade.exit.time!, exitPrice: trade.exit.price })));
  }
  if (trades.length < input.minimumTrades) blockers.push("minimum_trade_count_not_met");
  return {
    status: blockers.length === 0 ? "complete" as const : "not_evaluable" as const,
    blockers: [...new Set(blockers)],
    window: { from: input.evaluationFrom, to: input.evaluationTo },
    from,
    to,
    trades,
    metrics: blockers.length === 0 ? metrics(trades) : null,
    excluded: selected.excluded,
  };
}

export function evaluateStrategyStress(input: StrategyStressInput) {
  if (input.scenarios.length < 1 || input.scenarios.length > 20) throw new Error("strategy stress requires 1 to 20 scenarios");
  if (new Set(input.scenarios.map((scenario) => scenario.scenarioId)).size !== input.scenarios.length) {
    throw new Error("strategy stress scenario ids must be unique");
  }
  for (const scenario of input.scenarios) {
    if (!Number.isFinite(scenario.value)) throw new Error(`scenario ${scenario.scenarioId} value must be finite`);
    if (scenario.kind === "additional_cost_per_trade" && scenario.value < 0) throw new Error("additional cost must be non-negative");
    if (scenario.kind === "commission_multiplier" && scenario.value < 1) throw new Error("commission multiplier must be at least one");
    if (scenario.kind === "start_shift_bars" && (!Number.isInteger(scenario.value) || scenario.value < 1 || scenario.value > 100)) {
      throw new Error("start shift bars must be an integer from 1 to 100");
    }
  }
  if (input.bootstrap !== null &&
      (!Number.isInteger(input.bootstrap.iterations) || input.bootstrap.iterations < 100 || input.bootstrap.iterations > 10_000 ||
       input.bootstrap.seed.length < 1 || input.bootstrap.seed.length > 128 || !Number.isFinite(input.bootstrap.failureNetProfit))) {
    throw new Error("invalid bootstrap contract");
  }
  const baseline = evaluateLedgerWindow(input);
  if (baseline.status === "not_evaluable") {
    return { status: "not_evaluable" as const, methodologyVersion: "ledger_stress_v2" as const,
      blockers: baseline.blockers, baseline: null, scenarios: [], distribution: null, bootstrap: null };
  }

  const { from, to, trades: baselineTrades, excluded } = baseline;
  const baselineMetrics = baseline.metrics!;
  const timeframeMs = resolutionMilliseconds(input.timeframe);
  const scenarioResults = input.scenarios.map((scenario) => {
    let adjusted: StressTrade[] | null = null;
    let reason: string | null = null;
    let scenarioExcluded = excluded;
    if (scenario.kind === "additional_cost_per_trade") {
      adjusted = baselineTrades.map((trade) => ({ ...trade, profit: trade.profit - scenario.value }));
    } else if (scenario.kind === "commission_multiplier") {
      if (baselineTrades.some((trade) => trade.commission === null)) reason = "trade_commission_unavailable";
      else adjusted = baselineTrades.map((trade) => ({ ...trade,
        profit: trade.profit - trade.commission! * (scenario.value - 1) }));
    } else {
      const shifted = windowTrades(input.ledger, from + scenario.value * timeframeMs, to);
      scenarioExcluded = shifted.excluded;
      if (shifted.included.some((trade) => typeof trade.profit !== "number" || !Number.isFinite(trade.profit))) {
        reason = "included_trade_profit_unavailable";
      } else if (shifted.included.length < input.minimumTrades) {
        reason = "minimum_trade_count_not_met";
      } else {
        adjusted = shifted.included.map((trade) => ({ profit: trade.profit!, commission: trade.commission, exitTime: trade.exit.time!, exitPrice: trade.exit.price }));
      }
    }
    if (adjusted === null) return { ...scenario, status: "not_evaluable" as const, reason, metrics: null, degradation: null, excluded: scenarioExcluded };
    const scenarioMetrics = metrics(adjusted);
    return { ...scenario, status: "complete" as const, reason: null, metrics: scenarioMetrics,
      degradation: degradation(baselineMetrics, scenarioMetrics), excluded: scenarioExcluded };
  });
  const evaluable = scenarioResults.filter((scenario) => scenario.metrics !== null);
  const distributionFor = (key: "expectancy" | "netProfit" | "profitFactor" | "maxClosedTradeEquityDrawdown") => {
    const values = evaluable.map((scenario) => scenario.metrics![key]).filter((value): value is number => value !== null);
    const minimum = values.length ? Math.min(...values) : null;
    const maximum = values.length ? Math.max(...values) : null;
    return { minimum, median: quantile(values, 0.5), maximum,
      worst: key === "maxClosedTradeEquityDrawdown" ? maximum : minimum };
  };
  const deterministicDistribution = {
    evaluableScenarios: evaluable.length,
    totalScenarios: scenarioResults.length,
    failureRate: evaluable.length === 0 ? null : evaluable.filter((scenario) => scenario.metrics!.netProfit <= 0).length / evaluable.length,
    expectancy: distributionFor("expectancy"),
    netProfit: distributionFor("netProfit"),
    profitFactor: distributionFor("profitFactor"),
    maxClosedTradeEquityDrawdown: distributionFor("maxClosedTradeEquityDrawdown"),
  };

  let bootstrap = null;
  if (input.bootstrap !== null) {
    const random = seededRandom(input.bootstrap.seed);
    const samples: Array<ReturnType<typeof metrics>> = [];
    for (let iteration = 0; iteration < input.bootstrap.iterations; iteration += 1) {
      const sampled = Array.from({ length: baselineTrades.length }, () =>
        baselineTrades[Math.floor(random() * baselineTrades.length)]);
      samples.push(metrics(sampled, "as_drawn"));
    }
    const summarize = (key: "expectancy" | "netProfit" | "profitFactor" | "maxClosedTradeEquityDrawdown") => {
      const values = samples.map((sample) => sample[key]).filter((value): value is number => value !== null);
      return { p05: quantile(values, 0.05), median: quantile(values, 0.5), p95: quantile(values, 0.95), worst: values.length ? (key === "maxClosedTradeEquityDrawdown" ? Math.max(...values) : Math.min(...values)) : null };
    };
    bootstrap = {
      seed: input.bootstrap.seed,
      iterations: input.bootstrap.iterations,
      failureNetProfit: input.bootstrap.failureNetProfit,
      failureRate: samples.filter((sample) => sample.netProfit <= input.bootstrap!.failureNetProfit).length / samples.length,
      expectancy: summarize("expectancy"), netProfit: summarize("netProfit"),
      profitFactor: summarize("profitFactor"), maxClosedTradeEquityDrawdown: summarize("maxClosedTradeEquityDrawdown"),
    };
  }
  return {
    status: scenarioResults.every((scenario) => scenario.status === "complete") ? "complete" as const : "partial" as const,
    methodologyVersion: "ledger_stress_v2" as const,
    blockers: [],
    baseline: { window: baseline.window, metrics: baselineMetrics, excluded },
    scenarios: scenarioResults,
    distribution: deterministicDistribution,
    bootstrap,
  };
}

export function evaluateStrategyRerunStress(input: StrategyRerunStressInput) {
  if (input.scenarios.length < 1 || input.scenarios.length > 8) {
    throw new Error("strategy rerun stress requires 1 to 8 scenarios");
  }
  if (new Set(input.scenarios.map((scenario) => scenario.scenarioId)).size !== input.scenarios.length) {
    throw new Error("strategy rerun stress scenario ids must be unique");
  }

  const evaluateLedger = (ledger: StrategyTradeLedger) => evaluateLedgerWindow({
    ledger,
    evaluationFrom: input.evaluationFrom,
    evaluationTo: input.evaluationTo,
    minimumTrades: input.minimumTrades,
  });
  const baselineEvaluation = evaluateLedger(input.baselineLedger);
  if (baselineEvaluation.status === "not_evaluable") {
    return {
      status: "not_evaluable" as const,
      methodologyVersion: "strategy_rerun_stress_v2" as const,
      blockers: baselineEvaluation.blockers,
      baseline: null,
      scenarios: [],
      distribution: null,
    };
  }

  const baselineMetrics = baselineEvaluation.metrics!;
  const scenarioResults = input.scenarios.map((scenario) => {
    if (scenario.ledger === null) {
      return {
        scenarioId: scenario.scenarioId,
        status: "not_evaluable" as const,
        blockers: [scenario.collectionIssue ?? "ledger_collection_incomplete"],
        ledgerId: null,
        metrics: null,
        degradation: null,
        excluded: null,
      };
    }
    const evaluated = evaluateLedger(scenario.ledger);
    if (evaluated.status === "not_evaluable") {
      return {
        scenarioId: scenario.scenarioId,
        status: "not_evaluable" as const,
        blockers: evaluated.blockers,
        ledgerId: scenario.ledger.ledgerId,
        metrics: null,
        degradation: null,
        excluded: null,
      };
    }
    return {
      scenarioId: scenario.scenarioId,
      status: "complete" as const,
      blockers: [] as string[],
      ledgerId: scenario.ledger.ledgerId,
      metrics: evaluated.metrics!,
      degradation: degradation(baselineMetrics, evaluated.metrics!),
      excluded: evaluated.excluded,
    };
  });
  const evaluable = scenarioResults.filter((scenario) => scenario.metrics !== null);
  const distributionFor = (
    key: "expectancy" | "netProfit" | "profitFactor" | "maxClosedTradeEquityDrawdown",
  ) => {
    const values = evaluable
      .map((scenario) => scenario.metrics![key])
      .filter((value): value is number => value !== null);
    const minimum = values.length ? Math.min(...values) : null;
    const maximum = values.length ? Math.max(...values) : null;
    return {
      minimum,
      median: quantile(values, 0.5),
      maximum,
      worst: key === "maxClosedTradeEquityDrawdown" ? maximum : minimum,
    };
  };

  return {
    status: scenarioResults.every((scenario) => scenario.status === "complete")
      ? "complete" as const
      : "partial" as const,
    methodologyVersion: "strategy_rerun_stress_v2" as const,
    blockers: [],
    baseline: {
      ledgerId: input.baselineLedger.ledgerId,
      window: baselineEvaluation.window,
      metrics: baselineMetrics,
      excluded: baselineEvaluation.excluded,
    },
    scenarios: scenarioResults,
    distribution: {
      evaluableScenarios: evaluable.length,
      totalScenarios: scenarioResults.length,
      failureRate: evaluable.length === 0
        ? null
        : evaluable.filter((scenario) => scenario.metrics!.netProfit <= 0).length / evaluable.length,
      expectancy: distributionFor("expectancy"),
      netProfit: distributionFor("netProfit"),
      profitFactor: distributionFor("profitFactor"),
      maxClosedTradeEquityDrawdown: distributionFor("maxClosedTradeEquityDrawdown"),
    },
  };
}

// Offline exit comparison on immutable M1 evidence. All P&L is in integer minor units.
const positiveInt = z.number().int().positive();
const multipleR = z.number().positive().max(100).multipleOf(0.000001);
const exitPolicy = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,48}$/).refine(id => id !== "recorded"),
  takeProfitR: multipleR.optional(),
  maxHoldingMinutes: positiveInt.max(1440),
  protection: z.strictObject({triggerR:multipleR, stopR:z.number().min(0).max(100).multipleOf(0.000001)})
    .refine(p=>p.stopR<p.triggerR,"protection stop must be below trigger").optional(),
  partial: z.strictObject({targetR:multipleR,percent:positiveInt.max(99)}).optional(),
  trailing: z.strictObject({triggerR:multipleR, distanceR:multipleR}).optional(),
}).refine(p=>!p.takeProfitR || [p.protection,p.trailing].every(x=>!x || x.triggerR<p.takeProfitR!),
  "activation must precede take profit").refine(p=>!p.takeProfitR || !p.partial || p.partial.targetR<p.takeProfitR,
  "partial must precede take profit");
const comparison = z.strictObject({
  artifactId: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  account: z.strictObject({
    currency: z.string().regex(/^[A-Z]{3}$/), moneyDecimals: z.number().int().min(0).max(8),
    initialBalanceMinor: positiveInt, lotUnits: positiveInt, minimumLots: positiveInt,
    tickValuePerLotMinor: positiveInt, marginPerLotMinor: positiveInt,
  }),
  costs: pathCostsSchema.default({commissionMinorPerLotPerSide:0}),
  limit: positiveInt.max(50).default(10),
  offset: z.number().int().min(0).max(9999).default(0),
});
const policies = z.array(exitPolicy).max(7).refine(xs => new Set(xs.map(x => x.id)).size === xs.length,
  "duplicate exit policy");
export const exitPoliciesSchema = comparison.extend({policies:policies.min(1)});

type Policy = z.infer<typeof exitPolicy>;
type Recorded = PathLedger["trades"][number];
type Trade = Recorded | NonNullable<PathLedger["signalEvidence"]>["additionalSignals"][number];
type Fill = { time:number; ticks:number; lots:number; reason:string };
type Account = z.infer<typeof comparison>["account"];
type Price = ReturnType<typeof pathPricing>;

function pathIndex(data: PathLedger) {
  const index = new Map(data.bars.map(b=>[b[0],b]));
  let budget = 2_000_000;
  return (time:number) => {
    if (--budget < 0) throw Error("simulation scan limit exceeded");
    return index.get(time);
  };
}

// Touches require a whole tick at or beyond the requested distance.
function distance(risk:number, r:number) {
  return Number((BigInt(risk)*BigInt(Math.round(r*1e6))+999999n)/1000000n);
}

function partialSize(policy:Policy|undefined,lots:number,minimum:number) {
  if (!policy?.partial) return 0;
  const size=Number(BigInt(lots)*BigInt(policy.partial.percent)/100n);
  return size>=minimum && lots-size>=minimum ? size : 0;
}

function exits(t:Trade, lots:number, partialLots:number, policy:Policy | undefined, read:ReturnType<typeof pathIndex>, until = Infinity): Fill[] | string {
  if (!policy) {
    if (!("exitTime" in t)) return "missing_recorded_exit";
    if (!read(t.exitTime)) return "missing_exit";
    return [{time:t.exitTime,ticks:t.exitTicks,lots,reason:"recorded"}];
  }
  const side = t.direction === "long" ? 1 : -1;
  const risk = Math.abs(t.entryTicks-t.initialStopTicks);
  const target = policy.takeProfitR ? distance(risk,policy.takeProfitR) : Infinity;
  const fills:Fill[]=[];
  let partialTarget=partialLots ? distance(risk,policy.partial!.targetR) : Infinity;
  if (partialLots && partialTarget>=target) return "targets_collapse_on_tick_grid";
  let stop = -risk, stopReason="stop";
  const lock = policy.protection, trail = policy.trailing;
  const lockTrigger = lock ? distance(risk,lock.triggerR) : Infinity;
  // Round a locked stop down, so we never promise more than the specified level.
  const lockStop = lock ? Number(BigInt(risk)*BigInt(Math.round(lock.stopR*1e6))/1000000n) : 0;
  const trailTrigger = trail ? distance(risk,trail.triggerR) : Infinity;
  const trailWidth = trail ? distance(risk,trail.distanceR) : 0;
  for (let i=0; i<policy.maxHoldingMinutes; i++) {
    const time = t.entryTime+i*60;
    if (time>=until) return "outside_signal_window";
    const bar = read(time);
    if (!bar) return "missing_minute";
    const relative = (ticks:number) => (ticks-t.entryTicks)*side;
    const open = relative(bar[1]), high = relative(bar[side===1?2:3]), low = relative(bar[side===1?3:2]);
    // A partial limit filled at the open is known even if the rest of the bar is ambiguous.
    if (partialTarget !== Infinity) {
      const first = firstBarrier(open,high,low,partialTarget,stop);
      if (first==="ambiguous") return "ambiguous_minute";
      if (first==="tp_first") {
        fills.push({time,ticks:t.entryTicks+side*Math.max(partialTarget,open),lots:partialLots,reason:"partial"});
        lots-=partialLots;
        partialTarget=Infinity;
      }
    }
    const first = firstBarrier(open,high,low,target,stop);
    if (first==="ambiguous") return "ambiguous_minute";
    if (first==="sl_first")
      return [...fills,{time,ticks:t.entryTicks+side*Math.min(stop,open),lots,reason:stopReason}];
    if (first==="tp_first")
      return [...fills,{time,ticks:t.entryTicks+side*Math.max(target,open),lots,reason:"take_profit"}];
    if (i+1===policy.maxHoldingMinutes) return [...fills,{time,ticks:bar[4],lots,reason:"time"}];
    if (high>=lockTrigger && lockStop>stop) {
      stop=lockStop;
      stopReason=lockStop===0 ? "break_even" : "protection";
    }
    if (high>=trailTrigger && high-trailWidth>stop) {
      stop=high-trailWidth;
      stopReason="trailing";
    }
  }
  throw Error("missing time exit");
}

function book(t:Trade, lots:number, fills:Fill[], a:Account, price:Price) {
  const short = t.direction==="short";
  const entryCost = price(t.entryTime,t.entryTicks,short);
  let remaining=lots, net=0n, cost=0n;
  const booked = fills.map(fill=>{
    if (fill.lots< a.minimumLots || fill.lots>remaining) throw Error("invalid exit quantity");
    remaining -= fill.lots;
    const gross = BigInt(fill.ticks-t.entryTicks)*(short?-1n:1n)*BigInt(a.tickValuePerLotMinor)*BigInt(fill.lots);
    const fee = (entryCost+price(fill.time,fill.ticks,!short))*BigInt(fill.lots);
    net += gross-fee;
    cost += fee;
    return {...fill, units:exact(BigInt(fill.lots)*BigInt(a.lotUnits)), grossMinor:exact(gross),
      costMinor:exact(fee), netMinor:exact(gross-fee), remainingLots:remaining};
  });
  if (remaining) throw Error("unclosed lots");
  return {id:t.id,entryTime:t.entryTime,lots,units:exact(BigInt(lots)*BigInt(a.lotUnits)),
    fills:booked,netMinor:exact(net),costMinor:exact(cost)};
}

const sizingSchema = z.strictObject({
  riskBps: positiveInt.max(10000),
  marginPolicy: z.enum(["skip","reduce_to_affordable"]),
  maximumLots: positiveInt.optional(),
  recent: z.strictObject({lookback:positiveInt.max(100),scaleBps:positiveInt.max(10000)}).optional(),
});
export const replayLedgerSchema = comparison.extend({
  mode: z.enum(["fixed","resize","full"]),
  cooldownMinutes: z.number().int().min(0).max(10080).optional(),
  policy: exitPolicy.optional(),
  sizing: sizingSchema.optional(),
}).refine(x=>(x.mode==="fixed") === !x.sizing,"sizing is required only for risk-based replay")
  .refine(x=>x.mode==="full" ? x.policy!==undefined && x.cooldownMinutes!==undefined : x.cooldownMinutes===undefined,
    "full replay requires a policy and cooldownMinutes, other modes do not accept a cooldown");

type Replay = z.infer<typeof replayLedgerSchema>;
type Common = z.infer<typeof comparison>;
type LotDecision = { lots:number; reducedForMargin?: boolean; scaled?: boolean } | { skip:string } | { hold:string };

function size(t:Trade, balance:bigint, history:bigint[], a:Account, price:Price,
  sizing:Replay["sizing"], independent:boolean):LotDecision {
  const affordable = balance/BigInt(a.marginPerLotMinor);
  if (!sizing) {
    if (!("lots" in t) || !t.lots || t.lots<a.minimumLots) return {hold:"missing_or_invalid_lots"};
    if (!independent && BigInt(t.lots)>affordable) return {hold:"fixed_margin_shortfall"};
    return {lots:t.lots};
  }
  if (balance<=0n) return {skip:"insolvent"};
  const recent=sizing.recent;
  const scaled=!!recent && history.length>=recent.lookback &&
    history.slice(-recent.lookback).reduce((sum,x)=>sum+x,0n)<0n;
  const scale=scaled ? recent.scaleBps : 10000;
  // Only entry-time costs are known when sizing. Reserve that rate on both sides.
  const risk=BigInt(Math.abs(t.entryTicks-t.initialStopTicks))*BigInt(a.tickValuePerLotMinor)
    + 2n*price(t.entryTime,t.entryTicks,t.direction==="short");
  let lots=balance*BigInt(sizing.riskBps)*BigInt(scale)/(10000n*10000n*risk);
  if (sizing.maximumLots && lots>sizing.maximumLots) lots=BigInt(sizing.maximumLots);
  if (lots<a.minimumLots) return {skip:"below_minimum"};
  const reducedForMargin=lots>affordable;
  if (reducedForMargin) {
    if (sizing.marginPolicy==="skip" || affordable<a.minimumLots) return {skip:"margin"};
    lots=affordable;
  }
  return {lots:exact(lots),reducedForMargin,scaled};
}

function context(data:PathLedger,q:Common) {
  verifyPathArtifact(data,q.artifactId);
  const price=pathPricing(q.costs,data.priceBasis,q.account.tickValuePerLotMinor);
  const read=pathIndex(data);
  const trades=[...data.trades].sort((a,b)=>a.entryTime-b.entryTime);
  return {price,read,trades,confirmedThrough:data.confirmedThrough};
}

function runLedger(ctx:ReturnType<typeof context>, q:Common, policy?:Policy, replay?:Replay,
  evidence?:PathLedger["signalEvidence"], excluded?:ReadonlySet<string>) {
  const {price,read}=ctx;
  let trades:Trade[]=ctx.trades;
  const a=q.account, id=policy?.id ?? "recorded";
  const history:bigint[]=[];
  const closes=[];
  const rows=[];
  let total=0n, balance=BigInt(a.initialBalanceMinor), available=0, executed=0;
  const hold=(reason:string,tradeId?:string)=>({id,status:"held",tradeId,reason,metrics:null,rows:[]});
  const full = replay?.mode==="full";
  let cooldownUntil=0;
  if (full) {
    if (!evidence?.complete || evidence.signalCount!==trades.length+evidence.additionalSignals.length)
      return hold("incomplete_signals");
    if (evidence.toTime>ctx.confirmedThrough) return hold("outside_signal_window");
    const initial=evidence.initial;
    if (!initial?.flat || initial.pendingOrders!==0) return hold("initial_state_unconfirmed");
    const required=Math.min(initial.priorTradeCount,replay.sizing?.recent?.lookback ?? 0);
    if (initial.recentNetMinor.length<required || initial.recentNetMinor.length>initial.priorTradeCount)
      return hold("initial_history_unconfirmed");
    history.push(...initial.recentNetMinor.map(x=>BigInt(x)));
    cooldownUntil=initial.cooldownUntil;
    trades=[...trades,...evidence.additionalSignals].sort((a,b)=>a.entryTime-b.entryTime);
    const ids=new Set<string>();
    for (const [i,t] of trades.entries()) {
      if (ids.has(t.id) || trades[i-1]?.entryTime===t.entryTime) return hold("ambiguous_signal",t.id);
      ids.add(t.id);
      if (t.entryTime<evidence.fromTime || t.entryTime>=evidence.toTime ||
          ("exitTime" in t && t.exitTime>=evidence.toTime)) return hold("outside_signal_window",t.id);
      if (read(t.entryTime)?.[1]!==t.entryTicks) return hold("signal_price_unconfirmed",t.id);
    }
  }
  if (excluded?.size) trades=trades.filter(t=>!excluded.has(t.id));
  // A blocked signal cannot see a fill that will occur later in the same minute.
  let pending:{time:number;netMinor:number}[]=[];
  for (const t of trades) {
    const opportunity="exitTime" in t ? "recorded" : "additional";
    if (replay && t.entryTime<available && !full) return hold("overlapping_position",t.id);
    if (full && (t.entryTime<available || t.entryTime<cooldownUntil)) {
      const unposted=pending.reduce((s,f)=>f.time>=t.entryTime?s+BigInt(f.netMinor):s,0n);
      rows.push({id:t.id,entryTime:t.entryTime,opportunity,status:t.entryTime<available?"occupied":"cooldown",
        units:0,endingBalanceMinor:exact(balance-unposted)});
      continue;
    }
    // Even a skipped opportunity requires a verified opening price for its risk budget.
    if (!full && !read(t.entryTime)) return hold("missing_entry",t.id);
    const decision=size(t,balance,history,a,price,replay?.sizing,!replay);
    if ("hold" in decision) return hold(decision.hold,t.id);
    if ("skip" in decision) {
      rows.push({id:t.id,entryTime:t.entryTime,opportunity,status:decision.skip,units:0,endingBalanceMinor:exact(balance)});
      continue;
    }
    const {lots}=decision;
    const partialLots=partialSize(policy,lots,a.minimumLots);
    const fills=exits(t,lots,partialLots,policy,read,full ? evidence?.toTime : undefined);
    if (typeof fills==="string") return hold(fills,t.id);
    const row=book(t,lots,fills,a,price);
    executed++;
    total+=BigInt(row.costMinor);
    for (const f of row.fills) closes.push({time:f.time,net:BigInt(f.netMinor)});
    if (replay) {
      available=fills.at(-1)!.time+60;
      cooldownUntil=available+(replay.cooldownMinutes ?? 0)*60;
      pending=row.fills;
      history.push(BigInt(row.netMinor));
      balance+=BigInt(row.netMinor);
    }
    rows.push({...row,...decision,opportunity,status:"filled",...(replay ? {endingBalanceMinor:exact(balance)} : {}),
      partialStatus:!policy?.partial ? "disabled" : !partialLots ? "below_minimum"
        : fills.length>1 ? "filled" : "not_reached"});
  }
  const metrics={...account(closes,a.initialBalanceMinor),trades:executed,skipped:trades.length-executed,
    totalCostMinor:exact(total)};
  if (replay && metrics.endingBalanceMinor!==exact(balance)) throw Error("ledger balance mismatch");
  if (q.offset>=rows.length && !excluded?.size) throw Error("offset outside ledger");
  const end=q.offset+q.limit;
  return {id,status:"ok",metrics,rows:rows.slice(q.offset,end),total:rows.length,nextOffset:end<rows.length?end:null};
}

function provenance(data:PathLedger,q:Common,method:string) {
  const {offset,limit,...settings}=q;
  const runSha256="sha256:"+createHash("sha256").update(JSON.stringify({method,settings})).digest("hex");
  return {method,artifactId:q.artifactId,runSha256,account:q.account,
    symbol:data.symbol,tickSize:data.tickSize,priceBasis:data.priceBasis,offset,limit};
}

export function simulateExitPolicies(data:PathLedger, raw:z.input<typeof exitPoliciesSchema>) {
  const q=exitPoliciesSchema.parse(raw);
  const ctx=context(data,q);
  const results=[undefined,...q.policies].map(policy=>runLedger(ctx,q,policy));
  const baseline=results[0].metrics;
  return {...provenance(data,q,"independent_exits_v1"),results:results.map(result=>({
    ...result,
    netChangeFromRecordedMinor:baseline && result.metrics ?
      exact(BigInt(result.metrics.netProfitMinor)-BigInt(baseline.netProfitMinor)) : null,
    maxDrawdownChangeMinor:baseline && result.metrics ?
      result.metrics.maxDrawdownMinor-baseline.maxDrawdownMinor : null,
  }))};
}

export function replayStrategyLedger(data:PathLedger, raw:z.input<typeof replayLedgerSchema>) {
  const q=replayLedgerSchema.parse(raw);
  return {...provenance(data,q,"ledger_replay_v1"),mode:q.mode,...runLedger(context(data,q),q,q.policy,q,data.signalEvidence)};
}

// Reuse the validated path index and its scan budget across all exclusion runs.
// Exclude opportunities only after validating the original signal universe.
export function prepareDeltaReplay(data:PathLedger, q:Replay) {
  const ctx=context(data,q);
  const full=q.mode==="full";
  const signals=[...data.trades,...(full ? data.signalEvidence?.additionalSignals ?? [] : [])];
  if (signals.length>500) throw Error("delta supports at most 500 opportunities per side");
  const directions=new Map(signals.map(t=>[t.id,t.direction]));
  const {currency,moneyDecimals,initialBalanceMinor,lotUnits}=q.account;
  const sourceSha256=provenance(data,q,"ledger_replay_v1").runSha256;
  return (excluded:ReadonlySet<string>)=>{
    const result=runLedger(ctx,{...q,offset:0,limit:500},q.policy,q,data.signalEvidence,excluded);
    if ("reason" in result) return {status:"held" as const,reason:result.reason,tradeId:result.tradeId};
    const scope={symbol:data.symbol,currency,moneyDecimals,initialBalanceMinor,lotUnits,
      fromMs:(full ? data.signalEvidence!.fromTime : ctx.trades[0].entryTime)*1000,
      toMs:(full ? data.signalEvidence!.toTime : data.confirmedThrough)*1000};
    const trades=result.rows.map(row=>({
      id:row.id,signalMs:row.entryTime*1000,
      fill:"fills" in row ? {direction:directions.get(row.id)!,entryMs:row.entryTime*1000,
        exitMs:row.fills.at(-1)!.time*1000,units:row.units,
        grossMinor:exact(BigInt(row.netMinor)+BigInt(row.costMinor)),
        costMinor:row.costMinor,netProfitMinor:row.netMinor} : null,
    }));
    return {status:"ok" as const,book:{schemaVersion:"strategy-outcomes-v1" as const,scope,sourceSha256,
      complete:true as const,closedTradeCount:result.metrics.trades,netProfitMinor:result.metrics.netProfitMinor,trades}};
  };
}
