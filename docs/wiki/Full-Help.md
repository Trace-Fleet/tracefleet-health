# Full Help

This page covers how the Fleet Health Board chooses providers and passes work to them, and what to check when something looks wrong. For a short version, see [Quick Tips](https://github.com/Trace-Fleet/tracefleet-health/wiki/Quick-Tips). To install, see [Quick Start](https://github.com/Trace-Fleet/tracefleet-health/wiki/Quick-Start).

- [Preferred provider](#preferred-provider)
- [Quota headroom](#quota-headroom)
- [New T3 task](#new-t3-task)
- [Hand off a thread](#hand-off-a-thread)
- [Read-only reviews](#read-only-reviews)
- [Status feeds](#status-feeds)
- [Fleet map and replay](#fleet-map-and-replay)
- [Display and accessibility](#display-and-accessibility)
- [Troubleshooting](#troubleshooting)

## Preferred provider

**Use next** and **Switch** write one small file, by default `~/.local/state/tracefleet/preferred-provider.json`. [Tracefleet](https://github.com/Trace-Fleet/tracefleet)'s chief-of-staff reads it. Nothing writes the file until you select a button or run `tracefleet-health switch`.

| Target's card | Accepted |
| --- | --- |
| Normal | Yes, whatever its quota says |
| Idle, with less than 80% of every reported quota used | Yes |
| Idle, with 80% or more of a quota used | No |
| Slower than usual, Failing, Still learning, or Not reporting | No |

No choice is accepted while demo data is showing.

**Expiration.** A choice lasts 24 hours. After that, the chief-of-staff ignores it and the Board no longer shows it. Select **Use next** again to renew it, or **Clear** to remove it sooner.

```sh
tracefleet-health switch --to xai
tracefleet-health switch --show
tracefleet-health switch --clear
```

`--show` still prints an expired choice, with `"stale":true`. The provider ids are `anthropic`, `xai`, `openai`, and `google`.

More: [Preferred provider](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/preferred-provider.md).

## Quota headroom

The headroom line reads the fullest of the provider's session, weekly, and monthly quotas, for example "Underused · 64% of weekly quota left". The numbers come from Omarchy's usage files.

- **Near quota** starts at 80% used.
- "(last known)" means that Omarchy marks the record as stale.
- "Quota not reported" means that there is no record. That is normal for a provider you pay per call.

A card that is **Near quota**, **Slower than usual**, or **Failing** recommends another provider when one qualifies. It prefers a **Normal** provider to an **Idle** one, then the one with the most quota left. **Switch** on that card goes to the recommended provider after you confirm.

More: [Headroom, role and Use next](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/reading-the-panel.md#headroom-role-and-use-next).

## New T3 task

**New T3 task** starts a new [T3 Code](https://t3.codes) thread on the card's provider. It works in every card state.

1. Select **New T3 task**.
2. Pick a project.
3. Write the prompt.
4. Select **Start task** or press Ctrl+Enter.

The composer then shows the thread ID, with **Copy thread ID** and, when T3 Code runs on this machine, **Open in T3**. Esc closes the composer and keeps your draft.

It only runs `t3 thread start`, so it cannot message, change, or stop an existing thread. If T3 Code runs threads in the project folder, two threads in one project can edit the same files. Choose worktrees in T3 Code to keep them apart.

More: [New T3 task](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/t3-tasks.md).

## Hand off a thread

**Hand off** moves a stopped T3 Code thread's work to the card's provider, on the same branch and in the same folder.

1. Stop the thread in T3 Code, or let it finish.
2. Select **Hand off / review** on the card of the provider that takes over.
3. On the **Hand off** tab, pick the thread.
4. Add the next steps if you want to.
5. Select **Hand off now** or press Ctrl+Enter.

It commits uncommitted and untracked files as one checkpoint, writes a private handoff note, and starts a new thread with that note as its prompt. A clean worktree gets no commit.

It refuses in these cases:

- Any thread is running in that worktree, or will resume there by itself.
- The branch is `main` or `master`, or `HEAD` is detached.
- A merge, rebase, cherry-pick, revert, or bisect is unfinished.

Leave the old thread stopped afterwards, so that two agents do not edit the same files. The handoff also adds the worktree to T3 Code as a project. Remove that project when the branch is done.

More: [Hand off a thread](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/handoff-and-delegation.md#hand-off-a-thread).

## Read-only reviews

The **Read-only review** tab sends a branch's diff to the provider's own command: `claude`, `codex`, `gemini`, or `grok`. The command must be installed and signed in, and the review counts against that subscription.

1. Pick a branch.
2. Pick **Diff review**, **Security review**, or **Second opinion**.
3. Add a question if you have one.
4. Select **Start review** or press Ctrl+Enter.

The command runs in an empty temporary folder with its tools off or sandboxed, so it can run while a thread works. It stops after 10 minutes, or when you close the Fleet Health window. Closing only the dialog leaves it running.

Before you send a review, check the diff for secrets. The diff goes to the provider, cut at 48 KiB. Untracked files are sent by name only.

The Gemini arguments have not been tested against a signed-in Gemini.

More: [Ask for a review](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/handoff-and-delegation.md#ask-for-a-review).

## Status feeds

When a card is **Slower than usual** or **Failing**, TraceFleet Health reads that provider's public status page and adds a line such as "OpenAI status: degraded since 8:05. It's them, not you."

- It checks a provider at most once every 5 minutes, and gives up after 2 seconds.
- It leaves the line out when the page cannot be read.
- The line never changes the card's state. The state comes only from your own calls.

More: [Reading the panel](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/reading-the-panel.md#extra-lines-on-a-failing-or-slower-than-usual-card).

## Fleet map and replay

The **Fleet** tab shows every provider, the sessions that are running or stuck, and the latest calls. The **Replay** tab shows the same map at an earlier time. Move with the slider, **Earlier** and **Later**, or the arrow keys. **Live** returns to the end.

More: [Fleet map and replay](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/fleet-map.md).

## Display and accessibility

Select **Display** in the Fleet Health window, or press `D`. Every change applies at once to the window and the Omarchy bar.

| Setting | Default | What it does |
| --- | --- | --- |
| **Palette** | **Theme default** | **Colorblind-safe** shows Normal in blue, Slower than usual in amber, Failing in magenta, and Idle in grey, so nothing relies on red against green. **High contrast** uses the strongest text, status and surface colours. |
| **Text scale** | **100%** | **115%** or **130%** makes the window's text larger. |
| **Stronger card & badge borders** | Off | Thicker, darker borders around cards and pills. |
| **Visible keyboard focus rings** | On | A clear ring around the focused control. |
| **Calm / reduced-motion indicators** | Off | No opening or closing animations. |
| **Auto-hide top-bar icon when healthy** | Off | Hides the bar symbol while every provider is Normal. It returns as soon as anything changes. |

Each state also has its own symbol: ✓ Normal, ▲ Slower than usual, ◆ Failing, □ Still learning, ○ Idle or Not reporting, and ◇ when the bar cannot read the health data. Every palette keeps status text at 4.5:1 contrast or more.

The settings are saved in `~/.config/tracefleet-health/preferences.json`.

More: [Display and accessibility](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/reading-the-panel.md#display-and-accessibility).

## Troubleshooting

| Problem | What to do |
| --- | --- |
| A provider says **Not reporting** | Start a new session of that tool and make one call. Then check that the collector runs with `systemctl --user status tracefleet-health-collector --no-pager`, and that your relay listens with `ss -ltn 'sport = :4320'`. |
| A provider says **Idle** | Nothing is wrong. Widen the window to 1h or 1d, or use the tool. |
| The dot is a hollow square | A provider is still learning. It needs 20 successful calls. |
| The dot is a hollow diamond | The bar could not read the health data. Run `tracefleet-health status` to see the error. |
| The dot is missing | If **Auto-hide top-bar icon when healthy** is on, the dot hides while every provider is Normal. Otherwise run `omarchy plugin list`. If `tracefleet.health` is missing or disabled, run `./ops/install.sh` again. |
| `tracefleet-health` or `fleet-health` is not found | Check that `~/.local/bin` is on your `PATH`. If only `fleet-health` is missing, its build failed. Install `cmake` and Qt 6, then run `./ops/install.sh` again. |
| The Board looks out of date | Press `Space`. The Board does not refresh by itself. |
| **Use next** is off | The button works only on a **Normal** card, or on an **Idle** card with less than 80% of every reported quota used. It is off on every card while demo data is showing. |
| The panel says "demo data" | Press Ctrl+C in the terminal that runs `tracefleet-health demo`, or wait for it to end. |
| **New T3 task** reports a problem | See [When it does not work](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/t3-tasks.md#when-it-does-not-work). |

More: [Troubleshooting](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/troubleshooting.md) and the [FAQ](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/faq.md).
