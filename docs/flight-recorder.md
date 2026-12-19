# Flight recorder

The flight recorder keeps the last 500 calls the collector received, in memory. When something goes wrong, it freezes that window to a file so you can see what led up to it. Nothing is written until a trigger fires.

## What triggers a snapshot

| Trigger | When it fires |
| --- | --- |
| `crash` | The collector hits an uncaught exception or an unhandled promise rejection. The collector writes the snapshot, prints the error, and exits with status 1. |
| `error_spike` | Five or more failed calls land within 60 seconds. |
| `red_provider` | A provider turns red: at least 5 of its last 20 calls, and 25% or more of them failed. It fires on the change into red, not on every red call. |
| `token_burn` | At least 20 million input and output tokens land within 10 minutes. |
| `manual` | You send `SIGUSR2` to the collector process. |

The three automatic triggers wait 10 minutes after each successful freeze before they can fire again. The `crash` and `manual` triggers never wait. A provider that is still red after its cooldown has ended is frozen on the next call that shows it red. If a snapshot cannot be written, the recorder reports the error and tries again on the next matching call.

To freeze one now:

```sh
kill -USR2 <collector pid>
```

## Where snapshots go

- Folder: `~/.local/state/tracefleet-health/flight/`. Set `TRACEFLEET_FLIGHT_DIR` to use another folder, or set `XDG_STATE_HOME` to move the default.
- Each snapshot is one JSON file named `flight-<time>-<reason>-<random>.json`.
- The folder is created with mode `0700`, and each file with mode `0600`. A file is written to a temporary name, flushed to disk, and then renamed, so you never see half a snapshot.
- At most 20 snapshots are kept. The oldest are deleted after each new one.

List them with:

```sh
tracefleet-health flight
```

The output gives each file's reason, freeze time, call count, size, and mode.

## What a snapshot holds

A snapshot is a JSON object with `version`, `reason`, `frozenAt`, `details`, `capacity`, and `calls`. Each entry in `calls` has the same fields as a line in `calls.jsonl`.

Before a call enters the buffer, and again before a snapshot is written, the recorder scrubs it:

- Fields whose names look like prompts, completions, message bodies, tool arguments, instructions, headers, cookies, authorization, user identifiers, and API keys are removed or replaced.
- Text values are cut at 500 characters. Bearer tokens, API keys such as `sk-…`, `xai-…`, `rk-…`, `pk-…` and `AIza…`, and `token`, `secret` or `password` assignments are replaced with `[redacted]`.
- Lists keep at most 50 items and objects at most 4 levels deep.

Scrubbing is a safety net, not a guarantee. The collector never stores prompt text in the first place, and it is still your job to keep prompt logging off in each tool.

## What it does not cover

- The recorder runs inside the collector. A canary result is written by `tracefleet-health canary run` straight to the store. The collector's buffer never sees it, so a canary failure cannot trigger a snapshot. Use `tracefleet-health status` to see the provider's current colour.
- Snapshots stay on the machine. Nothing is uploaded.

## Related

- [Troubleshooting: there are no flight snapshots](troubleshooting.md#there-are-no-flight-snapshots)
- [Canary runs](canary.md)
