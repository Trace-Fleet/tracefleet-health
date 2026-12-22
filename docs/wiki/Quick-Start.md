# Quick start: your first 5 minutes

By the end of this page you have a health dot on the Omarchy bar, real data from one agent call, and the Fleet Health window open.

You need Omarchy, [mise](https://mise.jdx.dev/), `jq`, Python 3.11 or later, and a clone of this repository. The Fleet Health window also needs `cmake` and Qt 6 when you install from a clone. [Getting started](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/getting-started.md) lists every file the installer changes.

## 1. Install

Run the installer from the repository folder:

```sh
./ops/install.sh
```

To preview the changes first, add `--dry-run`. Keep the repository folder afterwards, because the installed command runs from it.

To install a prebuilt release bundle without a clone, run `curl -fsSL https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh | bash`. The installer checks the bundle's SHA-256 before it unpacks anything. No release has been published yet, so this command reports that and stops for now. See [Packaging and releases](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/packaging-and-releases.md).

If the output says `skipped Fleet Health app: build failed`, the rest is still installed. Install `cmake` and Qt 6, then run the installer again to get the window.

The installer points your agents at an OTLP relay on `127.0.0.1:4320`, which forwards to the collector on `4318`. The installer does not set up the relay. Check that one is listening:

```sh
ss -ltn 'sport = :4320'
```

If a `LISTEN` line appears, go to step 2. If not, no calls arrive until you do one of these:

- Start your relay. This repository does not include one.
- Send calls straight to the collector. Change every `127.0.0.1:4320` to `127.0.0.1:4318` in the files below that exist. Running the installer again changes most of them back.
	- Claude Code: `~/.claude/settings.json` (two entries)
	- Codex: `~/.codex/config.toml` (two entries)
	- Grok Build: `~/.grok/config.toml`
	- Gemini CLI: `~/.gemini/settings.json`
	- Antigravity CLI: `~/.config/uwsm/env.d/50-tracefleet-health`

## 2. Find the dot

Look at the right side of the Omarchy bar. One dot stands for all your providers and shows the worst state among them.

| Dot | Meaning |
| --- | --- |
| Green | Every provider that reports is normal. |
| Hollow ring | At least one provider is still learning what normal is. |
| Amber | At least one provider is slower or fails more than usual. |
| Red | At least one provider is failing or much slower than usual. |
| Grey | No provider is normal yet. They are idle or not reporting. |

A new install starts grey. Click the dot to open the panel, which has one card per provider.

## 3. Make an agent call

1. Start a **new** session of Claude Code, Grok Build, Codex, or Gemini CLI. Sessions that were already open keep their old settings. For Antigravity CLI, log out and back in first.
2. Send one prompt.
3. Check that the call arrived:

	```sh
	tracefleet-health status
	```

The output is JSON. Your provider's `pill` is no longer `Not reporting`. It says `Still learning` until the provider has 20 successful calls to compare with, and the dot is a hollow ring until then.

If the provider still says `Not reporting`, see [Troubleshooting](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/troubleshooting.md#a-provider-shows-not-reporting).

## 4. Watch a fake outage

```sh
tracefleet-health demo
```

The demo takes about a minute. It moves the Claude card from normal, to slower than usual, to failing, for 20 seconds each. The dot turns green, then amber, then red. Your real data is not touched, and it returns when the demo ends or when you press Ctrl+C.

To shorten each phase, use `--phase-seconds`, for example `tracefleet-health demo --phase-seconds 10`.

## 5. Open the Fleet Health window

Use any of these:

- Run `fleet-health`.
- Open **Fleet Health** from the Omarchy app launcher.
- Click the bar dot, then select **Open**.

The window has five tabs:

| Tab | Key | What it shows |
| --- | --- | --- |
| **Board** | `B` | One card per provider, with its health, its quota headroom, and the buttons that choose a provider or send it work. |
| **Usage** | `U` | Cost, tokens, and plan limits. |
| **Sessions** | `S` | One row per agent session. Click a row to see its calls on a timeline. |
| **Fleet** | `F` | A map of every provider, its active sessions, and the latest calls. |
| **Replay** | `R` | The same map at any earlier time or incident. |

The Board does not refresh by itself. Press `Space` to read it again.

## 6. Learn the keys

Press `?` in the window to show or hide the list of shortcuts.

| Key | Action |
| --- | --- |
| `Space` | Refresh the current tab. |
| `B`, `U`, `S`, `F`, `R` | Go to Board, Usage, Sessions, Fleet, or Replay. |
| `1`, `2`, `3` | On Usage, show cost, tokens, or limits. |
| `Esc` | On Sessions, go back from a session to the list. |
| `←`, `→` | On Replay, step back or forward. |
| `?` | Show or hide the shortcuts. |
| `Q` | Quit. |

## Next

- [Reading the panel](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/reading-the-panel.md) explains every label on a card.
- [Quick tips](https://github.com/Trace-Fleet/tracefleet-health/wiki/Quick-Tips) on the wiki explains when to use each Board button.
- [Troubleshooting](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/troubleshooting.md) covers missing data, a missing dot, and a missing command.
