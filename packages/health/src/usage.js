import { join } from "node:path";
import {
  billingConfigPathFrom,
  loadBillingOverrides,
  presentTotalCost,
  presentVendorCost,
  resolveBillingMode,
} from "./billing.js";
import { cacheSavingsUsd, costUsdForTokens, ratesForCall, PRICING } from "./pricing.js";
import { iconIdForProvider } from "./provider-icons.js";
import { readVendorLimits } from "./limits.js";
import { mergeVendorLimits } from "./limits-fallback.js";
import { readCalls, userCalls } from "./store.js";

export const USAGE_RANGES = {
  "24h": { ms: 24 * 3600_000, bucket: "hour" },
  "7d": { ms: 7 * 24 * 3600_000, bucket: "day" },
  "30d": { ms: 30 * 24 * 3600_000, bucket: "day" },
  "90d": { ms: 90 * 24 * 3600_000, bucket: "day" },
};

function tokenOrZero(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function callTokens(call) {
  const reported =
    call.inputTokens != null ||
    call.outputTokens != null ||
    call.cacheReadTokens != null ||
    call.cacheCreationTokens != null;
  if (!reported) {
    return {
      uncachedInput: 0,
      cachedInput: 0,
      cacheCreation: 0,
      output: 0,
      processed: 0,
      unknown: true,
    };
  }
  const cachedInput = tokenOrZero(call.cacheReadTokens);
  const cacheCreation = tokenOrZero(call.cacheCreationTokens);
  const output = tokenOrZero(call.outputTokens);
  let uncachedInput = tokenOrZero(call.inputTokens);
  if (call.provider === "xai") uncachedInput = Math.max(0, uncachedInput - cachedInput);
  if (call.provider === "openai") {
    uncachedInput = Math.max(0, uncachedInput - cachedInput - cacheCreation);
  }
  return {
    uncachedInput,
    cachedInput,
    cacheCreation,
    output,
    processed: uncachedInput + cachedInput + cacheCreation + output,
    unknown: false,
  };
}

function emptyTokens() {
  return { uncachedInput: 0, cachedInput: 0, cacheCreation: 0, output: 0, processed: 0 };
}

function addTokens(into, part) {
  into.uncachedInput += part.uncachedInput;
  into.cachedInput += part.cachedInput;
  into.cacheCreation += part.cacheCreation;
  into.output += part.output;
  into.processed += part.processed;
}

function costLine(pricedUsd, unpricedTokenCount, hasUnknown = false) {
  if (unpricedTokenCount > 0 || hasUnknown) {
    if (pricedUsd <= 0) return { kind: "unpriced", tokens: unpricedTokenCount };
    return { kind: "partial", usd: pricedUsd, unpricedTokens: unpricedTokenCount };
  }
  return { kind: "priced", usd: pricedUsd };
}

function bucketStartMs(atMs, kind) {
  const date = new Date(atMs);
  if (kind === "hour") {
    date.setUTCMinutes(0, 0, 0);
    return date.getTime();
  }
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

function countSessions(calls) {
  const seen = new Set();
  let nulls = 0;
  for (const call of calls) {
    if (typeof call.sessionId === "string" && call.sessionId !== "") seen.add(`${call.provider}:${call.sessionId}`);
    else nulls += 1;
  }
  return seen.size + nulls;
}

function shareOf(part, total) {
  return total > 0 ? part / total : 0;
}

function hasSessionId(call) {
  return typeof call.sessionId === "string" && call.sessionId !== "";
}

function callStartMs(call) {
  const duration = call.durationMs;
  return typeof duration === "number" && Number.isFinite(duration) && duration >= 0 ? call.atMs - duration : call.atMs;
}

function addBucketSession(sessions, call, tokens, callCostUsd) {
  const id = `${call.provider}:${call.sessionId}`;
  let session = sessions.get(id);
  if (!session) {
    session = {
      id,
      provider: call.provider,
      model: call.model,
      calls: 0,
      tokens: 0,
      costUsd: 0,
      hasPriced: false,
      startMs: Infinity,
      lastMs: -Infinity,
    };
    sessions.set(id, session);
  }
  session.calls += 1;
  session.tokens += tokens.processed;
  if (callCostUsd !== null) {
    session.costUsd += callCostUsd;
    session.hasPriced = true;
  }
  session.startMs = Math.min(session.startMs, callStartMs(call));
  if (call.atMs >= session.lastMs) {
    session.lastMs = call.atMs;
    session.model = call.model;
  }
}

export function sortSessionsByUsage(sessions, metric = "cost") {
  const primary = metric === "tokens" ? "tokens" : "costUsd";
  const secondary = primary === "tokens" ? "costUsd" : "tokens";
  const value = (session, key) => session[key] ?? -1;
  return [...sessions].sort(
    (a, b) =>
      value(b, primary) - value(a, primary) ||
      value(b, secondary) - value(a, secondary) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

function emptyGroup(provider) {
  return {
    provider,
    iconId: iconIdForProvider(provider),
    calls: [],
    tokens: emptyTokens(),
    pricedUsd: 0,
    unpricedTokens: 0,
    unknownCalls: 0,
  };
}

export function aggregateUsage(
  calls,
  { range = "24h", provider = "all", nowMs, pricing = PRICING, billingOverrides = {}, tierByProvider = {} } = {},
) {
  if (!Object.hasOwn(USAGE_RANGES, range)) throw new Error(`range takes ${Object.keys(USAGE_RANGES).join(", ")}.`);
  const { ms: windowMs, bucket } = USAGE_RANGES[range];
  const startMs = nowMs - windowMs;
  const filtered = calls.filter(
    (call) => call.atMs > startMs && call.atMs <= nowMs && (provider === "all" || call.provider === provider),
  );

  const totals = emptyTokens();
  let pricedUsd = 0;
  let unpricedTokens = 0;
  let unknownCalls = 0;
  let savingsSum = 0;
  let savingsAny = false;
  const byVendor = new Map();
  const byModel = new Map();
  const seriesMap = new Map();
  const byType = {
    input: { tokens: 0, costUsd: 0 },
    cacheRead: { tokens: 0, costUsd: 0 },
    cacheWrite: { tokens: 0, costUsd: 0 },
    output: { tokens: 0, costUsd: 0 },
  };

  for (const call of filtered) {
    const tokens = callTokens(call);
    addTokens(totals, tokens);
    const rates = ratesForCall(call, pricing);
    const callCostUsd = tokens.unknown || rates === null ? null : costUsdForTokens(tokens, rates);
    if (tokens.unknown) unknownCalls += 1;
    else if (callCostUsd === null) unpricedTokens += tokens.processed;
    else {
      pricedUsd += callCostUsd;
      byType.input.tokens += tokens.uncachedInput;
      byType.cacheRead.tokens += tokens.cachedInput;
      byType.cacheWrite.tokens += tokens.cacheCreation;
      byType.output.tokens += tokens.output;
      byType.input.costUsd += tokens.uncachedInput > 0 ? (tokens.uncachedInput / 1_000_000) * rates.inputPerMTok : 0;
      byType.cacheRead.costUsd += tokens.cachedInput > 0 ? (tokens.cachedInput / 1_000_000) * rates.cacheReadPerMTok : 0;
      byType.cacheWrite.costUsd +=
        tokens.cacheCreation > 0 ? (tokens.cacheCreation / 1_000_000) * rates.cacheWritePerMTok : 0;
      byType.output.costUsd += tokens.output > 0 ? (tokens.output / 1_000_000) * rates.outputPerMTok : 0;
      const savings = cacheSavingsUsd(tokens.cachedInput, rates);
      if (savings !== null) {
        savingsSum += savings;
        savingsAny = true;
      }
    }

    let vendor = byVendor.get(call.provider);
    if (!vendor) {
      vendor = emptyGroup(call.provider);
      byVendor.set(call.provider, vendor);
    }
    vendor.calls.push(call);
    addTokens(vendor.tokens, tokens);
    if (tokens.unknown) vendor.unknownCalls += 1;
    else if (callCostUsd === null) vendor.unpricedTokens += tokens.processed;
    else vendor.pricedUsd += callCostUsd;

    const modelKey = `${call.provider}\0${call.model}`;
    let model = byModel.get(modelKey);
    if (!model) {
      model = {
        model: call.model,
        provider: call.provider,
        calls: [],
        tokens: emptyTokens(),
        pricedUsd: 0,
        unpricedTokens: 0,
        unknownCalls: 0,
      };
      byModel.set(modelKey, model);
    }
    model.calls.push(call);
    addTokens(model.tokens, tokens);
    if (tokens.unknown) model.unknownCalls += 1;
    else if (callCostUsd === null) model.unpricedTokens += tokens.processed;
    else model.pricedUsd += callCostUsd;

    const bucketStart = bucketStartMs(call.atMs, bucket);
    let point = seriesMap.get(bucketStart);
    if (!point) {
      point = { startMs: bucketStart, byProvider: {}, sessions: new Map() };
      seriesMap.set(bucketStart, point);
    }
    const slot = point.byProvider[call.provider] ?? { tokens: 0, costUsd: 0, hasPriced: false };
    slot.tokens += tokens.processed;
    if (callCostUsd !== null) {
      slot.costUsd += callCostUsd;
      slot.hasPriced = true;
    }
    point.byProvider[call.provider] = slot;
    if (hasSessionId(call)) addBucketSession(point.sessions, call, tokens, callCostUsd);
  }

  const totalCost = costLine(pricedUsd, unpricedTokens, unknownCalls > 0);
  const shareBasis = totals.processed;
  const vendors = [...byVendor.values()]
    .map((vendor) => {
      const cost = costLine(vendor.pricedUsd, vendor.unpricedTokens, vendor.unknownCalls > 0);
      const tierLabel = String(tierByProvider[vendor.provider] || "");
      const { mode: billingMode, source: billingModeSource } = resolveBillingMode(vendor.provider, {
        tierLabel,
        overrides: billingOverrides,
      });
      return {
        provider: vendor.provider,
        iconId: vendor.iconId,
        sessions: countSessions(vendor.calls),
        tokens: vendor.tokens,
        cost,
        billingMode,
        billingModeSource,
        tierLabel,
        costPresentation: presentVendorCost({ billingMode, cost, tierLabel }),
        unpricedTokens: vendor.unpricedTokens,
        unknownCalls: vendor.unknownCalls,
        share: shareOf(vendor.tokens.processed, shareBasis),
        costShare: pricedUsd > 0 ? shareOf(vendor.pricedUsd, pricedUsd) : null,
      };
    })
    .sort((a, b) => b.share - a.share || a.provider.localeCompare(b.provider));

  const series = [...seriesMap.values()]
    .sort((a, b) => a.startMs - b.startMs)
    .map((point) => ({
      startMs: point.startMs,
      byProvider: Object.fromEntries(
        Object.entries(point.byProvider).map(([id, slot]) => [
          id,
          { tokens: slot.tokens, costUsd: slot.hasPriced ? slot.costUsd : null },
        ]),
      ),
      sessions: sortSessionsByUsage(
        [...point.sessions.values()].map((session) => ({
          id: session.id,
          provider: session.provider,
          model: session.model,
          costUsd: session.hasPriced ? session.costUsd : null,
          tokens: session.tokens,
          calls: session.calls,
          startMs: session.startMs,
          lastMs: session.lastMs,
        })),
        "cost",
      ),
    }));

  const byTypeCostsComplete = unpricedTokens === 0 && unknownCalls === 0;
  const byTypeOut = {
    input: {
      tokens: totals.uncachedInput,
      costUsd: byTypeCostsComplete && pricedUsd > 0 ? byType.input.costUsd : null,
    },
    cacheRead: {
      tokens: totals.cachedInput,
      costUsd: byTypeCostsComplete && pricedUsd > 0 ? byType.cacheRead.costUsd : null,
    },
    cacheWrite: {
      tokens: totals.cacheCreation,
      costUsd: byTypeCostsComplete && pricedUsd > 0 ? byType.cacheWrite.costUsd : null,
    },
    output: {
      tokens: totals.output,
      costUsd: byTypeCostsComplete && pricedUsd > 0 ? byType.output.costUsd : null,
    },
  };

  const breakdown = [...byModel.values()]
    .map((row) => ({
      mode: "model",
      model: row.model,
      provider: row.provider,
      tokens: row.tokens,
      cost: costLine(row.pricedUsd, row.unpricedTokens, row.unknownCalls > 0),
      unpricedTokens: row.unpricedTokens,
      unknownCalls: row.unknownCalls,
      sessions: countSessions(row.calls),
    }))
    .sort((a, b) => b.tokens.processed - a.tokens.processed || a.model.localeCompare(b.model));

  const costPresentation = presentTotalCost({ vendors, totalCost });
  return {
    range,
    providerFilter: provider,
    pricing: {
      sourceUrl: pricing.sourceUrl,
      asOf: pricing.asOf,
      sources: pricing.sources ?? [pricing.sourceUrl],
    },
    sessionCount: countSessions(filtered),
    totals,
    totalCost,
    costPresentation,
    unpricedTokens,
    unknownCalls,
    cacheSavingsUsd: savingsAny ? savingsSum : null,
    vendors,
    series,
    byType: byTypeOut,
    breakdown,
  };
}

export function limitsDirFrom(env, home) {
  const state = env.XDG_STATE_HOME || join(home, ".local/state");
  return join(state, "omarchy/agents/usage");
}

export async function reportedLimits(env, home, nowMs) {
  try {
    return await readVendorLimits(limitsDirFrom(env, home), nowMs);
  } catch {
    return [];
  }
}

export async function queryUsage({
  storePath,
  limitsDir,
  range = "24h",
  provider = "all",
  nowMs = Date.now(),
  pricing = PRICING,
  billingConfigPath,
  billingOverrides,
  home,
  fetchImpl,
  secretLookup,
  enableLimitsFallback = true,
} = {}) {
  const overrides = billingOverrides ?? (await loadBillingOverrides(billingConfigPath));
  let limits = await readVendorLimits(limitsDir, nowMs);
  if (enableLimitsFallback) {
    limits = await mergeVendorLimits(limits, { home, nowMs, fetchImpl, secretLookup });
  }
  if (provider !== "all") limits = limits.filter((row) => row.provider === provider);

  const tierByProvider = Object.fromEntries(limits.map((row) => [row.provider, row.tierLabel || ""]));
  for (const row of limits) {
    const resolved = resolveBillingMode(row.provider, {
      tierLabel: row.tierLabel,
      overrides,
    });
    row.billingMode = resolved.mode;
    row.billingModeSource = resolved.source;
  }

  const calls = userCalls(await readCalls(storePath));
  const snapshot = aggregateUsage(calls, {
    range,
    provider,
    nowMs,
    pricing,
    billingOverrides: overrides,
    tierByProvider,
  });
  return { ...snapshot, limits };
}

export { billingConfigPathFrom };
