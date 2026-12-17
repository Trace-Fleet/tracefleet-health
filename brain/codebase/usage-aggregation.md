# Usage aggregation

- Lives in `packages/health`: `usage.js` aggregates `calls.jsonl`; `pricing.js` is the single API-estimate table; `limits.js` reads Omarchy usage JSON read-only; `provider-icons.js` maps health provider ids to Omarchy icon/usage ids.
- Tokens: `inputTokens` is uncached input; `cacheReadTokens` and `cacheCreationTokens` stay separate. Unknown models are `unpriced` — never guessed.
- Cost ignores collector `costUsd`. Label in UI should be "API estimate". Provenance: `PRICING.sourceUrl` + `asOf`.
- Limits: `$XDG_STATE_HOME/omarchy/agents/usage/<id>.json` only. Do not run Omarchy collectors. Empty → `limits unavailable`. Pace is derived (percent vs elapsed window), not stored. Each window exposes `resetsIn` (`2d 4h` or `unknown`) and `resetsAtLocal` (local wall time or `unknown`) — never invent a reset.
- CLI: `tracefleet-health usage [--range 24h|7d|30d|90d] [--provider id]`.
- Related: [[codebase/api-call]], [[codebase/session-list]], [[plans/fleet-health]]
