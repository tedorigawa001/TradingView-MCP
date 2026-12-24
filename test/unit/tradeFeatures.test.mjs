import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { TradePathStore, analyzeTradePaths } from "../../build/backtestLedger.js";

const entry = Date.parse("2025-03-10T12:00Z")/1000;
const hash="sha256:"+"a".repeat(64);
function sample(hours=48){
  const bars=[];
  for(let h=hours;h>0;h--){
    const high=h>24 ? 1006 : 1016;
    for(let m=0;m<60;m++) bars.push([entry-h*3600+m*60,1000,high,996,1004]);
  }
  bars.push([entry,1000,1100,900,1000]);
  return {schemaVersion:"trade-paths-v1",symbol:"TEST:FX",sourceId:"fixture",sourceSha256:hash,
    intervalSeconds:60,priceBasis:"last",tickSize:.001,confirmedThrough:entry+60,bars,
    trades:[{id:"one",direction:"long",entryTime:entry,exitTime:entry,initialStopTicks:900,
      entryTicks:1000,exitTicks:1000,exitAtClose:true}]};
}

async function setup(t){
  const dir=await mkdtemp(join(tmpdir(),"trade-features-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new TradePathStore(dir);
  const trap=new Proxy({},{get(){throw Error("unexpected live access")}});
  const server=createServer({tradePaths:store,tv:trap,chartOperationLock:trap,forwardTests:trap});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:"features",version:"1"});
  await Promise.all([server.connect(b),client.connect(a)]);
  t.after(()=>client.close());
  const call=async(data,options={})=>{
    const {artifact_id:artifactId}=await store.register(data);
    const r=await client.callTool({name:"analyze_trade_features",arguments:{artifactId,pipTicks:10,...options}});
    if(r.isError) throw Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  return {call,client,store};
}

test("entry uses the last completed UTC hour, two TR windows and Wilder ATR from full minutes",async t=>{
  const {call}=await setup(t);
  const [r]=(await call(sample())).rows;
  assert.equal(r.asOf,entry);
  assert.equal(r.h1.closedAt,entry);
  assert.equal(r.h1.atrBaseTime,entry-4*3600);
  assert.equal(r.h1.rangeRatio,2);
  const atr=n=>20-10*(13/14)**n;
  assert.ok(Math.abs(r.h1.atrPips-atr(24)/10)<1e-10);
  assert.ok(Math.abs(r.h1.atrChangePct-100*(atr(24)/atr(20)-1))<1e-10);
  assert.equal(r.h1.bodyRatio,0.2);
  assert.equal(r.h1.upperWickRatio,0.6);
  assert.equal(r.h1.lowerWickRatio,0.2);
  assert.equal(r.h1.adverseWickRatio,0.2);
  assert.equal(r.localHour,8);
});

test("short EMA slopes and deviations use only completed H1/H4 including a simultaneous close",async t=>{
  const {call}=await setup(t);
  const d=sample(88);
  Object.assign(d.trades[0],{direction:"short",initialStopTicks:1100});
  d.bars.at(-2)[4]=1014;
  const [r]=(await call(d)).rows;
  for(const e of [r.h1.ema20,r.h4.ema20]){
    assert.equal(e.closedAt,entry);
    assert.ok(Math.abs(e.slopePips+2/21)<1e-10);
    assert.ok(Math.abs(e.deviationPct-(1-1000/(1004+20/21))*100)<1e-10);
  }
  assert.equal(r.h1.adverseWickRatio,.1);
  const later=structuredClone(d);
  later.bars.at(-1)[2]=3000;
  later.bars.push([entry+60,1000,2000,500,900]);
  later.confirmedThrough+=60;
  assert.deepEqual((await call(later)).rows,[r]);
  d.bars.splice(-3,1);
  const [gap]=(await call(d)).rows;
  assert.equal(gap.h1,null);
  assert.equal(gap.h4,null);
  assert.equal(gap.status,"partial");
});

function archive(count=300){
  const d=sample(0);
  const hours=Array.from({length:count},(_,i)=>{
    const mid=1000+i+(i%10===5?30:i%10===0?-30:0);
    return [entry-(count-i)*3600,mid,mid+5,mid-5,mid,60];
  });
  d.featureEvidence={hourly:{sourceSha256:hash,bars:hours}};
  return d;
}

test("archived H1 history restores confirmed structure, refuses invalid coverage and stays out of path pages",async t=>{
  const {call,store}=await setup(t);
  const d=archive(),r=await call(d);
  assert.equal(r.rows[0].status,"complete");
  assert.equal(r.rows[0].h1.structure.state,"bullish");
  assert.equal(r.rows[0].h1.structure.fromTime,entry-299*3600);
  assert.ok(r.rows[0].h1.structure.lastConfirmedAt<=entry);
  assert.equal(r.hourlySourceSha256,hash);
  const data=await store.get(r.artifactId);
  const p=analyzeTradePaths(data,{artifactId:r.artifactId,anchor:"entry",targetR:[1]});
  assert.ok(!("featureEvidence" in p.scope));
  for(const edit of [a=>a[2]=0,a=>a[0]+=60,a=>a[5]=59,a=>a[0]=entry]){
    const bad=archive();edit(bad.featureEvidence.hourly.bars.at(-1));
    await assert.rejects(call(bad));
  }
  const conflict=archive();
  conflict.bars.unshift([entry-60,1000,1020,950,990]);
  await assert.rejects(call(conflict),/inconsistent/);
  const flat=sample(300);
  assert.equal((await call(flat)).rows[0].h1.structure,null);
});

test("elapsed time uses only releases already known and distinguishes missing coverage",async t=>{
  const {call}=await setup(t);
  const d=archive();
  const a={id:"first",releasedAt:entry-900,knownAt:entry-850};
  const b={id:"delayed",releasedAt:entry-30,knownAt:entry+10};
  const c={id:"future",releasedAt:entry+5,knownAt:entry+5};
  const get=async()=> (await call(d)).rows[0];
  assert.equal((await get()).eventStatus,"unavailable");
  const calendar=d.featureEvidence.calendar={sourceSha256:hash,timing:"observed",fromTime:entry-3600,
    toTime:entry+3600,releases:[b,c]};
  assert.equal((await get()).eventStatus,"no_known_release");
  calendar.releases.push(a);
  const first=await get();
  assert.deepEqual(first.lastRelease,{...a,elapsedSeconds:900});
  c.knownAt+=60;
  assert.deepEqual(await get(),first);
  b.knownAt=entry;
  assert.equal((await get()).lastRelease.id,"delayed");
  calendar.toTime=entry;
  calendar.releases=[a];
  assert.equal((await get()).eventStatus,"outside_window");
  calendar.releases.push(a);
  await assert.rejects(get);
  calendar.releases=[{...a,knownAt:a.releasedAt-1}];
  await assert.rejects(get);
});

test("gaps and insufficient windows give explicit reasons instead of stale or zero values",async t=>{
  const {call}=await setup(t);
  const d=archive();
  d.featureEvidence.hourly.bars.splice(-6,1);
  const [r]=(await call(d)).rows;
  assert.equal(r.h4.closedAt,entry);
  assert.equal(r.h4.ema20,null);
  assert.ok(r.missing.includes("h4_ema20"));
  assert.equal(r.h1.rangeFrom,entry-49*3600);
  const z=sample(48);
  z.bars=z.bars.map(([ts])=>[ts,1000,1000,1000,1000]);
  const [flat]=(await call(z)).rows;
  assert.equal(flat.h1.rangeRatio,null);
  assert.equal(flat.h1.bodyRatio,null);
  assert.equal(flat.h1.atrChangePct,null);
  assert.ok(flat.missing.includes("h1_structure"));
  z.bars.pop();
  assert.equal((await call(z)).rows[0].status,"missing_entry");
  const [tail]=(await call(sample(0))).rows;
  assert.deepEqual(tail.missing,["h1_bar","h4_bar"]);
});

test("strict, paginated read-only MCP contract with stable hashes and no later H1 data leakage",async t=>{
  const {call,client}=await setup(t);
  const spec=(await client.listTools()).tools.find(x=>x.name==="analyze_trade_features");
  assert.equal(spec.annotations.readOnlyHint,true);
  assert.equal(spec.annotations.openWorldHint,false);
  const d=archive();
  d.trades.push({...d.trades[0],id:"two",entryTime:entry+3600,exitTime:entry+3600});
  d.bars.push([entry+3600,1000,1010,999,1000]);
  d.confirmedThrough=entry+3660;
  d.featureEvidence.hourly.bars.push([entry,1000,1100,900,1001,60]);
  const a=await call(d,{limit:1}),b=await call(d,{limit:1,offset:1});
  assert.equal(a.runSha256,b.runSha256);
  assert.equal(a.nextOffset,1);
  assert.equal(b.nextOffset,null);
  assert.equal(b.rows[0].id,"two");
  const alt=await call(d,{timeZone:"UTC"});
  assert.notEqual(a.runSha256,alt.runSha256);
  assert.equal(alt.rows[0].localHour,12);
  d.featureEvidence.hourly.bars.at(-1)[4]=1099;
  const changed=await call(d);
  assert.notEqual(a.runSha256,changed.runSha256);
  assert.deepEqual(a.rows[0],changed.rows[0]);
  assert.notDeepEqual(b.rows[0],changed.rows[1]);
  for (const opts of [{file:"some-path"},{pip_ticks:5},{pipTicks:0},{limit:51},{offset:2}])
    await assert.rejects(call(d,opts));
});

test("intrahour entries cannot use the current H1 close, even if saved later",async t=>{
  const {call}=await setup(t);
  const d=archive();
  d.bars.push([entry+60,1000,1050,995,1000]);
  d.trades[0].entryTime=d.trades[0].exitTime=entry+60;
  d.confirmedThrough=entry+3600;
  d.featureEvidence.hourly.bars.push([entry,1000,1300,900,1299,60]);
  const [r]=(await call(d)).rows;
  assert.equal(r.h1.closedAt,entry);
  assert.equal(r.h4.closedAt,entry);
  assert.equal(r.h1.structure.state,"bullish");
});
