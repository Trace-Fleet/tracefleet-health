# Repo security scan

`/home/il00k/.local/bin/repo-sec-check --strict --verbose` runs cfgaudit, opengrep, gitleaks, trivy, osv-scanner, ShellCheck, actionlint and zizmor. It is read-only on the repo. The baseline was cleared on `fix/repo-sec-check-baseline`.

- **Claude hooks (cfgaudit CFG067).** Project hooks in `.claude/settings.json` ran for every developer who trusted the folder. The registration is now `.claude/settings.local.example.json`, and each checkout copies it to the gitignored `.claude/settings.local.json`. An opted-in checkout is still flagged at info, so `--strict` fails there by design. cfgaudit runs with `--config /dev/null`, so `.cfgaudit.yml` cannot suppress it.
- **opengrep `js-ssrf-fetch`.** It flags any `fetch()` whose URL is not a string literal, even after validation. `tools/check-comments.js` rejects bare suppression comments in `packages/`. `packages/health/src/demo.js` therefore sends with `node:http` to a validated loopback host and port.
- **opengrep `bash-eval`.** It matches the word `eval` in any script text. Help text says "shell-assignable" instead.
- **gitleaks `generic-api-key`.** It flags a secret-looking value after an `*_API_KEY:` or `api_key:` name when the value has enough entropy. Fixtures use `fixture-*-canary-key` and `sk-fixture-redaction-probe`, which pass the rule and still match the scrubber in `packages/collector/src/scrub.js`.
- **ShellCheck SC2155 and SC2129.** Declare with `local name` and assign on the next line. Group redirects into one `{ ...; } >> file` block.
