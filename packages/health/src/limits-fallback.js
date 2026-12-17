import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { iconIdForProvider } from "./provider-icons.js";
import { needsLimitsFallback, parseLimitsRecord, windowTitle } from "./limits.js";

export const FALLBACK_TIMEOUT_MS = 8_000;
export const FALLBACK_PROVIDERS = Object.freeze(["anthropic", "openai", "xai", "grokbot"]);
export const LIMITS_HTTPS_HOSTS = Object.freeze(
  new Set(["api.anthropic.com", "cli-chat-proxy.grok.com", "api2.cursor.sh"]),
);

export function assertLimitsRequestUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    throw new Error("limits request url invalid");
  }
  if (parsed.protocol !== "https:") throw new Error("limits request must use https");
  if (!LIMITS_HTTPS_HOSTS.has(parsed.hostname)) throw new Error("limits request host not allowed");
  return parsed;
}

function unavailable(provider, source, nowMs, options = {}) {
  return parseLimitsRecord(
    { id: iconIdForProvider(provider), limits: [], tierLabel: options.tierLabel || "" },
    nowMs,
    { ...options, source },
  );
}

function recordFromWindows(provider, windows, nowMs, { source, tierLabel = "", fetchedAtMs = nowMs } = {}) {
  const omarchyId = iconIdForProvider(provider);
  return parseLimitsRecord(
    {
      id: omarchyId,
      limits: windows,
      tierLabel,
      limitsStale: false,
      limitsFetchedAt: fetchedAtMs,
      updatedAt: new Date(fetchedAtMs).toISOString(),
    },
    nowMs,
    { source },
  );
}

function clampPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(1, n);
}

function isoFromEpochSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "";
  const ms = n < 1e12 ? n * 1000 : n;
  try {
    return new Date(ms).toISOString();
  } catch {
    return "";
  }
}

function windowFromMinutes(usedPercent, windowMinutes, resetsAt) {
  const percent = clampPercent(usedPercent);
  if (percent === null) return null;
  const mins = Number(windowMinutes);
  let label = "Limit";
  if (mins === 10080) label = "Weekly (7-day)";
  else if (Number.isFinite(mins) && mins > 0 && mins % 60 === 0) label = `${mins / 60}h window`;
  else if (Number.isFinite(mins) && mins > 0) label = `${mins}m window`;
  return {
    label,
    title: windowTitle(label),
    percent,
    resetsAt: typeof resetsAt === "string" ? resetsAt : isoFromEpochSeconds(resetsAt),
  };
}

export async function fetchJson(url, { method = "GET", headers = {}, body, timeoutMs = FALLBACK_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch unavailable");
  const parsed = assertLimitsRequestUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(parsed.href, {
      method,
      headers,
      body,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function readAccessToken(value) {
  if (typeof value !== "string") return "";
  const token = value.trim();
  return token === "" ? "" : token;
}

export function readClaudeAccessToken(credentials) {
  const oauth = credentials?.claudeAiOauth;
  if (oauth === null || typeof oauth !== "object") return "";
  return readAccessToken(oauth.accessToken);
}

export function parseClaudeUsagePayload(payload) {
  const windows = [];
  const session = payload?.five_hour;
  const weekly = payload?.seven_day;
  if (session && typeof session === "object") {
    const percent = clampPercent(Number(session.utilization) / 100);
    if (percent !== null) {
      windows.push({
        label: "Session (5-hour)",
        title: "Session",
        percent,
        resetsAt: isoFromEpochSeconds(session.resets_at) || String(session.resets_at || ""),
      });
    }
  }
  if (weekly && typeof weekly === "object") {
    const percent = clampPercent(Number(weekly.utilization) / 100);
    if (percent !== null) {
      windows.push({
        label: "Weekly (7-day)",
        title: "Weekly",
        percent,
        resetsAt: isoFromEpochSeconds(weekly.resets_at) || String(weekly.resets_at || ""),
      });
    }
  }
  return windows;
}

export async function collectClaudeLimits({
  home = homedir(),
  nowMs = Date.now(),
  readFileImpl = readFile,
  fetchImpl = globalThis.fetch,
  timeoutMs = FALLBACK_TIMEOUT_MS,
} = {}) {
  const provider = "anthropic";
  try {
    const credentials = JSON.parse(await readFileImpl(join(home, ".claude", ".credentials.json"), "utf8"));
    const token = readClaudeAccessToken(credentials);
    if (!token) return unavailable(provider, "tracefleet", nowMs);
    const tierLabel = String(credentials?.claudeAiOauth?.subscriptionType || "").trim();
    const payload = await fetchJson("https://api.anthropic.com/api/oauth/usage", {
      fetchImpl,
      timeoutMs,
      headers: {
        Authorization: `Bearer ${token}`,
        "anthropic-beta": "oauth-2025-04-20",
        Accept: "application/json",
      },
    });
    const windows = parseClaudeUsagePayload(payload);
    if (windows.length === 0) return unavailable(provider, "tracefleet", nowMs, { tierLabel });
    return recordFromWindows(provider, windows, nowMs, { source: "tracefleet", tierLabel, fetchedAtMs: nowMs });
  } catch {
    return unavailable(provider, "tracefleet", nowMs);
  }
}

export function readGrokAccessToken(auth) {
  if (auth === null || typeof auth !== "object") return "";
  for (const value of Object.values(auth)) {
    if (value === null || typeof value !== "object") continue;
    const token = readAccessToken(value.key);
    if (token) return token;
  }
  return "";
}

function grokAmount(value) {
  if (value === null || value === undefined) return null;
  const n = Number(typeof value === "object" ? value.val : value);
  return Number.isFinite(n) ? n : null;
}

export function parseGrokBillingPayload(credits, monthly) {
  const windows = [];
  const config = credits?.config;
  if (config && typeof config === "object") {
    const period = config.currentPeriod;
    const usedRaw = config.creditUsagePercent;
    const unified = config.isUnifiedBillingUser === true;
    if (period && typeof period === "object") {
      let used = grokAmount(usedRaw);
      if (used === null && unified) {
        used = null;
      } else if (used === null) {
        used = 0;
      }
      if (used !== null) {
        const percent = clampPercent(used / 100);
        if (percent !== null) {
          const type = String(period.type || "");
          windows.push({
            label: type.includes("WEEK") ? "Weekly" : "Monthly",
            title: type.includes("WEEK") ? "Weekly" : "Monthly",
            percent,
            resetsAt: String(period.end || ""),
          });
        }
      }
    }
  }
  const monthlyConfig = monthly?.config;
  if (monthlyConfig && typeof monthlyConfig === "object") {
    const quota = grokAmount(monthlyConfig.monthlyLimit);
    const used = grokAmount(monthlyConfig.used);
    if (quota !== null && quota > 0 && used !== null) {
      const percent = clampPercent(used / quota);
      if (percent !== null) {
        windows.push({
          label: "Monthly",
          title: "Monthly",
          percent,
          resetsAt: String(monthlyConfig.billingPeriodEnd || ""),
        });
      }
    }
  }
  return windows;
}

export function readGrokTierLabel(settingsCache) {
  if (settingsCache === null || typeof settingsCache !== "object") return "";
  let payload = settingsCache.payload;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      return "";
    }
  }
  if (payload === null || typeof payload !== "object") return "";
  const settings = payload.settings;
  if (settings === null || typeof settings !== "object") return "";
  return String(settings.subscription_tier_display || "").trim();
}

export async function collectGrokLimits({
  home = homedir(),
  nowMs = Date.now(),
  readFileImpl = readFile,
  fetchImpl = globalThis.fetch,
  timeoutMs = FALLBACK_TIMEOUT_MS,
} = {}) {
  const provider = "xai";
  try {
    const auth = JSON.parse(await readFileImpl(join(home, ".grok", "auth.json"), "utf8"));
    const token = readGrokAccessToken(auth);
    if (!token) return unavailable(provider, "tracefleet", nowMs);
    let tierLabel = "";
    try {
      const cache = JSON.parse(await readFileImpl(join(home, ".grok", "settings_cache.json"), "utf8"));
      tierLabel = readGrokTierLabel(cache);
    } catch {
      tierLabel = "";
    }
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    let credits = null;
    let monthly = null;
    try {
      credits = await fetchJson("https://cli-chat-proxy.grok.com/v1/billing?format=credits", { fetchImpl, timeoutMs, headers });
    } catch {
      credits = null;
    }
    try {
      monthly = await fetchJson("https://cli-chat-proxy.grok.com/v1/billing", { fetchImpl, timeoutMs, headers });
    } catch {
      monthly = null;
    }
    const windows = parseGrokBillingPayload(credits, monthly).filter(
      (w) => w.title === "Weekly" || w.title === "Session" || w.title === "Monthly",
    );
    if (windows.length === 0) return unavailable(provider, "tracefleet", nowMs, { tierLabel });
    return recordFromWindows(provider, windows, nowMs, { source: "tracefleet", tierLabel, fetchedAtMs: nowMs });
  } catch {
    return unavailable(provider, "tracefleet", nowMs);
  }
}

export function parseCodexRateLimits(rateLimits) {
  if (rateLimits === null || typeof rateLimits !== "object") return { windows: [], planType: "" };
  const windows = [];
  for (const key of ["primary", "secondary"]) {
    const window = rateLimits[key];
    if (window === null || typeof window !== "object") continue;
    const used = window.used_percent ?? window.usedPercent;
    const minutes = window.window_minutes ?? window.windowDurationMins ?? window.window_minutes;
    const resets = window.resets_at ?? window.resetsAt;
    const percent = clampPercent(Number(used) / 100);
    if (percent === null) continue;
    const entry = windowFromMinutes(percent, minutes, resets);
    if (entry) windows.push(entry);
  }
  return { windows, planType: String(rateLimits.plan_type || rateLimits.planType || "").trim() };
}

async function listRolloutFiles(sessionsDir, { readdirImpl, statImpl }) {
  const out = [];
  async function walk(dir) {
    let names;
    try {
      names = await readdirImpl(dir, { withFileTypes: true });
    } catch (error) {
      if (error && error.code === "ENOENT") return;
      throw error;
    }
    for (const entry of names) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      if (!entry.isFile() || !entry.name.startsWith("rollout-") || !entry.name.endsWith(".jsonl")) continue;
      let info;
      try {
        info = await statImpl(path);
      } catch {
        continue;
      }
      out.push({ path, mtimeMs: info.mtimeMs });
    }
  }
  await walk(sessionsDir);
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function extractRateLimits(line) {
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  const stack = [parsed];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== "object") continue;
    if (!Array.isArray(value) && value.rate_limits && typeof value.rate_limits === "object") {
      return value.rate_limits;
    }
    for (const child of Object.values(value)) {
      if (child !== null && typeof child === "object") stack.push(child);
    }
  }
  return null;
}

export async function collectCodexLimits({
  home = homedir(),
  nowMs = Date.now(),
  readdirImpl = readdir,
  readFileImpl = readFile,
  statImpl = stat,
} = {}) {
  const provider = "openai";
  try {
    const files = await listRolloutFiles(join(home, ".codex", "sessions"), { readdirImpl, statImpl });
    for (const file of files) {
      let text;
      try {
        text = await readFileImpl(file.path, "utf8");
      } catch {
        continue;
      }
      let latest = null;
      for (const line of text.split("\n")) {
        if (!line.includes("rate_limits")) continue;
        const rateLimits = extractRateLimits(line);
        if (rateLimits) latest = rateLimits;
      }
      if (!latest) continue;
      const { windows, planType } = parseCodexRateLimits(latest);
      if (windows.length === 0) continue;
      const tierLabel = planType === "" ? "" : planType.charAt(0).toUpperCase() + planType.slice(1);
      return recordFromWindows(provider, windows, nowMs, {
        source: "local",
        tierLabel,
        fetchedAtMs: Math.trunc(file.mtimeMs) || nowMs,
      });
    }
    return unavailable(provider, "local", nowMs);
  } catch {
    return unavailable(provider, "local", nowMs);
  }
}

export function readCursorAccessTokenFromSecret(secretText) {
  const text = String(secretText || "").trim();
  if (text === "") return "";
  try {
    const parsed = JSON.parse(text);
    return readAccessToken(parsed?.accessToken);
  } catch {
    return readAccessToken(text);
  }
}

export function parseGrokBotStatus(status) {
  if (status === null || typeof status !== "object") return { windows: [], tierLabel: "" };
  if (status.hasNonZeroIncludedLimit !== true) return { windows: [], tierLabel: String(status.grokPlanLabel || "").trim() };
  const percent = clampPercent(Number(status.usagePercent) / 100);
  if (percent === null) return { windows: [], tierLabel: String(status.grokPlanLabel || "").trim() };
  return {
    windows: [
      {
        label: "Weekly",
        title: "Weekly",
        percent,
        resetsAt: String(status.nextResetTimestampUtc || ""),
      },
    ],
    tierLabel: String(status.grokPlanLabel || "").trim(),
  };
}

function defaultSecretToolLookup() {
  return new Promise((resolve) => {
    const child = spawn("secret-tool", ["lookup", "service", "cursor-credentials", "account", "cursor-user"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    let out = "";
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish("");
    }, FALLBACK_TIMEOUT_MS);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.on("error", () => {
      clearTimeout(timer);
      finish("");
    });
    child.on("close", () => {
      clearTimeout(timer);
      finish(out);
    });
  });
}

export async function collectGrokBotLimits({
  nowMs = Date.now(),
  secretLookup = defaultSecretToolLookup,
  fetchImpl = globalThis.fetch,
  timeoutMs = FALLBACK_TIMEOUT_MS,
} = {}) {
  const provider = "grokbot";
  try {
    const secretText = await secretLookup();
    const token = readCursorAccessTokenFromSecret(secretText);
    if (!token) return unavailable(provider, "tracefleet", nowMs);
    const status = await fetchJson("https://api2.cursor.sh/aiserver.v1.DashboardService/GetSandUsageStatus", {
      method: "POST",
      fetchImpl,
      timeoutMs,
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        Authorization: `Bearer ${token}`,
        "x-cursor-client-type": "cli",
      },
      body: "{}",
    });
    const { windows, tierLabel } = parseGrokBotStatus(status);
    if (windows.length === 0) return unavailable(provider, "tracefleet", nowMs, { tierLabel });
    return recordFromWindows(provider, windows, nowMs, { source: "tracefleet", tierLabel, fetchedAtMs: nowMs });
  } catch {
    return unavailable(provider, "tracefleet", nowMs);
  }
}

const COLLECTORS = {
  anthropic: collectClaudeLimits,
  openai: collectCodexLimits,
  xai: collectGrokLimits,
  grokbot: collectGrokBotLimits,
};

export async function mergeVendorLimits(omarchyLimits, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const byProvider = new Map();
  for (const row of omarchyLimits || []) {
    if (row?.provider) byProvider.set(row.provider, row);
  }

  for (const provider of FALLBACK_PROVIDERS) {
    const current = byProvider.get(provider) ?? null;
    if (!needsLimitsFallback(current)) continue;
    const collect = COLLECTORS[provider];
    if (!collect) continue;
    const fallback = await collect(options);
    if (!(fallback && fallback.status === "ok")) continue;
    const keptTier = String(current?.tierLabel || "").trim();
    const nextTier = String(fallback.tierLabel || "").trim();
    byProvider.set(
      provider,
      keptTier !== "" && nextTier === "" ? { ...fallback, tierLabel: keptTier } : fallback,
    );
  }

  return [...byProvider.values()].sort((a, b) => a.provider.localeCompare(b.provider));
}
