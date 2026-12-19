# Preferred provider file

- Confirmed Switch writes schema version 1 JSON for Trace-Fleet/tracefleet's chief-of-staff. Path: `$TRACEFLEET_PREFERRED_PROVIDER_FILE`, else `$XDG_STATE_HOME/tracefleet/preferred-provider.json`, else `~/.local/state/tracefleet/preferred-provider.json`.
- Atomic write: temp file in the same directory, then rename. File `0600`, directory `0700`. History: `provider-switches.jsonl` beside it, one line per `switch` or `clear`.
- `tracefleet-health switch --to` takes a target that `canUseNext` (`packages/health/src/routing.js`) accepts in `--window`: `normal`, or `idle` with `weekCalls > 0` and under 80% of every reported quota. See [[codebase/provider-routing]]. The window is `15m` by default, and the bar panel and the Fleet Health Board pass the one they are showing. It refuses while demo data is showing. Switch targets are known provider ids only. Switch asks for confirmation first, and the Board's **Use next** does not (`from` is `null`); Cancel stays if the target disappears. `--clear` deletes the file.
- Readers treat `setAt` older than 24 hours as stale and ignore it. `status` exposes a fresh preference as `preference`.
- Tests must set `TRACEFLEET_PREFERRED_PROVIDER_FILE` and `XDG_STATE_HOME` to temp paths, because `status` and `switch` read Omarchy's quota files from the latter. Never write the real `~/.local/state`.
- Related: [[codebase/omarchy-plugin]], [[plans/fleet-health]]
