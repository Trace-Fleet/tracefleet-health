# Grok Build OTLP Telemetry

- Grok Build 1.0.106 (`grok`) exports only `http/protobuf` or `grpc`. `OTEL_EXPORTER_OTLP_PROTOCOL=http/json` logs "unrecognized base OTLP protocol" and disables the stream.
- The stream needs `GROK_EXTERNAL_OTEL=1` and an exporter (`OTEL_LOGS_EXPORTER=otlp`). Either alone sends nothing.
- The event name is in the log record's `eventName` field. The body is empty.
- `grok_code.api_request` carries `model`, `duration_ms`, `stop_reason`, `input_tokens`, `output_tokens`, `reasoning_tokens`, `cache_read_tokens`, `cache_creation_tokens` and `cost_usd_micros`. The cost attribute is missing from Grok's own docs.
- There is no request id, and TTFT is reported per turn (`grok_code.turn.ttft` metric), not per call, so `ttftMs` and `requestId` are null.
- Every event carries `user.id`, `user.email` and `team.id`. The `ApiCall` allowlist keeps them out of the store.
- `grok_code.api_error` was never captured. An unknown model fails at `model_switched`, and an unreachable API base URL fails at the model catalog fetch, before any model call. The mapping follows the docs.
- Content gates (`OTEL_LOG_USER_PROMPTS`, `OTEL_LOG_ASSISTANT_RESPONSES`, `OTEL_LOG_TOOL_DETAILS`, `OTEL_LOG_TOOL_CONTENT`) default off.
- `/usr/bin/grok-build` on Omarchy is a symlink to Cursor, not Grok.
- Related: [[codebase/api-call]], [[codebase/claude-code-otlp]]
