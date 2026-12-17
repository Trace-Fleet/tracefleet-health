# Usage aggregation

- Lives in `packages/health`: `usage.js` aggregates `calls.jsonl`; `pricing.js` is the single API-estimate table; `limits.js` reads Omarchy usage JSON read-only; `provider-icons.js` maps health provider ids to Omarchy icon/usage ids.
- Tokens: `inputTokens` is uncached input for Anthropic/Google; for `xai` and `openai`, `inputTokens` already includes cache reads (and OpenAI cache writes), so `callTokens` subtracts them. `cacheReadTokens` and `cacheCreationTokens` stay separate. Unknown models are `unpriced` — never guessed.
- Cost ignores collector `costUsd`. Label in UI should be "API estimate". Provenance: `PRICING.sourceUrl` + `asOf`, with full vendor URLs in `PRICING.sources`.
- `modelRates` is an exact match on the collector's model string. Priced as of 2026-12-17 for the models seen in live `calls.jsonl` and fixtures: Claude family, OpenAI GPT family, `grok-4.7`, `gemini-4-neon`. Omit fields the vendor page does not publish (xAI and Gemini have no cache-write rate today); a call with those tokens then stays unpriced. Ignore test-only ids such as `fanout-test-model`.
- Limits: `$XDG_STATE_HOME/omarchy/agents/usage/<id>.json` only. Do not run Omarchy collectors. Empty → `limits unavailable`. Pace is derived (percent vs elapsed window), not stored. Each window exposes `resetsIn` (`2d 4h` or `unknown`) and `resetsAtLocal` (local wall time or `unknown`) — never invent a reset.
- CLI: `tracefleet-health usage [--range 24h|7d|30d|90d] [--provider id]`.
- Related: [[codebase/api-call]], [[plans/fleet-health]]
