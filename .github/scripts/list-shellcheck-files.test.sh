#!/usr/bin/env bash
# Behavioral checks for list-shellcheck-files.sh discovery.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
script="$root/.github/scripts/list-shellcheck-files.sh"
tmpdir=
cleanup() {
  if [ -n "${tmpdir:-}" ] && [ -d "$tmpdir" ]; then
    rm -rf "$tmpdir"
  fi
}
trap cleanup EXIT

tmpdir="$(mktemp -d)"
cd "$tmpdir"
export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_SYSTEM=/dev/null
git init -q
git config user.email "test@example.com"
git config user.name "test"
git config commit.gpgsign false
git config core.hooksPath /dev/null

printf '%s\n' '#!/bin/bash' 'echo ok' > tracked.sh
printf '%s\n' '#!/usr/bin/env bash' 'echo ok' > env-bash
printf '%s\n' '#!/usr/bin/env -S bash -e' 'echo ok' > env-s
printf '#!/usr/bin/env bash\r\necho ok\n' > crlf
printf '%s\n' '#!/usr/bin/env node' 'console.log(1)' > nodebin
printf '%s\n' 'echo no shebang' > plain.txt
git add tracked.sh env-bash env-s crlf nodebin plain.txt
git commit -q --no-gpg-sign -m 'seed'

out="$("$script")"
printf '%s\n' "$out" | grep -qx 'tracked.sh'
printf '%s\n' "$out" | grep -qx 'env-bash'
printf '%s\n' "$out" | grep -qx 'env-s'
printf '%s\n' "$out" | grep -qx 'crlf'
if printf '%s\n' "$out" | grep -qx 'nodebin'; then
  echo 'FAIL: node shebang should be skipped' >&2
  exit 1
fi
if printf '%s\n' "$out" | grep -qx 'plain.txt'; then
  echo 'FAIL: plain.txt should be skipped' >&2
  exit 1
fi

echo PASS list-shellcheck-files
