# Handoff and delegation

- `handoff.js` moves a stopped T3 thread to another provider. `delegate.js` sends a diff to a provider's CLI. `worktree.js` holds every git call, `t3-threads.js` the thread guards, `command.js` the only process runner (`execFile`, no shell).
- **`t3 thread start` 0.1.17 cannot bind an existing worktree.** It resolves the path to its project and sends no workspace strategy. With `defaultThreadEnvMode: "worktree"` (Ryan's setting) that creates a second worktree. The MCP tool `t3_thread_launch` has `existing_worktree`, but it needs an MCP client session, so we do not mint one.
- The way through: add the worktree as a T3 project, and detach `HEAD` only while the launch runs. T3's default strategy reads `git symbolic-ref HEAD`, finds no branch, and uses the folder itself. `withReleasedBranch` always takes the branch back, and `landedElsewhere` catches a T3 that changes this. Recheck on every T3 upgrade. When the CLI gains an existing-worktree flag, delete both.
- `projection_threads` is empty on this version. Read `orchestration_v2_projection_threads` (`payload_json`) and `orchestration_v2_projection_runs`.
- Status is an allowlist of resting states. An unknown one counts as running. `limitRecovery.autoResume` also blocks, because T3 wakes that thread later.
- Review CLIs, each checked by running it: `claude --safe-mode` still offers Chrome tools without `--no-chrome`. `grok --tools ""` is ignored, so allow `read_file` and then disallow it with `search_tool,use_tool`. `grok --sandbox` loses stdin. `codex --sandbox read-only` still has ChatGPT apps unless `--disable apps`. Check Grok with `--output-format streaming-messages-json`, whose first line lists the tools.
- This machine has no git identity, so `commitAll` falls back to a `tracefleet-health` author.
- In the app, `CommandFlow` owns load and run for both tabs. A handoff survives the window closing (`OnClose::Finish`), a review does not.
- Stopping a review has two layers. `CommandFlow` gives it its own process group and kills the group, with `PR_SET_PDEATHSIG` for a window that dies without closing. `command.js` forwards stop signals to its children, except inside `holdSignals`, which keeps a handoff's commit and launch whole.
- `baseOf` takes an upstream only when it is another branch. A pushed branch tracks its own remote copy, and that base would hide every pushed commit.
- In tests, check a file's mode and text through `openedFile`. `stat` then `readFile` on one path fails CodeQL (`js/file-system-race`).
- `moc` 6 lost `FleetHealthTests` over a raw string holding `https://` inside the class. Keep such payloads outside it. The symptom is an undefined vtable at link time.
- Related: [[codebase/t3-launcher]], [[codebase/provider-routing]], [[codebase/fleet-health-board]]
