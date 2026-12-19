# Provider routing cues

- `packages/health/src/routing.js` owns headroom, Use next eligibility and the recommendation. `view.js` puts `role`, `weekCalls`, `headroom`, `useNext` and `recommend` on each card. The Board only paints them. Roles live in `providers.js`.
- Headroom is the fullest of the session, weekly and monthly meters. 80% used (`LOW_QUOTA_PERCENT`, on the rounded percent the card shows) is `low`.
- A missing quota does not block an idle target, since API-billed providers have none. A normal target is accepted at any quota, but is never recommended at 80% or more.
- `status` and `switch` read only Omarchy's usage files (`reportedLimits`). The bar runs `status` every 5 seconds, so it must not call `mergeVendorLimits`, which does HTTP with vendor credentials. The Usage page still does, so it can show a limit the Board calls not reported.
- `switchTo` stays normal-only, because the bar panel switches to `switchTo[0]` and records `hint` ("X is working normally") as the reason. Idle targets go only in `recommend`, which carries its own reason.
- The fleet map and replay read no quota, so `fleetMap` drops `headroom`, `useNext` and `recommend`.
- `ProviderState.js` translates roles by their English text. `routing.test.js` fails when a registry role is missing there or in a catalog.
- Qt: the window's Space shortcut beats a focused button unless the button claims `Keys.onShortcutOverride`. `PaletteButton` does, only with `visualFocus`. The offscreen platform has `useHoverEffects` off, so a hover test must set `hoverEnabled`.
- Related: [[codebase/preferred-provider]], [[codebase/provider-card-states]], [[codebase/fleet-health-board]]
