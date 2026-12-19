# Fleet Health window

- Usage (`UsageView.qml`) is a hero total, a vendor chart with axis labels and a focus tooltip, a five-metric strip, a stacked cost-by-type bar, and a model/hour table. Plan billing still leads with the plan, not a dollar spend figure.
- Sessions (`SessionsView.qml`) is one fixed-width grid: Provider, Model, Status, Started, Duration, Tokens, Cost, Errors. Model is the only column that elides. Started is wide enough for `Qt.DefaultLocaleShortDate`. Numbers are right-aligned. The table uses the scroll viewport width, and grows past it only when the fixed columns do not fit. Hover fill is `selection` only when `Theme::textReadsOn` says foreground and secondary both clear 4.5:1 on that fill (Matte Black `#515151` does not). Keyboard focus is a foreground bar on the page background, not that fill.
- Do not paint secondary text with raw `muted`. `Theme::secondary` keeps `muted` only when it clears WCAG AA (4.5:1) on the background, else yellow, accent, then foreground. Matte Black's yellow is `color3` (`#b91c1c`) and fails on `#121212`.
- Vendor swatches and the type bar come from `Theme::vendorMark` / `Theme::typeMark` (palette roles, 3:1 on the background). Vendors are claimed in a fixed order, so a later provider skips a hue an earlier one already took. No private hex palette.
- Fleet (`FleetMapView.qml`) and Replay (`ReplayView.qml`) tabs, `F` and `R`: the live map and the scrubber. See [[codebase/fleet-map]] and [[codebase/replay-scrubber]].
- Related: [[codebase/usage-aggregation]], [[codebase/session-list]]
