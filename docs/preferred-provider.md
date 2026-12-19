# Preferred provider

When one provider is struggling and another is working normally, the health panel can ask you to switch. Confirming **Switch** writes a preferred-provider file. [Tracefleet](https://github.com/Trace-Fleet/tracefleet)'s chief-of-staff reads that file. Clearing it returns the chief-of-staff to its normal default.

The Fleet Health Board can also write the file without a struggling provider: **Use next** on a card picks that provider in one click.

The switch is never automatic.

## File path

The writer and the reader use the same path:

1. `$TRACEFLEET_PREFERRED_PROVIDER_FILE` if it is set
2. otherwise `$XDG_STATE_HOME/tracefleet/preferred-provider.json`
3. otherwise `~/.local/state/tracefleet/preferred-provider.json`

The file is owner-only (`0600`). Its directory is `0700`. The write goes to a temporary file in the same directory, then renames over the preference file.

## Schema

JSON, schema version 1:

```json
{"version": 1, "provider": "xai", "from": "openai", "setAt": "2026-12-17T20:10:00.000Z", "source": "health-panel", "reason": "Codex is failing; Grok is working normally."}
```

- `provider`: the chosen provider id (`anthropic`, `xai`, `openai`, `google`)
- `from`: the provider id the switch moves away from, or `null`. **Use next** writes `null`
- `setAt`: ISO-8601 UTC time the provider was chosen
- `source`: where it was chosen, for example `health-panel`, `fleet-health-app`, or `cli`
- `reason`: a short plain-text reason

## Staleness

A preference older than 24 hours is stale. The reader ignores it, the same as a missing file. `tracefleet-health switch --show` still prints the stored record and marks `stale: true`.

## History

Every switch or clear appends one JSON line to `provider-switches.jsonl` beside the preferred-provider file. Each line has the same fields as the preference, plus `action` (`switch` or `clear`). The history file is owner-only (`0600`).

## Commands

```sh
tracefleet-health switch --to xai --from openai --reason "Codex is failing; Grok is working normally." --source cli --window 15m
tracefleet-health switch --show
tracefleet-health switch --clear
```

`--to` judges the target in the chosen window (`15m`, `1h`, or `1d`; default `15m`). The health panel and the Board pass the window they are showing.

| Target's card | Accepted |
| --- | --- |
| Normal | Yes, whatever its quota says |
| Idle, with less than 80% of every reported quota used | Yes |
| Idle, with 80% or more of a quota used | No |
| Slower than usual, Failing, Still learning, Not reporting | No |

An idle provider always has calls in the last 7 days; without them it is Not reporting. An idle provider with no reported quota is accepted, because a provider you pay per call has no quota to report. Quotas come from Omarchy's usage files.

`--to` also refuses while `tracefleet-health demo` is showing demo data, so a demo card cannot write a real preference. Switch offers only the known provider ids.
