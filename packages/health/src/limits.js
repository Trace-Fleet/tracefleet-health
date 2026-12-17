import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { healthProviderForOmarchyId, iconIdForProvider } from "./provider-icons.js";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const PACE_BAND = 0.05;

function windowIsLong(text) {
  return (
    text.includes("week") ||
    text.includes("7-day") ||
    text.includes("seven") ||
    text.includes("month") ||
    text.includes("30-day")
  );
}

export function windowSpanMs(label) {
  const text = String(label || "").toLowerCase();
  if (text.includes("month") || text.includes("30-day")) return 30 * DAY;
  if (windowIsLong(text)) return 7 * DAY;
  const hours = text.match(/(\d+)\s*-?\s*h(?:our)?\b/);
  if (hours) return Number(hours[1]) * HOUR;
  const minutes = text.match(/(\d+)\s*-?\s*m(?:in(?:ute)?s?)?\b/);
  if (minutes) return Number(minutes[1]) * 60_000;
  if (text.includes("session")) return 5 * HOUR;
  return 0;
}

export function windowTitle(label) {
  const text = String(label || "").toLowerCase();
  if (text.includes("month")) return "Monthly";
  if (windowIsLong(text)) return "Weekly";
  if (text.includes("session") || windowSpanMs(label) > 0) return "Session";
  const plain = String(label || "")
    .replace(/\s*\(.*\)\s*/, "")
    .trim();
  return plain === "" ? "Limit" : plain;
}

export function paceForWindow({ percent, resetsAtMs, label, title, nowMs }) {
  const span = windowSpanMs(label) || windowSpanMs(title);
  if (!(span > 0) || resetsAtMs === null) return null;
  const remaining = resetsAtMs - nowMs;
  const elapsedShare = Math.min(1, Math.max(0, 1 - remaining / span));
  if (percent > elapsedShare + PACE_BAND) return "ahead";
  if (percent < elapsedShare - PACE_BAND) return "under";
  return "on";
}

export function formatResetCountdown(resetsAtMs, nowMs) {
  if (resetsAtMs === null || !(resetsAtMs > nowMs)) return "unknown";
  const remaining = resetsAtMs - nowMs;
  const totalMinutes = Math.floor(remaining / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

export function formatResetAtLocal(resetsAtMs, { timeZone } = {}) {
  if (resetsAtMs === null) return "unknown";
  const options = { dateStyle: "medium", timeStyle: "short" };
  if (typeof timeZone === "string" && timeZone !== "") options.timeZone = timeZone;
  return new Intl.DateTimeFormat(undefined, options).format(new Date(resetsAtMs));
}

function normalizeWindow(entry, nowMs) {
  const label = String(entry?.label || "");
  const title = String(entry?.title || "") !== "" ? String(entry.title) : windowTitle(label);
  const percent = Number(entry?.percent);
  if (!(percent >= 0)) return null;
  const resetsAtMs = Date.parse(entry?.resetsAt || "");
  const expired = Number.isFinite(resetsAtMs) && resetsAtMs <= nowMs;
  return {
    title,
    label,
    percent: expired ? 0 : percent,
    resetsAtMs: expired || !Number.isFinite(resetsAtMs) ? null : resetsAtMs,
  };
}

function pickKind(windows, kind) {
  return windows.find((w) => w.title === kind) ?? null;
}

function meterFrom(window, nowMs, { timeZone } = {}) {
  if (window === null) return null;
  const resetsAtMs = window.resetsAtMs;
  return {
    percent: window.percent,
    resetsAtMs,
    resetsIn: formatResetCountdown(resetsAtMs, nowMs),
    resetsAtLocal: formatResetAtLocal(resetsAtMs, { timeZone }),
    pace: paceForWindow({ ...window, nowMs }),
  };
}

export function fetchedAtMsFrom(raw) {
  const fetched = Number(raw?.limitsFetchedAt);
  if (Number.isFinite(fetched) && fetched > 0) return fetched;
  const updated = Date.parse(raw?.updatedAt || raw?.fetchedAt || "");
  return Number.isFinite(updated) ? updated : null;
}

export function needsLimitsFallback(record) {
  if (record === null || record === undefined) return true;
  if (record.status === "unavailable" || record.status === "stale") return true;
  const statusText = String(record.usageStatusText || "").toLowerCase();
  return statusText.includes("waiting for auth");
}

export function parseLimitsRecord(raw, nowMs, options = {}) {
  const omarchyId = typeof raw?.id === "string" ? raw.id : null;
  if (omarchyId === null) return null;
  const provider = healthProviderForOmarchyId(omarchyId);
  const limits = Array.isArray(raw.limits) ? raw.limits : [];
  const windows = limits.map((entry) => normalizeWindow(entry, nowMs)).filter((w) => w !== null);
  const session = pickKind(windows, "Session");
  const weekly = pickKind(windows, "Weekly");
  const monthly = pickKind(windows, "Monthly");
  const stale = raw.limitsStale === true;
  const empty = windows.length === 0;
  const fetchedAtMs = fetchedAtMsFrom(raw);
  const source = typeof options.source === "string" && options.source !== "" ? options.source : "omarchy";
  return {
    provider,
    iconId: iconIdForProvider(provider),
    status: empty ? "unavailable" : stale ? "stale" : "ok",
    session: meterFrom(session, nowMs, options),
    weekly: meterFrom(weekly, nowMs, options),
    monthly: meterFrom(monthly, nowMs, options),
    source,
    fetchedAtMs,
    ageMs: fetchedAtMs === null ? null : Math.max(0, nowMs - fetchedAtMs),
    tierLabel: String(raw?.tierLabel || "").trim(),
    usageStatusText: String(raw?.usageStatusText || ""),
  };
}

export async function readVendorLimits(limitsDir, nowMs, options = {}) {
  let names;
  try {
    names = await readdir(limitsDir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const out = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    let raw;
    try {
      raw = JSON.parse(await readFile(join(limitsDir, name), "utf8"));
    } catch {
      continue;
    }
    if (raw === null || typeof raw !== "object") continue;
    if (typeof raw.id !== "string") raw = { ...raw, id: name.replace(/\.json$/, "") };
    const parsed = parseLimitsRecord(raw, nowMs, options);
    if (parsed !== null) out.push(parsed);
  }
  return out.sort((a, b) => a.provider.localeCompare(b.provider));
}
