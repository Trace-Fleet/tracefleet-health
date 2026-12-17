# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

There are no release tags. Everything below is unreleased.

## Unreleased

### Added

- Fleet Health Session list: `tracefleet-health sessions` and a Sessions page (vendor/status filters, running/stuck/finished/failed).
- Repository scaffold: standing rules, brain vault, agent skills, comment check, regression-test check, CodeQL, test workflow, and the merge gate, carried over from `Trace-Fleet/tracefleet`.
- ShellCheck and dependency-review workflows from `Trace-Fleet/tracefleet`; CodeQL language matrix includes `python`.
- `HANDOFF.md` with the fleet-health plan and build order.
