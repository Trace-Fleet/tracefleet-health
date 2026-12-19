# Failure highlight

- The engine decides severity, QML only paints it. `packages/health/src/view.js` sets `severity` (`urgent`, `warning`, or `null`) on the panel, each card, each detail row, and each status note. Never add a QML heuristic for it.
- Card and panel severity come from the state: Failing is urgent, Slower than usual is warning. A detail row takes its own verdict's level (`red` to urgent, `amber` to warning) through its `metric`. Typical reply and Cost per call have no metric, so they never highlight.
- A status note takes its feed level: major and critical are urgent, minor and maintenance are warning. It is only set on a card that alerts.
- `apps/omarchy-plugin/tracefleet.health/Model.js` holds the contrast rule. Each highlight role tries its semantic colour, then the accent, then the text. The first one that clears `CONTRAST_MIN` (4.5) on the surface it paints on wins. Pill ink is checked on the tinted pill (`PILL_TINT` over the card), not the bare card.
- Matte Black defines `green` as `#FFC107`, which is amber. A Normal card therefore uses the same colour as a Slower card there. The pill text and the dot shape still tell them apart, so this is the theme's palette, not a bug in the highlight.
- Matte Black's yellow warning misses 4.5:1 on its card, so warnings fall back to the accent there. Its red reads on the card but not on its own tinted pill, so the pill checks the pill surface.
- Tests: `packages/health/test/highlight.test.js` and `status.test.js` (engine), `apps/omarchy-plugin/test/model.test.js` (contrast on every theme in `test/fixtures/omarchy-themes.json`).
- Related: [[codebase/omarchy-plugin]], [[codebase/status-feeds]]
