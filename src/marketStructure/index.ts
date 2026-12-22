import { createHash } from "node:crypto";
import type { OhlcvBar } from "../tradingview.js";
import { clusterPivots, findConfirmedPivots } from "./pivots.js";
import type { PivotRule } from "./pivots.js";
import { buildSwingStructure } from "./swings.js";
import type { SwingAnalysis } from "./swings.js";
import { buildKeyLevels } from "./levels.js";
import type { LevelAnalysis } from "./levels.js";
import { buildStructureBreaks } from "./breaks.js";
import type { BreakAnalysis } from "./breaks.js";

export const MARKET_STRUCTURE_RULE = Object.freeze({
  version: "market_structure_v1",
  left_bars: 3,
  right_bars: 3,
  merge_tolerance_bps: 5,
});

export type MarketStructureInput = {
  symbol: string;
  timeframe: string;
  /** Closed bars only. A `forming` bar is refused rather than silently dropped. */
  bars: OhlcvBar[];
  /** The successor-confirmed series; defaults to `bars` when indices already line up. */
  eligible?: OhlcvBar[];
  pivotRule?: PivotRule;
};

export type MarketStructureAnalysis = {
  schema_version: "1.0";
  symbol: string;
  timeframe: string;
  rule: {
    version: string;
    left_bars: number;
    right_bars: number;
    merge_tolerance_bps: number;
    pivot_confirmation: string;
    merge: string;
  };
  as_of: string;
  atr: number | null;
  swings: SwingAnalysis;
  levels: LevelAnalysis;
  breaks: BreakAnalysis;
  signature: string;
  history: { bars_used: number; from: string | null; to: string | null };
  quality_issues: string[];
  limitations: string[];
};

function assertClosed(bars: OhlcvBar[]): void {
  if (bars.length < 8) throw new Error("market structure needs at least 8 closed bars");
  for (const [index, bar] of bars.entries()) {
    if (bar.forming === true) throw new Error("market structure accepts closed bars only");
    if (
      ![bar.open, bar.high, bar.low, bar.close].every((value) => Number.isFinite(value) && value > 0) ||
      bar.low > Math.min(bar.open, bar.close) ||
      bar.high < Math.max(bar.open, bar.close)
    ) {
      throw new Error(`bar ${index} is not a valid OHLC observation`);
    }
    if (index > 0 && bar.time <= bars[index - 1].time) {
      throw new Error("market structure bars must be strictly ordered and unique");
    }
  }
}

function signatureOf(
  symbol: string,
  timeframe: string,
  bars: OhlcvBar[],
  analysis: Pick<MarketStructureAnalysis, "swings" | "levels" | "breaks">,
): string {
  const payload = JSON.stringify({
    symbol: symbol.toUpperCase(),
    timeframe,
    last: bars.at(-1)?.time ?? null,
    state: analysis.swings.state,
    swings: analysis.swings.swings.map((swing) => `${swing.id}:${swing.price}`),
    levels: analysis.levels.levels.map((level) => `${level.id}:${level.price}`),
    breaks: analysis.breaks.events.map((event) => `${event.id}:${event.kind}`),
  });
  return createHash("sha1").update(payload).digest("hex");
}

/**
 * One deterministic pass from closed bars to structure. No indicator, no scanner, no
 * look-ahead: every pivot, label, level and break is derived from bars that had a successor when
 * the analysis ran, and the signature changes whenever any of those inputs change.
 */
export function analyzeMarketStructure(input: MarketStructureInput): MarketStructureAnalysis {
  assertClosed(input.bars);
  const rule = {
    ...MARKET_STRUCTURE_RULE,
    ...input.pivotRule,
    pivot_confirmation: "successor_open_after_the_last_right_flank_bar",
    merge: "earliest_confirmed_pivot_fixes_price_within_merge_tolerance_bps",
  };
  const eligible = input.eligible ?? input.bars;
  if (eligible.length < input.bars.length) throw new Error("eligible bars cannot be fewer than closed bars");

  const { pivots, excludedPivotWindows, spanningPivotWindows } = findConfirmedPivots(input.bars, eligible, {
    left_bars: rule.left_bars,
    right_bars: rule.right_bars,
  });
  const clusters = clusterPivots(pivots, rule.merge_tolerance_bps);
  const swings = buildSwingStructure(pivots, input.bars);
  const levels = buildKeyLevels(clusters, input.bars);
  const breaks = buildStructureBreaks(swings.swings, input.bars);

  const quality = [
    ...swings.quality_issues,
    ...levels.quality_issues,
    ...breaks.quality_issues,
  ];
  if (excludedPivotWindows > 0) quality.push(`pivot_windows_excluded:${excludedPivotWindows}`);
  if (spanningPivotWindows > 0) quality.push(`pivot_windows_spanning_gaps:${spanningPivotWindows}`);

  const partial: Pick<MarketStructureAnalysis, "swings" | "levels" | "breaks"> = { swings, levels, breaks };
  return {
    schema_version: "1.0",
    symbol: input.symbol,
    timeframe: input.timeframe,
    rule,
    as_of: input.bars.at(-1)?.timeIso ?? new Date(0).toISOString(),
    atr: swings.atr,
    ...partial,
    signature: signatureOf(input.symbol, input.timeframe, input.bars, partial),
    history: {
      bars_used: input.bars.length,
      from: input.bars[0]?.timeIso ?? null,
      to: input.bars.at(-1)?.timeIso ?? null,
    },
    quality_issues: [...new Set(quality)],
    limitations: [
      "Descriptive structure from confirmed native OHLCV pivots. Labels describe what the bars did, not what they will do.",
      "No indicator, volume profile, order flow, resampling or forward fill is used; the signature is only as fresh as the last closed bar.",
      "Level scores rank evidence carried by a level, not the probability that it holds on the next test.",
      "The newest swings are provisional: a later pivot of the same kind or a changed ATR noise threshold can replace one, and a break measured from it is then no longer reported.",
    ],
  };
}
