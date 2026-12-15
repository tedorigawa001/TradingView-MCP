import { createHash, randomUUID } from "node:crypto";
import { lstat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { attemptLockFile, readRegularFileWithStat, syncDirectoryEntry } from "./fsDurability.js";
import { ChartSwitchError, type BacktestSandboxSnapshot, type ChartContext, type ChartInfo, type TradingView } from "./tradingview.js";

/** Call with the shared chart lock held. An empty or unreadable record also blocks execution. */
export async function assertBacktestSandboxClear(path: string | undefined): Promise<void> {
  if (path === undefined) return;
  try { await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  throw new Error(`backtest sandbox recovery pending: ${path}`);
}

/** Persist intent before giving the page permission to mutate. Only verified completion clears it. */
export async function beginBacktestSandbox(
  path: string,
  snapshot: BacktestSandboxSnapshot,
  pine: { pineId: string; pineVersion: string },
) {
  const runId = randomUUID();
  const { clock, layout, active, replayState, panes } = JSON.parse(snapshot.state) as {
    clock: number; layout: string; active: number; replayState: boolean[];
    panes: Array<{ pane: string; model: string; symbol: string; resolution: string; studies: Array<[string]> }>;
  };
  const record = Buffer.from(JSON.stringify({ version: 1, runId, startedAt: new Date().toISOString(), ...pine,
    chartIndex: snapshot.chartIndex, protectedStudyIds: snapshot.protectedStudyIds,
    baselineSha256: createHash("sha256").update(snapshot.state).digest("hex"),
    clock, layout, active, replayState, panes: panes.map(({ studies, ...pane }) => ({ ...pane,
      studyIds: studies.map(([id]) => id),
    })),
  }) + "\n");
  if (record.length > 64 * 1024) throw new Error("backtest sandbox recovery record exceeds 64 KiB");
  if (!(await attemptLockFile(path, "backtest sandbox recovery record", record.toString("utf8"))).taken) {
    throw new Error(`backtest sandbox recovery pending: ${path}`);
  }
  const readRecord = async () => {
    const { bytes, stat } = await readRegularFileWithStat(path, "backtest sandbox recovery record", record.length);
    if (!bytes.equals(record)) throw new Error("backtest sandbox recovery record changed");
    return stat;
  };
  const written = await readRecord();
  await syncDirectoryEntry(dirname(path));
  return {
    runId,
    recordPath: path,
    async clear() {
      const current = await readRecord();
      if (current.dev !== written.dev || current.ino !== written.ino) throw new Error("backtest sandbox recovery record was replaced");
      await unlink(path);
    },
  };
}

type ChartStateApi = Pick<TradingView, "getChartContext" | "setSymbol" | "setResolution">;
type ChartReadApi = Pick<TradingView, "getChartContext">;
type ChartSelectionApi = Pick<TradingView, "getChartContext" | "setActiveChart">;
type SwitchResult = Awaited<ReturnType<TradingView["setSymbol"]>>;
type ChartTarget = { symbol?: string; resolution?: string };
/**
 * `exchangeOptional` lets a requested symbol without an exchange prefix ("EURUSD") stand for a listing of that ticker
 * on whichever exchange TradingView resolves it to ("OANDA:EURUSD"); the transaction then binds to the resolved symbol.
 * Only a change the user asks for takes it. Research evidence is bound to the exact symbol it names, so every other
 * caller leaves it unset, and a requested symbol that names its exchange is matched exactly either way.
 */
type ChartTargetOptions = { resolutionFirst?: boolean; exchangeOptional?: boolean; waitForData?: boolean; verifyCurrent?: boolean };

const normalizeResolution = (value: string) => {
  const upper = value.trim().toUpperCase();
  if (/^[SDWM]$/.test(upper)) return `1${upper}`;
  const hours = upper.match(/^(\d+)H$/);
  return hours ? String(Number(hours[1]) * 60) : upper;
};

const sameSymbol = (left: string, right: string) => left.toUpperCase() === right.toUpperCase();
/** A symbol behind one exchange name, capturing all that follows it. Exchange names are letters, digits and "_". */
const BEHIND_EXCHANGE = /^[A-Z0-9_]+:(.+)$/i;

/**
 * Whether the chart's symbol is the requested one, or with `exchangeOptional` exactly the requested text behind one
 * exchange name. The text is compared whole, so a listing whose ticker holds a "/" ("NYSE:BAC/PL" for "BAC/PL")
 * satisfies it, while a formula chart holding the requested ticker among others ("OANDA:EURUSD/OANDA:USDJPY",
 * "2*OANDA:EURUSD") does not: each of its tickers has more than an exchange name before it or more formula after it.
 * A requested symbol that names its own exchange is matched exactly.
 */
export const symbolSatisfies = (actual: string, requested: string, exchangeOptional: boolean) => {
  if (sameSymbol(actual, requested)) return true;
  if (!exchangeOptional || requested.includes(":")) return false;
  const behind = BEHIND_EXCHANGE.exec(actual)?.[1];
  return behind !== undefined && sameSymbol(behind, requested);
};
const sameResolution = (left: string, right: string) =>
  normalizeResolution(left) === normalizeResolution(right);

export async function readChartState(api: ChartReadApi, chartIndex: number): Promise<ChartInfo> {
  return chartStateIn(await api.getChartContext(), chartIndex);
}

function chartStateIn(context: ChartContext, chartIndex: number): ChartInfo {
  if (!Number.isInteger(chartIndex) || chartIndex < 0) throw new Error("chartIndex must be a non-negative integer");
  const chart = context.charts.find((candidate) => candidate.index === chartIndex);
  if (!chart) throw new Error(`chart index ${chartIndex} is not available`);
  return { ...chart, studies: chart.studies.map((study) => ({ ...study })) };
}

/** The chart selected in the layout, or null when the page does not name one of its charts. */
export function selectedChartIndex(context: ChartContext): number | null {
  const index = context.activeChartIndex;
  return context.charts.some((chart) => chart.index === index) ? index : null;
}

/**
 * Select the chart that was selected before a temporary switch. TradingView selects a pane by itself when that pane is
 * switched, and tools that name no chart act on the selected one. Call it once every pane is restored, since restoring
 * a pane selects it again. A selection that was unknown before (null) is left as it is.
 */
export async function restoreChartSelection(api: ChartSelectionApi, before: number | null): Promise<Error | null> {
  if (before === null) return null;
  try {
    if ((await api.getChartContext()).activeChartIndex === before) return null;
    await api.setActiveChart(before);
    if ((await api.getChartContext()).activeChartIndex !== before) throw new Error(`chart ${before} is not selected`);
    return null;
  } catch (error) {
    return new Error(`the chart selection was not restored: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

/** The pane a switch was writing to is no longer known, so nothing more may be changed in the layout. */
export const paneBindingLost = (error: unknown): boolean => error instanceof ChartSwitchError && !error.rollbackVerified;

export async function assertChartState(
  api: ChartReadApi,
  chartIndex: number,
  expected: { symbol: string; resolution: string },
): Promise<ChartInfo> {
  const chart = await readChartState(api, chartIndex);
  assertChartMatches(chart, expected);
  return chart;
}

function assertChartMatches(chart: ChartInfo, expected: { symbol: string; resolution: string }): void {
  if (!sameSymbol(chart.symbol, expected.symbol)) {
    throw new Error(`chart ${chart.index} symbol ${chart.symbol} does not match expected ${expected.symbol}`);
  }
  if (!sameResolution(chart.resolution, expected.resolution)) {
    throw new Error(`chart ${chart.index} timeframe ${chart.resolution} does not match expected ${expected.resolution}`);
  }
}

function assertReadyBinding(result: SwitchResult | null, chart: ChartInfo): void {
  if (result?.dataReady === true &&
      (!sameSymbol(result.symbol, chart.symbol) || !sameResolution(result.resolution, chart.resolution))) {
    throw new ChartSwitchError(`chart ${chart.index} data readiness no longer matches the pane during readback`, false);
  }
}

async function applyChartTarget(
  api: ChartStateApi,
  chartIndex: number,
  target: { symbol: string; resolution: string },
  options: ChartTargetOptions = {},
) {
  const operations: Array<{ kind: "symbol" | "timeframe"; result: SwitchResult }> = [];
  const switchOptions = options.waitForData === false ? { waitForData: false } : undefined;
  const exchangeOptional = options.exchangeOptional === true;
  let current = await readChartState(api, chartIndex);
  let symbol = target.symbol;
  const setResolution = async () => {
    if (!sameResolution(current.resolution, target.resolution)) {
      const result = switchOptions
        ? await api.setResolution(target.resolution, chartIndex, switchOptions)
        : await api.setResolution(target.resolution, chartIndex);
      operations.push({ kind: "timeframe", result });
      current = await readChartState(api, chartIndex);
      assertReadyBinding(result, current);
    }
  };
  const setSymbol = async () => {
    if (!symbolSatisfies(current.symbol, symbol, exchangeOptional)) {
      const result = switchOptions
        ? await api.setSymbol(symbol, chartIndex, switchOptions)
        : await api.setSymbol(symbol, chartIndex);
      operations.push({ kind: "symbol", result });
      current = await readChartState(api, chartIndex);
      assertReadyBinding(result, current);
      if (!symbolSatisfies(current.symbol, symbol, exchangeOptional)) {
        throw new Error(`chart ${chartIndex} symbol change did not verify: requested ${symbol}, chart shows ${current.symbol}`);
      }
    }
    // From here the chart must keep the symbol it resolved to.
    symbol = current.symbol;
  };
  if (options.resolutionFirst) { await setResolution(); await setSymbol(); }
  else { await setSymbol(); await setResolution(); }
  const checkedCurrent = operations.length === 0 && options.verifyCurrent && !switchOptions
    ? await api.setResolution(current.resolution, chartIndex, {
      verifyOnly: { symbol: current.symbol, resolution: current.resolution },
    })
    : null;
  const lastResult = operations.at(-1)?.result ?? checkedCurrent;
  const verified = await readChartState(api, chartIndex);
  assertReadyBinding(lastResult, verified);
  assertChartMatches(verified, { symbol, resolution: target.resolution });
  return { operations, verified, lastResult };
}

export async function restoreChartState(
  api: ChartStateApi,
  chartIndex: number,
  original: { symbol: string; resolution: string },
) {
  return applyChartTarget(api, chartIndex, original);
}

export async function changeChartState(
  api: ChartStateApi,
  chartIndex: number,
  target: ChartTarget,
  options: ChartTargetOptions = {},
) {
  const original = await readChartState(api, chartIndex);
  const requested = {
    symbol: target.symbol ?? original.symbol,
    resolution: target.resolution ?? original.resolution,
  };
  try {
    const applied = await applyChartTarget(api, chartIndex, requested, options);
    const { lastResult } = applied;
    return {
      original: { symbol: original.symbol, resolution: original.resolution },
      current: { symbol: applied.verified.symbol, resolution: applied.verified.resolution },
      changed: applied.operations.length > 0,
      bars: typeof lastResult?.bars === "number" ? lastResult.bars : null,
      dataReady: options.waitForData === false ? false : lastResult?.dataReady ?? null,
      operations: applied.operations,
    };
  } catch (err) {
    if (paneBindingLost(err)) throw err;
    try {
      await restoreChartState(api, chartIndex, original);
    } catch (restoreErr) {
      const first = err instanceof Error ? err.message : String(err);
      const second = restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
      throw new Error(`chart state change failed (${first}) and rollback also failed (${second})`);
    }
    throw err;
  }
}

/**
 * Run an operation with one chart switched, then restore that chart and the chart selection. `restored` covers both, and
 * `restoreError` names every part that was not put back.
 */
export async function withTemporaryChartState<T>(
  api: ChartStateApi & ChartSelectionApi,
  chartIndex: number,
  target: ChartTarget,
  operation: () => Promise<T>,
  options: { resolutionFirst?: boolean } = {},
) {
  const context = await api.getChartContext();
  const original = chartStateIn(context, chartIndex);
  const selectedBefore = selectedChartIndex(context);
  let change: Awaited<ReturnType<typeof changeChartState>> | null = null;
  let value: T | null = null;
  let operationError: unknown = null;
  let restoreError: unknown = null;
  try {
    change = await changeChartState(api, chartIndex, target, options);
    value = await operation();
  } catch (err) {
    operationError = err;
  } finally {
    if (paneBindingLost(operationError)) {
      restoreError = operationError;
    } else {
      try {
        await restoreChartState(api, chartIndex, original);
      } catch (err) {
        restoreError = err;
      }
      const selectionError = paneBindingLost(restoreError) ? null : await restoreChartSelection(api, selectedBefore);
      if (selectionError !== null) {
        restoreError = restoreError === null ? selectionError : new Error(
          `${restoreError instanceof Error ? restoreError.message : String(restoreError)}; ${selectionError.message}`,
          { cause: restoreError },
        );
      }
    }
  }
  return {
    original: { symbol: original.symbol, resolution: original.resolution },
    target: {
      symbol: target.symbol ?? original.symbol,
      resolution: target.resolution ?? original.resolution,
    },
    change,
    value,
    operationError,
    restored: restoreError === null,
    restoreError,
  };
}
