# Fleet Health Plan

- The plan, decisions and build order live in `HANDOFF.md`. This note points there and keeps no second copy.
- A one-app brainstorm that does not replace that build order: [[plans/one-app/overview]].
- Terminal, bar panel, and the Fleet Health window in `apps/fleet-health` share one health engine.
- First providers: Grok and Claude; then Codex and Gemini.
- Usage view (#21) and Session list (#26) hang off `packages/health` aggregations of `calls.jsonl`.
- Related: [[standing-rules/verification-first]], [[principles/subtract-before-you-add]], [[codebase/session-list]], [[codebase/usage-aggregation]]
