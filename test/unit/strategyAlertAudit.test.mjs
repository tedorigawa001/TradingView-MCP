import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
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
  assert.notEqual(r.tester_time, r.fire_time);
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
  assert.equal((await manageAuditPair(tv, dir, { ...check, confirm: false }, Date.parse(expires))).status, "cleanup_preview");
  assert.deepEqual(changes, []);
  assert.equal((await manageAuditPair(tv, dir, check, Date.parse(expires))).status, "closed");
  assert.deepEqual(changes.map(x => x[0]), ["stop_alerts", "delete_alerts"]);
  assert.deepEqual([...alerts.keys()], [99]);
  assert.equal(JSON.parse(await readFile(join(dir, pair_id + ".json.events"))).logs[0].events[0].fire_id, 77);
  assert.equal((await manageAuditPair(tv, dir, check, Date.parse(expires))).status, "closed");
  assert.equal(changes.length, 2);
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
test("stop readback failure and missing history preserve alerts", async t => {
  const dir = await directory(t), f = fixture();
  await manageAuditPair(f.tv, dir, register);
  const mutate = f.tv.changeAuditAlerts;
  f.tv.changeAuditAlerts = async () => { };
  assert.equal((await manageAuditPair(f.tv, dir, check, Date.parse(expires))).reason, "stop_not_verified");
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
  assert.equal((await createAuditPair(f.tv, dir, create, now)).reason, "creation_uncertain_do_not_resend");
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
  const result = await manageAuditPair(f.tv, dir, check, Date.parse(expires));
  assert.equal(result.status, "held");
  assert.deepEqual(f.changes.map(([action]) => action), ["stop_alerts"]);
});
