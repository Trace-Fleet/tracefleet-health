import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFlightRecorder,
  FLIGHT_POLICY,
  watchForFatalErrors,
  watchForManualTrigger,
  writeSnapshotFile,
} from "../src/flight-recorder.js";
import { isDeniedKey, scrubRecord, scrubText } from "../src/scrub.js";
import { createCollector } from "../src/server.js";

const T0 = Date.parse("2026-12-18T10:00:00.000Z");
const POLICY = {
  ...FLIGHT_POLICY,
  capacity: 5,
  spikeErrors: 2,
  spikeWindowMs: 60_000,
  tokenBurnTokens: 1000,
  tokenBurnWindowMs: 600_000,
  redErrorRate: 0.5,
  redMinCalls: 3,
  redWindowCalls: 4,
  cooldownMs: 600_000,
  maxSnapshots: 3,
};

function call(overrides = {}) {
  return {
    source: "claude_code",
    provider: "anthropic",
    model: "claude-opus-5-5",
    ok: true,
    at: new Date(T0).toISOString(),
    durationMs: 100,
    ttftMs: null,
    inputTokens: 1,
    outputTokens: 1,
    reasoningTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    costUsd: null,
    statusCode: null,
    error: null,
    attempt: null,
    sessionId: null,
    requestId: null,
    ...overrides,
  };
}

async function recorderIn(policy = POLICY) {
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-flight-")), "flight");
  const reports = [];
  let nowMs = T0;
  const recorder = createFlightRecorder({ dir, policy, now: () => nowMs, report: (message) => reports.push(message) });
  const at = (offsetMs, overrides = {}) => {
    nowMs = T0 + offsetMs;
    recorder.record(call({ at: new Date(T0 + offsetMs).toISOString(), ...overrides }));
  };
  return { dir, recorder, reports, at, setNow: (offsetMs) => (nowMs = T0 + offsetMs) };
}

async function snapshotsIn(dir) {
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith(".json")).sort();
  return Promise.all(
    names.map(async (name) => ({
      name,
      mode: (await stat(join(dir, name))).mode & 0o777,
      body: JSON.parse(await readFile(join(dir, name), "utf8")),
    })),
  );
}

test("the ring buffer keeps only the newest calls, oldest first", async () => {
  const { recorder, at, dir } = await recorderIn();
  for (let i = 1; i <= 7; i++) at(i * 1000, { model: `m${i}` });
  assert.deepEqual(
    recorder.recent().map((entry) => entry.model),
    ["m3", "m4", "m5", "m6", "m7"],
  );
  assert.deepEqual(await readdir(dir).catch(() => []), []);
});

test("a manual freeze writes the buffered calls as a 0600 file in a 0700 directory", async () => {
  const { recorder, at, dir } = await recorderIn();
  at(0, { model: "first" });
  at(1000, { model: "second" });
  const path = recorder.freeze("manual", { signal: "SIGUSR2" });
  assert.ok(path.startsWith(dir));
  const [snapshot] = await snapshotsIn(dir);
  assert.equal(snapshot.mode, 0o600);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal(snapshot.body.version, 1);
  assert.equal(snapshot.body.reason, "manual");
  assert.deepEqual(snapshot.body.details, { signal: "SIGUSR2" });
  assert.deepEqual(
    snapshot.body.calls.map((entry) => entry.model),
    ["first", "second"],
  );
  assert.deepEqual(await readdir(dir), [snapshot.name], "no temporary file is left behind");
});

test("an error spike freezes once and a second spike inside the cooldown does not", async () => {
  const { at, dir } = await recorderIn({ ...POLICY, redMinCalls: 999 });
  at(0, { ok: false, error: "overloaded" });
  at(1000, { ok: false, error: "overloaded" });
  at(2000, { ok: false, error: "overloaded" });
  let snapshots = await snapshotsIn(dir);
  assert.deepEqual(snapshots.map((s) => s.body.reason), ["error_spike"]);
  assert.equal(snapshots[0].body.details.errors, 2);

  at(POLICY.cooldownMs + 5000, { ok: false, error: "overloaded" });
  at(POLICY.cooldownMs + 6000, { ok: false, error: "overloaded" });
  snapshots = await snapshotsIn(dir);
  assert.deepEqual(snapshots.map((s) => s.body.reason), ["error_spike", "error_spike"]);
});

test("a token burn over the threshold in its window freezes, and quiet traffic does not", async () => {
  const { at, dir } = await recorderIn();
  at(0, { inputTokens: 400, outputTokens: 100 });
  at(1000, { inputTokens: 300, outputTokens: 100 });
  assert.deepEqual(await snapshotsIn(dir), []);
  at(2000, { inputTokens: 200, outputTokens: 0 });
  const [snapshot] = await snapshotsIn(dir);
  assert.equal(snapshot.body.reason, "token_burn");
  assert.equal(snapshot.body.details.tokens, 1100);
});

test("a provider turning red freezes on the transition, not on every red call", async () => {
  const { at, dir } = await recorderIn({ ...POLICY, spikeErrors: 999, cooldownMs: 0 });
  at(0, { ok: true });
  at(1000, { ok: true });
  at(2000, { ok: false });
  assert.deepEqual(await snapshotsIn(dir), []);
  at(3000, { ok: false });
  at(4000, { ok: false });
  let snapshots = await snapshotsIn(dir);
  assert.deepEqual(snapshots.map((s) => s.body.reason), ["red_provider"]);
  assert.deepEqual(snapshots[0].body.details, { provider: "anthropic", errorRate: 0.5, calls: 4 });

  for (let i = 0; i < 4; i++) at(5000 + i * 1000, { ok: true });
  at(10_000, { ok: false });
  at(11_000, { ok: false });
  at(12_000, { ok: false });
  snapshots = await snapshotsIn(dir);
  assert.deepEqual(snapshots.map((s) => s.body.reason), ["red_provider", "red_provider"]);
});

test("a red episode that starts during the cooldown is frozen once the cooldown ends", async () => {
  const { at, dir } = await recorderIn({ ...POLICY, spikeErrors: 999, cooldownMs: 10_000 });
  at(0, { ok: false });
  at(1000, { ok: false });
  at(2000, { ok: false });
  for (let i = 0; i < 3; i++) at(3000 + i * 1000, { ok: true });
  at(6000, { ok: false });
  at(7000, { ok: false });
  at(8000, { ok: false });
  assert.deepEqual((await snapshotsIn(dir)).map((s) => s.body.frozenAt), [new Date(T0 + 2000).toISOString()]);
  at(12_000, { ok: false });
  const snapshots = await snapshotsIn(dir);
  assert.deepEqual(snapshots.map((s) => s.body.frozenAt), [new Date(T0 + 2000).toISOString(), new Date(T0 + 12_000).toISOString()]);
  assert.deepEqual(snapshots.map((s) => s.body.reason), ["red_provider", "red_provider"]);
});

test("a failed snapshot does not start the cooldown, so the next trigger writes", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-flight-retry-")), "flight");
  await writeFile(dir, "");
  const reports = [];
  const recorder = createFlightRecorder({
    dir,
    policy: { ...POLICY, redMinCalls: 999 },
    now: () => T0,
    report: (message) => reports.push(message),
  });
  recorder.record(call({ ok: false }));
  recorder.record(call({ ok: false }));
  assert.match(reports.at(-1), /could not write a error_spike snapshot/);
  await rm(dir);
  recorder.record(call({ ok: false }));
  assert.deepEqual((await snapshotsIn(dir)).map((s) => s.body.reason), ["error_spike"]);
});

test("a red provider on another provider's calls does not count against this one", async () => {
  const { at, dir } = await recorderIn({ ...POLICY, spikeErrors: 999 });
  for (let i = 0; i < 6; i++) at(i * 1000, { provider: "xai", ok: false });
  for (let i = 0; i < 6; i++) at(10_000 + i * 1000, { provider: "anthropic", ok: true });
  const reasons = (await snapshotsIn(dir)).map((s) => s.body.details.provider);
  assert.deepEqual(reasons, ["xai"]);
});

test("secrets, prompts, and auth headers are scrubbed before the buffer and the file", async () => {
  const { recorder, dir } = await recorderIn();
  recorder.record(
    call({
      error: "Bearer sk-ant-api03-abcdefghijklmnop failed with api_key=xai-secretvalue123",
      prompt: "tell me the production password",
      authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      headers: { "x-api-key": "sk-ant-api03-abcdefghijklmnop" },
      userEmail: "someone@example.invalid",
    }),
  );
  const [entry] = recorder.recent();
  assert.equal("prompt" in entry, false);
  assert.equal("authorization" in entry, false);
  assert.equal("headers" in entry, false);
  recorder.freeze("manual");
  const [snapshot] = await snapshotsIn(dir);
  const text = JSON.stringify(snapshot.body);
  for (const secret of ["sk-ant-api03", "xai-secretvalue123", "eyJhbGci", "production password", "someone@example.invalid"]) {
    assert.ok(!text.includes(secret), `snapshot holds ${secret}`);
  }
  assert.ok(text.includes("[redacted]"));
});

test("snapshots beyond the retention count are deleted, newest kept", async () => {
  const { recorder, dir, setNow } = await recorderIn();
  const frozen = [];
  for (let i = 0; i < 5; i++) {
    setNow(i * 1000);
    frozen.push(new Date(T0 + i * 1000).toISOString());
    recorder.freeze("manual", { n: i });
  }
  const snapshots = await snapshotsIn(dir);
  assert.equal(snapshots.length, POLICY.maxSnapshots);
  assert.deepEqual(snapshots.map((s) => s.body.frozenAt), frozen.slice(-POLICY.maxSnapshots));
});

test("a crash freezes a snapshot, prints the error, and exits 1", async (t) => {
  const { recorder, at, dir } = await recorderIn();
  at(0, { model: "before-crash" });
  const errors = [];
  t.mock.method(console, "error", (value) => errors.push(value));
  const processLike = new EventEmitter();
  const exits = [];
  watchForFatalErrors(processLike, recorder, (code) => exits.push(code));
  processLike.emit("uncaughtException", new Error("boom"));
  const [snapshot] = await snapshotsIn(dir);
  assert.equal(snapshot.body.reason, "crash");
  assert.equal(snapshot.body.details.origin, "uncaughtException");
  assert.match(snapshot.body.details.error, /Error: boom/);
  assert.deepEqual(snapshot.body.calls.map((entry) => entry.model), ["before-crash"]);
  assert.equal(snapshot.mode, 0o600);
  assert.deepEqual(exits, [1]);
  assert.equal(errors.length, 1);
});

test("an unhandled rejection is a crash too", async (t) => {
  const { recorder, dir } = await recorderIn();
  t.mock.method(console, "error", () => {});
  const processLike = new EventEmitter();
  const exits = [];
  watchForFatalErrors(processLike, recorder, (code) => exits.push(code));
  processLike.emit("unhandledRejection", new Error("rejected"));
  const [snapshot] = await snapshotsIn(dir);
  assert.equal(snapshot.body.details.origin, "unhandledRejection");
  assert.deepEqual(exits, [1]);
});

test("SIGUSR2 freezes a manual snapshot on demand", async () => {
  const { recorder, dir } = await recorderIn();
  const processLike = new EventEmitter();
  watchForManualTrigger(processLike, recorder);
  processLike.emit("SIGUSR2");
  const [snapshot] = await snapshotsIn(dir);
  assert.equal(snapshot.body.reason, "manual");
  assert.deepEqual(snapshot.body.details, { signal: "SIGUSR2" });
});

test("a snapshot that cannot be written is reported and does not throw", async () => {
  const { recorder, dir, reports } = await recorderIn();
  const blocker = join(dir, "..", "not-a-dir");
  await writeFile(blocker, "");
  const failing = createFlightRecorder({ dir: blocker, policy: POLICY, report: (message) => reports.push(message) });
  assert.equal(failing.freeze("manual"), null);
  assert.match(reports.at(-1), /could not write a manual snapshot/);
  assert.ok(recorder.freeze("manual"));
});

test("writeSnapshotFile replaces its name atomically and keeps no temporary file", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-atomic-")), "flight");
  const path = writeSnapshotFile(dir, "flight-one.json", "{}\n");
  assert.equal(await readFile(path, "utf8"), "{}\n");
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(dir), ["flight-one.json"]);
});

test("the collector freezes a snapshot on an error spike and the file holds no bearer token", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-flight-collector-"));
  const reports = [];
  const recorder = createFlightRecorder({
    dir: join(dir, "flight"),
    policy: { ...POLICY, spikeErrors: 2 },
    report: (message) => reports.push(message),
  });
  const storePath = join(dir, "state", "calls.jsonl");
  const server = createCollector({ storePath, recorder });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/v1/logs`;
  for (const n of [1, 2]) {
    const body = JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano: `${1796778847000000000 + n}`,
                  body: { stringValue: "claude_code.api_error" },
                  attributes: [
                    { key: "event.timestamp", value: { stringValue: `2026-12-18T10:00:0${n}.000Z` } },
                    { key: "model", value: { stringValue: "claude-opus-5-5" } },
                    { key: "error", value: { stringValue: "Bearer abcdef-secret-token failed" } },
                    { key: "user.email", value: { stringValue: "someone@example.invalid" } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body });
    assert.equal(response.status, 200);
  }
  const snapshots = await snapshotsIn(join(dir, "flight"));
  assert.deepEqual(snapshots.map((s) => s.body.reason), ["error_spike"]);
  assert.equal(snapshots[0].mode, 0o600);
  const text = JSON.stringify(snapshots[0].body);
  assert.ok(!text.includes("abcdef-secret-token"));
  assert.ok(!text.includes("someone@example.invalid"));
  assert.equal(snapshots[0].body.calls.length, 2);
  assert.equal(reports.length, 1);
});

test("scrubRecord drops denied keys, keeps numbers and identifiers, and redacts secrets inside strings", () => {
  assert.deepEqual(
    scrubRecord({
      model: "gpt-6-luna",
      inputTokens: 12,
      sessionId: "s-1",
      prompt: "x",
      nested: { headers: { a: "b" }, items: [{ body: "y", ok: true }, { requestText: "z", ok: false }] },
      error: "api_key: sk-fixture-redaction-probe",
      ratio: Number.NaN,
    }),
    {
      model: "gpt-6-luna",
      inputTokens: 12,
      sessionId: "s-1",
      nested: { items: [{ ok: true }, { ok: false }] },
      error: "api_key: [redacted]",
      ratio: null,
    },
  );
});

test("the denied-key rule catches prompts, messages, tokens and identities in every spelling", () => {
  for (const key of ["prompt", "gen_ai.input.messages", "Authorization", "api_key", "x-api-key", "request_text", "response_text", "user.email", "organization.id", "accessToken", "system_instructions", "tool_args"]) {
    assert.equal(isDeniedKey(key), true, key);
  }
  for (const key of ["inputTokens", "cacheReadTokens", "sessionId", "requestId", "costUsd", "error", "content_length", "ttftMs"]) {
    assert.equal(isDeniedKey(key), false, key);
  }
});

test("scrubText redacts bearer tokens, provider keys, and key assignments, and caps the length", () => {
  assert.equal(scrubText("Bearer abc.def-123 ok"), "Bearer [redacted] ok");
  assert.equal(scrubText("key sk-ant-api03-zzzzzzzzzz end"), "key [redacted] end");
  assert.equal(scrubText("AIzaSyD-1234567890abcdefghijk"), "[redacted]");
  assert.equal(scrubText("token=abc123"), "token=[redacted]");
  assert.equal(scrubText("x".repeat(900)).length, 501);
});
