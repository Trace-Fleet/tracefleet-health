import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIVITY_LIMIT, fleetMap } from "../src/fleet.js";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const MINUTE = 60_000;

function call(overrides = {}) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: NOW - MINUTE,
    durationMs: 1000,
    ttftMs: 500,
    costUsd: 0.01,
    sessionId: null,
    canary: false,
    ...overrides,
  };
}

function baseline(count, overrides = {}) {
  return Array.from({ length: count }, (_, i) => call({ atMs: NOW - 2 * 24 * 60 * MINUTE + i * MINUTE, ...overrides }));
}

function recent(count, overrides = {}) {
  return Array.from({ length: count }, (_, i) => call({ atMs: NOW - (i + 1) * 10_000, ...overrides }));
}

function provider(map, id) {
  return map.providers.find((p) => p.id === id);
}

test("providers keep one fixed order in every window, whatever their state", () => {
  const gemini = { provider: "google", model: "gemini-4-neon" };
  const calls = [
    ...baseline(30),
    ...recent(5),
    ...baseline(30, gemini),
    ...recent(5, { ...gemini, ok: false, durationMs: null, ttftMs: null }),
    call({ provider: "zeta", model: "z-1" }),
    call({ provider: "alpha", model: "a-1", ok: false }),
  ];
  for (const window of ["15m", "1h", "1d"]) {
    const map = fleetMap(calls, { nowMs: NOW, window });
    assert.equal(provider(map, "google").state, "failing", window);
    assert.deepEqual(
      map.providers.map((p) => p.id),
      ["anthropic", "xai", "openai", "google", "alpha", "zeta"],
      window,
    );
  }
});

test("every known provider is listed, providers with no calls in 7 days are not reporting, and the map is stamped with nowMs", () => {
  const map = fleetMap([...baseline(30), ...recent(5)], { nowMs: NOW });
  assert.deepEqual(
    map.providers.map((p) => [p.id, p.state]),
    [
      ["anthropic", "normal"],
      ["xai", "notReporting"],
      ["openai", "notReporting"],
      ["google", "notReporting"],
    ],
  );
  assert.equal(map.at, "2026-12-18T12:00:00.000Z");
  assert.equal(map.window, "15m");
  assert.equal(map.state, "normal");
});

test("a slow provider carries its severity and the detail row that explains it", () => {
  const map = fleetMap([...baseline(30), ...recent(5, { durationMs: 1600 })], { nowMs: NOW });
  const claude = provider(map, "anthropic");
  assert.equal(claude.state, "slower");
  assert.equal(claude.severity, "warning");
  assert.equal(claude.details.find((d) => d.label === "Slow replies").severity, "warning");
  assert.equal(map.severity, "warning");
});

test("a failing provider reports its failure count in totals and on the card", () => {
  const map = fleetMap(
    [...baseline(30), ...recent(7), ...recent(3, { ok: false, durationMs: null, ttftMs: null })],
    { nowMs: NOW },
  );
  assert.equal(provider(map, "anthropic").state, "failing");
  assert.equal(provider(map, "anthropic").metrics.errorRate, "30%");
  assert.deepEqual(map.totals, { calls: 10, errors: 3 });
  assert.equal(map.severity, "urgent");
});

test("running and stuck sessions are counted per provider and listed newest first", () => {
  const calls = [
    call({ sessionId: "live", atMs: NOW - 30_000 }),
    call({ sessionId: "live", atMs: NOW - 40_000 }),
    call({ sessionId: "quiet", atMs: NOW - 12 * MINUTE }),
    call({ provider: "xai", model: "grok-5", sessionId: "grok", atMs: NOW - 60_000 }),
    call({ sessionId: "done", atMs: NOW - 3 * 60 * MINUTE }),
  ];
  const map = fleetMap(calls, { nowMs: NOW });
  assert.equal(provider(map, "anthropic").activeSessions, 2);
  assert.equal(provider(map, "xai").activeSessions, 1);
  assert.equal(provider(map, "openai").activeSessions, 0);
  assert.equal(map.sessions.activeCount, 3);
  assert.deepEqual(map.sessions.counts, { running: 2, stuck: 1, finished: 1, failed: 0 });
  assert.deepEqual(
    map.sessions.active.map((s) => [s.providerName, s.status]),
    [
      ["Claude", "running"],
      ["Grok", "running"],
      ["Claude", "stuck"],
    ],
  );
});

test("a session with a failed call is failed, not active", () => {
  const map = fleetMap([call({ sessionId: "broken", ok: false, durationMs: null, ttftMs: null })], { nowMs: NOW });
  assert.equal(map.sessions.activeCount, 0);
  assert.equal(map.sessions.counts.failed, 1);
});

test("recent activity is newest first, capped, and ignores calls after nowMs", () => {
  const calls = [
    ...recent(ACTIVITY_LIMIT + 4),
    call({ atMs: NOW + MINUTE, durationMs: 9000 }),
  ];
  const map = fleetMap(calls, { nowMs: NOW });
  assert.equal(map.activity.length, ACTIVITY_LIMIT);
  assert.equal(map.activity[0].atMs, NOW - 10_000);
  assert.ok(map.activity.every((entry, i, all) => i === 0 || all[i - 1].atMs >= entry.atMs));
  assert.ok(map.activity.every((entry) => entry.atMs <= NOW));
});

test("canary rows appear in activity marked as canary and never count as sessions", () => {
  const map = fleetMap([call({ canary: true, sessionId: "probe" })], { nowMs: NOW });
  assert.equal(map.activity[0].canary, true);
  assert.equal(map.sessions.activeCount, 0);
  assert.equal(map.sessions.counts.running, 0);
});

test("the window is validated and nowMs is required", () => {
  assert.throws(() => fleetMap([], { nowMs: NOW, window: "1w" }), /window takes 15m, 1h, 1d/);
  assert.throws(() => fleetMap([], {}), /finite nowMs/);
});

test("the same input always gives the same map, whatever order the calls arrive in", () => {
  const calls = [...baseline(20), ...recent(6, { sessionId: "s" }), call({ provider: "xai", model: "grok-5" })];
  const forward = fleetMap(calls, { nowMs: NOW });
  const reversed = fleetMap([...calls].reverse(), { nowMs: NOW });
  assert.deepEqual(reversed, forward);
  assert.deepEqual(fleetMap(calls, { nowMs: NOW }), forward);
});

test("a fleet map round-trips through JSON, so the Qt app can read it", () => {
  const map = fleetMap([...baseline(30), ...recent(5, { sessionId: "s" })], { nowMs: NOW });
  assert.deepEqual(JSON.parse(JSON.stringify(map)), map);
});
