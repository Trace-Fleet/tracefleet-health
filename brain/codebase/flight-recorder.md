# Flight recorder

- Lives in the collector: `packages/collector/src/flight-recorder.js`, wired in `main.js` and `server.js` (`recorder?.record(call)` after each successful append). Policy is `FLIGHT_POLICY`: 500 calls, error spike 5 in 60 s, token burn 20M in 10 min, red at 25% of the last 20 calls with at least 5, a 10 min cooldown per automatic reason, and 20 snapshots kept.
- Triggers: `crash` (uncaughtException and unhandledRejection, then exit 1), `error_spike`, `token_burn`, `red_provider` (fires on the transition into red, tracked in `redProviders`), and `manual` (SIGUSR2). Only the automatic triggers use the cooldown.
- Writes go through `writeSnapshotFile`: mkdir 0700 and chmod 0700, `openSync(tmp, "wx", 0o600)`, `fchmodSync`, `writeSync`, `fsyncSync`, `renameSync`. A failure removes the temp file and reports. `freeze` never throws; errors go to `report`.
- `pruneSnapshots` keeps the newest by name (the name starts with an ISO time), so names must sort by time. Two freezes in the same millisecond still sort by their random suffix, which is why the retention test advances the clock.
- Scrubbing (`packages/collector/src/scrub.js`): `isDeniedKey` by normalised name (exact keys and suffixes such as prompt, messages, completion, text, token, secret, headers, body, content, cookie, authorization, apikey). `scrubText` redacts bearer tokens, provider-shaped keys, and `token/secret/password` assignments, and truncates at 500. `scrubRecord` caps lists at 50 and depth at 4. Applied before buffering and before writing.
- Canary results are written by the CLI, not `server.js`, so the recorder never sees them. Documented limitation.
- Health side: `packages/health/src/flight.js` `listSnapshots(dir)` and `tracefleet-health flight` list files. The reader does not parse the call bodies beyond the count.
- Verified with verify-collector: `TRACEFLEET_FLIGHT_DIR` per run; a SIGUSR2 snapshot came out `600` in a `700` directory.
- Related: [[codebase/api-call]], [[codebase/canary]], [[codebase/otlp-fanout]]
