# Fleet map and replay

The fleet map shows every provider the fleet uses at one moment: its state, its latency and failures, the sessions still running or stuck, and the latest calls. The replay scrubs the same map back through the recorded history, so you can see what the fleet looked like at any time, or during an incident.

Both read one engine, the same one behind the bar dot, `tracefleet-health status`, and the provider cards. A state you see in the terminal, in the bar, or in the Fleet Health window is the same state.

## Terminal

```sh
tracefleet-health fleet [--window W] [--watch] [--interval S] [--json]
```

- `--window W` picks the window the provider cards compare, `15m`, `1h` or `1d`. The default is `15m`.
- `--watch` redraws the map every `S` seconds (default 2). It hides the cursor while it runs and shows it again on exit.
- `--json` prints the same model as JSON. It cannot be combined with `--watch`.

The map has four parts: a summary line, one row per provider, the active sessions, and the recent activity. Providers keep one fixed order in every window and at every replay position: Claude, Grok, Codex, Gemini, then any other provider by id. A change of state recolours a row but never moves it. The bar panel and the Board sort worst first instead (see [Reading the panel](reading-the-panel.md)). A provider row shows its state, calls, failed calls, typical reply, slow replies, active sessions and last seen. Under a provider with a problem, its status note from the provider's own status feed follows.

### States

| Pill | Meaning |
| --- | --- |
| Failing | Calls in the window fail. Urgent (red). |
| Slower than usual | Replies take longer than the provider's own usual range. Warning (amber). |
| Still learning | Too few successful calls to know the usual range yet. Hollow dot. |
| Normal | Replies are within the usual range. |
| Idle | Calls in the last 7 days, none in the window. Muted. |
| Not reporting | No calls in the last 7 days. Muted. |

### Sessions and activity

Active sessions are the sessions that are still running or stuck. A session with any failed call is failed. Otherwise it is running while its last call is within five minutes, stuck while its last call is within thirty minutes, and finished after that. Finished and failed sessions are counted but not listed. The map lists at most eight active sessions and the twelve most recent calls.

Recent activity shows each call's time, provider, model, outcome (`OK` or `Failed`) and duration. A canary call is marked `canary`. Canary calls count toward health, but not toward sessions.

## Replay

```sh
tracefleet-health replay [--window W] [--from T] [--to T] [--at T | --cursor N | --incident NAME] [--text]
```

Replay reads the store and every flight-recorder snapshot. It prints JSON by default, with `range`, `cursor`, `at`, `incident`, `incidents` and `fleet`. `--text` draws the fleet map at that point instead, with a `Replay · cursor C of N` heading.

- `--from T` and `--to T` set the range the cursor moves through. `T` is an ISO time or epoch milliseconds.
- `--incident NAME` sets the range to one flight snapshot, named as `tracefleet-health flight` lists it. The range runs from the earliest call in the snapshot to the time it was frozen.
- `--at T` shows the map at time `T`. `--cursor N` shows the map after the first `N` events of the range. Use one or the other.
- With no position, replay shows the end of the range.

The cursor runs from `0` to the number of events in the range. Cursor `0` is before the first event of the range. Cursor `c` is the state after event `c`. A time before the first event shows cursor `0`. A time exactly on an event includes that event. A time after the last event shows the last cursor. A cursor outside `0` to the count is refused with exit code `1`.

A cursor's map reads the events up to that cursor's position in the sorted order, so calls that share a timestamp appear one at a time. `--at` reads every event at or before its time, including tied events. Both include events from before the range. The range only changes which cursors you can step through.

If the range holds no calls, replay has one position: the map at `--to` when it is set, or at the last recorded call when the range is open-ended. A `--to` before the first call shows an empty map.

Events that appear in both the store and a snapshot are counted once. Events from a snapshot that the store no longer has are added back, so an incident still replays after the store was trimmed. The events are sorted by time, then by content, so the same history gives the same map in any order.

Provider status notes come from the live feeds, so replay adds them only when it is at the live end: no `--incident`, no `--to`, no `--at`, and the cursor at the end of the range. Every other position shows the map without notes.

Replay with no calls at all prints `Replay: no recorded calls yet.` in text mode, and a `null` `fleet` in JSON.

## Fleet Health window

The Fleet Health window has two tabs next to Board, Usage and Sessions.

- **Fleet** (`F`) shows the same map as `fleet --json`, with the window picker. Refresh (Space) reads it again. The six metrics on each provider card (calls, error rate, typical reply, slow replies, sessions, last seen) sit in equal columns, so they line up from card to card. The tab uses the same 24 px page frame as the tab bar and every other tab. When the map is taller than the window, its content stops where the scroll bar starts. The same is true of every tab.
- **Replay** (`R`) scrubs the history. Use the slider, Earlier and Later, or the Left and Right arrow keys. **Live** returns to the end of the range, and it then follows new calls. The incident picker narrows the range to one snapshot, or **Whole history** widens it again. The window picker sets the window the map compares.

On both tabs, the Recent activity time, outcome (OK or Failed), duration and canary tag sit in fixed columns with tabular figures, and so do a session's started time and call count. Rows line up whatever the values.

Every text on both tabs clears 4.5:1 against its background in the 24 official Omarchy themes and Matte Black. When a read fails, the tab shows the error in place of the map.

## Where it lives

- `packages/health/src/fleet.js` builds the map from calls. `fleet-view.js` draws the terminal version.
- `packages/health/src/replay.js` answers cursors and times. `history.js` merges the store and the snapshots, and `order.js` sorts them.
- `apps/fleet-health/src/FleetMapView.qml` draws the map in the window. `ReplayView.qml` adds the scrubber. `backend.cpp` runs `fleet --json` and `replay` and checks their output.
