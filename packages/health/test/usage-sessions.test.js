import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregateSessions } from "../src/sessions.js";
import { aggregateUsage, sortSessionsByUsage } from "../src/usage.js";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const MINUTE = 60_000;
const BUCKET_START = Date.parse("2026-12-16T11:00:00Z");

function call(overrides = {}) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: BUCKET_START + 50 * MINUTE,
    durationMs: 1000,
    ttftMs: 100,
    costUsd: null,
    sessionId: "sess-a",
    inputTokens: 1_000_000,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    ...overrides,
  };
}

function sessionsOf(snapshot, index = 0) {
  return snapshot.series[index].sessions;
}

test("each bucket lists its attributed sessions with their own calls, tokens and cost", () => {
  const calls = [
    call({ sessionId: "sess-a", atMs: BUCKET_START + 50 * MINUTE }),
    call({ sessionId: "sess-a", atMs: BUCKET_START + 51 * MINUTE, inputTokens: 1_000_000 }),
    call({ sessionId: "sess-b", atMs: BUCKET_START + 52 * MINUTE, inputTokens: 3_000_000 }),
  ];
  const snapshot = aggregateUsage(calls, { range: "24h", nowMs: NOW });
  assert.equal(snapshot.series.length, 1);
  const [sessionB, sessionA] = sessionsOf(snapshot);
  assert.equal(sessionB.id, "anthropic:sess-b");
  assert.equal(sessionB.calls, 1);
  assert.equal(sessionB.tokens, 3_000_000);
  assert.equal(sessionA.id, "anthropic:sess-a");
  assert.equal(sessionA.calls, 2);
  assert.equal(sessionA.tokens, 2_000_000);
  assert.equal(sessionA.provider, "anthropic");
  assert.equal(sessionA.model, "claude-haiku-5-5");
  assert.equal(sessionA.startMs, BUCKET_START + 50 * MINUTE - 1000);
  assert.equal(sessionA.lastMs, BUCKET_START + 51 * MINUTE);
  const bucketCost = Object.values(snapshot.series[0].byProvider).reduce((sum, slot) => sum + slot.costUsd, 0);
  const sessionCost = sessionsOf(snapshot).reduce((sum, session) => sum + session.costUsd, 0);
  assert.ok(sessionA.costUsd > 0);
  assert.ok(Math.abs(bucketCost - sessionCost) < 1e-9);
});

test("calls without a session id count toward the bucket but never become sessions", () => {
  const calls = [
    call({ sessionId: null, atMs: BUCKET_START + 50 * MINUTE }),
    call({ sessionId: "", atMs: BUCKET_START + 51 * MINUTE }),
    call({ sessionId: undefined, atMs: BUCKET_START + 52 * MINUTE }),
    call({ sessionId: "sess-a", atMs: BUCKET_START + 53 * MINUTE }),
  ];
  const snapshot = aggregateUsage(calls, { range: "24h", nowMs: NOW });
  assert.deepEqual(
    sessionsOf(snapshot).map((session) => session.id),
    ["anthropic:sess-a"],
  );
  assert.equal(snapshot.series[0].byProvider.anthropic.tokens, 4_000_000);
});

test("a bucket with only unattributed calls has no sessions", () => {
  const snapshot = aggregateUsage([call({ sessionId: null }), call({ sessionId: null })], { range: "24h", nowMs: NOW });
  assert.equal(snapshot.series.length, 1);
  assert.deepEqual(sessionsOf(snapshot), []);
});

test("the provider filter keeps only that provider's sessions", () => {
  const calls = [
    call({ provider: "anthropic", sessionId: "sess-a" }),
    call({ provider: "openai", model: "gpt-6.3-astra", sessionId: "sess-b" }),
  ];
  const snapshot = aggregateUsage(calls, { range: "24h", provider: "openai", nowMs: NOW });
  assert.deepEqual(
    sessionsOf(snapshot).map((session) => session.id),
    ["openai:sess-b"],
  );
});

test("a session whose model has no known rate keeps a null cost", () => {
  const snapshot = aggregateUsage([call({ provider: "openai", model: "unlisted-model-9", sessionId: "sess-b" })], {
    range: "24h",
    nowMs: NOW,
  });
  const [session] = sessionsOf(snapshot);
  assert.equal(session.costUsd, null);
  assert.equal(session.tokens, 1_000_000);
});

test("bucket session ids are the ids the sessions list uses for the same calls", () => {
  const calls = [
    call({ sessionId: "sess-a", atMs: BUCKET_START + 50 * MINUTE }),
    call({ sessionId: null, atMs: BUCKET_START + 51 * MINUTE }),
    call({ provider: "openai", model: "gpt-6.3-astra", sessionId: "sess-a", atMs: BUCKET_START + 52 * MINUTE }),
    call({ sessionId: "sess-c", atMs: NOW - 2 * 3600_000 }),
  ];
  const usage = aggregateUsage(calls, { range: "24h", nowMs: NOW });
  const listed = new Set(aggregateSessions(calls, { range: "24h", nowMs: NOW }).sessions.map((row) => row.id));
  const bucketIds = usage.series.flatMap((point) => point.sessions.map((session) => session.id));
  assert.ok(bucketIds.length > 0);
  for (const id of bucketIds) assert.ok(listed.has(id), `${id} is not in the sessions list`);
  assert.ok(bucketIds.includes("anthropic:sess-a"));
  assert.ok(bucketIds.includes("openai:sess-a"));
  assert.ok(!bucketIds.some((id) => id.startsWith("anon:")));
});

test("a session that spans two hours appears in each bucket with that bucket's share", () => {
  const calls = [
    call({ sessionId: "sess-a", atMs: BUCKET_START + 55 * MINUTE }),
    call({ sessionId: "sess-a", atMs: NOW, inputTokens: 2_000_000 }),
  ];
  const snapshot = aggregateUsage(calls, { range: "24h", nowMs: NOW });
  assert.equal(snapshot.series.length, 2);
  assert.equal(snapshot.series[0].sessions.length, 1);
  assert.equal(snapshot.series[1].sessions.length, 1);
  assert.equal(snapshot.series[0].sessions[0].calls, 1);
  assert.equal(snapshot.series[0].sessions[0].tokens, 1_000_000);
  assert.equal(snapshot.series[1].sessions[0].tokens, 2_000_000);
  assert.equal(snapshot.series[1].sessions[0].id, "anthropic:sess-a");
});

test("bucket sessions are sorted by cost descending by default, with deterministic ties", () => {
  const calls = [
    call({ sessionId: "sess-z", atMs: BUCKET_START + 50 * MINUTE }),
    call({ sessionId: "sess-m", atMs: BUCKET_START + 51 * MINUTE }),
    call({ sessionId: "sess-big", atMs: BUCKET_START + 52 * MINUTE, inputTokens: 5_000_000 }),
  ];
  const snapshot = aggregateUsage(calls, { range: "24h", nowMs: NOW });
  assert.deepEqual(
    sessionsOf(snapshot).map((session) => session.id),
    ["anthropic:sess-big", "anthropic:sess-m", "anthropic:sess-z"],
  );
});

test("sortSessionsByUsage ranks by cost or by tokens and breaks ties by the other metric, then id", () => {
  const sessions = [
    { id: "anthropic:b", costUsd: 2, tokens: 5 },
    { id: "anthropic:a", costUsd: 2, tokens: 5 },
    { id: "anthropic:c", costUsd: 3, tokens: 1 },
    { id: "anthropic:d", costUsd: null, tokens: 9 },
  ];
  const before = JSON.stringify(sessions);
  assert.deepEqual(
    sortSessionsByUsage(sessions, "cost").map((session) => session.id),
    ["anthropic:c", "anthropic:a", "anthropic:b", "anthropic:d"],
  );
  assert.deepEqual(
    sortSessionsByUsage(sessions, "tokens").map((session) => session.id),
    ["anthropic:d", "anthropic:a", "anthropic:b", "anthropic:c"],
  );
  assert.equal(JSON.stringify(sessions), before);
});

test("a range with no calls has no series and no sessions", () => {
  const snapshot = aggregateUsage([], { range: "24h", nowMs: NOW });
  assert.deepEqual(snapshot.series, []);
});
