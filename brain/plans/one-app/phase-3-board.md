# Phase 3 — Usage on the card

Back to [[plans/one-app/overview]].

## Goal

The provider card shows what otelite shows from one store, using fields we already keep or will keep in phase 1: error class, tool success, cache use, and a model rename. Grades stay on the existing 7-day rules.

## Changes

- `packages/health/src/store.js`: stop dropping `statusCode`, `error`, and `attempt` when a later phase needs them. Do not add a rate-limit grade until a fixture contains a real rate-limit status. `529` and `503` are not that fixture.
- `packages/health/src/view.js`: one extra line on the open card for the dominant error string, tool success from `events.jsonl`, and cache tokens when they are present.
- A model rename is a rename inside one session, shown as a note, not a new provider.

## Data structures

Card gains optional `usage`: `{ error, toolSuccess, cache, modelNote }`. Null when the source did not report it. Grok `attempt` stays null.

## Verification

Static: `pnpm --filter @tracefleet-health/health test`. A card with only call rows omits the usage line.

Runtime: `tracefleet-health status` on a fixture with one failed call and one tool result. The sentence still avoids `p50`, `p95`, and `ttft`.
