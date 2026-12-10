# Store Antigravity API calls

A user turns on Antigravity CLI's OpenTelemetry export and points it at the collector, and every model call `agy` makes appears as one JSON line in `calls.jsonl` with provider `google`, the model, timing and tokens, and without prompt text.

## Sub-features

- `antigravity-call-success` stores an `antigravity.gen_ai.usage` event as an `ApiCall` with `source` `antigravity`, `provider` `google`, `ok: true`, and `durationMs` from first token time plus streaming time. `costUsd`, `attempt` and `statusCode` are always null.
- `antigravity-call-error` stores the same event with `ok: false` when it carries `error.type`, which becomes `error`. `durationMs` and `ttftMs` are null.
- `antigravity-model-name` stores a failure under the model name an earlier success gave its placeholder, or under the placeholder when there was no success since the collector started.

## How to get to it (user POV)

- Start the collector, export `ANTIGRAVITY_OTEL_ENABLED=1`, `ANTIGRAVITY_OTEL_LOGS_EXPORTER=otlp` and `ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:<port>`, then use `agy`.
- Read `calls.jsonl`.

## Driving it with verify-collector

Preconditions:

- A fresh launch, doctor clean.
- `agy` is signed in. `agy models` lists models.

- **Make a call.** Run `$V antigravity "$RUN"`. The output reads `agy exit 0, stdout: ok`.
- **Read the store.** Run `$V store "$RUN"`. One new line with `"source":"antigravity"`, `"provider":"google"`, a `gemini-*` model, `"ok":true`, numeric `durationMs`, `ttftMs` and token counts, a `sessionId` and a `requestId`.
- **Error path.** Run `$V post "$RUN" logs packages/collector/test/fixtures/antigravity-1.5.27/logs-error.json` and `$V store "$RUN"`. It replays a real failed call. The new line has `"ok":false`, `"error":"generator_error"`, `"durationMs":null`, and the same model as the call above. Say in the proof that this step replayed a capture.
- **Placeholder.** On a fresh launch, post `logs-error.json` first. The line's model is `MODEL_PLACEHOLDER_M534`.

## Gotchas

- An unknown model fails before any model call and stores nothing.
- `$V antigravity` turns traces off. The collector would accept and ignore them.
