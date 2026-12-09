import { test } from "node:test";
import assert from "node:assert/strict";
import { report } from "../src/engine.js";
import { renderCards } from "../src/cards.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");

function calls(count, startMsAgo, overrides = {}) {
  return Array.from({ length: count }, (_, i) => ({
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: NOW - startMsAgo - i * 60_000,
    durationMs: 1000,
    ttftMs: 500,
    costUsd: 0.01,
    ...overrides,
  }));
}

test("cards show one box per provider with each model's status, reason and both windows", () => {
  const healthReport = report([...calls(25, 3_600_000), ...calls(4, 0, { durationMs: 2500 })], NOW);
  assert.equal(
    renderCards(healthReport, { demo: true, storePath: "/s/demo/calls.jsonl" }),
    [
      "tracefleet-health  2026-12-08 12:00:00Z  DEMO",
      "last 15m vs the 7 days before  ·  /s/demo/calls.jsonl",
      "",
      "┌ ● anthropic  RED",
      "│ ● claude-haiku-5-5  red  p95 latency 2.5x baseline (2500ms vs 1000ms)",
      "│     last 15m  4 calls  p50 2.5s  p95 2.5s  ttft 500ms  errors 0%  cost $0.0400",
      "│     baseline 25 calls  p50 1.0s  p95 1.0s  ttft 500ms  errors 0%  cost $0.2500",
      "└",
    ].join("\n"),
  );
});

test("color wraps status words and dots in ANSI codes", () => {
  const screen = renderCards(report([...calls(25, 3_600_000), ...calls(3, 0)], NOW), { color: true });
  assert.match(screen, /\x1b\[32m●\x1b\[0m anthropic  \x1b\[32mGREEN\x1b\[0m/);
});

test("a single call is not pluralised", () => {
  assert.match(renderCards(report(calls(1, 0), NOW)), /last 15m  1 call  p50/);
});

test("an empty store explains how to get data in", () => {
  const screen = renderCards(report([], NOW), { storePath: "/s/calls.jsonl" });
  assert.match(screen, /No calls yet\. Point Claude Code at the collector/);
});
