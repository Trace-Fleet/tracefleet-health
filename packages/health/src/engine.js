const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const POLICY = {
  currentMs: 15 * MINUTE,
  baselineMs: 7 * DAY,
  minCurrentCalls: 3,
  minBaselineCalls: 20,
  rules: [
    { metric: "errorRate", label: "error rate", compare: "absolute", amber: 0.1, red: 0.25 },
    { metric: "p95Ms", label: "p95 latency", compare: "baseline", amber: 1.5, red: 2 },
    { metric: "ttftP50Ms", label: "time to first token", compare: "baseline", amber: 1.5, red: 2 },
  ],
};

export const STATUSES = ["idle", "green", "learning", "amber", "red"];

function worst(statuses) {
  return statuses.reduce((a, b) => (STATUSES.indexOf(b) > STATUSES.indexOf(a) ? b : a), "idle");
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function sortedNumbers(values) {
  return values.filter((v) => v !== null).sort((a, b) => a - b);
}

function stats(calls) {
  const ok = calls.filter((call) => call.ok);
  const durations = sortedNumbers(ok.map((call) => call.durationMs));
  const ttfts = sortedNumbers(ok.map((call) => call.ttftMs));
  const costs = calls.map((call) => call.costUsd).filter((cost) => cost !== null);
  const errors = calls.length - ok.length;
  return {
    calls: calls.length,
    errors,
    errorRate: calls.length === 0 ? null : errors / calls.length,
    p50Ms: percentile(durations, 0.5),
    p95Ms: percentile(durations, 0.95),
    ttftP50Ms: percentile(ttfts, 0.5),
    costUsd: costs.length === 0 ? null : costs.reduce((a, b) => a + b, 0),
  };
}

function judge(rule, current, baseline, policy) {
  const value = current[rule.metric];
  if (value === null) return null;
  if (rule.compare === "absolute") {
    const status = value >= rule.red ? "red" : value >= rule.amber ? "amber" : "green";
    return { status, rule, value, limit: null };
  }
  const base = baseline[rule.metric];
  if (baseline.calls < policy.minBaselineCalls || base === null || base <= 0) return null;
  const ratio = value / base;
  const status = ratio >= rule.red ? "red" : ratio >= rule.amber ? "amber" : "green";
  return { status, rule, value, limit: base, ratio };
}

function reasonText(verdict) {
  const { rule, value } = verdict;
  if (rule.compare === "absolute") return `${rule.label} ${Math.round(value * 100)}%`;
  return `${rule.label} ${verdict.ratio.toFixed(1)}x baseline (${Math.round(value)}ms vs ${Math.round(verdict.limit)}ms)`;
}

function modelHealth(model, calls, nowMs, policy) {
  const currentStart = nowMs - policy.currentMs;
  const baselineStart = currentStart - policy.baselineMs;
  const current = stats(calls.filter((c) => c.atMs > currentStart && c.atMs <= nowMs));
  const baseline = stats(calls.filter((c) => c.atMs > baselineStart && c.atMs <= currentStart));
  const learning = baseline.calls < policy.minBaselineCalls;
  const unjudged = learning ? "learning" : "green";
  if (current.calls === 0) {
    const status = learning && baseline.calls > 0 ? "learning" : "idle";
    return { model, status, learning, reasons: [], current, baseline };
  }
  if (current.calls < policy.minCurrentCalls) {
    return { model, status: unjudged, learning, reasons: ["too few calls to judge"], current, baseline };
  }
  const verdicts = policy.rules.map((rule) => judge(rule, current, baseline, policy)).filter(Boolean);
  const status = worst([unjudged, ...verdicts.map((v) => v.status)]);
  const reasons = verdicts.filter((v) => v.status !== "green").map(reasonText);
  return { model, status, learning, reasons, current, baseline };
}

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item[key])) groups.set(item[key], []);
    groups.get(item[key]).push(item);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function report(calls, nowMs, policy = POLICY) {
  const providers = groupBy(calls, "provider").map(([provider, providerCalls]) => {
    const models = groupBy(providerCalls, "model").map(([model, modelCalls]) =>
      modelHealth(model, modelCalls, nowMs, policy),
    );
    return { provider, status: worst(models.map((m) => m.status)), models };
  });
  return { at: new Date(nowMs).toISOString(), currentMs: policy.currentMs, baselineMs: policy.baselineMs, providers };
}
