import { createHash } from "node:crypto";
import { z } from "zod";

const count = z.number().int().min(0).max(500);
const ms = z.number().int().positive().max(8640000000000000);
const quantity = z.number().int().positive().safe();
const metric = z.number().finite().nullable();
const side = z.object({
  time: ms, timeIso: z.string().datetime().optional(), price: z.number().finite().positive(),
  label: z.string().max(256).nullable().optional(),
});
// Preserve the order of normalized fields used to hash get_strategy_trade_ledger.
const trade = z.object({
  reportIndex: count, number: metric.optional(), direction: z.enum(["long", "short"]),
  status: z.enum(["closed", "open"]), entry: side, exit: side.nullable(),
  durationMilliseconds: metric.optional(), profit: metric, profitPercent: metric.optional(),
  cumulativeProfit: metric.optional(), quantity, commission: metric,
  commissionPercent: metric.optional(), runUp: metric.optional(), runUpPercent: metric.optional(),
  drawDown: metric.optional(), drawDownPercent: metric.optional(),
});
const ledger = z.object({
  symbol: z.string().min(1).max(100), timeframe: z.string().regex(/^[1-9]\d{0,3}[DWM]?$/),
  pineId: z.string().regex(/^USER;\w{8,64}$/), pineVersion: z.string().regex(/^\d{1,6}(\.\d{1,3})?$/),
  inputs: z.array(z.object({
    id: z.string().min(1).max(128), name: z.string().max(256).optional(),
    value: z.union([z.string().max(1024), z.boolean(), z.number().finite(), z.null()]),
  })).min(1).max(256),
  currency: z.string().min(1).max(12), initialCapital: z.number().positive().finite(),
  dateRange: z.object({ from: z.string().datetime(), to: z.string().datetime() }),
  totalTrades: count, availableTrades: count, complete: z.literal(true),
  countMatchesSummary: z.literal(true), trades: z.array(trade).max(500),
  splitEntries: z.array(z.object({ entryTime: ms, originalQuantity: quantity })).max(250).optional(),
  // Optional independently reported realized state after all exits at a timestamp.
  checkpoints: z.array(z.object({ time: ms, balance: z.number().finite(), maxDrawdown: z.number().finite().nonnegative() })).max(500).optional(),
});
export const reconciliationSchema = z.strictObject({
  moneyDecimals: z.number().int().min(0).max(8),
  internal: ledger,
  tester: ledger.extend({
    summary: z.object({ netProfit: metric.optional(), commissionPaid: metric.optional() }).optional(),
    initialCapital: ledger.shape.initialCapital.nullable(),
    schemaVersion: z.literal("1.0"), ledgerId: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    strategy: z.string().max(512).nullable(), studyId: z.string().min(1).max(128),
    offset: z.literal(0), nextOffset: z.null(), returned: count, qualityIssues: z.array(z.string()).max(0),
  }),
  python: ledger,
});
type Input = z.infer<typeof reconciliationSchema>;
type Ledger = z.infer<typeof ledger>;
type Row = Ledger["trades"][number];
const sources = ["internal", "tester", "python"] as const;
type Source = typeof sources[number];
const digest = (value: unknown) => "sha256:" + createHash("sha256").update(JSON.stringify(value)).digest("hex");

function testerId(t: Input["tester"]) {
  const { strategy, symbol, timeframe, pineId, pineVersion, inputs, currency, initialCapital, dateRange, totalTrades, trades } = t;
  return digest({ strategy, symbol, timeframe, pineId, pineVersion, inputs, currency, initialCapital, dateRange, totalTrades, trades });
}

class Hold extends Error {}
function requireEvidence(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Hold(reason);
}
function withTesterCapital(t: Input["tester"]): Ledger {
  const fields = t.inputs.filter(i => i.name?.trim().toLowerCase() === "initial capital");
  const initialCapital = t.initialCapital ?? fields[0]?.value;
  requireEvidence(typeof initialCapital === "number" && initialCapital > 0 && fields.length <= 1 &&
    (!fields.length || fields[0].value === initialCapital), "unverified_initial_capital");
  return { ...t, initialCapital };
}
function scope(l: Ledger) {
  const inputs = l.inputs.map(({ id, value }) => ({ id, value })).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  requireEvidence(new Set(inputs.map(i => i.id)).size === inputs.length, "duplicate_input");
  return digest([l.symbol, l.timeframe, l.pineId, l.pineVersion, l.currency, l.initialCapital,
    Date.parse(l.dateRange.from), Date.parse(l.dateRange.to), inputs]);
}

type Event = {
  time: number; entryTime: number; kind: "entry" | "exit";
  values: Record<string, unknown>;
};
type Fill = { price: number; quantity: number; net: number; fee: number };
function safe(n: number) {
  requireEvidence(Number.isSafeInteger(n), "unsafe_arithmetic");
  return n;
}

// A safe integer in minor units can still lose a cent when expressed as a currency amount.
function currencyAmount(minor: number, scale: number) {
  const amount = minor / scale;
  requireEvidence(Math.round(amount * scale) === minor &&
    (minor - 1) / scale !== amount && (minor + 1) / scale !== amount, "amount_precision");
  return amount;
}

function amountUnits(amount: number | null, scale: number, arithmeticError = 0) {
  requireEvidence(amount !== null, "missing_amount");
  const scaled = amount * scale;
  const minor = safe(Math.round(scaled));
  // Allow cancellation noise in FX price arithmetic, capped in minor currency units.
  // Scaling can itself round away a difference. Check against the original value.
  const restored = currencyAmount(minor, scale);
  const tolerance = Math.min(1e-4 / scale, Math.max(1e-8 / scale, arithmeticError));
  requireEvidence(restored === amount || (minor !== 0 && Math.abs(amount - restored) <= tolerance), "amount_precision");
  return minor;
}

// Only extend row tolerance when the supplied fills reproduce the reported net
// in account currency. A large quantity alone is not evidence for rounding a fee.
function fillRoundoff(row: Row, exitPrice: number) {
  if (row.profit === null || row.commission === null) return 0;
  const gross = (exitPrice - row.entry.price) * row.quantity * (row.direction === "long" ? 1 : -1);
  const net = gross - row.commission;
  const error = Number.EPSILON * ((exitPrice + row.entry.price) * row.quantity + Math.abs(row.commission));
  return Number.isFinite(error) && Math.abs(row.profit - net) <= error ? error : 0;
}

function normalize(l: Ledger, scale: number) {
  const units = (amount: number | null) => amountUnits(amount, scale);
  const currency = (minor: number) => currencyAmount(minor, scale);
  const start = Date.parse(l.dateRange.from), end = Date.parse(l.dateRange.to);
  requireEvidence(start <= end && l.trades.length > 0, "empty_or_invalid_period");
  const closed = l.trades.filter(t => t.status === "closed");
  requireEvidence(l.trades.length === l.availableTrades && closed.length === l.totalTrades, "incomplete_ledger");
  const groups = new Map<number, Row[]>();
  const splits = new Map((l.splitEntries ?? []).map(s => [s.entryTime, s.originalQuantity]));
  const states = new Map((l.checkpoints ?? []).map(s => [s.time, s]));
  requireEvidence(splits.size === (l.splitEntries?.length ?? 0) && states.size === (l.checkpoints?.length ?? 0), "duplicate_annotation");
  let lastExit = -Infinity;
  for (const [i, row] of l.trades.entries()) {
    requireEvidence(row.reportIndex === i, "row_sequence");
    for (const s of [row.entry, row.exit]) {
      if (s) requireEvidence(s.time >= start && s.time <= end &&
        (!s.timeIso || Date.parse(s.timeIso) === s.time), "invalid_fill_time");
    }
    if (row.status === "closed") {
      requireEvidence(row.exit && row.exit.time >= row.entry.time && row.exit.time >= lastExit, "exit_order");
      lastExit = row.exit.time;
    } else requireEvidence(!row.exit && i === l.trades.length - 1, "invalid_open_position");
    const group = groups.get(row.entry.time) ?? [];
    group.push(row);
    groups.set(row.entry.time, group);
  }

  const events: Event[] = [];
  let priorEnd = -Infinity;
  for (const [entryTime, rows] of groups) {
    const first = rows[0];
    requireEvidence(entryTime >= priorEnd && rows.every(r =>
      r.direction === first.direction && r.entry.price === first.entry.price && r.entry.label === first.entry.label), "ambiguous_entry");
    const size = rows.reduce((n, r) => safe(n + r.quantity), 0);
    if (rows.length > 1) {
      requireEvidence(splits.get(entryTime) === size, "unverified_split");
      splits.delete(entryTime);
    }
    events.push({ time: entryTime, entryTime, kind: "entry",
      values: { direction: first.direction, price: first.entry.price, quantity: size } });
    priorEnd = rows[rows.length - 1].exit?.time ?? Infinity;
  }
  requireEvidence(!splits.size, "unused_split");

  const initial = units(l.initialCapital);
  requireEvidence(initial > 0, "amount_precision");
  let balance = initial, peak = initial, maxDD = 0, maxDDPercent = 0, fees = 0;
  let checkpointCount = 0;
  let absoluteNet = 0, absoluteFees = 0, netResidual = 0, feeResidual = 0;
  // Accumulated roundoff from summing floats plus the observed row normalization residuals.
  const netError = (count: number, initialMagnitude = 0) =>
    netResidual + Number.EPSILON * (count + 1) * (absoluteNet + initialMagnitude);
  for (let i = 0; i < closed.length;) {
    const time = closed[i].exit!.time;
    const byEntry = new Map<number, Map<number, Fill>>();
    // Book the entire timestamp before measuring realized equity. Report rows
    // with identical exit times cannot establish the intrabar price path.
    while (i < closed.length && closed[i].exit!.time === time) {
      const row = closed[i++], price = row.exit!.price;
      const fills = byEntry.get(row.entry.time) ?? new Map<number, Fill>();
      const fill = fills.get(price) ?? { price, quantity: 0, net: 0, fee: 0 };
      const net = amountUnits(row.profit, scale, fillRoundoff(row, price)), fee = units(row.commission);
      absoluteNet += Math.abs(row.profit!);
      absoluteFees += Math.abs(row.commission!);
      netResidual += Math.abs(row.profit! - net / scale);
      feeResidual += Math.abs(row.commission! - fee / scale);
      fill.quantity = safe(fill.quantity + row.quantity);
      fill.net = safe(fill.net + net);
      fill.fee = safe(fill.fee + fee);
      fills.set(price, fill);
      byEntry.set(row.entry.time, fills);
      balance = safe(balance + net);
      fees = safe(fees + fee);
    }
    peak = Math.max(peak, balance);
    maxDD = Math.max(maxDD, safe(peak - balance));
    maxDDPercent = Math.max(maxDDPercent, (peak - balance) / peak * 100);
    const checkpoint = states.get(time);
    const reported = closed[i - 1].cumulativeProfit;
    const errors: string[] = [];
    if (reported != null && amountUnits(reported, scale, netError(i)) !== safe(balance - initial)) errors.push("cumulativeProfit");
    if (checkpoint) {
      if (amountUnits(checkpoint.balance, scale, netError(i, l.initialCapital)) !== balance) errors.push("balance");
      if (amountUnits(checkpoint.maxDrawdown, scale, 2 * netError(i, l.initialCapital)) !== maxDD) errors.push("maxDrawdown");
      states.delete(time);
      checkpointCount++;
    }
    const finalEntry = Math.max(...byEntry.keys());
    for (const [entryTime, fills] of byEntry) {
      const exits = [...fills.values()].sort((a,b) => a.price - b.price);
      events.push({ time, entryTime, kind: "exit", values: {
        prices: exits.map(f => f.price), quantities: exits.map(f => f.quantity),
        commission: exits.map(f => currency(f.fee)), netProfit: exits.map(f => currency(f.net)),
        ...(entryTime === finalEntry ? { balance: currency(balance), maxDrawdown: currency(maxDD),
          stateErrors: errors, ...(errors.length ? { reported: { checkpoint, cumulativeProfit: reported } } : {}) } : {}),
      } });
    }
  }
  requireEvidence(!states.size, "unmatched_checkpoint");
  const open = l.trades.at(-1)!;
  return { events, reportError: { net: netError(closed.length),
    fee: feeResidual + Number.EPSILON * (closed.length + 1) * absoluteFees }, summary: { entries: groups.size, closedRows: closed.length,
    openQuantity: open.status === "open" ? open.quantity : 0, commission: currency(fees),
    netProfit: currency(safe(balance - initial)), balance: currency(balance),
    maxDrawdown: currency(maxDD), maxDrawdownPercent: maxDDPercent, checkpointCount } };
}

const key = (e: Event) => JSON.stringify([e.time, e.entryTime, e.kind]);
export function reconcileStrategyLedgers(input: Input) {
  const safety = { execution_authorized: false, cause_confirmed: false, basis: "realized_at_exit_timestamp" };
  const parsed = reconciliationSchema.safeParse(input);
  if (!parsed.success) return { ...safety, status: "held", reason: "invalid_or_incomplete_input" };
  const data = parsed.data;
  let source: Source | undefined;
  try {
    requireEvidence(data.tester.returned === data.tester.availableTrades && testerId(data.tester) === data.tester.ledgerId, "tester_identity");
    const tester = withTesterCapital(data.tester);
    const expected = scope(tester);
    const timeline = new Map<string, Event>();
    const series = new Map<Source, Map<string, Event>>();
    const summaries: Partial<Record<Source, ReturnType<typeof normalize>["summary"]>> = {};
    let reportError = { net: 0, fee: 0 };
    for (const name of sources) {
      source = name;
      const current = name === "tester" ? tester : data[name];
      requireEvidence(scope(current) === expected, "scope_mismatch");
      const normalized = normalize(current, 10 ** data.moneyDecimals);
      const { events, summary } = normalized;
      if (name === "tester") reportError = normalized.reportError;
      summaries[name] = summary;
      const map = new Map(events.map(e => [key(e), e]));
      series.set(name, map);
      for (const [id, event] of map) timeline.set(id, event);
    }
    const evidence = { ...safety, summaries, testerLedgerId: data.tester.ledgerId, inputDigest: digest(data),
      reportedStatesComplete: sources.every(name => {
        const times = new Set(data[name].trades.flatMap(row => row.exit ? [row.exit.time] : []));
        return times.size > 0 && times.size === summaries[name]!.checkpointCount;
      }) };
    const ordered = [...timeline.values()].sort((a,b) => a.time - b.time || a.entryTime - b.entryTime ||
      Number(a.kind === "exit") - Number(b.kind === "exit"));
    for (const [index, event] of ordered.entries()) {
      const values = sources.map(name => series.get(name)!.get(key(event))?.values ?? null);
      // If another ledger has an extra later exit in this timestamp, compare
      // the common fills first. Its end-of-timestamp balance is not yet due.
      const compareState = values.every(v => v && "balance" in v);
      const fields = values.includes(null) ? ["unmatched"] : [...new Set(values.flatMap(v => Object.keys(v!)))].filter(field => {
        if (!compareState && ["balance", "maxDrawdown", "stateErrors", "reported"].includes(field)) return false;
        return new Set(values.map(v => JSON.stringify(v![field]))).size > 1 ||
          (field === "stateErrors" && values.some(v => (v![field] as string[] | undefined)?.length));
      });
      if (fields.length) return { ...evidence, status: "different", matchedEvents: index,
        firstDifference: { time: event.time, entryTime: event.entryTime, kind: event.kind, fields,
          observations: Object.fromEntries(sources.map((name,i) => [name, values[i]])) } };
    }
    const totals = summaries.tester!;
    source = "tester";
    const report = data.tester.summary;
    const units = (amount: number, error = 0) => amountUnits(amount, 10 ** data.moneyDecimals, error);
    const fields: string[] = [];
    if (report?.netProfit != null && units(report.netProfit, reportError.net) !== units(totals.netProfit)) fields.push("netProfit");
    // With an open position the report can already include its opening fee.
    if (!totals.openQuantity && report?.commissionPaid != null && units(report.commissionPaid, reportError.fee) !== units(totals.commission))
      fields.push("commissionPaid");
    if (fields.length) return { ...evidence, status: "different", matchedEvents: ordered.length,
      firstDifference: { kind: "tester_summary", time: Date.parse(tester.dateRange.to), fields,
        reported: report, derived: { netProfit: totals.netProfit, commissionPaid: totals.commission } } };
    return { ...evidence, status: "matched", matchedEvents: ordered.length, firstDifference: null };
  } catch (err) {
    if (!(err instanceof Hold)) throw err;
    return { ...safety, status: "held", reason: err.message, source };
  }
}
