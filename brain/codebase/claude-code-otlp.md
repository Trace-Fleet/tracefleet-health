# Claude Code OTLP Telemetry

- Claude Code 2.1.340 puts the event name in the log record body as `claude_code.<event>`, and repeats it without the prefix in `event.name`.
- Real `api_error` events carry `client_request_id` but no `request_id`, so `ApiCall.requestId` is null for them.
- Every event carries `user.id` (an anonymous local id). The collector builds `ApiCall` from an allowlist, so it never reaches the store.
- `api_request` success confirmed on a signed-in desktop run (2026-12-08): the record had `ttftMs`, tokens, `costUsd` and a `req_` request id.
- A successful call sends no `status_code` or `attempt`, so both are null on success.
- Most input is cache: 2 input tokens cost $0.126 because the system prompt counts as cache tokens. `ApiCall` keeps `cacheReadTokens` and `cacheCreationTokens` for that reason.
- Related: [[plans/fleet-health]], [[codebase/api-call]]
