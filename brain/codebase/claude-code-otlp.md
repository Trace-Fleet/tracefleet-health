# Claude Code OTLP Telemetry

- Claude Code 2.1.340 puts the event name in the log record body as `claude_code.<event>`, and repeats it without the prefix in `event.name`.
- Real `api_error` events carry `client_request_id` but no `request_id`, so `ApiCall.requestId` is null for them.
- Every event carries `user.id` (an anonymous local id). The collector builds `ApiCall` from an allowlist, so it never reaches the store.
- `api_request` success confirmed on a signed-in desktop run (2026-12-08): the record had `ttftMs`, tokens, `costUsd` and a `req_` request id.
- A successful call sends no `status_code` or `attempt`, so both are null on success.
- Most input is cache: 2 input tokens cost $0.126 because the system prompt counts as cache tokens. `ApiCall` keeps `cacheReadTokens` and `cacheCreationTokens` for that reason.
- Traces need both `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1` and `OTEL_TRACES_EXPORTER=otlp`. Keep them in `~/.claude/settings.json` **and** in the host env T3 inherits ([`~/.config/agent-stack/otel-extra.env`](/home/il00k/.config/agent-stack/otel-extra.env) + `systemctl --user set-environment`). Without the host vars, T3-spawned sessions export logs but Loki `claude-code` rows lack `trace_id`. Restart T3 after changing the systemd user environment.
- Related: [[plans/fleet-health]], [[codebase/api-call]], [[codebase/lgtm-tempo-live-store]]
