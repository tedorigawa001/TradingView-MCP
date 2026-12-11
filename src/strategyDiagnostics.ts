import { isScheduledSessionBreak } from "./tradingSessionCalendar.js";
import type { TradingView } from "./tradingview.js";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { readStudyIdentity, studyTargetSchema, validateDiagnosticState, type StudyReader } from "./forwardTestLedger.js";

export const diagnosticSchema = studyTargetSchema.extend({
  resolution: z.union([studyTargetSchema.shape.resolution, z.enum(["1D", "1W"])]),
  mode: z.enum(["Realtime", "Validation"]),
  expected_inputs_sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
type Args = z.infer<typeof diagnosticSchema>;
const fields = [
  "close_ms", "end_ms", "mode", "balance", "position", "cooldown_minutes",
  "continuity_id", "entry_ms", "entry_price", "initial_r", "stop_loss", "take_profit",
  "pending_units", "pending_due_ms", "cooldown_until_ms",
  "entry_allowed", "reason", "calendar_valid", "calendar_until_ms", "ledger_consistent",
] as const;
export const diagnosticTitles = Object.freeze(fields.map(k => "MCP1." + k));
const reasons = [
  "eligible", "position_open", "pending_order", "cooldown", "event_window", "calendar_unavailable",
  "ledger_mismatch", "insufficient_margin", "below_minimum_size", "data_gap", "no_signal", "manual_hold",
] as const;
function requireValid(ok: unknown, code: string): asserts ok {
  if (!ok) throw new Error("diagnostics_" + code);
}

type DiagnosticReader = StudyReader & Partial<Pick<TradingView, "getTradingSessionMetadata">>;

async function sample(tv: DiagnosticReader, args: Args, now: number) {
  const { mode, expected_inputs_sha256, ...target } = args;
  const identity = await readStudyIdentity(tv, target, mode);
  requireValid(!expected_inputs_sha256 || expected_inputs_sha256 === identity.binding.inputs_sha256, "inputs_changed");
  const studies = await tv.getIndicatorValues({
    studyId: target.study_id, chartIndex: target.chart_index, count: 2, plotTitles: [...diagnosticTitles], requireUniqueTitles: true,
  });
  const v = studies[0];
  requireValid(studies.length === 1 && v.id === target.study_id && !v.error && v.hasError === false &&
    v.plots.length === fields.length && diagnosticTitles.every(name => v.plots.some(p => p.title === name)) &&
    v.bars.length === 2, "missing_schema");
  const [closed, forming] = v.bars;
  const open = closed.time * 1000, current = forming.time * 1000;
  const end = forming.values["MCP1.end_ms"];
  const close = closed.values["MCP1.close_ms"];
  requireValid(Number.isSafeInteger(open) && open > 0 && Number.isSafeInteger(current) &&
    forming.time === identity.latest && forming.values["MCP1.close_ms"] === null &&
    typeof end === "number" && Number.isSafeInteger(end) && current <= now && now < end &&
    typeof close === "number" && Number.isSafeInteger(close) && open < close && close <= current &&
    closed.values["MCP1.end_ms"] === close, "bar_boundary");
  // Calendar bars can include a DST transition. Their actual end comes from Pine, never from adding 24 h.
  const maxLength = target.resolution === "1W" ? 169 * 3600000 : target.resolution === "1D" ? 25 * 3600000 :
    Number(target.resolution) * 60000;
  requireValid(end - current <= maxLength && close - open <= maxLength, "bar_length");
  const values = fields.map(name => closed.values["MCP1." + name]);
  requireValid(values.every(v => v === null || (typeof v === "number" && Number.isFinite(v))), "invalid_value");
  const data = Object.fromEntries(fields.map((k, i) => [k, values[i]])) as Record<typeof fields[number], number | null>;
  requireValid(data.mode === (mode === "Realtime" ? 1 : 0), "mode_mismatch");
  const calendarBar = target.resolution === "1D" || target.resolution === "1W";
  const session = close !== current && calendarBar && tv.getTradingSessionMetadata ?
    await tv.getTradingSessionMetadata(target.chart_index) : null;
  return { identity, open, close, current, end, data, session };
}

function interpret(s: Awaited<ReturnType<typeof sample>>, at: number) {
  const { mode, end_ms, entry_allowed, reason, calendar_valid, calendar_until_ms, ledger_consistent,
    balance, position, cooldown_minutes, close_ms, ...checkpoint } = s.data;
  for (const flag of [entry_allowed, calendar_valid, ledger_consistent]) {
    requireValid(flag === 0 || flag === 1 || flag === null, "invalid_flag");
  }
  requireValid(reason === null || (Number.isInteger(reason) && reason >= 0 && reason < reasons.length), "unknown_reason");
  requireValid(calendar_until_ms === null || (Number.isSafeInteger(calendar_until_ms) && calendar_until_ms > 0), "invalid_expiry");
  const holds: string[] = [];
  if (balance === null || position === null || cooldown_minutes === null || checkpoint.continuity_id === null ||
    checkpoint.pending_units === null || checkpoint.cooldown_until_ms === null) holds.push("missing_state");
  validateDiagnosticState({ close_ms: s.close, position, cooldown_minutes }, checkpoint);
  if (entry_allowed === null || reason === null) holds.push("missing_decision");
  if (ledger_consistent !== 1) holds.push(ledger_consistent === 0 ? "ledger_mismatch" : "ledger_unknown");
  if (calendar_valid !== 1 || calendar_until_ms === null) holds.push("calendar_unverified");
  if (calendar_until_ms !== null && calendar_until_ms <= at) holds.push("calendar_expired");
  const target = s.identity.binding.target;
  if (s.current !== s.close && !(s.session && isScheduledSessionBreak(s.session, target.symbol,
    target.resolution, target.chart_index, s.close, s.current))) holds.push("non_adjacent_bars");
  if (entry_allowed !== null && reason !== null && ((entry_allowed === 1) !== (reason === 0))) {
    holds.push("decision_conflict");
  }
  if ((entry_allowed === 1 && (position !== 0 || checkpoint.pending_units !== 0 || cooldown_minutes !== 0)) ||
    (reason === 1 && position === 0) || (reason === 2 && checkpoint.pending_units === 0) ||
    (reason === 3 && cooldown_minutes === 0) ||
    (reason === 5 && calendar_valid === 1 && calendar_until_ms !== null && calendar_until_ms > at) ||
    (reason === 6 && ledger_consistent === 1)) {
    holds.push("state_conflict");
  }
  return {
    schema: "MCP1", status: holds.length ? "held" : "observed", holds, as_of_ms: at,
    ...s.identity.binding, mode: mode === 1 ? "Realtime" : "Validation",
    bar_open_ms: s.open, close_ms: end_ms, next_open_ms: s.current, next_close_ms: s.end,
    balance, position, cooldown_minutes, ...checkpoint,
    reported_entry_allowed: entry_allowed === null ? null : entry_allowed === 1,
    reason: reason === null ? null : reasons[reason],
    calendar_valid: calendar_valid === null ? null : calendar_valid === 1, calendar_until_ms,
    ledger_consistent: ledger_consistent === null ? null : ledger_consistent === 1,
    execution_authorized: false,
  };
}

/** Read-only. A Pine gate describes the preceding close, never permission to submit an order. */
export async function getStrategyDiagnostics(tv: DiagnosticReader, input: z.input<typeof diagnosticSchema>, clock = Date.now) {
  const args = diagnosticSchema.parse(input);
  const start = clock();
  const a = await sample(tv, args, start);
  const b = await sample(tv, args, start);
  requireValid(isDeepStrictEqual(a, b), "changed_during_read");
  const final = await readStudyIdentity(tv, a.identity.binding.target, args.mode);
  requireValid(isDeepStrictEqual(a.identity, final), "changed_during_read");
  const at = clock();
  requireValid(at >= start && at < a.end, "clock_or_bar_changed");
  return interpret(a, at);
}
