# Collector verification map

This directory is the maintained source for verifying the user-facing behavior of the tracefleet-health collector. Read this index before driving it, then use the matching feature file as the recipe.

## Baseline preconditions

- Run from the repo root with `V=.claude/skills/verify-collector/bin/verify-collector`.
- `eval "$($V launch)"` started a fresh instance and set `RUN`.
- `$V doctor "$RUN"` passes with no `WARN`.
- Never drive an instance this run did not start, and never port 4318.
- `node`, `curl`, `ss` and `git` are on `PATH`, `claude` and `jq` too for the Claude Code drives, `grok` for the Grok drives, `agy` for the Antigravity drives, and `codex` for the Codex drives.

## Driving conventions

- Start each recipe from a fresh launch unless its preconditions say otherwise. The store only grows, so line counts are relative to the last `store` snapshot.
- Prefer `$V claude`, `$V grok`, `$V antigravity` or `$V codex` for anything those tools can produce. Use `$V post` only for inputs it cannot produce on demand, and name the substitution in the proof.
- Treat every command as literal.

## Proof and skip reporting

- A proof is the drive's evidence folder plus a `store` snapshot taken after it.
- Record the feature file and sub-feature ID with each evidence folder you cite.
- Report a path you could not drive with the command you tried and the missing precondition, such as a signed-out `claude`. Never report it as verified through another path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-collector`, `Gotchas`.

## Features

- [Store Claude Code API calls](./claude-code-calls.md) covers `api_request` and `api_error` events becoming `ApiCall` lines, privacy, and file modes.
- [Store Grok Build API calls](./grok-calls.md) covers `grok_code.api_request` and `grok_code.api_error` becoming `ApiCall` lines with provider `xai`, protobuf intake, and privacy.
- [Store Antigravity API calls](./antigravity-calls.md) covers `antigravity.gen_ai.usage` becoming `ApiCall` lines with provider `google`, failures, and privacy.
- [Store Codex API calls](./codex-calls.md) covers Codex requests and replies becoming `ApiCall` lines with provider `openai`, failures, and privacy.
- [Reject what it cannot read](./request-errors.md) covers the 415 protocol hint, 400 for bad bodies, and 404 for unknown paths.
- [Accept metrics and traces without storing](./ignored-signals.md) covers `/v1/metrics` and `/v1/traces`.
- [Configure port and store](./configuration.md) covers `TRACEFLEET_HEALTH_PORT`, `TRACEFLEET_HEALTH_STORE`, and the invalid-port exit.
