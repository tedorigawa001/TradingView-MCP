import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { analyzeStrategyTradeDependence as analyze } from "../../build/strategyTradeDependence.js";

const utc = s => Date.parse(s+"T00:00:00Z");
function fixture() {
  const scope={symbol:"GBPJPY",currency:"JPY",moneyDecimals:0,initialBalanceMinor:500000,
    fromMs:utc("2022-01-01"),toMs:utc("2025-01-01")};
  const side=n=>({scope:{...scope},sourceSha256:"sha256:"+n.repeat(64),complete:true,closedTradeCount:0,trades:[]});
  const d={baseline:side("a"),candidate:side("b"),links:[]};
  for(const [id,day,base,cand,relationship,events] of [
    ["a","2022-04-27",-70,-10,"paired",["CPI"]],
    ["b","2022-07-08",100,105,"paired",[]],
    ["c","2023-03-03",-50,null,"baseline_only",["NFP"]],
    ["d","2023-06-03",null,30,"candidate_only",["CPI"]],
    ["e","2023-06-30",40,-20,"replacement",["BOE"]],
    ["f","2024-01-09",10,10,"paired",[]],
  ]){
    const signalMs=utc(day);
    const link={id,signalMs,events,relationship,baselineId:null,candidateId:null};
    for(const [which,pnl] of [["baseline",base],["candidate",cand]]) {
      if(pnl===null) continue;
      const tradeId=which+id;
      const entryMs=(id==="e" && which==="candidate")?utc("2023-07-01"):signalMs;
      d[which].trades.push({id:tradeId,entryMs,exitMs:entryMs+60000,netProfitMinor:pnl});
      d[which].closedTradeCount++;
      link[which+"Id"]=tradeId;
    }
    d.links.push(link);
  }
  return d;
}
const result=(r,id)=>r.results.find(s=>s.scenario===id);
test("ranks actual improvement including avoided losses, separately from profitable candidate fills",()=>{
  const r=analyze(fixture());
  assert.deepEqual(r.topImprovement.map(p=>p.opportunityId),["a","c","d","b"]);
  assert.deepEqual(r.topCandidateProfit.map(p=>p.opportunityId),["b","d","f"]);
  assert.equal(r.topImprovement[1].candidateNetMinor,null);
  assert.deepEqual(result(r,"all").baseline,{trades:5,netProfitMinor:30,maxDrawdownMinor:70});
  assert.deepEqual(result(r,"all").candidate,{trades:5,netProfitMinor:115,maxDrawdownMinor:20});
  assert.equal(result(r,"all").improvementMinor,85);
  assert.equal(result(r,"improvement_1").improvementMinor,25);
  assert.equal(result(r,"improvement_3").improvementMinor,-55);
  assert.equal(result(r,"profit_3").improvementMinor,50);
  assert.deepEqual(result(r,"improvement_5").excludedIds,["a","c","d","b"]);
});
test("union exclusions remove both legs of a cross-half replacement exactly once",()=>{
  const d=fixture();
  d.exclude={datesUtc:["2023-06-30"],events:["BOE"],opportunityIds:["e"]};
  d.periodScenario="custom";
  const r=analyze(d);
  assert.deepEqual(result(r,"custom").excludedIds,["e"]);
  assert.equal(result(r,"custom").improvementMinor,145);
  assert.equal(result(r,"custom").removedImprovementMinor,-60);
  assert.equal(r.replacements[0].improvementMinor,-60);
  const h1=r.halfYears.find(p=>p.period==="2023-H1"),h2=r.halfYears.find(p=>p.period==="2023-H2");
  assert.equal(h1.retained.baseline.netProfitMinor,-50);
  assert.equal(h2.all.candidate.netProfitMinor,-20);
  assert.equal(h2.retained.candidate.trades,0);
  assert.equal(r.years.reduce((n,p)=>n+p.retained.improvementMinor,0),145);
});
test("same exit timestamp pools realized results before measuring drawdown",()=>{
  const d=fixture();
  d.baseline.trades[0].exitMs=d.baseline.trades[1].exitMs;
  assert.equal(result(analyze(d),"all").baseline.maxDrawdownMinor,50);
});
test("equal scores use signal time then ID regardless of array order",()=>{
  const d=fixture();
  d.candidate.trades.find(t=>t.id==="candidatea").netProfitMinor=-20;
  d.links[2].signalMs=d.links[0].signalMs;
  d.links.reverse(); d.baseline.trades.reverse();
  assert.deepEqual(analyze(d).topImprovement.slice(0,2).map(p=>p.opportunityId),["a","c"]);
});
test("when nothing improves no contribution share is defined",()=>{
  const d=fixture();
  d.baseline.trades[0].netProfitMinor=1000;
  assert.equal(result(analyze(d),"improvement_1").shareOfOriginalImprovementPct,null);
});
test("zero-activity candidate and all excluded yield valid zero totals",()=>{
  const d=fixture();
  d.links=d.links.filter(l=>l.relationship==="baseline_only");
  d.baseline.trades=d.baseline.trades.filter(t=>t.id==="baselinec");
  d.candidate.trades=[];
  d.baseline.closedTradeCount=1;
  d.candidate.closedTradeCount=0;
  const r=analyze(d);
  assert.equal(result(r,"all").improvementMinor,50);
  assert.deepEqual(result(r,"improvement_1").baseline,{trades:0,netProfitMinor:0,maxDrawdownMinor:0});
});
test("two complete empty ledgers require no links and have no concentration estimate",()=>{
  const d=fixture();
  for(const ledger of [d.baseline,d.candidate]) {ledger.trades=[];ledger.closedTradeCount=0;}
  d.links=[];
  const r=analyze(d);
  assert.equal(result(r,"all").candidate.trades,0);
  assert.equal(result(r,"improvement_1").shareOfOriginalImprovementPct,null);
  assert.deepEqual(r.halfYears,[]);
});
test("partially matched exclusion selectors expose dates and event labels with no matches",()=>{
  const d=fixture();
  d.exclude={datesUtc:["2022-01-02"],events:["BOE","boe"],opportunityIds:[]};
  const r=analyze(d);
  assert.deepEqual(result(r,"custom").excludedIds,["e"]);
  assert.deepEqual(r.unmatchedExclusions,{datesUtc:["2022-01-02"],events:["boe"]});
});
for(const [label,edit] of [
  ["missing coverage",d=>d.links.pop()],["repeated fill",d=>d.links[1].baselineId=d.links[0].baselineId],
  ["duplicate trade",d=>{d.candidate.trades.push(d.candidate.trades[0]);d.candidate.closedTradeCount++;}],
  ["incomplete source",d=>d.candidate.complete=false],
  ["source count drift",d=>d.baseline.closedTradeCount++],
  ["ambiguous relation",d=>d.links[0].relationship="baseline_only"],
  ["wrong account currency",d=>d.candidate.scope.currency="USD"],
  ["end boundary",d=>d.baseline.trades[0].exitMs=d.baseline.scope.toMs],
  ["pre-signal trade",d=>d.links[0].signalMs++],
  ["unknown exclusion",d=>d.exclude={datesUtc:[],events:[],opportunityIds:["unknown"]}],
  ["missing custom scenario",d=>d.periodScenario="custom"],
  ["impossible calendar date",d=>d.exclude={datesUtc:["2022-02-29"],events:[],opportunityIds:[]}],
  ["unsafe total",d=>d.candidate.trades[0].netProfitMinor=Number.MAX_SAFE_INTEGER],
]) test("rejects "+label,()=>{const d=fixture();edit(d);assert.throws(()=>analyze(d));});
test("MCP returns the same analysis on saved ledgers without live dependencies",async t=>{
  const trap=new Proxy({}, {get(){throw Error("unexpected live access");}});
  const server=createServer({tv:trap,forwardTests:trap,chartOperationLock:trap});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:"dependence-test",version:"1"});
  await Promise.all([server.connect(b),client.connect(a)]);t.after(()=>client.close());
  const d=fixture();
  const output=await client.callTool({name:"analyze_strategy_trade_dependence",arguments:d});
  assert.ok(!output.isError,output.content[0].text);
  assert.deepEqual(JSON.parse(output.content[0].text),analyze(d));
});
