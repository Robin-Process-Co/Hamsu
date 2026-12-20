#!/usr/bin/env bash
# Safe SMTP test diagnostics (no secrets/password values).
set -euo pipefail
cd /opt/hamsu
COMPOSE="docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml"

echo "=== audit (smtp actions) ==="
$COMPOSE exec -T postgres-admin psql -U hamsu_admin -d admin -v ON_ERROR_STOP=1 <<'SQL'
SELECT action, status,
       COALESCE(detail->>'reason', detail->>'code', '') AS reason,
       COALESCE(detail->>'host', '') AS host,
       timestamp
FROM admin_panel_audit
WHERE action LIKE '%smtp%'
ORDER BY timestamp DESC
LIMIT 20;
SQL

echo "=== settings overlay (non-secret) ==="
if [[ -f infra/runtime/smtp/settings.json ]]; then
  python3 - <<'PY'
import json
d=json.load(open("infra/runtime/smtp/settings.json"))
print({k:d.get(k) for k in ("host","port","user","from")})
PY
else
  echo "missing_settings_json"
fi

echo "=== secret file metadata ==="
if [[ -f infra/secrets/smtp_password ]]; then
  stat -c 'mode=%a size=%s' infra/secrets/smtp_password
else
  echo "missing_secret_file"
fi

echo "=== admin-panel env (names only) ==="
$COMPOSE exec -T admin-panel sh -c 'for k in SMTP_PASSWORD_FILE SMTP_PASSWORD_SECRET_PATH SMTP_SETTINGS_PATH SMTP_SECURE_STORAGE_READY SMTP_SECRET_BACKEND SMTP_SECURE_STORAGE_REVISION HAMSU_DEPLOYED_REVISION; do eval "v=\$$k"; if [ -n "$v" ]; then echo "$k=present"; else echo "$k=absent"; fi; done'

echo "=== vault agent / password mount in container ==="
$COMPOSE exec -T admin-panel sh -c 'ls -la /var/run/hamsu-secrets/smtp_password 2>/dev/null | awk "{print \$1,\$5}" || echo mount_missing; wc -c /var/run/hamsu-secrets/smtp_password 2>/dev/null || true'

echo "=== sink containers ==="
docker ps -a --format '{{.Names}} {{.Status}}' | grep -Ei 'mailpit|smtp-sink' || echo 'no_sink'

echo "=== readiness ==="
ls -la var/smtp-readiness 2>/dev/null || echo 'no_readiness_dir'
grep -E 'SMTP_SECURE_STORAGE' .env 2>/dev/null | sed -E 's/(EVIDENCE|REVISION)=.*/\1=redacted/' || true
