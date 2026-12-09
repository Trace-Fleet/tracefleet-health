# Store Claude Code API calls

A user points Claude Code's OTLP log exporter at the collector, and every model call Claude Code makes appears as one JSON line in `calls.jsonl` with the model, outcome, timing, tokens, cost and error, and without user identity or prompt text.

## Sub-features

- `call-success` stores a `claude_code.api_request` event as an `ApiCall` with `ok: true`.
- `call-error` stores a `claude_code.api_error` event with `ok: false`, `costUsd` null, `statusCode` and `attempt` when sent, and the error capped at 500 characters.
- `call-privacy` drops `user.id`, organization and prompt text.
- `call-modes` creates the store as `600` inside a `700` folder.

## How to get to it (user POV)

- Start the collector, export `CLAUDE_CODE_ENABLE_TELEMETRY=1`, `OTEL_LOGS_EXPORTER=otlp`, `OTEL_EXPORTER_OTLP_PROTOCOL=http/json`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:<port>`, then use Claude Code.
- Read `calls.jsonl`.

## Driving it with verify-collector

Preconditions:

- A fresh launch, doctor clean.
- `claude` is signed in. `claude -p` must answer from a terminal.

- **Make a call.** Run `$V claude "$RUN"`. The output reads `claude exit 0, stdout: ok`.
- **Read the store.** Run `$V store "$RUN"`. One new line with `"source":"claude_code"`, `"provider":"anthropic"`, a `claude-haiku-*` model, `"ok":true`, numeric `durationMs`, `ttftMs`, token counts and `costUsd`, and a `req_` `requestId`. `statusCode` and `attempt` are null, because Claude Code sends neither on success. `reasoningTokens` is always null for Claude Code.
- **Privacy.** Run `jq -r 'keys|join(",")' "$RUN"/evidence/<NN>-store/calls.jsonl`. It lists only `at,attempt,cacheCreationTokens,cacheReadTokens,costUsd,durationMs,error,inputTokens,model,ok,outputTokens,provider,reasoningTokens,requestId,sessionId,source,statusCode,ttftMs`. `grep -ci -E 'user\.id|organization|<your prompt>'` on the same file prints `0`.
- **Modes.** The `store` output ends with `modes: 600 .../calls.jsonl 700 .../store`.
- **Error path.** Claude Code will not fail on demand, so post the crafted body. Run `$V post "$RUN" logs api-error-529.json` and `$V store "$RUN"`. The new line has `"ok":false`, `"statusCode":529`, `"attempt":2`, `costUsd` null, and `jq '.error|length'` prints `500`. Say in the proof that this step used a crafted body.
- **Fixture replay.** `$V post "$RUN" logs logs.json` replays a recorded Claude Code 2.1.340 session. It holds two real `api_error` records and no successes, so it adds exactly two lines, a haiku and an opus model, both `"ok":false` with `statusCode` null, `attempt` 1 and `requestId` null. `$V post "$RUN" logs api-request.documented.json` adds one `"ok":true` line with `requestId` `req_fake0000000000000001`. Use these for a fast regression check, not as the user-path proof.

## Gotchas

- Claude Code batches logs. The helper sets `OTEL_LOGS_EXPORT_INTERVAL=1000` and waits 2 seconds after exit. If `store` reports no file, run `store` again before calling it a failure.
- Your shell may already export `OTEL_*` variables, and `ops/install.sh` puts them in the `env` block of `~/.claude/settings.json`, which overrides process env. The helper passes its own values, including the logs- and metrics-specific endpoints and protocols, which beat the general endpoint, through `--settings` as well as env, so the run cannot leak to port 4318. Check it: the real store's line count does not change during a drive.
- Real `api_error` events carry `client_request_id` and no `request_id`, so `requestId` is null on errors.
- A record missing a string `model`, a numeric `duration_ms`, or a timestamp (`event.timestamp` or `timeUnixNano`) is dropped without an error: the POST still answers 200. Always confirm with `store`.
- The `600` and `700` modes are set only when the file and folder are created, and the umask can narrow them. A store path whose file already exists keeps its old mode.
- Most input is cache, so `inputTokens` can be 2 while `costUsd` is not tiny. Check `cacheReadTokens` and `cacheCreationTokens`.
