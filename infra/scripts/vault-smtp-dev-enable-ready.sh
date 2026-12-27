#!/usr/bin/env bash
# Enable Admin SMTP credential entry for development AFTER verification evidence exists.
# Updates /opt/hamsu/.env securely (no password values). Does not print secrets.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
ENV_FILE="$ROOT/.env"
READINESS_DIR="$ROOT/var/smtp-readiness"
EVIDENCE_DEFAULT="$READINESS_DIR/dev-host-verify.md"
EVIDENCE="${SMTP_SECURE_STORAGE_EVIDENCE:-$EVIDENCE_DEFAULT}"
DEPLOYED_REV="${HAMSU_DEPLOYED_REVISION:-$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || true)}"

[[ -n "$DEPLOYED_REV" ]] || { echo "FAIL: deployed revision unknown"; exit 1; }
[[ -f "$EVIDENCE" ]] || { echo "FAIL: evidence file missing: $EVIDENCE"; exit 1; }
[[ "$EVIDENCE" == /opt/hamsu/var/smtp-readiness/* ]] || {
  echo "FAIL: evidence path must be under /opt/hamsu/var/smtp-readiness/"; exit 1;
}
grep -q "$DEPLOYED_REV" "$EVIDENCE" || {
  echo "FAIL: evidence does not reference deployed revision $DEPLOYED_REV"; exit 1;
}

touch "$ENV_FILE"
chmod 600 "$ENV_FILE"

upsert() {
  local key="$1" val="$2"
  if grep -q "^${key}=" "$ENV_FILE"; then
    # portable-ish in-place replace without echoing secrets beyond non-secret keys
    python3 - "$ENV_FILE" "$key" "$val" <<'PY'
import os
import sys
path, key, val = sys.argv[1], sys.argv[2], sys.argv[3]
lines = open(path, encoding="utf-8").read().splitlines()
out = []
found = False
for line in lines:
    if line.startswith(key + "="):
        out.append(f"{key}={val}")
        found = True
    else:
        out.append(line)
if not found:
    out.append(f"{key}={val}")
# In one step, with owner and mode kept: a cut run leaves the file whole.
new, old = path + ".next", os.stat(path)
with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
    f.write("\n".join(out) + "\n")
os.chown(new, old.st_uid, old.st_gid)
os.chmod(new, old.st_mode & 0o777)
os.replace(new, path)
PY
  else
    printf '%s=%s\n' "$key" "$val" >> "$ENV_FILE"
  fi
}

upsert SMTP_SECRET_BACKEND vault
upsert VAULT_ADDR http://vault:8200
upsert SMTP_SECURE_STORAGE_READY 1
upsert SMTP_SECURE_STORAGE_EVIDENCE "$EVIDENCE"
upsert SMTP_SECURE_STORAGE_REVISION "$DEPLOYED_REV"
upsert HAMSU_DEPLOYED_REVISION "$DEPLOYED_REV"
# Fail closed: clear legacy env password if present (empty assignment).
upsert SMTP_PASSWORD ""

echo "enable_ready: PASS — non-secret gate env written for revision $DEPLOYED_REV"
echo "enable_ready: recreate admin-panel + identity-service to pick up env"
echo "COMPOSE_HINT=$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh") up -d --force-recreate --no-deps admin-panel identity-service vault-agent-identity"
