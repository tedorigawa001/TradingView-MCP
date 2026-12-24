#!/usr/bin/env node
import { parseArgs } from "node:util";
import { BacktestLedgerStore, TradePathStore, readBacktestLedgerFile } from "./backtestLedger.js";
import { isCliEntrypoint } from "./cliEntrypoint.js";
import { StrategyOutcomeStore } from "./strategyTradeDependence.js";

export async function importBacktestLedger(args: string[]) {
  const { values } = parseArgs({ args, options: {
    input: { type: "string" }, "confirm-local-import": { type: "boolean" }, "trade-paths": { type: "boolean" },
    "strategy-outcomes": {type:"boolean"},
  }, strict: true, allowPositionals: false });
  if (!values.input || !values["confirm-local-import"]) throw new Error("--input and --confirm-local-import are required");
  if (values["trade-paths"] && values["strategy-outcomes"]) throw Error("choose one ledger type");
  const body = await readBacktestLedgerFile(values.input);
  if (values["trade-paths"] || values["strategy-outcomes"]) {
    let input: unknown;
    try { input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); }
    catch { throw new Error(values["trade-paths"] ? "trade path input must be UTF-8 JSON" : "outcomes must be UTF-8 JSON"); }
    if (values["strategy-outcomes"]) return new StrategyOutcomeStore().register(input);
    return new TradePathStore().register(input);
  }
  return new BacktestLedgerStore().register(JSON.parse(body.toString("utf8")));
}

if (isCliEntrypoint(import.meta.url)) {
  importBacktestLedger(process.argv.slice(2)).then((result) => console.log(JSON.stringify(result)))
    .catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
