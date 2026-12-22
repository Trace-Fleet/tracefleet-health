# Display and accessibility

- One file drives both apps: `preferences.json` under `$XDG_CONFIG_HOME/tracefleet-health/` (`TRACEFLEET_HEALTH_PREFERENCES_FILE` overrides it). Fleet Health writes it (`src/preferences.cpp`, the only parser on that side). The bar only reads it (`Model.parsePreferences`). A missing or bad field falls back to its default. `autoHideWhenHealthy` defaults to false, so the bar icon is shown by default.
- The palettes are tables, not branches: `paletteTable()` in `theme.cpp` and `STATUS_PALETTES` in `Model.js` carry the same hex values. Change both together. The contrast tests in `model.test.js` and `fleet-health_tests.cpp` check every palette on all 24 fixture themes.
- Colorblind urgent is magenta, not vermilion. Amber and vermilion look alike to a deuteranope.
- Status glyphs: ✓ ▲ ◆ □ ○, and ◇ when the bar cannot read the data. Do not use ✔ (U+2714). Adwaita Sans and JetBrainsMono lack it, so Qt draws the colour emoji, which ignores the palette. ◌ (dotted ring) looked like ○ at pill size, so Still learning is □.
- The bar re-reads the preferences file on every 5 s status tick, because a file created after the shell started may raise no `FileView` watch event. The status Timer stays `running: true`, so a hidden icon comes back.
- `omarchy agent look plugin` drops env vars other than HOME, so the preferences override never reaches it. Render with a real `~/.config/tracefleet-health/preferences.json`, then remove it.
- `useNextWritesThePreferenceInOneClick` and `fleetKeepsProviderOrderAcrossWindows` already failed on main at 25e5ba5. They are not caused by this feature.
- Related: [[codebase/omarchy-plugin]], [[codebase/failure-highlight]], [[codebase/fleet-health-window]]
