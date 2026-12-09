const ERROR_MAX_CHARS = 500;

function numberOrNull(value) {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : null;
}

function stringOrNull(value) {
  return typeof value === "string" ? value : null;
}

function eventTime(event) {
  const stamped = stringOrNull(event.attributes["event.timestamp"]);
  if (stamped !== null) return stamped;
  const nanos = event.timeUnixNano;
  if (typeof nanos === "string" && /^\d+$/.test(nanos)) {
    return new Date(Number(BigInt(nanos) / 1_000_000n)).toISOString();
  }
  const number = numberOrNull(nanos);
  return number === null ? null : new Date(number / 1e6).toISOString();
}

function claudeCodeCall(event, outcome) {
  const attributes = event.attributes;
  const model = stringOrNull(attributes.model);
  const durationMs = numberOrNull(attributes.duration_ms);
  const at = eventTime(event);
  if (model === null || durationMs === null || at === null) return null;
  return {
    source: "claude_code",
    provider: "anthropic",
    model,
    ok: outcome.ok,
    at,
    durationMs,
    ttftMs: numberOrNull(attributes.ttft_ms),
    inputTokens: numberOrNull(attributes.input_tokens),
    outputTokens: numberOrNull(attributes.output_tokens),
    reasoningTokens: null,
    cacheReadTokens: numberOrNull(attributes.cache_read_tokens),
    cacheCreationTokens: numberOrNull(attributes.cache_creation_tokens),
    costUsd: outcome.costUsd,
    statusCode: numberOrNull(attributes.status_code),
    error: outcome.error,
    attempt: numberOrNull(attributes.attempt),
    sessionId: stringOrNull(attributes["session.id"]),
    requestId: stringOrNull(attributes.request_id),
  };
}

function costUsd(attributes) {
  const micros = numberOrNull(attributes.cost_usd_micros);
  return numberOrNull(attributes.cost_usd) ?? (micros === null ? null : micros / 1e6);
}

const API_CALL_FROM_EVENT = {
  "claude_code.api_request": (event) =>
    claudeCodeCall(event, { ok: true, costUsd: costUsd(event.attributes), error: null }),
  "claude_code.api_error": (event) =>
    claudeCodeCall(event, {
      ok: false,
      costUsd: null,
      error: String(event.attributes.error ?? "").slice(0, ERROR_MAX_CHARS) || null,
    }),
};

export function toApiCalls(events) {
  return events.flatMap((event) => {
    if (!Object.hasOwn(API_CALL_FROM_EVENT, event.name)) return [];
    const call = API_CALL_FROM_EVENT[event.name](event);
    return call === null ? [] : [call];
  });
}
