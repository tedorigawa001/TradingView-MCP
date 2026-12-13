import type { OhlcvBar } from "../tradingview.js";

/**
 * A pivot that is only reported once the bar after its last right flank has opened.
 * `bar_index` indexes `closed`; `confirmed_index` indexes `eligible`, so a caller can
 * map it back to the successor that proved the shape without re-deriving it.
 */
export type ConfirmedPivot = {
  kind: "swing_high" | "swing_low";
  price: number;
  bar_index: number;
  bar_time: number;
  bar_open_at: string;
  confirmed_at: string;
  confirmed_index: number;
};

export type PivotRule = {
  left_bars: number;
  right_bars: number;
};

export type FindPivotsOptions = PivotRule & {
  /** True at bars that sit after a gap the caller refuses to treat as contiguous. */
  gapBefore?: boolean[];
  /** True where a caller's calendar evidence forbids reading the window as continuous. */
  unsafeBefore?: boolean[];
};

export type FindPivotsResult = {
  pivots: ConfirmedPivot[];
  excludedPivotWindows: number;
  spanningPivotWindows: number;
};

function assertRule(rule: PivotRule): void {
  for (const key of ["left_bars", "right_bars"] as const) {
    if (!Number.isInteger(rule[key]) || rule[key] < 1 || rule[key] > 50) {
      throw new Error(`pivot ${key} must be an integer between 1 and 50`);
    }
  }
}

/**
 * Strict confirmed pivots over already-closed bars. A pivot's price must beat every left and
 * right neighbour; equal extrema are not pivots. The last `right_bars` bars can never produce
 * one, which is what keeps a forming swing out of historical output.
 */
export function findConfirmedPivots(
  closed: OhlcvBar[],
  eligible: OhlcvBar[],
  options: FindPivotsOptions,
): FindPivotsResult {
  assertRule(options);
  const { left_bars: left, right_bars: right } = options;
  const gapBefore = options.gapBefore ?? [];
  const unsafeBefore = options.unsafeBefore ?? [];
  const pivots: ConfirmedPivot[] = [];
  let excludedPivotWindows = 0;
  let spanningPivotWindows = 0;

  for (let i = left; i + right < closed.length; i++) {
    const confirmationIndex = i + right + 1;
    const successor = eligible[confirmationIndex];
    if (successor === undefined) break;
    const windowStart = i - left + 1;
    if (gapBefore.slice(windowStart, confirmationIndex + 1).some(Boolean)) spanningPivotWindows++;
    if (unsafeBefore.slice(windowStart, confirmationIndex + 1).some(Boolean)) {
      excludedPivotWindows++;
      continue;
    }
    const neighbours = closed
      .slice(i - left, i + right + 1)
      .filter((_, index) => index !== left);
    for (const kind of ["swing_high", "swing_low"] as const) {
      const price = kind === "swing_high" ? closed[i].high : closed[i].low;
      const isPivot = neighbours.every((bar) =>
        kind === "swing_high" ? price > bar.high : price < bar.low,
      );
      if (!isPivot) continue;
      pivots.push({
        kind,
        price,
        bar_index: i,
        bar_time: closed[i].time,
        bar_open_at: closed[i].timeIso,
        confirmed_at: successor.timeIso,
        confirmed_index: confirmationIndex,
      });
    }
  }
  return { pivots, excludedPivotWindows, spanningPivotWindows };
}

export type PivotCluster<T> = {
  /** Earliest confirmed pivot anchors the level; its price never moves. */
  seed: T;
  origins: T[];
};

/**
 * Chronological merge to the nearest existing seed within `toleranceBps`. Ties go to the
 * earliest seed, and a later origin can never rewrite an earlier level's price.
 */
export function clusterPivots<T extends { price: number; bar_index: number }>(
  pivots: T[],
  toleranceBps: number,
): PivotCluster<T>[] {
  if (!Number.isFinite(toleranceBps) || toleranceBps <= 0 || toleranceBps > 1000) {
    throw new Error("pivot cluster tolerance must be in (0, 1000] bps");
  }
  const clusters: PivotCluster<T>[] = [];
  for (const origin of pivots) {
    const candidates = clusters.filter(
      (cluster) =>
        Math.abs(origin.price - cluster.seed.price) <= cluster.seed.price * (toleranceBps / 1e4),
    );
    candidates.sort(
      (left, right) =>
        Math.abs(origin.price - left.seed.price) - Math.abs(origin.price - right.seed.price) ||
        left.seed.bar_index - right.seed.bar_index,
    );
    if (candidates.length > 0) candidates[0].origins.push(origin);
    else clusters.push({ seed: origin, origins: [origin] });
  }
  return clusters;
}
