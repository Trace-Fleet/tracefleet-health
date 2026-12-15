# Phase 1 — Keep the events

Back to [[plans/one-app/overview]].

## Goal

The collector writes a second scrubbed log of the OTLP events it already accepts and currently drops, without changing `calls.jsonl` or the health grades.

## Changes

- `packages/collector/src/server.js` and `normalise.js`: append one JSON line per scrubbed event to `events.jsonl` next to `calls.jsonl`.
- Identity keys stay out, same allowlist idea as `ApiCall`.
- `calls.jsonl` stays the board's input.

## Data structures

`Event`: `source`, `name`, `at`, `attributes` after the allowlist. No prompt text. Tool result keeps `success` and the tool name only.

## Verification

Static: `pnpm test`. A fixture that contains `grok_code.tool_result` still stores one API call and also one event line.

Runtime: `.claude/skills/verify-collector` against an isolated collector. Confirm the process exits, the file mode is `0600`, and a prompt string from the fixture is absent.
