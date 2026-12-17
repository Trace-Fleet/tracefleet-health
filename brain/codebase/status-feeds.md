# Provider Status Feeds

- Checked live on 2026-12-09:
  - Anthropic: `https://status.claude.com/api/v2/summary.json` (Statuspage). `status.anthropic.com` redirects there.
  - xAI: `https://data.x.ai/status/summary.json`, linked from status.x.ai. Statuspage shape, though its components say "available".
  - OpenAI: `https://status.openai.com/api/v2/incidents.json` (incident.io). Its `summary.json` has no incidents, and `/incidents/unresolved.json` is a 404 HTML page.
  - Google: `https://status.cloud.google.com/incidents.json`, about 292 KB. An open incident has no `end`, Gemini incidents name "Vertex Gemini API" in `affected_products`, and `status_impact` grades them. AI Studio's status page has no public JSON, so it is not covered.
- A Statuspage `status.indicator` covers every component the company lists, including ones unrelated to the API, such as app purchases.
- Node `fetch` with `AbortSignal.timeout` rejects on time but leaves the TCP connect open: a CLI run with a 2 s timeout lived 10.6 s. `node:https` `get` with `signal` exits on time. `feeds.test.js` guards this with a child process against a blackhole host (`10.255.255.1`). That wall-clock check can flake under load; it is about connect-abort handle cleanup, not the response-error paths below.
- Broken feeds must count as unavailable (`null`), never crash or hang `tracefleet-health`. `fetchJson` listens for `error` on the response so a mid-stream drop settles. Non-200 and over-`maxBytes` responses reject first, then `request.destroy()` without an error. Once a small body has already arrived, `request.destroy(error)` is not enough: on Node 26 it may skip `request`'s `error` event and fall through to `response`'s `end`; on Node 22 it can raise an uncaught exception on a released socket.
- `status` fetches only for amber and red cards. Each result, a failure included, is cached in `<store dir>/feeds/<provider>.json` for 5 minutes.
- Related: [[codebase/api-call]]
