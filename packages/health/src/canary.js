import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { appendCalls } from "@tracefleet-health/collector/append";
import { scrubText } from "@tracefleet-health/collector/scrub";
import { CANARY_TARGETS, postJson } from "./canary-transport.js";
import { readCalls } from "./store.js";

export const CANARY_DAY_MS = 24 * 60 * 60_000;

export const CANARY_DEFAULTS = {
  enabled: false,
  intervalMinutes: 360,
  maxTokens: 8,
  timeoutMs: 15_000,
  maxCallsPerDay: 4,
  providers: {},
};

const LIMITS = {
  intervalMinutes: [5, 1440],
  maxTokens: [1, 64],
  timeoutMs: [1000, 60_000],
  maxCallsPerDay: [0, 100],
};

export class InvalidCanaryConfig extends Error {}

export function canaryConfigPathFrom(env, home) {
  const configHome = env.XDG_CONFIG_HOME || join(home, ".config");
  return env.TRACEFLEET_CANARY_CONFIG || join(configHome, "tracefleet-health", "canary.json");
}

function fail(message) {
  throw new InvalidCanaryConfig(message);
}

function providerConfig(id, value) {
  const target = CANARY_TARGETS[id];
  if (target === undefined) fail(`canary.json names an unknown provider "${id}"; use ${Object.keys(CANARY_TARGETS).join(", ")}.`);
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`canary.json provider "${id}" must be an object.`);
  const unknown = Object.keys(value).filter((key) => key !== "model" && key !== "baseUrl");
  if (unknown.length > 0) fail(`canary.json provider "${id}" has unknown keys: ${unknown.join(", ")}.`);
  const model = value.model ?? target.model;
  if (typeof model !== "string" || model.trim() === "") fail(`canary.json provider "${id}" needs a model name.`);
  const baseUrl = value.baseUrl ?? target.baseUrl;
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    fail(`canary.json provider "${id}" baseUrl is not a URL.`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") fail(`canary.json provider "${id}" baseUrl must be http or https.`);
  return { model, baseUrl: baseUrl.replace(/\/+$/, "") };
}

export function canaryConfigFrom(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) fail("canary.json must be a JSON object.");
  const unknown = Object.keys(raw).filter((key) => !Object.hasOwn(CANARY_DEFAULTS, key));
  if (unknown.length > 0) fail(`canary.json has unknown keys: ${unknown.join(", ")}.`);
  const config = { ...CANARY_DEFAULTS, ...raw };
  if (typeof config.enabled !== "boolean") fail("canary.json enabled must be true or false.");
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    if (!Number.isInteger(config[key]) || config[key] < min || config[key] > max) {
      fail(`canary.json ${key} must be a whole number from ${min} to ${max}.`);
    }
  }
  const providers = config.providers ?? {};
  if (providers === null || typeof providers !== "object" || Array.isArray(providers)) fail("canary.json providers must be an object.");
  const resolved = Object.fromEntries(Object.entries(providers).map(([id, value]) => [id, providerConfig(id, value)]));
  return { ...config, providers: resolved };
}

export async function loadCanaryConfig(path) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return canaryConfigFrom({});
    throw error;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    fail(`${path} is not valid JSON.`);
  }
  return canaryConfigFrom(raw);
}

export function canaryCallsIn(calls, nowMs) {
  return calls.filter((call) => call.canary && call.atMs > nowMs - CANARY_DAY_MS && call.atMs <= nowMs).length;
}

export function planCanaryPass({ config, env, calls, nowMs }) {
  const planned = [];
  const skipped = [];
  const configured = Object.keys(config.providers);
  if (!config.enabled) {
    for (const provider of configured) skipped.push({ provider, reason: "canary is disabled; set enabled to true in canary.json" });
    return { planned, skipped };
  }
  let remaining = config.maxCallsPerDay - canaryCallsIn(calls, nowMs);
  for (const provider of Object.keys(CANARY_TARGETS).filter((id) => configured.includes(id))) {
    const target = CANARY_TARGETS[provider];
    const envKey = target.envKeys.find((name) => (env[name] ?? "") !== "");
    if (envKey === undefined) {
      skipped.push({ provider, reason: `no API key in ${target.envKeys.join(" or ")}` });
    } else if (remaining <= 0) {
      skipped.push({ provider, reason: `daily canary budget of ${config.maxCallsPerDay} calls is used up` });
    } else {
      remaining -= 1;
      planned.push({ provider, model: config.providers[provider].model, baseUrl: config.providers[provider].baseUrl, key: env[envKey] });
    }
  }
  return { planned, skipped };
}

export function describePlan(plan) {
  return {
    planned: plan.planned.map(({ provider, model, baseUrl }) => ({ provider, model, baseUrl })),
    skipped: plan.skipped,
  };
}

export function canaryCall({ provider, model, nowMs, outcome }) {
  const ok = outcome.error === null;
  return {
    source: "canary",
    provider,
    model,
    ok,
    at: new Date(nowMs).toISOString(),
    durationMs: outcome.durationMs,
    ttftMs: null,
    inputTokens: null,
    outputTokens: null,
    reasoningTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    costUsd: null,
    statusCode: outcome.statusCode,
    error: outcome.error === null ? null : scrubText(outcome.error).slice(0, 500),
    attempt: null,
    sessionId: null,
    requestId: null,
    canary: true,
  };
}

export async function runCanaryPass({ config, env, storePath, nowMs = Date.now(), transport = postJson }) {
  const plan = planCanaryPass({ config, env, calls: await readCalls(storePath), nowMs });
  const results = [];
  for (const item of plan.planned) {
    const request = CANARY_TARGETS[item.provider].build({ model: item.model, maxTokens: config.maxTokens, key: item.key });
    const outcome = await transport({
      url: new URL(item.baseUrl + request.path),
      headers: request.headers,
      body: request.body,
      timeoutMs: config.timeoutMs,
    });
    const call = canaryCall({ provider: item.provider, model: item.model, nowMs, outcome });
    await appendCalls(storePath, [call]);
    results.push({ provider: call.provider, model: call.model, ok: call.ok, statusCode: call.statusCode, durationMs: call.durationMs, error: call.error });
  }
  return { at: new Date(nowMs).toISOString(), results, skipped: plan.skipped };
}

export function nextDelayMs(startedMs, nowMs, intervalMs) {
  return Math.max(0, startedMs + intervalMs - nowMs);
}
