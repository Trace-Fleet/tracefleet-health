# Getting started

This guide installs tracefleet-health on an Omarchy desktop, checks that it works, and shows how to remove it. For the short version, see [Quick start](quick-start.md).

## Before you install

You need these on the machine:

- Omarchy, with its own bar.
- [mise](https://mise.jdx.dev/). It provides the Node version that the repo pins.
- `jq`.
- `systemd` user services. Omarchy has them.
- Python 3.11 or later.
- `cmake` and Qt 6, to build the Fleet Health window from a clone. Without them, the installer skips the window and installs the rest. A release bundle has the window prebuilt.
- A clone of the repository, for example in `~/code/tracefleet-health`, or a release bundle.

You can install from a release bundle instead of a clone. The installer checks the bundle's SHA-256 before it unpacks anything. See [Packaging and releases](packaging-and-releases.md#install-with-one-command). No release has been published yet.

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
| `~/.local/bin/fleet-health` | Builds and adds the Fleet Health window. |
| `~/.local/share/` | Adds the Fleet Health app launcher entry, its icon, and its license. |
| `~/.config/systemd/user/tracefleet-health-collector.service` | Adds the collector as a user service and starts it. It listens on `127.0.0.1:4318`. |
| `~/.claude/settings.json` | Adds six keys to its `env` block, so Claude Code sends its telemetry to the collector. Your other settings stay as they are. |
| `~/.grok/config.toml` | Adds telemetry keys to its `[telemetry]` table, so Grok Build sends its telemetry to the collector. The installer skips this step if `~/.grok` does not exist. |
| `~/.codex/config.toml` | Adds `log_user_prompt = false` and the telemetry exporters to its `[otel]` table, so Codex sends its telemetry through the fanout relay. An exporter you already set to a real endpoint is kept. An exporter set to `none` is replaced. The installer skips this step if `~/.codex` does not exist. |
| `~/.gemini/settings.json` | Adds a `telemetry` block that sends Gemini CLI's events to the collector. It turns prompt logging off. Your other settings stay as they are. The installer skips this step if `~/.gemini` does not exist. |
| `~/.config/uwsm/env.d/50-tracefleet-health` | Adds the settings that make Antigravity CLI send its telemetry to the collector. Antigravity reads them only from your login environment, so log out and back in once after installing. The installer skips this step if `~/.gemini/antigravity-cli` does not exist. |
| `~/.config/omarchy/plugins/tracefleet.health` | Links the bar widget into Omarchy and puts it on the right side of the bar. |

Claude Code does not send prompt text unless you turn that on yourself, and the installer turns off Grok's settings that would send prompts, replies, or tool content. The installer also turns off prompt logging for Codex and Gemini CLI. Only call details reach the collector.

## Check that it works

1. Look at the Omarchy bar. A dot appears near the tray.
2. Make one call with Claude Code, Grok Build, Codex, Gemini CLI, or Antigravity CLI.
3. Run:

	```sh
	tracefleet-health status
	```

	The provider you used is no longer `Not reporting`.

The bar shows a hollow square at first. That is normal. See [Why is the dot a square or a ring?](faq.md#why-is-the-dot-a-square-or-a-ring)

## Open the Fleet Health window

Use any of these:

- Run `fleet-health`.
- Open **Fleet Health** from the Omarchy app launcher.
- Click the bar dot, then select **Open**.

The window opens on the **Board** tab, with one card per provider. The other tabs are **Usage**, **Sessions**, **Fleet**, and **Replay**. Press `?` to see the keyboard shortcuts. See [Quick start](quick-start.md#5-open-the-fleet-health-window) for what each tab shows, and [Reading the panel](reading-the-panel.md#the-fleet-health-window) for the Board's labels.

If `fleet-health` is not found, the installer could not build it and printed `skipped Fleet Health app`. Install `cmake` and Qt 6, then run `./ops/install.sh` again.

## Try the alerts without an outage

Run the demo. It replays a provider that goes slow and then fails, so you can watch the dot turn amber and then red.

```sh
tracefleet-health demo
```

While the demo runs, the panel reads demo data, and its title says so. When the demo stops, the panel returns to your real data.

## Optional: canary runs and the flight recorder

- [Canary runs](canary.md) send one small fixed prompt per provider on a schedule. They are off until you enable them, and they spend tokens.
- [Flight recorder](flight-recorder.md) keeps the last few hundred calls in memory and freezes them to disk on a crash, an error spike, a provider turning red, a token burn, or a manual signal. It is on by default and writes nothing until a trigger fires.

## Remove it

```sh
./ops/install.sh --uninstall
```

The uninstall removes the command, the Fleet Health window with its launcher entry, icon, and license, the service, the bar widget, the six Claude Code keys, the Grok telemetry keys, the Codex and Gemini CLI telemetry keys that the installer added, and the Antigravity login settings file. It keeps your recorded calls in `~/.local/state/tracefleet-health/`. Delete that folder if you want them gone too.

Add `--dry-run` to preview the uninstall first.

After a bundle install, the uninstall also removes `~/.local/share/tracefleet-health/`. You can run it without a clone:

```sh
~/.local/share/tracefleet-health/ops/install.sh --uninstall
```
