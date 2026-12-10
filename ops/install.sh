#!/usr/bin/env bash
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DRY_RUN=false
UNINSTALL=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --uninstall) UNINSTALL=true ;;
    *) echo "usage: ops/install.sh [--uninstall] [--dry-run]" >&2; exit 2 ;;
  esac
done

UNIT_NAME=tracefleet-health-collector.service
LAUNCHER="$HOME/.local/bin/tracefleet-health"
UNIT="$HOME/.config/systemd/user/$UNIT_NAME"
PLUGIN_LINK="$HOME/.config/omarchy/plugins/tracefleet.health"
PLUGIN_DIR="$REPO/apps/omarchy-plugin/tracefleet.health"
SETTINGS="$HOME/.claude/settings.json"
PORT=4318
GROK_DIR="${GROK_HOME:-$HOME/.grok}"
GROK_CONFIG="$GROK_DIR/config.toml"
AGY_DIR="$HOME/.gemini/antigravity-cli"
AGY_ENV="$HOME/.config/uwsm/env.d/50-tracefleet-health"
GROK_KEYS="otel_enabled = true
otel_logs_exporter = \"otlp\"
otel_metrics_exporter = \"none\"
otel_endpoint = \"http://127.0.0.1:$PORT\"
otel_protocol = \"http/protobuf\"
otel_log_user_prompts = false
otel_log_assistant_responses = false
otel_log_tool_details = false
otel_log_tool_content = false"

CODEX_DIR="${CODEX_HOME:-$HOME/.codex}"
CODEX_CONFIG="$CODEX_DIR/config.toml"
CODEX_KEYS="log_user_prompt = false
exporter = { otlp-http = { endpoint = \"http://127.0.0.1:$PORT/v1/logs\", protocol = \"json\" } }"

ENV_KEYS='["CLAUDE_CODE_ENABLE_TELEMETRY","OTEL_LOGS_EXPORTER","OTEL_EXPORTER_OTLP_PROTOCOL","OTEL_EXPORTER_OTLP_ENDPOINT"]'
MISE=""

require_mise() {
  MISE="$(command -v mise)" || { echo "mise is not on PATH; it provides the repo's pinned Node" >&2; exit 1; }
}

systemd_arg() {
  local value="${1//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//%/%%}"
  printf '"%s"' "${value//\$/\$\$}"
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

launcher() {
  printf '#!/bin/sh\nexec %q exec -C %q -- node %q "$@"\n' "$MISE" "$REPO" "$REPO/packages/health/src/main.js"
}

unit() {
  cat <<EOF
[Unit]
Description=tracefleet-health OTLP collector on 127.0.0.1:$PORT

[Service]
Type=simple
WorkingDirectory=${REPO//%/%%}
ExecStart=$(systemd_arg "$MISE") exec -C $(systemd_arg "$REPO") -- node $(systemd_arg "$REPO/packages/collector/src/main.js")
Environment=TRACEFLEET_HEALTH_PORT=$PORT
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
}

settings() {
  local current='{}'
  [[ -s "$SETTINGS" ]] && current="$(cat "$SETTINGS")"
  jq --arg endpoint "http://127.0.0.1:$PORT" '.env = ((.env // {}) + {
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    OTEL_LOGS_EXPORTER: "otlp",
    OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
    OTEL_EXPORTER_OTLP_ENDPOINT: $endpoint
  })' <<<"$current"
}

TOML_KEY='function toml_key(line,   k) { k = line; sub(/^[ \t]*/, "", k); sub(/[ \t]*=.*/, "", k); gsub(/["\047]/, "", k); return k }
function table_name(line,   n) { n = line; sub(/^[ \t]*\[+[ \t]*/, "", n); sub(/[ \t]*\].*$/, "", n); gsub(/["\047 \t]/, "", n); return n }
function is_ours(line) { return line !~ /^[ \t]*\[\[/ && table_name(line) == table }
BEGIN { n = split(keys, want, "\n"); for (i = 1; i <= n; i++) ours[toml_key(want[i])] = i }'

toml_text() {
  if [[ -f "$1" ]]; then cat "$1"; fi
}

toml_with_keys() {
  toml_text "$1" | awk -v table="$2" -v keys="$3" "$TOML_KEY"'
function emit_blanks() { while (blanks > 0) { print ""; blanks-- } }
function emit_missing(   i) { for (i = 1; i <= n; i++) if (!done[i]) { print want[i]; done[i] = 1 } }
/^[ \t]*\[/ { if (intel) emit_missing(); emit_blanks(); intel = is_ours($0); if (intel) seen = 1; print; next }
/^[ \t]*$/ { blanks++; next }
{
  emit_blanks()
  if (intel && (toml_key($0) in ours)) { i = ours[toml_key($0)]; if (!done[i]) print want[i]; done[i] = 1; next }
  print
}
END {
  if (intel) { emit_missing(); emit_blanks(); exit }
  if (seen) { emit_blanks(); exit }
  if (blanks > 0) emit_blanks(); else if (NR > 0) print ""
  print "[" table "]"
  emit_missing()
}'
}

toml_without_keys() {
  toml_text "$1" | awk -v table="$2" -v keys="$3" "$TOML_KEY"'
function emit_blanks() { while (blanks > 0) { print ""; blanks-- } }
function close_table(at_end,   i, keep) {
  keep = 0
  for (i = 1; i <= kept; i++) if (buffer[i] !~ /^[ \t]*$/) keep = 1
  if (keep) { emit_blanks(); print header; for (i = 1; i <= kept; i++) print buffer[i] }
  else if (!at_end) emit_blanks()
  else blanks = 0
  intel = 0; kept = 0
}
/^[ \t]*\[/ {
  if (intel) close_table(0)
  if (is_ours($0)) { intel = 1; header = $0; next }
  emit_blanks(); print; next
}
intel { if (!(toml_key($0) in ours)) buffer[++kept] = $0; next }
/^[ \t]*$/ { blanks++; next }
{ emit_blanks(); print }
END { if (intel) close_table(1); else emit_blanks() }'
}

toml_conflict() {
  [[ -f "$1" ]] || return 1
  awk -v table="$2" -v keys="$3" "$TOML_KEY"'
function below_ours(name,   k) { for (k in ours) if (index(name, k ".") == 1) return 1; return 0 }
/^[ \t]*\[/ {
  inside = is_ours($0); headers = 1; name = table_name($0)
  if (index(name, table ".") == 1 && below_ours(substr(name, length(table) + 2) ".")) { found = 1; exit }
  next
}
!headers && (toml_key($0) == table || index(toml_key($0), table ".") == 1) { found = 1; exit }
inside && below_ours(toml_key($0)) { found = 1; exit }
END { exit !found }' "$1"
}

toml_check() {
  if toml_conflict "$@"; then
    echo "$1 sets $2 outside a [$2] table; move those keys into one and run again" >&2
    exit 1
  fi
}

toml_install() {
  local tool="$1" dir="$2" mode="$3" config="$2/config.toml"
  shift 3
  if [[ -d "$dir" ]]; then
    sync_file "$config" "$mode" toml_with_keys "$config" "$@"
  else
    echo "skipped $tool telemetry: $dir not found"
  fi
}

toml_uninstall() {
  if [[ ! -f "$1" ]]; then
    echo "absent $1"
  elif [[ -z "$(toml_without_keys "$@")" ]]; then
    remove_path "$1"
  else
    sync_file "$1" 600 toml_without_keys "$@"
  fi
}

agy_env() {
  cat <<EOF
export ANTIGRAVITY_OTEL_ENABLED=1
export ANTIGRAVITY_OTEL_LOGS_EXPORTER=otlp
export ANTIGRAVITY_OTEL_TRACES_EXPORTER=none
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:$PORT
EOF
}

CHANGED=()

sync_file() {
  local target="$1" mode="$2" generator="$3"
  local desired="$WORK/$(basename "$target")"
  shift 3
  "$generator" "$@" >"$desired"
  if [[ -f "$target" ]] && cmp -s "$target" "$desired"; then
    echo "unchanged $target"
    return
  fi
  if $DRY_RUN; then
    diff -u --label "$target (now)" --label "$target (after $($UNINSTALL && echo uninstall || echo install))" "$( [[ -f "$target" ]] && echo "$target" || echo /dev/null )" "$desired" || true
    return
  fi
  [[ -f "$target" ]] && mode="$(stat -c %a "$target")"
  mkdir -p "$(dirname "$target")"
  install -m "$mode" "$desired" "$target"
  CHANGED+=("$target")
  echo "updated $target"
}

sync_link() {
  if [[ -L "$PLUGIN_LINK" && "$(readlink "$PLUGIN_LINK")" == "$PLUGIN_DIR" ]]; then
    echo "unchanged $PLUGIN_LINK -> $PLUGIN_DIR"
    return
  fi
  if [[ -e "$PLUGIN_LINK" && ! -L "$PLUGIN_LINK" ]]; then
    echo "$PLUGIN_LINK exists and is not a link; move it away and run again" >&2
    exit 1
  fi
  if $DRY_RUN; then
    echo "would link $PLUGIN_LINK -> $PLUGIN_DIR (now: $(readlink "$PLUGIN_LINK" 2>/dev/null || echo absent))"
    return
  fi
  mkdir -p "$(dirname "$PLUGIN_LINK")"
  ln -sfn "$PLUGIN_DIR" "$PLUGIN_LINK"
  CHANGED+=("$PLUGIN_LINK")
  echo "linked $PLUGIN_LINK -> $PLUGIN_DIR"
}

settings_without_env() {
  jq --argjson keys "$ENV_KEYS" '
    if (.env | type) == "object" then .env |= with_entries(select(.key as $k | $keys | index($k) | not)) else . end
    | if .env == {} then del(.env) else . end' "$SETTINGS"
}

remove_path() {
  local target="$1"
  if [[ ! -e "$target" && ! -L "$target" ]]; then
    echo "absent $target"
    return
  fi
  if $DRY_RUN; then
    echo "would remove $target"
    return
  fi
  rm -f "$target"
  echo "removed $target"
}

plugin_known() {
  omarchy plugin list --json 2>/dev/null | jq -e 'any(.[]; .id == "tracefleet.health" and .enabled)' >/dev/null
}

uninstall() {
  if plugin_known; then
    if $DRY_RUN; then echo "would run: omarchy plugin disable tracefleet.health"; else omarchy plugin disable tracefleet.health; fi
  else
    echo "absent tracefleet.health plugin (not enabled)"
  fi
  if [[ ! -f "$UNIT" ]]; then
    echo "absent $UNIT"
  elif $DRY_RUN; then
    echo "would run: systemctl --user disable --now $UNIT_NAME, then remove $UNIT and daemon-reload"
  else
    systemctl --user disable --now "$UNIT_NAME"
    rm -f "$UNIT"
    systemctl --user daemon-reload
    echo "removed $UNIT"
  fi
  remove_path "$LAUNCHER"
  remove_path "$PLUGIN_LINK"
  if [[ -s "$SETTINGS" ]]; then
    sync_file "$SETTINGS" 600 settings_without_env
  else
    echo "absent $SETTINGS"
  fi
  toml_uninstall "$GROK_CONFIG" telemetry "$GROK_KEYS"
  toml_uninstall "$CODEX_CONFIG" otel "$CODEX_KEYS"
  remove_path "$AGY_ENV"
  $DRY_RUN && echo "dry run: nothing was written"
  return 0
}

if $UNINSTALL; then
  uninstall
  exit 0
fi

toml_check "$GROK_CONFIG" telemetry "$GROK_KEYS"
toml_check "$CODEX_CONFIG" otel "$CODEX_KEYS"
require_mise
sync_file "$LAUNCHER" 755 launcher
sync_file "$UNIT" 644 unit
sync_file "$SETTINGS" 600 settings
sync_link
toml_install Grok "$GROK_DIR" 644 telemetry "$GROK_KEYS"
toml_install Codex "$CODEX_DIR" 600 otel "$CODEX_KEYS"
if [[ -d "$AGY_DIR" ]]; then
  sync_file "$AGY_ENV" 644 agy_env
else
  echo "skipped Antigravity telemetry: $AGY_DIR not found"
fi

if $DRY_RUN; then
  echo "would run: systemctl --user daemon-reload (if the unit changed), systemctl --user enable --now $UNIT_NAME"
  echo "would run: omarchy bar put tracefleet.health --section right"
  echo "dry run: nothing was written"
  exit 0
fi

if [[ " ${CHANGED[*]} " == *" $UNIT "* ]]; then
  systemctl --user daemon-reload
  systemctl --user enable "$UNIT_NAME"
  systemctl --user restart "$UNIT_NAME"
  echo "restarted $UNIT_NAME"
else
  systemctl --user enable --now "$UNIT_NAME"
fi
omarchy bar put tracefleet.health --section right
echo "installed; start new Claude Code, Grok and Codex sessions to pick up the telemetry settings"
if [[ " ${CHANGED[*]} " == *" $AGY_ENV "* ]]; then
  echo "log out and back in for Antigravity to pick up its settings"
fi
