# TraceFleet Health

**TraceFleet Health** watches the AI providers a multi-agent fleet depends on (Grok, Claude, Codex, Gemini), reads their OpenTelemetry traces locally, keeps a rolling baseline per provider and model, and groups degraded runs into actionable incidents. It is a standalone Omarchy desktop app and panel plugin, and a sibling of [Trace-Fleet/tracefleet](https://github.com/Trace-Fleet/tracefleet).

## Help

- [Quick Start](https://github.com/Trace-Fleet/tracefleet-health/wiki/Quick-Start): from install to the Fleet Health window in 5 minutes.
- [Packaging and releases](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/packaging-and-releases.md): install a prebuilt release bundle with one command, or build the Arch package.
- [Quick Tips](https://github.com/Trace-Fleet/tracefleet-health/wiki/Quick-Tips): what each Board button does, and how to read a card.
- [Full Help](https://github.com/Trace-Fleet/tracefleet-health/wiki/Full-Help): preferred provider, T3 tasks, handoffs, reviews, quotas, status feeds, and troubleshooting.

## Architecture

- **Collector (`tracefleet-health-collector.service`):** Local systemd user service listening on `127.0.0.1:4318` (with fanout on `:4320`), recording spans, token usage, latency, and errors locally.
- **Omarchy Bar Plugin (`tracefleet.health`):** Lightweight status dot and provider popup in the Omarchy bar with one-click provider switching (`Switch` writes the shared preferred-provider file).
- **Fleet Health Window (`~/.local/bin/fleet-health`):** Standalone Qt6/QML desktop app styled strictly within Omarchy palette and WCAG AA (>= 4.5:1) contrast guardrails across all 24 official Omarchy themes plus Matte Black.

## Window Tabs

- **Board:** Live provider health overview, incidents, and status indicators. Provider cards show **Idle** (calls in the last 7 days but none in the active window) separately from **Not reporting** (no calls in the last 7 days). A model with no calls in the window is idle even when its 7-day baseline is small, and a card takes its lead from its most severe model, with a normal model outranking a still-learning one, so stale low-volume models (for example `fanout-test-model`) no longer hide an active healthy model ([PR #67](https://github.com/Trace-Fleet/tracefleet-health/pull/67)). Each card also shows a **headroom cue** (the fullest of its session, weekly and monthly quotas read together with its health, for example "Underused · 64% of weekly quota left") and a short **best-fit role hint** (Claude: UI & architecture, Codex: implementation & tests, Grok: security & review, Gemini: large-context research). A one-click **Use next** button writes the same preferred-provider file as Switch, and the chosen card shows **✓ Next up**. Use next accepts normal providers and idle providers with calls in the last 7 days and less than 80% of every reported quota used; it still refuses slower, failing, still-learning and not reporting providers, and demo data. From 80% of a quota, or when a provider is slower or failing, its card recommends the healthiest provider with headroom, and Switch on that card goes there ([PR #69](https://github.com/Trace-Fleet/tracefleet-health/pull/69), closes [#63](https://github.com/Trace-Fleet/tracefleet-health/issues/63)). Each card also has a **New T3 task** button that opens a keyboard-accessible composer pinned to that card's provider and its T3 model: pick one of T3 Code's active projects, write a prompt, and start. It only runs `t3 thread start`, so it creates a brand-new T3 thread pinned to that provider and never sends a message to, changes, or stops an existing thread. The prompt goes over stdin and `t3` is run with an argument list, never through a shell. On success the composer shows the new thread ID with **Open in T3** (only for an `http`/`https` address on this machine) and **Copy thread ID**; Esc closes it and keeps the draft ([PR #70](https://github.com/Trace-Fleet/tracefleet-health/pull/70), closes [#64](https://github.com/Trace-Fleet/tracefleet-health/issues/64)). Each card also has a **Hand off / review** button that opens a dialog with two tabs pinned to that card's provider. **Hand off** moves a stopped T3 thread's work to that provider on the same branch and in the same folder: it refuses while any thread is running in that worktree (or will resume there by itself), commits the unfinished work as one checkpoint commit, writes a private handoff note, and starts the new thread there. **Read-only review** sends the branch diff as text to the provider's own CLI, which runs in an empty folder without tools, so it can run while a thread works. A review stops after 10 minutes, or when you close the Fleet Health window, which also stops the review CLI and the processes it started. Closing only the dialog leaves it running. A handoff under way still finishes. If no base branch can be found, the review says that only uncommitted changes were reviewed ([PR #71](https://github.com/Trace-Fleet/tracefleet-health/pull/71), closes [#65](https://github.com/Trace-Fleet/tracefleet-health/issues/65)).
- **Usage:** Per-provider cost, token, and plan-limit tracking with shared tabular column widths across provider summary rows. Bars on the Usage chart are clickable:
  - A bar covering **1 session** jumps straight to that session's timeline on the **Sessions** tab.
  - A bar covering **multiple sessions** opens a compact Omarchy-styled session picker popover sorted by the active metric (cost or tokens), with full keyboard navigation (`Left`/`Right`, `Up`/`Down`, `Enter`/`Space`, `Esc`).
  - Empty bars remain non-clickable.
- **Sessions:** Per-session call list and waterfall timeline with fixed-width tabular columns for provider, model, status, start time, duration, tokens, cost, and errors. The **Provider** and **Status** filters are multi-select: each opens a compact Omarchy-styled menu that stays open while you toggle rows (for example `Running` + `Stuck`), an **All providers** / **All statuses** row clears the selection, and the button label reads the All label, the one selected name, the joined names when they fit, or "N selected". The menus support full keyboard navigation and dismissal, and `tracefleet-health sessions --provider` / `--status` accept comma-separated lists ([PR #66](https://github.com/Trace-Fleet/tracefleet-health/pull/66)). The time range stays single-select.
- **Fleet:** Stable provider ordering (`Claude`, `Grok`, `Codex`, `Gemini`, then any others by id) with equal-width 6-column metric grids across time windows. It uses the same Idle / Not reporting split as the Board.
- **Replay:** Fleet-incident scrubber and replay view.
- **Layout:** All five tabs share `PageScrollView` with reserved vertical/horizontal scrollbar gutters and a consistent 24 px page frame.

## Recently Shipped

- [PR #71](https://github.com/Trace-Fleet/tracefleet-health/pull/71) (`ecc07eb`, closes [#65](https://github.com/Trace-Fleet/tracefleet-health/issues/65)): **Hand off / review** on provider cards, with checkpoint-and-handoff of a stopped T3 thread to another provider in the same worktree and read-only mid-flight reviews by an underused provider's CLI.
- [PR #70](https://github.com/Trace-Fleet/tracefleet-health/pull/70) (`30a0809`, closes [#64](https://github.com/Trace-Fleet/tracefleet-health/issues/64)): safe **New T3 task** launcher on provider cards with a project picker and prompt composer that starts a brand-new `t3 thread start` pinned to the card's provider without touching active threads.
- [PR #69](https://github.com/Trace-Fleet/tracefleet-health/pull/69) (`1d300a2`, closes [#63](https://github.com/Trace-Fleet/tracefleet-health/issues/63)): provider card headroom cues, best-fit role hints, one-click Use next routing, and switch recommendations from 80% quota or when a provider degrades.
- [PR #68](https://github.com/Trace-Fleet/tracefleet-health/pull/68) (`579114b`): cleared the 9 repo-sec-check baseline findings.
- [PR #66](https://github.com/Trace-Fleet/tracefleet-health/pull/66) (`cade701`): multi-select Provider and Status filters on Sessions.
- [PR #67](https://github.com/Trace-Fleet/tracefleet-health/pull/67) (`074ae14`): low-volume models no longer hide provider cards; Idle split from Not reporting.
- [PR #59](https://github.com/Trace-Fleet/tracefleet-health/pull/59) (`4e11815`): clickable Usage bars that jump to their sessions.
- [PR #58](https://github.com/Trace-Fleet/tracefleet-health/pull/58) (`882b745`): Fleet Health layout polish.

## Documentation & Links

- [Repository README](https://github.com/Trace-Fleet/tracefleet-health/blob/main/README.md)
- [Docs Index (`docs/README.md`)](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/README.md)
- [Getting Started](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/getting-started.md)
- [Packaging and releases (`docs/packaging-and-releases.md`)](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/packaging-and-releases.md): one-command install from a SHA-256-checked release bundle, the Arch `tracefleet-health-bin` package, and the release workflow. No release has been published yet.
- [Reading the Panel](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/reading-the-panel.md)
- [New T3 task (`docs/t3-tasks.md`)](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/t3-tasks.md)
- [Hand off and review (`docs/handoff-and-delegation.md`)](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/handoff-and-delegation.md)
- [Fleet Map & Replay](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/fleet-map.md)
- [FAQ](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/faq.md)
- [Troubleshooting](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/troubleshooting.md)
- [CHANGELOG](https://github.com/Trace-Fleet/tracefleet-health/blob/main/CHANGELOG.md)
- [Trace-Fleet Project Board](https://github.com/orgs/Trace-Fleet/projects/1)
- [Latest Update Announcement (Discussion #60)](https://github.com/Trace-Fleet/tracefleet-health/discussions/60)
