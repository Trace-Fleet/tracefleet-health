# Session timeline

- Fleet Health Sessions page: click a row to open a read-only waterfall of that session's calls; Back / Esc returns to the list.
- Data: `tracefleet-health sessions --id <sessionId>` (implies `--include-calls`) returns one session whose `calls` are ordered by start time with `startOffsetMs = startMs - session.startMs`. Start time is still `at - durationMs` (collector `at` is completion). Cost uses `ratesForCall` (same long-context tiers as Usage).
- Fleet Health passes the list snapshot's `nowMs` as `--now-ms` so window-edge `anon:` clusters stay findable.
- Synthetic `anon:${provider}:${startMs}` rows open the same clustered calls the list showed for that id — same aggregation path, no `requestId` joins.
- Each step shows offset, duration, model, tokens, cost when priced, and OK/Error; the header repeats the session summary (vendor, model, status, start, duration, totals).
- Related: [[codebase/session-list]]
