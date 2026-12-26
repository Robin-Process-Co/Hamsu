#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SECRETS="$ROOT/secrets"
mkdir -p "$SECRETS"
write_if_missing() {
  local f="$1" v="$2"
  if [[ ! -f "$SECRETS/$f" ]]; then
    printf '%s' "$v" > "$SECRETS/$f"
    chmod 600 "$SECRETS/$f"
    echo "created $f"
  else
    echo "keep existing $f"
  fi
}
# Placeholders only; never commit. On a new host runtime-secrets.py --new-host replaces those of the
# databases before they start. An existing file is never changed here.
write_if_missing postgres_password 'dev-postgres-change-me'
write_if_missing postgres_admin_password 'dev-admin-postgres-change-me'
write_if_missing redis_password 'dev-redis-change-me'
write_if_missing rabbitmq_password 'dev-rabbit-change-me'
write_if_missing minio_root_password 'dev-minio-change-me'
write_if_missing keycloak_admin_password 'dev-keycloak-change-me'
write_if_missing smtp_password 'dev-smtp-change-me'
echo "Dev secrets ready under $SECRETS"
