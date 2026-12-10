# Store Codex API calls

A user points Codex CLI's `[otel]` exporter at the collector, and every model call Codex makes appears as one JSON line in `calls.jsonl` with provider `openai`, the model, timing and tokens, and without identity, prompt or tool text.

## Sub-features

- `codex-call-success` stores a `codex.sse_event` reply as an `ApiCall` with `source` `codex`, `provider` `openai`, `ok: true`, and `durationMs` from when its request was sent. `costUsd`, `requestId`, `attempt` and `statusCode` are null.
- `codex-call-error` stores a reply that carries `error.message`, or a failed HTTPS request to `/responses`, with `ok: false`.
- `codex-warm-up` stores nothing for the request that warms up a session.
- `codex-privacy` drops `user.email`, `user.account_id`, and tool arguments and output.

## How to get to it (user POV)

- Start the collector, put the `[otel]` keys from the README in `~/.codex/config.toml` with the collector's port, then use `codex`.
- Read `calls.jsonl`.

## Driving it with verify-collector

Preconditions:

- A fresh launch, doctor clean.
- `codex login status` says it is logged in.

- **Make a call.** Run `$V codex "$RUN"`. The output reads `codex exit 0, stdout: ok`.
- **Read the store.** Run `$V store "$RUN"`. Exactly one new line with `"source":"codex"`, `"provider":"openai"`, a `gpt-*` model, `"ok":true`, `durationMs` at least `ttftMs`, token counts and a `sessionId`.
- **Error path.** Run `$V post "$RUN" logs packages/collector/test/fixtures/codex-0.175.0/dropped.json` and `$V store "$RUN"`. It replays a real reply that dropped partway. Three new lines have `"ok":false`. Say in the proof that this step replayed a capture.
- **Privacy.** `grep -ciE 'email|account|arguments|prompt'` on the store snapshot prints `0`.

## Gotchas

- A reply whose request was sent before the collector started is not stored, because its duration is unknown.
- Codex sends its last events as it exits.
