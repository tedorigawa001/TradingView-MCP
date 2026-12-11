import { createHash } from "node:crypto";
import { z } from "zod";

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
