import type { OhlcvBar } from "../tradingview.js";

/**
 * Wilder's average true range over closed bars. Returns null until `period` whole ranges exist,
 * so a caller never gets a number computed from a partial window.
 */
export function averageTrueRange(bars: OhlcvBar[], period = 14): number | null {
  if (!Number.isInteger(period) || period < 2 || period > 200) {
    throw new Error("ATR period must be an integer between 2 and 200");
  }
  if (bars.length < period + 1) return null;
  const ranges = bars.slice(1).map((bar, index) => {
    const previous = bars[index];
    return Math.max(
      bar.high - bar.low,
      Math.abs(bar.high - previous.close),
      Math.abs(bar.low - previous.close),
    );
  });
  let value = ranges.slice(0, period).reduce((sum, range) => sum + range, 0) / period;
  for (const range of ranges.slice(period)) value = (value * (period - 1) + range) / period;
  return value;
}

/** Simple moving average of closes, or null when the window is not fully loaded. */
export function simpleMovingAverage(bars: OhlcvBar[], period: number): number | null {
  if (!Number.isInteger(period) || period < 1 || period > 1000) {
    throw new Error("moving-average period must be an integer between 1 and 1000");
  }
  if (bars.length < period) return null;
  return bars.slice(-period).reduce((sum, bar) => sum + bar.close, 0) / period;
}
