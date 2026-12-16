# Phase 4 — The run under the card

Back to [[plans/one-app/overview]].

## Goal

From the worst Grok card, the window opens that provider's latest run as a tree: chief-of-staff, worker, chat, tool. Other providers stay cards until their event map exists.

## Changes

- A small reader in this repo turns Grok lines in `events.jsonl` into the tree shape `packages/otel-spine/src/attach.js` already builds.
- Call that module. Do not copy it, and do not start Claude ingest in the tracefleet repo.
- The window lists turns. Choosing a turn shows timing, tokens, and the error. No prompt body.

## Data structures

`Run`: `id`, `at`, `provider`, `turns[]`. A turn has `model`, `durationMs`, `tools[]`. `tools[].ok` comes from the tool event.

## Verification

Static: a scrubbed `grok-1.0.106` fixture produces the same parent order the spine replay test locks: chief-of-staff, worker, chat, tool.

Runtime: open the Grok card from the dot and select the tool row. Grafana is not required. A Claude-only store shows the card and no tree.
