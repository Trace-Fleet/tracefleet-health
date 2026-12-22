# Troubleshooting

## A provider shows "Not reporting"

**Not reporting** means no calls in the last 7 days. If the provider has calls in the last 7 days but none in the window you are looking at, it shows **Idle** instead. Idle is not a fault: widen the window to 1h or 1d, or use the tool. The steps below are for **Not reporting**.

1. Make one call with that tool.
2. Check that the collector runs:

	```sh
	systemctl --user status tracefleet-health-collector --no-pager
	```

	The output says `active (running)`. If it does not, start the collector:

	```sh
	systemctl --user restart tracefleet-health-collector
	```

3. Check that the tool sends to the collector:

	- **Claude Code.** `~/.claude/settings.json` has an `env` block with `CLAUDE_CODE_ENABLE_TELEMETRY` set to `"1"` and `OTEL_EXPORTER_OTLP_ENDPOINT` set to `"http://127.0.0.1:4318"`. Start a new Claude Code session after any change.
	- **Grok Build.** `~/.grok/config.toml` has a `[telemetry]` table with `otel_enabled = true` and `otel_endpoint = "http://127.0.0.1:4318"`.
	- **Antigravity CLI.** `~/.config/uwsm/env.d/50-tracefleet-health` exists, and `echo $ANTIGRAVITY_OTEL_ENABLED` in a new terminal prints `1`. If it prints nothing, log out and back in.
	- **Codex.** `~/.codex/config.toml` has an `[otel]` table with `log_user_prompt = false` and an `exporter` that points at `http://127.0.0.1:4320/v1/logs`. An `exporter` set to `none` is replaced by the installer. Start a new Codex session after any change.
	- **Gemini CLI.** `~/.gemini/settings.json` has a `telemetry` object with `"enabled": true`, `"target": "local"`, `"otlpProtocol": "http"`, and `"otlpEndpoint"` set to `"http://127.0.0.1:4320"`. If you export Gemini telemetry variables in your shell, they may take precedence over this file. The installer does not check for them.

4. If a setting is missing, run `./ops/install.sh` again from the repository folder. If the installer stops with an error about a file, it has written nothing. Fix the file it names, then run the installer again.

## The command `tracefleet-health` is not found

The installer puts the command in `~/.local/bin`. Check that this folder is on your `PATH`:

```sh
echo "$PATH" | tr ':' '\n' | grep -x "$HOME/.local/bin"
```

If nothing prints, add `~/.local/bin` to your `PATH` in your shell profile, then open a new terminal.

## The dot is missing from the bar

If **Auto-hide top-bar icon when healthy** is on, the bar hides the symbol while every provider is Normal. That is expected. Turn the setting off under **Display** in the Fleet Health window to keep the symbol shown.

1. Check that the plugin is enabled:

	```sh
	omarchy plugin list
	```

2. If `tracefleet.health` is missing or disabled, run `./ops/install.sh` again.

## The dot is a hollow diamond

The bar shows ◇ when it could not read `tracefleet-health status`, which it runs every 5 seconds. Run the command yourself to see the error:

```sh
tracefleet-health status
```

## A highlight is missing from the panel

The panel runs the plugin code that was loaded when the shell started. The shell watches its plugin folder for changes, but it does not see edits made inside a plugin that is a symlink to another folder, such as a checkout. After you update the checkout, the panel keeps the old code until the shell restarts.

1. Check that the health data carries the highlight:

	```sh
	tracefleet-health status --window 1h
	```

	A row in a provider's `details` with `"severity":"warning"` or `"severity":"urgent"` should be highlighted on screen.

2. Restart the shell so it loads the current panel code:

	```sh
	omarchy-restart-shell
	```

## The collector rejects calls with status 415

The collector accepts OTLP over HTTP with a JSON or protobuf body. It does not accept gRPC. Set the tool's exporter protocol to `http/json` or `http/protobuf`.

## The collector rejects calls with status 413

The request body is larger than 4 MiB. Normal telemetry batches are much smaller. Check that the tool sends logs and not a large export of another kind.

## A canary run sends nothing

Run `tracefleet-health canary run --dry-run`. It prints the plan and sends nothing. Each `skipped` entry says why:

- "canary is disabled": set `"enabled": true` in `~/.config/tracefleet-health/canary.json`.
- "no API key in ...": export the variable it names in the shell that runs the command.
- "daily canary budget ... is used up": wait until the oldest canary of the day is more than 24 hours old, or raise `maxCallsPerDay`.

A `canary run` that fails validation prints the field it does not accept. See [Canary runs](canary.md).

## There are no flight snapshots

Snapshots appear only after a trigger. Send `kill -USR2 <collector pid>` to freeze one now. Then run `tracefleet-health flight` to list them. If the collector runs under systemd, its pid is `systemctl --user show -p MainPID --value tracefleet-health-collector`. See [Flight recorder](flight-recorder.md).

## The panel says "demo data"

A demo is running. Stop it with Ctrl+C in the terminal that runs `tracefleet-health demo`. The panel returns to your real data.
