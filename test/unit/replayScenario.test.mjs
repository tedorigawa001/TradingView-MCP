import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { checkReplayScenario as check } from "../../build/replayScenario.js";
import { createServer } from "../../build/server.js";

const hash = n => "sha256:" + n.repeat(64);
const target = { chartIndex:0, studyId:"test", seriesId:"series", symbol:"OANDA:GBPJPY",
  timeframe:"1", pineId:"USER;12345678", pineVersion:"1.0", inputsSha256:hash("0") };
const exit = {position:0,balanceMinor:9900,closedUnits:1000,netMinor:-100,fillTicks:99,exitReason:"sl"};
const state = {position:1000,balanceMinor:10000,entryMs:1000,entryTicks:100,stopTicks:90,targetTicks:120,initialRTicks:10,
  pendingUnits:0,restoredDueMs:0,restoredUntilMs:0,maxDrawdownMinor:0,continuityId:"state-1"};
const cases = {
  stop_loss:[{position:1000,balanceMinor:10000,exitLevelTicks:99},{...exit,lowTicks:98,highTicks:100}],
  take_profit:[{position:1000,balanceMinor:10000,exitLevelTicks:101},{...exit,lowTicks:100,highTicks:102,fillTicks:101,balanceMinor:10100,netMinor:100,exitReason:"tp"}],
  time_exit:[{position:1000,balanceMinor:10000,heldBars:54,limitBars:55},{...exit,heldBars:55,exitReason:"time"}],
  cooldown_boundary:[{untilMs:120000,cooldownActive:true,entrySent:false},{untilMs:120000,cooldownActive:false}],
  minimum_size:[{candidateUnits:999,minimumUnits:1000},{entrySent:false,reason:"below_minimum_size"}],
  insufficient_margin:[{freeMarginMinor:1499,requiredMarginMinor:1500},{entrySent:false,reason:"insufficient_margin"}],
  fill_gap:[{plannedTicks:100,pendingUnits:1000,balanceMinor:10000,freeMarginMinor:1499,requiredMarginMinor:1400},{fillTicks:110,freeMarginMinor:1499,requiredMarginMinor:1500,
    entrySent:false,reason:"insufficient_margin",stopped:true,balanceMinor:10000}],
  missing_bar:[{pendingDueMs:60000,pendingUnits:1000,balanceMinor:10000},{dueBarPresent:false,nextAvailableOpenMs:120000,stopped:true,entrySent:false,reason:"data_gap",balanceMinor:10000}],
  exit_collision:[{position:1000,balanceMinor:10000},{...exit,emergencyTriggered:true,bracketTriggered:true}],
  restart_restore:[state,state],
};
function fixture(kind) {
  const [before,after] = cases[kind];
  const plan = {kind,target:structuredClone(target),
    before:{barCloseMs:60000,values:structuredClone(before)},after:{barCloseMs:kind==="restart_restore"?60000:kind==="missing_bar"?180000:120000,values:structuredClone(after)}};
  const p = check({plan});
  assert.equal(p.status,"prepared");
  const point = (phase,n) => ({...structuredClone(plan[phase]),target:structuredClone(target),sessionId:"scenario-123",
    appInstanceId:kind==="restart_restore"?phase:"app",evidenceSha256:hash(n),
    calculation:{finalUpdateId:phase,calculatedFrom:phase,reportBarCloseMs:plan[phase].barCloseMs,complete:true}});
  return {plan,capture:{planSha256:p.planSha256,before:point("before","1"),after:point("after","2")}};
}
for (const kind of Object.keys(cases)) test(kind + " matches only supplied evidence and detects a changed outcome",() => {
  const d = fixture(kind), r = check(d);
  assert.equal(r.status,"observations_match");
  assert.equal(r.adoptionAuthorized,false);
  assert.equal(r.executionAuthorized,false);
  const v = d.capture.after.values;
  if ("balanceMinor" in v) v.balanceMinor++;
  else if ("entrySent" in v) v.entrySent = true;
  else v.cooldownActive = true;
  const diff = check(d);
  assert.equal(diff.status,"different");
  assert.equal(diff.phase,"after");
  assert.equal(diff.differences.length,1);
});

for (const [reason, mutate] of [
  ["plan_changed",d=>d.plan.target.chartIndex++],
  ["mixed_scenario_session",d=>d.capture.after.sessionId="other"],
  ["app_instance_mismatch",d=>d.capture.after.appInstanceId="other"],
  ["target_or_bar_mismatch",d=>d.capture.before.target.inputsSha256=hash("3")],
  ["target_or_bar_mismatch",d=>d.capture.after.barCloseMs--],
  ["incomplete_observation",d=>delete d.capture.after.values.fillTicks],
  ["reused_observation",d=>d.capture.after.evidenceSha256=d.capture.before.evidenceSha256],
  ["reused_bar_update",d=>d.capture.after.calculation.finalUpdateId=d.capture.after.calculation.calculatedFrom="before"],
  ["report_calculation_unconfirmed",d=>d.capture.after.calculation=null],
  ["report_calculation_unconfirmed",d=>d.capture.after.calculation.complete=false],
  ["report_calculation_unconfirmed",d=>d.capture.after.calculation.calculatedFrom="old"],
  ["report_calculation_unconfirmed",d=>d.capture.after.calculation.reportBarCloseMs--],
]) test("incomplete/mixed evidence takes precedence over an apparent mismatch: "+mutate, () => {
  const d = fixture("time_exit");
  d.capture.before.values.position++;
  mutate(d);
  const r = check(d);
  assert.deepEqual([r.status,r.reason,r.adoptionAuthorized],["held",reason,false]);
});

for (const [kind,mutate] of [
  ["exit_collision",p=>p.after.values.closedUnits*=2],
  ["exit_collision",p=>p.after.values.bracketTriggered=false],
  ["time_exit",p=>p.after.values.heldBars=54],
  ["cooldown_boundary",p=>p.after.barCloseMs++],
  ["minimum_size",p=>p.before.values.candidateUnits=1000],
  ["insufficient_margin",p=>p.before.values.freeMarginMinor=1500],
  ["missing_bar",p=>p.after.values.dueBarPresent=true],
  ["fill_gap",p=>p.before.values.plannedTicks=p.after.values.fillTicks],
  ["fill_gap",p=>p.before.values.requiredMarginMinor=1500],
  ["stop_loss",p=>p.before.values.exitLevelTicks=90],
  ["take_profit",p=>p.before.values.exitLevelTicks=110],
  ["missing_bar",p=>p.after.values.nextAvailableOpenMs=p.before.values.pendingDueMs],
  ["restart_restore",p=>p.after.values.initialRTicks++],
]) test("inconsistent "+kind+" expectation cannot be pinned: "+mutate,() => {
  const {plan} = fixture(kind);
  mutate(plan);
  assert.equal(check({plan}).status,"held");
});

test("MCP prepare and compare require no chart, replay, orders or forward ledger",async t => {
  const trap = new Proxy({}, {get(){throw Error("unexpected access");}});
  const server=createServer({tv:trap,forwardTests:trap,chartOperationLock:trap});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const c=new Client({name:"replay-scenario-test",version:"1"});
  await Promise.all([server.connect(b),c.connect(a)]); t.after(()=>c.close());
  const d=fixture("restart_restore");
  const call=async args=>JSON.parse((await c.callTool({name:"check_replay_scenario",arguments:args})).content[0].text);
  const preview=await call({plan:d.plan});
  d.capture.planSha256=preview.planSha256;
  assert.equal((await call(d)).status,"observations_match");
  d.capture.after.appInstanceId=d.capture.before.appInstanceId;
  assert.equal((await call(d)).reason,"app_instance_mismatch");
});

for (const direction of [1, -1]) test("take-profit limit protects the fill price for direction " + direction, () => {
  const {plan} = fixture("take_profit");
  plan.before.values.position = direction * 1000;
  const level = plan.before.values.exitLevelTicks;
  Object.assign(plan.after.values, {lowTicks:level-2, highTicks:level+2, fillTicks:level-direction});
  assert.equal(check({plan}).status,"held");
  plan.after.values.fillTicks = level+direction;
  assert.equal(check({plan}).status,"prepared");
});
test("changing a returned preview cannot change the required fields of another plan", () => {
  const {plan} = fixture("minimum_size");
  check({plan}).requiredFields[0].pop();
  assert.equal(check({plan}).status,"prepared");
  delete plan.before.values.minimumUnits;
  assert.equal(check({plan}).status,"held");
});
