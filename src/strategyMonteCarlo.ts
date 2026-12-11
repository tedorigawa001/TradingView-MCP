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

export const strategyMonteCarloSchema = z.strictObject({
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

type Input = z.infer<typeof strategyMonteCarloSchema>;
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

export async function runStrategyMonteCarlo(raw: Input, signal?: AbortSignal) {
  const input = strategyMonteCarloSchema.parse(raw);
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
