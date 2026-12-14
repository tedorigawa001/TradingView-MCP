import { basename } from "node:path";
import type { TradingView } from "./tradingview.js";
import { buildPlanAnnotations, reconcileAnnotations } from "./chartAnnotations.js";
import type { AnnotationLayer, AnnotationsPlan } from "./chartAnnotations.js";
import type { MarketStructureAnalysis } from "./marketStructure/index.js";
import {
  chartAnnotationKey,
  findChartAnnotationEntry,
  readChartAnnotationRegistry,
  removeChartAnnotationEntry,
  resolveChartAnnotationRegistryPath,
  upsertChartAnnotationEntry,
  writeChartAnnotationRegistry,
} from "./chartAnnotationRegistry.js";
import type { ChartAnnotationEntry, ChartAnnotationRegistry } from "./chartAnnotationRegistry.js";
import type { TradePlanResult } from "./marketStructure/plan.js";
import { getInstrumentMetadata } from "./instrumentMetadata.js";

type AnnotationChartApi = Pick<TradingView, "listChartShapes" | "createChartShapes" | "removeChartShapes">;

export function resolveMaxChartShapes(override?: number): number | null {
  if (override !== undefined && Number.isFinite(override) && override > 0) return Math.trunc(override);
  const raw = process.env.TV_MAX_CHART_SHAPES?.trim();
  if (!raw) return null;
  const configured = Number(raw);
  return Number.isFinite(configured) && configured > 0 ? Math.trunc(configured) : null;
}

export type ApplyAnnotationsOptions = {
  plan: TradePlanResult;
  symbol: string;
  timeframe: string;
  chartIndex: number;
  anchorTime: number | null;
  pipSize?: number | null;
  /** Full structure analysis of the same bars; required for any layer besides "plan". */
  analysis?: MarketStructureAnalysis | null;
  layers?: AnnotationLayer[];
  maxSwings?: number;
  maxLevels?: number;
  maxBreaks?: number;
  /** Optional total drawing limit, including the user's own. */
  maxChartShapes?: number;
  /** false previews the decision and writes nothing. */
  confirm: boolean;
  registryPath?: string;
};

export type ApplyAnnotationsResult = {
  schema_version: "1.0";
  action: "preview" | "create" | "replace" | "unchanged" | "clear" | "nothing_to_do";
  analysis_id: string;
  signature: string;
  chart_key: string;
  chart_index: number;
  preview: boolean;
  would_remove: number;
  removed: string[];
  /** `bar_anchor` is set on a shape that names bars: whether the chart confirmed those bars. */
  created: Array<{ id: string; name: string; bar_anchor?: "verified" | "unverified" }>;
  dropped_from_registry: string[];
  layers: AnnotationLayer[];
  specs: Array<{ key: string; price: number; shape: string; text: string }>;
  skipped: string[];
  capacity: {
    chart_limit: number | null;
    chart_shapes: number;
    reclaimable: number;
    available: number;
    requested: number;
    drawn: number;
    reached: boolean;
  };
  registry_path: string;
  data_use: { mode: "analysis_assist_only"; order_execution: "not_supported" };
};

function annotationsFor(options: ApplyAnnotationsOptions, maxSpecs: number): AnnotationsPlan {
  const pipSize = options.pipSize ?? getInstrumentMetadata(options.symbol).pip_size;
  return buildPlanAnnotations(options.plan, {
    symbol: options.symbol,
    timeframe: options.timeframe,
    chartIndex: options.chartIndex,
    anchorTime: options.anchorTime,
    pipSize,
    analysis: options.analysis ?? null,
    layers: options.layers,
    maxSwings: options.maxSwings,
    maxLevels: options.maxLevels,
    maxBreaks: options.maxBreaks,
    maxSpecs,
  });
}

function verifiedLiveIds(entry: ChartAnnotationEntry | null, live: Set<string>): string[] {
  if (entry === null) return [];
  const ids = entry.shape_ids.filter((id) => live.has(id));
  if (ids.length && (entry.ownership !== "returned_id_verified" ||
      entry.chart_key !== chartAnnotationKey(entry.symbol, entry.timeframe, entry.chart_index))) {
    throw new Error("unverified ownership of existing shapes; review the overlay manually before clearing or replacing it");
  }
  return ids;
}

/**
 * Draw the plan's entry, stop and targets as its own overlay, replacing only what this tool drew
 * before on the same chart.
 *
 * The registry is the sole source of removable ids. A preview reads the chart and the registry and
 * returns the decision without writing anything.
 */
export async function applyPlanAnnotations(
  tv: AnnotationChartApi,
  options: ApplyAnnotationsOptions,
): Promise<ApplyAnnotationsResult> {
  const registryPath = options.registryPath ?? resolveChartAnnotationRegistryPath();
  const publicRegistryPath = basename(registryPath);
  const chartKey = chartAnnotationKey(options.symbol, options.timeframe, options.chartIndex);
  const chartLimit = resolveMaxChartShapes(options.maxChartShapes);

  const registry = await readChartAnnotationRegistry(registryPath);
  const previous = findChartAnnotationEntry(registry, chartKey);
  const live = new Set((await tv.listChartShapes(options.chartIndex)).map((shape) => shape.id));
  // The previous overlay is removed before drawing, so only the user's own drawings hold space.
  const reclaimable = verifiedLiveIds(previous, live).length;
  const fullAnnotations = annotationsFor(options, 40);
  const available = chartLimit === null ? fullAnnotations.specs.length : Math.max(0, chartLimit - (live.size - reclaimable));
  const annotations = chartLimit === null ? fullAnnotations : annotationsFor(options, available);
  const capacity = {
    chart_limit: chartLimit,
    chart_shapes: live.size,
    reclaimable,
    available,
    requested: fullAnnotations.specs.length,
    drawn: 0,
    reached: false,
  };
  const base = {
    schema_version: "1.0" as const,
    analysis_id: annotations.analysis_id,
    signature: annotations.signature,
    chart_key: chartKey,
    chart_index: options.chartIndex,
    layers: annotations.layers,
    specs: annotations.specs.map((spec) => ({ key: spec.key, price: spec.price, shape: spec.shape, text: spec.text })),
    skipped: annotations.skipped,
    capacity,
    registry_path: publicRegistryPath,
    data_use: { mode: "analysis_assist_only" as const, order_execution: "not_supported" as const },
  };

  if (chartLimit !== null && available === 0 && fullAnnotations.specs.length > 0) {
    return {
      ...base,
      action: options.confirm ? "nothing_to_do" : "preview",
      preview: !options.confirm,
      would_remove: 0,
      removed: [],
      created: [],
      dropped_from_registry: [],
      skipped: [...base.skipped, "capacity_zero_existing_overlay_preserved"],
    };
  }

  const decision = reconcileAnnotations(previous, { signature: annotations.signature, specs: annotations.specs }, live);

  if (!options.confirm) {
    return {
      ...base,
      action: "preview",
      preview: true,
      would_remove: decision.remove_ids.length,
      removed: [],
      created: [],
      dropped_from_registry: decision.dropped_ids,
      specs: base.specs,
      skipped: [...base.skipped, `preview:${decision.action}`, decision.reason],
    };
  }

  if (decision.action === "unchanged" || decision.action === "nothing_to_do") {
    if (previous !== null && decision.dropped_ids.length > 0) {
      // The chart lost part of an overlay this tool owns (undo, chart reload). Record the truth.
      const kept = previous.shape_ids.filter((id) => live.has(id));
      const next = kept.length === 0
        ? removeChartAnnotationEntry(registry, chartKey)
        : upsertChartAnnotationEntry(registry, { ...previous, shape_ids: kept, updated_at: new Date().toISOString() });
      await writeChartAnnotationRegistry(next, registryPath);
    }
    return {
      ...base,
      action: decision.action,
      preview: false,
      would_remove: 0,
      removed: [],
      created: [],
      dropped_from_registry: decision.dropped_ids,
    };
  }

  const removed: string[] = [];
  if (decision.remove_ids.length > 0) {
    const result = await tv.removeChartShapes(decision.remove_ids, options.chartIndex);
    removed.push(...result.removed);
    if (result.failed.length > 0 || result.removed.length !== decision.remove_ids.length) {
      throw new Error(
        `could not remove the previous overlay (removed ${result.removed.length} of ${decision.remove_ids.length}); ` +
          `no new drawing was added and the registry still lists the old ids`,
      );
    }
  }

  if (annotations.specs.length === 0) {
    await writeChartAnnotationRegistry(removeChartAnnotationEntry(registry, chartKey), registryPath);
    return {
      ...base,
      action: "clear",
      preview: false,
      would_remove: decision.remove_ids.length,
      removed,
      created: [],
      dropped_from_registry: decision.dropped_ids,
    };
  }

  // The chart API caps a single call at 20 shapes; an overlay with structure layers exceeds that.
  const requested = annotations.specs.map((spec) => ({
    shape: spec.shape,
    points: spec.points,
    text: spec.text,
    overrides: spec.overrides,
    ...(spec.bar_anchored === true ? { bar_anchored: true } : {}),
  }));
  // On a daily or weekly chart an unconverted bar time lands one bar early, so a bar the chart
  // did not confirm is a failed write there. Intraday times are passed as they are.
  const calendarBars = !/^\d+$/.test(options.timeframe);
  const created: Array<{ id: string; name: string; bar_anchor?: "verified" | "unverified" }> = [];
  const missingFor: string[] = [];
  let rollbackNote = "the partial write was removed";
  const rollback = async (error: unknown): Promise<never> => {
    const message = error instanceof Error ? error.message : String(error);
    const ids = created.map((shape) => shape.id);
    if (ids.length === 0) throw error;
    try {
      const result = await tv.removeChartShapes(ids, options.chartIndex);
      const remaining = new Set((await tv.listChartShapes(options.chartIndex)).map((shape) => shape.id));
      const unconfirmed = ids.filter((id) => !result.removed.includes(id) || remaining.has(id));
      if (unconfirmed.length || result.failed.length) {
        const reasons = result.failed.map((failure) => failure.error).join("; ");
        throw new Error(reasons || "removal not confirmed by response and readback");
      }
    } catch (failure) {
      const detail = failure instanceof Error ? failure.message : String(failure);
      throw new Error(`${message}; rollback unconfirmed for ${ids.join(", ")}: ${detail}`);
    }
    throw new Error(`${message}; ${rollbackNote}`);
  };
  try {
    for (let index = 0; index < requested.length; index += 20) {
      const batch = requested.slice(index, index + 20);
      const result = await tv.createChartShapes(batch, options.chartIndex);
      const specsInBatch = annotations.specs.slice(index, index + batch.length);
      const anchoredInBatch = specsInBatch.some((spec) => spec.bar_anchored === true);
      const misplaced: string[] = [];
      const unconfirmed: string[] = [];
      for (const shape of result.added) {
        const spec = Number.isInteger(shape.spec_index) ? specsInBatch[shape.spec_index] : undefined;
        // A shape that does not say which request it answers cannot have its bar checked.
        const anchored = spec === undefined ? anchoredInBatch : spec.bar_anchored === true;
        if (!anchored) {
          created.push({ id: shape.id, name: shape.name });
          continue;
        }
        const verified = spec !== undefined && shape.bar_anchor === "verified";
        created.push({ id: shape.id, name: shape.name, bar_anchor: verified ? "verified" : "unverified" });
        if (spec !== undefined && shape.bar_anchor === "mismatch") misplaced.push(spec.key);
        else if (!verified) unconfirmed.push(spec?.key ?? shape.id);
      }
      const short = result.errors.length > 0 || result.added.length !== batch.length;
      if (short) {
        if (result.errors.length > 0) {
          throw new Error(
            `chart accepted ${result.added.length} of ${batch.length} shapes in one batch: ${result.errors.join("; ")}`,
          );
        }
        const unmatched = result.unmatched_new ?? 0;
        if (unmatched > 0) {
          // Some new shapes lack verified ownership. They may be this
          // call's own shapes as the chart stored them, or the user's. Either way they are not
          // owned, so this is a failed write and not a full chart.
          rollbackNote = "the shapes that were verified were removed";
          throw new Error(
            `${unmatched} new shape(s) on the chart have no verified request id and content match; ` +
              `they are not recorded and stay on the chart`,
          );
        }
      }
      if (misplaced.length > 0) {
        throw new Error(
          `${misplaced.length} shape(s) landed on another bar than the one requested (${misplaced.join(", ")})`,
        );
      }
      if (calendarBars && unconfirmed.length > 0) {
        throw new Error(
          `the chart did not confirm the bar of ${unconfirmed.length} shape(s) on ${options.timeframe} ` +
            `(${unconfirmed.join(", ")}); draw with layers ["plan"] to leave the bar-anchored layers out`,
        );
      }
      if (short) {
        // No error and no shape: the chart hit its own object limit. Keep what landed, report the rest.
        capacity.reached = true;
        const batchSpecs = annotations.specs.slice(index, index + batch.length);
        const positions = result.added.map((shape) => shape.spec_index);
        const landed = new Set(positions);
        // Without a position per shape, fall back to assuming the chart kept the first ones.
        const missing = positions.every((position) => Number.isInteger(position))
          ? batchSpecs.filter((_, position) => !landed.has(position))
          : batchSpecs.slice(result.added.length);
        for (const spec of [...missing, ...annotations.specs.slice(index + batch.length)]) {
          missingFor.push(`capacity_skipped:${spec.key}`);
        }
        break;
      }
    }
  } catch (error) {
    return rollback(error);
  }
  capacity.drawn = created.length;
  if (missingFor.length > 0) {
    base.skipped.push(`capacity_reached:${created.length}_of_${annotations.specs.length}`, ...missingFor);
  }

  const now = new Date().toISOString();
  const entry: ChartAnnotationEntry = {
    chart_key: chartKey,
    symbol: options.symbol,
    timeframe: options.timeframe,
    chart_index: options.chartIndex,
    analysis_id: annotations.analysis_id,
    signature: annotations.signature,
    ownership: "returned_id_verified",
    shape_ids: created.map((shape) => shape.id),
    created_at: now,
    updated_at: now,
  };
  try {
    await writeChartAnnotationRegistry(upsertChartAnnotationEntry(registry, entry), registryPath);
  } catch (error) {
    return rollback(error);
  }

  return {
    ...base,
    action: decision.action === "replace" ? "replace" : "create",
    preview: false,
    would_remove: decision.remove_ids.length,
    removed,
    created,
    dropped_from_registry: decision.dropped_ids,
  };
}

/**
 * Find the overlay entry for a chart.
 *
 * The exact key is tried first. Drawing is keyed by the *analysis* timeframe while the chart may
 * be showing another one, so a miss falls back to the most recently updated entry for the same
 * chart and symbol instead of pretending nothing was ever drawn.
 */
function resolveEntry(
  registry: ChartAnnotationRegistry,
  symbol: string,
  timeframe: string,
  chartIndex: number,
): { entry: ChartAnnotationEntry | null; chartKey: string; matchedBy: "exact" | "chart_symbol" | "none"; other_timeframe_entries: number } {
  const chartKey = chartAnnotationKey(symbol, timeframe, chartIndex);
  const exact = findChartAnnotationEntry(registry, chartKey);
  if (exact !== null) {
    return { entry: exact, chartKey, matchedBy: "exact", other_timeframe_entries: 0 };
  }
  const sameChart = registry.entries
    .filter((item) => item.chart_index === chartIndex && item.symbol === symbol)
    .sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at));
  if (sameChart.length === 0) {
    return { entry: null, chartKey, matchedBy: "none", other_timeframe_entries: 0 };
  }
  return {
    entry: sameChart[0]!,
    chartKey: sameChart[0]!.chart_key,
    matchedBy: "chart_symbol",
    other_timeframe_entries: sameChart.length - 1,
  };
}

/** What this tool currently owns on one chart, and whether the chart still has it. */
export async function readPlanAnnotations(
  tv: AnnotationChartApi,
  options: { symbol: string; timeframe: string; chartIndex: number; registryPath?: string },
) {
  const registryPath = options.registryPath ?? resolveChartAnnotationRegistryPath();
  const publicRegistryPath = basename(registryPath);
  const registry = await readChartAnnotationRegistry(registryPath);
  const resolved = resolveEntry(registry, options.symbol, options.timeframe, options.chartIndex);
  const { entry, chartKey } = resolved;
  const live = new Set((await tv.listChartShapes(options.chartIndex)).map((shape) => shape.id));
  return {
    schema_version: "1.0" as const,
    chart_key: chartKey,
    chart_index: options.chartIndex,
    matched_by: resolved.matchedBy,
    other_timeframe_entries: resolved.other_timeframe_entries,
    registry_path: publicRegistryPath,
    entry: entry === null ? null : {
      analysis_id: entry.analysis_id,
      signature: entry.signature,
      created_at: entry.created_at,
      updated_at: entry.updated_at,
      ownership_verified: entry.ownership === "returned_id_verified",
      recorded_shapes: entry.shape_ids.length,
      present_shapes: entry.shape_ids.filter((id) => live.has(id)).length,
      missing_shape_ids: entry.shape_ids.filter((id) => !live.has(id)),
    },
    orphaned: entry === null ? 0 : entry.shape_ids.filter((id) => !live.has(id)).length,
    other_chart_entries: registry.entries.filter((item) => item.chart_key !== chartKey).length,
  };
}

/** Remove only the ids this tool recorded for the chart, then forget them. */
export async function clearPlanAnnotations(
  tv: AnnotationChartApi,
  options: { symbol: string; timeframe: string; chartIndex: number; confirm: boolean; registryPath?: string },
) {
  const registryPath = options.registryPath ?? resolveChartAnnotationRegistryPath();
  const publicRegistryPath = basename(registryPath);
  const registry = await readChartAnnotationRegistry(registryPath);
  // Cross-timeframe discovery is read-only. Never infer a deletion target.
  const chartKey = chartAnnotationKey(options.symbol, options.timeframe, options.chartIndex);
  const entry = findChartAnnotationEntry(registry, chartKey);
  const live = new Set((await tv.listChartShapes(options.chartIndex)).map((shape) => shape.id));
  const removable = verifiedLiveIds(entry, live);

  if (!options.confirm) {
    return {
      schema_version: "1.0" as const,
      action: "preview" as const,
      chart_key: chartKey,
      would_remove: removable.length,
      removed: [] as string[],
      unowned_shapes_left_alone: live.size - removable.length,
      registry_path: publicRegistryPath,
    };
  }

  const result = removable.length === 0
    ? { removed: [] as string[], failed: [] as Array<{ id: string; error: string }> }
    : await tv.removeChartShapes(removable, options.chartIndex);
  if (entry !== null && result.removed.length === removable.length) {
    await writeChartAnnotationRegistry(removeChartAnnotationEntry(registry, chartKey), registryPath);
  }
  return {
    schema_version: "1.0" as const,
    action: "clear" as const,
    chart_key: chartKey,
    would_remove: removable.length,
    removed: result.removed,
    failed: result.failed,
    unowned_shapes_left_alone: live.size - result.removed.length,
    registry_path: publicRegistryPath,
  };
}
