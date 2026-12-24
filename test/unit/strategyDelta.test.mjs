import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import * as ledger from "../../build/backtestLedger.js";
import * as delta from "../../build/strategyTradeDependence.js";

const start=1800000000000;
const hash="sha256:"+"a".repeat(64);
const scope={symbol:"TEST:FX",currency:"JPY",moneyDecimals:0,initialBalanceMinor:20000,
  fromMs:start,toMs:start+86400000,lotUnits:1000};
function book(values) {
  const trades=values.map((v,i)=>{
    const signalMs=start+i*600000;
    return {id:"s"+i,signalMs,fill:v===null?null:{
      direction:"long",entryMs:signalMs,exitMs:signalMs+60000,
      units:v[2]??2000,grossMinor:v[0],costMinor:v[1],netProfitMinor:v[0]-v[1]}};
  });
  return {schemaVersion:"strategy-outcomes-v1",scope,sourceSha256:hash,complete:true,
    closedTradeCount:values.filter(Boolean).length,
    netProfitMinor:trades.reduce((n,x)=>n+(x.fill?.netProfitMinor??0),0),trades};
}
async function setup(t){
  const dir=await mkdtemp(join(tmpdir(),"delta-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const outcomes=new delta.StrategyOutcomeStore(join(dir,"outcomes"));
  const paths=new ledger.TradePathStore(join(dir,"paths"));
  const trap=new Proxy({},{get(){throw Error("unexpected live access")}});
  const server=createServer({strategyOutcomes:outcomes,tradePaths:paths,tv:trap,chartOperationLock:trap,forwardTests:trap});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:"delta",version:"1"});
  await Promise.all([server.connect(b),client.connect(a)]);
  t.after(()=>client.close());
  const call=async args=>{
    const r=await client.callTool({name:"explain_strategy_delta",arguments:args});
    if(r.isError)throw Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const compare=async (x,y,opts={})=>call({mode:"booked",baselineId:(await outcomes.register(x)).artifact_id,
    candidateId:(await outcomes.register(y)).artifact_id,...opts});
  return {compare,client,call,outcomes,paths,dir};
}

test("aligns by opportunity ID and reconciles two independent signed decompositions including a zero crossing",async t=>{
  const {compare}=await setup(t);
  const a=book([[-90,10],[205,5],null,[-30,5],null]);
  const b=book([[30,5],[80,2,1000],[50,5],null,null]);
  b.trades.reverse();
  const r=await compare(a,b);
  assert.equal(r.status,"ok");
  assert.deepEqual(r.counts,{paired:2,added:1,removed:1,skipped:1,unresolved:0});
  assert.equal(r.improvementMinor,83);
  assert.deepEqual(r.outcomeMinor,{avoidedLoss:100,missedProfit:-122,profitGain:25,extraLoss:0,
    added:45,removed:35,unresolved:0});
  assert.deepEqual(r.driverMinor,{unitGross:97,quantity:-102,costSaving:8,addedGross:50,removedGross:30,unresolved:0});
  assert.equal(r.rows[1].quantityChange,-1000);
  assert.equal(r.rows[0].improvementMinor,125);
  assert.equal(r.residualMinor,0);
});

test("booked exclusions reuse the dependence ranking and cannot hide unlinked opportunities",async t=>{
  const {compare}=await setup(t);
  const a=book([[0,0],[0,0],[0,0],[0,0],[0,0],[0,0]]);
  const b=book([[5,0],[5,0],[7,0],[1,0],[8,0],[-1,0]]);
  const x=await compare(a,b,{limit:1}),y=await compare(a,b,{offset:1});
  assert.equal(x.runSha256,y.runSha256);
  assert.equal(x.nextOffset,1);
  assert.equal(y.rows.length,5);
  assert.deepEqual(x.exclusions.map(e=>e.bookedImprovementMinor),[17,5,-1]);
  assert.deepEqual(x.exclusions[1].excludedIds,["s4","s2","s0"]);
  assert.equal(x.exclusions[1].replay,null);
  b.trades[0].id="unlinked";
  b.trades[1].fill.direction="short";
  b.trades[2].signalMs--;
  const partial=await compare(a,b);
  assert.equal(partial.status,"unresolved");
  assert.equal(partial.counts.unresolved,4);
  assert.equal(partial.driverMinor.unresolved,17);
  assert.equal(partial.exclusions,null);
  assert.equal(partial.residualMinor,0);
  assert.deepEqual(partial.unresolvedIds,["s0","unlinked","s1","s2"]);
});

function replayInputs(artifactId) {
  const account={currency:"JPY",moneyDecimals:0,initialBalanceMinor:20000,lotUnits:1000,minimumLots:1,
    marginPerLotMinor:1000,tickValuePerLotMinor:1};
  const baseline={mode:"resize",artifactId,account,sizing:{riskBps:100,marginPolicy:"skip"}};
  const candidate={...baseline,policy:{id:"target",takeProfitR:0.5,maxHoldingMinutes:1}};
  return {mode:"replay",baseline,candidate};
}
function path(){
  const t=start/1000;
  return {schemaVersion:"trade-paths-v1",symbol:"TEST:FX",sourceId:"fixture",sourceSha256:hash,
    intervalSeconds:60,priceBasis:"last",tickSize:0.01,confirmedThrough:t+120,
    trades:[910,1040].map((exitTicks,i)=>({id:"t"+i,direction:"long",entryTime:t+i*60,exitTime:t+i*60,
      entryTicks:1000,initialStopTicks:900,exitTicks,exitAtClose:true,lots:2})),
    bars:[[t,1000,1050,910,910],[t+60,1000,1040,980,1040]]};
}
test("excluding the winner reruns sizing from initial equity, distinct from deleting booked rows",async t=>{
  const {call,paths}=await setup(t);
  const q=replayInputs((await paths.register(path())).artifact_id);
  const r=await call(q);
  assert.equal(r.improvementMinor,320);
  assert.equal(r.driverMinor.quantity,40);
  assert.equal(r.rows[1].quantityChange,1000);
  assert.equal(r.exclusions[0].bookedImprovementMinor,40);
  assert.equal(r.exclusions[0].replay.improvementMinor,0);
  assert.equal(r.exclusions[0].replay.baselineNetMinor,80);
  assert.equal(r.exclusions[1].replay.improvementMinor,0);
  assert.deepEqual(r.exclusions[1].excludedIds,["t0","t1"]);
});

test("validates accounting, provenance, scope, resolution and exclusive inputs before attribution",async t=>{
  const {compare,outcomes,call,dir}=await setup(t);
  const b=book([[30,5]]);
  for(const mutate of [
    x=>x.trades.push(x.trades[0]), x=>x.trades[0].fill.units++,
    x=>x.trades[0].fill.grossMinor++,x=>x.netProfitMinor++,x=>x.closedTradeCount++,
    x=>x.trades[0].fill.exitMs=x.scope.toMs,x=>x.trades[0].signalMs++,x=>x.complete=false,
  ]){
    const x=structuredClone(b);mutate(x);
    await assert.rejects(outcomes.register(x));
  }
  await assert.rejects(compare(b,{...b,scope:{...scope,lotUnits:500}}),/scope mismatch/);
  await assert.rejects(compare(b,b,{unexpected:true}));
  await assert.rejects(compare(b,b,{baseline:replayInputs(hash).baseline}));
  await assert.rejects(compare(b,b,{offset:1}),/offset/);
  const id=(await outcomes.register(b)).artifact_id;
  await writeFile(join(dir,"outcomes",id.slice(7)+".json"),JSON.stringify(book([[31,5]])));
  await assert.rejects(call({mode:"booked",baselineId:id,candidateId:id}),/digest|hash|integrity/i);
});
test("refuses mixed replay universes and returns no scores on missing evidence",async t=>{
  const {call,paths}=await setup(t);
  const data=path();
  const q=replayInputs((await paths.register(data)).artifact_id);
  for (const change of [{artifactId:hash},{offset:1},{sizing:undefined},
    {account:{...q.candidate.account,initialBalanceMinor:999}},{mode:"full",cooldownMinutes:0}])
    await assert.rejects(call({...q,candidate:{...q.candidate,...change}}));
  const full={...q.candidate,mode:"full",cooldownMinutes:0};
  const result=await call({mode:"replay",baseline:full,candidate:full});
  assert.equal(result.status,"held");
  assert.equal(result.reason,"incomplete_signals");
  assert.ok(!("improvementMinor" in result));
});
test("preserves zero attribution for declined opportunities and treats missing zero as unresolved",async t=>{
  const {compare}=await setup(t);
  const a=book([null,null]);
  const r=await compare(a,a);
  assert.equal(r.counts.skipped,2);
  assert.equal(r.improvementMinor,0);
  assert.deepEqual(r.exclusions.map(e=>e.excludedIds),[[],[],[]]);
  const m=await compare(a,book([null]));
  assert.equal(m.status,"unresolved");
  assert.equal(m.exclusions,null);
});

test("full replay removes the initiating signal and makes a previously blocked signal available",async t=>{
  const {call,paths}=await setup(t);
  const data=path(),s=start/1000;
  const [first,second]=data.trades;
  data.trades=[first];
  data.signalEvidence={sourceSha256:hash,fromTime:s,toTime:s+120,signalCount:2,complete:true,
    initial:{flat:true,pendingOrders:0,cooldownUntil:s,priorTradeCount:0,recentNetMinor:[]},
    additionalSignals:[{id:second.id,direction:"long",entryTime:s+60,entryTicks:1000,initialStopTicks:900}]};
  const {candidate}=replayInputs((await paths.register(data)).artifact_id);
  const config={...candidate,mode:"full",cooldownMinutes:1};
  const baseline={...config,policy:{...config.policy,takeProfitR:1}};
  const r=await call({mode:"replay",baseline,candidate:config});
  assert.equal(r.improvementMinor,280);
  assert.equal(r.rows[1].kind,"skipped");
  assert.deepEqual(r.exclusions[0].excludedIds,["t0"]);
  assert.deepEqual(r.exclusions[0].replay,{baselineNetMinor:80,candidateNetMinor:80,improvementMinor:0});
});
test("CLI import requires explicit confirmation and enforces exclusive artifact types",async t=>{
  const {importBacktestLedger}=await import("../../build/backtestLedgerCli.js");
  const dir=await mkdtemp(join(tmpdir(),"outcome-import-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,"one.json"), sample=book([[40,1]]);
  await writeFile(path,JSON.stringify(sample));
  const args=["--input",path,"--strategy-outcomes"];
  await assert.rejects(importBacktestLedger(args),/confirm-local-import/);
  args.push("--confirm-local-import");
  await assert.rejects(importBacktestLedger([...args,"--trade-paths"]),/choose one/);
  const key="TRADINGVIEW_MCP_BACKTEST_LEDGER_DIRECTORY", previous=process.env[key];
  process.env[key]=dir;
  try {
    const result=await importBacktestLedger(args);
    assert.equal(result.records,1);
    assert.deepEqual(await new delta.StrategyOutcomeStore().get(result.artifact_id),sample);
  } finally {
    if(previous===undefined)delete process.env[key];else process.env[key]=previous;
  }
});
