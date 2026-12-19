import { test } from "node:test";
import assert from "node:assert/strict";
import { report } from "../src/engine.js";
import { panel, WINDOWS, withProviderStatus } from "../src/view.js";
import { renderCards } from "../src/cards.js";

process.env.TZ = "UTC";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const MINUTE = 60_000;

function calls(count, startMsAgo, overrides = {}) {
  return Array.from({ length: count }, (_, i) => ({
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: NOW - startMsAgo - i * MINUTE,
    durationMs: 1000,
    ttftMs: 500,
    costUsd: 0.01,
    ...overrides,
  }));
}

function view(list, { window = "15m", demo = false } = {}) {
  return panel(report(list, NOW, WINDOWS[window].ms), { window, demo });
}

const grok = { provider: "xai", model: "grok-5", ttftMs: null };

test("the terminal shows the same cards, verdicts and plain words as the popup", () => {
  const panelView = withProviderStatus(
    view([
      ...calls(25, 3_600_000),
      ...calls(4, 0, { durationMs: 1700 }),
      ...calls(25, 3_600_000, grok),
      ...calls(4, 0, grok),
      ...calls(3, 0, { provider: "openai", model: "gpt-5.5-codex" }),
    ], { demo: true }),
    { anthropic: { level: "minor", sinceMs: NOW - 30 * MINUTE } },
  );
  assert.equal(
    renderCards(panelView, { storePath: "/s/demo/calls.jsonl" }),
    [
      "AI providers · demo data  ·  last 15m  ·  2026-12-08 12:00 UTC  ·  /s/demo/calls.jsonl",
      "1 of 4 providers slower than usual, 1 still learning",
      "",
      "┌ ● Claude  Anthropic · claude-haiku-5-5  SLOWER THAN USUAL",
      "│ Slow replies take 1.7 s, normally 1.0 s. No failures.",
      "│          ███  Normal range 1.0 s",
      "│ Anthropic status: degraded since 11:30. It's them, not you.",
      "│ Grok is working normally.",
      "│ Typical reply 1.7 s · Slow replies 1.7 s · Starts answering 0.5 s",
      "│ Failed calls 0 of 4 · Cost per call ≈ 1.0¢",
      "└",
      "┌ ○ Codex  OpenAI · gpt-5.5-codex  STILL LEARNING",
      "│ Replies take 1.0 s. No failures.",
      "│ Seen 0 of 20 successful calls  ░░░░░░░░░░░░░░░░░░░░",
      "└",
      "┌ ● Grok  xAI · grok-5  NORMAL",
      "│ Replies take 1.0 s, normally 1.0 s. No failures.",
      "│          ▁▁▁  Normal range 1.0 s",
      "└",
      "┌ ● Gemini  Google  NOT REPORTING",
      "│ No calls in the last 7 days.",
      "└",
    ].join("\n"),
  );
});

test("color paints each dot and pill in its state's colour", () => {
  const screen = renderCards(view([...calls(25, 3_600_000), ...calls(3, 0)]), { color: true });
  assert.match(screen, /┌ \x1b\[32m●\x1b\[0m Claude  Anthropic · claude-haiku-5-5  \x1b\[32mNORMAL\x1b\[0m/);
  assert.match(screen, /┌ \x1b\[90m●\x1b\[0m Gemini  Google  \x1b\[90mNOT REPORTING\x1b\[0m/);
});

test("color bolds only the open card's detail rows that carry a verdict, and the plain frame stays free of codes", () => {
  const list = [...calls(25, 3_600_000), ...calls(4, 0, { durationMs: 1700 })];
  const plain = renderCards(view(list));
  const screen = renderCards(view(list), { color: true });
  assert.equal(plain.includes("\x1b["), false);
  assert.equal(screen.replace(/\x1b\[[0-9;]*m/g, ""), plain);
  assert.match(screen, /│ Typical reply 1\.7 s · \x1b\[1;33mSlow replies 1\.7 s\x1b\[0m · Starts answering 0\.5 s/);
  assert.match(screen, /│ Failed calls 0 of 4 · Cost per call ≈ 1\.0¢/);
});

test("color bolds a failing row in urgent red", () => {
  const screen = renderCards(view([...calls(25, 3_600_000), ...calls(7, 0), ...calls(3, 0, { ok: false, durationMs: null, ttftMs: null })]), { color: true });
  assert.match(screen, /\x1b\[1;31mFailed calls 3 of 10\x1b\[0m/);
});

test("the sparkline climbs with reply time and leaves gaps where there were no calls", () => {
  const list = [...calls(25, 3_600_000), ...calls(1, 14 * MINUTE), ...calls(1, 7 * MINUTE, { durationMs: 2000 }), ...calls(1, 0, { durationMs: 3000 })];
  const [claude] = renderCards(view(list)).split("\n").filter((line) => line.includes("Normal range"));
  assert.equal(claude, "│ ▁     ▅    █  Normal range 1.0 s");
});

test("the terminal draws no normal range when the baseline has no successful replies", () => {
  const frame = renderCards(view([...calls(25, 3_600_000, { ok: false, durationMs: null, ttftMs: null }), ...calls(3, 0, { durationMs: 1500 })]));
  assert.match(frame, /STILL LEARNING/);
  assert.match(frame, /Replies take 1\.5 s\. No failures\./);
  assert.match(frame, /Seen 0 of 20 successful calls/);
  assert.doesNotMatch(frame, /Normal range|normally/);
});

test("no terminal line uses p50, p95 or ttft wording", () => {
  const screen = renderCards(view([...calls(25, 3_600_000), ...calls(4, 0, { ok: false })]));
  assert.doesNotMatch(screen, /p50|p95|ttft/i);
});
