import type { CdpClient } from "./cdp.js";
import { nativeSeriesContextSchema } from "./nativeBarEvidence.js";
import type { NativeBarSeriesContext } from "./nativeBarEvidence.js";
import { SMA_TEN_STUDY_ID, type MovingAverageSnapshot } from "./movingAverageContext.js";

export class AlertChangeNotSentError extends Error {}
export class InvalidAuditAlertError extends Error {}
export class AuditAlertReadUnavailableError extends Error {}

export interface AlertEventCursor {
  alert_id: number;
  fire_id: number;
}

// Serialized into the authenticated TradingView page. Keep all runtime dependencies local.
async function readAlertEvents(alertId: number, cursor: AlertEventCursor | null, maxEvents: number) {
  function id(value: unknown) {
    const n = typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : value;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) throw new Error("invalid alert or fire ID");
    return n;
  }
  id(alertId);
  if (cursor) {
    if (cursor.alert_id !== alertId) throw new Error("cursor belongs to another alert");
    id(cursor.fire_id);
  }

  const signal = AbortSignal.timeout(25_000);
  const pageSize = 50;
  async function read(route: "get_alerts" | "list_fires", params: Record<string, unknown>) {
    const response = await fetch("https://pricealerts.tradingview.com/" + route, {
      method: "POST", credentials: "include", redirect: "error", cache: "no-store", signal,
      // TradingView accepts a JSON string with the browser’s default text/plain content type.
      body: JSON.stringify({ payload: { alert_ids: [alertId], ...params } }),
    });
    if (!response.ok) throw new Error("alert history HTTP " + response.status);
    const data = await response.json().catch(() => null);
    if (data?.s !== "ok" || !Array.isArray(data.r)) throw new Error("alert history response unavailable");
    return data.r as Record<string, unknown>[];
  }

  function time(value: unknown) {
    if (typeof value !== "string" || !/(?:Z|[+-]\d\d:\d\d)$/i.test(value) ||
        !Number.isFinite(Date.parse(value))) throw new Error("invalid alert timestamp");
    return value;
  }
  async function metadata() {
    const rows = await read("get_alerts", {});
    if (rows.length !== 1 || id(rows[0].alert_id) !== alertId) throw new Error("alert identity unavailable");
    const row = rows[0];
    if (typeof row.active !== "boolean" || !("last_error" in row)) throw new Error("alert state unavailable");
    return {
      created: time(row.create_time), active: row.active, has_error: !!row.last_error,
      last: row.last_fire_time === null ? null : time(row.last_fire_time),
    };
  }
  function event(row: Record<string, unknown>) {
    if (id(row.alert_id) !== alertId) throw new Error("unexpected alert in fire history");
    if (typeof row.message !== "string") throw new Error("alert message unavailable");
    return {
      alert_id: alertId, fire_id: id(row.fire_id), fire_time: time(row.fire_time),
      bar_time: row.bar_time == null ? null : time(row.bar_time),
      message: row.message.length > 4096 ? row.message.slice(0, 4096).replace(/[\uD800-\uDBFF]$/, "") : row.message, message_truncated: row.message.length > 4096,
    };
  }

  const hold = (reason: string) => ({
    status: "history_gap" as const, reason, events: [], next_cursor: cursor,
  });
  const start = await metadata();
  const pending: ReturnType<typeof event>[] = [];
  let previous: ReturnType<typeof event> | undefined;
  let found = false;
  let end = false;
  let newestTime: string | null = null;
  for (let page = 0; page <= maxEvents / pageSize; page++) {
    const limit = pending.length === maxEvents ? 1 : Math.min(pageSize, maxEvents - pending.length);
    const params: Record<string, unknown> = { limit };
    if (previous) params.before = previous.fire_id;
    const rows = await read("list_fires", params);
    if (rows.length > limit) return hold("page_size_exceeded");
    for (const row of rows) {
      const current = event(row);
      if (previous && (current.fire_id >= previous.fire_id ||
          Date.parse(current.fire_time) > Date.parse(previous.fire_time))) return hold("unstable_event_order");
      previous = current;
      newestTime ??= current.fire_time;
      if (current.fire_id === cursor?.fire_id) {
        found = true;
        break;
      }
      if (pending.length === maxEvents) return hold("scan_limit");
      pending.push(current);
    }
    end = rows.length === 0;
    if (end || found) break;
  }
  const finish = await metadata();
  if (JSON.stringify(start) !== JSON.stringify(finish)) return hold("alert_changed");
  if ((newestTime === null) !== (start.last === null) ||
      (newestTime && start.last && Date.parse(newestTime) !== Date.parse(start.last))) return hold("latest_fire_unavailable");
  if (cursor && !found) return hold(end ? "cursor_missing" : "scan_limit");
  if (!end && !found) return hold("scan_limit");
  if (!newestTime && (!start.active || start.has_error)) return hold("alert_state_unconfirmed");
  const events = pending.reverse();
  const last = events.at(-1);
  return {
    status: last ? "events" : found ? "no_new_events" : "never_fired",
    events, next_cursor: last ? { alert_id: alertId, fire_id: last.fire_id } : cursor,
  };
}

export interface StudyRef {
  id: string;
  name: string;
}

export interface ChartInfo {
  index: number;
  symbol: string;
  resolution: string;
  studies: StudyRef[];
}

export interface ChartContext {
  layoutName: string | null;
  activeChartIndex: number | null;
  chartsCount: number;
  charts: ChartInfo[];
}

interface ChartSwitchOptions {
  waitForData?: boolean;
  verifyOnly?: { symbol: string; resolution: string };
}

interface ChartSwitchResult {
  symbol: string;
  resolution: string;
  changed: boolean;
  bars: number | null;
  dataReady: boolean;
  note?: string;
}

/**
 * A failed chart switch. `rollbackVerified` is true when the failed step left no unverified write behind: either it never
 * wrote, or its own rollback was read back. Callers may then restore earlier steps; otherwise a write may still be pending
 * and nothing else is written.
 */
/** Validate sweep options before any chart access or recovery record. */
export function assertStrategyInputSweepOptions(options: StrategyInputSweepOptions): void {
  const { chartIndex, pineId, pineVersion, cases, maxRuntimeSeconds, tradesLimit, sandbox } = options;
  assertChartIndex(chartIndex);
  if (chartIndex === undefined || !PINE_ID_PATTERN.test(pineId) ||
      pineVersion === "last" || !PINE_VERSION_PATTERN.test(pineVersion)) {
    throw new Error("a pane and a fixed owned Pine version are required for a sweep");
  }
  if (!Number.isInteger(maxRuntimeSeconds) || maxRuntimeSeconds < 15 || maxRuntimeSeconds > 600 ||
      cases.length < 1 || cases.length > 24 || new Set(cases.map(({ label }) => label)).size !== cases.length ||
      (tradesLimit !== undefined && (!Number.isInteger(tradesLimit) || tradesLimit < 1 || tradesLimit > 500)) ||
      (sandbox && sandbox.chartIndex !== chartIndex)) {
    throw new Error("invalid sweep cases or runtime");
  }
}

export class ChartSwitchError extends Error {
  constructor(message: string, readonly rollbackVerified: boolean) {
    super(message);
  }
}

export interface ExecutionQuote {
  chartIndex: number;
  symbol: string;
  bid: number | null;
  ask: number | null;
  lastPrice: number | null;
  lpTime: number | null;
  updateMode: string | null;
  currentSession: string | null;
  hubRealtimeLoaded: boolean | null;
  tradeLoaded: boolean | null;
  pricescale: number | null;
  minmov: number | null;
  minmove2: number | null;
  fractional: boolean | null;
  type: string | null;
  currency: string | null;
  exchange: string | null;
  timezone: string | null;
  session: string | null;
}

export interface OhlcvBar {
  time: number;
  timeIso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  /** Present on the most recent bar when it is still forming (heuristic). */
  forming?: boolean;
}

export interface OhlcvResult {
  symbol: string;
  resolution: string;
  count: number;
  bars: OhlcvBar[];
}

export interface TradingSessionMetadata {
  source: "tradingview_symbol_info";
  chartIndex: number;
  symbol: string;
  resolution: string;
  fullName: string | null;
  timezone: string | null;
  session: string | null;
  sessionHolidays: string | null;
  corrections: string | null;
  subsessionId: string | null;
  subsessions: Array<{ id: string | null; session: string | null }>;
}

export interface IndicatorPlot {
  id: string;
  title: string;
  type: string;
}

export interface IndicatorValues {
  id: string;
  name: string;
  visible?: boolean;
  hasError?: boolean;
  /** false for oscillator panes (RSI etc.) whose values are not prices. */
  isPriceStudy?: boolean;
  plots: IndicatorPlot[];
  bars: Array<{
    time: number;
    timeIso: string;
    values: Record<string, number | string | null>;
  }>;
  error?: string;
}

export interface IndicatorInput {
  id: string;
  name: string;
  type: string;
  value: unknown;
  defval: unknown;
  tooltip: string | null;
}

export interface IndicatorInputs {
  id: string;
  name: string;
  title: string | null;
  inputs: IndicatorInput[];
  error?: string;
}

export interface GraphicLabel {
  time: number | null;
  timeEstimated?: boolean;
  price: number | null;
  text: string;
  size: string | null;
}

export interface GraphicLine {
  time1: number | null;
  price1: number | null;
  time2: number | null;
  price2: number | null;
  extend: string | null;
  width: number | null;
}

export interface GraphicBox {
  time1: number | null;
  time2: number | null;
  priceHigh: number | null;
  priceLow: number | null;
  text: string | null;
}

export interface IndicatorGraphics {
  id: string;
  name: string;
  /** false for oscillator panes whose y coordinates are not prices. */
  isPriceStudy?: boolean;
  totals: { labels: number; lines: number; boxes: number };
  labels: GraphicLabel[];
  lines: GraphicLine[];
  boxes: GraphicBox[];
  error?: string;
}

export interface IndicatorTableTooltip {
  row: number;
  column: number;
  tooltip: string;
}

export interface IndicatorTable {
  id: number | string;
  /** Pine table position, e.g. "top_right", "bottom_right". */
  position: string | null;
  rows: number;
  columns: number;
  cellCount: number;
  /**
   * Cell texts as grid[row][column]; "" for cells the indicator left empty.
   * Omitted when the table currently has no cells (e.g. hidden by an input).
   */
  grid?: string[][];
  tooltips?: IndicatorTableTooltip[];
  error?: string;
}

export interface IndicatorTables {
  id: string;
  name: string;
  tables: IndicatorTable[];
  error?: string;
}

export interface PineStudyStatus {
  studyId: string;
  pineId: string | null;
  pineVersion: string | null;
  loading: boolean | null;
  chartIndex: number;
  symbol: string;
  resolution: string;
  barsCount: number;
  earliestTime: number | null;
  latestTime: number | null;
}

export interface HistoryLoadResult {
  requested: number;
  barsBefore: number;
  barsAfter: number;
  added: number;
  earliestTime: number | null;
  moreAvailable: boolean | null;
}

export interface Alert {
  id: number | string;
  name: string | null;
  symbol: string;
  resolution: string | null;
  condition: unknown;
  message: string | null;
  active: boolean;
  type: string | null;
  createTime: string | number | null;
  lastFireTime: string | number | null;
  expiration: string | number | null;
  lastError: string | null;
}

export interface CreatePriceAlertOptions {
  symbol: string;
  resolution: string;
  operator: "cross_up" | "cross_down";
  level: number;
  expiration: string;
  name: string;
  message: string;
  mobilePush: boolean;
  popup: boolean;
  playSound: boolean;
}

export interface WatchlistSection {
  name: string | null;
  symbols: string[];
}

export interface Watchlist {
  id: number | string;
  name: string;
  type: string | null;
  symbolCount: number;
  sections: WatchlistSection[];
}

export interface KeyLevel {
  price: number;
  /** Signed distance from the current price in percent (positive = above). */
  distancePercent: number;
  kind: "plot" | "line" | "box" | "label";
  study: string;
  /** Plot title, label text, or box/line description — where the level comes from. */
  detail: string;
  time: number | null;
}

export interface KeyLevelsResult {
  symbol: string;
  resolution: string;
  /** Current price (last close, possibly of a forming bar). */
  price: number;
  rangePercent: number;
  count: number;
  /** Sorted by absolute distance from the current price. */
  levels: KeyLevel[];
}

// Plot titles that explicitly name a price level. Without this filter every
// numeric plot of a price study becomes a "level" — including plain
// open/high/low/close mirrors and unnamed plot_N outputs, which sit on top of
// the current price and read like fake support/resistance.
const LEVEL_TITLE_PATTERN =
  /(resist|support|s\/r|pivot|vwap|band|bos|choch|breaker|order\s*block|\bob\b|fvg|imbalance|supply|demand|poc|value\s*area|equilibrium|liquidity|key\s*level|\blevel\b|zone|\b[rs][1-6]\b|レジスタンス|抵抗|サポート|支持|節目)/i;

export interface PineScriptUsage {
  chartIndex: number;
  studyId: string;
  name: string;
  version: string | null;
}

export interface PineScript {
  /** e.g. "USER;adc40b1dfee344f19412f1ae9af74f3f" — input for get_pine_source. */
  pineId: string;
  name: string;
  /** "study" or "strategy". */
  kind: string | null;
  version: string | null;
  /** Chart studies currently rendered from this script, if any. */
  usedBy: PineScriptUsage[];
}

export interface PineSource {
  pineId: string;
  name: string;
  kind: string | null;
  version: string | null;
  updated: string | number | null;
  scriptIdEvidence: "response_field" | "request_url_only";
  sourceLength: number;
  /** Full Pine source, e.g. starting with "//@version=5". */
  source: string;
}

export interface OwnedPineStudyOptions {
  chartIndex: number;
  symbol: string;
  resolution: string;
  studyId: string;
  pineId: string;
  pineVersion: string;
  kind: "study" | "strategy";
  replacementVersion?: string;
  planSha256?: string;
}

type OwnedStudyPlan = Omit<OwnedPineStudyOptions, "planSha256"> & {
  layoutId: string;
  paneId: string;
  modelId: string;
  studyIds: string[];
  inputs: Array<{ id: string; name: string; type: string; value: string | boolean | number | null }>;
};
type ManagedStudyState = "present" | "absent" | "unconfirmed";
type OwnedPineStudyResult = { plan: OwnedStudyPlan; planSha256: string } & (
  { status: "preview"; dryRun: true } |
  { status: "complete"; dryRun: false; removedStudyId: string; newStudyId: string | null } |
  { status: "held"; dryRun: false; oldStudyState: ManagedStudyState; newStudyState: ManagedStudyState;
    newStudyId: string | null; error: string; cleanupError: string | null }
);

export interface SetIndicatorInputResult {
  studyId: string;
  /** Confirmed post-write value for each input, read back after settling. */
  applied: Array<{ id: string; name: string; value: unknown }>;
  /** False when the 20s deadline hit before the recalculation went quiet. */
  settled: boolean;
  /** Present when settled is false: dependent reads may still be stale. */
  warning?: string;
}

export interface StrategyTradeSide {
  time: number | null;
  timeIso: string | null;
  price: number | null;
  /** Order id/comment from the strategy, e.g. "Long", "Short Exit". */
  label: string | null;
}

export interface StrategyTrade {
  number: number | null;
  direction: "long" | "short" | null;
  /** "open" for the live position (no real exit fill), otherwise "closed". */
  status: "closed" | "open";
  entry: StrategyTradeSide | null;
  exit: StrategyTradeSide | null;
  profit: number | null;
  profitPercent: number | null;
  cumulativeProfit: number | null;
  quantity: number | null;
}

export interface StrategyLedgerTrade extends StrategyTrade {
  /** Zero-based position in TradingView's report.trades array. */
  reportIndex: number;
  status: "closed" | "open";
  durationMilliseconds: number | null;
  commission: number | null;
  commissionPercent: number | null;
  runUp: number | null;
  runUpPercent: number | null;
  drawDown: number | null;
  drawDownPercent: number | null;
}

export interface StrategyTradeLedger {
  schemaVersion: "1.0";
  ledgerId: string;
  strategy: string | null;
  symbol: string | null;
  timeframe: string | null;
  studyId: string | null;
  pineId: string | null;
  pineVersion: string | null;
  inputs: Array<{ id: string; name: string; value: string | number | boolean | null }>;
  currency: string | null;
  initialCapital: number | null;
  dateRange: { from: string | null; to: string | null } | null;
  summary: Record<string, number | null>;
  totalTrades: number | null;
  availableTrades: number;
  countMatchesSummary: boolean | null;
  ordering: "strategy_report";
  offset: number;
  limit: number;
  returned: number;
  nextOffset: number | null;
  complete: boolean;
  unavailableFields: string[];
  qualityIssues: string[];
  trades: StrategyLedgerTrade[];
  replayAlignment?: ReplayReportAlignment;
}

export interface StrategyPineIdentity {
  ledgerId: string;
  studyId: string;
  pineId: string;
  pineVersion: string;
  reportStateSha256: string;
  replayAlignment?: ReplayReportAlignment;
}

/**
 * The capture that a later identity read verifies: the same fields plus the
 * pine_report_state_v1 object whose canonical page-side JSON was hashed.
 */
export interface StrategyReportStateCapture extends StrategyPineIdentity {
  reportStateSchema: "pine_report_state_v1";
  reportState: Record<string, unknown>;
}

interface StrategyReadBinding {
  chartIndex?: number;
  expectedStudyId?: string;
  requireReplayAlignment?: true;
}

interface StrategyLedgerOptions extends StrategyReadBinding {
  offset?: number;
  limit?: number;
  expectedLedgerId?: string;
}

export interface FixedPineSourceHashes {
  pineId: string;
  version: string;
  responseBytes: number;
  sourceBytes: number;
  rawSourceSha256: string;
  sourceSha256: string;
  sourceHashSchema: "pine_source_lf_v1";
  /** "response_field" when the reply named the script; "request_url_only" when it omitted the id. */
  scriptIdEvidence: "response_field" | "request_url_only";
}

export interface StrategyReport {
  target?: { chartIndex: number; studyId: string; symbol: string; resolution: string };
  strategy: string | null;
  currency: string | null;
  initialCapital: number | null;
  dateRange: { from: string | null; to: string | null } | null;
  /** Percent-style fields are fractions: 0.33 means 33%. */
  summary: Record<string, number | null>;
  totalTrades: number | null;
  /** Most recent trades, chronological. */
  trades: StrategyTrade[];
  replayAlignment?: ReplayReportAlignment;
}

export interface StrategyInputSweepOptions {
  chartIndex: number;
  symbol: string;
  resolution: string;
  pineId: string;
  pineVersion: string;
  cases: Array<{ label: string; inputs: Record<string, string | number | boolean> }>;
  minimumTrades: number;
  maxRuntimeSeconds: number;
  tradesLimit?: number;
  sandbox?: BacktestSandboxSnapshot;
}

export interface BacktestSandboxSnapshot {
  chartIndex: number;
  protectedStudyIds: string[];
  state: string;
}

interface StrategyInputSweepResult {
  status: "complete" | "held";
  studyId: string | null;
  chartRestored: boolean;
  /** False when the run stopped before attempting to create its temporary strategy, so it changed nothing. */
  started: boolean;
  error: string | null;
  cleanupError: string | null;
  resolvedInputs: Array<{ label: string; id: string }>;
  results: Array<{
    label: string;
    status: "complete" | "insufficient_sample" | "held" | "skipped";
    report: StrategyReport | null;
  }>;
}

interface ReplayReportAlignment {
  chartIndex: number;
  studyId: string;
  symbol: string;
  resolution: string;
  selectedTime: string;
  cursorTime: string;
  reportEndTime: string;
}

interface ReplayStrategyBarDiagnosis {
  status: "same_bar" | "different_bar" | "held";
  reason: string | null;
  chartIndex: number;
  studyId: string;
  adoptionAuthorized: false;
  symbol?: string;
  resolution?: "5";
  selectedTime?: string;
  cursorTime?: string;
  reportEndTime?: string;
  barOpen?: string;
  barEndExclusive?: string;
  boundarySource?: "tradingview_native_session_period";
  pineId?: string;
  pineVersion?: string;
  ledgerId?: string;
  reportStateSha256?: string;
  comparisonScope?: "before_after_snapshots";
}

export interface BacktestResult extends StrategyReport {
  pineId: string;
  /** Study id while the strategy is on the chart (kept, or its removal failed), otherwise null. */
  studyId: string | null;
  keptOnChart: boolean;
  removedFromChart: boolean;
  warning?: string;
}

export interface ReplayStatus {
  available: boolean;
  toolbarVisible: boolean;
  started: boolean;
  ready: boolean;
  autoplay: boolean;
  jumpToBarMode: boolean;
  currentTime: number | null;
  currentTimeIso: string | null;
  selectedTime: number | null;
  selectedTimeIso: string | null;
  currentResolution: string | null;
  replayResolutions: string[];
  autoResolution: string | null;
  autoplayDelayMs: number | null;
  activeChart: { symbol: string; resolution: string; index: number | null };
}

export interface ReplayStepResult {
  requestedSteps: number;
  completedSteps: number;
  reachedEnd: boolean;
  before: ReplayStatus;
  after: ReplayStatus;
}

export interface PineSaveDryRun {
  dryRun: true;
  action: "create_new" | "new_version";
  pineId: string | null;
  name: string | null;
  currentVersion: string | null;
  currentSourceLength: number | null;
  newSourceLength: number;
  note: string;
}

export interface PineCompileMessage {
  line: number | null;
  column: number | null;
  message: string;
}

export interface PineSaveResult {
  dryRun: false;
  action: "create_new" | "new_version";
  /** Readback matched the submitted source; a version may persist even when this is false. */
  saved: boolean;
  pineId: string | null;
  name: string | null;
  version: string | null;
  compileOk: boolean;
  compileErrors: PineCompileMessage[];
  compileWarnings: PineCompileMessage[];
  /** True when the fetched-back latest source equals the submitted source. */
  verified: boolean;
  revertHint?: string;
}

// Only the user's own workspace scripts ("USER;<id>"). Published/protected
// script ids ("PUB;...") are rejected so no third-party source is ever pulled.
const PINE_ID_PATTERN = /^USER;[\w]{8,64}$/;

const PINE_VERSION_PATTERN = /^(last|[0-9]{1,6}(\.[0-9]{1,3})?)$/;

const MAX_PINE_SOURCE = 200_000;
const MAX_PINE_IDENTITY_BYTES = 8 * 1024;
const MAX_FIXED_PINE_RESPONSE_BYTES = 128 * 1024;

// TradingView removed TradingViewApi.backtestingStrategyApi in a 2026 app
// update. Current builds keep the same report on the active chart model's
// strategy source. Normalize both layouts behind the WatchedValue-shaped
// surface consumed by report formatting and recalculation settling.
const BACKTESTING_API_SNIPPET = `
  const strategyStudyId = (source) => {
    if (typeof source === "string") return source;
    if (typeof source?.id === "string") return source.id;
    try { return typeof source?.id === "function" ? source.id() : null; } catch (e) { return null; }
  };
  const resolveBacktestingApi = async (api, chart) => {
    if (typeof api.backtestingStrategyApi === "function") {
      return await api.backtestingStrategyApi();
    }
    const model = chart && chart._chartWidget &&
      chart._chartWidget._lineToolsSynchronizer &&
      chart._chartWidget._lineToolsSynchronizer._chartModel;
    if (!model) return null;
    const activeSource = () => {
      let holder = null;
      try {
        holder = typeof model.activeStrategySource === "function"
          ? model.activeStrategySource()
          : model._activeStrategySource;
      } catch (e) {}
      try {
        return holder && typeof holder.value === "function" ? holder.value() : holder;
      } catch (e) {
        return null;
      }
    };
    const reportFor = (source) => {
      if (!source) return null;
      try {
        if (typeof source.reportData === "function") return source.reportData();
      } catch (e) {}
      return source._reportData || null;
    };
    const metaFor = (source) => {
      if (!source) return null;
      try {
        if (typeof source.metaInfo === "function") return source.metaInfo();
      } catch (e) {}
      return source._metaInfo || null;
    };
    return {
      activeStrategy: { value: () => activeSource() },
      activeStrategyMetaInfo: { value: () => metaFor(activeSource()) },
      activeStrategyReportData: { value: () => reportFor(activeSource()) },
    };
  };
`;

// In-page helper shared by getStrategyReport and runBacktest: shapes the raw
// backtesting report into the StrategyReport structure above.
const FORMAT_REPORT_SNIPPET = `
  const iso = (ms) => (typeof ms === "number" && isFinite(ms) ? new Date(ms).toISOString() : null);
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  // Current builds may omit performance.initialCapital. Bind the built-in
  // property to this source's study ID, never a label, default or fixed slot.
  const readCapital = (source, performance, studyId, values) => {
    const reported = performance?.initialCapital ?? null;
    if (reported !== null && !(Number.isFinite(reported) && reported > 0)) {
      throw new Error("invalid reported initial capital");
    }
    const metadata = source?.metaInfo?.()?.inputs;
    const matches = metadata?.filter(row => row?.internalID === "initial_capital") ?? [];
    if (!matches.length) return { value: reported, inputId: null, reported };
    const { id, isFake } = matches[0];
    if (matches.length !== 1 || isFake !== true || typeof id !== "string" || !/^in_[0-9]+$/.test(id) ||
        metadata.filter(row => row?.id === id).length !== 1 || !studyId || strategyStudyId(source) !== studyId) {
      throw new Error("strategy initial capital input is ambiguous or unbound");
    }
    let value;
    if (values) {
      // readOwned already checked uniqueness, Pine ID and fixed version.
      value = values.get(id);
    } else {
      const study = chart.getStudyById(studyId);
      const rows = study?.getInputValues?.()?.filter(row => row?.id === id);
      if (study?.isLoading?.() === true || rows?.length !== 1) throw new Error("strategy initial capital input unavailable");
      value = rows[0].value;
    }
    if (!Number.isFinite(value) || value <= 0 || (reported !== null && value !== reported)) {
      throw new Error("strategy initial capital input is invalid or conflicts with the report");
    }
    return { value, inputId: id, reported };
  };
  const formatReport = (bt, tradesLimit, capitalStudyId = null) => {
    // The report WatchedValue outlives a removed strategy — a report is only
    // trustworthy while a strategy is actually active on the chart.
    const act = bt.activeStrategy.value();
    if (act === null || act === undefined) return null;
    const report = bt.activeStrategyReportData.value();
    if (!report || !report.performance) return null;
    const p = report.performance;
    const a = p.all || {};
    let strategy = null;
    try { strategy = bt.activeStrategyMetaInfo.value()?.description ?? null; } catch (e) {}
    if (!strategy) {
      try {
        if (typeof act.metaInfo === "function") strategy = act.metaInfo().description ?? null;
      } catch (e) {}
    }
    const dr = report.settings && report.settings.dateRange && report.settings.dateRange.backtest;
    // Current builds send compact trade rows (e/x with tm/p/c/tp, tp/cp as
    // {v,p}, q); older ones used long names. Read both, as the ledger does.
    const side = (s) => (s ? {
      time: num(s.time ?? s.tm),
      timeIso: iso(s.time ?? s.tm),
      price: num(s.price ?? s.p),
      label: typeof (s.id ?? s.c) === "string" ? (s.id ?? s.c) : null,
    } : null);
    const dirOf = (t) => {
      const entry = t ? (t.entry ?? t.e) : null;
      const ty = entry ? String(entry.type ?? entry.tp ?? "") : "";
      return ty.startsWith("s") ? "short" : ty.startsWith("l") ? "long" : null;
    };
    const amount = (v) => (typeof v === "number" ? num(v) : v && typeof v === "object" ? num(v.value ?? v.v) : null);
    const share = (v) => (v && typeof v === "object" ? num(v.percentValue ?? v.p) : null);
    const rawTrades = Array.isArray(report.trades) ? report.trades : [];
    // TradingView appends the live position with a synthetic current-price exit
    // that has an empty label and is absent from performance.all.totalTrades.
    const closedCount = num(a.totalTrades);
    const lastExit = rawTrades.length > 0 ? (rawTrades[rawTrades.length - 1].exit ?? rawTrades[rawTrades.length - 1].x) : null;
    const markedOpenIndex = closedCount !== null && rawTrades.length === closedCount + 1 && lastExit &&
      (lastExit.id ?? lastExit.c) === "" ? rawTrades.length - 1 : -1;
    const firstTrade = Math.max(0, rawTrades.length - tradesLimit);
    const trades = rawTrades.slice(firstTrade).map((t, index) => {
      const exit = firstTrade + index === markedOpenIndex ? null : side(t.exit ?? t.x);
      const profit = t.profit ?? t.tp;
      return {
        number: num(t.tradeNumber ?? t.number),
        direction: dirOf(t),
        status: exit ? "closed" : "open",
        entry: side(t.entry ?? t.e),
        exit,
        profit: amount(profit),
        profitPercent: share(profit),
        cumulativeProfit: amount(t.cumulativeProfit ?? t.cp),
        quantity: num(t.quantity ?? t.q),
      };
    });
    return {
      strategy,
      currency: report.currency ?? null,
      initialCapital: capitalStudyId === null ? num(p.initialCapital) : readCapital(act, p, capitalStudyId).value,
      dateRange: dr ? { from: iso(dr.from), to: iso(dr.to) } : null,
      summary: {
        netProfit: num(a.netProfit),
        netProfitPercent: num(a.netProfitPercent),
        totalTrades: num(a.totalTrades),
        winningTrades: num(a.numberOfWiningTrades),
        losingTrades: num(a.numberOfLosingTrades),
        percentProfitable: num(a.percentProfitable),
        profitFactor: num(a.profitFactor),
        grossProfit: num(a.grossProfit),
        grossLoss: num(a.grossLoss),
        commissionPaid: num(a.commissionPaid),
        avgTrade: num(a.avgTrade),
        avgWinTrade: num(a.avgWinTrade),
        avgLosTrade: num(a.avgLosTrade),
        ratioAvgWinAvgLoss: num(a.ratioAvgWinAvgLoss),
        avgBarsInTrade: num(a.avgBarsInTrade),
        maxDrawdown: num(p.maxStrategyDrawDown),
        maxDrawdownPercent: num(p.maxStrategyDrawDownPercent),
        sharpeRatio: num(p.sharpeRatio),
        sortinoRatio: num(p.sortinoRatio),
        buyHoldReturnPercent: num(p.buyHoldReturnPercent),
        openPL: num(p.openPL),
      },
      totalTrades: num(a.totalTrades),
      trades,
    };
  };
`;

const STUDY_ID_PATTERN = /^[\w$]{1,64}$/;

const INPUT_ID_PATTERN = /^[\w$]{1,64}$/;

// Pine-internal inputs (script source/id) — never writable via setIndicatorInput.
const HIDDEN_INPUT_IDS = new Set(["text", "pineId", "pineVersion", "pineFeatures", "__profile"]);

function assertStudyId(studyId: string): void {
  if (typeof studyId !== "string" || !STUDY_ID_PATTERN.test(studyId)) {
    throw new Error(
      `studyId must match ${STUDY_ID_PATTERN} — get ids from get_chart_context`,
    );
  }
}

function assertChartIndex(chartIndex: number | undefined): void {
  if (chartIndex !== undefined && (!Number.isInteger(chartIndex) || chartIndex < 0)) {
    throw new Error(`chartIndex must be a non-negative integer, got ${chartIndex}`);
  }
}

function assertStrategyReadBinding({ chartIndex, expectedStudyId, requireReplayAlignment }: StrategyReadBinding): void {
  assertChartIndex(chartIndex);
  if (expectedStudyId !== undefined && !/^[\w.-]{1,128}$/.test(expectedStudyId)) {
    throw new Error("invalid expected strategy study id");
  }
  if (requireReplayAlignment && (chartIndex === undefined || expectedStudyId === undefined)) {
    throw new Error("Replay alignment requires chart_index and expected_study_id");
  }
}

const REPLAY_CLOCK_SNIPPET = `
  const unwrapReplay = (value) => value && typeof value.value === "function" ? value.value() : value;
  const finiteReplay = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
  const replayTimeIso = (value, exact = false) => {
    const number = finiteReplay(value);
    if (number === null) return null;
    const milliseconds = Math.abs(number) >= 1e12 ? number : number * 1000;
    if (exact && !Number.isSafeInteger(milliseconds)) return null;
    const date = new Date(milliseconds);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  };
`;

const BACKTEST_SANDBOX_SNIPPET = `
  const sandboxReplayFlags = replay => [replay?.isReplayStarted?.(), replay?.isAutoplayStarted?.(),
    replay?.isJumpToBarModeEnabled?.(), replay?.isReplayToolbarVisible?.()].map(unwrapReplay);
  const sandboxReplayOff = flags => flags.slice(0, 3).every(value => value === false) && typeof flags[3] === "boolean";
  // Keep source strings inside this page evaluation. After the initial digest, compare
  // exact strings synchronously so the last check before a write never yields.
  const sandboxTexts = new Map();
  const readSandbox = (api, chartIndex, protectedIds, replay, temporaryId = null, pending = null) => {
    let remainingTextBytes = 1024 * 1024;
    const textIdentity = value => {
      const limit = 128 * 1024;
      if (typeof value !== "string" || value.length > limit) throw new Error("invalid backtest sandbox text");
      let identity = sandboxTexts.get(value);
      if (!identity) {
        if (!pending) throw new Error("backtest sandbox text changed");
        if (!globalThis.crypto?.subtle?.digest || typeof TextEncoder !== "function" ||
            /[\\uD800-\\uDFFF]/u.test(value)) throw new Error("backtest sandbox text hash unavailable");
        const buffer = new Uint8Array(Math.min(limit, remainingTextBytes, value.length * 3));
        const { read, written } = new TextEncoder().encodeInto(value, buffer);
        if (read !== value.length) throw new Error("backtest sandbox text budget exceeded");
        const bytes = buffer.subarray(0, written);
        identity = { bytes: bytes.length, sha256: null };
        sandboxTexts.set(value, identity);
        pending.push({ bytes, identity });
      }
      remainingTextBytes -= identity.bytes;
      if (remainingTextBytes < 0) throw new Error("backtest sandbox text budget exceeded");
      return identity;
    };
    const boundedId = value => typeof value === "string" && value.length > 0 && value.length <= 256;
    const layout = api.layoutId?.();
    const count = api.chartsCount();
    const active = api.activeChartIndex();
    const clock = performance.timeOrigin;
    if (window.TradingViewApi !== api || !boundedId(layout) || !Number.isFinite(clock) || clock <= 0 ||
        !Number.isInteger(count) || count < 1 || count > 8 || chartIndex >= count ||
        !Number.isInteger(active) || active < 0 || active >= count) {
      throw new Error("backtest sandbox layout or pane identity is unconfirmed");
    }
    const replayState = sandboxReplayFlags(replay);
    if (!sandboxReplayOff(replayState)) {
      throw new Error("Replay is active or unconfirmed in the backtest sandbox");
    }
    const requested = new Set(protectedIds);
    const found = new Set();
    const panes = [];
    const paneIds = new Set();
    let inputCount = 0;
    for (let index = 0; index < count; index++) {
      const chart = api.chart(index);
      const pane = chart._chartWidget?.id?.();
      const model = chart.chartModel().id?.();
      const symbol = chart.symbol();
      const resolution = chart.resolution();
      const studies = chart.getAllStudies();
      if (![pane, model, symbol, resolution].every(boundedId) || paneIds.has(pane) ||
          !Array.isArray(studies) || studies.length > (index === chartIndex && temporaryId !== null ? 65 : 64)) {
        throw new Error("backtest sandbox pane or study list is unconfirmed");
      }
      paneIds.add(pane);
      const entries = [];
      const ids = new Set();
      for (const { id, name } of studies) {
        if (!boundedId(id) || typeof name !== "string" || name.length > 256 || ids.has(id)) {
          throw new Error("backtest sandbox study identity is unconfirmed");
        }
        ids.add(id);
        if (index === chartIndex && id === temporaryId) continue;
        let inputs = null;
        if (index === chartIndex || requested.has(id)) {
          const study = chart.getStudyById(id);
          const values = study?.getInputValues?.();
          if (study?.isLoading?.() === true || !Array.isArray(values) || values.length > 128 ||
              (inputCount += values.length) > 512) {
            throw new Error("backtest sandbox study settings are unconfirmed");
          }
          const inputIds = new Set();
          inputs = values.map(({ id: inputId, value }) => {
            if (!boundedId(inputId) || inputIds.has(inputId)) {
              throw new Error("backtest sandbox study settings are unconfirmed");
            }
            inputIds.add(inputId);
            if (inputId === "text") return [inputId, textIdentity(value)];
            if (!(value === null || typeof value === "boolean" || Number.isFinite(value) ||
                  (typeof value === "string" && value.length <= 256))) {
              throw new Error("backtest sandbox study settings are unconfirmed");
            }
            return [inputId, value];
          }).sort((a, b) => a[0].localeCompare(b[0]));
        }
        if (requested.has(id)) {
          if (found.has(id)) throw new Error("backtest sandbox protected study is ambiguous");
          found.add(id);
        }
        entries.push([id, name, inputs]);
      }
      panes.push({ pane, model, symbol, resolution, studies: entries.sort((a, b) => a[0].localeCompare(b[0])) });
    }
    if (found.size !== requested.size) throw new Error("backtest sandbox protected study is missing");
    return { clock, layout, active, replayState, panes };
  };
  const captureSandbox = async (api, chartIndex, protectedIds, replay) => {
    const pending = [];
    const initial = readSandbox(api, chartIndex, protectedIds, replay, null, pending);
    try {
      await Promise.all(pending.map(async ({ bytes, identity }) => {
        const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
        if (digest.length !== 32) throw new Error();
        identity.sha256 = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
      }));
    } catch {
      throw new Error("backtest sandbox text hash unavailable");
    }
    const state = JSON.stringify(initial);
    if (state !== JSON.stringify(readSandbox(api, chartIndex, protectedIds, replay))) {
      throw new Error("backtest sandbox changed during baseline read");
    }
    return state;
  };
`;

const REPLAY_STATUS_SNIPPET = `
  ${REPLAY_CLOCK_SNIPPET}
  const replayStatus = () => {
    const chart = api.activeChart();
    let index = null;
    try { index = api.activeChartIndex(); } catch (e) {}
    const currentTime = finiteReplay(unwrapReplay(replay.currentDate()));
    const selectedTime = finiteReplay(unwrapReplay(replay.getReplaySelectedDate()));
    const resolutions = unwrapReplay(replay.replayResolutions());
    const currentResolution = unwrapReplay(replay.currentReplayResolution());
    const autoResolution = unwrapReplay(replay.autoReplayResolution());
    return {
      available: unwrapReplay(replay.isReplayAvailable()) === true,
      toolbarVisible: unwrapReplay(replay.isReplayToolbarVisible()) === true,
      started: unwrapReplay(replay.isReplayStarted()) === true,
      ready: unwrapReplay(replay.isReadyToPlay()) === true,
      autoplay: unwrapReplay(replay.isAutoplayStarted()) === true,
      jumpToBarMode: unwrapReplay(replay.isJumpToBarModeEnabled()) === true,
      currentTime,
      currentTimeIso: replayTimeIso(currentTime),
      selectedTime,
      selectedTimeIso: replayTimeIso(selectedTime),
      currentResolution: typeof currentResolution === "string" ? currentResolution : null,
      replayResolutions: Array.isArray(resolutions)
        ? resolutions.filter((value) => typeof value === "string").slice(0, 100) : [],
      autoResolution: typeof autoResolution === "string" ? autoResolution : null,
      autoplayDelayMs: finiteReplay(replay.autoplayDelay()),
      activeChart: { symbol: chart.symbol(), resolution: chart.resolution(), index },
    };
  };
`;

const REPLAY_REPORT_ALIGNMENT_SNIPPET = `
  ${REPLAY_CLOCK_SNIPPET}
  if (needReplay && typeof api.replayApi !== "function") {
    throw new Error("Replay alignment cannot be verified in this app session");
  }
  const replay = needReplay ? await api.replayApi() : null;
  const readReplayAlignment = (rawReport) => {
    if (!requireReplayAlignment) return null;
    if (api.activeChart() !== chart || api.activeChartIndex() !== chartIndex ||
        !replay || unwrapReplay(replay.isReplayStarted()) !== true ||
        unwrapReplay(replay.isReadyToPlay()) !== true || unwrapReplay(replay.isAutoplayStarted()) !== false) {
      throw new Error("Replay is not loaded and paused on the requested pane");
    }
    const selectedTime = replayTimeIso(unwrapReplay(replay.getReplaySelectedDate()), true);
    const cursorTime = replayTimeIso(unwrapReplay(replay.currentDate()), true);
    const end = rawReport?.settings?.dateRange?.backtest?.to;
    const reportEnd = new Date(Number.isSafeInteger(end) ? end : NaN);
    const reportEndTime = Number.isFinite(reportEnd.getTime()) ? reportEnd.toISOString() : null;
    if (selectedTime === null || selectedTime !== cursorTime || cursorTime !== reportEndTime) {
      throw new Error("Replay alignment unconfirmed: selected=" + selectedTime +
        ", cursor=" + cursorTime + ", report_end=" + reportEndTime);
    }
    return { chartIndex, studyId: expectedStudyId, symbol: chart.symbol(), resolution: chart.resolution(),
      selectedTime, cursorTime, reportEndTime };
  };
`;

const REPLAY_BAR_DIAGNOSIS_SNIPPET = `
  const diagnosis = (status, reason, details = {}) =>
    ({ status, reason, chartIndex, studyId: expectedStudyId, adoptionAuthorized: false, ...details });
  const readBarEvidence = () => {
    const held = (reason) => ({ decision: diagnosis("held", reason), snapshot: null });
    if (api.activeChart() !== chart || api.activeChartIndex() !== chartIndex ||
        !replay || unwrapReplay(replay.isReplayStarted()) !== true ||
        unwrapReplay(replay.isReadyToPlay()) !== true || unwrapReplay(replay.isAutoplayStarted()) !== false ||
        unwrapReplay(replay.isJumpToBarModeEnabled()) !== false) {
      return held("paused_replay_unconfirmed");
    }
    const selectedTime = replayTimeIso(unwrapReplay(replay.getReplaySelectedDate()), true);
    const cursorTime = replayTimeIso(unwrapReplay(replay.currentDate()), true);
    if (cursorTime === null || selectedTime !== cursorTime) return held("replay_cursor_unconfirmed");
    if (chart.getStudyById(expectedStudyId)?.isLoading?.() !== false) return held("strategy_report_unsettled");
    const symbol = chart.symbol();
    if (chart.resolution() !== "5" || chart.chartType?.() !== 1) return held("unsupported_chart_series");
    const series = chart.chartModel().mainSeries();
    const info = series.symbolInfo?.();
    const sessionId = series.sessionId?.();
    if (!info || info.full_name !== symbol || ![info.timezone, info.session, sessionId].every(s =>
      typeof s === "string" && s.length > 0 && s.length <= 256)) return held("series_session_unconfirmed");
    if (info.bar_fillgaps !== false) return held("series_gap_handling_unconfirmed");
    const bars = series.bars()._items;
    const bar = bars?.at(-1)?.value;
    const previousBar = bars?.at(-2)?.value;
    const hasOhlc = row => Array.isArray(row) && row.length >= 5 && row.slice(1, 5).every(Number.isFinite);
    const open = bar?.[0];
    const previous = previousBar?.[0];
    if (!Number.isSafeInteger(open) || !Number.isSafeInteger(previous) || open - previous !== 300 ||
        !hasOhlc(bar) || !hasOhlc(previousBar)) {
      return held("bar_continuity_unconfirmed");
    }
    const reportEnd = report.settings?.dateRange?.backtest?.to;
    if (reportEnd !== open * 1000) return held("report_end_does_not_match_last_bar");
    let end;
    try {
      // Native, session-aware period boundaries in Unix seconds. Cross-check
      // the inverse against the actual bar, never infer it from the resolution.
      end = chart.barTimeToEndOfPeriod(open);
      if (!Number.isSafeInteger(end) || chart.endOfPeriodToBarTime(end) !== open ||
          chart.barTimeToEndOfPeriod(previous) !== open) {
        return held("bar_boundary_unconfirmed");
      }
    } catch (error) {
      return held("bar_boundary_unconfirmed");
    }
    if (end - open !== 300) return held("nonstandard_bar_duration");
    const observed = Date.parse(cursorTime);
    const same = open * 1000 <= observed && observed < end * 1000;
    const decision = diagnosis(same ? "same_bar" : "different_bar", same ? null : "cursor_outside_half_open_bar", {
      symbol, resolution: "5", selectedTime, cursorTime, reportEndTime: new Date(reportEnd).toISOString(),
      barOpen: new Date(open * 1000).toISOString(), barEndExclusive: new Date(end * 1000).toISOString(),
      boundarySource: "tradingview_native_session_period",
    });
    return { decision, snapshot: JSON.stringify({
      decision, previousBar: previousBar.slice(0, 6), bar: bar.slice(0, 6), sessionId, session: info.session,
      subsession: info.subsession_id ?? null, timezone: info.timezone
    }) };
  };
`;

/**
 * High-level TradingView operations built on the in-page charting API
 * (window.TradingViewApi) exposed by the desktop app.
 */
export class TradingView {
  constructor(private cdp: CdpClient) {}

  /** Current layout state: all charts with symbol, resolution and indicators. */
  getChartContext(): Promise<ChartContext> {
    return this.cdp.evaluate<ChartContext>(`
      (() => {
        const api = window.TradingViewApi;
        if (!api) throw new Error("TradingViewApi not found on page");
        const count = api.chartsCount();
        const charts = [];
        for (let i = 0; i < count; i++) {
          const c = api.chart(i);
          let studies = [];
          try { studies = c.getAllStudies().map((s) => ({ id: s.id, name: s.name })); } catch (e) {}
          charts.push({ index: i, symbol: c.symbol(), resolution: c.resolution(), studies });
        }
        let layoutName = null;
        try { layoutName = api.layoutName(); } catch (e) {}
        let activeChartIndex = null;
        try { activeChartIndex = api.activeChartIndex(); } catch (e) {}
        return { layoutName, activeChartIndex, chartsCount: count, charts };
      })()
    `);
  }

  /** Read-only state of TradingView Bar Replay. */
  getReplayStatus(): Promise<ReplayStatus> {
    return this.cdp.evaluate<ReplayStatus>(`
      (async () => {
        const api = window.TradingViewApi;
        if (!api || typeof api.replayApi !== "function") {
          throw new Error("Bar Replay API is unavailable in this app session");
        }
        const replay = await api.replayApi();
        ${REPLAY_STATUS_SNIPPET}
        return replayStatus();
      })()
    `);
  }

  /** Start Bar Replay at a caller-bound historical instant on the active chart. */
  startReplay(options: {
    startAt: string;
    expectedSymbol: string;
    expectedResolution: string;
    chartIndex?: number;
  }): Promise<{ requestedStartAt: string; status: ReplayStatus }> {
    assertChartIndex(options.chartIndex);
    const startMs = Date.parse(options.startAt);
    if (!Number.isFinite(startMs)) throw new Error("startAt must be a valid ISO-8601 timestamp");
    if (startMs >= Date.now()) throw new Error("startAt must be in the past");
    if (typeof options.expectedSymbol !== "string" || options.expectedSymbol.trim() === "") {
      throw new Error("expectedSymbol must be a non-empty string");
    }
    if (!/^[0-9]*[SDWM]?$/i.test(options.expectedResolution) || options.expectedResolution === "") {
      throw new Error("expectedResolution must be a TradingView resolution");
    }
    return this.cdp.evaluate(`
      (async () => {
        const api = window.TradingViewApi;
        if (!api || typeof api.replayApi !== "function") throw new Error("Bar Replay API is unavailable");
        const replay = await api.replayApi();
        const chart = api.activeChart();
        const expectedSymbol = ${JSON.stringify(options.expectedSymbol)};
        const expectedResolution = ${JSON.stringify(options.expectedResolution)};
        const normalize = (value) => {
          const upper = String(value).trim().toUpperCase();
          return /^[SDWM]$/.test(upper) ? "1" + upper : upper;
        };
        if (chart.symbol().toUpperCase() !== expectedSymbol.toUpperCase()) {
          throw new Error("active chart symbol does not match expectedSymbol");
        }
        if (normalize(chart.resolution()) !== normalize(expectedResolution)) {
          throw new Error("active chart timeframe does not match expectedResolution");
        }
        ${REPLAY_STATUS_SNIPPET}
        const before = replayStatus();
        const expectedIndex = ${JSON.stringify(options.chartIndex ?? null)};
        if (expectedIndex !== null && before.activeChart.index !== expectedIndex) {
          throw new Error("active chart index does not match the requested Replay chart");
        }
        const sameChart = (status) => status.activeChart.index === before.activeChart.index &&
          status.activeChart.symbol === before.activeChart.symbol &&
          status.activeChart.resolution === before.activeChart.resolution;
        if (!before.available) throw new Error("Bar Replay is unavailable for this chart");
        if (before.started || before.toolbarVisible) {
          throw new Error("Bar Replay is already active; stop it before starting another session");
        }
        try {
          await replay.selectDate(${startMs});
          const deadline = Date.now() + 20000;
          while (Date.now() < deadline) {
            const current = replayStatus();
            if (!sameChart(current)) {
              throw new Error("active chart changed while starting Bar Replay");
            }
            if (current.started && current.ready && !current.autoplay &&
                current.selectedTimeIso !== null && current.selectedTimeIso !== before.selectedTimeIso &&
                current.currentTimeIso === current.selectedTimeIso) {
              return {
                requestedStartAt: ${JSON.stringify(new Date(startMs).toISOString())},
                status: current,
              };
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
          throw new Error("Bar Replay did not start within 20 seconds with a settled cursor");
        } catch (error) {
          let rollbackError = null;
          try {
            const partial = replayStatus();
            if ((partial.started || partial.toolbarVisible) && sameChart(partial)) {
              await replay.stopReplay();
              const rollbackDeadline = Date.now() + 10000;
              while (Date.now() < rollbackDeadline) {
                const restored = replayStatus();
                if (!restored.started && !restored.toolbarVisible) break;
                await new Promise((resolve) => setTimeout(resolve, 100));
              }
              const restored = replayStatus();
              if (restored.started || restored.toolbarVisible) {
                throw new Error("Bar Replay cleanup did not finish within 10 seconds");
              }
            }
          } catch (cleanupError) {
            rollbackError = cleanupError;
          }
          if (rollbackError !== null) {
            throw new Error(
              "Bar Replay start failed (" + String(error?.message || error) +
              ") and cleanup also failed (" + String(rollbackError?.message || rollbackError) + ")",
            );
          }
          throw error;
        }
      })()
    `);
  }

  /** Advance a paused replay by a bounded number of bars. */
  stepReplay(steps = 1): Promise<ReplayStepResult> {
    if (!Number.isInteger(steps) || steps < 1 || steps > 100) {
      throw new Error(`steps must be an integer between 1 and 100, got ${steps}`);
    }
    return this.cdp.evaluate<ReplayStepResult>(`
      (async () => {
        const api = window.TradingViewApi;
        if (!api || typeof api.replayApi !== "function") throw new Error("Bar Replay API is unavailable");
        const replay = await api.replayApi();
        ${REPLAY_STATUS_SNIPPET}
        const before = replayStatus();
        if (!before.started || !before.ready) throw new Error("Bar Replay is not ready for stepping");
        if (before.autoplay) throw new Error("pause Bar Replay autoplay before stepping");
        let completedSteps = 0;
        let reachedEnd = false;
        for (let i = 0; i < ${steps}; i += 1) {
          const prior = replayStatus().currentTime;
          await replay.doStep();
          const deadline = Date.now() + 5000;
          let advanced = false;
          while (Date.now() < deadline) {
            const current = replayStatus();
            if (!current.started) { reachedEnd = true; break; }
            if (current.currentTime !== null && current.currentTime !== prior) { advanced = true; break; }
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          if (!advanced) { reachedEnd = true; break; }
          completedSteps += 1;
        }
        return { requestedSteps: ${steps}, completedSteps, reachedEnd, before, after: replayStatus() };
      })()
    `);
  }

  /** Close Bar Replay and verify that the chart returned to real-time mode. */
  stopReplay(): Promise<{ changed: boolean; before: ReplayStatus; after: ReplayStatus }> {
    return this.cdp.evaluate(`
      (async () => {
        const api = window.TradingViewApi;
        if (!api || typeof api.replayApi !== "function") throw new Error("Bar Replay API is unavailable");
        const replay = await api.replayApi();
        ${REPLAY_STATUS_SNIPPET}
        const before = replayStatus();
        if (!before.started && !before.toolbarVisible) return { changed: false, before, after: before };
        await replay.stopReplay();
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          const current = replayStatus();
          if (!current.started && !current.toolbarVisible) return { changed: true, before, after: current };
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error("Bar Replay did not stop within 10 seconds");
      })()
    `);
  }

  /** Live quote state already attached to each open chart's main series. */
  getExecutionQuotes(): Promise<ExecutionQuote[]> {
    return this.cdp.evaluate<ExecutionQuote[]>(`
      (() => {
        const api = window.TradingViewApi;
        if (!api) throw new Error("TradingViewApi not found on page");
        const number = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
        const text = (value) => typeof value === "string" && value.length > 0 ? value : null;
        const result = [];
        for (let i = 0; i < api.chartsCount(); i++) {
          const chart = api.chart(i);
          const series = chart.chartModel().mainSeries();
          const quote = series.quotes?.() || {};
          const info = series.symbolInfo?.() || {};
          result.push({
            chartIndex: i,
            symbol: chart.symbol(),
            bid: number(quote.bid),
            ask: number(quote.ask),
            lastPrice: number(quote.last_price),
            lpTime: number(quote.lp_time),
            updateMode: text(quote.update_mode),
            currentSession: text(quote.current_session),
            hubRealtimeLoaded: typeof quote.hub_rt_loaded === "boolean" ? quote.hub_rt_loaded : null,
            tradeLoaded: typeof quote.trade_loaded === "boolean" ? quote.trade_loaded : null,
            pricescale: number(quote.pricescale ?? info.pricescale),
            minmov: number(quote.minmov ?? info.minmov),
            minmove2: number(quote.minmove2 ?? info.minmove2),
            fractional: typeof (quote.fractional ?? info.fractional) === "boolean" ? (quote.fractional ?? info.fractional) : null,
            type: text(quote.type ?? info.type),
            currency: text(quote.currency_code ?? info.currency_code),
            exchange: text(quote.exchange ?? info.exchange),
            timezone: text(quote.timezone ?? info.timezone),
            session: text(info.session),
          });
        }
        return result;
      })()
    `);
  }

  /** Read only the provider's calendar fields for the selected native series, never account/quote state. */
  getTradingSessionMetadata(chartIndex: number): Promise<TradingSessionMetadata> {
    assertChartIndex(chartIndex);
    return this.cdp.evaluate<TradingSessionMetadata>(`
      (() => {
        const chart = window.TradingViewApi.chart(${chartIndex});
        const info = chart.chartModel().mainSeries().symbolInfo?.() || {};
        const text = (value, max = 4096) => {
          if (value === undefined || value === null) return null;
          if (typeof value !== "string" || value.length > max) throw new Error("invalid or oversized trading session metadata");
          return value;
        };
        if (info.subsessions != null && (!Array.isArray(info.subsessions) || info.subsessions.length > 16)) {
          throw new Error("invalid or oversized trading subsession metadata");
        }
        return { source: "tradingview_symbol_info", chartIndex: ${chartIndex}, symbol: chart.symbol(), resolution: chart.resolution(),
          fullName: text(info.full_name ?? info.pro_name), timezone: text(info.timezone), session: text(info.session),
          sessionHolidays: text(info.session_holidays, 65536), corrections: text(info.corrections, 65536),
          subsessionId: text(info.subsession_id), subsessions: (info.subsessions || []).map((s) => ({ id: text(s.id), session: text(s.session) })) };
      })()
    `);
  }

  /** Read-only native identity. Unknown styles/settings fail closed, never assume standard candles. */
  async getNativeBarSeriesContext(chartIndex: number): Promise<{
    symbol: string; resolution: string; context: NativeBarSeriesContext;
    provenance: { session_holidays: string | null; corrections: string | null };
  }> {
    assertChartIndex(chartIndex);
    const result = await this.cdp.evaluate<any>(`
      (() => {
        const chart = window.TradingViewApi.chart(${chartIndex});
        const series = chart.chartModel().mainSeries();
        const info = series.symbolInfo?.();
        if (!info) throw new Error("native symbol info unavailable");
        const properties = series.properties?.().childs?.();
        const style = properties?.style?.value?.();
        const chartStyle = ({0: "bars", 1: "candles", 9: "hollow_candles"})[style];
        if (!chartStyle) throw new Error("native chart style unsupported or unreadable");
        const spot = Array.isArray(info.typespecs) && info.typespecs.some(s => s === "spot" || s === "cfd");
        // Non-FX instruments need explicit provider spot/CFD classification, never a symbol-name guess.
        if (!(info.type === "forex" || (spot && (info.type === "cfd" || info.type === "commodity")))) {
          throw new Error("native adjustment applicability unverified; recording refused");
        }
        const bounded = v => {
          if (v === undefined || v === null) return null;
          if (typeof v !== "string" || v.length > 65536) throw new Error("invalid native provenance");
          return v;
        };
        return { symbol: chart.symbol(), resolution: chart.resolution(), context: {
          symbol: chart.symbol(), full_name: info.full_name, exchange: info.exchange, type: info.type,
          currency: info.currency_code, timezone: info.timezone, session: info.session, subsession_id: info.subsession_id,
          pricescale: info.pricescale, minmov: info.minmov, minmove2: info.minmove2, fractional: info.fractional,
          chart_style: chartStyle, adjustment: "not_applicable", capture_contract: "native-bar-v1:successor-confirmed"
        }, provenance: { session_holidays: bounded(info.session_holidays), corrections: bounded(info.corrections) } };
      })()
    `);
    return { ...result, context: nativeSeriesContextSchema.parse(result.context) };
  }

  /**
   * OHLCV bars loaded in a chart. Reads the internal series model because
   * the desktop build disables the official exportData() API.
   */
  getOhlcv(count: number, chartIndex?: number): Promise<OhlcvResult> {
    if (!Number.isFinite(count) || count < 1) {
      throw new Error(`count must be a positive number, got ${count}`);
    }
    assertChartIndex(chartIndex);
    const chartExpr =
      chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate<OhlcvResult>(`
      (() => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const items = chart.chartModel().mainSeries().bars()._items;
        if (!items) throw new Error("no bar data loaded");
        const resolution = chart.resolution();
        // bar duration in seconds, for the forming-bar heuristic
        const resolutionSeconds = (res) => {
          const u = String(res).toUpperCase();
          if (/^\\d+$/.test(u)) return parseInt(u, 10) * 60; // plain numbers are minutes
          const m = u.match(/^(\\d*)([SDWM])$/);
          if (!m) return null;
          const n = parseInt(m[1] || "1", 10);
          return n * { S: 1, D: 86400, W: 604800, M: 2592000 }[m[2]];
        };
        const barSec = resolutionSeconds(resolution);
        const lastTime = items.length ? items[items.length - 1].value[0] : null;
        const nowSec = Date.now() / 1000;
        const lastIsForming =
          barSec !== null && lastTime !== null && nowSec < lastTime + barSec;

        const bars = items.slice(-${Math.max(1, Math.floor(count))}).map((it, i, arr) => {
          const bar = {
            time: it.value[0],
            timeIso: new Date(it.value[0] * 1000).toISOString(),
            open: it.value[1],
            high: it.value[2],
            low: it.value[3],
            close: it.value[4],
            volume: it.value[5] ?? null,
          };
          if (lastIsForming && i === arr.length - 1 && it.value[0] === lastTime) {
            bar.forming = true;
          }
          return bar;
        });
        return {
          symbol: chart.symbol(),
          resolution,
          count: bars.length,
          bars,
        };
      })()
    `);
  }

  /** Bounded ID-keyed plots and public settings for the explicitly supported MA adapter. */
  getMovingAverageStudies(count: number, chartIndex: number): Promise<MovingAverageSnapshot> {
    if (!Number.isInteger(count) || count < 3 || count > 1000) throw new Error("moving-average count must be an integer between 3 and 1000");
    if (chartIndex === undefined) throw new Error("moving-average chartIndex must be specified");
    assertChartIndex(chartIndex);
    return this.cdp.evaluate<MovingAverageSnapshot>(`
      (() => {
        const chart = window.TradingViewApi.chart(${chartIndex});
        const refs = chart.getAllStudies();
        if (refs.length > 64) throw new Error("too many studies for a bounded moving-average snapshot");
        const supportedId = ${JSON.stringify(SMA_TEN_STUDY_ID)};
        const hidden = new Set(["text", "pineId", "pineVersion", "pineFeatures", "__profile"]);
        const allowedInputs = new Set(Array.from({length:20}, (_,i) => "in_" + i));
        const text = (v) => typeof v === "string" ? v.slice(0, 200) : "";
        const scalar = (v) => typeof v === "string" ? text(v) : typeof v === "boolean" || typeof v === "number" && Number.isFinite(v) ? v : null;
        const sources = new Map(chart.chartModel().dataSources().filter(s => typeof s.id === "function").map(s => [s.id(), s]));
        const studies = [], unmappedStudies = [];
        for (const ref of refs) {
          const src = sources.get(ref.id);
          const mi = src && typeof src.metaInfo === "function" ? src.metaInfo() : null;
          const metaId = typeof mi?.id === "string" && mi.id.length <= 200 ? mi.id : null;
          if (metaId !== supportedId) { unmappedStudies.push({id:text(ref.id), name:text(ref.name), metaId}); continue; }
          if (studies.length >= 16) throw new Error("too many mapped moving-average studies");
          const study = {id:text(ref.id), name:text(ref.name), metaId, visible:null, hasError:null, inputs:[], plots:[], bars:[]};
          studies.push(study);
          try {
            const api = chart.getStudyById(ref.id);
            const visible = api.isVisible(), hasError = api.hasError();
            study.visible = typeof visible === "boolean" ? visible : null;
            study.hasError = typeof hasError === "boolean" ? hasError : null;
            const inputInfo = api.getInputsInfo();
            const rawInputs = api.getInputValues();
            if (rawInputs.length > 256) throw new Error("oversized moving-average inputs");
            const inputs = rawInputs.filter(v => !hidden.has(v.id));
            if (inputs.length > 128 || inputInfo.length > 256 || (mi.plots || []).length > 128) throw new Error("oversized moving-average metadata");
            if (inputs.some(v => !allowedInputs.has(v.id))) throw new Error("unknown moving-average input signature");
            const info = new Map(inputInfo.map(v => [v.id, v]));
            study.inputs = inputs.map(v => ({id:text(v.id), name:text(info.get(v.id)?.name), type:text(info.get(v.id)?.type), value:scalar(v.value)}));
            const styles = src.properties().childs().styles?.childs();
            study.plots = (mi.plots || []).map(p => {
              const style = styles?.[p.id]?.state?.();
              const offset = typeof src.offset === "function" ? src.offset(p.id) : null;
              return {id:text(p.id), title:text(mi.styles?.[p.id]?.title || p.id), type:text(p.type),
                visible:typeof style?.visible === "boolean" ? style.visible : null,
                display:Number.isInteger(style?.display) && style.display >= 0 && style.display <= 4294967295 ? style.display : null,
                offset:Number.isSafeInteger(offset) ? offset : null};
            });
            const columns = study.plots.map((p, i) => ({...p, col:i+1})).filter(p => p.type === "line");
            study.bars = (src.data()._items || []).slice(-${count}).map(it => ({time:it.value[0], timeIso:new Date(it.value[0]*1000).toISOString(),
              values:Object.fromEntries(columns.map(p => [p.id, typeof it.value[p.col] === "number" && Number.isFinite(it.value[p.col]) ? it.value[p.col] : null]))}));
          } catch { study.error = "moving-average metadata or plot data unavailable"; }
        }
        return {source:"tradingview_moving_average_studies", chartIndex:${chartIndex}, symbol:chart.symbol(), resolution:chart.resolution(), studies, unmappedStudies};
      })()
    `);
  }

  /** Recent study plot values, excluding cosmetic plots unless requested. */
  getIndicatorValues(
    options: {
      studyId?: string;
      count?: number;
      chartIndex?: number;
      includeAllPlots?: boolean;
      plotTitles?: string[];
      requireUniqueTitles?: boolean;
    } = {},
  ): Promise<IndicatorValues[]> {
    const { studyId, count = 10, chartIndex, includeAllPlots = false, plotTitles } = options;
    if (studyId !== undefined) assertStudyId(studyId);
    if (!Number.isFinite(count) || count < 1) {
      throw new Error(`count must be a positive number, got ${count}`);
    }
    if (plotTitles !== undefined && plotTitles.length === 0) {
      throw new Error("plotTitles must name at least one plot when provided");
    }
    // Matching is case-insensitive on the trimmed title or plot id, so callers can pass what
    // get_indicator_values already showed them without worrying about casing.
    const normalizedPlotTitles = plotTitles?.map((title) => title.trim().toLowerCase());
    assertChartIndex(chartIndex);
    const chartExpr =
      chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate<IndicatorValues[]>(`
      (() => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const studyIdFilter = ${studyId === undefined ? "null" : JSON.stringify(studyId)};
        const includeAllPlots = ${includeAllPlots ? "true" : "false"};
        const maxBars = ${Math.floor(count)};
        const plotFilter = ${normalizedPlotTitles === undefined ? "null" : JSON.stringify(normalizedPlotTitles)};
        const requireUniqueTitles = ${options.requireUniqueTitles === true};

        const sourceById = {};
        for (const s of chart.chartModel().dataSources()) {
          if (typeof s.id === "function") sourceById[s.id()] = s;
        }
        const studies = chart
          .getAllStudies()
          .filter((st) => studyIdFilter === null || st.id === studyIdFilter);
        if (studies.length === 0) {
          throw new Error(
            studyIdFilter === null
              ? "no indicators on this chart"
              : "study " + studyIdFilter + " not found; get ids from get_chart_context",
          );
        }

        // ohlc_* types come from plotcandle() — a duplicate of get_ohlcv used
        // only to color-code candles, carrying no information of its own.
        const isNoisePlot = (type) =>
          /colorer/i.test(type) || type === "alertcondition" || type === "textcolor" || /^ohlc_/.test(type);

        return studies.map((st) => {
          const out = { id: st.id, name: st.name, plots: [], bars: [] };
          const src = sourceById[st.id];
          if (!src || typeof src.metaInfo !== "function" || typeof src.data !== "function") {
            out.error = "study has no readable data source";
            return out;
          }
          try {
            const studyApi = chart.getStudyById(st.id);
            out.visible = studyApi.isVisible();
            out.hasError = studyApi.hasError();
          } catch (e) {}

          const mi = src.metaInfo();
          if (typeof mi.is_price_study === "boolean") out.isPriceStudy = mi.is_price_study;
          const styles = mi.styles || {};
          const keep = [];
          const usedTitles = new Set();
          (mi.plots || []).forEach((p, i) => {
            if (!includeAllPlots && isNoisePlot(p.type)) return;
            let title = (styles[p.id] && styles[p.id].title) || p.id;
            if (requireUniqueTitles && usedTitles.has(title) && plotFilter?.includes(String(title).trim().toLowerCase())) {
              throw new Error("ambiguous requested plot title");
            }
            if (usedTitles.has(title)) title = title + " (" + p.id + ")";
            usedTitles.add(title);
            keep.push({ col: i + 1, id: p.id, type: p.type, title });
          });
          // Narrowing to the requested plots keeps a long history readable: one plot over
          // thousands of bars is small, while every plot over the same range is not.
          let selected = keep;
          if (plotFilter !== null) {
            const wanted = {};
            for (const name of plotFilter) wanted[name] = true;
            selected = keep.filter((k) =>
              wanted[String(k.title).trim().toLowerCase()] === true ||
              wanted[String(k.id).trim().toLowerCase()] === true);
            if (selected.length === 0 && studyIdFilter !== null) {
              throw new Error(
                "no plot on study " + st.id + " matched " + JSON.stringify(plotFilter) +
                "; available plots: " + keep.map((k) => k.title).join(", "),
              );
            }
          }
          out.plots = selected.map((k) => ({ id: k.id, title: k.title, type: k.type }));

          const items = src.data()._items || [];
          out.bars = items.slice(-maxBars).map((it) => {
            const row = {
              time: it.value[0],
              timeIso: new Date(it.value[0] * 1000).toISOString(),
              values: {},
            };
            for (const k of selected) {
              const v = it.value[k.col];
              row.values[k.title] = v === undefined ? null : v;
            }
            return row;
          });
          return out;
        });
      })()
    `);
  }

  /**
   * Input parameters of indicators (studies) on a chart, with names, current
   * values and defaults. Internal Pine inputs (script source, ids) are excluded.
   */
  getIndicatorInputs(
    options: { studyId?: string; chartIndex?: number } = {},
  ): Promise<IndicatorInputs[]> {
    const { studyId, chartIndex } = options;
    if (studyId !== undefined) assertStudyId(studyId);
    assertChartIndex(chartIndex);
    const chartExpr =
      chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate<IndicatorInputs[]>(`
      (() => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const studyIdFilter = ${studyId === undefined ? "null" : JSON.stringify(studyId)};
        // Pine-internal inputs; "text" holds the (possibly protected) script source
        const HIDDEN = new Set(["text", "pineId", "pineVersion", "pineFeatures", "__profile"]);
        const MAX_STRING = 200;

        const studies = chart
          .getAllStudies()
          .filter((st) => studyIdFilter === null || st.id === studyIdFilter);
        if (studies.length === 0) {
          throw new Error(
            studyIdFilter === null
              ? "no indicators on this chart"
              : "study " + studyIdFilter + " not found; get ids from get_chart_context",
          );
        }

        return studies.map((st) => {
          const out = { id: st.id, name: st.name, title: null, inputs: [] };
          let studyApi;
          try {
            studyApi = chart.getStudyById(st.id);
            out.title = studyApi.title();
          } catch (e) {
            out.error = "study API unavailable: " + e.message;
            return out;
          }
          const infoById = {};
          try {
            for (const i of studyApi.getInputsInfo()) infoById[i.id] = i;
          } catch (e) {}
          try {
            out.inputs = studyApi
              .getInputValues()
              .filter((v) => !HIDDEN.has(v.id))
              .map((v) => {
                const meta = infoById[v.id] || {};
                let value = v.value;
                if (typeof value === "string" && value.length > MAX_STRING) {
                  value = value.slice(0, MAX_STRING) + "…(truncated)";
                }
                return {
                  id: v.id,
                  name: meta.localizedName || meta.name || v.id,
                  type: meta.type || typeof v.value,
                  value,
                  defval: meta.defval === undefined ? null : meta.defval,
                  tooltip: meta.tooltip || null,
                };
              });
          } catch (e) {
            out.error = "cannot read inputs: " + e.message;
          }
          return out;
        });
      })()
    `);
  }

  /**
   * Change input values of an indicator or strategy already on a chart —
   * the write counterpart to getIndicatorInputs. The Pine source is
   * untouched, but the study's input values on the chart remain changed
   * until set back — a live chart edit, exactly like opening its Settings
   * dialog (and possibly captured by TradingView's own layout autosave).
   * Works for both plain indicators and strategies (a strategy's backtest
   * report recalculates and can be read via get_strategy_report).
   */
  setIndicatorInput(
    studyId: string,
    inputs: Array<{ id: string; value: unknown }>,
    options: { chartIndex?: number } = {},
  ): Promise<SetIndicatorInputResult> {
    assertStudyId(studyId);
    assertChartIndex(options.chartIndex);
    if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > 20) {
      throw new Error("inputs must be a non-empty array of at most 20 {id, value} entries");
    }
    for (const inp of inputs) {
      if (!inp || typeof inp.id !== "string" || !INPUT_ID_PATTERN.test(inp.id)) {
        throw new Error(`invalid input id: ${JSON.stringify(inp && inp.id)}`);
      }
      if (HIDDEN_INPUT_IDS.has(inp.id)) {
        throw new Error(`input "${inp.id}" is internal (Pine source/id) and cannot be set`);
      }
      const t = typeof inp.value;
      if (t !== "number" && t !== "string" && t !== "boolean") {
        throw new Error(`input "${inp.id}" value must be a number, string or boolean`);
      }
    }
    const chartExpr =
      options.chartIndex === undefined ? "api.activeChart()" : `api.chart(${options.chartIndex})`;
    return this.cdp.evaluate<SetIndicatorInputResult>(`
      (async () => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        ${BACKTESTING_API_SNIPPET}
        const studyId = ${JSON.stringify(studyId)};
        const inputs = ${JSON.stringify(inputs)};
        let studyApi;
        try {
          studyApi = chart.getStudyById(studyId);
        } catch (e) {
          throw new Error("study " + studyId + " not found; get ids from get_chart_context");
        }
        const before = studyApi.getInputValues();
        for (const inp of inputs) {
          if (!before.some((v) => v.id === inp.id)) {
            throw new Error("study " + studyId + " has no input with id " + inp.id + " — check get_indicator_inputs");
          }
        }

        // Strategies recalculate their backtest report asynchronously; watch
        // for the report object to be replaced (same pattern as run_backtest)
        // AND for the study's own data to settle, so this also works for
        // plain (non-strategy) indicators that have no report at all.
        // The Strategy Tester API is absent until the app initializes it
        // (e.g. right after an app restart with no strategy loaded) — fall
        // back to isLoading-only settling instead of failing the write.
        let bt = null;
        try {
          bt = await resolveBacktestingApi(api, chart);
        } catch (e) {}
        const staleReport = bt ? bt.activeStrategyReportData.value() : null;

        studyApi.setInputValues(inputs);

        const t0 = Date.now();
        // Changing several inputs at once can trigger a recalculation per
        // input, with gaps between them longer than a single quiet window —
        // settling after the first one hands back a stale strategy report.
        // Scale the quiet window with the number of inputs and never settle
        // while the study still reports loading.
        const quietMs = Math.min(1000 + (inputs.length - 1) * 750, 3500);
        const noSignalMs = inputs.length > 1 ? 5000 : 3000;
        let lastReport = staleReport;
        let lastLoading = studyApi.isLoading();
        let lastChangeAt = Date.now();
        let sawChange = false;
        let settled = false;
        while (Date.now() - t0 < 20000) {
          const curReport = bt ? bt.activeStrategyReportData.value() : null;
          const curLoading = studyApi.isLoading();
          if (curReport !== lastReport || curLoading !== lastLoading) {
            lastReport = curReport;
            lastLoading = curLoading;
            lastChangeAt = Date.now();
            sawChange = true;
          }
          if (!curLoading) {
            if (sawChange && Date.now() - lastChangeAt > quietMs) { settled = true; break; }
            if (!sawChange && Date.now() - t0 > noSignalMs) { settled = true; break; } // plain indicators may show no signal at all
          }
          await new Promise((r) => setTimeout(r, 250));
        }

        const after = studyApi.getInputValues();
        const infoById = {};
        try { for (const i of studyApi.getInputsInfo()) infoById[i.id] = i; } catch (e) {}
        const applied = inputs.map((inp) => {
          const found = after.find((v) => v.id === inp.id);
          const meta = infoById[inp.id] || {};
          return { id: inp.id, name: meta.localizedName || meta.name || inp.id, value: found ? found.value : null };
        });
        const result = { studyId, applied, settled };
        if (!settled) {
          result.warning = "inputs were applied, but the study was still recalculating when the 20s " +
            "deadline hit — dependent reads (e.g. get_strategy_report) may return a stale result; " +
            "wait and re-read before trusting them";
        }
        return result;
      })()
    `);
  }

  /**
   * Drawing primitives (labels, lines, boxes) rendered by Pine indicators —
   * the only way to read drawing-only studies (e.g. Elliott Wave labels).
   * Graphic x coordinates are translated to bar times via the study's index
   * map; points projected beyond the last bar get an extrapolated time.
   */
  getIndicatorGraphics(
    options: { studyId?: string; chartIndex?: number; limitPerKind?: number } = {},
  ): Promise<IndicatorGraphics[]> {
    const { studyId, chartIndex, limitPerKind = 50 } = options;
    if (studyId !== undefined) assertStudyId(studyId);
    assertChartIndex(chartIndex);
    if (!Number.isInteger(limitPerKind) || limitPerKind < 1 || limitPerKind > 500) {
      throw new Error(`limitPerKind must be an integer between 1 and 500, got ${limitPerKind}`);
    }
    const chartExpr =
      chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate<IndicatorGraphics[]>(`
      (() => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const studyIdFilter = ${studyId === undefined ? "null" : JSON.stringify(studyId)};
        const limit = ${limitPerKind};

        const model = chart.chartModel();
        const items = model.mainSeries().bars()._items || [];
        const firstIndex = items.length ? items[0].index : 0;
        const lastItem = items[items.length - 1];
        const lastIndex = lastItem ? lastItem.index : 0;
        const lastTime = lastItem ? lastItem.value[0] : null;
        const avgDur =
          items.length > 1 ? (lastTime - items[0].value[0]) / (items.length - 1) : null;

        // model bar index -> unix time (estimated beyond the last bar).
        // Raw (pre-materialization) primitives use graphic x that must first
        // go through the study's _indexes map; materialized primitives use
        // model indexes directly (possibly negative after history loads).
        const timeOf = (indexes, x, translate) => {
          if (!Number.isInteger(x)) return { time: null };
          let m = x;
          if (translate && Array.isArray(indexes) && x >= 0 && x < indexes.length) m = indexes[x];
          if (!Number.isInteger(m) || m < -1000000) return { time: null };
          const off = m - firstIndex;
          if (off >= 0 && off < items.length) return { time: items[off].value[0] };
          if (avgDur !== null && m > lastIndex) {
            return { time: Math.round(lastTime + (m - lastIndex) * avgDur), estimated: true };
          }
          return { time: null };
        };

        // Primitives live in _primitivesDataById (raw, before the store is
        // materialized) or _primitiveById (a Map, after). Prefer materialized.
        const collect = (outerMap) => {
          const raw = [];
          const materialized = [];
          if (!(outerMap instanceof Map)) return { prims: [], translate: false };
          for (const inner of outerMap.values()) {
            const stores = typeof inner.values === "function" ? [...inner.values()] : [inner];
            for (const store of stores) {
              if (!store) continue;
              const mat = store._primitiveById;
              if (mat instanceof Map) for (const p of mat.values()) materialized.push(p);
              const byId = store._primitivesDataById;
              if (byId) for (const key of Object.getOwnPropertyNames(byId)) raw.push(byId[key]);
            }
          }
          return materialized.length > 0
            ? { prims: materialized, translate: false }
            : { prims: raw, translate: true };
        };
        const recent = (prims, xOf) =>
          prims.sort((a, b) => (xOf(b) ?? -Infinity) - (xOf(a) ?? -Infinity)).slice(0, limit);

        const studies = chart
          .getAllStudies()
          .filter((st) => studyIdFilter === null || st.id === studyIdFilter);
        if (studies.length === 0) {
          throw new Error(
            studyIdFilter === null
              ? "no indicators on this chart"
              : "study " + studyIdFilter + " not found; get ids from get_chart_context",
          );
        }

        return studies.map((st) => {
          const out = { id: st.id, name: st.name, totals: { labels: 0, lines: 0, boxes: 0 }, labels: [], lines: [], boxes: [] };
          const src = model.dataSources().find((s) => typeof s.id === "function" && s.id() === st.id);
          if (!src || typeof src.graphics !== "function") {
            out.error = "study has no graphics";
            return out;
          }
          try {
            const mi = src.metaInfo();
            if (typeof mi.is_price_study === "boolean") out.isPriceStudy = mi.is_price_study;
          } catch (e) {}
          const g = src.graphics();
          const pc = g._primitivesCollection || {};
          const indexes = g._indexes;

          // raw fields:          labels {x,y,t,sz}  lines {x1..y2,ex,st,w}  boxes {x1,x2,y1,y2,t}
          // materialized fields: labels {x,y,text,size}  lines {x1..y2,extend,width}
          //                      boxes {left,right,top,bottom,text}
          const labelText = (p) => (typeof p.text === "string" ? p.text : p.t) || "";

          const lc = collect(pc.dwglabels);
          const labels = lc.prims.filter((p) => labelText(p).trim() !== "");
          out.totals.labels = labels.length;
          const seen = new Set();
          out.labels = recent(labels, (p) => p.x)
            .map((p) => {
              const t = timeOf(indexes, p.x, lc.translate);
              const row = {
                time: t.time,
                price: p.y ?? null,
                text: labelText(p).trim(),
                size: p.size ?? p.sz ?? null,
              };
              if (t.estimated) row.timeEstimated = true;
              return row;
            })
            .filter((row) => {
              const key = row.time + "|" + row.price + "|" + row.text;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            });

          const nc = collect(pc.dwglines);
          out.totals.lines = nc.prims.length;
          out.lines = recent(nc.prims, (p) => p.x2).map((p) => {
            const t1 = timeOf(indexes, p.x1, nc.translate);
            const t2 = timeOf(indexes, p.x2, nc.translate);
            const row = {
              time1: t1.time, price1: p.y1 ?? null,
              time2: t2.time, price2: p.y2 ?? null,
              extend: p.extend ?? p.ex ?? null,
              width: p.width ?? p.w ?? null,
            };
            if (t1.estimated || t2.estimated) row.timeEstimated = true;
            return row;
          });

          const bc = collect(pc.dwgboxes);
          out.totals.boxes = bc.prims.length;
          out.boxes = recent(bc.prims, (p) => p.x2 ?? p.right).map((p) => {
            const bx1 = p.x1 ?? p.left;
            const bx2 = p.x2 ?? p.right;
            const t1 = timeOf(indexes, bx1, bc.translate);
            const t2 = timeOf(indexes, bx2, bc.translate);
            const ys = [p.y1 ?? p.top, p.y2 ?? p.bottom].filter((v) => typeof v === "number");
            const text = (typeof p.text === "string" ? p.text : p.t) || "";
            const row = {
              time1: t1.time, time2: t2.time,
              priceHigh: ys.length ? Math.max(...ys) : null,
              priceLow: ys.length ? Math.min(...ys) : null,
              text: text.trim() !== "" ? text.trim() : null,
            };
            if (t1.estimated || t2.estimated) row.timeEstimated = true;
            return row;
          });

          return out;
        });
      })()
    `);
  }

  /**
   * Tables drawn by Pine indicators (e.g. multi-timeframe trend dashboards),
   * reconstructed as text grids from the dwgtables/dwgtablecells primitives.
   * This is the only way to read table-only summaries that have no plots.
   */
  getIndicatorTables(
    options: { studyId?: string; chartIndex?: number } = {},
  ): Promise<IndicatorTables[]> {
    const { studyId, chartIndex } = options;
    if (studyId !== undefined) assertStudyId(studyId);
    assertChartIndex(chartIndex);
    const chartExpr =
      chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate<IndicatorTables[]>(`
      (() => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const studyIdFilter = ${studyId === undefined ? "null" : JSON.stringify(studyId)};
        const MAX_TEXT = 200;
        const MAX_GRID_CELLS = 2000;

        const model = chart.chartModel();
        const studies = chart
          .getAllStudies()
          .filter((st) => studyIdFilter === null || st.id === studyIdFilter);
        if (studies.length === 0) {
          throw new Error(
            studyIdFilter === null
              ? "no indicators on this chart"
              : "study " + studyIdFilter + " not found; get ids from get_chart_context",
          );
        }

        // The nesting depth differs per primitive kind: for dwgtables the
        // outer map's values are map-likes of stores, for dwgtablecells the
        // outer map's values ARE the stores. Accept both shapes.
        const isStore = (o) => !!o && (o._primitiveById instanceof Map || !!o._primitivesDataById);
        const storesOf = (outerMap) => {
          const stores = [];
          if (!(outerMap instanceof Map)) return stores;
          for (const inner of outerMap.values()) {
            if (isStore(inner)) { stores.push(inner); continue; }
            if (!inner || typeof inner.values !== "function") continue;
            for (const store of inner.values()) if (isStore(store)) stores.push(store);
          }
          return stores;
        };
        // Prefer materialized primitives, like get_indicator_graphics does.
        const primsOf = (outerMap) => {
          const materialized = [];
          const raw = [];
          for (const store of storesOf(outerMap)) {
            if (store._primitiveById instanceof Map) {
              for (const p of store._primitiveById.values()) materialized.push(p);
            }
            const byId = store._primitivesDataById;
            if (byId) for (const key of Object.getOwnPropertyNames(byId)) raw.push(byId[key]);
          }
          return materialized.length > 0 ? materialized : raw;
        };
        const clip = (s) => {
          s = String(s);
          return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + "…(truncated)" : s;
        };

        return studies.map((st) => {
          const out = { id: st.id, name: st.name, tables: [] };
          const src = model.dataSources().find((s) => typeof s.id === "function" && s.id() === st.id);
          if (!src || typeof src.graphics !== "function") {
            out.error = "study has no graphics";
            return out;
          }
          const pc = src.graphics()._primitivesCollection || {};

          const byTable = new Map();
          const tableOf = (id) => {
            if (!byTable.has(id)) byTable.set(id, { id, position: null, rows: 0, columns: 0, cells: [] });
            return byTable.get(id);
          };
          for (const m of primsOf(pc.dwgtables)) {
            if (m.id === undefined || m.id === null) continue;
            const t = tableOf(m.id);
            if (typeof m.position === "string") t.position = m.position;
            if (Number.isInteger(m.rows)) t.rows = m.rows;
            if (Number.isInteger(m.columns)) t.columns = m.columns;
          }
          for (const c of primsOf(pc.dwgtablecells)) {
            const id = c.tableId;
            if (id === undefined || id === null) continue;
            const row = c.row;
            const column = c.column;
            if (!Number.isInteger(row) || row < 0 || !Number.isInteger(column) || column < 0) continue;
            tableOf(id).cells.push({
              row,
              column,
              text: clip(typeof c.text === "string" ? c.text : ""),
              tooltip: typeof c.tooltip === "string" && c.tooltip !== "" ? clip(c.tooltip) : null,
            });
          }

          out.tables = [...byTable.values()]
            .map((t) => {
              const rows = Math.max(t.rows, ...t.cells.map((c) => c.row + 1), 0);
              const columns = Math.max(t.columns, ...t.cells.map((c) => c.column + 1), 0);
              const base = { id: t.id, position: t.position, rows, columns, cellCount: t.cells.length };
              if (t.cells.length === 0) return base; // declared but currently empty
              if (rows * columns > MAX_GRID_CELLS) {
                return { ...base, error: "table too large to reconstruct (" + rows + "x" + columns + ")" };
              }
              const grid = Array.from({ length: rows }, () => Array(columns).fill(""));
              const tooltips = [];
              for (const c of t.cells) {
                grid[c.row][c.column] = c.text;
                if (c.tooltip) tooltips.push({ row: c.row, column: c.column, tooltip: c.tooltip });
              }
              const table = { ...base, grid };
              if (tooltips.length > 0) table.tooltips = tooltips;
              return table;
            })
            .sort((a, b) => (String(a.id) > String(b.id) ? 1 : -1));
          return out;
        });
      })()
    `);
  }

  /**
   * Ask the chart to load more historical bars (same as the user scrolling
   * left). Loading happens in the background; the visible range is untouched.
   * The desktop build disables setVisibleRange, so this uses the series'
   * own requestMoreData.
   */
  loadMoreHistory(
    options: { count?: number; chartIndex?: number } = {},
  ): Promise<HistoryLoadResult> {
    const { count = 300, chartIndex } = options;
    if (!Number.isInteger(count) || count < 1 || count > 5000) {
      throw new Error(`count must be an integer between 1 and 5000, got ${count}`);
    }
    assertChartIndex(chartIndex);
    const chartExpr =
      chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate<HistoryLoadResult>(`
      (async () => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const series = chart.chartModel().mainSeries();
        const bars = () => series.bars()._items || [];
        const barsBefore = bars().length;
        const requested = ${count};

        const available = typeof series.requestMoreDataAvailable === "function"
          ? series.requestMoreDataAvailable()
          : null;
        // This flag is sometimes stale immediately after setSymbol/setResolution.
        // Request once regardless, then retry if it becomes available while polling.
        const requestMore = () => {
          try { series.requestMoreData(requested); return true; }
          catch (_) { return false; }
        };
        requestMore();
        const t0 = Date.now();
        let lastCount = barsBefore;
        let lastGrowth = Date.now();
        let retriedAfterAvailabilityChange = false;
        while (Date.now() - t0 < 15000) {
          await new Promise((r) => setTimeout(r, 250));
          const cur = bars().length;
          const currentAvailable = typeof series.requestMoreDataAvailable === "function"
            ? series.requestMoreDataAvailable()
            : null;
          if (currentAvailable !== false && currentAvailable !== available) {
            requestMore();
            retriedAfterAvailabilityChange = true;
          }
          if (cur > lastCount) { lastCount = cur; lastGrowth = Date.now(); }
          if (cur - barsBefore >= requested) break;
          if (cur > barsBefore && Date.now() - lastGrowth > 1500) break; // loading went quiet
          if (cur === barsBefore && currentAvailable === false && Date.now() - t0 > 3000 && retriedAfterAvailabilityChange === false) break;
        }
        const barsAfter = bars().length;
        return {
          requested, barsBefore, barsAfter, added: barsAfter - barsBefore,
          earliestTime: barsAfter ? bars()[0].value[0] : null,
          moreAvailable: typeof series.requestMoreDataAvailable === "function"
            ? series.requestMoreDataAvailable()
            : null,
        };
      })()
    `);
  }

  getAuditStudy(target: AuditTarget, includeFills = false): Promise<AuditStudy> {
    return this.cdp.evaluate(`(${readAuditStudy.toString()})(${JSON.stringify(target)},${includeFills})`);
  }

  async getAuditAlerts(ids: number[], eligibleOnly = false): Promise<AuditAlert[]> {
    // CDP serializes thrown page errors to text. Return validation failures as
    // data so an invalid row cannot be mistaken for a transport interruption.
    const result = await this.cdp.evaluate<AuditAlert[] | { invalid: string } | { unavailable: true }>(`(async()=>{const ids=${JSON.stringify(ids)};
      const rows=await (${readAuditAlertRows.toString()})(ids);
      if(rows===undefined) return {unavailable:true};
      if(!rows) return {invalid:"invalid alert metadata response"};
      try {
        if(rows.some(r=>!r || !ids.includes(Number(r.alert_id))) || new Set(rows.map(r=>Number(r.alert_id))).size!==rows.length)
          return {invalid:"unexpected alert identity"};
        const eligible = ${eligibleOnly} ? rows.filter(r => r.condition?.type === "strategy" && typeof r.name === "string" && Number.isFinite(Date.parse(r.expiration))) : rows;
        return eligible.map(${projectAuditAlert.toString()});
      } catch (error) {
        const known = ["strategy alert binding unavailable", "alert metadata incomplete", "alert fire metadata unavailable", "alert Pine binding differs"];
        return {invalid:known.includes(error?.message) ? error.message : "invalid alert metadata"};
      }
    })()`);
    if (!Array.isArray(result)) {
      if (result && "unavailable" in result) throw new AuditAlertReadUnavailableError("alert metadata unavailable");
      throw new InvalidAuditAlertError(result?.invalid ?? "invalid alert metadata");
    }
    return result;
  }

  getAuditAccount(): Promise<number> {
    return this.cdp.evaluate(`(() => {
      const id=globalThis.user?.id;
      if(!Number.isSafeInteger(id) || id<=0) throw new Error("authenticated alert account unavailable");
      return id;
    })()`);
  }

  async changeAuditAlerts(action: "create_alert" | "stop_alerts" | "delete_alerts", payload: Record<string, unknown>, account: number): Promise<number | null> {
    const result = await this.cdp.evaluate<number | null | "session_changed_before_send">(`(async()=>{
      const endpoint=new URL(${JSON.stringify("https://pricealerts.tradingview.com/" + action)});
      if (!globalThis.user?.username || globalThis.user.id!==${JSON.stringify(account)} || !globalThis.BUILD_TIME) return "session_changed_before_send";
      endpoint.searchParams.set("log_username",globalThis.user.username);
      endpoint.searchParams.set("build_time",String(globalThis.BUILD_TIME));
      const r=await fetch(endpoint,{method:"POST",credentials:"include",redirect:"error",signal:AbortSignal.timeout(8000),
        body:JSON.stringify({payload:${JSON.stringify(payload)}})});
      const response=await r.json().catch(() => null);
      // No verified post-send response proves that creation had no side effects.
      // Keep the claim even on an apparent quota or validation error.
      if(!r.ok || response?.s!=="ok" || response.err) throw new Error("alert change unconfirmed (HTTP " + r.status + ")");
      if(${JSON.stringify(action)}!=="create_alert") return null;
      const id=Number(response.r?.alert_id);
      if(!Number.isSafeInteger(id) || id<=0) throw new Error("created alert ID unconfirmed; do not resend");
      return id;
    })()`);
    if (result === "session_changed_before_send") throw new AlertChangeNotSentError("alert session changed before send");
    return result;
  }

  getAlertEvents(alertId: number, cursor?: AlertEventCursor, archive = false) {
    return this.cdp.evaluate<Awaited<ReturnType<typeof readAlertEvents>>>(
      `(${readAlertEvents.toString()})(${JSON.stringify(alertId)}, ${JSON.stringify(cursor ?? null)}, ${archive ? 2000 : 200})`,
      30_000,
    );
  }

  /**
   * The user's price alerts, read-only, via the alerts REST API with the
   * app's session. This method never changes an alert.
   */
  listAlerts(): Promise<Alert[]> {
    return this.cdp.evaluate<Alert[]>(`
      (async () => {
        const res = await fetch("https://pricealerts.tradingview.com/list_alerts", {
          credentials: "include",
        });
        if (!res.ok) {
          throw new Error("alerts API returned HTTP " + res.status + " — is the app logged in?");
        }
        const json = await res.json().catch(() => null);
        if (json?.s !== "ok" || !Array.isArray(json.r)) throw new Error("alert list unavailable");
        const list = json.r;
        // symbol may be a plain ticker or an expression like ={"symbol":"OANDA:USDJPY",...}
        const parseSymbol = (s) => {
          if (typeof s !== "string") return "";
          if (s.startsWith("={")) {
            try { return JSON.parse(s.slice(1)).symbol ?? s; } catch (e) { return s; }
          }
          return s;
        };
        return list.map((a) => ({
          id: a.alert_id,
          name: a.name || null,
          symbol: parseSymbol(a.symbol),
          resolution: a.resolution ?? null,
          condition: a.condition ?? null,
          message: typeof a.message === "string" ? a.message.slice(0, 300) : null,
          active: !!a.active,
          type: a.type ?? null,
          createTime: a.create_time ?? null,
          lastFireTime: a.last_fire_time ?? null,
          expiration: a.expiration ?? null,
          lastError: a.last_error ?? null,
        }));
      })()
    `);
  }

  /** Create one bounded price alert and verify it through list_alerts. */
  createPriceAlert(options: CreatePriceAlertOptions): Promise<{
    requestId: number | string | null;
    alertId: number | string;
    name: string;
    symbol: string;
    resolution: string;
    operator: string;
    level: number;
    expiration: string;
    verified: true;
  }> {
    if (!/^[\w!.:&-]{1,48}$/.test(options.symbol)) throw new Error("symbol has an invalid format");
    if (!/^[A-Za-z0-9]{1,8}$/.test(options.resolution)) throw new Error("resolution has an invalid format");
    if (options.operator !== "cross_up" && options.operator !== "cross_down") throw new Error("operator is unsupported");
    if (!Number.isFinite(options.level) || options.level <= 0) throw new Error("level must be a positive finite number");
    const expirationMs = Date.parse(options.expiration);
    if (!Number.isFinite(expirationMs) || expirationMs <= Date.now()) throw new Error("expiration must be a future ISO timestamp");
    if (!/^BUSHIDO-MCP:[0-9a-f]{16}:(?:confirmation|invalidation|target_1)$/.test(options.name)) {
      throw new Error("name must be a Bushido MCP ownership label");
    }
    if (options.message.length < 1 || options.message.length > 300) throw new Error("message must contain 1 to 300 characters");

    const serialized = JSON.stringify({
      symbol: options.symbol,
      resolution: options.resolution,
      operator: options.operator,
      level: options.level,
      expiration: new Date(expirationMs).toISOString(),
      name: options.name,
      message: options.message,
      mobilePush: options.mobilePush,
      popup: options.popup,
      playSound: options.playSound,
    });
    return this.cdp.evaluate(`
      (async () => {
        const requested = ${serialized};
        const user = globalThis.user;
        if (!user || typeof user.username !== "string" || user.username.length === 0) {
          throw new Error("TradingView alert creation requires a logged-in user");
        }
        if ((typeof globalThis.BUILD_TIME !== "string" && typeof globalThis.BUILD_TIME !== "number")
            || String(globalThis.BUILD_TIME).length === 0) {
          throw new Error("TradingView BUILD_TIME is unavailable");
        }
        const endpoint = new URL("https://pricealerts.tradingview.com/create_alert");
        endpoint.searchParams.set("log_username", user.username);
        endpoint.searchParams.set("build_time", String(globalThis.BUILD_TIME));
        const condition = {
          type: requested.operator,
          frequency: "on_first_fire",
          series: [{ type: "barset" }, { type: "value", value: requested.level }],
          resolution: requested.resolution,
          cross_interval: true,
        };
        const payload = {
          conditions: [condition],
          symbol: requested.symbol,
          resolution: requested.resolution,
          message: requested.message,
          sound_file: requested.playSound ? "alert/calling" : "",
          sound_duration: requested.playSound ? 5 : 0,
          popup: requested.popup,
          auto_deactivate: false,
          email: false,
          sms_over_email: false,
          mobile_push: requested.mobilePush,
          web_hook: null,
          name: requested.name,
          expiration: requested.expiration,
        };
        const response = await fetch(endpoint.toString(), {
          method: "POST",
          credentials: "include",
          body: JSON.stringify({ payload }),
        });
        if (!response.ok) throw new Error("alert creation API returned HTTP " + response.status);
        const created = await response.json().catch(() => null);
        if (!created || typeof created !== "object" || !("id" in created) || !("s" in created)) {
          throw new Error("alert creation API returned an invalid response");
        }
        if (created.err) {
          const code = created.err && typeof created.err.code === "string" ? created.err.code : "unknown";
          throw new Error("alert creation API rejected the request: " + code);
        }
        if (created.s !== "ok") throw new Error("alert creation API returned a non-ok status");
        const parseSymbol = (value) => {
          if (typeof value !== "string") return "";
          if (value.startsWith("={")) {
            try { return JSON.parse(value.slice(1)).symbol ?? value; } catch (_) { return value; }
          }
          return value;
        };
        const deadline = Date.now() + 5000;
        let lastInvalid = false;
        do {
          const listResponse = await fetch("https://pricealerts.tradingview.com/list_alerts", {
            credentials: "include",
          });
          if (!listResponse.ok) throw new Error("alert readback API returned HTTP " + listResponse.status);
          // The create request already succeeded, so an unreadable or non-ok
          // list is no evidence that the alert is missing. Poll again and
          // never surface the body, which may describe unrelated alerts.
          const listed = await listResponse.json().catch(() => null);
          lastInvalid = !Array.isArray(listed?.r);
          const match = (lastInvalid ? [] : listed.r).find((alert) => {
            const c = alert && typeof alert.condition === "object" ? alert.condition : null;
            const value = Array.isArray(c && c.series)
              ? c.series.find((series) => series && series.type === "value")
              : null;
            return alert.name === requested.name
              && alert.active === true
              && parseSymbol(alert.symbol).toUpperCase() === requested.symbol.toUpperCase()
              && String(alert.resolution) === requested.resolution
              && c && c.type === requested.operator
              && value && value.value === requested.level
              && Math.abs(Date.parse(alert.expiration) - Date.parse(requested.expiration)) <= 1000;
          });
          if (match) {
            return {
              requestId: created.id ?? null,
              alertId: match.alert_id,
              name: match.name,
              symbol: parseSymbol(match.symbol),
              resolution: String(match.resolution),
              operator: match.condition.type,
              level: requested.level,
              expiration: match.expiration,
              verified: true,
            };
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        } while (Date.now() < deadline);
        throw new Error("alert creation succeeded but readback verification timed out" +
          (lastInvalid ? "; the last readback response was invalid" : ""));
      })()
    `);
  }

  /**
   * Viewport rectangle of one chart in the layout (CSS pixels), for clipped
   * screenshots. Chart containers appear in the DOM in chart-index order.
   */
  getChartRect(chartIndex: number): Promise<{
    x: number;
    y: number;
    width: number;
    height: number;
    devicePixelRatio: number;
  }> {
    if (!Number.isInteger(chartIndex) || chartIndex < 0) {
      throw new Error(`chartIndex must be a non-negative integer, got ${chartIndex}`);
    }
    return this.cdp.evaluate(`
      (() => {
        const els = document.querySelectorAll(".chart-container");
        if (${chartIndex} >= els.length) {
          throw new Error("chart index ${chartIndex} out of range — layout has " + els.length + " chart(s)");
        }
        const r = els[${chartIndex}].getBoundingClientRect();
        if (r.width < 10 || r.height < 10) throw new Error("chart container has no visible area");
        return {
          x: Math.round(r.x),
          y: Math.round(r.y),
          width: Math.round(r.width),
          height: Math.round(r.height),
          devicePixelRatio: window.devicePixelRatio || 1,
        };
      })()
    `);
  }

  /**
   * Select one chart of the layout, as a click on its pane would. TradingView selects a pane by
   * itself when that pane's timeframe is switched, so a temporary switch uses this to put the
   * earlier selection back. The new selection is read back before it is reported.
   */
  setActiveChart(chartIndex: number): Promise<{ active_index: number; changed: boolean }> {
    if (!Number.isInteger(chartIndex) || chartIndex < 0) {
      throw new Error(`chartIndex must be a non-negative integer, got ${chartIndex}`);
    }
    return this.cdp.evaluate(`
      (async () => {
        const api = window.TradingViewApi;
        if (!api) throw new Error("TradingViewApi not found on page");
        const index = ${chartIndex};
        if (typeof api.setActiveChart !== "function" || typeof api.activeChartIndex !== "function") {
          throw new Error("this TradingView build cannot select a chart");
        }
        if (typeof api.chartsCount === "function" && index >= api.chartsCount()) {
          throw new Error("chart index " + index + " is not in the layout");
        }
        if (api.activeChartIndex() === index) return { active_index: index, changed: false };
        api.setActiveChart(index);
        const deadline = Date.now() + 2000;
        while (api.activeChartIndex() !== index && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (api.activeChartIndex() !== index) throw new Error("the chart selection did not change to chart " + index);
        return { active_index: index, changed: true };
      })()
    `);
  }

  /**
   * Ids and names of every shape on one chart, including shapes that indicators draw.
   *
   * Check recorded ids against the live chart before attempting a removal.
   */
  listChartShapes(chartIndex?: number): Promise<Array<{ id: string; name: string }>> {
    assertChartIndex(chartIndex);
    const target = chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate(`
      (() => {
        const api = window.TradingViewApi;
        if (!api) throw new Error("TradingViewApi not found on page");
        const chart = ${target};
        return chart.getAllShapes().map((shape) => ({ id: shape.id, name: shape.name }));
      })()
    `);
  }

  /**
   * Accept only a new id returned by one successful request and verified by model readback.
   * A same-looking concurrent drawing cannot establish ownership. Reassigned or missing ids
   * are left unowned. Retry an unsupported override without overrides.
   * A point's time is not compared: the chart keeps it in its own form (the trading day at 00:00
   * UTC on daily and weekly charts) and can move it to another bar.
   *
   * A spec with `bar_anchored` names bars by their open time. Each point is placed on the loaded
   * bar at or before its time. On a daily, weekly or monthly chart the bar's time is first turned
   * into the chart's own form with the chart's conversion, which must lead back to the same bar.
   * After the write the shape's bar index is read back and reported as `bar_anchor`. A request
   * that cannot be placed stops the call before anything is drawn.
   */
  createChartShapes(
    specs: Array<{
      shape: string;
      points: Array<{ time?: number; price?: number }>;
      text?: string;
      overrides?: Record<string, unknown>;
      bar_anchored?: boolean;
    }>,
    chartIndex?: number,
  ): Promise<{
    requested: number;
    expected: number;
    before_count: number;
    after_count: number;
    added: Array<{
      id: string;
      name: string;
      spec_index: number;
      bar_anchor?: "verified" | "mismatch" | "unverified";
    }>;
    unmatched_new: number;
    overrides_dropped: number;
    errors: string[];
  }> {
    assertChartIndex(chartIndex);
    if (!Array.isArray(specs) || specs.length === 0) throw new Error("createChartShapes needs at least one shape");
    if (specs.length > 20) throw new Error("createChartShapes accepts at most 20 shapes per call");
    const target = chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    // Shape creation lands on the chart model's next tick, so the diff must wait for the model
    // to settle; reading getAllShapes() in the same tick reports zero additions and made a
    // successful write look like a failed partial write.
    return this.cdp.evaluate(`
      (async () => {
        const api = window.TradingViewApi;
        if (!api) throw new Error("TradingViewApi not found on page");
        const chart = ${target};
        const specs = ${JSON.stringify(specs)};
        const before = new Set(chart.getAllShapes().map((shape) => shape.id));
        const errors = [];
        let overridesDropped = 0;
        const issued = new Map();
        // Bar-anchored requests: the points as the chart wants them, and the bar index of each.
        const placed = new Map();
        if (specs.some((spec) => spec.bar_anchored === true)) {
          const resolution = String(chart.resolution());
          const calendarBars = /^\\d*[DWM]$/.test(resolution);
          const items = chart.chartModel().mainSeries().bars()._items || [];
          const stamp = (time) => Number.isFinite(time) ? new Date(time * 1000).toISOString() : String(time);
          const barAtOrBefore = (time) => {
            let low = 0;
            let high = items.length - 1;
            let found = null;
            while (low <= high) {
              const middle = (low + high) >> 1;
              if (items[middle].value[0] <= time) {
                found = items[middle];
                low = middle + 1;
              } else {
                high = middle - 1;
              }
            }
            return found;
          };
          const chartTime = (barTime) => {
            if (!calendarBars) return barTime;
            if (typeof chart._convertTimeToPublic !== "function" || typeof chart._convertTimeFromPublic !== "function") {
              throw new Error("this TradingView build has no bar time conversion for a " + resolution + " chart");
            }
            const converted = chart._convertTimeToPublic(barTime);
            if (!Number.isFinite(converted) || chart._convertTimeFromPublic(converted) !== barTime) {
              throw new Error("the chart's time conversion does not lead back to the bar at " + stamp(barTime));
            }
            return converted;
          };
          const failures = new Map();
          for (const [specIndex, spec] of specs.entries()) {
            if (spec.bar_anchored !== true) continue;
            try {
              const points = [];
              const indexes = [];
              for (const point of spec.points) {
                const bar = barAtOrBefore(point.time);
                if (!bar) throw new Error("no loaded bar at or before " + stamp(point.time));
                points.push({ ...point, time: chartTime(bar.value[0]) });
                indexes.push(bar.index);
              }
              placed.set(specIndex, { points, indexes });
            } catch (error) {
              const message = String((error && error.message) || error);
              failures.set(message, [...(failures.get(message) || []), specIndex + 1]);
            }
          }
          if (failures.size > 0) {
            // Nothing is drawn: a bar-anchored request without its bar would be a wrong drawing.
            for (const [message, requests] of failures) errors.push(message + " (request " + requests.join(", ") + ")");
            return {
              requested: specs.length,
              expected: 0,
              before_count: before.size,
              after_count: before.size,
              added: [],
              unmatched_new: 0,
              overrides_dropped: 0,
              errors,
            };
          }
        }
        const barAnchor = (id, specIndex) => {
          const indexes = placed.get(specIndex).indexes;
          const details = typeof chart.getShapeById === "function" ? chart.getShapeById(id) : null;
          let raw = null;
          try {
            raw = details && typeof details.getRawPoints === "function" ? details.getRawPoints() : null;
          } catch (error) {
            raw = null;
          }
          if (!Array.isArray(raw) || raw.length !== indexes.length ||
              !indexes.every((index) => Number.isInteger(index)) ||
              !raw.every((point) => point && Number.isInteger(point.index))) return "unverified";
          return raw.every((point, position) => point.index === indexes[position]) ? "verified" : "mismatch";
        };
        for (const [specIndex, spec] of specs.entries()) {
          let id;
          const options = { shape: spec.shape, text: spec.text };
          const points = placed.has(specIndex) ? placed.get(specIndex).points : spec.points;
          try {
            id = await chart.createMultipointShape(points, spec.overrides ? { ...options, overrides: spec.overrides } : options);
          } catch (error) {
            if (!spec.overrides) {
              errors.push(String((error && error.message) || error));
              continue;
            }
            overridesDropped++;
            try {
              id = await chart.createMultipointShape(points, options);
            } catch (retryError) {
              errors.push(String((retryError && retryError.message) || retryError));
            }
          }
          if (typeof id === "string" && id.length && !before.has(id)) {
            issued.set(id, issued.has(id) ? null : specIndex);
          }
        }
        const expected = specs.length - errors.length;
        const matchingShapes = (shapes) => {
          const candidates = shapes.filter((shape) => !before.has(shape.id));
          const matched = [];
          for (const [id, specIndex] of issued) {
            if (specIndex === null) continue;
            const spec = specs[specIndex];
            const fits = (shape) => {
              if (shape.name !== spec.shape) return false;
              const details = typeof chart.getShapeById === "function" ? chart.getShapeById(shape.id) : shape;
              if (!details) return false;
              const points = typeof details.getPoints === "function" ? details.getPoints() : details.points;
              if (!Array.isArray(points) || points.length !== spec.points.length ||
                  !points.every((point, pointIndex) =>
                    point.price === spec.points[pointIndex].price)) return false;
              let text = details.text;
              if (text === undefined && typeof details.getProperties === "function") {
                const properties = details.getProperties();
                const textProperty = typeof properties?.childs === "function" ? properties.childs().text : properties?.text;
                if (typeof textProperty === "string") text = textProperty;
                else if (typeof textProperty?.state === "function") text = textProperty.state();
                else if (typeof textProperty?.value === "function") text = textProperty.value();
              }
              return text === spec.text;
            };
            const rows = candidates.filter((shape) => shape.id === id);
            if (rows.length === 1 && fits(rows[0])) {
              matched.push({ id, name: rows[0].name, spec_index: specIndex });
            }
          }
          return { matched, unmatched: candidates.length - matched.length };
        };
        const deadline = Date.now() + 4000;
        let after = chart.getAllShapes();
        let outcome = matchingShapes(after);
        while (outcome.matched.length < expected && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          after = chart.getAllShapes();
          outcome = matchingShapes(after);
        }
        return {
          requested: specs.length,
          expected,
          before_count: before.size,
          after_count: after.length,
          added: outcome.matched.map((shape) =>
            placed.has(shape.spec_index) ? { ...shape, bar_anchor: barAnchor(shape.id, shape.spec_index) } : shape),
          unmatched_new: outcome.unmatched,
          overrides_dropped: overridesDropped,
          errors,
        };
      })()
    `);
  }

  /** Remove only the given ids and verify by re-reading the chart; ids that never existed are reported, not invented. */
  removeChartShapes(
    ids: string[],
    chartIndex?: number,
  ): Promise<{ requested: number; removed: string[]; missing: string[]; failed: Array<{ id: string; error: string }> }> {
    assertChartIndex(chartIndex);
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("removeChartShapes needs at least one id");
    const target = chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate(`
      (async () => {
        const api = window.TradingViewApi;
        if (!api) throw new Error("TradingViewApi not found on page");
        const chart = ${target};
        const ids = ${JSON.stringify(ids)};
        const present = new Set(chart.getAllShapes().map((shape) => shape.id));
        const missing = ids.filter((id) => !present.has(id));
        const failed = [];
        for (const id of ids) {
          if (!present.has(id)) continue;
          try {
            chart.removeEntity(id);
          } catch (error) {
            failed.push({ id, error: String((error && error.message) || error) });
          }
        }
        const toRemove = ids.filter((id) => present.has(id));
        const deadline = Date.now() + 4000;
        let after = new Set(chart.getAllShapes().map((shape) => shape.id));
        while (toRemove.some((id) => after.has(id)) && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          after = new Set(chart.getAllShapes().map((shape) => shape.id));
        }
        return {
          requested: ids.length,
          removed: ids.filter((id) => present.has(id) && !after.has(id)),
          missing,
          failed,
        };
      })()
    `);
  }

  /**
   * The user's own saved Pine scripts (indicators/strategies), via the same
   * pine-facade REST API the built-in Pine Editor uses, with the app's
   * session. Each script is cross-referenced against the charts so the AI can
   * tell which on-chart indicator a script belongs to. Read-only.
   */
  listPineScripts(): Promise<PineScript[]> {
    return this.cdp.evaluate<PineScript[]>(`
      (async () => {
        const res = await fetch("https://pine-facade.tradingview.com/pine-facade/list/?filter=saved", {
          credentials: "include",
        });
        if (!res.ok) {
          throw new Error("pine-facade API returned HTTP " + res.status + " — is the app logged in?");
        }
        const list = await res.json().catch(() => null);
        if (!Array.isArray(list)) throw new Error("unexpected pine-facade response shape");
        // Same gate as getPineSource: anything the source tool would refuse
        // must not be listed in the first place.
        const PINE_ID = new RegExp(${JSON.stringify(PINE_ID_PATTERN.source)});

        // pineId -> chart studies rendered from that script
        const usedBy = {};
        const api = window.TradingViewApi;
        try {
          const count = api.chartsCount();
          for (let i = 0; i < count; i++) {
            const c = api.chart(i);
            let studies = [];
            try { studies = c.getAllStudies(); } catch (e) {}
            for (const st of studies) {
              try {
                const vals = c.getStudyById(st.id).getInputValues();
                const pid = (vals.find((v) => v.id === "pineId") || {}).value;
                const version = (vals.find((v) => v.id === "pineVersion") || {}).value;
                if (typeof pid === "string") {
                  (usedBy[pid] = usedBy[pid] || []).push({
                    chartIndex: i,
                    studyId: st.id,
                    name: st.name,
                    version: typeof version === "string" ? version : null,
                  });
                }
              } catch (e) {}
            }
          }
        } catch (e) {}

        return list
          .filter((s) => s && typeof s.scriptIdPart === "string" && PINE_ID.test(s.scriptIdPart))
          .map((s) => ({
            pineId: s.scriptIdPart,
            name: String(s.scriptName ?? ""),
            kind: (s.extra && s.extra.kind) ?? null,
            version: s.version ?? null,
            usedBy: usedBy[s.scriptIdPart] || [],
          }));
      })()
    `);
  }

  /**
   * Full Pine source of one of the user's own saved scripts. Only "USER;..."
   * ids are accepted — published/protected third-party scripts are refused,
   * so the existing source-leak protections stay intact. Older versions can
   * be fetched by number, which is also the revert path after a bad save.
   */
  getPineSource(pineId: string, version: string = "last"): Promise<PineSource> {
    if (typeof pineId !== "string" || !PINE_ID_PATTERN.test(pineId)) {
      throw new Error(
        `pineId must look like "USER;<id>" (own saved scripts only, from list_pine_scripts) — got ${JSON.stringify(pineId)}`,
      );
    }
    if (typeof version !== "string" || !PINE_VERSION_PATTERN.test(version)) {
      throw new Error(`version must be "last" or a version number like "3" — got ${JSON.stringify(version)}`);
    }
    return this.cdp.evaluate<PineSource>(`
      (async () => {
        const pineId = ${JSON.stringify(pineId)};
        const version = ${JSON.stringify(version)};
        const res = await fetch(
          "https://pine-facade.tradingview.com/pine-facade/get/" + encodeURIComponent(pineId) + "/" + version,
          { credentials: "include", redirect: "error", cache: "no-store" },
        );
        if (res.status === 403 || res.status === 404) {
          throw new Error("pine-facade returned HTTP " + res.status + " for " + pineId + " — not one of your saved scripts?");
        }
        if (!res.ok) {
          throw new Error("pine-facade API returned HTTP " + res.status + " — is the app logged in?");
        }
        if (res.status !== 200 || res.headers.has("content-range")) {
          throw new Error("Pine source response is not a complete HTTP 200 response");
        }
        const body = await res.arrayBuffer();
        let detail;
        try {
          detail = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
        } catch {
          throw new Error("Pine source response is not complete UTF-8 JSON");
        }
        if (!detail || typeof detail.source !== "string") {
          throw new Error("unexpected pine-facade response: no source field");
        }
        const namedScript = Object.hasOwn(detail, "scriptIdPart");
        if (namedScript && detail.scriptIdPart !== pineId) {
          throw new Error("Pine source response names a different script");
        }
        if (version !== "last" && detail.version !== version) {
          throw new Error("Pine source response version does not match the requested version");
        }
        const utf8 = new TextEncoder().encode(detail.source);
        if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(utf8) !== detail.source) {
          throw new Error("Pine source is not representable as UTF-8");
        }
        return {
          pineId,
          name: String(detail.scriptName ?? ""),
          kind: (detail.extra && detail.extra.kind) ?? null,
          version: detail.version ?? null,
          updated: typeof detail.updated === "string" || Number.isFinite(detail.updated) ? detail.updated : null,
          scriptIdEvidence: namedScript ? "response_field" : "request_url_only",
          sourceLength: detail.source.length,
          source: detail.source,
        };
      })()
    `);
  }

  /**
   * Hash a single, explicitly numbered Pine version. The incoming cap covers
   * the decoded UTF-8 response including its JSON envelope. The page returns
   * only the hashes and byte counts, so source text never crosses the CDP link.
   */
  getFixedPineSourceHashes(pineId: string, version: string): Promise<FixedPineSourceHashes> {
    if (!PINE_ID_PATTERN.test(pineId) || version === "last" || !PINE_VERSION_PATTERN.test(version)) {
      throw new Error("fixed Pine source verification requires an own Pine id and a version number");
    }
    return this.cdp.evaluate<FixedPineSourceHashes>(`
      (async () => {
        const pineId = ${JSON.stringify(pineId)};
        const version = ${JSON.stringify(version)};
        const limit = ${MAX_FIXED_PINE_RESPONSE_BYTES};
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 5000);
        try {
          const response = await fetch(
            "https://pine-facade.tradingview.com/pine-facade/get/" + encodeURIComponent(pineId) + "/" + version,
            { credentials: "include", redirect: "error", cache: "no-store", signal: abort.signal },
          );
          if (response.status !== 200 || response.headers.has("content-range") || !response.body) {
            throw new Error("fixed Pine response is not a complete HTTP 200 response");
          }
          const declaredLength = response.headers.get("content-length");
          if (declaredLength !== null && (!/^\\d+$/.test(declaredLength) || Number(declaredLength) > limit)) {
            throw new Error("fixed Pine response exceeds the byte limit");
          }
          // Each BYOB view is no larger than the remaining budget. At the
          // boundary, an unresolved EOF fails on abort rather than reading a
          // further byte. A renderer without byte-reader support fails closed.
          const reader = response.body.getReader({ mode: "byob" });
          const bytes = new Uint8Array(limit);
          let length = 0;
          while (length < limit) {
            const { value, done } = await reader.read(new Uint8Array(Math.min(8192, limit - length)));
            if (value) {
              if (value.byteLength > limit - length) throw new Error("fixed Pine response exceeds the byte limit");
              bytes.set(value, length);
              length += value.byteLength;
            }
            if (done) break;
          }
          if (length === limit) {
            if (abort.signal.aborted) throw new Error("fixed Pine response EOF unconfirmed at the byte limit");
            await new Promise((resolve, reject) => {
              abort.signal.addEventListener("abort", () => {
                reject(new Error("fixed Pine response EOF unconfirmed at the byte limit"));
              }, { once: true });
              reader.closed.then(resolve, reject);
            });
          }
          const encoding = response.headers.get("content-encoding");
          if (abort.signal.aborted || (declaredLength !== null && (encoding === null || encoding === "identity") &&
              length !== Number(declaredLength))) {
            throw new Error("fixed Pine response is incomplete or its length does not match");
          }
          let detail;
          try {
            detail = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
          } catch {
            throw new Error("fixed Pine response is not complete UTF-8 JSON");
          }
          // Each mismatch has its own fixed reason. The get endpoint is not known
          // to echo scriptIdPart (the existing readbacks never read it), so an
          // absent id rests on the requested URL; a different id is refused.
          if (detail === null || typeof detail !== "object" || Array.isArray(detail)) {
            throw new Error("fixed Pine response is not a JSON object");
          }
          const namedScript = Object.hasOwn(detail, "scriptIdPart");
          if (namedScript && detail.scriptIdPart !== pineId) {
            throw new Error("fixed Pine response names a different script");
          }
          if (detail.version !== version) {
            const seen = detail.version;
            const shown = typeof seen === "string" && /^(last|[0-9]{1,6}(\\.[0-9]{1,3})?)$/.test(seen) ? JSON.stringify(seen)
              : typeof seen === "number" && Number.isFinite(seen) ? "number " + seen : typeof seen;
            throw new Error("fixed Pine response version does not match: " + shown);
          }
          if (typeof detail.source !== "string") {
            throw new Error("fixed Pine response has no string source");
          }
          const encoder = new TextEncoder();
          const raw = encoder.encode(detail.source);
          if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(raw) !== detail.source) {
            throw new Error("fixed Pine source is not representable as UTF-8");
          }
          const sha256 = async (body) => "sha256:" + Array.from(
            new Uint8Array(await crypto.subtle.digest("SHA-256", body)),
            (byte) => byte.toString(16).padStart(2, "0"),
          ).join("");
          return {
            pineId, version, responseBytes: length, sourceBytes: raw.byteLength,
            rawSourceSha256: await sha256(raw),
            sourceSha256: await sha256(encoder.encode(detail.source.replace(/\\r\\n/g, "\\n"))),
            sourceHashSchema: "pine_source_lf_v1",
            scriptIdEvidence: namedScript ? "response_field" : "request_url_only",
          };
        } finally {
          clearTimeout(timer);
          abort.abort();
        }
      })()
    `);
  }

  /**
   * Save Pine source — the only write tool for the user's script library,
   * guarded by a confirm flow. Without confirm=true nothing is written and a
   * dry-run preview is returned. Writes are strictly non-destructive: a new
   * script (saveNew, never with overwrite) or a new version of an existing
   * script (saveNext; every older version stays retrievable via
   * getPineSource(pineId, version)). Note that pine-facade persists the
   * version even when compilation fails — the result reports compile errors
   * and how to revert.
   */
  async savePineScript(options: {
    source: string;
    pineId?: string;
    name?: string;
    confirm?: boolean;
  }): Promise<PineSaveDryRun | PineSaveResult> {
    const { source, pineId, name, confirm = false } = options;
    if (typeof source !== "string" || source.trim() === "") {
      throw new Error("source must be a non-empty string of Pine code");
    }
    if (source.length > MAX_PINE_SOURCE) {
      throw new Error(`source is too large (${source.length} chars, max ${MAX_PINE_SOURCE})`);
    }
    if (pineId !== undefined && !PINE_ID_PATTERN.test(pineId)) {
      throw new Error(
        `pineId must look like "USER;<id>" (own saved scripts only, from list_pine_scripts) — got ${JSON.stringify(pineId)}`,
      );
    }
    if (pineId === undefined && (typeof name !== "string" || name.trim() === "")) {
      throw new Error("name is required when creating a new script (no pineId given)");
    }
    if (name !== undefined && (typeof name !== "string" || name.trim() === "" || name.length > 100)) {
      throw new Error("name must be a non-empty string of at most 100 characters");
    }
    const action = pineId === undefined ? "create_new" : "new_version";

    if (confirm !== true) {
      const note =
        "DRY RUN — nothing was saved. Review the change with the user, then call again with confirm: true.";
      if (pineId === undefined) {
        return {
          dryRun: true,
          action,
          pineId: null,
          name: name ?? null,
          currentVersion: null,
          currentSourceLength: null,
          newSourceLength: source.length,
          note,
        };
      }
      // also validates that the target script exists and is the user's own
      const current = await this.getPineSource(pineId);
      return {
        dryRun: true,
        action,
        pineId,
        name: name ?? current.name,
        currentVersion: current.version,
        currentSourceLength: current.sourceLength,
        newSourceLength: source.length,
        note,
      };
    }

    return this.cdp.evaluate<PineSaveResult>(`
      (async () => {
        const lib = window.TradingViewApi.pineLibApi();
        const source = ${JSON.stringify(source)};
        const pineId = ${pineId === undefined ? "null" : JSON.stringify(pineId)};
        const name = ${name === undefined ? "null" : JSON.stringify(name)};
        if (!pineId) {
          // a duplicate name makes the server reject with a useless generic
          // error (and we never overwrite) — detect it and say what to do
          try {
            const lr = await fetch("https://pine-facade.tradingview.com/pine-facade/list/?filter=saved", { credentials: "include" });
            if (lr.ok) {
              const scripts = await lr.json();
              const dup = Array.isArray(scripts) ? scripts.find((s) => s && s.scriptName === name) : null;
              if (dup) {
                throw new Error('a script named "' + name + '" already exists (' + dup.scriptIdPart +
                  ") — pass pine_id to save a new version of it, or choose a different name");
              }
            }
          } catch (e) {
            if (e instanceof Error && /already exists/.test(e.message)) throw e;
          }
        }
        let res;
        try {
          if (pineId) {
            const args = { scriptIdPart: pineId, scriptSource: source, isLegacyScript: false };
            if (name) args.scriptName = name;
            res = await lib.saveNext(args);
          } else {
            // never allowOverwrite — new scripts only
            res = await lib.saveNew({ scriptSource: source, scriptName: name });
          }
        } catch (e) {
          // pine-facade rejects with plain strings, not Errors
          throw new Error("pine-facade save failed: " + (typeof e === "string" ? e : (e && e.message) || String(e)));
        }
        const mi = res.metaInfo || {};
        const newPineId = mi.scriptIdPart || pineId || null;
        let version = null;
        let verified = false;
        let savedName = mi.description || name || null;
        if (typeof newPineId === "string" && new RegExp(${JSON.stringify(PINE_ID_PATTERN.source)}).test(newPineId) &&
            (!pineId || newPineId === pineId)) {
          try {
            const g = await fetch(
              "https://pine-facade.tradingview.com/pine-facade/get/" + encodeURIComponent(newPineId) + "/last",
              { credentials: "include" },
            );
            if (g.ok) {
              const d = await g.json();
              const fixedVersion = typeof d.version === "string" && d.version !== "last" &&
                new RegExp(${JSON.stringify(PINE_VERSION_PATTERN.source)}).test(d.version);
              version = fixedVersion ? d.version : null;
              // pine-facade normalizes line endings to CRLF on save
              const norm = (s) => String(s).replace(/\\r\\n/g, "\\n");
              verified = fixedVersion && typeof d.source === "string" && norm(d.source) === norm(source);
              if (!savedName && d.scriptName) savedName = d.scriptName;
            }
          } catch (e) {}
        }
        const fmt = (e) => ({
          line: e && e.start && Number.isFinite(e.start.line) ? e.start.line : null,
          column: e && e.start && Number.isFinite(e.start.column) ? e.start.column : null,
          message: String((e && e.message) || "").slice(0, 300),
        });
        const errors = ((res.compileErrors && res.compileErrors.errors) || []).map(fmt);
        const warnings = ((res.compileErrors && res.compileErrors.warnings) || []).map(fmt);
        const compileOk = res.success === true && errors.length === 0;
        const out = {
          dryRun: false,
          action: ${JSON.stringify(action)},
          saved: verified,
          pineId: newPineId,
          name: savedName,
          version,
          compileOk,
          compileErrors: errors,
          compileWarnings: warnings,
          verified,
        };
        if (!compileOk && verified && pineId) {
          out.revertHint = "the broken source was still stored as version " + version +
            " — fetch an older version with get_pine_source(pine_id, version) and save it again to revert";
        }
        return out;
      })()
    `);
  }

  /**
   * Add one of the user's own saved Pine scripts to a chart (the missing
   * "apply" step after saving an improved version). Additive only — this
   * never removes or replaces existing studies; the user can remove the
   * added study from the chart UI.
   */
  addPineToChart(
    pineId: string,
    chartIndex?: number,
    version: string = "last",
  ): Promise<{
    studyId: string;
    name: string | null;
    isStrategy: boolean;
    version: string | null;
    chartIndex: number | null;
  }> {
    if (typeof pineId !== "string" || !PINE_ID_PATTERN.test(pineId)) {
      throw new Error(
        `pineId must look like "USER;<id>" (own saved scripts only, from list_pine_scripts) — got ${JSON.stringify(pineId)}`,
      );
    }
    if (typeof version !== "string" || !PINE_VERSION_PATTERN.test(version)) {
      throw new Error("version must be last or a saved Pine version number");
    }
    assertChartIndex(chartIndex);
    const chartExpr =
      chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate(`
      (async () => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const pineId = ${JSON.stringify(pineId)};
        // findById is a cache and may not know a freshly saved script yet —
        // use it for metadata when available, but let createStudy decide.
        const repo = api.studyMetaIntoRepository();
        let meta = null;
        try {
          meta = await repo.findById({ type: "pine", pineId, version: ${JSON.stringify(version)} });
        } catch (e) {}
        let studyId;
        try {
          studyId = await chart.createStudy({ type: "pine", pineId, version: ${JSON.stringify(version)} });
        } catch (e) {
          throw new Error("could not add " + pineId + " to the chart: " +
            (typeof e === "string" ? e : (e && e.message) || e) + " — check list_pine_scripts");
        }
        return {
          studyId,
          name: meta ? meta.description ?? null : null,
          isStrategy: meta ? meta.isTVScriptStrategy === true : false,
          version: meta && meta.pine ? meta.pine.version ?? null : null,
          chartIndex: ${chartIndex === undefined ? "null" : chartIndex},
        };
      })()
    `);
  }

  /** Bounded metadata-only read; never reads tables or Pine source. */
  getPineStudyStatus(studyId: string, chartIndex: number): Promise<PineStudyStatus> {
    assertStudyId(studyId);
    if (chartIndex === undefined) throw new Error("chartIndex must be explicit");
    assertChartIndex(chartIndex);
    return this.cdp.evaluate<PineStudyStatus>(`
      (() => {
        const chart = window.TradingViewApi.chart(${chartIndex});
        const studyId = ${JSON.stringify(studyId)};
        if (!chart.getAllStudies().some((study) => study.id === studyId)) throw new Error("study not found: " + studyId);
        const study = chart.getStudyById(studyId);
        const inputs = study.getInputValues();
        const pineId = inputs.find((input) => input.id === "pineId")?.value;
        const pineVersion = inputs.find((input) => input.id === "pineVersion")?.value;
        const loading = typeof study.isLoading === "function" ? study.isLoading() : null;
        const bars = chart.chartModel().mainSeries().bars()._items || [];
        return { studyId, pineId: typeof pineId === "string" ? pineId : null,
          pineVersion: typeof pineVersion === "string" ? pineVersion : null,
          loading: typeof loading === "boolean" ? loading : null, chartIndex: ${chartIndex},
          symbol: chart.symbol(), resolution: chart.resolution(), barsCount: bars.length,
          earliestTime: bars.length ? bars[0].value[0] : null,
          latestTime: bars.length ? bars[bars.length - 1].value[0] : null };
      })()
    `);
  }

  /** Remove one on-chart instance only after its hidden Pine id matches. */
  removePineFromChart(
    pineId: string,
    studyId: string,
    chartIndex?: number,
  ): Promise<{
    removed: true;
    pineId: string;
    pineVersion: string | null;
    studyId: string;
    name: string;
    chartIndex: number | null;
  }> {
    if (typeof pineId !== "string" || !PINE_ID_PATTERN.test(pineId)) {
      throw new Error(
        `pineId must look like "USER;<id>" (own saved scripts only, from list_pine_scripts) — got ${JSON.stringify(pineId)}`,
      );
    }
    assertStudyId(studyId);
    assertChartIndex(chartIndex);
    const chartExpr =
      chartIndex === undefined ? "api.activeChart()" : `api.chart(${chartIndex})`;
    return this.cdp.evaluate(`
      (async () => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const pineId = ${JSON.stringify(pineId)};
        const studyId = ${JSON.stringify(studyId)};
        const ref = chart.getAllStudies().find((study) => study.id === studyId);
        if (!ref) throw new Error("study " + studyId + " not found; nothing was removed");
        let values;
        try {
          values = chart.getStudyById(studyId).getInputValues();
        } catch (e) {
          throw new Error("cannot inspect study " + studyId + "; nothing was removed");
        }
        const actualPineId = (values.find((value) => value.id === "pineId") || {}).value;
        const pineVersion = (values.find((value) => value.id === "pineVersion") || {}).value;
        if (actualPineId !== pineId) {
          throw new Error("study " + studyId + " does not belong to " + pineId + "; nothing was removed");
        }
        chart.removeEntity(studyId);
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline && chart.getAllStudies().some((study) => study.id === studyId)) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (chart.getAllStudies().some((study) => study.id === studyId)) {
          throw new Error("study removal did not settle within 5s");
        }
        return {
          removed: true,
          pineId,
          pineVersion: typeof pineVersion === "string" ? pineVersion : null,
          studyId,
          name: ref.name,
          chartIndex: ${chartIndex === undefined ? "null" : chartIndex},
        };
      })()
    `);
  }

  /** Compare a preview and execute on the same captured pane, with scope checks adjacent to each mutation. */
  manageOwnedPineStudy(options: OwnedPineStudyOptions): Promise<OwnedPineStudyResult> {
    const { chartIndex, studyId, pineId, pineVersion, replacementVersion, planSha256 } = options;
    assertChartIndex(chartIndex);
    assertStudyId(studyId);
    if (chartIndex === undefined || !PINE_ID_PATTERN.test(pineId) || pineVersion === "last" ||
        !PINE_VERSION_PATTERN.test(pineVersion) || (replacementVersion !== undefined &&
          (replacementVersion === "last" || replacementVersion === pineVersion || !PINE_VERSION_PATTERN.test(replacementVersion))) ||
        (planSha256 !== undefined && !/^sha256:[a-f0-9]{64}$/.test(planSha256))) {
      throw new Error("owned study management requires an explicit pane and numbered Pine versions");
    }
    return this.cdp.evaluate<OwnedPineStudyResult>(`
      (async () => {
        const request = JSON.parse(${JSON.stringify(JSON.stringify(options))});
        const { chartIndex, studyId, pineId, pineVersion, replacementVersion, kind, planSha256: approved } = request;
        const api = window.TradingViewApi;
        const chart = api.chart(chartIndex);
        const model = chart.chartModel();
        const layoutId = api.layoutId();
        const paneId = chart._chartWidget?.id?.();
        const modelId = model.id?.();
        const hidden = new Set(${JSON.stringify([...HIDDEN_INPUT_IDS])});
        const inputPattern = ${INPUT_ID_PATTERN};
        const studyPattern = ${STUDY_ID_PATTERN};
        const normalize = value => /^[SDWM]$/i.test(value) ? "1" + value.toUpperCase() : value.toUpperCase();
        const scope = () => {
          if (window.TradingViewApi !== api || api.chart(chartIndex) !== chart || chart.chartModel() !== model ||
              api.layoutId() !== layoutId || chart._chartWidget?.id?.() !== paneId || model.id?.() !== modelId ||
              chart.symbol().toUpperCase() !== request.symbol.toUpperCase() ||
              normalize(chart.resolution()) !== normalize(request.resolution)) {
            throw new Error("the selected layout, pane, symbol or timeframe changed");
          }
        };
        if (![layoutId, paneId, modelId].every(id => typeof id === "string" && id.length > 0 && id.length <= 256)) {
          throw new Error("stable layout and pane identifiers are unavailable");
        }
        scope();
        const ids = () => {
          const observed = chart.getAllStudies().map(({id}) => id);
          if (observed.length > 256 || observed.some(id => typeof id !== "string" || !id || id.length > 128) ||
              new Set(observed).size !== observed.length) throw new Error("study list cannot be verified");
          return observed.sort();
        };
        const originals = ids();
        const equals = (left, right) => JSON.stringify(left) === JSON.stringify(right);
        const assertList = expected => {
          if (!equals(ids(), expected)) throw new Error("the study list changed on the selected pane");
        };
        const read = (id, version, pending = false) => {
          if (!ids().includes(id)) {
            if (pending) return null;
            throw new Error("owned study is missing from the selected pane");
          }
          const study = chart.getStudyById(id);
          const source = model.dataSourceForId(id);
          const rows = study?.getInputValues?.();
          if (pending && (!source || !Array.isArray(rows) || rows.length === 0)) return null;
          if (!source || !Array.isArray(rows) || rows.length > 128 + hidden.size) {
            throw new Error("owned study inputs are unavailable or oversized");
          }
          const values = new Map(rows.map(({id, value}) => [id, value]));
          if (values.size !== rows.length) throw new Error("owned study has ambiguous input IDs");
          if (pending && (!values.has("pineId") || !values.has("pineVersion"))) return null;
          if (values.get("pineId") !== pineId || values.get("pineVersion") !== version) {
            throw new Error("on-chart Pine identity or version did not match");
          }
          const meta = source.metaInfo?.();
          if (pending && !meta) return null;
          if (!meta || (meta.isTVScriptStrategy === true) !== (kind === "strategy")) {
            throw new Error("on-chart Pine kind could not be verified");
          }
          const info = study.getInputsInfo();
          if (!Array.isArray(info) || info.length > 256) throw new Error("owned study input metadata is unavailable or oversized");
          const inputs = [];
          for (const [inputId, value] of values) {
            if (hidden.has(inputId)) continue;
            const definitions = info.filter(row => row.id === inputId);
            const definition = definitions[0];
            const name = definition?.name ?? definition?.localizedName;
            const type = definition?.type;
            if (!inputPattern.test(inputId) || definitions.length !== 1 ||
                typeof name !== "string" || !name || name.length > 256 ||
                typeof type !== "string" || !type || type.length > 64 ||
                !(value === null || typeof value === "boolean" || Number.isFinite(value) ||
                  (typeof value === "string" && value.length <= 2048))) {
              throw new Error("owned study contains unsupported or ambiguous input metadata or values");
            }
            inputs.push({ id: inputId, name, type, value });
          }
          inputs.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
          if (new TextEncoder().encode(JSON.stringify(inputs)).byteLength > 32 * 1024) {
            throw new Error("owned study settings exceed the byte limit");
          }
          return { source, study, inputs };
        };
        const old = read(studyId, pineVersion);
        const plan = {
          chartIndex, layoutId, paneId, modelId, symbol: chart.symbol(), resolution: chart.resolution(),
          studyId, pineId, pineVersion, kind, ...(replacementVersion ? { replacementVersion } : {}),
          studyIds: originals, inputs: old.inputs,
        };
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(plan)));
        const planSha256 = "sha256:" + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
        const assertOld = () => {
          const current = read(studyId, pineVersion);
          if (current.source !== old.source || !equals(current.inputs, old.inputs)) {
            throw new Error("the original study or its settings changed");
          }
        };
        scope();
        assertList(originals);
        assertOld();
        if (!approved) return { status: "preview", dryRun: true, plan, planSha256 };
        if (approved !== planSha256) throw new Error("study management preview changed; request a fresh preview");
        const replay = typeof api.replayApi === "function" ? await api.replayApi() : null;
        ${REPLAY_CLOCK_SNIPPET}
        const guarded = () => {
          scope();
          if (unwrapReplay(replay?.isReplayStarted?.()) !== false ||
              unwrapReplay(replay?.isReplayToolbarVisible?.()) !== false) {
            throw new Error("Replay is active or its state is unconfirmed");
          }
        };
        const deadline = performance.now() + 15000;
        const inTime = () => {
          if (performance.now() >= deadline) throw new Error("study management deadline reached");
        };
        const wait = () => new Promise(resolve => setTimeout(resolve, 100));
        let newStudyId = null;
        let newSource = null;
        let addAttempted = false;
        let oldRemovalAttempted = false;
        const readNew = (pending = false) => {
          const current = read(newStudyId, replacementVersion, pending);
          if (current && newSource && current.source !== newSource) throw new Error("replacement study identity changed");
          if (current) newSource = current.source;
          return current;
        };
        const ready = ({ source, study }) => {
          if (source.isFailed?.() === true) throw new Error("replacement study reported a calculation error");
          return study.isLoading?.() === false && source.isFailed?.() === false && source.isCompleted?.() === true;
        };
        const waitForNew = async (withNew, expected = null) => {
          let quietSince = null;
          while (performance.now() < deadline) {
            guarded();
            const present = ids().includes(newStudyId);
            assertList(present ? withNew : originals);
            assertOld();
            const current = readNew(true);
            if (current && ready(current) && (expected === null || equals(current.inputs, expected))) {
              quietSince ??= performance.now();
              if (expected === null || performance.now() - quietSince >= 1000) {
                inTime();
                return current;
              }
            } else quietSince = null;
            await wait();
          }
          throw new Error("replacement version, readiness or input readback could not be verified");
        };
        const removeAndReadBack = async (id, expected) => {
          guarded();
          const limit = performance.now() + 5000;
          if (id === studyId) oldRemovalAttempted = true;
          const result = await chart.removeEntity(id);
          if (result === false) throw new Error("study removal was declined");
          while (performance.now() < limit) {
            guarded();
            if (!ids().includes(id)) {
              assertList(expected);
              if (performance.now() < limit) return;
              break;
            }
            await wait();
          }
          throw new Error("study removal could not be verified within 5s");
        };
        const observed = (id, version, source) => {
          try {
            scope();
            if (!source) return "unconfirmed";
            if (!ids().includes(id)) return "absent";
            const current = read(id, version);
            return current.source === source ? "present" : "unconfirmed";
          } catch { return "unconfirmed"; }
        };
        const errorMessage = error => typeof error?.message === "string" && error.message ? error.message : String(error);
        try {
          guarded();
          assertList(originals);
          assertOld();
          let expected = originals;
          let migration = null;
          if (replacementVersion) {
            inTime();
            addAttempted = true;
            const returnedId = await chart.createStudy({ type: "pine", pineId, version: replacementVersion });
            if (typeof returnedId !== "string" || !studyPattern.test(returnedId) || originals.includes(returnedId)) {
              throw new Error("creation did not acknowledge a new study ID");
            }
            newStudyId = returnedId;
            expected = [...originals, newStudyId].sort();
            const initial = await waitForNew(expected);
            const priorById = new Map(old.inputs.map(input => [input.id, input]));
            const nextById = new Map(initial.inputs.map(input => [input.id, input]));
            for (const prior of old.inputs) {
              const next = nextById.get(prior.id);
              if (!next || next.name !== prior.name || next.type !== prior.type ||
                  (next.value !== null && prior.value !== null && typeof next.value !== typeof prior.value)) {
                throw new Error("replacement input schema does not match: " + prior.id);
              }
            }
            migration = initial.inputs.map(input => priorById.get(input.id) ?? input);
            const changes = migration.filter((input, i) => !Object.is(input.value, initial.inputs[i].value))
              .map(({id, value}) => ({id, value}));
            if (changes.length) {
              guarded();
              assertList(expected);
              assertOld();
              const current = readNew();
              if (!ready(current) || !equals(current.inputs, initial.inputs)) throw new Error("replacement settings changed before migration");
              guarded();
              inTime();
              await current.study.setInputValues(changes);
            }
            await waitForNew(expected, migration);
          }
          guarded();
          assertList(expected);
          assertOld();
          if (newStudyId) {
            const current = readNew();
            if (!ready(current) || !equals(current.inputs, migration)) throw new Error("replacement settings changed before removal");
          }
          inTime();
          await removeAndReadBack(studyId, expected.filter(id => id !== studyId));
          if (newStudyId) {
            const current = readNew();
            if (!ready(current) || !equals(current.inputs, migration)) throw new Error("replacement settings changed after removal");
          }
          return { status: "complete", dryRun: false, plan, planSha256, removedStudyId: studyId, newStudyId };
        } catch (error) {
          let cleanupError = null;
          // Once the old removal was dispatched, preserve the replacement even
          // when the reply is lost. The old instance may already be gone.
          if (newStudyId && !oldRemovalAttempted) {
            try {
              guarded();
              if (!newSource) throw new Error("replacement study identity was never verified");
              // The original must still be the same instance. A user's input
              // edits may have stopped the upgrade, but do not reassign the new ID.
              if (read(studyId, pineVersion).source !== old.source) throw new Error("original study identity could not be verified for cleanup");
              readNew();
              await removeAndReadBack(newStudyId, originals);
            } catch (cleanup) {
              cleanupError = errorMessage(cleanup);
            }
          }
          return { status: "held", dryRun: false, plan, planSha256, newStudyId, error: errorMessage(error), cleanupError,
            oldStudyState: observed(studyId, pineVersion, old.source),
            newStudyState: newStudyId ? observed(newStudyId, replacementVersion, newSource)
              : addAttempted ? "unconfirmed" : "absent" };
        }
      })()
    `);
  }

  /**
   * Read the active Strategy Tester report or, with studyId and chartIndex,
   * the report on a specific strategy source without activating its pane.
   */
  getStrategyReport(options: StrategyReadBinding & { tradesLimit?: number; studyId?: string } = {}): Promise<StrategyReport> {
    const { tradesLimit = 20, chartIndex, expectedStudyId, requireReplayAlignment, studyId } = options;
    if (studyId !== undefined) {
      if (typeof studyId !== "string" || !/^[\w.-]{1,128}$/.test(studyId)) throw new Error("invalid strategy study id");
      if (chartIndex === undefined) throw new Error("study_id requires chart_index");
      if (expectedStudyId !== undefined || requireReplayAlignment) {
        throw new Error("study_id cannot be combined with expected_study_id or require_replay_alignment");
      }
    }
    assertStrategyReadBinding(options);
    if (!Number.isInteger(tradesLimit) || tradesLimit < 1 || tradesLimit > 500) {
      throw new Error(`tradesLimit must be an integer between 1 and 500, got ${tradesLimit}`);
    }
    if (studyId !== undefined) {
      return this.cdp.evaluate<StrategyReport>(`
        (async () => {
          const api = window.TradingViewApi;
          const chartIndex = ${chartIndex};
          const studyId = ${JSON.stringify(studyId)};
          const replay = typeof api.replayApi === "function" ? await api.replayApi() : null;
          ${REPLAY_CLOCK_SNIPPET}
          const assertOutsideReplay = () => {
            if (unwrapReplay(replay?.isReplayStarted?.()) !== false) {
              throw new Error("Replay is active or unconfirmed; use the Replay-aligned report path");
            }
          };
          assertOutsideReplay();
          const chart = api.chart?.(chartIndex);
          if (!chart) throw new Error("requested strategy chart is unavailable");
          const symbol = chart.symbol();
          const resolution = chart.resolution();
          if (typeof symbol !== "string" || !symbol || typeof resolution !== "string" || !resolution) {
            throw new Error("requested strategy chart identity is unavailable");
          }
          ${BACKTESTING_API_SNIPPET}
          ${FORMAT_REPORT_SNIPPET}
          const readSource = () => {
            const studies = chart.getAllStudies?.();
            if (!Array.isArray(studies) || studies.filter((study) => study?.id === studyId).length !== 1) {
              throw new Error("requested strategy study is missing or ambiguous on the pane");
            }
            const sources = chart.chartModel?.()?.dataSources?.();
            const matches = Array.isArray(sources) ? sources.filter((source) => strategyStudyId(source) === studyId) : [];
            if (matches.length !== 1 || typeof matches[0].reportData !== "function") {
              throw new Error("requested strategy report source is missing or ambiguous on the pane");
            }
            if (chart.getStudyById?.(studyId)?.isLoading?.() !== false) {
              throw new Error("requested strategy report is not ready");
            }
            return matches[0];
          };
          const source = readSource();
          const readReport = (raw) => formatReport({
            activeStrategy: { value: () => source },
            activeStrategyReportData: { value: () => raw },
            activeStrategyMetaInfo: { value: () => source.metaInfo?.() },
          }, ${tradesLimit}, studyId);
          const raw = source.reportData();
          const report = readReport(raw);
          if (!report) throw new Error("no strategy report available for the requested study");
          const fingerprint = JSON.stringify(report);
          const unchanged = () => api.chart(chartIndex) === chart && chart.symbol() === symbol &&
            chart.resolution() === resolution && readSource() === source && source.reportData() === raw &&
            JSON.stringify(readReport(raw)) === fingerprint;
          // The page cannot change between synchronous reads. Hold the report through a real quiet window, so a
          // recalculation that a just-finished chart or input change starts can surface before the report is returned.
          const quietUntil = performance.now() + 1000;
          do {
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (!unchanged()) throw new Error("strategy report changed during the direct read");
          } while (performance.now() < quietUntil);
          assertOutsideReplay();
          return { ...report, target: { chartIndex, studyId, symbol, resolution } };
        })()
      `);
    }
    return this.cdp.evaluate<StrategyReport>(`
      (async () => {
        const api = window.TradingViewApi;
        const chart = api.activeChart();
        ${BACKTESTING_API_SNIPPET}
        ${FORMAT_REPORT_SNIPPET}
        const chartIndex = ${JSON.stringify(chartIndex ?? null)};
        const expectedStudyId = ${JSON.stringify(expectedStudyId ?? null)};
        const requireReplayAlignment = ${requireReplayAlignment === true};
        const needReplay = requireReplayAlignment;
        ${REPLAY_REPORT_ALIGNMENT_SNIPPET}
        const bt = await resolveBacktestingApi(api, chart);
        if (!bt) throw new Error("Strategy Tester data model is unavailable in this app session");
        const bound = chartIndex !== null || expectedStudyId !== null;
        const source = bt.activeStrategy.value();
        const raw = bound ? bt.activeStrategyReportData.value() : null;
        if ((chartIndex !== null && api.activeChartIndex() !== chartIndex) ||
            (bound && !chart.getAllStudies().some((study) => study.id === strategyStudyId(source))) ||
            (expectedStudyId !== null && strategyStudyId(source) !== expectedStudyId)) {
          throw new Error("strategy report does not match the requested chart or study");
        }
        const replayAlignment = readReplayAlignment(raw);
        const report = formatReport(bt, ${tradesLimit}, strategyStudyId(source));
        if (bound && (api.activeChart() !== chart ||
            (chartIndex !== null && api.activeChartIndex() !== chartIndex) ||
            bt.activeStrategy.value() !== source ||
            (expectedStudyId !== null && strategyStudyId(source) !== expectedStudyId) ||
            bt.activeStrategyReportData.value() !== raw)) {
          throw new Error("strategy report changed during the bound read");
        }
        if (!report) {
          throw new Error("no strategy report available — the active chart has no strategy (or it is still calculating). Add one or use run_backtest");
        }
        if (replayAlignment && (report.dateRange?.to !== replayAlignment.reportEndTime ||
            JSON.stringify(readReplayAlignment(raw)) !== JSON.stringify(replayAlignment))) {
          throw new Error("Replay alignment changed during the bound report read");
        }
        return replayAlignment ? { ...report, replayAlignment } : report;
      })()
    `);
  }

  /** Read-only diagnostic using the same snapshot checks as a bound ledger. */
  diagnoseReplayStrategyBar(options: { chartIndex: number; expectedStudyId: string }): Promise<ReplayStrategyBarDiagnosis> {
    return this.getStrategyTradeLedger({ ...options, captureReportState: true, diagnoseReplayBar: true });
  }

  /** Paginated trade ledger for the active strategy. The ledger id covers every normalized trade. */
  getStrategyTradeLedger(options: StrategyReadBinding & {
    captureReportState: true;
    diagnoseReplayBar: true;
  }): Promise<ReplayStrategyBarDiagnosis>;
  getStrategyTradeLedger(options: StrategyReadBinding & {
    identityStudyId: string;
    expectedLedgerId: string;
    expectedReportStateSha256: string;
  }): Promise<StrategyPineIdentity>;
  getStrategyTradeLedger(options: StrategyReadBinding & {
    captureReportState: true;
    expectedLedgerId?: string;
  }): Promise<StrategyReportStateCapture>;
  getStrategyTradeLedger(options?: StrategyLedgerOptions): Promise<StrategyTradeLedger>;
  getStrategyTradeLedger(options: StrategyLedgerOptions & {
    identityStudyId?: string;
    expectedReportStateSha256?: string;
    captureReportState?: boolean;
    diagnoseReplayBar?: true;
  } = {}): Promise<StrategyTradeLedger | StrategyPineIdentity | StrategyReportStateCapture | ReplayStrategyBarDiagnosis> {
    const { offset = 0, limit = 200, expectedLedgerId, identityStudyId, expectedReportStateSha256,
      captureReportState, chartIndex, expectedStudyId, requireReplayAlignment, diagnoseReplayBar } = options;
    assertStrategyReadBinding(options);
    if (diagnoseReplayBar && (chartIndex === undefined || expectedStudyId === undefined)) {
      throw new Error("Replay bar diagnosis requires chart_index and expected_study_id");
    }
    if (!Number.isInteger(offset) || offset < 0 || offset > 10_000_000) {
      throw new Error(`offset must be an integer between 0 and 10000000, got ${offset}`);
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw new Error(`limit must be an integer between 1 and 500, got ${limit}`);
    }
    if (expectedLedgerId !== undefined && !/^sha256:[a-f0-9]{64}$/.test(expectedLedgerId)) {
      throw new Error(`expectedLedgerId must be a sha256 ledger id, got ${JSON.stringify(expectedLedgerId)}`);
    }
    if (captureReportState !== undefined &&
        (captureReportState !== true || identityStudyId !== undefined || expectedReportStateSha256 !== undefined)) {
      throw new Error("report state capture takes only an optional expected ledger id");
    }
    if (identityStudyId !== undefined && (!expectedLedgerId || !/^[\w.-]{1,128}$/.test(identityStudyId) ||
        !expectedReportStateSha256 || !/^sha256:[a-f0-9]{64}$/.test(expectedReportStateSha256))) {
      throw new Error("Pine identity requires a captured ledger id, study id and report state hash");
    }
    return this.cdp.evaluate<StrategyTradeLedger | StrategyPineIdentity | StrategyReportStateCapture | ReplayStrategyBarDiagnosis>(`
      (async () => {
        const api = window.TradingViewApi;
        const offset = ${offset};
        const limit = ${limit};
        const expectedLedgerId = ${expectedLedgerId === undefined ? "null" : JSON.stringify(expectedLedgerId)};
        const identityStudyId = ${identityStudyId === undefined ? "null" : JSON.stringify(identityStudyId)};
        const expectedReportStateSha256 = ${expectedReportStateSha256 === undefined ? "null" : JSON.stringify(expectedReportStateSha256)};
        const captureState = ${captureReportState === true ? "true" : "false"};
        const chartIndex = ${JSON.stringify(chartIndex ?? null)};
        const expectedStudyId = ${JSON.stringify(expectedStudyId ?? null)};
        const requireReplayAlignment = ${requireReplayAlignment === true};
        const diagnoseReplayBar = ${diagnoseReplayBar === true};
        const needReplay = requireReplayAlignment || diagnoseReplayBar;
        const chart = api.activeChart();
        if (chartIndex !== null && api.activeChartIndex() !== chartIndex) {
          throw new Error("strategy ledger does not match the requested chart");
        }
        ${REPLAY_REPORT_ALIGNMENT_SNIPPET}
        ${BACKTESTING_API_SNIPPET}
        const bt = await resolveBacktestingApi(api, chart);
        if (!bt) throw new Error("Strategy Tester data model is unavailable in this app session");
        const act = bt.activeStrategy.value();
        if (expectedStudyId !== null && strategyStudyId(act) !== expectedStudyId) {
          throw new Error("strategy ledger does not match the requested study");
        }
        if (act === null || act === undefined) {
          throw new Error("no active strategy — add a strategy to the chart before requesting its trade ledger");
        }
        ${diagnoseReplayBar ? REPLAY_BAR_DIAGNOSIS_SNIPPET : ""}
        const report = bt.activeStrategyReportData.value();
        if (!report || !report.performance) {
          if (diagnoseReplayBar) return diagnosis("held", "strategy_report_unavailable");
          throw new Error("no strategy report available — the active strategy may still be calculating");
        }
        const replayAlignment = readReplayAlignment(report);
        const barEvidence = diagnoseReplayBar ? readBarEvidence() : null;
        if (barEvidence && barEvidence.snapshot === null) return barEvidence.decision;
        const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
        const iso = (ms) => (typeof ms === "number" && isFinite(ms) ? new Date(ms).toISOString() : null);
        const metric = (v) => {
          if (typeof v === "number") return num(v);
          return v && typeof v === "object" ? num(v.value ?? v.v) : null;
        };
        const percent = (v) => v && typeof v === "object" ? num(v.percentValue ?? v.p) : null;
        const performance = report.performance;
        const all = performance.all || {};
        const totalTrades = num(all.totalTrades);
        const side = (s) => (s ? {
          time: num(s.time ?? s.tm),
          timeIso: iso(s.time ?? s.tm),
          price: num(s.price ?? s.p),
          label: typeof (s.id ?? s.c) === "string" ? (s.id ?? s.c) : null,
        } : null);
        const dirOf = (trade) => {
          const entry = trade ? (trade.entry ?? trade.e) : null;
          const type = entry ? String(entry.type ?? entry.tp ?? "") : "";
          return type.startsWith("s") ? "short" : type.startsWith("l") ? "long" : null;
        };
        const normalizeTrade = (trade, reportIndex, markedOpen) => {
          const entry = side(trade.entry ?? trade.e);
          // TradingView appends the live position with a synthetic current-price
          // exit. It is absent from performance.all.totalTrades and has no exit id.
          const exit = markedOpen ? null : side(trade.exit ?? trade.x);
          const runUp = trade.runUp ?? trade.runup ?? trade.maxRunUp ?? trade.rn ?? null;
          const drawDown = trade.drawDown ?? trade.drawdown ?? trade.maxDrawDown ?? trade.dd ?? null;
          const commission = trade.commission ?? trade.cm ?? null;
          const profit = trade.profit ?? trade.tp ?? null;
          const cumulativeProfit = trade.cumulativeProfit ?? trade.cp ?? null;
          return {
            reportIndex,
            number: num(trade.tradeNumber ?? trade.number),
            direction: dirOf(trade),
            status: markedOpen || !exit ? "open" : "closed",
            entry,
            exit,
            durationMilliseconds: entry && exit && entry.time !== null && exit.time !== null
              ? Math.max(0, exit.time - entry.time)
              : null,
            profit: metric(profit),
            profitPercent: percent(profit),
            cumulativeProfit: metric(cumulativeProfit),
            quantity: num(trade.quantity ?? trade.q),
            commission: metric(commission),
            commissionPercent: percent(commission),
            runUp: metric(runUp),
            runUpPercent: percent(runUp),
            drawDown: metric(drawDown),
            drawDownPercent: percent(drawDown),
          };
        };
        const rawTrades = Array.isArray(report.trades) ? report.trades : [];
        const lastRawExit = rawTrades.length > 0
          ? (rawTrades[rawTrades.length - 1].exit ?? rawTrades[rawTrades.length - 1].x)
          : null;
        const lastRawExitLabel = lastRawExit ? (lastRawExit.id ?? lastRawExit.c) : null;
        const markedOpenIndex = totalTrades !== null && rawTrades.length === totalTrades + 1 &&
          lastRawExit !== null && lastRawExitLabel === ""
          ? rawTrades.length - 1
          : -1;
        const allTrades = rawTrades.map((trade, reportIndex) =>
          normalizeTrade(trade, reportIndex, reportIndex === markedOpenIndex));
        const closedTradeCount = allTrades.filter((trade) => trade.status === "closed").length;
        if (offset > allTrades.length) {
          throw new Error("offset " + offset + " exceeds available trade count " + allTrades.length);
        }
        let strategy = null;
        try { strategy = bt.activeStrategyMetaInfo.value()?.description ?? null; } catch (e) {}
        if (!strategy) {
          try {
            if (typeof act.metaInfo === "function") strategy = act.metaInfo().description ?? null;
          } catch (e) {}
        }
        const symbol = typeof chart.symbol === "function" ? chart.symbol() : null;
        const timeframe = typeof chart.resolution === "function" ? chart.resolution() : null;
        const activeId = strategyStudyId(act);
        if (identityStudyId !== null && activeId !== identityStudyId) {
          throw new Error("captured active study id does not match");
        }
        // A capture must name the study by the id a later identity read compares.
        if (captureState && (typeof activeId !== "string" || !/^[\\w.-]{1,128}$/.test(activeId))) {
          throw new Error("active strategy study id is unconfirmed for report state capture");
        }
        const studyCandidates = chart.getAllStudies().filter((study) =>
          activeId !== null ? study.id === activeId : strategy !== null && study.name === strategy);
        const activeStudy = studyCandidates.length === 1 ? studyCandidates[0] : null;
        let pineId = null;
        let pineVersion = null;
        let inputs = [];
        let unsupportedInputValue = false;
        const hidden = new Set(["text", "pineId", "pineVersion", "pineFeatures", "__profile"]);
        if (activeStudy) {
          try {
            const studyApi = chart.getStudyById(activeStudy.id);
            const infoById = {};
            try {
              for (const info of studyApi.getInputsInfo()) infoById[info.id] = info;
            } catch (e) {}
            const values = studyApi.getInputValues();
            pineId = typeof values.find((value) => value.id === "pineId")?.value === "string"
              ? values.find((value) => value.id === "pineId").value
              : null;
            pineVersion = typeof values.find((value) => value.id === "pineVersion")?.value === "string"
              ? values.find((value) => value.id === "pineVersion").value
              : null;
            inputs = values.filter((value) => !hidden.has(value.id)).map((input) => {
              const info = infoById[input.id] || {};
              const primitive = typeof input.value === "string" || typeof input.value === "number" || typeof input.value === "boolean";
              if (!primitive && input.value !== null) unsupportedInputValue = true;
              return {
                id: input.id,
                name: info.localizedName || info.name || input.id,
                value: primitive ? input.value : null,
              };
            });
          } catch (e) {}
        }
        const dateRange = report.settings && report.settings.dateRange && report.settings.dateRange.backtest;
        const normalizedDateRange = dateRange ? { from: iso(dateRange.from), to: iso(dateRange.to) } : null;
        const currency = report.currency ?? null;
        const initialCapital = num(performance.initialCapital);
        const readSummary = () => {
          const stats = report.performance?.all || {};
          return {
            netProfit: num(stats.netProfit),
            netProfitPercent: num(stats.netProfitPercent),
            totalTrades: num(stats.totalTrades),
            winningTrades: num(stats.numberOfWiningTrades),
            losingTrades: num(stats.numberOfLosingTrades),
            percentProfitable: num(stats.percentProfitable),
            profitFactor: num(stats.profitFactor),
            grossProfit: num(stats.grossProfit),
            grossLoss: num(stats.grossLoss),
            commissionPaid: num(stats.commissionPaid),
          };
        };
        const bound = chartIndex !== null || expectedStudyId !== null;
        const summarySnapshot = bound ? readSummary() : null;
        const verifyLedgerContents = (purpose, studyId) => {
          const currentRange = report.settings?.dateRange?.backtest;
          const currentOpenExit = rawTrades[markedOpenIndex]?.exit ?? rawTrades[markedOpenIndex]?.x;
          const openRowUnchanged = markedOpenIndex < 0 || (currentOpenExit?.id ?? currentOpenExit?.c) === "";
          if (num(report.performance?.all?.totalTrades) !== totalTrades ||
              num(report.performance?.initialCapital) !== initialCapital || (report.currency ?? null) !== currency ||
              iso(currentRange?.from) !== (normalizedDateRange?.from ?? null) ||
              iso(currentRange?.to) !== (normalizedDateRange?.to ?? null) ||
              report.trades !== rawTrades || rawTrades.length !== allTrades.length || !openRowUnchanged ||
              rawTrades.some((trade, index) => JSON.stringify(normalizeTrade(trade, index,
                index === markedOpenIndex)) !== JSON.stringify(allTrades[index]))) {
            throw new Error("strategy report contents changed during " + purpose);
          }
          const currentValues = chart.getStudyById(studyId).getInputValues();
          if ((currentValues.find((value) => value.id === "pineId")?.value ?? null) !== pineId ||
              (currentValues.find((value) => value.id === "pineVersion")?.value ?? null) !== pineVersion) {
            throw new Error("active Pine version changed during " + purpose);
          }
          const currentInputs = currentValues.filter((value) => !hidden.has(value.id));
          if (currentInputs.length !== inputs.length || currentInputs.some((value, index) =>
            value.id !== inputs[index].id || !Object.is(value.value, inputs[index].value))) {
            throw new Error("active strategy inputs changed during " + purpose);
          }
        };
        const identity = JSON.stringify({
          strategy,
          symbol,
          timeframe,
          pineId,
          pineVersion,
          inputs,
          currency,
          initialCapital,
          dateRange: normalizedDateRange,
          totalTrades,
          trades: allTrades,
        });
        // Keep the existing paginated ledger digest stable. The additional
        // A1 digest binds the report's key metrics to that ledger and to the
        // specific study. Strategy Properties (initial capital, order size,
        // commission, slippage, pyramiding, fills, margins, bar magnifier) are
        // the strategy study's own input values on the live app, so the ledger
        // id above already covers them; report.settings does not carry them.
        const captureReportState = (stateLedgerId, stateStudyId) => {
          const performance = report.performance;
          const all = performance?.all;
          const metrics = {
            netProfit: metric(all?.netProfit),
            netProfitPercent: metric(all?.netProfitPercent),
            maxDrawdown: metric(performance?.maxStrategyDrawDown),
            maxDrawdownPercent: metric(performance?.maxStrategyDrawDownPercent),
            totalTrades: metric(all?.totalTrades),
            winningTrades: metric(all?.numberOfWiningTrades ?? all?.numberOfWinningTrades),
            profitFactor: metric(all?.profitFactor),
            percentProfitable: metric(all?.percentProfitable),
          };
          const openProfit = metric(performance?.openPL);
          const totalProfit = metric(performance?.totalPL ?? all?.totalPnL);
          if (Object.values(metrics).some((value) => value === null) ||
              (markedOpenIndex >= 0 && openProfit === null) ||
              typeof report.currency !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(report.currency)) {
            throw new Error("strategy report key metrics or currency unconfirmed");
          }
          return JSON.stringify({
            schema: "pine_report_state_v1", ledgerId: stateLedgerId, studyId: stateStudyId,
            currency: report.currency, metrics, openProfit, totalProfit,
          });
        };
        // An identity read snapshots the state before hashing the ledger; a
        // capture needs the computed ledger id first and snapshots below.
        ${diagnoseReplayBar ? `
          const readDiagnosisReport = () => {
            ${FORMAT_REPORT_SNIPPET}
            return JSON.stringify([captureReportState(null, expectedStudyId), formatReport(bt, 1)]);
          };
          const initialDiagnosisReport = readDiagnosisReport();
        ` : ""}
        let reportState = identityStudyId === null ? null : captureReportState(expectedLedgerId, identityStudyId);
        if (!globalThis.crypto || !globalThis.crypto.subtle || typeof TextEncoder !== "function") {
          throw new Error("Web Crypto is unavailable — cannot bind paginated ledger pages safely");
        }
        const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
        const ledgerId = "sha256:" + Array.from(new Uint8Array(digest))
          .map((value) => value.toString(16).padStart(2, "0"))
          .join("");
        if (expectedLedgerId !== null && expectedLedgerId !== ledgerId) {
          if (identityStudyId !== null || captureState) throw new Error("captured strategy ledger does not match");
          throw new Error("strategy report changed between ledger pages: expected " + expectedLedgerId + " but found " + ledgerId);
        }
        const verifyBoundRead = () => {
          if (!bound) return;
          if (!activeStudy || api.activeChart() !== chart || (chartIndex !== null && api.activeChartIndex() !== chartIndex) ||
              bt.activeStrategy.value() !== act || strategyStudyId(act) !== activeId ||
              bt.activeStrategyReportData.value() !== report ||
              !chart.getAllStudies().some((study) => study.id === activeId) ||
              chart.symbol() !== symbol || chart.resolution() !== timeframe) {
            throw new Error("strategy ledger changed during the bound read");
          }
          if (JSON.stringify(readSummary()) !== JSON.stringify(summarySnapshot)) {
            throw new Error("strategy report summary changed during the bound read");
          }
          if (replayAlignment && JSON.stringify(readReplayAlignment(report)) !== JSON.stringify(replayAlignment)) {
            throw new Error("Replay alignment changed during the bound ledger read");
          }
        };
        try {
          verifyBoundRead();
        } catch (error) {
          if (barEvidence) return diagnosis("held", "evidence_changed_during_read");
          throw error;
        }
        const boundStudyId = identityStudyId !== null ? identityStudyId : captureState ? activeId : null;
        if (boundStudyId !== null) {
          const verifying = identityStudyId !== null;
          const purpose = verifying ? "Pine identity verification" : "report state capture";
          const ownId = new RegExp(${JSON.stringify(PINE_ID_PATTERN.source)});
          const fixedVersion = new RegExp(${JSON.stringify(PINE_VERSION_PATTERN.source)});
          if (!activeStudy || !ownId.test(pineId ?? "") || pineVersion === "last" ||
              !fixedVersion.test(pineVersion ?? "") || unsupportedInputValue ||
              totalTrades === null || totalTrades !== closedTradeCount) {
            throw new Error("active study or fixed Pine version is unconfirmed");
          }
          if (reportState === null) reportState = captureReportState(ledgerId, boundStudyId);
          const reportStateDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(reportState));
          const reportStateSha256 = "sha256:" + Array.from(new Uint8Array(reportStateDigest),
            (value) => value.toString(16).padStart(2, "0")).join("");
          if (verifying && reportStateSha256 !== expectedReportStateSha256) {
            throw new Error("captured strategy report metrics do not match");
          }
          if (api.activeChart() !== chart || bt.activeStrategy.value() !== act ||
              bt.activeStrategyReportData.value() !== report || chart.symbol() !== symbol ||
              chart.resolution() !== timeframe) {
            if (barEvidence) return diagnosis("held", "evidence_changed_during_read");
            throw new Error("active strategy or report changed during " + purpose);
          }
          if (captureReportState(ledgerId, boundStudyId) !== reportState) {
            if (barEvidence) return diagnosis("held", "evidence_changed_during_read");
            throw new Error("strategy report metrics changed during " + purpose);
          }
          try {
            verifyBoundRead();
            verifyLedgerContents(purpose, boundStudyId);
          } catch (error) {
            if (barEvidence) return diagnosis("held", "evidence_changed_during_read");
            throw error;
          }
          if (barEvidence) {
            if (readBarEvidence().snapshot !== barEvidence.snapshot ||
                readDiagnosisReport() !== initialDiagnosisReport) {
              return diagnosis("held", "evidence_changed_during_read");
            }
            return { ...barEvidence.decision, pineId, pineVersion, ledgerId, reportStateSha256,
              comparisonScope: "before_after_snapshots" };
          }
          const result = verifying
            ? { ledgerId, studyId: boundStudyId, pineId, pineVersion, reportStateSha256 }
            : { ledgerId, studyId: boundStudyId, pineId, pineVersion, reportStateSha256,
              reportStateSchema: "pine_report_state_v1", reportState: JSON.parse(reportState) };
          if (replayAlignment) result.replayAlignment = replayAlignment;
          if (new TextEncoder().encode(JSON.stringify(result)).byteLength > ${MAX_PINE_IDENTITY_BYTES}) {
            throw new Error((verifying ? "Pine identity" : "report state capture") + " exceeds the byte limit");
          }
          return result;
        }
        if (bound) verifyLedgerContents("the bound read", activeId);
        const trades = allTrades.slice(offset, offset + limit);
        const nextOffset = offset + trades.length < allTrades.length ? offset + trades.length : null;
        const unavailableFields = [];
        if (!allTrades.some((trade) => trade.commission !== null)) unavailableFields.push("trade_commission");
        if (!allTrades.some((trade) => trade.runUp !== null)) unavailableFields.push("trade_run_up");
        if (!allTrades.some((trade) => trade.drawDown !== null)) unavailableFields.push("trade_draw_down");
        const qualityIssues = [];
        if (totalTrades !== null && totalTrades !== closedTradeCount) qualityIssues.push("report_trade_count_mismatch");
        if (!activeStudy) qualityIssues.push(studyCandidates.length > 1 ? "ambiguous_active_strategy_study" : "active_strategy_study_not_found");
        if (unsupportedInputValue) qualityIssues.push("unsupported_strategy_input_value");
        for (let index = 1; index < allTrades.length; index += 1) {
          const previous = allTrades[index - 1].entry?.time;
          const current = allTrades[index].entry?.time;
          if (previous !== null && previous !== undefined && current !== null && current !== undefined && current < previous) {
            qualityIssues.push("non_monotonic_trade_order");
            break;
          }
        }
        return {
          schemaVersion: "1.0",
          ledgerId,
          ...(replayAlignment ? { replayAlignment } : {}),
          strategy,
          symbol,
          timeframe,
          studyId: activeStudy?.id ?? null,
          pineId,
          pineVersion,
          inputs,
          currency: report.currency ?? null,
          initialCapital: num(performance.initialCapital),
          dateRange: normalizedDateRange,
          summary: summarySnapshot ?? readSummary(),
          totalTrades,
          availableTrades: allTrades.length,
          countMatchesSummary: totalTrades === null ? null : totalTrades === closedTradeCount,
          ordering: "strategy_report",
          offset,
          limit,
          returned: trades.length,
          nextOffset,
          complete: nextOffset === null,
          unavailableFields,
          qualityIssues,
          trades,
        };
      })()
    `);
  }

  /**
   * Run a backtest of one of the user's own saved strategies on the active
   * chart (current symbol/timeframe): apply the strategy, wait for the
   * Strategy Tester report, and remove the strategy again by default so the
   * chart is left as it was.
   */
  runBacktest(options: {
    pineId: string;
    tradesLimit?: number;
    keepOnChart?: boolean;
    pineVersion?: string;
    chartIndex?: number;
    expectedChart?: { symbol: string; resolution: string };
  }): Promise<BacktestResult> {
    const { pineId, tradesLimit = 20, keepOnChart = false, pineVersion, chartIndex, expectedChart } = options;
    assertChartIndex(chartIndex);
    if (pineVersion !== undefined && (pineVersion === "last" || !PINE_VERSION_PATTERN.test(pineVersion))) {
      throw new Error("pineVersion must be a numbered saved version");
    }
    if (typeof pineId !== "string" || !PINE_ID_PATTERN.test(pineId)) {
      throw new Error(
        `pineId must look like "USER;<id>" (own saved scripts only, from list_pine_scripts) — got ${JSON.stringify(pineId)}`,
      );
    }
    if (!Number.isInteger(tradesLimit) || tradesLimit < 1 || tradesLimit > 500) {
      throw new Error(`tradesLimit must be an integer between 1 and 500, got ${tradesLimit}`);
    }
    return this.cdp.evaluate<BacktestResult>(`
      (async () => {
        const api = window.TradingViewApi;
        const chart = api.activeChart();
        const pineId = ${JSON.stringify(pineId)};
        const fixedVersion = ${JSON.stringify(pineVersion ?? null)};
        const keep = ${keepOnChart ? "true" : "false"};
        const chartIndex = ${JSON.stringify(chartIndex ?? null)};
        const guardStudy = ${pineVersion !== undefined || chartIndex !== undefined || expectedChart !== undefined};
        const symbol = guardStudy ? chart.symbol() : null;
        const resolution = guardStudy ? chart.resolution() : null;
        const expectedChart = ${JSON.stringify(expectedChart ?? null)};
        if (expectedChart !== null && (symbol !== expectedChart.symbol || resolution !== expectedChart.resolution)) {
          throw new Error("active chart symbol or timeframe does not match the fixed experiment");
        }
        const guardChart = () => {
          if (guardStudy && (api.activeChart() !== chart ||
              (chartIndex !== null && api.activeChartIndex() !== chartIndex) ||
              chart.symbol() !== symbol || chart.resolution() !== resolution)) {
            throw new Error("active chart changed during the backtest");
          }
        };
        guardChart();
        ${BACKTESTING_API_SNIPPET}
        ${FORMAT_REPORT_SNIPPET}

        const repo = api.studyMetaIntoRepository();
        let meta = null;
        try {
          meta = await repo.findById({ type: "pine", pineId, version: fixedVersion ?? "last" });
        } catch (e) {}
        if (!meta) throw new Error("script not found: " + pineId + " — check list_pine_scripts");
        if (meta.isTVScriptStrategy !== true) {
          throw new Error(pineId + " is not a strategy — pick a script with kind \\"strategy\\" from list_pine_scripts");
        }

        const bt = await resolveBacktestingApi(api, chart);
        if (!bt) throw new Error("Strategy Tester data model is unavailable in this app session");
        // The report WatchedValue can still hold the PREVIOUS run of a
        // strategy with the SAME name (e.g. re-testing after saving a new
        // version) — remember it so only a report object that replaced it
        // is accepted.
        const staleReport = bt.activeStrategyReportData.value();
        guardChart();
        const studyId = await chart.createStudy({ type: "pine", pineId, version: fixedVersion ?? "last" });
        // Once the strategy is on the chart, every way out passes the removal below (BACKLOG 102-22): a report that
        // could not be read or shaped used to throw past it and leave the strategy on the user's chart.
        // Causes are kept as their messages: an error from another realm (a frame, a worker) is no instance of this
        // page's Error, yet carries a message. One without a message is still described, and whether the run failed is
        // read from failure !== null, never from the message, so an empty one cannot pass for success.
        const messageOf = (e) => {
          const text = e && typeof e.message === "string" ? e.message : String(e);
          return text === "" ? "the page threw " + (typeof e === "string" ? "an empty string" : "an error with no message") : text;
        };
        let report = null;
        let failure = null;
        try {
          const t0 = Date.now();
          while (Date.now() - t0 < 20000) {
            // Only accept a report attributed to OUR strategy — if another
            // strategy on the chart stays active, waiting out the timeout and
            // failing is better than returning its numbers as ours.
            let activeDesc = null;
            try { activeDesc = bt.activeStrategyMetaInfo.value()?.description ?? null; } catch (e) {}
            const raw = bt.activeStrategyReportData.value();
            guardChart();
            const studyMatches = guardStudy
              ? String(strategyStudyId(bt.activeStrategy.value())) === String(studyId)
              : activeDesc === meta.description;
            if (raw !== null && raw !== staleReport && studyMatches) {
              if (fixedVersion !== null) {
                const inputs = chart.getStudyById(studyId).getInputValues();
                if (inputs.find((input) => input.id === "pineId")?.value !== pineId ||
                    inputs.find((input) => input.id === "pineVersion")?.value !== fixedVersion) {
                  throw new Error("active strategy does not match the requested fixed Pine version");
                }
              }
              report = formatReport(bt, ${tradesLimit}, studyId);
              if (report && !(report.initialCapital > 0)) throw new Error("strategy initial capital is unavailable");
              if (report) break;
            }
            await new Promise((r) => setTimeout(r, 400));
          }
          if (!report) failure = "backtest report did not appear within 20s (another strategy may be active on the chart)";
        } catch (e) {
          failure = messageOf(e);
        }

        // By default the strategy must not stay on the user's chart. keepOnChart
        // applies only to a successful run: a failed one never strands it.
        let removed = false;
        let removalError = null;
        if (!keep || failure !== null) {
          try {
            await chart.removeEntity(studyId);
            removed = true;
          } catch (e) {
            removalError = messageOf(e);
          }
        }
        if (failure !== null) {
          // The cause of the failure leads; what became of the strategy follows, with its id if it may remain.
          throw new Error(failure +
            (removed
              ? " — the strategy was removed from the chart"
              : " — WARNING: the strategy may still be on the chart as study " + studyId +
                " (removing it failed: " + removalError + ")"));
        }
        const out = {
          pineId,
          studyId: keep || !removed ? studyId : null,
          keptOnChart: keep,
          removedFromChart: removed,
          ...report,
        };
        if (removalError !== null) out.warning = "could not remove the strategy from the chart: " + removalError;
        return out;
      })()
    `);
  }

  /** Read the exact pane and protected study settings before the recovery record is created. */
  async captureBacktestSandbox(request: { chartIndex: number; protectedStudyIds: string[] }): Promise<BacktestSandboxSnapshot> {
    const { chartIndex, protectedStudyIds } = request;
    assertChartIndex(chartIndex);
    if (protectedStudyIds.length > 64 || new Set(protectedStudyIds).size !== protectedStudyIds.length ||
        !protectedStudyIds.every(id => STUDY_ID_PATTERN.test(id))) throw new Error("invalid protected study IDs");
    const state = await this.cdp.evaluate<string>(`
      (async () => {
        const api = window.TradingViewApi;
        ${REPLAY_CLOCK_SNIPPET}
        ${BACKTEST_SANDBOX_SNIPPET}
        const replay = await api.replayApi?.();
        return captureSandbox(api, ${JSON.stringify(chartIndex)}, ${JSON.stringify(protectedStudyIds)}, replay);
      })()
    `);
    if (typeof state !== "string" || Buffer.byteLength(state) > 1024 * 1024) {
      throw new Error("backtest sandbox baseline is unavailable or oversized");
    }
    return { chartIndex, protectedStudyIds, state };
  }

  /** One owned, fixed Pine instance for a serial sweep on an unchanged pane. */
  sweepStrategyInputs(options: StrategyInputSweepOptions): Promise<StrategyInputSweepResult> {
    assertStrategyInputSweepOptions(options);
    const { maxRuntimeSeconds } = options;
    return this.cdp.evaluate<StrategyInputSweepResult>(`
      (async () => {
        const plan = JSON.parse(${JSON.stringify(JSON.stringify(options))});
        // Set just before the temporary strategy is requested. Until then the run has changed nothing, and any failure is
        // returned as a result instead of an evaluation error, so a caller can tell that no recovery is needed.
        let started = false;
        const notStarted = (err) => ({ status: "held", studyId: null, chartRestored: true, started: false,
          error: err?.message || String(err), cleanupError: null, resolvedInputs: [],
          results: plan.cases.map(({label}) => ({label, status: "skipped", report: null})) });
        try {
          return await (async () => {
        const { chartIndex, pineId, pineVersion } = plan;
        const api = window.TradingViewApi;
        const deadline = performance.now() + plan.maxRuntimeSeconds * 1000;
        const checkDeadline = () => {
          if (performance.now() >= deadline) throw new Error("sweep scoring deadline reached");
        };
        const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const message = (err) => err?.message || String(err);
        ${BACKTESTING_API_SNIPPET}
        ${FORMAT_REPORT_SNIPPET}
        ${REPLAY_CLOCK_SNIPPET}
        ${BACKTEST_SANDBOX_SNIPPET}
        const hidden = new Set(${JSON.stringify([...HIDDEN_INPUT_IDS])});
        const inputIdPattern = ${INPUT_ID_PATTERN};
        const normalizeResolution = (value) => /^[SDWM]$/i.test(value) ? "1" + value.toUpperCase() : value.toUpperCase();
        const chart = api.chart(chartIndex);
        const model = chart.chartModel();
        const series = model.mainSeries();
        const symbol = chart.symbol();
        const resolution = chart.resolution();
        const layout = api.layoutName();
        const activeIndex = api.activeChartIndex();
        const paneCount = api.chartsCount();
        const readStudies = () => chart.getAllStudies().map(({id, name}) => [id, name])
          .sort((a, b) => a[0].localeCompare(b[0]));
        const originalStudies = readStudies();
        const originalKey = JSON.stringify(originalStudies);
        if (symbol.toUpperCase() !== plan.symbol.toUpperCase() ||
            normalizeResolution(resolution) !== normalizeResolution(plan.resolution) ||
            typeof layout !== "string" || !Number.isInteger(activeIndex)) {
          throw new Error("sweep pane does not match the expected chart");
        }
        const readBarWindow = () => {
          const bars = series.bars()._items;
          const first = bars?.[0]?.value?.[0];
          const last = bars?.[bars.length - 1]?.value?.[0];
          if (!Number.isFinite(first) || !Number.isFinite(last)) throw new Error("chart history is unavailable");
          return JSON.stringify([bars.length, first, last]);
        };
        const barWindow = readBarWindow();
        let replay = typeof api.replayApi === "function" ? await api.replayApi() : null;
        const sandbox = plan.sandbox;
        const sandboxBaseline = sandbox ? JSON.parse(sandbox.state) : null;
        if (sandbox && await captureSandbox(api, chartIndex, sandbox.protectedStudyIds, replay) !== sandbox.state) {
          throw new Error("backtest sandbox baseline differs before the sweep");
        }
        const checkSandbox = (temporaryId = null) => {
          if (sandbox && JSON.stringify(readSandbox(api, chartIndex, sandbox.protectedStudyIds, replay, temporaryId)) !== sandbox.state) {
            throw new Error("backtest sandbox baseline differs: pane, market, focus, studies, settings or Replay changed");
          }
        };
        const checkChart = () => {
          if (window.TradingViewApi !== api || api.layoutName() !== layout || api.chartsCount() !== paneCount ||
              api.chart(chartIndex) !== chart || chart.chartModel() !== model ||
              chart.symbol() !== symbol || chart.resolution() !== resolution || (sandboxBaseline && (
                api.layoutId?.() !== sandboxBaseline.layout || performance.timeOrigin !== sandboxBaseline.clock ||
                chart._chartWidget?.id?.() !== sandboxBaseline.panes[chartIndex].pane || model.id?.() !== sandboxBaseline.panes[chartIndex].model))) {
            throw new Error("sweep chart identity changed");
          }
        };
        const checkReplay = () => {
          if (sandbox ? !sandboxReplayOff(sandboxReplayFlags(replay)) : unwrapReplay(replay?.isReplayStarted?.()) !== false) {
            throw new Error("Replay is active or unconfirmed");
          }
        };
        let ownedId = null;
        let creationUnconfirmed = false;
        let source = null;
        let error = null;
        let cleanupError = null;
        const resolvedInputs = [];
        const results = plan.cases.map(({label}) => ({label, status: "skipped", report: null}));
        const checkSweepState = () => {
          checkDeadline();
          checkChart();
          checkReplay();
          checkSandbox(ownedId);
          if (api.activeChartIndex() !== activeIndex ||
              JSON.stringify(readStudies().filter(([id]) => id !== ownedId)) !== originalKey ||
              model.mainSeries() !== series || readBarWindow() !== barWindow) {
            throw new Error("chart history, focus or existing studies changed during the sweep");
          }
        };
        const readOwned = (allowPending = false) => {
          const matches = chart.getAllStudies().filter(({id}) => id === ownedId);
          if (allowPending && matches.length === 0) return null;
          if (!ownedId || matches.length !== 1) {
            throw new Error("temporary strategy is missing or ambiguous");
          }
          const study = chart.getStudyById(ownedId);
          const rows = study?.getInputValues?.();
          if (allowPending && (!Array.isArray(rows) || rows.length === 0)) return null;
          if (!Array.isArray(rows)) throw new Error("temporary strategy inputs are unavailable");
          const values = new Map(rows.map(({id, value}) => [id, value]));
          if (values.size !== rows.length) throw new Error("temporary strategy input identity changed");
          if (allowPending && (!values.has("pineId") || !values.has("pineVersion"))) return null;
          if (values.get("pineId") !== pineId || values.get("pineVersion") !== pineVersion) {
            throw new Error("temporary strategy Pine version or input identity changed");
          }
          for (const id of hidden) values.delete(id);
          return { study, values };
        };
        const resolveSource = () => {
          const matches = model.dataSources().filter((item) => strategyStudyId(item) === ownedId);
          if (matches.length > 1 ||
              (matches.length === 1 && typeof matches[0].reportData !== "function")) {
            throw new Error("temporary strategy report source is ambiguous or unsupported");
          }
          return matches[0] ?? null;
        };
        const inputKey = (values) => JSON.stringify([...values].sort(([id], [other]) => id.localeCompare(other)));
        const sweepCapital = (raw, values) => {
          const capital = readCapital(source, raw.performance, ownedId, values);
          if (capital.value === null) throw new Error("strategy initial capital is unavailable");
          return capital;
        };
        const seenReports = new WeakSet();
        const nextCaseDeadline = () => Math.min(deadline, performance.now() + 20000);
        // One multi-input write can trigger a second recalculation more than a second after the first, while the new values
        // already read back. Scale the quiet window with the inputs written, as setIndicatorInput does.
        const quietWindow = (written) => Math.min(1000 + Math.max(0, written - 1) * 750, 3500);
        const waitReport = async (expectedInputs, caseDeadline, observedLoading = false, quietMs = 1000) => {
          let stableSince = null;
          let lastFingerprint = null;
          let previous = null;
          let fresh = false;
          while (performance.now() < caseDeadline) {
            checkSweepState();
            const owned = readOwned(expectedInputs === null && source === null);
            if (!owned) {
              await pause(100);
              continue;
            }
            const { study, values } = owned;
            const currentSource = resolveSource();
            if (source && currentSource !== source) throw new Error("temporary strategy report source changed");
            source = currentSource;
            const loading = study.isLoading();
            if (typeof loading !== "boolean") throw new Error("strategy loading state is unavailable");
            observedLoading ||= loading;
            const valuesKey = inputKey(values);
            const inputsMatch = expectedInputs === null || valuesKey === expectedInputs;
            const candidate = source?.reportData() ?? null;
            if (candidate !== previous) {
              fresh = candidate !== null && typeof candidate === "object" && !seenReports.has(candidate) &&
                inputsMatch && (expectedInputs === null || observedLoading);
              if (candidate !== null && typeof candidate === "object") seenReports.add(candidate);
              previous = candidate;
              stableSince = null;
            }
            if (!inputsMatch) fresh = false;
            if (!loading && fresh && candidate?.performance) {
              const readReport = () => formatReport({
                activeStrategy: { value: () => source },
                activeStrategyReportData: { value: () => candidate },
                activeStrategyMetaInfo: { value: () => source.metaInfo?.() },
              }, plan.tradesLimit ?? 1);
              const report = readReport();
              const capital = sweepCapital(candidate, values);
              const fingerprint = JSON.stringify([report, valuesKey, capital]);
              if (stableSince === null || fingerprint !== lastFingerprint) {
                stableSince = performance.now();
                lastFingerprint = fingerprint;
              }
              if (performance.now() - stableSince >= quietMs) {
                checkSweepState();
                const final = readOwned();
                if (resolveSource() !== source || source.reportData() !== candidate || final.study.isLoading() !== false ||
                    JSON.stringify([readReport(), inputKey(final.values), sweepCapital(candidate, final.values)]) !== fingerprint ||
                    performance.now() >= caseDeadline) {
                  throw new Error("strategy report changed during verification or exceeded the recalculation deadline");
                }
                report.initialCapital = capital.value;
                return { report, raw: candidate, values, valuesKey, capitalKey: JSON.stringify(capital) };
              }
            } else {
              stableSince = null;
            }
            await pause(100);
          }
          checkDeadline();
          throw new Error("strategy recalculation could not be verified within 20s");
        };
        let currentCase = -1;
        try {
          checkSweepState();
          const meta = await api.studyMetaIntoRepository().findById({ type: "pine", pineId, version: pineVersion });
          if (sandbox) replay = await api.replayApi();
          checkSweepState();
          if (meta?.isTVScriptStrategy !== true) throw new Error("fixed saved Pine strategy is unavailable");
          creationUnconfirmed = Boolean(sandbox);
          started = true;
          const createdId = await chart.createStudy({ type: "pine", pineId, version: pineVersion });
          if (typeof createdId !== "string" || !createdId || originalStudies.some(([id]) => id === createdId) ||
              sandbox?.protectedStudyIds.includes(createdId)) {
            throw new Error("temporary strategy did not return a new study ID");
          }
          ownedId = createdId;
          creationUnconfirmed = false;
          let current = await waitReport(null, nextCaseDeadline());
          const baseline = current.values;
          const { study } = readOwned();
          const info = study.getInputsInfo();
          const requestedLabels = new Set(plan.cases.flatMap(({inputs}) => Object.keys(inputs)));
          if (requestedLabels.size > 20) throw new Error("a sweep can vary at most 20 different inputs");
          const ids = new Map();
          for (const label of requestedLabels) {
            const matches = info.filter((input) => (input.localizedName || input.name) === label &&
              !hidden.has(input.id) && input.isHidden !== true && input.hidden !== true);
            if (matches.length !== 1 || !inputIdPattern.test(matches[0].id) || !baseline.has(matches[0].id)) {
              throw new Error("unknown or ambiguous strategy input label: " + label);
            }
            const id = matches[0].id;
            if ([...ids.values()].includes(id)) throw new Error("multiple labels resolve to the same strategy input");
            ids.set(label, id);
            resolvedInputs.push({ label, id });
          }
          const configurations = plan.cases.map(({inputs}) => {
            const target = new Map(baseline);
            for (const [label, value] of Object.entries(inputs)) {
              const id = ids.get(label);
              if (typeof value !== typeof baseline.get(id)) throw new Error("strategy input type mismatch: " + label);
              target.set(id, value);
            }
            return { target, key: inputKey(target) };
          });
          if (new Set(configurations.map(({key}) => key)).size !== configurations.length) {
            throw new Error("sweep cases resolve to duplicate effective inputs");
          }
          const reportContext = ({ dateRange, currency, initialCapital }) => JSON.stringify([dateRange, currency, initialCapital]);
          const originalReportContext = reportContext(current.report);
          // Cases scored from the current report. A replacement found later means it may have been intermediate.
          let scoredFromCurrent = [];
          let currentQuietMs = 1000;
          // Yield to TradingView before checking, so a recalculation it has queued can surface.
          const assertCurrentReport = async (waitMs, when) => {
            try {
              await pause(waitMs);
              if (sandbox) replay = await api.replayApi();
              checkSweepState();
              const owned = readOwned();
              if (inputKey(owned.values) !== current.valuesKey || resolveSource() !== source ||
                  source.reportData() !== current.raw || owned.study.isLoading() !== false) {
                throw new Error("strategy report or inputs changed " + when);
              }
              if (JSON.stringify(sweepCapital(current.raw, owned.values)) !== current.capitalKey) {
                throw new Error("strategy initial capital changed " + when);
              }
              checkDeadline();
              return owned;
            } catch (err) {
              for (const j of scoredFromCurrent) {
                results[j].status = "held";
                results[j].report = null;
              }
              throw err;
            }
          };
          for (let i = 0; i < configurations.length; i++) {
            currentCase = i;
            const { study, values } = await assertCurrentReport(100, "before the next sweep case");
            const { target, key } = configurations[i];
            const delta = [...ids.values()].filter((id) => !Object.is(values.get(id), target.get(id)))
              .map((id) => ({ id, value: target.get(id) }));
            if (delta.length > 0) {
              checkSweepState();
              const caseDeadline = nextCaseDeadline();
              const applied = study.setInputValues(delta);
              const loading = study.isLoading() === true;
              await applied;
              currentQuietMs = quietWindow(delta.length);
              current = await waitReport(key, caseDeadline, loading, currentQuietMs);
              scoredFromCurrent = [];
            }
            const { dateRange, currency, initialCapital } = current.report;
            if (!dateRange?.from || !dateRange?.to || dateRange.from > dateRange.to ||
                typeof currency !== "string" || currency.length === 0 || !(initialCapital > 0) ||
                reportContext(current.report) !== originalReportContext ||
                !Number.isSafeInteger(current.report.totalTrades) || current.report.totalTrades < 0) {
              throw new Error("strategy report period, capital, currency or closed-trade count could not be verified");
            }
            checkSweepState();
            results[i].report = current.report;
            results[i].status = current.report.totalTrades >= plan.minimumTrades ? "complete" : "insufficient_sample";
            scoredFromCurrent.push(i);
          }
          await assertCurrentReport(currentQuietMs, "after the last sweep case");
        } catch (err) {
          error = message(err);
          if (currentCase >= 0) results[currentCase].status = "held";
        } finally {
          if (started) try {
            if (creationUnconfirmed) throw new Error("temporary strategy creation outcome is unconfirmed");
            if (sandbox) replay = await api.replayApi();
            checkChart();
            if (ownedId) {
              checkReplay();
              readOwned();
              if (source && resolveSource() !== source) throw new Error("temporary strategy identity changed before cleanup");
              checkChart();
              checkReplay();
              await chart.removeEntity(ownedId);
              const cleanupDeadline = performance.now() + 5000;
              while (chart.getAllStudies().some(({id}) => id === ownedId) && performance.now() < cleanupDeadline) {
                checkChart();
                await pause(100);
              }
            }
            checkChart();
            checkSandbox();
            if (api.activeChartIndex() !== activeIndex || JSON.stringify(readStudies()) !== originalKey) {
              throw new Error("original pane focus or study list was not restored");
            }
          } catch (err) {
            cleanupError = message(err);
            for (const result of results) {
              if (result.report) result.status = "held";
              result.report = null;
            }
          }
        }
        return {
          status: error || cleanupError ? "held" : "complete",
          studyId: ownedId,
          chartRestored: cleanupError === null,
          started,
          error,
          cleanupError,
          resolvedInputs,
          results,
        };
          })();
        } catch (err) {
          if (started) throw err;
          return notStarted(err);
        }
      })()
    `, maxRuntimeSeconds * 1000 + 10000);
  }

  /**
   * The user's watchlists, fetched with the app's own session via the
   * TradingView REST API (the in-page watchlist widget API is disabled in
   * the desktop build). Symbols beginning with "###" are section headers
   * and are converted into named sections.
   */
  getWatchlists(): Promise<Watchlist[]> {
    return this.cdp.evaluate<Watchlist[]>(`
      (async () => {
        const res = await fetch("https://www.tradingview.com/api/v1/symbols_list/custom/", {
          credentials: "include",
        });
        if (!res.ok) {
          throw new Error("watchlist API returned HTTP " + res.status + " — is the app logged in?");
        }
        const lists = await res.json().catch(() => null);
        if (!Array.isArray(lists)) throw new Error("unexpected watchlist response shape");
        return lists.map((l) => {
          const sections = [{ name: null, symbols: [] }];
          for (const s of Array.isArray(l.symbols) ? l.symbols : []) {
            if (typeof s !== "string") continue;
            if (s.startsWith("###")) {
              sections.push({ name: s.slice(3), symbols: [] });
            } else {
              sections[sections.length - 1].symbols.push(s);
            }
          }
          const nonEmpty = sections.filter((sec) => sec.name !== null || sec.symbols.length > 0);
          return {
            id: l.id,
            name: String(l.name ?? ""),
            type: l.type ?? null,
            symbolCount: nonEmpty.reduce((n, sec) => n + sec.symbols.length, 0),
            sections: nonEmpty,
          };
        });
      })()
    `);
  }

  /** Change the selected pane's symbol and verify its newly loaded native data. */
  setSymbol(symbol: string, chartIndex?: number, options: ChartSwitchOptions = {}): Promise<ChartSwitchResult> {
    if (typeof symbol !== "string" || symbol.trim() === "") throw new Error("symbol must be a non-empty string");
    return this.switchChartSeries("symbol", symbol, chartIndex, options);
  }

  /** Change the selected pane's timeframe and verify its newly loaded native data. */
  setResolution(resolution: string, chartIndex?: number, options: ChartSwitchOptions = {}): Promise<ChartSwitchResult> {
    if (typeof resolution !== "string" || !/^[0-9]*[SDWM]?$/i.test(resolution) || resolution === "") {
      throw new Error(`resolution must look like "15", "240", "1D", "1W" — got ${JSON.stringify(resolution)}`);
    }
    return this.switchChartSeries("resolution", resolution, chartIndex, options);
  }

  private switchChartSeries(
    field: "symbol" | "resolution", requested: string, chartIndex: number | undefined, options: ChartSwitchOptions,
  ): Promise<ChartSwitchResult> {
    assertChartIndex(chartIndex);
    const chartExpr = chartIndex === undefined
      ? "window.TradingViewApi.activeChart()" : `window.TradingViewApi.chart(${chartIndex})`;
    return this.cdp.evaluate<ChartSwitchResult | { failure: string; rollbackVerified: boolean }>(`
      (async () => {
        const api = window.TradingViewApi;
        const chart = ${chartExpr};
        const index = ${chartIndex ?? "api.activeChartIndex()"};
        const field = ${JSON.stringify(field)};
        const requested = ${JSON.stringify(requested)}.trim();
        const waitForData = ${options.waitForData !== false};
        const verifyOnly = ${JSON.stringify(options.verifyOnly ?? null)};
        const method = field === "symbol" ? "setSymbol" : "setResolution";
        const layout = api.layoutName?.();
        const state = () => ({ symbol: chart.symbol(), resolution: chart.resolution() });
        const before = state();
        const upper = (s) => s.toUpperCase();
        const resolution = (s) => /^[SDWM]$/.test(upper(s)) ? "1" + upper(s) : upper(s);
        const equals = (key, a, b) => key === "symbol" ? upper(a) === upper(b) : resolution(a) === resolution(b);
        const unchanged = field === "symbol" ? "resolution" : "symbol";
        const matches = (current, target, exact) => {
          if (equals(field, current[field], target)) return true;
          if (exact || field !== "symbol" || target.includes(":")) return false;
          const ticker = /^[A-Z0-9_]+:(.+)$/i.exec(current.symbol)?.[1];
          return ticker !== undefined && equals(field, ticker, target);
        };
        const verifyPane = () => {
          if (!Number.isInteger(index) || window.TradingViewApi !== api || api.chart(index) !== chart ||
              api.layoutName?.() !== layout) throw new Error("target chart pane or layout changed");
          if (!equals(unchanged, state()[unchanged], before[unchanged])) {
            throw new Error("the chart's other setting changed during the switch");
          }
        };
        // The desktop series source owns both the bar store and the feed's turnaround.
        const readNative = (series, source) => {
          if (!source || typeof source._instanceId !== "string" || !source._instanceId ||
              typeof source.turnaround !== "function") return null;
          const turnaround = source.turnaround();
          if (typeof turnaround !== "string" || !turnaround) return null;
          const store = series.bars?.();
          if (!store || store !== source.data?.()?.bars?.()) return null;
          const count = store.size?.();
          return {
            generation: JSON.stringify([source._instanceId, turnaround]),
            store,
            symbol: series.symbolInfo?.()?.full_name,
            resolution: source._resolution,
            interval: series.interval?.(),
            completed: series.isCompleted?.() === true && series.isLoading?.() === false,
            bars: Number.isSafeInteger(count) && count >= 0 ? count : null,
          };
        };
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const message = (error) => error?.message || String(error);
        const attempt = async (target, exact, strict, write) => {
          verifyPane();
          const initial = state();
          const needsWrite = !matches(initial, target, exact);
          if (verifyOnly && (needsWrite || !equals("symbol", initial.symbol, verifyOnly.symbol) ||
              !equals("resolution", initial.resolution, verifyOnly.resolution))) {
            throw new Error("target chart changed before readiness verification");
          }
          if (!needsWrite && !strict) return { ...initial, bars: null, dataReady: false };
          const deadline = performance.now() + 8000;
          const series = strict ? chart.chartModel()?.mainSeries?.() : null;
          const source = series?._seriesSource;
          const native = () => {
            if (!strict) return null;
            if (chart.chartModel()?.mainSeries?.() !== series || series?._seriesSource !== source) {
              throw new Error("target main series source changed");
            }
            return readNative(series, source);
          };
          const baseline = native()?.generation;
          if (strict && !baseline) throw new Error("native series generation or bar store is unavailable");
          const subscriptions = [];
          const owner = {};
          let cleared = null;
          let completed = null;
          let observing = true;
          let failure = null;
          const observe = (event, fn) => {
            if (typeof event?.subscribe !== "function" || typeof event.unsubscribe !== "function") {
              throw new Error("native series change notifications are unavailable");
            }
            const listen = () => {
              if (!observing || !write.started) return;
              try { fn(); } catch (error) { write.error = message(error); }
            };
            subscriptions.push([event, listen]);
            event.subscribe(owner, listen);
          };
          try {
            if (needsWrite) {
              if (strict) {
                const events = series.dataEvents?.();
                observe(events?.cleared?.(), () => {
                  const snapshot = native();
                  if (snapshot && snapshot.generation !== baseline && snapshot.bars === 0) {
                    cleared = snapshot;
                    completed = null;
                  }
                });
                observe(events?.completed?.(), () => {
                  const snapshot = native();
                  if (snapshot && snapshot.generation === cleared?.generation && snapshot.store === cleared.store) {
                    completed = snapshot.bars > 0 ? snapshot : null;
                  }
                });
              }
              verifyPane();
              if (performance.now() >= deadline) throw new Error("chart switch deadline reached before the write");
              write.started = true;
              let outcome;
              try {
                // Switching selects the pane, TradingView's default. get_closed_chart_snapshot restores the user's
                // original selection through this behavior.
                outcome = chart[method](target, { doNotActivateChart: false });
              } catch (err) {
                write.done = true;
                throw err;
              }
              Promise.resolve(outcome).then(
                value => { write.done = true; if (value === false) write.error = "TradingView declined the switch"; },
                error => { write.done = true; write.error = message(error); },
              );
            }
            while (performance.now() < deadline) {
              verifyPane();
              if (write.error) throw new Error(write.error);
              const current = state();
              if (matches(current, target, exact)) {
                if (!strict) return { ...current, bars: null, dataReady: false };
                const data = native();
                if (data?.completed && data.bars > 0 && typeof data.symbol === "string" &&
                    typeof data.resolution === "string" && typeof data.interval === "string" &&
                    equals("symbol", current.symbol, data.symbol) &&
                    equals("resolution", current.resolution, data.resolution) &&
                    equals("resolution", current.resolution, data.interval) &&
                    (!needsWrite || (write.done && data.generation === completed?.generation && data.store === completed.store))) {
                  verifyPane();
                  if (performance.now() >= deadline) break;
                  const final = state();
                  if (equals("symbol", current.symbol, final.symbol) && equals("resolution", current.resolution, final.resolution)) {
                    return { ...final, bars: data.bars, dataReady: true };
                  }
                }
              }
              await wait(100);
            }
            if (!matches(state(), target, exact)) throw new Error("chart change did not take effect within 8s");
            throw new Error("target main series data readiness could not be verified within 8s");
          } catch (error) {
            failure = error;
            throw error;
          } finally {
            observing = false;
            let cleanupError = null;
            for (const [event, fn] of subscriptions) {
              try { event.unsubscribe(owner, fn); } catch (error) { cleanupError ??= error; }
            }
            if (cleanupError) throw new Error((failure ? message(failure) + " — " : "") +
              "native series observer cleanup failed: " + message(cleanupError));
          }
        };
        const write = { started: false, done: false, error: null };
        try {
          const current = await attempt(requested, false, waitForData, write);
          return { ...current, changed: !equals(field, current[field], before[field]) };
        } catch (error) {
          // A step that never wrote leaves nothing of its own to undo, so earlier steps can still be restored.
          let rollbackVerified = !write.started;
          let rollbackError = null;
          if (write.started) {
            try {
              await attempt(before[field], true, true, { started: false, done: false, error: null });
              if (!write.done) throw new Error("the original write is still pending");
              rollbackVerified = true;
            } catch (err) {
              rollbackError = message(err);
            }
          }
          return {
            failure: message(error) + (write.started && rollbackVerified
              ? " — the chart and its data were restored to " + before[field]
              : rollbackError ? " — WARNING: chart restoration could not be verified (" + rollbackError + ")" : ""),
            rollbackVerified,
          };
        }
      })()
    `).then(result => {
      if ("failure" in result) throw new ChartSwitchError(result.failure, result.rollbackVerified);
      return result;
    }, error => {
      throw new ChartSwitchError(error instanceof Error ? error.message : String(error), false);
    });
  }

  /**
   * Key price levels near the current price, aggregated from indicator plot
   * values, horizontal lines, box edges and labels across all price-scale
   * studies on a chart. Oscillator panes (isPriceStudy=false) are excluded so
   * e.g. an RSI of 50 is never mistaken for a price level, and plot-derived
   * levels are limited to plots whose title names a level (S/R, pivot, VWAP,
   * bands, BOS/CHoCH...) unless includeAllPlots is set.
   */
  async getKeyLevels(
    options: {
      chartIndex?: number;
      rangePercent?: number;
      limit?: number;
      includeAllPlots?: boolean;
    } = {},
  ): Promise<KeyLevelsResult> {
    const { chartIndex, rangePercent = 3, limit = 30, includeAllPlots = false } = options;
    assertChartIndex(chartIndex);
    if (!Number.isFinite(rangePercent) || rangePercent <= 0 || rangePercent > 50) {
      throw new Error(`rangePercent must be a number in (0, 50], got ${rangePercent}`);
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new Error(`limit must be an integer between 1 and 200, got ${limit}`);
    }

    const ohlcv = await this.getOhlcv(1, chartIndex);
    if (ohlcv.bars.length === 0) throw new Error("no bar data loaded");
    const price = ohlcv.bars[ohlcv.bars.length - 1].close;
    if (typeof price !== "number" || !Number.isFinite(price) || price === 0) {
      throw new Error(`cannot determine the current price (last close: ${price})`);
    }

    // A chart without indicators has no levels — not an error here.
    const noIndicatorsAsEmpty = (err: unknown): never[] => {
      if (err instanceof Error && /no indicators on this chart/.test(err.message)) return [];
      throw err;
    };
    const [values, graphics] = await Promise.all([
      this.getIndicatorValues({ count: 1, chartIndex }).catch(noIndicatorsAsEmpty),
      this.getIndicatorGraphics({ chartIndex, limitPerKind: 100 }).catch(noIndicatorsAsEmpty),
    ]);

    const lo = price * (1 - rangePercent / 100);
    const hi = price * (1 + rangePercent / 100);
    const inBand = (v: unknown): v is number =>
      typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
    const pct = (v: number) => Math.round(((v - price) / price) * 10000) / 100;

    const levels: KeyLevel[] = [];
    const seen = new Set<string>();
    const push = (l: KeyLevel) => {
      const key = `${l.kind}|${l.study}|${l.detail}|${l.price}`;
      if (!seen.has(key)) {
        seen.add(key);
        levels.push(l);
      }
    };

    for (const st of values) {
      if (st.isPriceStudy === false) continue;
      const bar = st.bars[st.bars.length - 1];
      if (!bar) continue;
      for (const [title, v] of Object.entries(bar.values)) {
        if (!includeAllPlots && !LEVEL_TITLE_PATTERN.test(title)) continue;
        if (!inBand(v)) continue;
        push({ price: v, distancePercent: pct(v), kind: "plot", study: st.name, detail: title, time: bar.time });
      }
    }

    for (const st of graphics) {
      if (st.isPriceStudy === false) continue;
      for (const ln of st.lines) {
        // horizontal S/R rays only — a sloped trend line has no single price
        if (ln.price1 === null || ln.price2 === null) continue;
        if (Math.abs(ln.price1 - ln.price2) > Math.abs(price) * 1e-6) continue;
        if (!inBand(ln.price2)) continue;
        push({
          price: ln.price2,
          distancePercent: pct(ln.price2),
          kind: "line",
          study: st.name,
          detail: "horizontal line" + (ln.extend ? ` (extend: ${ln.extend})` : ""),
          time: ln.time2,
        });
      }
      for (const bx of st.boxes) {
        const edges: Array<[string, number | null]> = [
          ["box top", bx.priceHigh],
          ["box bottom", bx.priceLow],
        ];
        for (const [edge, v] of edges) {
          if (!inBand(v)) continue;
          push({
            price: v,
            distancePercent: pct(v),
            kind: "box",
            study: st.name,
            detail: bx.text ? `${edge}: ${bx.text}` : edge,
            time: bx.time2,
          });
        }
      }
      for (const lb of st.labels) {
        if (!inBand(lb.price)) continue;
        push({ price: lb.price, distancePercent: pct(lb.price), kind: "label", study: st.name, detail: lb.text, time: lb.time });
      }
    }

    levels.sort((a, b) => Math.abs(a.distancePercent) - Math.abs(b.distancePercent));
    const kept = levels.slice(0, limit);
    return {
      symbol: ohlcv.symbol,
      resolution: ohlcv.resolution,
      price,
      rangePercent,
      count: kept.length,
      levels: kept,
    };
  }
}

// These readers run inside the signed-in page. Only the projection is returned to MCP.
async function readAuditAlertRows(ids: number[]) {
  const res = await fetch("https://pricealerts.tradingview.com/get_alerts", {
    method: "POST", credentials: "include", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(8000), body: JSON.stringify({ payload: { alert_ids: ids } }),
  });
  if (!res.ok) throw new Error("alert metadata HTTP " + res.status);
  // No JSON value can be undefined. A failed read supplies no evidence
  // about identity, whereas parsed but malformed metadata needs review.
  let json;
  try { json = await res.json(); } catch { return undefined; }
  if (!json || typeof json.s !== "string" || (json.s === "ok" && !Array.isArray(json.r))) return null;
  if (json.s !== "ok") throw new Error("alert metadata unavailable");
  return json.r as Record<string, any>[];
}

function projectAuditAlert(row: Record<string, any>) {
  const cond = row.condition;
  const series = cond?.series?.[0];
  if (!Array.isArray(row.conditions) || row.conditions.length !== 1 ||
    JSON.stringify(row.conditions[0]) !== JSON.stringify(cond) ||
    cond?.type !== "strategy" || cond.series?.length !== 1 || series?.type !== "study" ||
    typeof series.pine_id !== "string" || typeof series.pine_version !== "string" ||
    !series.inputs || typeof series.inputs !== "object" || Array.isArray(series.inputs)) throw new Error("strategy alert binding unavailable");
  let symbol = row.symbol;
  if (typeof symbol === "string" && symbol.startsWith("={")) symbol = JSON.parse(symbol.slice(1)).symbol;
  if (typeof symbol !== "string" || typeof row.active !== "boolean" || !Number.isSafeInteger(Number(row.alert_id)) ||
    !Number.isFinite(Date.parse(row.create_time)) || !Number.isFinite(Date.parse(row.expiration)) ||
    typeof row.name !== "string" || typeof row.resolution !== "string" || row.resolution !== cond.resolution) throw new Error("alert metadata incomplete");
  if (!("last_error" in row) || (row.last_fire_time !== null && !Number.isFinite(Date.parse(row.last_fire_time)))) throw new Error("alert fire metadata unavailable");
  const { __profile, pineFeatures, pineId, pineVersion, text, ...inputs } = series.inputs;
  if ((pineId !== undefined && pineId !== series.pine_id) || (pineVersion !== undefined && pineVersion !== series.pine_version)) throw new Error("alert Pine binding differs");
  return {
    id: Number(row.alert_id), name: row.name, created: String(row.create_time), expires: String(row.expiration),
    hasError: !!row.last_error, lastFire: row.last_fire_time as string | null,
    active: row.active, mode: String(cond.strategy_mode), symbol, timeframe: row.resolution,
    pineId: series.pine_id as string, version: series.pine_version as string,
    inputs: inputs as Record<string, unknown>, message: row.message as string,
    condition: cond, sourceSymbol: row.symbol,
    externalOff: row.email === false && row.sms_over_email === false && row.mobile_push === false &&
      row.popup === false && row.web_hook === null && (row.sound_file === null || row.sound_file === ""),
  };
}

export type AuditAlert = ReturnType<typeof projectAuditAlert>;
export interface AuditTarget { chart_index: number; study_id: string; pine_id: string; version: string }
function readAuditStudy(target: AuditTarget, includeFills: boolean) {
  const chart = (window as any).TradingViewApi.chart(target.chart_index);
  const matches = chart.chartModel().dataSources().filter((s: any) => s.id?.() === target.study_id);
  const study = chart.getStudyById(target.study_id);
  if (matches.length !== 1 || study?.isLoading?.() !== false || typeof matches[0].reportData !== "function") throw new Error("strategy source unavailable or loading");
  const info = study.getInputsInfo();
  const values = study.getInputValues();
  const rows = new Map<string, any>();
  for (const row of values) {
    if (typeof row.id !== "string" || rows.has(row.id)) throw new Error("duplicate or missing input ID");
    rows.set(row.id, row.value);
  }
  if (rows.get("pineId") !== target.pine_id || rows.get("pineVersion") !== target.version) throw new Error("fixed strategy identity mismatch");
  const hidden = new Set(["text", "__profile", "pineFeatures", "pineId", "pineVersion"]);
  if (!Array.isArray(info) || info.some((x: any) => typeof x.id !== "string" || (!hidden.has(x.id) && !rows.has(x.id)))) throw new Error("missing strategy input value");
  const settings = Array.from(rows).filter(([id]) => !hidden.has(id)).map(([id, value]) => {
    const labels = info.filter((i: any) => i.id === id);
    if (labels.length !== 1 || !labels[0].name || !(typeof value === "string" || typeof value === "boolean" || Number.isFinite(value))) throw new Error("strategy setting unavailable");
    return { id, name: String(labels[0].name), value: value as string | number | boolean };
  });
  if (!settings.some(x => x.name === "Initial Capital") || !settings.some(x => x.name === "Calculate Strategy on every Tick(s)")) throw new Error("strategy Properties unavailable");
  const snapshot = { ...target, symbol: chart.symbol() as string, timeframe: chart.resolution() as string, settings };
  const fills: { id: string; comment: string; buy: boolean; price: number; qty: number; type: string }[] = [];
  const exits: { index: number; label: string; buy: boolean; price: number; qty: number; time: number }[] = [];
  if (includeFills) {
    const r = matches[0].reportData();
    const n = r?.performance?.all?.totalTrades;
    if (!Number.isSafeInteger(n) || n < 0 || r.firstTradeIndex !== 0 || !Array.isArray(r.trades) ||
      r.trades.length < n || r.trades.length > n + 1 || n > 10000 || !Array.isArray(r.filledOrders) || r.filledOrders.length > 30000) throw new Error("tester history incomplete");
    for (const o of r.filledOrders) {
      if (typeof o.e !== "boolean") throw new Error("unknown tester order role");
      if (o.e) continue;
      if (!o.id || typeof o.id !== "string" || typeof o.b !== "boolean" || !Number.isFinite(o.p) || !(o.q > 0 && Number.isFinite(o.q))) throw new Error("incomplete tester fill");
      fills.push({ id: o.id, comment: o.c ?? o.id, buy: o.b, price: o.p, qty: o.q, type: String(o.tp) });
    }
    for (let i = 0; i < n; i++) {
      const t = r.trades[i], x = t?.x;
      if (!x || !["sx", "lx"].includes(x.tp) || !Number.isFinite(x.tm) || !Number.isFinite(x.p) || !Number.isFinite(t.q) || typeof x.c !== "string") throw new Error("incomplete tester exit");
      exits.push({ index: i, label: x.c, buy: x.tp === "sx", price: x.p, qty: Math.abs(t.q), time: x.tm });
    }
  }
  return { snapshot, fills, exits };
}
export type AuditStudy = ReturnType<typeof readAuditStudy>;
