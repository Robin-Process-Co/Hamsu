#!/usr/bin/env bash
# Every public file that the source of the two applications names is in Git. Reads only.
set -euo pipefail
cd "$(dirname "$0")/../.."
FAIL=0
for app in frontend admin; do
  # /run/ is a path inside the container, not an address.
  named=$(git grep -hoE "[\"'\` ]/[A-Za-z0-9_./-]+\.(jpe?g|png|webp|avif|svg|ico|gif|css|js|json|webmanifest|pdf|txt|xml|woff2?|mp4|webm)\b" -- "$app/src" ':!*.test.*' \
    | sed 's/^.//' | grep -v '^/run/' | sort -u)
  [[ -n "$named" ]] || { echo "FAIL $app: no file address found"; FAIL=1; }
  for file in $named; do
    git ls-files --error-unmatch "$app/public$file" >/dev/null 2>&1 || { echo "FAIL $app names $file, which is not in Git"; FAIL=1; }
  done
  echo "$app: $(wc -w <<<"$named") file addresses checked"
done
exit "$FAIL"
