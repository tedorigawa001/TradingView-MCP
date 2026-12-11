import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../build/server.js";
import { hashPineSource } from "../../build/pineHashes.js";
import { preparePineCalendarUpdate, savePineCalendarUpdate } from "../../build/pineCalendarUpdate.js";

const day = 86400000;
function fixture(now = Date.UTC(2026, 0, 15)) {
  const old = now - 100;
  const from = now - day, to = now + day;
  const source = ["//@version=6", 'indicator("sample")', "// MCP_CALENDAR_V1 US high",
    "int mcpCalendarUntilMs = " + old, "var array<int> mcpCalendarTimes = array.new_int()", "if barstate.isfirst",
    "    array.push(mcpCalendarTimes, " + (from - 1) + ") // US/history",
    "    array.push(mcpCalendarTimes, " + (now - 200) + ") // US/cpi",
    "// END_MCP_CALENDAR_V1", "plot(mcpCalendarUntilMs)", ""].join("\r\n");
  const row = (id, at) => ({ id, country: "US", importance: "high", date: new Date(at).toISOString() });
  const fixed = {pineId: "USER;1234abcd", version:"1.0", source};
  const input = {pine_id: fixed.pineId, version:"1.0", source_sha256:hashPineSource(source), new_script_name:"Reviewed copy",
    from:new Date(from).toISOString(), to:new Date(to).toISOString()};
  const feed = {from:input.from,to:input.to,countries:["US"],minImportance:"high",returned:2,scheduleIssues:[],
    events:[row("cpi",now+500),row("new",now+1000)]};
  const reads=[], saves=[];
  const tv = {getPineSource:async(id,version)=>{assert.equal(id,fixed.pineId); assert.equal(version,"1.0");return fixed;},
    savePineScript:async options=>{saves.push(options);return {dryRun:false,saved:true,verified:true,pineId:"USER;new01234",version:"1.0"};}};
  const calendar = {getEvents:async options=>{reads.push(options);return feed;}};
  return { now,from,to,fixed,input,feed,tv,calendar,reads,saves,row,
    preview:()=>preparePineCalendarUpdate(input,tv,calendar,()=>now),
    save:(sha,clock=()=>now)=>savePineCalendarUpdate(input,sha,tv,calendar,clock) };
}

test("expired schedule is repairable; pins source, retains history and edits only managed CRLF block",async()=>{
  const f=fixture(), p=await f.preview();
  assert.equal(p.status,"proposed"); assert.equal(p.expired,true);
  assert.deepEqual(p.changes.map(c=>c.status),["postponed","added"]);
  assert.ok(p.proposedSource.includes((f.from-1)+") // US/history\r\n"));
  assert.ok(p.proposedSource.endsWith("// END_MCP_CALENDAR_V1\r\nplot(mcpCalendarUntilMs)\r\n"));
  assert.ok(p.proposedSource.includes("int mcpCalendarUntilMs = "+f.to+"\r\n"));
  assert.equal(p.proposedSourceSha256,hashPineSource(p.proposedSource));
  assert.equal(f.reads[0].reviewSchedule,true); assert.equal(f.saves.length,0);
  const result=await f.save(p.proposalSha256);
  assert.equal(result.saved.sourceSha256,p.proposedSourceSha256);assert.equal(f.reads.length,2);
  assert.deepEqual(f.saves,[{name:f.input.new_script_name,source:p.proposedSource,confirm:true}]);
});

test("newly generated schedule is unchanged on readback; next-window boundary excluded",async()=>{
  const f=fixture(), p=await f.preview();
  f.fixed.source=p.proposedSource; f.input.source_sha256=p.proposedSourceSha256;
  f.feed.events.push(f.row("tomorrow",f.to)); f.feed.returned++;
  const next=await f.preview();
  assert.equal(next.status,"unchanged");assert.equal(next.expired,false);assert.equal(next.proposalSha256,null);
});

for (const [reason,change] of [
  ["missing_scheduled_event",f=>{f.feed.events.shift();f.feed.returned--;}],
  ["ambiguous_event_id",f=>{f.feed.events[1].id="cpi";}],
  ["unconfirmed_event",f=>{f.feed.unconfirmedEventKeys=["US/cpi"];}],
  ["truncated_schedule",f=>{f.feed.scheduleIssues=["truncated_schedule"];}],
  ["unverified_feed",f=>{delete f.feed.scheduleIssues;}],
  ["feed_scope_mismatch",f=>{f.feed.countries=["JP"];}],
  ["expiry_coverage_gap_or_reduction",f=>{f.feed.from=f.input.from=new Date(f.now-50).toISOString();}],
  ["event_id_outside_review_window",f=>{f.feed.events[1].id="history";}],
]) test("holds without proposing a source for "+reason,async()=>{
  const f=fixture(); change(f); const p=await f.preview();
  assert.equal(p.status,"held");assert.ok(p.reasons.includes(reason));
  assert.equal(p.proposedSource,null);assert.equal(p.proposalSha256,null);
  if(reason==="unconfirmed_event" || reason==="missing_scheduled_event") assert.ok(p.changes.some(c=>c.key==="US/cpi"&&c.status==="unconfirmed"&&c.scheduled===null));
  assert.equal(f.saves.length,0);
});

test("stale fixed source or unsupported source stops before calendar access",async()=>{
  const f=fixture();f.fixed.source += " ";
  await assert.rejects(f.preview,/source changed/);
  f.fixed.source="//@version=6"; f.input.source_sha256=hashPineSource(f.fixed.source);
  await assert.rejects(f.preview,/managed/); assert.equal(f.reads.length,0);
});

test("approval cannot be reused with a different name or changed schedule, or across expiry",async()=>{
  const f=fixture();const p=await f.preview();
  f.input.new_script_name+=" altered"; await assert.rejects(()=>f.save(p.proposalSha256),/changed/);
  f.input.new_script_name=p.newScriptName;
  let clocks=[f.now,f.to];await assert.rejects(()=>f.save(p.proposalSha256,()=>clocks.shift()),/expired/);
  f.feed.events[0].date=new Date(f.now-350).toISOString();
  assert.equal((await f.preview()).changes[0].status,"advanced");
  await assert.rejects(()=>f.save(p.proposalSha256),/changed/);assert.equal(f.saves.length,0);
});

test("MCP separates preview and save; missing confirmation never writes",async t=>{
  const f=fixture(Date.now()), server=createServer({tv:f.tv,calendar:f.calendar});
  const [a,b]=InMemoryTransport.createLinkedPair(), client=new Client({name:"calendar-review",version:"1"});
  await Promise.all([server.connect(b),client.connect(a)]); t.after(()=>client.close());
  const preview=await client.callTool({name:"prepare_pine_calendar_update",arguments:f.input});
  assert.ok(!preview.isError,preview.content[0].text);
  const approved_proposal_sha256=JSON.parse(preview.content[0].text).proposalSha256;
  const save=extra=>client.callTool({name:"save_pine_calendar_update",arguments:{...f.input,approved_proposal_sha256,...extra}});
  assert.equal((await save({})).isError,true);assert.equal(f.saves.length,0);
  const result=await save({confirm:true});assert.ok(!result.isError,result.content[0].text);assert.equal(f.saves.length,1);
});

test("explicit rollover previews and binds removal of pre-window history only", async () => {
  const f = fixture(), retained = await f.preview();
  f.input.prune_before_window = true;
  const rolled = await f.preview();
  assert.equal(rolled.status, "proposed");
  assert.deepEqual(rolled.changes.filter(c => c.status === "pruned").map(c => c.key), ["US/history"]);
  assert.ok(!rolled.proposedSource.includes("// US/history"));
  assert.ok(f.fixed.source.includes("// US/history"));
  await assert.rejects(f.save(retained.proposalSha256), /proposal changed/);
  assert.equal(f.saves.length, 0);
});
