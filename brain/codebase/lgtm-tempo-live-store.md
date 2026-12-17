# LGTM Tempo (otel-lgtm) live-store / query gaps

Container `lgtm-lgtm-1` (`grafana/otel-lgtm`, Tempo 3.1.1) uses **live_store**, not classic ingester.

## Storage layout (after 2026-12-16 fix)

| Path | Mounted? | Role |
|---|---|---|
| `/data/tempo/blocks` | yes (`./data:/data`) | Persistent backend blocks |
| `/data/tempo/wal`, `/data/tempo/generator` | yes | Configured WAL / metrics-generator |
| `/data/tempo/live-store/traces` | yes (via override) | live_store WAL + completed blocks |
| `/data/tempo` (`backend_scheduler.local_work_path`) | yes | Scheduler work cache |

Host override: [`/home/il00k/agent-stack/lgtm/tempo-config.yaml`](/home/il00k/agent-stack/lgtm/tempo-config.yaml) mounted in [`compose.yaml`](/home/il00k/agent-stack/lgtm/compose.yaml). Runtime still has `complete_block_timeout: 20m`; retention `block_retention: 336h`.

## Failure mode (fixed 2026-12-16)

Traces answered by-ID for ~20m (live_store), then **404** even though parquet remained under `/data/tempo/blocks`. Cause: tenant index frozen at `2026-12-15T01:57:56Z` with two **zero-byte** blocks still listed (`566d3ef5-…`, `c6de1352-…`). `tempodb_blocklist_tenant_index_errors_total` climbed (3816 before fix). Search/tag/TraceQL against backend missed agent services.

## Fix applied

1. Backed up index + corrupt dirs to `~/agent-stack/backups/tempo-index-fix-<timestamp>/`.
2. Deleted those originals; restarted then recreated `lgtm-lgtm-1` with the Tempo override above.
3. Verified: by-ID `e9075db791d5e926fab9eb420fcf7a6a` → 200; TraceQL `{resource.service.name="antigravity"}` returned hits; index `created_at` fresh (`2026-12-16T23:49:02Z`); `tempodb_blocklist_tenant_index_errors_total` no longer present/climbing.

`ENABLE_LOGS_TEMPO` still defaults false — enable temporarily if debugging poll failures again.
