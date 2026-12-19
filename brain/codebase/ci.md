# CI

Aligned with `Trace-Fleet/tracefleet`. Contributor table of record: repository `CONTRIBUTING.md` CI section.

## PR workflows

- `test.yml` — `pnpm test`
- `comments.yml` — `node tools/check-comments.js`
- `regression-test.yml` — `fix` commits need a regression test (or `no-regression-test`)
- `codeql.yml` — `javascript-typescript`, `actions`, `python`; `security-extended`
- `shellcheck.yml` — `.github/scripts/list-shellcheck-files.sh` → ShellCheck `-S error` (tracked `*.sh` incl. `ops/install.sh`, shebang `sh`/`bash` incl. `env -S` / CRLF)
- `dependency-review.yml` — dependency review action on PRs to `main`
- `semgrep.yml` — Semgrep on PRs (skips Dependabot PRs; Renovate PRs run it)
- `workflow-lint.yml` — actionlint + offline zizmor (SARIF upload) on every PR and push to `main`, plus weekly

## Renovate

- `renovate.json` extends `config:recommended`, with a Dependency Dashboard, `minimumReleaseAge` 5 days, a Monday schedule, and `prConcurrentLimit` 5
- npm, GitHub Actions and mise minor/patch updates are one grouped PR each; major updates are separate PRs
- Toolchain groups override those: `matchDepNames` `node` → "Node toolchain" (`mise.toml`, `engines.node` with `rangeStrategy` bump, workflow `node-version`), `pnpm` → "pnpm toolchain" (`mise.toml`, `packageManager`, workflow pnpm `version`). Renovate detects the workflow inputs natively (`github-actions` manager, depType `uses-with`), so no custom manager. Majors go to `renovate/major-<group>` branches
- `.github/dependabot.yml` is removed, so Dependabot version updates are off. Dependabot security alerts (read-only) and Dependabot security updates stay repo settings and are unchanged

## Labels (Renovate / language)

- `dependencies` (`#0366d6`) — Pull requests that update a dependency file
- `javascript` (`#168700`) — Pull requests that update javascript code
- `github_actions` (`#000000`) — Pull requests that update GitHub Actions code

## Board

Roadmap: [Trace-Fleet project board](https://github.com/orgs/Trace-Fleet/projects/1)
