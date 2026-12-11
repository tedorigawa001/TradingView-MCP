import { createHash } from "node:crypto";
import { openExclusiveFile } from "./fsDurability.js";
import { mkdir, lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { TradingView } from "./tradingview.js";

export type StudyReader = Pick<TradingView, "getChartContext" | "getPineStudyStatus" | "getReplayStatus" |
  "getIndicatorInputs" | "getIndicatorValues">;
type Reader = StudyReader;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const title = z.string().trim().min(1).max(160);
const recoveryPlots = z.strictObject({
  continuity_id: title, entry_ms: title, entry_price: title, initial_r: title, stop_loss: title,
  take_profit: title, pending_units: title, pending_due_ms: title, cooldown_until_ms: title,
});
export const studyTargetSchema = z.strictObject({
  layout: title, chart_index: z.int().min(0).max(63), study_id: id,
  pine_id: z.string().regex(/^USER;[\w]{8,64}$/), pine_version: z.string().regex(/^\d{1,8}\.\d{1,8}$/),
  symbol: z.string().regex(/^[\w.-]{1,40}:[\w.!-]{1,60}$/),
  resolution: z.string().regex(/^[1-9]\d{0,3}$/).refine(v => Number(v) <= 1440),
  currency: z.string().regex(/^[A-Z]{3}$/), mode_input_id: id,
});
const targetSchema = z.strictObject({
  // Preserve the v1 JSON key order used by existing binding hashes.
  test_id: id, ...studyTargetSchema.shape,
  plots: z.strictObject({ close_ms: title, balance: title, position: title, cooldown_minutes: title }),
  recovery_plots: recoveryPlots.optional(),
});
export const forwardStartSchema = targetSchema.extend({ confirm: z.boolean().optional(), binding_sha256: hash.optional() });
export const forwardStatusSchema = z.strictObject({ test_id: id, limit: z.int().min(1).max(100).optional() });
export const forwardWriteSchema = z.strictObject({ test_id: id, binding_sha256: hash, confirm: z.literal(true) });
type Target = z.infer<typeof targetSchema>;
type Binding = { target: Target; inputs_sha256: string };
type Bar = { close_ms: number; balance: number; position: number; cooldown_minutes: number | null };
const checkpointSchema = z.strictObject({
  continuity_id: z.int().positive(), entry_ms: z.int().positive().nullable(),
  entry_price: z.number().positive().nullable(), initial_r: z.number().positive().nullable(),
  stop_loss: z.number().positive().nullable(), take_profit: z.number().positive().nullable(),
  pending_units: z.number(), pending_due_ms: z.int().positive().nullable(),
  cooldown_until_ms: z.int().nonnegative(),
});
type Checkpoint = z.infer<typeof checkpointSchema>;
type Snapshot = Bar & { checkpoint?: Checkpoint };
type Run = { binding: string; started: number; first_close_ms: number; stopped: number | null };
function check(ok: unknown, code: string): asserts ok {
  if (!ok) throw new Error("forward_" + code);
}

function validateCheckpoint(bar: Bar, data: unknown): Checkpoint {
  check(bar.cooldown_minutes !== null, "invalid_cooldown");
  const parsed = checkpointSchema.safeParse(data);
  check(parsed.success, "invalid_checkpoint");
  validateStateFields(bar, parsed.data);
  return parsed.data;
}

const diagnosticCheckpoint = checkpointSchema.extend({
  continuity_id: checkpointSchema.shape.continuity_id.nullable(),
  pending_units: checkpointSchema.shape.pending_units.nullable(),
  cooldown_until_ms: checkpointSchema.shape.cooldown_until_ms.nullable(),
});
type StateFields = { close_ms: number; position: number | null; cooldown_minutes: number | null };
export function validateDiagnosticState(bar: StateFields, data: unknown) {
  const parsed = diagnosticCheckpoint.safeParse(data);
  check(parsed.success, "invalid_checkpoint");
  validateStateFields(bar, parsed.data);
}
function validateStateFields(bar: StateFields, c: z.infer<typeof diagnosticCheckpoint>) {
  const prices = [c.entry_ms, c.entry_price, c.initial_r, c.stop_loss, c.take_profit];
  if (bar.position === 0) {
    check(prices.every(v => v === null), "flat_with_position_data");
  } else if (bar.position !== null) {
    check(prices.every(v => v !== null) && c.entry_ms! <= bar.close_ms &&
      (bar.position > 0 ? c.take_profit! > Math.max(c.entry_price!, c.stop_loss!)
        : c.take_profit! < Math.min(c.entry_price!, c.stop_loss!)), "invalid_position");
  }
  if (c.pending_units !== null) {
    check(c.pending_units === 0 ? c.pending_due_ms === null :
      (bar.position === null || bar.position === 0) && c.pending_due_ms !== null && c.pending_due_ms >= bar.close_ms, "invalid_pending");
  }
  if (bar.cooldown_minutes !== null) {
    check(Number.isSafeInteger(bar.cooldown_minutes) && bar.cooldown_minutes >= 0, "invalid_cooldown");
    if (c.cooldown_until_ms !== null) {
      const remaining = Math.max(0, Math.ceil((c.cooldown_until_ms - bar.close_ms) / 60_000));
      check(bar.cooldown_minutes === remaining, "invalid_cooldown");
    }
  }
}

function checkTransition(prior: Snapshot, current: Snapshot) {
  const previous = prior.checkpoint, next = current.checkpoint;
  check(previous && next && previous.continuity_id === next.continuity_id, "continuity_reset");
  if (next.entry_ms === null) return;
  if (previous.entry_ms === next.entry_ms) {
    check(previous.initial_r === next.initial_r && previous.entry_price === next.entry_price &&
      Math.sign(prior.position) === Math.sign(current.position), "entry_changed");
  } else {
    // A next-open fill may share the preceding close timestamp.
    check(next.entry_ms >= prior.close_ms, "entry_backdated");
  }
}

export async function readStudyIdentity<T extends z.infer<typeof studyTargetSchema>>(
  tv: Reader, t: T, mode: "Realtime" | "Validation",
) {
  const opt = { studyId: t.study_id, chartIndex: t.chart_index };
  const replay = await tv.getReplayStatus();
  check(replay.started === false && replay.autoplay === false && replay.toolbarVisible === false, "replay_or_unknown");
  const context = await tv.getChartContext();
  const panes = context.charts.filter(c => c.index === t.chart_index);
  check(context.layoutName === t.layout && panes.length === 1 && panes[0].symbol === t.symbol &&
    panes[0].resolution === t.resolution && panes[0].studies.filter(s => s.id === t.study_id).length === 1, "wrong_chart");
  const status = await tv.getPineStudyStatus(t.study_id, t.chart_index);
  check(status.studyId === t.study_id && status.chartIndex === t.chart_index && status.symbol === t.symbol &&
    status.resolution === t.resolution && status.pineId === t.pine_id && status.pineVersion === t.pine_version &&
    status.loading === false && status.barsCount > 0, "wrong_or_loading_study");
  const inputs = await tv.getIndicatorInputs(opt);
  check(inputs.length === 1 && inputs[0].id === t.study_id && !inputs[0].error, "inputs_unavailable");
  const pairs = inputs[0].inputs.map(({ id, value }) => {
    check(typeof id === "string" && id.length > 0 && (typeof value === "boolean" || value === null ||
      (typeof value === "number" && Number.isFinite(value)) ||
      (typeof value === "string" && value.length <= 200)), "incomplete_input");
    return [id, value] as const;
  }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  check(new Set(pairs.map(([k]) => k)).size === pairs.length &&
    pairs.some(([k, v]) => k === t.mode_input_id && v === mode), "mode_or_inputs");
  const binding = { target: t, inputs_sha256: digest(pairs) };
  return { binding, latest: status.latestTime };
}

async function observe(tv: Reader, t: Target, since: number, now: number) {
  const opt = { studyId: t.study_id, chartIndex: t.chart_index };
  const { binding, latest } = await readStudyIdentity(tv, t, "Realtime");
  const p = t.plots;
  const titles = [...Object.values(p), ...Object.values(t.recovery_plots ?? {})];
  check(new Set(titles.map(n => n.toLowerCase())).size === titles.length, "ambiguous_plots");
  const values = await tv.getIndicatorValues({ ...opt, count: 500, plotTitles: titles, requireUniqueTitles: true });
  const v = values[0];
  check(values.length === 1 && v.id === t.study_id && v.hasError === false && !v.error &&
    v.plots.length === titles.length && titles.every(n => v.plots.some(x => x.title === n)) &&
    v.bars.length > 0 && v.bars.length <= 500 && v.bars.at(-1)?.time === latest, "plots_unavailable");
  const span = Number(t.resolution) * 60_000;
  const bars: Snapshot[] = [];
  let prior = 0;
  for (const bar of v.bars) {
    const open = bar.time * 1000;
    check(Number.isSafeInteger(open) && open > prior && open <= now, "bad_bar_time");
    prior = open;
    const end = open + span;
    if (end <= since) continue;
    if (bars.length) check(open === bars[bars.length - 1].close_ms, "gap");
    const x = bar.values;
    if (end > now) {
      check(x[p.close_ms] === null && bar === v.bars.at(-1), "future_or_short_bar");
      continue;
    }
    const balance = x[p.balance], position = x[p.position], cooldown = x[p.cooldown_minutes];
    check(x[p.close_ms] === end && Number.isSafeInteger(end), "unconfirmed_close");
    check(typeof balance === "number" && Number.isFinite(balance) &&
      typeof position === "number" && Number.isFinite(position) &&
      (cooldown === null || (typeof cooldown === "number" && Number.isSafeInteger(cooldown) && cooldown >= 0)), "invalid_state");
    const snapshot: Snapshot = { close_ms: end, balance, position, cooldown_minutes: cooldown };
    if (t.recovery_plots) {
      const fields = Object.entries(t.recovery_plots).map(([key, name]) => [key, x[name]]);
      snapshot.checkpoint = validateCheckpoint(snapshot, Object.fromEntries(fields));
      const previous = bars.at(-1);
      if (previous) checkTransition(previous, snapshot);
    }
    bars.push(snapshot);
  }
  return { binding, bars, latest };
}

// Compare closed rows only. A forming bar's price and provisional state can move between reads.
async function stable(tv: Reader, t: Target, since: number, now: number) {
  const first = await observe(tv, t, since, now);
  const second = await observe(tv, t, since, now);
  check(isDeepStrictEqual(first, second), "changed_during_read");
  const final = await readStudyIdentity(tv, t, "Realtime");
  check(final.latest === first.latest && isDeepStrictEqual(final.binding, first.binding), "changed_during_read");
  return first;
}

const schema = `
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY, binding TEXT NOT NULL, started INTEGER NOT NULL, first_close_ms INTEGER NOT NULL, stopped INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS observations (
    run TEXT NOT NULL REFERENCES runs(id), close_ms INTEGER NOT NULL,
    balance REAL NOT NULL, position REAL NOT NULL, cooldown_minutes INTEGER,
    PRIMARY KEY(run, close_ms)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS checkpoints (
    run TEXT NOT NULL, close_ms INTEGER NOT NULL, payload TEXT NOT NULL, sha256 TEXT NOT NULL,
    PRIMARY KEY(run, close_ms), FOREIGN KEY(run,close_ms) REFERENCES observations(run,close_ms)
  ) STRICT;
`;
function readRun(db: DatabaseSync, key: string) {
  const row = db.prepare("SELECT binding, started, first_close_ms, stopped FROM runs WHERE id=?").get(key) as Run | undefined;
  check(row, "unknown_test");
  const binding = z.strictObject({ target: targetSchema, inputs_sha256: hash }).parse(JSON.parse(row.binding));
  check(binding.target.test_id === key, "corrupt_binding");
  return { ...row, binding, binding_sha256: digest(binding) };
}
function summary(db: DatabaseSync, key: string, limit = 1) {
  const run = readRun(db, key);
  const total = db.prepare("SELECT count(*) AS n FROM observations WHERE run=?").get(key)!.n;
  const recent = db.prepare("SELECT close_ms, balance, position, cooldown_minutes FROM observations WHERE run=? ORDER BY close_ms DESC LIMIT ?")
    .all(key, limit).reverse();
  return { ...run, state: run.stopped === null ? "open" : "stopped", recorded_bars: total, recent, automatic_collection: false };
}

function signature(binding: string, bar: Bar, payload: string) {
  return digest([binding, bar.close_ms, bar.balance, bar.position, bar.cooldown_minutes, payload]);
}

function readCheckpoint(db: DatabaseSync, key: string, binding: string, bar: Bar) {
  const row = db.prepare("SELECT payload, sha256 FROM checkpoints WHERE run=? AND close_ms=?").get(key, bar.close_ms);
  check(row && typeof row.payload === "string" && row.sha256 === signature(binding, bar, row.payload), "checkpoint_conflict");
  return validateCheckpoint(bar, JSON.parse(row.payload));
}

// Check the persisted time grid independently of the chart's rolling, 500-row window.
function inspectGrid(db: DatabaseSync, key: string, run: ReturnType<typeof readRun>) {
  const span = Number(run.binding.target.resolution) * 60_000;
  const first = run.first_close_ms;
  check(first > run.started && first <= run.started + span, "invalid_start");
  const stats = db.prepare(`SELECT count(*) n, min(close_ms) first, max(close_ms) last,
    sum((close_ms - ?) % ? != 0) off_grid FROM observations WHERE run=?`).get(first, span, key)!;
  const last = stats.last as number | null;
  if (last !== null) {
    check(stats.off_grid === 0 && Number(stats.first) >= first, "invalid_grid");
    if (stats.n !== (last - first) / span + 1) {
      const gap = db.prepare(`SELECT min(a.close_ms) t FROM observations a
        WHERE a.run=? AND a.close_ms<? AND NOT EXISTS
        (SELECT 1 FROM observations b WHERE b.run=a.run AND b.close_ms=a.close_ms+?)`).get(key, last, span)!;
      return { last, first_gap_ms: stats.first !== first ? first : Number(gap.t) + span };
    }
  }
  if (run.binding.target.recovery_plots) {
    const counts = db.prepare(`SELECT count(*) n, count(o.close_ms) matched FROM checkpoints c
      LEFT JOIN observations o ON o.run=c.run AND o.close_ms=c.close_ms WHERE c.run=?`).get(key)!;
    check(counts.n === stats.n && counts.matched === stats.n, "checkpoint_missing");
  }
  return { last, first_gap_ms: null };
}

export class ForwardTestLedger {
  constructor(private readonly path = join(homedir(), ".tradingview-mcp", "forward-tests", "ledger-v1.sqlite"),
    private readonly clock = Date.now) {}

  private checkReadWindow(start: number, nextClose: number) {
    const end = this.clock();
    check(end >= start && end < nextClose, "clock_or_bar_changed");
  }

  private async access<T>(mode: "create" | "read" | "write", fn: (db: DatabaseSync) => T): Promise<T> {
    // Load lazily so older Node 22 runtimes can still use unrelated MCP tools.
    const { DatabaseSync } = await import("node:sqlite").catch(() => { throw new Error("forward_sqlite_unavailable"); });
    if (mode === "create") await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const parent = await lstat(dirname(this.path)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") throw new Error("forward_unknown_test");
      throw e;
    });
    const trusted = (stat: typeof parent) => process.platform === "win32" ||
      (stat.uid === process.geteuid?.() && (stat.mode & 0o022) === 0);
    check(parent.isDirectory() && trusted(parent), "invalid_store");
    const inspect = async (path: string) => {
      const st = await lstat(path).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
        return null;
      });
      if (st) check(st.isFile() && st.nlink === 1 && trusted(st), "invalid_store");
      return st;
    };
    let original = await inspect(this.path);
    if (!original && mode === "create") {
      try { await (await openExclusiveFile(this.path, "forward ledger")).close(); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
      original = await inspect(this.path);
    }
    check(original, "unknown_test");
    for (const suffix of ["-journal", "-wal", "-shm"]) await inspect(this.path + suffix);
    let db: DatabaseSync | undefined = new DatabaseSync(this.path, { readOnly: mode === "read" });
    try {
      db.exec("PRAGMA busy_timeout=2000; PRAGMA trusted_schema=OFF");
      if (mode === "read") {
        try {
          db.exec("BEGIN; SELECT count(*) FROM sqlite_schema");
        } catch (e) {
          // SQLITE_READONLY_ROLLBACK: only SQLite may undo the interrupted writer.
          if ((e as { errcode?: number }).errcode !== 776) throw e;
          db.close();
          db = undefined;
          const same = await inspect(this.path);
          check(same && same.dev === original.dev && same.ino === original.ino, "invalid_store");
          db = new DatabaseSync(this.path);
          db.exec("PRAGMA busy_timeout=2000; PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN; SELECT count(*) FROM sqlite_schema");
        }
      } else db.exec("BEGIN IMMEDIATE");
      if (mode === "create") db.exec(schema);
      const result = fn(db);
      db.exec("COMMIT");
      return result;
    } finally {
      db?.close(); // SQLite rolls back an unfinished transaction.
    }
  }

  async start(tv: Reader, args: z.input<typeof forwardStartSchema>) {
    const { confirm, binding_sha256, ...target } = forwardStartSchema.parse(args);
    const now = this.clock();
    const { binding, latest } = await stable(tv, target, now, now);
    check(latest !== null && latest * 1000 + Number(target.resolution) * 60_000 > now, "stale_chart");
    const firstClose = latest * 1000 + Number(target.resolution) * 60_000;
    this.checkReadWindow(now, firstClose);
    const fingerprint = digest(binding);
    if (!confirm) return { state: "preview", binding, binding_sha256: fingerprint, automatic_collection: false };
    check(binding_sha256 === fingerprint, "binding_mismatch");
    return this.access("create", db => {
      const key = target.test_id;
      db.prepare("INSERT INTO runs(id,binding,started,first_close_ms) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING")
        .run(key, JSON.stringify(binding), now, firstClose);
      const result = summary(db, key);
      check(result.binding_sha256 === fingerprint && result.stopped === null, "id_conflict");
      this.checkReadWindow(now, firstClose);
      return result;
    });
  }

  status(args: z.input<typeof forwardStatusSchema>) {
    const { test_id, limit } = forwardStatusSchema.parse(args);
    return this.access("read", db => summary(db, test_id, limit));
  }

  audit(args: { test_id: string }) {
    const { test_id } = forwardStatusSchema.pick({ test_id: true }).parse(args);
    return this.access("read", db => {
      const run = readRun(db, test_id);
      const { last, first_gap_ms } = inspectGrid(db, test_id, run);
      const span = Number(run.binding.target.resolution) * 60_000;
      const at = run.stopped ?? this.clock();
      check(at >= (last ?? run.started), "clock_reversed");
      const expected = last === null ? run.first_close_ms : last + span;
      const overdue = Math.max(0, Math.floor((at - expected) / span) + 1);
      const supported = Boolean(run.binding.target.recovery_plots);
      if (supported && last !== null && first_gap_ms === null) {
        const bar = db.prepare("SELECT * FROM observations WHERE run=? AND close_ms=?").get(test_id, last);
        readCheckpoint(db, test_id, run.binding_sha256, bar as Bar);
      }
      const reason = first_gap_ms !== null ? "stored_gap" : run.stopped !== null ? "stopped" :
        !supported ? "observation_only" : last === null ? "no_checkpoint" :
        overdue > 0 ? "unobserved_intervals" : "chart_check_required";
      return { test_id, binding_sha256: run.binding_sha256, as_of_ms: at, last_close_ms: last,
        first_gap_ms, next_expected_ms: expected, unobserved_intervals: overdue, reason, chart_verified: false };
    });
  }

  async record(tv: Reader, args: z.input<typeof forwardWriteSchema>, requireRecovery = false) {
    const { test_id, binding_sha256 } = forwardWriteSchema.parse(args);
    const run = await this.access("read", db => {
      const current = readRun(db, test_id);
      check(current.stopped === null && current.binding_sha256 === binding_sha256, "inactive_or_mismatch");
      const grid = inspectGrid(db, test_id, current);
      check(grid.first_gap_ms === null, "stored_gap");
      if (requireRecovery) check(current.binding.target.recovery_plots && grid.last !== null, "no_checkpoint");
      return current;
    });
    const now = this.clock();
    check(now >= run.started, "clock_reversed");
    const { binding, bars, latest } = await stable(tv, run.binding.target, run.started, now);
    check(digest(binding) === binding_sha256, "binding_mismatch");
    const span = Number(binding.target.resolution) * 60_000;
    check(latest !== null && latest * 1000 + 2 * span > now, "stale_chart");
    return this.access("write", db => {
      const current = readRun(db, test_id);
      check(current.stopped === null && current.started === run.started && current.binding_sha256 === binding_sha256, "inactive_or_mismatch");
      const { last, first_gap_ms } = inspectGrid(db, test_id, current);
      check(first_gap_ms === null, "stored_gap");
      if (requireRecovery) check(last !== null, "no_checkpoint");
      check(last === null || (bars.at(-1)?.close_ms ?? 0) >= last, "history_regressed");
      check(last === null || bars.some(bar => bar.close_ms === last), "missing_overlap");
      const find = db.prepare("SELECT balance, position, cooldown_minutes FROM observations WHERE run=? AND close_ms=?");
      const insert = db.prepare("INSERT INTO observations VALUES (?,?,?,?,?)");
      const save = binding.target.recovery_plots ?
        db.prepare("INSERT INTO checkpoints(run,close_ms,payload,sha256) VALUES (?,?,?,?)") : null;
      let through = last ?? run.first_close_ms - span, added = 0;
      for (const bar of bars) {
        const { close_ms, balance, position, cooldown_minutes } = bar;
        if (close_ms <= through) {
          const old = find.get(test_id, close_ms);
          check(old && old.balance === balance && old.position === position && old.cooldown_minutes === cooldown_minutes, "observation_conflict");
          if (save) {
            const prior = readCheckpoint(db, test_id, binding_sha256, bar);
            check(isDeepStrictEqual(prior, bar.checkpoint), "checkpoint_conflict");
          }
          continue;
        }
        check(close_ms - span === through, "gap");
        insert.run(test_id, close_ms, balance, position, cooldown_minutes);
        if (save) {
          const payload = JSON.stringify(bar.checkpoint);
          save.run(test_id, close_ms, payload, signature(binding_sha256, bar, payload));
        }
        through = close_ms;
        added++;
      }
      check(now - through < span && latest * 1000 <= through, "gap");
      const result = summary(db, test_id);
      const latestBar = result.recent.at(-1);
      const restored = save && latestBar && last !== null ? {
        verified_from_ms: last, ...latestBar, ...readCheckpoint(db, test_id, binding_sha256, latestBar as Bar),
      } : null;
      this.checkReadWindow(now, through + span);
      return { ...result, added, restored };
    });
  }

  stop(args: z.input<typeof forwardWriteSchema>) {
    const { test_id, binding_sha256 } = forwardWriteSchema.parse(args);
    return this.access("write", db => {
      const current = summary(db, test_id);
      check(current.binding_sha256 === binding_sha256, "binding_mismatch");
      if (current.stopped !== null) return current;
      const now = this.clock();
      check(now >= Number(current.recent.at(-1)?.close_ms ?? current.started), "clock_reversed");
      db.prepare("UPDATE runs SET stopped=? WHERE id=?").run(now, test_id);
      return summary(db, test_id);
    });
  }
}
