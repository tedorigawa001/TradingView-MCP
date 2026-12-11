import { createHash } from "node:crypto";
import { z } from "zod";

const id = z.string().regex(/^[\w:;./!-]{1,128}$/);
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const int = z.number().int().safe();
const positive = int.positive();
const natural = int.nonnegative();
const target = z.strictObject({
  chartIndex: natural, studyId: id, seriesId: id, symbol: id,
  timeframe: z.string().regex(/^[1-9]\d{0,3}$/),
  pineId: z.string().regex(/^USER;\w{8,64}$/), pineVersion: z.string().regex(/^\d+(\.\d+)?$/),
  inputsSha256: sha,
});
const kinds = ["stop_loss", "take_profit", "time_exit", "cooldown_boundary", "minimum_size",
  "insufficient_margin", "fill_gap", "missing_bar", "exit_collision", "restart_restore"] as const;
type Kind = typeof kinds[number];
const values = z.strictObject({
  position: int, balanceMinor: int, exitLevelTicks: positive, fillTicks: positive, plannedTicks: positive,
  lowTicks: positive, highTicks: positive, nextAvailableOpenMs: positive, entryMs: positive.nullable(),
  closedUnits: natural, netMinor: int, exitReason: z.enum(["sl","tp","time","emergency"]),
  heldBars: natural, limitBars: positive, untilMs: positive, cooldownActive: z.boolean(),
  candidateUnits: natural, minimumUnits: positive, freeMarginMinor: int, requiredMarginMinor: natural,
  entrySent: z.boolean(), reason: z.enum(["below_minimum_size","insufficient_margin","data_gap"]),
  pendingDueMs: positive, pendingUnits: int, stopped: z.boolean(), emergencyTriggered: z.boolean(),
  bracketTriggered: z.boolean(), dueBarPresent: z.boolean(), entryTicks: positive.nullable(), stopTicks: positive.nullable(),
  targetTicks: positive.nullable(), initialRTicks: positive.nullable(), restoredUntilMs: natural,
  restoredDueMs: natural, maxDrawdownMinor: natural, continuityId: id,
}).partial();
type Values = z.infer<typeof values>;
type Fields = (keyof Values)[];
const exitBefore: Fields = ["position","balanceMinor","exitLevelTicks"];
const exitAfter: Fields = ["position","balanceMinor","closedUnits","fillTicks","netMinor","exitReason"];
const restart: Fields = ["position","balanceMinor","entryMs","entryTicks","stopTicks","targetTicks","initialRTicks",
  "pendingUnits","restoredDueMs","restoredUntilMs","maxDrawdownMinor","continuityId"];
const required: Record<Kind,[Fields,Fields]> = {
  stop_loss: [exitBefore,[...exitAfter,"lowTicks","highTicks"]], take_profit: [exitBefore,[...exitAfter,"lowTicks","highTicks"]],
  time_exit: [["position","balanceMinor","heldBars","limitBars"],[...exitAfter,"heldBars"]],
  cooldown_boundary: [["untilMs","cooldownActive","entrySent"],["untilMs","cooldownActive"]],
  minimum_size: [["candidateUnits","minimumUnits"],["entrySent","reason"]],
  insufficient_margin: [["freeMarginMinor","requiredMarginMinor"],["entrySent","reason"]],
  fill_gap: [["plannedTicks","pendingUnits","balanceMinor","freeMarginMinor","requiredMarginMinor"],["fillTicks","freeMarginMinor","requiredMarginMinor","entrySent","reason","stopped","balanceMinor"]],
  missing_bar: [["pendingDueMs","pendingUnits","balanceMinor"],["dueBarPresent","nextAvailableOpenMs","stopped","entrySent","reason","balanceMinor"]],
  exit_collision: [["position","balanceMinor"],[...exitAfter,"emergencyTriggered","bracketTriggered"]],
  restart_restore: [restart,restart],
};
const step = z.strictObject({ barCloseMs: positive, values });
const planSchema = z.strictObject({ kind: z.enum(kinds), target, before: step, after: step });
const observation = step.extend({
  target, sessionId: id, appInstanceId: id, evidenceSha256: sha,
  // References exported with the report. Such references alone cannot authenticate the publisher.
  calculation: z.strictObject({ finalUpdateId:id, calculatedFrom:id, reportBarCloseMs:positive,
    complete:z.boolean() }).nullable(),
});
export const replayScenarioSchema = z.strictObject({
  plan: planSchema,
  capture: z.strictObject({ planSha256: sha, before: observation, after: observation }).optional(),
});
type Plan = z.infer<typeof planSchema>;
const same = (a: unknown,b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function validPlan(p: Plan) {
  const a = p.before.values, b = p.after.values;
  const [pre, post] = required[p.kind];
  const exact = (v:Values, keys:Fields) => Object.keys(v).length === keys.length && keys.every(k => v[k] !== undefined);
  if (!exact(a,pre) || !exact(b,post)) return false;
  if (p.kind === "restart_restore") {
    const hasPosition = a.position !== 0;
    return p.before.barCloseMs === p.after.barCloseMs && restart.every(k => a[k] === b[k]) &&
      ["entryMs","entryTicks","stopTicks","targetTicks","initialRTicks"].every(k => (a[k as keyof Values] !== null) === hasPosition) &&
      (!hasPosition || a.entryMs! <= p.before.barCloseMs) &&
      (a.pendingUnits === 0) === (a.restoredDueMs === 0);
  }
  if (p.before.barCloseMs >= p.after.barCloseMs) return false;
  switch (p.kind) {
    case "stop_loss": case "take_profit": case "time_exit": case "exit_collision": {
      const endBalance = a.balanceMinor! + b.netMinor!;
      if (!a.position || b.position !== 0 || b.closedUnits !== Math.abs(a.position) ||
          !Number.isSafeInteger(endBalance) || b.balanceMinor !== endBalance) return false;
      if (p.kind === "exit_collision") return b.emergencyTriggered && b.bracketTriggered && b.exitReason !== "time";
      if (p.kind === "time_exit") return b.exitReason === "time" && a.heldBars === a.limitBars! - 1 && b.heldBars === a.limitBars;
      const downside = (a.position > 0) === (p.kind === "stop_loss");
      if (p.kind === "take_profit" && (a.position > 0 ? b.fillTicks! < a.exitLevelTicks! : b.fillTicks! > a.exitLevelTicks!))
        return false;
      return b.exitReason === (p.kind === "stop_loss" ? "sl" : "tp") &&
        b.lowTicks! <= b.fillTicks! && b.fillTicks! <= b.highTicks! &&
        (downside ? b.lowTicks! <= a.exitLevelTicks! : b.highTicks! >= a.exitLevelTicks!);
    }
    case "cooldown_boundary": return a.cooldownActive && !a.entrySent && !b.cooldownActive &&
      a.untilMs === b.untilMs && p.before.barCloseMs < a.untilMs! && p.after.barCloseMs === a.untilMs;
    case "minimum_size": return a.candidateUnits! < a.minimumUnits! && !b.entrySent && b.reason === "below_minimum_size";
    case "insufficient_margin": return a.freeMarginMinor! < a.requiredMarginMinor! && !b.entrySent && b.reason === "insufficient_margin";
    case "fill_gap": return a.pendingUnits !== 0 && a.plannedTicks !== b.fillTicks && a.freeMarginMinor! >= a.requiredMarginMinor! &&
      b.freeMarginMinor === a.freeMarginMinor && b.freeMarginMinor! < b.requiredMarginMinor! &&
      b.stopped && !b.entrySent && b.reason === "insufficient_margin" && a.balanceMinor === b.balanceMinor;
    case "missing_bar": return a.pendingUnits !== 0 && p.before.barCloseMs <= a.pendingDueMs! &&
      a.pendingDueMs! < b.nextAvailableOpenMs! && b.nextAvailableOpenMs! < p.after.barCloseMs && b.dueBarPresent === false && b.stopped && !b.entrySent &&
      b.reason === "data_gap" && a.balanceMinor === b.balanceMinor;
  }
}

export function checkReplayScenario(input: z.input<typeof replayScenarioSchema>) {
  const safety = { diagnosticOnly: true, adoptionAuthorized: false, executionAuthorized: false };
  const parsed = replayScenarioSchema.safeParse(input);
  const held = (reason:string) => ({ ...safety, status:"held", reason });
  if (!parsed.success || !validPlan(parsed.data.plan)) return held("invalid_plan_or_capture");
  const { plan, capture } = parsed.data;
  const planSha256 = "sha256:" + createHash("sha256").update(JSON.stringify(plan)).digest("hex");
  const base = { ...safety, kind: plan.kind, planSha256 };
  if (!capture) return { ...base, status:"prepared", requiredFields: required[plan.kind].map(fields => [...fields]) };
  if (capture.planSha256 !== planSha256) return held("plan_changed");
  const phases = ["before","after"] as const;
  if (capture.before.sessionId !== capture.after.sessionId) return held("mixed_scenario_session");
  if ((capture.before.appInstanceId !== capture.after.appInstanceId) !== (plan.kind === "restart_restore"))
    return held("app_instance_mismatch");
  if (capture.before.evidenceSha256 === capture.after.evidenceSha256) return held("reused_observation");
  for (const [i,phase] of phases.entries()) {
    const row = capture[phase], expected = plan[phase];
    if (!same(row.target, plan.target) || row.barCloseMs !== expected.barCloseMs) return held("target_or_bar_mismatch");
    const keys = required[plan.kind][i];
    if (Object.keys(row.values).length !== keys.length || keys.some(k => row.values[k] === undefined)) return held("incomplete_observation");
    if (!row.calculation?.complete || row.calculation.finalUpdateId !== row.calculation.calculatedFrom ||
      row.calculation.reportBarCloseMs !== row.barCloseMs) return held("report_calculation_unconfirmed");
  }
  if (plan.kind !== "restart_restore" && capture.before.calculation!.finalUpdateId === capture.after.calculation!.finalUpdateId)
    return held("reused_bar_update");
  for (const [i,phase] of phases.entries()) {
    const differences = required[plan.kind][i].filter(k => plan[phase].values[k] !== capture[phase].values[k])
      .map(field => ({ field, expected:plan[phase].values[field], observed:capture[phase].values[field] }));
    if (differences.length) return { ...base, status:"different", phase, differences };
  }
  return { ...base, status:"observations_match", evidenceSha256: phases.map(phase => capture[phase].evidenceSha256) };
}
