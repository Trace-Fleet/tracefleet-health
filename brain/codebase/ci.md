# CI

Aligned with `Trace-Fleet/tracefleet`. Contributor table of record: repository `CONTRIBUTING.md` CI section.

## PR workflows

- `test.yml` — `pnpm test`
- `comments.yml` — `node tools/check-comments.js`
- `regression-test.yml` — `fix` commits need a regression test (or `no-regression-test`)
- `codeql.yml` — `javascript-typescript`, `actions`, `python`; `security-extended`
- `shellcheck.yml` — `.github/scripts/list-shellcheck-files.sh` → ShellCheck `-S error` (tracked `*.sh` incl. `ops/install.sh`, shebang `sh`/`bash` incl. `env -S` / CRLF)
- `dependency-review.yml` — dependency review action on PRs to `main`
- `semgrep.yml` — Semgrep on PRs (skips Dependabot)
- `workflow-lint.yml` — actionlint + offline zizmor (SARIF upload) on every PR and push to `main`, plus weekly

## Dependabot

- `npm` and `github-actions`, weekly, 7-day cooldown

## Labels (Dependabot / language)

- `dependencies` (`#0366d6`) — Pull requests that update a dependency file
- `javascript` (`#168700`) — Pull requests that update javascript code

## Board

Roadmap: [Trace-Fleet project board](https://github.com/orgs/Trace-Fleet/projects/1)
