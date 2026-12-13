import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuditPair, manageAuditPair, compareAlertSettings, pinAuditSnapshot, reconcileStrategyFill } from "../../build/analysisAlerts.js";

const pair_id = "7656eb4d-3d01-48cb-8388-d3b283c9e65c";
const base = "2026-10-01T00:00:00Z", expires = "2026-10-28T00:00:00Z";
const bar = "2026-10-12T00:00:00Z", fired = "2026-10-13T00:01:00Z";
const target = { chart_index: 0, study_id: "study1", pine_id: "USER;test", version: "1.0" };
const settings = [{ id: "in_1", name: "Initial Capital", value: 100000 }, { id: "in_5", name: "Calculate Strategy on every Tick(s)", value: true }];
const snap = { ...target, symbol: "FX_IDC:AUDUSD", timeframe: "1W", settings };
const order = {
  id: 100, hasError:false, lastFire:null, name: "order", mode: "strategy", symbol: snap.symbol, timeframe: "1W", created: base, expires, active: true, externalOff: true,
  inputs: { in_1: 100000, in_5: true }, pineId: target.pine_id, version: "1.0", message: "fill", sourceSymbol: snap.symbol, condition: { type: "strategy", strategy_mode: "strategy" }
};
const calls = { ...order, id: 101, name: "calls", mode: "alerts", condition: { ...order.condition, strategy_mode: "alerts" } };
const message = "FILL | id=Exit_L | side=sell | price=0.65 | qty=1000 | bar=" + bar + " | fired=" + fired;
const event = { alert_id: 100, fire_id: 77, fire_time: fired, bar_time: bar, message, message_truncated: false };
function fixture() {
  const alerts = new Map([order, calls, { ...order, id: 99, name: "unrelated" }].map(x => [x.id, structuredClone(x)]));
  const changes = [];
  const study = {
    snapshot: structuredClone(snap), fills: [{ id: "Exit_L", comment: "SL", price: 0.65, buy: false, qty: 1000, type: "STOP" }],
    exits: [{ index: 5, label: "SL", price: 0.65, buy: false, qty: 1000, time: Date.parse(bar) }]
  };
  const events = [structuredClone(event)];
  const tv = {
    getAuditAccount: async () => 700,
    getAuditAlerts: async ids => structuredClone(ids.filter(id => alerts.has(id)).map(id => alerts.get(id))),
    getAuditStudy: async () => structuredClone(study),
    getAlertEvents: async (id, cursor) => cursor ? { status: "no_new_events", events: [], next_cursor: cursor } :
      id === 100 ? { status: "events", events: structuredClone(events), next_cursor: { alert_id: id, fire_id: 77 } } :
        { status: "history_gap", reason: "alert_state_unconfirmed", events: [], next_cursor: null },
    listAlerts: async () => Array.from(alerts.values()),
    changeAuditAlerts: async (action, payload) => {
      changes.push([action, structuredClone(payload)]);
      if (action === "create_alert") {
        const a = {
          ...order, id: Math.max(...alerts.keys()) + 1, mode: payload.conditions[0].strategy_mode,
          condition: payload.conditions[0], name: payload.name, expires: payload.expiration, message: payload.message
        };
        alerts.set(a.id, a); return a.id;
      }
      for (const id of payload.alert_ids) {
        if (action === "stop_alerts") alerts.get(id).active = false;
        if (action === "delete_alerts") alerts.delete(id);
      }
    },
  };
  return { tv, alerts, changes, study, events };
}
async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), "mcp-audit-"));
  t.after(() => rm(path, { force: true, recursive: true }));
  return path;
}
const reconcile = { alert_id: 100, fire_id: 77, target };
const register = { action: "register", pair_id, order_id: 100, calls_id: 101, confirm: true };
const check = { action: "check", pair_id, confirm: true };

test("settings compare exact allowed transitions, identity pins, missing fields and unused allowances", () => {
  const diagnostic = pinAuditSnapshot(snap);
  const original = pinAuditSnapshot({ ...snap, version: "13.0", settings: [settings[0], { ...settings[1], value: false }] });
  const allowed = [{ id: "in_5", name: settings[1].name, from: false, to: true }];
  const compare = (args = {}) => compareAlertSettings({ original, diagnostic, allowed, ...args });
  assert.equal(compare().status, "compatible");
  assert.equal(compare({ allowed: [] }).status, "held");
  assert.equal(compare({ original: diagnostic }).status, "held");
  assert.equal(compare({ diagnostic: pinAuditSnapshot({ ...snap, symbol: "OTHER" }) }).status, "held");
  assert.equal(compare({ diagnostic: pinAuditSnapshot({ ...snap, settings: [...settings, { id: "in_8", name: "Added", value: 0 }] }) }).status, "held");
  assert.throws(() => compare({ diagnostic: { ...diagnostic, sha256: original.sha256 } }), /digest/);
  assert.throws(() => pinAuditSnapshot({ ...snap, settings: [settings[0]] }), /Property/);
});

test("order ID from filled orders, exit comment, direction, size, bar and firing second identify one tester exit", async () => {
  const { tv } = fixture();
  const r = await reconcileStrategyFill(tv, reconcile);
  assert.equal(r.status, "matched");
  assert.equal(r.order_id, "Exit_L");
  assert.equal(r.order_type, "STOP");
  assert.equal(r.tester_time_precision, "bar");
  assert.equal(r.report_index, 5);
  assert.notEqual(Date.parse(r.tester_time), Date.parse(r.fire_time));
});
test("reused IDs, partial quantities, alert calls, duplicate fires, time or settings drift cannot match", async () => {
  for (const mutate of [
    f => f.study.exits.push({ ...f.study.exits[0] }), f => f.study.fills.push({ ...f.study.fills[0] }),
    f => f.study.fills.push({...f.study.fills[0],id:"DifferentExitSameComment"}),
    f => f.study.exits[0].qty = 500, f => f.study.fills[0].id = "Other", f => f.study.fills[0].buy = true,
    f => f.alerts.get(100).mode = "alerts", f => f.events.push({ ...f.events[0], fire_id: 78 }),
    f => f.events[0].message += " | comment=TP",
    f => f.events.push({ ...f.events[0], fire_id: 78, message_truncated: true }),
    f => f.events[0].fire_time = bar, f => f.events[0].bar_time = fired, f => f.events[0].message_truncated = true,
    f => f.alerts.get(100).inputs.in_1 = 1, f => f.study.exits[0].time = Date.parse(base),
    f => f.tv.getAlertEvents = async () => ({ status: "history_gap", events: [] }),
  ]) {
    const f = fixture(); mutate(f);
    assert.equal((await reconcileStrategyFill(f.tv, reconcile)).status, "held");
  }
});
test("original tester can match diagnostic alert only through verified pinned settings comparison", async () => {
  const { tv, study } = fixture();
  const diagnostic = pinAuditSnapshot(study.snapshot);
  study.snapshot.version = "13.0"; study.snapshot.settings[1].value = false;
  const original = pinAuditSnapshot(study.snapshot);
  assert.equal((await reconcileStrategyFill(tv, { ...reconcile, target: { ...target, version: "13.0" } })).status, "held");
  assert.equal((await reconcileStrategyFill(tv, {
    ...reconcile, target: { ...target, version: "13.0" }, comparison: {
      original, diagnostic,
      allowed: [{ id: "in_5", name: settings[1].name, from: false, to: true }]
    }
  })).status, "matched");
});
test("explicit registration and deadline clean only the two pinned IDs, archive logs, and resume idempotently", async t => {
  const dir = await directory(t), { tv, alerts, changes } = fixture();
  assert.equal((await manageAuditPair(tv, dir, { ...register, confirm: false })).status, "preview");
  assert.deepEqual(await readdir(dir), []);
  assert.equal((await manageAuditPair(tv, dir, register)).status, "registered");
  assert.equal((await manageAuditPair(tv, dir, check, Date.parse(expires) - 1)).status, "monitoring");
  assert.equal((await manageAuditPair(tv, dir, check, Date.parse(expires))).reason, "server_expiry_unconfirmed");
  alerts.get(100).active = alerts.get(101).active = false;
  assert.equal((await manageAuditPair(tv, dir, { ...check, confirm: false }, Date.parse(expires))).status, "cleanup_preview");
  assert.deepEqual(changes, []);
  assert.equal((await manageAuditPair(tv, dir, check, Date.parse(expires))).status, "closed");
  assert.deepEqual(changes.map(x => x[0]), ["delete_alerts"]);
  assert.deepEqual([...alerts.keys()], [99]);
  assert.equal(JSON.parse(await readFile(join(dir, pair_id + ".json.events"))).logs[0].events[0].fire_id, 77);
  assert.equal((await manageAuditPair(tv, dir, check, Date.parse(expires))).status, "closed");
  assert.equal(changes.length, 1);
});
test("before deadline a verified protective exit is required; edited identity blocks mutations", async t => {
  const dir = await directory(t), f = fixture(), now = Date.parse(fired);
  await manageAuditPair(f.tv, dir, register);
  assert.equal((await manageAuditPair(f.tv, dir, { ...check, fill: { ...reconcile, alert_id: 99 } }, now)).status, "held");
  f.study.fills[0].type = "MARKET";
  assert.equal((await manageAuditPair(f.tv, dir, { ...check, fill: reconcile }, now)).status, "held");
  f.alerts.get(101).externalOff = false;
  await assert.rejects(manageAuditPair(f.tv, dir, check, Date.parse(expires)), /identity changed/);
  assert.deepEqual(f.changes, []);
  f.alerts.get(101).externalOff = true; f.study.fills[0].type = "LIMIT";
  assert.equal((await manageAuditPair(f.tv, dir, { ...check, fill: reconcile }, now)).reason, "matched_exit");
});
test("resuming cleanup requires a recognized reason and the matched exit's fire ID", async t => {
  const dir = await directory(t), f = fixture(), now = Date.parse(fired);
  await manageAuditPair(f.tv, dir, register);
  const change = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async () => {};
  assert.equal((await manageAuditPair(f.tv, dir, { ...check, fill: reconcile }, now)).reason, "stop_not_verified");
  f.tv.changeAuditAlerts = change;
  const path = join(dir, pair_id + ".json.closing");
  const marker = JSON.parse(await readFile(path, "utf8"));
  for (const fields of [{ reason: "other" }, { reason: "matched_exit", fire_id: null }]) {
    await writeFile(path, JSON.stringify({ ...marker, ...fields }));
    assert.equal((await manageAuditPair(f.tv, dir, check, now)).reason, "cleanup_record_mismatch");
    assert.deepEqual(f.changes, []);
  }
});

test("stop readback failure and missing history preserve alerts", async t => {
  const dir = await directory(t), f = fixture();
  await manageAuditPair(f.tv, dir, register);
  const mutate = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async () => { };
  assert.equal((await manageAuditPair(f.tv, dir, { ...check, fill: reconcile }, Date.parse(fired))).reason, "stop_not_verified");
  f.tv.changeAuditAlerts = mutate;
  f.tv.getAlertEvents = async () => ({ status: "history_gap", reason: "cursor_missing", events: [] });
  assert.equal((await manageAuditPair(f.tv, dir, check, Date.parse(expires))).reason, "incomplete_history_before_delete");
  assert.ok(f.alerts.has(100) && f.alerts.has(101));
});
const create = { pair_id, template_alert_id: 100, expires, confirm: true };
test("creation pins server-issued IDs, disables every external channel and reuses receipts on restart", async t => {
  const f = fixture(), dir = await directory(t), now = Date.parse(base);
  const result = await createAuditPair(f.tv, dir, create, now);
  assert.equal(result.status, "registered");
  assert.deepEqual([result.order.id, result.calls.id], [102, 103]);
  for (const [, p] of f.changes) {
    assert.deepEqual([p.mobile_push, p.email, p.sms_over_email, p.popup, p.web_hook, p.sound_file], [false, false, false, false, null, ""]);
  }
  assert.equal((await createAuditPair(f.tv, dir, create, now)).status, "monitoring");
  assert.equal(f.changes.length, 2);
});
test("lost create response cannot adopt a same-name replacement or send another create", async t => {
  const f = fixture(), dir = await directory(t), now = Date.parse(base);
  const send = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async (...args) => { await send(...args); throw new Error("connection lost"); };
  await assert.rejects(createAuditPair(f.tv, dir, create, now), /connection lost/);
  assert.deepEqual((await createAuditPair(f.tv, dir, create, now)).unresolved, ["MCP audit " + pair_id + " strategy"]);
  assert.equal(f.changes.length, 1);
});

test("cleanup refuses a different signed-in account even if the new account returns an empty list", async t => {
  const dir = await directory(t);
  const f = fixture();
  await manageAuditPair(f.tv, dir, register);
  f.tv.getAuditAccount = async () => 701;
  f.tv.getAuditAlerts = async () => [];
  await assert.rejects(manageAuditPair(f.tv, dir, check, Date.parse(expires)), /account changed/);
  assert.deepEqual(f.changes, []);
});

test("partial server deletion resumes with the surviving owned ID and archived events", async t => {
  const dir = await directory(t);
  const f = fixture();
  await manageAuditPair(f.tv, dir, register);
  f.alerts.get(100).active = f.alerts.get(101).active = false;
  const send = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async (action, payload) => {
    if (action === "delete_alerts") {
      f.alerts.delete(payload.alert_ids[0]);
      throw new Error("response lost");
    }
    return send(action, payload);
  };
  await assert.rejects(manageAuditPair(f.tv, dir, check, Date.parse(expires)), /response lost/);
  f.tv.changeAuditAlerts = send;
  assert.equal((await manageAuditPair(f.tv, dir, check, Date.parse(expires))).status, "closed");
  assert.deepEqual(f.changes.at(-1), ["delete_alerts", {alert_ids:[101]}]);
  assert.deepEqual([...f.alerts.keys()], [99]);
});

test("inserting a diagnostic input renumbers Properties without approving unrelated value changes", () => {
  const original = pinAuditSnapshot({...snap,version:"13.0",settings:[settings[0],{...settings[1],value:false}]});
  const diagnostic = pinAuditSnapshot({...snap,settings:[
    {id:"in_1",name:"Show closed trade audit",value:true},
    {...settings[0],id:"in_2"}, {...settings[1],id:"in_6"},
  ]});
  const allowed = [
    {id:"in_1",name:"Show closed trade audit",from:null,to:true},
    {id:"in_6",name:settings[1].name,from:false,to:true},
  ];
  const r = compareAlertSettings({original,diagnostic,allowed});
  assert.equal(r.status,"compatible");
  assert.equal(r.remapped.length,2);
  assert.equal(compareAlertSettings({original,diagnostic,allowed:allowed.slice(1)}).status,"held");
  const changed = pinAuditSnapshot({...diagnostic.snapshot,settings:diagnostic.snapshot.settings.map(x=>x.id==="in_2"?{...x,value:9999}:x)});
  assert.equal(compareAlertSettings({original,diagnostic:changed,allowed}).status,"held");
});

test("browser adapter posts only the two owned IDs and refuses to mutate after an account switch", async () => {
  const { TradingView } = await import("../../build/tradingview.js");
  const { runInNewContext } = await import("node:vm");
  const requests = [];
  const user = {id:700,username:"test"};
  const tv = new TradingView({evaluate:expression=>runInNewContext(expression,{
    URL, AbortSignal, user, BUILD_TIME:"fixture", fetch:async (endpoint, options)=>{
      requests.push([new URL(endpoint).pathname,JSON.parse(options.body).payload,options.credentials]);
      return new Response(JSON.stringify({s:"ok",id:99999,r:{alert_id:120}}));
    },
  })});
  assert.equal(await tv.changeAuditAlerts("create_alert",{name:"test"},700),120);
  assert.equal(await tv.changeAuditAlerts("stop_alerts",{alert_ids:[100,101]},700),null);
  assert.equal(await tv.changeAuditAlerts("delete_alerts",{alert_ids:[100,101]},700),null);
  user.id=701;
  await assert.rejects(tv.changeAuditAlerts("delete_alerts",{alert_ids:[100,101]},700),/session changed/);
  assert.deepEqual(requests,[
    ["/create_alert",{name:"test"},"include"],["/stop_alerts",{alert_ids:[100,101]},"include"],
    ["/delete_alerts",{alert_ids:[100,101]},"include"],
  ]);
});

test("an event becoming visible after archive readback prevents deletion", async t => {
  const dir = await directory(t), f = fixture();
  await manageAuditPair(f.tv, dir, register);
  const read = f.tv.getAuditAlerts;
  f.tv.getAuditAlerts = async ids => {
    if ((await readdir(dir)).includes(pair_id + ".json.events")) {
      f.events.push({ ...event, fire_id: 78 });
    }
    return read(ids);
  };
  const result = await manageAuditPair(f.tv, dir, {...check, fill:reconcile}, Date.parse(fired));
  assert.equal(result.reason, "archived_history_changed");
  assert.deepEqual(f.changes.map(([action]) => action), ["stop_alerts"]);
});

test("create preview, deadline limits, template availability and name collisions gate every create", async t => {
  const f=fixture(), dir=await directory(t), now=Date.parse(base);
  assert.equal((await createAuditPair(f.tv,dir,{...create,confirm:false},now)).status,"preview");
  assert.deepEqual(await readdir(dir),[]);
  for (const offset of [0, 30*86400000+1000]) {
    await assert.rejects(createAuditPair(f.tv,dir,{...create,expires:new Date(now+offset).toISOString()},now),/30 days/);
  }
  f.alerts.get(100).active=false;
  assert.equal((await createAuditPair(f.tv,dir,create,now)).reason,"active_strategy_template_required");
  f.alerts.get(100).active=true;
  f.alerts.get(99).name="MCP audit "+pair_id+" strategy";
  const collision = await createAuditPair(f.tv,dir,create,now);
  assert.equal(collision.reason,"alert_name_collision");
  assert.equal(collision.mode,"strategy");
  assert.equal(collision.next_action,"manual_review");
  assert.equal(collision.previous_alert_id,undefined);
  assert.deepEqual(f.changes,[]);
});

test("an unavailable name check before the first claim leaves the same plan retryable", async t => {
  const f = fixture(), dir = await directory(t), now = Date.parse(base);
  const list = f.tv.listAlerts;
  f.tv.listAlerts = async () => { throw new Error("list unavailable"); };
  await assert.rejects(createAuditPair(f.tv, dir, create, now), /list unavailable/);
  assert.deepEqual(f.changes, []);
  f.tv.listAlerts = list;
  assert.equal((await createAuditPair(f.tv, dir, create, now)).status, "registered");
  assert.deepEqual(f.changes.map(([action]) => action), ["create_alert", "create_alert"]);
});

const otherPairId = "7656eb4d-3d01-48cb-8388-d3b283c9e65d";

test("partial creation cannot stop alerts registered under another UUID", async t => {
  for (const action of ["resume", "cancel_creation", "resume_cancelled"]) {
    const f = fixture(), dir = await directory(t), now = Date.parse(base);
    const pair = await createAuditPair(f.tv, dir, create, now);
    // Model a crash after both issued IDs were saved but before registration.
    await unlink(join(dir, pair_id + ".json"));
    await manageAuditPair(f.tv, dir, { ...register, pair_id: otherPairId, order_id: pair.order.id, calls_id: pair.calls.id });
    if (action === "resume_cancelled") {
      const intent = JSON.parse(await readFile(join(dir, pair_id + ".create"), "utf8"));
      await writeFile(join(dir, pair_id + ".cancelled"), JSON.stringify({ hash: intent.hash }), {mode:0o600});
    }
    f.changes.length = 0;
    const result = action === "cancel_creation"
      ? await manageAuditPair(f.tv, dir, {action, pair_id, confirm:true})
      : await createAuditPair(f.tv, dir, create, now);
    assert.deepEqual(f.changes, [], action);
    assert.equal(result.status, action === "resume" ? "held" : "creation_cancelled");
    if (action !== "resume") assert.deepEqual(result.protected_ids, [pair.order.id, pair.calls.id]);
    assert.ok(f.alerts.get(pair.order.id).active && f.alerts.get(pair.calls.id).active);
  }
});

test("an unreadable registration blocks even the first create without consuming the UUID", async t => {
  const f = fixture(), dir = await directory(t), path = join(dir, otherPairId + ".json");
  await writeFile(path, "{", {mode:0o600});
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(createAuditPair(f.tv, dir, create, Date.parse(base)), /invalid alert pair record/);
    assert.deepEqual(f.changes, []);
    assert.deepEqual(await readdir(dir), [otherPairId + ".json"]);
  }
  await unlink(path);
  assert.equal((await createAuditPair(f.tv, dir, create, Date.parse(base))).status, "registered");
});

test("pre-send failures and delayed issued-ID readback resume without stops or duplicate creates", async t => {
  for (const failure of ["second_name_lookup", "name_collision", "first_readback_empty", "second_readback_error"]) {
    const f = fixture(), dir = await directory(t), now = Date.parse(base);
    const read = f.tv.getAuditAlerts, list = f.tv.listAlerts;
    f.tv.listAlerts = async () => {
      if (f.alerts.has(102)) {
        if (failure === "second_name_lookup") throw Error("list unavailable");
        if (failure === "name_collision") return [{name:"MCP audit " + pair_id + " alerts"}];
      }
      return list();
    };
    f.tv.getAuditAlerts = async (...args) => {
      if (failure === "first_readback_empty" && args[0][0] === 102) return [];
      if (failure === "second_readback_error" && args[0][0] === 103) throw Error("read unavailable");
      return read(...args);
    };
    if (failure.endsWith("lookup") || failure.endsWith("error")) {
      await assert.rejects(createAuditPair(f.tv, dir, create, now), /unavailable/);
    } else {
      assert.equal((await createAuditPair(f.tv, dir, create, now)).status, "held");
    }
    assert.ok(!(await readdir(dir)).includes(pair_id + ".cancelled"), failure);
    assert.ok(f.alerts.get(102).active, failure);
    f.tv.getAuditAlerts = read;
    f.tv.listAlerts = list;
    assert.equal((await createAuditPair(f.tv, dir, create, now)).status, "registered", failure);
    assert.deepEqual(f.changes.map(([action]) => action), ["create_alert", "create_alert"], failure);
  }
});

test("delayed readback of an issued ID advises the same plan and never resends that request", async t => {
  for (const [id, mode] of [[102, "strategy"], [103, "alerts"]]) {
    const f = fixture(), dir = await directory(t), now = Date.parse(base);
    const read = f.tv.getAuditAlerts;
    f.tv.getAuditAlerts = async (ids, ...args) => ids[0] === id ? [] : read(ids, ...args);
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await createAuditPair(f.tv, dir, create, now);
      assert.equal(result.status, "held");
      assert.equal(result.reason, "created_alert_readback_pending");
      assert.equal(result.next_action, "retry_same_plan");
      assert.equal(result.pair_id, pair_id);
      assert.equal(result.mode, mode);
      assert.equal(result.alert_id, id);
      if (id === 103) {
        assert.equal(result.previous_alert_id, 102);
        assert.equal(result.previous_active_at_readback, true);
      }
      assert.equal(f.changes.length, id === 102 ? 1 : 2);
      assert.ok(f.alerts.get(id).active);
      assert.ok(!(await readdir(dir)).includes(pair_id + ".cancelled"));
    }
    f.tv.getAuditAlerts = read;
    assert.equal((await createAuditPair(f.tv, dir, create, now)).status, "registered");
    assert.deepEqual(f.changes.map(([action, payload]) => [action, payload.conditions[0].strategy_mode]),
      [["create_alert", "strategy"], ["create_alert", "alerts"]]);
  }
});

test("second request reports the first active ID and next action on holds and exceptions", async t => {
  for (const fault of ["list", "collision", "read", "mismatch"]) {
    const f=fixture(), dir=await directory(t), list=f.tv.listAlerts, read=f.tv.getAuditAlerts;
    f.tv.listAlerts=async()=>{
      if(f.alerts.has(102) && fault==="list") throw Error("list unavailable");
      if(f.alerts.has(102) && fault==="collision") return [{name:"MCP audit "+pair_id+" alerts"}];
      return list();
    };
    f.tv.getAuditAlerts=async(ids,...rest)=>{
      if(ids[0]===103 && fault==="read") throw Error("read unavailable");
      if(ids[0]===103 && fault==="mismatch") return [{...f.alerts.get(103),message:"different"}];
      return read(ids,...rest);
    };
    const result=createAuditPair(f.tv,dir,create,Date.parse(base));
    if(fault==="list" || fault==="read") {
      await assert.rejects(result, e=>{
        assert.match(e.message,/mode=alerts.*102.*active.*unavailable.*cancel_creation/);
        return true;
      });
    } else {
      const held=await result;
      assert.equal(held.reason,fault==="collision"?"alert_name_collision":"created_alert_readback_mismatch");
      assert.equal(held.mode,"alerts");
      assert.equal(held.previous_alert_id,102);
      assert.equal(held.previous_active_at_readback,true);
      assert.equal(held.next_action,"cancel_creation");
    }
    assert.ok(f.alerts.get(102).active);
    assert.equal(f.changes.length,fault==="list" || fault==="collision"?1:2);
  }
});

test("only a confirmed CDP connection failure before dispatch permits retry", async t => {
  const {TradingView}=await import("../../build/tradingview.js");
  const {CdpClient, TradingViewNotAvailableError}=await import("../../build/cdp.js");
  for (const before of [true,false]) {
    const f=fixture(), dir=await directory(t), send=f.tv.changeAuditAlerts;
    const cdp=new CdpClient(), offline=new TradingViewNotAvailableError("offline");
    let sent=0;
    cdp.ensureConnected=async()=>{
      if(before) throw offline;
      const pending=new Map();
      return {pending, ws:{send(){ sent++; [...pending.values()][0].reject(new Error(offline.message)); }}};
    };
    const adapter=new TradingView(cdp);
    f.tv.changeAuditAlerts=(action,payload,account)=>payload.conditions?.[0].strategy_mode==="alerts"
      ? adapter.changeAuditAlerts(action,payload,account) : send(action,payload,account);
    await assert.rejects(createAuditPair(f.tv,dir,create,Date.parse(base)), /offline/);
    assert.equal(sent,before?0:1);
    assert.equal(f.alerts.get(102).active,before);
    assert.equal((await readdir(dir)).includes(pair_id+".alerts"),!before);
    f.tv.changeAuditAlerts=send;
    assert.equal((await createAuditPair(f.tv,dir,create,Date.parse(base))).status,before?"registered":"held");
  }
});

test("a removed unsent claim permits retry when directory sync fails", {skip:process.platform==="win32"}, async t=>{
  const {default:fs}=await import("node:fs/promises");
  const {syncBuiltinESMExports}=await import("node:module");
  const {AlertChangeNotSentError}=await import("../../build/tradingview.js");
  const f=fixture(), dir=await directory(t), send=f.tv.changeAuditAlerts, open=fs.open;
  let releasing=false;
  f.tv.changeAuditAlerts=async(action,payload,account)=>{
    if(payload.conditions?.[0].strategy_mode==="alerts") {
      releasing=true;
      throw new AlertChangeNotSentError("session changed");
    }
    return send(action,payload,account);
  };
  const mock=t.mock.method(fs,"open",async(path,...args)=>{
    if(releasing && path===dir) throw Error("sync failed");
    return open(path,...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(createAuditPair(f.tv,dir,create,Date.parse(base)),e=>{
      assert.match(e.message,/102.*session changed.*sync failed.*retry/);
      assert.doesNotMatch(e.message,/do not resend/i);
      return true;
    });
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(!(await readdir(dir)).includes(pair_id+".alerts"));
  f.tv.changeAuditAlerts=send;
  assert.equal((await createAuditPair(f.tv,dir,create,Date.parse(base))).status,"registered");
  assert.deepEqual(f.changes.map(([action])=>action),["create_alert","create_alert"]);
});

test("the browser's pre-send refusal releases only the unsent claim", async t => {
  const { TradingView, AlertChangeNotSentError } = await import("../../build/tradingview.js");
  const { runInNewContext } = await import("node:vm");
  const f = fixture(), dir = await directory(t), now = Date.parse(base), send = f.tv.changeAuditAlerts;
  let requests = 0;
  const switched = new TradingView({evaluate: expr => runInNewContext(expr, {
    URL, BUILD_TIME:"test", user:{username:"other", id:701}, fetch: () => { requests++; }
  })});
  f.tv.changeAuditAlerts = (action, payload, account) => payload.conditions?.[0].strategy_mode === "alerts"
    ? switched.changeAuditAlerts(action, payload, account) : send(action, payload, account);
  await assert.rejects(createAuditPair(f.tv, dir, create, now), error => {
    assert.ok(error instanceof AlertChangeNotSentError);
    assert.match(error.message, /mode=alerts.*102.*active.*retry.*cancel_creation/);
    return true;
  });
  assert.equal(requests, 0);
  assert.deepEqual(f.changes.map(([action]) => action), ["create_alert"]);
  const files = await readdir(dir);
  assert.ok(files.includes(pair_id + ".strategy.issued"));
  assert.ok(!files.includes(pair_id + ".alerts") && !files.includes(pair_id + ".cancelled"));
  f.tv.changeAuditAlerts = send;
  assert.equal((await createAuditPair(f.tv, dir, create, now)).status, "registered");
  assert.deepEqual(f.changes.map(([action]) => action), ["create_alert", "create_alert"]);
});

test("claim release failure after a proven pre-send failure preserves both causes and blocks replay", async t => {
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const { AlertChangeNotSentError } = await import("../../build/tradingview.js");
  const f = fixture(), dir = await directory(t), now = Date.parse(base);
  const send = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async (action, payload, account) => {
    if (payload.conditions?.[0].strategy_mode === "alerts") throw new AlertChangeNotSentError("session changed");
    return send(action, payload, account);
  };
  const originalUnlink = fs.unlink;
  const mock = t.mock.method(fs, "unlink", async path => {
    if (path === join(dir, pair_id + ".alerts")) throw Error("release unavailable");
    return originalUnlink(path);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(createAuditPair(f.tv, dir, create, now), /mode=alerts.*102.*session changed.*release unavailable.*cancel_creation/);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(f.alerts.get(102).active);
  f.tv.changeAuditAlerts = send;
  assert.equal((await createAuditPair(f.tv, dir, create, now)).reason, "creation_uncertain_do_not_resend");
  assert.equal((await manageAuditPair(f.tv, dir, cancelCreation)).reason, "partial_creation_needs_review");
  assert.deepEqual(f.changes.map(([action]) => action), ["create_alert","stop_alerts"]);
});

test("a malformed response cannot expose the body in the creation error", async () => {
  const { TradingView } = await import("../../build/tradingview.js");
  const { runInNewContext } = await import("node:vm");
  const adapter = new TradingView({evaluate: expr => runInNewContext(expr, {
    URL, AbortSignal, BUILD_TIME:"test", user:{username:"test",id:700},
    fetch:async () => new Response("PRIVATE RESPONSE", {status:502})
  })});
  await assert.rejects(adapter.changeAuditAlerts("create_alert", {}, 700), error => {
    assert.doesNotMatch(error.message, /PRIVATE/);
    assert.match(error.message, /unconfirmed.*502/);
    return true;
  });
});

test("a failed second create stops the issued first ID; uncertainty never adopts a replacement", async t=>{
  const f=fixture(), dir=await directory(t), send=f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts=async(action,payload,account)=>{
    if(action==="create_alert" && payload.conditions[0].strategy_mode==="alerts") throw Error("second create unavailable");
    return send(action,payload,account);
  };
  await assert.rejects(createAuditPair(f.tv,dir,create,Date.parse(base)),/second create unavailable/);
  assert.equal(f.alerts.get(102).active,false);
  assert.equal(f.alerts.get(99).active,true);
  f.alerts.delete(100);
  const recovery=await manageAuditPair(f.tv,dir,{action:"cancel_creation",pair_id,confirm:true});
  assert.equal(recovery.reason,"partial_creation_needs_review");
  assert.deepEqual(recovery.unresolved,["MCP audit "+pair_id+" alerts"]);
  assert.equal(f.changes.length,2);
});

test("an unknown second result directs retries to cancellation before rechecking the stopped first ID", async t => {
  const f = fixture(), dir = await directory(t), now = Date.parse(base);
  const send = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async (action, payload, account) => {
    if (payload.conditions?.[0].strategy_mode === "alerts") throw Error("response lost");
    return send(action, payload, account);
  };
  await assert.rejects(createAuditPair(f.tv, dir, create, now), /response lost/);
  assert.equal(f.alerts.get(102).active, false);
  for (const confirm of [false, true]) {
    const result = await createAuditPair(f.tv, dir, {...create, confirm}, now);
    assert.equal(result.reason, "creation_uncertain_do_not_resend");
    assert.equal(result.next_action, "cancel_creation");
    assert.deepEqual(result.unresolved, ["MCP audit " + pair_id + " alerts"]);
  }
  assert.deepEqual(f.changes.map(([action]) => action), ["create_alert", "stop_alerts"]);
});

test("unverified refusal codes never release a claim, even without a result ID", async t => {
  const { TradingView } = await import("../../build/tradingview.js");
  const { runInNewContext } = await import("node:vm");
  const denial = {s:"error", err:{code:"alerts_limit_exceeded", message:"PRIVATE"}};
  for (const [status, response] of [
    [200, denial], [429, denial], [500, denial],
    [400, {s:"err", err:{code:"invalid_condition"}}],
    [200, {s:"error", err:{code:"invalid_expiration"}}],
    [200, {...denial, r:{alert_id:123}}], [200, {s:"error"}],
    [200, {s:"error", err:{code:"internal_error"}}],
    [200, {s:"ok", err:denial.err, r:{alert_id:123}}]
  ]) {
    const f = fixture(), dir = await directory(t), now = Date.parse(base), send = f.tv.changeAuditAlerts;
    let sends = 0;
    const adapter = new TradingView({evaluate: expr => runInNewContext(expr, {
      URL, AbortSignal, BUILD_TIME:"test", user:{username:"test",id:700},
      fetch:async () => { sends++; return new Response(JSON.stringify(response), {status}); }
    })});
    f.tv.changeAuditAlerts = (action, payload, account) => payload.conditions?.[0].strategy_mode === "alerts"
      ? adapter.changeAuditAlerts(action, payload, account) : send(action, payload, account);
    await assert.rejects(createAuditPair(f.tv, dir, create, now), error => {
      assert.doesNotMatch(error.message, /PRIVATE/);
      assert.match(error.message, /mode=alerts.*102.*"stopped_ids":\[102\].*cancel_creation/);
      return true;
    });
    assert.equal(f.alerts.get(102).active, false);
    assert.ok((await readdir(dir)).includes(pair_id + ".alerts"));
    const resumed = await createAuditPair(f.tv, dir, create, now);
    assert.equal(resumed.reason, "creation_uncertain_do_not_resend");
    assert.equal(resumed.next_action, "cancel_creation");
    assert.equal(sends, 1);
    assert.deepEqual(f.changes.map(([action]) => action), ["create_alert", "stop_alerts"]);
  }
});

async function issuedPairWithoutRegistration(t) {
  const f = fixture(), dir = await directory(t);
  await createAuditPair(f.tv, dir, create, Date.parse(base));
  await unlink(join(dir, pair_id + ".json"));
  f.changes.length = 0;
  return {...f, dir};
}

const cancelCreation = {action:"cancel_creation", pair_id, confirm:true};

test("cancellation verifies the original account, pair UUID and plan digest before any stop", async t => {
  const { canonicalDefinitionHash } = await import("../../build/canonicalDefinition.js");
  for (const fault of ["account", "pair", "digest"]) {
    const f = await issuedPairWithoutRegistration(t);
    const path = join(f.dir, pair_id + ".create");
    const intent = JSON.parse(await readFile(path, "utf8"));
    if (fault === "account") f.tv.getAuditAccount = async () => 701;
    if (fault === "pair") {
      intent.plan.pairId = otherPairId;
      intent.hash = canonicalDefinitionHash(intent.plan);
    }
    if (fault === "digest") intent.plan.expires = base;
    await writeFile(path, JSON.stringify(intent));
    assert.equal((await manageAuditPair(f.tv, f.dir, cancelCreation)).reason, "creation_ownership_unconfirmed", fault);
    assert.deepEqual(f.changes, []);
    assert.ok(!(await readdir(f.dir)).includes(pair_id + ".cancelled"));
  }
});

test("a missing claim or a mismatched claim or receipt hash prevents stopping that ID", async t => {
  for (const suffix of ["missing", ".strategy", ".strategy.issued"]) {
    const f = await issuedPairWithoutRegistration(t);
    if (suffix === "missing") await unlink(join(f.dir, pair_id + ".strategy"));
    else {
      const path = join(f.dir, pair_id + suffix);
      const record = JSON.parse(await readFile(path, "utf8"));
      await writeFile(path, JSON.stringify({...record, hash:"0".repeat(64)}));
    }
    const result = await manageAuditPair(f.tv, f.dir, cancelCreation);
    assert.equal(result.reason, "partial_creation_needs_review", suffix);
    assert.deepEqual(result.unresolved, ["MCP audit " + pair_id + " strategy"]);
    assert.deepEqual(f.changes, [["stop_alerts", {alert_ids:[103]}]]);
  }
});

test("missing or legacy creation plans require manual review without stop or resend", async t => {
  for (const missing of [true, false]) {
    const f = await issuedPairWithoutRegistration(t);
    const path = join(f.dir, pair_id + ".create");
    if (missing) await unlink(path);
    else {
      const {hash} = JSON.parse(await readFile(path, "utf8"));
      await writeFile(path, JSON.stringify({hash}));
    }
    for (const result of [await createAuditPair(f.tv, f.dir, create, Date.parse(base)),
      await manageAuditPair(f.tv, f.dir, cancelCreation)]) {
      assert.equal(result.reason, "creation_ownership_unconfirmed");
      assert.equal(result.next_action, "manual_review");
    }
    assert.deepEqual(f.changes, []);
    assert.ok(!(await readdir(f.dir)).includes(pair_id + ".cancelled"));
  }
});

test("read failures are retryable separately from identity mismatches, including after stop", async t => {
  for (const stage of ["identity", "readback"]) {
    const f = await issuedPairWithoutRegistration(t);
    const read = f.tv.getAuditAlerts;
    f.tv.getAuditAlerts = async (ids, eligible) => {
      if (ids.includes(102) && (stage === "identity" ? eligible : !eligible)) throw Error("temporarily unavailable");
      return read(ids, eligible);
    };
    const result = await manageAuditPair(f.tv, f.dir, cancelCreation);
    assert.equal(result.status, "held");
    assert.equal(result.reason, stage === "identity" ? "partial_creation_read_failed" : "partial_stop_unconfirmed");
    assert.deepEqual(result.read_failed_ids, stage === "identity" ? [102] : [102, 103]);
    assert.deepEqual(result.unresolved, []);
    assert.equal(result.next_action, "cancel_creation");
    assert.equal(f.alerts.get(102).active, stage === "identity");
    assert.equal(f.alerts.get(103).active, false);
    f.tv.getAuditAlerts = read;
    assert.equal((await manageAuditPair(f.tv, f.dir, cancelCreation)).status, "creation_cancelled");
    assert.deepEqual(f.changes.flatMap(([,payload]) => payload.alert_ids).sort(), [102,103]);
  }
});

test("unconfirmed stop lists requested IDs separately from read failures", async t=>{
  const f=await issuedPairWithoutRegistration(t);
  f.tv.changeAuditAlerts=async()=>null;
  const result=await manageAuditPair(f.tv,f.dir,cancelCreation);
  assert.equal(result.reason,"partial_stop_unconfirmed");
  assert.deepEqual(result.ids,[102,103]);
  assert.deepEqual(result.read_failed_ids,[]);
  assert.equal(result.stopped_ids,undefined);
  assert.equal(result.next_action,"cancel_creation");
});

test("a newly returned ID already registered to another pair is protected before the next create", async t => {
  const f = fixture(), dir = await directory(t);
  await manageAuditPair(f.tv, dir, {...register, pair_id:otherPairId});
  let sends = 0;
  f.tv.changeAuditAlerts = async () => { sends++; return 101; };
  const result = await createAuditPair(f.tv, dir, create, Date.parse(base));
  assert.equal(result.reason, "alert_already_registered");
  assert.equal(result.next_action, "cancel_creation");
  assert.deepEqual((await manageAuditPair(f.tv, dir, cancelCreation)).protected_ids, [101]);
  assert.equal(sends, 1);
});

test("cancel checks each issued ID independently and protects either registered sibling", async t => {
  for (const protectedId of [102, 103]) {
    const f = await issuedPairWithoutRegistration(t);
    const other = {...register, pair_id:otherPairId};
    if (protectedId === 102) other.order_id = protectedId;
    else other.calls_id = protectedId;
    assert.equal((await manageAuditPair(f.tv, f.dir, other)).status, "registered");
    const remaining = protectedId === 102 ? 103 : 102;
    const preview = await manageAuditPair(f.tv, f.dir, {...cancelCreation, confirm:false});
    assert.deepEqual(preview.ids, [remaining]);
    assert.deepEqual(preview.protected_ids, [protectedId]);
    assert.deepEqual(f.changes, []);
    const result = await manageAuditPair(f.tv, f.dir, cancelCreation);
    assert.equal(result.status, "creation_cancelled");
    assert.deepEqual(result.protected_ids, [protectedId]);
    assert.deepEqual(f.changes, [["stop_alerts", {alert_ids:[remaining]}]]);
    assert.ok(f.alerts.get(protectedId).active);
    await manageAuditPair(f.tv, f.dir, cancelCreation);
    assert.equal(f.changes.length, 1);
  }
});

for (const mismatch of ["missing", "wrong_id", "template", "wrong_name", "wrong_mode"]) {
  test("partial stop rejects identity mismatch: " + mismatch, async t => {
    const f = await issuedPairWithoutRegistration(t);
    const read = f.tv.getAuditAlerts;
    const row = f.alerts.get(102);
    if (mismatch === "template") {
      const path = join(f.dir, pair_id + ".strategy.issued");
      const issued = JSON.parse(await readFile(path, "utf8"));
      await writeFile(path, JSON.stringify({...issued, id:100}));
      f.alerts.set(100, {...row, id:100});
    }
    f.tv.getAuditAlerts = async (ids, ...rest) => {
      if (ids.length === 1 && ids[0] === 102) {
        if (mismatch === "missing") return [];
        if (mismatch === "wrong_id") return [{...row, id:99}];
        if (mismatch === "wrong_name") return [{...row, name:"edited"}];
        if (mismatch === "wrong_mode") return [{...row, mode:"alerts"}];
      }
      return read(ids, ...rest);
    };
    const result = await manageAuditPair(f.tv, f.dir, cancelCreation);
    assert.equal(result.reason, "partial_creation_needs_review");
    assert.deepEqual(result.unresolved, ["MCP audit " + pair_id + " strategy"]);
    assert.deepEqual(f.changes, [["stop_alerts", {alert_ids:[103]}]]);
    assert.ok(f.alerts.get(100).active && f.alerts.get(102).active);
  });
}

test("create errors retain the original failure when stopping the first alert also fails", async t => {
  const f = fixture(), dir = await directory(t), send = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async (action, payload, account) => {
    if (action === "stop_alerts") throw Error("stop failed");
    if (payload.conditions?.[0].strategy_mode === "alerts") throw Error("create failed");
    return send(action, payload, account);
  };
  await assert.rejects(createAuditPair(f.tv, dir, create, Date.parse(base)), /create failed.*stop failed/);
});

test("failure to persist an acknowledged ID exposes its number and prevents resend", async t => {
  const f = fixture(), dir = await directory(t), send = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async (...args) => {
    const result = await send(...args);
    await writeFile(join(dir, pair_id + ".strategy.issued"), "{}", {mode:0o600});
    return result;
  };
  await assert.rejects(createAuditPair(f.tv, dir, create, Date.parse(base)), /102.*already exists/);
  assert.equal((await createAuditPair(f.tv, dir, create, Date.parse(base))).status, "held");
  assert.equal(f.changes.length, 1);
});

test("restore from a pinned intent with the template removed; registered pair status survives its expiry", async t=>{
  const f=fixture(), dir=await directory(t);
  await createAuditPair(f.tv,dir,create,Date.parse(base));
  f.alerts.delete(100);
  assert.equal((await createAuditPair(f.tv,dir,create,Date.parse(expires))).reason,"server_expiry_unconfirmed");
  await unlink(join(dir,pair_id+".json"));
  await unlink(join(dir,pair_id+".alerts.issued"));
  await unlink(join(dir,pair_id+".alerts"));
  f.alerts.delete(103);
  assert.equal((await createAuditPair(f.tv,dir,create,Date.parse(base))).status,"registered");
  assert.equal(f.changes.length,3);
  assert.equal((await createAuditPair(f.tv,dir,{...create,template_alert_id:99},Date.parse(base))).reason,"pair_id_already_bound");
});

test("each incorrect creation readback holds registration",async t=>{
  for(const [field,value] of Object.entries({id:99,name:"different",message:"different",condition:{},expires:base,externalOff:false,timeframe:"1D",symbol:"OTHER",active:false})){
    const f=fixture(),dir=await directory(t),read=f.tv.getAuditAlerts;
    f.tv.getAuditAlerts=async(ids,...rest)=>(await read(ids,...rest)).map(a=>a.id===102?{...a,[field]:value}:a);
    assert.equal((await createAuditPair(f.tv,dir,create,Date.parse(base))).reason,"created_alert_readback_mismatch",field);
    assert.ok(!(await readdir(dir)).includes(pair_id+".json"));
  }
});

test("all pair identity gates are required and the later server expiration is recorded",async t=>{
  const f=fixture(),dir=await directory(t),initial=f.alerts.get(101);
  for(const [field,value] of Object.entries({mode:"strategy",externalOff:false,active:false,hasError:true,symbol:"OTHER",timeframe:"1D",pineId:"OTHER",version:"2.0",sourceSymbol:"OTHER",condition:{}})){
    f.alerts.set(101,{...initial,[field]:value});
    await assert.rejects(manageAuditPair(f.tv,dir,register),/identity/,field);
  }
  f.alerts.set(101,{...initial,expires:"2026-10-29T00:00:00Z"});
  const rec=await manageAuditPair(f.tv,dir,{...register,pair_id:pair_id.toUpperCase()});
  assert.equal(rec.expires,"2026-10-29T00:00:00.000Z");
  assert.equal(rec.pair_id,pair_id);
  assert.equal((await manageAuditPair(f.tv,dir,{...register,order_id:99})).reason,"pair_id_already_bound");
  assert.equal((await manageAuditPair(f.tv,dir,{...register,pair_id:"7656eb4d-3d01-48cb-8388-d3b283c9e65d"})).reason,"alert_already_registered");
  let count=0;f.tv.getAuditAccount=async()=>++count===1?700:701;
  assert.equal((await manageAuditPair(f.tv,dir,register)).reason,"alert_account_changed");
});

test("interrupted writes leave no partial public record; stale staging is retryable",async t=>{
  const f=fixture(),dir=await directory(t);
  const {open}=await import("node:fs/promises"), file=await open(join(dir,"probe"),"wx");
  const proto=Object.getPrototypeOf(file), write=proto.writeFile;
  await file.close();
  proto.writeFile=async function(){await write.call(this,"{");throw Error("disk full")};
  try{await assert.rejects(manageAuditPair(f.tv,dir,register),/disk full/);}
  finally{proto.writeFile=write;}
  assert.ok(!(await readdir(dir)).includes(pair_id+".json"));
  await writeFile(join(dir,pair_id+".json.pending"),"{");
  assert.equal((await manageAuditPair(f.tv,dir,register)).status,"registered");
  assert.ok(!(await readdir(dir)).includes(pair_id+".json.pending"));
});

test("fill parsing and the notification validity interval reject malformed or unrelated executions",async()=>{
  for(const edit of [
    m=>m.replace("side=sell","side=unknown"),m=>m.replace("price=0.65","price= "),m=>m.replace("price=0.65","price=Infinity"),
    m=>m.replace("qty=1000","qty=0"),m=>m.replace("id=Exit_L","id="),m=>m+" | side=sell",m=>m+" | broken",
    m=>m.replace(bar,"yesterday"),m=>m.replace(fired,base),
  ]){
    const f=fixture();f.events[0].message=edit(message);
    assert.equal((await reconcileStrategyFill(f.tv,reconcile)).reason,"fill_time_or_message_unconfirmed");
  }
  for(const [field,value] of Object.entries({created:expires, expires:base, symbol:"OTHER",timeframe:"1D",pineId:"OTHER",version:"2.0"})){
    const f=fixture();f.alerts.get(100)[field]=value;
    assert.equal((await reconcileStrategyFill(f.tv,reconcile)).status,"held",field);
  }
});
test("the three final rereads each independently prevent a fill match",async()=>{
  for(const [method,reason] of Object.entries({getAlertEvents:"fire_log_changed",getAuditStudy:"tester_changed",getAuditAlerts:"alert_changed"})){
    const f=fixture(),read=f.tv[method];let n=0;
    f.tv[method]=async(...args)=>{
      const v=await read(...args);if(++n===2){
        if(method==="getAlertEvents")v.status="history_gap";
        if(method==="getAuditStudy")v.exits[0].price++;
        if(method==="getAuditAlerts")v[0].name+=" changed";
      }return v;
    };
    assert.equal((await reconcileStrategyFill(f.tv,reconcile)).reason,reason);
  }
});
test("separate Pine IDs need a named binding; incompatible or unrelated tester snapshots hold",async()=>{
  const f=fixture(), original=pinAuditSnapshot(snap), diagnostic=pinAuditSnapshot({...snap,pine_id:"USER;diagnostic"});
  const args={original,diagnostic,allowed:[]};
  assert.equal(compareAlertSettings(args).status,"held");
  const pinned={...args,pine_pair:{original:snap.pine_id,diagnostic:"USER;diagnostic"}};
  assert.equal(compareAlertSettings(pinned).status,"compatible");
  f.alerts.get(100).pineId="USER;diagnostic";
  assert.equal((await reconcileStrategyFill(f.tv,{...reconcile,comparison:args})).reason,"version_comparison_unconfirmed");
  assert.equal((await reconcileStrategyFill(f.tv,{...reconcile,comparison:pinned})).status,"matched");
  f.study.snapshot.study_id="other";
  assert.equal((await reconcileStrategyFill(f.tv,{...reconcile,comparison:pinned})).reason,"version_comparison_unconfirmed");
});

function rawAuditRow() {
  const series={type:"study",pine_id:target.pine_id,pine_version:"1.0",inputs:{text:"hidden",pineId:target.pine_id,pineVersion:"1.0",in_1:100000,in_5:true}};
  const condition={type:"strategy",strategy_mode:"strategy",resolution:"1W",series:[series]};
  const raw={condition,conditions:[condition],alert_id:100,symbol:'={"symbol":"FX_IDC:AUDUSD"}',name:"test",resolution:"1W",
    active:true,create_time:base,expiration:expires,last_error:null,last_fire_time:null,message:"msg",
    email:false,sms_over_email:false,mobile_push:false,popup:false,web_hook:null,sound_file:""};
  return raw;
}

test("adapter classifies invalid IDs and Pine bindings as manual review before and after stop", async t => {
  const {TradingView}=await import("../../build/tradingview.js");
  const {runInNewContext}=await import("node:vm");
  for (const stage of ["before", "after"]) {
    for (const failure of ["unexpected alert identity", "alert Pine binding differs"]) {
      const f=await issuedPairWithoutRegistration(t);
      const adapter=new TradingView({evaluate:async expr=>structuredClone(await runInNewContext(expr,{
        AbortSignal, fetch:async (_url, init)=>{
          const ids=JSON.parse(init.body).payload.alert_ids;
          const rows=ids.map(id=>{
            const row=rawAuditRow(), current=f.alerts.get(id);
            Object.assign(row,{alert_id:id,name:current.name,active:current.active});
            row.condition.strategy_mode=current.mode;
            if (id===102 && stage===(current.active?"before":"after")) {
              if (failure==="unexpected alert identity") row.alert_id=999;
              else row.condition.series[0].inputs.pineId="WRONG";
            }
            return row;
          });
          return new Response(JSON.stringify({s:"ok",r:rows}));
        }
      }))});
      f.tv.getAuditAlerts=adapter.getAuditAlerts.bind(adapter);
      const result=await manageAuditPair(f.tv,f.dir,cancelCreation);
      assert.equal(result.status,"held");
      assert.equal(result.next_action,"manual_review");
      assert.deepEqual(result.read_failed_ids,[]);
      assert.equal(result.identity_errors[0].reason,failure);
      assert.deepEqual(result.identity_errors[0].ids,stage==="before"?[102]:[102,103]);
      assert.deepEqual(f.changes,[["stop_alerts",{alert_ids:stage==="before"?[103]:[102,103]}]]);
      if (stage==="after") assert.equal(result.stopped_ids,undefined);
    }
  }
});

test("manual registration filters ineligible alerts without creating a receipt", async t => {
  const {TradingView} = await import("../../build/tradingview.js");
  const {runInNewContext} = await import("node:vm");
  for (const change of [{condition:{type:"price"}}, {name:null}, {expiration:null}]) {
    const f = fixture(), dir = await directory(t);
    const rows = [rawAuditRow(), {...rawAuditRow(), alert_id:101, ...change}];
    const adapter = new TradingView({evaluate: expr => runInNewContext(expr, {
      AbortSignal, fetch: async () => new Response(JSON.stringify({s:"ok", r:rows}))
    })});
    f.tv.getAuditAlerts = adapter.getAuditAlerts.bind(adapter);
    assert.deepEqual(await manageAuditPair(f.tv, dir, register),
      {status:"held", reason:"eligible_pair_unavailable"});
    assert.deepEqual(await readdir(dir), []);
    assert.deepEqual(f.changes, []);
  }
});

test("HTTP and API readback errors allow the same plan without resending acknowledged creates", async t => {
  const {TradingView} = await import("../../build/tradingview.js");
  const {runInNewContext} = await import("node:vm");
  for (const id of [102, 103]) {
    for (const status of [503, 200]) {
      const f = fixture(), dir = await directory(t), read = f.tv.getAuditAlerts;
      const adapter = new TradingView({evaluate: expr => runInNewContext(expr, {
        AbortSignal, fetch: async () => new Response('{"s":"error","err":"PRIVATE RESPONSE"}', {status})
      })});
      f.tv.getAuditAlerts = async (ids, eligible) => ids[0] === id
        ? adapter.getAuditAlerts(ids, eligible) : read(ids, eligible);
      await assert.rejects(createAuditPair(f.tv, dir, create, Date.parse(base)), error => {
        assert.ok(error.message.includes(pair_id));
        assert.ok(error.message.includes("alert_id=" + id));
        assert.ok(error.message.includes("mode=" + (id === 102 ? "strategy" : "alerts")));
        assert.match(error.message, status === 503 ? /alert metadata HTTP 503/ : /alert metadata unavailable/);
        assert.match(error.message, /Retry the same plan/);
        assert.doesNotMatch(error.message, /PRIVATE/);
        return true;
      });
      assert.deepEqual(f.changes.map(c => c[0]), Array(id === 102 ? 1 : 2).fill("create_alert"));
      assert.equal((await readdir(dir)).includes(pair_id+".json"), false);
      f.tv.getAuditAlerts = read;
      assert.equal((await createAuditPair(f.tv, dir, create, Date.parse(base))).status, "registered");
      assert.deepEqual(f.changes.map(c => c[1].conditions[0].strategy_mode), ["strategy","alerts"]);
    }
  }
});

test("issued ID readback rejects extra rows even when the first row matches", async t => {
  const f = fixture(), dir = await directory(t), read = f.tv.getAuditAlerts;
  f.tv.getAuditAlerts = async (ids, eligible) => {
    const rows = await read(ids, eligible);
    return ids.length === 1 && ids[0] === 102 ? [...rows, ...rows] : rows;
  };
  const result = await createAuditPair(f.tv, dir, create, Date.parse(base));
  assert.equal(result.status, "held");
  assert.equal(result.reason, "created_alert_readback_mismatch");
  assert.deepEqual(f.changes.map(c => c[0]), ["create_alert"]);
  assert.equal((await readdir(dir)).includes(pair_id+".json"), false);
});

test("issued ID readback and registration distinguish invalid rows from an unreadable response", async t => {
  const {TradingView} = await import("../../build/tradingview.js");
  const {runInNewContext} = await import("node:vm");
  for (const stage of ["strategy", "alerts", "registration"]) {
    for (const invalid of [true, false]) {
      const f = fixture(), dir = await directory(t), read = f.tv.getAuditAlerts;
      const adapter = new TradingView({evaluate: expr => runInNewContext(expr, {
        AbortSignal, fetch: async () => new Response(invalid
          ? JSON.stringify({s:"ok", r:[{alert_id:999}]}) : "PRIVATE RESPONSE")
      })});
      const ids = stage === "registration" ? [102,103] : [stage === "strategy" ? 102 : 103];
      f.tv.getAuditAlerts = async (requested, eligible) =>
        requested.length === ids.length && requested[0] === ids[0]
          ? adapter.getAuditAlerts(requested, eligible) : read(requested, eligible);
      const result = await createAuditPair(f.tv, dir, create, Date.parse(base));
      assert.equal(result.status, "held");
      assert.equal(result.pair_id, pair_id);
      assert.equal(result.next_action, invalid ? "manual_review" : "retry_same_plan");
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
      if (invalid) assert.deepEqual(result.identity_errors, [{ids, reason:"unexpected alert identity"}]);
      else assert.deepEqual(result.read_failed_ids, ids);
      if (stage === "registration") {
        assert.equal(result.phase, stage);
        assert.deepEqual([result.order_id, result.calls_id], ids);
        assert.equal(result.both_active_at_readback, true);
      } else {
        assert.equal(result.mode, stage);
        assert.equal(result.alert_id, ids[0]);
        if (stage === "alerts") assert.equal(result.previous_alert_id, 102);
      }
      assert.equal((await readdir(dir)).includes(pair_id+".json"), false);
      assert.deepEqual(f.changes.map(c=>c[0]), Array(stage==="strategy"?1:2).fill("create_alert"));
      if (!invalid) {
        f.tv.getAuditAlerts = read;
        assert.equal((await createAuditPair(f.tv, dir, create, Date.parse(base))).status, "registered");
        assert.deepEqual(f.changes.map(c=>c[0]), ["create_alert","create_alert"]);
      }
    }
  }
});

test("registration never treats malformed issued metadata as a delayed row", async t => {
  const {TradingView} = await import("../../build/tradingview.js");
  const {runInNewContext} = await import("node:vm");
  const row = {...rawAuditRow(), alert_id: 102, name: null};
  for (const [body, reason] of [
    [null, "invalid alert metadata response"],
    [{s:"ok", r:{0:row, length:1}}, "invalid alert metadata response"],
    [{s:"ok", r:[row]}, "alert metadata incomplete"],
  ]) {
    const f = fixture(), dir = await directory(t), read = f.tv.getAuditAlerts;
    const adapter = new TradingView({evaluate: expr => runInNewContext(expr, {
      AbortSignal, fetch: async () => new Response(JSON.stringify(body))
    })});
    f.tv.getAuditAlerts = async (ids, eligible) =>
      ids.length === 2 ? adapter.getAuditAlerts(ids, eligible) : read(ids, eligible);
    const result = await createAuditPair(f.tv, dir, create, Date.parse(base));
    assert.equal(result.phase, "registration");
    assert.equal(result.reason, "invalid_alert_metadata");
    assert.equal(result.next_action, "manual_review");
    assert.deepEqual(result.identity_errors, [{ids:[102,103], reason}]);
    assert.equal((await readdir(dir)).includes(pair_id+".json"), false);
  }
});

test("final registration holds and exceptions identify both verified alerts without changing them", async t => {
  for (const fault of ["empty", "account", "error"]) {
    const f = fixture(), dir = await directory(t), read = f.tv.getAuditAlerts;
    f.tv.getAuditAlerts = async (ids, eligible) => {
      if (ids.length === 2) {
        if (fault === "empty") return [];
        if (fault === "error") throw Error("registration interrupted");
        f.tv.getAuditAccount = async () => 701;
      }
      return read(ids, eligible);
    };
    const result = createAuditPair(f.tv, dir, create, Date.parse(base));
    if (fault === "error") {
      await assert.rejects(result, error => {
        assert.ok(error.message.includes(pair_id));
        assert.match(error.message,/registration.*102.*103.*active.*registration interrupted.*manual_review/);
        assert.equal(error.cause.message,"registration interrupted");
        return true;
      });
    } else {
      const held = await result;
      assert.equal(held.status, "held");
      assert.equal(held.reason, fault === "empty" ? "eligible_pair_unavailable" : "alert_account_changed");
      assert.equal(held.next_action, fault === "empty" ? "retry_same_plan" : "manual_review");
      assert.equal(held.phase, "registration");
      assert.equal(held.pair_id, pair_id);
      assert.deepEqual([held.order_id,held.calls_id], [102,103]);
      assert.equal(held.both_active_at_readback, true);
    }
    assert.deepEqual(f.changes.map(c=>c[0]), ["create_alert","create_alert"]);
    assert.equal((await readdir(dir)).includes(pair_id+".json"), false);
  }
});

test("adapter metadata transport failures keep the affected ID retryable", async t=>{
  const {TradingView}=await import("../../build/tradingview.js");
  const {runInNewContext}=await import("node:vm");
  for (const response of [
    ()=>new Response("PRIVATE RESPONSE"),
    ()=>new Response("PRIVATE RESPONSE",{status:503}),
    ()=>({ok:true, json:async()=>{throw new TypeError("stream interrupted");}})
  ]) {
    const f=await issuedPairWithoutRegistration(t), read=f.tv.getAuditAlerts;
    const tv=new TradingView({evaluate:expr=>runInNewContext(expr,{AbortSignal,fetch:async()=>response()})});
    f.tv.getAuditAlerts=async(ids,eligible)=>ids.includes(102)?tv.getAuditAlerts(ids,eligible):read(ids,eligible);
    const result=await manageAuditPair(f.tv,f.dir,cancelCreation);
    assert.equal(result.reason,"partial_creation_read_failed");
    assert.deepEqual(result.read_failed_ids,[102]);
    assert.deepEqual(result.identity_errors,[]);
    assert.deepEqual(result.stopped_ids,[103]);
    assert.equal(result.next_action,"cancel_creation");
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
  }
});

test("invalid JSON in alert reads never exposes the response body", async()=>{
  const {TradingView}=await import("../../build/tradingview.js");
  const {runInNewContext}=await import("node:vm");
  const tv=new TradingView({evaluate:expr=>runInNewContext(expr,{
    AbortSignal,fetch:async()=>new Response("PRIVATE RESPONSE")
  })});
  for (const read of [()=>tv.getAuditAlerts([100]),()=>tv.listAlerts()]) {
    await assert.rejects(read(), e=>{
      assert.doesNotMatch(e.message,/PRIVATE/);
      assert.match(e.message,/unavailable|invalid/i);
      return true;
    });
  }
});

test("serialized page readers project strategy alert delivery, hidden inputs, roles and exit direction", async()=>{
  const {TradingView}=await import("../../build/tradingview.js");
  const {runInNewContext}=await import("node:vm");
  const raw=rawAuditRow(), condition=raw.condition;
  let result={s:"ok",r:[raw]};
  const orders=[{e:true},{e:false,id:"L",c:"stop",b:false,q:1000,p:0.65,tp:"STOP"},{e:false,id:"S",c:"limit",b:true,q:1000,p:0.66,tp:"LIMIT"}];
  const trades=orders.slice(1).map(o=>({q:o.q,x:{tp:o.b?"sx":"lx",tm:Date.parse(bar),p:o.p,c:o.c}}));
  const strategy={id:()=>target.study_id,reportData:()=>({performance:{all:{totalTrades:2}},firstTradeIndex:0,trades,filledOrders:orders})};
  const chart={chartModel:()=>({dataSources:()=>[strategy]}),symbol:()=>snap.symbol,resolution:()=>snap.timeframe,
    getStudyById:()=>({isLoading:()=>false,getInputsInfo:()=>settings,getInputValues:()=>[...settings,{id:"pineId",value:target.pine_id},{id:"pineVersion",value:"1.0"}]})};
  const tv=new TradingView({evaluate:async expr=>structuredClone(await runInNewContext(expr,{
    window:{TradingViewApi:{chart:()=>chart}},AbortSignal,fetch:async()=>new Response(JSON.stringify(result)),
  }))});
  const [a]=await tv.getAuditAlerts([100]);
  assert.deepEqual([a.symbol,a.externalOff,a.mode,a.inputs],[snap.symbol,true,"strategy",{in_1:100000,in_5:true}]);
  for(const [field,value] of Object.entries({email:true,sms_over_email:true,mobile_push:true,popup:true,web_hook:"enabled",sound_file:"enabled"})){
    result.r=[{...raw,[field]:value}];assert.equal((await tv.getAuditAlerts([100]))[0].externalOff,false,field);
  }
  condition.strategy_mode="alerts"; result.r=[raw];
  assert.equal((await tv.getAuditAlerts([100]))[0].mode,"alerts");
  for(const other of [{...raw,condition:{type:"price"}},{...raw,name:null},{...raw,expiration:null}]){
    result.r=[raw,{...other,alert_id:99}];
    assert.deepEqual((await tv.getAuditAlerts([100,99],true)).map(x=>x.id),[100]);
  }
  result={s:"error",r:[]};await assert.rejects(tv.listAlerts(),/unavailable/);
  const s=await tv.getAuditStudy(target,true);
  assert.deepEqual(s.fills.map(x=>[x.id,x.type,x.buy]),[["L","STOP",false],["S","LIMIT",true]]);
  assert.deepEqual(s.exits.map(x=>[x.label,x.buy]),[["stop",false],["limit",true]]);
  for(const change of [{version:"2.0"},{pine_id:"other"},{study_id:"missing"}]){
    await assert.rejects(tv.getAuditStudy({...target,...change},true));
  }
});
test("archiving holds truncated history, errors, missing alerts and unconfirmed deletion",async t=>{
  for(const scenario of ["truncated","error","missing","not_deleted","archive_readback","archive_changed","metadata"]){
    const f=fixture(),dir=await directory(t);await manageAuditPair(f.tv,dir,register);
    f.alerts.get(100).active=f.alerts.get(101).active=false;
    if(scenario==="truncated") f.events[0].message_truncated=true;
    if(scenario==="error") f.alerts.get(100).hasError=true;
    if(scenario==="missing") f.alerts.delete(100);
    if(scenario==="not_deleted") f.tv.changeAuditAlerts=async()=>null;
    if(scenario==="metadata"){
      const read=f.tv.getAuditAlerts;
      f.tv.getAuditAlerts=async(...args)=>{
        if((await readdir(dir)).includes(pair_id+".json.events")) f.alerts.get(101).active=true;
        return read(...args);
      };
    }
    if(scenario==="archive_changed" || scenario==="archive_readback"){
      // Keep the signed receipt but change the archive before the retry / readback.
      if(scenario==="archive_changed"){
        const send=f.tv.changeAuditAlerts; f.tv.changeAuditAlerts=async()=>null;
        assert.equal((await manageAuditPair(f.tv,dir,check,Date.parse(expires))).reason,"delete_not_verified");
        f.tv.changeAuditAlerts=send;f.events[0].fire_id++;
      }else{
        const {open}=await import("node:fs/promises"),probe=await open(join(dir,"probe"),"wx");
        const proto=Object.getPrototypeOf(probe),write=proto.writeFile;
        await probe.close();
        proto.writeFile=async function(data,...rest){
          const v=JSON.parse(data);
          return write.call(this,v.logs?JSON.stringify({...v,logs:[]}):data,...rest);
        };
        try{assert.equal((await manageAuditPair(f.tv,dir,check,Date.parse(expires))).reason,"archive_readback_mismatch");}
        finally{proto.writeFile=write;}
        assert.deepEqual(f.changes,[]);continue;
      }
    }
    const expected={truncated:"truncated_history_before_delete",error:"alert_error_before_cleanup",missing:"registered_alert_missing_before_cleanup",
      not_deleted:"delete_not_verified",archive_changed:"archived_history_changed",metadata:"pair_changed_before_delete"};
    assert.equal((await manageAuditPair(f.tv,dir,check,Date.parse(expires))).reason,expected[scenario],scenario);
    assert.deepEqual(f.changes,[]);
  }
});
