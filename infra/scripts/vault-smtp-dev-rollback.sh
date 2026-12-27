#!/usr/bin/env bash
# Rollback Vault SMTP overlay on development host without deleting recovery keys by default.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
compose_files="$(HAMSU_ROOT="$ROOT" bash "$ROOT/infra/scripts/compose-files.sh")"
read -ra COMPOSE <<<"$compose_files"
ENV_FILE="$ROOT/.env"

echo "rollback: disabling credential gate env (non-secret)"
if [[ -f "$ENV_FILE" ]]; then
  python3 - "$ENV_FILE" <<'PY'
import sys
path = sys.argv[1]
keys = {
  "SMTP_SECURE_STORAGE_READY": "0",
  "SMTP_SECURE_STORAGE_EVIDENCE": "",
  "SMTP_SECURE_STORAGE_REVISION": "",
  "SMTP_SECRET_BACKEND": "file",
}
lines = open(path, encoding="utf-8").read().splitlines()
out = []
seen = set()
for line in lines:
    if "=" not in line:
        out.append(line); continue
    k, _, _ = line.partition("=")
    if k in keys:
        out.append(f"{k}={keys[k]}")
        seen.add(k)
    else:
        out.append(line)
for k, v in keys.items():
    if k not in seen:
        out.append(f"{k}={v}")
open(path, "w", encoding="utf-8").write("\n".join(out) + "\n")
PY
fi

"${COMPOSE[@]}" stop vault-agent-identity vault || true
echo "rollback: vault services stopped; volume vault-data retained (keys remain under var/vault/keys)"
echo "rollback: recreate identity-service without vault overlay when ready; leave admin-panel, it cannot work without its delivered files"
echo "COMPOSE_HINT=docker compose -f docker-compose.dev.yml up -d --force-recreate --no-deps identity-service"
