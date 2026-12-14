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

    // The same plan under a quote that moved: the cost-adjusted multiples differ, the drawing does not.
    const requoted = plan();
    for (const target of requoted.targets) target.cost_adjusted_r -= 0.004;
    const unchanged = await applyPlanAnnotations(tv, { ...options, plan: requoted, confirm: true, registryPath });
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

// outcomeFor(specIndex) says what the chart does with each request: "match" stores it as sent,
// "differs" stores a shape that no longer equals the request, "refused" stores nothing.
function matchingChart(initialIds, outcomeFor) {
  const live = new Map(initialIds.map((id) => [id, { id, name: `shape-${id}` }]));
  let next = 1;
  return {
    live,
    async listChartShapes() {
      return [...live.values()];
    },
    async createChartShapes(specs) {
      const before = live.size;
      const added = [];
      let unmatched = 0;
      specs.forEach((spec, specIndex) => {
        const outcome = outcomeFor(specIndex);
        if (outcome === "refused") return;
        const id = (outcome === "match" ? "owned-" : "stray-") + next++;
        live.set(id, { id, name: spec.shape });
        if (outcome === "match") added.push({ id, name: spec.shape, spec_index: specIndex });
        else unmatched += 1;
      });
      return {
        requested: specs.length, expected: specs.length, before_count: before, after_count: live.size,
        added, unmatched_new: unmatched, overrides_dropped: 0, errors: [],
      };
    },
    async removeChartShapes(ids) {
      const removed = [];
      for (const id of ids) if (live.delete(id)) removed.push(id);
      return { requested: ids.length, removed, missing: [], failed: [] };
    },
  };
}

test("a new shape that matches no request fails the write instead of being reported as a full chart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotation-service-unmatched-"));
  const registryPath = join(directory, "registry.json");
  // The chart stores the stop line differently from the request; the other three match.
  const tv = matchingChart(["user-1"], (specIndex) => (specIndex === 1 ? "differs" : "match"));
  try {
    await assert.rejects(
      () => applyPlanAnnotations(tv, { ...options, plan: plan(), confirm: true, registryPath }),
      (error) => {
        assert.equal(error.message,
          "1 new shape(s) on the chart have no verified request id and content match; " +
          "they are not recorded and stay on the chart; the shapes that were verified were removed");
        return true;
      },
    );
    assert.deepEqual([...tv.live.keys()].sort(), ["stray-2", "user-1"]);
    const registry = await readChartAnnotationRegistry(registryPath);
    assert.deepEqual(registry.entries, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a full chart names the requests that did not land by their position", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotation-service-capacity-"));
  const registryPath = join(directory, "registry.json");
  // The chart keeps the entry and the first target and silently refuses the other two.
  const tv = matchingChart(["user-1"], (specIndex) => (specIndex === 0 || specIndex === 2 ? "match" : "refused"));
  try {
    const result = await applyPlanAnnotations(tv, { ...options, plan: plan(), confirm: true, registryPath });
    assert.equal(result.action, "create");
    assert.equal(result.capacity.reached, true);
    assert.deepEqual(result.created, [
      { id: "owned-1", name: "horizontal_line" },
      { id: "owned-2", name: "horizontal_line" },
    ]);
    assert.deepEqual(result.skipped.filter((item) => item.startsWith("capacity_")),
      ["capacity_reached:2_of_4", "capacity_skipped:plan:stop", "capacity_skipped:plan:tp2"]);
    const registry = await readChartAnnotationRegistry(registryPath);
    assert.deepEqual(registry.entries[0].shape_ids, ["owned-1", "owned-2"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a foreign shape that appears during a complete write is neither recorded nor a failure", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tv-annotation-service-foreign-"));
  const registryPath = join(directory, "registry.json");
  const tv = matchingChart(["user-1"], () => "match");
  const create = tv.createChartShapes.bind(tv);
  tv.createChartShapes = async (specs) => {
    const result = await create(specs);
    tv.live.set("user-2", { id: "user-2", name: "trend_line" });
    return { ...result, after_count: tv.live.size, unmatched_new: 1 };
  };
  try {
    const result = await applyPlanAnnotations(tv, { ...options, plan: plan(), confirm: true, registryPath });
    assert.equal(result.action, "create");
    assert.equal(result.capacity.reached, false);
    assert.equal(result.created.length, 4);
    const registry = await readChartAnnotationRegistry(registryPath);
    assert.deepEqual(registry.entries[0].shape_ids, ["owned-1", "owned-2", "owned-3", "owned-4"]);

    const cleared = await clearPlanAnnotations(tv, { ...options, confirm: true, registryPath });
    assert.equal(cleared.removed.length, 4);
    assert.deepEqual([...tv.live.keys()].sort(), ["user-1", "user-2"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("partial creation reports the original and unconfirmed rollback without claiming success", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "tv-rollback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const failure of ["throw", "refused", "still live"]) {
    const tv = fakeChart(["user"]);
    tv.setCreateFailureCount(1);
    tv.removeChartShapes = async (ids) => {
      assert.deepEqual(ids, ["created-1"]);
      if (failure === "throw") throw new Error("removal unavailable");
      if (failure === "refused") return { removed: [], failed: [{ id: ids[0], error: "refused" }] };
      return { removed: ids, failed: [] };
    };
    const registryPath = join(directory, "registry.json");
    await assert.rejects(() => applyPlanAnnotations(tv, { ...options, plan: plan(), confirm: true, registryPath }), error => {
      assert.match(error.message, /simulated partial create.*rollback.*created-1/);
      assert.doesNotMatch(error.message, /was removed/);
      if (failure === "throw") assert.match(error.message, /removal unavailable/);
      return true;
    });
    assert.equal(tv.live.has("user"), true);
    assert.deepEqual((await readChartAnnotationRegistry(registryPath)).entries, []);
  }
});
