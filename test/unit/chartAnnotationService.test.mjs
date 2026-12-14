import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPlanAnnotations, clearPlanAnnotations } from "../../build/chartAnnotationService.js";
import { readChartAnnotationRegistry } from "../../build/chartAnnotationRegistry.js";

function plan(overrides = {}) {
  return {
    schema_version: "1.0",
    plan_id: "plan-unit",
    status: "plan",
    reason: null,
    reason_detail: null,
    direction: "long",
    entries: {
      market: {
        style: "market",
        price: 1.07835,
        basis: "closed-bar confirmation",
        trigger: null,
        risk_distance: 0.00045,
        stop_distance_pips: 4.5,
        chase: false,
      },
      limit: null,
    },
    stop: {
      price: 1.0779,
      basis: "below confirmed swing low",
      swing_id: "low:test",
      atr_multiple: 0.93,
      distance_pips: 4.5,
    },
    targets: [
      {
        label: "tp1",
        price: 1.0792,
        basis: "confirmed resistance",
        level_id: "level:test",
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
        basis: "confirmed resistance",
        level_id: "level:test-2",
        level_score: 61,
        distance_pips: 17,
        r_multiple: 3.78,
        cost_adjusted_r: 3.42,
        profitability_after_costs: true,
        allocation_percent: 50,
      },
    ],
    snapshot: {
      symbol: "OANDA:EURUSD",
      timeframe: "15",
      last_bar_at: "2026-12-12T10:00:00.000Z",
      last_close: 1.07835,
      bars_used: 300,
      quote: null,
      quote_stale: null,
    },
    ...overrides,
  };
}

function fakeChart(initialIds = []) {
  const live = new Map(initialIds.map((id) => [id, { id, name: `shape-${id}` }]));
  let next = 1;
  let createFailureCount = null;
  return {
    live,
    setCreateFailureCount(count) {
      createFailureCount = count;
    },
    async listChartShapes() {
      return [...live.values()];
    },
    async createChartShapes(specs) {
      const count = createFailureCount ?? specs.length;
      const added = [];
      for (let index = 0; index < count; index++) {
        const id = `created-${next++}`;
        live.set(id, { id, name: "horizontal_line" });
        added.push({ id, name: "horizontal_line" });
      }
      createFailureCount = null;
      return {
        added,
        before: [],
        after: [...live.values()],
        errors: added.length === specs.length ? [] : ["simulated partial create"],
      };
    },
    async removeChartShapes(ids) {
      const removed = [];
      const failed = [];
      for (const id of ids) {
        if (live.has(id)) {
          live.delete(id);
          removed.push(id);
        } else {
          failed.push({ id, error: "missing" });
        }
      }
      return { removed, failed, missing: [...failed].map((item) => item.id), live: [...live.values()] };
    },
  };
}

const options = {
  symbol: "OANDA:EURUSD",
  timeframe: "15",
  chartIndex: 0,
  anchorTime: 1_766_000_000,
  pipSize: 0.0001,
};

test("preview does not create or remove chart shapes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotation-service-preview-"));
  const registryPath = join(directory, "registry.json");
  const tv = fakeChart(["user-1"]);
  try {
    const result = await applyPlanAnnotations(tv, { ...options, plan: plan(), confirm: false, registryPath });
    assert.equal(result.preview, true);
    assert.equal(result.action, "preview");
    assert.equal(result.created.length, 0);
    assert.equal(result.removed.length, 0);
    assert.equal(tv.live.size, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("create, unchanged re-run, replace, and clear preserve unrelated shapes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotation-service-lifecycle-"));
  const registryPath = join(directory, "registry.json");
  const tv = fakeChart(["user-1"]);
  try {
    const created = await applyPlanAnnotations(tv, { ...options, plan: plan(), confirm: true, registryPath });
    assert.equal(created.action, "create");
    assert.equal(created.created.length, 4);
    assert.equal(created.registry_path, "registry.json");
    assert.equal(JSON.stringify(created).includes(directory), false);
    assert.equal(tv.live.has("user-1"), true);

    const unchanged = await applyPlanAnnotations(tv, { ...options, plan: plan(), confirm: true, registryPath });
    assert.equal(unchanged.action, "unchanged");
    assert.equal(unchanged.created.length, 0);
    assert.equal(unchanged.removed.length, 0);
    assert.equal(tv.live.has("user-1"), true);

    const moved = plan();
    moved.stop.price = 1.0778;
    const replaced = await applyPlanAnnotations(tv, { ...options, plan: moved, confirm: true, registryPath });
    assert.equal(replaced.action, "replace");
    assert.equal(replaced.removed.length, 4);
    assert.equal(replaced.created.length, 4);
    assert.equal(tv.live.has("user-1"), true);

    const cleared = await clearPlanAnnotations(tv, { ...options, confirm: true, registryPath });
    assert.equal(cleared.action, "clear");
    assert.equal(cleared.removed.length, 4);
    assert.equal(cleared.unowned_shapes_left_alone, 1);
    assert.equal(tv.live.has("user-1"), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("partial chart creation is rolled back and the registry is unchanged", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotation-service-rollback-"));
  const registryPath = join(directory, "registry.json");
  const tv = fakeChart(["user-1"]);
  tv.setCreateFailureCount(2);
  try {
    await assert.rejects(
      () => applyPlanAnnotations(tv, { ...options, plan: plan(), confirm: true, registryPath }),
      /accepted 2 of 4 shapes/,
    );
    assert.equal(tv.live.has("user-1"), true);
    assert.equal(tv.live.size, 1);
    const registry = await readChartAnnotationRegistry(registryPath);
    assert.deepEqual(registry.entries, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
