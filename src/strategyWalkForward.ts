import { createHash } from "node:crypto";
import { z } from "zod";
import { alignOutcomeLedgers } from "./strategyMonteCarlo.js";
import type { StrategyOutcomeStore } from "./strategyTradeDependence.js";
import type { StrategyLedgerTrade, StrategyTradeLedger } from "./tradingview.js";
import { closedTradeEquityDrawdown } from "./closedTradeEquity.js";

export type WalkForwardMode = "anchored" | "rolling";
export type WalkForwardSelectionMetric = "expectancy" | "netProfit" | "profitFactor";

export interface StrategyWalkForwardFold {
  foldId: string;
  trainFrom: string;
  trainTo: string;
  testFrom: string;
  testTo: string;
}

export interface StrategyWalkForwardCandidate {
  candidateId: string;
  ledger: StrategyTradeLedger;
}

type FoldMetrics = {
  totalTrades: number;
  tradesWithProfit: number;
  expectancy: number | null;
  netProfit: number | null;
  profitFactor: number | null;
  winRate: number | null;
  maxClosedTradeEquityDrawdown: number | null;
  averageDurationMilliseconds: number | null;
  averageRunUp: number | null;
  averageDrawDown: number | null;
};

type WindowEvidence = {
  metrics: FoldMetrics;
  excluded: {
    openTrades: number;
    missingTimestamps: number;
    crossingStart: number;
    crossingEnd: number;
  };
  qualityIssues: string[];
};

function resolutionMilliseconds(resolution: string): number {
  const value = resolution.trim().toUpperCase();
  if (/^\d+$/.test(value)) return Number(value) * 60_000;
  const match = value.match(/^(\d*)([SHDW])$/);
  if (!match) throw new Error(`walk-forward does not support timeframe ${JSON.stringify(resolution)}`);
  const count = Number(match[1] || "1");
  const units: Record<string, number> = { S: 1_000, H: 3_600_000, D: 86_400_000, W: 604_800_000 };
  const unit = units[match[2]];
  if (unit === undefined) throw new Error(`walk-forward does not support timeframe ${JSON.stringify(resolution)}`);
  return count * unit;
}

function timestamp(value: string, name: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(`${name} must be a valid timestamp`);
  return parsed;
}

function average(values: Array<number | null>): number | null {
  const finite = values.filter((value): value is number => value !== null && Number.isFinite(value));
  return finite.length === 0 ? null : finite.reduce((sum, value) => sum + value, 0) / finite.length;
}

function metricsForTrades(trades: StrategyLedgerTrade[]): FoldMetrics {
  const profits = trades.map((trade) => trade.profit);
  const completeProfits = profits.every((value) => value !== null && Number.isFinite(value));
  const usableProfits = profits.filter((value): value is number => value !== null && Number.isFinite(value));
  const gains = usableProfits.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const losses = usableProfits.filter((value) => value < 0).reduce((sum, value) => sum + value, 0);
  // In exit order, as closed-trade equity is realized (BACKLOG 102-18); a window's trades all carry exit times.
  const maxDrawdown = completeProfits
    ? closedTradeEquityDrawdown(trades.map((trade) => ({ profit: trade.profit!, exitTime: trade.exit?.time ?? null, exitPrice: trade.exit?.price ?? null })))
    : null;
  return {
    totalTrades: trades.length,
    tradesWithProfit: usableProfits.length,
    expectancy: completeProfits && trades.length > 0 ? average(usableProfits) : null,
    netProfit: completeProfits && trades.length > 0
      ? usableProfits.reduce((sum, value) => sum + value, 0)
      : null,
    profitFactor: completeProfits && trades.length > 0 && losses < 0 ? gains / Math.abs(losses) : null,
    winRate: completeProfits && trades.length > 0
      ? usableProfits.filter((value) => value > 0).length / trades.length
      : null,
    maxClosedTradeEquityDrawdown: trades.length > 0 ? maxDrawdown : null,
    averageDurationMilliseconds: average(trades.map((trade) => trade.durationMilliseconds)),
    averageRunUp: average(trades.map((trade) => trade.runUp)),
    averageDrawDown: average(trades.map((trade) => trade.drawDown)),
  };
}

function evidenceForWindow(ledger: StrategyTradeLedger, from: number, to: number): {
  evidence: WindowEvidence;
  trades: StrategyLedgerTrade[];
} {
  const included: StrategyLedgerTrade[] = [];
  const excluded = { openTrades: 0, missingTimestamps: 0, crossingStart: 0, crossingEnd: 0 };
  for (const trade of ledger.trades) {
    if (trade.status !== "closed") {
      excluded.openTrades += 1;
      continue;
    }
    const entry = trade.entry?.time;
    const exit = trade.exit?.time;
    if (entry === null || entry === undefined || exit === null || exit === undefined) {
      excluded.missingTimestamps += 1;
      continue;
    }
    if (entry < from && exit >= from) excluded.crossingStart += 1;
    if (entry < to && exit >= to) excluded.crossingEnd += 1;
    if (entry >= from && exit < to) included.push(trade);
  }
  const metrics = metricsForTrades(included);
  const qualityIssues = [
    ...(excluded.missingTimestamps > 0 ? ["closed_trades_missing_timestamps"] : []),
    ...(metrics.totalTrades > metrics.tradesWithProfit ? ["included_trades_missing_profit"] : []),
    ...(metrics.totalTrades > 0 && metrics.profitFactor === null ? ["profit_factor_unavailable"] : []),
  ];
  return { evidence: { metrics, excluded, qualityIssues }, trades: included };
}

export function validateStrategyWalkForwardFolds(
  folds: StrategyWalkForwardFold[],
  mode: WalkForwardMode,
  timeframe: string,
  embargoBars: number,
) {
  if (folds.length < 2 || folds.length > 12) throw new Error("walk-forward requires 2 to 12 folds");
  if (!Number.isInteger(embargoBars) || embargoBars < 1 || embargoBars > 100) {
    throw new Error("embargoBars must be an integer from 1 to 100");
  }
  const embargoMs = resolutionMilliseconds(timeframe) * embargoBars;
  const seen = new Set<string>();
  const parsed = folds.map((fold, index) => {
    if (!/^[\w.:-]{1,80}$/.test(fold.foldId)) throw new Error(`invalid fold id at index ${index}`);
    if (seen.has(fold.foldId)) throw new Error(`duplicate fold id ${fold.foldId}`);
    seen.add(fold.foldId);
    const trainFrom = timestamp(fold.trainFrom, `${fold.foldId}.trainFrom`);
    const trainTo = timestamp(fold.trainTo, `${fold.foldId}.trainTo`);
    const testFrom = timestamp(fold.testFrom, `${fold.foldId}.testFrom`);
    const testTo = timestamp(fold.testTo, `${fold.foldId}.testTo`);
    if (!(trainFrom < trainTo && trainTo <= testFrom && testFrom < testTo)) {
      throw new Error(`${fold.foldId} must satisfy trainFrom < trainTo <= testFrom < testTo`);
    }
    if (testFrom - trainTo < embargoMs) {
      throw new Error(`${fold.foldId} does not provide ${embargoBars} embargo bars`);
    }
    return { ...fold, trainFromMs: trainFrom, trainToMs: trainTo, testFromMs: testFrom, testToMs: testTo };
  });
  for (let index = 1; index < parsed.length; index += 1) {
    const previous = parsed[index - 1];
    const current = parsed[index];
    if (current.testFromMs < previous.testToMs) throw new Error("walk-forward test windows must not overlap");
    if (current.trainToMs <= previous.trainToMs || current.testToMs <= previous.testToMs) {
      throw new Error("walk-forward folds must advance chronologically");
    }
    if (mode === "anchored" && current.trainFromMs !== parsed[0].trainFromMs) {
      throw new Error("anchored folds must share the same trainFrom");
    }
    if (mode === "rolling" && current.trainFromMs <= previous.trainFromMs) {
      throw new Error("rolling fold trainFrom values must advance");
    }
  }
  return { folds: parsed, embargoMilliseconds: embargoMs };
}

export function evaluateStrategyWalkForward(input: {
  candidates: StrategyWalkForwardCandidate[];
  folds: StrategyWalkForwardFold[];
  mode: WalkForwardMode;
  timeframe: string;
  embargoBars: number;
  minimumTrainTrades: number;
  minimumTestTrades: number;
  selectionMetric: WalkForwardSelectionMetric;
}) {
  const { folds, embargoMilliseconds } = validateStrategyWalkForwardFolds(
    input.folds,
    input.mode,
    input.timeframe,
    input.embargoBars,
  );
  if (input.candidates.length < 2 || input.candidates.length > 8) {
    throw new Error("walk-forward requires 2 to 8 candidates");
  }
  if (new Set(input.candidates.map((candidate) => candidate.candidateId)).size !== input.candidates.length) {
    throw new Error("walk-forward candidate ids must be unique");
  }
  const earliest = Math.min(...folds.map((fold) => fold.trainFromMs));
  const latest = Math.max(...folds.map((fold) => fold.testToMs));
  const blockers: string[] = [];
  for (const candidate of input.candidates) {
    const rangeFrom = candidate.ledger.dateRange?.from ? Date.parse(candidate.ledger.dateRange.from) : NaN;
    const rangeTo = candidate.ledger.dateRange?.to ? Date.parse(candidate.ledger.dateRange.to) : NaN;
    if (!Number.isFinite(rangeFrom) || !Number.isFinite(rangeTo) || rangeFrom > earliest || rangeTo < latest) {
      blockers.push(`${candidate.candidateId}:ledger_date_range_does_not_cover_folds`);
    }
    if (!candidate.ledger.complete) blockers.push(`${candidate.candidateId}:ledger_incomplete`);
    if (candidate.ledger.qualityIssues.length > 0 || candidate.ledger.countMatchesSummary === false) {
      blockers.push(`${candidate.candidateId}:ledger_quality_issues`);
    }
  }
  if (blockers.length > 0) {
    return {
      status: "not_evaluable" as const,
      methodologyVersion: "ledger_partition_v2",
      blockers: [...new Set(blockers)],
      folds: [],
      oosAggregate: null,
    };
  }

  const aggregateTrades: StrategyLedgerTrade[] = [];
  const foldResults = folds.map((fold) => {
    const train = input.candidates.map((candidate) => ({
      candidateId: candidate.candidateId,
      evidence: evidenceForWindow(candidate.ledger, fold.trainFromMs, fold.trainToMs).evidence,
    }));
    const eligible = train.filter(({ evidence }) =>
      evidence.metrics.totalTrades >= input.minimumTrainTrades &&
      evidence.qualityIssues.length === 0 &&
      evidence.metrics[input.selectionMetric] !== null &&
      Number.isFinite(evidence.metrics[input.selectionMetric]),
    );
    const best = eligible.length === 0
      ? null
      : Math.max(...eligible.map(({ evidence }) => evidence.metrics[input.selectionMetric] as number));
    const winners = best === null
      ? []
      : eligible.filter(({ evidence }) => Math.abs((evidence.metrics[input.selectionMetric] as number) - best) <= 1e-12);
    if (winners.length !== 1) {
      return {
        foldId: fold.foldId,
        trainWindow: { from: fold.trainFrom, to: fold.trainTo },
        embargoWindow: { from: fold.trainTo, to: fold.testFrom, bars: input.embargoBars },
        testWindow: { from: fold.testFrom, to: fold.testTo },
        train,
        selection: {
          status: winners.length === 0 ? "no_eligible_candidate" : "selection_tie",
          metric: input.selectionMetric,
          candidateId: null,
          value: best,
          tiedCandidateIds: winners.map((winner) => winner.candidateId),
        },
        test: null,
      };
    }
    const selected = input.candidates.find((candidate) => candidate.candidateId === winners[0].candidateId)!;
    const testWindow = evidenceForWindow(selected.ledger, fold.testFromMs, fold.testToMs);
    const test = testWindow.evidence;
    if (test.metrics.totalTrades >= input.minimumTestTrades && test.qualityIssues.length === 0) {
      aggregateTrades.push(...testWindow.trades);
    }
    return {
      foldId: fold.foldId,
      trainWindow: { from: fold.trainFrom, to: fold.trainTo },
      embargoWindow: { from: fold.trainTo, to: fold.testFrom, bars: input.embargoBars },
      testWindow: { from: fold.testFrom, to: fold.testTo },
      train,
      selection: {
        status: "selected",
        metric: input.selectionMetric,
        candidateId: selected.candidateId,
        value: best,
        tiedCandidateIds: [],
      },
      test: {
        candidateId: selected.candidateId,
        minimumTrades: input.minimumTestTrades,
        minimumTradesMet: test.metrics.totalTrades >= input.minimumTestTrades,
        evidence: test,
      },
    };
  });
  const selectedFolds = foldResults.filter((fold) => fold.selection.status === "selected");
  const evaluableTests = selectedFolds.filter((fold) => fold.test?.minimumTradesMet &&
    fold.test.evidence.qualityIssues.length === 0);
  return {
    status: evaluableTests.length === folds.length ? "complete" as const : "partial" as const,
    methodologyVersion: "ledger_partition_v2",
    mode: input.mode,
    embargoBars: input.embargoBars,
    embargoMilliseconds,
    selectionMetric: input.selectionMetric,
    minimumTrainTrades: input.minimumTrainTrades,
    minimumTestTrades: input.minimumTestTrades,
    blockers: [],
    folds: foldResults,
    oosAggregate: {
      evaluableFolds: evaluableTests.length,
      totalFolds: folds.length,
      metrics: metricsForTrades(aggregateTrades),
    },
  };
}

const int=z.number().int().safe();
const id=z.string().regex(/^[A-Za-z0-9_.-]{1,48}$/);
const digest=z.string().regex(/^sha256:[a-f0-9]{64}$/);
const tradeIds=z.array(z.string().min(1).max(128)).max(500);
const cost=z.strictObject({
  id,extraCostPerLotMinor:int.nonnegative(),slippagePerLotMinor:int.nonnegative(),
  initialRecentMinor:z.array(int).max(100).optional(),
});
export const localPlan=z.strictObject({
  candidates:z.array(z.strictObject({id,artifactId:digest,slippageIds:tradeIds.default([])})).min(2).max(8),
  baselineId:id,
  firstTestMs:int.positive().max(253402300799999),
  trainMonths:int.min(1).max(240),testMonths:int.min(1).max(60),foldCount:int.min(2).max(24),
  mode:z.enum(["rolling","anchored"]),embargoMinutes:int.min(0).max(525600),boundary:z.literal("flat"),
  minimumTrainTrades:int.min(1).max(500),minimumTestTrades:int.min(1).max(500),
  selectionMetric:z.enum(["netProfit","expectancy","profitFactor"]),
  tiePriority:z.array(id).min(2).max(8).optional(),
  costs:z.array(cost).min(1).max(48),
  sizing:z.strictObject({
    normalLots:int.positive(),reducedLots:int.positive(),lookback:int.min(1).max(100),
    cappedIds:tradeIds,conditionalIds:tradeIds,resetBeforeIds:tradeIds,
  }).optional(),
});
export const localWalkForwardSchema=z.strictObject({
  action:z.enum(["plan","evaluate"]),plan:localPlan,expectedPlanSha256:digest.optional(),
  costIndex:int.min(0).max(47).optional(),includeTrades:z.boolean().optional(),offset:int.min(0).max(499).optional(),
}).refine(q=>q.action==="plan"
  ? !q.expectedPlanSha256 && q.costIndex===undefined && q.includeTrades===undefined && q.offset===undefined
  : !!q.expectedPlanSha256 && (q.offset===undefined || q.includeTrades),
  "preview plan first, then supply its hash to evaluate");

type LocalPlan=z.infer<typeof localPlan>;
type LocalRow=Awaited<ReturnType<typeof alignOutcomeLedgers>>["rows"][number];
type LocalCost=z.infer<typeof cost>;
type Posted={id:string;exitMs:number;units:number;netProfitMinor:number;extraCostMinor:number};

function exact(n:bigint) {
  const value=Number(n);
  if (!Number.isSafeInteger(value)) throw Error("walk-forward amount outside safe range");
  return value;
}

function localWindows(p:LocalPlan) {
  const d=new Date(p.firstTestMs);
  const month=(i:number)=>Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+i,1);
  if (month(0)!==p.firstTestMs) throw Error("firstTestMs must be a UTC month start");
  return Array.from({length:p.foldCount},(_,index)=>{
    const shift=index*p.testMonths;
    const trainFromMs=month((p.mode==="rolling"?shift:0)-p.trainMonths);
    const testFromMs=month(shift),testToMs=month(shift+p.testMonths);
    const trainToMs=testFromMs-p.embargoMinutes*60000;
    if (trainFromMs>=trainToMs || !Number.isSafeInteger(testToMs)) throw Error("invalid walk-forward window");
    return {index,trainFromMs,trainToMs,testFromMs,testToMs};
  });
}

function validateLocalSettings(p:LocalPlan,rows:LocalRow[]) {
  const ids=new Set(rows.map(r=>r.id)), candidates=new Set(p.candidates.map(c=>c.id));
  if (candidates.size!==p.candidates.length || !candidates.has(p.baselineId) ||
      new Set(p.costs.map(c=>c.id)).size!==p.costs.length) throw Error("duplicate ID or missing baseline");
  const priority=p.tiePriority;
  if (priority && (priority.length!==candidates.size || new Set(priority).size!==priority.length ||
      priority.some(k=>!candidates.has(k)))) throw Error("tiePriority must list each candidate once");
  const s=p.sizing;
  if (s && s.normalLots<s.reducedLots) throw Error("invalid lot reduction");
  for (const c of p.costs) {
    if (c.initialRecentMinor && (!s || c.initialRecentMinor.length>s.lookback))
      throw Error("invalid initial history");
  }
  const lists=p.candidates.map(c=>c.slippageIds);
  if (s) lists.push(s.cappedIds,s.conditionalIds,s.resetBeforeIds);
  for (const list of lists)
    if (new Set(list).size!==list.length || list.some(k=>!ids.has(k))) throw Error("duplicate or unknown opportunity");
}

// A fresh state per training window. Each fixed method and the switching
// portfolio keep their own history throughout the contiguous test windows.
function postingFunction(p:LocalPlan,c:LocalCost,lotUnits:number) {
  const s=p.sizing;
  const capped=new Set(s?.cappedIds),conditional=new Set(s?.conditionalIds),reset=new Set(s?.resetBeforeIds);
  const slippage=p.candidates.map(candidate=>new Set(candidate.slippageIds));
  return (rows:LocalRow[],index:number,history:bigint[])=>{
    const posted:Posted[]=[];
    for (const row of rows) {
      if (reset.has(row.id)) history.length=0;
      const fill=row.fills[index];
      if (!fill) continue;
      let lots=fill.units/lotUnits;
      let net=BigInt(fill.netProfitMinor);
      if (s) {
        if (net%BigInt(lots)!==0n) throw Error("inexact per-lot net");
        const unit=net/BigInt(lots);
        const reduce=capped.has(row.id) || (conditional.has(row.id) &&
          history.length===s.lookback && history.reduce((a,b)=>a+b,0n)<0n);
        lots=reduce?s.reducedLots:s.normalLots;
        net=unit*BigInt(lots);
      }
      const extra=BigInt(lots)*(BigInt(c.extraCostPerLotMinor)+
        (slippage[index].has(row.id)?BigInt(c.slippagePerLotMinor):0n));
      net-=extra;
      if (s) {
        history.push(net);
        if (history.length>s.lookback) history.shift();
      }
      posted.push({id:row.id,exitMs:fill.exitMs,netProfitMinor:exact(net),
        units:exact(BigInt(lots)*BigInt(lotUnits)),extraCostMinor:exact(extra)});
    }
    return posted;
  };
}

function localMetrics(rows:Posted[]) {
  let net=0n,peak=0n,dd=0n,gains=0n,losses=0n,extra=0n;
  for (const row of rows) {
    const x=BigInt(row.netProfitMinor);
    net+=x;
    if (net>peak) peak=net;
    if (peak-net>dd) dd=peak-net;
    if (x>0n) gains+=x; else losses-=x;
    extra+=BigInt(row.extraCostMinor);
  }
  return {trades:rows.length,netProfitMinor:exact(net),maxDrawdownMinor:exact(dd),
    gainsMinor:exact(gains),lossesMinor:exact(losses),extraCostMinor:exact(extra)};
}
type Score=ReturnType<typeof localMetrics>;

function rankLocal(scores:Score[],p:LocalPlan) {
  // Cross-multiply rather than rank by rounded PF or expectancy.
  const ratio=(x:Score)=>p.selectionMetric==="profitFactor"
    ? [BigInt(x.gainsMinor),BigInt(x.lossesMinor)]
    : [BigInt(x.netProfitMinor),BigInt(p.selectionMetric==="expectancy"?x.trades:1)];
  function compare(a:Score,b:Score) {
    const [n,d]=ratio(a),[m,e]=ratio(b);
    const diff=n*e-m*d;
    return diff>0n?-1:diff<0n?1:a.maxDrawdownMinor-b.maxDrawdownMinor;
  }
  const best=scores.slice().sort(compare)[0];
  const tied=scores.flatMap((s,i)=>compare(s,best)===0?[p.candidates[i].id]:[]);
  return p.tiePriority ? p.tiePriority.filter(k=>tied.includes(k)) : tied;
}

export async function localWalkForward(raw:z.input<typeof localWalkForwardSchema>,
  store:Pick<StrategyOutcomeStore,"get">,signal?:AbortSignal,fullRecord=false) {
  const {action,plan:p,expectedPlanSha256,costIndex=0,includeTrades,offset=0}=localWalkForwardSchema.parse(raw);
  const method="local_walk_forward_v1";
  p.candidates.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const hash=(v:unknown)=>"sha256:"+createHash("sha256").update(JSON.stringify(v)).digest("hex");
  const planSha256=hash({method,plan:p});
  if (action==="evaluate" && planSha256!==expectedPlanSha256) throw Error("plan hash mismatch");
  const cost=p.costs[costIndex];
  if (!cost) throw Error("unknown cost index");
  const windows=localWindows(p);
  const {scope,rows}=await alignOutcomeLedgers(p.candidates,store,signal);
  validateLocalSettings(p,rows);
  const header={method,planSha256,scope,windows,costCount:p.costs.length};
  const hold=(reason:string,fold?:number,id?:string)=>({...header,status:"held",reason,fold,id});
  if (windows[0].trainFromMs<scope.fromMs || windows.at(-1)!.testToMs>scope.toMs)
    return hold("incomplete_coverage");
  for (const w of windows) {
    const edges=[w.trainFromMs,w.trainToMs,w.testFromMs,w.testToMs];
    for (const row of rows) {
      if (edges.some(edge=>row.signalMs<edge && row.fills.some(f=>f && f.exitMs>=edge)))
        return hold("crossing_boundary",w.index,row.id);
    }
  }
  if (action==="plan") return {...header,status:"planned",dryRun:true,plan:p};
  const post=postingFunction(p,cost,scope.lotUnits);
  const baseline=p.candidates.findIndex(c=>c.id===p.baselineId);
  const picks=[];
  // Finish all selections from training alone before constructing any portfolios.
  for (const w of windows) {
    const is=rows.filter(r=>r.entryMs>=w.trainFromMs && r.entryMs<w.trainToMs);
    const scores=p.candidates.map((_,i)=>localMetrics(post(is,i,[])));
    if (scores.some(s=>s.trades<p.minimumTrainTrades)) return hold("insufficient_train",w.index);
    if (p.selectionMetric==="profitFactor" && scores.some(s=>!s.lossesMinor))
      return hold("profit_factor_unavailable",w.index);
    const ties=rankLocal(scores,p);
    if (ties.length>1 && !p.tiePriority) return hold("training_tie",w.index);
    const train=scores.map((s,i)=>({id:p.candidates[i].id,...s}));
    picks.push({train,ties,pick:ties[0]});
  }
  const names=p.candidates.map(c=>c.id);
  const tracks=[...names,null].map(()=>({history:(cost.initialRecentMinor??[]).map(n=>BigInt(n)),all:[] as Posted[]}));
  const summarize=(series:Posted[][])=>{
    const scores=series.map(localMetrics);
    const result=scores.map((s,i)=>({...s,vsBaselineMinor:exact(BigInt(s.netProfitMinor)-BigInt(scores[baseline].netProfitMinor))}));
    return {fixed:names.map((id,i)=>({id,...result[i]})),selected:result[names.length]};
  };
  const folds=[],trades=[];
  for (const w of windows) {
    const choice=picks[w.index];
    const test=rows.filter(r=>r.entryMs>=w.testFromMs && r.entryMs<w.testToMs);
    const series=tracks.map((track,i)=>{
      const posted=post(test,i===names.length?names.indexOf(choice.pick):i,track.history);
      track.all.push(...posted);
      return posted;
    });
    if (series.some(items=>items.length<p.minimumTestTrades)) return hold("insufficient_test",w.index);
    folds.push({index:w.index,...choice,...summarize(series)});
    if (includeTrades) {
      const byId=series.map(items=>new Map(items.map(item=>[item.id,item])));
      for (const r of test) trades.push({id:r.id,index:w.index,pick:choice.pick,
        fixed:names.map((_,i)=>byId[i].get(r.id)??null),selected:byId[names.length].get(r.id)??null});
    }
  }
  if (includeTrades && offset>=trades.length) throw Error("offset outside test opportunities");
  const details=fullRecord ? {trades} : includeTrades ? {trades:trades.slice(offset,offset+50),offset,
    nextOffset:offset+50<trades.length?offset+50:null,total:trades.length} : {};
  return {...header,dryRun:false,status:"complete",runSha256:hash({planSha256,costIndex}),
    costIndex,nextCostIndex:costIndex+1<p.costs.length?costIndex+1:null,
    scenario:{cost,folds,...summarize(tracks.map(t=>t.all)),...details}};
}
