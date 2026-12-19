import { test } from "node:test";
import assert from "node:assert/strict";
import { report } from "../src/engine.js";
import { alerting, panel, WINDOWS, withProviderStatus } from "../src/view.js";

process.env.TZ = "America/New_York";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const MINUTE = 60_000;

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

function view(calls, { window = "15m", demo = false } = {}) {
  return panel(report(calls, NOW, WINDOWS[window].ms), { window, demo });
}

function card(result, id) {
  return result.providers.find((p) => p.id === id);
}

const grok = { provider: "xai", model: "grok-5" };
const codex = { provider: "openai", model: "gpt-5.5-codex" };

test("every known provider gets a card, and one with no calls in 7 days is not reporting", () => {
  const result = view([...baseline(30), ...current(5)]);
  assert.deepEqual(
    result.providers.map((p) => [p.id, p.name, p.maker, p.state, p.pill]),
    [
      ["anthropic", "Claude", "Anthropic", "normal", "Normal"],
      ["xai", "Grok", "xAI", "notReporting", "Not reporting"],
      ["openai", "Codex", "OpenAI", "notReporting", "Not reporting"],
      ["google", "Gemini", "Google", "notReporting", "Not reporting"],
    ],
  );
  assert.equal(card(result, "google").sentence, "No calls in the last 7 days.");
  assert.equal(card(result, "google").model, null);
  assert.equal(result.summary, "1 of 4 providers normal, 3 not reporting");
});

test("cards sort failing, slower, learning, normal, idle, not reporting, and only failing and slower open", () => {
  const result = view([
    ...baseline(30),
    ...current(5),
    ...baseline(30, codex),
    ...current(5, { ...codex, durationMs: 1600 }),
    ...current(4, grok),
    ...current(4, { provider: "mistral", model: "large", ok: false }),
  ]);
  assert.deepEqual(
    result.providers.map((p) => [p.name, p.state, p.open]),
    [
      ["mistral", "failing", true],
      ["Codex", "slower", true],
      ["Grok", "learning", false],
      ["Claude", "normal", false],
      ["Gemini", "notReporting", false],
    ],
  );
  assert.equal(result.state, "failing");
  assert.deepEqual(result.dot, { color: "urgent", hollow: false });
  assert.equal(result.summary, "1 of 5 providers failing, 1 slower than usual, 1 still learning");
});

test("the sentence says what is wrong in plain words", () => {
  const slow = card(view([...baseline(30, codex), ...current(5, { ...codex, durationMs: 2100 })]), "openai");
  assert.equal(slow.sentence, "Slow replies take 2.1 s, normally 1.0 s. No failures.");
  const late = card(view([...baseline(30), ...current(5, { ttftMs: 900 })]), "anthropic");
  assert.equal(late.sentence, "Replies start after 0.9 s, normally 0.5 s. No failures.");
  const failing = card(view([...baseline(30), ...current(8), ...current(2, { ok: false })]), "anthropic");
  assert.equal(failing.sentence, "Replies take 1.0 s, normally 1.0 s. 2 of 10 calls failed.");
  const down = card(view([...baseline(30), ...current(3, { ok: false })]), "anthropic");
  assert.equal(down.sentence, "All 3 calls failed.");
  const quiet = card(view(baseline(30)), "anthropic");
  assert.equal(quiet.state, "idle");
  assert.equal(quiet.sentence, "No calls in the last 15 minutes.");
  assert.equal(card(view(baseline(30), { window: "1h" }), "anthropic").sentence, "No calls in the last hour.");
});

test("a learning card shows progress instead of a sparkline, and a hollow dot", () => {
  const learning = card(view([...baseline(3, grok), ...current(4, { ...grok, durationMs: 900 })]), "xai");
  assert.equal(learning.state, "learning");
  assert.equal(learning.pill, "Still learning");
  assert.deepEqual(learning.dot, { color: "foreground", hollow: true });
  assert.deepEqual(learning.learning, { seen: 3, needed: 20, text: "Seen 3 of 20 successful calls" });
  assert.equal(learning.spark, null);
  assert.equal(learning.sentence, "Replies take 0.9 s. No failures.");
});

test("the sparkline carries the window's reply times and the normal range from the baseline", () => {
  const calls = [...baseline(10, { durationMs: 500 }), ...baseline(80), ...baseline(10, { durationMs: 1500 }), ...current(5, { durationMs: 1200 })];
  const { spark } = card(view(calls), "anthropic");
  assert.equal(spark.points.length, 12);
  assert.equal(spark.points[11], 1200);
  assert.deepEqual(spark.band, { lowMs: 500, highMs: 1000, label: "Normal range" });
  assert.equal(card(view(baseline(30)), "anthropic").spark, null);
});

test("a baseline with no successful replies is still learning, with no normal range and no usual time", () => {
  const unseen = card(view([...baseline(25, { ok: false, durationMs: null, ttftMs: null }), ...current(3, { durationMs: 1500 })]), "anthropic");
  assert.equal(unseen.state, "learning");
  assert.deepEqual(unseen.dot, { color: "foreground", hollow: true });
  assert.deepEqual(unseen.learning, { seen: 0, needed: 20, text: "Seen 0 of 20 successful calls" });
  assert.equal(unseen.spark, null);
  assert.equal(unseen.sentence, "Replies take 1.5 s. No failures.");
});

test("details use plain labels with help, and no user-facing text says p50, p95 or ttft", () => {
  const result = view([...baseline(30), ...current(9, { costUsd: 0.031 }), call({ ok: false, costUsd: null })]);
  assert.deepEqual(
    card(result, "anthropic").details.map((d) => [d.label, d.value]),
    [
      ["Typical reply", "1.0 s"],
      ["Slow replies", "1.0 s"],
      ["Starts answering", "0.5 s"],
      ["Failed calls", "1 of 10"],
      ["Cost per call", "≈ 3.1¢"],
    ],
  );
  assert.equal(card(result, "anthropic").details[1].help, "1 in 20 replies takes longer than this.");
  assert.ok(card(result, "anthropic").details.every((d) => d.help.length > 0));
  assert.doesNotMatch(JSON.stringify(result), /p50|p95|ttft/i);
});

test("metrics count the window, the error rate, reply times, and the latest call", () => {
  const healthy = card(view([...baseline(30), ...current(10)]), "anthropic");
  assert.equal(healthy.metrics.calls, 10);
  assert.equal(healthy.metrics.errorRate, "0%");
  assert.equal(healthy.metrics.median, "1.0 s");
  assert.equal(healthy.metrics.slow, "1.0 s");
  assert.equal(healthy.metrics.lastSeen, "just now");

  const mixed = card(view([...baseline(30), ...current(5), ...current(5, { ok: false, durationMs: null, ttftMs: null })]), "anthropic");
  assert.equal(mixed.metrics.calls, 10);
  assert.equal(mixed.metrics.errorRate, "50%");
  assert.equal(mixed.metrics.median, "1.0 s");

  const down = card(view([...baseline(30), ...current(3, { ok: false, durationMs: null, ttftMs: null })]), "anthropic");
  assert.equal(down.metrics.calls, 3);
  assert.equal(down.metrics.errorRate, "100%");
  assert.equal(down.metrics.median, null);
  assert.equal(down.metrics.slow, null);

  const quiet = card(view(baseline(30)), "anthropic");
  assert.equal(quiet.state, "idle");
  assert.equal(quiet.metrics.calls, 0);
  assert.equal(quiet.metrics.errorRate, null);
  assert.equal(quiet.metrics.median, null);
  assert.equal(quiet.metrics.lastSeen, "2 d ago");

  const unseen = card(view([]), "google");
  assert.equal(unseen.metrics.calls, 0);
  assert.equal(unseen.metrics.lastSeen, null);
});

test("a provider card leads with its worst model, then the busiest, and counts the others", () => {
  const worst = card(view([...baseline(30), ...current(9), ...baseline(30, { model: "claude-opus-5-5" }), ...current(3, { model: "claude-opus-5-5", durationMs: 1600 })]), "anthropic");
  assert.equal(worst.model, "claude-opus-5-5");
  assert.equal(worst.state, "slower");
  assert.equal(worst.moreModels, "+1 model");
  const busiest = card(view([...baseline(30), ...current(3), ...baseline(30, { model: "claude-opus-5-5" }), ...current(9, { model: "claude-opus-5-5" })]), "anthropic");
  assert.equal(busiest.model, "claude-opus-5-5");
  assert.equal(busiest.state, "normal");
});

test("an alert card names the providers that are working normally, and others carry no hint", () => {
  const result = view([
    ...baseline(30),
    ...current(5),
    ...baseline(30, grok),
    ...current(5, grok),
    ...baseline(30, codex),
    ...current(5, { ...codex, durationMs: 1600 }),
  ]);
  assert.equal(card(result, "openai").hint, "Claude and Grok are working normally.");
  assert.deepEqual(card(result, "openai").switchTo, [
    { id: "anthropic", name: "Claude" },
    { id: "xai", name: "Grok" },
  ]);
  assert.equal(card(result, "anthropic").hint, null);
  assert.deepEqual(card(result, "anthropic").switchTo, []);
  assert.equal(card(result, "google").hint, null);
  assert.deepEqual(card(result, "google").switchTo, []);
  assert.equal(result.summary, "1 of 4 providers slower than usual");
});

test("Switch only offers known providers even when an unknown card is normal", () => {
  const result = view([
    ...baseline(30, grok),
    ...current(5, grok),
    ...baseline(30, codex),
    ...current(5, { ...codex, durationMs: 1600 }),
    ...baseline(30, { provider: "mistral", model: "large" }),
    ...current(5, { provider: "mistral", model: "large" }),
  ]);
  assert.equal(card(result, "mistral").state, "normal");
  assert.deepEqual(card(result, "openai").switchTo, [{ id: "xai", name: "Grok" }]);
});

test("the bar dot is grey only when nothing reports, and the tooltip marks demo data", () => {
  const empty = view([]);
  assert.equal(empty.state, "notReporting");
  assert.deepEqual(empty.dot, { color: "muted", hollow: false });
  assert.equal(empty.summary, "No provider is reporting");
  const learning = view(current(2), { demo: true });
  assert.equal(learning.state, "learning");
  assert.deepEqual(learning.dot, { color: "foreground", hollow: true });
  assert.equal(learning.tooltip, "Demo data. 1 of 4 providers still learning");
  assert.equal(learning.title, "AI providers · demo data");
  const normal = view([...baseline(30), ...current(5), ...baseline(30, grok), ...current(5, grok)]);
  assert.deepEqual(normal.dot, { color: "good", hollow: false });
});

test("the panel names the window and the windows it can switch to", () => {
  const result = view([], { window: "1d" });
  assert.equal(result.window, "1d");
  assert.deepEqual(result.windows, ["15m", "1h", "1d"]);
  assert.equal(result.title, "AI providers");
});

test("amber and red cards carry the provider's own status in one plain line", () => {
  const result = view([
    ...baseline(30),
    ...current(5, { durationMs: 2500 }),
    ...baseline(30, codex),
    ...current(5, { ...codex, durationMs: 1600 }),
    ...baseline(30, grok),
    ...current(5, grok),
  ]);
  assert.deepEqual(alerting(result), ["anthropic", "openai"]);
  const withStatus = withProviderStatus(result, {
    openai: { level: "minor", sinceMs: Date.parse("2026-12-08T13:05:00Z") },
    anthropic: { level: "none", sinceMs: null },
    xai: { level: "major", sinceMs: null },
  });
  assert.equal(card(withStatus, "openai").status, "OpenAI status: degraded since 8:05. It's them, not you.");
  assert.equal(card(withStatus, "anthropic").status, "Anthropic status: no reported problems.");
  assert.equal(card(withStatus, "xai").status, null);
  assert.equal(card(withProviderStatus(result, { openai: null }), "openai").status, null);
  const older = withProviderStatus(result, { openai: { level: "critical", sinceMs: Date.parse("2026-12-06T13:05:00Z") } });
  assert.equal(card(older, "openai").status, "OpenAI status: major outage since Dec 6. It's them, not you.");
});

const opus = { provider: "anthropic", model: "claude-opus-5-5" };
const sonnet = { provider: "anthropic", model: "claude-sonnet-5-5" };
const haiku = { provider: "anthropic", model: "claude-haiku-5-5" };
const grok47 = { provider: "xai", model: "grok-4.7" };
const fanout = { provider: "xai", model: "fanout-test-model" };
const WINDOWS_TO_TRY = ["15m", "1h", "1d"];

test("a learning sidecar with few calls does not hide an active normal model on the card, even with more calls", () => {
  const claude = card(view([...baseline(30, opus), ...current(3, opus), ...current(9, haiku)]), "anthropic");
  assert.equal(claude.state, "normal");
  assert.equal(claude.pill, "Normal");
  assert.equal(claude.model, "claude-opus-5-5");
  assert.equal(claude.moreModels, "+1 model");
  assert.equal(claude.learning, null);
});

test("1 to 9 Haiku calls never hijack Claude while Opus and Sonnet are normal", () => {
  for (const count of [1, 9]) {
    const claude = card(
      view([...baseline(92, opus), ...current(3, opus), ...baseline(64, sonnet), ...current(2, sonnet), ...current(count, haiku)]),
      "anthropic",
    );
    assert.deepEqual([claude.state, claude.model], ["normal", "claude-opus-5-5"]);
  }
});

test("a sidecar still learning does not hide a failing or slower model, which outranks normal", () => {
  const failing = card(
    view([
      ...baseline(30, opus),
      ...current(5, opus),
      ...current(3, { ...opus, ok: false, durationMs: null, ttftMs: null }),
      ...baseline(30, haiku),
      ...current(5, haiku),
    ]),
    "anthropic",
  );
  assert.deepEqual([failing.state, failing.model], ["failing", "claude-opus-5-5"]);
  const slower = card(view([...baseline(30, opus), ...current(5, { ...opus, durationMs: 1600 }), ...baseline(30, haiku), ...current(5, haiku)]), "anthropic");
  assert.deepEqual([slower.state, slower.model], ["slower", "claude-opus-5-5"]);
});

test("a provider with only active learning models stays learning", () => {
  const claude = card(view([...current(5, haiku), ...current(2, sonnet)]), "anthropic");
  assert.equal(claude.state, "learning");
  assert.equal(claude.pill, "Still learning");
  assert.deepEqual(claude.dot, { color: "foreground", hollow: true });
  assert.equal(claude.model, "claude-haiku-5-5");
});

test("a model with only calls outside the window cannot hijack a provider card in 15m, 1h or 1d", () => {
  for (const window of WINDOWS_TO_TRY) {
    const xai = card(view([...baseline(85, grok47), ...current(5, grok47), ...baseline(2, fanout)], { window }), "xai");
    assert.deepEqual([xai.state, xai.model], ["normal", "grok-4.7"], window);
  }
});

test("a model with no calls in the window is idle, and a card whose models all idle shows Idle", () => {
  const openai = card(view([...baseline(30, codex)]), "openai");
  assert.deepEqual([openai.state, openai.pill, openai.dot, openai.sentence], ["idle", "Idle", { color: "muted", hollow: false }, "No calls in the last 15 minutes."]);
  assert.equal(openai.open, false);
  assert.equal(openai.learning, null);
  assert.equal(openai.spark, null);
});

test("calls in the last 7 days but none in the window show Idle, and none in 7 days shows Not reporting, in every window", () => {
  for (const window of WINDOWS_TO_TRY) {
    const result = view(
      [...baseline(30, { provider: "openai", model: "gpt-5.5-codex" }), call({ ...grok47, atMs: NOW - 8.5 * 24 * 60 * MINUTE })],
      { window },
    );
    const byId = Object.fromEntries(result.providers.map((p) => [p.id, p]));
    assert.deepEqual([byId.openai.state, byId.openai.pill], ["idle", "Idle"], window);
    assert.deepEqual([byId.xai.state, byId.xai.pill, byId.xai.sentence], ["notReporting", "Not reporting", "No calls in the last 7 days."], window);
    assert.equal(byId.anthropic.pill, "Not reporting", window);
    assert.equal(result.summary, "0 of 4 providers normal, 1 idle, 3 not reporting", window);
  }
});

test("a window with calls only in the 7 days before it is Idle, not Not reporting, and a call older than 7 days is not reporting", () => {
  const threeDaysAgo = [call({ provider: "openai", model: "gpt-5.5-codex", atMs: NOW - 3 * 24 * 60 * MINUTE })];
  assert.equal(card(view(threeDaysAgo, { window: "1d" }), "openai").state, "idle");
  assert.equal(card(view(threeDaysAgo), "openai").state, "idle");
  const eightDaysAgo = [call({ provider: "openai", model: "gpt-5.5-codex", atMs: NOW - 8 * 24 * 60 * MINUTE })];
  assert.equal(card(view(eightDaysAgo, { window: "1d" }), "openai").state, "notReporting");
});

test("the panel summary names idle providers apart from providers not reporting", () => {
  const result = view([...baseline(30), ...current(5), ...baseline(30, codex)]);
  assert.equal(result.summary, "1 of 4 providers normal, 1 idle, 2 not reporting");
  assert.equal(view(baseline(30)).state, "idle");
  assert.deepEqual(view(baseline(30)).dot, { color: "muted", hollow: false });
});
