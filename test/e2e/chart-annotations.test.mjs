import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CdpClient } from "../../build/cdp.js";
import { TradingView } from "../../build/tradingview.js";

const CONFIG_ENV = "TRADINGVIEW_CHART_ANNOTATIONS_E2E_CONFIG";
let config = null;
if (process.env[CONFIG_ENV]) {
  try {
    config = JSON.parse(process.env[CONFIG_ENV]);
  } catch (err) {
    throw new Error(`Invalid JSON in ${CONFIG_ENV}: ${err.message}`);
  }
}

function payload(result, name) {
  const text = result.content?.find((item) => item.type === "text")?.text;
  if (typeof text !== "string") throw new Error(`${name} returned no text`);
  if (result.isError === true) throw new Error(`${name} failed: ${text}`);
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${name} returned non-JSON payload: ${text} (${err.message})`);
  }
}

test("trade-plan chart annotations over MCP stdio and live TradingView", {
  skip: config ? false : `${CONFIG_ENV} is not set`,
  timeout: 90_000,
}, async (t) => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["build/index.js"],
    cwd: process.cwd(),
    env: Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined)),
    stderr: "pipe",
  });
  const stderr = [];
  transport.stderr?.on("data", (chunk) => stderr.push(String(chunk)));
  const client = new Client({ name: "tradingview-chart-annotations-e2e", version: "1.0.0" });
  let userShapeId = null;
  let cleanupChartIndex = null;
  // One CDP connection for the whole test, closed in finally so the runner does not hang on an
  // open WebSocket after the assertions finish.
  const cdp = new CdpClient();
  const tv = new TradingView(cdp);
  try {
    await client.connect(transport);
    const call = async (name, args, timeout = 60_000) =>
      payload(await client.callTool({ name, arguments: args }, undefined, { timeout }), name);

    const tools = await client.listTools();
    for (const name of ["get_trade_plan", "draw_trade_plan_on_chart", "get_chart_annotations", "clear_chart_annotations"]) {
      assert.ok(tools.tools.some((tool) => tool.name === name), `missing MCP tool ${name}`);
    }

    const before = await call("get_chart_context", {});
    const chartIndex = config.chart_index ?? before.activeChartIndex;
    assert.notEqual(chartIndex, null, "no active chart");
    const chart = before.charts.find((item) => item.index === chartIndex);
    assert.ok(chart, `chart index ${chartIndex} is not in the layout`);

    const baseArgs = {
      symbol: config.symbol ?? chart.symbol,
      timeframe: config.timeframe ?? "15",
      chart_index: chartIndex,
      count: config.count,
      higher_timeframes: config.higher_timeframes,
      risk_percent: config.risk_percent,
      min_reward_risk: config.min_reward_risk,
      allow_counter_bias: config.allow_counter_bias,
      confirm: false,
    };

    const previewPlan = await call("get_trade_plan", baseArgs);
    assert.equal(previewPlan.status === "confirmation_required" || typeof previewPlan.status === "string", true);
    const preview = await call("draw_trade_plan_on_chart", baseArgs);
    // A preview can only be built from a plan, and the plan needs the analysis timeframe on screen.
    if (preview.status === "confirmation_required") {
      assert.ok(preview.quality_issues.includes("confirm_required_for_temporary_timeframe_switch"));
    } else {
      assert.equal(preview.drawing.preview, true);
    }

    if (config.confirm) {
      const liveArgs = { ...baseArgs, confirm: true };
      cleanupChartIndex = chartIndex;
      // A confirm:false preview cannot build a plan when the analysis timeframe is not on screen,
      // so resolve the plan through the confirmed read before deciding whether there is one to draw.
      const livePlan = preview.plan ?? (await call("get_trade_plan", liveArgs));
      if (livePlan.plan?.status === "plan" || livePlan.plan?.status === "conditional") {
        const created = await call("draw_trade_plan_on_chart", liveArgs);
        assert.equal(created.drawing.preview, false);
        assert.ok(["create", "replace", "unchanged"].includes(created.drawing.action));

        const annotated = await call("get_chart_annotations", {
          symbol: liveArgs.symbol,
          timeframe: liveArgs.timeframe,
          chart_index: chartIndex,
        });
        assert.ok(annotated.entry !== null);
        assert.equal(annotated.entry.present_shapes, annotated.entry.recorded_shapes);

        const unchanged = await call("draw_trade_plan_on_chart", liveArgs);
        assert.equal(unchanged.drawing.action, "unchanged");
      } else {
        t.diagnostic(`live drawing skipped: trade plan status=${preview.plan?.status ?? "unknown"}`);
      }

      const anchor = preview.plan?.snapshot?.last_bar_at
        ? Math.floor(Date.parse(preview.plan.snapshot.last_bar_at) / 1000)
        : 0;
      const userDrawing = await tv.createChartShapes([{
        shape: "horizontal_line",
        points: [{ time: anchor, price: chart.symbol.includes("EURUSD") ? 1.23456 : 12345 }],
        text: "E2E USER SHAPE - DO NOT REMOVE",
        overrides: {
          linecolor: "#FF9800",
          linewidth: 1,
          showLabel: true,
          textcolor: "#FF9800",
        },
      }], chartIndex);
      userShapeId = userDrawing.added[0]?.id ?? null;
      assert.ok(userShapeId, "failed to create an unrelated user shape");

      const clearPreview = await call("clear_chart_annotations", {
        symbol: liveArgs?.symbol ?? (config.symbol ?? chart.symbol),
        timeframe: liveArgs?.timeframe ?? (config.timeframe ?? "15"),
        chart_index: chartIndex,
        confirm: false,
      });
      assert.equal(clearPreview.action, "preview");

      const cleared = await call("clear_chart_annotations", {
        symbol: liveArgs?.symbol ?? (config.symbol ?? chart.symbol),
        timeframe: liveArgs?.timeframe ?? (config.timeframe ?? "15"),
        chart_index: chartIndex,
        confirm: true,
      });
      assert.equal(cleared.action, "clear");
      assert.equal((await tv.listChartShapes(chartIndex)).some((shape) => shape.id === userShapeId), true,
        "clear removed the unrelated user shape");
    }

    const after = await call("get_chart_context", {});
    assert.deepEqual(after, before);
  } catch (error) {
    const msg = String(error?.message || error);
    if (stderr.length > 0) throw new Error(`${msg}\nMCP stderr:\n${stderr.join("").slice(-4000)}`);
    throw error;
  } finally {
    if (userShapeId) {
      try {
        await tv.removeChartShapes([userShapeId], cleanupChartIndex);
      } catch {}
    }
    cdp.close();
    await client.close();
  }
});
