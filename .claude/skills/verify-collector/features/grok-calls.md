# Store Grok Build API calls

A user turns on Grok Build's external OpenTelemetry stream and points it at the collector, and every model call Grok makes appears as one JSON line in `calls.jsonl` with provider `xai`, the model, timing, tokens, reasoning tokens and cost, and without user identity or prompt text.

## Sub-features

- `grok-call-success` stores a `grok_code.api_request` event as an `ApiCall` with `source` `grok_code`, `provider` `xai`, `ok: true`, `reasoningTokens`, and `costUsd` from `cost_usd_micros`. `ttftMs` and `requestId` are always null.
- `grok-call-error` stores a `grok_code.api_error` event with `ok: false`, `error` from `error_category`, and `statusCode` when sent. Without `duration_ms` it is still stored, with `durationMs` null. It is mapped from Grok's docs; no real one has been captured.
- `grok-protobuf` reads Grok's `http/protobuf` bodies, with the event name in the record's `eventName`.
- `grok-privacy` drops `user.id`, `user.email`, `team.id`, `prompt.id` and `tool_use_id`.

## How to get to it (user POV)

- Start the collector, export `GROK_EXTERNAL_OTEL=1`, `OTEL_LOGS_EXPORTER=otlp`, `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:<port>`, then use `grok`.
- Read `calls.jsonl`.

## Driving it with verify-collector

Preconditions:

- A fresh launch, doctor clean.
- `grok` is signed in. `grok -p` must answer from a terminal.

- **Make a call.** Run `$V grok "$RUN"`. The output reads `grok exit 0, stdout: ok`.
- **Read the store.** Run `$V store "$RUN"`. One new line with `"source":"grok_code"`, `"provider":"xai"`, a `grok-*` model, `"ok":true`, numeric `durationMs`, token counts, `reasoningTokens` and `costUsd`, a `sessionId`, and `ttftMs`, `requestId`, `statusCode` and `attempt` null.
- **Privacy.** `grep -ci -E 'user\.|email|team|prompt'` on the store snapshot prints `0`.
- **Error path.** Grok will not produce `api_error` on demand, so post the documented body. Run `$V post "$RUN" logs packages/collector/test/fixtures/grok-1.0.106/api-error.documented.json` and `$V store "$RUN"`. The new line has `"ok":false`, `"statusCode":503`, `"error":"server_error"`. Say in the proof that this step used a documented, not captured, body.
- **Fixture replay.** `$V post "$RUN" logs packages/collector/test/fixtures/grok-1.0.106/logs-tool.pb application/x-protobuf` replays a real Grok 1.0.106 request and adds one `grok-4.7` line with `reasoningTokens` 26.

## Gotchas

- Grok sends nothing over `http/json`: it logs "unrecognized base OTLP protocol" and disables the stream. `$V grok` always uses `http/protobuf`.
- Grok holds its stream closed at startup until it has fetched xAI's fleet policy, for at most 30 seconds. A call made in that window still exports once the gate opens.
- `$V grok` sets every `OTEL_LOG_*` content gate to `0` and gives Grok a leader socket inside the run dir, so it never joins a leader started without these variables.
- An unknown model (`-m`) fails before any model call and stores nothing. So does an unreachable API base URL.
