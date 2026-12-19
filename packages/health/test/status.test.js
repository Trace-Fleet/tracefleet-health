import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const run = promisify(execFile);

function apiCall(secondsAgo, overrides = {}) {
  return {
    source: "claude_code",
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    at: new Date(Date.now() - secondsAgo * 1000).toISOString(),
    durationMs: 900,
    ttftMs: 800,
    costUsd: 0.001,
    ...overrides,
  };
}

async function storeWith(calls) {
  const dir = await mkdtemp(join(tmpdir(), "tfh-status-"));
  const storePath = join(dir, "calls.jsonl");
  await writeFile(storePath, calls.map((c) => JSON.stringify(c)).join("\n") + "\n");
  return storePath;
}

async function status(storePath, args = []) {
  const { stdout } = await run(process.execPath, [MAIN, "status", ...args], {
    env: {
      ...process.env,
      TRACEFLEET_HEALTH_STORE: storePath,
      TRACEFLEET_PREFERRED_PROVIDER_FILE: join(dirname(storePath), "preferred-provider.json"),
      XDG_STATE_HOME: join(dirname(storePath), "xdg"),
      TZ: "UTC",
    },
  });
  return JSON.parse(stdout);
}

test("status prints the panel: worst state, summary and a card per provider", async () => {
  const baseline = Array.from({ length: 25 }, (_, i) => apiCall(3600 + i * 60));
  const slow = Array.from({ length: 4 }, (_, i) => apiCall(i * 30, { durationMs: 2000 }));
  const grok = Array.from({ length: 3 }, (_, i) => apiCall(i * 30, { provider: "xai", model: "grok-5" }));
  const store = await storeWith([...baseline, ...slow, ...grok]);
  await mkdir(join(dirname(store), "feeds"));
  const since = Date.parse("2026-12-09T13:05:00Z");
  await writeFile(join(dirname(store), "feeds", "anthropic.json"), JSON.stringify({ fetchedAtMs: Date.now(), status: { level: "minor", sinceMs: since } }));
  const result = await status(store);

  assert.equal(result.window, "15m");
  assert.equal(result.state, "failing");
  assert.deepEqual(result.dot, { color: "urgent", hollow: false });
  assert.equal(result.summary, "1 of 4 providers failing, 1 still learning");
  assert.deepEqual(
    result.providers.map((p) => [p.name, p.state]),
    [
      ["Claude", "failing"],
      ["Grok", "learning"],
      ["Codex", "notReporting"],
      ["Gemini", "notReporting"],
    ],
  );
  assert.equal(result.providers[0].sentence, "Slow replies take 2.0 s, normally 0.9 s. No failures.");
  assert.equal(result.providers[0].spark.points.length, 12);
  assert.match(result.providers[0].status, /^Anthropic status: degraded since (13:05|Dec 9)\. It's them, not you\.$/);
  assert.equal(result.providers[1].status, null);
  await assert.rejects(access(join(dirname(store), "feeds", "xai.json")));
});

test("status marks the urgent and warning rows, cards, status notes and panel for the bar and the Board", async () => {
  const claudeBaseline = Array.from({ length: 30 }, (_, i) => apiCall(3600 + i * 60));
  const claudeNow = [
    ...Array.from({ length: 7 }, (_, i) => apiCall(i * 30)),
    ...Array.from({ length: 3 }, (_, i) => apiCall(i * 30 + 10, { ok: false, durationMs: null, ttftMs: null })),
  ];
  const grokBaseline = Array.from({ length: 30 }, (_, i) => apiCall(3600 + i * 60, { provider: "xai", model: "grok-5" }));
  const grokNow = Array.from({ length: 5 }, (_, i) => apiCall(i * 30, { provider: "xai", model: "grok-5", durationMs: 1400 }));
  const store = await storeWith([...claudeBaseline, ...claudeNow, ...grokBaseline, ...grokNow]);
  await mkdir(join(dirname(store), "feeds"));
  const fetchedAtMs = Date.now();
  await writeFile(join(dirname(store), "feeds", "anthropic.json"), JSON.stringify({ fetchedAtMs, status: { level: "major", sinceMs: fetchedAtMs } }));
  await writeFile(join(dirname(store), "feeds", "xai.json"), JSON.stringify({ fetchedAtMs, status: { level: "minor", sinceMs: fetchedAtMs } }));
  const result = await status(store);
  const byName = Object.fromEntries(result.providers.map((p) => [p.name, p]));
  const row = (provider, label) => provider.details.find((d) => d.label === label).severity;

  assert.equal(result.severity, "urgent");
  assert.equal(byName.Claude.state, "failing");
  assert.equal(byName.Claude.severity, "urgent");
  assert.equal(row(byName.Claude, "Failed calls"), "urgent");
  assert.equal(row(byName.Claude, "Slow replies"), null);
  assert.equal(byName.Claude.statusSeverity, "urgent");
  assert.equal(byName.Grok.state, "slower");
  assert.equal(byName.Grok.severity, "warning");
  assert.equal(row(byName.Grok, "Slow replies"), "warning");
  assert.equal(row(byName.Grok, "Failed calls"), null);
  assert.equal(byName.Grok.statusSeverity, "warning");
  assert.equal(byName.Codex.severity, null);
  assert.equal(byName.Codex.statusSeverity, null);
});

test("--window changes the comparison window", async () => {
  const older = Array.from({ length: 25 }, (_, i) => apiCall(2 * 86_400 + i * 60));
  const lastHalfHour = Array.from({ length: 4 }, (_, i) => apiCall(1800 + i * 30));
  const store = await storeWith([...older, ...lastHalfHour]);
  assert.equal((await status(store)).providers[0].sentence, "No calls in the last 15 minutes.");
  const hour = await status(store, ["--window", "1h"]);
  assert.equal(hour.window, "1h");
  assert.equal(hour.providers[0].state, "normal");
  await assert.rejects(run(process.execPath, [MAIN, "status", "--window", "2w"], { env: { ...process.env, TRACEFLEET_HEALTH_STORE: store } }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /--window takes 15m, 1h, 1d/);
    return true;
  });
});

test("a failed call turns the card and the bar dot red even with fewer than three calls", async () => {
  const baseline = Array.from({ length: 30 }, (_, i) => apiCall(3600 + i * 60));
  const failed = Array.from({ length: 2 }, (_, i) => apiCall(i * 30, { ok: false, durationMs: null, ttftMs: null }));
  const newModel = [apiCall(60, { provider: "xai", model: "grok-5", ok: false, durationMs: null, ttftMs: null })];
  const quiet = Array.from({ length: 30 }, (_, i) => apiCall(3600 + i * 60, { provider: "openai", model: "gpt-5.5-codex" }));
  const fewOk = Array.from({ length: 2 }, (_, i) => apiCall(i * 30, { provider: "openai", model: "gpt-5.5-codex", durationMs: 9000 }));
  const result = await status(await storeWith([...baseline, ...failed, ...newModel, ...quiet, ...fewOk]));
  const byName = Object.fromEntries(result.providers.map((p) => [p.name, p]));

  assert.deepEqual([byName.Claude.state, byName.Claude.pill, byName.Claude.dot], ["failing", "Failing", { color: "urgent", hollow: false }]);
  assert.equal(byName.Claude.sentence, "All 2 calls failed.");
  assert.deepEqual([byName.Grok.state, byName.Grok.sentence], ["failing", "The only call failed."]);
  assert.deepEqual([byName.Codex.state, byName.Codex.pill], ["normal", "Normal"]);
  assert.deepEqual([result.state, result.dot], ["failing", { color: "urgent", hollow: false }]);
});

test("a baseline without enough successful calls is still learning, never normal", async () => {
  const failed = { ok: false, durationMs: null, ttftMs: null };
  const baseline = Array.from({ length: 25 }, (_, i) => apiCall(3600 + i * 60, failed));
  const now = Array.from({ length: 3 }, (_, i) => apiCall(60 + i * 120, { durationMs: 1500 }));
  const result = await status(await storeWith([...baseline, ...now]));
  const claude = result.providers.find((p) => p.name === "Claude");

  assert.deepEqual([claude.state, claude.pill, claude.spark], ["learning", "Still learning", null]);
  assert.deepEqual([result.state, result.dot], ["learning", { color: "foreground", hollow: true }]);
});

test("status with no store reports every provider as not reporting", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-status-"));
  const result = await status(join(dir, "missing.jsonl"));
  assert.equal(result.state, "notReporting");
  assert.equal(result.summary, "No provider is reporting");
  assert.deepEqual(result.providers.map((p) => p.state), ["notReporting", "notReporting", "notReporting", "notReporting"]);
});

test("a provider with calls in the last 7 days but none in the window shows Idle, not Not reporting", async () => {
  const lastWeek = Array.from({ length: 25 }, (_, i) => apiCall(2 * 86_400 + i * 60));
  const result = await status(await storeWith(lastWeek));
  const byName = Object.fromEntries(result.providers.map((p) => [p.name, p]));

  assert.deepEqual([byName.Claude.state, byName.Claude.pill, byName.Claude.sentence], ["idle", "Idle", "No calls in the last 15 minutes."]);
  assert.deepEqual([byName.Grok.state, byName.Grok.pill, byName.Grok.sentence], ["notReporting", "Not reporting", "No calls in the last 7 days."]);
  assert.equal(result.summary, "0 of 4 providers normal, 1 idle, 3 not reporting");
  assert.deepEqual(result.dot, { color: "muted", hollow: false });
});

test("an unknown command prints usage and exits 2", async () => {
  await assert.rejects(run(process.execPath, [MAIN, "nope"]), (error) => {
    assert.equal(error.code, 2);
    assert.match(error.stderr, /^usage: tracefleet-health <command>/);
    return true;
  });
});

test("status reads Omarchy's quota records into each card, and survives unreadable ones", async () => {
  const store = await storeWith(Array.from({ length: 25 }, (_, i) => apiCall(3600 + i * 60)));
  const usage = join(dirname(store), "xdg", "omarchy", "agents", "usage");
  await mkdir(usage, { recursive: true });
  await writeFile(join(usage, "claude.json"), JSON.stringify({ id: "claude", limits: [{ label: "Weekly (7-day)", percent: 0.36, resetsAt: "" }] }));
  await writeFile(join(usage, "grok.json"), "{");
  const claude = (view) => view.providers.find((card) => card.id === "anthropic");
  assert.deepEqual(claude(await status(store)).headroom, {
    level: "underused",
    quota: { window: "weekly", usedPercent: 36, leftPercent: 64, stale: false },
  });
  const broken = await storeWith(Array.from({ length: 25 }, (_, i) => apiCall(3600 + i * 60)));
  await mkdir(join(dirname(broken), "xdg", "omarchy", "agents"), { recursive: true });
  await writeFile(join(dirname(broken), "xdg", "omarchy", "agents", "usage"), "not a folder");
  assert.deepEqual(claude(await status(broken)).headroom, { level: "underused", quota: null });
});
