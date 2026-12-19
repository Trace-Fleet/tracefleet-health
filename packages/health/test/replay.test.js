import { test } from "node:test";
import assert from "node:assert/strict";
import { createReplay } from "../src/replay.js";
import { mergeHistory } from "../src/history.js";
import { orderCalls } from "../src/order.js";

const T0 = Date.parse("2026-12-18T12:00:00Z");
const MINUTE = 60_000;

function call(overrides = {}) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: T0,
    durationMs: 1000,
    ttftMs: 500,
    costUsd: 0.01,
    sessionId: "s1",
    canary: false,
    ...overrides,
  };
}

const HISTORY = [
  call({ atMs: T0, sessionId: "a" }),
  call({ atMs: T0 + MINUTE, sessionId: "a", ok: false, durationMs: null, ttftMs: null }),
  call({ atMs: T0 + 2 * MINUTE, sessionId: "b", durationMs: 4000 }),
];

test("empty history has no range, no cursor positions to read, and no fleet to draw", () => {
  const replay = createReplay([]);
  assert.equal(replay.count, 0);
  assert.equal(replay.firstAtMs, null);
  assert.equal(replay.lastAtMs, null);
  assert.equal(replay.timeAt(0), null);
  assert.equal(replay.fleetAtCursor(0), null);
  assert.equal(replay.cursorAt(T0), 0);
  assert.deepEqual(replay.fleetAt(T0).providers.map((p) => p.state), ["notReporting", "notReporting", "notReporting", "notReporting"]);
  assert.equal(replay.fleetAt(T0).totals.calls, 0);
});

test("before the first event the fleet is empty; at the exact event time it includes that event", () => {
  const replay = createReplay(HISTORY);
  assert.equal(replay.cursorAt(T0 - 1), 0);
  assert.equal(replay.fleetAt(T0 - 1).totals.calls, 0);
  assert.equal(replay.cursorAt(T0), 1);
  assert.equal(replay.fleetAt(T0).totals.calls, 1);
});

test("after the last event the fleet holds every event, and the cursor stops at the count", () => {
  const replay = createReplay(HISTORY);
  assert.equal(replay.cursorAt(T0 + 10 * MINUTE), 3);
  assert.equal(replay.fleetAt(T0 + 10 * MINUTE).totals.calls, 3);
  assert.equal(replay.fleetAt(T0 + 10 * MINUTE).totals.errors, 1);
});

test("a cursor walks the events in time order, and its time is the event it stands on", () => {
  const replay = createReplay(HISTORY);
  assert.equal(replay.timeAt(0), T0 - 1);
  assert.equal(replay.timeAt(1), T0);
  assert.equal(replay.timeAt(3), T0 + 2 * MINUTE);
  assert.equal(replay.fleetAtCursor(2).totals.calls, 2);
  assert.equal(replay.fleetAtCursor(2).at, new Date(T0 + MINUTE).toISOString());
});

test("a cursor outside the range is refused", () => {
  const replay = createReplay(HISTORY);
  assert.throws(() => replay.timeAt(4), /cursor takes a whole number from 0 to 3/);
  assert.throws(() => replay.timeAt(-1), RangeError);
  assert.throws(() => replay.timeAt(1.5), RangeError);
});

test("out-of-order events replay exactly like ordered ones", () => {
  const ordered = createReplay(HISTORY);
  const shuffled = createReplay([HISTORY[2], HISTORY[0], HISTORY[1]]);
  assert.equal(shuffled.count, ordered.count);
  assert.equal(shuffled.firstAtMs, ordered.firstAtMs);
  for (const cursor of [0, 1, 2, 3]) {
    assert.deepEqual(shuffled.fleetAtCursor(cursor), ordered.fleetAtCursor(cursor), `cursor ${cursor}`);
  }
});

test("replaying the same history twice gives the same maps", () => {
  const first = createReplay(HISTORY);
  const second = createReplay(HISTORY);
  for (let cursor = 0; cursor <= first.count; cursor += 1) {
    assert.deepEqual(second.fleetAtCursor(cursor), first.fleetAtCursor(cursor));
  }
});

test("a window narrows the scrub range, but the fleet still reads the history before it", () => {
  const replay = createReplay(HISTORY, { fromMs: T0 + MINUTE, toMs: T0 + 2 * MINUTE });
  assert.equal(replay.count, 2);
  assert.equal(replay.firstAtMs, T0 + MINUTE);
  assert.equal(replay.lastAtMs, T0 + 2 * MINUTE);
  assert.equal(replay.cursorAt(T0 + MINUTE), 1);
  assert.equal(replay.fleetAt(T0 + MINUTE).totals.calls, 2);
  assert.equal(replay.fleetAtCursor(0).totals.calls, 1);
});

test("a closed window with no events has nothing to scrub, and its one position is the window end", () => {
  const replay = createReplay(HISTORY, { fromMs: T0 + 10 * MINUTE, toMs: T0 + 20 * MINUTE });
  assert.equal(replay.count, 0);
  assert.equal(replay.timeAt(0), T0 + 20 * MINUTE);
  assert.equal(replay.fleetAtCursor(0).at, new Date(T0 + 20 * MINUTE).toISOString());
  assert.equal(replay.fleetAt(T0 + 15 * MINUTE).totals.calls, 2);
});

test("an open window with no events ends at the last recorded call", () => {
  const replay = createReplay(HISTORY, { fromMs: T0 + 10 * MINUTE });
  assert.equal(replay.count, 0);
  assert.equal(replay.timeAt(0), T0 + 2 * MINUTE);
  assert.equal(replay.fleetAtCursor(0).totals.calls, 3);
});

test("a window with no events over an empty history has no position to read", () => {
  const replay = createReplay([], { fromMs: T0, toMs: T0 + MINUTE });
  assert.equal(replay.count, 0);
  assert.equal(replay.fleetAtCursor(0), null);
});

test("cursors step through calls that share a timestamp one at a time", () => {
  const tied = [call({ atMs: T0, sessionId: "x" }), call({ atMs: T0, sessionId: "y", ok: false, durationMs: null, ttftMs: null })];
  const replay = createReplay(tied);
  assert.equal(replay.fleetAtCursor(0).totals.calls, 0);
  assert.equal(replay.fleetAtCursor(1).totals.calls, 1);
  assert.equal(replay.fleetAtCursor(2).totals.calls, 2);
  assert.equal(replay.fleetAtCursor(2).totals.errors, 1);
  assert.equal(replay.fleetAt(T0).totals.calls, 2);
});

test("NaN bounds are refused", () => {
  assert.throws(() => createReplay(HISTORY, { fromMs: Number.NaN }), /numeric bounds/);
});

test("orderCalls sorts by time and breaks ties by content, so ties never depend on input order", () => {
  const a = call({ atMs: T0, provider: "anthropic" });
  const b = call({ atMs: T0, provider: "xai", model: "grok-5" });
  assert.deepEqual(orderCalls([a, b]), orderCalls([b, a]));
});

test("mergeHistory keeps each store call once and adds only the snapshot calls the store lacks", () => {
  const snapshotCall = call({ atMs: T0 + 3 * MINUTE, sessionId: "c" });
  const merged = mergeHistory(HISTORY, [{ calls: [HISTORY[0], snapshotCall] }]);
  assert.equal(merged.length, 4);
  assert.equal(merged.filter((c) => c.atMs === T0).length, 1);
  assert.equal(merged.at(-1).atMs, T0 + 3 * MINUTE);
});

test("mergeHistory counts duplicates the way the store does, so two real calls stay two", () => {
  const twin = call({ atMs: T0, sessionId: "same" });
  const store = [twin, { ...twin }];
  assert.equal(mergeHistory(store, [{ calls: [twin] }]).length, 2);
  assert.equal(mergeHistory([twin], [{ calls: [twin, { ...twin }] }]).length, 2);
});

test("a call in two overlapping snapshots is added once", () => {
  const shared = call({ atMs: T0 + 5 * MINUTE, sessionId: "late" });
  const merged = mergeHistory([], [{ calls: [shared] }, { calls: [shared] }]);
  assert.equal(merged.length, 1);
});

test("a snapshot holding two copies of a call that the store has once adds the missing copy", () => {
  const shared = call({ atMs: T0 + 5 * MINUTE, sessionId: "late" });
  assert.equal(mergeHistory([shared], [{ calls: [shared, { ...shared }] }]).length, 2);
});

test("replay over merged history sees a call that only a flight snapshot kept", () => {
  const onlyInSnapshot = call({ atMs: T0 + 4 * MINUTE, sessionId: "gone-from-store", ok: false, durationMs: null, ttftMs: null });
  const replay = createReplay(mergeHistory(HISTORY, [{ calls: [onlyInSnapshot] }]));
  assert.equal(replay.count, 4);
  assert.equal(replay.fleetAt(T0 + 4 * MINUTE).totals.errors, 2);
});
