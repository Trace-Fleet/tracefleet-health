import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aggregateSessions,
  ANON_SESSION_ID_PREFIX,
  attributedSessionKey,
  callCompletedAtMs,
  callStartedAtMs,
  clusterUnattributedCalls,
  DEFAULT_FINISH_AFTER_MS,
  DEFAULT_IDLE_THRESHOLD_MS,
  DEFAULT_UNATTRIBUTED_GAP_MS,
  deriveSessionStatus,
  querySessions,
} from "../src/sessions.js";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 3600_000;

function call(overrides = {}) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: NOW - 60_000,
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

test("attributedSessionKey uses vendor session id", () => {
  assert.deepEqual(attributedSessionKey(call({ provider: "xai", sessionId: "abc" })), {
    id: "xai:abc",
    sessionId: "abc",
    synthetic: false,
  });
});

test("callCompletedAtMs is the collector at; callStartedAtMs subtracts duration", () => {
  const c = call({ atMs: NOW, durationMs: 120_000 });
  assert.equal(callCompletedAtMs(c), NOW);
  assert.equal(callStartedAtMs(c), NOW - 120_000);
  assert.equal(callStartedAtMs(call({ atMs: NOW, durationMs: null })), NOW);
});

test("clusterUnattributedCalls merges nearby calls per provider under anon ids", () => {
  const clusters = clusterUnattributedCalls(
    [
      call({ provider: "openai", sessionId: null, atMs: NOW - 5 * MINUTE, durationMs: 1000, inputTokens: null }),
      call({ provider: "openai", sessionId: null, atMs: NOW - 4 * MINUTE, durationMs: 500, inputTokens: null }),
      call({ provider: "openai", sessionId: null, atMs: NOW - 40 * MINUTE, durationMs: 100, inputTokens: null }),
      call({ provider: "xai", sessionId: null, atMs: NOW - 4 * MINUTE, durationMs: 100, inputTokens: 10 }),
    ],
    15 * MINUTE,
  );
  assert.equal(clusters.length, 3);
  const openaiNear = clusters.find((c) => c.provider === "openai" && c.calls.length === 2);
  const openaiFar = clusters.find((c) => c.provider === "openai" && c.calls.length === 1);
  const xai = clusters.find((c) => c.provider === "xai");
  assert.ok(openaiNear);
  assert.ok(openaiFar);
  assert.equal(xai.calls.length, 1);
  assert.equal(openaiNear.id.startsWith(`${ANON_SESSION_ID_PREFIX}openai:`), true);
});

test("clusterUnattributedCalls splits when the gap exceeds the threshold", () => {
  const clusters = clusterUnattributedCalls(
    [
      call({ provider: "openai", sessionId: null, atMs: NOW - 20 * MINUTE, durationMs: 0 }),
      call({ provider: "openai", sessionId: null, atMs: NOW - 4 * MINUTE, durationMs: 0 }),
    ],
    15 * MINUTE,
  );
  assert.equal(clusters.length, 2);
});

test("deriveSessionStatus: failed wins over running", () => {
  assert.equal(
    deriveSessionStatus({ errorCount: 1, lastActivityMs: NOW - 1000 }, NOW, {
      idleThresholdMs: DEFAULT_IDLE_THRESHOLD_MS,
      finishAfterMs: DEFAULT_FINISH_AFTER_MS,
    }),
    "failed",
  );
});

test("deriveSessionStatus: running within idle threshold", () => {
  assert.equal(
    deriveSessionStatus({ errorCount: 0, lastActivityMs: NOW - 2 * MINUTE }, NOW, {
      idleThresholdMs: 5 * MINUTE,
      finishAfterMs: 30 * MINUTE,
    }),
    "running",
  );
});

test("deriveSessionStatus: stuck between idle and finish-after", () => {
  assert.equal(
    deriveSessionStatus({ errorCount: 0, lastActivityMs: NOW - 10 * MINUTE }, NOW, {
      idleThresholdMs: 5 * MINUTE,
      finishAfterMs: 30 * MINUTE,
    }),
    "stuck",
  );
});

test("deriveSessionStatus: finished after finish-after window", () => {
  assert.equal(
    deriveSessionStatus({ errorCount: 0, lastActivityMs: NOW - 45 * MINUTE }, NOW, {
      idleThresholdMs: 5 * MINUTE,
      finishAfterMs: 30 * MINUTE,
    }),
    "finished",
  );
});

test("aggregateSessions treats at as completion so long calls do not look recent", () => {
  const snapshot = aggregateSessions(
    [
      call({
        sessionId: "long",
        atMs: NOW - 12 * MINUTE,
        durationMs: 10 * MINUTE,
        inputTokens: 100,
        outputTokens: 0,
      }),
    ],
    {
      nowMs: NOW,
      range: "24h",
      idleThresholdMs: 5 * MINUTE,
      finishAfterMs: 30 * MINUTE,
    },
  );
  const row = snapshot.sessions[0];
  assert.equal(row.lastActivityMs, NOW - 12 * MINUTE);
  assert.equal(row.startMs, NOW - 22 * MINUTE);
  assert.equal(row.status, "stuck");
});

test("aggregateSessions groups by session id and sums tokens, cost, errors", () => {
  const snapshot = aggregateSessions(
    [
      call({
        sessionId: "s1",
        atMs: NOW - 3 * MINUTE,
        durationMs: 500,
        inputTokens: 1_000_000,
        outputTokens: 0,
      }),
      call({
        sessionId: "s1",
        atMs: NOW - 2 * MINUTE,
        durationMs: 1500,
        ok: false,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: null,
        cacheCreationTokens: null,
      }),
      call({
        provider: "xai",
        model: "grok-4.7",
        sessionId: "g1",
        atMs: NOW - 1 * MINUTE,
        inputTokens: 100,
        outputTokens: 10,
      }),
    ],
    { nowMs: NOW, range: "24h" },
  );
  assert.equal(snapshot.sessionCount, 2);
  const failed = snapshot.sessions.find((s) => s.sessionId === "s1");
  const other = snapshot.sessions.find((s) => s.sessionId === "g1");
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCount, 1);
  assert.equal(failed.callCount, 2);
  assert.equal(failed.tokens.uncachedInput, 1_000_000);
  assert.equal(failed.cost.kind, "priced");
  assert.equal(other.status, "running");
  assert.equal(other.cost.kind, "priced");
  assert.equal(snapshot.sessions[0].sessionId, "g1");
});

test("aggregateSessions surfaces unpriced tokens beside a priced subtotal", () => {
  const snapshot = aggregateSessions(
    [
      call({
        sessionId: "mix",
        atMs: NOW - MINUTE,
        model: "claude-haiku-5-5",
        inputTokens: 1_000_000,
        outputTokens: 0,
      }),
      call({
        sessionId: "mix",
        atMs: NOW - 30_000,
        model: "mystery-model",
        inputTokens: 1_000_000,
        outputTokens: 0,
      }),
    ],
    { nowMs: NOW, range: "24h" },
  );
  const row = snapshot.sessions[0];
  assert.equal(row.cost.kind, "priced");
  assert.equal(row.cost.usd, 0.1);
  assert.equal(row.unpricedTokens, 1_000_000);
});

test("aggregateSessions clusters null session ids by provider time proximity", () => {
  const snapshot = aggregateSessions(
    [
      call({
        provider: "openai",
        model: "gpt-6-luna",
        sessionId: null,
        atMs: NOW - 3 * MINUTE,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
      }),
      call({
        provider: "openai",
        model: "gpt-6-luna",
        sessionId: null,
        atMs: NOW - 2 * MINUTE,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
      }),
      call({
        provider: "openai",
        model: "gpt-6.3-astra",
        sessionId: null,
        atMs: NOW - 50 * MINUTE,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
      }),
      call({ sessionId: "shared", atMs: NOW - 3000, inputTokens: 30 }),
      call({ sessionId: "shared", atMs: NOW - 4000, inputTokens: 40 }),
    ],
    { nowMs: NOW, range: "24h", unattributedGapMs: DEFAULT_UNATTRIBUTED_GAP_MS },
  );
  assert.equal(snapshot.sessionCount, 3);
  const synthetic = snapshot.sessions.filter((s) => s.synthetic);
  assert.equal(synthetic.length, 2);
  assert.equal(synthetic.find((s) => s.callCount === 2).provider, "openai");
  assert.equal(snapshot.sessions.find((s) => s.sessionId === "shared").callCount, 2);
});

test("aggregateSessions uses the latest completed model on a synthetic session", () => {
  const snapshot = aggregateSessions(
    [
      call({
        provider: "openai",
        sessionId: null,
        atMs: NOW - 3 * MINUTE,
        durationMs: 100,
        model: "gpt-6-luna",
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
      }),
      call({
        provider: "openai",
        sessionId: null,
        atMs: NOW - 2 * MINUTE,
        durationMs: 100,
        model: "gpt-6.3-astra",
        inputTokens: 10,
        outputTokens: 0,
      }),
    ],
    { nowMs: NOW, range: "24h" },
  );
  assert.equal(snapshot.sessionCount, 1);
  assert.equal(snapshot.sessions[0].model, "gpt-6.3-astra");
});

test("aggregateSessions does not treat each null-session call as its own session", () => {
  const many = Array.from({ length: 20 }, (_, i) =>
    call({
      provider: "openai",
      sessionId: null,
      atMs: NOW - (20 - i) * 30_000,
      durationMs: 100,
      model: "gpt-6-luna",
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
    }),
  );
  const snapshot = aggregateSessions(many, { nowMs: NOW, range: "24h" });
  assert.equal(snapshot.sessionCount, 1);
  assert.equal(snapshot.sessions[0].callCount, 20);
  assert.equal(snapshot.sessions[0].synthetic, true);
});

test("aggregateSessions keeps earlier attributed calls when a session crosses the range", () => {
  const snapshot = aggregateSessions(
    [
      call({
        sessionId: "cross",
        atMs: NOW - 25 * HOUR,
        durationMs: 1000,
        ok: false,
        inputTokens: 100,
        outputTokens: 0,
      }),
      call({
        sessionId: "cross",
        atMs: NOW - MINUTE,
        durationMs: 500,
        inputTokens: 50,
        outputTokens: 0,
      }),
    ],
    { nowMs: NOW, range: "24h" },
  );
  assert.equal(snapshot.sessionCount, 1);
  assert.equal(snapshot.sessions[0].callCount, 2);
  assert.equal(snapshot.sessions[0].errorCount, 1);
  assert.equal(snapshot.sessions[0].status, "failed");
});

test("aggregateSessions synthetic ids do not collide with vendor session ids", () => {
  const snapshot = aggregateSessions(
    [
      call({
        provider: "openai",
        sessionId: null,
        atMs: 1000,
        durationMs: 0,
        model: "gpt-6-luna",
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
      }),
      call({
        provider: "openai",
        sessionId: "unattributed:1000",
        atMs: 1000,
        durationMs: 0,
        model: "gpt-6.3-astra",
        ok: false,
        inputTokens: 10,
        outputTokens: 0,
      }),
    ],
    { nowMs: 2000, range: "24h" },
  );
  assert.equal(snapshot.sessionCount, 2);
  assert.ok(snapshot.sessions.some((s) => s.id === `${ANON_SESSION_ID_PREFIX}openai:1000`));
  assert.ok(snapshot.sessions.some((s) => s.id === "openai:unattributed:1000" && s.errorCount === 1));
});

test("aggregateSessions filters by vendor and status", () => {
  const calls = [
    call({ provider: "anthropic", sessionId: "a", atMs: NOW - MINUTE }),
    call({ provider: "openai", sessionId: "o", atMs: NOW - MINUTE, model: "gpt-6.3-astra" }),
    call({
      provider: "anthropic",
      sessionId: "old",
      atMs: NOW - 40 * MINUTE,
      durationMs: 100,
    }),
  ];
  const byVendor = aggregateSessions(calls, { nowMs: NOW, range: "24h", provider: "openai" });
  assert.equal(byVendor.sessionCount, 1);
  assert.equal(byVendor.sessions[0].provider, "openai");

  const finished = aggregateSessions(calls, {
    nowMs: NOW,
    range: "24h",
    status: "finished",
    idleThresholdMs: 5 * MINUTE,
    finishAfterMs: 30 * MINUTE,
  });
  assert.equal(finished.sessionCount, 1);
  assert.equal(finished.sessions[0].sessionId, "old");
  assert.equal(finished.sessions[0].status, "finished");
});

test("aggregateSessions marks stuck when idle past threshold but before finish-after", () => {
  const snapshot = aggregateSessions(
    [call({ sessionId: "quiet", atMs: NOW - 12 * MINUTE, durationMs: 100 })],
    {
      nowMs: NOW,
      range: "24h",
      idleThresholdMs: 5 * MINUTE,
      finishAfterMs: 30 * MINUTE,
    },
  );
  assert.equal(snapshot.sessions[0].status, "stuck");
});

test("aggregateSessions reports clamped finishAfterMs when idle is larger", () => {
  const snapshot = aggregateSessions(
    [call({ sessionId: "x", atMs: NOW - 41 * MINUTE, durationMs: 0 })],
    {
      nowMs: NOW,
      range: "24h",
      idleThresholdMs: 40 * MINUTE,
      finishAfterMs: 30 * MINUTE,
    },
  );
  assert.equal(snapshot.idleThresholdMs, 40 * MINUTE);
  assert.equal(snapshot.finishAfterMs, 40 * MINUTE);
  assert.equal(snapshot.sessions[0].status, "finished");
});

test("aggregateSessions includeCalls attaches ordered calls with offsets and cost", () => {
  const snapshot = aggregateSessions(
    [
      call({ sessionId: "t", atMs: NOW - 2000, durationMs: 100, inputTokens: 1_000_000 }),
      call({
        sessionId: "t",
        atMs: NOW - 1000,
        durationMs: 200,
        ok: false,
        model: "unknown-model-xyz",
        inputTokens: 10,
      }),
    ],
    { nowMs: NOW, range: "24h", includeCalls: true },
  );
  const row = snapshot.sessions[0];
  assert.equal(row.calls.length, 2);
  assert.equal(row.calls[0].atMs, NOW - 2000);
  assert.equal(row.calls[0].startMs, NOW - 2100);
  assert.equal(row.calls[0].startOffsetMs, 0);
  assert.equal(row.calls[0].cost.kind, "priced");
  assert.equal(row.calls[1].ok, false);
  assert.equal(row.calls[1].startOffsetMs, NOW - 1200 - (NOW - 2100));
  assert.equal(row.calls[1].cost.kind, "unpriced");
});

test("aggregateSessions orders timeline by start even when completion order differs", () => {
  const snapshot = aggregateSessions(
    [
      call({ sessionId: "overlap", atMs: NOW - 1000, durationMs: 500, model: "claude-haiku-5-5", inputTokens: 10 }),
      call({ sessionId: "overlap", atMs: NOW - 1500, durationMs: 2000, model: "claude-haiku-5-5", inputTokens: 20 }),
    ],
    { nowMs: NOW, range: "24h", includeCalls: true },
  );
  const calls = snapshot.sessions[0].calls;
  assert.equal(calls.length, 2);
  assert.equal(calls[0].startMs, NOW - 3500);
  assert.equal(calls[0].atMs, NOW - 1500);
  assert.equal(calls[1].startMs, NOW - 1500);
  assert.equal(calls[1].atMs, NOW - 1000);
  assert.equal(calls[0].startOffsetMs, 0);
  assert.equal(calls[1].startOffsetMs, 2000);
});

test("aggregateSessions prices long-context Grok like Usage", () => {
  const snapshot = aggregateSessions(
    [
      call({
        provider: "xai",
        model: "grok-4.7",
        sessionId: "long",
        atMs: NOW - MINUTE,
        inputTokens: 200_000,
        outputTokens: 0,
      }),
    ],
    { nowMs: NOW, range: "24h", includeCalls: true },
  );
  const row = snapshot.sessions[0];
  assert.equal(row.cost.kind, "priced");
  assert.equal(row.cost.usd, 0.8);
  assert.equal(row.calls[0].cost.kind, "priced");
  assert.equal(row.calls[0].cost.usd, 0.8);
});

test("aggregateSessions id filter returns one session with its clustered calls", () => {
  const nearA = call({
    provider: "openai",
    sessionId: null,
    atMs: NOW - 5 * MINUTE,
    durationMs: 1000,
    model: "gpt-6.3-astra",
    inputTokens: 100,
  });
  const nearB = call({
    provider: "openai",
    sessionId: null,
    atMs: NOW - 4 * MINUTE,
    durationMs: 500,
    model: "gpt-6.3-astra",
    inputTokens: 50,
  });
  const far = call({
    provider: "openai",
    sessionId: null,
    atMs: NOW - 40 * MINUTE,
    durationMs: 100,
    model: "gpt-6.3-astra",
    inputTokens: 10,
  });
  const attributed = call({ sessionId: "shared", atMs: NOW - 3000, inputTokens: 30 });
  const list = aggregateSessions([nearA, nearB, far, attributed], { nowMs: NOW, range: "24h" });
  const anon = list.sessions.find((s) => s.synthetic && s.callCount === 2);
  assert.ok(anon);

  const detail = aggregateSessions([nearA, nearB, far, attributed], {
    nowMs: NOW,
    range: "24h",
    id: anon.id,
  });
  assert.equal(detail.sessionCount, 1);
  assert.equal(detail.idFilter, anon.id);
  assert.equal(detail.nowMs, NOW);
  assert.equal(detail.sessions[0].id, anon.id);
  assert.equal(detail.sessions[0].calls.length, 2);
  assert.deepEqual(
    detail.sessions[0].calls.map((c) => c.startMs),
    [callStartedAtMs(nearA), callStartedAtMs(nearB)],
  );
});

test("aggregateSessions id lookup with frozen nowMs keeps a window-edge anon cluster", () => {
  const DAY = 24 * HOUR;
  const first = call({
    provider: "openai",
    sessionId: null,
    atMs: NOW - DAY + 1000,
    durationMs: 100,
    model: "gpt-6.3-astra",
    inputTokens: 10,
  });
  const second = call({
    provider: "openai",
    sessionId: null,
    atMs: NOW - DAY + 60_000,
    durationMs: 100,
    model: "gpt-6.3-astra",
    inputTokens: 20,
  });
  const list = aggregateSessions([first, second], { nowMs: NOW, range: "24h" });
  assert.equal(list.sessionCount, 1);
  const id = list.sessions[0].id;

  const drifted = aggregateSessions([first, second], { nowMs: NOW + 1500, range: "24h", id });
  assert.equal(drifted.sessionCount, 0);

  const frozen = aggregateSessions([first, second], { nowMs: list.nowMs, range: "24h", id });
  assert.equal(frozen.sessionCount, 1);
  assert.equal(frozen.sessions[0].calls.length, 2);
});

test("aggregateSessions id filter rejects empty ids", () => {
  assert.throws(
    () => aggregateSessions([call()], { nowMs: NOW, range: "24h", id: "" }),
    /id needs a non-empty session id/,
  );
});

test("querySessions reads the store path", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sessions-"));
  const storePath = join(dir, "calls.jsonl");
  const line = JSON.stringify({
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    at: new Date(NOW - MINUTE).toISOString(),
    durationMs: 10,
    inputTokens: 100,
    outputTokens: 1,
    sessionId: "disk",
  });
  await writeFile(storePath, `${line}\n`);
  const snapshot = await querySessions({ storePath, nowMs: NOW, range: "24h" });
  assert.equal(snapshot.sessionCount, 1);
  assert.equal(snapshot.sessions[0].sessionId, "disk");
});
