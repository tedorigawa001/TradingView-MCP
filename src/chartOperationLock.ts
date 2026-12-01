import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { link, lstat, mkdir, open, unlink, utimes } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { attemptLockFile, lockBeingReleased, noFollowFlag, nonBlockingFlag, posixModeEnforced } from "./fsDurability.js";

const LOCK_WAIT_MS = 30_000;
const OWNER_RECORD_BYTES = 64;
const MAX_RECOVERY_CLAIMS = 16;
// A holder refreshes its lock's modification time this often, so the time also bounds when a vanished owner was last alive.
const HEARTBEAT_MS = 15_000;
// Runtime.evaluate keeps running in TradingView after the process that sent it exits. The longest bounded evaluation
// (sweep_strategy_inputs: 600 s plus 10 s) must have settled before another process may drive the chart.
const ORPHAN_SETTLE_MS = 11 * 60_000;
const OWNER_RECORD = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) ([1-9]\d{0,9})\n$/i;

type Owner = { token: string; pid: number };
type Recovery = { kind: "retry" } | { kind: "wait"; reason: string; cause?: NodeJS.ErrnoException };

const sameEntry = (a: Stats, b: Stats) => a.isFile() && b.isFile() && a.dev === b.dev && a.ino === b.ino &&
  a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

async function readOwner(path: string, observed: Stats): Promise<{ owner: Owner | null; changed: boolean }> {
  if (!observed.isFile() || (typeof process.getuid === "function" && observed.uid !== process.getuid())) {
    throw new Error(`chart operation lock path is unsafe: ${path}`);
  }
  if (observed.size === 0 || observed.size > OWNER_RECORD_BYTES) return { owner: null, changed: false };
  const handle = await open(path, constants.O_RDONLY | noFollowFlag() | nonBlockingFlag());
  try {
    if (!sameEntry(await handle.stat(), observed)) return { owner: null, changed: true };
    const bytes = Buffer.alloc(observed.size);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== bytes.length || !sameEntry(await handle.stat(), observed)) return { owner: null, changed: true };
    // latin1 preserves invalid and high-bit bytes for the strict ASCII pattern to reject.
    const record = bytes.toString("latin1");
    const match = OWNER_RECORD.exec(record);
    const pid = Number(match?.[2]);
    return { owner: match && match[0] === record && pid <= 0x7fffffff ? { token: match[1], pid } : null, changed: false };
  } finally { await handle.close(); }
}

function checkProcess(pid: number): "absent" | "owner_identity_unconfirmed" | "owner_probe_unconfirmed" {
  try { process.kill(pid, 0); return "owner_identity_unconfirmed"; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH" ? "absent" : "owner_probe_unconfirmed"; }
}

async function removeIfPresent(path: string) {
  try { await unlink(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}

export const resolveChartOperationLockPath = (
  configuredPath = process.env.TRADINGVIEW_MCP_CHART_OPERATION_LOCK_PATH,
): string => configuredPath?.trim() || join(homedir(), ".tradingview-mcp", "chart-operation.lock");

/** Serializes all TradingView chart access across the MCP server and batch CLIs. */
export class ChartOperationLock {
  private readonly heartbeatMs: number;
  private readonly orphanSettleMs: number;

  /** `timing` is a test seam; production uses the defaults above. */
  constructor(
    private readonly filePath = resolveChartOperationLockPath(),
    timing: { heartbeatMs?: number; orphanSettleMs?: number } = {},
  ) {
    this.heartbeatMs = timing.heartbeatMs ?? HEARTBEAT_MS;
    this.orphanSettleMs = timing.orphanSettleMs ?? ORPHAN_SETTLE_MS;
  }

  private async ensureDirectory() {
    const directory = dirname(this.filePath);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (posixModeEnforced() && (stat.mode & 0o077) !== 0)) {
      throw new Error("chart operation lock directory is unsafe");
    }
    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
      throw new Error("chart operation lock directory must be owned by the current user");
    }
  }

  /** Claim one generation before unlinking it. A dead claimant can be superseded without replacing its name. */
  private async reclaimStaleLock(observed: Stats, deadline: number): Promise<Recovery> {
    try {
      const { owner, changed } = await readOwner(this.filePath, observed);
      if (changed) return { kind: "retry" };
      if (!owner) return { kind: "wait", reason: "owner_record_unconfirmed" };
      const verdict = checkProcess(owner.pid);
      if (verdict !== "absent") return { kind: "wait", reason: verdict };
      // A vanished owner's last page evaluation may still be running. Its last refresh bounds when it was alive.
      if (!(Date.now() - observed.mtimeMs >= this.orphanSettleMs)) return { kind: "wait", reason: "owner_exit_settling" };

      const directory = dirname(this.filePath);
      const token = randomUUID();
      const temporary = join(directory, `.${token}.chart-lock-staging`);
      const predecessors: string[] = [];
      let predecessor = "root";
      let staged = false;
      try {
        for (let depth = 0; depth < MAX_RECOVERY_CLAIMS && performance.now() < deadline; depth += 1) {
          const claim = join(directory, `.${owner.token}.chart-lock-recovery-${predecessor}`);
          const existing = await lstat(claim).catch((error) => {
            if (error.code === "ENOENT") return null;
            throw error;
          });
          if (existing) {
            const previous = await readOwner(claim, existing);
            if (previous.changed) return { kind: "retry" };
            if (!previous.owner || checkProcess(previous.owner.pid) !== "absent") {
              return { kind: "wait", reason: "recovery_claim_unconfirmed" };
            }
            predecessors.push(claim);
            predecessor = previous.owner.token;
            continue;
          }
          if (!staged) {
            if (!(await attemptLockFile(temporary, "chart operation recovery staging", `${token} ${process.pid}\n`)).taken) {
              throw new Error("chart operation recovery staging path already exists");
            }
            staged = true;
          }
          try {
            // Publish a complete record atomically. An interrupted staging write cannot block another claimant.
            await link(temporary, claim);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            return { kind: "retry" };
          }
          try {
            // Recheck after winning the claim. Other participants can take the main lock as soon as unlink returns.
            if (!sameEntry(await lstat(this.filePath), observed)) return { kind: "retry" };
            if (performance.now() >= deadline) return { kind: "wait", reason: "recovery_deadline" };
            const finalVerdict = checkProcess(owner.pid);
            if (finalVerdict !== "absent") return { kind: "wait", reason: finalVerdict };
            await unlink(this.filePath);
            // An ancestor must remain in place for as long as the original lock could still be reclaimed.
            for (const old of predecessors.reverse()) await removeIfPresent(old);
            return { kind: "retry" };
          } finally { await removeIfPresent(claim); }
        }
        return { kind: "wait", reason: performance.now() >= deadline ? "recovery_deadline" : "recovery_chain_limit" };
      } finally {
        if (staged) await removeIfPresent(temporary);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "retry" };
      if (lockBeingReleased(error)) return { kind: "wait", reason: "lock_release_unconfirmed", cause: error as NodeJS.ErrnoException };
      throw error;
    }
  }

  async acquire(): Promise<() => Promise<void>> {
    await this.ensureDirectory();
    const token = randomUUID();
    const deadline = performance.now() + LOCK_WAIT_MS;
    // The deadline is checked before every attempt but the first, an immediate retry included, and no two retries in a
    // row skip the sleep: a lock that kept vanishing or being recreated would otherwise be retried for good (BACKLOG
    // 102-39).
    let refusal: NodeJS.ErrnoException | null = null;
    let reason = "lock_contention";
    let retriedAtOnce = false;
    for (let attempted = false; ; attempted = true) {
      if (attempted && performance.now() >= deadline) {
        throw new Error(`timed out acquiring chart operation lock at ${this.filePath} (${reason})`, { cause: refusal ?? undefined });
      }
      const attempt = await attemptLockFile(this.filePath, "chart operation lock", `${token} ${process.pid}\n`);
      if (attempt.taken) {
        const heartbeat = this.startHeartbeat(token);
        return async () => {
          // Stop refreshing first: the release check below compares the lock's identity, times included.
          await heartbeat.stop();
          try {
            const before = await lstat(this.filePath);
            const { owner } = await readOwner(this.filePath, before);
            // The read handle is closed before the check and unlink (BACKLOG 102-39).
            if (owner?.token !== token || owner.pid !== process.pid || !sameEntry(await lstat(this.filePath), before)) {
              throw new Error("chart operation lock ownership was lost");
            }
            await unlink(this.filePath);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
        };
      }
      // Held by another process, or being deleted on Windows: waited for alike (BACKLOG 102-39).
      refusal = attempt.refusal;
      reason = refusal ? "lock_release_unconfirmed" : "lock_contention";
      let again = false;
      if (attempt.held) {
        const recovery = await this.reclaimStaleLock(attempt.held, deadline);
        if (recovery.kind === "retry") again = true;
        else {
          reason = recovery.reason;
          refusal = recovery.cause ?? refusal;
        }
      }
      if (again && !retriedAtOnce) {
        retriedAtOnce = true;
        continue;
      }
      retriedAtOnce = false;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  /** Refresh the held lock's modification time while it is still this holder's record. */
  private startHeartbeat(token: string) {
    let stopped = false;
    let pending: Promise<void> = Promise.resolve();
    const timer = setInterval(() => {
      pending = pending.then(async () => {
        if (stopped) return;
        try {
          const before = await lstat(this.filePath);
          const { owner } = await readOwner(this.filePath, before);
          if (stopped || owner?.token !== token || owner.pid !== process.pid) return;
          const now = new Date();
          await utimes(this.filePath, now, now);
        } catch {
          // A lost or unreadable lock is reported by the release check.
        }
      });
    }, this.heartbeatMs);
    timer.unref?.();
    return {
      stop: async () => {
        stopped = true;
        clearInterval(timer);
        await pending;
      },
    };
  }
}

/**
 * Runs chart operations one at a time in this process, each under the lock shared with the batch CLIs. The lock is held
 * until the operation settles, so an operation must end on its own: nothing here cuts it short, since releasing the lock
 * while it still drove the chart would let another process act on the same chart. A failed operation releases the lock
 * and lets the next one run.
 */
export class SerialOperationQueue {
  private tail: Promise<void> = Promise.resolve();
  constructor(private readonly lock: Pick<ChartOperationLock, "acquire">) {}

  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(async () => {
      const release = await this.lock.acquire();
      try { return await operation(); } finally { await release(); }
    });
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}
