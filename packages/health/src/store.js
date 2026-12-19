import { readFile } from "node:fs/promises";

function finiteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringOrNull(value) {
  return typeof value === "string" ? value : null;
}

export function parseCall(line) {
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  return parseCallRecord(raw);
}

export function parseCallRecord(raw) {
  if (raw === null || typeof raw !== "object") return null;
  const atMs = Date.parse(raw.at);
  const durationMs = finiteOrNull(raw.durationMs);
  if (typeof raw.provider !== "string" || typeof raw.model !== "string") return null;
  if (typeof raw.ok !== "boolean" || Number.isNaN(atMs)) return null;
  if (durationMs === null && raw.ok && raw.provider !== "openai") return null;
  return {
    provider: raw.provider,
    model: raw.model,
    ok: raw.ok,
    atMs,
    durationMs,
    ttftMs: finiteOrNull(raw.ttftMs),
    costUsd: finiteOrNull(raw.costUsd),
    sessionId: stringOrNull(raw.sessionId),
    inputTokens: finiteOrNull(raw.inputTokens),
    outputTokens: finiteOrNull(raw.outputTokens),
    cacheReadTokens: finiteOrNull(raw.cacheReadTokens),
    cacheCreationTokens: finiteOrNull(raw.cacheCreationTokens),
    canary: raw.canary === true,
  };
}

export function userCalls(calls) {
  return calls.filter((call) => !call.canary);
}

export async function readCalls(storePath) {
  let text;
  try {
    text = await readFile(storePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return text.split("\n").flatMap((line) => {
    const call = line.trim() === "" ? null : parseCall(line);
    return call === null ? [] : [call];
  });
}
