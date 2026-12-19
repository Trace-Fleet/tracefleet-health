import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createFlightRecorder } from "@tracefleet-health/collector/flight-recorder";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const run = promisify(execFile);
const MINUTE = 60_000;
const NOW = Date.now();
const T0 = NOW - 5 * MINUTE;

function call(overrides = {}) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    at: new Date(T0).toISOString(),
    durationMs: 1000,
    ttftMs: 500,
    costUsd: 0.01,
    sessionId: "s1",
    canary: false,
    ...overrides,
  };
}

async function setup(calls, snapshotCalls = null) {
  const dir = await mkdtemp(join(tmpdir(), "tfh-fleet-"));
  const env = {
    ...process.env,
    TRACEFLEET_HEALTH_STORE: join(dir, "calls.jsonl"),
    TRACEFLEET_FLIGHT_DIR: join(dir, "flight"),
    NO_COLOR: "1",
  };
  await writeFile(env.TRACEFLEET_HEALTH_STORE, calls.map((c) => JSON.stringify(c) + "\n").join(""));
  if (snapshotCalls !== null) {
    const recorder = createFlightRecorder({ dir: env.TRACEFLEET_FLIGHT_DIR, now: () => T0 + 5 * MINUTE, report: () => {} });
    for (const c of snapshotCalls) recorder.record(c);
    recorder.freeze("manual", { signal: "test" });
  }
  return { dir, env };
}

function cli(args, env) {
  return run(process.execPath, [MAIN, ...args], { env });
}

async function json(args, env) {
  return JSON.parse((await cli(args, env)).stdout);
}

async function failure(args, env) {
  try {
    await cli(args, env);
  } catch (error) {
    return { code: error.code, stderr: error.stderr };
  }
  assert.fail(`expected ${args.join(" ")} to fail`);
}

const TIMELINE = [
  call({ at: new Date(T0).toISOString(), sessionId: "s1" }),
  call({ at: new Date(T0 + MINUTE).toISOString(), sessionId: "s1", ok: false, durationMs: null, ttftMs: null }),
  call({ at: new Date(T0 + 2 * MINUTE).toISOString(), sessionId: "s2", durationMs: 2600 }),
];

test("fleet --json prints the live map: every provider, the active sessions and the latest calls", async () => {
  const { env } = await setup(TIMELINE);
  const map = await json(["fleet", "--json"], env);
  assert.deepEqual(
    map.providers.map((p) => p.id),
    ["anthropic", "xai", "openai", "google"],
  );
  assert.equal(map.providers[0].state, "failing");
  assert.deepEqual(map.totals, { calls: 3, errors: 1 });
  assert.equal(map.activity[0].durationMs, 2600);
  assert.equal(map.activity.length, 3);
});

test("fleet draws the text map, and --watch with --json is refused", async () => {
  const { env } = await setup(TIMELINE);
  const { stdout } = await cli(["fleet"], env);
  assert.match(stdout, /AI providers · live fleet/);
  assert.match(stdout, /PROVIDER\s+STATE/);
  assert.match(stdout, /Recent activity/);
  const refused = await failure(["fleet", "--watch", "--json"], env);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /fleet --watch draws text/);
});

test("replay with no position shows the end of the history, the same as the live map at that moment", async () => {
  const { env } = await setup(TIMELINE);
  const replay = await json(["replay"], env);
  assert.equal(replay.cursor, 3);
  assert.equal(replay.range.count, 3);
  assert.equal(replay.at, new Date(T0 + 2 * MINUTE).toISOString());
  assert.equal(replay.range.firstAt, new Date(T0).toISOString());
  assert.deepEqual(replay.fleet.totals, { calls: 3, errors: 1 });
});

test("replay at exactly the first event includes it, and one millisecond before it shows nothing", async () => {
  const { env } = await setup(TIMELINE);
  const exact = await json(["replay", "--at", String(T0)], env);
  assert.equal(exact.cursor, 1);
  assert.equal(exact.fleet.totals.calls, 1);
  const before = await json(["replay", "--at", String(T0 - 1)], env);
  assert.equal(before.cursor, 0);
  assert.equal(before.fleet.totals.calls, 0);
});

test("replay --cursor walks the events, and a cursor past the end is refused", async () => {
  const { env } = await setup(TIMELINE);
  const second = await json(["replay", "--cursor", "2"], env);
  assert.equal(second.at, new Date(T0 + MINUTE).toISOString());
  assert.equal(second.fleet.totals.errors, 1);
  const refused = await failure(["replay", "--cursor", "9"], env);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /cursor takes a whole number from 0 to 3/);
});

test("replay refuses a bad time, two positions at once, and an unknown incident", async () => {
  const { env } = await setup(TIMELINE);
  assert.match((await failure(["replay", "--at", "soon"], env)).stderr, /--at needs an ISO time or epoch milliseconds, got "soon"/);
  assert.match((await failure(["replay", "--at", String(T0), "--cursor", "1"], env)).stderr, /replay takes one of --at or --cursor/);
  assert.match((await failure(["replay", "--incident", "flight-missing.json"], env)).stderr, /--incident needs a snapshot name/);
});

test("replay --text draws the map at the position with a cursor heading", async () => {
  const { env } = await setup(TIMELINE);
  const { stdout } = await cli(["replay", "--text", "--cursor", "2"], env);
  assert.match(stdout, /^Replay · cursor 2 of 3  ·  last 15m/);
  assert.match(stdout, /● Claude\s+Failing/);
});

test("an empty history replays to no position and no map, and the live map is idle", async () => {
  const { env } = await setup([]);
  const replay = await json(["replay"], env);
  assert.equal(replay.range.count, 0);
  assert.equal(replay.at, null);
  assert.equal(replay.fleet, null);
  assert.equal(replay.incidents.length, 0);
  const { stdout } = await cli(["replay", "--text"], env);
  assert.equal(stdout.trim(), "Replay: no recorded calls yet.");
  const live = await json(["fleet", "--json"], env);
  assert.deepEqual(live.providers.map((p) => p.state), ["notReporting", "notReporting", "notReporting", "notReporting"]);
});

test("a range with no calls still shows the history before it, not an empty history", async () => {
  const { env } = await setup(TIMELINE);
  const replay = await json(["replay", "--from", String(T0 + 10 * MINUTE)], env);
  assert.equal(replay.range.count, 0);
  assert.equal(replay.at, new Date(T0 + 2 * MINUTE).toISOString());
  assert.deepEqual(replay.fleet.totals, { calls: 3, errors: 1 });
  const { stdout } = await cli(["replay", "--from", String(T0 + 10 * MINUTE), "--text"], env);
  assert.doesNotMatch(stdout, /no recorded calls yet/);
});

test("a flight snapshot is an incident: its calls join the history, and --incident scrubs to its freeze", async () => {
  const lost = call({ at: new Date(T0 + 4 * MINUTE).toISOString(), sessionId: "s3", ok: false, durationMs: null, ttftMs: null });
  const { env, dir } = await setup(TIMELINE, [...TIMELINE, lost]);
  const listed = await json(["replay"], env);
  assert.equal(listed.range.count, 4, "the snapshot's extra failed call joins the three stored ones");
  assert.equal(listed.incidents.length, 1);
  const [incident] = listed.incidents;
  assert.equal(incident.reason, "manual");
  assert.equal(incident.frozenAt, new Date(T0 + 5 * MINUTE).toISOString());
  assert.equal(incident.calls, 4);
  assert.equal(incident.fromAt, new Date(T0).toISOString());
  const scrubbed = await json(["replay", "--incident", (await readdir(join(dir, "flight")))[0]], env);
  assert.equal(scrubbed.incident.name, incident.name);
  assert.equal(scrubbed.at, incident.frozenAt);
  assert.equal(scrubbed.cursor, 4);
  assert.equal(scrubbed.fleet.totals.errors, 2);
  const stepped = await json(["replay", "--incident", incident.name, "--cursor", "1"], env);
  assert.equal(stepped.range.count, 4);
  assert.equal(stepped.at, new Date(T0).toISOString());
  assert.equal(stepped.fleet.totals.calls, 1);
});

test("a snapshot file that is not a flight snapshot is skipped without failing the replay", async () => {
  const { env, dir } = await setup(TIMELINE, [...TIMELINE]);
  await writeFile(join(dir, "flight", "flight-broken-manual-abc.json"), "{ not json");
  const replay = await json(["replay"], env);
  assert.equal(replay.incidents.length, 1);
  assert.equal(replay.range.count, 3);
});

test("a window narrows the scrub range while the map still reads the history before it", async () => {
  const { env } = await setup(TIMELINE);
  const windowed = await json(["replay", "--from", String(T0 + MINUTE), "--cursor", "0"], env);
  assert.equal(windowed.range.count, 2);
  assert.equal(windowed.fleet.totals.calls, 1);
  assert.equal(windowed.range.from, new Date(T0 + MINUTE).toISOString());
});

test("sessions --provider and --status take comma-separated lists", async () => {
  const at = new Date(NOW - MINUTE).toISOString();
  const { env } = await setup([
    call({ provider: "anthropic", sessionId: "a", at }),
    call({ provider: "openai", sessionId: "o", at }),
    call({ provider: "xai", sessionId: "x", at }),
    call({ provider: "openai", sessionId: "f", at, ok: false }),
  ]);
  const snapshot = await json(["sessions", "--provider", "anthropic,openai", "--status", "running,stuck"], env);
  assert.deepEqual(snapshot.sessions.map((s) => s.id).sort(), ["anthropic:a", "openai:o"]);
  assert.equal(snapshot.providerFilter, "anthropic,openai");
  assert.equal(snapshot.statusFilter, "running,stuck");
  assert.deepEqual(snapshot.statuses, ["running", "stuck"]);
});

test("sessions without --provider or --status still lists every session", async () => {
  const at = new Date(NOW - MINUTE).toISOString();
  const { env } = await setup([call({ provider: "anthropic", sessionId: "a", at }), call({ provider: "xai", sessionId: "x", at })]);
  const snapshot = await json(["sessions"], env);
  assert.equal(snapshot.sessionCount, 2);
  assert.equal(snapshot.providerFilter, "all");
  assert.equal(snapshot.statusFilter, "all");
});

test("sessions rejects an unknown status in a list and a missing --status value", async () => {
  const { env } = await setup([]);
  const unknown = await failure(["sessions", "--status", "running,paused"], env);
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /status takes all, running, stuck, finished, failed/);
  const missing = await failure(["sessions", "--status"], env);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /--status takes all/);
});
