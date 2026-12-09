# ApiCall Shape

- The collector appends one JSON line per model call to `calls.jsonl`. `packages/collector/src/normalise.js` builds it, and every key below is always present.
- Identity: `source` (the emitting tool, such as `claude_code`), `provider` (such as `anthropic`), `model`.
- Outcome: `ok`, `statusCode`, `error` (at most 500 characters), `attempt`.
- Timing: `at` (ISO time), `durationMs`, `ttftMs`.
- Tokens: `inputTokens`, `outputTokens`, `reasoningTokens`, `cacheReadTokens`, `cacheCreationTokens`.
- Money: `costUsd`.
- Correlation: `sessionId`, `requestId`.
- A field the source does not report is `null`, never guessed. Claude Code reports no reasoning tokens, so its `reasoningTokens` is always `null`.
- The health engine reads only `provider`, `model`, `ok`, `at`, `durationMs`, `ttftMs` and `costUsd`.
- Related: [[codebase/claude-code-otlp]]
