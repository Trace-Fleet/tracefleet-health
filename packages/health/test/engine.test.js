import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report } from "../src/engine.js";
import { readCalls } from "../src/store.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const MINUTE = 60_000;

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

function onlyModel(calls) {
  const [provider] = report(calls, NOW).providers;
  return provider.models[0];
}

test("current calls that match the baseline are green", () => {
  const model = onlyModel([...baseline(30), ...current(5)]);
  assert.equal(model.status, "green");
  assert.deepEqual(model.reasons, []);
  assert.equal(model.learning, false);
});

test("p95 latency at 1.5x the baseline is amber and at 2x is red", () => {
  const amber = onlyModel([...baseline(30), ...current(5, { durationMs: 1600 })]);
  assert.equal(amber.status, "amber");
  assert.match(amber.reasons[0], /^p95 latency 1\.6x baseline \(1600ms vs 1000ms\)$/);
  const red = onlyModel([...baseline(30), ...current(5, { durationMs: 2500 })]);
  assert.equal(red.status, "red");
});

test("time to first token is compared with its own baseline", () => {
  const model = onlyModel([...baseline(30), ...current(5, { ttftMs: 1100 })]);
  assert.equal(model.status, "red");
  assert.match(model.reasons[0], /^time to first token 2\.2x baseline/);
});

test("error rate is judged on absolute thresholds, even without a baseline", () => {
  const amber = onlyModel([...current(9), ...current(1, { ok: false })]);
  assert.equal(amber.status, "amber");
  assert.equal(amber.learning, true);
  assert.deepEqual(amber.reasons, ["error rate 10%"]);
  const red = onlyModel([...current(3), ...current(1, { ok: false })]);
  assert.equal(red.status, "red");
});

test("without enough baseline calls, slow calls are learning, never green", () => {
  const model = onlyModel([...baseline(19), ...current(5, { durationMs: 9000 })]);
  assert.equal(model.status, "learning");
  assert.equal(model.learning, true);
});

test("a new model with a few calls and no baseline is learning, not green", () => {
  assert.equal(onlyModel(current(2)).status, "learning");
  assert.equal(onlyModel(current(5)).status, "learning");
});

test("a learning model with no calls in the window is still learning, and idle needs a full baseline", () => {
  assert.equal(onlyModel(baseline(5)).status, "learning");
  assert.equal(onlyModel(baseline(25)).status, "idle");
});

test("a provider with a learning model and a green model is learning", () => {
  const calls = [...baseline(30), ...current(5), ...current(5, { model: "new-model" })];
  assert.equal(report(calls, NOW).providers[0].status, "learning");
});

test("fewer than three current calls are never judged", () => {
  const model = onlyModel([...baseline(30), ...current(2, { ok: false })]);
  assert.equal(model.status, "green");
  assert.deepEqual(model.reasons, ["too few calls to judge"]);
});

test("a model with no current calls is idle, and calls older than the baseline are ignored", () => {
  const model = onlyModel([call({ atMs: NOW - 8 * 24 * 60 * MINUTE, durationMs: 99 }), ...baseline(25)]);
  assert.equal(model.status, "idle");
  assert.equal(model.baseline.calls, 25);
});

test("stats report p50, p95, ttft, error rate and cost for each window", () => {
  const durations = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
  const calls = [
    ...durations.map((durationMs, i) => call({ atMs: NOW - i * 1000, durationMs, ttftMs: durationMs / 2, costUsd: 0.25 })),
    call({ ok: false, durationMs: 5, ttftMs: null, costUsd: null }),
  ];
  const { current: stats } = onlyModel(calls);
  assert.deepEqual(stats, {
    calls: 11,
    errors: 1,
    errorRate: 1 / 11,
    p50Ms: 500,
    p95Ms: 1000,
    ttftP50Ms: 250,
    costUsd: 2.5,
  });
});

test("a provider takes the worst status of its models, and providers and models are sorted", () => {
  const calls = [
    ...baseline(30, { model: "b-model" }),
    ...current(5, { model: "b-model", durationMs: 1700 }),
    ...current(5, { model: "a-model" }),
    ...current(5, { provider: "xai", model: "grok" }),
  ];
  const result = report(calls, NOW);
  assert.deepEqual(
    result.providers.map((p) => [p.provider, p.status, p.models.map((m) => `${m.model}:${m.status}`)]),
    [
      ["anthropic", "amber", ["a-model:learning", "b-model:amber"]],
      ["xai", "learning", ["grok:learning"]],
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
    { provider: "anthropic", model: "claude-haiku-5-5", ok: true, atMs: NOW - MINUTE, durationMs: 828, ttftMs: 799, costUsd: 0.003 },
    { provider: "anthropic", model: "claude-haiku-5-5", ok: false, atMs: NOW - MINUTE, durationMs: 828, ttftMs: null, costUsd: null },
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
  const [provider] = report(calls, NOW).providers;
  const { current } = provider.models[0];
  assert.equal(current.calls, 3);
  assert.equal(current.errors, 1);
  assert.equal(current.errorRate, 1 / 3);
  assert.equal(current.p50Ms, 1000);
  assert.equal(current.p95Ms, 2000);
  assert.equal(provider.models[0].status, "red");
});
