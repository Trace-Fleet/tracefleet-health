# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

There are no release tags. Everything below is unreleased.

## Unreleased

### Added

- Fleet Health Session timeline: click a Sessions row for a call waterfall (start offset, duration, tokens, cost, errors) with Back/Esc to the list; `sessions --id` / `--include-calls`.
- Fleet Health Session list: `tracefleet-health sessions` and a Sessions page (vendor/status filters, running/stuck/finished/failed).
- Repository scaffold: standing rules, brain vault, agent skills, comment check, regression-test check, CodeQL, test workflow, and the merge gate, carried over from `Trace-Fleet/tracefleet`.
- ShellCheck and dependency-review workflows from `Trace-Fleet/tracefleet`; CodeQL language matrix includes `python`.
- `HANDOFF.md` with the fleet-health plan and build order.
- Workflow lint CI (`actionlint` and offline `zizmor` with SARIF upload) on `.github/**` changes and a weekly schedule.

### Changed

- Workflow lint (`actionlint` and offline `zizmor`) runs on every pull request and push to `main`, not only when `.github/**` changes, so both check names can be required without leaving unrelated PRs waiting.
- Pin GitHub Actions to full commit SHAs, set `persist-credentials: false` on checkouts, install pnpm via `pnpm/action-setup`, pin the Semgrep container image by digest, set a 7-day Dependabot cooldown, watch `github-actions` in Dependabot, and move CodeQL to action v4.39.7.
