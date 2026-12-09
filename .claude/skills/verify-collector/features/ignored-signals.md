# Accept metrics and traces without storing

Claude Code also exports metrics, and other tools export traces. The collector answers 200 to both so the exporters stay quiet, and stores nothing from them.

## Sub-features

- `metrics-accepted` answers 200 `{}` on `/v1/metrics` and writes nothing.
- `traces-accepted` answers 200 `{}` on `/v1/traces` and writes nothing.
- Any valid JSON is accepted here. The body does not have to be OTLP.

## How to get to it (user POV)

- Set `OTEL_METRICS_EXPORTER=otlp` alongside the logs exporter.

## Driving it with verify-collector

Preconditions:

- A fresh launch, doctor clean.

- **Real metrics.** Run `$V claude "$RUN"`. The helper exports metrics too. `stderr.txt` in its evidence folder holds no export error.
- **Metrics fixture.** Run `$V post "$RUN" metrics metrics.json`. Output `status 200` and `response {}`.
- **Traces.** Run `printf '{}' > "$RUN/empty.json"` then `$V post "$RUN" traces "$RUN/empty.json"`. Output `status 200`.
- **Protobuf.** Run `$V post "$RUN" traces metrics.json application/x-protobuf`. Output `status 415`, the same protocol hint as on logs.
- **Nothing stored from them.** Run `$V store "$RUN"`. The only lines are the `api_request` lines from the Claude Code run. On a fresh launch with only the two posts, `store` prints `store file does not exist`.

## Gotchas

- Bad JSON on these paths still answers 400, and a non-JSON content type answers 415. Only valid JSON is ignored.
