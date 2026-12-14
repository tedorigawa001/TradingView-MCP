import type { OhlcvResult, TradingView } from "../tradingview.js";
import { normalizeResolution } from "../analysisOverlay.js";
import { assertChartState, symbolSatisfies, withTemporaryChartState } from "../chartTransaction.js";
import { CLOSED_MTF_TIMEFRAMES, selectClosedNativeBars } from "../closedMtfSummary.js";
import { getInstrumentMetadata } from "../instrumentMetadata.js";
import { analyzeMarketStructure } from "./index.js";
import { buildTradePlan, resolveTradePlanRules } from "./plan.js";
import type { HigherTimeframeState, PlanQuote, TradePlanResult, TradePlanRules } from "./plan.js";

/** Only the chart operations the plan needs; a narrower surface is easier to fake in tests. */
type PlanChartApi = Pick<
  TradingView,
  "getChartContext" | "getReplayStatus" | "getOhlcv" | "setSymbol" | "setResolution" | "getExecutionQuotes" | "setActiveChart"
>;

function requireActiveChart(context: Awaited<ReturnType<PlanChartApi["getChartContext"]>>): number {
  const index = context.activeChartIndex;
  if (index === null || !Number.isInteger(index) || index < 0 || !context.charts.some((item) => item.index === index)) {
    throw new Error("temporary switch requires a verified active chart in the current layout");
  }
  return index;
}

// A temporary resolution switch can also change the selected pane.
async function restoreActiveChart(tv: PlanChartApi, before: number): Promise<Error | null> {
  try {
    if ((await tv.getChartContext()).activeChartIndex === before) return null;
    await tv.setActiveChart(before);
    if ((await tv.getChartContext()).activeChartIndex !== before) throw new Error(`chart ${before} is not selected`);
    return null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

function checkTransaction(
  transaction: { operationError: unknown; restored: boolean; restoreError: unknown },
  selection: Error | null,
  phase: string,
): void {
  const { operationError, restoreError } = transaction;
  const describe = (error: unknown) => error instanceof Error ? error.message : String(error);
  const failures = [];
  if (!transaction.restored) failures.push(`the chart was not restored after ${phase}: ${describe(restoreError)}`);
  if (selection !== null) failures.push(`the chart selection was not restored after ${phase}: ${selection.message}`);
  if (failures.length) {
    if (operationError !== null && operationError !== restoreError) failures.unshift(describe(operationError));
    throw new Error(failures.join("; "));
  }
  if (operationError !== null) throw operationError;
}

export type TradePlanServiceOptions = {
  symbol: string;
  timeframe?: string;
  chartIndex?: number;
  count?: number;
  higherTimeframes?: string[];
  riskPercent?: number;
  minRewardRisk?: number;
  allowCounterBias?: boolean;
  maxQuoteAgeMs?: number;
  /** Overrides of the plan thresholds; see TRADE_PLAN_RULE_SPECS. */
  rules?: Partial<TradePlanRules> | null;
  account?: {
    equity: number;
    currency: string;
    quantity_step: number;
    minimum_quantity: number;
    quote_currency?: string | null;
  };
  /** Required before the service may change the chart's resolution even temporarily. */
  confirm?: boolean;
};

export type TradePlanServiceResult = {
  schema_version: "1.0";
  status: "evaluated" | "confirmation_required";
  symbol: string;
  timeframe: string;
  chart_index: number;
  chart_changes: Array<{ timeframe: string; chart_index: number; temporary_switch: boolean }>;
  chart_restored: boolean | null;
  plan: TradePlanResult | null;
  structure_analysis: ReturnType<typeof analyzeMarketStructure> | null;
  quality_issues: string[];
  data_use: { mode: "analysis_assist_only"; order_execution: "not_supported"; automated_trading_decision: "not_permitted" };
};

const DEFAULT_TIMEFRAME = "15";
const DEFAULT_HIGHER = ["60", "240"];
const DEFAULT_COUNT = 300;
const HIGHER_WEIGHTS: Record<string, number> = { "60": 1, "240": 2, "1D": 3 };

function assertSupported(timeframes: string[]): string[] {
  const normalized = timeframes.map((timeframe) => normalizeResolution(timeframe));
  if (normalized.some((timeframe) => !CLOSED_MTF_TIMEFRAMES.includes(timeframe as (typeof CLOSED_MTF_TIMEFRAMES)[number]))) {
    throw new Error(`unsupported timeframe for the trade plan; use one of ${CLOSED_MTF_TIMEFRAMES.join(", ")}`);
  }
  if (new Set(normalized).size !== normalized.length) throw new Error("trade plan timeframes must be distinct");
  return normalized;
}

async function assertNoReplay(tv: PlanChartApi): Promise<void> {
  const replay = await tv.getReplayStatus();
  if (!replay.available || replay.started || replay.toolbarVisible) {
    throw new Error("trade plan requires verified inactive Bar Replay");
  }
}

function quoteFrom(quotes: Awaited<ReturnType<TradingView["getExecutionQuotes"]>>, symbol: string, chartIndex: number): PlanQuote | null {
  const match = quotes.find((quote) => quote.chartIndex === chartIndex && symbolSatisfies(quote.symbol, symbol, true))
    ?? quotes.find((quote) => symbolSatisfies(quote.symbol, symbol, true));
  if (match === undefined) return null;
  const { bid, ask, lpTime } = match;
  if (typeof bid !== "number" || typeof ask !== "number" || !Number.isFinite(bid) || !Number.isFinite(ask) || ask < bid) return null;
  const observedAt = typeof lpTime === "number" && lpTime > 0 ? new Date(lpTime * 1000).toISOString() : null;
  return {
    bid,
    ask,
    mid: (bid + ask) / 2,
    spread_price: ask - bid,
    source: "chart_main_series_quotes",
    observed_at: observedAt,
    age_ms: observedAt === null ? null : Math.max(0, Date.now() - Date.parse(observedAt)),
  };
}

/**
 * Closed bars for one timeframe, read without ever leaving the chart changed.
 *
 * A timeframe already displayed in the layout is read from that chart directly. Anything else is a
 * temporary resolution switch, which needs `confirm` first and must verify the restore.
 */
async function readClosedBars(
  tv: PlanChartApi,
  options: { symbol: string; timeframe: string; chartIndex: number; count: number; confirm: boolean; layout: Array<{ index: number; symbol: string; resolution: string }> },
): Promise<{ bars: OhlcvResult["bars"]; eligible: OhlcvResult["bars"]; switched: boolean; restored: boolean }> {
  const existing = options.layout.find(
    (chart) => symbolSatisfies(chart.symbol, options.symbol, true) && normalizeResolution(chart.resolution) === options.timeframe,
  );
  const read = async (index: number) => {
    await assertNoReplay(tv);
    await assertChartState(tv, index, { symbol: options.symbol, resolution: options.timeframe });
    const result = await tv.getOhlcv(options.count, index);
    await assertChartState(tv, index, { symbol: options.symbol, resolution: options.timeframe });
    await assertNoReplay(tv);
    return selectClosedNativeBars(result, options.symbol, options.timeframe, new Date());
  };

  if (existing !== undefined) {
    const selected = await read(existing.index);
    return { bars: selected.closed, eligible: selected.eligible, switched: false, restored: true };
  }
  if (!options.confirm) throw new ConfirmationRequiredError();
  const activeBefore = requireActiveChart(await tv.getChartContext());
  // A switch that reports a `note` did not confirm data readiness; treat it as a failed switch.
  const verified = async <T extends { note?: string }>(kind: string, change: () => Promise<T>) => {
    const result = await change();
    if (result?.note !== undefined) throw new Error(`${kind} change did not confirm data readiness`);
    return result;
  };
  const strictChanges = {
    getChartContext: () => tv.getChartContext(),
    setSymbol: (symbol: string, index?: number) => verified("symbol", () => tv.setSymbol(symbol, index)),
    setResolution: (resolution: string, index?: number) => verified("timeframe", () => tv.setResolution(resolution, index)),
  };
  const transaction = await withTemporaryChartState(
    strictChanges,
    options.chartIndex,
    { symbol: options.symbol, resolution: options.timeframe },
    () => read(options.chartIndex),
  );
  const selection = await restoreActiveChart(tv, activeBefore);
  checkTransaction(transaction, selection, "the temporary timeframe read");
  if (transaction.value === null) throw new Error(`could not read ${options.timeframe} bars`);
  return { bars: transaction.value.closed, eligible: transaction.value.eligible, switched: true, restored: true };
}

class ConfirmationRequiredError extends Error {}

export class TradePlanConfirmationRequired extends Error {
  constructor(public readonly timeframes: string[]) {
    super(`the plan needs a temporary timeframe switch for ${timeframes.join(", ")}; confirm=true is required`);
  }
}

/** Symbol binding and chart identity checks shared by the structure and plan readers. */
async function preflight(
  tv: PlanChartApi,
  symbol: string,
  chartIndex: number | undefined,
): Promise<{
  chartIndex: number;
  original: { symbol: string; resolution: string };
  layout: Array<{ index: number; symbol: string; resolution: string }>;
}> {
  await assertNoReplay(tv);
  const context = await tv.getChartContext();
  const selectedIndex = chartIndex ?? context.activeChartIndex;
  if (selectedIndex === null || !Number.isInteger(selectedIndex) || selectedIndex < 0) {
    throw new Error("trade plan needs an available chart index");
  }
  const selected = context.charts.find((chart) => chart.index === selectedIndex);
  if (selected === undefined || !symbolSatisfies(selected.symbol, symbol, true)) {
    throw new Error("the selected chart symbol does not match the requested symbol");
  }
  const original = await assertChartState(tv, selectedIndex, { symbol: selected.symbol, resolution: selected.resolution });
  return {
    chartIndex: selectedIndex,
    original: { symbol: original.symbol, resolution: original.resolution },
    layout: context.charts.map((chart) => ({ index: chart.index, symbol: chart.symbol, resolution: chart.resolution })),
  };
}

export type ChartStructureResult = {
  schema_version: "1.0";
  status: "evaluated" | "confirmation_required";
  symbol: string;
  timeframe: string;
  chart_index: number;
  chart_changes: Array<{ timeframe: string; chart_index: number; temporary_switch: boolean }>;
  chart_restored: boolean | null;
  structure: ReturnType<typeof analyzeMarketStructure> | null;
  quality_issues: string[];
};

/** Market structure alone, for inspecting the swings, levels and breaks a plan would be built from. */
export async function buildChartStructure(
  tv: PlanChartApi,
  options: { symbol: string; timeframe?: string; chartIndex?: number; count?: number; confirm?: boolean },
): Promise<ChartStructureResult> {
  const [timeframe] = assertSupported([normalizeResolution(options.timeframe ?? DEFAULT_TIMEFRAME)]);
  const count = options.count ?? DEFAULT_COUNT;
  if (!Number.isInteger(count) || count < 30 || count > 1000) {
    throw new Error("structure bar count must be an integer between 30 and 1000");
  }
  const { chartIndex, original, layout } = await preflight(tv, options.symbol, options.chartIndex);
  const needsSwitch = !layout.some(
    (chart) => symbolSatisfies(chart.symbol, original.symbol, true) && normalizeResolution(chart.resolution) === timeframe,
  );
  if (needsSwitch && options.confirm !== true) {
    return {
      schema_version: "1.0",
      status: "confirmation_required",
      symbol: original.symbol,
      timeframe,
      chart_index: chartIndex,
      chart_changes: [{ timeframe, chart_index: chartIndex, temporary_switch: true }],
      chart_restored: null,
      structure: null,
      quality_issues: ["confirm_required_for_temporary_timeframe_switch"],
    };
  }
  const read = await readClosedBars(tv, {
    symbol: original.symbol,
    timeframe,
    chartIndex,
    count,
    confirm: options.confirm === true,
    layout,
  });
  const structure = analyzeMarketStructure({ symbol: original.symbol, timeframe, bars: read.bars, eligible: read.eligible });
  return {
    schema_version: "1.0",
    status: "evaluated",
    symbol: original.symbol,
    timeframe,
    chart_index: chartIndex,
    chart_changes: [{ timeframe, chart_index: chartIndex, temporary_switch: read.switched }],
    chart_restored: read.restored,
    structure,
    quality_issues: structure.quality_issues,
  };
}

/**
 * Run a chart operation with the chart showing the analysis timeframe, then restore.
 *
 * Structure shapes (text at swings and breaks, trendlines) are anchored to bar times; the chart
 * silently drops a shape whose time is outside the bars it has loaded, so a 15m analysis drawn on a
 * 1m chart loses most of its labels. Drawing on the analysis timeframe and restoring afterwards
 * keeps every shape valid and leaves the user's timeframe as they had it.
 */
export async function withChartOnAnalysisTimeframe<T>(
  tv: PlanChartApi,
  options: { symbol: string; timeframe: string; chartIndex: number; confirm: boolean },
  operation: () => Promise<T>,
): Promise<{ value: T; switched: boolean; restored: boolean }> {
  const context = await tv.getChartContext();
  const chart = context.charts.find((item) => item.index === options.chartIndex);
  if (chart === undefined) throw new Error(`chart index ${options.chartIndex} is not in the layout`);
  if (symbolSatisfies(chart.symbol, options.symbol, true) && normalizeResolution(chart.resolution) === options.timeframe) {
    return { value: await operation(), switched: false, restored: true };
  }
  if (!options.confirm) {
    throw new Error("drawing on the analysis timeframe requires a temporary switch; confirm_chart_switch=true is required");
  }
  const activeBefore = requireActiveChart(context);
  const verified = async <R extends { note?: string }>(kind: string, change: () => Promise<R>) => {
    const result = await change();
    if (result?.note !== undefined) throw new Error(`${kind} change did not confirm data readiness`);
    return result;
  };
  const strictChanges = {
    getChartContext: () => tv.getChartContext(),
    setSymbol: (symbol: string, index?: number) => verified("symbol", () => tv.setSymbol(symbol, index)),
    setResolution: (resolution: string, index?: number) => verified("timeframe", () => tv.setResolution(resolution, index)),
  };
  const transaction = await withTemporaryChartState(
    strictChanges,
    options.chartIndex,
    { symbol: options.symbol, resolution: options.timeframe },
    operation,
  );
  const selection = await restoreActiveChart(tv, activeBefore);
  checkTransaction(transaction, selection, "drawing on the analysis timeframe");
  if (transaction.value === null) throw new Error("drawing on the analysis timeframe produced no result");
  return { value: transaction.value, switched: true, restored: transaction.restored };
}

/**
 * One structural trade plan for the chart the user is looking at.
 *
 * The analysis timeframe defines direction, stop and targets. Higher timeframes only supply a
 * bias filter, which the plan can refuse against unless the caller opts out. Nothing here places
 * an order, and bar data is always closed-native history.
 */
export async function buildTradePlanForChart(
  tv: PlanChartApi,
  options: TradePlanServiceOptions,
): Promise<TradePlanServiceResult> {
  const timeframe = normalizeResolution(options.timeframe ?? DEFAULT_TIMEFRAME);
  const [analysisTimeframe] = assertSupported([timeframe]);
  const higherTimeframes = assertSupported(options.higherTimeframes ?? DEFAULT_HIGHER).filter((item) => item !== analysisTimeframe);
  const count = options.count ?? DEFAULT_COUNT;
  if (!Number.isInteger(count) || count < 30 || count > 1000) {
    throw new Error("trade plan bar count must be an integer between 30 and 1000");
  }
  // Reject a bad rule before the chart is read or switched.
  resolveTradePlanRules(options.rules);

  await assertNoReplay(tv);
  const { chartIndex, original, layout } = await preflight(tv, options.symbol, options.chartIndex);
  // Refuse before touching the chart: the caller can retry with confirm once it knows the cost.
  const switches = [analysisTimeframe, ...higherTimeframes].filter(
    (item) => !layout.some(
      (chart) => symbolSatisfies(chart.symbol, original.symbol, true) && normalizeResolution(chart.resolution) === item,
    ),
  );
  if (switches.length > 0 && options.confirm !== true) {
    return {
      schema_version: "1.0",
      status: "confirmation_required",
      symbol: original.symbol,
      timeframe: analysisTimeframe,
      chart_index: chartIndex,
      chart_changes: [analysisTimeframe, ...higherTimeframes].map((item) => ({
        timeframe: item,
        chart_index: chartIndex,
        temporary_switch: switches.includes(item),
      })),
      chart_restored: null,
      plan: null,
      structure_analysis: null,
      quality_issues: ["confirm_required_for_temporary_timeframe_switch"],
      data_use: { mode: "analysis_assist_only", order_execution: "not_supported", automated_trading_decision: "not_permitted" },
    };
  }

  const quality: string[] = [];
  const readTimeframe = async (item: string) => {
    try {
      return await readClosedBars(tv, {
        symbol: original.symbol,
        timeframe: item,
        chartIndex,
        count,
        confirm: options.confirm === true,
        layout,
      });
    } catch (error) {
      if (error instanceof ConfirmationRequiredError) throw new TradePlanConfirmationRequired([item]);
      throw error;
    }
  };

  const primary = await readTimeframe(analysisTimeframe);
  const bias: HigherTimeframeState[] = [];
  for (const item of higherTimeframes) {
    const read = await readTimeframe(item);
    const analysis = analyzeMarketStructure({ symbol: original.symbol, timeframe: item, bars: read.bars, eligible: read.eligible });
    bias.push({ timeframe: item, state: analysis.swings.state, weight: HIGHER_WEIGHTS[item] ?? 1 });
    for (const issue of analysis.quality_issues) quality.push(`${item}:${issue}`);
  }

  // Never leave a temporary switch behind, even when the analysis below refuses a plan.
  const after = await assertChartState(tv, chartIndex, { symbol: original.symbol, resolution: original.resolution });
  if (after.symbol.toUpperCase() !== original.symbol.toUpperCase() || normalizeResolution(after.resolution) !== normalizeResolution(original.resolution)) {
    throw new Error("the chart did not return to its original symbol and timeframe");
  }
  await assertNoReplay(tv);

  const quotes = await tv.getExecutionQuotes().catch(() => []);
  const quote = quoteFrom(quotes, original.symbol, chartIndex);
  const pipSize = getInstrumentMetadata(original.symbol).pip_size;

  // One pass over the primary bars: the plan and the structure overlay must describe the same bars.
  // Exactly the analysis buildTradePlan would have made on its own (closed bars only, no successor
  // series), computed once so the plan and the drawing describe the same bars.
  const primaryAnalysis = analyzeMarketStructure({
    symbol: original.symbol,
    timeframe: analysisTimeframe,
    bars: primary.bars,
    eligible: primary.eligible,
  });
  const plan = buildTradePlan({
    symbol: original.symbol,
    timeframe: analysisTimeframe,
    bars: primary.bars,
    count,
    analysis: primaryAnalysis,
    higherTimeframes: bias,
    quote,
    pipSize,
    riskPercent: options.riskPercent,
    minRewardRisk: options.minRewardRisk,
    allowCounterBias: options.allowCounterBias,
    maxQuoteAgeMs: options.maxQuoteAgeMs,
    rules: options.rules,
    account: options.account,
  });

  return {
    schema_version: "1.0",
    status: "evaluated",
    symbol: original.symbol,
    timeframe: analysisTimeframe,
    chart_index: chartIndex,
    chart_changes: [analysisTimeframe, ...higherTimeframes].map((item) => ({
      timeframe: item,
      chart_index: chartIndex,
      temporary_switch: switches.includes(item),
    })),
    chart_restored: true,
    plan,
    structure_analysis: primaryAnalysis,
    quality_issues: [...new Set([...quality, ...primaryAnalysis.quality_issues])],
    data_use: { mode: "analysis_assist_only", order_execution: "not_supported", automated_trading_decision: "not_permitted" },
  };
}
