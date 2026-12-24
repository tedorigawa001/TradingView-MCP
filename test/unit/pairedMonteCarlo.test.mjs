import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { createRandom } from "../../build/seededRandom.js";
import { runStrategyMonteCarlo as run } from "../../build/strategyMonteCarlo.js";
import { StrategyOutcomeStore } from "../../build/strategyTradeDependence.js";
import { mkdtemp,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const start=Date.UTC(2024,0,5);
function sample(profits) {
  const trades=profits.map((profit,i)=>{
    const t=start+[0,10000,3*86400000,5*86400000][i];
    const fill=profit===null?null:{entryMs:t,exitMs:t+500,direction:"long",units:1000,
      grossMinor:profit+1,costMinor:1,netProfitMinor:profit};
    return {id:"t"+i,signalMs:t,fill};
  });
  return {schemaVersion:"strategy-outcomes-v1",scope:{symbol:"TEST:FX",currency:"JPY",lotUnits:1000,
    initialBalanceMinor:10000,moneyDecimals:0,fromMs:start,toMs:start+6*86400000},
    complete:true,closedTradeCount:profits.filter(v=>v!==null).length,sourceSha256:"sha256:"+"1".repeat(64),
    netProfitMinor:profits.reduce((s,v)=>s+(v??0),0),trades};
}
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),"compare-mc-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new StrategyOutcomeStore(dir);
  const put=async data=>(await store.register(data)).artifact_id;
  const left=await put(sample([10,-20,6,30])),right=await put(sample([null,-5,-6,40]));
  const query={seed:123,blockLength:2,comparison:{baselineId:"a",methods:[
    {id:"a",artifactId:left},{id:"b",artifactId:right}],extraCostPerLotMinor:[0,3,5]}};
  return {store,put,query,compare:(q=query,s)=>run(q,s,store)};
}

test("MCP pairs identical ledgers under common shocks, including ties, regardless of input order",async t=>{
  const {store,query}=await fixture(t);
  const trap=new Proxy({}, {get(){throw Error("unexpected live access")}});
  const server=createServer({tv:trap,forwardTests:trap,chartOperationLock:trap,strategyOutcomes:store});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:"paired-mc",version:"1"});
  await Promise.all([server.connect(b),client.connect(a)]);t.after(()=>client.close());
  const call=async args=>{
    const r=await client.callTool({name:"run_strategy_monte_carlo",arguments:args});
    if(r.isError)throw Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const methods=query.comparison.methods;
  methods[1].artifactId=methods[0].artifactId;
  const r=await call(query);
  assert.equal(r.trialCount,10000);
  assert.equal(r.tradingDays,3);
  assert.equal(r.tiedFirstCount,10000);
  assert.equal(r.results[0].trialSha256,r.results[1].trialSha256);
  for(const m of r.results){
    assert.equal(m.probabilitySoleFirst,0);
    assert.equal(m.probabilityTiedFirst,1);
    assert.equal(m.probabilityLowerDrawdown,0);
    assert.equal(m.distribution.netDifferenceMinor.min,0);
    assert.equal(m.distribution.netDifferenceMinor.max,0);
    assert.equal(m.distribution.drawdownDifferenceMinor.max,0);
    assert.equal(m.chronological.netProfitMinor,26);
  }
  methods.reverse();
  assert.deepEqual(await call(query),r);
  await assert.rejects(call({...query,sample:{}}));
  await assert.rejects(call({...query,expected_sample_sha256:r.sampleSha256}));
});

test("day wrapping, truncation, skipped signals, cost alignment and paired deltas match every path",async t=>{
  const {query,compare}=await fixture(t);
  const actual=await compare();
  const day=createRandom(123),cost=createRandom((123^0x9e3779b9)>>>0);
  const draws=[[],[]],differences=[];
  let win=0,lower=0,tie=0;
  for(let i=0;i<10000;i++){
    const s=Math.floor(day()*3),last=Math.floor(day()*3);
    const order=[s,(s+1)%3,last].flatMap(j=>[[0,1],[2],[3]][j]);
    const fees=order.map(()=>[0,3,5][Math.floor(cost()*3)]);
    const [a,b]=[[10,-20,6,30],[null,-5,-6,40]].map((p,n)=>{
      let total=0,high=0,dd=0,lost=0,max=0,count=0;
      order.forEach((j,k)=>{
        if(p[j]===null)return;
        const v=p[j]-fees[k];total+=v;count++;
        high=Math.max(high,total);dd=Math.max(dd,high-total);
        lost=v<0?lost+1:0;max=Math.max(lost,max);
      });
      const row=[total,dd,max,count];draws[n].push(row);return row;
    });
    differences.push(b[0]-a[0]);win+=b[0]>a[0];lower+=b[1]<a[1];tie+=b[0]===a[0];
  }
  const result=actual.results[1];
  for(const [i,rows]of draws.entries())assert.equal(actual.results[i].trialSha256,
    "sha256:"+createHash("sha256").update(JSON.stringify(rows)).digest("hex"));
  assert.equal(result.probabilitySoleFirst,win/10000);
  assert.equal(result.probabilityTiedFirst,tie/10000);
  assert.equal(result.probabilityLowerDrawdown,lower/10000);
  assert.equal(result.distribution.netDifferenceMinor.p05,differences.sort((a,b)=>a-b)[499]);
  assert.deepEqual(await compare({...query,comparison:{...query.comparison,methods:query.comparison.methods.toReversed()}}),actual);
});

const sizing={normalLots:2,reducedLots:1,lookback:2,initialRecentMinor:[-30,0],
  cappedIds:["t1"],conditionalIds:["t0","t2","t3"],resetBeforeDayIndices:[2]};
test("recalculates each history independently, resets at drawn day positions and applies extra costs per lot",async t=>{
  const {compare,query,put}=await fixture(t);
  query.comparison.sizing=sizing;
  query.comparison.extraCostPerLotMinor=[2];
  query.comparison.methods[1].artifactId=await put(sample([30,-20,6,30]));
  const r=await compare();
  const [a,b]=r.results;
  assert.equal(a.chronological.netProfitMinor,10-20+6+60);
  assert.equal(b.chronological.netProfitMinor,30-20+12+60);
  assert.equal(a.chronological.maxDrawdownMinor,20);
  const random=createRandom(query.seed);
  const trace=[];
  for(let i=0;i<10000;i++){
    const j=Math.floor(random()*3),k=Math.floor(random()*3);
    const sampleDay=n=>[[0,1],[2],[3]][n];
    let h=[-30,0],net=0,peak=0,dd=0,streak=0,max=0,count=0;
    for(const [pos,index]of [j,(j+1)%3,k].entries()){
      if(pos===2)h=[];
      for(const id of sampleDay(index)){
        const lots=id===1||h.length>=2&&h.at(-2)+h.at(-1)<0?1:2;
        const profit=([10,-20,6,30][id]-2)*lots;
        h.push(profit);net+=profit;count++;peak=Math.max(peak,net);dd=Math.max(dd,peak-net);
        streak=profit<0?streak+1:0;max=Math.max(max,streak);
      }
    }
    trace.push([net,dd,max,count]);
  }
  assert.equal(a.trialSha256,"sha256:"+createHash("sha256").update(JSON.stringify(trace)).digest("hex"));
  query.comparison.methods.reverse();
  assert.deepEqual(await compare(),r);
  query.comparison.extraCostPerLotMinor=[0];
  const zero=await compare();
  assert.equal(zero.sampleSha256,r.sampleSha256);
  assert.notEqual(zero.runSha256,r.runSha256);
});
test("only leaders share a first-place tie, and a skipped day cannot restart after insolvency",async t=>{
  const {compare,query,put}=await fixture(t);
  const top=await put(sample([1,1,1,1]));
  query.comparison.methods=[{id:"b",artifactId:top},{id:"a",artifactId:await put(sample([-11000,-11000,-11000,-11000]))},{id:"c",artifactId:top}];
  query.comparison.extraCostPerLotMinor=[0];
  const {results:[a,b,c],tiedFirstCount}=await compare();
  assert.equal(tiedFirstCount,10000);
  assert.equal(a.probabilityTiedFirst,0);
  assert.equal(b.probabilityTiedFirst,1);
  assert.equal(c.probabilityTiedFirst,1);
  assert.equal(a.distribution.executed.max,1);
  assert.equal(a.probabilityEndingBelowInitial,1);
  assert.equal(b.probabilityLowerDrawdown,1);
  assert.equal(b.probabilityHigherNet,1);
  assert.equal(b.probabilityEqualDrawdown,0);
});
test("rejects missing or mismatched evidence before scoring and honors cancellation",async t=>{
  const {compare,query,put,store}=await fixture(t);
  await assert.rejects(compare(query,AbortSignal.abort()),{name:"AbortError"});
  await assert.rejects(compare({...query,blockLength:4}),/trading days/);
  await assert.rejects(compare({...query,expectedSampleSha256:"sha256:"+"0".repeat(64)}),/digest mismatch/);
  const c=query.comparison;
  for (const override of [{methods:[c.methods[0],c.methods[0]]},{extraCostPerLotMinor:[]},
    {extraCostPerLotMinor:[-1]},{baselineId:"none"},{sizing:{...sizing,cappedIds:["unknown"]}},
    {sizing:{...sizing,resetBeforeDayIndices:[3]}},{sizing:{...sizing,lookback:1}}])
    await assert.rejects(compare({...query,comparison:{...c,...override}}));
  const changed=sample([5,-5,6,7]);
  await assert.rejects(run(query,undefined,{get:async()=>changed}),/hash mismatch/);
  for(const mutate of [s=>s.scope.symbol="other",s=>s.trades[1].signalMs--,
    s=>s.trades[1].fill.direction="short",s=>s.trades[0].fill.exitMs+=20000,
    s=>s.trades[0].id="different"]){
    const data=structuredClone(changed);mutate(data);
    c.methods[1].artifactId=await put(data);
    await assert.rejects(compare(),/scope|mismatch|incompatible|overlap/);
  }
  changed.trades[0].fill.units=2000;
  c.methods[1].artifactId=await put(changed);
  c.sizing=sizing;
  await assert.rejects(compare(),/per-lot/);
  delete c.sizing;
  c.extraCostPerLotMinor=[Number.MAX_SAFE_INTEGER];
  await assert.rejects(compare(),/exact output/);
});
