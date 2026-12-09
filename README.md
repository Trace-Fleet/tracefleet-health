# tracefleet-health

tracefleet-health watches the AI providers a multi-agent fleet depends on, such as Grok, Claude, Codex and Gemini, and shows when one of them degrades. It reads the OpenTelemetry traces the fleet already emits, keeps a baseline for each provider and model, and groups degraded runs into incidents.

It is a standalone app for the [Omarchy](https://omarchy.org) desktop. It does not need Grafana or Tempo. A terminal app comes first, then a Tauri desktop app, and both read one shared health engine. It is a sibling of [tracefleet](https://github.com/Trace-Fleet/tracefleet), which records and replays chief-of-staff to worker runs.

Status: scaffold only. There is no application code yet. See [HANDOFF.md](HANDOFF.md) for the plan and the build order.

## Run

[mise](https://mise.jdx.dev/) reads [`mise.toml`](mise.toml), which pins Node 26.14.0 and pnpm 12.26.0.

```sh
mise install
pnpm install
pnpm test
```

`pnpm test` runs each workspace package's tests, the comment check tests, the docs check, and the brain-index hook test.

## Collector

The collector receives OTLP over HTTP, with JSON or protobuf bodies, on `127.0.0.1` and writes one line per AI provider call to a local JSONL file. It keeps the model, outcome, timing, tokens, cost and error. It drops user and organization identity and prompt text.

```sh
pnpm --filter @tracefleet-health/collector start
```

It listens on port 4318 and writes to `$XDG_STATE_HOME/tracefleet-health/calls.jsonl`, or `~/.local/state/tracefleet-health/calls.jsonl` if `XDG_STATE_HOME` is unset or empty. Set `TRACEFLEET_HEALTH_PORT` or `TRACEFLEET_HEALTH_STORE` to change them.

Point Claude Code at it:

```sh
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/json
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
```

Any other content type gets status 415. The collector does not accept gRPC.

Point Grok Build at it. Grok sends protobuf only:

```sh
export GROK_EXTERNAL_OTEL=1
export OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
```

Claude Code calls are stored with provider `anthropic` and Grok calls with provider `xai`.

`ops/install.sh` makes this permanent: it puts the Grok settings under `[telemetry]` in `~/.grok/config.toml` (or `$GROK_HOME/config.toml`), with every content gate off, and `--uninstall` removes only those keys. Environment variables still win over the file.

## How it fits together

```mermaid
flowchart LR
  grok["Grok Build"] --> collector
  claude["Claude Code"] --> collector
  codex["Codex, over Tailscale"] --> collector
  gemini["Gemini CLI"] --> collector
  collector["Collector and normaliser: OTLP in, GenAI span names out"] --> store["Local span store"]
  store --> engine["Health engine: baselines, incidents, routing, flight recorder"]
  canaries["Canaries and provider status feeds"] --> engine
  engine --> tui["Terminal app"]
  engine --> tauri["Tauri desktop app"]
  engine --> hooks["Waybar, Mako, Walker"]
  engine --> briefing["Morning briefing"]
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Work lands through pull requests to `main` behind the merge gate described there. Copied files and prior art are recorded in [NOTICE.md](NOTICE.md).

## Security

See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
