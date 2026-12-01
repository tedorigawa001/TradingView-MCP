import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { lstat, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChartOperationLock } from "../../build/chartOperationLock.js";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "chart-operation-lock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, path: join(directory, "chart.lock") };
}

const ownerToken = "00000000-0000-4000-8000-000000000001";
const recoveryToken = "00000000-0000-4000-8000-000000000002";

async function exitedPid() {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  const [code] = await once(child, "exit");
  assert.equal(code, 0);
  assert.throws(() => process.kill(child.pid, 0), { code: "ESRCH" });
  return child.pid;
}

test("chart operation lock hands ownership to a waiting process only after release", async (t) => {
  const { path } = await fixture(t);
  const first = new ChartOperationLock(path);
  const second = new ChartOperationLock(path);
  const releaseFirst = await first.acquire();
  let acquiredSecond = false;
  const secondAttempt = second.acquire().then((release) => {
    acquiredSecond = true;
    return release;
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(acquiredSecond, false);
  await releaseFirst();
  const releaseSecond = await secondAttempt;
  assert.equal(acquiredSecond, true);
  await releaseSecond();
});

test("keeps a vanished owner's recent lock while its last page evaluation may still run", async (t) => {
  const { path } = await fixture(t);
  const pid = await exitedPid();
  const stale = `${ownerToken} ${pid}\n`;
  await writeFile(path, stale, { mode: 0o600 });
  expireAfterFirstWait(t);
  await assert.rejects(new ChartOperationLock(path).acquire(), /owner_exit_settling/);
  assert.equal(await readFile(path, "utf8"), stale);
});

test("recovers a vanished owner's lock once its last refresh is older than the settling time", { timeout: 5000 }, async (t) => {
  const { path, directory } = await fixture(t);
  const pid = await exitedPid();
  const stale = `${ownerToken} ${pid}\n`;
  await writeFile(path, stale, { mode: 0o600 });
  await utimes(path, 1, 1);
  const release = await new ChartOperationLock(path).acquire();
  assert.notEqual(await readFile(path, "utf8"), stale);
  await release();
  assert.deepEqual(await readdir(directory), []);
});

function expireAfterFirstWait(t) {
  const now = performance.now.bind(performance);
  let offset = 0;
  t.mock.method(performance, "now", () => now() + offset);
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback, ms, ...args) => {
    if (ms === 25) offset += 30_000;
    return timer(callback, ms, ...args);
  });
}

test("old records are preserved when identity or process liveness cannot be confirmed", async (t) => {
  const { path } = await fixture(t);
  expireAfterFirstWait(t);
  const kill = process.kill.bind(process);
  const deniedPid = 123456;
  t.mock.method(process, "kill", (pid, signal) => {
    if (pid === deniedPid && signal === 0) throw Object.assign(new Error("denied"), { code: "EPERM" });
    return kill(pid, signal);
  });
  for (const [body, reason] of [
    [`${ownerToken} ${process.pid}\n`, "owner_identity_unconfirmed"],
    [`${ownerToken} ${deniedPid}\n`, "owner_probe_unconfirmed"],
    ["", "owner_record_unconfirmed"],
    [`${ownerToken} 0\n`, "owner_record_unconfirmed"],
    [`${ownerToken} 2147483648\n`, "owner_record_unconfirmed"],
    [`${ownerToken} ${process.pid}\n\n`, "owner_record_unconfirmed"],
    [`${ownerToken} ${"9".repeat(200)}\n`, "owner_record_unconfirmed"],
  ]) {
    await writeFile(path, body, { mode: 0o600 });
    await utimes(path, 1, 1);
    await assert.rejects(new ChartOperationLock(path).acquire(), new RegExp(reason));
    assert.equal(await readFile(path, "utf8"), body);
  }
});

test("leaves the lock in place when the PID is present at the final recovery check", async (t) => {
  const { path, directory } = await fixture(t);
  const body = `${ownerToken} ${process.pid}\n`;
  await writeFile(path, body, { mode: 0o600 });
  await utimes(path, 1, 1);
  expireAfterFirstWait(t);
  const kill = process.kill.bind(process);
  let probes = 0;
  t.mock.method(process, "kill", (pid, signal) => {
    if (pid === process.pid && signal === 0 && ++probes === 1) throw Object.assign(new Error("gone"), { code: "ESRCH" });
    return kill(pid, signal);
  });
  await assert.rejects(new ChartOperationLock(path).acquire(), /owner_identity_unconfirmed/);
  assert.equal(probes, 2);
  assert.equal(await readFile(path, "utf8"), body);
  assert.deepEqual(await readdir(directory), ["chart.lock"]);
});

test("recovers after a terminated recovery claimant without removing a live successor", { timeout: 10000 }, async (t) => {
  const { path, directory } = await fixture(t);
  const pid = await exitedPid();
  await writeFile(path, `${ownerToken} ${pid}\n`, { mode: 0o600 });
  await utimes(path, 1, 1);
  const predecessor = join(directory, `.${ownerToken}.chart-lock-recovery-root`);
  await writeFile(predecessor, `${recoveryToken} ${pid}\n`, { mode: 0o600 });
  const moduleUrl = new URL("../../build/chartOperationLock.js", import.meta.url).href;
  const script = `
    const { ChartOperationLock } = await import(process.argv[1]);
    const { open, unlink } = await import('node:fs/promises');
    const release = await new ChartOperationLock(process.argv[2]).acquire();
    const guard = process.argv[2] + '.inside';
    const handle = await open(guard, 'wx');
    await new Promise(resolve => setTimeout(resolve, 60));
    await handle.close();
    await unlink(guard);
    await release();
  `;
  const children = Array.from({ length: 6 }, () => spawn(process.execPath,
    ["--input-type=module", "-e", script, moduleUrl, path], { stdio: ["ignore", "ignore", "pipe"] }));
  t.after(() => { for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill(); });
  await Promise.all(children.map(async (child) => {
    let error = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { error += chunk; });
    const [code, signal] = await once(child, "close");
    assert.equal(code, 0, error || String(signal));
  }));
  assert.deepEqual(await readdir(directory), []);
});

test("a holder refreshes its lock until release, so a vanished holder is timed from its last refresh", async (t) => {
  const { path, directory } = await fixture(t);
  const release = await new ChartOperationLock(path, { heartbeatMs: 20 }).acquire();
  await utimes(path, 1, 1);
  const old = (await lstat(path)).mtimeMs;
  const deadline = Date.now() + 3000;
  while ((await lstat(path)).mtimeMs <= old && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok((await lstat(path)).mtimeMs > Date.now() - 60_000, "the held lock was refreshed");
  await release();
  assert.deepEqual(await readdir(directory), []);
});
