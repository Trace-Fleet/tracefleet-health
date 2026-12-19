# ApiCall Shape

- The collector appends one JSON line per model call to `calls.jsonl`. `packages/collector/src/normalise.js` builds it, and every key below is always present.
- Identity: `source` (the emitting tool: `claude_code`, `grok_code`, `codex`, `gemini_cli`, `antigravity`, or `canary` for a scheduled probe), `provider` (`anthropic`, `xai`, `openai` or `google`), `model`.
- Canary marker: `canary` is `true` only on rows the canary runner wrote. The health parser reads it as `canary: false` when the field is missing, so older rows stay user calls. `userCalls` drops canary rows from Sessions and Usage. See [[codebase/canary]].
- Outcome: `ok`, `statusCode`, `error` (at most 500 characters), `attempt`.
- Timing: `at` (ISO time), `durationMs`, `ttftMs`. `durationMs` is required when `ok` is true for every source except Codex, where an unmatched reply may keep `durationMs: null` so tokens are still stored; latency stats skip those rows. Grok marks `duration_ms` optional on `api_error` and Antigravity sends none on a failure, so failed calls may have `durationMs: null`.
- Tokens: `inputTokens`, `outputTokens`, `reasoningTokens`, `cacheReadTokens`, `cacheCreationTokens`.
- Money: `costUsd`.
- Correlation: `sessionId`, `requestId`.
- A field the source does not report is `null`, never guessed. Claude Code reports no reasoning tokens, so its `reasoningTokens` is always `null`. Grok reports no request id and no per-call TTFT, so its `requestId` and `ttftMs` are always `null`. Codex reports tokens and TTFT on `codex.sse_event` replies, no cost, and `requestId` stays `null` because Codex `turn_id` is per turn, not per request. Antigravity reports no cost, so its `costUsd` is always `null`. Gemini CLI reports no cost and no request id, so `costUsd` and `requestId` are always `null`, and it reports reasoning tokens from `thoughts_token_count`.
- The health engine reads only `provider`, `model`, `ok`, `at`, `durationMs`, `ttftMs` and `costUsd`. It counts every call, a failed one without a duration included, in the error rate, and takes latency from successful calls only.
- Related: [[codebase/claude-code-otlp]], [[codebase/grok-otlp]], [[codebase/codex-otlp]], [[codebase/antigravity-otlp]]

