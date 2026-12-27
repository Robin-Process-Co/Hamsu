#!/bin/sh
# Server-operated Super Admin recovery (D-131). POSIX /bin/sh.
# Resets access for the EXISTING singleton account. Does not create/promote/delete-recreate.
set -eu

ENV_NAME=""
CONFIRM=""
OUT_DIR="${ADMIN_RECOVERY_OUT_DIR:-/opt/hamsu/var/admin-recovery}"
ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"

while [ $# -gt 0 ]; do
  case "$1" in
    --env)
      ENV_NAME="${2:-}"
      shift 2
      ;;
    --confirm)
      CONFIRM="${2:-}"
      shift 2
      ;;
    --out-dir)
      OUT_DIR="${2:-}"
      shift 2
      ;;
    *)
      echo "Unknown arg: $1" >&2
      exit 64
      ;;
  esac
done

if [ -z "${ENV_NAME}" ] || [ "${CONFIRM}" != "RESET_EXISTING_SUPER_ADMIN" ]; then
  echo "Usage: $0 --env <development|stage|production> --confirm RESET_EXISTING_SUPER_ADMIN" >&2
  exit 64
fi

if [ "${ENV_NAME}" = "production" ]; then
  echo "Refusing automated production recovery in this task path without explicit host operator review." >&2
  echo "Re-run only on an isolated host with operator supervision." >&2
fi

export HAMSU_APP_ENV="${ENV_NAME}"
export ADMIN_IDP_URL="${ADMIN_IDP_URL:-http://127.0.0.1:8081}"
export ADMIN_DB_URL="${ADMIN_DB_URL:-}"
export KEYCLOAK_ADMIN_ADMIN_USER="${KEYCLOAK_ADMIN_ADMIN_USER:-admin}"
export KEYCLOAK_ADMIN_ADMIN_PASSWORD="${KEYCLOAK_ADMIN_ADMIN_PASSWORD:-${KEYCLOAK_ADMIN_PASSWORD:-}}"
export ADMIN_SESSION_SECRET="${ADMIN_SESSION_SECRET:-dev-admin-session-secret-change-me}"
export ADMIN_RECOVERY_OUT_DIR="${OUT_DIR}"
export ADMIN_RECOVERY_OPERATOR="${USER:-operator}"

mkdir -p "${OUT_DIR}"
chmod 700 "${OUT_DIR}"

# Both files: the panel's database login is delivered by the Vault overlay.
compose() { docker compose -f "${ROOT}/docker-compose.dev.yml" -f "${ROOT}/docker-compose.vault.yml" "$@"; }

# Prefer executing via admin-panel container Node if Compose is available.
if command -v docker >/dev/null 2>&1 \
  && compose ps admin-panel >/dev/null 2>&1; then
  # ADMIN_DB_URL is not passed: the container has its own login of the Admin database.
  # Copy the host recovery worker into the running container so edits apply before rebuild.
  CID="$(compose ps -q admin-panel)"
  if [ -n "${CID}" ]; then
    docker cp "${ROOT}/scripts/admin-recover.mjs" "${CID}:/app/scripts/admin-recover.mjs"
  fi
  compose exec -T \
    -e HAMSU_APP_ENV \
    -e ADMIN_IDP_URL=http://keycloak-admin:8080 \
    -e KEYCLOAK_ADMIN_ADMIN_USER \
    -e KEYCLOAK_ADMIN_ADMIN_PASSWORD \
    -e ADMIN_SESSION_SECRET \
    -e ADMIN_RECOVERY_OUT_DIR=/tmp/admin-recovery \
    -e ADMIN_RECOVERY_OPERATOR \
    admin-panel sh -c 'mkdir -p /tmp/admin-recovery && node /app/scripts/admin-recover.mjs' \
    || compose run --rm --no-deps \
      -v "${ROOT}/scripts/admin-recover.mjs:/recover.mjs:ro" \
      -v "${OUT_DIR}:/recovery-out" \
      -e HAMSU_APP_ENV \
      -e ADMIN_IDP_URL=http://keycloak-admin:8080 \
      -e KEYCLOAK_ADMIN_ADMIN_USER \
      -e KEYCLOAK_ADMIN_ADMIN_PASSWORD \
      -e ADMIN_SESSION_SECRET \
      -e ADMIN_RECOVERY_OUT_DIR=/recovery-out \
      -e ADMIN_RECOVERY_OPERATOR \
      --entrypoint node admin-panel /recover.mjs
else
  node "${ROOT}/scripts/admin-recover.mjs"
fi

echo "Recovery finished. Read the temporary credential only from the operator file under ${OUT_DIR}."
echo "Delete that file after secure handoff. Do not paste credentials into chat, tickets, or CI logs."
echo "After recovery, sign in and complete password change + new TOTP enrollment (setup), not a step-up TOTP challenge."
