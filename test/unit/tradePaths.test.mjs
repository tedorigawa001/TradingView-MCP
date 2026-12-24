import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import * as ledger from "../../build/backtestLedger.js";

const start = 1_800_000_000;
const at = minute => start + minute * 60;
const base = [0, 5, -5, 0];
function sample(paths, direction = "long") {
  const side = direction === "long" ? 1 : -1;
  const trades = [], bars = [];
  const price = delta => 1000 + side * delta;
  for (const [i, path] of paths.entries()) {
    const minute = 60 * i;
    trades.push({ id: "t"+i, direction, entryTime: at(minute), exitTime: at(minute+1),
      entryTicks: 1000, initialStopTicks: price(-100), exitTicks: 1000, exitAtClose: true });
    for (const [j, [o,h,l,c]] of [base,base,...path].entries()) {
      bars.push([at(minute+j),price(o),price(side===1?h:l),price(side===1?l:h),price(c)]);
    }
  }
  return { schemaVersion:"trade-paths-v1", symbol:"TEST:FX", sourceId:"fixture",
    sourceSha256:"sha256:"+"a".repeat(64), intervalSeconds:60, priceBasis:"mid", tickSize:0.01,
    confirmedThrough:at(600), trades, bars };
}
const dir = async t => {
  const path = await mkdtemp(join(tmpdir(),"trade-paths-"));
  t.after(()=>rm(path,{recursive:true,force:true}));
  return path;
};
async function connect(t, store) {
  const trap = new Proxy({}, {get(){throw Error("unexpected live access");}});
  const server = createServer({tv:trap,chartOperationLock:trap,forwardTests:trap,tradePaths:store});
  const client = new Client({name:"paths-test",version:"1"});
  const [a,b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b),client.connect(a)]);
  t.after(()=>client.close());
  return client;
}
async function run(client,name,args) {
  const reply = await client.callTool({name,arguments:args});
  assert.ok(!reply.isError,reply.content[0].text);
  return JSON.parse(reply.content[0].text);
}
const win = [0,60,-10,20], loss = [0,10,-60,-5], both = [0,50,-50,0];
const request = {anchor:"exit",forwardMinutes:2};
test("MCP distinguishes simple contact from first touch for both directions",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  for (const side of ["long","short"]) {
    const {artifact_id:artifactId} = await store.register(sample([[win,loss],[loss,win],[both,base]],side));
    const args = {artifactId,...request};
    const paths = await run(client,"analyze_trade_paths",{...args,targetR:[0.5]});
    assert.deepEqual(paths.targets,[{targetR:0.5,hits:3,denominator:3,rate:1}]);
    const order = await run(client,"analyze_barrier_order",{...args,takeProfitR:0.5,stopR:-0.5});
    assert.deepEqual(order.rows.map(r=>r.outcome),["tp_first","sl_first","ambiguous"]);
    assert.deepEqual(order.tpFirstBounds,{minimum:1,maximum:2,denominator:3});
    assert.equal(order.rows[1].firstTime,at(62));
  }
});

test("effective minute gates both tools, opening gaps precede intrabar extremes",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  for (const side of ["long","short"]) {
    const {artifact_id:artifactId} = await store.register(sample([
      [win,[-75,60,-80,0]], [loss,[80,90,-70,0]], [both,base]
    ],side));
    const args = {artifactId,...request,delayMinutes:1};
    const order = await run(client,"analyze_barrier_order",{...args,takeProfitR:0.5,stopR:-0.5});
    assert.deepEqual(order.rows.map(r=>[r.outcome,r.openThroughR]),
      [["sl_first",-0.75],["tp_first",0.8],["neither",null]]);
    const paths = await run(client,"analyze_trade_paths",{...args,targetR:[0.5]});
    assert.equal(paths.targets[0].hits,2);
    assert.deepEqual(paths.rows[0].firstTimes,[at(3)]);
  }
});

test("missing minute, short tail and no hit are distinct; an earlier first touch stays known", async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  const data = sample([[base,base,win],[win,base,loss],[base,base,base],[base]]);
  data.bars = data.bars.filter(b => ![at(3),at(63)].includes(b[0]));
  const {artifact_id:artifactId} = await store.register(data);
  const args = {artifactId,anchor:"exit",forwardMinutes:3};
  const paths = await run(client,"analyze_trade_paths",{...args,targetR:[0.5]});
  assert.deepEqual(paths.rows.map(r=>r.coverage),["gap","gap","complete","short_tail"]);
  assert.deepEqual(paths.targets,[{targetR:0.5,hits:0,denominator:1,rate:0}]);
  assert.equal(paths.rows[0].mfeR,null);
  const order = await run(client,"analyze_barrier_order",{...args,takeProfitR:0.5,stopR:-0.5});
  assert.deepEqual(order.rows.map(r=>r.outcome),["insufficient","tp_first","neither","insufficient"]);
  assert.deepEqual(order.tpFirstBounds,{minimum:1,maximum:1,denominator:2});
});

test("holding path uses initial R, close-based recovery and peak-to-later-close speed, never post-exit highs",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  for (const side of ["long","short"]) {
    const data = sample([[[0,80,-30,60],[60,70,10,20],[20,200,0,100]]],side);
    data.trades[0].exitTime = at(3);
    data.trades[0].exitTicks = side === "long" ? 1020 : 980;
    data.bars[1][4] = side === "long" ? 995 : 1005;
    const {artifact_id:artifactId} = await store.register(data);
    const paths = await run(client,"analyze_trade_paths",{artifactId,anchor:"entry",targetR:[0.75,1]});
    const row = paths.rows[0];
    assert.deepEqual(row.firstTimes,[at(2),null]);
    assert.deepEqual(row.firstMinutes,[2,null]);
    assert.deepEqual([row.mfeR,row.maeR,row.captureRatio,row.recoveryMinutes],[0.8,0.3,0.25,1]);
    assert.ok(Math.abs(row.maxPullbackR-0.4)<1e-10);
    assert.ok(Math.abs(row.pullbackRPerMinute-0.4)<1e-10);
    assert.equal(row.observedMinutes,4);
  }
});

test("first reach starts on the next minute; absent or interrupted anchor never becomes a miss",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  const data = sample([[both,base,win],[base,base,base],[loss,win,win],[base,win,base]]);
  for (const [i,tr] of data.trades.entries()) tr.exitTime=at(i*60+3);
  data.trades[2].exitTicks=1020;
  data.bars = data.bars.filter(b=>b[0]!==at(122));
  data.trades[3].exitAtClose=false;
  const {artifact_id:artifactId} = await store.register(data);
  const args={artifactId,anchor:"first_reach",anchorR:0.5,forwardMinutes:2};
  const paths=await run(client,"analyze_trade_paths",{...args,targetR:[0.6]});
  assert.deepEqual(paths.rows.map(r=>r.coverage),["complete","not_reached","gap","partial_exit"]);
  assert.deepEqual(paths.rows.map(r=>r.anchorTime),[at(2),null,null,null]);
  assert.deepEqual(paths.rows[0].firstMinutes,[2]);
  const order=await run(client,"analyze_barrier_order",{...args,takeProfitR:0.5,stopR:-0.5});
  assert.equal(order.rows[0].outcome,"tp_first");
  assert.equal(order.rows[0].firstTime,at(4));
  assert.equal(order.counts.insufficient,3);
});

test("explicit CLI import is immutable, content-addressed and not interchangeable with a bps ledger",async t=>{
  const {execFile}=await import("node:child_process");
  const {promisify}=await import("node:util");
  const {fileURLToPath}=await import("node:url");
  const root=await dir(t), input=join(root,"evidence.json");
  const data=sample([[win,loss]]);
  await writeFile(input, JSON.stringify(data));
  const cli=(...args)=>promisify(execFile)(process.execPath,
    [fileURLToPath(new URL("../../build/backtestLedgerCli.js",import.meta.url)),"--input",input,"--trade-paths",...args],
    {env:{...process.env,TRADINGVIEW_MCP_BACKTEST_LEDGER_DIRECTORY:root}});
  await assert.rejects(cli(),/confirm-local-import/);
  const {artifact_id:id,records}=JSON.parse((await cli("--confirm-local-import")).stdout);
  assert.equal(records,1);
  assert.equal(JSON.parse((await cli("--confirm-local-import")).stdout).artifact_id,id);
  const store=new ledger.TradePathStore(join(root,"trade-paths"));
  assert.deepEqual(await store.get(id),data);
  await assert.rejects(new ledger.BacktestLedgerStore(join(root,"trade-paths")).get(id));
  await writeFile(join(root,"trade-paths",id.slice(7)+".json"),"{}");
  await assert.rejects(store.get(id),/hash mismatch/);
});

test("paged rows retain full-window counts, unit provenance and a stable artifact ID",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  const data = sample([[win,loss],[base,base],[base]]);
  const {artifact_id:artifactId} = await store.register(data);
  for(const [name,spec] of [["analyze_trade_paths",{targetR:[0.5]}],["analyze_barrier_order",{takeProfitR:0.5,stopR:-1}]]) {
    const args={artifactId,...request,...spec,limit:2};
    const first=await run(client,name,args);
    const last=await run(client,name,{...args,offset:first.nextOffset});
    assert.equal(first.artifactId,artifactId);
    assert.equal(first.scope.symbol,data.symbol);
    assert.equal(first.scope.tickSize,data.tickSize);
    assert.equal(first.scope.sourceSha256,data.sourceSha256);
    assert.deepEqual(first.coverageCounts,{complete:2,short_tail:1});
    assert.equal(first.total,3);
    assert.equal(first.nextOffset,2);
    assert.equal(last.nextOffset,null);
    assert.deepEqual([...first.rows,...last.rows].map(r=>r.id),["t0","t1","t2"]);
    assert.deepEqual(first.targets??first.counts,last.targets??last.counts);
  }
});

test("intrabar exits bound excursions using only open and fill as certain; post-exit ignores the whole exit bar",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  for (const side of ["long","short"]) {
    const data = sample([[both,base,base]],side);
    Object.assign(data.trades[0],{exitTime:at(2),exitAtClose:false,exitTicks:side==="long"?1025:975});
    const {artifact_id:artifactId} = await store.register(data);
    const path=await run(client,"analyze_trade_paths",{artifactId,anchor:"entry",targetR:[0.5]});
    assert.equal(path.rows[0].exitR,0.25);
    assert.deepEqual(path.rows[0].excursionBounds,{mfeR:[0.25,0.5],maeR:[0.05,0.5]});
    assert.equal(path.rows[0].captureRatio,null);
    assert.equal(path.targets[0].rate,null);
    const after=await run(client,"analyze_barrier_order",{artifactId,...request,takeProfitR:0.5,stopR:-0.5});
    assert.equal(after.rows[0].outcome,"neither");
    const hit=await run(client,"analyze_trade_paths",{artifactId,anchor:"first_reach",anchorR:0.25,
      forwardMinutes:2,targetR:[0.5]});
    assert.equal(hit.rows[0].anchorTime,at(2));
    assert.equal(hit.targets[0].hits,0);
  }
});

test("import rejects inconsistent fills, impossible risk, unconfirmed or malformed candles",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  for(const [reason,edit] of [
    ["entry is not open",d=>d.trades[0].entryTicks++],
    ["wrong close",d=>d.trades[0].exitTicks--],
    ["outside bar",d=>Object.assign(d.trades[0],{exitAtClose:false,exitTicks:1100})],
    ["invalid stop",d=>d.trades[0].initialStopTicks=1000],
    ["invalid time",d=>d.trades[0].exitTime=at(-1)],
    ["duplicate trade",d=>d.trades.push(d.trades[0])],
    ["duplicate minute",d=>d.bars.push(d.bars.at(-1))],
    ["invalid OHLC",d=>d.bars[0][2]=990],
    ["fractional tick",d=>d.bars[0][2]+=0.5],
    ["unconfirmed bar",d=>d.confirmedThrough=at(3)],
    ["wrong interval",d=>d.intervalSeconds=300],
    ["extra input",d=>d.path="/tmp/other"],
  ]) {
    const d=sample([[win,base]]);
    edit(d);
    await assert.rejects(store.register(d),undefined,reason);
  }
});

test("rejects unsupported inputs, invalid windows and mismatched evidence, both tools are read-only",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  const {artifact_id:artifactId} = await store.register(sample([[base,win]]));
  const {tools} = await client.listTools();
  for(const [name,spec] of [["analyze_trade_paths",{targetR:[0.5]}],["analyze_barrier_order",{takeProfitR:0.5,stopR:-1}]]) {
    const info=tools.find(x=>x.name===name);
    assert.equal(info.annotations.readOnlyHint,true);
    assert.equal(info.annotations.openWorldHint,false);
    for (const patch of [{expected_sha:"x"},{artifactId:"../secret"},{limit:101},{offset:1},
      {anchor:"first_reach"},{anchorR:0.5},{anchor:"entry"},{delayMinutes:2},{forwardMinutes:1441},
      ...(name==="analyze_trade_paths"?[{targetR:[1,1]},{targetR:[0]}]:[{stopR:0.5},{stopR:1}])]) {
      const res=await client.callTool({name,arguments:{artifactId,...request,...spec,...patch}});
      assert.equal(res.isError,true,JSON.stringify(patch));
    }
  }
  const altered=await store.get(artifactId);
  altered.bars[2][2]++;
  const bad=await connect(t,{get:async()=>altered});
  const res=await bad.callTool({name:"analyze_trade_paths",arguments:{artifactId,...request,targetR:[0.5]}});
  assert.match(res.content[0].text,/artifact mismatch/);
});
test("exact fractional R, positive protective stops and censored late orders",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  const data = sample([[[50,57,40,50],[50,60,40,50]],[[50,57,36,50],base],[base,base]]);
  data.bars=data.bars.filter(b=>b[0]!==at(121));
  const {artifact_id:artifactId} = await store.register(data);
  const args={artifactId,...request,takeProfitR:0.575,stopR:0.36};
  const order=await run(client,"analyze_barrier_order",args);
  assert.deepEqual(order.rows.map(r=>r.outcome),["tp_first","sl_first","insufficient"]);
  assert.deepEqual(order.rows.map(r=>r.firstTime),[at(3),at(62),null]);
  assert.equal(order.rows[2].coverage,"missing_anchor");
  const delayed=await run(client,"analyze_trade_paths",{artifactId,anchor:"entry",delayMinutes:2,targetR:[1]});
  assert.equal(delayed.coverageCounts.not_active,3);
});

test("opening through a stop on an intrabar exit is decisive before later highs",async t=>{
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  const data = sample([[[-60,100,-65,40]]]);
  Object.assign(data.trades[0],{exitTime:at(2),exitAtClose:false,exitTicks:940});
  const {artifact_id:artifactId} = await store.register(data);
  const order=await run(client,"analyze_barrier_order",{artifactId,anchor:"entry",takeProfitR:0.5,stopR:-0.5});
  assert.equal(order.rows[0].outcome,"sl_first");
  assert.equal(order.rows[0].openThroughR,-0.6);
});

test("first-touch classification agrees with both possible OHLC extreme orders across a tick grid", async t => {
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t,store);
  const paths = [], expected = [];
  const touch = x => x >= 10 ? "tp_first" : x <= -10 ? "sl_first" : "neither";
  const first = seq => seq.map(touch).find(v => v !== "neither") ?? "neither";
  const grid = [-20,-10,0,10,20];
  for (const o of grid) for (const h of grid) for (const l of grid) {
    if (o > h || o < l) continue;
    paths.push([[o,h,l,o]]);
    const a=first([o,h,l,o]), b=first([o,l,h,o]);
    expected.push(a===b ? a : "ambiguous");
  }
  for (const direction of ["long","short"]) {
    const data = sample(paths,direction);
    data.confirmedThrough = at(60*paths.length);
    const {artifact_id:artifactId}=await store.register(data);
    const result=await run(client,"analyze_barrier_order",{
      artifactId,anchor:"exit",forwardMinutes:1,takeProfitR:0.1,stopR:-0.1,limit:100,
    });
    assert.deepEqual(result.rows.map(row=>row.outcome),expected);
  }
});

test("direct callers apply the same defaults and reject the same invalid options as MCP", async t => {
  const store = new ledger.TradePathStore(await dir(t));
  const client = await connect(t, store);
  const {artifact_id:artifactId} = await store.register(sample([[win,loss]]));
  const data = await store.get(artifactId);
  for (const [name,fn,spec] of [
    ["analyze_trade_paths", ledger.analyzeTradePaths, {targetR:[0.5]}],
    ["analyze_barrier_order", ledger.analyzeBarrierOrder, {takeProfitR:0.5,stopR:-0.5}],
  ]) {
    const args = {artifactId, ...request, ...spec};
    const direct = fn(data,args);
    assert.equal(direct.rows.length,1);
    assert.deepEqual(direct,await run(client,name,args));
    assert.throws(()=>fn(data,{...args,delay_minutes:1}));
  }
});
