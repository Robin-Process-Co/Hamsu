#!/usr/bin/env bash
# Prints the Compose command of this host (operations-runbooks.md 1.1a). One place decides it, so that no
# script brings a stage host back to development settings. A file that cannot be understood stops the caller.
# With `main` or `admin`: the file with the approved public name of that plane in this environment.
set -euo pipefail
ROOT="${HAMSU_ROOT:-/opt/hamsu}"
MARK="$ROOT/var/deploy-target"
target=development
if [[ -e "$MARK" || -L "$MARK" ]]; then
  target="$(cat "$MARK")" || { echo "compose-files: FAIL var/deploy-target cannot be read" >&2; exit 1; }
fi
case "$target" in
  development) files="dev vault" ;;
  stage) files="dev vault stage" ;;
  production) files="dev vault stage prod" ;;
  *) echo "compose-files: FAIL var/deploy-target names no environment" >&2; exit 1 ;;
esac
case "${1:-}" in
  "") ;;
  main | admin)
    case "$target" in
      development) echo "$ROOT/infra/nginx/$1-public.env" ;;
      stage) echo "$ROOT/infra/nginx/$1-public.stage.env" ;;
      *) echo "compose-files: FAIL no public name is approved for $target" >&2; exit 1 ;;
    esac
    exit 0 ;;
  *) echo "compose-files: FAIL unknown question" >&2; exit 1 ;;
esac
command="docker compose"
for name in $files; do command+=" -f $ROOT/docker-compose.$name.yml"; done
echo "$command"
