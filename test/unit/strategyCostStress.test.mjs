import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { stressStrategyCosts as run } from "../../build/strategyCostStress.js";

const noon = Date.UTC(2025,0,1,12);
const band = (from,to,spread,slip) => ({fromMinuteUtc:from,toMinuteUtc:to,halfSpreadPoints:spread,slippagePoints:slip});
function fixture() {
  const base = {id:"base",sessions:[band(0,1440,0,0)],entryDelayMs:0,exitDelayMs:0,
    eventRules:[],extraGapPointsPerEligibleSide:0,commissionMinorPerLotPerSide:0};
  return {sample:{sourceKind:"synthetic",sourceSha256:"sha256:"+"a".repeat(64),symbol:"GBPJPY",currency:"JPY",
    moneyDecimals:0,lotUnits:1000,minimumUnits:1000,initialBalanceMinor:1000,pricePoint:"0.001 JPY",
    events:[{id:"release",type:"CPI",releaseMs:noon}],
    trades:[{id:"1",direction:"long",requestedUnits:2500,pointValuePerLotMinor:1,
      entry:{decisionMs:noon-1000,referenceMidPoints:100,gapStressEligible:false,delayedMids:[{delayMs:1000,midPoints:103}]},
      exit:{decisionMs:noon+60000,referenceMidPoints:110,gapStressEligible:true,delayedMids:[]},
      observed:{units:2000,entryMs:noon,exitMs:noon+60000,entryPoints:101,exitPoints:109,totalCommissionMinor:2}}]},
    scenarios:[base,{...base,id:"stress",sessions:[band(0,720,1,0),band(720,1440,3,1)],
      entryDelayMs:1000,eventRules:[{type:"CPI",beforeMs:1000,decayMs:120000,extraHalfSpreadPoints:4,extraSlippagePoints:2}],
      extraGapPointsPerEligibleSide:2,commissionMinorPerLotPerSide:1}]};
}

test("both legs, delayed UTC session, event decay, gap and fees reconcile exactly",()=>{
  const r=run(fixture()),[base,stress]=r.modeled;
  assert.equal(base.netProfitMinor,20);
  assert.equal(r.suppliedFills.metrics.netProfitMinor,14);
  assert.equal(r.suppliedFills.coverage,"complete");
  assert.deepEqual(stress.costMinor,{delay:6,sessionSpread:12,eventSpread:12,sessionSlip:4,eventSlip:6,gap:4,commission:4});
  assert.equal(stress.roundedDown,1);
  assert.equal(stress.totalRoundTripLots,2);
  assert.equal(stress.totalCostMinor,48);
  assert.equal(stress.netProfitMinor,-28);
  assert.equal(stress.netChangeFromBaselineMinor,-48);
  assert.equal(stress.maxDrawdownMinor,28);
  assert.equal(stress.extraCostToBreakEvenMinorPerLot,-14);
});
test("favorable delay retains its sign for a short; spread at both fills remains a cost",()=>{
  const d=fixture();d.sample.trades[0].direction="short";
  const r=run(d);
  assert.equal(r.modeled[1].costMinor.delay,-6);
  assert.equal(r.modeled[1].netProfitMinor,-56);
  assert.equal(r.suppliedFills.metrics.netProfitMinor,-18);
});
test("event pre-window inclusive, release peak, decay end exclusive and upward point rounding",()=>{
  for(const [elapsed,points] of [[-1001,0],[-1000,4],[0,4],[60000,2],[119999,1],[120000,0]]){
    const d=fixture(), t=d.sample.trades[0]; d.scenarios[1].entryDelayMs=0;
    t.observed=null;t.entry.decisionMs=noon+elapsed;t.exit.decisionMs=noon+180000;
    assert.equal(run(d).modeled[1].costMinor.eventSpread,points*2);
  }
});
test("overlapping releases apply the largest surcharge independently per component",()=>{
  const d=fixture();
  d.sample.events.push({id:"second",type:"CPI",releaseMs:noon-1000},{id:"other",type:"NFP",releaseMs:noon});
  d.scenarios[1].eventRules.push({type:"NFP",beforeMs:0,decayMs:60000,extraHalfSpreadPoints:2,extraSlippagePoints:5});
  const r=run(d).modeled[1];
  assert.equal(r.costMinor.eventSpread,12);
  assert.equal(r.costMinor.eventSlip,12);
});
test("mid price gap observed during delay is included once when additional stress is zero",()=>{
  const d=fixture(); const stress={...d.scenarios[0],entryDelayMs:1000,id:"delay"};
  d.scenarios[1]=stress;
  const r=run(d).modeled[1];
  assert.equal(r.netProfitMinor,14);
  assert.equal(r.totalCostMinor,6);
  assert.equal(r.costMinor.gap,0);
});
test("partial fills are reported on their own coverage; omitted fills do not become zero P&L",()=>{
  const d=fixture(),t=structuredClone(d.sample.trades[0]);t.id="2";t.observed=null;d.sample.trades.push(t);
  const r=run(d);
  assert.equal(r.suppliedFills.coverage,"partial");assert.equal(r.suppliedFills.missingRecords,1);
  assert.equal(r.suppliedFills.metrics.netProfitMinor,14);assert.equal(r.modeled[0].netProfitMinor,40);
});
test("an eligible order can have an observed partial fill below the minimum order size",()=>{
  const d=fixture();
  d.sample.minimumUnits=2000;
  d.sample.trades[0].observed.units=1000;
  const r=run(d);
  assert.equal(r.suppliedFills.metrics.netProfitMinor,6);
  assert.equal(r.modeled[0].totalRoundTripLots,2);
  d.sample.trades[0].requestedUnits=1500;
  assert.throws(()=>run(d),/quantity/);
});
test("minimum-unit boundary, no executed lots and zero break-even headroom are distinct",()=>{
  const d=fixture(), t=d.sample.trades[0];t.observed=null;t.requestedUnits=999;
  let r=run(d);
  assert.equal(r.suppliedFills.metrics,null);assert.equal(r.modeled[0].skippedMinimum,1);
  assert.equal(r.modeled[0].extraCostToBreakEvenMinorPerLot,null);
  t.requestedUnits=1000;t.exit.referenceMidPoints=100;
  r=run(d);assert.equal(r.modeled[0].extraCostToBreakEvenMinorPerLot,0);
});
test("same-time exits update realized drawdown once, starting from initial equity",()=>{
  const d=fixture(),t=structuredClone(d.sample.trades[0]);t.id="2";t.direction="short";d.sample.trades.push(t);
  const r=run(d);assert.equal(r.modeled[0].maxDrawdownMinor,0);assert.equal(r.modeled[0].netProfitMinor,0);
  assert.equal(r.suppliedFills.metrics.maxDrawdownMinor,4);
});
test("sample and model provenance are deterministic and independently bound",()=>{
  const d=fixture(), r=run(d);
  d.expectedSampleSha256=r.sampleSha256;
  assert.deepEqual(run(d),r);
  d.scenarios[0].commissionMinorPerLotPerSide=1;
  assert.notEqual(run(d).runSha256,r.runSha256);
  d.sample.trades[0].observed.exitPoints++;
  assert.throws(()=>run(d),/digest mismatch/);
});
for (const [name,change] of [
  ["missing exact delayed mid",d=>d.sample.trades[0].entry.delayedMids=[]],
  ["duplicate delayed mid",d=>d.sample.trades[0].entry.delayedMids.push(d.sample.trades[0].entry.delayedMids[0])],
  ["session gap",d=>d.scenarios[1].sessions[1].fromMinuteUtc++],
  ["session overlap",d=>d.scenarios[1].sessions[0].toMinuteUtc++],
  ["duplicate rule",d=>d.scenarios[1].eventRules.push(d.scenarios[1].eventRules[0])],
  ["modeled exit before entry",d=>{d.sample.trades[0].exit.decisionMs=noon-500;}],
  ["unusable sell price",d=>d.scenarios[1].extraGapPointsPerEligibleSide=110],
  ["non-aligned measured fill",d=>d.sample.trades[0].observed.units=1500],
  ["unsafe net",d=>d.sample.trades[0].pointValuePerLotMinor=Number.MAX_SAFE_INTEGER],
]) test("rejects "+name,()=>{const d=fixture();change(d);assert.throws(()=>run(d));});
test("MCP evaluates an offline scenario without chart or ledger access",async t=>{
  const trap=new Proxy({}, {get(){throw Error("unexpected live access");}});
  const server=createServer({tv:trap,forwardTests:trap,chartOperationLock:trap});
  const [a,b]=InMemoryTransport.createLinkedPair(); const c=new Client({name:"cost-test",version:"1"});
  await Promise.all([server.connect(b),c.connect(a)]);t.after(()=>c.close());
  const d=fixture(); const res=await c.callTool({name:"stress_test_execution_costs",arguments:d});
  assert.ok(!res.isError,res.content[0].text);
  assert.deepEqual(JSON.parse(res.content[0].text),run(d));
});

test("unmatched case-sensitive event rule cannot silently omit release costs", () => {
  const data = fixture();
  data.scenarios[1].eventRules[0].type = "cpi";
  assert.throws(() => run(data), /event rule type absent/);
});
