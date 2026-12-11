import { createHash } from "node:crypto";
import { z } from "zod";

const label = z.string().trim().min(1).max(128);
const money = z.number().int().safe();
const time = z.number().int().positive().max(253402300799999);
const count = z.number().int().min(0).max(500);
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const direction = z.enum(["long", "short"]);
const scope = z.strictObject({
  symbol: label, currency: z.string().regex(/^[A-Z]{3}$/),
  moneyDecimals: z.number().int().min(0).max(8), fromMs: time, toMs: time,
});
const fill = z.strictObject({ tradeId: label, entryMs: time, exitMs: time, netProfitMinor: money });
const outcome = z.discriminatedUnion("status", [
  fill.extend({
    status: z.literal("closed"),
    mfeMinor: money.nonnegative().nullable(), maeMinor: money.nonnegative().nullable(),
  }),
  z.strictObject({ status: z.literal("skipped") }),
]);
const opportunity = z.strictObject({
  id: label, signalMs: time, direction, labelsAsOfMs: time,
  engine: label.nullable(), votes: z.array(label).max(16).nullable(), regime: label.nullable(), outcome,
});
const referenceTrade = fill.extend({ opportunityId: label, signalMs: time, direction });
export const strategyContributionSchema = z.strictObject({
  sample: z.strictObject({
    scope, sourceSha256: sha, complete: z.literal(true),
    opportunityCount: count, closedTradeCount: count, opportunities: z.array(opportunity).max(500),
  }),
  skippedComparison: z.strictObject({ scope, sourceSha256: sha, trades: z.array(referenceTrade).max(500) }).optional(),
});
type Input = z.infer<typeof strategyContributionSchema>;
type Opportunity = z.infer<typeof opportunity>;
type Reference = z.infer<typeof referenceTrade>;
type Row = { opportunity: Opportunity; comparison?: Reference };

function checkFill(t: z.infer<typeof fill>, signal: number, end: number) {
  if (t.entryMs < signal || t.exitMs < t.entryMs || t.exitMs >= end)
    throw new Error("invalid or out-of-window fill times");
}

function matchRows({ sample, skippedComparison }: Input): Row[] {
  const { fromMs, toMs } = sample.scope;
  const opportunities = new Map<string, Opportunity>();
  const tradeIds = new Set<string>();
  if (fromMs >= toMs || sample.opportunities.length !== sample.opportunityCount)
    throw new Error("invalid window or incomplete opportunities");
  for (const o of sample.opportunities) {
    if (opportunities.has(o.id) || o.signalMs < fromMs || o.signalMs >= toMs || o.labelsAsOfMs > o.signalMs)
      throw new Error("duplicate opportunity, invalid signal time or future labels");
    if (o.votes && new Set(o.votes).size !== o.votes.length) throw new Error("duplicate vote");
    if (o.engine !== null && o.votes !== null && !o.votes.includes(o.engine))
      throw new Error("attributed engine missing from supporting votes");
    opportunities.set(o.id, o);
    if (o.outcome.status === "closed") {
      checkFill(o.outcome, o.signalMs, toMs);
      if (tradeIds.has(o.outcome.tradeId)) throw new Error("duplicate closed trade");
      tradeIds.add(o.outcome.tradeId);
    }
  }
  if (tradeIds.size !== sample.closedTradeCount) throw new Error("incomplete closed trade count");

  const comparisons = new Map<string, Reference>();
  if (skippedComparison) {
    if (JSON.stringify(skippedComparison.scope) !== JSON.stringify(sample.scope)) throw new Error("comparison scope mismatch");
    const comparisonIds = new Set<string>();
    for (const t of skippedComparison.trades) {
      const o = opportunities.get(t.opportunityId);
      if (o?.outcome.status !== "skipped" || o.signalMs !== t.signalMs || o.direction !== t.direction ||
          comparisons.has(t.opportunityId) || comparisonIds.has(t.tradeId))
        throw new Error("unmatched or repeated skipped comparison");
      checkFill(t, o.signalMs, toMs);
      comparisons.set(o.id, t);
      comparisonIds.add(t.tradeId);
    }
  }
  return [...opportunities.values()].map(o => ({ opportunity: o, comparison: comparisons.get(o.id) }));
}

function exact(amount: bigint) {
  const value = Number(amount);
  if (!Number.isSafeInteger(value)) throw new Error("monetary total exceeds exact output range");
  return value;
}

function summarize(rows: Row[]) {
  let closed = 0, wins = 0, skipped = 0, matched = 0, mfeCount = 0, maeCount = 0;
  let net = 0n, mfe = 0n, mae = 0n, netWithMfe = 0n, avoidedLoss = 0n, missedProfit = 0n;
  for (const { opportunity, comparison } of rows) {
    const result = opportunity.outcome;
    if (result.status === "skipped") {
      skipped++;
      if (comparison) {
        matched++;
        const pnl = BigInt(comparison.netProfitMinor);
        if (pnl < 0n) avoidedLoss -= pnl;
        else missedProfit += pnl;
      }
      continue;
    }
    closed++;
    const pnl = BigInt(result.netProfitMinor);
    net += pnl;
    if (pnl > 0n) wins++;
    if (result.mfeMinor !== null) {
      mfeCount++;
      mfe += BigInt(result.mfeMinor);
      netWithMfe += pnl;
    }
    if (result.maeMinor !== null) {
      maeCount++;
      mae += BigInt(result.maeMinor);
    }
  }
  return {
    opportunities: rows.length, closed, wins, netProfitMinor: exact(net),
    winRatePct: closed ? 100 * wins / closed : null,
    excursions: {
      mfeCount, maeCount, meanMfeMinor: mfeCount ? exact(mfe) / mfeCount : null,
      meanMaeMinor: maeCount ? exact(mae) / maeCount : null,
      measuredMfeMinor: mfeCount ? exact(mfe) : null, netOnMfeRowsMinor: mfeCount ? exact(netWithMfe) : null,
      capturePct: mfe > 0n ? 100 * exact(netWithMfe) / exact(mfe) : null,
    },
    skips: {
      skipped, matched, unmatched: skipped - matched,
      avoidedLossMinor: matched ? exact(avoidedLoss) : null, missedProfitMinor: matched ? exact(missedProfit) : null,
      netImpactOnMatchedMinor: matched ? exact(avoidedLoss - missedProfit) : null,
    },
  };
}

function engineKey(o: Opportunity) {
  const engine = o.engine ?? (o.votes?.length === 1 ? o.votes[0] : null);
  if (engine !== null) return { kind: "engine", engine };
  return { kind: o.votes && o.votes.length > 1 ? "shared" : "unknown", engine: null };
}

function group<K>(rows: Row[], keyFor: (o: Opportunity) => K) {
  const groups = new Map<string, { key: K; members: Row[] }>();
  for (const row of rows) {
    const key = keyFor(row.opportunity);
    const id = JSON.stringify(key);
    let bucket = groups.get(id);
    if (!bucket) {
      if (groups.size >= 64) throw new Error("more than 64 groups in one dimension");
      bucket = { key, members: [] };
      groups.set(id, bucket);
    }
    bucket.members.push(row);
  }
  return [...groups.keys()].sort().map(id => {
    const { key, members } = groups.get(id)!;
    return { key, ...summarize(members) };
  });
}

export function analyzeStrategyContribution(raw: z.input<typeof strategyContributionSchema>) {
  const input = strategyContributionSchema.parse(raw);
  const rows = matchRows(input);
  const method = "exclusive_opportunity_contribution_v1";
  const runSha256 = "sha256:" + createHash("sha256").update(JSON.stringify([method, input])).digest("hex");
  return {
    method, runSha256, scope: input.sample.scope, sourceSha256: input.sample.sourceSha256,
    comparisonSourceSha256: input.skippedComparison?.sourceSha256 ?? null, total: summarize(rows),
    byEngine: group(rows, engineKey), byVotes: group(rows, o => o.votes && [...o.votes].sort()),
    byRegime: group(rows, o => o.regime),
  };
}
