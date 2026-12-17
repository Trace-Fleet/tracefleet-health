# Fleet Health Board

- The Board in `apps/fleet-health` reads `tracefleet-health status --window` (`15m`, `1h`, or `1d`). A status payload whose `window` is set and does not match the selected window is ignored. A failed read for a window the user has already left does not clear the cards. Confirmed Switch uses the window the visible cards were loaded for, which stays put until the next status arrives.
- Each card uses the status pill (`Normal`, `Slower than usual`, `Failing`, `Still learning`, `Not reporting`). `metrics` on the card is calls, error rate, typical reply, slow replies, and last seen for the lead model. Last seen is the newest call for that provider, including calls outside the window.
- Secondary Board text uses `Theme::boardNote`: foreground on a light theme; on a dark theme, yellow when it reaches 4.5:1 on the background, then accent, then foreground. Status badges use `Theme::statusInk` for green, yellow, and red with the same fallback. Learning and not-reporting badges use foreground. Matte Black stores `#b91c1c` in yellow, about 2.9:1 on `#121212`, so a slower badge there is accent.
- Vendor rails reuse the Usage chart colours. Missing Omarchy agent icons fall back to the provider's initial.
- Related: [[codebase/preferred-provider]], [[codebase/omarchy-plugin]]
