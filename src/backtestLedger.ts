import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, link, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { noFollowFlag, openExclusiveFile, posixModeEnforced, syncDirectoryEntry } from "./fsDurability.js";
import { findConfirmedPivots } from "./marketStructure/pivots.js";
import { buildSwingStructure } from "./marketStructure/swings.js";

export const BACKTEST_LEDGER_MAX_BYTES = 32 * 1024 * 1024;
const hashSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const symbolSchema = z.string().regex(/^[A-Za-z0-9_.!:&/-]{1,64}$/);
const timeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine((s) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s, "invalid canonical UTC timestamp");
const tradeSchema = z.object({
  trade_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/),
  symbol: symbolSchema,
  direction: z.enum(["long", "short"]),
  entry_at: timeSchema,
  exit_at: timeSchema,
  gross_return_bps: z.number().min(-1_000_000).max(1_000_000).nullable(),
  entry_comment: z.string().max(128).nullable().optional(),
}).strict().refine((r) => r.exit_at >= r.entry_at, "exit must not precede entry");

export const backtestLedgerSchema = z.object({
  schema_version: z.literal("1.0"),
  source_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/),
  source_sha256: hashSchema,
  evidence_tier: z.enum(["historical_exploration", "prospective", "synthetic_test"]),
  return_unit: z.literal("direction_adjusted_gross_bps"),
  trades: z.array(tradeSchema).min(1).max(100_000),
}).strict().superRefine((v, ctx) => {
  if (new Set(v.trades.map((r) => r.trade_id)).size !== v.trades.length)
    ctx.addIssue({ code: "custom", message: "duplicate trade_id" });
  if (new Set(v.trades.map((r) => r.symbol)).size > 100)
    ctx.addIssue({ code: "custom", message: "at most 100 symbols allowed" });
});
export type BacktestLedger = z.infer<typeof backtestLedgerSchema>;

export const backtestLedgerSummarySchema = z.object({
  artifact_id: hashSchema,
  include_symbols: z.array(symbolSchema).min(1).max(100).optional(),
  exclude_symbols: z.array(symbolSchema).min(1).max(100).optional(),
  direction: z.enum(["long", "short"]).optional(),
  from: timeSchema.optional(),
  to: timeSchema.optional(),
  group_by: z.enum(["none", "symbol", "year", "month", "entry_comment", "week"]).default("none"),
  is_oos_split_at: timeSchema.optional().describe("UTC split strictly between from and to"),
  round_trip_cost_bps: z.number().min(0).max(1000),
}).strict()
  .refine((v) => !v.from || !v.to || v.from < v.to, "from must be before to")
  .refine((v) => v.is_oos_split_at === undefined ||
    (v.from !== undefined && v.to !== undefined && v.from < v.is_oos_split_at && v.is_oos_split_at < v.to),
  "IS/OOS requires from < is_oos_split_at < to");

/** Monday in UTC, even at year boundaries. */
function utcWeekStart(timestamp: string): string {
  const date = new Date(timestamp);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().split("T")[0];
}

const digest = (body: Buffer) => `sha256:${createHash("sha256").update(body).digest("hex")}`;
export const resolveBacktestLedgerDirectory = () => process.env.TRADINGVIEW_MCP_BACKTEST_LEDGER_DIRECTORY?.trim()
  || join(homedir(), ".tradingview-mcp", "backtest-ledgers");

function ownerOnly(stat: Awaited<ReturnType<typeof lstat>>): void {
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) throw new Error("ledger evidence must belong to current user");
  if (posixModeEnforced() && (Number(stat.mode) & 0o077)) throw new Error("ledger evidence must be owner-only");
}

/** Bounded even if an input grows after stat. Explicit symlink check also protects Windows. */
export async function readBacktestLedgerFile(path: string, privateFile = false): Promise<Buffer> {
  const observed = await lstat(path);
  if (!observed.isFile() || observed.isSymbolicLink()) throw new Error("ledger input must be a regular file, not a symlink");
  // A regular file replaced by a FIFO must not block before fstat can reject it.
  const handle = await open(path, constants.O_RDONLY | noFollowFlag()
    | (process.platform === "win32" ? 0 : constants.O_NONBLOCK));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.ino !== observed.ino || stat.dev !== observed.dev) throw new Error("ledger input changed while opening");
    if (privateFile) ownerOnly(stat);
    if (stat.size < 1 || stat.size > BACKTEST_LEDGER_MAX_BYTES) throw new Error("ledger input size exceeds limit or is empty");
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const chunk = Buffer.alloc(Math.min(64 * 1024, BACKTEST_LEDGER_MAX_BYTES + 1 - total));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > BACKTEST_LEDGER_MAX_BYTES) throw new Error("ledger input size exceeds limit");
      chunks.push(chunk.subarray(0, bytesRead));
    }
    const after = await handle.stat();
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || total !== stat.size) throw new Error("ledger input changed while reading");
    return Buffer.concat(chunks, total);
  } finally { await handle.close(); }
}

/**
 * An append-only journal's text for its strict framing check, or null when there is nothing to check: a missing file,
 * or an empty regular file, which a first append that failed after creating the file (a full disk) leaves (BACKLOG
 * 102-43). Only an empty regular file is let through: a FIFO reports size zero too, so anything else goes through
 * readBacktestLedgerFile, which refuses what is not a regular owner-only file without waiting on it (as
 * AppendOnlyFirstSeenLog's readAllUnlocked does since BACKLOG 103-11). The caller's readAllUnlocked still checks the
 * type, owner and mode.
 */
export async function readJournalForFraming(path: string): Promise<string | null> {
  try {
    const entry = await lstat(path);
    if (entry.isFile() && entry.size === 0) return null;
    return (await readBacktestLedgerFile(path, true)).toString("utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export class ImmutableArtifactStore<T> {
  constructor(private readonly directory: string, private readonly schema: z.ZodType<T>) {}

  private async checkDirectory(): Promise<void> {
    const stat = await lstat(this.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("ledger directory must be a regular directory");
    ownerOnly(stat);
  }

  async get(artifactId: string): Promise<T> {
    hashSchema.parse(artifactId);
    await this.checkDirectory();
    const body = await readBacktestLedgerFile(join(this.directory, `${artifactId.slice(7)}.json`), true);
    if (digest(body) !== artifactId) throw new Error("ledger artifact hash mismatch");
    return this.schema.parse(JSON.parse(body.toString("utf8")));
  }

  async put(input: unknown) {
    const ledger = this.schema.parse(input);
    const body = Buffer.from(JSON.stringify(ledger));
    if (body.length > BACKTEST_LEDGER_MAX_BYTES) throw new Error("ledger artifact exceeds size limit");
    const artifactId = digest(body);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await this.checkDirectory();
    const temporary = join(this.directory, `.pending-${randomUUID()}`);
    const destination = join(this.directory, `${artifactId.slice(7)}.json`);
    const handle = await openExclusiveFile(temporary, "backtest ledger");
    try {
      try { await handle.writeFile(body); await handle.sync(); } finally { await handle.close(); }
      // Publish a fully synced immutable file; never expose a partially written artifact.
      try { await link(temporary, destination); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      await this.get(artifactId);
      await syncDirectoryEntry(this.directory);
    } finally { await unlink(temporary); }
    return { artifactId, value: ledger };
  }
}

export class ImmutableLedgerStore<T extends { trades: unknown[] }> extends ImmutableArtifactStore<T> {
  async register(input: unknown): Promise<{ artifact_id: string; records: number }> {
    const { artifactId, value } = await this.put(input);
    return { artifact_id: artifactId, records: value.trades.length };
  }
}

export class BacktestLedgerStore extends ImmutableLedgerStore<BacktestLedger> {
  constructor(directory = resolveBacktestLedgerDirectory()) { super(directory, backtestLedgerSchema); }
}

export function summarizeBacktestLedger(input: unknown, options: unknown) {
  const ledger = backtestLedgerSchema.parse(input);
  const request = backtestLedgerSummarySchema.parse(options);
  if (digest(Buffer.from(JSON.stringify(ledger))) !== request.artifact_id) throw new Error("summary artifact ID does not match normalized ledger");
  const symbols = new Set(ledger.trades.map((r) => r.symbol));
  for (const s of [...request.include_symbols ?? [], ...request.exclude_symbols ?? []])
    if (!symbols.has(s)) throw new Error(`symbol is not in ledger: ${s}`);
  if (request.include_symbols?.some((s) => request.exclude_symbols?.includes(s))) throw new Error("include/exclude symbols overlap");
  const matchesTrade = (r: BacktestLedger["trades"][number]) =>
    (!request.include_symbols || request.include_symbols.includes(r.symbol))
    && !request.exclude_symbols?.includes(r.symbol) && (!request.direction || r.direction === request.direction);
  const { from, to, is_oos_split_at: splitAt } = request;
  const rows = ledger.trades.filter((r) => matchesTrade(r) &&
    (!from || r.exit_at >= from) && (!to || r.exit_at < to));
  const metrics = (group: typeof rows) => {
    const gross = group.flatMap((r) => r.gross_return_bps === null ? [] : [r.gross_return_bps]);
    const grossSum = gross.reduce((sum, value) => sum + value, 0);
    const meanGross = gross.length ? (grossSum === 0 ? 0 : grossSum / gross.length) : null;
    const net = group.flatMap((r) => r.gross_return_bps === null ? [] : [r.gross_return_bps - request.round_trip_cost_bps]);
    const profit = net.reduce((s, n) => s + Math.max(n, 0), 0);
    const loss = net.reduce((s, n) => s + Math.max(-n, 0), 0);
    return { records: group.length, closed_trades: net.length, missing_outcomes: group.length - net.length,
      gross_profit_bps: profit, gross_loss_bps: loss, net_sum_bps: profit - loss,
      mean_net_bps: net.length ? (profit - loss) / net.length : null,
      profit_factor: loss > 0 ? profit / loss : null,
      profit_factor_status: !net.length ? "no_closed_trades" : loss === 0 ? "no_losses" : "defined",
      break_even_cost: {
        contract: "flat_round_trip_cost_complete_case_v1",
        status: meanGross === null ? "no_known_outcomes" : meanGross < 0 ? "negative_gross_mean" : "defined",
        known_outcomes: gross.length, missing_outcomes: group.length - gross.length,
        mean_gross_bps: meanGross,
        max_nonnegative_round_trip_cost_bps: meanGross !== null && meanGross >= 0 ? meanGross : null,
        headroom_at_assumed_cost_bps: meanGross === null ? null : meanGross - request.round_trip_cost_bps,
      },
      win_rate: net.length ? net.filter((n) => n > 0).length / net.length : null,
      low_sample: net.length < 30 };
  };
  const groups = new Map<string, typeof rows>();
  if (request.group_by !== "none") for (const r of rows) {
    const key = request.group_by === "entry_comment" ? r.entry_comment ?? ""
      : request.group_by === "week" ? utcWeekStart(r.exit_at)
        : request.group_by === "symbol" ? r.symbol : r.exit_at.slice(0, request.group_by === "year" ? 4 : 7);
    const group = groups.get(key) ?? [];
    group.push(r); groups.set(key, group);
    if (groups.size > 500) throw new Error("too many groups; narrow the date filters");
  }
  const split = from && to && splitAt ? (() => {
    const inSample: typeof rows = [];
    const outOfSample: typeof rows = [];
    const spanningSplit: typeof rows = [];
    const carryIn: typeof rows = [];
    for (const row of rows) {
      if (row.entry_at < from) carryIn.push(row);
      else if (row.exit_at < splitAt) inSample.push(row);
      else if (row.entry_at >= splitAt) outOfSample.push(row);
      else spanningSplit.push(row);
    }
    const carryOutRecords = ledger.trades.reduce((count, row) =>
      count + (matchesTrade(row) && row.entry_at < to && row.exit_at >= to ? 1 : 0), 0);
    return {
      contract: "contained_trade_utc_holdout_v1",
      from, split_at: splitAt, to,
      in_sample: metrics(inSample),
      out_of_sample: metrics(outOfSample),
      spanning_split: metrics(spanningSplit),
      carry_in: metrics(carryIn),
      carry_out_records: carryOutRecords,
      limitations: ["descriptive_holdout_without_parameter_selection", "prespecification_and_price_history_coverage_unverified"],
    };
  })() : null;
  const overall = metrics(rows);
  const selectedIds = new Set(rows.map((row) => row.trade_id));
  const excluded = metrics(ledger.trades.filter((row) => !selectedIds.has(row.trade_id)));
  const baseline = metrics(ledger.trades);
  const known = baseline.closed_trades;
  const perOpportunity = (sum: number) => known ? (sum === 0 ? 0 : sum / known) : null;
  const avoidedCost = excluded.closed_trades * request.round_trip_cost_bps;
  const comparison = {
    contract: "same_ledger_filter_partition_v1",
    population: "entire_artifact_before_all_filters",
    status: baseline.missing_outcomes ? "partial" : "complete",
    baseline, selected: overall, excluded,
    common_opportunities: {
      known_outcomes: known, missing_outcomes: baseline.missing_outcomes,
      baseline_mean_net_bps: perOpportunity(baseline.net_sum_bps),
      selected_policy_mean_net_bps: perOpportunity(overall.net_sum_bps),
      delta_mean_net_bps: perOpportunity(-excluded.net_sum_bps),
      delta_mean_gross_bps: perOpportunity(-excluded.net_sum_bps - avoidedCost),
      avoided_cost_mean_bps: perOpportunity(avoidedCost),
    },
    limitations: ["complete_case_comparison_missing_outcomes_excluded_from_both_policies",
      "selected_policy_skips_excluded_known_opportunities_without_replacement",
      "not_a_causal_effect_or_funded_portfolio_return", "no_selection_bias_correction_or_significance_test"],
  };
  const fixedGroupOrder = request.group_by === "entry_comment" || request.group_by === "week";
  const sortedGroups = [...groups].sort(([a], [b]) => fixedGroupOrder ? (a < b ? -1 : a > b ? 1 : 0) : a.localeCompare(b));
  return { artifact_id: request.artifact_id, source_id: ledger.source_id, source_sha256: ledger.source_sha256,
    evidence_tier: ledger.evidence_tier, status: !rows.length ? "empty" : overall.missing_outcomes ? "partial" : "complete",
    candidateEligible: false, time_basis: "exit_at_utc_from_inclusive_to_exclusive", return_unit: "bps",
    cost_basis: "one_flat_round_trip_cost_per_closed_trade", filters: request,
    ledger_records: ledger.trades.length, selected_fraction: rows.length / ledger.trades.length, overall, comparison,
    groups: sortedGroups.map(([key, group]) => {
      if (request.group_by !== "entry_comment") return { key, ...metrics(group) };
      const commentKey = key ? `comment:${createHash("sha256").update(JSON.stringify(key)).digest("base64url")}` : "untagged";
      return { key: commentKey, entry_comment: key || null, ...metrics(group) };
    }),
    ...(split ? { is_oos: split } : {}),
    limitations: ["content_hash_is_integrity_not_source_authentication", "source_metadata_is_importer_supplied",
      "content_hash_does_not_prove_prespecified_slice_selection", "slice_search_count_is_not_tracked",
      "missing_outcomes_are_not_zero_returns", "bps_sums_are_not_portfolio_returns", "not_a_statistical_candidate_test",
      "break_even_cost_is_sample_mean_not_execution_feasibility_or_confidence_bound"] };
}

// Path evidence is one immutable join, separate from gross-bps summary ledgers.
// Prices are integer ticks. Times identify the **open** of a confirmed UTC minute.
const minute = z.number().int().min(0).max(4_102_444_800).multipleOf(60);
const ticks = z.number().int().min(1).max(1e12);
const signalSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/),
  direction: z.enum(["long", "short"]),
  entryTime: minute, entryTicks: ticks, initialStopTicks: ticks,
}).refine(t => t.direction === "long" ? t.initialStopTicks < t.entryTicks : t.initialStopTicks > t.entryTicks,
  "invalid initial risk");
// Keep v1 field order stable so old artifacts retain their digest.
const pathTradeSchema = z.strictObject({
  id: signalSchema.shape.id, direction: signalSchema.shape.direction,
  entryTime: minute, exitTime: minute, exitAtClose: z.boolean(),
  entryTicks: ticks, initialStopTicks: ticks, exitTicks: ticks,
  lots: z.number().int().positive().optional(),
}).refine(t => t.entryTime <= t.exitTime &&
  (t.direction === "long" ? t.initialStopTicks < t.entryTicks : t.initialStopTicks > t.entryTicks),
  "invalid trade chronology or initial risk");

const signalEvidenceSchema = z.strictObject({
  sourceSha256: hashSchema, fromTime: minute, toTime: minute,
  complete: z.boolean(), signalCount: z.number().int().nonnegative(),
  additionalSignals: z.array(signalSchema).max(5000),
  initial: z.strictObject({
    flat: z.boolean(), pendingOrders: z.number().int().nonnegative(), cooldownUntil: minute,
    priorTradeCount: z.number().int().nonnegative(), recentNetMinor: z.array(z.number().int()).max(100),
  }).optional(),
}).refine(x=>x.fromTime<x.toTime, "invalid signal window");

type Candle = [time: number, open: number, high: number, low: number, close: number];
type HourlyCandle = [...Candle, 60];
const utcSecond=z.number().int().min(0).max(4_102_444_800);
const releaseCalendar=z.strictObject({
  sourceSha256:hashSchema,
  timing:z.enum(["observed","release_time_proxy"]),
  fromTime:utcSecond, toTime:utcSecond,
  releases:z.array(z.strictObject({
    id:signalSchema.shape.id, releasedAt:utcSecond, knownAt:utcSecond,
  })).max(10000),
}).refine(c=>c.fromTime<c.toTime && new Set(c.releases.map(e=>e.id)).size===c.releases.length &&
  c.releases.every(e=>e.releasedAt>=c.fromTime && e.releasedAt<c.toTime && e.knownAt>=e.releasedAt &&
    (c.timing==="observed" || e.knownAt===e.releasedAt)), "invalid event window, ID or availability");
const featureEvidenceSchema = z.strictObject({
  calendar:releaseCalendar.optional(),
  hourly: z.strictObject({
    sourceSha256: hashSchema,
    bars: z.custom<HourlyCandle[]>(v=>Array.isArray(v) && v.length>0 && v.length<=150_000),
  }).optional(),
});

function validateHours(hours: HourlyCandle[], minutes: Candle[], through: number) {
  let prev=-1, j=0;
  for (const bar of hours) {
    if (!Array.isArray(bar) || bar.length!==6 || !bar.every(Number.isSafeInteger)) return "invalid H1 tuple";
    const [time,o,h,l,c,count]=bar;
    if (time<=prev || time%HOUR || time+HOUR>through || count!==60) return "invalid or incomplete H1";
    if (l<1 || h>1e12 || h<Math.max(o,c) || l>Math.min(o,c)) return "invalid H1 range";
    prev=time;
    while (j<minutes.length && minutes[j][0]<time) j++;
    const start=j;
    let high=-Infinity, low=Infinity;
    while (j<minutes.length && minutes[j][0]<time+HOUR) {
      const [t,open,hi,lo,close]=minutes[j++];
      if (hi>h || lo<l || (t===time && o!==open) || (t===time+HOUR-60 && c!==close))
        return "H1 inconsistent with M1";
      high=Math.max(high,hi);
      low=Math.min(low,lo);
    }
    if (j-start===60 && (high!==h || low!==l)) return "H1 inconsistent with full M1 range";
  }
}

const pathLedgerSchema = z.object({
  schemaVersion: z.literal("trade-paths-v1"),
  symbol: symbolSchema,
  sourceId: z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/),
  sourceSha256: hashSchema,
  intervalSeconds: z.literal(60),
  priceBasis: z.enum(["bid", "ask", "mid", "last"]),
  tickSize: z.number().positive().max(1e9),
  confirmedThrough: minute,
  trades: z.array(pathTradeSchema).min(1).max(5000),
  signalEvidence: signalEvidenceSchema.optional(),
  featureEvidence: featureEvidenceSchema.optional(),
  // Validate in one pass, with bounded diagnostics even for large invalid arrays.
  bars: z.custom<Candle[]>(value => Array.isArray(value) && value.length >= 1 && value.length <= 600_000),
}).strict().superRefine((data, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (new Set(data.trades.map(t => t.id)).size !== data.trades.length) return fail("duplicate trade id");
  const boundaries = new Set(data.trades.flatMap(t => [t.entryTime, t.exitTime]));
  const fills = new Map<number, Candle>();
  let previous = -1;
  for (const bar of data.bars) {
    if (!Array.isArray(bar) || bar.length !== 5 || !bar.every(Number.isSafeInteger)) return fail("invalid OHLC tuple");
    const [time, open, high, low, close] = bar;
    if (time <= previous || time % 60 || time >= data.confirmedThrough) return fail("invalid or unconfirmed minute");
    if (low < 1 || high > 1e12 || high < Math.max(open, close) || low > Math.min(open, close)) return fail("invalid OHLC range");
    if (boundaries.has(time)) fills.set(time, bar);
    previous = time;
  }
  const hourly=data.featureEvidence?.hourly;
  if (hourly) {
    const issue=validateHours(hourly.bars,data.bars,data.confirmedThrough);
    if (issue) return fail(issue);
  }
  for (const t of data.trades) {
    if (t.exitTime >= data.confirmedThrough) return fail("unconfirmed trade");
    const entry = fills.get(t.entryTime), exit = fills.get(t.exitTime);
    if (entry && entry[1] !== t.entryTicks) return fail("entry must match the opening tick");
    if (exit && (t.exitAtClose ? exit[4] !== t.exitTicks : t.exitTicks < exit[3] || t.exitTicks > exit[2]))
      return fail("exit inconsistent with the candle");
  }
});
export type PathLedger = z.infer<typeof pathLedgerSchema>;

export function verifyPathArtifact(data: PathLedger, id: string) {
  if (digest(Buffer.from(JSON.stringify(data))) !== id) throw new Error("path artifact mismatch");
}

export class TradePathStore extends ImmutableLedgerStore<PathLedger> {
  constructor(directory = join(resolveBacktestLedgerDirectory(), "trade-paths")) {
    super(directory, pathLedgerSchema);
  }
}

const rLevel = z.number().min(-100).max(100);
const observation = z.object({
  artifactId: hashSchema,
  anchor: z.enum(["entry", "exit", "first_reach"]),
  anchorR: rLevel.positive().optional(),
  delayMinutes: z.number().int().min(0).max(1439).default(0),
  forwardMinutes: z.number().int().min(1).max(1440).optional(),
  offset: z.number().int().min(0).max(4999).default(0),
  limit: z.number().int().min(1).max(100).default(25),
}).strict();
export const tradePathsSchema = observation.extend({
  targetR: z.array(rLevel.positive()).min(1).max(12)
    .refine(levels => new Set(levels).size === levels.length, "duplicate target"),
});
export const barrierOrderSchema = observation.extend({
  takeProfitR: rLevel.positive(), stopR: rLevel,
}).refine(v => v.stopR < v.takeProfitR, "stopR must be below takeProfitR");

type Observation = z.infer<typeof observation>;
type MinuteR = { time: number; open: number; high: number; low: number; close: number };
type Coverage = "complete" | "gap" | "short_tail" | "missing_anchor" | "partial_exit" | "not_active" | "not_reached";

function page<T extends { coverage: Coverage }>(data: PathLedger, q: Observation, rows: T[]) {
  const { trades: _trades, bars: _bars, signalEvidence: _signals, featureEvidence: _features, ...scope } = data;
  const { artifactId, offset, limit, ...parameters } = q;
  const end = offset + limit;
  const coverageCounts: Record<string, number> = {};
  for (const row of rows) coverageCounts[row.coverage] = (coverageCounts[row.coverage] ?? 0) + 1;
  return { artifactId, scope, parameters, coverageCounts, total: rows.length,
    offset, nextOffset: end < rows.length ? end : null, rows: rows.slice(offset, end) };
}

function observe<T>(data: PathLedger, q: Observation,
  measure: (bars: MinuteR[], complete: boolean, anchorTime: number, exitR: number, partial?: MinuteR) => T) {
  verifyPathArtifact(data, q.artifactId);
  if (q.offset >= data.trades.length) throw new Error("offset outside ledger");
  if (q.anchor === "entry" ? q.forwardMinutes !== undefined : q.forwardMinutes === undefined)
    throw new Error("forwardMinutes required only for post-anchor windows");
  if (q.forwardMinutes !== undefined && q.delayMinutes >= q.forwardMinutes) throw new Error("no active minutes");
  if ((q.anchor === "first_reach") !== (q.anchorR !== undefined))
    throw new Error("anchorR required only for first_reach");
  const index = new Map(data.bars.map(bar => [bar[0], bar]));
  const last = data.bars.at(-1)![0];
  let budget = 2_000_000;
  return data.trades.map(t => {
    const side = t.direction === "long" ? 1 : -1;
    const risk = Math.abs(t.entryTicks - t.initialStopTicks);
    const signedR = (price: number) => (price - t.entryTicks) * side / risk;
    const exitR = signedR(t.exitTicks);
    const project = ([time, open, high, low, close]: Candle): MinuteR => ({
      time, open: signedR(open), high: signedR(side === 1 ? high : low),
      low: signedR(side === 1 ? low : high), close: signedR(close),
    });
    const identity = { id: t.id, direction: t.direction, initialRiskTicks: risk, exitR };
    const bars: MinuteR[] = [];
    let partial: MinuteR | undefined;
    const holding = q.anchor === "entry";
    let anchorTime = holding ? t.entryTime : t.exitTime;
    if (q.anchor === "first_reach") {
      // A later touch cannot establish the first touch across a hole in the prefix.
      let reason: Coverage = "not_reached";
      for (let time = t.entryTime; time <= t.exitTime; time += 60) {
        if (--budget < 0) throw new Error("trade path scan limit exceeded");
        const bar = index.get(time);
        if (!bar) { reason = time > last ? "short_tail" : "gap"; break; }
        const candle = project(bar);
        const intrabar = time === t.exitTime && !t.exitAtClose;
        if ((intrabar ? Math.max(candle.open, exitR) : candle.high) >= q.anchorR!) {
          anchorTime = time;
          reason = "complete";
          break;
        }
        if (intrabar && candle.high >= q.anchorR!) reason = "partial_exit";
      }
      if (reason !== "complete") return { ...identity, anchorTime: null, activeFrom: null,
        coverage: reason, observedMinutes: 0, ...measure([], false, 0, exitR) };
    }
    const activeFrom = anchorTime + (q.delayMinutes + (holding ? 0 : 1)) * 60;
    const end = holding ? t.exitTime : anchorTime + q.forwardMinutes! * 60;
    let coverage: Coverage = index.has(anchorTime) ? "complete" : "missing_anchor";
    if (activeFrom > end) coverage = "not_active";
    for (let time = activeFrom; coverage === "complete" && time <= end; time += 60) {
      if (--budget < 0) throw new Error("trade path scan limit exceeded");
      const bar = index.get(time);
      if (!bar) { coverage = time > last ? "short_tail" : "gap"; break; }
      if (holding && time === t.exitTime && !t.exitAtClose) {
        partial = project(bar);
        coverage = "partial_exit";
        break;
      }
      bars.push(project(bar));
    }
    return { ...identity, anchorTime, activeFrom, coverage, observedMinutes: bars.length,
      ...measure(bars, coverage === "complete", anchorTime, exitR, partial) };
  });
}

export function analyzeTradePaths(data: PathLedger, options: z.input<typeof tradePathsSchema>) {
  const q = tradePathsSchema.parse(options);
  const rows = observe(data, q, (bars, complete, anchor, exitR, partial) => {
    let mfeR = 0, maeR = 0, peak = -Infinity, peakTime = 0, maxPullbackR = 0, speed = 0;
    let negative: number | null = null, recoveryMinutes: number | null = null;
    for (const bar of bars) {
      mfeR = Math.max(mfeR, bar.high);
      maeR = Math.max(maeR, -bar.low);
      // Consecutive closes establish time order without assuming an intrabar tick path.
      if (bar.close >= peak) { peak = bar.close; peakTime = bar.time; }
      if (peak - bar.close > maxPullbackR) {
        maxPullbackR = peak - bar.close;
        speed = maxPullbackR * 60 / (bar.time - peakTime);
      }
      if (negative === null && bar.close < 0) negative = bar.time;
      if (negative !== null && recoveryMinutes === null && bar.close >= 0)
        recoveryMinutes = (bar.time - negative) / 60;
    }
    if (!complete) {
      // The final candle may have continued after the fill. Only its open and fill are certain.
      const excursionBounds = partial ? {
        mfeR: [Math.max(mfeR, partial.open, exitR), Math.max(mfeR, partial.high)],
        maeR: [Math.max(maeR, -partial.open, -exitR), Math.max(maeR, -partial.low)],
      } : null;
      return { firstTimes: null, firstMinutes: null, mfeR: null, maeR: null, excursionBounds,
        captureRatio: null, recoveryMinutes: null, maxPullbackR: null, pullbackRPerMinute: null };
    }
    const firstTimes = q.targetR.map(level => bars.find(b => b.high >= level)?.time ?? null);
    return { firstTimes, firstMinutes: firstTimes.map(time => time === null ? null : (time - anchor) / 60),
      mfeR, maeR, recoveryMinutes, maxPullbackR, pullbackRPerMinute: speed, excursionBounds: null,
      captureRatio: q.anchor === "entry" && !q.delayMinutes && mfeR > 0 ? exitR / mfeR : null };
  });
  const valid = rows.filter(r => r.firstTimes !== null);
  const targets = q.targetR.map((targetR, i) => {
    const hits = valid.filter(r => r.firstTimes![i] !== null).length;
    return { targetR, hits, denominator: valid.length, rate: valid.length ? hits / valid.length : null };
  });
  return { ...page(data, q, rows), targets };
}

/** Direction-adjusted units (ticks or R). An opening print precedes both extremes. */
export function firstBarrier(open:number, high:number, low:number, target:number, stop:number) {
  if (open >= target) return "tp_first";
  if (open <= stop) return "sl_first";
  if (high >= target) return low <= stop ? "ambiguous" : "tp_first";
  return low <= stop ? "sl_first" : "neither";
}

export function analyzeBarrierOrder(data: PathLedger, options: z.input<typeof barrierOrderSchema>) {
  const q = barrierOrderSchema.parse(options);
  const counts = { tp_first: 0, sl_first: 0, ambiguous: 0, neither: 0, insufficient: 0 };
  const rows = observe(data, q, (bars, complete, _anchor, exitR, partial) => {
    function result(outcome: keyof typeof counts, firstTime: number | null = null, openThroughR: number | null = null) {
      counts[outcome]++;
      return { outcome, firstTime, openThroughR };
    }
    for (let i = 0; i < bars.length + (partial ? 1 : 0); i++) {
      const bar = bars[i] ?? partial!;
      const hit = firstBarrier(bar.open,bar.high,bar.low,q.takeProfitR,q.stopR);
      if (hit === "neither") continue;
      if (bar.open >= q.takeProfitR || bar.open <= q.stopR) return result(hit,bar.time,bar.open);
      // A partial candle's extremes may both be after the exit.
      if (bar === partial && exitR < q.takeProfitR && exitR > q.stopR) return result("insufficient");
      return result(hit,bar.time);
    }
    return result(complete || partial ? "neither" : "insufficient");
  });
  const tpFirstBounds = { minimum: counts.tp_first, maximum: counts.tp_first + counts.ambiguous,
    denominator: rows.length - counts.insufficient };
  return { ...page(data, q, rows), counts, tpFirstBounds };
}


const HOUR = 3600;
export const tradeFeaturesSchema = z.strictObject({
  artifactId: hashSchema,
  pipTicks: ticks,
  timeZone: z.enum(["America/New_York","Asia/Tokyo","Europe/London","UTC"]).default("America/New_York"),
  offset: observation.shape.offset,
  limit: z.number().int().min(1).max(50).default(20),
});

// Sorted, unique UTC grid. Only a complete bucket can have exactly width/step observations.
function completedBars(bars: Candle[], step: number, width: number) {
  const out: Candle[] = [];
  for (let i=0; i<bars.length;) {
    const [time,open,high,low] = bars[i];
    const end = (Math.floor(time/width)+1)*width;
    let h=high, l=low, j=i+1;
    while (j<bars.length && bars[j][0]<end) {
      h=Math.max(h,bars[j][2]);
      l=Math.min(l,bars[j][3]);
      j++;
    }
    if ((j-i)*step===width) out.push([time,open,h,l,bars[j-1][4]]);
    i=j;
  }
  return out;
}

function indicators(bars: Candle[], width: number) {
  const index = new Map<number,number>();
  let atr=0, ema=0;
  const values=bars.map(([time,,high,low,close],i)=>{
    const prev=bars[i-1]?.[4] ?? close;
    const tr=Math.max(prev,high)-Math.min(prev,low);
    atr=i===0 ? tr : (13*atr+tr)/14;
    ema=i===0 ? close : ema+(close-ema)*2/21;
    const closedAt=time+width;
    index.set(closedAt,i);
    return {closedAt,tr,atr,ema};
  });
  return {index,values,bars};
}

function hourlyFeatures(series: ReturnType<typeof indicators>, i:number, side:number, pip:number) {
  const {values,bars}=series;
  const [,o,h,l,c]=bars[i], range=h-l;
  const {closedAt,atr}=values[i];
  const prior=i>=17 ? values[i-4] : null;
  const sumTR=(end:number)=>values.slice(end-24,end).reduce((sum,x)=>sum+x.tr,0);
  const base=i>=47 ? sumTR(i-23) : 0;
  const upper=range ? (h-Math.max(o,c))/range : null;
  const lower=range ? (Math.min(o,c)-l)/range : null;
  return {closedAt,atrPips:i>=13 ? atr/pip : null,atrBaseTime:prior?.closedAt ?? null,
    atrChangePct:prior?.atr ? (atr/prior.atr-1)*100 : null,
    rangeRatio:base ? sumTR(i+1)/base : null,rangeFrom:bars[i-47]?.[0] ?? null,
    bodyRatio:range ? Math.abs(c-o)/range : null,upperWickRatio:upper,lowerWickRatio:lower,
    adverseWickRatio:side===1 ? lower : upper};
}

function confirmedStructure(series: ReturnType<typeof indicators>, i:number, nextOpen:number|undefined) {
  // Match the structure tool's 299 closed bars and a successor opening, without its extremes.
  if (i<298 || nextOpen===undefined) return null;
  const bars=series.bars.slice(i-298,i+1).map(([time,open,high,low,close])=>({
    time,timeIso:new Date(time*1000).toISOString(),open,high,low,close,volume:null,
  }));
  const time=series.values[i].closedAt;
  const next={time,timeIso:new Date(time*1000).toISOString(),
    open:nextOpen,high:nextOpen,low:nextOpen,close:nextOpen,volume:null};
  const {pivots}=findConfirmedPivots(bars,[...bars,next],{left_bars:3,right_bars:3});
  const {swings,state,quality_issues}=buildSwingStructure(pivots,bars);
  if (quality_issues.includes("insufficient_swings_for_trend_classification")) return null;
  return {state,fromTime:bars[0].time,lastConfirmedAt:Date.parse(swings.at(-1)!.confirmed_at)/1000};
}

function emaFeatures(series: ReturnType<typeof indicators>, i:number, width:number,
  price:number, side:number, pip:number) {
  const {ema,closedAt}=series.values[i];
  const prev=series.values[i-1];
  if (i<20 || closedAt-prev.closedAt!==width) return null;
  return {closedAt,previousClosedAt:prev.closedAt,emaTicks:ema,
    slopePips:side*(ema-prev.ema)/pip,deviationPct:side*(price/ema-1)*100};
}

function releaseLookup(calendar: z.infer<typeof releaseCalendar>|undefined) {
  // Most recent publication first, then stable ID order for simultaneous releases.
  const releases=[...calendar?.releases ?? []].sort((a,b)=>
    b.releasedAt-a.releasedAt || (a.id<b.id ? -1 : 1));
  return (asOf:number)=>{
    if (!calendar) return {eventStatus:"unavailable",lastRelease:null};
    if (asOf<calendar.fromTime || asOf>=calendar.toTime) return {eventStatus:"outside_window",lastRelease:null};
    const event=releases.find(e=>e.knownAt<=asOf);
    return event ? {eventStatus:"known",lastRelease:{...event,elapsedSeconds:asOf-event.releasedAt}}
      : {eventStatus:"no_known_release",lastRelease:null};
  };
}

export function analyzeTradeFeatures(data: PathLedger, raw: z.input<typeof tradeFeaturesSchema>) {
  const {artifactId,offset,limit,...settings}=tradeFeaturesSchema.parse(raw);
  verifyPathArtifact(data,artifactId);
  if (offset>=data.trades.length) throw Error("offset outside ledger");
  const method="entry_features_v1";
  const runSha256=digest(Buffer.from(JSON.stringify({method,artifactId,settings})));
  const formatter=new Intl.DateTimeFormat("en-GB",{timeZone:settings.timeZone,hour:"2-digit",hourCycle:"h23"});
  const hourly=data.featureEvidence?.hourly;
  const calendar=data.featureEvidence?.calendar;
  const releaseAt=releaseLookup(calendar);
  const hours=hourly ? hourly.bars.map(([t,o,h,l,c]):Candle=>[t,o,h,l,c]) : completedBars(data.bars,60,HOUR);
  const h1=indicators(hours,HOUR);
  const h4=indicators(completedBars(h1.bars,HOUR,4*HOUR),4*HOUR);
  const openings=new Map(data.bars.map(b=>[b[0],b[1]]));
  const end=offset+limit;
  const rows=data.trades.slice(offset,end).map(t=>{
    const asOf=t.entryTime, side=t.direction==="long" ? 1 : -1;
    const i=h1.index.get(Math.floor(asOf/HOUR)*HOUR);
    const j=h4.index.get(Math.floor(asOf/(4*HOUR))*4*HOUR);
    const base={id:t.id,asOf,direction:t.direction,localHour:Number(formatter.format(asOf*1000)),...releaseAt(asOf)};
    if (!openings.has(asOf)) return {...base,status:"missing_entry",missing:["entry_open"],h1:null,h4:null};
    const one=i===undefined ? null : {...hourlyFeatures(h1,i,side,settings.pipTicks),
      structure:confirmedStructure(h1,i,openings.get(h1.values[i].closedAt)),
      ema20:emaFeatures(h1,i,HOUR,t.entryTicks,side,settings.pipTicks)};
    const four=j===undefined ? null : {closedAt:h4.values[j].closedAt,
      ema20:emaFeatures(h4,j,4*HOUR,t.entryTicks,side,settings.pipTicks)};
    const missing:string[]=[];
    if (!one) missing.push("h1_bar");
    else {
      if (!one.ema20) missing.push("h1_ema20");
      if (!one.structure) missing.push("h1_structure");
      if (one.rangeRatio===null) missing.push("range_ratio");
      if (one.bodyRatio===null) missing.push("candle_ratios");
      if (one.atrPips===null) missing.push("atr14");
      if (one.atrChangePct===null) missing.push("atr_change");
    }
    if (!four) missing.push("h4_bar");
    else if (!four.ema20) missing.push("h4_ema20");
    return {...base,status:missing.length ? "partial" : "complete",missing,h1:one,h4:four};
  });
  return {method,artifactId,runSha256,settings,symbol:data.symbol,sourceSha256:data.sourceSha256,
    hourlySourceSha256:hourly?.sourceSha256 ?? null,
    calendar:calendar ? {sourceSha256:calendar.sourceSha256,timing:calendar.timing,
      fromTime:calendar.fromTime,toTime:calendar.toTime} : null,
    priceBasis:data.priceBasis,tickSize:data.tickSize,total:data.trades.length,offset,
    nextOffset:end<data.trades.length ? end : null,rows};
}
