import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { TradingView } from "../../build/tradingview.js";

const alertId = 42001;
const t = "2026-12-11T09:00:01Z";
const later = "2026-12-11T09:04:55Z";
function fire(fire_id, message, fire_time = t) {
  return { alert_id: alertId, fire_id, fire_time, bar_time: "2026-12-11T09:00:00Z", message };
}

// Exercise the serialized browser function, its HTTP requests, and pagination.
function fixture(rows, options = {}) {
  const requests = [];
  let reads = 0;
  const tv = new TradingView({
    evaluate: async (expression) => structuredClone(await runInNewContext(expression, {
      AbortSignal,
      fetch: async (url, init) => {
        const route = new URL(url).pathname;
        const { payload } = JSON.parse(init.body);
        assert.equal(init.method, "POST");
        assert.equal(init.credentials, "include");
        assert.deepEqual(payload.alert_ids, [alertId]);
        requests.push({ route, ...payload });
        if (requests.length === options.invalidAt) return new Response("PRIVATE HISTORY FRAGMENT");
        let r;
        if (route === "/get_alerts") {
          r = [{ alert_id: alertId, active: true, create_time: t, last_error: null,
            last_fire_time: rows[0]?.fire_time ?? null, ...options.metadata?.(++reads) }];
        } else {
          assert.equal(route, "/list_fires");
          assert.ok([1, 50].includes(payload.limit) || (payload.limit > 1 && payload.limit < 50));
          r = rows.filter(x => payload.before === undefined || x.fire_id < payload.before).slice(0, options.pageCap ?? payload.limit);
          if (options.overflow) r = Array(51).fill(rows[0]);
        }
        return new Response(JSON.stringify({ s: options.status ?? "ok", r }), {status: options.http ?? 200});
      },
    })),
  });
  return { read: cursor => tv.getAlertEvents(alertId, cursor), requests };
}

test("entry and exits within five minutes retain firing order, even within one second", async () => {
  const rows = [fire(42,"TP",later), fire(39,"partial exit"), fire(31,"entry")];
  const f = fixture(rows);
  const first = await f.read();
  assert.equal(first.status, "events");
  assert.deepEqual(first.events.map(x => [x.fire_id, x.message]), [[31,"entry"],[39,"partial exit"],[42,"TP"]]);
  assert.deepEqual(first.next_cursor, {alert_id: alertId, fire_id: 42});
  assert.equal(first.events[2].bar_time, rows[0].bar_time);
  assert.equal(first.events[2].fire_time, later);
  assert.deepEqual(await f.read(), first);
  const again = await f.read(first.next_cursor);
  assert.equal(again.status, "no_new_events");
  assert.deepEqual(again.events, []);
  assert.deepEqual(again.next_cursor, first.next_cursor);
  rows.unshift(fire(68,"next entry",later));
  assert.deepEqual((await f.read(first.next_cursor)).events.map(x=>x.fire_id), [68]);
});

test("never fired requires explicit null, healthy metadata and an empty log", async () => {
  assert.equal((await fixture([]).read()).status, "never_fired");
  for (const meta of [{last_fire_time: t}, {active: false}, {last_error: "error"}]) {
    assert.equal((await fixture([], {metadata: () => meta}).read()).status, "history_gap");
  }
  await assert.rejects(fixture([], {metadata: () => ({last_fire_time: undefined})}).read(), /timestamp/);
});

test("cleared or expired checkpoint and a changing last fire hold the entire batch", async () => {
  const cursor = {alert_id: alertId, fire_id: 19};
  for (const f of [fixture([]), fixture([fire(21,"exit")]),
    fixture([fire(21,"exit"), fire(19,"entry")], {metadata: n => n === 2 ? {last_fire_time: later} : {}})]) {
    const r = await f.read(cursor);
    assert.equal(r.status, "history_gap");
    assert.deepEqual(r.events, []);
    assert.deepEqual(r.next_cursor, cursor);
  }
});

test("exclusive pagination finds an earlier cursor and probes the exclusive boundary on exhaustion", async () => {
  const rows = Array.from({length: 250}, (_, i) => fire(250-i,"fill"));
  const f = fixture(rows);
  const batch = await f.read({alert_id: alertId, fire_id: 199});
  assert.deepEqual(batch.events.map(x=>x.fire_id), Array.from({length: 51}, (_, i)=>200+i));
  assert.deepEqual(f.requests.filter(x=>x.route==="/list_fires").map(x=>x.before), [undefined,201]);
  const limited = fixture(rows);
  const r = await limited.read();
  assert.equal(r.reason,"scan_limit");
  assert.deepEqual(r.events,[]);
  assert.equal(limited.requests.filter(x=>x.route==="/list_fires").length, 5);
});

test("duplicate fires, foreign identities, unavailable history and wrong-alert cursors fail closed", async () => {
  assert.equal((await fixture([fire(1,"exit"),fire(1,"entry")]).read()).reason,"unstable_event_order");
  await assert.rejects(fixture([{...fire(1,"entry"),alert_id: 5}]).read(), /unexpected alert/);
  await assert.rejects(fixture([], {http: 403}).read(), /HTTP 403/);
  await assert.rejects(fixture([], {status: "error"}).read(), /unavailable/);
  const f=fixture([]);
  await assert.rejects(f.read({alert_id: 5,fire_id: 1}),/another alert/);
  assert.equal(f.requests.length,0);
});

test("an empty continuation proves the end, including 200 rows and short nonterminal pages", async () => {
  const rows = Array.from({length:200}, (_,i) => fire(200-i,"fill"));
  assert.equal((await fixture(rows).read()).events.length, 200);
  const f = fixture(rows.slice(0, 7), {pageCap: 2});
  assert.deepEqual((await f.read()).events.map(e=>e.fire_id), [194,195,196,197,198,199,200]);
  assert.equal((await fixture(rows, {pageCap: 2}).read()).reason, "scan_limit");
  assert.equal((await fixture(rows, {overflow:true}).read()).reason, "page_size_exceeded");
});
test("out-of-order time and incorrect metadata ID cannot advance a cursor; long messages are bounded", async () => {
  assert.equal((await fixture([fire(3,"new",t),fire(2,"old",later)]).read()).reason, "unstable_event_order");
  await assert.rejects(fixture([], {metadata:()=>({alert_id:alertId+1})}).read(), /identity/);
  const r=await fixture([fire(1,"x".repeat(4095)+"😀")]).read();
  assert.equal(r.events[0].message_truncated,true);
  assert.equal(r.events[0].message,"x".repeat(4095));
});

test("invalid history JSON on any page or metadata read never discloses body fragments", async () => {
  // Initial metadata, first page, empty continuation, final metadata.
  for (const invalidAt of [1, 2, 3, 4]) {
    const f = fixture([fire(42, "already fetched")], {invalidAt});
    await assert.rejects(f.read(), error => {
      assert.equal(error.message, "alert history response unavailable");
      assert.doesNotMatch(String(error.stack), /PRIVATE|already fetched/);
      return true;
    });
    assert.equal(f.requests.length, invalidAt);
  }
});
