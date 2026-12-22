#!/usr/bin/env bash
# Keeps a running shared PostgreSQL server on the image it already runs unless the owner authorized
# a database upgrade for this deployment (deploy-vps input postgres_upgrade_authorized).
#
#   postgres-upgrade-gate.sh <hold-file> <authorized:true|false> <compose command...>
#
# For every Compose PostgreSQL service with a running container whose image differs from the
# configured one: without authorization, write a Compose override pinning that service to the
# image it runs now (so `up`, including dependency recreation, leaves it untouched); with
# authorization, write nothing and let the configured digest take effect. A service with no
# container yet (new host) is created from the configured digest: there is no data to upgrade.
# Prints which services are held. Never prints configuration values other than image refs.
set -euo pipefail
HOLD="${1:?hold file}"; AUTHORIZED="${2:?true|false}"; shift 2
SERVICES="postgres postgres-admin"
: > "$HOLD.tmp"
held=0
for svc in $SERVICES; do
  configured="$("$@" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"][sys.argv[1]]["image"])' "$svc")"
  cid="$("$@" ps -a -q "$svc" 2>/dev/null | head -1)"
  if [[ -z "$cid" ]]; then
    echo "postgres_gate service=$svc container=none action=create image=$configured"
    continue
  fi
  running="$(docker inspect -f '{{.Config.Image}}' "$cid")"
  if [[ "$running" == "$configured" ]]; then
    echo "postgres_gate service=$svc action=unchanged image=$running"
  elif [[ "$AUTHORIZED" == "true" ]]; then
    echo "postgres_gate service=$svc action=upgrade_authorized from=$running to=$configured"
  else
    [[ $held == 0 ]] && printf 'services:\n' >> "$HOLD.tmp"
    printf '  %s:\n    image: %s\n    pull_policy: never\n' "$svc" "$running" >> "$HOLD.tmp"
    held=$((held + 1))
    echo "postgres_gate service=$svc action=held image=$running configured=$configured"
  fi
done
if [[ $held -gt 0 ]]; then mv "$HOLD.tmp" "$HOLD"; else rm -f "$HOLD.tmp" "$HOLD"; fi
