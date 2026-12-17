import { costUsdForTokens, modelRates, PRICING } from "./pricing.js";
import { iconIdForProvider } from "./provider-icons.js";
import { readCalls } from "./store.js";
import { callTokens, USAGE_RANGES } from "./usage.js";

export const SESSION_STATUSES = ["running", "stuck", "finished", "failed"];

export const DEFAULT_IDLE_THRESHOLD_MS = 5 * 60_000;
export const DEFAULT_FINISH_AFTER_MS = 30 * 60_000;
/** Gap after the previous unattributed call's completion before a new synthetic session starts. */
export const DEFAULT_UNATTRIBUTED_GAP_MS = 15 * 60_000;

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
  if ((unpricedTokenCount > 0 || hasUnknown) && pricedUsd <= 0) {
    return { kind: "unpriced", tokens: unpricedTokenCount };
  }
  return { kind: "priced", usd: pricedUsd };
}

/**
 * Collector `at` is the call's completion time. `durationMs` is how long it ran,
 * so wall-clock start is atMs - durationMs when duration is known.
 */
export function callActivityMs(call) {
  return call.atMs;
}

export function callStartMs(call) {
  if (typeof call.durationMs === "number" && Number.isFinite(call.durationMs) && call.durationMs >= 0) {
    return call.atMs - call.durationMs;
  }
  return call.atMs;
}

function hasVendorSessionId(call) {
  return typeof call.sessionId === "string" && call.sessionId !== "";
}

/**
 * Grouping key when the vendor provided a session/conversation id.
 */
export function attributedSessionKey(call) {
  return {
    id: `${call.provider}:${call.sessionId}`,
    sessionId: call.sessionId,
    synthetic: false,
  };
}

function syntheticClusterId(provider, startMs) {
  // `anon:` prefix keeps these out of the `${provider}:${sessionId}` namespace.
  return `anon:${provider}:${startMs}`;
}

/**
 * Cluster calls that lack a vendor session id by provider + time proximity.
 * Consecutive calls (sorted by completion time) stay in one synthetic session
 * while the gap from the previous completion to the next completion is <= gapMs.
 */
export function clusterUnattributedCalls(calls, gapMs = DEFAULT_UNATTRIBUTED_GAP_MS) {
  const byProvider = new Map();
  for (const call of calls) {
    let list = byProvider.get(call.provider);
    if (!list) {
      list = [];
      byProvider.set(call.provider, list);
    }
    list.push(call);
  }

  const clusters = [];
  for (const [provider, list] of byProvider) {
    list.sort((a, b) => a.atMs - b.atMs || a.model.localeCompare(b.model));
    let current = null;
    for (const call of list) {
      const activity = callActivityMs(call);
      const start = callStartMs(call);
      if (!current || activity - current.lastActivityMs > gapMs) {
        current = {
          id: syntheticClusterId(provider, start),
          sessionId: null,
          synthetic: true,
          provider,
          calls: [call],
          startMs: start,
          lastActivityMs: activity,
        };
        clusters.push(current);
      } else {
        current.calls.push(call);
        if (start < current.startMs) current.startMs = start;
        if (activity > current.lastActivityMs) current.lastActivityMs = activity;
      }
    }
  }
  return clusters;
}

/**
 * Status derivation (failed wins; then recency vs idle/finish windows).
 * Vendors do not emit session-end into calls.jsonl, so stuck vs finished is time-based.
 */
export function deriveSessionStatus(session, nowMs, {
  idleThresholdMs = DEFAULT_IDLE_THRESHOLD_MS,
  finishAfterMs = DEFAULT_FINISH_AFTER_MS,
} = {}) {
  const idle = Math.max(idleThresholdMs, 0);
  const finishAfter = Math.max(finishAfterMs, idle);
  if (session.errorCount > 0) return "failed";
  const idleMs = nowMs - session.lastActivityMs;
  if (idleMs <= idle) return "running";
  if (idleMs <= finishAfter) return "stuck";
  return "finished";
}

function toSessionCall(call, tokens) {
  return {
    atMs: call.atMs,
    startMs: callStartMs(call),
    durationMs: call.durationMs,
    model: call.model,
    ok: call.ok,
    tokens: {
      uncachedInput: tokens.uncachedInput,
      cachedInput: tokens.cachedInput,
      cacheCreation: tokens.cacheCreation,
      output: tokens.output,
      processed: tokens.processed,
      unknown: tokens.unknown,
    },
  };
}

function newGroup(key, call) {
  return {
    id: key.id,
    sessionId: key.sessionId,
    synthetic: key.synthetic,
    provider: call.provider,
    iconId: iconIdForProvider(call.provider),
    model: call.model,
    startMs: callStartMs(call),
    lastActivityMs: callActivityMs(call),
    callCount: 0,
    errorCount: 0,
    tokens: emptyTokens(),
    pricedUsd: 0,
    unpricedTokens: 0,
    unknownCalls: 0,
    calls: [],
  };
}

function absorbCall(group, call, { includeCalls, pricing }) {
  const tokens = callTokens(call);
  group.callCount += 1;
  if (!call.ok) group.errorCount += 1;
  const start = callStartMs(call);
  const activity = callActivityMs(call);
  if (start < group.startMs) group.startMs = start;
  if (activity > group.lastActivityMs) {
    group.lastActivityMs = activity;
    group.model = call.model;
  }
  addTokens(group.tokens, tokens);
  const rates = modelRates(call.model, pricing);
  const callCostUsd = tokens.unknown || rates === null ? null : costUsdForTokens(tokens, rates);
  if (tokens.unknown) group.unknownCalls += 1;
  else if (callCostUsd === null) group.unpricedTokens += tokens.processed;
  else group.pricedUsd += callCostUsd;
  if (includeCalls) group.calls.push(toSessionCall(call, tokens));
}

function callsForWindow(calls, { startMs, nowMs, provider }) {
  const inWindow = (call) =>
    call.atMs > startMs && call.atMs <= nowMs && (provider === "all" || call.provider === provider);

  const activeKeys = new Set();
  for (const call of calls) {
    if (inWindow(call) && hasVendorSessionId(call)) activeKeys.add(attributedSessionKey(call).id);
  }

  const attributed = [];
  const unattributed = [];
  for (const call of calls) {
    if (provider !== "all" && call.provider !== provider) continue;
    if (hasVendorSessionId(call)) {
      // Keep the whole attributed session when any of its calls fall in-range.
      if (activeKeys.has(attributedSessionKey(call).id)) attributed.push(call);
    } else if (inWindow(call)) {
      unattributed.push(call);
    }
  }
  return { attributed, unattributed };
}

export function aggregateSessions(
  calls,
  {
    range = "24h",
    provider = "all",
    status = "all",
    nowMs,
    idleThresholdMs = DEFAULT_IDLE_THRESHOLD_MS,
    finishAfterMs = DEFAULT_FINISH_AFTER_MS,
    unattributedGapMs = DEFAULT_UNATTRIBUTED_GAP_MS,
    includeCalls = false,
    pricing = PRICING,
  } = {},
) {
  if (!Object.hasOwn(USAGE_RANGES, range)) throw new Error(`range takes ${Object.keys(USAGE_RANGES).join(", ")}.`);
  if (status !== "all" && !SESSION_STATUSES.includes(status)) {
    throw new Error(`status takes all, ${SESSION_STATUSES.join(", ")}.`);
  }
  const windowMs = USAGE_RANGES[range].ms;
  const windowStartMs = nowMs - windowMs;
  const { attributed, unattributed } = callsForWindow(calls, {
    startMs: windowStartMs,
    nowMs,
    provider,
  });

  const groups = new Map();
  const absorbOpts = { includeCalls, pricing };

  for (const call of attributed) {
    const key = attributedSessionKey(call);
    let group = groups.get(key.id);
    if (!group) {
      group = newGroup(key, call);
      groups.set(key.id, group);
    }
    absorbCall(group, call, absorbOpts);
  }

  for (const cluster of clusterUnattributedCalls(unattributed, unattributedGapMs)) {
    const key = { id: cluster.id, sessionId: null, synthetic: true };
    const group = newGroup(key, cluster.calls[0]);
    group.startMs = cluster.startMs;
    group.lastActivityMs = cluster.lastActivityMs;
    groups.set(key.id, group);
    for (const call of cluster.calls) absorbCall(group, call, absorbOpts);
  }

  const effectiveIdle = Math.max(idleThresholdMs, 0);
  const effectiveFinishAfter = Math.max(finishAfterMs, effectiveIdle);
  const thresholds = { idleThresholdMs: effectiveIdle, finishAfterMs: effectiveFinishAfter };
  let sessions = [...groups.values()].map((group) => {
    if (includeCalls) group.calls.sort((a, b) => a.atMs - b.atMs || Number(a.ok) - Number(b.ok));
    const row = {
      id: group.id,
      sessionId: group.sessionId,
      synthetic: group.synthetic,
      provider: group.provider,
      iconId: group.iconId,
      model: group.model,
      startMs: group.startMs,
      lastActivityMs: group.lastActivityMs,
      durationMs: Math.max(0, group.lastActivityMs - group.startMs),
      callCount: group.callCount,
      errorCount: group.errorCount,
      tokens: group.tokens,
      cost: costLine(group.pricedUsd, group.unpricedTokens, group.unknownCalls > 0),
      unpricedTokens: group.unpricedTokens,
      unknownCalls: group.unknownCalls,
      status: deriveSessionStatus(group, nowMs, thresholds),
    };
    if (includeCalls) row.calls = group.calls;
    return row;
  });

  if (status !== "all") sessions = sessions.filter((row) => row.status === status);
  sessions.sort((a, b) => b.lastActivityMs - a.lastActivityMs || a.id.localeCompare(b.id));

  return {
    range,
    providerFilter: provider,
    statusFilter: status,
    idleThresholdMs: effectiveIdle,
    finishAfterMs: effectiveFinishAfter,
    unattributedGapMs,
    pricing: { sourceUrl: pricing.sourceUrl, asOf: pricing.asOf },
    sessionCount: sessions.length,
    sessions,
  };
}

export async function querySessions({
  storePath,
  range = "24h",
  provider = "all",
  status = "all",
  nowMs = Date.now(),
  idleThresholdMs = DEFAULT_IDLE_THRESHOLD_MS,
  finishAfterMs = DEFAULT_FINISH_AFTER_MS,
  unattributedGapMs = DEFAULT_UNATTRIBUTED_GAP_MS,
  includeCalls = false,
  pricing = PRICING,
} = {}) {
  const calls = await readCalls(storePath);
  return aggregateSessions(calls, {
    range,
    provider,
    status,
    nowMs,
    idleThresholdMs,
    finishAfterMs,
    unattributedGapMs,
    includeCalls,
    pricing,
  });
}
