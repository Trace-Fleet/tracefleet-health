# Codex traces via `ops/install.sh`

## Context

Codex already sends OTLP when `~/.codex/config.toml` is edited by hand under `[otel]`. The collector stores Codex ApiCalls from `run_sampling_request` spans on `/v1/traces`. `ops/install.sh` already makes Claude, Grok, and Antigravity permanent the same way. Codex is missing from the installer. This plan makes the traces endpoint permanent — it does not change the logs `exporter`.

Hand-set shape (agents use the fanout relay on `4320`, not the collector on `4318`):

```toml
[otel]
environment = "dev"
log_user_prompt = false
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/logs", protocol = "binary" } }
trace_exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/traces", protocol = "binary" } }
```

This change manages **traces + prompt gate only**. Leave any existing logs `exporter` untouched. Installer agent endpoints come from one `AGENT_INGEST` constant (`http://127.0.0.1:4320`).

## Scope

**In**

- `ops/install.sh`: install, idempotent re-run, `--dry-run`, and `--uninstall` for managed Codex otel keys
- `ops/install.test.js`: sandboxed tests (stubs for `systemctl` / `omarchy` / `mise`); clear inherited `CODEX_HOME`
- `README.md` / light `HANDOFF.md`: installer owns the Codex traces keys

**Out**

- Editing the live `~/.codex/config.toml` during implementation or proof
- Restarting the collector; any unsandboxed installer run against the real user session
- Touching the main checkout (work in this worktree only)
- Adding or changing the logs `exporter`
- Rewriting shared `sync_file` locking/atomicity for all providers

## Constraints

- Gate on Codex home dir presence; skip when missing
- Target: `$CODEX_HOME/config.toml` or `~/.codex/config.toml`
- Resolve symlinks with `readlink -f` before read/write/remove (Omarchy shared-account `config.toml` links)
- New Codex config files mode `600`
- Endpoint must include `/v1/traces`; `protocol = "binary"`; force `log_user_prompt = false`
- No new Node TOML dependency; prefer refuse-unsupported over a fragile line editor
- Conflict / unsupported checks run **before** `require_mise` and any `sync_file` (beside Grok’s check)
- Uninstall: only delete the file when strip generation **succeeds** and the result is empty

### Alternatives (post-interrogate)

1. **Clone Grok awk for `[otel]` only** — Rejected as a second unparameterized copy.
2. **Shared TOML table helpers for Grok + Codex, with a refuse gate for unsafe shapes** — Chosen.
3. **Full TOML-aware editor / new parser dependency** — Rejected for this wave.
4. **Also manage logs `exporter`** — Rejected. Scope is `trace_exporter` + `log_user_prompt` only.

### Managed keys (convergent end state under exact `[otel]`)

- `log_user_prompt = false`
- `trace_exporter = { otlp-http = { endpoint = "$AGENT_INGEST/v1/traces", protocol = "binary" } }` (single line; `AGENT_INGEST` is `http://127.0.0.1:4320`)

Leave `environment`, any existing `exporter`, and all other Codex tables alone — except abort when those forms make line editing unsafe.

### Refuse / conflict policy (abort, file untouched)

Abort with a clear message before any write when any of these appear:

- Dotted or quoted otel headers: `[otel.…]`, `["otel"]`, `['otel']`
- Root-level `otel.` / `otel =` assignments before a table
- Any `[otel.` header that nests a managed key (including `[otel.trace_exporter.otlp-http]`)
- Unclosed `{` on a managed-key line (wrapped inline tables)
- Multiline string delimiters `"""` or `'''` the editor cannot track safely

## Applicable skills

- `poteto-mode` / `multi-phase-plan`
- `principle-make-operations-idempotent`
- `principle-prove-it-works`
- `principle-encode-lessons-in-structure`
- `technical-writing` / `unslop`

## Phases

### Phase 1 — Installer Codex otel sync

**Goal:** Safe upsert/strip of managed keys when Codex home exists; refuse unsafe files early.

**Changes:** Shared TOML helpers (Grok + Codex), `CODEX_DIR` / resolve path, refuse checks, mode `600`, session message update.

**Verification:** `bash -n ops/install.sh`; sandboxed tests only.

### Phase 2 — Sandboxed tests

**Goal:** Lock the contract; prevent live-home accidents.

**Changes:**

- `sandbox()`: `delete env.CODEX_HOME`; decoy-`CODEX_HOME` test
- Success cases: parse with `python3 -I` + `tomllib` and assert decoded managed values
- Cases: skip; create; merge preserving `environment` and existing `exporter`; idempotent; uninstall; dry-run; symlink target update; each refuse shape; strip-failure does not delete; conflict aborts before other writes

**Verification:** `node --test ops/install.test.js`.

### Phase 3 — Docs

**Goal:** Docs match automation.

**Changes:** README install/permanence bullets mention Codex `trace_exporter` + `log_user_prompt = false`. HANDOFF notes the installer owns the inline form; dotted form must be converted or install aborts. Do not claim Codex calls are absent from the store.

## Acceptance criteria

1. Fresh Codex home: install writes managed keys with `http://127.0.0.1:4320/v1/traces` and binary protocol; `log_user_prompt` is false; logs `exporter` is not added or changed by the installer.
2. Re-install is a no-op when already correct; success paths parse as TOML with the decoded managed values.
3. Uninstall removes only managed keys; strip failure never deletes the file.
4. Verification never modifies real `~/.codex`, never reaches live `systemctl`/`omarchy`, never restarts the collector; main checkout untouched; inherited `CODEX_HOME` cleared in sandbox.
5. Docs describe installer ownership of the traces keys without denying Codex storage.

## Rollback

Revert installer, tests, docs. Machines that applied a bad install: `--uninstall` then restore from backup if needed.
