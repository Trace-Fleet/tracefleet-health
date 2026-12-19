import { report } from "./engine.js";
import { orderCalls } from "./order.js";
import { PROVIDERS } from "./providers.js";
import { aggregateSessions } from "./sessions.js";
import { userCalls } from "./store.js";
import { panel, WINDOWS } from "./view.js";

export const ACTIVITY_LIMIT = 12;
export const SESSION_LIMIT = 8;
const SESSION_RANGE = "24h";
const ACTIVE_STATUSES = new Set(["running", "stuck"]);
const SESSION_COUNTS = ["running", "stuck", "finished", "failed"];

function nameOf(provider) {
  return PROVIDERS.find((p) => p.id === provider)?.name ?? provider;
}

function placeOf(provider) {
  const index = PROVIDERS.findIndex((p) => p.id === provider.id);
  return index < 0 ? PROVIDERS.length : index;
}

function inFixedOrder(providers) {
  return providers.toSorted((a, b) => placeOf(a) - placeOf(b) || a.id.localeCompare(b.id));
}

function sessionsAt(calls, nowMs) {
  const { sessions } = aggregateSessions(userCalls(calls), { range: SESSION_RANGE, nowMs });
  const counts = Object.fromEntries(SESSION_COUNTS.map((status) => [status, 0]));
  const perProvider = new Map();
  for (const session of sessions) {
    counts[session.status] += 1;
    if (!ACTIVE_STATUSES.has(session.status)) continue;
    perProvider.set(session.provider, (perProvider.get(session.provider) ?? 0) + 1);
  }
  const active = sessions
    .filter((session) => ACTIVE_STATUSES.has(session.status))
    .slice(0, SESSION_LIMIT)
    .map((session) => ({
      id: session.id,
      provider: session.provider,
      providerName: nameOf(session.provider),
      model: session.model,
      status: session.status,
      startMs: session.startMs,
      lastActivityMs: session.lastActivityMs,
      callCount: session.callCount,
      errorCount: session.errorCount,
    }));
  return { counts, perProvider, activeCount: [...perProvider.values()].reduce((sum, n) => sum + n, 0), active };
}

function activityAt(ordered, nowMs) {
  return ordered
    .filter((call) => call.atMs <= nowMs)
    .slice(-ACTIVITY_LIMIT)
    .reverse()
    .map((call) => ({
      atMs: call.atMs,
      provider: call.provider,
      providerName: nameOf(call.provider),
      model: call.model,
      ok: call.ok,
      durationMs: call.durationMs,
      ttftMs: call.ttftMs,
      canary: call.canary,
    }));
}

function totalsOf(healthReport) {
  let calls = 0;
  let errors = 0;
  for (const provider of healthReport.providers) {
    for (const model of provider.models) {
      calls += model.current.calls;
      errors += model.current.errors;
    }
  }
  return { calls, errors };
}

export function fleetMap(calls, { nowMs, window = "15m", demo = false } = {}) {
  if (!Object.hasOwn(WINDOWS, window)) throw new Error(`window takes ${Object.keys(WINDOWS).join(", ")}.`);
  if (!Number.isFinite(nowMs)) throw new Error("fleetMap needs a finite nowMs.");
  const ordered = orderCalls(calls);
  const healthReport = report(ordered, nowMs, WINDOWS[window].ms);
  const view = panel(healthReport, { window, demo });
  const sessions = sessionsAt(ordered, nowMs);
  return {
    at: view.at,
    window,
    demo,
    title: view.title,
    summary: view.summary,
    state: view.state,
    severity: view.severity,
    dot: view.dot,
    totals: totalsOf(healthReport),
    providers: inFixedOrder(view.providers).map(({ headroom, useNext, recommend, ...provider }) => ({
      ...provider,
      activeSessions: sessions.perProvider.get(provider.id) ?? 0,
    })),
    sessions: { counts: sessions.counts, activeCount: sessions.activeCount, active: sessions.active },
    activity: activityAt(ordered, nowMs),
  };
}
