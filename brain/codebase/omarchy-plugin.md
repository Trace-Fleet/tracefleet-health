# Omarchy Bar Plugin

- `omarchy agent look plugin` renders only the bar strip, never the PopupCard. To see the real popup, run a second Quickshell config that loads `BarWidget.qml` in a layer-shell strip, sets `popupOpen`, and captures the screen with `grim`.
- The first real `status` run overwrites the look tool's `--set` values.
- The shell has no green colour role. The widget reads `green`, then `color2`, from the theme's `colors.toml`.
- Pointer input cannot be injected on this machine (`/dev/uinput` is root-only, and there is no ydotool). Drive buttons by calling their `clicked()` signal from the harness.
- On 2026-12-09 the running shell kept the old widget after the files behind the `~/.config/omarchy/plugins/tracefleet.health` symlink changed. It logged "Local plugin changed" but never registered the new IPC target, and `omarchy-shell shell reloadPlugins` did not help.
- Cause, confirmed on 2026-12-19: the shell watches `~/.config/omarchy/plugins` with `inotifywait -r`, which does not follow symlinks. Writes into the symlink target (the checkout) raise no event, so a checkout update never reloads the plugin. Tested with a symlinked tree in `/tmp`: writes through the link gave no events, direct writes did. A shell started before the checkout changed keeps the old QML until `omarchy-restart-shell`. Check the running code by running the data command first (`tracefleet-health status`), not by looking at the panel.
- Palettes, glyphs and auto-hide: [[codebase/accessibility]].
- Panel highlights (warning and urgent colours, the 4.5:1 contrast helper, and the Matte Black quirks) are described in [[codebase/failure-highlight]].
- Related: [[codebase/status-feeds]]
