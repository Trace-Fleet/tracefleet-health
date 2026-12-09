# Omarchy Bar Plugin

- `omarchy agent look plugin` renders only the bar strip, never the PopupCard. To see the real popup, run a second Quickshell config that loads `BarWidget.qml` in a layer-shell strip, sets `popupOpen`, and captures the screen with `grim`.
- The first real `status` run overwrites the look tool's `--set` values.
- The shell has no green colour role. The widget reads `green`, then `color2`, from the theme's `colors.toml`.
- Pointer input cannot be injected on this machine (`/dev/uinput` is root-only, and there is no ydotool). Drive buttons by calling their `clicked()` signal from the harness.
- On 2026-12-09 the running shell kept the old widget after the files behind the `~/.config/omarchy/plugins/tracefleet.health` symlink changed. It logged "Local plugin changed" but never registered the new IPC target, and `omarchy-shell shell reloadPlugins` did not help. A shell restart was not tried. The cause is unconfirmed.
- Related: [[codebase/status-feeds]]
