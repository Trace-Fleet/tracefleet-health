# Gemini CLI OTLP Telemetry

- Gemini CLI reads `telemetry` from `~/.gemini/settings.json`. `ops/install.sh` writes `{enabled: true, target: "local", otlpEndpoint: "http://127.0.0.1:4320", otlpProtocol: "http", logPrompts: false}` (the fanout relay, see [[codebase/otlp-fanout]]). It skips when `~/.gemini` is absent.
- The installer uses `telemetry = (telemetry // {}) | (del(.outfile) + ours)`. An `outfile` would send telemetry to a file and override `otlpEndpoint`, so it is removed. `target` is set to `local`. Uninstall removes only keys whose values equal ours and deletes an empty `telemetry`. A preflight refuses before any write when the JSON is invalid or `telemetry` is not an object.
- Gemini CLI env overrides are not handled. A `GEMINI_TELEMETRY_*` shell variable may override the file, and the installer does not check for it.
- Events are `gemini_cli.api_response` (a successful reply) and `gemini_cli.api_error` (a failed call). The collector maps both in `packages/collector/src/normalise.js` (`geminiCliResponse`, `geminiCliError`) with `source` `gemini_cli` and provider `google`.
- Token mapping: `input_token_count` includes cached tokens, so `inputTokens` is `max(0, input_token_count - cached_content_token_count)`. `cached_content_token_count` becomes `cacheReadTokens`. `thoughts_token_count` becomes `reasoningTokens`. `output_token_count` becomes `outputTokens`. `costUsd` is always `null`.
- Duration is `duration_ms`, or `duration` when `duration_ms` is absent. The status is `status_code`. A failed call keeps its error text as `error.message`, falling back to `error_type`, capped at 500 characters.
- Prompt and response bodies are not stored. The fixture also carries `user.email` and `response_text`, and tests check neither reaches the store.
- Fixtures are documented shapes, not captured output: `packages/collector/test/fixtures/gemini-cli-0.34.0/`. The Gemini CLI binary was not installed when they were written, so do not treat them as proof of a live capture. Re-capture on a real CLI before trusting a new version.
- Antigravity CLI (`agy`) is a separate path with its own events (`antigravity.gen_ai.usage`). Its calls also land on the Gemini card, because the provider is `google`. See [[codebase/antigravity-otlp]].
- Related: [[codebase/api-call]], [[codebase/codex-otlp]], [[codebase/canary]]
