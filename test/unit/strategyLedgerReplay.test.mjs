import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { TradePathStore } from "../../build/backtestLedger.js";

const at = m => 1_800_000_000 + m * 60;
const flat = [0,5,-5,0], win = [0,60,-5,50], loss = [0,5,-110,-100];
const policy = {id:"test", takeProfitR:0.5, maxHoldingMinutes:2};
const account = {currency:"JPY", moneyDecimals:0, lotUnits:1000, minimumLots:1,
  initialBalanceMinor:20000, tickValuePerLotMinor:1, marginPerLotMinor:1000};
function fixture(paths, direction="long") {
  const side = direction === "long" ? 1 : -1;
  const ticks = n => 1000+side*n;
  const trades=[], bars=[];
  for (const [index,path] of paths.entries()) {
    const m = index*10;
    trades.push({id:"t"+index,direction,entryTime:at(m),entryTicks:1000,initialStopTicks:ticks(-100),
      exitTime:at(m+path.length-1),exitAtClose:true,exitTicks:ticks(path.at(-1)[3]),lots:2});
    path.forEach(([o,h,l,c],i)=>bars.push([at(m+i),ticks(o),ticks(side===1?h:l),ticks(side===1?l:h),ticks(c)]));
  }
  return {schemaVersion:"trade-paths-v1",symbol:"TEST:FX",sourceId:"fixture",sourceSha256:"sha256:"+"a".repeat(64),
    intervalSeconds:60,priceBasis:"mid",tickSize:0.01,confirmedThrough:at(600),trades,bars};
}
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),"ledger-replay-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new TradePathStore(dir);
  const trap=new Proxy({},{get(){throw Error("unexpected live access");}});
  const server=createServer({tradePaths:store,tv:trap,chartOperationLock:trap,forwardTests:trap});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:"ledger-replay-test",version:"1"});
  await Promise.all([server.connect(b),client.connect(a)]);
  t.after(()=>client.close());
  async function call(name,data,options) {
    const {artifact_id:artifactId}=await store.register(data);
    const r=await client.callTool({name,arguments:{artifactId,account,...options}});
    if (r.isError) throw Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  }
  return {client, simulate:(data,opts={})=>call("simulate_exit_policies",data,{policies:[policy],...opts}),
    replay:(data,opts={})=>call("replay_strategy_ledger",data,{mode:"fixed",...opts})};
}

test("fixed target, stop, time exit and gap slippage produce one fill per entry in both directions",async t=>{
  const {simulate}=await setup(t);
  for(const side of ["long","short"]) {
    const d=fixture([[win,loss],[loss,win],[flat,flat],[flat,[-120,60,-130,30]]],side);
    const r=await simulate(d,{costs:{commissionMinorPerLotPerSide:1}});
    const [baseline,candidate]=r.results;
    assert.equal(baseline.id,"recorded");
    assert.equal(candidate.status,"ok");
    assert.deepEqual(candidate.rows.map(x=>x.fills[0].reason),["take_profit","stop","time","stop"]);
    assert.deepEqual(candidate.rows.map(x=>x.netMinor),[96,-204,-4,-244]);
    assert.equal(candidate.rows[3].fills[0].time,at(31));
    assert.equal(candidate.rows[3].fills[0].ticks,side==="long"?880:1120);
    assert.equal(candidate.metrics.netProfitMinor,-356);
    assert.equal(candidate.metrics.maxDrawdownMinor,452);
    assert.equal(candidate.metrics.totalCostMinor,16);
  }
});

test("break-even, locked profit and trailing changes only apply on the next minute",async t=>{
  const {simulate}=await setup(t);
  const d=fixture([[win,[50,55,-10,20]],[win,[10,50,0,20]]]);
  const r=await simulate(d,{policies:[
    {id:"be",maxHoldingMinutes:2,protection:{triggerR:0.6,stopR:0}},
    {id:"lock",maxHoldingMinutes:2,protection:{triggerR:0.575,stopR:0.255}},
    {id:"trail",maxHoldingMinutes:2,trailing:{triggerR:0.5,distanceR:0.2}},
  ]});
  const fills=r.results.slice(1).map(r=>r.rows[0].fills[0]);
  assert.deepEqual(fills.map(f=>f.time),[at(1),at(1),at(1)]);
  assert.deepEqual(fills.map(f=>f.ticks),[1000,1025,1040]);
  assert.deepEqual(fills.map(f=>f.reason),["break_even","protection","trailing"]);
  assert.equal(r.results[2].rows[1].fills[0].ticks,1010);
});

test("partial lots conserve units, fees and realized profit, including same-minute fills",async t=>{
  const {simulate}=await setup(t);
  const d=fixture([[win,[50,120,40,90]],[[0,120,0,100]],[win,flat]]);
  d.trades[0].lots=3;
  d.trades[2].lots=1;
  const r=await simulate(d,{policies:[{...policy,takeProfitR:1,partial:{targetR:0.5,percent:50}}],
    costs:{commissionMinorPerLotPerSide:1,sessions:[{fromMinuteUtc:0,toMinuteUtc:1440,halfSpreadPoints:1,slippagePoints:1}]}});
  const [a,b,c]=r.results[1].rows;
  assert.deepEqual(a.fills.map(f=>[f.reason,f.units,f.remainingLots,f.costMinor]),
    [["partial",1000,2,6],["take_profit",2000,0,12]]);
  assert.equal(a.netMinor,232);
  assert.deepEqual(b.fills.map(f=>f.time),[at(10),at(10)]);
  assert.equal(c.fills.length,1);
  assert.equal(c.fills[0].reason,"time");
  assert.equal(c.partialStatus,"below_minimum");
  assert.equal(r.results[1].metrics.totalCostMinor,36);
});

const sizing={riskBps:100,marginPolicy:"skip"};
test("fixed lots vs recomputed risk, including prior losses and policy-driven changes to subsequent units",async t=>{
  const {replay}=await setup(t);
  const d=fixture([[win,loss],[win],[win]]);
  const fixed=await replay(d);
  assert.deepEqual(fixed.rows.map(r=>r.units),[2000,2000,2000]);
  const resized=await replay(d,{mode:"resize",sizing});
  assert.deepEqual(resized.rows.map(r=>r.units),[2000,1000,1000]);
  assert.deepEqual(resized.rows.map(r=>r.endingBalanceMinor),[19800,19850,19900]);
  assert.equal(resized.metrics.maxDrawdownMinor,200);
  const changed=await replay(d,{mode:"resize",sizing,policy});
  assert.deepEqual(changed.rows.map(r=>r.units),[2000,2000,2000]);
  assert.equal(changed.metrics.endingBalanceMinor,20300);
  const recent=await replay(d,{mode:"resize",sizing:{...sizing,recent:{lookback:1,scaleBps:5000}}});
  assert.deepEqual(recent.rows.map(r=>r.status),["filled","below_minimum","below_minimum"]);
  assert.equal(recent.metrics.skipped,2);
});

function fullSample() {
  const data=fixture([[flat,win,flat,win],[win]]);
  data.trades[0].exitTime=at(1);
  data.trades[0].exitTicks=1050;
  const additionalSignals=[1,2,3].map(m=>({id:"other"+m,direction:"long",entryTime:at(m),
    entryTicks:1000,initialStopTicks:900}));
  data.signalEvidence={sourceSha256:"sha256:"+"b".repeat(64),fromTime:at(0),toTime:at(12),
    complete:true,signalCount:5,additionalSignals,
    initial:{flat:true,pendingOrders:0,cooldownUntil:at(0),priorTradeCount:0,recentNetMinor:[]}};
  return data;
}
const full={mode:"full",policy,sizing,cooldownMinutes:1};
test("complete replay evaluates additional signals in order with occupancy and cooldown boundaries",async t=>{
  const {replay}=await setup(t);
  const result=await replay(fullSample(),full);
  assert.deepEqual(result.rows.map(r=>r.status),["filled","occupied","cooldown","filled","filled"]);
  assert.equal(result.rows[3].id,"other3");
  assert.equal(result.rows[3].opportunity,"additional");
  assert.equal(result.rows[1].endingBalanceMinor,20000);
  assert.equal(result.metrics.netProfitMinor,300);
  assert.equal(result.metrics.trades,3);
});

test("full mode holds without evidence or initial history and never scores an unconfirmed interval",async t=>{
  const {replay}=await setup(t);
  for (const [reason,change] of [
    ["incomplete_signals",d=>delete d.signalEvidence],
    ["incomplete_signals",d=>d.signalEvidence.complete=false],
    ["incomplete_signals",d=>d.signalEvidence.additionalSignals.pop()],
    ["initial_state_unconfirmed",d=>delete d.signalEvidence.initial],
    ["initial_state_unconfirmed",d=>d.signalEvidence.initial.flat=false],
    ["initial_state_unconfirmed",d=>d.signalEvidence.initial.pendingOrders=1],
    ["initial_history_unconfirmed",d=>d.signalEvidence.initial.priorTradeCount=1],
    ["ambiguous_signal",d=>d.signalEvidence.additionalSignals[0].id="t0"],
    ["ambiguous_signal",d=>d.signalEvidence.additionalSignals[0].entryTime=at(0)],
    ["signal_price_unconfirmed",d=>d.signalEvidence.additionalSignals[0].entryTicks++],
    ["outside_signal_window",d=>d.signalEvidence.toTime=at(10)],
    ["outside_signal_window",d=>d.signalEvidence.toTime=at(601)],
  ]) {
    const d=fullSample();
    change(d);
    const result=await replay(d,{...full,sizing:{...sizing,recent:{lookback:1,scaleBps:5000}}});
    assert.equal(result.reason,reason);
    assert.equal(result.status,"held");
    assert.equal(result.metrics,null);
    assert.deepEqual(result.rows,[]);
  }
});

test("uncertain exits and gaps hold the whole affected policy, with no partial profit",async t=>{
  const {simulate,replay}=await setup(t);
  const d=fixture([[win],[[0,80,-120,20]]]);
  const r=await simulate(d,{policies:[policy,{id:"other",takeProfitR:1,maxHoldingMinutes:1}]});
  assert.deepEqual(r.results.map(x=>x.status),["ok","held","ok"]);
  assert.equal(r.results[1].reason,"ambiguous_minute");
  assert.equal(r.results[1].metrics,null);
  assert.deepEqual(r.results[1].rows,[]);
  const gap=fixture([[win],[flat]]);
  assert.equal((await replay(gap,{policy})).reason,"missing_minute");
  const overlap=fixture([[flat],[flat]]);
  overlap.trades[1].entryTime=at(1);
  overlap.bars.push([at(1),1000,1005,995,1000]);
  overlap.bars.sort((a,b)=>a[0]-b[0]);
  assert.equal((await replay(overlap,{policy})).reason,"overlapping_position");
  assert.equal((await replay(d,{policy:{...policy,takeProfitR:0.501,partial:{targetR:0.5001,percent:50}}})).reason,
    "targets_collapse_on_tick_grid");
});

test("an unverified opening price cannot turn into a sizing or margin skip",async t=>{
  const {replay}=await setup(t);
  const d=fixture([[win],[flat,win]]);
  d.bars.splice(1,1);
  for (const overrides of [{minimumLots:3},{marginPerLotMinor:30000}]) {
    const r=await replay(d,{mode:"resize",sizing,account:{...account,...overrides}});
    assert.equal(r.status,"held");
    assert.equal(r.reason,"missing_entry");
    assert.equal(r.tradeId,"t1");
    assert.equal(r.metrics,null);
    assert.deepEqual(r.rows,[]);
  }
});

test("margin policies, minimum lot size, fees in risk budget and exact unit boundaries",async t=>{
  const {replay}=await setup(t);
  const d=fixture([[win]]);
  const limited={...account,marginPerLotMinor:10001};
  assert.equal((await replay(d,{account:limited})).reason,"fixed_margin_shortfall");
  const opts={account:limited,mode:"resize",sizing};
  assert.equal((await replay(d,opts)).rows[0].status,"margin");
  const reduced=await replay(d,{...opts,sizing:{...sizing,marginPolicy:"reduce_to_affordable"}});
  assert.equal(reduced.rows[0].units,1000);
  assert.equal(reduced.rows[0].reducedForMargin,true);
  const smaller=await replay(d,{mode:"resize",sizing,costs:{commissionMinorPerLotPerSide:1}});
  assert.equal(smaller.rows[0].units,1000);
  assert.equal(smaller.metrics.netProfitMinor,48);
  const min=await replay(d,{mode:"resize",sizing,account:{...account,initialBalanceMinor:19999,minimumLots:2}});
  assert.equal(min.rows[0].status,"below_minimum");
  assert.equal(min.metrics.trades,0);
  const capped=await replay(d,{mode:"resize",sizing:{...sizing,maximumLots:1}});
  assert.equal(capped.rows[0].units,1000);
});

test("cost rules use entry and each exit minute, spread only on a mid series",async t=>{
  const {simulate}=await setup(t);
  const d=fixture([[flat,win]]);
  const costs={commissionMinorPerLotPerSide:0,events:[{id:"e",type:"test",releaseMs:at(1)*1000}],
    eventRules:[{type:"test",beforeMs:0,decayMs:60000,extraHalfSpreadPoints:1,extraSlippagePoints:2}]};
  const r=await simulate(d,{costs});
  assert.equal(r.results[1].metrics.totalCostMinor,6);
  assert.equal(r.results[1].metrics.netProfitMinor,94);
  await assert.rejects(simulate({...d,priceBasis:"ask"},{costs}),/mid-price/);
  await assert.rejects(simulate(d,{costs:{...costs,events:[]}}),/absent/);
});

test("MCP strict read-only contract, pagination, stable run digest and partial fill gaps",async t=>{
  const {simulate,replay,client}=await setup(t);
  const tools=(await client.listTools()).tools;
  for (const name of ["simulate_exit_policies","replay_strategy_ledger"]) {
    const tool=tools.find(t=>t.name===name);
    assert.equal(tool.annotations.readOnlyHint,true);
    assert.equal(tool.annotations.openWorldHint,false);
  }
  const d=fixture([[flat,[55,90,-110,0]],[flat,win]]);
  const opts={policies:[{...policy,takeProfitR:1,partial:{percent:50,targetR:0.5}}],limit:1};
  const first=await simulate(d,opts);
  const second=await simulate(d,{...opts,offset:1});
  assert.deepEqual(first.results[1].rows[0].fills.map(f=>f.ticks),[1055,900]);
  assert.equal(first.results[1].nextOffset,1);
  assert.equal(second.results[1].nextOffset,null);
  assert.equal(first.runSha256,second.runSha256);
  assert.deepEqual(first.results[1].metrics,second.results[1].metrics);
  assert.notEqual(first.runSha256,(await simulate(d)).runSha256);
  for(const p of [{policies:[policy,policy]},{policies:[]},{file:"/tmp/data"},{policies:[{...policy,take_profit_r:2}]},
    {policies:[{...policy,protection:{triggerR:0.3,stopR:0.4}}]}]) await assert.rejects(simulate(d,p));
  await assert.rejects(replay(d,{mode:"resize"}));
  await assert.rejects(replay(d,{sizing}));
  await assert.rejects(replay(d,{mode:"full",policy,sizing}));
  delete d.trades[1].lots;
  assert.equal((await replay(d)).reason,"missing_or_invalid_lots");
});

test("reports comparison against the recorded ledger, without inventing a score when held",async t=>{
  const {simulate}=await setup(t);
  const d=fixture([[win,[0,2,-99,-90]]]);
  const result=await simulate(d,{policies:[policy,{...policy,id:"uncertain",takeProfitR:2,maxHoldingMinutes:3}]});
  assert.equal(result.symbol,d.symbol);
  assert.equal(result.results[1].netChangeFromRecordedMinor,280);
  assert.equal(result.results[1].maxDrawdownChangeMinor,-180);
  assert.equal(result.results[1].rows[0].fills[0].costMinor,0);
  assert.equal(result.results[2].netChangeFromRecordedMinor,null);
});
