# Security policy

## Reporting

Report a vulnerability through a private [GitHub Security Advisory](https://github.com/Trace-Fleet/tracefleet-health/security/advisories/new) on `Trace-Fleet/tracefleet-health`. Do not open a public issue, and do not send secrets, prompts, or identity attributes in the report.

## What not to commit

Do not commit `.env`, DSNs, tokens, private keys, prompts, or identity attributes. `.env` is gitignored.

## Supported versions

There is no release tag. `main` is pre-1.0 and has no application code yet. Security fixes land on `main`.
