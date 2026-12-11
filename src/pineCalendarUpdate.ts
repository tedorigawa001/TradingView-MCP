import { createHash } from "node:crypto";
import { z } from "zod";
import { IMPORTANCE_LEVELS, type EconomicCalendar, type ImportanceLevel } from "./calendar.js";
import { hashPineSource, withPineSaveHashes } from "./pineHashes.js";
import type { TradingView } from "./tradingview.js";

export const calendarDigest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const calendarUpdateSchema = z.strictObject({
  pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
  version: z.string().regex(/^[0-9]{1,6}(\.[0-9]{1,3})?$/),
  source_sha256: calendarDigest,
  new_script_name: z.string().trim().min(1).max(100),
  prune_before_window: z.literal(true).optional(),
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
});

type Request = z.infer<typeof calendarUpdateSchema>;
type Reader = Pick<TradingView, "getPineSource">;
type Feed = Pick<EconomicCalendar, "getEvents">;
type Row = { key: string; time: number };
type Change = { key: string; status: "added" | "advanced" | "postponed" | "unconfirmed" | "pruned"; previous: number | null; scheduled: number | null };
const begin = "// MCP_CALENDAR_V1 ";
const end = "// END_MCP_CALENDAR_V1";
const arrayLine = "var array<int> mcpCalendarTimes = array.new_int()";
const barsLine = "if barstate.isfirst";
const timeLimit = 253402300799999;

function timestamp(ms: number) {
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > timeLimit) throw new Error("invalid calendar timestamp");
  return ms;
}

function readBlock(source: string) {
  // Leave all source outside the block byte-for-byte intact, including line endings.
  const pattern = /^\/\/ MCP_CALENDAR_V1 ([A-Z,]+) (low|medium|high)\r?$(?:\n)([\s\S]*?)^\/\/ END_MCP_CALENDAR_V1(?=\r?$)/m;
  const match = pattern.exec(source);
  if (!match || source.split(begin).length !== 2 || source.split(end).length !== 2) {
    throw new Error("expected one managed MCP_CALENDAR_V1 block");
  }
  const countries = match[1].split(",");
  if (countries.length > 30 || new Set(countries).size !== countries.length ||
      countries.some(code => !/^[A-Z]{2}$/.test(code))) throw new Error("invalid calendar countries");
  const lines = match[3].trimEnd().split(/\r?\n/);
  const expiry = /^int mcpCalendarUntilMs = (\d+)$/.exec(lines[0]);
  if (!expiry || lines[1] !== arrayLine || lines[2] !== barsLine || lines.length < 4 || lines.length > 1003) {
    throw new Error("unsupported calendar declarations");
  }
  const until = timestamp(Number(expiry[1]));
  const rows = new Map<string, number>();
  for (const line of lines.slice(3)) {
    const row = /^    array\.push\(mcpCalendarTimes, (\d+)\) \/\/ ([A-Z]{2})\/([\w.-]{1,100})$/.exec(line);
    if (!row || !countries.includes(row[2])) throw new Error("unsupported calendar row");
    const key = row[2] + "/" + row[3];
    const time = timestamp(Number(row[1]));
    if (rows.has(key) || time >= until) throw new Error("duplicate or out-of-coverage Pine event");
    rows.set(key, time);
  }
  return { start: match.index, length: match[0].length, header: begin + match[1] + " " + match[2],
    newline: match[0].includes("\r\n") ? "\r\n" : "\n", countries, importance: match[2] as ImportanceLevel, rows, until };
}

export async function preparePineCalendarUpdate(input: Request, tv: Reader, calendar: Feed, now = Date.now) {
  const from = timestamp(Date.parse(input.from)), to = timestamp(Date.parse(input.to));
  if (to <= from || to - from > 92 * 86_400_000) throw new Error("invalid review window (maximum 92 days)");
  const pine = await tv.getPineSource(input.pine_id, input.version);
  if (pine.pineId !== input.pine_id || pine.version !== input.version || hashPineSource(pine.source) !== input.source_sha256) {
    throw new Error("fixed Pine identity or source changed");
  }
  if (pine.source.length > 200_000) throw new Error("source exceeds Pine save limit");
  const block = readBlock(pine.source);
  const result = await calendar.getEvents({ countries: block.countries, from: input.from, to: input.to,
    minImportance: block.importance, limit: 200, reviewSchedule: true });
  const asOf = now();
  const reasons = new Set(result.scheduleIssues ?? ["unverified_feed"]);
  if (Date.parse(result.from) !== from || Date.parse(result.to) !== to || result.minImportance !== block.importance ||
      JSON.stringify(result.countries) !== JSON.stringify(block.countries) || result.returned !== result.events.length ||
      result.returned > 200) reasons.add("feed_scope_mismatch");
  if (asOf < from || asOf >= to) reasons.add("review_window_inactive");
  if (block.until < from || block.until > to) reasons.add("expiry_coverage_gap_or_reduction");

  const seen = new Set<string>();
  const uncertain = new Set(result.unconfirmedEventKeys ?? []);
  if (uncertain.size) reasons.add("unconfirmed_event");
  const next = new Map(block.rows);
  const changes: Change[] = [];
  for (const event of result.events) {
    const scheduled = Date.parse(event.date);
    // Some feeds include an event exactly at their upper endpoint.
    if (scheduled === to) continue;
    if (!block.countries.includes(event.country) || !IMPORTANCE_LEVELS.includes(event.importance) ||
        IMPORTANCE_LEVELS.indexOf(event.importance) < IMPORTANCE_LEVELS.indexOf(block.importance) ||
        !event.id || !/^[\w.-]{1,100}$/.test(event.id) || !Number.isSafeInteger(scheduled) || scheduled < from || scheduled > to) {
      reasons.add("unconfirmed_event");
      continue;
    }
    const key = event.country + "/" + event.id;
    if (seen.has(key)) {
      reasons.add("ambiguous_event_id");
      continue;
    }
    seen.add(key);
    const previous = block.rows.get(key) ?? null;
    if (uncertain.has(key)) {
      changes.push({ key, previous, scheduled: null, status: "unconfirmed" });
      continue;
    }
    if (previous !== null && previous < from) {
      reasons.add("event_id_outside_review_window");
      continue;
    }
    if (previous !== scheduled) changes.push({ key, previous, scheduled,
      status: previous === null ? "added" : scheduled > previous ? "postponed" : "advanced" });
    next.set(key, scheduled);
  }
  for (const [key, previous] of block.rows) {
    if (input.prune_before_window && previous < from) {
      changes.push({ key, previous, scheduled: null, status: "pruned" });
      next.delete(key);
    }
    if (previous >= from && !seen.has(key)) {
      reasons.add("missing_scheduled_event");
      changes.push({ key, previous, scheduled: null, status: "unconfirmed" });
    }
  }
  if (!seen.size) reasons.add("no_events_in_window");
  if (next.size > 1000) reasons.add("calendar_row_limit");
  const review = { pineId: input.pine_id, version: input.version, sourceSha256: input.source_sha256,
    newScriptName: input.new_script_name, from, to, currentExpiry: block.until, expired: asOf >= block.until,
    changes, reasons: [...reasons].sort() };
  if (reasons.size || (!changes.length && block.until === to)) {
    return { ...review, status: reasons.size ? "held" as const : "unchanged" as const, proposalSha256: null, proposedSource: null };
  }

  const rows: Row[] = Array.from(next, ([key, time]) => ({key, time}));
  rows.sort((a,b) => a.time - b.time || (a.key < b.key ? -1 : 1));
  const blockSource = [block.header, "int mcpCalendarUntilMs = " + to, arrayLine, barsLine,
    ...rows.map(row => "    array.push(mcpCalendarTimes, " + row.time + ") // " + row.key), end].join(block.newline);
  const proposedSource = pine.source.slice(0,block.start) + blockSource + pine.source.slice(block.start + block.length);
  if (proposedSource.length > 200_000) throw new Error("proposal exceeds Pine save limit");
  const proposedSourceSha256 = hashPineSource(proposedSource);
  const binding = ["pine_calendar_v1", input.pine_id, input.version, input.source_sha256, input.new_script_name, from, to, proposedSourceSha256];
  const proposalSha256 = "sha256:" + createHash("sha256").update(JSON.stringify(binding)).digest("hex");
  return { ...review, status: "proposed" as const, proposedSource, proposedSourceSha256, proposalSha256 };
}

export async function savePineCalendarUpdate(input: Request, approved: string, tv: Reader & Pick<TradingView, "savePineScript">,
  calendar: Feed, now = Date.now) {
  const proposal = await preparePineCalendarUpdate(input, tv, calendar, now);
  const checkedAt = now();
  if (proposal.status !== "proposed" || proposal.proposalSha256 !== approved ||
      checkedAt < proposal.from || checkedAt >= proposal.to) {
    throw new Error("proposal changed, expired or held; review a fresh preview");
  }
  const result = await tv.savePineScript({ name: input.new_script_name, source: proposal.proposedSource, confirm: true });
  const saved = withPineSaveHashes(result, proposal.proposedSource);
  return { proposalSha256: approved, saved };
}
