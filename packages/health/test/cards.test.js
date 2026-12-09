import { test } from "node:test";
import assert from "node:assert/strict";
import { report } from "../src/engine.js";
import { renderCards } from "../src/cards.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const WINDOW = 15 * 60_000;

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
  const healthReport = report([...calls(25, 3_600_000), ...calls(4, 0, { durationMs: 2500 })], NOW, WINDOW);
  assert.equal(
    renderCards(healthReport, { demo: true, storePath: "/s/demo/calls.jsonl" }),
    [
      "tracefleet-health  2026-12-08 12:00:00Z  DEMO",
      "last 15m vs the 7 days before  ·  /s/demo/calls.jsonl",
      "",
      "┌ ● anthropic  FAILING",
      "│ ● claude-haiku-5-5  Failing",
      "│     last 15m  4 calls  p50 2.5s  p95 2.5s  ttft 500ms  errors 0%  cost/call $0.0100",
      "│     baseline 25 calls  p50 1.0s  p95 1.0s  ttft 500ms  errors 0%  cost/call $0.0100",
      "└",
    ].join("\n"),
  );
});

test("color wraps status words and dots in ANSI codes", () => {
  const screen = renderCards(report([...calls(25, 3_600_000), ...calls(3, 0)], NOW, WINDOW), { color: true });
  assert.match(screen, /\x1b\[32m●\x1b\[0m anthropic  \x1b\[32mNORMAL\x1b\[0m/);
});

test("a single call is not pluralised", () => {
  assert.match(renderCards(report(calls(1, 0), NOW, WINDOW)), /last 15m  1 call  p50/);
});

test("an empty store explains how to get data in", () => {
  const screen = renderCards(report([], NOW, WINDOW), { storePath: "/s/calls.jsonl" });
  assert.match(screen, /No calls yet\. Point Claude Code at the collector/);
});
