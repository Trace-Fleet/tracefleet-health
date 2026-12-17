# Codex CLI OTLP Telemetry

- Agents (including Codex) send OTLP to the fanout relay at `http://127.0.0.1:4320`. The relay copies traces to the TraceFleet collector on `4318` and Grafana on `14318`. Pointing Codex at `4318` skips Grafana. See [[codebase/otlp-fanout]].
- Codex CLI exports binary OTLP. `otel.exporter` posts logs to `/v1/logs`. `otel.trace_exporter` posts traces to `/v1/traces`. `ops/install.sh` writes `log_user_prompt = false` and the relay `trace_exporter` under `[otel]` in `~/.codex/config.toml`.
- The model call is the trace span `run_sampling_request`. Its `model` attribute and start/end times become the `openai` call (`source: "codex"`). `requestId` stays `null`: Codex `turn_id` is per turn, not per request.
- `try_run_sampling_request` is the nested attempt and is not stored. Other spans, including `handle_responses`, are dropped.
- The log event `codex.api_request` captured on 2026-12-15 was `endpoint: /models`, with no model. `codex.sse_event` (`response.completed`) carries tokens and `ttft_ms` but no call duration. Neither log event becomes an `ApiCall`.
- `codex.turn_ttft` is per turn. It is not copied onto the call.
- Known limits (from #17): `durationMs` comes from the outer `run_sampling_request` span and may include tool or retry time until a nested trace proves otherwise. Codex leaves span status Unset, so failed calls currently store as `ok: true`; an OTLP `ERROR` status still maps to a failed call if an exporter sets one.
- Related: [[codebase/api-call]], [[codebase/otlp-fanout]]
