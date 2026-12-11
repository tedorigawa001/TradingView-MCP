import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { analyzeStrategyContribution as analyze } from "../../build/strategyContribution.js";

const sha = value => "sha256:" + value.repeat(64);
const scope = {symbol:"GBPJPY", currency:"JPY", moneyDecimals:0, fromMs:1000, toMs:2000};
const closed = (tradeId, netProfitMinor, mfeMinor, maeMinor) =>
  ({status:"closed", tradeId, entryMs:1200, exitMs:1500, netProfitMinor, mfeMinor, maeMinor});
const opportunity = (id, engine, votes, regime, outcome) =>
  ({id, signalMs:1150, labelsAsOfMs:1100, direction:"long", engine, votes, regime, outcome});
const reference = (opportunityId, netProfitMinor) =>
  ({opportunityId, tradeId:"ref-"+opportunityId, signalMs:1150, direction:"long", entryMs:1201, exitMs:1400, netProfitMinor});
function fixture() {
  const skips = {status:"skipped"};
  return {
    sample: {sourceSha256:sha("a"), scope:{...scope}, complete:true, opportunityCount:6, closedTradeCount:3,
      opportunities:[
        opportunity("1","ORB",["SAR","ORB"],"trend",closed("a",80,120,10)),
        opportunity("2",null,["ORB","SAR"],"trend",closed("b",-20,0,40)),
        opportunity("3",null,["SAR"],null,closed("c",10,null,null)),
        opportunity("4",null,[],null,skips),opportunity("5",null,null,"range",skips),opportunity("6",null,null,"range",skips),
      ]},
    skippedComparison:{sourceSha256:sha("b"),scope:{...scope}, trades:[reference("4",-30), reference("5",8)]},
  };
}

test("each attribution dimension independently reconciles to the booked ledger",()=>{
  const r=analyze(fixture());
  for (const groups of [r.byRegime,r.byVotes,r.byEngine]) {
    assert.equal(groups.reduce((n,g)=>n+g.opportunities,0),6);
    assert.equal(groups.reduce((n,g)=>n+g.netProfitMinor,0),70);
    assert.equal(groups.reduce((n,g)=>n+g.closed,0),3);
  }
  assert.deepEqual(r.byEngine.filter(g=>g.key.kind==="engine").map(g=>[g.key.engine,g.netProfitMinor]),[["ORB",80],["SAR",10]]);
  assert.equal(r.byEngine.find(g=>g.key.kind==="shared").netProfitMinor,-20);
  assert.equal(r.byVotes.find(g=>g.key?.length===2).netProfitMinor,60);
  assert.equal(r.byRegime.find(g=>g.key==="trend").closed,2);
  assert.equal(r.total.wins,2);
});

test("MFE capture uses the same measured rows for numerator and denominator, including zero MFE",()=>{
  const r=analyze(fixture());
  assert.deepEqual(r.total.excursions,{mfeCount:2,maeCount:2,meanMfeMinor:60,meanMaeMinor:25,measuredMfeMinor:120,netOnMfeRowsMinor:60,capturePct:50});
  const zero=r.byEngine.find(g=>g.key.kind==="shared").excursions;
  assert.equal(zero.measuredMfeMinor,0); assert.equal(zero.capturePct,null);
  const d=fixture();
  d.sample.opportunities[0].outcome.mfeMinor=null;
  d.sample.opportunities[1].outcome.mfeMinor=10;
  d.sample.opportunities[1].outcome.maeMinor=null;
  const e=analyze(d).total.excursions;
  assert.equal(e.capturePct,-200);assert.equal(e.meanMaeMinor,10);
});

test("matched skip impact excludes the unmatched opportunity and stays separate from realized P&L",()=>{
  const d=fixture();
  assert.deepEqual(analyze(d).total.skips,{skipped:3,matched:2,unmatched:1,avoidedLossMinor:30,missedProfitMinor:8,netImpactOnMatchedMinor:22});
  d.skippedComparison.trades=[reference("4",0)];
  assert.equal(analyze(d).total.skips.netImpactOnMatchedMinor,0);
  delete d.skippedComparison;
  const r=analyze(d);
  assert.equal(r.total.skips.netImpactOnMatchedMinor,null);assert.equal(r.total.skips.unmatched,3);
  assert.equal(r.total.netProfitMinor,70);
});

test("unknown votes, abstentions and delimiter-containing labels remain distinct",()=>{
  const d=fixture();
  d.sample.opportunities[2].votes=["ORB,SAR"];
  const groups=analyze(d).byVotes;
  assert.deepEqual(groups.find(g=>g.key===null).skips.skipped,2);
  assert.deepEqual(groups.find(g=>g.key?.length===0).skips.skipped,1);
  assert.ok(groups.some(g=>g.key?.[0]==="ORB,SAR" && g.key.length===1));
});

test("empty complete ledger has no groups or invented rates",()=>{
  const d=fixture(); d.sample.opportunities=[];d.sample.opportunityCount=0;d.sample.closedTradeCount=0;delete d.skippedComparison;
  const r=analyze(d);
  assert.deepEqual(r.byVotes,[]); assert.equal(r.total.winRatePct,null);assert.equal(r.total.excursions.measuredMfeMinor,null);
});

test("result hash binds classifications and the reference source",()=>{
  const d=fixture(),r=analyze(d);
  assert.deepEqual(analyze(d),r);
  d.sample.opportunities[0].regime="range";assert.notEqual(analyze(d).runSha256,r.runSha256);
  d.sample.opportunities[0].regime="trend";d.skippedComparison.sourceSha256=sha("c");assert.notEqual(analyze(d).runSha256,r.runSha256);
});

for (const [name, mutate] of [
  ["repeated opportunity",d=>d.sample.opportunities[1].id="1"],
  ["repeated trade",d=>d.sample.opportunities[1].outcome.tradeId="a"],
  ["duplicate vote",d=>d.sample.opportunities[0].votes=["ORB","ORB"]],
  ["owner absent from known votes",d=>d.sample.opportunities[0].engine="other"],
  ["future regime",d=>d.sample.opportunities[0].labelsAsOfMs=1151],
  ["exit on exclusive endpoint",d=>d.sample.opportunities[0].outcome.exitMs=2000],
  ["incomplete ledger",d=>d.sample.closedTradeCount=4],
  ["omitted opportunities",d=>d.sample.opportunityCount=5],
  ["reference to a taken trade",d=>d.skippedComparison.trades[0].opportunityId="1"],
  ["duplicate comparison opportunity",d=>d.skippedComparison.trades[1].opportunityId="4"],
  ["duplicate comparison trade",d=>d.skippedComparison.trades[1].tradeId="ref-4"],
  ["opposite direction",d=>d.skippedComparison.trades[1].direction="short"],
  ["wrong signal time",d=>d.skippedComparison.trades[1].signalMs++],
  ["different currency",d=>d.skippedComparison.scope.currency="USD"],
  ["negative MAE magnitude",d=>d.sample.opportunities[0].outcome.maeMinor=-1],
  ["unsafe aggregate",d=>{d.sample.opportunities[0].outcome.netProfitMinor=Number.MAX_SAFE_INTEGER;d.sample.opportunities[1].outcome.netProfitMinor=10;}],
]) test("rejects "+name,()=>{const d=fixture();mutate(d);assert.throws(()=>analyze(d));});

test("group limit rejects instead of returning truncated totals",()=>{
  const d=fixture();delete d.skippedComparison;
  d.sample.opportunities=Array.from({length:65},(_,i)=>opportunity(String(i),null,null,"regime"+i,{status:"skipped"}));
  d.sample.opportunityCount=65;d.sample.closedTradeCount=0;
  assert.throws(()=>analyze(d),/64 groups/);
});

test("MCP handles a saved sample without a chart connection",async t=>{
  const trap=new Proxy({}, {get(){throw new Error("unexpected live access");}});
  const s=createServer({tv:trap,forwardTests:trap,chartOperationLock:trap});
  const [a,b]=InMemoryTransport.createLinkedPair(),client=new Client({name:"contribution",version:"1"});
  await Promise.all([s.connect(b),client.connect(a)]);t.after(()=>client.close());
  const d=fixture();const result=await client.callTool({name:"analyze_strategy_contribution",arguments:d});
  assert.ok(!result.isError,result.content[0].text);assert.deepEqual(JSON.parse(result.content[0].text),analyze(d));
});
