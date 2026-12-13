import type { OhlcvBar } from "../tradingview.js";
import type { PivotCluster } from "./pivots.js";
import type { ConfirmedPivot } from "./pivots.js";

export type LevelSide = "support" | "resistance";

export type KeyLevel = {
  id: string;
  price: number;
  zone: { lower: number; upper: number };
  side: LevelSide;
  original_role: "swing_high" | "swing_low" | "mixed";
  role_flip: boolean;
  pivot_count: number;
  touch_episodes: number;
  confirmed_rejections: number;
  cross_through_episodes: number;
  last_touch_at: string | null;
  last_touch_confirmed_at: string | null;
  distance_bps: number;
  /** 0-100. A descriptive rank of how much evidence the level carries, not a probability. */
  score: number;
  strength: "strong" | "medium" | "weak";
  known_at: string;
  origin_ids: string[];
};

export type LevelAnalysis = {
  rule: { version: string; touch_half_width_bps: number; merge_tolerance_bps: number; scoring: string };
  reference_price: number | null;
  levels: KeyLevel[];
  counts: { clusters: number; support: number; resistance: number };
  quality_issues: string[];
};

type Options = {
  mergeToleranceBps?: number;
  touchHalfWidthBps?: number;
  limit?: number;
};

export const LEVEL_RULE = Object.freeze({
  version: "structure_levels_v1",
  merge_tolerance_bps: 5,
  touch_half_width_bps: 5,
  limit: 40,
});

/**
 * Horizontal support and resistance from confirmed pivots.
 *
 * A level's price is fixed by its earliest confirmed pivot. Touches are counted in episodes
 * (consecutive bars intersecting the level are one touch), and a rejection needs the bar that
 * leaves the level to close on the same side the price approached from. Side is decided by the
 * current close, so a former resistance that price now holds above is reported as support with
 * `role_flip: true` rather than silently changing meaning.
 */
export function buildKeyLevels(
  clusters: PivotCluster<ConfirmedPivot>[],
  bars: OhlcvBar[],
  options: Options = {},
): LevelAnalysis {
  const mergeToleranceBps = options.mergeToleranceBps ?? LEVEL_RULE.merge_tolerance_bps;
  const halfWidthBps = options.touchHalfWidthBps ?? LEVEL_RULE.touch_half_width_bps;
  const limit = options.limit ?? LEVEL_RULE.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error("level limit must be an integer between 1 and 200");
  }
  const latest = bars.at(-1) ?? null;
  const reference = latest?.close ?? null;
  const quality: string[] = [];

  const levels: KeyLevel[] = clusters.map((cluster) => {
    const price = cluster.seed.price;
    const halfWidth = price * (halfWidthBps / 1e4);
    const lower = price - halfWidth;
    const upper = price + halfWidth;
    const kinds = new Set(cluster.origins.map((origin) => origin.kind));
    const originalRole = kinds.size === 1 ? (kinds.has("swing_high") ? "swing_high" : "swing_low") : "mixed";
    const side: LevelSide = reference === null ? "resistance" : reference >= price ? "support" : "resistance";
    const roleFlip =
      (originalRole === "swing_high" && side === "support") ||
      (originalRole === "swing_low" && side === "resistance");

    const start = Math.min(cluster.seed.confirmed_index, bars.length);
    let touches = 0;
    let rejections = 0;
    let crossings = 0;
    let inVisit = false;
    let approach = 0;
    let lastTouch: string | null = null;
    let lastTouchConfirmed: string | null = null;
    const sideOf = (close: number) => (close > upper ? 1 : close < lower ? -1 : 0);

    for (let index = start; index < bars.length; index++) {
      const bar = bars[index];
      if (bar.high >= lower && bar.low <= upper) {
        if (!inVisit) {
          touches++;
          approach = index > 0 ? sideOf(bars[index - 1].close) : 0;
        }
        inVisit = true;
        lastTouch = bar.timeIso;
        lastTouchConfirmed = bars[index + 1]?.timeIso ?? null;
        continue;
      }
      if (!inVisit) continue;
      const departure = sideOf(bar.close);
      if (approach !== 0 && departure === approach) rejections++;
      else if (approach !== 0 && departure === -approach) crossings++;
      inVisit = false;
      approach = 0;
    }

    const ageBars = latest === null ? 0 : Math.max(0, bars.length - 1 - start);
    const recency = bars.length <= 1 ? 0 : Math.max(0, 1 - ageBars / bars.length);
    const raw =
      Math.min(40, cluster.origins.length * 12) +
      Math.min(30, touches * 6) +
      Math.min(20, rejections * 8) +
      recency * 10 -
      crossings * 10;
    const score = Math.max(0, Math.min(100, Math.round(raw)));
    const distanceBps = reference === null || reference === 0 ? 0 : (price / reference - 1) * 1e4;

    return {
      id: `level:${cluster.seed.bar_open_at}:${price}`,
      price,
      zone: { lower, upper },
      side,
      original_role: originalRole,
      role_flip: roleFlip,
      pivot_count: cluster.origins.length,
      touch_episodes: touches,
      confirmed_rejections: rejections,
      cross_through_episodes: crossings,
      last_touch_at: lastTouch,
      last_touch_confirmed_at: lastTouchConfirmed,
      distance_bps: Number(distanceBps.toFixed(4)),
      score,
      strength: score >= 65 ? "strong" : score >= 40 ? "medium" : "weak",
      known_at: cluster.seed.confirmed_at,
      origin_ids: cluster.origins.map((origin) => `${origin.kind}:${origin.bar_open_at}`),
    };
  });

  if (clusters.length === 0) quality.push("no_confirmed_pivot_clusters");
  if (levels.length > 0 && levels.every((level) => level.touch_episodes === 0)) {
    quality.push("no_level_has_been_retested_since_confirmation");
  }
  const sorted = [...levels].sort(
    (left, right) =>
      right.score - left.score ||
      Math.abs(left.distance_bps) - Math.abs(right.distance_bps) ||
      left.price - right.price,
  );

  return {
    rule: {
      version: LEVEL_RULE.version,
      touch_half_width_bps: halfWidthBps,
      merge_tolerance_bps: mergeToleranceBps,
      scoring:
        "40 max from pivot count, 30 from touch episodes, 20 from confirmed rejections, 10 from recency, minus 10 per crossing",
    },
    reference_price: reference,
    levels: sorted.slice(0, limit),
    counts: {
      clusters: levels.length,
      support: levels.filter((level) => level.side === "support").length,
      resistance: levels.filter((level) => level.side === "resistance").length,
    },
    quality_issues: quality,
  };
}
