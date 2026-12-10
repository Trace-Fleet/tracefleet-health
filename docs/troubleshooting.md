# Troubleshooting

## A provider shows "Not reporting"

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
	- **Codex CLI.** `~/.codex/config.toml` has an `[otel]` table with an `exporter` line that contains `http://127.0.0.1:4318/v1/logs`. Start a new Codex session after any change.

4. If a setting is missing, run `./ops/install.sh` again from the repository folder.

## The command `tracefleet-health` is not found

The installer puts the command in `~/.local/bin`. Check that this folder is on your `PATH`:

```sh
echo "$PATH" | tr ':' '\n' | grep -x "$HOME/.local/bin"
```

If nothing prints, add `~/.local/bin` to your `PATH` in your shell profile, then open a new terminal.

## The dot is missing from the bar

1. Check that the plugin is enabled:

	```sh
	omarchy plugin list
	```

2. If `tracefleet.health` is missing or disabled, run `./ops/install.sh` again.

## The dot is a red hollow ring

The bar could not read `tracefleet-health status`, which it runs every 5 seconds. Run the command yourself to see the error:

```sh
tracefleet-health status
```

## The installer says a file "sets otel outside a [otel] table"

Your `~/.codex/config.toml` already sets Codex's telemetry in another form, such as an `[otel.exporter."otlp-http"]` table. Adding the installer's keys would make Codex refuse to start, so the installer changed nothing. Remove that table, or replace it with an `exporter = { ... }` line under `[otel]`, then run the installer again. The same message about `telemetry` is for `~/.grok/config.toml`.

## The collector rejects calls with status 415

The collector accepts OTLP over HTTP with a JSON or protobuf body. It does not accept gRPC. Set the tool's exporter protocol to `http/json` or `http/protobuf`.

## The collector rejects calls with status 413

The request body is larger than 4 MiB. Normal telemetry batches are much smaller. Check that the tool sends logs and not a large export of another kind.

## The panel says "demo data"

A demo is running. Stop it with Ctrl+C in the terminal that runs `tracefleet-health demo`. The panel returns to your real data.
