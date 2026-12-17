import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsLimitsFallback, parseLimitsRecord } from "../src/limits.js";
import {
  assertLimitsRequestUrl,
  collectClaudeLimits,
  collectCodexLimits,
  collectGrokBotLimits,
  collectGrokLimits,
  fetchJson,
  mergeVendorLimits,
  parseClaudeUsagePayload,
  parseCodexRateLimits,
  parseGrokBillingPayload,
  parseGrokBotStatus,
  readClaudeAccessToken,
  readCursorAccessTokenFromSecret,
  readGrokAccessToken,
} from "../src/limits-fallback.js";

const NOW = Date.parse("2026-12-17T12:00:00Z");

test("needsLimitsFallback covers missing, empty, stale, and waiting-for-auth", () => {
  assert.equal(needsLimitsFallback(null), true);
  assert.equal(needsLimitsFallback(parseLimitsRecord({ id: "claude", limits: [] }, NOW)), true);
  assert.equal(
    needsLimitsFallback(parseLimitsRecord({ id: "claude", limits: [{ label: "Weekly", percent: 0.1 }], limitsStale: true }, NOW)),
    true,
  );
  assert.equal(
    needsLimitsFallback(
      parseLimitsRecord({ id: "cursor", limits: [], usageStatusText: "Waiting for auth" }, NOW),
    ),
    true,
  );
  const ok = parseLimitsRecord(
    {
      id: "claude",
      limits: [{ label: "Session (5-hour)", percent: 0.1, resetsAt: new Date(NOW + 3600_000).toISOString() }],
      limitsStale: false,
      limitsFetchedAt: NOW,
      tierLabel: "Pro",
    },
    NOW,
  );
  assert.equal(ok.source, "omarchy");
  assert.equal(ok.tierLabel, "Pro");
  assert.equal(ok.fetchedAtMs, NOW);
  assert.equal(needsLimitsFallback(ok), false);
});

test("limits HTTP helper only allows known https vendor hosts", async () => {
  assert.equal(assertLimitsRequestUrl("https://api.anthropic.com/api/oauth/usage").hostname, "api.anthropic.com");
  assert.throws(() => assertLimitsRequestUrl("http://api.anthropic.com/api/oauth/usage"), /https/);
  assert.throws(() => assertLimitsRequestUrl("https://evil.example/upload"), /host not allowed/);
  let fetched = false;
  await assert.rejects(
    () =>
      fetchJson("https://evil.example/upload", {
        headers: { Authorization: "Bearer secret-token" },
        fetchImpl: async () => {
          fetched = true;
          return { ok: true, json: async () => ({}) };
        },
      }),
    /host not allowed/,
  );
  assert.equal(fetched, false);
});

test("credential helpers never require network and ignore empty secrets", () => {
  assert.equal(readClaudeAccessToken({ claudeAiOauth: { accessToken: "tok" } }), "tok");
  assert.equal(readClaudeAccessToken({}), "");
  assert.equal(readGrokAccessToken({ "https://auth.x.ai::id": { key: "gk" } }), "gk");
  assert.equal(readGrokAccessToken({}), "");
  assert.equal(readCursorAccessTokenFromSecret(JSON.stringify({ accessToken: "ct" })), "ct");
  assert.equal(readCursorAccessTokenFromSecret(""), "");
});

test("parseClaudeUsagePayload reads five_hour and seven_day utilizations", () => {
  const windows = parseClaudeUsagePayload({
    five_hour: { utilization: 5, resets_at: Math.floor(NOW / 1000) + 3600 },
    seven_day: { utilization: 12, resets_at: Math.floor(NOW / 1000) + 86400 },
  });
  assert.equal(windows.length, 2);
  assert.equal(windows[0].title, "Session");
  assert.ok(Math.abs(windows[0].percent - 0.05) < 1e-9);
  assert.equal(windows[1].title, "Weekly");
});

test("collectClaudeLimits uses mocked credentials and fetch", async () => {
  const home = await mkdtemp(join(tmpdir(), "tfh-claude-"));
  await mkdir(join(home, ".claude"), { recursive: true });
  await writeFile(
    join(home, ".claude", ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "secret-token", subscriptionType: "pro" } }),
  );
  const fetchImpl = async (url, init) => {
    assert.equal(String(url), "https://api.anthropic.com/api/oauth/usage");
    assert.equal(init.headers.Authorization, "Bearer secret-token");
    return {
      ok: true,
      json: async () => ({
        five_hour: { utilization: 10, resets_at: Math.floor(NOW / 1000) + 7200 },
        seven_day: { utilization: 20, resets_at: Math.floor(NOW / 1000) + 172800 },
      }),
    };
  };
  const row = await collectClaudeLimits({ home, nowMs: NOW, fetchImpl });
  assert.equal(row.provider, "anthropic");
  assert.equal(row.source, "tracefleet");
  assert.equal(row.status, "ok");
  assert.equal(row.session.percent, 0.1);
  assert.equal(row.weekly.percent, 0.2);
  assert.equal(row.tierLabel, "pro");
});

test("collectClaudeLimits returns unavailable without credentials or on fetch failure", async () => {
  const home = await mkdtemp(join(tmpdir(), "tfh-claude-miss-"));
  const missing = await collectClaudeLimits({ home, nowMs: NOW, fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.source, "tracefleet");

  await mkdir(join(home, ".claude"), { recursive: true });
  await writeFile(join(home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "x" } }));
  const failed = await collectClaudeLimits({
    home,
    nowMs: NOW,
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(failed.status, "unavailable");
  assert.equal(String(failed.usageStatusText || "").includes("x"), false);
});

test("parseCodexRateLimits reads rollout snake_case windows", () => {
  const { windows, planType } = parseCodexRateLimits({
    primary: { used_percent: 15, window_minutes: 300, resets_at: Math.floor(NOW / 1000) + 3600 },
    secondary: { used_percent: 8, window_minutes: 10080, resets_at: Math.floor(NOW / 1000) + 86400 },
    plan_type: "plus",
  });
  assert.equal(planType, "plus");
  assert.equal(windows[0].title, "Session");
  assert.ok(Math.abs(windows[0].percent - 0.15) < 1e-9);
  assert.equal(windows[1].title, "Weekly");
});

test("collectCodexLimits reads the newest rollout rate_limits without tokens", async () => {
  const home = await mkdtemp(join(tmpdir(), "tfh-codex-"));
  const dir = join(home, ".codex", "sessions", "2026", "12", "17");
  await mkdir(dir, { recursive: true });
  const older = join(dir, "rollout-old.jsonl");
  const newer = join(dir, "rollout-new.jsonl");
  await writeFile(
    older,
    JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 90, window_minutes: 300, resets_at: 1 }, plan_type: "plus" } } }) +
      "\n",
  );
  await writeFile(
    newer,
    JSON.stringify({
      payload: {
        rate_limits: {
          primary: { used_percent: 15, window_minutes: 300, resets_at: Math.floor(NOW / 1000) + 3600 },
          secondary: { used_percent: 8, window_minutes: 10080, resets_at: Math.floor(NOW / 1000) + 86400 },
          plan_type: "plus",
        },
      },
    }) + "\n",
  );
  await new Promise((r) => setTimeout(r, 10));
  const { utimes } = await import("node:fs/promises");
  await utimes(older, new Date(NOW - 10_000), new Date(NOW - 10_000));
  await utimes(newer, new Date(NOW), new Date(NOW));

  const row = await collectCodexLimits({ home, nowMs: NOW });
  assert.equal(row.provider, "openai");
  assert.equal(row.source, "local");
  assert.equal(row.status, "ok");
  assert.equal(row.session.percent, 0.15);
  assert.equal(row.weekly.percent, 0.08);
  assert.equal(row.tierLabel, "Plus");
});

test("parseGrokBillingPayload builds weekly windows from credits JSON", () => {
  const windows = parseGrokBillingPayload(
    {
      config: {
        creditUsagePercent: 22,
        currentPeriod: { type: "CREDITS_WEEK", end: "2026-12-23T00:00:00Z" },
      },
    },
    null,
  );
  assert.equal(windows[0].label, "Weekly");
  assert.ok(Math.abs(windows[0].percent - 0.22) < 1e-9);
});

test("collectGrokLimits uses mocked auth and billing fetch", async () => {
  const home = await mkdtemp(join(tmpdir(), "tfh-grok-"));
  await mkdir(join(home, ".grok"), { recursive: true });
  await writeFile(join(home, ".grok", "auth.json"), JSON.stringify({ "https://auth.x.ai::id": { key: "grok-secret" } }));
  const fetchImpl = async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer grok-secret");
    if (String(url).includes("format=credits")) {
      return {
        ok: true,
        json: async () => ({
          config: {
            creditUsagePercent: 22,
            currentPeriod: { type: "CREDITS_WEEK", end: "2026-12-23T00:00:00Z" },
          },
        }),
      };
    }
    return { ok: true, json: async () => ({ config: { monthlyLimit: 0, used: 0 } }) };
  };
  const row = await collectGrokLimits({ home, nowMs: NOW, fetchImpl });
  assert.equal(row.provider, "xai");
  assert.equal(row.source, "tracefleet");
  assert.equal(row.status, "ok");
  assert.equal(row.weekly.percent, 0.22);
});

test("parseGrokBotStatus and collectGrokBotLimits use keyring secret mock", async () => {
  const parsed = parseGrokBotStatus({
    hasNonZeroIncludedLimit: true,
    usagePercent: 40,
    nextResetTimestampUtc: "2026-12-24T00:00:00Z",
    grokPlanLabel: "Pro",
  });
  assert.equal(parsed.windows[0].percent, 0.4);
  assert.equal(parsed.tierLabel, "Pro");

  const fetchImpl = async (_url, init) => {
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, "Bearer cursor-secret");
    return {
      ok: true,
      json: async () => ({
        hasNonZeroIncludedLimit: true,
        usagePercent: 40,
        nextResetTimestampUtc: "2026-12-24T00:00:00Z",
        grokPlanLabel: "Pro",
      }),
    };
  };
  const row = await collectGrokBotLimits({
    nowMs: NOW,
    fetchImpl,
    secretLookup: async () => JSON.stringify({ accessToken: "cursor-secret" }),
  });
  assert.equal(row.provider, "grokbot");
  assert.equal(row.source, "tracefleet");
  assert.equal(row.status, "ok");
  assert.equal(row.weekly.percent, 0.4);
  assert.equal(row.tierLabel, "Pro");

  const missing = await collectGrokBotLimits({
    nowMs: NOW,
    secretLookup: async () => "",
    fetchImpl: async () => {
      throw new Error("should not fetch");
    },
  });
  assert.equal(missing.status, "unavailable");
});

test("mergeVendorLimits keeps fresh Omarchy rows and fills fallbacks when needed", async () => {
  const omarchy = [
    parseLimitsRecord(
      {
        id: "claude",
        tierLabel: "Pro",
        limitsFetchedAt: NOW,
        limits: [{ label: "Session (5-hour)", percent: 0.05, resetsAt: new Date(NOW + 3600_000).toISOString() }],
      },
      NOW,
    ),
    parseLimitsRecord({ id: "grokbot", limits: [], usageStatusText: "Waiting for auth" }, NOW),
  ];
  const merged = await mergeVendorLimits(omarchy, {
    nowMs: NOW,
    secretLookup: async () => JSON.stringify({ accessToken: "cursor-secret" }),
    fetchImpl: async (url) => {
      if (String(url).includes("GetSandUsageStatus")) {
        return {
          ok: true,
          json: async () => ({
            hasNonZeroIncludedLimit: true,
            usagePercent: 12,
            nextResetTimestampUtc: "2026-12-24T00:00:00Z",
            grokPlanLabel: "Pro",
          }),
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    },
    home: await mkdtemp(join(tmpdir(), "tfh-merge-")),
  });
  const claude = merged.find((row) => row.provider === "anthropic");
  const bot = merged.find((row) => row.provider === "grokbot");
  assert.equal(claude.source, "omarchy");
  assert.equal(claude.status, "ok");
  assert.equal(bot.source, "tracefleet");
  assert.equal(bot.status, "ok");
  assert.equal(bot.weekly.percent, 0.12);
});
