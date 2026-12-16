# OTLP fanout relay

Agents and `ops/install.sh` send OTLP to the fanout relay at `http://127.0.0.1:4320`. The relay copies each signal to:

- TraceFleet collector: `127.0.0.1:4318`
- Grafana: `127.0.0.1:14318`

Sending an agent straight to `4318` skips Grafana. Only the relay should talk to the collector port.

In `ops/install.sh`, `AGENT_INGEST` is the single named agent endpoint (`http://127.0.0.1:4320`). `COLLECTOR_PORT` stays `4318` for the collector unit. Sandboxed tests fail if any *managed* agent endpoint is written with port `4318`. An existing Codex logs `exporter` on `4318` is left alone by design; the fanout guard only rejects managed keys such as `trace_exporter`, Claude `OTEL_*ENDPOINT` values, Grok `otel_endpoint`, and Antigravity `ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT`.
