# Fleet map

- `packages/health/src/fleet.js` `fleetMap(calls, { nowMs, window, demo })` returns `{ at, window, demo, title, summary, state, severity, dot, totals, providers, sessions, activity }`. It orders its input with `orderCalls` first, so the map does not depend on the order the store was read in.
- `providers` are the `panel()` cards from `view.js` with `activeSessions` added. Do not compute a state in the fleet code: the engine and `panel()` decide it, and the terminal, the bar and the Qt window must agree.
- `sessions` comes from `aggregateSessions` over `userCalls`, so canary rows never open or count a session. Active means `running` or `stuck`, capped at `SESSION_LIMIT` (8). `activity` is the last `ACTIVITY_LIMIT` (12) calls at or before `nowMs`, newest first.
- `packages/health/src/fleet-view.js` `renderFleet(map, { color, storePath, heading })` draws the map. Column widths are fixed (`PROVIDER_COLUMNS`), and the text is checked for alignment with ANSI stripped.
- CLI: `tracefleet-health fleet [--window W] [--watch] [--interval S] [--json]` in `main.js`. `--watch` goes through the shared `redraw`, which hides the cursor and restores it on SIGINT, SIGTERM, SIGHUP and on a read error.
- Qt: `FleetMapView.qml` renders the JSON and only lays it out. `Backend::reloadFleet` runs `fleet --json --window`. Each request bumps `m_fleetEpoch` and kills the previous run, so a late answer never replaces a newer map.
- Pixel contrast: `fleetAndReplayTextReadsOnEveryOmarchyTheme` renders the fleet and replay pages for every fixture theme and samples the pixels under each text role. Add a role to its `check` list when you add a label.
- Related: [[codebase/replay-scrubber]], [[codebase/fleet-health-window]], [[codebase/failure-highlight]], [[codebase/session-list]], [[codebase/status-feeds]]
