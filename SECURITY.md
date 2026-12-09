# Security policy

## Reporting

Report a vulnerability through a private [GitHub Security Advisory](https://github.com/Trace-Fleet/tracefleet-health/security/advisories/new) on `Trace-Fleet/tracefleet-health`. Do not open a public issue, and do not send secrets, prompts, or identity attributes in the report. This repository does not publish a separate security email.

Include the affected version or commit, steps to reproduce, and the impact.

## What to expect

Maintainers aim to acknowledge each report and publish a fix or an advisory. Response is best effort. There is no fixed SLA and no bug bounty.

## Scope

tracefleet-health runs locally and handles AI provider telemetry for a multi-agent fleet. It is an Omarchy app. Leaked credentials, telemetry content exposure, and local privilege issues are in scope.

## What not to commit

Do not commit `.env`, DSNs, tokens, private keys, prompts, or identity attributes. `.env` is gitignored.

## Supported versions

The project is pre-1.0. Only `main` is supported. There is no release tag. Security fixes land on `main`.
