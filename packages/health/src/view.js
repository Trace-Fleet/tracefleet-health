import { POLICY } from "./engine.js";
import { PROVIDERS } from "./providers.js";
import { byHeadroom, canUseNext, headroom, recommend, tightestQuota } from "./routing.js";

const MINUTE = 60_000;

export const STATES = {
  failing: { rank: 5, alert: true, severity: "urgent", pill: "Failing", phrase: "failing", dot: { color: "urgent", hollow: false } },
  slower: { rank: 4, alert: true, severity: "warning", pill: "Slower than usual", phrase: "slower than usual", dot: { color: "warning", hollow: false } },
  learning: { rank: 3, alert: false, severity: null, pill: "Still learning", phrase: "still learning", dot: { color: "foreground", hollow: true } },
  normal: { rank: 2, alert: false, severity: null, pill: "Normal", phrase: "normal", dot: { color: "good", hollow: false } },
  idle: { rank: 1, alert: false, severity: null, pill: "Idle", phrase: "idle", dot: { color: "muted", hollow: false } },
  notReporting: { rank: 0, alert: false, severity: null, pill: "Not reporting", phrase: "not reporting", dot: { color: "muted", hollow: false } },
};

const LEAD_ORDER = ["failing", "slower", "normal", "learning", "idle"];

const LEVEL_SEVERITY = { red: "urgent", amber: "warning" };
const FEED_SEVERITY = { minor: "warning", maintenance: "warning", major: "urgent", critical: "urgent" };

export const WINDOWS = {
  "15m": { ms: 15 * MINUTE, words: "the last 15 minutes" },
  "1h": { ms: 60 * MINUTE, words: "the last hour" },
  "1d": { ms: 24 * 60 * MINUTE, words: "the last day" },
};

const FEED_WORDS = { minor: "degraded", major: "partial outage", critical: "major outage", maintenance: "under maintenance" };

const LATENCY_SENTENCES = {
  p95Ms: (value, usual) => `Slow replies take ${seconds(value)}, normally ${seconds(usual)}.`,
  ttftP50Ms: (value, usual) => `Replies start after ${seconds(value)}, normally ${seconds(usual)}.`,
};

const DETAILS = [
  { label: "Typical reply", metric: null, help: "Half of replies finish faster than this.", value: (s) => seconds(s.p50Ms) },
  { label: "Slow replies", metric: "p95Ms", help: "1 in 20 replies takes longer than this.", value: (s) => seconds(s.p95Ms) },
  { label: "Starts answering", metric: "ttftP50Ms", help: "How long a reply takes to begin arriving.", value: (s) => seconds(s.ttftP50Ms) },
  { label: "Failed calls", metric: "errorRate", help: "Calls that ended in an error, out of every call in this window.", value: (s) => `${s.errors} of ${s.calls}` },
  { label: "Cost per call", metric: null, help: "What one call costs on average, as the tool reports it.", value: (s) => cost(s.costPerCallUsd) },
];

export function seconds(ms) {
  if (ms === null) return "–";
  if (ms < 50) return "under 0.1 s";
  return ms >= 10_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 1000).toFixed(1)} s`;
}

function cost(usd) {
  if (usd === null) return "–";
  const cents = usd * 100;
  if (cents >= 100) return `≈ $${usd.toFixed(2)}`;
  if (cents >= 10) return `≈ ${Math.round(cents)}¢`;
  if (cents >= 1) return `≈ ${cents.toFixed(1)}¢`;
  return cents >= 0.01 ? `≈ ${cents.toFixed(2)}¢` : "under 0.01¢";
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function listWords(words) {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

function failures({ calls, errors }) {
  if (errors === 0) return "No failures.";
  if (errors === calls) return calls === 1 ? "The only call failed." : `All ${calls} calls failed.`;
  return `${errors} of ${calls} calls failed.`;
}

function seenAgo(ms, nowMs) {
  if (ms === null) return null;
  const delta = Math.max(0, nowMs - ms);
  if (delta < MINUTE) return "just now";
  const minutes = Math.round(delta / MINUTE);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(delta / (60 * MINUTE));
  if (hours < 48) return `${hours} h ago`;
  const days = Math.round(delta / (24 * 60 * MINUTE));
  return `${days} d ago`;
}

function latestSeen(models) {
  return models.reduce((latest, model) => {
    const at = model.lastSeenMs ?? null;
    if (at === null) return latest;
    return latest === null || at > latest ? at : latest;
  }, null);
}

function metricsFor(lead, models, nowMs) {
  const current = lead === null ? null : lead.current;
  const calls = current === null ? 0 : current.calls;
  return {
    calls,
    errorRate: current === null || calls === 0 || current.errorRate === null ? null : `${Math.round(current.errorRate * 100)}%`,
    median: current !== null && current.p50Ms !== null ? seconds(current.p50Ms) : null,
    slow: current !== null && current.p95Ms !== null ? seconds(current.p95Ms) : null,
    lastSeen: seenAgo(latestSeen(models), nowMs),
    severity: {
      errorRate: detailSeverity(lead, "errorRate"),
      slow: detailSeverity(lead, "p95Ms"),
    },
  };
}

function sentence(model, weekCalls, windowWords) {
  if (weekCalls === 0) return "No calls in the last 7 days.";
  if (model.current.calls === 0) return `No calls in ${windowWords}.`;
  const { current, baseline } = model;
  const latency = model.verdicts.find((v) => v.metric in LATENCY_SENTENCES);
  const typical =
    current.p50Ms === null
      ? ""
      : model.learning || baseline.p50Ms === null
        ? `Replies take ${seconds(current.p50Ms)}.`
        : `Replies take ${seconds(current.p50Ms)}, normally ${seconds(baseline.p50Ms)}.`;
  const speed = latency ? LATENCY_SENTENCES[latency.metric](latency.value, latency.limit) : typical;
  return [speed, failures(current)].filter(Boolean).join(" ");
}

function leadModel(models) {
  const order = (m) => LEAD_ORDER.indexOf(m.state);
  return models.reduce(
    (lead, m) =>
      lead === null || order(m) < order(lead) || (order(m) === order(lead) && m.current.calls > lead.current.calls) ? m : lead,
    null,
  );
}

function detailSeverity(lead, metric) {
  if (lead === null || metric === null) return null;
  const verdict = lead.verdicts.find((v) => v.metric === metric);
  return verdict ? LEVEL_SEVERITY[verdict.level] : null;
}

function card(provider, { weekCalls, models }, { windowWords, nowMs, limits, demo }) {
  const lead = leadModel(models);
  const state = weekCalls === 0 ? "notReporting" : lead.state;
  const others = models.filter((m) => m !== lead && m.current.calls + m.baseline.calls > 0).length;
  const hasPoints = lead !== null && lead.spark.some((point) => point !== null);
  const routing = { id: provider.id, state, weekCalls, headroom: headroom(state, tightestQuota(limits)) };
  return {
    ...routing,
    useNext: !demo && canUseNext(routing),
    name: provider.name,
    maker: provider.maker,
    role: provider.role ?? null,
    model: lead === null ? null : lead.model,
    moreModels: others === 0 ? null : `+${plural(others, "model", "models")}`,
    pill: STATES[state].pill,
    dot: STATES[state].dot,
    severity: STATES[state].severity,
    open: STATES[state].alert,
    sentence: sentence(lead, weekCalls, windowWords),
    spark:
      state === "learning" || !hasPoints
        ? null
        : {
            points: lead.spark,
            band: lead.learning || lead.baseline.p10Ms === null || lead.baseline.p90Ms === null ? null : { lowMs: lead.baseline.p10Ms, highMs: lead.baseline.p90Ms, label: "Normal range" },
          },
    learning:
      state === "learning"
        ? {
            seen: lead.baseline.successes,
            needed: POLICY.minBaselineSuccesses,
            text: `Seen ${lead.baseline.successes} of ${POLICY.minBaselineSuccesses} successful calls`,
          }
        : null,
    details: DETAILS.map((d) => ({ label: d.label, severity: detailSeverity(lead, d.metric), value: lead === null ? "–" : d.value(lead.current), help: d.help })),
    metrics: metricsFor(lead, models, nowMs),
    status: null,
    statusSeverity: null,
    hint: null,
  };
}

function hint(card, cards) {
  if (!STATES[card.state].alert) return null;
  const healthy = cards.filter((c) => c.state === "normal").map((c) => c.name);
  if (healthy.length === 0) return null;
  return `${listWords(healthy)} ${healthy.length === 1 ? "is" : "are"} working normally.`;
}

function switchTo(card, cards) {
  if (!STATES[card.state].alert) return [];
  const known = new Set(PROVIDERS.map((provider) => provider.id));
  return cards.filter((c) => c.state === "normal" && c.id !== card.id && known.has(c.id)).toSorted(byHeadroom).map((c) => ({ id: c.id, name: c.name }));
}

function summary(cards) {
  const count = (state) => cards.filter((c) => c.state === state).length;
  const total = cards.length;
  const problems = ["failing", "slower", "learning"].filter((s) => count(s) > 0);
  if (problems.length > 0) {
    const [first, ...rest] = problems;
    return [`${count(first)} of ${plural(total, "provider", "providers")} ${STATES[first].phrase}`, ...rest.map((s) => `${count(s)} ${STATES[s].phrase}`)].join(", ");
  }
  const normal = count("normal");
  if (normal === total) return `All ${plural(total, "provider", "providers")} normal`;
  if (count("notReporting") === total) return "No provider is reporting";
  const rest = ["idle", "notReporting"].filter((s) => count(s) > 0).map((s) => `${count(s)} ${STATES[s].phrase}`);
  return [`${normal} of ${plural(total, "provider", "providers")} normal`, ...rest].join(", ");
}

function since(sinceMs, nowMs) {
  if (sinceMs === null) return "";
  const at = new Date(sinceMs);
  const sameDay = at.toDateString() === new Date(nowMs).toDateString();
  return sameDay
    ? ` since ${at.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" })}`
    : ` since ${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

function statusLine(maker, feed, nowMs) {
  if (!feed) return null;
  if (feed.level === "none") return `${maker} status: no reported problems.`;
  return `${maker} status: ${FEED_WORDS[feed.level]}${since(feed.sinceMs, nowMs)}. It's them, not you.`;
}

export function alerting(view) {
  return view.providers.filter((p) => STATES[p.state].alert).map((p) => p.id);
}

function statusSeverity(feed) {
  return feed ? (FEED_SEVERITY[feed.level] ?? null) : null;
}

export function withProviderStatus(view, feeds) {
  const nowMs = Date.parse(view.at);
  return {
    ...view,
    providers: view.providers.map((p) => {
      const alert = STATES[p.state].alert;
      return {
        ...p,
        status: alert ? statusLine(p.maker, feeds[p.id], nowMs) : null,
        statusSeverity: alert ? statusSeverity(feeds[p.id]) : null,
      };
    }),
  };
}

export function panel(healthReport, { window, demo = false, limits = [] }) {
  const byId = new Map(healthReport.providers.map((p) => [p.provider, p]));
  const known = new Set(PROVIDERS.map((p) => p.id));
  const unknown = [...byId.keys()].filter((id) => !known.has(id)).map((id) => ({ id, name: id, maker: id }));
  const windowWords = WINDOWS[window].words;
  const nowMs = Date.parse(healthReport.at);
  const limitsById = new Map(limits.map((row) => [row.provider, row]));
  const unsorted = [...PROVIDERS, ...unknown].map((p) =>
    card(p, byId.get(p.id) ?? { weekCalls: 0, models: [] }, { windowWords, nowMs, limits: limitsById.get(p.id), demo }),
  );
  const cards = unsorted.toSorted((a, b) => STATES[b.state].rank - STATES[a.state].rank);
  const state = cards.reduce((worst, c) => (STATES[c.state].rank > STATES[worst].rank ? c.state : worst), "notReporting");
  const line = summary(cards);
  return {
    at: healthReport.at,
    demo,
    window,
    windows: Object.keys(WINDOWS),
    title: demo ? "AI providers · demo data" : "AI providers",
    summary: line,
    tooltip: demo ? `Demo data. ${line}` : line,
    state,
    severity: STATES[state].severity,
    dot: STATES[state].dot,
    providers: cards.map((c) => ({
      ...c,
      hint: hint(c, cards),
      switchTo: switchTo(c, cards),
      recommend: recommend(c, cards, ({ state }) => STATES[state].phrase),
    })),
  };
}
