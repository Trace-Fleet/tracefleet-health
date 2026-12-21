# Notices

This file records what was copied, what was only used as prior art, and the licenses involved. It is not a second license for the whole repository. The project license is [LICENSE](LICENSE): MIT, `Copyright (c) 2026 Trace Fleet`.

## Copied from the Omarchy app templates

`apps/fleet-health` started from the Omarchy app scaffold (the shared theme, translator, window test, and build scripts used by Omacut, Monologue, and the other Omarchy apps). MIT. Copyright for those starter files is recorded in [apps/fleet-health/LICENSE](apps/fleet-health/LICENSE): Copyright (c) David Heinemeier Hansson, and Copyright (c) 2026 The authors for this app.

## Copied from Trace-Fleet/tracefleet

The scaffold was copied from [`Trace-Fleet/tracefleet`](https://github.com/Trace-Fleet/tracefleet) at commit `4b249cf` (`chore: add CODEOWNERS naming @il00k (#12)`). Same owner, same MIT license. Copied files:

- `.agents/skills/`, except `execute`, `schedule`, `fleet-check`, `pr-sampler`, `noodle` and `verify-alias-sync`, which are specific to tracefleet's noodle setup and alias-sync app.
- `.claude/hooks/` and the hook registration in `.claude/settings.local.example.json` (formerly `.claude/settings.json`).
- `brain/principles.md`, `brain/principles/`, `brain/plans/index.md`, `brain/standing-rules.md`, `brain/standing-rules/`.
- `tools/check-comments.js`, `tools/check-comments.test.js`.
- `.github/scripts/check-regression-test.sh`, `.github/workflows/codeql.yml`, `comments.yml`, `regression-test.yml`, `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/`.
- `CLAUDE.md`, `AGENTS.md`, `CODEOWNERS`, `LICENSE`, `.gitignore`, `CODE_OF_CONDUCT.md`.

Later copied from the same repository at commit `922d2b6` (`chore(ci): add CodeQL Python, dependency review, and ShellCheck (#26)`): `.github/workflows/dependency-review.yml` and `.github/workflows/shellcheck.yml`. `shellcheck.yml` was then adapted here to call `.github/scripts/list-shellcheck-files.sh`. In the same alignment, `.github/workflows/codeql.yml` gained `python` in its language matrix (that matrix entry is also in `922d2b6`).

Edited after the copy: the security-advisory links in `CODE_OF_CONDUCT.md`, `.github/ISSUE_TEMPLATE/bug.md` and `.github/ISSUE_TEMPLATE/config.yml` point at this repository.

Many of those files came into tracefleet from third parties. Their provenance is recorded in [tracefleet's NOTICE.md](https://github.com/Trace-Fleet/tracefleet/blob/4b249cf/NOTICE.md), and the upstream license texts are preserved below.

### potetos-for-everyone 0.1.0, portions derived from pstack

Source: <https://github.com/TheOnlyFusionCube/potetos-for-everyone>, npm `gitHead` `f494e1ab9f275a7c93cdb0389f0c99ac22df389e`. Applies to the skill files under `.agents/skills/` that tracefleet's NOTICE lists as coming from that package.

```
MIT License

Copyright (c) 2026 Lauren Tan (portions derived from pstack)
Copyright (c) 2026 potetos-for-everyone contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### brainmaxxing `ec4d8e43dee639d6f5d94aed3ca16af7b298ecfc`

Source: <https://github.com/poteto/brainmaxxing>. Applies to `brain/principles.md`, `brain/principles/`, `brain/plans/index.md`, the `brain`, `brain-reflect`, `meditate`, `plan`, `review` and `ruminate` skills, and the `.claude/hooks/` scripts derived from it.

```
MIT License

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Prior art / inspiration (no code used)

Evaluated for Build order step 10 (live fleet map and replay scrubber) from the list in `HANDOFF.md`. Each row names the repository, the license as published, the default-branch commit that was read, and the decision. No file, function or asset from any of them is in this tree. Every decision is "ideas only" or "not adopted", so nothing needs a copied-code attribution. The snapshots were read on 2026-12-18.

| Project | Repository | License | Snapshot | Decision |
| --- | --- | --- | --- | --- |
| otel-tui | [ymtdzzz/otel-tui](https://github.com/ymtdzzz/otel-tui) | Apache-2.0 | `d237d45` | Ideas only. A terminal trace list is a different job from the fleet map, which reads the shared engine. |
| otelite | [planetf1/otelite](https://github.com/planetf1/otelite) | Apache-2.0 text, not detected by GitHub (`NOASSERTION`) | `eda0a18` | Ideas only. One local page with a silent model rename is already in `brain/plans/one-app/overview.md`. The license is unclear to GitHub, so no code is taken. |
| otel-desktop-viewer | [CtrlSpice/otel-desktop-viewer](https://github.com/CtrlSpice/otel-desktop-viewer) | Apache-2.0 | `f3af2b3` | Ideas only. The Qt window keeps its own palette and its own store. |
| otel-viewer | [stivio00/otel-viewer](https://github.com/stivio00/otel-viewer) | Apache-2.0 | `778ea50` | Not adopted. A DuckDB store and a Tauri shell would be a second store and a second UI stack. The store stays `calls.jsonl`. |
| ArgusLM | [bluet/arguslm](https://github.com/bluet/arguslm) | Apache-2.0 | `52bccf8` | Ideas only. Uptime and latency per provider are already in the health engine. Probes stay opt-in canaries (`docs/canary.md`). |
| llmprobe | [Jwrede/llmprobe](https://github.com/Jwrede/llmprobe) | MIT | `3dc0a02` | Ideas only. A probe that runs only on an idle baseline is a canary idea, and canaries stay opt-in and budgeted. |
| agent-observability | not located | not applicable | not applicable | Not located. No repository matching "record once, replay offline" turned up in GitHub search. The replay here is designed in `packages/health/src/replay.js` and cites no outside project. Ryan may name a repository to check. |
| ai-usagebar | [akitaonrails/ai-usagebar](https://github.com/akitaonrails/ai-usagebar) | MIT | `2268d40` | Ideas only. Limits read from Omarchy first, as `usage` already does. |
| clauchy | [jesusrobot0/clauchy](https://github.com/jesusrobot0/clauchy) | MIT | `8fe0d28` | Ideas only. The bar dot opens the app, as in `brain/plans/one-app/overview.md`. |
| waybar-ai-usage | [NihilDigit/waybar-ai-usage](https://github.com/NihilDigit/waybar-ai-usage) | MIT | `864b18b` | Ideas only. The bar stays one Omarchy module, not one module per vendor. |

## Dependencies

There are no `dependencies` in `package.json`. `pnpm@12.29.0` (MIT) is the package manager in the lockfile.
