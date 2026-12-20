# T3 task launcher

- `packages/health/src/t3-launcher.js` owns the provider to T3 instance map, project discovery, validation and the launch. `main.js` imports it lazily, because `status` runs every 5 seconds and must not load `node:sqlite`.
- `startArgs` is the only place that builds a `t3 thread start`. Handoff reuses it and adds `thread show`, `thread list` and `project add`. Never add `send` or `configure` there. The prompt goes over stdin as `-`, and `--` stands before the project.
- Read from T3 0.1.17: `t3 thread start --json` prints `{threadId, projectId, runId}`. Thread ids look like `mcp:<uuid>`. The web route is `/<environment-id>/<threadId>`, with `environment-id` in `userdata`.
- `manifest.currentModels` holds a list per instance, not one slug, and the first Claude entry is not the default we want. So the order is T3's settings, then our default if it is listed, then the first listed.
- T3 has no idempotency key for a launch. A timeout or a reply without an id says the thread may exist, so nobody retries blindly.
- `TaskComposer.qml` reads one `backend.taskPhase` (idle, loading, ready, dispatching, started, failed). In `onPhaseChanged`, compare `phase` itself, because a property bound to it may still be stale.
- A popup that returns focus to its opener does not set a keyboard focus reason, and `forceActiveFocus` on an item that already has focus does not change it. Set `focusReason`, or Space refreshes the board.
- `FilterMenu` sets `enterPresses: false`, because it handles Enter itself.
- To test against a real T3, run `t3 serve --host 127.0.0.1 --port N` with a temporary `T3CODE_HOME` and an empty `HOME`, then `t3 project add`. Never use the real `~/.t3`.
- Related: [[codebase/handoff-and-delegation]], [[codebase/provider-routing]], [[codebase/fleet-health-board]]
