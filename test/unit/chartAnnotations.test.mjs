import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ANNOTATION_LAYERS, buildPlanAnnotations, reconcileAnnotations, resolveAnnotationLayers } from "../../build/chartAnnotations.js";
import { applyPlanAnnotations, clearPlanAnnotations, readPlanAnnotations, resolveMaxChartShapes } from "../../build/chartAnnotationService.js";
import {
  chartAnnotationKey,
  findChartAnnotationEntry,
  readChartAnnotationRegistry,
  removeChartAnnotationEntry,
  resolveChartAnnotationRegistryPath,
  upsertChartAnnotationEntry,
  writeChartAnnotationRegistry,
} from "../../build/chartAnnotationRegistry.js";

function plan(overrides = {}) {
  return {
    schema_version: "1.0",
    plan_id: "plan-abc123",
    status: "plan",
    reason: null,
    reason_detail: null,
    direction: "long",
    entries: {
      market: {
        style: "market",
        price: 1.07835,
        basis: "last closed bar close after the break",
        trigger: null,
        risk_distance: 0.00045,
        stop_distance_pips: 4.5,
        chase: false,
      },
      limit: null,
    },
    stop: {
      price: 1.0779,
      basis: "below confirmed swing low 1.07814 plus buffer",
      swing_id: "low:2026-12-12T09:00:00.000Z",
      atr_multiple: 0.93,
      distance_pips: 4.5,
    },
    targets: [
      {
        label: "tp1",
        price: 1.0792,
        basis: "resistance level, score 72, 4 touch episode(s)",
        level_id: "level:1",
        level_score: 72,
        distance_pips: 8.5,
        r_multiple: 1.89,
        cost_adjusted_r: 1.71,
        profitability_after_costs: true,
        allocation_percent: 50,
      },
      {
        label: "tp2",
        price: 1.08005,
        basis: "resistance level, score 61, 2 touch episode(s)",
        level_id: "level:2",
        level_score: 61,
        distance_pips: 17,
        r_multiple: 3.78,
        cost_adjusted_r: 3.42,
        profitability_after_costs: true,
        allocation_percent: 50,
      },
    ],
    snapshot: { symbol: "OANDA:EURUSD", timeframe: "15", last_bar_at: "2026-12-12T10:00:00.000Z", last_close: 1.07835, bars_used: 300, quote: null, quote_stale: null },
    ...overrides,
  };
}


const OPTIONS = { symbol: "OANDA:EURUSD", timeframe: "15", chartIndex: 0, anchorTime: 1_766_000_000, pipSize: 0.0001 };
const swingKey = "swing";

function swing(index, kind, label, price) {
  return {
    id: swingKey + ":" + index,
    kind,
    label,
    price,
    bar_index: index,
    time: 1_765_990_000 + index * 900,
    time_iso: new Date((1_765_990_000 + index * 900) * 1000).toISOString(),
    confirmed_at: new Date((1_765_990_000 + index * 900) * 1000).toISOString(),
    bars_since_opposite: null,
    displacement_atr: null,
  };
}

function analysisFixture(options = {}) {
  const highs = [];
  const lows = [];
  const swings = options.swings ?? [];
  return {
    schema_version: "1.0",
    symbol: "OANDA:EURUSD",
    timeframe: "15",
    as_of: "2026-12-12T10:00:00.000Z",
    atr: 0.0005,
    swings: { swings, state: "bullish", state_basis: "test", atr: 0.0005 },
    levels: {
      levels: options.levels ?? [
        {
          id: "level:1", price: 1.08, zone: { lower: 1.07995, upper: 1.08005 }, side: "resistance",
          original_role: "swing_high", role_flip: false, pivot_count: 3, touch_episodes: 4,
          confirmed_rejections: 2, cross_through_episodes: 1, last_touch_at: null,
          last_touch_confirmed_at: null, distance_bps: 15, score: 80, strength: "strong",
          known_at: "2026-12-11T00:00:00.000Z", origin_ids: ["p1"],
        },
      ],
    },
    breaks: {
      events: options.breaks ?? [
        {
          id: "break:1", kind: "bos", direction: "bullish", level: 1.079, level_swing_id: "s1",
          level_confirmed_at: "2026-12-12T08:00:00.000Z", bar_index: 20, time: 1_766_000_000,
          time_iso: "2026-12-12T09:00:00.000Z", close: 1.0793, confirmed_at: "2026-12-12T09:15:00.000Z",
          state_before: "range", structural_context: "trend_continuation", extension_atr: 0.6,
        },
      ],
    },
    history: { bars_used: 100, from: null, to: "2026-12-12T10:00:00.000Z" },
  };
}

const STRUCTURE_OPTIONS = { ...OPTIONS, analysis: analysisFixture({ swings: [
  swing(1, "low", "LL", 1.0760),
  swing(2, "high", "LH", 1.0775),
  swing(3, "low", "HL", 1.0768),
  swing(4, "high", "HH", 1.0792),
] }), layers: ["all"] };

test("layers default to the plan only and stay opt-in", () => {
  const annotations = buildPlanAnnotations(plan(), OPTIONS);
  assert.deepEqual(annotations.layers, ["plan"]);
  assert.equal(annotations.specs.every((spec) => spec.shape === "horizontal_line"), true);

  assert.deepEqual(resolveAnnotationLayers(undefined), ["plan"]);
  assert.deepEqual(resolveAnnotationLayers(["structure"]), ["swings", "levels", "breaks", "trendlines"]);
  assert.deepEqual(resolveAnnotationLayers(["all"]), [...ANNOTATION_LAYERS]);
  assert.throws(() => resolveAnnotationLayers(["nope"]), /unknown annotation layer/);
});

test("the structure layer draws swing labels above highs and below lows", () => {
  const annotations = buildPlanAnnotations(plan(), STRUCTURE_OPTIONS);
  const swings = annotations.specs.filter((spec) => spec.key.startsWith("swing:"));
  assert.equal(swings.length, 4);
  assert.deepEqual(swings.map((spec) => spec.text.split(" ")[0]), ["LL", "LH", "HL", "HH"]);
  const low = swings[0];
  const high = swings[1];
  assert.ok(low.points[0].price < low.price, "a low label sits under the pivot");
  assert.ok(high.points[0].price > high.price, "a high label sits over the pivot");
  assert.equal(low.shape, "text");
});

test("scored levels become zones, strongest first and capped", () => {
  const annotations = buildPlanAnnotations(plan(), { ...STRUCTURE_OPTIONS, maxLevels: 1 });
  const levels = annotations.specs.filter((spec) => spec.key.startsWith("level:"));
  assert.equal(levels.length, 1);
  assert.equal(levels[0].shape, "rectangle");
  assert.equal(levels[0].points.length, 2);
  assert.equal(levels[0].points[0].price, 1.07995);
  assert.equal(levels[0].points[1].price, 1.08005);
  assert.match(levels[0].text, /^RES 1\.08000 · strong · 4 touches$/);
  assert.equal(levels[0].overrides.transparency, 87);
});

test("breaks are labelled BOS/CHoCH with direction, never as an order", () => {
  const annotations = buildPlanAnnotations(plan(), STRUCTURE_OPTIONS);
  const breaks = annotations.specs.filter((spec) => spec.key.startsWith("break:"));
  assert.equal(breaks.length, 1);
  assert.match(breaks[0].text, /^BOS UP 1\.07900 · trend continuation$/);
  assert.equal(breaks[0].shape, "text");
});

test("trendlines join the last two confirmed swings on each side", () => {
  const annotations = buildPlanAnnotations(plan(), STRUCTURE_OPTIONS);
  const lines = annotations.specs.filter((spec) => spec.key.startsWith("trendline:"));
  assert.deepEqual(lines.map((spec) => spec.key), ["trendline:highs", "trendline:lows"]);
  for (const line of lines) {
    assert.equal(line.shape, "trend_line");
    assert.equal(line.points.length, 2);
    assert.ok(line.points[0].time < line.points[1].time);
  }
});

test("the structure layers are built on every timeframe, and only their shapes name bars", () => {
  const intraday = buildPlanAnnotations(plan(), STRUCTURE_OPTIONS);
  const keys = intraday.specs.map((spec) => spec.key);
  assert.deepEqual(keys.map((key) => key.slice(0, key.indexOf(":"))), [
    "plan", "plan", "plan", "plan", "swing", "swing", "swing", "swing", "level", "break", "trendline", "trendline",
  ]);
  for (const timeframe of ["1", "15", "240", "1D", "1W"]) {
    const annotations = buildPlanAnnotations(plan(), { ...STRUCTURE_OPTIONS, timeframe });
    assert.deepEqual(annotations.specs.map((spec) => spec.key), keys, timeframe);
    assert.deepEqual(annotations.skipped, [], timeframe);
    assert.equal(annotations.signature, intraday.signature, timeframe);
    for (const spec of annotations.specs) {
      // A plan line is horizontal and has no bar; every structure shape must sit on its bars.
      assert.equal(spec.bar_anchored, spec.key.startsWith("plan:") ? undefined : true, `${timeframe} ${spec.key}`);
      assert.equal(Object.hasOwn(spec, "bar_anchored"), !spec.key.startsWith("plan:"), `${timeframe} ${spec.key}`);
    }
  }
  const onlyLevels = buildPlanAnnotations(plan(), { ...STRUCTURE_OPTIONS, timeframe: "1W", layers: ["levels"] });
  assert.deepEqual([onlyLevels.specs.map((spec) => spec.key), onlyLevels.skipped], [["level:level:1"], []]);
  const withoutAnalysis = buildPlanAnnotations(plan(), { ...OPTIONS, timeframe: "1D", layers: ["swings", "trendlines"] });
  assert.deepEqual([withoutAnalysis.specs.length, withoutAnalysis.skipped],
    [0, ["structure_unavailable_for_layer:swings", "structure_unavailable_for_layer:trendlines"]]);
});

// A chart whose answer about each bar-anchored request is chosen by the test: "verified",
// "mismatch", "unverified", "silent" (no bar_anchor at all), "no_position" (no spec_index) or
// "verified_no_position" (says verified but not for which request).
function anchorChart(anchorFor) {
  const live = new Set(["user-1"]);
  const batches = [];
  let counter = 0;
  return {
    live,
    batches,
    async listChartShapes() {
      return [...live].map((id) => ({ id, name: "shape" }));
    },
    async createChartShapes(specs) {
      const offset = batches.reduce((total, batch) => total + batch.length, 0);
      batches.push(specs);
      const added = specs.map((spec, specIndex) => {
        const id = "s" + (++counter);
        live.add(id);
        const answer = spec.bar_anchored === true ? anchorFor(offset + specIndex, spec) : "silent";
        const positioned = answer !== "no_position" && answer !== "verified_no_position";
        return {
          id,
          name: spec.shape,
          ...(positioned ? { spec_index: specIndex } : {}),
          ...(answer === "silent" || answer === "no_position" ? {} : { bar_anchor: positioned ? answer : "verified" }),
        };
      });
      return { requested: specs.length, expected: specs.length, before_count: 0, after_count: live.size, added, unmatched_new: 0, overrides_dropped: 0, errors: [] };
    },
    async removeChartShapes(ids) {
      const removed = [];
      for (const id of ids) if (live.delete(id)) removed.push(id);
      return { requested: ids.length, removed, missing: [], failed: [] };
    },
  };
}

async function drawStructure(tv, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-anchor-"));
  const registryPath = join(directory, "registry.json");
  try {
    let result = null;
    let error = null;
    try {
      result = await applyPlanAnnotations(tv, {
        plan: plan(), symbol: "OANDA:EURUSD", timeframe: "1W", chartIndex: 0, anchorTime: OPTIONS.anchorTime,
        analysis: STRUCTURE_OPTIONS.analysis, layers: ["all"], confirm: true, registryPath, ...overrides,
      });
    } catch (caught) {
      error = caught;
    }
    return { result, error, registry: await readChartAnnotationRegistry(registryPath) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("a weekly or daily drawing asks the chart to place each structure shape on its bar and records the answer", async () => {
  for (const timeframe of ["1W", "1D"]) {
    const tv = anchorChart(() => "verified");
    const { result, error, registry } = await drawStructure(tv, { timeframe });
    assert.equal(error, null);
    assert.equal(result.action, "create");
    assert.deepEqual(tv.batches.length, 1);
    assert.deepEqual(tv.batches[0].map((spec) => spec.bar_anchored), [
      undefined, undefined, undefined, undefined, true, true, true, true, true, true, true, true,
    ]);
    assert.deepEqual(tv.batches[0].slice(0, 4).map((spec) => Object.hasOwn(spec, "bar_anchored")), [false, false, false, false]);
    assert.deepEqual(result.created.map((shape) => shape.bar_anchor), [
      undefined, undefined, undefined, undefined,
      "verified", "verified", "verified", "verified", "verified", "verified", "verified", "verified",
    ]);
    assert.deepEqual(result.created.slice(0, 4).map((shape) => Object.keys(shape)), Array(4).fill(["id", "name"]));
    assert.equal(registry.entries[0].shape_ids.length, 12);
    assert.equal(registry.entries[0].timeframe, timeframe);
  }
});

test("a structure shape on another bar fails the drawing on every timeframe and is removed", async () => {
  for (const timeframe of ["1W", "1D", "15"]) {
    // Request 6 is the third swing label and request 11 the trendline through the highs.
    const tv = anchorChart((position) => (position === 6 || position === 10 ? "mismatch" : "verified"));
    const { result, error, registry } = await drawStructure(tv, { timeframe });
    assert.equal(result, null);
    assert.equal(error.message,
      "2 shape(s) landed on another bar than the one requested (swing:swing:3, trendline:highs); the partial write was removed");
    assert.deepEqual([...tv.live], ["user-1"], timeframe);
    assert.deepEqual(registry.entries, [], timeframe);
  }
});

test("a bar the chart did not confirm fails a weekly or daily drawing and is tolerated intraday", async () => {
  for (const answer of ["unverified", "silent", "no_position", "verified_no_position"]) {
    for (const timeframe of ["1W", "1D"]) {
      const tv = anchorChart((position) => (position === 8 ? answer : "verified"));
      const { result, error, registry } = await drawStructure(tv, { timeframe });
      assert.equal(result, null, `${answer} ${timeframe}`);
      // A shape without a position cannot be tied to a request, so it is named by its id.
      const named = answer.endsWith("no_position") ? "s9" : "level:level:1";
      assert.equal(error.message,
        `the chart did not confirm the bar of 1 shape(s) on ${timeframe} (${named}); ` +
        "draw with layers [\"plan\"] to leave the bar-anchored layers out; the partial write was removed");
      assert.deepEqual([...tv.live], ["user-1"]);
      assert.deepEqual(registry.entries, []);
    }
    const tv = anchorChart((position) => (position === 8 ? answer : "verified"));
    const { result, error, registry } = await drawStructure(tv, { timeframe: "15" });
    assert.equal(error, null, answer);
    assert.equal(result.created[8].bar_anchor, "unverified", answer);
    assert.equal(result.created.filter((shape) => shape.bar_anchor === "verified").length, 7, answer);
    assert.equal(registry.entries[0].shape_ids.length, 12);
  }
});

test("a plan-only drawing names no bar and carries no bar answer", async () => {
  const tv = anchorChart(() => "verified");
  const { result, error } = await drawStructure(tv, { layers: ["plan"], analysis: null });
  assert.equal(error, null);
  assert.deepEqual(result.created.map((shape) => Object.keys(shape)), Array(4).fill(["id", "name"]));
});

test("a misplaced shape in a later batch removes the earlier batches too", async () => {
  const tv = anchorChart((position) => (position === 25 ? "mismatch" : "verified"));
  const { result, error, registry } = await drawStructure(tv, {
    timeframe: "1D", analysis: crowdedAnalysis(), maxSwings: 24, maxLevels: 8, maxBreaks: 8,
  });
  assert.equal(result, null);
  assert.deepEqual(tv.batches.map((batch) => batch.length), [20, 20]);
  // Request 26 is the sixth of the second batch: the 22nd swing label.
  assert.equal(error.message,
    "1 shape(s) landed on another bar than the one requested (swing:swing:21); the partial write was removed");
  assert.deepEqual([...tv.live], ["user-1"]);
  assert.deepEqual(registry.entries, []);
});

test("a shape of unknown ownership is reported before a misplaced one, and stays on the chart", async () => {
  const tv = anchorChart((position) => (position === 5 ? "mismatch" : "verified"));
  const create = tv.createChartShapes.bind(tv);
  tv.createChartShapes = async (specs) => {
    const answer = await create(specs);
    answer.added.pop();
    return { ...answer, unmatched_new: 1 };
  };
  const { result, error } = await drawStructure(tv);
  assert.equal(result, null);
  assert.equal(error.message,
    "1 new shape(s) on the chart have no verified request id and content match; " +
    "they are not recorded and stay on the chart; the shapes that were verified were removed");
  assert.deepEqual([...tv.live], ["user-1", "s12"]);
});

test("a structure layer without an analysis is skipped with a reason, not faked", () => {
  const annotations = buildPlanAnnotations(plan(), { ...OPTIONS, layers: ["plan", "swings", "levels"] });
  assert.equal(annotations.specs.length, 4);
  assert.deepEqual(annotations.skipped, [
    "structure_unavailable_for_layer:swings",
    "structure_unavailable_for_layer:levels",
  ]);
});

test("a refusal draws structure when asked but never a plan layer", () => {
  const annotations = buildPlanAnnotations(
    plan({ status: "no_plan", reason: "counter_higher_timeframe_bias", entries: { market: null, limit: null }, stop: null, targets: [] }),
    STRUCTURE_OPTIONS,
  );
  assert.ok(annotations.skipped.includes("no_plan:counter_higher_timeframe_bias"));
  assert.equal(annotations.specs.some((spec) => spec.key.startsWith("plan:")), false);
  assert.ok(annotations.specs.length > 0, "the structure is still drawn");
});




test("a plan draws entry, stop and both targets with prices in the label", () => {
  const annotations = buildPlanAnnotations(plan(), OPTIONS);
  assert.equal(annotations.specs.length, 4);
  assert.deepEqual(annotations.specs.map((spec) => spec.key), ["plan:entry", "plan:stop", "plan:tp1", "plan:tp2"]);
  assert.equal(annotations.specs[0].price, 1.07835);
  assert.match(annotations.specs[0].text, /ENTRY 1\.07835/);
  assert.match(annotations.specs[1].text, /STOP 1\.07790 · 4\.5 pips/);
  assert.equal(annotations.specs[2].text, "TP1 1.07920 · 1.89R gross · 50%");
  assert.equal(annotations.specs[3].text, "TP2 1.08005 · 3.78R gross · 50%");
  assert.equal(annotations.specs[0].points.length, 1);
  assert.equal(annotations.specs[0].points[0].time, OPTIONS.anchorTime);
  assert.equal(annotations.skipped.length, 0);
});

test("a refusal draws nothing and says why", () => {
  const annotations = buildPlanAnnotations(
    plan({ status: "no_plan", reason: "no_directional_structure", entries: { market: null, limit: null }, stop: null, targets: [] }),
    OPTIONS,
  );
  assert.equal(annotations.specs.length, 0);
  assert.deepEqual(annotations.skipped, ["no_plan:no_directional_structure"]);
});

test("a limit entry is labelled as a limit and carries its trigger", () => {
  const limit = plan({
    status: "conditional",
    entries: {
      market: null,
      limit: {
        style: "limit",
        price: 1.0789,
        basis: "retest of the broken swing high",
        trigger: "requires a 15 close above 1.0789",
        risk_distance: 0.001,
        stop_distance_pips: 10,
        chase: false,
      },
    },
  });
  const annotations = buildPlanAnnotations(limit, OPTIONS);
  assert.match(annotations.specs[0].text, /^ENTRY LIMIT 1\.07890/);
  assert.match(annotations.specs[0].text, /CONDITIONAL$/);
});

test("the signature is stable for the same plan and changes when a price changes", () => {
  const first = buildPlanAnnotations(plan(), OPTIONS);
  const second = buildPlanAnnotations(plan(), OPTIONS);
  assert.equal(first.signature, second.signature);

  const moved = plan();
  moved.stop.price = 1.0778;
  assert.notEqual(buildPlanAnnotations(moved, OPTIONS).signature, first.signature);

  const reanchored = buildPlanAnnotations(plan(), { ...OPTIONS, anchorTime: OPTIONS.anchorTime + 900 });
  assert.notEqual(reanchored.signature, first.signature, "a new bar means a new drawing");
});

test("a quote that moves changes neither the labels nor the signature", () => {
  const first = buildPlanAnnotations(plan(), OPTIONS);
  const requoted = plan();
  for (const target of requoted.targets) {
    target.cost_adjusted_r -= 0.004;
    target.profitability_after_costs = false;
  }
  requoted.snapshot.quote = { bid: 1.07833, ask: 1.07841, mid: 1.07837, spread_price: 0.00008, source: "test", observed_at: null, age_ms: 10 };
  const second = buildPlanAnnotations(requoted, OPTIONS);
  assert.deepEqual(second.specs.map((spec) => spec.text), first.specs.map((spec) => spec.text));
  assert.equal(second.signature, first.signature);

  const unpriced = plan();
  unpriced.targets[0].cost_adjusted_r = null;
  unpriced.targets[0].r_multiple = null;
  assert.equal(buildPlanAnnotations(unpriced, OPTIONS).specs[2].text, "TP1 1.07920 · R unavailable · 50%");
});

test("nothing is created over an empty chart, and nothing is removed from it", () => {
  const annotations = buildPlanAnnotations(plan(), OPTIONS);
  const decision = reconcileAnnotations(null, annotations, new Set());
  assert.equal(decision.action, "create");
  assert.deepEqual(decision.remove_ids, []);
});

test("an identical overlay already on the chart is left alone", () => {
  const annotations = buildPlanAnnotations(plan(), OPTIONS);
  const previous = { signature: annotations.signature, shape_ids: ["a", "b", "c", "d"], analysis_id: annotations.analysis_id };
  const decision = reconcileAnnotations(previous, annotations, new Set(["a", "b", "c", "d"]));
  assert.equal(decision.action, "unchanged");
  assert.deepEqual(decision.remove_ids, []);
});

test("a changed plan replaces only the ids it owns", () => {
  const annotations = buildPlanAnnotations(plan(), OPTIONS);
  const previous = { signature: "older", shape_ids: ["a", "b", "c", "d"], analysis_id: "plan-old" };
  // The user's own shapes "u1" and "u2" are on the chart but must never be named.
  const decision = reconcileAnnotations(previous, annotations, new Set(["a", "b", "c", "d", "u1", "u2"]));
  assert.equal(decision.action, "replace");
  assert.deepEqual(decision.remove_ids, ["a", "b", "c", "d"]);
});

test("a partially deleted overlay is redrawn whole instead of being left half applied", () => {
  const annotations = buildPlanAnnotations(plan(), OPTIONS);
  const previous = { signature: annotations.signature, shape_ids: ["a", "b", "c", "d"], analysis_id: annotations.analysis_id };
  const decision = reconcileAnnotations(previous, annotations, new Set(["a", "c"]));
  assert.equal(decision.action, "replace");
  assert.deepEqual(decision.remove_ids, ["a", "c"]);
  assert.deepEqual(decision.dropped_ids, ["b", "d"]);
});

test("a refusal clears the previous overlay but never touches the user's shapes", () => {
  const refusal = buildPlanAnnotations(plan({ status: "no_plan", reason: "stop_inside_noise", entries: { market: null, limit: null }, stop: null, targets: [] }), OPTIONS);
  const previous = { signature: "older", shape_ids: ["a", "b"], analysis_id: "plan-old" };
  const decision = reconcileAnnotations(previous, refusal, new Set(["a", "b", "u1"]));
  assert.equal(decision.action, "clear");
  assert.deepEqual(decision.remove_ids, ["a", "b"]);
});

test("a refusal with nothing drawn is a no-op", () => {
  const refusal = buildPlanAnnotations(plan({ status: "no_plan", reason: "x", entries: { market: null, limit: null }, stop: null, targets: [] }), OPTIONS);
  const decision = reconcileAnnotations(null, refusal, new Set(["u1"]));
  assert.equal(decision.action, "nothing_to_do");
});

test("the registry path can be overridden, and the default lives under the user's home", () => {
  assert.equal(resolveChartAnnotationRegistryPath("C:/tmp/a.json"), "C:/tmp/a.json");
  assert.match(resolveChartAnnotationRegistryPath(undefined), /\.tradingview-mcp[\\/]chart-annotations\.json$/);
});

test("registry entries round-trip through an atomic write, one per chart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-"));
  const path = join(directory, "registry.json");
  try {
    assert.deepEqual(await readChartAnnotationRegistry(path), { schema_version: "1.0", entries: [] });

    const now = new Date().toISOString();
    const key = chartAnnotationKey("OANDA:EURUSD", "15", 0);
    const first = upsertChartAnnotationEntry(await readChartAnnotationRegistry(path), {
      chart_key: key, symbol: "OANDA:EURUSD", timeframe: "15", chart_index: 0,
      analysis_id: "plan-1", signature: "sig-1", shape_ids: ["a", "b"], created_at: now, updated_at: now,
    });
    await writeChartAnnotationRegistry(first, path);

    const read = await readChartAnnotationRegistry(path);
    assert.equal(read.entries.length, 1);
    assert.deepEqual(findChartAnnotationEntry(read, key).shape_ids, ["a", "b"]);

    const replaced = upsertChartAnnotationEntry(read, {
      chart_key: key, symbol: "OANDA:EURUSD", timeframe: "15", chart_index: 0,
      analysis_id: "plan-2", signature: "sig-2", shape_ids: ["c"], created_at: now, updated_at: now,
    });
    assert.equal(replaced.entries.length, 1, "one overlay per chart key");
    assert.deepEqual(replaced.entries[0].shape_ids, ["c"]);

    await writeChartAnnotationRegistry(removeChartAnnotationEntry(replaced, key), path);
    assert.deepEqual((await readChartAnnotationRegistry(path)).entries, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a corrupt registry is refused instead of silently overwritten", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-"));
  const path = join(directory, "registry.json");
  try {
    await writeFile(path, "{ not json", "utf8");
    await assert.rejects(() => readChartAnnotationRegistry(path), /not valid JSON/);
    assert.equal(await readFile(path, "utf8"), "{ not json", "the unreadable file is left in place");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("entries for other charts survive a write for this chart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-"));
  const path = join(directory, "registry.json");
  try {
    const now = new Date().toISOString();
    let registry = { schema_version: "1.0", entries: [] };
    for (const [symbol, index] of [["OANDA:EURUSD", 0], ["OANDA:GBPUSD", 1]]) {
      registry = upsertChartAnnotationEntry(registry, {
        chart_key: chartAnnotationKey(symbol, "15", index), symbol, timeframe: "15", chart_index: index,
        analysis_id: `plan-${index}`, signature: "sig", shape_ids: ["a"], created_at: now, updated_at: now,
      });
    }
    await writeChartAnnotationRegistry(registry, path);
    const read = await readChartAnnotationRegistry(path);
    assert.equal(read.entries.length, 2);
    assert.equal(findChartAnnotationEntry(read, chartAnnotationKey("OANDA:GBPUSD", "15", 1)).analysis_id, "plan-1");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function fakeChart(shapeIds) {
  const live = new Set(shapeIds);
  return {
    async listChartShapes() {
      return [...live].map((id) => ({ id, name: "horizontal_line" }));
    },
    async createChartShapes() {
      throw new Error("not used");
    },
    async removeChartShapes(ids) {
      const removed = [];
      for (const id of ids) if (live.delete(id)) removed.push(id);
      return { requested: ids.length, removed, missing: [], failed: [] };
    },
    live,
  };
}

async function registryWith(chartKey, verified = true) {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-"));
  const path = join(directory, "registry.json");
  const now = new Date().toISOString();
  const registry = upsertChartAnnotationEntry({ schema_version: "1.0", entries: [] }, {
    chart_key: chartKey, symbol: "OANDA:EURUSD", timeframe: "15", chart_index: 0,
    ownership: verified ? "returned_id_verified" : undefined,
    analysis_id: "plan-1", signature: "sig-1", shape_ids: ["a", "b"], created_at: now, updated_at: now,
  });
  await writeChartAnnotationRegistry(registry, path);
  return { path, directory };
}

test("a drawing keyed on the analysis timeframe is still found from a chart on another timeframe", async () => {
  const { path, directory } = await registryWith(chartAnnotationKey("OANDA:EURUSD", "15", 0));
  const tv = fakeChart(["a", "b", "u1"]);
  try {
    const read = await readPlanAnnotations(tv, { symbol: "OANDA:EURUSD", timeframe: "1", chartIndex: 0, registryPath: path });
    assert.equal(read.matched_by, "chart_symbol");
    assert.equal(read.chart_key, "0|OANDA:EURUSD|15");
    assert.equal(read.entry.present_shapes, 2);
    assert.deepEqual(read.entry.missing_shape_ids, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("clearing from a different chart timeframe never falls back to another overlay", async () => {
  const { path, directory } = await registryWith(chartAnnotationKey("OANDA:EURUSD", "15", 0));
  const tv = fakeChart(["a", "b", "u1"]);
  try {
    const preview = await clearPlanAnnotations(tv, { symbol: "OANDA:EURUSD", timeframe: "1", chartIndex: 0, confirm: false, registryPath: path });
    assert.equal(preview.would_remove, 0);
    assert.equal(preview.removed.length, 0);
    assert.equal(preview.unowned_shapes_left_alone, 3);

    const other = await clearPlanAnnotations(tv, { symbol: "OANDA:EURUSD", timeframe: "1", chartIndex: 0, confirm: true, registryPath: path });
    assert.deepEqual(other.removed, []);
    assert.equal(tv.live.size, 3);
    assert.equal((await readChartAnnotationRegistry(path)).entries.length, 1);
    const cleared = await clearPlanAnnotations(tv, { symbol: "OANDA:EURUSD", timeframe: "15", chartIndex: 0, confirm: true, registryPath: path });
    assert.deepEqual(cleared.removed.sort(), ["a", "b"]);
    assert.deepEqual([...tv.live], ["u1"], "the user's shape survives");
    assert.deepEqual((await readChartAnnotationRegistry(path)).entries, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a chart with no recorded overlay reports no entry instead of another chart's drawing", async () => {
  const { path, directory } = await registryWith(chartAnnotationKey("OANDA:EURUSD", "15", 0));
  const tv = fakeChart(["u1"]);
  try {
    const read = await readPlanAnnotations(tv, { symbol: "OANDA:GBPUSD", timeframe: "15", chartIndex: 0, registryPath: path });
    assert.equal(read.matched_by, "none");
    assert.equal(read.entry, null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function creatingChart() {
  const live = new Set(["u1"]);
  const batches = [];
  let counter = 0;
  return {
    batches,
    live,
    async listChartShapes() {
      return [...live].map((id) => ({ id, name: "shape" }));
    },
    async createChartShapes(specs) {
      batches.push(specs.length);
      if (specs.length > 20) throw new Error("the chart API accepts at most 20 shapes per call");
      const added = specs.map((spec) => {
        const id = "s" + (++counter);
        live.add(id);
        return { id, name: spec.shape };
      });
      return { requested: specs.length, expected: specs.length, before_count: 0, after_count: live.size, added, overrides_dropped: 0, errors: [] };
    },
    async removeChartShapes(ids) {
      const removed = [];
      for (const id of ids) if (live.delete(id)) removed.push(id);
      return { requested: ids.length, removed, missing: [], failed: [] };
    },
  };
}

function manySwings(count) {
  const swings = [];
  for (let index = 0; index < count; index += 1) {
    const high = index % 2 === 1;
    swings.push(swing(index, high ? "high" : "low", high ? "HH" : "HL", high ? 1.08 + index * 0.0001 : 1.077 - index * 0.0001));
  }
  return swings;
}

test("an overlay larger than one chart-API call is written in batches and recorded whole", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-"));
  const registryPath = join(directory, "registry.json");
  const tv = creatingChart();
  try {
    const analysis = analysisFixture({
      swings: manySwings(24),
      levels: Array.from({ length: 8 }, (_, index) => ({
        id: "level:" + index, price: 1.08 + index * 0.0002,
        zone: { lower: 1.0799 + index * 0.0002, upper: 1.0801 + index * 0.0002 },
        side: index % 2 === 0 ? "resistance" : "support", original_role: "swing_high", role_flip: false,
        pivot_count: 2, touch_episodes: 3, confirmed_rejections: 1, cross_through_episodes: 0,
        last_touch_at: null, last_touch_confirmed_at: null, distance_bps: 10, score: 90 - index,
        strength: "strong", known_at: "2026-12-11T00:00:00.000Z", origin_ids: ["p1"],
      })),
      breaks: Array.from({ length: 8 }, (_, index) => ({
        id: "break:" + index, kind: index % 2 === 0 ? "bos" : "choch", direction: index % 2 === 0 ? "bullish" : "bearish",
        level: 1.079 + index * 0.0001, level_swing_id: swingKey + ":" + index,
        level_confirmed_at: "2026-12-12T08:00:00.000Z", bar_index: 10 + index, time: 1_765_999_000 + index * 900,
        time_iso: "2026-12-12T09:00:00.000Z", close: 1.0792, confirmed_at: "2026-12-12T09:15:00.000Z",
        state_before: "range", structural_context: "trend_continuation", extension_atr: 0.4,
      })),
    });
    const result = await applyPlanAnnotations(tv, {
      plan: plan(), symbol: "OANDA:EURUSD", timeframe: "15", chartIndex: 0,
      anchorTime: OPTIONS.anchorTime, analysis, layers: ["all"], maxSwings: 24, maxLevels: 8, maxBreaks: 8,
      confirm: true, registryPath,
    });
    assert.equal(result.created.length, 40, "MAX_SPECS caps the overlay");
    assert.equal(result.capacity.chart_limit, null, "no chart-wide limit is assumed by default");
    assert.ok(tv.batches.length >= 2, "written in more than one call");
    assert.ok(tv.batches.every((size) => size <= 20), "no batch exceeds the chart API cap");
    assert.equal(tv.batches.reduce((total, size) => total + size, 0), 40);
    assert.equal(tv.live.size, 41, "40 owned shapes plus the user's own");
    const registry = await readChartAnnotationRegistry(registryPath);
    assert.equal(registry.entries[0].shape_ids.length, 40);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function crowdedAnalysis() {
  return analysisFixture({
    swings: manySwings(24),
    levels: Array.from({ length: 8 }, (_, index) => ({
      id: "level:" + index, price: 1.08 + index * 0.0002,
      zone: { lower: 1.0799 + index * 0.0002, upper: 1.0801 + index * 0.0002 },
      side: index % 2 === 0 ? "resistance" : "support", original_role: "swing_high", role_flip: false,
      pivot_count: 2, touch_episodes: 3, confirmed_rejections: 1, cross_through_episodes: 0,
      last_touch_at: null, last_touch_confirmed_at: null, distance_bps: 10, score: 90 - index,
      strength: "strong", known_at: "2026-12-11T00:00:00.000Z", origin_ids: ["p1"],
    })),
    breaks: Array.from({ length: 8 }, (_, index) => ({
      id: "break:" + index, kind: index % 2 === 0 ? "bos" : "choch", direction: index % 2 === 0 ? "bullish" : "bearish",
      level: 1.079 + index * 0.0001, level_swing_id: swingKey + ":" + index,
      level_confirmed_at: "2026-12-12T08:00:00.000Z", bar_index: 10 + index, time: 1_765_999_000 + index * 900,
      time_iso: "2026-12-12T09:00:00.000Z", close: 1.0792, confirmed_at: "2026-12-12T09:15:00.000Z",
      state_before: "range", structural_context: "trend_continuation", extension_atr: 0.4,
    })),
  });
}

test("when chart space is short the plan is kept and the least important layers are dropped", () => {
  const annotations = buildPlanAnnotations(plan(), {
    ...OPTIONS, analysis: crowdedAnalysis(), layers: ["all"],
    maxSwings: 24, maxLevels: 8, maxBreaks: 8, maxSpecs: 6,
  });
  assert.equal(annotations.specs.length, 6);
  const keys = annotations.specs.map((spec) => spec.key);
  assert.ok(keys.includes("plan:entry") && keys.includes("plan:stop") && keys.includes("plan:tp1") && keys.includes("plan:tp2"));
  assert.ok(keys.filter((key) => key.startsWith("level:")).length >= 2, "levels outrank swings");
  assert.equal(keys.filter((key) => key.startsWith("trendline:")).length, 0, "trendlines go last");
  assert.ok(annotations.skipped.includes("specs_truncated_from:46:capacity:6"), JSON.stringify(annotations.skipped));
  assert.ok(annotations.skipped.some((item) => item.startsWith("capacity_dropped:")));
});

test("the overlay is planned against the chart's own drawing limit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-"));
  const registryPath = join(directory, "registry.json");
  const tv = creatingChart();
  for (let index = 0; index < 8; index += 1) tv.live.add("user" + index);
  try {
    const result = await applyPlanAnnotations(tv, {
      plan: plan(), symbol: "OANDA:EURUSD", timeframe: "15", chartIndex: 0,
      anchorTime: OPTIONS.anchorTime, analysis: crowdedAnalysis(), layers: ["all"],
      maxSwings: 24, maxLevels: 8, maxBreaks: 8, maxChartShapes: 27, confirm: true, registryPath,
    });
    assert.equal(result.capacity.chart_limit, 27);
    assert.equal(result.capacity.chart_shapes, 9);
    assert.equal(result.capacity.available, 18);
    assert.equal(result.created.length, 18);
    assert.equal(result.capacity.reached, false);
    assert.ok(result.specs.some((spec) => spec.key === "plan:entry"), "the plan always fits");
    assert.equal(tv.live.size, 27, "exactly the chart limit");
    const registry = await readChartAnnotationRegistry(registryPath);
    assert.equal(registry.entries[0].shape_ids.length, 18);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("chart limits are opt-in and a zero budget leaves a previous overlay untouched", async () => {
  const previousLimit = process.env.TV_MAX_CHART_SHAPES;
  try {
    delete process.env.TV_MAX_CHART_SHAPES;
    assert.equal(resolveMaxChartShapes(), null);
    process.env.TV_MAX_CHART_SHAPES = "18";
    assert.equal(resolveMaxChartShapes(), 18);
  } finally {
    if (previousLimit === undefined) delete process.env.TV_MAX_CHART_SHAPES;
    else process.env.TV_MAX_CHART_SHAPES = previousLimit;
  }

  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-zero-budget-"));
  const registryPath = join(directory, "registry.json");
  const tv = creatingChart();
  try {
    const first = await applyPlanAnnotations(tv, {
      plan: plan(), symbol: "OANDA:EURUSD", timeframe: "15", chartIndex: 0,
      anchorTime: OPTIONS.anchorTime, confirm: true, registryPath, maxChartShapes: 20,
    });
    const owned = first.created.map((shape) => shape.id);
    for (let index = 0; index < 20; index += 1) tv.live.add("other-" + index);

    const changedPlan = plan();
    changedPlan.stop.price -= 0.0001;
    const result = await applyPlanAnnotations(tv, {
      plan: changedPlan, symbol: "OANDA:EURUSD", timeframe: "15", chartIndex: 0,
      anchorTime: OPTIONS.anchorTime, confirm: true, registryPath, maxChartShapes: 20,
    });
    assert.equal(result.action, "nothing_to_do");
    assert.equal(result.would_remove, 0);
    assert.equal(result.removed.length, 0);
    assert.deepEqual(owned.filter((id) => tv.live.has(id)), owned);
    const registry = await readChartAnnotationRegistry(registryPath);
    assert.deepEqual(registry.entries[0].shape_ids, owned);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a chart that silently refuses shapes keeps what landed instead of failing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotations-"));
  const registryPath = join(directory, "registry.json");
  const tv = creatingChart();
  let budget = 5;
  tv.createChartShapes = async (specs) => {
    const accepted = specs.slice(0, Math.max(0, budget));
    budget -= accepted.length;
    const added = accepted.map((spec) => {
      const id = "s" + (tv.live.size + 1) + spec.shape;
      tv.live.add(id);
      return { id, name: spec.shape };
    });
    return { requested: specs.length, expected: specs.length, before_count: 0, after_count: tv.live.size, added, overrides_dropped: 0, errors: [] };
  };
  try {
    const result = await applyPlanAnnotations(tv, {
      plan: plan(), symbol: "OANDA:EURUSD", timeframe: "15", chartIndex: 0,
      anchorTime: OPTIONS.anchorTime, analysis: crowdedAnalysis(), layers: ["all"],
      maxSwings: 24, maxLevels: 8, maxBreaks: 8, maxChartShapes: 100, confirm: true, registryPath,
    });
    assert.equal(result.capacity.reached, true);
    assert.equal(result.created.length, 5);
    assert.ok(result.skipped.some((item) => item.startsWith("capacity_reached:5_of_")));
    assert.ok(result.skipped.some((item) => item.startsWith("capacity_skipped:swing:")));
    assert.equal(result.capacity.requested, 40);
    assert.equal(result.skipped.filter((item) => item.startsWith("capacity_skipped:")).length, 35,
      "every request that did not land is named, including the batch that was never sent");
    const registry = await readChartAnnotationRegistry(registryPath);
    assert.equal(registry.entries[0].shape_ids.length, 5, "only what the chart kept is recorded");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an overlay shorter than the plan is redrawn instead of reported unchanged", () => {
  const annotations = buildPlanAnnotations(plan(), {
    ...OPTIONS, analysis: crowdedAnalysis(), layers: ["all"], maxSwings: 4, maxLevels: 2, maxBreaks: 2,
  });
  const live = new Set(["a", "b"]);
  const decision = reconcileAnnotations(
    { signature: annotations.signature, shape_ids: ["a", "b"], analysis_id: "plan-abc123" },
    { signature: annotations.signature, specs: annotations.specs },
    live,
  );
  assert.equal(decision.action, "replace");
  assert.match(decision.reason, /short/);
});

test("legacy content-only ownership cannot authorize removal or replacement", async (t) => {
  const { path, directory } = await registryWith(chartAnnotationKey(OPTIONS.symbol, OPTIONS.timeframe, 0), false);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tv = fakeChart(["a", "b"]);
  const options = { ...OPTIONS, registryPath: path, confirm: true };
  assert.equal((await readPlanAnnotations(tv, options)).entry.ownership_verified, false);
  await assert.rejects(() => clearPlanAnnotations(tv, options), /unverified ownership/);
  await assert.rejects(() => applyPlanAnnotations(tv, { ...options, plan: plan() }), /unverified ownership/);
  assert.deepEqual([...tv.live], ["a", "b"]);
});
