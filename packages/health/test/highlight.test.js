import { test } from "node:test";
import assert from "node:assert/strict";
import { report } from "../src/engine.js";
import { panel, WINDOWS, withProviderStatus } from "../src/view.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const MINUTE = 60_000;
const grok = { provider: "xai", model: "grok-5" };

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
  return Array.from({ length: count }, (_, i) => call({ atMs: NOW - 2 * 24 * 60 * MINUTE + i * MINUTE, ...overrides }));
}

function current(count, overrides = {}) {
  return Array.from({ length: count }, (_, i) => call({ atMs: NOW - i * 10_000, ...overrides }));
}

function view(calls) {
  return panel(report(calls, NOW, WINDOWS["15m"].ms), { window: "15m" });
}

function card(result, id) {
  return result.providers.find((p) => p.id === id);
}

function severityOf(result, id, label) {
  return card(result, id).details.find((d) => d.label === label).severity;
}

const SEVERITIES = [null, "warning", "urgent"];

test("a normal provider has no severity anywhere: card, detail rows, and the panel", () => {
  const result = view([...baseline(30), ...current(5)]);
  const anthropic = card(result, "anthropic");
  assert.equal(anthropic.state, "normal");
  assert.equal(anthropic.severity, null);
  assert.deepEqual(
    anthropic.details.map((d) => [d.label, d.severity]),
    [
      ["Typical reply", null],
      ["Slow replies", null],
      ["Starts answering", null],
      ["Failed calls", null],
      ["Cost per call", null],
    ],
  );
  assert.equal(result.severity, null);
});

test("a slower provider is warning, and only the slow-replies row is highlighted", () => {
  const result = view([...baseline(30), ...current(5, { durationMs: 1600 })]);
  const anthropic = card(result, "anthropic");
  assert.equal(anthropic.state, "slower");
  assert.equal(anthropic.severity, "warning");
  assert.equal(severityOf(result, "anthropic", "Slow replies"), "warning");
  assert.equal(severityOf(result, "anthropic", "Starts answering"), null);
  assert.equal(severityOf(result, "anthropic", "Failed calls"), null);
  assert.equal(severityOf(result, "anthropic", "Typical reply"), null);
  assert.equal(severityOf(result, "anthropic", "Cost per call"), null);
  assert.equal(result.severity, "warning");
});

test("a failing provider is urgent, and the failed-calls row carries the urgent severity", () => {
  const result = view([...baseline(30), ...current(7), ...current(3, { ok: false, durationMs: null, ttftMs: null })]);
  const anthropic = card(result, "anthropic");
  assert.equal(anthropic.state, "failing");
  assert.equal(anthropic.severity, "urgent");
  assert.equal(severityOf(result, "anthropic", "Failed calls"), "urgent");
  assert.equal(severityOf(result, "anthropic", "Slow replies"), null);
  assert.equal(result.severity, "urgent");
});

test("a warning failure rate is amber, and a red one is urgent", () => {
  const amber = view([...baseline(30), ...current(9), ...current(1, { ok: false, durationMs: null, ttftMs: null })]);
  assert.equal(card(amber, "anthropic").severity, "warning");
  assert.equal(severityOf(amber, "anthropic", "Failed calls"), "warning");
  const red = view([...baseline(30), ...current(3), ...current(1, { ok: false, durationMs: null, ttftMs: null })]);
  assert.equal(card(red, "anthropic").severity, "urgent");
  assert.equal(severityOf(red, "anthropic", "Failed calls"), "urgent");
});

test("each slow row carries its own severity, so a red reply start stays urgent beside an amber slow reply", () => {
  const result = view([...baseline(30), ...current(5, { durationMs: 1600, ttftMs: 1200 })]);
  const anthropic = card(result, "anthropic");
  assert.equal(anthropic.severity, "urgent");
  assert.equal(severityOf(result, "anthropic", "Slow replies"), "warning");
  assert.equal(severityOf(result, "anthropic", "Starts answering"), "urgent");
  assert.equal(severityOf(result, "anthropic", "Failed calls"), null);
});

test("speed is never highlighted on fewer than three calls, but failures always are", () => {
  const slow = view([...baseline(30), ...current(2, { durationMs: 9000, ttftMs: 9000 })]);
  assert.equal(card(slow, "anthropic").severity, null);
  assert.equal(severityOf(slow, "anthropic", "Slow replies"), null);
  assert.equal(severityOf(slow, "anthropic", "Starts answering"), null);
  const failed = view([...baseline(30), ...current(2, { ok: false, durationMs: null, ttftMs: null })]);
  assert.equal(card(failed, "anthropic").severity, "urgent");
  assert.equal(severityOf(failed, "anthropic", "Failed calls"), "urgent");
});

test("a learning provider with no verdict has no severity, and a new model with failures is urgent", () => {
  const learning = view([...baseline(3, grok), ...current(4, { ...grok, durationMs: 900 })]);
  assert.equal(card(learning, "xai").state, "learning");
  assert.equal(card(learning, "xai").severity, null);
  assert.ok(card(learning, "xai").details.every((d) => d.severity === null));
  const newModel = view([...current(2, { ...grok, ok: false, durationMs: null, ttftMs: null })]);
  assert.equal(card(newModel, "xai").severity, "urgent");
  assert.equal(severityOf(newModel, "xai", "Failed calls"), "urgent");
});

test("the panel severity is the worst provider's severity", () => {
  const mixed = view([
    ...baseline(30),
    ...current(5, { ok: false, durationMs: null, ttftMs: null }),
    ...baseline(30, grok),
    ...current(5, { ...grok, durationMs: 1600 }),
  ]);
  assert.equal(mixed.severity, "urgent");
  assert.equal(mixed.state, "failing");
  const slowOnly = view([...baseline(30), ...baseline(30, grok), ...current(5, { ...grok, durationMs: 1600 })]);
  assert.equal(slowOnly.severity, "warning");
  assert.equal(slowOnly.state, "slower");
});

test("a provider status note takes the severity of its feed level, and no card without an alert gets one", () => {
  const result = view([
    ...baseline(30),
    ...current(7),
    ...current(3, { ok: false, durationMs: null, ttftMs: null }),
    ...baseline(30, grok),
    ...current(5, { ...grok, durationMs: 1600 }),
  ]);
  const feeds = (level) => ({ anthropic: { level, sinceMs: NOW - 60 * MINUTE }, xai: { level, sinceMs: NOW - 60 * MINUTE } });
  const major = withProviderStatus(result, feeds("major"));
  assert.equal(card(major, "anthropic").statusSeverity, "urgent");
  assert.equal(card(major, "xai").statusSeverity, "urgent");
  assert.match(card(major, "anthropic").status, /partial outage/);
  const minor = withProviderStatus(result, feeds("minor"));
  assert.equal(card(minor, "anthropic").statusSeverity, "warning");
  assert.equal(card(minor, "xai").statusSeverity, "warning");
  const none = withProviderStatus(result, feeds("none"));
  assert.equal(card(none, "anthropic").statusSeverity, null);
  assert.equal(card(none, "anthropic").status, "Anthropic status: no reported problems.");
  const idle = withProviderStatus(result, feeds("major"));
  assert.equal(card(idle, "openai").statusSeverity, null);
  assert.equal(card(idle, "openai").status, null);
});

test("an alert with no status feed has no status note and no status severity", () => {
  const result = view([...baseline(30), ...current(7), ...current(3, { ok: false, durationMs: null, ttftMs: null })]);
  const withoutFeed = withProviderStatus(result, {});
  assert.equal(card(withoutFeed, "anthropic").status, null);
  assert.equal(card(withoutFeed, "anthropic").statusSeverity, null);
});

test("every severity on the status JSON is one of null, warning or urgent", () => {
  const result = withProviderStatus(
    view([
      ...baseline(30),
      ...current(5, { durationMs: 1600, ttftMs: 1200 }),
      ...baseline(30, grok),
      ...current(3, { ...grok, ok: false, durationMs: null, ttftMs: null }),
    ]),
    { anthropic: { level: "critical", sinceMs: NOW }, xai: { level: "minor", sinceMs: NOW } },
  );
  const seen = [result.severity];
  for (const provider of result.providers) {
    seen.push(provider.severity, provider.statusSeverity);
    seen.push(...provider.details.map((d) => d.severity));
  }
  for (const severity of seen) assert.ok(SEVERITIES.includes(severity), `unexpected severity ${severity}`);
  assert.equal(card(result, "anthropic").severity, "urgent");
  assert.equal(card(result, "xai").severity, "urgent");
  assert.equal(card(result, "anthropic").statusSeverity, "urgent");
  assert.equal(card(result, "xai").statusSeverity, "warning");
});

test("starts answering alone is highlighted, and nothing else on the card is", () => {
  const result = view([...baseline(30), ...current(5, { ttftMs: 1200 })]);
  assert.equal(card(result, "anthropic").state, "failing");
  assert.equal(severityOf(result, "anthropic", "Starts answering"), "urgent");
  assert.equal(severityOf(result, "anthropic", "Slow replies"), null);
  assert.equal(severityOf(result, "anthropic", "Failed calls"), null);
  assert.equal(severityOf(result, "anthropic", "Typical reply"), null);
  assert.equal(severityOf(result, "anthropic", "Cost per call"), null);
});

test("typical reply is never judged, even when it is well above normal while slow replies stay in range", () => {
  const tail = [...baseline(27), ...baseline(3, { durationMs: 5000 })];
  const result = view([...tail, ...current(5, { durationMs: 2500 })]);
  assert.equal(card(result, "anthropic").state, "normal");
  assert.equal(card(result, "anthropic").severity, null);
  assert.equal(card(result, "anthropic").details.find((d) => d.label === "Typical reply").value, "2.5 s");
  assert.equal(severityOf(result, "anthropic", "Typical reply"), null);
  assert.equal(severityOf(result, "anthropic", "Slow replies"), null);
});

test("failures and slow replies at once each highlight their own row, with their own level", () => {
  const result = view([
    ...baseline(30),
    ...current(6, { durationMs: 1600 }),
    ...current(4, { ok: false, durationMs: null, ttftMs: null }),
  ]);
  const anthropic = card(result, "anthropic");
  assert.equal(anthropic.state, "failing");
  assert.equal(anthropic.severity, "urgent");
  assert.equal(severityOf(result, "anthropic", "Failed calls"), "urgent");
  assert.equal(severityOf(result, "anthropic", "Slow replies"), "warning");
  assert.equal(severityOf(result, "anthropic", "Starts answering"), null);
  assert.equal(severityOf(result, "anthropic", "Typical reply"), null);
  assert.equal(severityOf(result, "anthropic", "Cost per call"), null);
});

test("metric severities carry the same verdicts to the Board and the fleet map, and only error rate and slow replies", () => {
  const result = view([
    ...baseline(30),
    ...current(6, { durationMs: 1600 }),
    ...current(4, { ok: false, durationMs: null, ttftMs: null }),
    ...baseline(30, grok),
    ...current(5, { ...grok, durationMs: 1000 }),
  ]);
  assert.deepEqual(card(result, "anthropic").metrics.severity, { errorRate: "urgent", slow: "warning" });
  assert.deepEqual(card(result, "xai").metrics.severity, { errorRate: null, slow: null });
  const learning = view([...baseline(3, grok), ...current(4, { ...grok, durationMs: 900 })]);
  assert.deepEqual(card(learning, "xai").metrics.severity, { errorRate: null, slow: null });
});

test("a normal or still-learning provider highlights no row, on the card or in the metric severities", () => {
  const normal = view([...baseline(30), ...current(5)]);
  assert.deepEqual(card(normal, "anthropic").metrics.severity, { errorRate: null, slow: null });
  assert.ok(card(normal, "anthropic").details.every((d) => d.severity === null));
  const learning = view([...baseline(3, grok), ...current(4, { ...grok, durationMs: 900 })]);
  assert.equal(card(learning, "xai").state, "learning");
  assert.ok(card(learning, "xai").details.every((d) => d.severity === null));
});
