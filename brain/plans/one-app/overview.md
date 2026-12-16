# One app

Back to [[plans/index]].

## Context

Tracefleet is two repos and four surfaces for one operator. `Trace-Fleet/tracefleet-health` receives OTLP on `127.0.0.1:4318`, writes `calls.jsonl`, and draws the Omarchy bar dot. `Trace-Fleet/tracefleet` rebuilds a chief-of-staff → worker → chat → tool tree from Grok logs and shows it in Grafana on port 3001, plus a loopback page from `pnpm live` (port 8790). Tempo intake is `127.0.0.1:4319` on purpose, so it does not take the health collector's port.

The live machine already sends Claude Code to the health collector. Tracefleet's own handoff says multi-agent ingest is not started and must not be started there. The health collector is the pipe that is on. The spine is the only code that can show a run.

## Scope

In: one Omarchy application. The bar dot opens one window over one local store. That window has a provider board and, for a Grok run, the span tree.

Out: a new GitHub repo, a Tauri app beside the plugin, Grafana as the product UI, canaries, a hosted account, and folding the two git repos together in the first phases.

## Constraints

- Local only. Prompts stay scrubbed. Files that hold runs stay mode `0600`.
- One listener for fleet telemetry: the health collector on 4318. Tempo remains an optional export.
- Two health clocks already exist. The health engine uses a 7-day baseline (`packages/health/src/engine.js`). The spine uses a 60-second burst (`packages/otel-spine/src/degrade.js`). The board keeps the 7-day baseline. The 60-second watch belongs on a single run, not on the provider card.
- Grok TTFT is per turn and has no request id (`brain/codebase/grok-otlp.md`). Do not stuff that metric into the per-call rule.
- Tracefleet HANDOFF forbids starting Claude, Codex, and Antigravity ingest inside that repo. The one app may show those providers' call health now, and a span tree only where the spine already knows the events (Grok).

## Alternatives

1. New repo `tracefleet-app` that shells both. Rejected. Both remotes exist, both are pre-1.0, and a third tree would be another collector.
2. Move the product into tracefleet and retire health. Rejected for now. Health owns the live port, the bar, and the Claude path. Tracefleet's UI is Grafana plus `pnpm live`.
3. Chosen. The app stays in tracefleet-health. The spine stays the replay engine in tracefleet until a Grok tree renders in the same window. Then delete the duplicate surface, not before.

## What the other apps are for

Copied as interaction ideas only. No code, until `NOTICE.md` records the snapshot and the license.

- otelite: one local page of TTFT, error class, tool success, cache hit rate, and a silent model rename, from the same store as the traces. https://github.com/planetf1/otelite
- LangSmith: read the run as a trajectory, then open one tool or model step. https://docs.langchain.com/langsmith/view-traces
- Grafana Tempo: minimap and the critical path on the span bar. https://grafana.com/docs/grafana/latest/explore/trace-integration/
- W&B Weave: next sibling, next same operation, up the stack. Offline. https://docs.coreweave.com/weave/guides/tracking/trace-tree
- clauchy: the dot opens this app, and a plan window can sit beside a card. Quota reads use the network. They are not canaries. https://github.com/jesusrobot0/clauchy
- llmprobe: a probe only when the real baseline is idle, scored against our own p50. Token spend. Off. https://github.com/Jwrede/llmprobe

Leave behind: cloud workspaces, gateways, Docker and Postgres, a SQL console, one Waybar module per vendor, and a second TUI.

## The app

- Dot: worst provider, as today. It stays a bar widget.
- Window: the Omarchy app in `apps/fleet-health`. `ops/install.sh` builds it and installs `fleet-health.desktop` into Super+Space from the checkout it is run in. The window reads `tracefleet-health status`. The bar popup keeps the 15m / 1h / 1d cards, and its Open button launches this same app.
- Store: keep `calls.jsonl`. Add a scrubbed `events.jsonl` for events the collector already sees and drops (`grok_code.tool_result`, and the other non-call logs). Derive the board from calls. Derive the tree from events. Delete the split only after both views read one log.
- Debug: `tracefleet-health watch` prints the same board. It is not a second product.

## Applicable skills

`architect`, `principle-redesign-from-first-principles`, `principle-subtract-before-you-add`, `principle-experience-first`, `verify-collector`, `omarchy-make-app` (the window is the installed `fleet-health` app).

## Phases

- [[plans/one-app/phase-1-events]]
- [[plans/one-app/phase-2-window]]
- [[plans/one-app/phase-3-board]]
- [[plans/one-app/phase-4-tree]]

Later, not scheduled: critical-path highlight, Weave-style scrubbers, plan-window quota, idle probes.

## Verification

`pnpm test` in this repo after each phase. Collector changes also go through `.claude/skills/verify-collector`. A window change is exercised from the bar dot, not from a screenshot of the QML file.
