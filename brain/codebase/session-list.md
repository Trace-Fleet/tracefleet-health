# Session list

- Lives in `packages/health`: `sessions.js` groups `calls.jsonl` into one row per agent session; Fleet Health Sessions page and `tracefleet-health sessions` read that JSON.
- Grouping key: `provider` + vendor `sessionId` when present. When `sessionId` is null/empty (older Codex rows before conversation ids landed, and some Codex auxiliary/`gpt-6-luna` calls), cluster by provider + time proximity: consecutive completions stay in one synthetic session while the gap between completions is ≤ `unattributedGapMs` (default 15m). Synthetic ids use the `anon:${provider}:${startMs}` namespace so they cannot collide with `${provider}:${sessionId}`. Do not invent joins from `requestId`.
- Timing: collector `at` is completion time; `durationMs` is how long the call ran. Session `lastActivityMs` is max(`at`); `startMs` is min(`at - durationMs`) when duration is known.
- Attributed sessions that have any call in the selected range keep their out-of-range sibling calls so status/tokens/errors stay complete. Unattributed clusters only use in-range calls.
- Status (`running` | `stuck` | `finished` | `failed`):
  1. `failed` if any call in the session has `ok === false` (product: any error marks the session)
  2. else `running` if `now - lastActivity <= idleThresholdMs` (default 5m)
  3. else `stuck` if still within `finishAfterMs` (default 30m) — quiet too long, no session-end in the store yet
  4. else `finished`
- Vendors do not write session-end into `calls.jsonl`. Stuck vs finished is therefore time-based until an end signal exists. JSON reports the effective (clamped) idle/finish thresholds.
- Cost may be `priced` with a parallel `unpricedTokens` count when some models in the session lack rates.
- Cost reuses Usage pricing (`callTokens` + `pricing.js`); unknown models stay `unpriced`.
- Session object includes `calls` when `includeCalls` is set or when looking up by `--id` — each call has `startMs`, `startOffsetMs` (from session start), `durationMs`, tokens, per-call cost, and `ok`. The Sessions timeline/waterfall reads that shape; the list view omits calls.
- Timeline lookup uses the same session `id` (including `anon:…`) with the same range/provider window so clustering stays consistent. Do not re-join from `requestId`.
- Snapshot JSON includes `nowMs`. Detail lookup should pass the same value via `--now-ms` so window-edge `anon:` clusters stay openable.
- CLI: `tracefleet-health sessions [--idle-seconds N] [--finish-after-seconds N] [--provider id[,id]] [--status s[,s]] [--range 24h|7d|30d|90d] [--id sessionId] [--include-calls] [--now-ms MS]`
- Filters: `provider` and `status` are id lists (`filterIds` in `sessions.js`). An empty list or `all` means every value; duplicates collapse; providers are sorted and statuses follow lifecycle order (running, stuck, finished, failed). Unknown statuses throw, while an unknown provider matches no session. A single value still works, and `providerFilter` / `statusFilter` in the JSON are `all` or the comma-joined ids. An `all` anywhere in the list wins.
- Related: [[codebase/session-timeline]], [[codebase/fleet-health-window]], [[codebase/usage-aggregation]], [[codebase/api-call]]
