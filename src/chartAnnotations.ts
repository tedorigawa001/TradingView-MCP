import { createHash } from "node:crypto";
import type { PlanEntry, PlanTarget, TradePlanResult } from "./marketStructure/plan.js";
import type { MarketStructureAnalysis } from "./marketStructure/index.js";

/**
 * A chart shape specification, expressed in the TradingView charting API's own terms.
 *
 * `points` are `{time, price}` with time in epoch seconds. Horizontal lines and text only need
 * their price, so the time is used purely as the anchor the API requires. Every shape carries the
 * price it describes so the overlay can be summarised without re-reading the chart.
 */
export type AnnotationShape =
  | "horizontal_line"
  | "text"
  | "rectangle"
  | "trend_line";

export type AnnotationSpec = {
  /** Stable within one overlay: plan:entry, swing:s1, level:l2, break:b1, trendline:highs. */
  key: string;
  shape: AnnotationShape;
  points: Array<{ time: number; price: number }>;
  text: string;
  overrides: Record<string, string | number | boolean>;
  price: number;
  /**
   * Every point's time is the open time of a bar and the shape must sit on those bars. The chart
   * write converts the time where the chart needs it and reads the bar back. Plan lines are
   * horizontal and leave this unset.
   */
  bar_anchored?: true;
};

/** Independently selectable parts of the analysis drawing. */
export const ANNOTATION_LAYERS = ["plan", "swings", "levels", "breaks", "trendlines"] as const;
export type AnnotationLayer = (typeof ANNOTATION_LAYERS)[number];

/** `structure` and `all` expand to real layers; the core only ever sees the five. */
export function resolveAnnotationLayers(requested: readonly string[] | undefined): AnnotationLayer[] {
  if (requested === undefined) return ["plan"];
  const expanded = new Set<AnnotationLayer>();
  for (const item of requested) {
    if (item === "all") {
      for (const layer of ANNOTATION_LAYERS) expanded.add(layer);
    } else if (item === "structure") {
      for (const layer of ANNOTATION_LAYERS) {
        if (layer !== "plan") expanded.add(layer);
      }
    } else if ((ANNOTATION_LAYERS as readonly string[]).includes(item)) {
      expanded.add(item as AnnotationLayer);
    } else {
      throw new Error(`unknown annotation layer "${item}"; use ${ANNOTATION_LAYERS.join(", ")}, structure or all`);
    }
  }
  return [...expanded];
}

export type AnnotationsPlan = {
  schema_version: "1.0";
  analysis_id: string;
  symbol: string;
  timeframe: string;
  chart_index: number;
  signature: string;
  anchor_time: number | null;
  layers: AnnotationLayer[];
  specs: AnnotationSpec[];
  skipped: string[];
  data_use: { mode: "analysis_assist_only"; order_execution: "not_supported" };
};

const COLORS = Object.freeze({
  entry: "#2962FF",
  stop: "#F23645",
  target: "#089981",
  resistance: "#F23645",
  support: "#089981",
  neutral: "#FF9800",
});

/** Hard ceiling: 20 shapes per chart API call, and an overlay that stops being readable. */
const MAX_SPECS = 40;

/**
 * Drawing order when the chart cannot hold everything: the plan matters most, then the levels the
 * plan was built from, then the swings, then the breaks, and trendlines last.
 */
export const ANNOTATION_LAYER_PRIORITY: Record<AnnotationLayer, number> = {
  plan: 0,
  levels: 1,
  swings: 2,
  breaks: 3,
  trendlines: 4,
};

/** A key is prefixed with its layer: plan:entry, level:l1, swing:s3, break:b2, trendline:highs. */
function layerOfKey(key: string): AnnotationLayer | null {
  const prefix = key.slice(0, key.indexOf(":"));
  if (prefix === "swing") return "swings";
  if (prefix === "level") return "levels";
  if (prefix === "break") return "breaks";
  if (prefix === "trendline") return "trendlines";
  if (prefix === "plan") return "plan";
  return null;
}

/**
 * Keep at most `capacity` specs, chosen by layer priority and otherwise in build order, then
 * returned in their original order so the overlay still reads top-down like the analysis.
 */
export function trimSpecsToCapacity(specs: AnnotationSpec[], capacity: number): AnnotationSpec[] {
  if (specs.length <= capacity) return specs;
  const ranked = specs
    .map((spec, index) => ({ spec, index, priority: ANNOTATION_LAYER_PRIORITY[layerOfKey(spec.key) ?? "trendlines"] }))
    .sort((left, right) => left.priority - right.priority || left.index - right.index)
    .slice(0, Math.max(0, capacity));
  const keep = new Set(ranked.map((item) => item.index));
  return specs.filter((_spec, index) => keep.has(index));
}

/** Price decimals from the pip size, so labels read like the instrument's quote precision. */
function decimalsFor(pipSize: number | null | undefined): number {
  if (!pipSize || !Number.isFinite(pipSize) || pipSize <= 0) return 5;
  const text = pipSize.toString().toLowerCase();
  const places = text.includes("e-") ? Number(text.split("e-")[1]) : (text.split(".")[1] ?? "").length;
  return Math.min(8, Math.max(0, places + 1));
}

function priceText(price: number, decimals: number): string {
  return price.toFixed(decimals);
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** Epoch seconds for a level's first confirmation, so a zone starts where the evidence started. */
function levelStartTime(knownAt: string, anchor: number): number {
  const parsed = Date.parse(knownAt);
  if (!Number.isFinite(parsed)) return anchor - 3600;
  const seconds = Math.floor(parsed / 1000);
  return seconds < anchor ? seconds : anchor - 3600;
}

export type BuildAnnotationOptions = {
  symbol: string;
  timeframe: string;
  chartIndex: number;
  anchorTime: number | null;
  pipSize?: number | null;
  /** Full structure from the same bars the plan used. Levels, swings and breaks need it. */
  analysis?: MarketStructureAnalysis | null;
  /** Layer names, including the \"structure\" and \"all\" aliases. Default: [\"plan\"]. */
  layers?: readonly string[];
  maxSwings?: number;
  maxLevels?: number;
  maxBreaks?: number;
  /** How many shapes the chart can still accept; the plan survives first when space runs out. */
  maxSpecs?: number;
};

/**
 * Overlay specs for one chart: the trade plan and/or the structure it was built from.
 *
 * Every shape is a structured field of the analysis — a plan level, a confirmed swing, a scored
 * level zone, a confirmed break, or a trendline through two confirmed swings. Nothing speculative
 * is drawn, a refusal simply draws no plan layer, and `skipped` always explains an empty layer.
 */
export function buildPlanAnnotations(
  plan: TradePlanResult,
  options: BuildAnnotationOptions,
): AnnotationsPlan {
  const decimals = decimalsFor(options.pipSize);
  const anchor = options.anchorTime ?? 0;
  const layers = resolveAnnotationLayers(options.layers);
  const layerSet = new Set<AnnotationLayer>(layers);
  const analysis = options.analysis ?? null;
  const skipped: string[] = [];
  const specs: AnnotationSpec[] = [];
  const atr = analysis?.atr ?? null;

  if (layerSet.has("plan")) {
    const entry: PlanEntry | null = plan.entries.market ?? plan.entries.limit;
    if (plan.status === "no_plan" || entry === null || plan.stop === null) {
      skipped.push(plan.status === "no_plan" ? `no_plan:${plan.reason ?? "unspecified"}` : "no_structural_entry");
    } else {
      const entryLabel = `${entry.style === "market" ? "ENTRY" : "ENTRY LIMIT"} ${priceText(entry.price, decimals)}`;
      const trigger = entry.trigger === null ? "" : ` · needs ${entry.trigger.replace(/^requires (?:a )?/, "")}`;
      specs.push({
        key: "plan:entry",
        shape: "horizontal_line",
        points: [{ time: anchor, price: entry.price }],
        text: `${entryLabel}${trigger} · ${plan.status.toUpperCase()}`,
        overrides: { linecolor: COLORS.entry, linewidth: 2, showLabel: true, textcolor: COLORS.entry, bold: true },
        price: entry.price,
      });

      const stopPips = plan.stop.distance_pips === null ? "" : ` · ${plan.stop.distance_pips} pips`;
      const stopAtr = plan.stop.atr_multiple === null ? "" : ` · ${plan.stop.atr_multiple} ATR`;
      specs.push({
        key: "plan:stop",
        shape: "horizontal_line",
        points: [{ time: anchor, price: plan.stop.price }],
        text: `STOP ${priceText(plan.stop.price, decimals)}${stopPips}${stopAtr}`,
        overrides: { linecolor: COLORS.stop, linewidth: 2, showLabel: true, textcolor: COLORS.stop },
        price: plan.stop.price,
      });

      for (const target of plan.targets as PlanTarget[]) {
        // Only the gross multiple is drawn. The cost-adjusted one moves with every quote, and a
        // label that changes would turn the same plan into a new drawing on each call.
        const rText = target.r_multiple === null ? "R unavailable" : `${target.r_multiple}R gross`;
        specs.push({
          key: `plan:${target.label}`,
          shape: "horizontal_line",
          points: [{ time: anchor, price: target.price }],
          text: `${target.label.toUpperCase()} ${priceText(target.price, decimals)} · ${rText} · ${target.allocation_percent}%`,
          overrides: { linecolor: COLORS.target, linewidth: 1, showLabel: true, textcolor: COLORS.target },
          price: target.price,
        });
      }
    }
  }

  const structureLayers = ["swings", "levels", "breaks", "trendlines"] as const;
  const needsStructure = structureLayers.some((layer) => layerSet.has(layer));
  if (needsStructure && analysis === null) {
    for (const layer of structureLayers) {
      if (layerSet.has(layer)) skipped.push(`structure_unavailable_for_layer:${layer}`);
    }
  }
  // Structure shapes name bars by their open time. On a daily or weekly chart the drawing API
  // keeps a point's time as the trading day at 00:00 UTC, and a bar-open time lands one bar early
  // (seen live on 1W). The chart write therefore converts each bar-anchored time with the chart's
  // own conversion and reads the bar back, on every timeframe.
  const structure = analysis;

  if (structure !== null && layerSet.has("swings")) {
    const max = clampInt(options.maxSwings, 12, 1, 24);
    const recent = structure.swings.swings.slice(-max);
    const gap = (atr ?? (recent.at(-1)?.price ?? 0) * 0.001) * 0.4;
    for (const swing of recent) {
      const above = swing.kind === "high";
      specs.push({
        key: `swing:${swing.id}`,
        shape: "text",
        points: [{ time: swing.time, price: swing.price + (above ? gap : -gap) }],
        text: `${swing.label} ${priceText(swing.price, decimals)}`,
        overrides: {
          color: "#FFFFFF",
          backgroundColor: above ? COLORS.resistance : COLORS.support,
          fontSize: 10,
          bold: true,
        },
        price: swing.price,
        bar_anchored: true,
      });
    }
  }

  if (structure !== null && layerSet.has("levels")) {
    const max = clampInt(options.maxLevels, 4, 1, 8);
    const ranked = [...structure.levels.levels]
      .sort((left, right) => right.score - left.score)
      .slice(0, max)
      .sort((left, right) => right.price - left.price);
    if (ranked.length === 0) skipped.push("no_scored_levels");
    for (const level of ranked) {
      const color = level.side === "support" ? COLORS.support : COLORS.resistance;
      specs.push({
        key: `level:${level.id}`,
        shape: "rectangle",
        points: [
          { time: levelStartTime(level.known_at, anchor), price: level.zone.lower },
          { time: anchor, price: level.zone.upper },
        ],
        text: `${level.side === "support" ? "SUP" : "RES"} ${priceText(level.price, decimals)} · ${level.strength} · ${level.touch_episodes} touches`,
        overrides: { color, backgroundColor: color, transparency: 87, fillBackground: true },
        price: level.price,
        bar_anchored: true,
      });
    }
  }

  if (structure !== null && layerSet.has("breaks")) {
    const max = clampInt(options.maxBreaks, 4, 1, 8);
    const events = structure.breaks.events.slice(-max);
    if (events.length === 0) skipped.push("no_confirmed_breaks");
    for (const event of events) {
      const up = event.direction === "bullish";
      const gap = (atr ?? event.level * 0.001) * 0.8;
      const label = event.kind === "bos" ? "BOS" : "CHoCH";
      specs.push({
        key: `break:${event.id}`,
        shape: "text",
        points: [{ time: event.time, price: event.level + (up ? gap : -gap) }],
        text: `${label} ${up ? "UP" : "DOWN"} ${priceText(event.level, decimals)} · ${event.structural_context.replace(/_/g, " ")}`,
        overrides: {
          color: "#FFFFFF",
          backgroundColor: up ? COLORS.support : COLORS.resistance,
          fontSize: 10,
          bold: true,
        },
        price: event.level,
        bar_anchored: true,
      });
    }
  }

  if (structure !== null && layerSet.has("trendlines")) {
    const highs = structure.swings.swings.filter((swing) => swing.kind === "high").slice(-2);
    const lows = structure.swings.swings.filter((swing) => swing.kind === "low").slice(-2);
    const addLine = (swings: typeof highs, key: string, color: string, text: string) => {
      if (swings.length !== 2) return false;
      specs.push({
        key,
        shape: "trend_line",
        points: swings.map((swing) => ({ time: swing.time, price: swing.price })),
        text,
        overrides: { linecolor: color, linewidth: 1, linestyle: 2 },
        price: (swings[0]!.price + swings[1]!.price) / 2,
        bar_anchored: true,
      });
      return true;
    };
    const drewHighs = addLine(highs, "trendline:highs", COLORS.resistance, "HIGH TREND");
    const drewLows = addLine(lows, "trendline:lows", COLORS.support, "LOW TREND");
    if (!drewHighs && !drewLows) skipped.push("trendlines_need_two_confirmed_swings_per_side");
  }

  const capacity = clampInt(options.maxSpecs, MAX_SPECS, 0, MAX_SPECS);
  if (specs.length > capacity) {
    const kept = trimSpecsToCapacity(specs, capacity);
    const dropped = specs.filter((spec) => !kept.includes(spec)).map((spec) => spec.key);
    skipped.push(`specs_truncated_from:${specs.length}:capacity:${capacity}`);
    for (const key of dropped) skipped.push(`capacity_dropped:${key}`);
    specs.length = 0;
    specs.push(...kept);
  }

  const signature = createHash("sha1")
    .update(
      JSON.stringify({
        analysis_id: plan.plan_id,
        status: plan.status,
        anchor,
        layers: [...layerSet].sort(),
        specs: specs.map((spec) => ({ key: spec.key, shape: spec.shape, price: spec.price, text: spec.text })),
      }),
    )
    .digest("hex");

  return {
    schema_version: "1.0",
    analysis_id: plan.plan_id,
    symbol: options.symbol,
    timeframe: options.timeframe,
    chart_index: options.chartIndex,
    signature,
    anchor_time: options.anchorTime,
    layers,
    specs,
    skipped,
    data_use: { mode: "analysis_assist_only", order_execution: "not_supported" },
  };
}

export type AnnotationAction = "create" | "replace" | "unchanged" | "clear" | "nothing_to_do";

export type Reconciliation = {
  action: AnnotationAction;
  reason: string;
  /** Shape ids this tool owns today and must remove before (or instead of) drawing. */
  remove_ids: string[];
  /** Shape ids the registry claims but the chart no longer has: bookkeeping only. */
  dropped_ids: string[];
};

export type RegistryLikeEntry = {
  signature: string;
  shape_ids: string[];
  analysis_id: string;
};

/**
 * Decide what to do with the previous overlay for this chart.
 *
 * Ownership is the only input: a shape is removed only when it is both claimed by the registry
 * and still present on the chart. A shape the user drew can never appear in `remove_ids`, because
 * nothing ever added its id to the registry.
 */
export function reconcileAnnotations(
  previous: RegistryLikeEntry | null,
  next: { signature: string; specs: AnnotationSpec[] },
  liveIds: ReadonlySet<string>,
): Reconciliation {
  const live = (previous?.shape_ids ?? []).filter((id) => liveIds.has(id));
  const dropped = (previous?.shape_ids ?? []).filter((id) => !liveIds.has(id));

  if (next.specs.length === 0) {
    if (live.length > 0) {
      return { action: "clear", reason: "the current call produced no plan, so the stale overlay is removed", remove_ids: live, dropped_ids: dropped };
    }
    return { action: "nothing_to_do", reason: "no plan to draw and no overlay to clear", remove_ids: [], dropped_ids: dropped };
  }
  if (previous === null) {
    return { action: "create", reason: "no overlay recorded for this chart", remove_ids: [], dropped_ids: dropped };
  }
  // A chart that silently refused part of the overlay is not "unchanged": it is short by design.
  if (previous.signature === next.signature && live.length === previous.shape_ids.length && live.length === next.specs.length) {
    return { action: "unchanged", reason: "same plan and same drawing already on the chart", remove_ids: [], dropped_ids: dropped };
  }
  if (live.length === 0) {
    return { action: "create", reason: "the recorded overlay is no longer on the chart", remove_ids: [], dropped_ids: dropped };
  }
  return {
    action: "replace",
    reason: previous.signature === next.signature
      ? "the plan is unchanged but its overlay is missing or short, so it is redrawn whole"
      : "the plan changed, so the previous overlay is replaced",
    remove_ids: live,
    dropped_ids: dropped,
  };
}
