import { test } from "node:test";
import assert from "node:assert/strict";
import { fleetMap } from "../src/fleet.js";
import { renderFleet } from "../src/fleet-view.js";
import { withProviderStatus } from "../src/view.js";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const MINUTE = 60_000;
const ANSI = /\x1b\[[0-9;]*m/g;

function call(overrides = {}) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: NOW - MINUTE,
    durationMs: 1000,
    ttftMs: 500,
    costUsd: 0.01,
    sessionId: "live",
    canary: false,
    ...overrides,
  };
}

const BASELINE = Array.from({ length: 30 }, (_, i) => call({ atMs: NOW - 2 * 24 * 60 * MINUTE + i * MINUTE, sessionId: null }));
const LIVE = [
  ...BASELINE,
  call({ atMs: NOW - 20_000 }),
  call({ atMs: NOW - 10_000, ok: false, durationMs: null, ttftMs: null }),
  call({ provider: "xai", model: "grok-5", atMs: NOW - 5 * MINUTE, sessionId: "grok" }),
];

test("the frame names the heading, the summary, each provider's numbers, the sessions and the recent activity", () => {
  const text = renderFleet(fleetMap(LIVE, { nowMs: NOW }), { storePath: "/state/calls.jsonl" });
  assert.equal(
    text.split("\n")[0],
    "AI providers · live fleet  ·  last 15m (the last 15 minutes)  ·  2026-12-18 12:00 UTC  ·  /state/calls.jsonl",
  );
  assert.match(text, /● Claude\s+Failing\s+2\s+50%/);
  assert.match(text, /○ Grok\s+Still learning\s+1\s+0%/);
  assert.match(text, /Gemini\s+Not reporting/);
  assert.match(text, /Sessions: 1 running, 0 stuck, 0 finished, 1 failed in the last 24 hours/);
  assert.match(text, /running\s+Grok\s+grok-5\s+started 11:54 UTC/);
  assert.match(text, /Recent activity\n {2}2026-12-18 11:59:50 {2}Claude/);
});

test("the plain frame has no escape codes, and a coloured one reads the same once they are removed", () => {
  const map = fleetMap(LIVE, { nowMs: NOW });
  const plain = renderFleet(map);
  const coloured = renderFleet(map, { color: true });
  assert.equal(plain.includes("\x1b["), false);
  assert.ok(coloured.includes("\x1b[31m"));
  assert.equal(coloured.replace(ANSI, ""), plain);
});

test("the columns line up: every provider's state starts under the STATE heading", () => {
  const lines = renderFleet(fleetMap(LIVE, { nowMs: NOW })).split("\n");
  const column = lines.find((line) => line.includes("PROVIDER")).indexOf("STATE");
  const rows = lines.filter((line) => /^ {2}[●○] /.test(line));
  assert.equal(rows.length, 4);
  for (const row of rows) {
    assert.match(row.slice(column), /^(Failing|Still learning|Normal|Slower than usual|Not reporting)/, row);
  }
});

test("a provider with a status-feed note shows the note under its row", () => {
  const failing = [
    call({ ok: false, durationMs: null, ttftMs: null }),
    call({ ok: false, durationMs: null, ttftMs: null, atMs: NOW - 2 * MINUTE }),
  ];
  const view = withProviderStatus(fleetMap([...BASELINE, ...failing], { nowMs: NOW }), {
    anthropic: { level: "major", sinceMs: NOW - 30 * MINUTE },
  });
  const lines = renderFleet(view).split("\n");
  const row = lines.findIndex((line) => line.includes("● Claude"));
  assert.match(lines[row + 1], /^ {4}Anthropic status: partial outage since /);
});

test("an empty fleet says so in both lists", () => {
  const text = renderFleet(fleetMap([], { nowMs: NOW }));
  assert.match(text, /No running or stuck sessions\./);
  assert.match(text, /No calls yet\./);
});

test("a canary row is labelled in the recent activity list", () => {
  const text = renderFleet(fleetMap([call({ canary: true })], { nowMs: NOW }));
  assert.match(text, /ok\s+1\.0 s {2}canary$/m);
});

test("a replay heading replaces the live title", () => {
  const text = renderFleet(fleetMap(LIVE, { nowMs: NOW }), { heading: "Replay · cursor 4 of 9" });
  assert.ok(text.startsWith("Replay · cursor 4 of 9  ·  last 15m"));
});
