---
name: verify-collector
description: Drive the tracefleet-health collector (OTLP/HTTP JSON and protobuf receiver on 127.0.0.1 that writes ApiCall lines to calls.jsonl) the way a user does, by pointing a real Claude Code, Grok Build, Antigravity CLI or Codex CLI run at an isolated instance, and capture evidence. Use to prove any change to packages/collector works in the real app, not only in node --test.
---

# Verify the collector

The collector is the only user-facing surface today. A user starts it, exports `OTEL_*` variables so Claude Code sends OTLP logs to it, and reads `calls.jsonl`. This skill does exactly that against a disposable instance.

Everything goes through one helper, run from the repo root:

```sh
V=.claude/skills/verify-collector/bin/verify-collector
```

## Launch

```sh
eval "$($V launch)"
```

It picks a free port, starts `node packages/collector/src/main.js` detached with `TRACEFLEET_HEALTH_PORT` and `TRACEFLEET_HEALTH_STORE` pointing into a new run dir, waits for the ready line `tracefleet-health collector on http://127.0.0.1:<port>`, and prints:

```
RUN=<repo>/.potetos/verify-collector/<timestamp>-<pid>
URL=http://127.0.0.1:<port>
PID=<pid>
```

The `eval` sets `RUN`, `URL` and `PID` in your shell. Every other command takes `$RUN`. No install, build or seed data is needed: the collector has no dependencies and creates its store on the first write. `.potetos/` is gitignored.

Never drive port 4318 or `~/.local/state/tracefleet-health/calls.jsonl`. Those belong to the user's own collector. Each launch is isolated, so several runs can go side by side.

## Doctor

```sh
$V doctor "$RUN"
```

Read-only. It checks the pid is alive, that pid owns the port, `POST /v1/traces {}` answers 200, and the files in `packages/collector/src` still hash the same as at launch. A `WARN packages/collector/src changed` means the instance runs old code: clean up and launch again before you trust any result.

## Drive

| Command | What it does |
| --- | --- |
| `$V claude "$RUN" [prompt]` | Runs real `claude -p --model haiku` with `CLAUDE_CODE_ENABLE_TELEMETRY=1`, logs and metrics exporters on `otlp`, `OTEL_EXPORTER_OTLP_PROTOCOL=http/json` and the endpoint set to this instance. It passes them both as process env and through `--settings`, because an `env` block in `~/.claude/settings.json` overrides process env. Default prompt `Reply with exactly the word: ok`. Costs one small Haiku call. Needs a signed-in `claude`. |
| `$V grok "$RUN" [prompt]` | Runs real `grok -p` with `GROK_EXTERNAL_OTEL=1`, logs and metrics exporters on `otlp`, `http/protobuf` (Grok has no JSON exporter) and the endpoint set to this instance, every `OTEL_LOG_*` content gate at `0`, `--no-memory`, and a leader socket inside the run dir. Default prompt `Reply with exactly the word: ok`. Costs one small Grok call. Needs a signed-in `grok`. |
| `$V antigravity "$RUN" [prompt]` | Runs real `agy --model gemini-4-neon-low -p` from the evidence folder with `ANTIGRAVITY_OTEL_ENABLED=1`, logs on `otlp` over `http/protobuf`, traces off and the endpoint set to this instance. Default prompt `Reply with exactly the word: ok`. Costs one small Gemini call. Needs a signed-in `agy`. |
| `$V codex "$RUN" [prompt]` | Runs real `codex exec` read-only at low effort from the evidence folder, with `-c` overrides that send JSON logs to this instance and keep prompts out. It does not touch `~/.codex/config.toml`. Default prompt `Reply with exactly the word: ok`. Costs one small Codex call. Needs a signed-in `codex`. |
| `$V post "$RUN" <logs\|metrics\|traces\|any-path> <file\|fixture> [content-type]` | POSTs a body to `/v1/<signal>`. A bare name resolves first in this skill's `fixtures/` (`api-error-529.json`), then in `packages/collector/test/fixtures/claude-code-2.1.340/` (`logs.json`: two real `api_error` records, no successes; `metrics.json`; `api-request.documented.json`: one `api_request` built from the docs). Content type defaults to `application/json`. |
| `$V store "$RUN"` | Prints `calls.jsonl` with its file and folder modes, and snapshots it into evidence. |

The real `claude`, `grok`, `agy` and `codex` runs are the user paths. Use `post` for cases Claude Code will not produce on demand (an `api_error`, a protobuf body, malformed JSON), and say so in the proof.

The feature map in [features/README.md](features/README.md) has the recipe for each feature.

## Evidence

Every `claude`, `post` and `store` call writes a numbered folder under `$RUN/evidence/`:

- `claude`: `prompt.txt`, `claude-version.txt`, `settings.json`, `stdout.txt`, `stderr.txt`, `exit_code`.
- `grok`: `prompt.txt`, `grok-version.txt`, `env.txt`, `stdout.txt`, `stderr.txt`, `exit_code`.
- `antigravity`: `prompt.txt`, `agy-version.txt`, `env.txt`, `stdout.txt`, `stderr.txt`, `exit_code`.
- `codex`: `prompt.txt`, `codex-version.txt`, `config.txt`, `stdout.txt`, `stderr.txt`, `exit_code`.
- `post`: `command.txt`, `request.json`, `status`, `response.json`.
- `store`: `calls.jsonl` and `modes.txt`, or `absent.txt` when nothing was written.

Proof standards:

- Drive the real path: a real Claude Code, Grok, Antigravity or Codex process exporting to the collector over HTTP. Do not call `createCollector` or `toApiCalls` directly. That is what the unit tests do.
- Capture the action and the result: the drive folder, then a `store` snapshot taken after it.
- Check side effects, not only status codes. A 200 on `/v1/logs` proves nothing until `store` shows the new line. A 200 on metrics or traces must leave the store unchanged.
- Check privacy on every stored line: no `user.id`, organization, or prompt text. `jq -r 'keys|join(",")'` should list only the `ApiCall` fields.
- Check modes: the store is `600` and its folder `700`.

## Cleanup

```sh
$V cleanup "$RUN"
```

It kills only the pid this run started, copies `collector.log` into evidence, and removes the store and pid file. `$RUN/evidence/` stays. Run cleanup after every failed attempt too. Delete old run dirs under `.potetos/verify-collector/` by hand once their proof is no longer needed.

## Helpers

`bin/verify-collector` is the only helper. Run it with no arguments for usage. `fixtures/api-error-529.json` is a crafted OTLP logs body with one `api_error`: `status_code` 529, `attempt` 2, and a 600-character error. It needs `node`, `curl`, `ss`, `git` and, for `claude`, the `claude` CLI and `jq`, for `grok`, the `grok` CLI, for `antigravity`, the `agy` CLI, and for `codex`, the `codex` CLI.
