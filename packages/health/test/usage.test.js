import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aggregateUsage, callTokens, queryUsage } from "../src/usage.js";
import {
  formatResetAtLocal,
  formatResetCountdown,
  parseLimitsRecord,
  paceForWindow,
  windowSpanMs,
  windowTitle,
} from "../src/limits.js";
import { costUsdForTokens, modelRates, ratesForCall, PRICING } from "../src/pricing.js";
import { iconIdForProvider } from "../src/provider-icons.js";
import { parseCall } from "../src/store.js";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const HOUR = 3600_000;

function call(overrides = {}) {
  return {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    atMs: NOW - 60_000,
    durationMs: 1000,
    ttftMs: 100,
    costUsd: null,
    sessionId: "sess-a",
    inputTokens: 1_000_000,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    ...overrides,
  };
}

test("parseCall keeps token fields and session id from the collector store", () => {
  const line = JSON.stringify({
    provider: "anthropic",
    model: "claude-opus-5-5",
    ok: true,
    at: "2026-12-16T11:00:00.000Z",
    durationMs: 10,
    inputTokens: 12,
    outputTokens: 3,
    cacheReadTokens: 100,
    cacheCreationTokens: 40,
    sessionId: "s1",
  });
  assert.deepEqual(parseCall(line), {
    provider: "anthropic",
    model: "claude-opus-5-5",
    ok: true,
    atMs: Date.parse("2026-12-16T11:00:00.000Z"),
    durationMs: 10,
    ttftMs: null,
    costUsd: null,
    canary: false,
    sessionId: "s1",
    inputTokens: 12,
    outputTokens: 3,
    cacheReadTokens: 100,
    cacheCreationTokens: 40,
  });
});

test("callTokens splits cache read, cache write, uncached input and output", () => {
  assert.deepEqual(
    callTokens(
      call({
        inputTokens: 1200,
        cacheReadTokens: 18000,
        cacheCreationTokens: 2400,
        outputTokens: 85,
      }),
    ),
    {
      uncachedInput: 1200,
      cachedInput: 18000,
      cacheCreation: 2400,
      output: 85,
      processed: 21685,
      unknown: false,
    },
  );
});

test("pricing table prices known models and leaves unknown models unpriced", () => {
  const rates = modelRates("claude-haiku-5-5");
  assert.equal(costUsdForTokens({ uncachedInput: 1_000_000, cachedInput: 0, cacheCreation: 0, output: 0 }, rates), 0.1);
  assert.ok(modelRates("grok-4.7"));
  assert.ok(modelRates("gemini-4-neon"));
  assert.equal(modelRates("fanout-test-model"), null);
  assert.equal(modelRates("grok-4.7-latest"), null);
  const host = new URL(PRICING.sourceUrl).hostname;
  assert.equal(host === "platform.claude.com" || host.endsWith(".anthropic.com") || host === "anthropic.com", true);
  assert.equal(PRICING.asOf, "2026-12-17");
  assert.equal(
    PRICING.sources.some((url) => {
      const parsed = new URL(url);
      return parsed.origin === "https://docs.grok.com" && parsed.pathname === "/developers/pricing";
    }),
    true,
  );
  assert.equal(
    PRICING.sources.some((url) => {
      const parsed = new URL(url);
      return parsed.origin === "https://ai.google.dev" && parsed.pathname === "/gemini-api/docs/pricing";
    }),
    true,
  );
});

test("Usage cost prices a Grok, Claude, and Gemini call from the vendor table", () => {
  const snapshot = aggregateUsage(
    [
      call({
        provider: "xai",
        model: "grok-4.7",
        inputTokens: 100_000,
        cacheReadTokens: 0,
        outputTokens: 100_000,
        cacheCreationTokens: 0,
        sessionId: "grok",
      }),
      call({
        provider: "anthropic",
        model: "claude-opus-5-5",
        inputTokens: 1_000_000,
        cacheReadTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        sessionId: "claude",
        atMs: NOW - 120_000,
      }),
      call({
        provider: "google",
        model: "gemini-4-neon",
        inputTokens: 1_000_000,
        cacheReadTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        sessionId: "gemini",
        atMs: NOW - 180_000,
      }),
    ],
    { range: "24h", nowMs: NOW },
  );

  const grok = snapshot.breakdown.find((row) => row.model === "grok-4.7");
  const claude = snapshot.breakdown.find((row) => row.model === "claude-opus-5-5");
  const gemini = snapshot.breakdown.find((row) => row.model === "gemini-4-neon");
  assert.equal(grok.cost.kind, "priced");
  assert.ok(Math.abs(grok.cost.usd - (0.2 + 0.6)) < 1e-12);
  assert.equal(claude.cost.kind, "priced");
  assert.ok(Math.abs(claude.cost.usd - 4) < 1e-12);
  assert.equal(gemini.cost.kind, "priced");
  assert.ok(Math.abs(gemini.cost.usd - 3) < 1e-12);
  assert.equal(snapshot.totalCost.kind, "priced");
  assert.ok(Math.abs(snapshot.totalCost.usd - (0.8 + 4 + 3)) < 1e-12);
});

test("missing cache write rate leaves a call unpriced when cache creation tokens are present", () => {
  const rates = modelRates("grok-4.7");
  assert.equal(rates.cacheWritePerMTok, undefined);
  assert.equal(
    costUsdForTokens({ uncachedInput: 100, cachedInput: 0, cacheCreation: 50, output: 10 }, rates),
    null,
  );
  assert.ok(
    costUsdForTokens({ uncachedInput: 100, cachedInput: 20, cacheCreation: 0, output: 10 }, rates) > 0,
  );
});

test("Grok prompts at or above 200k use official long-context rates", () => {
  const shortCall = call({
    provider: "xai",
    model: "grok-4.7",
    inputTokens: 199_999,
    cacheReadTokens: 0,
    outputTokens: 0,
    cacheCreationTokens: 0,
  });
  const longCall = call({
    provider: "xai",
    model: "grok-4.7",
    inputTokens: 200_000,
    cacheReadTokens: 0,
    outputTokens: 0,
    cacheCreationTokens: 0,
  });
  assert.equal(ratesForCall(shortCall).inputPerMTok, 2);
  assert.equal(ratesForCall(longCall).inputPerMTok, 4);
  const snapshot = aggregateUsage([longCall], { range: "24h", nowMs: NOW });
  assert.equal(snapshot.totalCost.kind, "priced");
  assert.ok(Math.abs(snapshot.totalCost.usd - 0.8) < 1e-12);
});

test("mixed priced and unpriced calls are partial, not a $0 byType lie", () => {
  const snapshot = aggregateUsage(
    [
      call({
        provider: "anthropic",
        model: "claude-opus-5-5",
        inputTokens: 1_000_000,
        cacheReadTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        sessionId: "priced",
      }),
      call({
        provider: "google",
        model: "gemini-4-neon",
        inputTokens: 1_000_000,
        cacheReadTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 100_000,
        sessionId: "unpriced",
        atMs: NOW - 120_000,
      }),
    ],
    { range: "24h", nowMs: NOW },
  );
  assert.equal(snapshot.totalCost.kind, "partial");
  assert.ok(Math.abs(snapshot.totalCost.usd - 4) < 1e-12);
  assert.equal(snapshot.totalCost.unpricedTokens, 1_100_000);
  assert.equal(snapshot.byType.input.costUsd, null);
  assert.equal(snapshot.byType.cacheWrite.costUsd, null);
  assert.equal(snapshot.byType.cacheWrite.tokens, 100_000);
  assert.deepEqual(snapshot.pricing.sources, PRICING.sources);
  assert.equal(snapshot.series[0].byProvider.google.costUsd, null);
});

test("Grok input tokens already include cache reads", () => {
  const tokens = callTokens(
    call({
      provider: "xai",
      model: "grok-4.7",
      inputTokens: 166807,
      cacheReadTokens: 165504,
      outputTokens: 308,
      cacheCreationTokens: 0,
    }),
  );
  assert.equal(tokens.uncachedInput, 1303);
  assert.equal(tokens.cachedInput, 165504);
  assert.equal(tokens.processed, 1303 + 165504 + 308);
});

test("Codex input tokens already include cache reads and cache writes", () => {
  const tokens = callTokens(
    call({
      provider: "openai",
      model: "gpt-6.2-astra",
      inputTokens: 1000,
      cacheReadTokens: 0,
      outputTokens: 10,
      cacheCreationTokens: 900,
    }),
  );
  assert.equal(tokens.uncachedInput, 100);
  assert.equal(tokens.cacheCreation, 900);
  assert.equal(tokens.processed, 100 + 900 + 10);
  const withRead = callTokens(
    call({
      provider: "openai",
      model: "gpt-6.2-astra",
      inputTokens: 39247,
      cacheReadTokens: 39174,
      outputTokens: 140,
      cacheCreationTokens: 0,
    }),
  );
  assert.equal(withRead.uncachedInput, 73);
  assert.equal(withRead.cachedInput, 39174);
  assert.equal(withRead.processed, 73 + 39174 + 140);
});

test("Codex calls with null tokens stay unpriced instead of zero dollars", () => {
  const snapshot = aggregateUsage(
    [
      call({
        provider: "openai",
        model: "gpt-6.3-astra",
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
        sessionId: "codex-1",
      }),
      call({
        provider: "openai",
        model: "gpt-6.3-astra",
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
        sessionId: "codex-2",
      }),
    ],
    { range: "24h", nowMs: NOW },
  );
  assert.equal(snapshot.sessionCount, 2);
  assert.equal(snapshot.totals.processed, 0);
  assert.equal(snapshot.unknownCalls, 2);
  assert.equal(snapshot.totalCost.kind, "unpriced");
  assert.equal(snapshot.vendors[0].cost.kind, "unpriced");
  assert.equal(snapshot.vendors[0].costShare, null);
  assert.equal(snapshot.breakdown[0].cost.kind, "unpriced");
});

test("Codex calls with tokens are priced for the captured log fixture model", () => {
  const snapshot = aggregateUsage(
    [
      call({
        provider: "openai",
        model: "gpt-6.2-astra",
        inputTokens: 21254,
        cacheReadTokens: 13568,
        outputTokens: 5,
        cacheCreationTokens: 0,
        sessionId: "codex-1",
      }),
    ],
    { range: "24h", nowMs: NOW },
  );
  const rates = modelRates("gpt-6.2-astra");
  const expected = costUsdForTokens(
    { uncachedInput: 21254 - 13568, cachedInput: 13568, cacheCreation: 0, output: 5 },
    rates,
  );
  assert.equal(snapshot.unknownCalls, 0);
  assert.equal(snapshot.totalCost.kind, "priced");
  assert.ok(Math.abs(snapshot.totalCost.usd - expected) < 1e-12);
  assert.equal(snapshot.totals.uncachedInput, 21254 - 13568);
  assert.equal(snapshot.totals.cachedInput, 13568);
  assert.equal(snapshot.totals.output, 5);
});

test("aggregateUsage totals cost, cache savings, and per-vendor shares", () => {
  const snapshot = aggregateUsage(
    [
      call({
        inputTokens: 1_000_000,
        cacheReadTokens: 1_000_000,
        outputTokens: 1_000_000,
        sessionId: "a",
      }),
      call({
        provider: "xai",
        model: "grok-4.7",
        inputTokens: 500,
        outputTokens: 500,
        sessionId: "b",
        atMs: NOW - 120_000,
      }),
    ],
    { range: "24h", nowMs: NOW },
  );

  assert.equal(snapshot.totals.uncachedInput, 1_000_500);
  assert.equal(snapshot.totals.cachedInput, 1_000_000);
  assert.equal(snapshot.totals.output, 1_000_500);
  assert.equal(snapshot.cacheSavingsUsd, (0.1 - 0.01) * 1);
  assert.equal(snapshot.totalCost.kind, "priced");
  const grokExpected = costUsdForTokens(
    { uncachedInput: 500, cachedInput: 0, cacheCreation: 0, output: 500 },
    modelRates("grok-4.7"),
  );
  assert.ok(Math.abs(snapshot.totalCost.usd - (0.1 + 0.01 + 0.5 + grokExpected)) < 1e-12);
  assert.equal(snapshot.unpricedTokens, 0);
  assert.equal(snapshot.sessionCount, 2);
  assert.equal(snapshot.vendors.length, 2);
  const anthropic = snapshot.vendors.find((v) => v.provider === "anthropic");
  const xai = snapshot.vendors.find((v) => v.provider === "xai");
  assert.equal(anthropic.cost.kind, "priced");
  assert.equal(xai.cost.kind, "priced");
  assert.ok(Math.abs(xai.cost.usd - grokExpected) < 1e-12);
  assert.equal(anthropic.share, anthropic.tokens.processed / snapshot.totals.processed);
  assert.equal(xai.share, xai.tokens.processed / snapshot.totals.processed);
  assert.ok(Math.abs(anthropic.costShare - anthropic.cost.usd / snapshot.totalCost.usd) < 1e-12);
  assert.ok(Math.abs(xai.costShare - xai.cost.usd / snapshot.totalCost.usd) < 1e-12);
  assert.equal(iconIdForProvider("anthropic"), "claude");
  assert.equal(anthropic.iconId, "claude");
  assert.equal(xai.iconId, "grok");
});

test("unknown models never receive a guessed cost", () => {
  const snapshot = aggregateUsage(
    [call({ model: "mystery-model", inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, cacheCreationTokens: 7 })],
    { range: "24h", nowMs: NOW },
  );
  assert.equal(snapshot.totalCost.kind, "unpriced");
  assert.equal(snapshot.totalCost.tokens, 132);
  assert.equal(snapshot.breakdown[0].cost.kind, "unpriced");
  assert.equal(snapshot.cacheSavingsUsd, null);
  assert.equal(snapshot.byType.input.costUsd, null);
});

test("time ranges drop calls outside the window and bucket 24h by hour", () => {
  const inside = call({ atMs: NOW - HOUR, sessionId: "in" });
  const outside = call({ atMs: NOW - 2 * 24 * HOUR, sessionId: "out", inputTokens: 9_000_000 });
  const day = aggregateUsage([inside, outside], { range: "24h", nowMs: NOW });
  assert.equal(day.totals.uncachedInput, 1_000_000);
  assert.equal(day.series.length, 1);
  assert.equal(day.series[0].startMs, bucketHour(NOW - HOUR));

  const week = aggregateUsage([inside, outside], { range: "7d", nowMs: NOW });
  assert.equal(week.totals.uncachedInput, 10_000_000);
  assert.equal(week.series.every((p) => p.startMs === bucketDay(p.startMs)), true);
});

test("vendor filter keeps one provider", () => {
  const snapshot = aggregateUsage(
    [call({ provider: "anthropic" }), call({ provider: "openai", model: "gpt-6.3-astra", sessionId: "c" })],
    { range: "24h", provider: "openai", nowMs: NOW },
  );
  assert.equal(snapshot.providerFilter, "openai");
  assert.equal(snapshot.vendors.length, 1);
  assert.equal(snapshot.vendors[0].provider, "openai");
  assert.equal(snapshot.sessionCount, 1);
});

test("null session ids each count as their own session", () => {
  const snapshot = aggregateUsage(
    [call({ sessionId: null }), call({ sessionId: null }), call({ sessionId: "shared" }), call({ sessionId: "shared" })],
    { range: "24h", nowMs: NOW },
  );
  assert.equal(snapshot.sessionCount, 3);
});

test("limits classify session and weekly windows and derive pace", () => {
  assert.equal(windowTitle("Session (5-hour)"), "Session");
  assert.equal(windowTitle("5h window"), "Session");
  assert.equal(windowTitle("Weekly (7-day)"), "Weekly");
  assert.equal(windowSpanMs("Session (5-hour)"), 5 * HOUR);

  const resetsAtMs = NOW + 2.5 * HOUR;
  assert.equal(
    paceForWindow({ percent: 0.9, resetsAtMs, label: "Session (5-hour)", title: "Session", nowMs: NOW }),
    "ahead",
  );
  assert.equal(
    paceForWindow({ percent: 0.1, resetsAtMs, label: "Session (5-hour)", title: "Session", nowMs: NOW }),
    "under",
  );
  assert.equal(windowSpanMs("5h window"), 5 * HOUR);
  assert.equal(
    paceForWindow({
      percent: 0.9,
      resetsAtMs: NOW + 30 * 60_000,
      label: "30m window",
      title: "Session",
      nowMs: NOW,
    }),
    "ahead",
  );

  const sessionAt = NOW + 4 * HOUR;
  const weeklyAt = NOW + (2 * 24 + 4) * HOUR;
  const vendor = parseLimitsRecord(
    {
      id: "claude",
      limits: [
        { label: "Session (5-hour)", percent: 0.04, resetsAt: new Date(sessionAt).toISOString() },
        { label: "Weekly (7-day)", percent: 0.02, resetsAt: new Date(weeklyAt).toISOString() },
      ],
      limitsStale: false,
    },
    NOW,
    { timeZone: "UTC" },
  );
  assert.equal(vendor.provider, "anthropic");
  assert.equal(vendor.iconId, "claude");
  assert.equal(vendor.status, "ok");
  assert.equal(vendor.session.percent, 0.04);
  assert.equal(vendor.weekly.percent, 0.02);
  assert.ok(["ahead", "on", "under"].includes(vendor.session.pace));
  assert.equal(vendor.session.resetsIn, "4h 0m");
  assert.equal(vendor.weekly.resetsIn, "2d 4h");
  assert.equal(vendor.session.resetsAtLocal, formatResetAtLocal(sessionAt, { timeZone: "UTC" }));
  assert.equal(vendor.weekly.resetsAtLocal, formatResetAtLocal(weeklyAt, { timeZone: "UTC" }));
  assert.notEqual(vendor.session.resetsAtLocal, "unknown");
  assert.notEqual(vendor.weekly.resetsAtLocal, "unknown");
});

test("reset countdown and local time are unknown when the vendor omits resetsAt", () => {
  assert.equal(formatResetCountdown(null, NOW), "unknown");
  assert.equal(formatResetCountdown(NOW - 1000, NOW), "unknown");
  assert.equal(formatResetAtLocal(null), "unknown");
  assert.equal(formatResetCountdown(NOW + (2 * 24 + 4) * HOUR, NOW), "2d 4h");

  const vendor = parseLimitsRecord(
    {
      id: "claude",
      limits: [
        { label: "Session (5-hour)", percent: 0.1, resetsAt: "" },
        { label: "Weekly (7-day)", percent: 0.2 },
      ],
    },
    NOW,
    { timeZone: "UTC" },
  );
  assert.equal(vendor.session.resetsAtMs, null);
  assert.equal(vendor.session.resetsIn, "unknown");
  assert.equal(vendor.session.resetsAtLocal, "unknown");
  assert.equal(vendor.weekly.resetsIn, "unknown");
  assert.equal(vendor.weekly.resetsAtLocal, "unknown");
});

test("empty omarchy limits are unavailable", () => {
  const vendor = parseLimitsRecord({ id: "cursor", limits: [], usageStatusText: "Waiting for auth" }, NOW);
  assert.equal(vendor.status, "unavailable");
  assert.equal(vendor.session, null);
  assert.equal(vendor.weekly, null);
});

test("queryUsage reads calls and limits from disk", async () => {
  const { mkdir } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "tfh-usage-"));
  const storePath = join(dir, "calls.jsonl");
  const limitsDir = join(dir, "usage");
  await mkdir(limitsDir, { recursive: true });
  await writeFile(
    storePath,
    JSON.stringify({
      provider: "anthropic",
      model: "claude-haiku-5-5",
      ok: true,
      at: new Date(NOW - 60_000).toISOString(),
      durationMs: 10,
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      sessionId: "disk",
    }) + "\n",
  );
  await writeFile(join(limitsDir, "claude.json"), JSON.stringify({ id: "claude", limits: [] }));

  const snapshot = await queryUsage({
    storePath,
    limitsDir,
    range: "24h",
    nowMs: NOW,
    enableLimitsFallback: false,
    billingOverrides: { anthropic: "plan" },
  });
  assert.equal(snapshot.totals.uncachedInput, 1_000_000);
  assert.equal(snapshot.limits[0].provider, "anthropic");
  assert.equal(snapshot.limits[0].status, "unavailable");
  assert.equal(snapshot.limits[0].source, "omarchy");
  assert.equal(snapshot.vendors[0].billingMode, "plan");
  assert.equal(snapshot.vendors[0].costPresentation.primaryKind, "plan");
  assert.equal(snapshot.costPresentation.headlineKind, "plan");
});

function bucketHour(ms) {
  const date = new Date(ms);
  date.setUTCMinutes(0, 0, 0);
  return date.getTime();
}

function bucketDay(ms) {
  const date = new Date(ms);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}
