# TraceFleet Health

tracefleet-health watches the AI providers a multi-agent fleet depends on, such as Grok, Claude, Codex and Gemini, and shows when one of them degrades. It reads the OpenTelemetry traces the fleet already emits, keeps a baseline for each provider and model, and groups degraded runs into incidents.

It is a standalone app for the [Omarchy](https://omarchy.org) desktop. It does not need Grafana or Tempo. The terminal, the bar panel, and the Fleet Health window read one shared health engine. It is a sibling of [tracefleet](https://github.com/Trace-Fleet/tracefleet), which records and replays chief-of-staff to worker runs.

Status: early, and working for Claude Code, Grok Build, Antigravity CLI and Codex CLI on one machine. What works today:

- The collector stores every Claude Code, Grok Build, Antigravity CLI and Codex CLI API call it receives.
- The health engine compares each model's last 15 minutes, hour or day with the 7 days before it and rates it normal, slower than usual or failing. A model with fewer than 20 successful calls to compare with is still learning, never normal. A model with no calls in the window is idle, and a provider with calls in the last 7 days but none in the window is idle too. Not reporting means no calls in the last 7 days.
- `tracefleet-health watch` shows provider cards in the terminal, and `tracefleet-health status` prints the same health as JSON.
- `tracefleet-health usage` prints token and cost aggregation as JSON; the Fleet Health window has a Usage page for the same data.
- `tracefleet-health sessions` prints one row per agent session (vendor, model, status, tokens, cost); the Fleet Health window has a Sessions page with multi-select provider and status filters. Click a session for its call timeline (offsets, duration, tokens, cost, errors). Calls without a vendor conversation id are clustered by provider and time proximity into synthetic sessions (`anon:` ids); `--id` looks up one session including those.
- `tracefleet-health demo` replays a provider going slow and then failing, so you can watch the alerts without a real outage.
- An Omarchy bar widget shows one symbol for all providers, shaped and coloured by the worst one: a green check mark when all is normal, a hollow square while still learning, an amber triangle when slower or failing more often than usual, a red diamond when failing or very slow, and a grey ring when no provider is normal yet (idle or not reporting). A Colorblind-safe and a High contrast palette, a text scale, and an opt-in auto-hide when healthy live under **Display** in the Fleet Health window.
- Clicking the dot opens a popup with a card per provider, worst first. Each card says in a plain sentence how replies compare with normal, and the 15m, 1h and 1d toggle changes the window. Amber and red cards open with their details, what the provider's own status page says, and the names of the providers that are working normally. A status feed that fails, times out, drops mid-stream, or sends too much counts as unavailable; it does not crash or hang the health CLI. Open launches the Fleet Health window.
- When a struggling card names a healthy provider, **Switch** asks you to confirm, then writes a preferred-provider file that [tracefleet](https://github.com/Trace-Fleet/tracefleet)'s chief-of-staff reads. The switch never happens automatically, the panel only offers a provider that is normal in the window it is showing, and it never writes a preference while demo data is showing. Clear returns the chief-of-staff to its normal default. A preference older than 24 hours is stale and ignored.
- Each card on the Fleet Health Board shows the provider's quota headroom and what it is best for, and has a one-click **Use next** button that writes the same preferred-provider file. It takes a normal provider, or an idle one with calls in the last 7 days and quota to spare. A provider past 80% of a quota, slower, or failing gets an inline recommendation to switch to the healthiest provider with headroom.
- **New T3 task** on a Board card starts a new [T3 Code](https://t3.codes) thread on that provider: pick a project, write a prompt, and get the thread ID and a link. It only runs `t3 thread start`, so it never messages or interrupts an existing thread. `tracefleet-health t3-projects` and `t3-launch` do the same in the terminal. See [New T3 task](docs/t3-tasks.md).
- **Hand off / review** on a Board card passes work to that provider. **Hand off** commits a stopped T3 Code thread's unfinished work, writes a private handoff note, and starts a new thread on the same branch and folder. It refuses while any thread runs there. **Read-only review** sends a branch's diff to the provider's own CLI for a diff review, security review or second opinion, even while a thread works. `tracefleet-health t3-threads`, `t3-handoff`, `delegate-targets` and `delegate` do the same in the terminal. See [Hand off and review](docs/handoff-and-delegation.md).
- `ops/install.sh` sets up the collector as a user service, the `tracefleet-health` command, the Fleet Health launcher app, the bar widget and the Grok, Antigravity and Codex telemetry settings. `--uninstall` removes them. It installs from a clone, or from a prebuilt release bundle (`--bundle`, `--from-release`) after it checks the bundle's SHA-256. With the Arch `tracefleet-health-bin` package, `--telemetry-only` writes the agent settings without a second user-local copy.

Optional canary runs, the flight recorder, the live fleet map (`tracefleet-health fleet`) and the replay scrubber (`tracefleet-health replay`) are built. See [HANDOFF.md](HANDOFF.md) for the plan and the build order.

## Help

New here? Follow the [Quick start](docs/quick-start.md). It takes about 5 minutes.

The [help docs](docs/README.md) cover installing, reading the panel, an FAQ and troubleshooting. The [GitHub Wiki](https://github.com/Trace-Fleet/tracefleet-health/wiki) has Quick Tips for the Board's buttons and a Full Help page.

## Run

[mise](https://mise.jdx.dev/) reads [`mise.toml`](mise.toml), which pins Node 26.15.0 and pnpm 12.29.0.

```sh
mise install
pnpm install
pnpm test
```

`pnpm test` runs each workspace package's tests, the comment check tests, the docs check, and the brain-index hook test.

To install and run it on an Omarchy desktop, run `./ops/install.sh` from the repository folder (see [Getting started](docs/getting-started.md)).

Once a release is published, one command installs the prebuilt bundle without a clone or a Qt build:

```sh
curl -fsSL https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh | bash
```

No release tag has been cut yet, so this command says so and stops for now. [Packaging and releases](docs/packaging-and-releases.md) covers the SHA-256 checks, the uninstall, the Arch `tracefleet-health-bin` package in `packaging/arch/`, and the tag-triggered `.github/workflows/release.yml`.

After you install, run:

```sh
tracefleet-health watch   # provider cards in the terminal
tracefleet-health status  # the same health as JSON
fleet-health              # the Fleet Health window, also in the Omarchy app launcher
```

## Collector

The collector receives OTLP over HTTP, with JSON or protobuf bodies, on `127.0.0.1` and writes one line per AI provider call to a local JSONL file. It keeps the model, outcome, timing, tokens, cost and error. It drops user and organization identity and prompt text.

```sh
pnpm --filter @tracefleet-health/collector start
```

It listens on port 4318 and writes to `$XDG_STATE_HOME/tracefleet-health/calls.jsonl`, or `~/.local/state/tracefleet-health/calls.jsonl` if `XDG_STATE_HOME` is unset or empty. Set `TRACEFLEET_HEALTH_PORT` or `TRACEFLEET_HEALTH_STORE` to change them.

Agents send OTLP to the fanout relay at `http://127.0.0.1:4320`. The relay copies each signal to this collector on `4318` and to Grafana on `14318`. Pointing an agent at `4318` skips Grafana.

Point Claude Code at the relay:

```sh
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1
export OTEL_LOGS_EXPORTER=otlp
export OTEL_TRACES_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/json
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4320
```

Traces need both `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1` and `OTEL_TRACES_EXPORTER=otlp`. Hosts that spawn Claude (including T3) must set those in the process environment; `~/.claude/settings.json` alone is not enough when the host already exports other `OTEL_*` vars.

Any other content type gets status 415. The collector does not accept gRPC.

Point Grok Build at the relay. Grok sends protobuf only:

```sh
export GROK_EXTERNAL_OTEL=1
export OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4320
```

Point Antigravity CLI at the relay:

```sh
export ANTIGRAVITY_OTEL_ENABLED=1
export ANTIGRAVITY_OTEL_LOGS_EXPORTER=otlp
export ANTIGRAVITY_OTEL_TRACES_EXPORTER=otlp
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4320
```

Claude Code calls are stored with provider `anthropic`, Grok calls with `xai` and Antigravity calls with `google`. Antigravity calls show on the Gemini card. Codex calls are stored from `codex.sse_event` logs with provider `openai`, including token counts for the Usage view.

The Usage view leads with that total, a vendor chart, token totals, a stacked cost-by-type bar, and a model or hour breakdown. Clicking a chart bar opens its session in the timeline; a bar with several sessions opens a picker sorted by the active metric. The Sessions view is a fixed table: provider, model, status, start, duration, tokens, cost, and errors. Labels use a theme color that stays readable on the active background. The Usage view prices tokens from `packages/health/src/pricing.js` (not tool-reported `costUsd`). How those dollars appear depends on each provider's **billing mode**: `plan` (subscription tier and limit bars first; API-equivalent only as a secondary note), `api` (pay-per-call spend), `prepaid`, or `local` (no cost). Modes are auto-detected from Omarchy `tierLabel` and can be overridden in `$XDG_CONFIG_HOME/tracefleet-health/billing.json`. Rates are keyed by the exact model id the collector stores (for example `grok-4.7`, `claude-opus-5-5`, `gemini-4-neon`). Vendor pages are listed in `PRICING.sources`. Models or cache fields the vendor page does not list stay out of the table and show as unpriced. `grok-4.7` uses xAI long-context rates when the prompt is at least 200k tokens.

Vendor limits prefer Omarchy usage JSON under `$XDG_STATE_HOME/omarchy/agents/usage/`. When a record is missing, empty, stale, or waiting for auth, TraceFleet uses its own read-only fallbacks (Codex session rollouts on disk; Claude/Grok/Grok Bot HTTP usage with locally stored credentials or the Cursor keyring). Limit rows record their `source` (`omarchy`, `tracefleet`, or `local`) for the Limits panel.

Point Codex CLI at the relay in `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`):

```toml
[otel]
log_user_prompt = false
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/logs", protocol = "binary" } }
trace_exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/traces", protocol = "binary" } }
```

`ops/install.sh` makes this permanent: it puts the Grok settings under `[telemetry]` in `~/.grok/config.toml` (or `$GROK_HOME/config.toml`), with every content gate off, and `--uninstall` removes only those keys. Environment variables still win over the file. Every agent endpoint comes from one `AGENT_INGEST` value (`http://127.0.0.1:4320`).

It does the same for Codex: `log_user_prompt`, `trace_exporter`, and (when missing) the logs `exporter` go into `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`), unless that folder is missing. An existing logs `exporter` is left alone (inline or dotted). Uninstall removes the managed `exporter` only when it matches the fanout value this installer writes.

Antigravity has no settings file for telemetry, so `ops/install.sh` puts its variables in `~/.config/uwsm/env.d/50-tracefleet-health`, which Omarchy reads at login. `--uninstall` removes that file.

## How it fits together

```mermaid
flowchart LR
  grok["Grok Build"] --> relay
  claude["Claude Code"] --> relay
  codex["Codex, over Tailscale"] --> relay
  gemini["Antigravity CLI"] --> relay
  relay["Fanout relay :4320"] --> collector
  relay --> grafana["Grafana :14318"]
  collector["Collector :4318"] --> store["Local span store"]
  store --> engine["Health engine: baselines, incidents, routing, flight recorder"]
  canaries["Canaries and provider status feeds"] --> engine
  engine --> tui["Terminal app"]
  engine --> window["Fleet Health window"]
  engine --> hooks["Waybar, Mako, Walker"]
  engine --> briefing["Morning briefing"]
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Work lands through pull requests to `main` behind the merge gate described there. Copied files and prior art are recorded in [NOTICE.md](NOTICE.md).

Roadmap and status are tracked in [Issues](https://github.com/Trace-Fleet/tracefleet-health/issues), [Discussions](https://github.com/Trace-Fleet/tracefleet-health/discussions) and the [Wiki](https://github.com/Trace-Fleet/tracefleet-health/wiki).

## Security

See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
