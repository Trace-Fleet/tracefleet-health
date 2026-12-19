# tracefleet-health — Handoff
Owner: Ryan · Started 2026-12-08
Source of truth: Git. This file is a plan in the repository, not a second store.

## Goal
Spot when an AI provider the fleet depends on degrades, explain each incident, and show it in a standalone Omarchy app that needs no Grafana or Tempo.

## Decisions
- Standalone Omarchy app. The terminal, the bar panel, and the Fleet Health window in `apps/fleet-health` read one shared health engine, so nothing is built twice.
- First providers: Grok and Claude. Then Codex (OpenAI, on the Lenovo) and Gemini (on the desktop).
- Same standing rules as tracefleet: see `brain/standing-rules.md`, the comment ban, a regression test with every fix, and the merge gate in `CONTRIBUTING.md`.

## Build order
1. Repository, rules, CI and merge gate. Done. Workflow lint (`actionlint` + offline `zizmor`) runs on every PR and push to `main` via `.github/workflows/workflow-lint.yml`; see `CONTRIBUTING.md`.
2. Collector and normaliser: receive OTLP over HTTP and map each tool's records onto one API call record. Done for Claude Code (#1) and Grok Build (#6).
3. Baselines per provider and model, and an Omarchy bar dot. Done (#5).
4. Terminal app: provider cards and incidents. Done (#5).
5. Fleet Health Usage view (cost, tokens, limits). Done (#21).
6. Fleet Health Session list view (one row per agent session across vendors). Done (#26).
7. Fleet Health Session timeline (click a session for its waterfall). In progress (#36).
8. Health panel: a single bar dot, provider cards, and each provider's own status note. Done. Failing rows, cards, and status notes are highlighted in warning (amber) or urgent (red) colours. The shared engine (`packages/health/src/view.js`) decides the severity, and the Omarchy QML paints it with a contrast check (see `brain/codebase/failure-highlight.md`).
9. Codex and Gemini polish, canary runs, and the flight recorder. Done. Gemini CLI telemetry is installed and normalised from documented event shapes (`brain/codebase/gemini-cli-otlp.md`). Codex treats `exporter = "none"` as absent, so the fanout exporter is installed. Canary runs are opt-in, budgeted and recorded as `canary` rows (`docs/canary.md`). The collector's flight recorder freezes scrubbed snapshots at mode `0600` (`docs/flight-recorder.md`). Open items: Gemini fixtures are documented, not captured from a live CLI; the local Codex is 0.179.0 and fixtures cover 0.175.0 and 0.177.4; `trace_exporter` is not in the Codex docs read for this step; canary spend is not in Usage.
10. Live fleet map and replay scrubber. Done. `tracefleet-health fleet` (text, `--json`, `--watch`) and `tracefleet-health replay` (JSON, `--text`) read one engine, and the Fleet Health window has a Fleet tab and a Replay tab. Replay scrubs the store and the flight-recorder snapshots, by window or by incident. Prior art was evaluated in `NOTICE.md`. See `docs/fleet-map.md`.

## Health signals
- Latency and time to first token per model.
- Errors, rate limits and retries.
- Tool-call success and tokens per finished task.
- Canary runs: one small fixed prompt per provider on a schedule.
- Provider status feeds: Anthropic, xAI, OpenAI, Google.

## Making sense of it
- Provider scorecard: speed, reliability, cost per finished task, tool success.
- Incident grouping with before and after comparison.
- Fallback hints for the chief-of-staff, traced as decisions. Confirmed Switch writes `preferred-provider.json`; see `docs/preferred-provider.md`.
- Detection of quiet model swaps behind an unchanged name.
- Cost burned per incident.
- Usage billing modes + API-equivalent pricing: `packages/health/src/billing.js` and `pricing.js` price stored model ids from vendor pages in `PRICING.sources` (Claude, OpenAI, xAI, Gemini). Plan mode keeps dollars secondary. Never guess a missing model or cache rate. Limits: Omarchy-first with TraceFleet read-only fallbacks in `limits-fallback.js`.

## Bigger ideas
- Decision quality: did the chief-of-staff pick the right worker the first time?
- Replay with another model: fork a run at any step, pin tools to their recorded results, compare the two trees, and batch the same step across providers.
- Flight recorder: an always-on ring buffer of recent spans, frozen by a crash, error spike, red provider, token burn or hotkey, with prompts scrubbed and files mode 0600.
- Cost-aware routing: task classes, learned best fit, advice before autopilot, never route to an amber or red provider, a savings ledger.
- Budget guardrails, prompt drift tracking, tool trust scores, a morning fleet weather briefing, opt-in community benchmarks.

## Getting traces in
- Gemini CLI: `~/.gemini/settings.json` telemetry block with `enabled`, `target: local`, `otlpEndpoint` and `otlpProtocol: http`. The default protocol is gRPC, so set it. `ops/install.sh` writes it (fanout `:4320`, `logPrompts: false`) and skips when `~/.gemini` is absent.
- Agents (Claude, Grok, Antigravity, Codex) send OTLP to the fanout relay at `http://127.0.0.1:4320`. Only the relay talks to the collector on `4318` (and Grafana on `14318`). See `brain/codebase/otlp-fanout.md`.
- Codex: `ops/install.sh` writes `log_user_prompt = false`, a one-line `trace_exporter`, and a logs `exporter` under `[otel]` when it is absent or `none` in `~/.codex/config.toml` (fanout `:4320`, `protocol = "binary"`). Dotted tables such as `[otel.trace_exporter.otlp-http]` must be converted first or install aborts. An existing logs `exporter` is left alone (including `[otel.exporter.otlp-http]`), and uninstall only removes `exporter` when it matches ours. Fleet Health stores Codex calls (with tokens) from `codex.sse_event` logs, not from sampling spans; send/reply pairing keeps early warm-ups and earlier in-flight sends.
- Check both against each tool's current documentation before relying on them.

## Risks
- Baselines raise false alarms until they have about a week of data.
- Canary runs spend tokens on every check.
- The Lenovo and desktop clocks must agree for span ordering.
- Prompts stay scrubbed, and prompt logging stays off in every CLI.
- Each CLI's telemetry format changes; pin a fixture test per version.

## Prior art to evaluate
Evaluated for step 10 and recorded in the table in `NOTICE.md`. Every decision is ideas only or not adopted, and no code is copied.
- otel-tui (terminal OpenTelemetry viewer), otelite and otel-desktop-viewer (single-binary receivers), otel-viewer (collector, DuckDB and UI in one Tauri window).
- ArgusLM and llmprobe (synthetic provider probes).
- agent-observability (record once, replay offline).
- ai-usagebar, clauchy, waybar-ai-usage (Waybar modules and Omarchy installers).
