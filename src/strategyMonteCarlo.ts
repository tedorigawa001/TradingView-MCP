import type { StrategyOutcomeStore } from "./strategyTradeDependence.js";
import { createHash } from "node:crypto";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { z } from "zod";
import { createRandom } from "./seededRandom.js";

const integer = z.number().int().safe();
const positive = integer.positive();
const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const trialCount = 10_000;
const method = "circular_trade_blocks_v1";
const trade = z.strictObject({
  id: z.string().min(1).max(128),
  entryMs: positive,
  exitMs: positive,
  stopLossPerLotMinor: positive,
  marginPerLotMinor: positive,
  grossProfitPerLotMinor: integer,
  roundTripCostPerLotMinor: integer.nonnegative(),
});

const singleSchema = z.strictObject({
  sample: z.strictObject({
    symbol: z.string().min(1).max(100),
    currency: z.string().regex(/^[A-Z]{3}$/),
    moneyDecimals: integer.min(0).max(8),
    lotUnits: positive,
    trades: z.array(trade).min(1).max(500),
  }),
  expectedSampleSha256: sha256.optional(),
  seed: integer.min(0).max(0xffffffff),
  blockLength: integer.min(1).max(500),
  initialBalanceMinor: positive,
  riskBps: integer.min(1).max(10_000),
  minimumLots: positive,
  marginPolicy: z.enum(["skip", "reduce_to_affordable"]),
});

type Input = z.infer<typeof singleSchema>;
const hash = (value: unknown) => "sha256:" + createHash("sha256").update(JSON.stringify(value)).digest("hex");

function prepareTrade(row: Input["sample"]["trades"][number]) {
  const cost = BigInt(row.roundTripCostPerLotMinor);
  return {
    risk: BigInt(row.stopLossPerLotMinor) + cost,
    margin: BigInt(row.marginPerLotMinor),
    net: BigInt(row.grossProfitPerLotMinor) - cost,
  };
}

function exactNumber(amount: bigint) {
  const result = Number(amount);
  if (!Number.isSafeInteger(result)) throw new Error("simulation exceeds exact output range");
  return result;
}

function summarize(values: number[]) {
  values.sort((a,b) => a - b);
  const rank = (percent: number) => values[Math.ceil(values.length * percent / 100) - 1];
  return { min: values[0], p05: rank(5), p50: rank(50), p95: rank(95), p99: rank(99), max: values[values.length - 1] };
}

async function single(raw: Input, signal?: AbortSignal) {
  const input = singleSchema.parse(raw);
  const { sample, seed, blockLength, initialBalanceMinor, riskBps, minimumLots, marginPolicy } = input;
  const sampleSha256 = hash(sample);
  if (input.expectedSampleSha256 && input.expectedSampleSha256 !== sampleSha256) throw new Error("sample digest mismatch");
  const count = sample.trades.length;
  if (blockLength > count) throw new Error("block length exceeds sample size");
  const ids = new Set<string>();
  let lastExit = 0;
  for (const row of sample.trades) {
    if (ids.has(row.id) || row.entryMs < lastExit || row.exitMs < row.entryMs)
      throw new Error("expected unique chronological non-overlapping trades");
    ids.add(row.id);
    lastExit = row.exitMs;
  }

  const rows = sample.trades.map(prepareTrade);
  const initial = BigInt(initialBalanceMinor);
  const minLots = BigInt(minimumLots);
  const risk = BigInt(riskBps);
  const random = createRandom(seed);
  function path(sampleBlocks: boolean) {
    let balance = initial, peak = initial, maxDD = 0n, maxDDPercent = 0;
    let executed = 0, skippedMinimum = 0, skippedMargin = 0, skippedInsolvent = 0, reducedForMargin = 0;
    let losingStreak = 0, maxLosingStreak = 0, index = 0;
    for (let draw = 0; draw < count; draw++) {
      if (sampleBlocks && draw % blockLength === 0) index = Math.floor(random() * count);
      const row = rows[index];
      index = (index + 1) % count;
      if (balance <= 0n) { skippedInsolvent++; continue; }
      let lots = balance * risk / (10_000n * row.risk);
      if (lots < minLots) { skippedMinimum++; continue; }
      const affordable = balance / row.margin;
      if (lots > affordable) {
        if (marginPolicy === "skip" || affordable < minLots) { skippedMargin++; continue; }
        lots = affordable;
        reducedForMargin++;
      }
      executed++;
      const profit = lots * row.net;
      balance += profit;
      exactNumber(balance);
      if (balance > peak) peak = balance;
      const drawdown = peak - balance;
      if (drawdown > maxDD) maxDD = drawdown;
      maxDDPercent = Math.max(maxDDPercent, exactNumber(drawdown) / Number(peak) * 100);
      losingStreak = profit < 0n ? losingStreak + 1 : 0;
      maxLosingStreak = Math.max(maxLosingStreak, losingStreak);
    }
    return { endingBalanceMinor: exactNumber(balance), netProfitMinor: exactNumber(balance - initial),
      returnPercent: exactNumber(balance - initial) / initialBalanceMinor * 100,
      maxDrawdownMinor: exactNumber(maxDD), maxDrawdownPercent: maxDDPercent, maxLosingStreak,
      executed, skippedMinimum, skippedMargin, skippedInsolvent, reducedForMargin };
  }

  const chronological = path(false);
  const keys = Object.keys(chronological) as (keyof typeof chronological)[];
  const samples = new Map(keys.map(key => [key, [] as number[]]));
  let belowInitial = 0, insolvent = 0;
  for (let trial = 0; trial < trialCount; trial++) {
    if (trial % 100 === 0) {
      signal?.throwIfAborted();
      await yieldTurn(undefined, { signal });
    }
    const result = path(true);
    if (result.endingBalanceMinor < initialBalanceMinor) belowInitial++;
    if (result.endingBalanceMinor <= 0) insolvent++;
    for (const key of keys) samples.get(key)!.push(result[key]);
  }
  const runSha256 = hash({ method, trialCount, sampleSha256, seed, blockLength, initialBalanceMinor,
    riskBps, minimumLots, marginPolicy });
  return {
    method, trialCount, seed, blockLength, drawsPerTrial: count, sampleSha256, runSha256,
    symbol: sample.symbol, currency: sample.currency, moneyDecimals: sample.moneyDecimals, lotUnits: sample.lotUnits,
    initialBalanceMinor, riskBps, minimumLots, marginPolicy, chronological,
    distribution: Object.fromEntries(keys.map(key => [key, summarize(samples.get(key)!)])),
    belowInitialCount: belowInitial, probabilityEndingBelowInitial: belowInitial / trialCount,
    insolventCount: insolvent, probabilityEndingInsolvent: insolvent / trialCount,
  };
}

// Keep the original single-strategy contract intact. A comparison uses only
// the common seed and block length with immutable, already sized ledgers.
const identifier=z.string().min(1).max(128);
const strategyId=z.string().regex(/^[a-zA-Z0-9_.-]{1,48}$/);
const recentSizing=z.strictObject({
  normalLots:positive,reducedLots:positive,lookback:positive.max(100),
  initialRecentMinor:z.array(integer).max(100),
  cappedIds:z.array(identifier).max(500),conditionalIds:z.array(identifier).max(500),
  resetBeforeDayIndices:z.array(integer.nonnegative()).max(32),
});
const comparison=z.strictObject({
  baselineId:strategyId,
  methods:z.array(z.strictObject({id:strategyId,artifactId:sha256})).min(2).max(6),
  extraCostPerLotMinor:z.array(integer.nonnegative()).min(1).max(128),
  sizing:recentSizing.optional(),
});
export const pairedSchema=z.strictObject({
  seed:singleSchema.shape.seed,blockLength:singleSchema.shape.blockLength,
  expectedSampleSha256:sha256.optional(),comparison,
});
export const strategyMonteCarloSchema=singleSchema.partial().extend({
  ...pairedSchema.shape,comparison:comparison.optional(),
}).superRefine((value,ctx)=>{
  const parsed=(value.comparison ? pairedSchema : singleSchema).safeParse(value);
  if (!parsed.success) for (const issue of parsed.error.issues)
    ctx.addIssue({code:"custom",path:issue.path,message:issue.message});
});

type Paired=z.infer<typeof pairedSchema>;
type Store=Pick<StrategyOutcomeStore,"get">;
type Book=Awaited<ReturnType<Store["get"]>>;
const pairedMethod="paired_utc_day_blocks_v1";
function checked(value:number) {
  if (!Number.isSafeInteger(value)) throw Error("simulation exceeds exact output range");
  return value;
}
const byId=(a:{id:string},b:{id:string})=>a.id<b.id?-1:a.id>b.id?1:0;

export async function alignOutcomeLedgers(methods:Paired["comparison"]["methods"],store:Store,signal?:AbortSignal) {
  const books:Book[]=[];
  for (const m of methods) {
    signal?.throwIfAborted();
    const data=await store.get(m.artifactId);
    if (hash(data)!==m.artifactId) throw Error("outcome hash mismatch");
    if (books.length && JSON.stringify(data.scope)!==JSON.stringify(books[0].scope))
      throw Error("incompatible comparison scope");
    books.push(data);
  }
  const {scope,trades}=books[0];
  const maps=books.map(b=>new Map(b.trades.map(t=>[t.id,t])));
  if (maps.some(m=>m.size!==trades.length)) throw Error("opportunity mismatch");
  const rows=trades.map(({id,signalMs})=>{
    const fills=maps.map(m=>{
      const t=m.get(id);
      if (!t || t.signalMs!==signalMs) throw Error("opportunity mismatch");
      return t.fill;
    });
    // Validate against the first actual entry even if the baseline declined.
    const ref=fills.find(f=>f!==null);
    if (ref && fills.some(f=>f && (f.entryMs!==ref.entryMs || f.direction!==ref.direction)))
      throw Error("incompatible entries");
    return {id,signalMs,entryMs:ref?.entryMs??signalMs,fills};
  }).sort((a,b)=>a.entryMs-b.entryMs || byId(a,b));
  const days:number[][]=[];
  let lastDay=-1;
  const exits=methods.map(()=>0);
  for (const [i,row] of rows.entries()) {
    const day=Math.floor(row.entryMs/86400000);
    if (lastDay!==day) {days.push([]);lastDay=day;}
    days.at(-1)!.push(i);
    row.fills.forEach((f,n)=>{
      if (!f) return;
      if (f.entryMs<exits[n]) throw Error("overlapping comparison trades");
      exits[n]=f.exitMs;
    });
  }
  return {scope,rows,days};
}

function preparePaths(data:Awaited<ReturnType<typeof alignOutcomeLedgers>>,input:Paired) {
  const {rows,days,scope}=data;
  const {sizing,methods}=input.comparison;
  const ids=new Set(rows.map(r=>r.id));
  for (const list of [sizing?.cappedIds??[],sizing?.conditionalIds??[]])
    if (list.length!==new Set(list).size || list.some(id=>!ids.has(id))) throw Error("invalid sizing IDs");
  const resets=new Set(sizing?.resetBeforeDayIndices);
  if (sizing && (sizing.reducedLots>sizing.normalLots || sizing.initialRecentMinor.length>sizing.lookback ||
      resets.size!==sizing.resetBeforeDayIndices.length || [...resets].some(i=>i>=days.length)))
    throw Error("invalid sizing or reset");
  const capped=new Set(sizing?.cappedIds),conditional=new Set(sizing?.conditionalIds);
  return methods.map((_,n)=>{
    const entries=rows.map(row=>{
      const f=row.fills[n];
      if (!f) return null;
      const lots=f.units/scope.lotUnits;
      if (sizing && f.netProfitMinor%lots!==0) throw Error("inexact per-lot net");
      return {net:f.netProfitMinor,lots,perLot:f.netProfitMinor/lots,
        capped:capped.has(row.id),conditional:conditional.has(row.id)};
    });
    return (order:number[],fees:number[])=>{
      const history=sizing?.initialRecentMinor.slice()??[];
      const initial=scope.initialBalanceMinor;
      let rolling=history.reduce((s,x)=>checked(s+x),0);
      let balance=initial,peak=initial,maxDD=0,maxDDPercent=0,streak=0,longest=0;
      let executed=0,extra=0,pos=0;
      for (let j=0;j<order.length;j++) {
        if (resets.has(j)) {history.length=0;rolling=0;}
        for (const index of days[order[j]]) {
          const entry=entries[index],fee=fees[pos++]??0;
          if (!entry || balance<=0) continue;
          let {lots,net}=entry;
          if (sizing) {
            lots=entry.capped || (entry.conditional && history.length===sizing.lookback && rolling<0)
              ? sizing.reducedLots : sizing.normalLots;
            net=checked(entry.perLot*lots);
          }
          const cost=checked(fee*lots);
          const profit=checked(net-cost);
          extra=checked(extra+cost);
          if (sizing) {
            if (history.length===sizing.lookback) rolling=checked(rolling-history.shift()!);
            history.push(profit);
            rolling=checked(rolling+profit);
          }
          balance=checked(balance+profit);
          peak=Math.max(peak,balance);
          const dd=checked(peak-balance);
          maxDD=Math.max(dd,maxDD);
          maxDDPercent=Math.max(maxDDPercent,dd/peak*100);
          streak=profit<0?streak+1:0;
          longest=Math.max(longest,streak);
          executed++;
        }
      }
      return {netProfitMinor:checked(balance-initial),maxDrawdownMinor:maxDD,maxDrawdownPercent:maxDDPercent,
        maxLosingStreak:longest,executed,extraCostMinor:extra};
    };
  });
}

export async function paired(input:Paired,store:Store,signal?:AbortSignal) {
  const {seed,blockLength}=input;
  const {baselineId,extraCostPerLotMinor:costs,sizing}=input.comparison;
  const methods=input.comparison.methods.slice().sort(byId);
  const base=methods.findIndex(m=>m.id===baselineId);
  if (base<0 || new Set(methods.map(m=>m.id)).size!==methods.length)
    throw Error("require unique method IDs and an explicit baseline");
  const sampleSha256=hash(methods);
  if (input.expectedSampleSha256 && input.expectedSampleSha256!==sampleSha256) throw Error("sample digest mismatch");
  const data=await alignOutcomeLedgers(methods,store,signal);
  const {days,scope}=data;
  if (blockLength>days.length) throw Error("block length exceeds trading days");
  const paths=preparePaths(data,{...input,comparison:{...input.comparison,methods}});
  const chronological=paths.map(path=>path(days.map((_,i)=>i),[]));
  const stats=paths.map(()=>({
    sole:0,tie:0,lower:0,sameDD:0,better:0,equal:0,below:0,
    values:{netProfitMinor:[],maxDrawdownMinor:[],maxDrawdownPercent:[],maxLosingStreak:[],executed:[],
      extraCostMinor:[],netDifferenceMinor:[],drawdownDifferenceMinor:[]} as Record<string,number[]>,
    trace:[] as number[][],
  }));
  // Independent streams keep the sampled days fixed when changing costs.
  const nextDay=createRandom(seed),nextCost=createRandom((seed^0x9e3779b9)>>>0);
  let tiedFirstCount=0,budget=40_000_000;
  for (let trial=0;trial<trialCount;trial++) {
    if (trial%100===0) {
      signal?.throwIfAborted();
      await yieldTurn(undefined,{signal});
    }
    const order:number[]=[],fees:number[]=[];
    while (order.length<days.length) {
      const start=Math.floor(nextDay()*days.length);
      for (let d=0;d<blockLength && order.length<days.length;d++) {
        const index=(start+d)%days.length;
        order.push(index);
        budget-=days[index].length*methods.length;
        if (budget<0) throw Error("paired simulation work limit exceeded");
        for (let i=0;i<days[index].length;i++) fees.push(costs[Math.floor(nextCost()*costs.length)]);
      }
    }
    const results=paths.map(path=>path(order,fees));
    const ref=results[base];
    const best=Math.max(...results.map(r=>r.netProfitMinor));
    const tie=results.filter(r=>r.netProfitMinor===best).length>1;
    if (tie) tiedFirstCount++;
    results.forEach((r,i)=>{
      const s=stats[i],v=s.values;
      if (r.netProfitMinor===best) { if (tie) s.tie++; else s.sole++; }
      if (r.netProfitMinor>ref.netProfitMinor) s.better++;
      if (r.netProfitMinor===ref.netProfitMinor) s.equal++;
      if (r.maxDrawdownMinor<ref.maxDrawdownMinor) s.lower++;
      if (r.maxDrawdownMinor===ref.maxDrawdownMinor) s.sameDD++;
      if (r.netProfitMinor<0) s.below++;
      for (const [key,value] of Object.entries(r)) v[key].push(value);
      v.netDifferenceMinor.push(checked(r.netProfitMinor-ref.netProfitMinor));
      v.drawdownDifferenceMinor.push(checked(r.maxDrawdownMinor-ref.maxDrawdownMinor));
      s.trace.push([r.netProfitMinor,r.maxDrawdownMinor,r.maxLosingStreak,r.executed]);
    });
  }
  const runSha256=hash({method:pairedMethod,trialCount,sampleSha256,seed,blockLength,baselineId,costs,sizing});
  return {method:pairedMethod,trialCount,seed,blockLength,sampleSha256,runSha256,scope,baselineId,
    tradingDays:days.length,opportunities:data.rows.length,tiedFirstCount,probabilityTiedFirst:tiedFirstCount/trialCount,
    results:stats.map((s,i)=>({...methods[i],chronological:chronological[i],trialSha256:hash(s.trace),
      distribution:Object.fromEntries(Object.entries(s.values).map(([k,v])=>[k,summarize(v)])),
      probabilitySoleFirst:s.sole/trialCount,probabilityTiedFirst:s.tie/trialCount,
      probabilityHigherNet:s.better/trialCount,probabilityEqualNet:s.equal/trialCount,
      probabilityLowerDrawdown:s.lower/trialCount,probabilityEqualDrawdown:s.sameDD/trialCount,
      probabilityEndingBelowInitial:s.below/trialCount}))};
}

export async function runStrategyMonteCarlo(raw:z.input<typeof strategyMonteCarloSchema>,signal?:AbortSignal,store?:Store) {
  const q=strategyMonteCarloSchema.parse(raw);
  if (!q.comparison) return single(singleSchema.parse(q),signal);
  if (!store) throw Error("comparison requires a local outcome store");
  return paired(pairedSchema.parse(q),store,signal);
}
