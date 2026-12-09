# Configure port and store

A user changes where the collector listens and writes with two environment variables, and gets a clear message and exit code 2 when the port is invalid.

## Sub-features

- `config-port` listens on `TRACEFLEET_HEALTH_PORT`.
- `config-store` writes to `TRACEFLEET_HEALTH_STORE`.
- `config-bad-port` prints `TRACEFLEET_HEALTH_PORT must be a whole number from 1 to 65535, got "<value>".` and exits 2.

## How to get to it (user POV)

- `TRACEFLEET_HEALTH_PORT=<port> TRACEFLEET_HEALTH_STORE=<file> pnpm --filter @tracefleet-health/collector start`

## Driving it with verify-collector

Preconditions:

- `node` on `PATH`. The `launch` step also needs `curl`, `ss` and `git`.

- **Port and store.** Run `eval "$($V launch)"`. It sets both variables, so its ready line shows the chosen port and the run's store path, and `$V doctor "$RUN"` shows the pid owns that port. After any `call-success` drive, `$V store "$RUN"` reads from the run's path, which proves the store variable was used.
- **Bad port.** Run `for p in abc 0 65536 " 80" 000; do TRACEFLEET_HEALTH_PORT="$p" node packages/collector/src/main.js; echo "exit $?"; done`. Each value prints the message above with its own `got "<value>"`, then `exit 2`. Save the output under `$RUN/evidence/` if you cite it.
- **Default store path.** Run `node --input-type=module -e 'import {configFrom} from "./packages/collector/src/config.js"; console.log(configFrom({XDG_STATE_HOME:""},"/h").storePath, configFrom({XDG_STATE_HOME:"/x"},"/h").storePath)'`. It prints `/h/.local/state/tracefleet-health/calls.jsonl /x/tracefleet-health/calls.jsonl`. This reads the config without binding a port.

## Gotchas

- Never run the bad-port check with the variable unset, empty, or set to a valid value such as `0080` (leading zeros are accepted). Each of those starts a real listener, on 4318 when unset or empty, and may collide with the user's own instance.
- The default store is `$XDG_STATE_HOME/tracefleet-health/calls.jsonl`, or `~/.local/state/tracefleet-health/calls.jsonl` when `XDG_STATE_HOME` is unset or empty. An empty `TRACEFLEET_HEALTH_STORE` also falls back to the default. Do not drive the default path. It is the user's real data.
