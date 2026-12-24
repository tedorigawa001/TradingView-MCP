import { createHash } from "node:crypto";
import { z } from "zod";

const integer = z.number().int().safe();
const positive = integer.positive();
const nonnegative = integer.nonnegative();
const name = z.string().min(1).max(100);
const time = positive.max(253402300799999);
const delay = nonnegative.max(86_400_000);
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const leg = z.strictObject({
  decisionMs: time, referenceMidPoints: positive, gapStressEligible: z.boolean(),
  delayedMids: z.array(z.strictObject({ delayMs: delay.positive(), midPoints: positive })).max(32),
});
const trade = z.strictObject({
  id: name, direction: z.enum(["long","short"]), requestedUnits: nonnegative,
  pointValuePerLotMinor: positive, entry: leg, exit: leg,
  observed: z.strictObject({ units: positive, entryMs: time, exitMs: time, entryPoints: positive,
    exitPoints: positive, totalCommissionMinor: nonnegative }).nullable(),
});
const events = z.array(z.strictObject({id:name, type:name, releaseMs:time})).max(2000);
const sample = z.strictObject({
  sourceSha256: hash, sourceKind: z.enum(["historical","synthetic"]), symbol: name,
  currency: z.string().regex(/^[A-Z]{3}$/), moneyDecimals: nonnegative.max(8), pricePoint: name,
  lotUnits: positive, minimumUnits: positive, initialBalanceMinor: positive,
  events,
  trades: z.array(trade).min(1).max(500),
});
const session = z.strictObject({ fromMinuteUtc: nonnegative.max(1439), toMinuteUtc: positive.max(1440),
  halfSpreadPoints: nonnegative, slippagePoints: nonnegative });
const rule = z.strictObject({ type:name, beforeMs:delay, decayMs:delay.positive(),
  extraHalfSpreadPoints:nonnegative, extraSlippagePoints:nonnegative });
const scenario = z.strictObject({ id:name, sessions:z.array(session).min(1).max(48),
  eventRules:z.array(rule).max(32), entryDelayMs:delay, exitDelayMs:delay,
  extraGapPointsPerEligibleSide:nonnegative, commissionMinorPerLotPerSide:nonnegative });
export const strategyCostStressSchema = z.strictObject({ sample, scenarios:z.array(scenario).min(1).max(12),
  expectedSampleSha256:hash.optional() });
type Sample = z.infer<typeof sample>;
type Scenario = z.infer<typeof scenario>;
type Leg = z.infer<typeof leg>;
type Trade = z.infer<typeof trade>;

const digest = (v: unknown) => "sha256:" + createHash("sha256").update(JSON.stringify(v)).digest("hex");
export function exact(value: bigint) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error("monetary or quantity result outside exact range");
  return n;
}
function unique(keys: (number|string)[], reason: string) {
  if (new Set(keys).size !== keys.length) throw new Error(reason);
}
function validate(s: Sample, scenarios: Scenario[]) {
  if (s.minimumUnits % s.lotUnits !== 0) throw new Error("minimum units must align to lot step");
  unique(s.trades.map(t=>t.id),"duplicate trade");
  unique(s.events.map(e=>e.id),"duplicate event");
  unique(scenarios.map(v=>v.id),"duplicate scenario");
  for (const t of s.trades) {
    if (t.exit.decisionMs < t.entry.decisionMs) throw new Error("exit precedes entry");
    for (const side of [t.entry,t.exit]) unique(side.delayedMids.map(m=>m.delayMs),"duplicate delayed mid");
    const o = t.observed;
    if (o && (o.units % s.lotUnits !== 0 || t.requestedUnits < s.minimumUnits || o.units > t.requestedUnits ||
      o.entryMs < t.entry.decisionMs || o.exitMs < t.exit.decisionMs || o.exitMs < o.entryMs))
      throw new Error("invalid observed fill chronology or quantity");
  }
  validatePricing(s.events, scenarios);
}
function validatePricing(input: Sample["events"], scenarios: Scenario[]) {
  const eventTypes = new Set(input.map(event => event.type));
  for (const model of scenarios) {
    let end = 0;
    for (const band of model.sessions) {
      if (band.fromMinuteUtc !== end || band.toMinuteUtc <= end) throw new Error("sessions must partition the UTC day in order");
      end = band.toMinuteUtc;
    }
    if (end !== 1440) throw new Error("incomplete UTC day");
    unique(model.eventRules.map(r=>r.type),"duplicate event rule");
    if (model.eventRules.some(rule => !eventTypes.has(rule.type))) throw new Error("event rule type absent from sample (case-sensitive)");
  }
}

type Close = {time:number; net:bigint};
export function account(closes: Close[], initial: number) {
  const pnl = new Map<number,bigint>();
  for (const c of closes) pnl.set(c.time,(pnl.get(c.time) ?? 0n)+c.net);
  let balance = BigInt(initial), peak = balance, maxDD = 0n, maxDDPercent = 0;
  for (const [,net] of [...pnl].sort(([a],[b])=>a-b)) {
    balance += net;
    exact(balance);
    if (balance > peak) peak = balance;
    const dd = peak - balance;
    if (dd > maxDD) maxDD = dd;
    maxDDPercent = Math.max(maxDDPercent,exact(dd)/Number(peak)*100);
  }
  return { trades:closes.length, netProfitMinor:exact(balance-BigInt(initial)), endingBalanceMinor:exact(balance),
    maxDrawdownMinor:exact(maxDD), maxDrawdownPercent:maxDDPercent };
}
function sign(t: Trade) { return t.direction === "long" ? 1n : -1n; }

function observedAccount(s: Sample) {
  const closes:Close[] = [];
  let commission = 0n;
  for (const t of s.trades) {
    const o = t.observed;
    if (!o) continue;
    const lots = BigInt(o.units)/BigInt(s.lotUnits);
    const gross = sign(t)*BigInt(o.exitPoints-o.entryPoints)*BigInt(t.pointValuePerLotMinor)*lots;
    closes.push({time:o.exitMs,net:gross-BigInt(o.totalCommissionMinor)});
    commission += BigInt(o.totalCommissionMinor);
  }
  return {coverage:closes.length===0?"none":closes.length===s.trades.length?"complete":"partial",
    filledRecords:closes.length, missingRecords:s.trades.length-closes.length,
    commissionMinor:closes.length?exact(commission):null, metrics:closes.length?account(closes,s.initialBalanceMinor):null};
}

function releaseTimes(s:Pick<Sample, "events">) {
  const times = new Map<string, number[]>();
  for (const event of s.events) {
    const list = times.get(event.type) ?? [];
    list.push(event.releaseMs);
    times.set(event.type,list);
  }
  for (const list of times.values()) list.sort((a,b)=>a-b);
  return times;
}
// For a given type all upcoming releases in the pre-window have peak cost.
// Among past releases the most recent has the largest remaining surcharge.
function eventWeight(at:number, releases:number[], r:z.infer<typeof rule>) {
  let lo = 0, hi = releases.length;
  while (lo < hi) {
    const mid = Math.floor((lo+hi)/2);
    if (releases[mid] < at) lo = mid+1;
    else hi = mid;
  }
  if (lo < releases.length && releases[lo]-at <= r.beforeMs) return r.decayMs;
  return lo ? Math.max(0,r.decayMs-(at-releases[lo-1])) : 0;
}

function priceSide(side:Leg, delayMs:number, model:Scenario, times:Map<string,number[]>, isSell:boolean) {
  const at = side.decisionMs + delayMs;
  const mid = delayMs===0 ? side.referenceMidPoints : side.delayedMids.find(q=>q.delayMs===delayMs)?.midPoints;
  if (mid === undefined) throw new Error("missing exact delayed mid");
  const minute = Math.floor(at / 60_000) % 1440;
  const band = model.sessions.find(b=>minute < b.toMinuteUtc)!;
  let eventSpread = 0n, eventSlip = 0n;
  for (const r of model.eventRules) {
    const remaining = BigInt(eventWeight(at,times.get(r.type) ?? [],r));
    if (!remaining) continue;
    const span = BigInt(r.decayMs);
    const decay = (peak:number) => (BigInt(peak)*remaining+span-1n)/span;
    const spread = decay(r.extraHalfSpreadPoints), slip = decay(r.extraSlippagePoints);
    if (spread > eventSpread) eventSpread = spread;
    if (slip > eventSlip) eventSlip = slip;
  }
  const sessionSpread = BigInt(band.halfSpreadPoints), sessionSlip = BigInt(band.slippagePoints);
  const gap = BigInt(side.gapStressEligible ? model.extraGapPointsPerEligibleSide : 0);
  if (isSell && BigInt(mid) <= sessionSpread+sessionSlip+eventSpread+eventSlip+gap)
    throw new Error("modeled sell price must be positive");
  return { at, mid, sessionSpread,sessionSlip,eventSpread,eventSlip,gap };
}

function evaluate(s:Sample, model:Scenario, times:Map<string,number[]>) {
  const costs = { delay:0n, sessionSpread:0n,eventSpread:0n,sessionSlip:0n,eventSlip:0n,gap:0n,commission:0n };
  const closes:Close[] = [];
  let totalLots = 0n, referenceGross = 0n, skippedMinimum = 0, roundedDown = 0;
  for (const t of s.trades) {
    const lots = BigInt(t.requestedUnits)/BigInt(s.lotUnits);
    if (lots*BigInt(s.lotUnits) < BigInt(s.minimumUnits)) {skippedMinimum++;continue;}
    if (t.requestedUnits % s.lotUnits !== 0) roundedDown++;
    const entry = priceSide(t.entry,model.entryDelayMs,model,times,t.direction==="short");
    const exit = priceSide(t.exit,model.exitDelayMs,model,times,t.direction==="long");
    if (entry.at > exit.at) throw new Error("modeled exit precedes fill");
    const value = BigInt(t.pointValuePerLotMinor)*lots;
    const gross = sign(t)*BigInt(t.exit.referenceMidPoints-t.entry.referenceMidPoints)*value;
    const delayedGross = sign(t)*BigInt(exit.mid-entry.mid)*value;
    costs.delay += gross-delayedGross;
    let friction = 2n*lots*BigInt(model.commissionMinorPerLotPerSide);
    costs.commission += friction;
    for (const field of ["sessionSpread","eventSpread","sessionSlip","eventSlip","gap"] as const) {
      const amount = (entry[field]+exit[field])*value;
      costs[field] += amount;
      friction += amount;
    }
    referenceGross += gross;
    totalLots += lots;
    closes.push({time:exit.at,net:delayedGross-friction});
  }
  const metrics = account(closes,s.initialBalanceMinor);
  const lots = exact(totalLots);
  return {id:model.id, skippedMinimum, roundedDown, totalRoundTripLots:lots, referenceGrossMinor:exact(referenceGross),
    costMinor:Object.fromEntries(Object.entries(costs).map(([key,value])=>[key,exact(value)])),
    totalCostMinor:exact(referenceGross-BigInt(metrics.netProfitMinor)), ...metrics,
    extraCostToBreakEvenMinorPerLot:lots ? metrics.netProfitMinor/lots : null };
}

export function stressStrategyCosts(raw:z.input<typeof strategyCostStressSchema>) {
  const input = strategyCostStressSchema.parse(raw);
  const sampleSha256 = digest(input.sample);
  if (input.expectedSampleSha256 && input.expectedSampleSha256 !== sampleSha256) throw new Error("sample digest mismatch");
  validate(input.sample,input.scenarios);
  const method = "two_sided_execution_cost_v1";
  const times = releaseTimes(input.sample);
  const results = input.scenarios.map(s=>evaluate(input.sample,s,times));
  return {method, sampleSha256, sourceSha256:input.sample.sourceSha256, sourceKind:input.sample.sourceKind,
    symbol:input.sample.symbol,currency:input.sample.currency,moneyDecimals:input.sample.moneyDecimals,
    lotUnits:input.sample.lotUnits, pricePoint:input.sample.pricePoint,
    runSha256:digest({method,sampleSha256,scenarios:input.scenarios}),
    suppliedFills:observedAccount(input.sample), baselineId:results[0].id,
    modeled:results.map(r=>({...r,netChangeFromBaselineMinor:exact(BigInt(r.netProfitMinor)-BigInt(results[0].netProfitMinor))})) };
}

// M1 simulations share the session and event model. Opening gaps already appear in OHLC.
// Sub-minute delays cannot be reconstructed from these candles.
export const pathCostsSchema = z.strictObject({
  sessions: scenario.shape.sessions.optional(),
  events: events.optional(),
  eventRules: scenario.shape.eventRules.optional(),
  commissionMinorPerLotPerSide: nonnegative,
});

export function pathPricing(costs: z.infer<typeof pathCostsSchema>, basis: string, tickValue: number) {
  const releases = costs.events ?? [];
  const model: Scenario = { id:"paths", sessions:costs.sessions ?? [
    { fromMinuteUtc:0, toMinuteUtc:1440, halfSpreadPoints:0, slippagePoints:0 }],
    eventRules:costs.eventRules ?? [], entryDelayMs:0, exitDelayMs:0, extraGapPointsPerEligibleSide:0,
    commissionMinorPerLotPerSide:costs.commissionMinorPerLotPerSide };
  unique(releases.map(e=>e.id),"duplicate event");
  validatePricing(releases,[model]);
  if (basis !== "mid" && (model.sessions.some(b=>b.halfSpreadPoints) || model.eventRules.some(r=>r.extraHalfSpreadPoints)))
    throw new Error("half spreads require a mid-price series");
  const times = releaseTimes({events:releases});
  return (time: number, ticks: number, sell: boolean) => {
    const side = priceSide({ decisionMs:time*1000, referenceMidPoints:ticks, gapStressEligible:false,
      delayedMids:[] },0,model,times,sell);
    return BigInt(costs.commissionMinorPerLotPerSide) + BigInt(tickValue) *
      (side.sessionSpread + side.sessionSlip + side.eventSpread + side.eventSlip);
  };
}
