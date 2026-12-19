# Session timeline

- Fleet Health Sessions page: click a row to open a read-only waterfall of that session's calls; Back / Esc returns to the list.
- Data: `tracefleet-health sessions --id <sessionId>` (implies `--include-calls`) returns one session whose `calls` are ordered by start time with `startOffsetMs = startMs - session.startMs`. Start time is still `at - durationMs` (collector `at` is completion). Cost uses `ratesForCall` (same long-context tiers as Usage).
- Fleet Health passes the list snapshot's `nowMs` as `--now-ms` so window-edge `anon:` clusters stay findable.
- Synthetic `anon:${provider}:${startMs}` rows open the same clustered calls the list showed for that id — same aggregation path, no `requestId` joins.
- Each step shows offset, duration, model, tokens, cost when priced, and OK/Error; the header repeats the session summary (vendor, model, status, start, duration, totals).
- Usage entry point: a Usage chart bar with one session calls `Backend::openSessionFromUsage(id, range, provider)`, which sets the Sessions page to the usage range, sets the provider selection to that one provider (or clears it for `all`), clears the status selection, then loads `openSession(id)`. A bar with several sessions opens a picker (`UsageView.qml`) built from the bucket's `sessions`, so `sessions.js` and `usage.js` must keep the same `provider:sessionId` ids.
- Related: [[codebase/session-list]]
