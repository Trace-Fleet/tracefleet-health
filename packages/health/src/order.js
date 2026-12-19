export function callKey(call) {
  return JSON.stringify([
    call.provider,
    call.model,
    call.ok,
    call.atMs,
    call.durationMs,
    call.ttftMs,
    call.costUsd,
    call.sessionId,
    call.inputTokens,
    call.outputTokens,
    call.cacheReadTokens,
    call.cacheCreationTokens,
    call.canary,
  ]);
}

export function orderCalls(calls) {
  return calls
    .map((call) => ({ call, key: callKey(call) }))
    .sort((a, b) => a.call.atMs - b.call.atMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ call }) => call);
}
