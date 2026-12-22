import type { OhlcvBar } from "../tradingview.js";
import type { StructureState, Swing } from "./swings.js";
import { averageTrueRange } from "./indicators.js";

export type BreakKind = "bos" | "choch";

export type StructureBreak = {
  id: string;
  kind: BreakKind;
  direction: "bullish" | "bearish";
  /** The swing price that had to be closed through. */
  level: number;
  level_swing_id: string;
  level_confirmed_at: string;
  bar_index: number;
  time: number;
  time_iso: string;
  close: number;
  /** The successor bar open that makes this break historical fact. */
  confirmed_at: string;
  state_before: StructureState;
  structural_context: "trend_continuation" | "reversal" | "range_breakout";
  extension_atr: number | null;
};

export type BreakAnalysis = {
  rule: { version: string; trigger: string; one_event_per_swing: string };
  events: StructureBreak[];
  latest: StructureBreak | null;
  state_before_latest: StructureState | null;
  /**
   * The last confirmed swing in each direction while no close has broken it, i.e. where the next
   * break would be. Null after a break until a new swing is confirmed.
   */
  pending: {
    above: { price: number; swing_id: string } | null;
    below: { price: number; swing_id: string } | null;
  };
  quality_issues: string[];
};

export const BREAK_RULE = Object.freeze({
  version: "structure_breaks_v2",
  trigger: "closed bar close strictly beyond the most recent confirmed unbroken swing",
  one_event_per_swing: "a swing can produce at most one break event; a later swing replaces it",
});

function stateFrom(highs: Swing[], lows: Swing[]): StructureState {
  if (highs.length < 2 || lows.length < 2) return "range";
  const higherHigh = highs.at(-1)!.price > highs.at(-2)!.price;
  const higherLow = lows.at(-1)!.price > lows.at(-2)!.price;
  if (higherHigh && higherLow) return "bullish";
  if (!higherHigh && !higherLow) return "bearish";
  return "range";
}

/**
 * BOS and CHoCH over closed bars.
 *
 * A break is only emitted for a bar that has a successor, uses the swing that was confirmed by
 * that point in time, and fires once per swing. `kind` is decided by the structure state before
 * the break: a break in the direction of the prevailing sequence is a BOS, a break against it is
 * a CHoCH, and a break out of a range is reported as a range breakout.
 */
export function buildStructureBreaks(
  swings: Swing[],
  bars: OhlcvBar[],
  options: { atrPeriod?: number } = {},
): BreakAnalysis {
  const atr = averageTrueRange(bars, options.atrPeriod ?? 14);
  const ordered = [...swings].sort((left, right) => left.bar_index - right.bar_index);
  const quality: string[] = [];
  const events: StructureBreak[] = [];
  const confirmedHighs: Swing[] = [];
  const confirmedLows: Swing[] = [];
  let lastUnbrokenHigh: Swing | null = null;
  let lastUnbrokenLow: Swing | null = null;
  let pointer = 0;

  for (let index = 0; index < bars.length; index++) {
    const bar = bars[index];
    // Swings become usable only once their confirmation bar has opened. A later swing always
    // replaces an earlier one, also when it is less extreme: the higher low of an uptrend is the
    // low whose loss is a CHoCH, and waiting for an older, lower one would miss the reversal.
    while (pointer < ordered.length && Date.parse(ordered[pointer].confirmed_at) <= Date.parse(bar.timeIso)) {
      const swing = ordered[pointer++];
      if (swing.kind === "high") {
        lastUnbrokenHigh = swing;
        confirmedHighs.push(swing);
      } else {
        lastUnbrokenLow = swing;
        confirmedLows.push(swing);
      }
    }

    const successor = bars[index + 1];
    if (successor === undefined) break;
    const stateBefore = stateFrom(confirmedHighs, confirmedLows);

    if (lastUnbrokenHigh !== null && bar.close > lastUnbrokenHigh.price) {
      const direction = "bullish" as const;
      const kind: BreakKind = stateBefore === "bearish" ? "choch" : "bos";
      events.push({
        id: `break:${bar.timeIso}:${direction}`,
        kind,
        direction,
        level: lastUnbrokenHigh.price,
        level_swing_id: lastUnbrokenHigh.id,
        level_confirmed_at: lastUnbrokenHigh.confirmed_at,
        bar_index: index,
        time: bar.time,
        time_iso: bar.timeIso,
        close: bar.close,
        confirmed_at: successor.timeIso,
        state_before: stateBefore,
        structural_context:
          stateBefore === "range" ? "range_breakout" : kind === "bos" ? "trend_continuation" : "reversal",
        extension_atr: atr === null ? null : (bar.close - lastUnbrokenHigh.price) / atr,
      });
      lastUnbrokenHigh = null;
      continue;
    }

    if (lastUnbrokenLow !== null && bar.close < lastUnbrokenLow.price) {
      const direction = "bearish" as const;
      const kind: BreakKind = stateBefore === "bullish" ? "choch" : "bos";
      events.push({
        id: `break:${bar.timeIso}:${direction}`,
        kind,
        direction,
        level: lastUnbrokenLow.price,
        level_swing_id: lastUnbrokenLow.id,
        level_confirmed_at: lastUnbrokenLow.confirmed_at,
        bar_index: index,
        time: bar.time,
        time_iso: bar.timeIso,
        close: bar.close,
        confirmed_at: successor.timeIso,
        state_before: stateBefore,
        structural_context:
          stateBefore === "range" ? "range_breakout" : kind === "bos" ? "trend_continuation" : "reversal",
        extension_atr: atr === null ? null : (lastUnbrokenLow.price - bar.close) / atr,
      });
      lastUnbrokenLow = null;
    }
  }

  if (ordered.length === 0) quality.push("no_confirmed_swings_to_break");
  if (events.length === 0) quality.push("no_structure_break_in_loaded_history");
  if (atr === null) quality.push("atr_unavailable_for_extension_measure");

  return {
    rule: { ...BREAK_RULE },
    events,
    latest: events.at(-1) ?? null,
    state_before_latest: events.at(-1)?.state_before ?? null,
    pending: {
      above: lastUnbrokenHigh === null ? null : { price: lastUnbrokenHigh.price, swing_id: lastUnbrokenHigh.id },
      below: lastUnbrokenLow === null ? null : { price: lastUnbrokenLow.price, swing_id: lastUnbrokenLow.id },
    },
    quality_issues: quality,
  };
}
