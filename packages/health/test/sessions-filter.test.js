import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregateSessions, providerSelection, statusSelection } from "../src/sessions.js";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const MINUTE = 60_000;

function call(overrides = {}) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: NOW - MINUTE,
    durationMs: 1000,
    ttftMs: 100,
    costUsd: null,
    sessionId: "sess",
    inputTokens: 1000,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    ...overrides,
  };
}

// One session per status, across two providers: running and stuck on Claude,
// finished and failed on Codex, and a Grok session that is running.
const MIXED = [
  call({ sessionId: "claude-running", provider: "anthropic", atMs: NOW - MINUTE }),
  call({ sessionId: "claude-stuck", provider: "anthropic", atMs: NOW - 10 * MINUTE }),
  call({ sessionId: "codex-finished", provider: "openai", atMs: NOW - 45 * MINUTE }),
  call({ sessionId: "codex-failed", provider: "openai", atMs: NOW - MINUTE, ok: false }),
  call({ sessionId: "grok-running", provider: "xai", atMs: NOW - 2 * MINUTE }),
];

function ids(snapshot) {
  return snapshot.sessions.map((row) => row.id);
}

function run(overrides = {}) {
  return aggregateSessions(MIXED, { nowMs: NOW, range: "24h", ...overrides });
}

test("providerSelection: empty, all, and undefined mean every provider", () => {
  assert.deepEqual(providerSelection(undefined), []);
  assert.deepEqual(providerSelection(null), []);
  assert.deepEqual(providerSelection(""), []);
  assert.deepEqual(providerSelection("all"), []);
  assert.deepEqual(providerSelection([]), []);
  assert.deepEqual(providerSelection(["all"]), []);
  assert.deepEqual(providerSelection("openai,all"), []);
});

test("providerSelection: accepts one id, a comma list, or an array, deduplicated and sorted", () => {
  assert.deepEqual(providerSelection("openai"), ["openai"]);
  assert.deepEqual(providerSelection("xai,anthropic"), ["anthropic", "xai"]);
  assert.deepEqual(providerSelection(["xai", "anthropic", "xai"]), ["anthropic", "xai"]);
  assert.deepEqual(providerSelection(" openai , , anthropic ,openai"), ["anthropic", "openai"]);
});

test("statusSelection: returns statuses in the fixed lifecycle order", () => {
  assert.deepEqual(statusSelection("failed,running"), ["running", "failed"]);
  assert.deepEqual(statusSelection(["stuck", "running", "stuck"]), ["running", "stuck"]);
  assert.deepEqual(statusSelection("stuck"), ["stuck"]);
  assert.deepEqual(statusSelection("all"), []);
  assert.deepEqual(statusSelection(["running", "all"]), []);
});

test("statusSelection rejects an unknown status, even beside valid ones", () => {
  assert.throws(() => statusSelection("running,paused"), /status takes all, running, stuck, finished, failed\./);
  assert.throws(() => statusSelection("paused"), /status takes all/);
});

test("aggregateSessions: no provider or status filter returns every session", () => {
  const snapshot = run();
  assert.equal(snapshot.sessionCount, 5);
  assert.equal(snapshot.providerFilter, "all");
  assert.equal(snapshot.statusFilter, "all");
  assert.deepEqual(snapshot.providers, []);
  assert.deepEqual(snapshot.statuses, []);
});

test("aggregateSessions: empty, all, and [] behave the same as no filter", () => {
  const baseline = ids(run());
  for (const value of ["", "all", [], ["all"]]) {
    assert.deepEqual(ids(run({ provider: value, status: value })), baseline, `value ${JSON.stringify(value)}`);
  }
});

test("aggregateSessions: several providers keep each of them and nothing else", () => {
  const snapshot = run({ provider: ["openai", "anthropic"] });
  assert.deepEqual(new Set(snapshot.sessions.map((row) => row.provider)), new Set(["anthropic", "openai"]));
  assert.equal(snapshot.sessionCount, 4);
  assert.equal(snapshot.providerFilter, "anthropic,openai");
  assert.deepEqual(snapshot.providers, ["anthropic", "openai"]);
});

test("aggregateSessions: a comma list gives the same rows as an array", () => {
  assert.deepEqual(ids(run({ provider: "openai,anthropic" })), ids(run({ provider: ["anthropic", "openai"] })));
});

test("aggregateSessions: running and stuck together, not finished or failed", () => {
  const snapshot = run({ status: ["running", "stuck"] });
  assert.deepEqual(
    snapshot.sessions.map((row) => row.status).sort(),
    ["running", "running", "stuck"],
  );
  assert.equal(snapshot.statusFilter, "running,stuck");
  assert.deepEqual(snapshot.statuses, ["running", "stuck"]);
  assert.equal(snapshot.sessionCount, 3);
});

test("aggregateSessions: a status list accepts the comma form too", () => {
  assert.deepEqual(ids(run({ status: "running,stuck" })), ids(run({ status: ["running", "stuck"] })));
});

test("aggregateSessions: provider and status filters combine as an intersection", () => {
  const snapshot = run({ provider: ["anthropic", "xai"], status: "running,stuck" });
  assert.deepEqual(ids(snapshot).sort(), ["anthropic:claude-running", "anthropic:claude-stuck", "xai:grok-running"]);
});

test("aggregateSessions: one provider and one status narrows to that intersection", () => {
  const snapshot = run({ provider: "openai", status: "running" });
  assert.equal(snapshot.sessionCount, 0);
  const failed = run({ provider: ["openai"], status: ["failed", "finished"] });
  assert.deepEqual(failed.sessions.map((row) => row.status).sort(), ["failed", "finished"]);
});

test("aggregateSessions: an unknown provider id matches nothing, as it always has", () => {
  assert.equal(run({ provider: "nobody" }).sessionCount, 0);
  assert.equal(run({ provider: ["nobody", "anthropic"] }).sessionCount, 2);
});

test("aggregateSessions: an unknown status throws before any work", () => {
  assert.throws(() => run({ status: ["running", "paused"] }), /status takes all/);
});

test("aggregateSessions: single-value callers see the same output as before", () => {
  const snapshot = run({ provider: "xai", status: "running" });
  assert.equal(snapshot.providerFilter, "xai");
  assert.equal(snapshot.statusFilter, "running");
  assert.deepEqual(snapshot.providers, ["xai"]);
  assert.deepEqual(snapshot.statuses, ["running"]);
  assert.deepEqual(ids(snapshot), ["xai:grok-running"]);
});

test("aggregateSessions: duplicate ids in an array do not change the result", () => {
  const once = run({ provider: ["openai"], status: ["failed"] });
  const twice = run({ provider: ["openai", "openai"], status: ["failed", "failed", "failed"] });
  assert.deepEqual(twice.sessions, once.sessions);
  assert.equal(twice.providerFilter, "openai");
  assert.equal(twice.statusFilter, "failed");
});

test("aggregateSessions: rows stay newest activity first under any filter", () => {
  const snapshot = run({ provider: ["anthropic", "xai"], status: ["running", "stuck"] });
  const activity = snapshot.sessions.map((row) => row.lastActivityMs);
  assert.deepEqual(activity, [...activity].sort((a, b) => b - a));
});
