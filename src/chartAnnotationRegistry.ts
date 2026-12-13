import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { readRegularFile } from "./fsDurability.js";

/**
 * Ownership ledger for shapes this server drew on a chart.
 *
 * The registry is the only thing that can make a shape removable: cleanup intersects these ids
 * with what the chart actually holds, so a drawing the user made can never be deleted even if it
 * carries similar text. Shape ids can be reassigned right after creation, which is why callers
 * record the ids observed on the chart after the write, never the id the create call returned.
 */
export type ChartAnnotationEntry = {
  chart_key: string;
  symbol: string;
  timeframe: string;
  chart_index: number;
  analysis_id: string;
  signature: string;
  shape_ids: string[];
  created_at: string;
  updated_at: string;
};

export type ChartAnnotationRegistry = {
  schema_version: "1.0";
  entries: ChartAnnotationEntry[];
};

const MAX_ENTRIES = 50;

export const resolveChartAnnotationRegistryPath = (
  configuredPath: string | undefined = process.env.TRADINGVIEW_MCP_CHART_ANNOTATIONS_PATH,
): string =>
  configuredPath?.trim() || join(homedir(), ".tradingview-mcp", "chart-annotations.json");

export function chartAnnotationKey(symbol: string, timeframe: string, chartIndex: number): string {
  return `${chartIndex}|${symbol.toUpperCase()}|${timeframe}`;
}

function emptyRegistry(): ChartAnnotationRegistry {
  return { schema_version: "1.0", entries: [] };
}

function assertRegistry(value: unknown, path: string): ChartAnnotationRegistry {
  if (typeof value !== "object" || value === null) throw new Error(`chart annotation registry at ${path} is not an object`);
  const record = value as Record<string, unknown>;
  if (record.schema_version !== "1.0") throw new Error(`chart annotation registry at ${path} has an unsupported schema_version`);
  if (!Array.isArray(record.entries)) throw new Error(`chart annotation registry at ${path} has no entries array`);
  const entries = record.entries.map((raw, index) => {
    if (typeof raw !== "object" || raw === null) throw new Error(`chart annotation entry ${index} is not an object`);
    const entry = raw as Record<string, unknown>;
    for (const field of ["chart_key", "symbol", "timeframe", "analysis_id", "signature", "created_at", "updated_at"] as const) {
      if (typeof entry[field] !== "string" || entry[field] === "") {
        throw new Error(`chart annotation entry ${index} has an invalid ${field}`);
      }
    }
    if (!Number.isInteger(entry.chart_index) || (entry.chart_index as number) < 0) {
      throw new Error(`chart annotation entry ${index} has an invalid chart_index`);
    }
    if (!Array.isArray(entry.shape_ids) || entry.shape_ids.some((id) => typeof id !== "string" || id === "")) {
      throw new Error(`chart annotation entry ${index} has invalid shape_ids`);
    }
    return entry as unknown as ChartAnnotationEntry;
  });
  return { schema_version: "1.0", entries };
}

export async function readChartAnnotationRegistry(path = resolveChartAnnotationRegistryPath()): Promise<ChartAnnotationRegistry> {
  let text: string;
  try {
    text = (await readRegularFile(path, "chart annotation registry", 8 * 1024 * 1024)).toString("utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyRegistry();
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`chart annotation registry at ${path} is not valid JSON; refusing to overwrite it`);
  }
  return assertRegistry(parsed, path);
}

/** Temp file in the same directory, then rename: a crash leaves the old registry, never half of a new one. */
export async function writeChartAnnotationRegistry(
  registry: ChartAnnotationRegistry,
  path = resolveChartAnnotationRegistryPath(),
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(registry, null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

export function findChartAnnotationEntry(
  registry: ChartAnnotationRegistry,
  chartKey: string,
): ChartAnnotationEntry | null {
  return registry.entries.find((entry) => entry.chart_key === chartKey) ?? null;
}

/** One overlay per chart: writing a new entry replaces the previous one for that chart key. */
export function upsertChartAnnotationEntry(
  registry: ChartAnnotationRegistry,
  entry: ChartAnnotationEntry,
): ChartAnnotationRegistry {
  const entries = registry.entries.filter((existing) => existing.chart_key !== entry.chart_key);
  const next = [entry, ...entries]
    .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
    .slice(0, MAX_ENTRIES);
  return { schema_version: "1.0", entries: next };
}

export function removeChartAnnotationEntry(
  registry: ChartAnnotationRegistry,
  chartKey: string,
): ChartAnnotationRegistry {
  return { schema_version: "1.0", entries: registry.entries.filter((entry) => entry.chart_key !== chartKey) };
}
