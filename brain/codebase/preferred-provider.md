# Preferred provider file

- Confirmed Switch writes schema version 1 JSON for Trace-Fleet/tracefleet's chief-of-staff. Path: `$TRACEFLEET_PREFERRED_PROVIDER_FILE`, else `$XDG_STATE_HOME/tracefleet/preferred-provider.json`, else `~/.local/state/tracefleet/preferred-provider.json`.
- Atomic write: temp file in the same directory, then rename. File `0600`, directory `0700`. History: `provider-switches.jsonl` beside it, one line per `switch` or `clear`.
- `tracefleet-health switch --to` refuses a target whose card is not `normal`. The panel and Fleet Health ask for confirmation first. `--clear` deletes the file.
- Readers treat `setAt` older than 24 hours as stale and ignore it. `status` exposes a fresh preference as `preference`.
- Tests must set `TRACEFLEET_PREFERRED_PROVIDER_FILE` to a temp path. Never write the real `~/.local/state`.
- Related: [[codebase/omarchy-plugin]], [[plans/fleet-health]]
