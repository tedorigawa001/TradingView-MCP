import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { StrategyOutcomeStore } from "../../build/strategyTradeDependence.js";

const month=i=>Date.UTC(2020,i,1);
function book(profits){
  const trades=profits.map((net,i)=>{
    const t=month(i*6)+60000;
    return {id:"t"+i,signalMs:t,fill:net===null?null:{entryMs:t,exitMs:t+30000,direction:"long",units:1000,
      netProfitMinor:net,costMinor:1,grossMinor:net+1}};
  });
  return {schemaVersion:"strategy-outcomes-v1",scope:{symbol:"TEST:FX",currency:"JPY",moneyDecimals:0,
    lotUnits:1000,initialBalanceMinor:100000,fromMs:month(0),toMs:month(36)},
    sourceSha256:"sha256:"+"a".repeat(64),complete:true,closedTradeCount:profits.filter(v=>v!==null).length,
    netProfitMinor:profits.reduce((s,x)=>s+(x??0),0),trades};
}
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),"local-wf-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new StrategyOutcomeStore(dir);
  const put=async x=>(await store.register(Array.isArray(x)?book(x):x)).artifact_id;
  const trap=new Proxy({},{get(){throw Error("unexpected live access")}});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:"walk",version:"1"});
  const server=createServer({tv:trap,chartOperationLock:trap,forwardTests:trap,strategyOutcomes:store});
  await Promise.all([client.connect(a),server.connect(b)]);t.after(()=>client.close());
  async function call(local,extra={}){
    const r=await client.callTool({name:"run_strategy_walk_forward",arguments:{local,...extra}});
    if(r.isError)throw Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  }
  const plan={candidates:[{id:"A",artifactId:await put([5,2,-2,1,-10,9])},
    {id:"B",artifactId:await put([-1,1,2,1,8,-4])}],baselineId:"A",mode:"rolling",
    firstTestMs:month(24),trainMonths:24,testMonths:6,foldCount:2,embargoMinutes:0,
    minimumTrainTrades:4,minimumTestTrades:1,selectionMetric:"netProfit",boundary:"flat",
    costs:[{id:"base",extraCostPerLotMinor:0,slippagePerLotMinor:0}]};
  const preview=()=>call({action:"plan",plan});
  async function run(opts={}){
    const {planSha256}=await preview();
    return call({action:"evaluate",plan,expectedPlanSha256:planSha256,...opts});
  }
  return {put,plan,preview,run,call,client};
}
test("MCP local mode pins 24/6 windows and selects on train only, with no chart or lock",async t=>{
  const {plan,preview,run,put,call}=await fixture(t);
  const p=await preview();
  assert.equal(p.dryRun,true);
  assert.ok(!("scenario" in p));
  assert.equal(p.windows[1].trainFromMs,month(6));
  const r=await run();
  const s=r.scenario;
  assert.deepEqual(s.folds.map(f=>f.pick),["A","B"]);
  assert.equal(s.selected.netProfitMinor,-14);
  assert.equal(s.selected.maxDrawdownMinor,14);
  assert.equal(s.selected.vsBaselineMinor,-13);
  assert.deepEqual(s.fixed.map(f=>f.netProfitMinor),[-1,4]);
  assert.equal(s.folds[1].selected.maxDrawdownMinor,4);
  plan.candidates[1].artifactId=await put([-1,1,2,1,500,800]);
  const changed=await run();
  assert.deepEqual(changed.scenario.folds[0].train,s.folds[0].train);
  assert.equal(changed.scenario.folds[0].pick,"A");
  await assert.rejects(call({action:"evaluate",plan,expectedPlanSha256:p.planSha256}),/plan hash mismatch/);
});
test("evaluation carries recent losses across a switch while training and explicit resets start empty",async t=>{
  const {plan,run}=await fixture(t);
  plan.sizing={lookback:1,normalLots:2,reducedLots:1,conditionalIds:["t5"],cappedIds:[],resetBeforeIds:[]};
  const r=await run({includeTrades:true});
  const s=r.scenario;
  assert.deepEqual(s.trades.map(row=>row.selected.units),[2000,1000]);
  assert.equal(s.selected.netProfitMinor,-24);
  assert.equal(s.fixed[1].netProfitMinor,8);
  plan.sizing.resetBeforeIds=["t5"];
  assert.equal((await run()).scenario.selected.netProfitMinor,-28);
});
test("unresolved ties hold all results, explicit priority is independent of input order",async t=>{
  const {plan,run}=await fixture(t);
  plan.candidates[1].artifactId=plan.candidates[0].artifactId;
  const held=await run();
  assert.equal(held.reason,"training_tie");
  assert.ok(!("scenario" in held));
  plan.tiePriority=["B","A"];
  const result=await run();
  assert.equal(result.scenario.folds[0].pick,"B");
  assert.deepEqual(result.scenario.folds[0].ties,["B","A"]);
  plan.candidates.reverse();
  assert.deepEqual(await run(),result);
});

test("a fill crossing any boundary holds the entire plan, including an exit exactly at OOS start",async t=>{
  const {plan,preview,put}=await fixture(t);
  const data=book([5,2,-2,1,-10,9]);
  data.trades[3].fill.exitMs=month(24);
  plan.candidates[0].artifactId=await put(data);
  const held=await preview();
  assert.equal(held.status,"held");
  assert.equal(held.reason,"crossing_boundary");
  assert.equal(held.id,"t3");
  assert.ok(!("scenario" in held));
  data.trades[3].fill.exitMs=month(24)-1;
  plan.candidates[0].artifactId=await put(data);
  assert.equal((await preview()).status,"planned");
  plan.embargoMinutes=1;
  assert.equal((await preview()).reason,"crossing_boundary");
  plan.embargoMinutes=0;
  plan.foldCount=3;
  assert.equal((await preview()).reason,"incomplete_coverage");
});
test("each cost is selected independently, fees apply once and initial history only enters OOS",async t=>{
  const {plan,run}=await fixture(t);
  plan.candidates[0].slippageIds=["t0","t4"];
  plan.costs.push({id:"stress",extraCostPerLotMinor:1,slippagePerLotMinor:10,initialRecentMinor:[-1]});
  plan.sizing={lookback:1,normalLots:2,reducedLots:1,conditionalIds:["t0","t4"],cappedIds:[],resetBeforeIds:[]};
  const first=await run(),second=await run({costIndex:1,includeTrades:true});
  assert.equal(first.planSha256,second.planSha256);
  assert.notEqual(first.runSha256,second.runSha256);
  assert.equal(first.nextCostIndex,1);
  assert.equal(second.nextCostIndex,null);
  assert.equal(first.scenario.folds[0].pick,"A");
  assert.equal(second.scenario.folds[0].pick,"B");
  assert.equal(second.scenario.folds[0].train[0].extraCostMinor,28);
  assert.equal(second.scenario.trades[0].fixed[0].netProfitMinor,-21);
  assert.equal(second.scenario.trades[0].selected.netProfitMinor,7);
  assert.equal(second.scenario.trades[0].selected.units,1000);
  const paged=await run({costIndex:1,includeTrades:true,offset:1});
  assert.deepEqual(paged.scenario.trades,second.scenario.trades.slice(1));
  assert.equal(paged.runSha256,second.runSha256);
});
test("all fixed and selected portfolios must pass the minimum counts",async t=>{
  const {plan,put,run}=await fixture(t);
  plan.minimumTrainTrades=5;
  assert.equal((await run()).reason,"insufficient_train");
  plan.minimumTrainTrades=4;
  plan.candidates[0].artifactId=await put([5,2,-2,1,-10,null]);
  const held=await run();
  assert.equal(held.reason,"insufficient_test");
  assert.equal(held.fold,1);
  assert.ok(!("scenario" in held));
});
test("anchored training, PF availability, net ties broken by DD, and expectancy on unequal counts",async t=>{
  const {plan,run,put}=await fixture(t);
  plan.mode="anchored";plan.tiePriority=["A","B"];
  plan.candidates[1].artifactId=await put([1,1,2,2,1,1]);
  const net=await run();
  assert.equal(net.scenario.folds[0].pick,"B");
  assert.equal(net.windows[1].trainFromMs,month(0));
  assert.equal(net.scenario.folds[1].train[0].trades,5);
  plan.selectionMetric="profitFactor";
  assert.equal((await run()).reason,"profit_factor_unavailable");
  plan.minimumTrainTrades=3;
  plan.candidates[1].artifactId=await put([null,4,-1,2,1,1]);
  plan.selectionMetric="expectancy";
  assert.equal((await run()).scenario.folds[0].pick,"B");
  plan.selectionMetric="profitFactor";
  assert.equal((await run()).scenario.folds[0].pick,"B");
});
test("refuses mixed chart and ledger input, unknown keys, invalid calendar, universe and priority",async t=>{
  const {plan,call,run,preview,put}=await fixture(t);
  for (const changes of [{tiePriority:["B","B"]},{firstTestMs:month(24)+1},{minimum_train_trades:1},
      {embargoMinutes:20000000},{baselineId:"missing"},{trainMonths:0},{boundary:"ignore"}])
    await assert.rejects(call({action:"plan",plan:{...plan,...changes}}));
  await assert.rejects(call({action:"plan",plan},{confirm:true}));
  await assert.rejects(call({action:"evaluate",plan}));
  await assert.rejects(run({costIndex:1}));
  await assert.rejects(run({offset:1}));
  const x=book([5,2,-2,1,-10,9]);x.trades[0].id="unlinked";
  plan.candidates[0].artifactId=await put(x);
  await assert.rejects(preview(),/opportunity mismatch/);
});
test("an incomplete chart request names each missing field, and a mixed request names none",async t=>{
  const {client,plan}=await fixture(t);
  const hint="supply local alone or a complete chart walk-forward request";
  const fold=n=>({fold_id:"f"+n,train_from:"2020-01-01T00:00:00Z",train_to:"2020-06-01T00:00:00Z",
    test_from:"2020-07-01T00:00:00Z",test_to:"2020-12-01T00:00:00Z"});
  const complete={expected_symbol:"FX:EURUSD",expected_timeframe:"60",mode:"rolling",
    candidates:[{pine_id:"USER;abcdefgh"},{pine_id:"USER;ijklmnop"}],folds:[fold(1),fold(2)]};
  async function refusal(args){
    const r=await client.callTool({name:"run_strategy_walk_forward",arguments:args});
    assert.equal(r.isError,true);
    const [first,...rest]=r.content[0].text.split("\n");
    assert.ok(first.includes("Input validation error") && first.endsWith(hint),first);
    return rest.map(line=>line.match(/ at (\S+)$/)?.[1]??line);
  }
  const names=Object.keys(complete).sort();
  assert.deepEqual((await refusal({})).sort(),names);
  for (const name of names) {
    const {[name]:_omitted,...others}=complete;
    assert.deepEqual(await refusal(others),[name]);
  }
  const local={action:"plan",plan};
  assert.deepEqual(await refusal({local,confirm:true}),[]);
  assert.deepEqual(await refusal({local,...complete}),[]);
});
