# Contributing

## Setup

Install [mise](https://mise.jdx.dev/), then from the repository root:

```sh
mise install
pnpm install
pnpm test
```

`mise.toml` pins Node 26.14.0 and pnpm 12.26.0. `package.json` requires Node `>=26.14.0`.

### Claude Code brain hooks

The brain-vault hooks in `.claude/hooks/` run only after you opt in on your checkout:

```sh
cp .claude/settings.local.example.json .claude/settings.local.json
```

If `.claude/settings.local.json` already exists, merge its `hooks` block into it instead. The copy is gitignored, and Claude Code asks you to trust the folder before it runs the hooks. A committed project settings file would run them for every developer who trusts the folder, so the registration is not committed as active config. An opted-in checkout makes `repo-sec-check` report CFG067 (info) for that file; that finding is expected there.

## Pull requests

Open work as a draft. Do not mark a pull request ready, and do not merge it, until the merge gate below passes on that head commit.

Use `docs:` or `chore:` for documentation and tooling that do not change runtime behavior. Use `fix:` only when the commit repairs a defect. A `fix` commit must include a regression test in the same pull request. The check is `.github/scripts/check-regression-test.sh`. A documentation-only or otherwise untestable fix uses the `no-regression-test` label instead of a test file.

## CI

On pull requests to `main`:

| Workflow | What it checks |
| --- | --- |
| `.github/workflows/test.yml` | `pnpm test` |
| `.github/workflows/comments.yml` | `node tools/check-comments.js` |
| `.github/workflows/regression-test.yml` | `fix` commits include a regression test, unless the PR has `no-regression-test` |
| `.github/workflows/codeql.yml` | CodeQL for `javascript-typescript`, `actions`, and `python`, query suite `security-extended` |
| `.github/workflows/shellcheck.yml` | ShellCheck via `.github/scripts/list-shellcheck-files.sh` on tracked `*.sh` (including `ops/install.sh`) and shebang `sh`/`bash` scripts (`env -S`, CRLF), severity `error` |
| `.github/workflows/dependency-review.yml` | Dependency review on pull request dependency changes |
| `.github/workflows/semgrep.yml` | Semgrep on pull requests (skipped for Dependabot PRs; Renovate PRs run it) |
| `.github/workflows/workflow-lint.yml` | actionlint plus offline zizmor (SARIF to code scanning) on every pull request and push to `main`; also weekly on `main` |

The workflow-lint zizmor job uploads SARIF and stays green even when findings exist. Treat open code-scanning alerts as the signal, not the Actions check mark.

The comment check fails first-party code under `apps`, `packages`, `tools`, `adapters`, `.claude/hooks`, and `ops` when it finds a comment. Encode the constraint as a lint, a test, a type, or a clearer name instead.

### Dependency updates

Mend Renovate opens dependency update PRs from [`renovate.json`](renovate.json). It extends `config:recommended`, waits 5 days after a release before proposing it (`minimumReleaseAge`), and keeps a Dependency Dashboard issue. It runs before 6am UTC on Mondays. Minor and patch updates for npm, GitHub Actions, and mise tools each arrive as one grouped PR. Major updates get their own PRs. Toolchain pins move together instead. A "Node toolchain" PR updates Node in `mise.toml`, `engines.node`, and the workflow `node-version` inputs. A "pnpm toolchain" PR updates pnpm in `mise.toml`, `packageManager`, and the workflow `pnpm/action-setup` `version` inputs. A major Node or pnpm bump gets its own toolchain PR. Renovate commits use the `chore(deps)` prefix, not `fix(deps)`, so the regression-test check does not apply to them.

Dependabot version updates are off, because `.github/dependabot.yml` was removed. GitHub's read-only Dependabot security alerts stay enabled. Dependabot security updates are a repository setting, not a file in this repository, and this change does not touch them.

## Merge gate

Checks being green is not enough. Immediately before marking a pull request ready or merging it, on that exact head:

1. Unresolved Bugbot review threads are empty.
2. Open code-scanning alerts on that head are empty.

If either list is non-empty, stop. Do not mark the pull request ready and do not merge it until the findings are fixed or explicitly waived by a maintainer of the Trace-Fleet organization.

## Secrets

Do not commit `.env`, DSNs, tokens, prompts, or identity attributes. Report vulnerabilities through the [security policy](SECURITY.md), not in a public issue.
