import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { StrategyOutcomeStore } from "../../build/strategyTradeDependence.js";

const start=1800000000000;
const scope={symbol:"TEST:FX",currency:"JPY",moneyDecimals:0,initialBalanceMinor:20000,
  fromMs:start,toMs:start+60000,lotUnits:1000};
function book(values){
  const trades=values.map((net,i)=>{
    const signalMs=start+i*10000;
    return {id:"s"+i,signalMs,fill:net===null?null:{direction:"long",entryMs:signalMs,
      exitMs:signalMs+1000,units:1000,grossMinor:net,costMinor:0,netProfitMinor:net}};
  });
  return {schemaVersion:"strategy-outcomes-v1",scope,sourceSha256:"sha256:"+"b".repeat(64),complete:true,
    closedTradeCount:values.filter(x=>x!==null).length,netProfitMinor:values.reduce((n,x)=>n+(x??0),0),trades};
}
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),"stability-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new StrategyOutcomeStore(dir);
  const put=async x=>(await store.register(Array.isArray(x)?book(x):x)).artifact_id;
  const trap=new Proxy({},{get(){throw Error("unexpected live access")}});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:"stability",version:"1"});
  const server=createServer({strategyOutcomes:store,tv:trap,chartOperationLock:trap,forwardTests:trap});
  await Promise.all([client.connect(a),server.connect(b)]);
  t.after(()=>client.close());
  const call=async args=>{
    const r=await client.callTool({name:"analyze_parameter_stability",arguments:args});
    if(r.isError)throw Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const plan={baselineId:await put([-10,10,-5,10]),x:{name:"minutes",values:[3,5,7]},
    y:{name:"threshold",values:[0.1,0.2,0.3]},
    criteria:{minTrades:1,minImprovementMinor:1,maxDrawdownIncreaseMinor:0,
      netJumpMinor:20,drawdownJumpMinor:10},
    periods:[{name:"early",fromMs:start,toMs:start+20000},{name:"late",fromMs:start+20000,toMs:scope.toMs}],
    exclusions:[{name:"without-first",ids:["s0"]}]};
  const artifactId=await put([-8,10,-4,10]);
  const trials=Array.from({length:9},(_,index)=>({index,artifactId}));
  const preview=await call({action:"plan",plan});
  const run=(options={})=>call({action:"analyze",plan,expectedPlanSha256:preview.planSha256,trials,...options});
  return {plan,trials,run,call,put,preview};
}
test("freezes selection before scoring, maps row-major heatmap and complete interiors",async t=>{
  const {run,preview,plan,trials}=await fixture(t);
  assert.equal(preview.expectedTrials,9);
  assert.ok(!("heatmap" in preview));
  const r=await run();
  assert.deepEqual(r.heatmap.netMinor,[[8,8,8],[8,8,8],[8,8,8]]);
  assert.equal(r.heatmap.maxDrawdownMinor[1][1],8);
  assert.deepEqual(r.stableIndices,[4]);
  assert.equal(r.rows[4].neighbors.count,8);
  assert.equal(r.rows[4].neighbors.meanNetMinor,8);
  assert.equal(r.rows[0].neighbors.outside,5);
  assert.deepEqual(r.rows[4].checks.map(x=>[x.trades,x.improvementMinor]),[[4,3],[2,2],[2,1],[3,1]]);
  const other=await run({trials:trials.toReversed(),limit:2,offset:3});
  assert.equal(other.runSha256,r.runSha256);
  assert.equal(other.nextOffset,5);
  assert.deepEqual(other.rows,r.rows.slice(3,5));
  await assert.rejects(run({plan:{...plan,criteria:{...plan.criteria,minTrades:2}}}),/plan.*mismatch/i);
});
test("missing, failed and edge neighbors never masquerade as zero returns or stability",async t=>{
  const {run,trials}=await fixture(t);
  trials[1]={index:1,failure:"timeout"};
  const r=await run({trials:trials.slice(1)});
  assert.deepEqual(r.heatmap.netMinor[0],[null,null,8]);
  assert.deepEqual(r.counts,{expected:9,completed:7,failed:1,untried:1});
  assert.equal(r.rows[1].failure,"timeout");
  assert.equal(r.rows[0].status,"untried");
  assert.deepEqual(r.rows[4].neighbors.missing,[0,1]);
  assert.equal(r.rows[4].neighbors.count,6);
  assert.deepEqual(r.stableIndices,[]);
});
test("detects jumps at the threshold and applies period and exclusion tests separately",async t=>{
  const {run,trials,put}=await fixture(t);
  trials[0].artifactId=await put([-8,30,-4,10]);
  trials[8].artifactId=await put([-5,10,-5,10]);
  const r=await run();
  assert.deepEqual(r.rows[4].neighbors.jumps,[0]);
  assert.equal(r.rows[4].neighbors.meanNetMinor,10.75);
  assert.equal(r.rows[4].neighbors.localMeanNetMinor,94/9);
  assert.deepEqual(r.rows[8].checks.map(c=>c.pass),[true,true,false,false]);
  assert.equal(r.rows[4].stable,false);
  assert.equal(r.rows[4].baseStable,false);
});

test("one-dimensional stable runs cannot bridge a hole, and ties at exit are posted together",async t=>{
  const {plan,call,put}=await fixture(t);
  const cfg={...plan,x:{name:"X",values:[1,2,3,4,5,6,7,8,9]},periods:[],exclusions:[]};
  delete cfg.y;
  const data=book([-10,15,0,2]);
  data.trades[0].fill.exitMs=data.trades[1].fill.exitMs;
  data.trades.reverse();
  const artifactId=await put(data);
  const {planSha256}=await call({action:"plan",plan:cfg});
  const trials=cfg.x.values.map((_,index)=>({index,artifactId})).filter(t=>t.index!==4);
  const r=await call({action:"analyze",plan:cfg,trials,expectedPlanSha256:planSha256});
  assert.deepEqual(r.stableIndices,[1,2,6,7]);
  assert.deepEqual(r.stableRanges,[{first:1,last:2},{first:6,last:7}]);
  assert.equal(r.heatmap.maxDrawdownMinor[0][0],0);
  assert.equal(r.rows[1].neighbors.count,2);
  assert.equal(r.rows[3].neighbors.missing[0],4);
});
test("drawdown alone triggers a cliff and a skipped period is not evidence",async t=>{
  const {run,trials,put}=await fixture(t);
  trials[0].artifactId=await put([-18,20,-4,10]);
  trials[2].artifactId=await put([null,null,-4,12]);
  const r=await run();
  assert.deepEqual(r.rows[4].neighbors.jumps,[0]);
  assert.equal(r.rows[0].checks[0].pass,false);
  assert.equal(r.rows[2].checks[1].trades,0);
  assert.equal(r.rows[2].checks[1].pass,false);
});
test("exclusion alone can invalidate a stable full-period and subperiod surface",async t=>{
  const {plan,call,trials}=await fixture(t);
  const cfg={...plan,exclusions:[{name:"two",ids:["s0","s2"]}]};
  const {planSha256}=await call({action:"plan",plan:cfg});
  const r=await call({action:"analyze",plan:cfg,expectedPlanSha256:planSha256,trials});
  const c=r.rows[4];
  assert.equal(c.baseStable,true);
  assert.equal(c.periodStable,true);
  assert.equal(c.exclusionStable,false);
  assert.equal(c.stable,false);
  assert.equal(c.checks[3].improvementMinor,0);
});
test("rejects incompatible opportunities, scope, invalid coordinates and all unknown inputs",async t=>{
  const {plan,call,run,trials,put}=await fixture(t);
  for (const mutate of [x=>x.scope.lotUnits=500,x=>x.trades[1].signalMs--,
      x=>x.trades[1].fill.direction="short",x=>x.trades[1].fill.entryMs++,x=>x.trades[0].id="renamed"]){
    const data=book([1,1,1,1]);mutate(data);
    await assert.rejects(run({trials:[{index:0,artifactId:await put(data)}]}),/mismatch/);
  }
  for (const args of [{trials:[trials[0],trials[0]]},{trials:[{index:9,failure:"error"}]},
    {trials:[{...trials[0],failure:"bad"}]},{offset:9},{extra:true},{expected_plan_sha256:"x"},
    {expectedPlanSha256:undefined}]) await assert.rejects(run(args));
  for (const change of [{x:plan.y},{x:{name:"X",values:[1,1,2]}},
    {periods:[plan.periods[0],{...plan.periods[1],fromMs:start+100}]},
    {exclusions:[{name:"bad",ids:["s5"]}]},{criteria:{...plan.criteria,minTrial:5}},
    {x:{name:"X",values:Array.from({length:90},(_,i)=>i)}}])
    await assert.rejects(call({action:"plan",plan:{...plan,...change}}));
  await assert.rejects(call({action:"plan",plan,trials}));
  const empty=await run({trials:[]});
  assert.deepEqual(empty.stableRanges,[]);
  assert.equal(empty.rows[4].neighbors.meanNetMinor,null);
  assert.notEqual(empty.runSha256,(await run()).runSha256);
});
