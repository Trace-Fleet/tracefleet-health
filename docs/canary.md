# Canary runs

A canary run sends one small, fixed prompt to each provider you enable, then records whether the call worked and how long it took. Between your own calls, a canary shows whether a provider still answers. Canaries are off by default, and each one spends a few tokens.

## Turn them on

1. Create `~/.config/tracefleet-health/canary.json`. If you set `XDG_CONFIG_HOME`, the file goes in that folder instead. Set `TRACEFLEET_CANARY_CONFIG` to use another path.

	```json
	{
	  "enabled": true,
	  "intervalMinutes": 360,
	  "maxTokens": 8,
	  "timeoutMs": 15000,
	  "maxCallsPerDay": 4,
	  "providers": {
	    "anthropic": {},
	    "openai": {}
	  }
	}
	```

2. Export the API key for each provider in the shell that runs the command: `ANTHROPIC_API_KEY`, `XAI_API_KEY`, `OPENAI_API_KEY`, or `GEMINI_API_KEY` (or `GOOGLE_API_KEY`). A provider with no key is skipped and the reason is printed.
3. Preview the plan. Nothing is sent.

	```sh
	tracefleet-health canary run --dry-run
	```

4. Run one pass now, or keep it running on the interval.

	```sh
	tracefleet-health canary run
	tracefleet-health canary watch
	```

`canary watch` runs in the foreground and refuses to start while `enabled` is `false`. The installer does not add a canary service. If you want canaries in the background, run `canary watch` under your own service manager.

## Settings

| Key | Default | Range | What it does |
| --- | --- | --- | --- |
| `enabled` | `false` | `true` or `false` | Turns canary runs on. |
| `intervalMinutes` | `360` | 5 to 1440 | Minutes between passes in `canary watch`. |
| `maxTokens` | `8` | 1 to 64 | The reply limit each request sends. |
| `timeoutMs` | `15000` | 1000 to 60000 | Each call gives up after this long. |
| `maxCallsPerDay` | `4` | 0 to 100 | Canary calls allowed in any rolling 24 hours, across all providers. |
| `providers` | `{}` | known provider ids | Providers to test. Each may set `model` or `baseUrl`, and no other keys. |

Known provider ids are `anthropic`, `xai`, `openai` and `google`. The default models are `claude-haiku-4-5`, `grok-4.7`, `gpt-6-luna` and `gemini-4-neon`. `baseUrl` lets you send through a gateway; its path prefix is kept.

Any value out of range, an unknown key, or an unknown provider stops the run before it sends anything, and the message names the field.

## What a canary sends and stores

- The prompt is one fixed line: `Reply with the single word: ok`.
- The API key goes in a request header. It is never in the URL and never written to the store.
- Each outcome becomes one row in `calls.jsonl` with `source` `canary`, `canary` `true`, the status code, the duration, and the error text (scrubbed, at most 500 characters). The prompt and the reply are not stored.
- Canary rows count toward the error rate and the colour of a provider, so a failing canary can turn a provider amber or red.
- Canary rows do not refresh "last seen", and they are left out of Sessions and Usage. Only your own calls do that.

Known gap: canary rows carry no token counts or cost, so their spend does not appear in Usage.

## Budget

`maxCallsPerDay` counts canary rows from the last 24 hours. A pass sends at most as many calls as that budget still allows, and it reports each provider it skipped because the budget ran out. Set it to `0` to keep the schedule but send nothing.

## Related

- [Troubleshooting: a canary run sends nothing](troubleshooting.md#a-canary-run-sends-nothing)
- [Flight recorder](flight-recorder.md)
