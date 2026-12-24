#!/usr/bin/env node
import { parseArgs } from "node:util";
import { BacktestLedgerStore, TradePathStore, readBacktestLedgerFile } from "./backtestLedger.js";
import { isCliEntrypoint } from "./cliEntrypoint.js";

export async function importBacktestLedger(args: string[]) {
  const { values } = parseArgs({ args, options: {
    input: { type: "string" }, "confirm-local-import": { type: "boolean" }, "trade-paths": { type: "boolean" },
  }, strict: true, allowPositionals: false });
  if (!values.input || !values["confirm-local-import"]) throw new Error("--input and --confirm-local-import are required");
  const body = await readBacktestLedgerFile(values.input);
  if (values["trade-paths"]) {
    let input: unknown;
    try { input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); }
    catch { throw new Error("trade path input must be UTF-8 JSON"); }
    return new TradePathStore().register(input);
  }
  return new BacktestLedgerStore().register(JSON.parse(body.toString("utf8")));
}

if (isCliEntrypoint(import.meta.url)) {
  importBacktestLedger(process.argv.slice(2)).then((result) => console.log(JSON.stringify(result)))
    .catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
