import { seconds, STATES, WINDOWS } from "./view.js";

const COLORS = { good: "32", warning: "33", urgent: "31", muted: "90", foreground: "37" };
const PROVIDER_COLUMNS = [
  { head: "PROVIDER", width: 10 },
  { head: "STATE", width: 18 },
  { head: "CALLS", width: 6 },
  { head: "FAILED", width: 7 },
  { head: "TYPICAL", width: 8 },
  { head: "SLOW", width: 8 },
  { head: "SESSIONS", width: 9 },
  { head: "LAST SEEN", width: 10 },
];
const NAME_WIDTH = 8;
const MODEL_WIDTH = 24;
const STATUS_WIDTH = 8;

function paint(text, role, color) {
  return color ? `\x1b[${COLORS[role]}m${text}\x1b[0m` : text;
}

function pad(text, width) {
  return text.length >= width ? text : text + " ".repeat(width - text.length);
}

function clock(ms) {
  return new Date(ms).toISOString().slice(11, 16);
}

function stamp(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

function providerLine(provider, color) {
  const { metrics } = provider;
  const cells = [
    provider.name,
    STATES[provider.state].pill,
    String(metrics.calls),
    metrics.errorRate ?? "–",
    metrics.median ?? "–",
    metrics.slow ?? "–",
    String(provider.activeSessions),
    metrics.lastSeen ?? "–",
  ];
  const padded = cells.map((cell, i) => pad(cell, PROVIDER_COLUMNS[i].width));
  padded[1] = paint(padded[1], provider.dot.color, color);
  const dot = paint(provider.dot.hollow ? "○" : "●", provider.dot.color, color);
  return `${dot} ${padded.join(" ")}`.trimEnd();
}

function sessionLine(session, color) {
  const status = paint(pad(session.status, STATUS_WIDTH), session.status === "stuck" ? "warning" : "good", color);
  const failures = session.errorCount === 0 ? "no failures" : `${session.errorCount} failed`;
  const calls = `${session.callCount} ${session.callCount === 1 ? "call" : "calls"}`;
  return `  ${status} ${pad(session.providerName, NAME_WIDTH)} ${pad(session.model, MODEL_WIDTH)} started ${clock(session.startMs)} UTC  ${calls}, ${failures}`;
}

function activityLine(entry, color) {
  const outcome = entry.ok ? paint("ok    ", "good", color) : paint("failed", "urgent", color);
  const duration = entry.durationMs === null ? "–" : seconds(entry.durationMs);
  const tag = entry.canary ? "  canary" : "";
  return `  ${stamp(entry.atMs)}  ${pad(entry.providerName, NAME_WIDTH)} ${pad(entry.model, MODEL_WIDTH)} ${outcome}  ${duration}${tag}`;
}

function headingLine(map, custom, storePath) {
  const words = WINDOWS[map.window]?.words ?? map.window;
  const left = custom ?? `${map.title} · live fleet`;
  const at = `${map.at.replace("T", " ").slice(0, 16)} UTC`;
  return [left, `last ${map.window} (${words})`, at, storePath].filter(Boolean).join("  ·  ");
}

export function renderFleet(map, { color = false, storePath = "", heading = null } = {}) {
  const { counts } = map.sessions;
  const header = PROVIDER_COLUMNS.map((column) => pad(column.head, column.width)).join(" ");
  const sessionsLine = `Sessions: ${counts.running} running, ${counts.stuck} stuck, ${counts.finished} finished, ${counts.failed} failed in the last 24 hours`;
  const active = map.sessions.active.length === 0 ? ["  No running or stuck sessions."] : map.sessions.active.map((s) => sessionLine(s, color));
  const activity = map.activity.length === 0 ? ["  No calls yet."] : map.activity.map((entry) => activityLine(entry, color));
  return [
    headingLine(map, heading, storePath),
    map.summary,
    "",
    `    ${header}`,
    ...map.providers.flatMap((provider) =>
      provider.status ? [`  ${providerLine(provider, color)}`, `    ${provider.status}`] : [`  ${providerLine(provider, color)}`],
    ),
    "",
    sessionsLine,
    ...active,
    "",
    "Recent activity",
    ...activity,
  ].join("\n");
}
