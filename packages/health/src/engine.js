const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const POLICY = {
  baselineMs: 7 * DAY,
  minCurrentCalls: 3,
  minBaselineSuccesses: 20,
  sparkBuckets: 12,
  rules: [
    { metric: "errorRate", compare: "absolute", amber: 0.1, red: 0.25 },
    { metric: "p95Ms", compare: "baseline", amber: 1.5, red: 2 },
    { metric: "ttftP50Ms", compare: "baseline", amber: 1.5, red: 2 },
  ],
};

const LEVELS = ["green", "amber", "red"];
const STATE_OF_LEVEL = { amber: "slower", red: "failing" };

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function sortedNumbers(values) {
  return values.filter((v) => v !== null).sort((a, b) => a - b);
}

function mean(values) {
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
}

function stats(calls) {
  const ok = calls.filter((call) => call.ok);
  const durations = sortedNumbers(ok.map((call) => call.durationMs));
  const ttfts = sortedNumbers(ok.map((call) => call.ttftMs));
  const errors = calls.length - ok.length;
  return {
    calls: calls.length,
    successes: ok.length,
    errors,
    errorRate: calls.length === 0 ? null : errors / calls.length,
    p10Ms: percentile(durations, 0.1),
    p50Ms: percentile(durations, 0.5),
    p90Ms: percentile(durations, 0.9),
    p95Ms: percentile(durations, 0.95),
    ttftP50Ms: percentile(ttfts, 0.5),
    costPerCallUsd: mean(calls.map((call) => call.costUsd).filter((cost) => cost !== null)),
  };
}

function grade(value, rule) {
  return value >= rule.red ? "red" : value >= rule.amber ? "amber" : "green";
}

function judge(rule, current, baseline, learning) {
  const value = current[rule.metric];
  if (value === null) return null;
  if (rule.compare === "absolute") return { metric: rule.metric, level: grade(value, rule), value, limit: null };
  const base = baseline[rule.metric];
  if (learning || base === null || base <= 0) return null;
  return { metric: rule.metric, level: grade(value / base, rule), value, limit: base };
}

function latestAt(calls) {
  let latest = null;
  for (const call of calls) {
    if (latest === null || call.atMs > latest) latest = call.atMs;
  }
  return latest;
}

function spark(calls, startMs, windowMs, buckets) {
  const width = windowMs / buckets;
  return Array.from({ length: buckets }, (_, i) => {
    const inBucket = calls.filter((c) => c.ok && c.atMs > startMs + i * width && c.atMs <= startMs + (i + 1) * width);
    return percentile(sortedNumbers(inBucket.map((c) => c.durationMs)), 0.5);
  });
}

function modelHealth(model, calls, nowMs, windowMs, policy) {
  const windowStart = nowMs - windowMs;
  const inWindow = calls.filter((c) => c.atMs > windowStart && c.atMs <= nowMs);
  const current = stats(inWindow);
  const baseline = stats(calls.filter((c) => c.atMs > windowStart - policy.baselineMs && c.atMs <= windowStart));
  const learning = baseline.successes < policy.minBaselineSuccesses;
  const health = {
    model,
    learning,
    verdicts: [],
    current,
    baseline,
    spark: spark(inWindow, windowStart, windowMs, policy.sparkBuckets),
    lastSeenMs: latestAt(calls.filter((call) => !call.canary)),
  };
  if (current.calls === 0) return { ...health, state: "idle" };
  const unjudged = learning ? "learning" : "normal";
  const enoughCalls = current.calls >= policy.minCurrentCalls;
  const verdicts = policy.rules
    .filter((rule) => enoughCalls || rule.compare === "absolute")
    .map((rule) => judge(rule, current, baseline, learning))
    .filter((v) => v !== null && v.level !== "green")
    .sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level));
  return { ...health, verdicts, state: verdicts.length === 0 ? unjudged : STATE_OF_LEVEL[verdicts[0].level] };
}

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item[key])) groups.set(item[key], []);
    groups.get(item[key]).push(item);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function report(calls, nowMs, windowMs, policy = POLICY) {
  const weekStart = nowMs - policy.baselineMs;
  const providers = groupBy(calls, "provider").map(([provider, providerCalls]) => ({
    provider,
    weekCalls: providerCalls.filter((call) => call.atMs > weekStart && call.atMs <= nowMs).length,
    models: groupBy(providerCalls, "model").map(([model, modelCalls]) => modelHealth(model, modelCalls, nowMs, windowMs, policy)),
  }));
  return { at: new Date(nowMs).toISOString(), windowMs, baselineMs: policy.baselineMs, providers };
}
