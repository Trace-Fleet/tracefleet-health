# Quick tips

A short guide to the buttons and words on the Fleet Health Board. [Full Help](https://github.com/Trace-Fleet/tracefleet-health/wiki/Full-Help) has the details.

## Choose the next provider

TraceFleet Health never switches provider by itself. These buttons record your choice in a file that [Tracefleet](https://github.com/Trace-Fleet/tracefleet)'s chief-of-staff reads. They do not move a running thread.

| Control | What it does |
| --- | --- |
| **Use next** | Records this card's provider as the preferred one, in one click. |
| **✓ Next up** | Marks the card that is the current choice. Selecting it again does nothing. |
| **Clear** | Removes the choice, so the chief-of-staff returns to its default. It is at the top of the Board, beside "Chief-of-staff prefers …". |

**Use next** works on a **Normal** card, and on an **Idle** card with less than 80% of every reported quota used. A choice expires after 24 hours.

## Pick the right button

| Button | Use it when | What it does |
| --- | --- | --- |
| **Switch** | A card is struggling or near its quota and offers another provider. | Asks you to confirm, then records the offered provider as the preferred one. |
| **New T3 task** | You have new work for this provider. | Starts a new T3 Code thread. It never touches an existing thread. |
| **Hand off / review**, **Hand off** tab | A stopped T3 Code thread has unfinished work that this provider should finish. | Commits the work, writes a note, and starts a new thread on the same branch and in the same folder. |
| **Hand off / review**, **Read-only review** tab | You want this provider's opinion on a branch, even while a thread works on it. | Sends the diff to the provider's own command. It changes no files. |

**Use next** and **Switch** write the same file. **Use next** picks the card you click. **Switch** picks the provider that the card offers.

## Read a card

The pill in the corner compares your calls in the selected window (15m, 1h, or 1d) with the 7 days before it.

| Pill | Meaning | What to do |
| --- | --- | --- |
| **Normal** | Replies and failures are in the usual range. | Use it. |
| **Idle** | It has calls in the last 7 days, but none in this window. | Nothing is wrong. Use it, or widen the window. |
| **Slower than usual** | 10% or more of calls fail, or a speed measure is at least 1.5 times its normal value. | Send new work elsewhere if you can. |
| **Failing** | 25% or more of calls fail, or a speed measure is at least 2 times its normal value. | Switch. |
| **Still learning** | It has fewer than 20 successful calls to compare with. | Keep using it. |
| **Not reporting** | It has no calls in the last 7 days. | Use it once, or check its telemetry. |

Two speed measures count: slow replies (the time that 1 in 20 replies exceeds) and the typical time to start answering. They count only when the window has at least 3 calls. The typical reply time never changes the pill. Failures count even with one call.

The headroom line below the sentence combines health and quota:

| Words | Meaning |
| --- | --- |
| **Has headroom** | Normal, with less than 80% of its quota used. |
| **Underused** | Idle, with quota to spare or no quota reported. |
| **Near quota** | 80% or more of a quota is used. |
| **Avoid for now** | The card is **Slower than usual** or **Failing**. |

## Read the bar symbol

The shape tells you the state, so you do not need to tell red from green:

| Symbol | State |
| --- | --- |
| ✓ | Normal |
| ▲ | Slower than usual |
| ◆ | Failing |
| □ | Still learning |
| ○ | Idle or Not reporting |
| ◇ | The bar cannot read the health data |

Press `D` in the Fleet Health window for a **Colorblind-safe** or **High contrast** palette, larger text, or to hide the symbol while everything is Normal. The symbol is shown by default.

## Is it them or you?

A card can show two separate signals:

- **Your calls.** The pill and the sentence come only from calls made on this machine.
- **The provider's status page.** A line such as "OpenAI status: degraded since 8:05. It's them, not you." comes from the provider. It appears only on **Slower than usual** and **Failing** cards, and it never changes the pill.

| Pill | Status line | Likely cause |
| --- | --- | --- |
| Struggling | Reports a problem | The provider. Switch, or wait. |
| Struggling | "no reported problems" | Your network, your account, one model, or an outage that is not posted yet. |
| Struggling | No line | The status page could not be read. |
