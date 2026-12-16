#!/usr/bin/env bash
# Print tracked shell scripts for ShellCheck: *.sh plus shebang sh/bash files.
set -euo pipefail

is_shell_shebang() {
  local line="$1"
  line="${line%$'\r'}"
  case "$line" in
    '#!/bin/sh' | '#!/bin/bash' | '#!/usr/bin/sh' | '#!/usr/bin/bash' | '#!/usr/bin/env sh' | '#!/usr/bin/env bash' | '#!/usr/bin/env -S sh' | '#!/usr/bin/env -S bash' | '#!/bin/sh '* | '#!/bin/bash '* | '#!/usr/bin/sh '* | '#!/usr/bin/bash '* | '#!/usr/bin/env sh '* | '#!/usr/bin/env bash '* | '#!/usr/bin/env -S sh '* | '#!/usr/bin/env -S bash '*)
      return 0
      ;;
  esac
  return 1
}

while IFS= read -r path; do
  [ -n "$path" ] || continue
  printf '%s\n' "$path"
done < <(git ls-files '*.sh')

while IFS= read -r path; do
  [ -n "$path" ] || continue
  case "$path" in
    *.sh) continue ;;
  esac
  [ -f "$path" ] || continue
  line=
  IFS= read -r -n 128 line < "$path" || true
  if is_shell_shebang "$line"; then
    printf '%s\n' "$path"
  fi
done < <(git ls-files)
