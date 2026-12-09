# Claude Code OTLP Telemetry

- Claude Code 2.1.340 puts the event name in the log record body as `claude_code.<event>`, and repeats it without the prefix in `event.name`.
- Real `api_error` events carry `client_request_id` but no `request_id`, so `ApiCall.requestId` is null for them.
- Every event carries `user.id` (an anonymous local id). The collector builds `ApiCall` from an allowlist, so it never reaches the store.
- `api_request` success shape is from the docs only; no signed-in capture yet. Verify on a desktop run.
- Related: [[plans/fleet-health]]
