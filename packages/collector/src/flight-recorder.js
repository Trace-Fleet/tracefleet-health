import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fchmodSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { scrubRecord, scrubText } from "./scrub.js";

export const FLIGHT_POLICY = {
  capacity: 500,
  spikeErrors: 5,
  spikeWindowMs: 60_000,
  tokenBurnTokens: 20_000_000,
  tokenBurnWindowMs: 600_000,
  redErrorRate: 0.25,
  redMinCalls: 5,
  redWindowCalls: 20,
  cooldownMs: 600_000,
  maxSnapshots: 20,
};

export const SNAPSHOT_PATTERN = /^flight-.+\.json$/;

function writeAll(fd, buffer) {
  let offset = 0;
  while (offset < buffer.length) offset += writeSync(fd, buffer, offset, buffer.length - offset);
}

export function writeSnapshotFile(dir, name, text) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const target = join(dir, name);
  const temp = `${target}.${randomBytes(4).toString("hex")}.tmp`;
  const fd = openSync(temp, "wx", 0o600);
  try {
    fchmodSync(fd, 0o600);
    writeAll(fd, Buffer.from(text, "utf8"));
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    rmSync(temp, { force: true });
    throw error;
  }
  closeSync(fd);
  renameSync(temp, target);
  return target;
}

export function pruneSnapshots(dir, keep) {
  const names = readdirSync(dir).filter((name) => SNAPSHOT_PATTERN.test(name)).sort();
  for (const name of names.slice(0, Math.max(0, names.length - keep))) unlinkSync(join(dir, name));
}

function timeOf(call) {
  return Date.parse(call.at);
}

function tokensOf(call) {
  return (typeof call.inputTokens === "number" ? call.inputTokens : 0) +
    (typeof call.outputTokens === "number" ? call.outputTokens : 0);
}

function inWindow(calls, endMs, windowMs) {
  return calls.filter((call) => timeOf(call) > endMs - windowMs && timeOf(call) <= endMs);
}

function stamp(ms) {
  return new Date(ms).toISOString().replace(/[:.]/g, "-");
}

export function createFlightRecorder({
  dir,
  policy = FLIGHT_POLICY,
  now = () => Date.now(),
  report = (message) => console.error(message),
}) {
  const slots = new Array(policy.capacity);
  const lastFrozenMs = new Map();
  const redCaptured = new Set();
  let next = 0;
  let size = 0;

  function recent() {
    return Array.from({ length: size }, (_, i) => slots[(next - size + i + policy.capacity) % policy.capacity]);
  }

  function errorsInWindow(calls, endMs) {
    return inWindow(calls, endMs, policy.spikeWindowMs).filter((call) => !call.ok).length;
  }

  function burnInWindow(calls, endMs) {
    return inWindow(calls, endMs, policy.tokenBurnWindowMs).reduce((sum, call) => sum + tokensOf(call), 0);
  }

  function providerRed(calls, provider) {
    const own = calls.filter((call) => call.provider === provider).slice(-policy.redWindowCalls);
    const failed = own.filter((call) => !call.ok).length;
    const errorRate = own.length === 0 ? 0 : failed / own.length;
    return { red: own.length >= policy.redMinCalls && errorRate >= policy.redErrorRate, errorRate, calls: own.length };
  }

  function automaticTriggers(call, calls) {
    const endMs = timeOf(call);
    const fired = [];
    const errors = errorsInWindow(calls, endMs);
    if (errors >= policy.spikeErrors) {
      fired.push(["error_spike", { errors, windowMs: policy.spikeWindowMs }]);
    }
    const tokens = burnInWindow(calls, endMs);
    if (tokens >= policy.tokenBurnTokens) {
      fired.push(["token_burn", { tokens, windowMs: policy.tokenBurnWindowMs }]);
    }
    return fired;
  }

  function watchRed(call, calls) {
    const health = providerRed(calls, call.provider);
    if (!health.red) {
      redCaptured.delete(call.provider);
      return;
    }
    if (redCaptured.has(call.provider)) return;
    const details = { provider: call.provider, errorRate: health.errorRate, calls: health.calls };
    if (freezeAutomatically("red_provider", details) !== null) redCaptured.add(call.provider);
  }

  function freeze(reason, details = {}) {
    const frozenMs = now();
    const calls = recent();
    const body = {
      version: 1,
      reason,
      frozenAt: new Date(frozenMs).toISOString(),
      details: scrubRecord(details),
      capacity: policy.capacity,
      calls,
    };
    try {
      const name = `flight-${stamp(frozenMs)}-${reason}-${randomBytes(3).toString("hex")}.json`;
      const path = writeSnapshotFile(dir, name, JSON.stringify(body, null, 2) + "\n");
      pruneSnapshots(dir, policy.maxSnapshots);
      report(`flight recorder froze ${reason} to ${path}`);
      return path;
    } catch (error) {
      report(`flight recorder could not write a ${reason} snapshot: ${scrubText(error.message)}`);
      return null;
    }
  }

  function freezeAutomatically(reason, details) {
    const last = lastFrozenMs.get(reason);
    const nowMs = now();
    if (last !== undefined && nowMs - last < policy.cooldownMs) return null;
    const path = freeze(reason, details);
    if (path !== null) lastFrozenMs.set(reason, nowMs);
    return path;
  }

  function record(call) {
    const entry = scrubRecord(call);
    slots[next] = entry;
    next = (next + 1) % policy.capacity;
    size = Math.min(size + 1, policy.capacity);
    const calls = recent();
    for (const [reason, details] of automaticTriggers(entry, calls)) freezeAutomatically(reason, details);
    watchRed(entry, calls);
  }

  return { record, freeze, recent };
}

export function watchForFatalErrors(processLike, recorder, exit) {
  const onFatal = (origin) => (error) => {
    recorder.freeze("crash", { origin, error: scrubText(error?.stack ?? error) });
    console.error(error);
    exit(1);
  };
  processLike.on("uncaughtException", onFatal("uncaughtException"));
  processLike.on("unhandledRejection", onFatal("unhandledRejection"));
}

export function watchForManualTrigger(processLike, recorder, signal = "SIGUSR2") {
  processLike.on(signal, () => recorder.freeze("manual", { signal }));
}
