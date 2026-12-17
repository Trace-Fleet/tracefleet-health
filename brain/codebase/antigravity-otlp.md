# Antigravity CLI OTLP Telemetry

- Antigravity CLI 1.5.27 (`agy`) is Google's CLI on this machine. Gemini CLI is not installed.
- It exports `http/protobuf` by default and `http/json` on request. It is set up by `ANTIGRAVITY_OTEL_*` environment variables only: `--settings` rejects an `env` key, and a project `.env` file is not read.
- `ANTIGRAVITY_OTEL_ENABLED=1` turns on logs and traces. `ANTIGRAVITY_OTEL_TRACES_EXPORTER=none` turns traces off. `ops/install.sh` writes `ANTIGRAVITY_OTEL_TRACES_EXPORTER=otlp` to the uwsm env so spans reach Tempo via the fanout relay (`:4320`); TraceFleet health still reads `antigravity.gen_ai.usage` logs only. `verify-collector` forces `none` on purpose so its isolated collector is not exercised as a Tempo path.
- The event name is the log record's body. `antigravity.gen_ai.usage` is the one event per model call, for successes and failures. The others are `antigravity.step.completed`, `antigravity.tool.execution`, `antigravity.hook` and `antigravity.execution.completed`.
- There is no total duration on the event. First token time plus streaming time matched the trace span (3614 ms) exactly on a real call. Every attribute number arrives as a string.
- `error.type` is present only on a failure. A failure reports zero for the first token time and the tokens, and no duration, so `durationMs` is `null`.
- A failure reports a placeholder such as `MODEL_PLACEHOLDER_M534` for both the request and the response model. A success reports the placeholder as the request model and the real name as the response model. The collector remembers that pair while it runs. A failure before the first success is stored under the placeholder.
- No cost is reported on this account. Prompt and reply text was not in the events.
- `agy` also serves Claude models. Their calls are stored with provider `google` too, because Google answers them.
- To capture a failed call, cut the connection to `daily-cloudcode-pa.googleapis.com` after the request body starts. An unknown model fails before any call and sends no event.
- Related: [[codebase/api-call]], [[codebase/grok-otlp]]
