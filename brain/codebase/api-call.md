# ApiCall Shape

- The collector appends one JSON line per model call to `calls.jsonl`. `packages/collector/src/normalise.js` builds it, and every key below is always present.
- Identity: `source` (the emitting tool: `claude_code`, `grok_code`, `codex` or `antigravity`), `provider` (`anthropic`, `xai`, `openai` or `google`), `model`.
- Outcome: `ok`, `statusCode`, `error` (at most 500 characters), `attempt`.
- Timing: `at` (ISO time), `durationMs`, `ttftMs`. `durationMs` is required when `ok` is true and may be `null` when `ok` is false, because Grok marks `duration_ms` optional on `api_error` and Antigravity sends none on a failure. A successful call without a duration is dropped.
- Tokens: `inputTokens`, `outputTokens`, `reasoningTokens`, `cacheReadTokens`, `cacheCreationTokens`.
- Money: `costUsd`.
- Correlation: `sessionId`, `requestId`.
- A field the source does not report is `null`, never guessed. Claude Code reports no reasoning tokens, so its `reasoningTokens` is always `null`. Grok reports no request id and no per-call TTFT, so its `requestId` and `ttftMs` are always `null`. Codex sampling spans report no tokens, cost, or per-call TTFT, so those stay `null`; `requestId` stays `null` because Codex `turn_id` is per turn, not per request. Antigravity reports no cost, so its `costUsd` is always `null`.
- The health engine reads only `provider`, `model`, `ok`, `at`, `durationMs`, `ttftMs` and `costUsd`. It counts every call, a failed one without a duration included, in the error rate, and takes latency from successful calls only.
- Related: [[codebase/claude-code-otlp]], [[codebase/grok-otlp]], [[codebase/codex-otlp]], [[codebase/antigravity-otlp]]

