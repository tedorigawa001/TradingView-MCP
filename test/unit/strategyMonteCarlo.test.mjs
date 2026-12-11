import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { createRandom } from "../../build/seededRandom.js";
import { runStrategyMonteCarlo as run } from "../../build/strategyMonteCarlo.js";

function args(profits = [150, -170, 220]) {
  return { initialBalanceMinor:500000, seed:42, riskBps:20, minimumLots:1, marginPolicy:"skip", blockLength:1,
    sample:{symbol:"GBPJPY",currency:"JPY",moneyDecimals:0,lotUnits:1000,
      trades:profits.map((grossProfitPerLotMinor,i)=>({id:String(i),entryMs:100+i*2,exitMs:101+i*2,
        stopLossPerLotMinor:200,marginPerLotMinor:10000,grossProfitPerLotMinor,roundTripCostPerLotMinor:50}))} };
}
test("four affordable lots of 1000, round-trip cost included once, exact risk boundary", async () => {
  const d=args([150]);
  let r=await run(d);
  assert.equal(r.chronological.netProfitMinor,400);
  assert.equal(r.distribution.endingBalanceMinor.p99,500400);
  d.initialBalanceMinor--;
  r=await run(d);
  assert.equal(r.chronological.netProfitMinor,300);
  assert.equal(r.distribution.endingBalanceMinor.min,500299);
});
test("compounding at each fill, including initial equity in the drawdown peak", async () => {
  const d=args([5000,-500]);
  Object.assign(d,{initialBalanceMinor:10000,riskBps:1000});
  for(const row of d.sample.trades) Object.assign(row,{roundTripCostPerLotMinor:0,stopLossPerLotMinor:500,marginPerLotMinor:1});
  const {chronological:r}=await run(d);
  assert.equal(r.endingBalanceMinor,18000);
  assert.equal(r.maxDrawdownMinor,2000);
  assert.equal(r.maxDrawdownPercent,10);
});
test("margin skip versus reduce-to-affordable, including insufficient minimum",async () => {
  const d=args([150]);
  d.sample.trades[0].marginPerLotMinor=250000;
  let r=await run(d);
  assert.equal(r.chronological.skippedMargin,1);
  assert.equal(r.probabilityEndingBelowInitial,0);
  d.marginPolicy="reduce_to_affordable";
  r=await run(d);
  assert.equal(r.chronological.reducedForMargin,1);
  assert.equal(r.chronological.netProfitMinor,200);
  d.minimumLots=3;
  r=await run(d);
  assert.equal(r.chronological.skippedMargin,1);
  assert.equal(r.chronological.reducedForMargin,0);
});
test("a gap can exhaust equity and later opportunities cannot reopen a position",async () => {
  const d=args([-300000,-300000]);
  const r=await run(d);
  assert.equal(r.insolventCount,10000);
  assert.equal(r.belowInitialCount,10000);
  assert.equal(r.chronological.maxLosingStreak,1);
  assert.equal(r.chronological.skippedInsolvent,1);
  assert.equal(r.chronological.maxDrawdownMinor,1200200);
  assert.ok(r.chronological.maxDrawdownPercent>100);
});
test("a skipped opportunity preserves an existing losing streak",async () => {
  const d=args([-1,200,-1]);
  d.sample.trades[1].stopLossPerLotMinor=5000;
  const r=await run(d);
  assert.equal(r.chronological.skippedMinimum,1);
  assert.equal(r.chronological.maxLosingStreak,2);
});
test("circular block distribution agrees with an independent draw-by-draw reference", async () => {
  const d=args([117,-2719,353,-7013,41,3907,-2371,8732,-542,239,4431,-603,2187]);
  d.blockLength=3;
  d.initialBalanceMinor=10000000;
  d.riskBps=10000;
  for(const row of d.sample.trades) Object.assign(row,{marginPerLotMinor:6000000,stopLossPerLotMinor:1,roundTripCostPerLotMinor:0});
  d.marginPolicy="reduce_to_affordable"; // All sampled paths afford exactly one lot.
  const result=await run(d);
  const random=createRandom(d.seed), profits=d.sample.trades.map(t=>t.grossProfitPerLotMinor);
  const nets=[], dds=[];
  for(let trial=0;trial<10000;trial++){
    const sample=[];
    while(sample.length<profits.length){
      const start=Math.floor(random()*profits.length);
      sample.push(...profits.concat(profits).slice(start,start+d.blockLength));
    }
    let net=0, peak=0, dd=0;
    for(const p of sample.slice(0,profits.length)){net+=p; peak=Math.max(peak,net); dd=Math.max(dd,peak-net);}
    nets.push(net); dds.push(dd);
  }
  assert.equal(result.belowInitialCount,nets.filter(x=>x<0).length);
  for(const [name,reference] of [["netProfitMinor",nets],["maxDrawdownMinor",dds]]){
    reference.sort((a,b)=>a-b);
    for(const pct of [5,50,95,99]) assert.equal(result.distribution[name]["p"+String(pct).padStart(2,"0")],reference[pct*100-1]);
  }
  assert.ok([5,50,95,99].some(pct => nets[pct*100-1] !== nets[pct*100]), "fixture distinguishes adjacent ranks");
  assert.equal(result.trialCount,10000);
  assert.deepEqual(result,await run({...d,expectedSampleSha256:result.sampleSha256}));
  assert.notEqual(result.runSha256,(await run({...d,seed:43})).runSha256);
});
test("sample digest pins trade order and lot denomination",async () => {
  const d=args();
  const r=await run(d);
  assert.equal(r.sampleSha256,"sha256:"+createHash("sha256").update(JSON.stringify(d.sample)).digest("hex"));
  d.sample.lotUnits++;
  await assert.rejects(run({...d,expectedSampleSha256:r.sampleSha256}),/digest mismatch/);
});
for (const [label,edit] of [
  ["duplicate",d=>d.sample.trades[1].id=d.sample.trades[0].id],
  ["overlap",d=>d.sample.trades[0].exitMs=d.sample.trades[1].entryMs+1],
  ["reversed exit",d=>d.sample.trades[0].exitMs=1],
  ["oversized block",d=>d.blockLength=4],
  ["precision",d=>d.initialBalanceMinor=1.5],
  ["overflow",d=>d.sample.trades[0].grossProfitPerLotMinor=Number.MAX_SAFE_INTEGER],
]) test("rejects "+label,async()=>{const d=args();edit(d);await assert.rejects(run(d));});
test("cancelled run yields no distribution",async()=>{
  await assert.rejects(run(args(),AbortSignal.abort()),{name:"AbortError"});
});
test("MCP runs from supplied executions offline",async t=>{
  const trap=new Proxy({}, {get(){throw Error("unexpected live access");}});
  const server=createServer({tv:trap,forwardTests:trap,chartOperationLock:trap});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const c=new Client({name:"monte-carlo-test",version:"1"});
  await Promise.all([server.connect(b),c.connect(a)]);t.after(()=>c.close());
  const digest = "sha256:" + "0".repeat(64);
  const wrong = await c.callTool({name:"run_strategy_monte_carlo",arguments:{...args([150]),expectedSampleSha256:digest}});
  assert.match(wrong.content[0].text, /sample digest mismatch/);
  for (const name of ["run_strategy_monte_carlo", "stress_test_execution_costs", "analyze_strategy_contribution",
    "analyze_strategy_trade_dependence", "check_replay_scenario", "reconcile_strategy_ledgers",
    "prepare_pine_calendar_update", "save_pine_calendar_update"]) {
    const input = name === "run_strategy_monte_carlo" ? args([150]) : {};
    const rejected = await c.callTool({name, arguments:{...input, expected_sample_sha256:digest}});
    assert.equal(rejected.isError,true,name);
    assert.match(rejected.content[0].text,/unrecognized key/i,name);
    assert.match(rejected.content[0].text,/expected_sample_sha256/,name);
  }
  const res=await c.callTool({name:"run_strategy_monte_carlo",arguments:args([150])});
  assert.ok(!res.isError,res.content[0].text);
  assert.equal(JSON.parse(res.content[0].text).trialCount,10000);
});
