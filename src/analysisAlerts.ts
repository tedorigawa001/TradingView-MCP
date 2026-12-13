import { z } from "zod";
import { AlertChangeNotSentError, AuditAlertReadUnavailableError, InvalidAuditAlertError, type AuditAlert, type AuditStudy, type TradingView } from "./tradingview.js";
import { TradingViewNotAvailableError } from "./cdp.js";
import { canonicalDefinitionHash as digest } from "./canonicalDefinition.js";
import { lstat, mkdir, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { assertNotSymbolicLink, openExclusiveFile, posixModeEnforced, readRegularFileWithStat, syncDirectoryEntry } from "./fsDurability.js";

import { createHash } from "node:crypto";
import { normalizeResolution, type AnalysisOverlayState } from "./analysisOverlay.js";
import type { Alert } from "./tradingview.js";

export type AnalysisAlertKind = "confirmation" | "invalidation" | "target_1";
export type PriceAlertOperator = "cross_up" | "cross_down";

export type AnalysisAlertPlan = {
  kind: AnalysisAlertKind;
  ownershipName: string;
  symbol: string;
  resolution: string;
  operator: PriceAlertOperator;
  level: number;
  expiration: string;
  message: string;
};

export type ExistingAlertMatch = {
  plan: AnalysisAlertPlan;
  status: "missing" | "exact" | "conflict";
  alert: Alert | null;
  mismatches: string[];
};

function ownershipToken(analysisId: string): string {
  return createHash("sha256").update(analysisId, "utf8").digest("hex").slice(0, 16);
}

export function analysisAlertOwnershipName(analysisId: string, kind: AnalysisAlertKind): string {
  return `BUSHIDO-MCP:${ownershipToken(analysisId)}:${kind}`;
}

export function buildAnalysisAlertPlans(
  analysis: AnalysisOverlayState,
  symbol: string,
  timeframe: string,
  now = new Date(),
): AnalysisAlertPlan[] {
  if (analysis.bias === "neutral") throw new Error("neutral analyses do not have directional alert semantics");
  if (analysis.expiresAt === null) throw new Error("analysis expires_at is required for bounded monitoring alerts");
  const expirationMs = Date.parse(analysis.expiresAt);
  if (!Number.isFinite(expirationMs) || expirationMs <= now.getTime()) {
    throw new Error("analysis expires_at must be in the future");
  }
  if (analysis.targets.length === 0) throw new Error("analysis Target 1 is required");

  const bullish = analysis.bias === "bullish";
  const definitions: Array<{ kind: AnalysisAlertKind; level: number | null; operator: PriceAlertOperator }> = [
    { kind: "confirmation", level: analysis.confirmation, operator: bullish ? "cross_up" : "cross_down" },
    { kind: "invalidation", level: analysis.invalidation, operator: bullish ? "cross_down" : "cross_up" },
    { kind: "target_1", level: analysis.targets[0], operator: bullish ? "cross_up" : "cross_down" },
  ];
  return definitions
    .filter((definition): definition is typeof definition & { level: number } => definition.level !== null)
    .map((definition) => ({
      kind: definition.kind,
      ownershipName: analysisAlertOwnershipName(analysis.analysisId, definition.kind),
      symbol: symbol.toUpperCase(),
      resolution: normalizeResolution(timeframe),
      operator: definition.operator,
      level: definition.level,
      expiration: new Date(expirationMs).toISOString(),
      message: `Bushido ${definition.kind} ${symbol.toUpperCase()} @ ${definition.level}`,
    }));
}

function conditionShape(alert: Alert): { operator: unknown; level: unknown } {
  const condition = alert.condition;
  if (condition === null || typeof condition !== "object" || Array.isArray(condition)) {
    return { operator: null, level: null };
  }
  const object = condition as Record<string, unknown>;
  const series = Array.isArray(object.series) ? object.series : [];
  const valueSeries = series.find((item) =>
    item !== null && typeof item === "object" && !Array.isArray(item) && (item as Record<string, unknown>).type === "value");
  return {
    operator: object.type,
    level: valueSeries && typeof valueSeries === "object"
      ? (valueSeries as Record<string, unknown>).value
      : null,
  };
}

export function matchExistingAnalysisAlerts(
  plans: AnalysisAlertPlan[],
  alerts: Alert[],
): ExistingAlertMatch[] {
  return plans.map((plan) => {
    const candidates = alerts.filter((alert) => alert.name === plan.ownershipName);
    if (candidates.length === 0) return { plan, status: "missing", alert: null, mismatches: [] };
    if (candidates.length > 1) {
      return {
        plan,
        status: "conflict",
        alert: null,
        mismatches: ["multiple_owned_alerts_with_same_name"],
      };
    }
    const alert = candidates[0];
    const condition = conditionShape(alert);
    const mismatches: string[] = [];
    if (alert.symbol.toUpperCase() !== plan.symbol) mismatches.push("symbol");
    if (alert.resolution === null || normalizeResolution(alert.resolution) !== plan.resolution) mismatches.push("resolution");
    if (condition.operator !== plan.operator) mismatches.push("operator");
    if (typeof condition.level !== "number" || condition.level !== plan.level) mismatches.push("level");
    if (!alert.active) mismatches.push("active");
    if (alert.expiration === null || Math.abs(Date.parse(String(alert.expiration)) - Date.parse(plan.expiration)) > 1_000) {
      mismatches.push("expiration");
    }
    return { plan, status: mismatches.length === 0 ? "exact" : "conflict", alert, mismatches };
  });
}

const id = z.number().int().positive().safe();
const label = z.string().min(1).max(256);
const primitive = z.union([z.string().max(8192), z.boolean(), z.number().finite()]);
export const auditTarget = z.object({
  chart_index: z.number().int().min(0).max(31), study_id: label, pine_id: label, version: label,
}).strict();
const setting = z.object({ id: label, name: label, value: primitive }).strict();
const snapshot = auditTarget.extend({ symbol: label, timeframe: label, settings: z.array(setting).min(1).max(1024) }).strict();
const fingerprint = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const pinnedSnapshot = z.object({ snapshot, sha256: fingerprint }).strict();
const exception = z.object({ id: label, name: label, from: primitive.nullable(), to: primitive.nullable() }).strict();
export const compareAlertSettingsSchema = z.object({
  original: pinnedSnapshot, diagnostic: pinnedSnapshot,
  pine_pair: z.object({ original: label, diagnostic: label }).strict().optional(),
  allowed: z.array(exception).max(32).default([]),
}).strict();
export function pinAuditSnapshot(value: AuditStudy["snapshot"]) {
  const data = snapshot.parse(value);
  if (new Set(data.settings.map(x => x.id)).size !== data.settings.length) throw new Error("duplicate setting identity");
  for (const name of ["Initial Capital", "Calculate Strategy on every Tick(s)"]) {
    if (data.settings.filter(x => x.name === name).length !== 1) throw new Error("required strategy Property unavailable");
  }
  data.settings.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { snapshot: data, sha256: digest(data) };
}
export function compareAlertSettings(args: z.infer<typeof compareAlertSettingsSchema>) {
  const a = pinAuditSnapshot(args.original.snapshot), b = pinAuditSnapshot(args.diagnostic.snapshot);
  if (a.sha256 !== args.original.sha256 || b.sha256 !== args.diagnostic.sha256) throw new Error("settings digest mismatch");
  const changes: Array<{ field: string; allowed: boolean; from?: string; to?: string; before?: z.infer<typeof setting> | null; after?: z.infer<typeof setting> | null }> = [];
  if (args.pine_pair || a.snapshot.pine_id !== b.snapshot.pine_id) {
    changes.push({ field: "pine_id", from: a.snapshot.pine_id, to: b.snapshot.pine_id,
      allowed: args.pine_pair?.original === a.snapshot.pine_id && args.pine_pair?.diagnostic === b.snapshot.pine_id });
  }
  for (const field of ["symbol", "timeframe"] as const) {
    if (a.snapshot[field] !== b.snapshot[field]) changes.push({ field, from: a.snapshot[field], to: b.snapshot[field], allowed: false });
  }
  const byName = (rows: typeof a.snapshot.settings) => {
    const map = new Map(rows.map(row => [row.name, row]));
    if (map.size !== rows.length) throw new Error("ambiguous strategy setting label");
    return map;
  };
  const left = byName(a.snapshot.settings), right = byName(b.snapshot.settings);
  const allowances = new Map(args.allowed.map(rule => [rule.name, rule]));
  if (allowances.size !== args.allowed.length) throw new Error("duplicate setting exception");
  const used = new Set<string>();
  const remapped = [];
  for (const name of new Set([...left.keys(), ...right.keys()])) {
    const before = left.get(name), after = right.get(name);
    // Pine renumbers the tester Properties when the diagnostic adds a script input.
    if (before && after && before.id !== after.id) {
      remapped.push({ name, original_id: before.id, diagnostic_id: after.id });
    }
    if (before && after && before.value === after.value) continue;
    const id = (after ?? before)!.id;
    const rule = allowances.get(name);
    const allowed = !!rule && rule.id === id && rule.from === (before?.value ?? null) && rule.to === (after?.value ?? null);
    if (allowed) used.add(name);
    changes.push({ field: id, before: before ?? null, after: after ?? null, allowed });
  }
  const unused = args.allowed.filter(rule => !used.has(rule.name)).map(rule => rule.name);
  return {
    status: changes.some(x => !x.allowed) || unused.length ? "held" : "compatible",
    unused_allowances: unused, original: a.sha256, diagnostic: b.sha256, remapped,
    versions: [a.snapshot, b.snapshot].map(x => ({ pine_id: x.pine_id, version: x.version })), changes
  };
}

type AuditApi = Pick<TradingView, "getAuditAccount" | "getAuditAlerts" | "getAlertEvents" | "getAuditStudy" | "changeAuditAlerts" | "listAlerts">;
export const reconcileFillSchema = z.object({ alert_id: id, fire_id: id, target: auditTarget, comparison: compareAlertSettingsSchema.optional() }).strict();
export const fillTemplate = "MCP FILL | id={{strategy.order.id}} | price={{strategy.order.price}} | side={{strategy.order.action}} | qty={{strategy.order.contracts}} | comment={{strategy.order.comment}} | bar={{time}} | fired={{timenow}}";
const held = (reason: string) => ({ status: "held" as const, reason });
function parseFill(message: string) {
  const parts = message.split(" | ");
  const fields = new Map<string, string>();
  for (const part of parts.slice(1)) {
    const split = part.indexOf("=");
    if (split < 1 || fields.has(part.slice(0, split))) return null;
    fields.set(part.slice(0, split), part.slice(split + 1));
  }
  const price = Number(fields.get("price")), qty = Number(fields.get("qty")), side = fields.get("side");
  const dt = (key: string) => {
    const s = fields.get(key);
    return s && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN;
  };
  const bar = dt("bar"), fired = dt("fired"), order = fields.get("id");
  if (!order || !fields.get("price")?.trim() || !Number.isFinite(price) || !(qty > 0 && Number.isFinite(qty)) ||
    !["sell", "buy"].includes(side ?? "") || !Number.isFinite(bar) || !Number.isFinite(fired) || fired < bar) return null;
  return { order, price, qty, buy: side === "buy", bar, fired, comment: fields.get("comment") };
}
export async function reconcileStrategyFill(tv: AuditApi, args: z.infer<typeof reconcileFillSchema>) {
  const [alert] = await tv.getAuditAlerts([args.alert_id], true);
  if (!alert || alert.mode !== "strategy") return held("order_fill_alert_required");
  const log = await tv.getAlertEvents(alert.id);
  if (log.status !== "events") return held(log.status);
  const event = log.events.find(e => e.fire_id === args.fire_id);
  if (!event || event.message_truncated) return held("complete_event_unavailable");
  const fill = parseFill(event.message);
  if (!fill || Math.floor(fill.fired / 1000) !== Math.floor(Date.parse(event.fire_time) / 1000) ||
    Date.parse(event.fire_time) < Date.parse(alert.created) || Date.parse(event.fire_time) > Date.parse(alert.expires) ||
    (event.bar_time !== null && Date.parse(event.bar_time) !== fill.bar)) return held("fill_time_or_message_unconfirmed");
  const study = await tv.getAuditStudy(args.target, true);
  const s = study.snapshot;
  const tester = pinAuditSnapshot(s);
  let bound = s;
  let remapped: ReturnType<typeof compareAlertSettings>["remapped"] = [];
  if (args.comparison) {
    const result = compareAlertSettings(args.comparison);
    if (result.status !== "compatible" || result.original !== tester.sha256) return held("version_comparison_unconfirmed");
    bound = args.comparison.diagnostic.snapshot;
    remapped = result.remapped;
  }
  if (bound.symbol !== alert.symbol || bound.timeframe !== alert.timeframe || bound.pine_id !== alert.pineId || bound.version !== alert.version ||
    digest(Object.fromEntries(bound.settings.map(x => [x.id, x.value]))) !== digest(alert.inputs)) return held("alert_tester_configuration_differs");
  const orders = study.fills.filter(x => x.id === fill.order && x.price === fill.price && x.buy === fill.buy && x.qty === fill.qty);
  if (orders.length !== 1) return held("tester_exit_order_missing_or_ambiguous");
  const [order] = orders;
  if (fill.comment !== undefined && fill.comment !== order.comment) return held("tester_order_comment_differs");
  // filledOrders.tm is not the tester exit timestamp. Prove the order-to-trade
  // join in both directions before using the trade's timestamp as evidence.
  const sameExecution = (x: {price:number; qty:number; buy:boolean}) =>
    x.price === order.price && x.qty === order.qty && x.buy === order.buy;
  const possibleOrders = study.fills.filter(x => x.comment === order.comment && sameExecution(x));
  const matches = study.exits.filter(x => x.label === order.comment && sameExecution(x));
  if (possibleOrders.length !== 1 || matches.length !== 1) return held("tester_trade_missing_or_ambiguous");
  if (matches[0].time !== fill.bar && matches[0].time !== fill.fired) return held("tester_exit_time_differs");
  for (const other of log.events) {
    if (other.fire_id === event.fire_id) continue;
    if (other.message_truncated) return held("incomplete_fire_history");
    const f = parseFill(other.message);
    if (f && f.bar === fill.bar && f.order === fill.order && f.buy === fill.buy && f.price === fill.price && f.qty === fill.qty) return held("multiple_fires_for_tester_exit");
  }
  if (!log.next_cursor || (await tv.getAlertEvents(alert.id, log.next_cursor)).status !== "no_new_events") return held("fire_log_changed");
  if (digest(await tv.getAuditStudy(args.target, true)) !== digest(study)) return held("tester_changed");
  const [again] = await tv.getAuditAlerts([alert.id]);
  if (!again || digest(again) !== digest(alert)) return held("alert_changed");
  return {
    status: "matched" as const, alert_id: alert.id, fire_id: event.fire_id, order_id: order.id, order_type: order.type,
    side: fill.buy ? "buy" : "sell", quantity: fill.qty, price: fill.price, bar_time: new Date(fill.bar).toISOString(),
    fire_time: event.fire_time, tester_time: new Date(matches[0].time).toISOString(),
    tester_time_precision: matches[0].time === fill.bar ? "bar" : "fire_second", report_index: matches[0].index, settings_sha256: tester.sha256, comparison: args.comparison ? { diagnostic: args.comparison.diagnostic.sha256, allowed: args.comparison.allowed, remapped } : null
  };
}

const key = z.string().uuid();
const ownership = z.object({ id, fingerprint }).strict();
const receipt = z.object({ account: fingerprint, order: ownership, calls: ownership, expires: z.string().datetime({ offset: true }) }).strict();
const register = z.object({ action: z.literal("register"), pair_id: key, order_id: id, calls_id: id, confirm: z.boolean().default(false) }).strict();
const review = z.object({ action: z.literal("check"), pair_id: key, confirm: z.boolean().default(false), fill: reconcileFillSchema.optional() }).strict();
const cancel = z.object({ action: z.literal("cancel_creation"), pair_id: key, confirm: z.boolean().default(false) }).strict();
const pairAction = z.discriminatedUnion("action", [register, review, cancel]);
export const pairSchema = z.object({
  action: z.enum(["register", "check", "cancel_creation"]), pair_id: key, confirm: z.boolean().default(false),
  order_id: id.optional(), calls_id: id.optional(), fill: reconcileFillSchema.optional()
}).strict();
export const createPairSchema = z.object({ pair_id: key, template_alert_id: id, expires: z.string().datetime({ offset: true }), confirm: z.boolean().default(false) }).strict();
function identity(a: AuditAlert) {
  const { active, hasError, lastFire, ...definition } = a;
  return { id: a.id, fingerprint: digest(definition) };
}
function verifyPair(order: AuditAlert | undefined, calls: AuditAlert | undefined, account: number) {
  if (!order || !calls || order.id === calls.id || order.mode !== "strategy" || calls.mode !== "alerts" ||
    !order.externalOff || !calls.externalOff || !order.active || !calls.active || order.hasError || calls.hasError ||
    order.symbol !== calls.symbol || order.timeframe !== calls.timeframe || order.pineId !== calls.pineId || order.version !== calls.version ||
    digest({ ...order.condition, strategy_mode: "alerts" }) !== digest(calls.condition) ||
    digest(order.sourceSymbol) !== digest(calls.sourceSymbol)) throw new Error("alert pair identity, settings, mode or log-only delivery unconfirmed");
  // Each server expiry remains in effect independently; wait for both before deleting on timeout.
  return receipt.parse({ account: digest(account), order: identity(order), calls: identity(calls), expires: new Date(Math.max(Date.parse(order.expires), Date.parse(calls.expires))).toISOString() });
}
async function checkDirectory(dir: string) {
  await assertNotSymbolicLink(dir, "alert pair directory");
  const st = await lstat(dir);
  if (!st.isDirectory() || (posixModeEnforced() && (st.uid !== process.getuid?.() || (st.mode & 0o077) !== 0))) throw new Error("alert pair directory must be private");
}
async function loadRecord(dir: string, name: string, maxBytes = recordLimit(name)) {
  try {
    await checkDirectory(dir);
    const { bytes, stat } = await readRegularFileWithStat(join(dir, name), "alert pair receipt", maxBytes);
    if (stat.nlink !== 1 || (posixModeEnforced() && (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0))) throw new Error("unsafe alert pair receipt");
    try { return JSON.parse(bytes.toString("utf8")); }
    catch { throw new Error("invalid alert pair record: " + name + "; verify the original evidence before recovery"); }
  }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
}
async function saveOnce(dir: string, name: string, data: unknown) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await checkDirectory(dir);
  // All pair operations use the shared chart lock. A crash before rename leaves
  // only an unpublished staging file; a crash afterwards leaves the complete record.
  const path = join(dir, name), staging = path + ".pending";
  const body = JSON.stringify(data);
  if (Buffer.byteLength(body) > recordLimit(name)) throw new Error("alert pair record too large");
  if (await lstat(path).catch(missingOnly)) throw new Error("alert pair record already exists: " + name);
  await unlink(staging).catch(missingOnly);
  const file = await openExclusiveFile(staging, "staged alert pair receipt");
  try {
    try { await file.writeFile(body); await file.sync(); } finally { await file.close(); }
    await rename(staging, path);
  } finally { await unlink(staging).catch(missingOnly); }
  await syncDirectoryEntry(dir);
}
function missingOnly(error: NodeJS.ErrnoException): undefined {
  if (error.code !== "ENOENT") throw error;
}
function recordLimit(name: string) {
  if (name.endsWith(".events")) return 16 * 1024 * 1024;
  if (name.endsWith(".create")) return 256 * 1024;
  return 4096;
}
async function recordNames(dir: string) {
  try { await checkDirectory(dir); return await readdir(dir); }
  catch (e) { missingOnly(e as NodeJS.ErrnoException); return []; }
}
async function storedPairId(dir: string, requested: string) {
  const lower = key.parse(requested).toLowerCase();
  const matches = new Set((await recordNames(dir)).map(n => n.split(".")[0]).filter(n => n.toLowerCase() === lower));
  if (matches.size > 1) throw new Error("ambiguous legacy pair UUID casing");
  return [...matches][0] ?? lower;
}
// Called under the shared chart lock. A missing or malformed listed receipt
// leaves ownership unknown, so finish reading every receipt before any change.
async function registeredAlertIds(dir: string, pairId: string, accountHash: string) {
  const ids = new Set<number>();
  for (const name of await recordNames(dir)) {
    if (!name.endsWith(".json") || !key.safeParse(name.slice(0, -5)).success) continue;
    const record = receipt.parse(await loadRecord(dir, name));
    if (name !== pairId + ".json" && record.account === accountHash) {
      ids.add(record.order.id);
      ids.add(record.calls.id);
    }
  }
  return ids;
}
export async function manageAuditPair(tv: AuditApi, dir: string, input: z.infer<typeof pairSchema>, now = Date.now()) {
  const args = pairAction.parse(input);
  args.pair_id = await storedPairId(dir, args.pair_id);
  const name = args.pair_id + ".json";
  const stored = await loadRecord(dir, name);
  const account = await tv.getAuditAccount();
  if (args.action === "cancel_creation") {
    if (stored) return held("pair_already_registered");
    return stopIssuedAlerts(tv, dir, args.pair_id, account, args.confirm);
  }
  if (args.action === "register") {
    if (args.order_id === args.calls_id) throw new Error("pair IDs must differ");
    if (await loadRecord(dir, args.pair_id + ".cancelled")) return held("creation_cancelled");
    const intent = await loadRecord(dir, args.pair_id + ".create");
    if (intent) {
      const issuedOrder = await loadRecord(dir, args.pair_id + ".strategy.issued");
      const issuedCalls = await loadRecord(dir, args.pair_id + ".alerts.issued");
      if ((intent.plan && (intent.plan.account !== digest(account) || digest(intent.plan) !== intent.hash)) || issuedOrder?.hash !== intent.hash || issuedCalls?.hash !== intent.hash || issuedOrder?.id !== args.order_id || issuedCalls?.id !== args.calls_id) return held("issued_pair_ids_unconfirmed");
    }
    // A saved creation plan pins strategy IDs. Never filter a malformed
    // issued row into what would look like a temporarily missing ID.
    const rows = await tv.getAuditAlerts([args.order_id, args.calls_id], !intent);
    if (rows.length !== 2) return held("eligible_pair_unavailable");
    const record = verifyPair(rows.find(x => x.id === args.order_id), rows.find(x => x.id === args.calls_id), account);
    if (stored && digest(stored) !== digest(record)) return held("pair_id_already_bound");
    const occupied = await registeredAlertIds(dir, args.pair_id, record.account);
    if (occupied.has(args.order_id) || occupied.has(args.calls_id)) return held("alert_already_registered");
    if (await tv.getAuditAccount() !== account) return held("alert_account_changed");
    if (args.confirm && !stored) await saveOnce(dir, name, record);
    return { status: args.confirm ? "registered" : "preview", pair_id: args.pair_id, ...record };
  }
  if (!stored) return held("pair_not_registered");
  const record = receipt.parse(stored), owned = [record.order, record.calls];
  const read = async () => {
    if (digest(await tv.getAuditAccount()) !== record.account) throw new Error("registered alert account changed");
    const rows = await tv.getAuditAlerts(owned.map(o => o.id));
    if (await tv.getAuditAccount() !== account) throw new Error("alert account changed during read");
    for (const row of rows) if (!owned.some(o => o.id === row.id && o.fingerprint === identity(row).fingerprint)) throw new Error("alert identity changed");
    return rows;
  };
  const rows = await read();
  const expired = now >= Date.parse(record.expires);
  const closing = name + ".closing";
  const prior = await loadRecord(dir, closing);
  if (prior !== null && (prior.receipt !== digest(record) ||
    (prior.reason !== "expired" && !(prior.reason === "matched_exit" && id.safeParse(prior.fire_id).success)))) {
    return held("cleanup_record_mismatch");
  }
  let reason: string | null = prior?.reason ?? (expired ? "expired" : null);
  if (!prior && args.fill && (!expired || rows.some(a => a.active))) {
    if (args.fill.alert_id !== record.order.id) return held("fill_belongs_to_another_alert");
    const match = await reconcileStrategyFill(tv, args.fill);
    if (match.status !== "matched" || !["STOP", "LIMIT"].includes(match.order_type)) return held("protective_exit_unconfirmed");
    reason = "matched_exit";
  }
  if (!reason) return rows.length === 2 && rows.every(a => a.active && !a.hasError) ? { status: "monitoring", expires: record.expires } : held("registered_alert_missing_or_inactive");
  if (rows.some(a => a.hasError)) return held("alert_error_before_cleanup");
  if (reason === "expired" && rows.some(a => a.active)) return held("server_expiry_unconfirmed");
  if (!args.confirm) return { status: "cleanup_preview", reason, ids: owned.map(o => o.id), expires: record.expires };
  if (!prior && rows.length !== 2) return held("registered_alert_missing_before_cleanup");
  if (!prior) await saveOnce(dir, closing, { receipt: digest(record), reason, fire_id: reason === "matched_exit" ? args.fill?.fire_id : undefined });
  for (const step of ["stop_alerts", "delete_alerts"] as const) {
    const current = await read();
    if (current.some(a => a.hasError)) return held("alert_error_before_cleanup");
    if (reason === "expired" && current.some(a => a.active)) return held("server_expiry_unconfirmed");
    if (step === "delete_alerts" && current.some(x => x.active)) return held("stop_not_verified");
    if (step === "delete_alerts") {
      const archive = name + ".events";
      const archived = await loadRecord(dir, archive, 16 * 1024 * 1024);
      if (!archived && current.length !== 2) return held("cannot_archive_missing_alert");
      if (archived && archived.receipt !== digest(record)) return held("archive_receipt_mismatch");
      const logs = [];
      for (const a of current) {
        const log = await tv.getAlertEvents(a.id, undefined, true);
        // After server expiry an empty, inactive log is explicitly inconclusive.
        if (log.status === "history_gap" && (!("reason" in log) || log.reason !== "alert_state_unconfirmed" || a.hasError || a.lastFire !== null)) return held("incomplete_history_before_delete");
        if (log.events.some(e => e.message_truncated)) return held("truncated_history_before_delete");
        const entry = { alert_id: a.id, ...log };
        if (archived && !archived.logs?.some((old: unknown) => digest(old) === digest(entry))) return held("archived_history_changed");
        logs.push(entry);
      }
      if (!archived) {
        const evidence = { receipt: digest(record), logs };
        await saveOnce(dir, archive, evidence);
        if (digest(await loadRecord(dir, archive, 16 * 1024 * 1024)) !== digest(evidence)) return held("archive_readback_mismatch");
      }
      const verified = await read();
      const byId = (rows: AuditAlert[]) => [...rows].sort((a, b) => a.id - b.id);
      if (digest(byId(verified)) !== digest(byId(current))) return held("pair_changed_before_delete");
      for (const entry of logs) {
        const finalLog = await tv.getAlertEvents(entry.alert_id, undefined, true);
        if (digest({ alert_id: entry.alert_id, ...finalLog }) !== digest(entry)) return held("archived_history_changed");
      }
      if (digest(byId(await read())) !== digest(byId(verified))) return held("pair_changed_before_delete");
    }
    const ids = current.filter(x => step === "delete_alerts" || x.active).map(x => x.id);
    if (ids.length) await tv.changeAuditAlerts(step, { alert_ids: ids }, account);
  }
  if ((await read()).length) return held("delete_not_verified");
  return { status: "closed", reason, ids: owned.map(o => o.id) };
}

function ownershipUnconfirmed() {
  return { ...held("creation_ownership_unconfirmed"), next_action: "manual_review" };
}

function creationReadFailure(error: unknown, ids: number[]) {
  if (error instanceof InvalidAuditAlertError) {
    return { ...held("invalid_alert_metadata"), next_action: "manual_review",
      identity_errors: [{ ids, reason: error.message }] };
  }
  if (error instanceof AuditAlertReadUnavailableError) {
    return { ...held("alert_metadata_unavailable"), next_action: "retry_same_plan", read_failed_ids: ids };
  }
}

export async function createAuditPair(tv: AuditApi, dir: string, args: z.infer<typeof createPairSchema>, now = Date.now()) {
  const pairId = await storedPairId(dir, args.pair_id);
  const expires = new Date(Math.floor(Date.parse(args.expires) / 1000) * 1000).toISOString();
  const account = await tv.getAuditAccount();
  const existing = await loadRecord(dir, pairId + ".json");
  const intentName = pairId + ".create";
  const intent = await loadRecord(dir, intentName);
  if (!existing && intent && !id.safeParse(intent.plan?.template?.id).success) return ownershipUnconfirmed();
  if (intent?.plan && (intent.plan.account !== digest(account) || intent.plan.template?.id !== args.template_alert_id ||
      intent.plan.pairId !== pairId || intent.plan.expires !== expires || digest(intent.plan) !== intent.hash)) return held("pair_id_already_bound");
  if (existing) {
    if (!intent || receipt.parse(existing).account !== digest(account)) return held("pair_id_already_bound");
    return manageAuditPair(tv, dir, { action: "check", pair_id: pairId, confirm: false }, now);
  }
  if (await loadRecord(dir, pairId + ".cancelled")) return stopIssuedAlerts(tv, dir, pairId, account, args.confirm);
  // Check both requests before reading back an earlier alert that recovery
  // may already have stopped. Neither a preview nor a retry can resolve a lost ID.
  const requests = [];
  for (const mode of ["strategy", "alerts"]) {
    const claimName = pairId + "." + mode;
    const issuedName = claimName + ".issued";
    const name = "MCP audit " + pairId + " " + mode;
    const claim = await loadRecord(dir, claimName);
    const issued = await loadRecord(dir, issuedName);
    if (claim || issued) {
      if (!intent?.plan) return ownershipUnconfirmed();
      if (!claim || !issued || claim.hash !== intent.hash || issued.hash !== intent.hash ||
          !id.safeParse(issued.id).success) {
        return { ...held("creation_uncertain_do_not_resend"), unresolved: [name], next_action: "cancel_creation" };
      }
    }
    requests.push({mode, name, claimName, issuedName, issued});
  }
  if (Date.parse(expires) <= now || Date.parse(expires) > now + 30 * 86400000) throw new Error("expiration must be within the next 30 days");
  const candidate: AuditAlert | undefined = intent?.template ?? (await tv.getAuditAlerts([args.template_alert_id], true))[0];
  if (!candidate?.active) return held("active_strategy_template_required");
  const template = candidate;
  const plan = { account: digest(account), template: identity(template), expires, pairId };
  const planHash = digest(plan);
  if (intent && intent.hash !== planHash) return held("pair_id_already_bound");
  if (await tv.getAuditAccount() !== account) return held("alert_account_changed");
  const occupied = await registeredAlertIds(dir, pairId, plan.account);
  if (requests.some(request => request.issued && occupied.has(request.issued.id))) {
    return { ...held("alert_already_registered"), next_action: "cancel_creation" };
  }
  const names = requests.map(request => request.name);
  if (!args.confirm) return { status: "preview", names, expires, pair_id: pairId, template_alert_id: template.id, external_notifications: false };
  if (!intent) await saveOnce(dir, intentName, { hash: planHash, plan, template });
  const created: AuditAlert[] = [];
  for (const request of requests) {
    const {name, mode, claimName, issuedName} = request;
    const condition = { ...template.condition, strategy_mode: mode };
    const message = mode === "strategy" ? fillTemplate : "";
    const context = `pair=${pairId} mode=${mode}` +
      (created.length ? `; previous alert ID ${created[0].id} active before this request` : "");
    const progress = {
      pair_id: pairId, mode,
      ...(created.length ? { previous_alert_id: created[0].id, previous_active_at_readback: true } : {}),
    };
    const incomplete = (reason: string, next_action: "cancel_creation" | "retry_same_plan" | "manual_review" = "cancel_creation") =>
      ({ ...held(reason), ...progress, next_action });
    const reportFailure = (error: unknown): never => {
      throw new Error(`${context}: ${error}. Check the recorded IDs and use cancel_creation if abandoning the plan.`, { cause: error });
    };
    let issued = request.issued;
    if (!issued) {
      const alerts = await tv.listAlerts().catch(reportFailure);
      if (alerts.some(a => a.name === name)) return incomplete("alert_name_collision", created.length ? "cancel_creation" : "manual_review");
      await saveOnce(dir, claimName, { hash: planHash }).catch(reportFailure);
      try {
        const alertId = await tv.changeAuditAlerts("create_alert", {
          symbol: template.sourceSymbol, resolution: template.timeframe, conditions: [condition],
          message, name, expiration: expires, auto_deactivate: false, email: false, sms_over_email: false, mobile_push: false,
          popup: false, sound_file: "", sound_duration: 0, web_hook: null
        }, account);
        issued = { id: id.parse(alertId), hash: planHash };
      } catch (error) {
        // CdpClient only raises TradingViewNotAvailableError during discovery
        // or the socket handshake, before Runtime.evaluate has been dispatched.
        // A closed connection or evaluation timeout after dispatch is uncertain.
        if (error instanceof AlertChangeNotSentError || error instanceof TradingViewNotAvailableError) {
          try {
            await unlink(join(dir, claimName));
          } catch (releaseError) {
            throw new Error(`${context}: ${error}; claim release failed: ${releaseError}. Do not resend. Review with cancel_creation.`, { cause: error });
          }
          try {
            await syncDirectoryEntry(dir);
          } catch (syncError) {
            throw new AlertChangeNotSentError(
              `${context}: ${error.message}. Unsent claim removed, directory sync failed: ${syncError}. Safe to retry the same plan if the claim remains absent, otherwise use cancel_creation.`, { cause: error });
          }
          throw new AlertChangeNotSentError(
            `${context}: ${error.message}. Restore the original session to retry the same plan or use cancel_creation.`, { cause: error });
        }
        let detail: string;
        let followUp = "use cancel_creation";
        try {
          const recovery = await stopIssuedAlerts(tv, dir, pairId, account, true, "uncertain");
          if ("next_action" in recovery && recovery.next_action === "manual_review") followUp = "manual_review required";
          detail = JSON.stringify(recovery);
        } catch (recoveryError) {
          detail = "failed: " + String(recoveryError);
        }
        throw new Error(`${context}: ${error}; partial creation recovery: ${detail}; do not resend, ${followUp}`, { cause: error });
      }
      try {
        await saveOnce(dir, issuedName, issued);
      } catch (error) {
        throw new Error(`${context}: Could not confirm storage of ${mode} alert ID ${issued.id}: ${error}. Check TradingView before cancel_creation; do not resend.`, { cause: error });
      }
      // This ID was unknown during the preflight check of saved receipts.
      if (occupied.has(issued.id)) return incomplete("alert_already_registered");
    }
    const alert_id = id.parse(issued.id);
    let rows: AuditAlert[];
    try {
      rows = await tv.getAuditAlerts([alert_id]);
    } catch (error) {
      const failure = creationReadFailure(error, [alert_id]);
      if (failure) return { ...progress, ...failure, alert_id };
      throw new Error(`${context} alert_id=${alert_id}: ${error}. Retry the same plan to recheck this ID or use cancel_creation if abandoning it.`, { cause: error });
    }
    // An empty successful read cannot establish a mismatch. The saved receipt
    // lets a retry read this ID again without sending its create request.
    if (rows.length === 0) {
      return { ...incomplete("created_alert_readback_pending", "retry_same_plan"), alert_id: issued.id };
    }
    const [a] = rows;
    if (rows.length !== 1 || !a || a.id !== issued.id || a.name !== name || !a.active || !a.externalOff || a.symbol !== template.symbol || a.timeframe !== template.timeframe ||
      a.message !== message || digest(a.condition) !== digest(condition) || digest(a.sourceSymbol) !== digest(template.sourceSymbol) ||
      Date.parse(a.expires) !== Date.parse(expires)) return incomplete("created_alert_readback_mismatch");
    created.push(a);
  }
  const ids = { pair_id: pairId, order_id: created[0].id, calls_id: created[1].id };
  const registration = { ...ids, phase: "registration", both_active_at_readback: true };
  try {
    const result = await manageAuditPair(tv, dir, { action: "register", ...ids, confirm: true }, now);
    if (result.status !== "held" || !("reason" in result)) return result;
    return { ...result, ...registration,
      next_action: result.reason === "eligible_pair_unavailable" ? "retry_same_plan" : "manual_review" };
  } catch (error) {
    const failure = creationReadFailure(error, [ids.order_id, ids.calls_id]);
    if (failure) return { ...registration, ...failure };
    throw new Error(`pair=${pairId} phase=registration order_id=${ids.order_id} calls_id=${ids.calls_id} both active at last individual readback: ${error}. Perform manual_review of the registration and both IDs before further action.`, { cause: error });
  }
}

async function stopIssuedAlerts(tv: AuditApi, dir: string, pairId: string, account: number, confirm: boolean, recovery: "explicit" | "uncertain" = "explicit") {
  const intent = await loadRecord(dir, pairId + ".create");
  if (!intent?.plan || intent.plan.account !== digest(account) || intent.plan.pairId !== pairId ||
    !id.safeParse(intent.plan.template?.id).success || digest(intent.plan) !== intent.hash) return ownershipUnconfirmed();
  const occupied = await registeredAlertIds(dir, pairId, intent.plan.account);
  const ids: number[] = [], unresolved: string[] = [], protectedIds: number[] = [], readFailed: number[] = [];
  const identityErrors: { ids: number[]; reason: string }[] = [];
  function recordReadError(error: unknown, requested: number[]) {
    if (error instanceof InvalidAuditAlertError) identityErrors.push({ ids: requested, reason: error.message });
    else readFailed.push(...requested);
  }
  for (const mode of ["strategy", "alerts"]) {
    const claim = await loadRecord(dir, pairId + "." + mode);
    const issued = await loadRecord(dir, pairId + "." + mode + ".issued");
    if (!claim && !issued) continue;
    const name = "MCP audit " + pairId + " " + mode;
    if (claim?.hash !== intent.hash || issued?.hash !== intent.hash || !id.safeParse(issued.id).success) {
      unresolved.push(name);
      continue;
    }
    if (occupied.has(issued.id)) {
      protectedIds.push(issued.id);
      continue;
    }
    let a: AuditAlert | undefined;
    try {
      [a] = await tv.getAuditAlerts([issued.id], true);
    } catch (error) {
      recordReadError(error, [issued.id]);
      continue;
    }
    if (!a || a.id !== issued.id || a.id === intent.plan.template.id || a.name !== name || a.mode !== mode) {
      unresolved.push(name);
      continue;
    }
    if (a.active) ids.push(a.id);
  }
  const details = { ids, unresolved, protected_ids: protectedIds, read_failed_ids: readFailed, identity_errors: identityErrors };
  if (!confirm) return { status: "cancel_preview", ...details, ...(identityErrors.length ? { next_action: "manual_review" } : {}) };
  if (recovery === "explicit" && !await loadRecord(dir, pairId + ".cancelled")) {
    await saveOnce(dir, pairId + ".cancelled", { hash: intent.hash });
  }
  if (ids.length) {
    await tv.changeAuditAlerts("stop_alerts", { alert_ids: ids }, account);
    const rows = await tv.getAuditAlerts(ids).catch(error => {
      recordReadError(error, ids);
      return [];
    });
    if (rows.length !== ids.length || ids.some(id => !rows.some(a => a.id === id && a.active === false))) {
      return { ...held("partial_stop_unconfirmed"), ...details, next_action: identityErrors.length ? "manual_review" : "cancel_creation" };
    }
  }
  const verified = { ...details, stopped_ids: ids };
  if (identityErrors.length) return { ...held("partial_creation_needs_review"), ...verified, next_action: "manual_review" };
  if (readFailed.length) return { ...held("partial_creation_read_failed"), ...verified, next_action: "cancel_creation" };
  if (unresolved.length) {
    return { ...held("partial_creation_needs_review"), ...verified,
      next_action: recovery === "explicit" ? "manual_review" : "cancel_creation" };
  }
  // Protected IDs belong to a different registered pair and require no further action here.
  return { status: "creation_cancelled", ...verified };
}
