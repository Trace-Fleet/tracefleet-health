# Notices

This file records what was copied, what was only used as prior art, and the licenses involved. It is not a second license for the whole repository. The project license is [LICENSE](LICENSE): MIT, `Copyright (c) 2026 Trace Fleet`.

## Copied from the Omarchy app templates

`apps/fleet-health` started from the Omarchy app scaffold (the shared theme, translator, window test, and build scripts used by Omacut, Monologue, and the other Omarchy apps). MIT. Copyright for those starter files is recorded in [apps/fleet-health/LICENSE](apps/fleet-health/LICENSE): Copyright (c) David Heinemeier Hansson, and Copyright (c) 2026 The authors for this app.

## Copied from Trace-Fleet/tracefleet

The scaffold was copied from [`Trace-Fleet/tracefleet`](https://github.com/Trace-Fleet/tracefleet) at commit `4b249cf` (`chore: add CODEOWNERS naming @il00k (#12)`). Same owner, same MIT license. Copied files:

- `.agents/skills/`, except `execute`, `schedule`, `fleet-check`, `pr-sampler`, `noodle` and `verify-alias-sync`, which are specific to tracefleet's noodle setup and alias-sync app.
- `.claude/settings.json` and `.claude/hooks/`.
- `brain/principles.md`, `brain/principles/`, `brain/plans/index.md`, `brain/standing-rules.md`, `brain/standing-rules/`.
- `tools/check-comments.js`, `tools/check-comments.test.js`.
- `.github/scripts/check-regression-test.sh`, `.github/workflows/codeql.yml`, `comments.yml`, `regression-test.yml`, `.github/pull_request_template.md`, `.github/dependabot.yml`, `.github/ISSUE_TEMPLATE/`.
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

Listed in `HANDOFF.md` for evaluation. No file or code from any of them is in this tree. Record each one here, with the snapshot compared and its license, before borrowing anything.

## Dependencies

There are no `dependencies` in `package.json`. `pnpm@12.26.0` (MIT) is the package manager in the lockfile.
