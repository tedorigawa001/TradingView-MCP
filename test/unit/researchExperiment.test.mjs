import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { StrategyOutcomeStore } from "../../build/strategyTradeDependence.js";
import { ResearchTrialStore } from "../../build/researchTrials.js";

const hash = n => "sha256:" + String(n).repeat(64);
const month = n => Date.UTC(2020,n,1);
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),"experiment-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store = new StrategyOutcomeStore(join(dir,"books"));
  const trialStore = new ResearchTrialStore(join(dir,"trial.jsonl"));
  const target = join(dir,"records");
  const trap = new Proxy({}, {get(){throw Error("unexpected live access")}});
  const server = createServer({strategyOutcomes:store, researchExperimentDirectory:target,
    researchTrials:trialStore,tv:trap,chartOperationLock:trap,forwardTests:trap});
  const client = new Client({name:"experiments",version:"1"});
  const [a,b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a),client.connect(b)]);
  t.after(()=>client.close());
  async function call(args, name="save_research_experiment"){
    const r=await client.callTool({name,arguments:args});
    if(r.isError) throw Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  }
  async function put(profits){
    if (!Array.isArray(profits)) return (await store.register(profits)).artifact_id;
    const trades=profits.map((net,i)=>{
      const time=month(i*6)+60000;
      return {id:"t"+i,signalMs:time,fill:{entryMs:time,exitMs:time+100,direction:"long",
        units:1000,netProfitMinor:net,grossMinor:net+1,costMinor:1}};
    });
    return (await store.register({schemaVersion:"strategy-outcomes-v1",complete:true,
      scope:{symbol:"TEST:FX",currency:"JPY",moneyDecimals:0,lotUnits:1000,
        initialBalanceMinor:10000,fromMs:month(0),toMs:month(36)},
      sourceSha256:hash(1),trades,closedTradeCount:6,netProfitMinor:profits.reduce((a,b)=>a+b)})).artifact_id;
  }
  const candidates=[{id:"A",artifactId:await put([5,2,-2,1,-10,9])},
    {id:"B",artifactId:await put([-1,1,2,1,8,-4])}];
  const plan={candidates,baselineId:"A",mode:"rolling",trainMonths:24,testMonths:6,
    firstTestMs:month(24),foldCount:2,minimumTrainTrades:4,minimumTestTrades:1,
    selectionMetric:"netProfit",boundary:"flat",embargoMinutes:0,
    costs:[{id:"base",extraCostPerLotMinor:0,slippagePerLotMinor:0}]};
  const spec={researchId:"test",seriesId:"sample",timeframe:"H1",dataVersion:hash(2),
    strategySha256:hash(3),executionModel:"recorded fills",costModel:"net of fees",
    decision:"hold",reason:"synthetic test",evaluation:{kind:"walkForward",plan,costIndex:0}};
  const preview=()=>call({action:"preview",spec});
  const save=async (p)=>call({action:"save",spec,expectedExperimentId:(p??await preview()).experimentId,confirm:true});
  return {call,preview,save,spec,plan,candidates,target,dir,trialStore,put};
}

test("preview evaluates registered books only, confirmed save is immutable and replay matches",async t=>{
  const {preview,save,call,target,spec}=await fixture(t);
  const p=await preview();
  assert.equal(p.status,"preview");
  assert.equal(p.summary.selected.netProfitMinor,-14);
  await assert.rejects(readdir(target),{code:"ENOENT"});
  await assert.rejects(call({action:"save",spec,expectedExperimentId:p.experimentId}));
  await assert.rejects(save({experimentId:hash(1)}),/mismatch/);
  const saved=await save(p);
  assert.equal(saved.status,"saved");
  assert.equal((await save(p)).experimentId,p.experimentId);
  assert.equal((await readdir(target)).length,1);
  const r=await call({action:"read",experimentId:p.experimentId});
  assert.deepEqual(r.spec.evaluation.plan.candidates.map(x=>x.id),["A","B"]);
  assert.equal(r.outputSha256,p.outputSha256);
  const compared=await call({action:"compare",experimentId:p.experimentId,otherExperimentId:p.experimentId});
  assert.equal(compared.status,"identical");
  const rerun=await call({action:"rerun",experimentId:p.experimentId});
  assert.equal(rerun.status,"reproduced");
  assert.deepEqual(rerun.changedInputs,[]);
  assert.deepEqual(rerun.changedOutputs,[]);
});

test("a child compares code, settings, decisions and outputs independently of its parent",async t=>{
  const {save,spec,call,plan,preview}=await fixture(t);
  const p=await save();
  spec.parentExperimentId=hash(9);
  await assert.rejects(preview);
  spec.parentExperimentId=p.experimentId;
  spec.strategySha256=hash(4);
  spec.reason="reverse <script>alert(1)</script>";
  const child=await save();
  const compare=otherExperimentId=>call({action:"compare",experimentId:p.experimentId,otherExperimentId});
  const sameResults=await compare(child.experimentId);
  assert.deepEqual(sameResults.changedInputs,["strategySha256"]);
  assert.deepEqual(sameResults.changedOutputs,[]);
  assert.deepEqual(sameResults.changedDecision,["reason"]);
  assert.equal(sameResults.status,"different");
  plan.costs[0].extraCostPerLotMinor=2;
  const diff=await compare((await save()).experimentId);
  assert.ok(diff.changedInputs.includes("settingsSha256"));
  assert.ok(diff.changedOutputs.includes("trades"));
  const report=await call({action:"report",experimentId:child.experimentId});
  assert.ok(report.html.includes(child.experimentId));
  assert.ok(report.html.includes(p.experimentId));
  assert.ok(!report.html.includes("<script>"));
});

test("link only a recorded trial set matching research, series, data version and period",async t=>{
  const {preview,spec,trialStore,save}=await fixture(t);
  spec.trialSetId="run-1";
  await assert.rejects(preview,/trial set/);
  await trialStore.recordBatch([{trial_set_id:"run-1",research_id:"test",series_ids:["sample"],
    data_version:hash(2),from:new Date(month(0)).toISOString(),to:new Date(month(36)).toISOString(),
    tried_at:"2023-01-02T00:00:00.000Z",configuration_count:2,count_basis:"enumerated",outcome_seen:"pnl"}]);
  const p=await save();
  assert.equal(p.trial.configurationCount,2);
  assert.match(p.trial.recordSha256,/^sha256:/);
  for(const field of ["dataVersion","seriesId","researchId"]){
    const was=spec[field];spec[field]=field==="dataVersion"?hash(4):"other";
    await assert.rejects(preview,/trial set/);spec[field]=was;
  }
});

test("paired runs bind seed and 10,000 trials, compare numerical outcomes independently",async t=>{
  const {save,call,spec,candidates}=await fixture(t);
  spec.evaluation={kind:"pairedMonteCarlo",options:{seed:207,blockLength:1,
    comparison:{baselineId:"A",methods:candidates,extraCostPerLotMinor:[0,1]}}};
  const p=await save();
  assert.equal(p.summary.seed,207);
  assert.equal(p.summary.trialCount,10000);
  assert.equal((await call({action:"rerun",experimentId:p.experimentId})).status,"reproduced");
  spec.evaluation.options.seed++;
  const child=await save();
  const diff=await call({action:"compare",experimentId:p.experimentId,otherExperimentId:child.experimentId});
  assert.ok(diff.changedInputs.includes("evaluation"));
  assert.ok(diff.changedOutputs.includes("results"));
});

test("changing only the decision is visible without changing financial results",async t=>{
  const {save,call,spec}=await fixture(t);
  const a=await save();
  spec.decision="reject";
  const b=await save();
  assert.equal(a.inputSha256,b.inputSha256);
  assert.equal(a.outputSha256,b.outputSha256);
  const r=await call({action:"compare",experimentId:a.experimentId,otherExperimentId:b.experimentId});
  assert.equal(r.status,"different");
  assert.deepEqual(r.changedDecision,["decision"]);
  assert.deepEqual(r.changedInputs,[]);
  assert.deepEqual(r.changedOutputs,[]);
});

test("holding a fold, corrupt sources and altered records cannot produce a verified result",async t=>{
  const {save,preview,call,candidates,dir,target,plan}=await fixture(t);
  plan.minimumTrainTrades=5;
  await assert.rejects(preview,/insufficient_train/);
  plan.minimumTrainTrades=4;
  const saved=await save();
  const experimentId=saved.experimentId;
  await writeFile(join(dir,"books",candidates[0].artifactId.slice(7)+".json"),"{}");
  await assert.rejects(call({action:"rerun",experimentId}),/hash mismatch/);
  assert.equal((await call({action:"read",experimentId})).experimentId,experimentId);
  await writeFile(join(target,experimentId.slice(7)+".json"),"{}");
  await assert.rejects(call({action:"read",experimentId}),/hash mismatch/);
});

test("unknown fields and extra commands cannot change an experiment, even with a valid preview",async t=>{
  const {call,preview,spec,target}=await fixture(t);
  const p=await preview();
  const save={action:"save",expectedExperimentId:p.experimentId,spec,confirm:true};
  for(const extra of [{path:"other"},{confirm:false},{expected_experiment_id:p.experimentId},
     {spec:{...spec,output:{}}},{spec:{...spec,reason:"new decision"}},{experimentId:p.experimentId}])
    await assert.rejects(call({...save,...extra}));
  await assert.rejects(readdir(target),{code:"ENOENT"});
});

test("same ledger and settings on a previous calculation build require revalidation",async t=>{
  const {save,call,target}=await fixture(t);
  const saved=await save();
  const file=id=>join(target,id.slice(7)+".json");
  const record=JSON.parse(await readFile(file(saved.experimentId),"utf8"));
  record.environment.codeSha256=hash(8);
  const bytes=JSON.stringify(record);
  const experimentId="sha256:"+createHash("sha256").update(bytes).digest("hex");
  await writeFile(file(experimentId),bytes,{mode:0o600,flag:"wx"});
  const result=await call({action:"rerun",experimentId});
  assert.equal(result.status,"different");
  assert.deepEqual(result.changedEnvironment,["codeSha256"]);
  assert.deepEqual(result.changedInputs,[]);
  assert.deepEqual(result.changedOutputs,[]);
});

test("even a trade on the second page is covered by the saved walk-forward output",async t=>{
  const {save,put,plan,candidates}=await fixture(t);
  const base=month(24);
  const trades=Array.from({length:56},(_,i)=>{
    const time=i<4?month(i*6)+1:i===55?month(30)+1:base+i*100;
    return {id:"r"+i,signalMs:time,fill:{entryMs:time,exitMs:time+1,direction:"short",
      units:1000,netProfitMinor:1,grossMinor:1,costMinor:0}};
  });
  const book={schemaVersion:"strategy-outcomes-v1",scope:{symbol:"TEST:FX",currency:"JPY",
    moneyDecimals:0,lotUnits:1000,initialBalanceMinor:10000,fromMs:month(0),toMs:month(36)},
    sourceSha256:hash(7),complete:true,closedTradeCount:56,netProfitMinor:56,trades};
  candidates[0].artifactId=candidates[1].artifactId=await put(book);
  plan.tiePriority=["A","B"];
  const a=await save();
  trades[55].fill.exitMs+=1;
  candidates[1].artifactId=await put(book);
  const b=await save();
  assert.deepEqual(b.summary,a.summary);
  assert.notEqual(b.outputSha256,a.outputSha256);
});

test("an outer content ID cannot validate contradictory settings, inputs, results or summaries", async t => {
  const {save,call,target}=await fixture(t);
  const saved=await save();
  const file=id=>join(target,id.slice(7)+".json");
  const bytes=await readFile(file(saved.experimentId),"utf8");
  for (const change of [
    r=>r.spec.evaluation.plan.minimumTrainTrades++,
    r=>r.spec.strategySha256=hash(7),
    r=>r.output.trades[0].selected.netProfitMinor++,
    r=>r.summary.selected.netProfitMinor++,
  ]) {
    const record=JSON.parse(bytes);
    change(record);
    const body=JSON.stringify(record);
    const experimentId="sha256:"+createHash("sha256").update(body).digest("hex");
    await writeFile(file(experimentId),body,{mode:0o600,flag:"wx"});
    for (const action of ["read","report","rerun"])
      await assert.rejects(call({action,experimentId}),/inconsistent experiment/);
    await assert.rejects(call({action:"compare",experimentId,otherExperimentId:saved.experimentId}),/inconsistent experiment/);
  }
});
