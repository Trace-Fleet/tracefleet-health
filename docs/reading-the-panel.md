# Reading the panel

This page describes everything the bar dot and the panel show. The words here match the words on screen.

## The dot

The bar shows one status symbol for all your AI providers. Its shape and colour show the worst state of any provider, so one struggling provider is enough to change it. The symbol refreshes every 5 seconds and always compares the last 15 minutes with the 7 days before them.

Each state has its own shape, so you can read it without telling colours apart, even in greyscale.

| Symbol | Colour (theme default) | State | Meaning |
| --- | --- | --- | --- |
| ◆ Diamond | Red | Failing | At least one provider fails often or is much slower than usual. |
| ▲ Triangle | Amber | Slower than usual | At least one provider is slower than usual or fails more than usual. |
| □ Hollow square | Text colour | Still learning | At least one provider does not have enough history yet to say what normal is. |
| ✓ Check mark | Green | Normal | Every provider that reports is within its normal range. |
| ○ Hollow ring | Grey | Idle | No provider is normal, failing or still learning, and at least one has calls in the last 7 days but none in the window. |
| ○ Hollow ring | Grey | Not reporting | No provider has sent any calls in the last 7 days. |

A ◇ hollow diamond is not a state. It means the bar could not read `tracefleet-health status`. See [The dot is a hollow diamond](troubleshooting.md#the-dot-is-a-hollow-diamond).

The symbol is always shown. To hide it while every provider is normal, turn on **Auto-hide top-bar icon when healthy** in [Display and accessibility](#display-and-accessibility).

## The panel

Click the dot to open the panel. The panel has three parts, from top to bottom:

1. **AI providers.** The title, with a **15m**, **1h**, and **1d** toggle. The toggle changes the window that the cards compare with the 7 days before it. The bar dot keeps using 15 minutes.
2. **The summary line.** One sentence that answers "is anything wrong?", for example "1 of 4 providers slower than usual".
3. **One card per provider.** Cards are sorted worst first: Failing, Slower than usual, Still learning, Normal, Idle, then Not reporting.

## A provider card

Each card shows:

- The provider's status symbol, its name, its maker, and the model it used most. If you used more than one model, the card shows the worst one and adds "+1 model" or "+N models".
- A pill with the card's state: **Failing**, **Slower than usual**, **Still learning**, **Normal**, **Idle**, or **Not reporting**.
- A plain sentence, for example "Replies take 2.1 s, normally 0.8 s. No failures."
- A small chart of reply times across the window. The shaded band is the **Normal range**: the usual spread of reply times over the last 7 days. The chart has no band while the provider is still learning.
- While the provider is still learning, a progress bar instead of the chart, for example "Seen 3 of 20 successful calls".

Failing and Slower than usual cards open with their details showing. Other cards stay short. Select **Details** to open them.

## The details

| Label | Meaning |
| --- | --- |
| Typical reply | Half of replies finish faster than this. |
| Slow replies | 1 in 20 replies takes longer than this. |
| Starts answering | How long a reply takes to begin arriving. |
| Failed calls | Calls that ended in an error, out of every call in this window. |
| Cost per call | What one call costs on average, as the tool reports it. |

A dash (–) means the tool does not report that value. For example, Grok Build does not report when a reply starts arriving.

## Highlighting

When something is wrong, the panel colours the exact words that explain it. The shared health engine decides which rows are highlighted, so the bar, the terminal view, the Board, and the fleet map agree.

- **Red (Failing)** marks a provider, row, or note that is failing: the card's pill, its sentence, and the rows or note that show the failure.
- **Amber (Slower than usual)** marks slower-than-usual rows and notes.

The highlight is in addition to the words and the pill, so the state is never shown by colour alone. A row is only highlighted when its own verdict is not normal:

- **Failed calls** is red at 25% or more failures and amber at 10% or more.
- **Slow replies** and **Starts answering** are amber at 1.5 times normal and red at 2 times normal. They are never highlighted on fewer than 3 calls.
- **Typical reply** and **Cost per call** are never highlighted.

A highlighted row is bold as well as coloured. The terminal view shows the same rows in bold, with colour only when the terminal has colour on.

On the Board and the fleet map, **Error rate** carries the Failed calls verdict and **Slow replies** carries the Slow replies verdict. A flagged value there takes the same colour and bold as its row in the panel. **Typical reply** is never highlighted on either. The Board does not show **Starts answering** or **Failed calls**, so those rows are only highlighted in the panel.

The summary line takes the worst colour of any card. The bar symbol already uses the same state, so a red diamond means a red summary.

A provider's own status note takes the colour of its status page: a major outage or critical incident is red, and a minor incident or maintenance is amber. The note is only highlighted on a card that is Failing or Slower than usual.

Amber and red are the theme's warning and urgent colours with the **Theme default** palette. The **Colorblind-safe** and **High contrast** palettes replace them, as described in [Display and accessibility](#display-and-accessibility). If a colour is too faint to read on the card, the panel uses the accent or the text colour instead, so every highlighted line still meets 4.5:1 contrast on its card.

## Display and accessibility

Select **Display** in the Fleet Health window, or press `D`, to change how the window and the bar look. Changes apply at once to the window and the Omarchy bar, without a restart.

| Setting | Choices | What it does |
| --- | --- | --- |
| **Palette** | **Theme default**, **Colorblind-safe**, **High contrast** | **Theme default** uses the Omarchy theme's colours. **Colorblind-safe** never relies on red against green: Normal is blue, Slower than usual is amber, Failing is magenta, and Idle is a neutral grey. **High contrast** uses the strongest text, status and surface colours for the theme's light or dark mode. |
| **Text scale** | **100%**, **115%**, **130%** | Makes the text in the Fleet Health window larger. The bar follows Omarchy's own size. |
| **Stronger card & badge borders** | On or off (off) | Draws thicker, darker borders around cards and pills. |
| **Visible keyboard focus rings** | On or off (on) | Draws a clear ring around the control that has keyboard focus. |
| **Calm / reduced-motion indicators** | On or off (off) | Turns off opening and closing animations. |
| **Auto-hide top-bar icon when healthy** | On or off (off) | Hides the bar symbol while every provider is Normal. It comes back as soon as any provider is Slower than usual, Failing, Still learning, Idle or Not reporting, or when the bar cannot read the health data. |

Every palette keeps status text, pills and highlights at 4.5:1 contrast or more on light and dark Omarchy themes.

The settings live in `~/.config/tracefleet-health/preferences.json`, or under `$XDG_CONFIG_HOME` when it is set. Only your user can read the file. If the file is missing or cannot be read, everything uses its default.

## Extra lines on a Failing or Slower than usual card

- **The provider's own status.** For example "OpenAI status: degraded since 8:05. It's them, not you." The line comes from the provider's public status page. It is left out if the status page cannot be reached.
- **Who is working normally.** For example "Grok and Claude are working normally." Use it to decide which tool to switch to.
- **Switch.** Asks you to confirm, then writes the preferred provider for Tracefleet's chief-of-staff. It only offers a known provider whose card is Normal in the window the panel is showing. Switch is refused while the panel shows demo data. If the target disappears while you are confirming, **Cancel** stays available. After a preference is set, the panel shows it and **Clear** removes it.

## When a card changes state

A card leaves **Still learning** after 20 successful calls in the 7 days before the window.

After that, a card turns:

| State | When |
| --- | --- |
| Slower than usual | 10% or more of calls fail, or slow replies or the time to start answering reach 1.5 times their normal value. |
| Failing | 25% or more of calls fail, or slow replies or the time to start answering reach 2 times their normal value. |

Speed counts only when the window has at least 3 calls. Failures always count, even with one call.

A model with no calls in the window is **Idle**, even if it is still learning. A card is **Idle** when its provider has calls in the last 7 days but none in the window. It is **Not reporting** only when the provider has no calls in the last 7 days. Idle is quiet, not an alert: the tool's telemetry works, the tool was just not used in this window.

When a provider has several models, the card shows the worst one. A model that is still learning does not hide a normal model on the same provider. A provider with only still-learning models shows **Still learning**. Failing and slower models outrank both.

## The Fleet Health window

The Board tab in the Fleet Health app reads the same `status` JSON as this panel. **15m**, **1h**, and **1d** sit beside the summary. **Refresh** is in the window toolbar. The selected page and the selected window are a solid accent chip, with black or white text so the label stays readable. Keyboard focus, press, and hover draw a border in that text colour. The other controls use the page colour and the theme's foreground. The cards use the same pills and sentences as the panel.

The Board lays the cards in two columns when the window is wide, and one column when it is narrow. A card shows the vendor mark, the pill, the sentence, and, when the payload has them:

| Label | Meaning |
| --- | --- |
| Calls | Calls in the selected window. |
| Error rate | Share of those calls that failed. |
| Typical reply | Half of replies finish faster than this. |
| Slow replies | 1 in 20 replies takes longer than this. |
| Last seen | When the newest stored call for that provider arrived. **Not seen yet** means the store has none. |

A card with no calls in the window still shows Calls as 0, Last seen when a call exists outside the window, and the learning line when the provider is still learning. **Clear** works as in the panel. **Switch** goes to the recommended provider when the card has a recommendation, and is judged in the window the Board is showing. **Error rate** and **Slow replies** are highlighted under the same rules as the panel's Failed calls and Slow replies, as described in [Highlighting](#highlighting).

### Headroom, role and Use next

Each Board card also helps you decide where the next piece of work goes.

- **Best for.** What the provider suits best: Claude for UI & architecture, Codex for implementation & tests, Grok for security & review, Gemini for large-context research. It is a fixed hint, not a measurement.
- **Headroom.** How much of the provider's fullest quota (session, weekly or monthly) is left, for example "Underused · 64% of weekly quota left". "Last known" means Omarchy's record is stale. "Quota not reported" means there is no record.

| Word | Meaning |
| --- | --- |
| Has headroom | Normal, with less than 80% of the quota used. |
| Underused | Idle, with less than 80% of the quota used or no quota reported. |
| Near quota | 80% or more of the quota is used. Shown in the warning colour. |
| Avoid for now | Slower than usual or Failing. |

- **Use next.** Writes the provider to the [preferred-provider file](preferred-provider.md) in one click. The chosen card gets a stronger border and its button reads **✓ Next up**. The button works on Normal cards, and on Idle cards with headroom. It is off on every other card and while demo data is showing.
- **New T3 task.** Opens a composer that starts a new T3 Code thread on that card's provider. It works in every card state. See [New T3 task](t3-tasks.md).
- **Hand off / review.** Opens a dialog that moves a stopped T3 Code thread to that card's provider on the same branch, or asks the provider for a read-only review. It works in every card state. See [Hand off and review](handoff-and-delegation.md).
- **Recommended.** A card that is Near quota, Slower than usual or Failing names the healthiest provider with headroom. Normal comes before Idle, then the most quota left. **Switch** on that card asks you to confirm, then switches to that provider. The line is left out when no provider qualifies.

If the panel shows no highlight but `tracefleet-health status` does, see [A highlight is missing from the panel](troubleshooting.md#a-highlight-is-missing-from-the-panel).
