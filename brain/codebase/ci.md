# CI

Aligned with `Trace-Fleet/tracefleet`. Contributor table of record: repository `CONTRIBUTING.md` CI section.

## PR workflows

- `test.yml` — `pnpm test`
- `comments.yml` — `node tools/check-comments.js`
- `regression-test.yml` — `fix` commits need a regression test (or `no-regression-test`)
- `codeql.yml` — `javascript-typescript`, `actions`, `python`; `security-extended`
- `shellcheck.yml` — `.github/scripts/list-shellcheck-files.sh` → ShellCheck `-S error` (tracked `*.sh` incl. `ops/install.sh`, shebang `sh`/`bash` incl. `env -S` / CRLF)
- `dependency-review.yml` — dependency review action on PRs to `main`
- `semgrep.yml` — Semgrep on PRs (skips Dependabot PRs)
- `release.yml` — on a `v*` tag or a manual run: builds the bundle in a digest-pinned `archlinux:base-devel` container on `ubuntu-latest`, verifies it, and (tag, or `dry_run` off with an existing tag) publishes with `gh release create --verify-tag`. Only the `publish` job has `contents: write`. See [[codebase/release-bundle]]
- `workflow-lint.yml` — actionlint + offline zizmor (SARIF upload) on every PR and push to `main`, plus weekly

## Dependabot

- `.github/dependabot.yml` covers npm and GitHub Actions: weekly, 7-day cooldown (the zizmor `dependabot-cooldown` minimum), 5 open PRs each, one grouped minor/patch PR each, majors separate, CodeQL in its own group
- For SHA-pinned steps Dependabot names each `github/codeql-action/<path>` as its own dependency, so the `codeql-action` group (all update types, listed before the catch-all) keeps `init`, `analyze` and `upload-sarif` on one SHA
- Bumped by hand: Node and pnpm pins (`mise.toml`, `package.json`, `test.yml`), the Semgrep container image, the actionlint and zizmor binaries. See `CONTRIBUTING.md`
- `Cursor Bugbot` is a required check on `main`, and on 2026-12-17 it refused to run on Dependabot PR #32 because an individual Bugbot plan only reviews the plan owner's PRs

## Labels (Dependabot / language)

- `dependencies` (`#0366d6`) — Pull requests that update a dependency file
- `javascript` (`#168700`) — Pull requests that update javascript code
- `github_actions` (`#000000`) — Pull requests that update GitHub Actions code

## Board

Roadmap: [Trace-Fleet project board](https://github.com/orgs/Trace-Fleet/projects/1)
