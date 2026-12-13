import type { ConfirmedPivot } from "./pivots.js";
import type { OhlcvBar } from "../tradingview.js";
import { averageTrueRange } from "./indicators.js";

export type SwingLabel = "H" | "L" | "HH" | "HL" | "LH" | "LL";

export type Swing = {
  id: string;
  kind: "high" | "low";
  label: SwingLabel;
  price: number;
  bar_index: number;
  time: number;
  time_iso: string;
  confirmed_at: string;
  /** Bars between this swing and the previous opposite swing, null for the first one. */
  bars_since_opposite: number | null;
  /** Price progress from the previous opposite swing, as a multiple of ATR. */
  displacement_atr: number | null;
};

export type StructureState = "bullish" | "bearish" | "range";

export type SwingAnalysis = {
  rule: {
    version: string;
    atr_period: number;
    min_swing_change_atr: number;
    alternation: string;
    labels: string;
  };
  atr: number | null;
  swings: Swing[];
  state: StructureState;
  state_basis: string;
  last_high: Swing | null;
  last_low: Swing | null;
  counts: {
    source_pivots: number;
    noise_pivots_filtered: number;
    kept_swings: number;
    hh: number; hl: number; lh: number; ll: number;
  };
  quality_issues: string[];
};

export const SWING_RULE = Object.freeze({
  version: "confirmed_swings_v1",
  atr_period: 14,
  min_swing_change_atr: 0.5,
});

type Options = {
  atrPeriod?: number;
  minSwingChangeAtr?: number;
};

/**
 * Alternating swing sequence with HH / HL / LH / LL labels.
 *
 * Alternation is enforced over confirmed pivots only. When two same-kind pivots arrive in a row,
 * the more extreme one replaces the earlier one, because the earlier extreme was not a turning
 * point once price went further. Opposite-kind pivots whose displacement is below
 * `minSwingChangeAtr` ATRs are dropped as noise before labelling, so a label always describes a
 * move wide enough to be visible rather than a one-tick wiggle.
 */
export function buildSwingStructure(
  pivots: ConfirmedPivot[],
  bars: OhlcvBar[],
  options: Options = {},
): SwingAnalysis {
  const atrPeriod = options.atrPeriod ?? SWING_RULE.atr_period;
  const minChange = options.minSwingChangeAtr ?? SWING_RULE.min_swing_change_atr;
  if (!Number.isFinite(minChange) || minChange < 0 || minChange > 5) {
    throw new Error("min_swing_change_atr must be in [0, 5]");
  }
  const atr = averageTrueRange(bars, atrPeriod);
  const threshold = atr === null ? 0 : atr * minChange;

  const ordered = [...pivots].sort(
    (left, right) => left.bar_index - right.bar_index || (left.kind === "swing_high" ? -1 : 1),
  );

  // 1) Build the alternation, keeping the most extreme pivot of each run.
  const alternating: ConfirmedPivot[] = [];
  for (const pivot of ordered) {
    const kind = pivot.kind === "swing_high" ? "high" : "low";
    const last = alternating.at(-1);
    if (!last) {
      alternating.push(pivot);
      continue;
    }
    const lastKind = last.kind === "swing_high" ? "high" : "low";
    if (kind === lastKind) {
      const moreExtreme = kind === "high" ? pivot.price > last.price : pivot.price < last.price;
      if (moreExtreme) alternating[alternating.length - 1] = pivot;
      continue;
    }
    alternating.push(pivot);
  }

  // 2) Drop turning points whose move from the previous opposite swing was too small to matter.
  const kept: ConfirmedPivot[] = [];
  let filtered = 0;
  for (const pivot of alternating) {
    const previous = kept.at(-1);
    if (!previous) {
      kept.push(pivot);
      continue;
    }
    const displacement = Math.abs(pivot.price - previous.price);
    if (threshold > 0 && displacement < threshold) {
      // Replace the previous swing with this later one only when it is more extreme in its own
      // direction; otherwise the whole wiggle is noise and neither pivot is a turning point.
      filtered++;
      const previousKind = previous.kind === "swing_high" ? "high" : "low";
      const currentKind = pivot.kind === "swing_high" ? "high" : "low";
      if (previousKind === currentKind) {
        const moreExtreme =
          currentKind === "high" ? pivot.price > previous.price : pivot.price < previous.price;
        if (moreExtreme) kept[kept.length - 1] = pivot;
      }
      continue;
    }
    kept.push(pivot);
  }

  // 3) Label relative to the previous swing of the same kind.
  const highs: Swing[] = [];
  const lows: Swing[] = [];
  const swings: Swing[] = kept.map((pivot, index) => {
    const kind = pivot.kind === "swing_high" ? "high" : "low";
    const sameKind = kind === "high" ? highs : lows;
    const previous = sameKind.at(-1) ?? null;
    let label: SwingLabel;
    if (previous === null) label = kind === "high" ? "H" : "L";
    else if (kind === "high") label = pivot.price > previous.price ? "HH" : "LH";
    else label = pivot.price > previous.price ? "HL" : "LL";

    const opposite = index > 0 ? kept[index - 1] : null;
    const displacement = opposite === null ? null : Math.abs(pivot.price - opposite.price);
    const swing: Swing = {
      id: `${kind}:${pivot.bar_open_at}`,
      kind,
      label,
      price: pivot.price,
      bar_index: pivot.bar_index,
      time: pivot.bar_time,
      time_iso: pivot.bar_open_at,
      confirmed_at: pivot.confirmed_at,
      bars_since_opposite: opposite === null ? null : pivot.bar_index - opposite.bar_index,
      displacement_atr: displacement === null || atr === null || atr === 0 ? null : displacement / atr,
    };
    sameKind.push(swing);
    return swing;
  });

  const lastHigh = highs.at(-1) ?? null;
  const lastLow = lows.at(-1) ?? null;
  const previousHigh = highs.at(-2) ?? null;
  const previousLow = lows.at(-2) ?? null;

  const quality: string[] = [];
  let state: StructureState = "range";
  let stateBasis: string;
  if (previousHigh && previousLow) {
    const higherHigh = lastHigh!.price > previousHigh.price;
    const higherLow = lastLow!.price > previousLow.price;
    if (higherHigh && higherLow) {
      state = "bullish";
      stateBasis = "last high is a higher high and the last low is a higher low";
    } else if (!higherHigh && !higherLow) {
      state = "bearish";
      stateBasis = "last high is a lower high and the last low is a lower low";
    } else if (higherHigh && !higherLow) {
      state = "range";
      stateBasis = "higher high with a lower low: expansion, not a directional sequence";
    } else {
      state = "range";
      stateBasis = "lower high with a higher low: compression";
    }
  } else {
    stateBasis = "fewer than two highs and two lows on this timeframe";
    quality.push("insufficient_swings_for_trend_classification");
  }
  if (atr === null) quality.push("atr_unavailable_for_displacement_filter");
  if (filtered > 0) quality.push(`noise_pivots_filtered:${filtered}`);
  if (kept.length > 0) {
    const lastConfirmed = kept.at(-1)!.confirmed_at;
    const latest = bars.at(-1);
    if (latest !== undefined && Date.parse(lastConfirmed) > Date.parse(latest.timeIso)) {
      quality.push("last_swing_confirmation_after_latest_closed_bar");
    }
  }

  return {
    rule: {
      version: SWING_RULE.version,
      atr_period: atrPeriod,
      min_swing_change_atr: minChange,
      alternation: "same-kind pivots keep the more extreme price; opposite kinds alternate",
      labels: "high vs previous high, low vs previous low; first of each kind is unlabelled H/L",
    },
    atr,
    swings,
    state,
    state_basis: stateBasis,
    last_high: lastHigh,
    last_low: lastLow,
    counts: {
      source_pivots: pivots.length,
      noise_pivots_filtered: filtered,
      kept_swings: kept.length,
      hh: highs.filter((swing) => swing.label === "HH").length,
      hl: lows.filter((swing) => swing.label === "HL").length,
      lh: highs.filter((swing) => swing.label === "LH").length,
      ll: lows.filter((swing) => swing.label === "LL").length,
    },
    quality_issues: quality,
  };
}
