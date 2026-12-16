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

function apiCall(event, source) {
  const attributes = event.attributes;
  const model = stringOrNull(attributes.model);
  const durationMs = numberOrNull(attributes.duration_ms);
  const at = eventTime(event);
  if (model === null || at === null || (durationMs === null && source.ok)) return null;
  return {
    source: source.source,
    provider: source.provider,
    model,
    ok: source.ok,
    at,
    durationMs,
    ttftMs: source.ttftMs,
    inputTokens: numberOrNull(attributes.input_tokens),
    outputTokens: numberOrNull(attributes.output_tokens),
    reasoningTokens: source.reasoningTokens,
    cacheReadTokens: numberOrNull(attributes.cache_read_tokens),
    cacheCreationTokens: numberOrNull(attributes.cache_creation_tokens),
    costUsd: source.costUsd,
    statusCode: numberOrNull(attributes.status_code),
    error: source.error,
    attempt: source.attempt,
    sessionId: stringOrNull(attributes["session.id"]),
    requestId: source.requestId,
  };
}

function cappedError(value) {
  return String(value ?? "").slice(0, ERROR_MAX_CHARS) || null;
}

function claudeCodeCall(event, outcome) {
  const attributes = event.attributes;
  return apiCall(event, {
    source: "claude_code",
    provider: "anthropic",
    ttftMs: numberOrNull(attributes.ttft_ms),
    reasoningTokens: null,
    attempt: numberOrNull(attributes.attempt),
    requestId: stringOrNull(attributes.request_id),
    ...outcome,
  });
}

function grokCodeCall(event, outcome) {
  return apiCall(event, {
    source: "grok_code",
    provider: "xai",
    ttftMs: null,
    reasoningTokens: numberOrNull(event.attributes.reasoning_tokens),
    attempt: null,
    requestId: null,
    ...outcome,
  });
}

function antigravityModel(attributes, modelNames) {
  const requested = stringOrNull(attributes["gen_ai.request.model"]);
  const responded = stringOrNull(attributes["gen_ai.response.model"]);
  if (requested === null || responded === null) return responded;
  if (responded === requested) return modelNames.get(requested) ?? responded;
  modelNames.set(requested, responded);
  return responded;
}

function antigravityCall(event, modelNames) {
  const attributes = event.attributes;
  const error = cappedError(attributes["error.type"]);
  const ttftMs = numberOrNull(attributes["gen_ai.server.time_to_first_token_ms"]) || null;
  const shared = {
    model: antigravityModel(attributes, modelNames),
    duration_ms: ttftMs === null ? null : ttftMs + (numberOrNull(attributes["antigravity.streaming_duration_ms"]) ?? 0),
    input_tokens: attributes["gen_ai.usage.input_tokens"],
    output_tokens: attributes["gen_ai.usage.output_tokens"],
    cache_read_tokens: attributes["gen_ai.usage.cache_read.input_tokens"],
    cache_creation_tokens: attributes["gen_ai.usage.cache_creation.input_tokens"],
    "session.id": attributes["gen_ai.conversation.id"],
  };
  return apiCall(
    { ...event, attributes: shared },
    {
      source: "antigravity",
      provider: "google",
      ok: error === null,
      ttftMs,
      reasoningTokens: numberOrNull(attributes["antigravity.usage.thinking_output_tokens"]),
      costUsd: null,
      error,
      attempt: null,
      requestId: stringOrNull(attributes["gen_ai.response.id"]),
    },
  );
}

function microsToUsd(value) {
  const micros = numberOrNull(value);
  return micros === null ? null : micros / 1e6;
}

function costUsd(attributes) {
  return numberOrNull(attributes.cost_usd) ?? microsToUsd(attributes.cost_usd_micros);
}

function nano(value) {
  if (typeof value === "bigint") return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return BigInt(Math.trunc(value));
  return null;
}

function codexSamplingCall(span) {
  const start = nano(span.startTimeUnixNano);
  const end = nano(span.endTimeUnixNano);
  if (start === null || end === null || end < start) return null;
  const durationMs = Number((end - start) / 1_000_000n);
  if (!Number.isSafeInteger(durationMs)) return null;
  return apiCall(
    { attributes: { model: span.attributes.model, duration_ms: durationMs }, timeUnixNano: end.toString() },
    {
      source: "codex",
      provider: "openai",
      ok: span.statusCode !== 2,
      ttftMs: null,
      reasoningTokens: null,
      costUsd: null,
      error: span.statusCode === 2 ? cappedError(span.statusMessage) : null,
      attempt: null,
      requestId: stringOrNull(span.attributes.turn_id),
    },
  );
}

export function toCodexCalls(spans) {
  return spans.flatMap((span) => {
    if (span.name !== "run_sampling_request") return [];
    const call = codexSamplingCall(span);
    return call === null ? [] : [call];
  });
}

const API_CALL_FROM_EVENT = {
  "claude_code.api_request": (event) =>
    claudeCodeCall(event, { ok: true, costUsd: costUsd(event.attributes), error: null }),
  "claude_code.api_error": (event) =>
    claudeCodeCall(event, { ok: false, costUsd: null, error: cappedError(event.attributes.error) }),
  "grok_code.api_request": (event) =>
    grokCodeCall(event, { ok: true, costUsd: microsToUsd(event.attributes.cost_usd_micros), error: null }),
  "grok_code.api_error": (event) =>
    grokCodeCall(event, { ok: false, costUsd: null, error: cappedError(event.attributes.error_category) }),
  "antigravity.gen_ai.usage": antigravityCall,
};

export function toApiCalls(events, modelNames = new Map()) {
  return events.flatMap((event) => {
    if (!Object.hasOwn(API_CALL_FROM_EVENT, event.name)) return [];
    const call = API_CALL_FROM_EVENT[event.name](event, modelNames);
    return call === null ? [] : [call];
  });
}
