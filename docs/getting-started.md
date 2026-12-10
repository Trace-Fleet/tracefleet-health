# Getting started

This guide installs tracefleet-health on an Omarchy desktop, checks that it works, and shows how to remove it.

## Before you install

You need these on the machine:

- Omarchy, with its own bar.
- [mise](https://mise.jdx.dev/). It provides the Node version that the repo pins.
- `jq`.
- `systemd` user services. Omarchy has them.
- A clone of the repository, for example in `~/code/tracefleet-health`.

## Install

1. Open a terminal in the repository folder.
2. Preview the changes. Nothing is written.

	```sh
	./ops/install.sh --dry-run
	```

3. Install:

	```sh
	./ops/install.sh
	```

You can run the installer again at any time. It changes only what is different and reports the rest as `unchanged`.

## What the installer changes

| Path | Change |
| --- | --- |
| `~/.local/bin/tracefleet-health` | Adds the `tracefleet-health` command. |
| `~/.config/systemd/user/tracefleet-health-collector.service` | Adds the collector as a user service and starts it. It listens on `127.0.0.1:4318`. |
| `~/.claude/settings.json` | Adds four keys to its `env` block, so Claude Code sends its telemetry to the collector. Your other settings stay as they are. |
| `~/.grok/config.toml` | Adds telemetry keys to its `[telemetry]` table, so Grok Build sends its telemetry to the collector. The installer skips this step if `~/.grok` does not exist. |
| `~/.config/uwsm/env.d/50-tracefleet-health` | Adds the settings that make Antigravity CLI send its telemetry to the collector. Antigravity reads them only from your login environment, so log out and back in once after installing. The installer skips this step if `~/.gemini/antigravity-cli` does not exist. |
| `~/.codex/config.toml` | Adds two keys to its `[otel]` table, so Codex CLI sends its telemetry to the collector with prompts left out. The installer skips this step if `~/.codex` does not exist. |
| `~/.config/omarchy/plugins/tracefleet.health` | Links the bar widget into Omarchy and puts it on the right side of the bar. |

Claude Code does not send prompt text unless you turn that on yourself, and the installer turns off Grok's settings that would send prompts, replies, or tool content. Codex sends the arguments and output of its tools along with the call details, and has prompts turned off. The collector keeps only call details and drops the rest.

## Check that it works

1. Look at the Omarchy bar. A dot appears near the tray.
2. Make one call with Claude Code, Grok Build, Antigravity CLI, or Codex CLI.
3. Run:

	```sh
	tracefleet-health status
	```

	The provider you used is no longer `Not reporting`.

The dot is a hollow ring at first. That is normal. See [Why is the dot a hollow ring?](faq.md#why-is-the-dot-a-hollow-ring)

## Try the alerts without an outage

Run the demo. It replays a provider that goes slow and then fails, so you can watch the dot turn amber and then red.

```sh
tracefleet-health demo
```

While the demo runs, the panel reads demo data, and its title says so. When the demo stops, the panel returns to your real data.

## Remove it

```sh
./ops/install.sh --uninstall
```

The uninstall removes the command, the service, the bar widget, the four Claude Code keys, the Grok telemetry keys, the Antigravity login settings file, and the two Codex keys. It keeps your recorded calls in `~/.local/state/tracefleet-health/`. Delete that folder if you want them gone too.

Add `--dry-run` to preview the uninstall first.
