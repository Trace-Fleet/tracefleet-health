# Codex CLI OTLP Telemetry

- Agents (including Codex) send OTLP to the fanout relay at `http://127.0.0.1:4320`. The relay copies traces to the TraceFleet collector on `4318` and Grafana on `14318`. Pointing Codex at `4318` skips Grafana. See [[codebase/otlp-fanout]].
- Codex CLI exports binary OTLP. `otel.exporter` posts logs to `/v1/logs`. `otel.trace_exporter` posts traces to `/v1/traces`. `ops/install.sh` writes `log_user_prompt = false` and the relay `trace_exporter` under `[otel]` in `~/.codex/config.toml`. The installer does not manage the logs `exporter`; Fleet Health needs that exporter for Codex Usage.
- The event name is in the `event.name` attribute. The record's `eventName` is a source location such as `event otel/src/events/session_telemetry.rs:1213`, and `timeUnixNano` is often `0`, so the time comes from `event.timestamp`.
- A reply is `codex.sse_event` with `event.kind` `response.completed` (services `codex_exec` and `codex-app-server`, confirmed on Codex 0.175.0 and 0.178.0). It carries `input_token_count`, `cached_token_count`, `cache_write_token_count`, `output_token_count`, `reasoning_token_count`, and usually `ttft_ms`, but no call duration. Duration is reply time minus when its request was sent (`codex.websocket_request`, or `codex.api_request` on `/responses` over HTTPS). Those can arrive in separate exports, so the collector keeps the sent time per `conversation.id` while it runs.
- `input_token_count` includes `cached_token_count`. Usage subtracts cache reads for provider `openai`, same as Grok/`xai`.
- Codex warms up each session with a request that has no reply. Its `response.completed` has no `ttft_ms` and no output, so it is not stored.
- A failed reply is also `response.completed`, with `error.message` and no tokens. Over HTTPS, each failed try is a `codex.api_request` with `error.message`, and `attempt` counts from 0.
- `codex.api_request` on `/models` fetches the model list and is not a call. A failed `codex.websocket_connect` is not stored.
- `run_sampling_request` spans have model and duration but no tokens. The collector accepts `/v1/traces` and stores nothing from them, so tokenless span rows do not leave Usage unpriced.
- No cost is reported. `requestId` stays `null`: Codex `turn_id` is per turn, not per request, and is never stored.
- Related: [[codebase/api-call]], [[codebase/otlp-fanout]]
