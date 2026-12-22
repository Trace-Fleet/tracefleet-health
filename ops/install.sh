#!/usr/bin/env bash
set -euo pipefail

REPO=""
if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
  REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fi
TREE=none
if [[ -n "$REPO" && -f "$REPO/manifest.json" ]]; then
  TREE=bundle
elif [[ -n "$REPO" && -f "$REPO/packages/health/src/main.js" ]]; then
  TREE=checkout
fi
DRY_RUN=false
UNINSTALL=false
TELEMETRY_ONLY=false
BUNDLE=""
CHECKSUMS=""
RELEASE=""
RELEASES="${TRACEFLEET_HEALTH_RELEASES_URL:-https://github.com/Trace-Fleet/tracefleet-health/releases}"
USAGE="usage: ops/install.sh [--dry-run] [--telemetry-only] [--uninstall | --bundle <tarball> [--checksums <SHA256SUMS>] | --from-release [<version>|latest]]"
while (($#)); do
  case "$1" in
    --dry-run) DRY_RUN=true ;;
    --uninstall) UNINSTALL=true ;;
    --telemetry-only) TELEMETRY_ONLY=true ;;
    --bundle | --checksums)
      [[ $# -ge 2 && -n "$2" ]] || { echo "$USAGE" >&2; exit 2; }
      if [[ "$1" == --bundle ]]; then BUNDLE="$2"; else CHECKSUMS="$2"; fi
      shift
      ;;
    --from-release)
      RELEASE=latest
      if [[ $# -ge 2 && "$2" != --* ]]; then RELEASE="$2"; shift; fi
      ;;
    *) echo "$USAGE" >&2; exit 2 ;;
  esac
  shift
done
if { { $UNINSTALL || $TELEMETRY_ONLY; } && [[ -n "$BUNDLE$RELEASE" ]]; } || { [[ -n "$BUNDLE" && -n "$RELEASE" ]]; } || { [[ -n "$CHECKSUMS" && -z "$BUNDLE" ]]; }; then
  echo "$USAGE" >&2
  exit 2
fi
if ! $UNINSTALL && ! $TELEMETRY_ONLY && [[ -z "$BUNDLE" && "$TREE" == none ]]; then
  RELEASE="${RELEASE:-latest}"
fi

UNIT_NAME=tracefleet-health-collector.service
LAUNCHER="$HOME/.local/bin/tracefleet-health"
UNIT="$HOME/.config/systemd/user/$UNIT_NAME"
PLUGIN_LINK="$HOME/.config/omarchy/plugins/tracefleet.health"
RUNTIME="$HOME/.local/share/tracefleet-health"
RESTART_PENDING="${XDG_STATE_HOME:-$HOME/.local/state}/tracefleet-health/collector-restart-pending"
RESTART_PLANNED=false
FLEET_BIN="$HOME/.local/bin/fleet-health"
case "$TREE" in
  checkout)
    WORKDIR="$REPO"
    HEALTH_MAIN="$REPO/packages/health/src/main.js"
    COLLECTOR_MAIN="$REPO/packages/collector/src/main.js"
    PLUGIN_DIR="$REPO/apps/omarchy-plugin/tracefleet.health"
    APP_DIR="$REPO/apps/fleet-health"
    APP_BIN_SRC="${FLEET_HEALTH_BUILD_DIR:-$APP_DIR/build}/fleet-health"
    APP_DESKTOP_SRC="$APP_DIR/share/fleet-health.desktop"
    APP_ICON_SRC="$APP_DIR/share/fleet-health.svg"
    APP_LICENSE_SRC="$APP_DIR/LICENSE"
    ;;
  bundle)
    command -v jq >/dev/null || { echo "jq is required; install it and run again" >&2; exit 1; }
    BUNDLE_VERSION="$(jq -r '.version' "$REPO/manifest.json")"
    NODE_VERSION="$(jq -r '.node' "$REPO/manifest.json")"
    if [[ ! "$BUNDLE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ || ! "$NODE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      echo "$REPO/manifest.json does not name a bundle version and node version" >&2
      exit 1
    fi
    WORKDIR="$RUNTIME/lib"
    HEALTH_MAIN="$RUNTIME/lib/packages/health/src/main.js"
    COLLECTOR_MAIN="$RUNTIME/lib/node_modules/@tracefleet-health/collector/src/main.js"
    PLUGIN_DIR="$RUNTIME/share/omarchy-plugin/tracefleet.health"
    APP_BIN_SRC="$REPO/bin/fleet-health"
    APP_DESKTOP_SRC="$REPO/share/applications/fleet-health.desktop"
    APP_ICON_SRC="$REPO/share/icons/hicolor/scalable/apps/fleet-health.svg"
    APP_LICENSE_SRC="$REPO/share/licenses/fleet-health/LICENSE"
    ;;
esac
FLEET_DESKTOP="$HOME/.local/share/applications/fleet-health.desktop"
FLEET_ICON="$HOME/.local/share/icons/hicolor/scalable/apps/fleet-health.svg"
FLEET_LICENSE="$HOME/.local/share/licenses/fleet-health/LICENSE"
SETTINGS="$HOME/.claude/settings.json"
COLLECTOR_PORT=4318
AGENT_INGEST_PORT=4320
AGENT_INGEST="http://127.0.0.1:$AGENT_INGEST_PORT"
GROK_DIR="${GROK_HOME:-$HOME/.grok}"
GROK_CONFIG="$GROK_DIR/config.toml"
AGY_DIR="$HOME/.gemini/antigravity-cli"
AGY_ENV="$HOME/.config/uwsm/env.d/50-tracefleet-health"
GROK_KEYS="otel_enabled = true
otel_logs_exporter = \"otlp\"
otel_metrics_exporter = \"none\"
otel_endpoint = \"$AGENT_INGEST\"
otel_protocol = \"http/protobuf\"
otel_log_user_prompts = false
otel_log_assistant_responses = false
otel_log_tool_details = false
otel_log_tool_content = false"

CODEX_DIR="${CODEX_HOME:-$HOME/.codex}"
CODEX_CONFIG="$CODEX_DIR/config.toml"
CODEX_EXPORTER_KEY="exporter = { otlp-http = { endpoint = \"$AGENT_INGEST/v1/logs\", protocol = \"binary\" } }"
CODEX_KEYS="log_user_prompt = false
trace_exporter = { otlp-http = { endpoint = \"$AGENT_INGEST/v1/traces\", protocol = \"binary\" } }"
CODEX_KEYS_WITH_EXPORTER="$CODEX_EXPORTER_KEY
$CODEX_KEYS"

codex_has_live_exporter() {
  [[ -f "$1" ]] || return 1
  python3 -I -c '
import sys, tomllib
with open(sys.argv[1], "rb") as f:
    data = tomllib.load(f)
otel = data.get("otel")
raise SystemExit(0 if isinstance(otel, dict) and otel.get("exporter", "none") != "none" else 1)
' "$1"
}

codex_exporter_is_ours() {
  [[ -f "$1" ]] || return 1
  python3 -I -c '
import sys, tomllib
path, keys = sys.argv[1], sys.argv[2]
want = tomllib.loads(f"[otel]\n{keys}\n")["otel"].get("exporter")
with open(path, "rb") as f:
    data = tomllib.load(f)
otel = data.get("otel")
raise SystemExit(0 if isinstance(otel, dict) and otel.get("exporter") == want else 1)
' "$1" "$CODEX_EXPORTER_KEY"
}

codex_install_keys() {
  if codex_has_live_exporter "$CODEX_CONFIG"; then
    printf '%s\n' "$CODEX_KEYS"
  else
    printf '%s\n' "$CODEX_KEYS_WITH_EXPORTER"
  fi
}

codex_uninstall_keys() {
  if codex_exporter_is_ours "$CODEX_CONFIG"; then
    printf '%s\n' "$CODEX_KEYS_WITH_EXPORTER"
  else
    printf '%s\n' "$CODEX_KEYS"
  fi
}

GEMINI_DIR="$HOME/.gemini"
GEMINI_SETTINGS="$GEMINI_DIR/settings.json"
GEMINI_TELEMETRY="{\"enabled\":true,\"target\":\"local\",\"otlpEndpoint\":\"$AGENT_INGEST\",\"otlpProtocol\":\"http\",\"logPrompts\":false}"

gemini_preflight() {
  local target
  [[ -d "$GEMINI_DIR" ]] || return 0
  target="$(resolve_path "$GEMINI_SETTINGS")"
  [[ -s "$target" ]] || return 0
  jq -e 'type == "object" and ((.telemetry // {}) | type == "object")' "$target" >/dev/null 2>&1 || {
    echo "$target is not a JSON object with an object telemetry block; fix it and run again" >&2
    exit 1
  }
}

gemini_settings() {
  local target current='{}'
  target="$(resolve_path "$GEMINI_SETTINGS")"
  [[ -s "$target" ]] && current="$(cat "$target")"
  jq --argjson ours "$GEMINI_TELEMETRY" '
    .telemetry = ((.telemetry // {}) | (del(.outfile) + $ours))' <<<"$current"
}

gemini_without_telemetry() {
  local target
  target="$(resolve_path "$GEMINI_SETTINGS")"
  jq --argjson ours "$GEMINI_TELEMETRY" '
    if (.telemetry | type) == "object" then
      .telemetry |= with_entries(select(.value != $ours[.key]))
      | if .telemetry == {} then del(.telemetry) else . end
    else . end' "$target"
}

gemini_uninstall() {
  local target
  target="$(resolve_path "$GEMINI_SETTINGS")"
  if [[ -s "$target" ]]; then
    sync_file "$target" 600 gemini_without_telemetry
  else
    echo "absent $GEMINI_SETTINGS"
  fi
}

ENV_KEYS='["CLAUDE_CODE_ENABLE_TELEMETRY","OTEL_LOGS_EXPORTER","OTEL_EXPORTER_OTLP_PROTOCOL","OTEL_EXPORTER_OTLP_ENDPOINT","OTEL_EXPORTER_OTLP_LOGS_ENDPOINT","OTEL_EXPORTER_OTLP_LOGS_PROTOCOL"]'
MISE=""

require_mise() {
  MISE="$(command -v mise)" || { echo "mise is not on PATH; it provides the repo's pinned Node" >&2; exit 1; }
}

require_tomllib() {
  python3 -I -c 'import tomllib' 2>/dev/null || {
    echo "python3 with tomllib is required (Python 3.11+); install it and run again" >&2
    exit 1
  }
}

systemd_arg() {
  local value="${1//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//%/%%}"
  printf '"%s"' "${value//\$/\$\$}"
}

WORK="$(mktemp -d)"
STAGE=""
trap 'rm -rf "$WORK"; [[ -z "$STAGE" ]] || rm -rf "$STAGE"' EXIT

launcher() {
  if [[ "$TREE" == bundle ]]; then
    printf '#!/bin/sh\nexec %q exec %q -- node %q "$@"\n' "$MISE" "node@$NODE_VERSION" "$HEALTH_MAIN"
  else
    printf '#!/bin/sh\nexec %q exec -C %q -- node %q "$@"\n' "$MISE" "$REPO" "$HEALTH_MAIN"
  fi
}

mise_scope_arg() {
  if [[ "$TREE" == bundle ]]; then
    systemd_arg "node@$NODE_VERSION"
  else
    printf -- '-C %s' "$(systemd_arg "$REPO")"
  fi
}

unit() {
  cat <<EOF
[Unit]
Description=tracefleet-health OTLP collector on 127.0.0.1:$COLLECTOR_PORT

[Service]
Type=simple
WorkingDirectory=${WORKDIR//%/%%}
ExecStart=$(systemd_arg "$MISE") exec $(mise_scope_arg) -- node $(systemd_arg "$COLLECTOR_MAIN")
Environment=TRACEFLEET_HEALTH_PORT=$COLLECTOR_PORT
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
}

settings() {
  local current='{}'
  [[ -s "$SETTINGS" ]] && current="$(cat "$SETTINGS")"
  jq --arg endpoint "$AGENT_INGEST" --arg logs "$AGENT_INGEST/v1/logs" '.env = ((.env // {}) + {
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    OTEL_LOGS_EXPORTER: "otlp",
    OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
    OTEL_EXPORTER_OTLP_ENDPOINT: $endpoint,
    OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/json",
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: $logs
  })' <<<"$current"
}

resolve_path() {
  if [[ -L "$1" || -e "$1" ]]; then
    readlink -f -- "$1" || {
      echo "cannot resolve $1" >&2
      exit 1
    }
  else
    printf '%s\n' "$1"
  fi
}

require_regular_toml() {
  local original="$1" resolved="$2"
  if [[ -L "$original" || -e "$original" ]]; then
    if [[ ! -f "$resolved" ]]; then
      echo "$original resolves to a non-regular file ($resolved); move it away and run again" >&2
      exit 1
    fi
  fi
}

TOML_KEY='function toml_key(line,   k) {
  k = line; sub(/^[ \t]*/, "", k); sub(/[ \t]*=.*/, "", k); gsub(/["\047]/, "", k); gsub(/[ \t]*\.[ \t]*/, ".", k); return k
}
function key_raw(line,   k) { k = line; sub(/^[ \t]*/, "", k); sub(/[ \t]*=.*/, "", k); return k }
function table_name(line,   n) {
  n = line; sub(/^[ \t]*\[+[ \t]*/, "", n); sub(/[ \t]*\].*$/, "", n); gsub(/["\047]/, "", n); gsub(/[ \t]+/, "", n); gsub(/[ \t]*\.[ \t]*/, ".", n); return n
}
function is_ours(line) { return line !~ /^[ \t]*\[\[/ && table_name(line) == table }
function feed_strings(line,   i, c, n) {
  n = length(line)
  for (i = 1; i <= n; i++) {
    c = substr(line, i, 1)
    if (str_state == 0) {
      if (c == "#") break
      if (c == "\"") {
        if (substr(line, i, 3) == "\"\"\"") { str_state = 3; i += 2; continue }
        str_state = 1; continue
      }
      if (c == "\047") {
        if (substr(line, i, 3) == "\047\047\047") { str_state = 4; i += 2; continue }
        str_state = 2; continue
      }
      continue
    }
    if (str_state == 1) {
      if (c == "\\" && i < n) { i++; continue }
      if (c == "\"") str_state = 0
      continue
    }
    if (str_state == 2) {
      if (c == "\047") str_state = 0
      continue
    }
    if (str_state == 3) {
      if (substr(line, i, 3) == "\"\"\"") { str_state = 0; i += 2; continue }
      if (c == "\\" && i < n) { i++; continue }
      continue
    }
    if (str_state == 4) {
      if (substr(line, i, 3) == "\047\047\047") { str_state = 0; i += 2; continue }
      continue
    }
  }
}
function in_string() { return str_state != 0 }
function strip_strings(line,   out, i, c, q, in_s) {
  out = ""; in_s = 0
  for (i = 1; i <= length(line); i++) {
    c = substr(line, i, 1)
    if (in_s) {
      if (c == "\\" && i < length(line)) { i++; continue }
      if (c == q) in_s = 0
      continue
    }
    if (c == "\"" || c == "\047") { in_s = 1; q = c; continue }
    out = out c
  }
  return out
}
function brace_balance(line,   i, c, n, s) {
  s = strip_strings(line); sub(/#.*/, "", s); n = 0
  for (i = 1; i <= length(s); i++) {
    c = substr(s, i, 1)
    if (c == "{") n++
    else if (c == "}") n--
  }
  return n
}
function below_ours(name,   k) { for (k in ours) if (index(name, k ".") == 1) return 1; return 0 }
function quoted_managed_header(line,   name, header) {
  header = line
  sub(/^[ \t]*/, "", header)
  if (!match(header, /^\[+[^\]]*\]/)) return 0
  header = substr(header, RSTART, RLENGTH)
  if (header !~ /["\047]/) return 0
  name = table_name(line)
  if (name == table) return 1
  return index(name, table ".") == 1 && below_ours(substr(name, length(table) + 2) ".")
}
function exact_want(line,   i) { for (i = 1; i <= n; i++) if (line == want[i]) return i; return 0 }
function opens_multiline(line) { return line ~ /=[ \t]*"""/ || line ~ /=[ \t]*\047\047\047/ }
BEGIN { n = split(keys, want, "\n"); for (i = 1; i <= n; i++) ours[toml_key(want[i])] = i; str_state = 0 }'

toml_text() {
  if [[ -f "$1" ]]; then cat "$1"; fi
}

toml_with_keys() {
  toml_text "$1" | awk -v table="$2" -v keys="$3" "$TOML_KEY"'
function emit_blanks() { while (blanks > 0) { print ""; blanks-- } }
function emit_missing(   i) { for (i = 1; i <= n; i++) if (!done[i]) { print want[i]; done[i] = 1 } }
{
  was_string = in_string()
  feed_strings($0)
  if (was_string || in_string()) { emit_blanks(); print; next }
  if ($0 ~ /^[ \t]*\[/) {
    if (intel) emit_missing()
    emit_blanks()
    intel = is_ours($0)
    if (intel) seen = 1
    print
    next
  }
  if ($0 ~ /^[ \t]*$/) { blanks++; next }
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

toml_matching_keys() {
  python3 -I -c '
import sys, tomllib
path, table, keys = sys.argv[1], sys.argv[2], sys.argv[3]
want = tomllib.loads(f"[{table}]\n{keys}\n")[table]
with open(path, "rb") as f:
    data = tomllib.load(f)
have = data.get(table)
if not isinstance(have, dict):
    raise SystemExit(0)
for key, value in want.items():
    if have.get(key) == value:
        print(f"{key} = true")
' "$1" "$2" "$3"
}

toml_without_keys() {
  local by_key=0 keys="$3"
  if [[ "$2" == "telemetry" ]]; then
    by_key=1
  elif [[ -f "$1" ]]; then
    by_key=1
    keys="$(toml_matching_keys "$1" "$2" "$3")" || {
      echo "failed to compare managed keys in $1" >&2
      exit 1
    }
  fi
  toml_text "$1" | awk -v table="$2" -v keys="$keys" -v by_key="$by_key" "$TOML_KEY"'
function emit_blanks() { while (blanks > 0) { print ""; blanks-- } }
function close_table(at_end,   i, keep) {
  keep = 0
  for (i = 1; i <= kept; i++) if (buffer[i] !~ /^[ \t]*$/) keep = 1
  if (keep) { emit_blanks(); print header; for (i = 1; i <= kept; i++) print buffer[i] }
  else if (!at_end) emit_blanks()
  else blanks = 0
  intel = 0; kept = 0
}
{
  was_string = in_string()
  feed_strings($0)
  if (was_string || in_string()) {
    if (intel) buffer[++kept] = $0
    else { emit_blanks(); print }
    next
  }
  if ($0 ~ /^[ \t]*\[/) {
    if (intel) close_table(0)
    if (is_ours($0)) { intel = 1; header = $0; next }
    emit_blanks(); print; next
  }
  if (intel) {
    if (by_key && (toml_key($0) in ours)) next
    if (!by_key && exact_want($0)) next
    buffer[++kept] = $0
    next
  }
  if ($0 ~ /^[ \t]*$/) { blanks++; next }
  emit_blanks(); print
}
END { if (intel) close_table(1); else emit_blanks() }'
}

toml_conflict() {
  [[ -f "$1" ]] || return 1
  awk -v table="$2" -v keys="$3" "$TOML_KEY"'
{
  if (!in_string() && inside && (toml_key($0) in ours) && (opens_multiline($0) || brace_balance($0) != 0)) { found = 1; exit }
  was_string = in_string()
  feed_strings($0)
  if (was_string) next
  if (in_string()) next
  if ($0 ~ /^[ \t]*\[/) {
    headers = 1
    name = table_name($0)
    if ($0 ~ /^[ \t]*\[\[/ && name == table) { found = 1; exit }
    if (quoted_managed_header($0)) { found = 1; exit }
    if (index(name, table ".") == 1 && below_ours(substr(name, length(table) + 2) ".")) { found = 1; exit }
    inside = is_ours($0)
    next
  }
  if (!headers && (toml_key($0) == table || index(toml_key($0), table ".") == 1)) { found = 1; exit }
  if (inside && $0 ~ /^[ \t]*#/) next
  if (inside && key_raw($0) ~ /\\/) { found = 1; exit }
  if (inside && below_ours(toml_key($0))) { found = 1; exit }
}
END {
  if (str_state != 0) exit 0
  if (found) exit 0
  exit 1
}' "$1"
  case $? in
    0) return 0 ;;
    1) return 1 ;;
    *) return 2 ;;
  esac
}

toml_check() {
  local status=0
  toml_conflict "$@" || status=$?
  if [[ $status -eq 0 ]]; then
    echo "$1 sets $2 outside a [$2] table; move those keys into one and run again" >&2
    exit 1
  fi
  if [[ $status -ne 1 ]]; then
    echo "failed to scan $1 for $2 settings" >&2
    exit 1
  fi
}

assert_valid_toml() {
  python3 -I -c 'import sys, tomllib; tomllib.load(open(sys.argv[1], "rb"))' "$1" || {
    echo "refusing to write invalid TOML to $2" >&2
    exit 1
  }
}

sync_toml_file() {
  local target="$1" mode="$2" generator="$3"
  local desired
  desired="$WORK/$(basename "$target")"
  shift 3
  "$generator" "$@" >"$desired"
  if [[ -s "$desired" ]]; then
    assert_valid_toml "$desired" "$target"
  fi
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

toml_managed_ok() {
  [[ -f "$1" ]] || return 1
  python3 -I -c '
import sys, tomllib
path, table, keys = sys.argv[1], sys.argv[2], sys.argv[3]
want = tomllib.loads(f"[{table}]\n{keys}\n")[table]
with open(path, "rb") as f:
    data = tomllib.load(f)
have = data.get(table)
if not isinstance(have, dict):
    raise SystemExit(1)
for key, value in want.items():
    if have.get(key) != value:
        raise SystemExit(1)
' "$1" "$2" "$3"
}

toml_install() {
  local tool="$1" dir="$2" mode="$3" original config
  shift 3
  if [[ -d "$dir" ]]; then
    original="$dir/config.toml"
    config="$(resolve_path "$original")"
    require_regular_toml "$original" "$config"
    toml_check "$config" "$@"
    if toml_managed_ok "$config" "$@"; then
      echo "unchanged $config"
      return
    fi
    sync_toml_file "$config" "$mode" toml_with_keys "$config" "$@"
  else
    echo "skipped $tool telemetry: $dir not found"
  fi
}

empty_file() {
  printf ''
}

toml_uninstall() {
  local original="$1" config stripped
  shift
  if [[ ! -e "$original" && ! -L "$original" ]]; then
    echo "absent $original"
    return
  fi
  if [[ -L "$original" ]]; then
    if ! config="$(readlink -f -- "$original" 2>/dev/null)" || [[ ! -f "$config" ]]; then
      echo "skipping dangling $original"
      return
    fi
  else
    config="$(resolve_path "$original")"
    require_regular_toml "$original" "$config"
  fi
  toml_check "$config" "$@"
  if ! stripped="$(toml_without_keys "$config" "$@")"; then
    echo "failed to strip managed keys from $config" >&2
    exit 1
  fi
  if [[ -z "$stripped" ]]; then
    if [[ -L "$original" ]]; then
      sync_toml_file "$config" 600 empty_file
    else
      remove_path "$config"
    fi
  else
    sync_toml_file "$config" 600 toml_without_keys "$config" "$@"
  fi
}

agy_env() {
  cat <<EOF
export ANTIGRAVITY_OTEL_ENABLED=1
export ANTIGRAVITY_OTEL_LOGS_EXPORTER=otlp
export ANTIGRAVITY_OTEL_TRACES_EXPORTER=otlp
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT=$AGENT_INGEST
EOF
}

CHANGED=()

sync_file() {
  local target="$1" mode="$2" generator="$3"
  local desired
  desired="$WORK/$(basename "$target")"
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

sync_copy() {
  local target="$1" mode="$2" source="$3" current=""
  if [[ ! -f "$source" ]]; then
    echo "missing $source" >&2
    exit 1
  fi
  require_copy_target "$target"
  if [[ -f "$target" ]]; then
    current="$(stat -c %a "$target")"
  fi
  if [[ -f "$target" && "$current" == "$mode" ]] && cmp -s "$target" "$source"; then
    echo "unchanged $target"
    return
  fi
  if $DRY_RUN; then
    if [[ -n "$current" && "$current" != "$mode" ]] && cmp -s "$target" "$source"; then
      echo "would chmod $mode $target"
      return
    fi
    diff -u --label "$target (now)" --label "$target (after install)" "$( [[ -f "$target" ]] && echo "$target" || echo /dev/null )" "$source" || true
    return
  fi
  mkdir -p "$(dirname "$target")"
  install -m "$mode" "$source" "$target"
  CHANGED+=("$target")
  echo "updated $target"
}

DESKTOP=skip

preflight_plugin() {
  if [[ -e "$PLUGIN_LINK" && ! -L "$PLUGIN_LINK" ]]; then
    echo "$PLUGIN_LINK exists and is not a link; move it away and run again" >&2
    exit 1
  fi
}

require_copy_target() {
  local target="$1"
  if [[ -e "$target" || -L "$target" ]] && [[ ! -f "$target" ]]; then
    echo "$target exists and is not a regular file; move it away and run again" >&2
    exit 1
  fi
}

prepare_desktop() {
  if [[ "$TREE" == checkout && ! -x "$APP_DIR/bin/build" ]]; then
    echo "skipped Fleet Health app: $APP_DIR not found"
    return
  fi
  local source
  for source in "$APP_DESKTOP_SRC" "$APP_ICON_SRC" "$APP_LICENSE_SRC"; do
    if [[ ! -f "$source" ]]; then
      echo "missing $source" >&2
      exit 1
    fi
  done
  require_copy_target "$FLEET_BIN"
  require_copy_target "$FLEET_DESKTOP"
  require_copy_target "$FLEET_ICON"
  require_copy_target "$FLEET_LICENSE"
  if [[ "$TREE" == bundle ]]; then
    if [[ ! -f "$APP_BIN_SRC" ]]; then
      echo "missing $APP_BIN_SRC" >&2
      exit 1
    fi
    DESKTOP=ready
    return
  fi
  if $DRY_RUN; then
    echo "would build $APP_DIR and install fleet-health under $HOME/.local"
    DESKTOP=ready
    return
  fi
  # Soft-skip on build failure so collector and agent telemetry still install
  # on machines without cmake/Qt6.
  if ! "$APP_DIR/bin/build"; then
    echo "skipped Fleet Health app: build failed"
    return
  fi
  if [[ ! -f "$APP_BIN_SRC" ]]; then
    echo "skipped Fleet Health app: missing $APP_BIN_SRC"
    return
  fi
  DESKTOP=ready
}

install_desktop() {
  if [[ "$DESKTOP" != ready ]]; then
    return
  fi
  # Dry-run never compares a leftover build artifact: a real install rebuilds first.
  if $DRY_RUN && [[ "$TREE" == checkout ]]; then
    echo "would rebuild and install $FLEET_BIN"
  else
    sync_copy "$FLEET_BIN" 755 "$APP_BIN_SRC"
  fi
  sync_copy "$FLEET_DESKTOP" 644 "$APP_DESKTOP_SRC"
  sync_copy "$FLEET_ICON" 644 "$APP_ICON_SRC"
  sync_copy "$FLEET_LICENSE" 644 "$APP_LICENSE_SRC"
}

mark_restart() {
  RESTART_PLANNED=true
  if $DRY_RUN; then
    return
  fi
  local dir
  dir="$(dirname "$RESTART_PENDING")"
  if [[ ! -e "$dir" && ! -L "$dir" ]]; then
    mkdir -p "$(dirname "$dir")"
    mkdir -m 700 "$dir"
  elif [[ -d "$dir" && ! -L "$dir" && -O "$dir" ]]; then
    chmod go-rwx "$dir"
  fi
  : >"$RESTART_PENDING"
}

require_bundle_node() {
  if [[ "$TREE" != bundle ]] || $DRY_RUN; then
    return
  fi
  local status=0
  timeout 600 "$MISE" exec "node@$NODE_VERSION" -- node --version >/dev/null || status=$?
  if ((status == 124)); then
    echo "mise did not finish getting node@$NODE_VERSION within 10 minutes; the tracefleet-health install was not changed. Run 'mise install node@$NODE_VERSION' and try again" >&2
    exit 1
  elif ((status != 0)); then
    echo "mise cannot run node@$NODE_VERSION, which this bundle needs; the tracefleet-health install was not changed. Run 'mise install node@$NODE_VERSION' and try again" >&2
    exit 1
  fi
}

preflight_state_dir() {
  local dir
  dir="$(dirname "$RESTART_PENDING")"
  if [[ -e "$dir" || -L "$dir" ]] && [[ ! -d "$dir" ]]; then
    echo "$dir exists and is not a folder; move it away and run again" >&2
    exit 1
  fi
}

sync_unit() {
  if [[ ! -f "$UNIT" ]] || ! cmp -s "$UNIT" <(unit); then
    mark_restart
  fi
  sync_file "$UNIT" 644 unit
}

antigravity_note() {
  if [[ " ${CHANGED[*]} " == *" $AGY_ENV "* ]]; then
    echo "log out and back in for Antigravity to pick up its settings"
  fi
}

install_agent_settings() {
  sync_file "$SETTINGS" 600 settings
  toml_install Grok "$GROK_DIR" 644 telemetry "$GROK_KEYS"
  toml_install Codex "$CODEX_DIR" 600 otel "$CODEX_INSTALL_KEYS"
  if [[ -d "$GEMINI_DIR" ]]; then
    sync_file "$(resolve_path "$GEMINI_SETTINGS")" 600 gemini_settings
  else
    echo "skipped Gemini CLI telemetry: $GEMINI_DIR not found"
  fi
  if [[ -d "$AGY_DIR" ]]; then
    sync_file "$AGY_ENV" 644 agy_env
  else
    echo "skipped Antigravity telemetry: $AGY_DIR not found"
  fi
}

uninstall_agent_settings() {
  toml_uninstall "$GROK_CONFIG" telemetry "$GROK_KEYS"
  toml_uninstall "$CODEX_CONFIG" otel "$CODEX_UNINSTALL_KEYS"
  if [[ -s "$SETTINGS" ]]; then
    sync_file "$SETTINGS" 600 settings_without_env
  else
    echo "absent $SETTINGS"
  fi
  remove_path "$AGY_ENV"
  gemini_uninstall
}

bundle_dir_is_ours() {
  [[ -d "$1" && ! -L "$1" && -f "$1/manifest.json" && ! -L "$1/manifest.json" ]] || return 1
  [[ "$(jq -r '.name' "$1/manifest.json" 2>/dev/null)" == tracefleet-health ]]
}

preflight_runtime() {
  if [[ -e "$RUNTIME" || -L "$RUNTIME" ]] && ! bundle_dir_is_ours "$RUNTIME"; then
    echo "$RUNTIME exists and is not an installed tracefleet-health bundle; move it away and run again" >&2
    exit 1
  fi
}

sync_runtime() {
  if [[ "$TREE" != bundle ]]; then
    return
  fi
  if [[ "$REPO" -ef "$RUNTIME" ]] || { [[ -d "$RUNTIME" ]] && diff -rq "$REPO" "$RUNTIME" >/dev/null 2>&1; }; then
    echo "unchanged $RUNTIME"
    return
  fi
  if $DRY_RUN; then
    echo "would install bundle $BUNDLE_VERSION to $RUNTIME (now: $(jq -r '.version' "$RUNTIME/manifest.json" 2>/dev/null || echo absent))"
    mark_restart
    return
  fi
  mkdir -p "$(dirname "$RUNTIME")"
  STAGE="$(mktemp -d "$RUNTIME.new.XXXXXX")"
  cp -R "$REPO/." "$STAGE"
  chmod -R u=rwX,go=rX "$STAGE"
  if [[ -e "$RUNTIME" || -L "$RUNTIME" ]]; then
    bundle_dir_is_ours "$RUNTIME" || { echo "$RUNTIME changed during install; nothing was replaced" >&2; exit 1; }
  fi
  mark_restart
  if [[ -e "$RUNTIME" ]]; then
    rm -rf "$RUNTIME"
  fi
  mv "$STAGE" "$RUNTIME"
  STAGE=""
  CHANGED+=("$RUNTIME")
  echo "installed bundle $BUNDLE_VERSION to $RUNTIME"
}

remove_runtime() {
  if [[ ! -e "$RUNTIME" && ! -L "$RUNTIME" ]]; then
    echo "absent $RUNTIME"
  elif $DRY_RUN; then
    echo "would remove $RUNTIME"
  else
    rm -rf "$RUNTIME"
    echo "removed $RUNTIME"
  fi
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

toml_preflight() {
  local original="$1" resolved allow_dangling=0
  shift
  if [[ "${1:-}" == "--allow-dangling" ]]; then
    allow_dangling=1
    shift
  fi
  if [[ ! -e "$original" && ! -L "$original" ]]; then
    return 0
  fi
  if [[ -L "$original" ]]; then
    if ! resolved="$(readlink -f -- "$original" 2>/dev/null)" || [[ ! -f "$resolved" ]]; then
      if (( allow_dangling )); then
        return 0
      fi
      echo "$original resolves to a non-regular file (${resolved:-missing}); move it away and run again" >&2
      exit 1
    fi
  else
    resolved="$(resolve_path "$original")"
    require_regular_toml "$original" "$resolved"
  fi
  toml_check "$resolved" "$@"
}

uninstall() {
  require_tomllib
  CODEX_UNINSTALL_KEYS="$(codex_uninstall_keys)"
  toml_preflight "$GROK_CONFIG" --allow-dangling telemetry "$GROK_KEYS"
  toml_preflight "$CODEX_CONFIG" --allow-dangling otel "$CODEX_UNINSTALL_KEYS"
  gemini_preflight
  uninstall_agent_settings
  if $TELEMETRY_ONLY; then
    $DRY_RUN && echo "dry run: nothing was written"
    return 0
  fi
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
  if [[ -e "$RESTART_PENDING" ]] && ! $DRY_RUN; then
    rm -f "$RESTART_PENDING"
  fi
  remove_path "$LAUNCHER"
  remove_path "$FLEET_BIN"
  remove_path "$FLEET_DESKTOP"
  remove_path "$FLEET_ICON"
  remove_path "$FLEET_LICENSE"
  remove_path "$PLUGIN_LINK"
  if [[ -e "$RUNTIME" || -L "$RUNTIME" ]] && ! bundle_dir_is_ours "$RUNTIME"; then
    echo "skipped $RUNTIME: not an installed tracefleet-health bundle"
  else
    remove_runtime
  fi
  $DRY_RUN && echo "dry run: nothing was written"
  return 0
}

fetch_release() {
  local version="$RELEASE" landed name
  command -v curl >/dev/null || { echo "curl is required to download a release" >&2; exit 1; }
  if [[ "$version" == latest ]]; then
    local code
    if ! landed="$(curl -sSLI --proto-redir '=https' -o /dev/null -w '%{http_code} %{url_effective}' "$RELEASES/latest" 2>"$WORK/curl.err")"; then
      echo "cannot reach $RELEASES/latest: $(tr '\n' ' ' <"$WORK/curl.err")" >&2
      exit 1
    fi
    code="${landed%% *}"
    landed="${landed#* }"
    version="${landed##*/releases/tag/}"
    if [[ "$code" == 404 || ( "$code" == 2?? && "$version" == "$landed" ) ]]; then
      echo "no published release found at $RELEASES/latest; clone the repository and run ops/install.sh from the checkout instead" >&2
      exit 1
    fi
    if [[ "$code" != 2?? ]]; then
      echo "cannot check $RELEASES/latest: HTTP $code" >&2
      exit 1
    fi
  fi
  version="${version#v}"
  if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "release version must look like 1.2.3 or latest (got '$version')" >&2
    exit 1
  fi
  name="tracefleet-health-$version-linux-$(uname -m).tar.gz"
  mkdir -p "$WORK/download"
  BUNDLE="$WORK/download/$name"
  CHECKSUMS="$WORK/download/SHA256SUMS"
  echo "downloading $RELEASES/download/v$version/$name"
  if ! { curl -fsSL --proto-redir '=https' -o "$BUNDLE" "$RELEASES/download/v$version/$name" \
    && curl -fsSL --proto-redir '=https' -o "$CHECKSUMS" "$RELEASES/download/v$version/SHA256SUMS"; }; then
    echo "cannot download release v$version for $(uname -m) from $RELEASES" >&2
    exit 1
  fi
}

verify_bundle() {
  local name want have
  name="$(basename -- "$BUNDLE")"
  if [[ ! -f "$BUNDLE" || ! -f "$CHECKSUMS" ]]; then
    echo "need both the bundle and its checksums file: $BUNDLE, $CHECKSUMS" >&2
    exit 1
  fi
  want="$(awk -v name="$name" '$2 == name || $2 == "*" name { print $1; found++ } END { exit found != 1 }' "$CHECKSUMS")" || {
    echo "$CHECKSUMS has no single entry for $name; nothing was installed" >&2
    exit 1
  }
  have="$(sha256sum -- "$BUNDLE")"
  have="${have%% *}"
  if [[ ! "$want" =~ ^[0-9a-f]{64}$ || "$have" != "$want" ]]; then
    echo "SHA-256 mismatch for $name: expected $want, got $have; nothing was installed" >&2
    exit 1
  fi
  echo "verified SHA-256 of $name"
}

extract_bundle() {
  local top
  local machine
  machine="$(uname -m)"
  top="$(basename -- "$BUNDLE" .tar.gz)"
  if [[ ! "$top" =~ ^tracefleet-health-[0-9]+\.[0-9]+\.[0-9]+-linux-[a-z0-9_]+$ ]]; then
    echo "$BUNDLE is not named tracefleet-health-<version>-linux-<arch>.tar.gz" >&2
    exit 1
  fi
  if [[ "${top##*-linux-}" != "$machine" ]]; then
    echo "$BUNDLE is built for ${top##*-linux-}, not this $machine machine; nothing was installed" >&2
    exit 1
  fi
  mkdir -p "$WORK/bundle"
  python3 -I -c '
import pathlib, sys, tarfile
archive, dest, top = sys.argv[1:4]
with tarfile.open(archive, "r:gz") as tar:
    members = tar.getmembers()
    for member in members:
        path = pathlib.PurePosixPath(member.name)
        if path.is_absolute() or ".." in path.parts or path.parts[:1] != (top,) or not (member.isfile() or member.isdir()):
            raise SystemExit(f"refusing unsafe archive entry {member.name!r}; nothing was installed")
    tar.extractall(dest, members=members, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
' "$BUNDLE" "$WORK/bundle" "$top" || exit 1
  EXTRACTED="$WORK/bundle/$top"
  if [[ "$(jq -r '.name' "$EXTRACTED/manifest.json" 2>/dev/null)" != tracefleet-health || ! -f "$EXTRACTED/ops/install.sh" ]]; then
    echo "$BUNDLE is not a tracefleet-health release bundle; nothing was installed" >&2
    exit 1
  fi
  if [[ "$(jq -r '.arch' "$EXTRACTED/manifest.json")" != "$machine" ]]; then
    echo "$BUNDLE has a manifest for $(jq -r '.arch' "$EXTRACTED/manifest.json"), not this $machine machine; nothing was installed" >&2
    exit 1
  fi
}

install_bundle() {
  command -v jq >/dev/null || { echo "jq is required to install a release bundle; install it and run again" >&2; exit 1; }
  require_tomllib
  if [[ -n "$RELEASE" ]]; then
    fetch_release
  fi
  CHECKSUMS="${CHECKSUMS:-$(dirname -- "$BUNDLE")/SHA256SUMS}"
  if [[ -z "$RELEASE" ]]; then
    mkdir -p "$WORK/input"
    if ! { cp -- "$BUNDLE" "$WORK/input/" && cp -- "$CHECKSUMS" "$WORK/input/SHA256SUMS"; } 2>/dev/null; then
      echo "need both the bundle and its checksums file: $BUNDLE, $CHECKSUMS" >&2
      exit 1
    fi
    BUNDLE="$WORK/input/$(basename -- "$BUNDLE")"
    CHECKSUMS="$WORK/input/SHA256SUMS"
  fi
  verify_bundle
  extract_bundle
  local args=()
  $DRY_RUN && args+=(--dry-run)
  bash "$EXTRACTED/ops/install.sh" "${args[@]}" </dev/null
}

main() {
  if $UNINSTALL; then
    uninstall
    exit 0
  fi
  if [[ -n "$BUNDLE$RELEASE" ]]; then
    install_bundle
    exit 0
  fi

  CODEX_INSTALL_KEYS="$(codex_install_keys)"
  toml_preflight "$GROK_CONFIG" telemetry "$GROK_KEYS"
  toml_preflight "$CODEX_CONFIG" otel "$CODEX_INSTALL_KEYS"
  gemini_preflight
  require_tomllib
  if $TELEMETRY_ONLY; then
    install_agent_settings
    if $DRY_RUN; then
      echo "dry run: nothing was written"
    else
      echo "installed agent telemetry settings only; start new Claude Code, Grok, Codex and Gemini CLI sessions to pick them up"
      antigravity_note
    fi
    exit 0
  fi
  require_mise
  require_bundle_node
  preflight_state_dir
  preflight_plugin
  [[ "$TREE" == bundle ]] && preflight_runtime
  prepare_desktop
  sync_runtime
  sync_file "$LAUNCHER" 755 launcher
  sync_unit
  sync_link
  install_agent_settings
  install_desktop

  if $DRY_RUN; then
    if [[ -e "$RESTART_PENDING" ]]; then
      echo "would restart $UNIT_NAME: an earlier install replaced it and has not restarted it yet"
    fi
    if $RESTART_PLANNED || [[ -e "$RESTART_PENDING" ]]; then
      echo "would run: systemctl --user daemon-reload, systemctl --user enable $UNIT_NAME, systemctl --user restart $UNIT_NAME"
    else
      echo "would run: systemctl --user enable --now $UNIT_NAME"
    fi
    echo "would run: omarchy bar put tracefleet.health --section right"
    echo "dry run: nothing was written"
    exit 0
  fi

  if [[ -e "$RESTART_PENDING" ]]; then
    systemctl --user daemon-reload
    systemctl --user enable "$UNIT_NAME"
    systemctl --user restart "$UNIT_NAME"
    rm -f "$RESTART_PENDING"
    echo "restarted $UNIT_NAME"
  else
    systemctl --user enable --now "$UNIT_NAME"
  fi
  omarchy bar put tracefleet.health --section right
  echo "installed; start new Claude Code, Grok, Codex and Gemini CLI sessions to pick up the telemetry settings"
  antigravity_note
}

main
