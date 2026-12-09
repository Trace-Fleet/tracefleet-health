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

CHANGED=()

sync_file() {
  local target="$1" mode="$2" generator="$3"
  local desired="$WORK/$(basename "$target")"
  "$generator" >"$desired"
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
  $DRY_RUN && echo "dry run: nothing was written"
  return 0
}

if $UNINSTALL; then
  uninstall
  exit 0
fi

require_mise
sync_file "$LAUNCHER" 755 launcher
sync_file "$UNIT" 644 unit
sync_file "$SETTINGS" 600 settings
sync_link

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
echo "installed; start a new Claude Code session to pick up the telemetry env vars"
