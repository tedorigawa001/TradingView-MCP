import { prepareDeltaReplay, replayLedgerSchema } from "./strategyStress.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { join } from "node:path";
import { ImmutableLedgerStore, resolveBacktestLedgerDirectory } from "./backtestLedger.js";

const id = z.string().min(1).max(128);
const money = z.number().int().safe();
const timestamp = z.number().int().positive().max(253402300799999);
const scope = z.strictObject({
  symbol: id, currency: z.string().regex(/^[A-Z]{3}$/), moneyDecimals: money.min(0).max(8),
  initialBalanceMinor: money.positive(), fromMs: timestamp, toMs: timestamp,
});
const fill = z.strictObject({ id, entryMs: timestamp, exitMs: timestamp, netProfitMinor: money });
const side = z.strictObject({
  scope, sourceSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  complete: z.literal(true), closedTradeCount: z.number().int().min(0).max(500),
  trades: z.array(fill).max(500),
});
const relationship = z.enum(["paired", "replacement", "baseline_only", "candidate_only"]);
const link = z.strictObject({
  id, signalMs: timestamp, baselineId: id.nullable(), candidateId: id.nullable(),
  relationship, events: z.array(id).max(16),
});
const scenarios = ["all", "improvement_1", "improvement_3", "improvement_5",
  "profit_1", "profit_3", "profit_5", "custom"] as const;
type Scenario = typeof scenarios[number];
const utcDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value;
});
export const tradeDependenceSchema = z.strictObject({
  baseline: side, candidate: side, links: z.array(link).max(1000),
  exclude: z.strictObject({
    datesUtc: z.array(utcDay).max(32), events: z.array(id).max(32), opportunityIds: z.array(id).max(32),
  }).optional(),
  periodScenario: z.enum(scenarios).default("improvement_3"),
});
type Fill = z.infer<typeof fill>;
type Side = z.infer<typeof side>;
type Link = z.infer<typeof link>;
type Direction = "baseline" | "candidate";
type Pair = Link & { baseline: Fill | null; candidate: Fill | null; improvementMinor: number };
const directions = ["baseline","candidate"] as const;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0,10);
function exact(amount: bigint) {
  const result = Number(amount);
  if (!Number.isSafeInteger(result)) throw new Error("monetary result outside exact output range");
  return result;
}

function indexTrades(ledger: Side) {
  if (ledger.trades.length !== ledger.closedTradeCount) throw new Error("incomplete closed trade ledger");
  const rows = new Map<string, Fill>();
  for (const t of ledger.trades) {
    if (rows.has(t.id) || t.entryMs < ledger.scope.fromMs || t.exitMs < t.entryMs || t.exitMs >= ledger.scope.toMs)
      throw new Error("duplicate or out-of-window trade");
    rows.set(t.id, t);
  }
  return rows;
}

function pairLedgers(baseline: Side, candidate: Side, links: Link[]): Pair[] {
  if (JSON.stringify(baseline.scope) !== JSON.stringify(candidate.scope) || baseline.scope.fromMs >= baseline.scope.toMs)
    throw new Error("ledger scope mismatch or invalid window");
  const unmatched = { baseline: indexTrades(baseline), candidate: indexTrades(candidate) };
  const used = new Set<string>();
  const pairs = links.map(l => {
    if (used.has(l.id) || new Set(l.events).size !== l.events.length ||
        l.signalMs < baseline.scope.fromMs || l.signalMs >= baseline.scope.toMs)
      throw new Error("invalid opportunity");
    used.add(l.id);
    function take(which: Direction, tradeId: string | null) {
      if (tradeId === null) return null;
      const t = unmatched[which].get(tradeId);
      if (!t || t.entryMs < l.signalMs) throw new Error("unmatched, repeated or pre-signal trade");
      unmatched[which].delete(tradeId);
      return t;
    }
    const b = take("baseline", l.baselineId), c = take("candidate", l.candidateId);
    if (Boolean(b) !== (l.relationship !== "candidate_only") || Boolean(c) !== (l.relationship !== "baseline_only"))
      throw new Error("trade relationship contradicts supplied legs");
    return { ...l, baseline: b, candidate: c,
      improvementMinor: exact(BigInt(c?.netProfitMinor ?? 0) - BigInt(b?.netProfitMinor ?? 0)) };
  });
  if (unmatched.baseline.size || unmatched.candidate.size) throw new Error("incomplete opportunity mapping");
  return pairs;
}

// A bar timestamp cannot establish the order of fills within it.
function metrics(trades: Fill[]) {
  const byExit = new Map<number,bigint>();
  for (const t of trades) byExit.set(t.exitMs, (byExit.get(t.exitMs) ?? 0n) + BigInt(t.netProfitMinor));
  let net = 0n, peak = 0n, maxDD = 0n;
  for (const [, pnl] of [...byExit].sort(([a],[b]) => a-b)) {
    net += pnl;
    if (net > peak) peak = net;
    if (peak - net > maxDD) maxDD = peak - net;
  }
  return { trades: trades.length, netProfitMinor: exact(net), maxDrawdownMinor: exact(maxDD) };
}
function legs(pairs: Pair[], which: Direction) {
  return pairs.flatMap(p => p[which] ? [p[which]] : []);
}
function comparison(b: Fill[], c: Fill[]) {
  const baseline = metrics(b), candidate = metrics(c);
  return { baseline, candidate, improvementMinor: exact(BigInt(candidate.netProfitMinor) - BigInt(baseline.netProfitMinor)) };
}
function buckets(trades: Fill[], byHalf: boolean) {
  const groups = new Map<string,Fill[]>();
  for (const t of trades) {
    const day = dayOf(t.exitMs);
    const period = day.slice(0,4) + (byHalf ? (day.slice(5,7) <= "06" ? "-H1" : "-H2") : "");
    const group = groups.get(period) ?? [];
    group.push(t);
    groups.set(period, group);
  }
  return groups;
}

export function analyzeStrategyTradeDependence(raw: z.input<typeof tradeDependenceSchema>) {
  const data = tradeDependenceSchema.parse(raw);
  const pairs = pairLedgers(data.baseline, data.candidate, data.links);
  const tie = (a:Pair,b:Pair) => a.signalMs-b.signalMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const rank = (score:(p:Pair)=>number) => pairs.filter(p => score(p)>0)
    .sort((a,b) => score(b)-score(a) || tie(a,b));
  const gains = rank(p => p.improvementMinor);
  const profits = rank(p => p.candidate?.netProfitMinor ?? 0);
  const describe = (p: Pair) => ({
    opportunityId:p.id, signalMs:p.signalMs, relationship:p.relationship, events:p.events,
    baselineId:p.baselineId, candidateId:p.candidateId,
    baselineNetMinor:p.baseline?.netProfitMinor ?? null, candidateNetMinor:p.candidate?.netProfitMinor ?? null,
    improvementMinor:p.improvementMinor,
  });
  const removals = new Map<Scenario,Pair[]>([["all",[]]]);
  for (const n of [1,3,5] as const) {
    removals.set(`improvement_${n}`,gains.slice(0,n));
    removals.set(`profit_${n}`,profits.slice(0,n));
  }
  let unmatchedExclusions: { datesUtc: string[]; events: string[] } | null = null;
  if (data.exclude) {
    const {datesUtc, events, opportunityIds} = data.exclude;
    const available = new Set(pairs.map(p => p.id));
    const days = new Set(pairs.map(p => dayOf(p.signalMs)));
    const tags = new Set(pairs.flatMap(p => p.events));
    unmatchedExclusions = { datesUtc:datesUtc.filter(day => !days.has(day)), events:events.filter(tag => !tags.has(tag)) };
    if (opportunityIds.some(key => !available.has(key))) throw new Error("unknown requested opportunity");
    removals.set("custom",pairs.filter(p => datesUtc.includes(dayOf(p.signalMs)) ||
      p.events.some(e => events.includes(e)) || opportunityIds.includes(p.id)));
  }
  if (!removals.has(data.periodScenario)) throw new Error("custom period details require an exclusion");
  const original = comparison(legs(pairs,"baseline"),legs(pairs,"candidate"));
  const fullDelta = BigInt(original.improvementMinor);
  function retained(removed: Pair[]) {
    const ids = new Set(removed.map(p => p.id));
    return pairs.filter(p => !ids.has(p.id));
  }
  const results = [...removals].map(([scenario,removed]) => {
    const kept = retained(removed);
    const result = comparison(legs(kept,"baseline"),legs(kept,"candidate"));
    const removedImprovementMinor = exact(fullDelta - BigInt(result.improvementMinor));
    const capital = data.baseline.scope.initialBalanceMinor;
    return { scenario, excludedIds: removed.map(p => p.id), ...result, removedImprovementMinor,
      baselineReturnPct:result.baseline.netProfitMinor / capital * 100,
      candidateReturnPct:result.candidate.netProfitMinor / capital * 100,
      shareOfOriginalImprovementPct: fullDelta > 0n ? removedImprovementMinor / original.improvementMinor * 100 : null };
  });
  const selected = retained(removals.get(data.periodScenario)!);
  function periods(byHalf:boolean) {
    const [allB,allC] = directions.map(which => buckets(legs(pairs,which),byHalf));
    const [keptB,keptC] = directions.map(which => buckets(legs(selected,which),byHalf));
    return [...new Set([...allB.keys(),...allC.keys()])].sort().map(period => ({ period,
      all: comparison(allB.get(period) ?? [],allC.get(period) ?? []),
      retained: comparison(keptB.get(period) ?? [],keptC.get(period) ?? []),
    }));
  }
  const byRelationship = relationship.options.map(kind => {
    const group = pairs.filter(p => p.relationship === kind);
    return {relationship:kind, opportunities:group.length, ...comparison(legs(group,"baseline"),legs(group,"candidate"))};
  });
  return { method:"paired_booked_net_v1", scope:data.baseline.scope,
    baselineSourceSha256:data.baseline.sourceSha256, candidateSourceSha256:data.candidate.sourceSha256,
    analysisSha256:"sha256:"+createHash("sha256").update(JSON.stringify(data)).digest("hex"),
    byRelationship, results, unmatchedExclusions, periodScenario:data.periodScenario, years:periods(false), halfYears:periods(true),
    topImprovement:gains.slice(0,5).map(describe), topCandidateProfit:profits.slice(0,5).map(describe),
    replacements:pairs.filter(p=>p.relationship==="replacement").map(describe),
  };
}

// A row records an opportunity even when its policy explicitly declined to enter.
const outcomeFill = z.strictObject({
  direction:z.enum(["long","short"]), entryMs:timestamp, exitMs:timestamp,
  units:money.positive(), grossMinor:money, costMinor:money.nonnegative(), netProfitMinor:money,
});
const opportunity = z.strictObject({id,signalMs:timestamp,fill:outcomeFill.nullable()});
const outcomeLedger = z.strictObject({
  schemaVersion:z.literal("strategy-outcomes-v1"),
  scope:scope.extend({symbol:scope.shape.symbol.refine(s=>s.trim()===s),lotUnits:money.positive()}), sourceSha256:side.shape.sourceSha256,
  complete:z.literal(true), closedTradeCount:side.shape.closedTradeCount,
  netProfitMinor:money, trades:z.array(opportunity).min(1).max(500),
}).superRefine((book,ctx)=>{
  const fail=(message:string)=>ctx.addIssue({code:"custom",message});
  const {fromMs,toMs,lotUnits}=book.scope;
  let count=0, net=0n;
  const seen=new Set<string>();
  for (const {id,signalMs,fill} of book.trades) {
    if (seen.has(id) || !id.trim() || signalMs<fromMs || signalMs>=toMs) return fail("invalid or duplicate opportunity");
    seen.add(id);
    if (!fill) continue;
    if (fill.entryMs<signalMs || fill.exitMs<fill.entryMs || fill.exitMs>=toMs || fill.units%lotUnits ||
        BigInt(fill.grossMinor)-BigInt(fill.costMinor)!==BigInt(fill.netProfitMinor)) return fail("invalid outcome fill");
    count++;
    net+=BigInt(fill.netProfitMinor);
  }
  if (count!==book.closedTradeCount || net!==BigInt(book.netProfitMinor)) return fail("outcome totals mismatch");
});
type Book = z.infer<typeof outcomeLedger>;
type Opportunity = z.infer<typeof opportunity>;
export class StrategyOutcomeStore extends ImmutableLedgerStore<Book> {
  constructor(directory=join(resolveBacktestLedgerDirectory(),"strategy-outcomes")) {
    super(directory,outcomeLedger);
  }
}
const {offset:_offset,limit:_limit,...replayFields}=replayLedgerSchema.shape;
const replaySettings=z.strictObject(replayFields);
export const strategyDeltaSchema = z.strictObject({
  mode:z.enum(["booked","replay"]),
  baselineId:side.shape.sourceSha256.optional(),candidateId:side.shape.sourceSha256.optional(),
  baseline:replaySettings.optional(),candidate:replaySettings.optional(),
  offset:money.min(0).max(999).default(0),limit:money.min(1).max(50).default(20),
}).refine(q=>q.mode==="booked"
  ? !!q.baselineId && !!q.candidateId && !q.baseline && !q.candidate
  : !q.baselineId && !q.candidateId && !!q.baseline && !!q.candidate &&
    q.baseline.artifactId===q.candidate.artifactId &&
    (q.baseline.mode==="full")===(q.candidate.mode==="full") &&
    JSON.stringify(q.baseline.account)===JSON.stringify(q.candidate.account),
  "provide two outcome IDs or two replays of the same artifact, account and opportunity universe");

function amountAtUnits(f: NonNullable<Opportunity["fill"]>, units:number) {
  // Round each common-size leg to nearest minor unit, ties away from zero.
  const den=BigInt(f.units);
  const value=(BigInt(Math.abs(f.grossMinor))*BigInt(units)+den/2n)/den;
  return f.grossMinor<0 ? -value : value;
}
function attribute(a:Opportunity|undefined,b:Opportunity|undefined) {
  const x=a?.fill, y=b?.fill;
  const reason=!a ? "baseline_missing" : !b ? "candidate_missing" : a.signalMs!==b.signalMs ? "signal_time" :
    x && y && (x.direction!==y.direction || x.entryMs!==y.entryMs) ? "entry_conflict" : null;
  const kind:"paired"|"added"|"removed"|"skipped"|"unresolved"=reason ? "unresolved" : x ? y ? "paired" : "removed" : y ? "added" : "skipped";
  const before=BigInt(x?.netProfitMinor ?? 0), after=BigInt(y?.netProfitMinor ?? 0);
  const delta=exact(after-before);
  // Two independent views of the same delta. Never add the views together.
  const outcomeMinor={avoidedLoss:0,missedProfit:0,profitGain:0,extraLoss:0,added:0,removed:0,unresolved:0};
  const driverMinor={unitGross:0,quantity:0,costSaving:0,addedGross:0,removedGross:0,unresolved:0};
  if (reason) {
    outcomeMinor.unresolved=driverMinor.unresolved=delta;
  } else {
    driverMinor.costSaving=(x?.costMinor ?? 0)-(y?.costMinor ?? 0);
    if (x && y) {
      const loss=(after<0n ? after : 0n)-(before<0n ? before : 0n);
      const profit=(after>0n ? after : 0n)-(before>0n ? before : 0n);
      outcomeMinor[loss>0n ? "avoidedLoss" : "extraLoss"]=exact(loss);
      outcomeMinor[profit>0n ? "profitGain" : "missedProfit"]=exact(profit);
      const common=Math.min(x.units,y.units);
      const unit=amountAtUnits(y,common)-amountAtUnits(x,common);
      driverMinor.unitGross=exact(unit);
      driverMinor.quantity=exact(BigInt(y.grossMinor)-BigInt(x.grossMinor)-unit);
    } else if (y) {
      outcomeMinor.added=delta;
      driverMinor.addedGross=y.grossMinor;
    } else if (x) {
      outcomeMinor.removed=delta;
      driverMinor.removedGross=-x.grossMinor;
    }
  }
  for (const parts of [outcomeMinor,driverMinor])
    if (Object.values(parts).reduce((s,v)=>s+BigInt(v),0n)!==after-before) throw Error("unbalanced opportunity");
  const anchor=(a??b)!;
  return {id:anchor.id,signalMs:anchor.signalMs,kind,reason,baseline:x??null,candidate:y??null,
    quantityChange:reason ? null : (y?.units??0)-(x?.units??0),improvementMinor:delta,outcomeMinor,driverMinor};
}
type DeltaRow=ReturnType<typeof attribute>;

function sumComponents(rows:DeltaRow[], key:"outcomeMinor"|"driverMinor",expected:bigint) {
  const totals=new Map<string,bigint>();
  for (const row of rows) for (const [k,v] of Object.entries(row[key]))
    totals.set(k,(totals.get(k)??0n)+BigInt(v));
  if ([...totals.values()].reduce((a,b)=>a+b,0n)!==expected) throw Error("unbalanced ledger delta");
  return Object.fromEntries([...totals].map(([k,v])=>[k,exact(v)]));
}

function decompose(baseline:Book,candidate:Book) {
  if (JSON.stringify(baseline.scope)!==JSON.stringify(candidate.scope)) throw Error("outcome scope mismatch");
  const a=new Map(baseline.trades.map(t=>[t.id,t])), b=new Map(candidate.trades.map(t=>[t.id,t]));
  const rows=[...new Set([...a.keys(),...b.keys()])].map(key=>attribute(a.get(key),b.get(key)))
    .sort((x,y)=>x.signalMs-y.signalMs || (x.id<y.id?-1:1));
  const counts={paired:0,added:0,removed:0,skipped:0,unresolved:0};
  for (const row of rows) counts[row.kind]++;
  const diff=BigInt(candidate.netProfitMinor)-BigInt(baseline.netProfitMinor);
  const outcomeMinor=sumComponents(rows,"outcomeMinor",diff);
  const driverMinor=sumComponents(rows,"driverMinor",diff);
  return {status:counts.unresolved ? "unresolved" : "ok",counts,scope:baseline.scope,
    baselineNetMinor:baseline.netProfitMinor,candidateNetMinor:candidate.netProfitMinor,
    improvementMinor:exact(diff),outcomeMinor,driverMinor,residualMinor:0,rows};
}

function rankedExclusions(a:Book,b:Book,rows:DeltaRow[]) {
  function asSide(book:Book) {
    const {lotUnits,...scope}=book.scope;
    return {scope,complete:true as const,sourceSha256:book.sourceSha256,closedTradeCount:book.closedTradeCount,
      trades:book.trades.flatMap(({id,fill:f})=>f ? [{id,entryMs:f.entryMs,exitMs:f.exitMs,netProfitMinor:f.netProfitMinor}] : [])};
  }
  const dependence=analyzeStrategyTradeDependence({
    baseline:asSide(a),candidate:asSide(b),
    links:rows.filter(r=>r.kind!=="skipped").map(r=>({
      id:r.id,signalMs:r.signalMs,baselineId:r.baseline?r.id:null,candidateId:r.candidate?r.id:null,
      relationship:r.kind==="paired"?"paired":r.kind==="added"?"candidate_only":"baseline_only",events:[],
    })),
  });
  return dependence.results.filter(r=>r.scenario.startsWith("improvement_")).map(r=>({
    scenario:r.scenario,excludedIds:r.excludedIds,bookedImprovementMinor:r.improvementMinor,
  }));
}

function sha(value:unknown) {
  return "sha256:"+createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function replayPair(data:Parameters<typeof prepareDeltaReplay>[0],
  left:z.infer<typeof replayLedgerSchema>,right:z.infer<typeof replayLedgerSchema>) {
  const baseline=prepareDeltaReplay(data,left), candidate=prepareDeltaReplay(data,right);
  return (ids:string[])=>{
    const excluded=new Set(ids);
    return [baseline(excluded),candidate(excluded)] as const;
  };
}

export async function explainStrategyDelta(raw:z.input<typeof strategyDeltaSchema>,
  store:Pick<StrategyOutcomeStore,"get">,paths:Pick<import("./backtestLedger.js").TradePathStore,"get">) {
  const {offset,limit,...settings}=strategyDeltaSchema.parse(raw);
  let baseline:Book,candidate:Book;
  let rerun:ReturnType<typeof replayPair>|undefined;
  if (settings.mode==="booked") {
    baseline=await store.get(settings.baselineId!);
    candidate=await store.get(settings.candidateId!);
    if (sha(baseline)!==settings.baselineId || sha(candidate)!==settings.candidateId) throw Error("outcome hash mismatch");
  } else {
    const left=replayLedgerSchema.parse(settings.baseline),right=replayLedgerSchema.parse(settings.candidate);
    const data=await paths.get(left.artifactId);
    rerun=replayPair(data,left,right);
    const [a,b]=rerun([]);
    if (a.status==="held") return {...a,side:"baseline"};
    if (b.status==="held") return {...b,side:"candidate"};
    baseline=outcomeLedger.parse(a.book);
    candidate=outcomeLedger.parse(b.book);
  }
  const {rows,...result}=decompose(baseline,candidate);
  if (offset>=rows.length) throw Error("offset outside delta");
  const unresolvedIds=rows.filter(r=>r.kind==="unresolved").map(r=>r.id);
  // A missing counterpart invalidates ranking, even if its net happened to be zero.
  const exclusions=[];
  if (!unresolvedIds.length) for (const rank of rankedExclusions(baseline,candidate,rows)) {
    let replay=null;
    if (rerun) {
      const [a,b]=rerun(rank.excludedIds);
      if (a.status==="held") return {...a,side:"baseline",scenario:rank.scenario};
      if (b.status==="held") return {...b,side:"candidate",scenario:rank.scenario};
      replay={baselineNetMinor:a.book.netProfitMinor,candidateNetMinor:b.book.netProfitMinor,
        improvementMinor:exact(BigInt(b.book.netProfitMinor)-BigInt(a.book.netProfitMinor))};
    }
    exclusions.push({...rank,replay});
  }
  const method="opportunity_delta_v1";
  return {method,mode:settings.mode,runSha256:sha({method,settings}),...result,
    sources:{baseline:baseline.sourceSha256,candidate:candidate.sourceSha256},
    unresolvedIds,exclusions:unresolvedIds.length ? null : exclusions,
    total:rows.length,offset,nextOffset:offset+limit<rows.length ? offset+limit : null,rows:rows.slice(offset,offset+limit)};
}

// Parameter stability over the same immutable opportunity ledgers as explain_strategy_delta.
const label=z.string().min(1).max(64).refine(s=>s===s.trim());
const axis=z.strictObject({
  name:label,
  values:z.array(z.number().finite()).min(3).max(256)
    .refine(xs=>xs.every((x,i)=>!i || x>xs[i-1]),"axis must be strictly increasing"),
});
const period=z.strictObject({name:label,fromMs:money.positive(),toMs:money.positive()});
const exclusion=z.strictObject({name:label,ids:z.array(z.string().min(1).max(128)).min(1).max(32)});
const planSchema=z.strictObject({
  baselineId:side.shape.sourceSha256,x:axis,y:axis.optional(),
  criteria:z.strictObject({
    minTrades:money.min(1).max(500),minImprovementMinor:money,maxDrawdownIncreaseMinor:money,
    netJumpMinor:money.positive(),drawdownJumpMinor:money.positive(),
  }),
  periods:z.array(period).max(12).default([]),
  exclusions:z.array(exclusion).max(8).default([]),
});
const trialSchema=z.union([
  z.strictObject({index:money.nonnegative(),artifactId:side.shape.sourceSha256}),
  z.strictObject({index:money.nonnegative(),failure:label}),
]);
export const parameterStabilitySchema=z.strictObject({
  action:z.enum(["plan","analyze"]),plan:planSchema,expectedPlanSha256:side.shape.sourceSha256.optional(),
  trials:z.array(trialSchema).max(256).optional(),
  offset:money.min(0).max(255).optional(),limit:money.min(1).max(20).optional(),
}).refine(q=>q.action==="plan"
  ? q.trials===undefined && !q.expectedPlanSha256 && q.offset===undefined && q.limit===undefined
  : q.trials!==undefined && !!q.expectedPlanSha256,"plan first, then supply its hash and trials");

type Plan=z.infer<typeof planSchema>;
type Trial=z.infer<typeof trialSchema>;
type Metrics=ReturnType<typeof metrics>;
const method="parameter_stability_v1";


function validatePlan(plan:Plan,base:Book) {
  if (plan.y?.name===plan.x.name || plan.x.values.length*(plan.y?.values.length??1)>256)
    throw Error("duplicate axes or grid exceeds 256 cells");
  const names=new Set(["all"]);
  let end=base.scope.fromMs;
  for (const p of plan.periods) {
    if (names.has(p.name) || p.fromMs<end || p.fromMs>=p.toMs || p.toMs>base.scope.toMs)
      throw Error("duplicate, unordered or invalid period");
    names.add(p.name);
    end=p.toMs;
  }
  const known=new Set(base.trades.map(t=>t.id));
  for (const e of plan.exclusions) {
    if (names.has(e.name) || new Set(e.ids).size!==e.ids.length || e.ids.some(id=>!known.has(id)))
      throw Error("duplicate or unknown exclusion");
    names.add(e.name);
  }
}

// Compare signal cohorts. Skips must be explicit, even in periods with no fills.
function validateUniverse(base:Book,book:Book) {
  if (JSON.stringify(base.scope)!==JSON.stringify(book.scope)) throw Error("scope mismatch");
  const signals=new Map(book.trades.map(t=>[t.id,t]));
  if (base.trades.length!==signals.size || base.trades.some(t=>{
    const u=signals.get(t.id);
    return !u || t.signalMs!==u.signalMs || (t.fill && u.fill &&
      (t.fill.entryMs!==u.fill.entryMs || t.fill.direction!==u.fill.direction));
  })) throw Error("opportunity mismatch");
}

function summarize(book:Book,plan:Plan) {
  const filled=book.trades.flatMap(t=>t.fill?[{...t.fill,id:t.id,signalMs:t.signalMs}]:[]);
  return [
    metrics(filled),
    ...plan.periods.map(p=>metrics(filled.filter(t=>t.signalMs>=p.fromMs && t.signalMs<p.toMs))),
    ...plan.exclusions.map(e=>{
      const excluded=new Set(e.ids);
      return metrics(filled.filter(t=>!excluded.has(t.id)));
    }),
  ];
}

function compare(value:Metrics,ref:Metrics,c:Plan["criteria"]) {
  const improvementMinor=money.parse(value.netProfitMinor-ref.netProfitMinor);
  const drawdownIncreaseMinor=money.parse(value.maxDrawdownMinor-ref.maxDrawdownMinor);
  const pass=Math.min(value.trades,ref.trades)>=c.minTrades &&
    improvementMinor>=c.minImprovementMinor && drawdownIncreaseMinor<=c.maxDrawdownIncreaseMinor;
  return {...value,improvementMinor,drawdownIncreaseMinor,pass};
}
type Checks=ReturnType<typeof compare>[];
type Cell={status:"completed";artifactId:string;checks:Checks} |
  {status:"untried"} | {status:"failed";failure:string};

function average(values:number[]) {
  if (!values.length) return null;
  return Number(values.reduce((s,v)=>s+BigInt(v),0n))/values.length;
}

function neighborhood(index:number,cells:Cell[],plan:Plan) {
  const width=plan.x.values.length,height=plan.y?.values.length??1;
  const x=index%width,y=Math.floor(index/width),center=cells[index];
  const missing:number[]=[],jumps:number[]=[],near:Checks[]=[];
  const criteria=plan.criteria;
  let outside=0;
  for (const dy of height===1?[0]:[-1,0,1]) for (const dx of [-1,0,1]) {
    if (!dx && !dy) continue;
    if (x+dx<0 || x+dx>=width || y+dy<0 || y+dy>=height) { outside++; continue; }
    const i=index+dy*width+dx;
    const neighbor=cells[i];
    if (neighbor.status!=="completed") { missing.push(i); continue; }
    near.push(neighbor.checks);
    if (center.status!=="completed") continue;
    const a=center.checks[0],b=neighbor.checks[0];
    if (Math.abs(a.netProfitMinor-b.netProfitMinor)>=criteria.netJumpMinor ||
        Math.abs(a.maxDrawdownMinor-b.maxDrawdownMinor)>=criteria.drawdownJumpMinor) jumps.push(i);
  }
  const local=center.status==="completed"?[center.checks,...near]:[];
  const complete=local.length>0 && !outside && !missing.length && !jumps.length;
  const baseStable=complete && local.every(checks=>checks[0].pass);
  const split=1+plan.periods.length;
  const periodStable=baseStable && local.every(checks=>checks.slice(1,split).every(c=>c.pass));
  const exclusionStable=baseStable && local.every(checks=>checks.slice(split).every(c=>c.pass));
  return {index,x:plan.x.values[x],y:plan.y?.values[y]??null,...center,
    neighbors:{count:near.length,outside,missing,jumps,
      meanNetMinor:average(near.map(a=>a[0].netProfitMinor)),
      meanDrawdownMinor:average(near.map(a=>a[0].maxDrawdownMinor)),
      localMeanNetMinor:average(local.map(a=>a[0].netProfitMinor))},
    baseStable,periodStable,exclusionStable,stable:periodStable && exclusionStable};
}

// Keep disconnected runs separate. A rectangular envelope can include failed cells.
function ranges(indices:number[],width:number) {
  const result:{first:number;last:number}[]=[];
  for (const i of indices) {
    const last=result.at(-1);
    if (last && i%width && last.last+1===i) last.last=i;
    else result.push({first:i,last:i});
  }
  return result;
}

export async function analyzeParameterStability(raw:z.input<typeof parameterStabilitySchema>,
  store:Pick<StrategyOutcomeStore,"get">) {
  const {action,plan,expectedPlanSha256,trials,limit=10,offset=0}=parameterStabilitySchema.parse(raw);
  const width=plan.x.values.length,height=plan.y?.values.length??1,expectedTrials=width*height;
  const planSha256=sha({method,plan});
  if (action==="analyze" && expectedPlanSha256!==planSha256) throw Error("plan hash mismatch");
  const indexed=new Map<number,Trial>();
  for (const t of trials??[]) {
    if (t.index>=expectedTrials || indexed.has(t.index)) throw Error("duplicate or out-of-grid index");
    indexed.set(t.index,t);
  }
  if (offset>=expectedTrials) throw Error("offset outside grid");
  const load=async (id:string)=>{
    const data=await store.get(id);
    if (sha(data)!==id) throw Error("outcome hash mismatch");
    return data;
  };
  const base=await load(plan.baselineId);
  validatePlan(plan,base);
  const baseline=summarize(base,plan);
  const header={method,planSha256,expectedTrials,plan,scope:base.scope,
    scenarios:["all",...plan.periods.map(p=>p.name),...plan.exclusions.map(e=>e.name)],baseline};
  if (action==="plan") return header;

  const counts={expected:expectedTrials,completed:0,failed:0,untried:0};
  const cells:Cell[]=[];
  const cache=new Map<string,Checks>();
  for (let index=0;index<expectedTrials;index++) {
    const trial=indexed.get(index);
    if (!trial) { cells.push({status:"untried"});counts.untried++;continue; }
    if ("failure" in trial) { cells.push({status:"failed",failure:trial.failure});counts.failed++;continue; }
    let checks=cache.get(trial.artifactId);
    if (!checks) {
      const data=await load(trial.artifactId);
      validateUniverse(base,data);
      checks=summarize(data,plan).map((m,i)=>compare(m,baseline[i],plan.criteria));
      cache.set(trial.artifactId,checks);
    }
    cells.push({status:"completed",artifactId:trial.artifactId,checks});
    counts.completed++;
  }
  const rows=cells.map((_,i)=>neighborhood(i,cells,plan));
  const stableIndices=rows.filter(r=>r.stable).map(r=>r.index);
  function matrix<T>(get:(cell:Cell)=>T) {
    return Array.from({length:height},(_,i)=>cells.slice(i*width,(i+1)*width).map(get));
  }
  const heatmap={
    netMinor:matrix(c=>c.status==="completed"?c.checks[0].netProfitMinor:null),
    maxDrawdownMinor:matrix(c=>c.status==="completed"?c.checks[0].maxDrawdownMinor:null),
    status:matrix(c=>c.status),
  };
  const runSha256=sha({planSha256,trials:[...indexed.values()].sort((a,b)=>a.index-b.index)});
  return {...header,runSha256,counts,heatmap,stableIndices,stableRanges:ranges(stableIndices,width),
    offset,nextOffset:offset+limit<rows.length?offset+limit:null,rows:rows.slice(offset,offset+limit)};
}
