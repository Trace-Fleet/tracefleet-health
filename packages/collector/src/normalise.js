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
  if (model === null || at === null) return null;
  if (durationMs === null && source.ok && source.allowNullDuration !== true) return null;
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

function antigravityModel(attributes, { modelNames }) {
  const requested = stringOrNull(attributes["gen_ai.request.model"]);
  const responded = stringOrNull(attributes["gen_ai.response.model"]);
  if (requested === null || responded === null) return responded;
  if (responded === requested) return modelNames.get(requested) ?? responded;
  modelNames.set(requested, responded);
  return responded;
}

function antigravityCall(event, memory) {
  const attributes = event.attributes;
  const error = cappedError(attributes["error.type"]);
  const ttftMs = numberOrNull(attributes["gen_ai.server.time_to_first_token_ms"]) || null;
  const shared = {
    model: antigravityModel(attributes, memory),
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

function geminiCliShared(attributes) {
  const input = numberOrNull(attributes.input_token_count);
  const cached = numberOrNull(attributes.cached_content_token_count);
  return {
    model: attributes.model ?? attributes.model_name,
    duration_ms: attributes.duration_ms ?? attributes.duration,
    status_code: attributes.status_code,
    input_tokens: input === null ? null : Math.max(0, input - (cached ?? 0)),
    output_tokens: attributes.output_token_count,
    cache_read_tokens: attributes.cached_content_token_count,
    "session.id": attributes["session.id"],
    "event.timestamp": attributes["event.timestamp"],
  };
}

function geminiCliResponse(event) {
  const attributes = event.attributes;
  return apiCall(
    { ...event, attributes: geminiCliShared(attributes) },
    {
      source: "gemini_cli",
      provider: "google",
      ok: true,
      ttftMs: null,
      reasoningTokens: numberOrNull(attributes.thoughts_token_count),
      costUsd: null,
      error: null,
      attempt: null,
      requestId: null,
    },
  );
}

function geminiCliError(event) {
  const attributes = event.attributes;
  return apiCall(
    { ...event, attributes: geminiCliShared(attributes) },
    {
      source: "gemini_cli",
      provider: "google",
      ok: false,
      ttftMs: null,
      reasoningTokens: null,
      costUsd: null,
      error: cappedError(attributes["error.message"] ?? attributes.error_type),
      attempt: null,
      requestId: null,
    },
  );
}

const CODEX_PENDING_MAX = 8;

function pushBounded(map, key, value) {
  if (typeof key !== "string" || key === "") return null;
  const list = map.get(key) ?? [];
  list.push(value);
  let evicted = null;
  while (list.length > CODEX_PENDING_MAX) evicted = list.shift();
  map.set(key, list);
  return evicted;
}

function latestSendIndexAtOrBefore(sends, atMs) {
  let best = -1;
  for (let i = 0; i < sends.length; i++) {
    if (sends[i] <= atMs && (best < 0 || sends[i] > sends[best])) best = i;
  }
  return best;
}

function takeSendAtOrBefore(map, key, atMs) {
  const list = map.get(key);
  if (!list?.length || Number.isNaN(atMs)) return null;
  const best = latestSendIndexAtOrBefore(list, atMs);
  if (best < 0) return null;
  const sentMs = list[best];
  list.splice(best, 1);
  if (list.length === 0) map.delete(key);
  else map.set(key, list);
  return sentMs;
}

function setQueue(map, key, list) {
  if (list.length === 0) map.delete(key);
  else map.set(key, list);
}

function drainCodexWarmUps(memory) {
  for (const conversation of [...memory.pendingWarmUps.keys()]) {
    const warmUps = memory.pendingWarmUps.get(conversation) ?? [];
    const sends = memory.requestSentMs.get(conversation) ?? [];
    for (let wi = 0; wi < warmUps.length; ) {
      const best = latestSendIndexAtOrBefore(sends, warmUps[wi]);
      if (best < 0) {
        wi++;
        continue;
      }
      sends.splice(best, 1);
      warmUps.splice(wi, 1);
    }
    setQueue(memory.pendingWarmUps, conversation, warmUps);
    setQueue(memory.requestSentMs, conversation, sends);
  }
}

function isCodexWarmUp(attributes) {
  return numberOrNull(attributes.ttft_ms) === null && (numberOrNull(attributes.output_token_count) ?? 0) === 0;
}

function codexCall(event, { ok, durationMs }) {
  const attributes = event.attributes;
  const attempt = numberOrNull(attributes.attempt);
  return apiCall(
    {
      ...event,
      attributes: {
        "event.timestamp": attributes["event.timestamp"],
        model: attributes.model,
        duration_ms: durationMs,
        input_tokens: attributes.input_token_count,
        output_tokens: attributes.output_token_count,
        cache_read_tokens: attributes.cached_token_count,
        cache_creation_tokens: attributes.cache_write_token_count,
        status_code: attributes["http.response.status_code"],
        "session.id": attributes["conversation.id"],
      },
    },
    {
      source: "codex",
      provider: "openai",
      ok,
      ttftMs: numberOrNull(attributes.ttft_ms),
      reasoningTokens: numberOrNull(attributes.reasoning_token_count),
      costUsd: null,
      error: ok ? null : cappedError(attributes["error.message"]),
      attempt: attempt === null ? null : attempt + 1,
      requestId: null,
      allowNullDuration: true,
    },
  );
}

function finishCodexReply(event, sentMs) {
  const attributes = event.attributes;
  const ok = !("error.message" in attributes);
  const durationMs = sentMs === null ? null : Date.parse(eventTime(event)) - sentMs;
  if (durationMs !== null && durationMs < 0) return null;
  return codexCall(event, { ok, durationMs });
}

function codexRequestSent(event, memory) {
  const sentMs = Date.parse(eventTime(event)) - (numberOrNull(event.attributes.duration_ms) ?? 0);
  if (Number.isNaN(sentMs)) return null;
  pushBounded(memory.requestSentMs, event.attributes["conversation.id"], sentMs);
  drainCodexWarmUps(memory);
  return null;
}

function drainCodexPairs(memory) {
  const calls = [];
  for (const conversation of [...memory.pendingReplies.keys()]) {
    const replies = memory.pendingReplies.get(conversation) ?? [];
    const sends = memory.requestSentMs.get(conversation) ?? [];
    for (let ri = 0; ri < replies.length; ) {
      if (sends.length === 0) break;
      const replyMs = Date.parse(eventTime(replies[ri]));
      if (Number.isNaN(replyMs)) {
        ri++;
        continue;
      }
      const best = latestSendIndexAtOrBefore(sends, replyMs);
      if (best < 0) {
        ri++;
        continue;
      }
      const sentMs = sends[best];
      sends.splice(best, 1);
      const call = finishCodexReply(replies.splice(ri, 1)[0], sentMs);
      if (call !== null) calls.push(call);
    }
    setQueue(memory.pendingReplies, conversation, replies);
    setQueue(memory.requestSentMs, conversation, sends);
  }
  return calls;
}

function codexHttpRequest(event, memory) {
  const attributes = event.attributes;
  if (attributes.endpoint !== "/responses") return null;
  const failed = "error.message" in attributes || numberOrNull(attributes["http.response.status_code"]) >= 400;
  if (failed) return codexCall(event, { ok: false, durationMs: numberOrNull(attributes.duration_ms) });
  return codexRequestSent(event, memory);
}

function codexReply(event, memory) {
  const attributes = event.attributes;
  if (attributes["event.kind"] !== "response.completed") return null;
  const ok = !("error.message" in attributes);
  const conversation = attributes["conversation.id"];
  const replyMs = Date.parse(eventTime(event));
  if (ok && isCodexWarmUp(attributes)) {
    if (takeSendAtOrBefore(memory.requestSentMs, conversation, replyMs) === null && !Number.isNaN(replyMs)) {
      pushBounded(memory.pendingWarmUps, conversation, replyMs);
    }
    return null;
  }
  drainCodexWarmUps(memory);
  const sentMs = takeSendAtOrBefore(memory.requestSentMs, conversation, replyMs);
  if (sentMs === null) {
    if (ok) {
      const evicted = pushBounded(memory.pendingReplies, conversation, event);
      return evicted === null ? null : finishCodexReply(evicted, null);
    }
    return codexCall(event, { ok: false, durationMs: null });
  }
  return finishCodexReply(event, sentMs);
}

function microsToUsd(value) {
  const micros = numberOrNull(value);
  return micros === null ? null : micros / 1e6;
}

function costUsd(attributes) {
  return numberOrNull(attributes.cost_usd) ?? microsToUsd(attributes.cost_usd_micros);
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
  "gemini_cli.api_response": geminiCliResponse,
  "gemini_cli.api_error": geminiCliError,
  "codex.websocket_request": codexRequestSent,
  "codex.api_request": codexHttpRequest,
  "codex.sse_event": codexReply,
};

export function createMemory() {
  return {
    modelNames: new Map(),
    requestSentMs: new Map(),
    pendingReplies: new Map(),
    pendingWarmUps: new Map(),
  };
}

export function snapshotCodexQueues(memory) {
  return {
    requestSentMs: new Map([...memory.requestSentMs.entries()].map(([key, value]) => [key, [...value]])),
    pendingReplies: new Map([...memory.pendingReplies.entries()].map(([key, value]) => [key, [...value]])),
    pendingWarmUps: new Map([...memory.pendingWarmUps.entries()].map(([key, value]) => [key, [...value]])),
  };
}

export function restoreCodexQueues(memory, snapshot) {
  memory.requestSentMs.clear();
  memory.pendingReplies.clear();
  memory.pendingWarmUps.clear();
  for (const [key, value] of snapshot.requestSentMs) memory.requestSentMs.set(key, [...value]);
  for (const [key, value] of snapshot.pendingReplies) memory.pendingReplies.set(key, [...value]);
  for (const [key, value] of snapshot.pendingWarmUps ?? []) memory.pendingWarmUps.set(key, [...value]);
}

export function toApiCalls(events, memory = createMemory()) {
  const calls = events.flatMap((event) => {
    const name = [event.name, event.attributes["event.name"]].find((n) => Object.hasOwn(API_CALL_FROM_EVENT, n));
    if (name === undefined) return [];
    const call = API_CALL_FROM_EVENT[name](event, memory);
    return call === null ? [] : [call];
  });
  drainCodexWarmUps(memory);
  return calls.concat(drainCodexPairs(memory));
}
