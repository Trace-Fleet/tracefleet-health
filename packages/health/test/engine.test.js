import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report } from "../src/engine.js";
import { readCalls } from "../src/store.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const MINUTE = 60_000;
const WINDOW = 15 * MINUTE;

function call(overrides) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: NOW - MINUTE,
    durationMs: 1000,
    ttftMs: 500,
    costUsd: 0.01,
    ...overrides,
  };
}

function baseline(count, overrides = {}) {
  return Array.from({ length: count }, (_, i) => call({ atMs: NOW - 60 * MINUTE - i * MINUTE, ...overrides }));
}

function current(count, overrides = {}) {
  return Array.from({ length: count }, (_, i) => call({ atMs: NOW - i * 10_000, ...overrides }));
}

function onlyModel(calls, windowMs = WINDOW) {
  const [provider] = report(calls, NOW, windowMs).providers;
  return provider.models[0];
}

test("current calls that match the baseline are normal", () => {
  const model = onlyModel([...baseline(30), ...current(5)]);
  assert.equal(model.state, "normal");
  assert.deepEqual(model.verdicts, []);
  assert.equal(model.learning, false);
});

test("slow replies at 1.5x the baseline are slower and at 2x are failing", () => {
  const slower = onlyModel([...baseline(30), ...current(5, { durationMs: 1600 })]);
  assert.equal(slower.state, "slower");
  assert.deepEqual(slower.verdicts, [{ metric: "p95Ms", level: "amber", value: 1600, limit: 1000 }]);
  assert.equal(onlyModel([...baseline(30), ...current(5, { durationMs: 2500 })]).state, "failing");
});

test("time to first token is compared with its own baseline", () => {
  const model = onlyModel([...baseline(30), ...current(5, { ttftMs: 1100 })]);
  assert.equal(model.state, "failing");
  assert.equal(model.verdicts[0].metric, "ttftP50Ms");
});

test("failure rate is judged on absolute thresholds, even while learning", () => {
  const slower = onlyModel([...current(9), ...current(1, { ok: false })]);
  assert.equal(slower.state, "slower");
  assert.equal(slower.learning, true);
  assert.deepEqual(slower.verdicts, [{ metric: "errorRate", level: "amber", value: 0.1, limit: null }]);
  assert.equal(onlyModel([...current(3), ...current(1, { ok: false })]).state, "failing");
});

test("without enough baseline calls, slow calls are learning, never normal", () => {
  const model = onlyModel([...baseline(19), ...current(5, { durationMs: 9000 })]);
  assert.equal(model.state, "learning");
  assert.equal(model.learning, true);
});

test("only successful baseline calls count toward the minimum", () => {
  const failedCall = { ok: false, durationMs: null, ttftMs: null };
  const noSuccesses = [...baseline(25, failedCall), ...current(3, { durationMs: 1500 })];
  const tooFew = [...baseline(25, failedCall), ...baseline(19), ...current(3, { durationMs: 9000 })];
  const enough = [...baseline(25, failedCall), ...baseline(20), ...current(3)];
  assert.equal(onlyModel(noSuccesses).state, "learning");
  assert.equal(onlyModel(tooFew).state, "learning");
  assert.equal(onlyModel(enough).state, "normal");
  assert.equal(onlyModel(baseline(25, failedCall)).state, "idle");
  const failing = onlyModel([...baseline(25, failedCall), ...current(2, failedCall)]);
  assert.equal(failing.state, "failing");
  assert.deepEqual(failing.verdicts, [{ metric: "errorRate", level: "red", value: 1, limit: null }]);
});

test("a new model with a few calls and no baseline is learning, not normal", () => {
  assert.equal(onlyModel(current(2)).state, "learning");
  assert.equal(onlyModel(current(5)).state, "learning");
});

test("a model with no calls in the window is idle, never learning, whatever its 7-day baseline", () => {
  assert.equal(onlyModel(baseline(2)).state, "idle");
  assert.equal(onlyModel(baseline(5)).state, "idle");
  assert.equal(onlyModel(baseline(5)).learning, true);
  assert.equal(onlyModel(baseline(25)).state, "idle");
});

test("report counts each provider's calls in the last 7 days, whatever the window", () => {
  const calls = [
    call({ atMs: NOW - MINUTE }),
    call({ provider: "xai", model: "grok-4.7", atMs: NOW - 3 * 24 * 60 * MINUTE }),
    call({ provider: "xai", model: "grok-4.7", atMs: NOW - 8 * 24 * 60 * MINUTE }),
    call({ provider: "openai", model: "gpt-5.5-codex", atMs: NOW - 8 * 24 * 60 * MINUTE }),
  ];
  assert.deepEqual(
    report(calls, NOW, WINDOW).providers.map((p) => [p.provider, p.weekCalls]),
    [
      ["anthropic", 1],
      ["openai", 0],
      ["xai", 1],
    ],
  );
});

test("fewer than three current calls are judged on failures, never on speed", () => {
  const failed = onlyModel([...baseline(30), ...current(2, { ok: false })]);
  assert.equal(failed.state, "failing");
  assert.deepEqual(failed.verdicts, [{ metric: "errorRate", level: "red", value: 1, limit: null }]);
  const slow = onlyModel([...baseline(30), ...current(2, { durationMs: 9000, ttftMs: 9000 })]);
  assert.equal(slow.state, "normal");
  assert.deepEqual(slow.verdicts, []);
});

test("calls older than the 7 days before the window are ignored", () => {
  const model = onlyModel([call({ atMs: NOW - WINDOW - 7 * 24 * 60 * MINUTE - MINUTE, durationMs: 99 }), ...baseline(25)]);
  assert.equal(model.baseline.calls, 25);
});

test("the baseline is the 7 days before the window, so a slow window cannot hide in it", () => {
  const model = onlyModel([...baseline(200), ...current(40, { durationMs: 1700 })]);
  assert.equal(model.baseline.calls, 200);
  assert.equal(model.baseline.p95Ms, 1000);
  assert.equal(model.state, "slower");
});

test("a wider window compares more calls against the 7 days before it", () => {
  const calls = [...baseline(30), ...current(5, { durationMs: 1600 })];
  const hour = onlyModel(calls, 60 * MINUTE);
  assert.equal(hour.current.calls, 5);
  assert.equal(hour.baseline.calls, 30);
  const day = onlyModel(calls, 24 * 60 * MINUTE);
  assert.equal(day.current.calls, 35);
  assert.equal(day.state, "learning");
});

test("stats report the percentiles, failures and mean cost for the window", () => {
  const durations = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
  const calls = [
    ...durations.map((durationMs, i) => call({ atMs: NOW - i * 1000, durationMs, ttftMs: durationMs / 2, costUsd: 0.25 })),
    call({ ok: false, durationMs: 5, ttftMs: null, costUsd: null }),
  ];
  const { current: stats } = onlyModel(calls);
  assert.deepEqual(stats, {
    calls: 11,
    successes: 10,
    errors: 1,
    errorRate: 1 / 11,
    p10Ms: 100,
    p50Ms: 500,
    p90Ms: 900,
    p95Ms: 1000,
    ttftP50Ms: 250,
    costPerCallUsd: 0.25,
  });
});

test("the spark has 12 buckets across the window, each the median ok reply time, empty buckets null", () => {
  const calls = [
    call({ atMs: NOW - 14 * MINUTE, durationMs: 400 }),
    call({ atMs: NOW - 14 * MINUTE + 1000, durationMs: 800 }),
    call({ atMs: NOW - 14 * MINUTE + 2000, durationMs: 900 }),
    call({ atMs: NOW - 10_000, durationMs: 2000 }),
    call({ atMs: NOW - 5000, ok: false, durationMs: 9000 }),
  ];
  const { spark } = onlyModel(calls);
  assert.equal(spark.length, 12);
  assert.equal(spark[0], 800);
  assert.equal(spark[11], 2000);
  assert.deepEqual(spark.slice(1, 11), Array(10).fill(null));
});

test("providers and their models come back sorted by id", () => {
  const calls = [...current(3, { provider: "xai", model: "grok" }), ...current(3, { model: "b" }), ...current(3, { model: "a" })];
  assert.deepEqual(
    report(calls, NOW, WINDOW).providers.map((p) => [p.provider, p.models.map((m) => m.model)]),
    [
      ["anthropic", ["a", "b"]],
      ["xai", ["grok"]],
    ],
  );
});

test("readCalls keeps valid ApiCall lines and skips malformed ones", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-health-"));
  const storePath = join(dir, "calls.jsonl");
  const good = {
    source: "claude_code",
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    at: "2026-12-08T11:59:00.000Z",
    durationMs: 828,
    ttftMs: 799,
    costUsd: 0.003,
    sessionId: "s",
  };
  const lines = [
    JSON.stringify(good),
    "{not json",
    JSON.stringify({ ...good, at: "not a date" }),
    JSON.stringify({ ...good, durationMs: null }),
    "",
    JSON.stringify({ ...good, ok: false, ttftMs: null, costUsd: null }),
  ];
  await writeFile(storePath, lines.join("\n") + "\n");
  assert.deepEqual(await readCalls(storePath), [
    {
      provider: "anthropic",
      model: "claude-haiku-5-5",
      ok: true,
      atMs: NOW - MINUTE,
      durationMs: 828,
      ttftMs: 799,
      costUsd: 0.003,
      sessionId: "s",
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      canary: false,
    },
    {
      provider: "anthropic",
      model: "claude-haiku-5-5",
      ok: false,
      atMs: NOW - MINUTE,
      durationMs: 828,
      ttftMs: null,
      costUsd: null,
      sessionId: "s",
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      canary: false,
    },
  ]);
  assert.deepEqual(await readCalls(join(dir, "missing.jsonl")), []);
});

test("a failed call without a duration counts in the error rate and stays out of latency", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-health-"));
  const storePath = join(dir, "calls.jsonl");
  const line = (fields) =>
    JSON.stringify({ provider: "xai", model: "grok-4.7", at: "2026-12-08T11:59:00.000Z", ttftMs: null, costUsd: null, ...fields });
  await writeFile(
    storePath,
    [
      line({ ok: true, durationMs: 1000 }),
      line({ ok: true, durationMs: 2000 }),
      line({ ok: false, durationMs: null }),
      line({ ok: true, durationMs: null }),
    ].join("\n") + "\n",
  );
  const calls = await readCalls(storePath);
  assert.equal(calls.length, 3);
  const [provider] = report(calls, NOW, WINDOW).providers;
  const { current } = provider.models[0];
  assert.equal(current.calls, 3);
  assert.equal(current.errors, 1);
  assert.equal(current.errorRate, 1 / 3);
  assert.equal(current.p50Ms, 1000);
  assert.equal(current.p95Ms, 2000);
  assert.equal(provider.models[0].state, "failing");
});
