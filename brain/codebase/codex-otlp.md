# Codex CLI OTLP Telemetry

- Codex CLI 0.175.0 is set up by `[otel]` in `~/.codex/config.toml`. The exporter is `{ otlp-http = { endpoint = ".../v1/logs", protocol = "json" } }`, with the whole path in `endpoint`. `protocol = "binary"` sends protobuf. `-c otel.exporter=...` sets it for one run.
- The event name is in the `event.name` attribute. The record's `eventName` is a source location such as `event otel/src/events/session_telemetry.rs:980`, and `timeUnixNano` is 0, so the time comes from `event.timestamp`.
- A reply is `codex.sse_event` with `event.kind` `response.completed`. It carries the tokens and `ttft_ms` but no duration. Duration is its time minus the time its request was sent, which is `codex.websocket_request`, or `codex.api_request` on `/responses` over HTTPS. The two can arrive in separate exports, so the collector keeps the sent time per `conversation.id` while it runs.
- Codex warms up each session with a request that has no reply. Its `response.completed` has no `ttft_ms` and no output, so it is not stored.
- A failed reply is also `response.completed`, with `error.message` and no tokens. Over HTTPS, each failed try is a `codex.api_request` with `error.message`, and `attempt` counts from 0.
- A failed `codex.websocket_connect` is not stored, because Codex retries over HTTPS when WebSockets are blocked. `codex.api_request` on `/models` fetches the model list and is not a call.
- `input_token_count` includes `cached_token_count`. Claude Code and Antigravity report them apart.
- No cost and no request id are reported.
- With `log_user_prompt = false` the prompt is redacted, but `codex.tool_result` still carries the tool's arguments and output, and events carry `user.email` and `user.account_id`. The collector drops them all.
- Related: [[codebase/api-call]], [[codebase/antigravity-otlp]]
