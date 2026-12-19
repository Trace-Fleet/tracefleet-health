# Canary runs

- `packages/health/src/canary.js` plans and runs a pass. `packages/health/src/canary-transport.js` builds each provider's request and sends it with `postJson`. The CLI is `tracefleet-health canary run [--dry-run]` and `canary watch`, in `packages/health/src/main.js`.
- Config is `$XDG_CONFIG_HOME/tracefleet-health/canary.json` (default `~/.config`), overridable with `TRACEFLEET_CANARY_CONFIG`. Missing file means disabled with no providers. Validation (`canaryConfigFrom`) names the bad field and rejects unknown provider ids and unknown provider keys (only `model` and `baseUrl`). `enabled` defaults to `false`.
- Planning (`planCanaryPass`): disabled config skips every provider; a provider with no key in its env names is skipped with the names it looked for; a budget of `maxCallsPerDay` is counted from `canary: true` rows in the last 24 hours, and providers past it are skipped. Providers are planned in `CANARY_TARGETS` order.
- The transport takes an injected `postJson` so tests fake it. The real one uses `node:https` or `node:http`, has an explicit timer that destroys the request, never throws, and scrubs the error text. A timeout is `error: "timeout"`, a refused connection is its error code.
- Requests put the key in a header (`x-api-key`, `authorization: Bearer`, or `x-goog-api-key`), never the URL. `max_tokens` is sent as `max_completion_tokens` for OpenAI. The prompt is `Reply with the single word: ok`.
- `baseUrl` is joined as `item.baseUrl + request.path`, so a gateway path prefix survives. A string concatenation was used on purpose: `new URL(path, base)` drops the prefix.
- Each outcome is appended as one row via `appendCalls`, with `source: "canary"`, `canary: true`, tokens and cost `null`. The prompt and the reply are not stored.
- Health: `report` counts canary rows in the error rate and grades; `lastSeenMs` ignores them (`engine.js`). `sessions.js` and `usage.js` read `userCalls(...)`, so canary rows never show there. Known gap: canary spend is not in Usage.
- `nextDelayMs(started, now, interval)` keeps `watch` on its cadence and never goes negative.
- Verified at runtime with verify-collector: a fake local gateway on `/gateway`, two calls, then the budget skipped the next pass. No paid call was made.
- Related: [[codebase/api-call]], [[codebase/flight-recorder]], [[codebase/gemini-cli-otlp]]
