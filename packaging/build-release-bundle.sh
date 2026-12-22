#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

usage() {
  echo "usage: packaging/build-release-bundle.sh --version <X.Y.Z> [--arch <arch>] [--out-dir <dir>] [--fleet-health-bin <path> | --skip-qt-build]" >&2
  exit 2
}

die() {
  echo "$*" >&2
  exit 1
}

VERSION=""
ARCH="$(uname -m)"
OUT_DIR="$ROOT/dist"
FLEET_BIN=""
SKIP_QT_BUILD=false
while (($#)); do
  case "$1" in
    --version | --arch | --out-dir | --fleet-health-bin)
      [[ $# -ge 2 ]] || usage
      case "$1" in
        --version) VERSION="${2#v}" ;;
        --arch) ARCH="$2" ;;
        --out-dir) OUT_DIR="$2" ;;
        --fleet-health-bin) FLEET_BIN="$2" ;;
      esac
      shift 2
      ;;
    --skip-qt-build) SKIP_QT_BUILD=true; shift ;;
    *) usage ;;
  esac
done

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "--version must look like 1.2.3 (got '${VERSION}')"
[[ "$ARCH" =~ ^[a-z0-9_]+$ ]] || die "--arch must be a machine name like x86_64 (got '${ARCH}')"
[[ -n "$FLEET_BIN" ]] && $SKIP_QT_BUILD && die "--fleet-health-bin and --skip-qt-build cannot be combined"

NODE_VERSION="$(sed -n 's/^node = "\([0-9.]*\)"$/\1/p' "$ROOT/mise.toml")"
[[ "$NODE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "cannot read the pinned node version from $ROOT/mise.toml"
COMMIT="$(git -C "$ROOT" rev-parse HEAD)" || die "cannot read the git commit of $ROOT; run this from a git checkout git can read"
EPOCH="${SOURCE_DATE_EPOCH:-$(git -C "$ROOT" log -1 --format=%ct)}" || die "cannot read the git commit time of $ROOT; set SOURCE_DATE_EPOCH or fix git"
[[ "$EPOCH" =~ ^[0-9]+$ ]] || die "SOURCE_DATE_EPOCH must be whole seconds (got '${EPOCH}')"

if [[ -z "$FLEET_BIN" ]]; then
  FLEET_BIN="${FLEET_HEALTH_BUILD_DIR:-$ROOT/apps/fleet-health/build}/fleet-health"
  $SKIP_QT_BUILD || "$ROOT/apps/fleet-health/bin/build"
fi
[[ -f "$FLEET_BIN" && -x "$FLEET_BIN" ]] || die "missing fleet-health binary at $FLEET_BIN; build it with apps/fleet-health/bin/build or pass --fleet-health-bin"

NAME="tracefleet-health-$VERSION-linux-$ARCH"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
BUNDLE="$STAGE/$NAME"

copy_tracked() {
  local from="$1" to="$2" list path
  list="$(git -C "$ROOT/$from" ls-files -- . ':!:test')" || die "cannot list the tracked files in $from; run this from a git checkout git can read"
  [[ -n "$list" ]] || die "no tracked files in $from"
  while IFS= read -r path; do
    install -Dm644 "$ROOT/$from/$path" "$BUNDLE/$to/$path"
  done <<<"$list"
}

install -Dm755 "$FLEET_BIN" "$BUNDLE/bin/fleet-health"
install -Dm644 "$ROOT/LICENSE" "$BUNDLE/LICENSE"
install -Dm644 "$ROOT/apps/fleet-health/LICENSE" "$BUNDLE/share/licenses/fleet-health/LICENSE"
install -Dm644 "$ROOT/apps/fleet-health/share/fleet-health.desktop" "$BUNDLE/share/applications/fleet-health.desktop"
install -Dm644 "$ROOT/apps/fleet-health/share/fleet-health.svg" "$BUNDLE/share/icons/hicolor/scalable/apps/fleet-health.svg"
install -Dm644 "$ROOT/packaging/tracefleet-health-collector.service" "$BUNDLE/share/systemd/user/tracefleet-health-collector.service"
install -Dm755 "$ROOT/ops/install.sh" "$BUNDLE/ops/install.sh"
copy_tracked packages/health lib/packages/health
copy_tracked packages/collector lib/node_modules/@tracefleet-health/collector
copy_tracked apps/omarchy-plugin/tracefleet.health share/omarchy-plugin/tracefleet.health
jq -n --arg version "$VERSION" --arg arch "$ARCH" --arg node "$NODE_VERSION" --arg commit "$COMMIT" --argjson epoch "$EPOCH" \
  '{name: "tracefleet-health", version: $version, arch: $arch, node: $node, commit: $commit, sourceDateEpoch: $epoch}' \
  >"$STAGE/manifest.json"
install -m644 "$STAGE/manifest.json" "$BUNDLE/manifest.json"

mkdir -p "$OUT_DIR"
TARBALL="$NAME.tar.gz"
tar --sort=name --format=gnu --owner=0 --group=0 --numeric-owner \
  --mtime="@$EPOCH" --mode='u=rwX,go=rX' \
  -C "$STAGE" -cf - "$NAME" | gzip -n -9 >"$OUT_DIR/$TARBALL.tmp"
mv -f "$OUT_DIR/$TARBALL.tmp" "$OUT_DIR/$TARBALL"
(cd "$OUT_DIR" && sha256sum -- "$TARBALL" >SHA256SUMS && sha256sum --check --strict --quiet SHA256SUMS)
echo "built $OUT_DIR/$TARBALL"
echo "wrote $OUT_DIR/SHA256SUMS"
