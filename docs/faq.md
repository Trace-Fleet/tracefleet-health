# FAQ

## Why is the dot a square or a ring?

A □ hollow square means at least one provider is still learning. A grey ○ hollow ring means every provider is idle or not reporting.

tracefleet-health needs 20 successful calls from a provider in the last 7 days before it can say what normal looks like. Until then the bar shows a hollow square, never a green check mark, so it does not claim that everything is fine before it knows. Keep using your tools. The square turns into a check mark, triangle or diamond on its own.

## Why is a card grey and marked "Idle"?

That tool has sent calls in the last 7 days, but none in the window the panel shows. Its telemetry works, and the tool is just quiet. Switch the window to 1h or 1d to see older calls. Idle never triggers an alert.

## Why is a card grey and marked "Not reporting"?

That tool has sent no calls to the collector in the last 7 days. Either you have not used it yet, or its telemetry does not point at the collector. See [A provider shows "Not reporting"](troubleshooting.md#a-provider-shows-not-reporting).

## I am colourblind. Can I still read the states?

Yes. Every state has its own shape: ✓ Normal, ▲ Slower than usual, ◆ Failing, □ Still learning, and ○ Idle or Not reporting. The pill on each card also names the state in words. For colours that never rely on red against green, open **Display** in the Fleet Health window (or press `D`) and choose **Colorblind-safe**. **High contrast** gives the strongest colours. Both apply to the window and the Omarchy bar at once.

## Can I hide the bar icon when everything is fine?

Yes, but it is shown by default. Turn on **Auto-hide top-bar icon when healthy** under **Display** in the Fleet Health window. The icon hides only while every provider is Normal and the panel is closed. It comes back within 5 seconds when any provider changes state or the bar cannot read the health data.

## Does it store my prompts or replies?

No. The collector keeps one line per call with these fields only: the tool, the provider, the model, whether the call worked, the error message (at most 500 characters), timings, token counts, cost, and session and request IDs. It drops user and organization identity before anything is written. Claude Code sends no prompt text unless you turn that on, the installer turns off Grok's settings that would send prompts, replies, or tool content, and Antigravity's call events carry no prompt or reply text.

## Where is the data kept?

In `~/.local/state/tracefleet-health/calls.jsonl`, or under `$XDG_STATE_HOME` if you set it. Only your user can read the file. Nothing is sent anywhere else.

## Does it send anything over the internet?

Only to check a provider's public status page, and only when that provider's card is Failing or Slower than usual. It checks at most once every 5 minutes per provider and gives up after 2 seconds. Your calls and their details never leave your machine. **New T3 task** hands your prompt to T3 Code, and T3 Code sends it to the provider. **Hand off** does the same with the handoff note. **Read-only review** sends a branch's diff to the provider you pick, through its own command.

## Do I need Grafana, Tempo, or any other dashboard?

No. tracefleet-health runs without them. The panel on the bar and the `tracefleet-health watch` command are the whole interface.

## How long until amber and red mean something?

Each provider needs 20 successful calls in the last 7 days. With normal daily use, that is usually a day or two.

## Which tools does it watch?

Today it watches Claude Code (the Claude card), Grok Build (the Grok card), Codex (the Codex card), Gemini CLI (the Gemini card), and Antigravity CLI (the Gemini card). Codex and Gemini CLI report once the installer has pointed them at the collector. See [Troubleshooting](troubleshooting.md#a-provider-shows-not-reporting).

## Does a canary run spend tokens?

Yes, but only when you turn canaries on. They are off by default. When on, each enabled provider gets one tiny fixed prompt per interval, capped by a daily call budget. See [Canary runs](canary.md).

## Where do the flight recorder snapshots go, and can they hold prompts?

They go to `~/.local/state/tracefleet-health/flight/`, readable only by you. The recorder keeps only call details, scrubbed of keys, tokens, and message text. See [Flight recorder](flight-recorder.md).

Antigravity can also run Claude models. Those calls go through Google, so they appear on the Gemini card with the Claude model's name.

## Why does the dot not change when I use the 1d toggle?

The dot always uses the last 15 minutes, so it shows what is happening now. The toggle changes only the cards in the panel.

## Can I see the same thing in a terminal?

Yes. Run `tracefleet-health watch` for live cards, or `tracefleet-health status` for the same data as JSON. Both use the same words as the panel.

## How does the Usage view get a dollar amount?

It multiplies stored token counts by the rates in `packages/health/src/pricing.js`. That table is an API-equivalent estimate from each vendor's public pricing page, not the tool-reported cost field. For subscription (`plan`) providers the UI leads with the plan tier and limit bars; the dollar figure is labeled API-equivalent, not spend. Pay-per-call (`api`) providers show it as API spend. Models or cache rates the vendor does not list stay out of the table and show as unpriced. When some calls in a window are priced and others are not, the total is marked partial so unpriced tokens are never shown as $0.

Override a provider's billing mode in `~/.config/tracefleet-health/billing.json` (or `$XDG_CONFIG_HOME/tracefleet-health/billing.json`), for example `{ "providers": { "anthropic": "plan", "openai": "plan" } }`.

## Can I jump from a Usage bar to its sessions?

Yes. Click a bar on the Usage chart, or focus it and press Enter or Space. A bar with one session opens that session's timeline. A bar with several opens a short list sorted by the active metric (cost or tokens), and you pick one with a click or Enter. Bars with no sessions do nothing. Escape, a click elsewhere, or changing the range, provider, metric, or tab closes the list.

## Can New T3 task disturb a thread that is already running?

It never messages, changes or stops an existing thread. It only runs `t3 thread start`, which creates a new one. Two threads in the same project can still edit the same files when T3 Code runs them in the project folder. See [New T3 task](t3-tasks.md#what-it-can-and-cannot-touch).

## Where does my New T3 task prompt go?

To T3 Code on this machine, which sends it to the provider you picked. tracefleet-health does not store it.

## Can a handoff put two agents on the same files?

Not through tracefleet-health. It refuses while any thread runs, waits for an answer, or will resume by itself in that worktree, and checks again right before it starts the new one. You can still start the old thread again in T3 Code afterwards, so leave it stopped. See [Hand off and review](handoff-and-delegation.md#what-happens).

## Can a read-only review change my files?

No. The provider's command runs in an empty folder with its tools off or sandboxed, and gets the diff as text. See [Ask for a review](handoff-and-delegation.md#ask-for-a-review).

## Why does T3 Code show a new project after a handoff?

`t3 thread start` has no option for an existing worktree, so the handoff adds the worktree as a project to keep the work in one folder. Remove it in T3 Code when the branch is done.

## Why does a Board card say "Quota not reported"?

The Board reads quotas only from Omarchy's usage files under `~/.local/state/omarchy/agents/usage/`, and that provider has no session, weekly or monthly limit there. A provider you pay per call has none. The Usage page can still show a limit, because it also asks the vendor directly. A quota marked "last known" comes from a record Omarchy says is stale.

## Where do Usage limits come from?

Omarchy's usage files under `~/.local/state/omarchy/agents/usage/` are primary. If a file is missing, empty, stale, or stuck on "Waiting for auth", TraceFleet reads limits itself without writing credentials: Codex from local session rollouts, Claude and Grok from their usage/billing HTTP APIs, and Grok Bot from Cursor's `GetSandUsageStatus` using the OS keyring. The Limits panel shows the source.

## Will it switch to a healthy provider for me?

Never on its own. You choose, in one of two ways.

On a Failing or Slower than usual card, **Switch** asks you to confirm, then records a preferred provider for Tracefleet's chief-of-staff. In the Fleet Health window, **Use next** on a provider's card records that provider in one click. It takes a normal provider, or an idle one with calls in the last 7 days and less than 80% of its quota used. Neither button takes a provider that is slower, failing, still learning, or not reporting, and neither writes a preference from demo data. **Clear** removes the preference. A preference older than 24 hours is ignored.
