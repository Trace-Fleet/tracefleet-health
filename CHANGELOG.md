# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

There are no release tags. Everything below is unreleased.

## Unreleased

### Added

- Live fleet map: `tracefleet-health fleet` prints each provider's state, calls, failures, typical and slow replies, active sessions and last seen, then the running and stuck sessions and the twelve latest calls. `--json` prints the same model, `--watch` redraws it, and `--window` picks 15m, 1h or 1d. It reads the same engine as the bar dot and the provider cards. See `docs/fleet-map.md`.
- Replay scrubber: `tracefleet-health replay` reconstructs the fleet map at any time, cursor or flight-recorder incident over the store and the snapshots, merged and ordered so the same history always gives the same map. `--text` draws it. Out-of-range cursors exit with code 1.
- Fleet Health window: a Fleet tab (`F`) with the live map, and a Replay tab (`R`) with a scrubber, Earlier and Later, the Left and Right arrow keys, Live, an incident picker and a window picker. Its text is checked at 4.5:1 or better against each of the 24 official Omarchy themes and Matte Black.
- Prior-art evaluation for the fleet map and replay, recorded in `NOTICE.md`: ten projects with their license, the snapshot read and the decision. Every decision is ideas only or not adopted, so no code is copied.
- Flight recorder in the collector: an always-on, 500-call in-memory buffer that freezes a scrubbed snapshot to disk on a crash, an error spike, a provider turning red, a token burn, or `SIGUSR2`. Snapshots are written atomically, mode `0600` in a `0700` folder, with the newest 20 kept. `tracefleet-health flight` lists them. See `docs/flight-recorder.md`.
- Canary runs: `tracefleet-health canary run [--dry-run]` and `canary watch` send one fixed one-line prompt per enabled provider, with a strict timeout, a reply-token cap, and a daily call budget. Canary is disabled by default and configured in `canary.json`. Outcomes are stored as `canary` rows, which count toward health but not toward sessions, usage, or last seen. See `docs/canary.md`.
- Gemini CLI telemetry: the installer writes the `telemetry` block in `~/.gemini/settings.json` to send to the fanout relay with prompt logging off. The collector maps `gemini_cli.api_response` and `gemini_cli.api_error` into calls, with versioned documented fixtures and a regression test that no prompt, email or response text reaches the store.
- Health panel failure highlighting: failing and slower providers colour their card pill and sentence, the rows that explain the problem (failed calls, slow replies, starts answering), and their provider status note in warning (amber) or urgent (red). The shared health engine sets the severity on every row, card, status note, and the panel summary, so the bar dot, the terminal view, and the panel agree. Every highlighted colour clears 4.5:1 on its card or pill across Matte Black and the official Omarchy themes, light and dark.
- Fleet Health Board: a 15m / 1h / 1d window switcher, a summary and preferred-provider line, and a two-column provider card grid (one column when the window is narrow). Each card shows the vendor mark, a contrast-checked status badge, the health sentence, and calls, error rate, typical reply, slow replies, and last seen when the status payload has them. Confirmed Switch uses the same window.
- Provider switching: confirmed **Switch** on a struggling health-panel hint writes the shared preferred-provider file Tracefleet's chief-of-staff reads; `tracefleet-health switch` refuses targets that are not normal in the selected window, refuses while demo data is showing, and offers only known provider ids.
- Per-provider Usage billing modes (`plan`, `api`, `prepaid`, `local`) with Omarchy `tierLabel` detection and `$XDG_CONFIG_HOME/tracefleet-health/billing.json` overrides; plan providers show API-equivalent dollars only as a secondary note.
- TraceFleet read-only limits fallbacks when Omarchy usage records are missing, empty, stale, or waiting for auth (Codex rollouts, Claude OAuth usage, Grok billing, Grok Bot keyring + `GetSandUsageStatus`), with `source` / freshness on each limits row.
- Fleet Health Session timeline: click a Sessions row for a call waterfall (start offset, duration, tokens, cost, errors) with Back/Esc to the list; `sessions --id` / `--include-calls`.
- Fleet Health Session list: `tracefleet-health sessions` and a Sessions page (vendor/status filters, running/stuck/finished/failed).
- Repository scaffold: standing rules, brain vault, agent skills, comment check, regression-test check, CodeQL, test workflow, and the merge gate, carried over from `Trace-Fleet/tracefleet`.
- ShellCheck and dependency-review workflows from `Trace-Fleet/tracefleet`; CodeQL language matrix includes `python`.
- `HANDOFF.md` with the fleet-health plan and build order.
- Workflow lint CI (`actionlint` and offline `zizmor` with SARIF upload) on `.github/**` changes and a weekly schedule.

### Changed

- Dependency updates use Mend Renovate instead of Dependabot version updates. `renovate.json` extends `config:recommended`, sets a 5-day `minimumReleaseAge`, keeps a Dependency Dashboard, and groups npm, GitHub Actions and mise minor and patch updates into one PR each. Node and pnpm pins in `mise.toml`, `package.json` and the workflows move together in a "Node toolchain" and a "pnpm toolchain" PR. `.github/dependabot.yml` is removed. GitHub's read-only Dependabot security alerts and the Dependabot security updates setting are unchanged. See `CONTRIBUTING.md`.
- Codex: `exporter = "none"` (the documented default) counts as absent, so the installer replaces it with the fanout exporter. An exporter with a real endpoint is still kept.
- `verify-collector` launches with a per-run `TRACEFLEET_FLIGHT_DIR`.
- Health panel pills are tinted with their state colour, and their text takes whichever theme colour clears 4.5:1 on that tinted pill. The Not reporting pill uses the theme's muted colour, and the card background is a faint tint of the panel text colour.
- Fleet Health Board and the fleet map highlight their Error rate and Slow replies values with the same verdicts as the panel's Failed calls and Slow replies rows, in the theme's warning (yellow) or urgent (red) colour, bold, with the words unchanged. Typical reply is never highlighted. The engine adds `metrics.severity` (`errorRate` and `slow`) to each card, and the terminal view bolds the same detail rows when colour is on. Closes the Board follow-up from the panel highlight.
- Board controls draw their own Omarchy fill and a text color that clears 4.5:1 on that fill. A selected page tab, the selected window, and Refresh use the accent with black or white ink. Idle controls use the page background and the foreground. Those bindings read the theme palette, so a theme switch repaints them. Focus, press, and hover add a border in the text color. Vendor rails use the same palette marks as the Usage chart. Checked Material buttons had been painting the raw accent, which is about 3.9:1 on Miasma (`#78824b` on `#222222`), 3.1:1 on Rose Pine, and 4.3:1 on Catppuccin Latte, and about 4.1:1 on Matte Black's raised button.
- Usage shows a hero total, an hourly vendor chart, a totals strip, a stacked cost-by-type bar, and a model or hour table. Sessions is a fixed column table (provider, model, status, started, duration, tokens, cost, errors) so rows line up and timestamps stay whole. Secondary text uses a theme color that clears 4.5:1 on the background. Matte Black's dark yellow is not used for labels or bars.
- Workflow lint (`actionlint` and offline `zizmor`) runs on every pull request and push to `main`, not only when `.github/**` changes, so both check names can be required without leaving unrelated PRs waiting.
- Pin GitHub Actions to full commit SHAs, set `persist-credentials: false` on checkouts, install pnpm via `pnpm/action-setup`, pin the Semgrep container image by digest, set a 7-day Dependabot cooldown, watch `github-actions` in Dependabot, and move CodeQL to action v4.39.7.

### Fixed

- Usage provider summary: the plan/cost column is now as wide as its widest label instead of a fixed 88 px, so `Pro · API-equivalent $X` and `Plus · API-equivalent $X` no longer elide at desktop widths. The name, sessions, share and tokens columns use one width across all rows, so the numbers line up, and the empty gap between the provider name and the sessions column is gone. Below about a 1,090 px window the longest plan label still ends in an ellipsis, since the half-width column cannot hold it. The wide layout itself is unchanged.
- Fleet map provider order: the map lists providers in one fixed order (Claude, Grok, Codex, Gemini, then any other by id) in every window and replay position, in the terminal, the JSON and the Fleet tab. It had taken the panel's worst-first order, so switching from 1h to 15m moved Gemini below Codex when its state changed. The bar panel and the Board still sort worst first.
- Fleet tab metric columns: the six metrics on each provider card use equal-width columns from the card width, so Calls, Error rate, Typical reply, Slow replies, Sessions and Last seen start at the same x on every card. They had been sized by their values, so a card with `6.4 s` or `52 min ago` was a few pixels off from the others.
- Fleet tab edges: when the map is taller than the window, the cards, pills and durations stop where the scroll bar starts instead of running under it. The page frame is the same 24 px as the tab bar and the Board.
- `verify-collector doctor` posts an empty traces request (`{"resourceSpans":[]}`) to check the traces route. The old `{}` body is not a valid traces request, so the check failed on every run.
