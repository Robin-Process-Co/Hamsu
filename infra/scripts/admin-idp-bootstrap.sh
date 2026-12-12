#!/usr/bin/env bash
# Idempotent Admin IdP singleton Super Admin bootstrap (D-130).
# Development-only initial credentials. Never enable defaults in production.
set -euo pipefail

APP_ENV="${HAMSU_APP_ENV:-development}"
KC_URL="${ADMIN_IDP_INTERNAL_URL:-http://keycloak-admin:8080}"
KC_ADMIN_USER="${KEYCLOAK_ADMIN_ADMIN_USER:-admin}"
KC_ADMIN_PASS="${KEYCLOAK_ADMIN_ADMIN_PASSWORD:-${KEYCLOAK_ADMIN_PASSWORD:-dev-keycloak-change-me}}"
REALM="hamsu-admin"
BOOTSTRAP_USER="${ADMIN_BOOTSTRAP_USERNAME:-hamsuadmin}"
BOOTSTRAP_PASS="${ADMIN_BOOTSTRAP_PASSWORD:-hamsuadmin}"
ALLOW_DEV_BOOTSTRAP="${ADMIN_BOOTSTRAP_DEV_CREDENTIALS:-}"

echo "admin-idp-bootstrap: env=${APP_ENV} realm=${REALM}"

wait_ready() {
  local i
  for i in $(seq 1 90); do
    if curl -fsS "${KC_URL}/realms/master" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  echo "admin-idp-bootstrap: Keycloak Admin IdP not ready" >&2
  return 1
}

wait_ready

TOKEN=$(curl -fsS -X POST "${KC_URL}/realms/master/protocol/openid-connect/token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -d "username=${KC_ADMIN_USER}" \
  -d "password=${KC_ADMIN_PASS}" \
  -d 'grant_type=password' \
  -d 'client_id=admin-cli' | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')

if [[ -z "${TOKEN}" ]]; then
  echo "admin-idp-bootstrap: failed to obtain master token" >&2
  exit 1
fi

AUTH=( -H "Authorization: Bearer ${TOKEN}" -H 'Content-Type: application/json' )

# Ensure realm role exists (realm import may already have created it).
curl -fsS -o /dev/null -w '' -X POST "${KC_URL}/admin/realms/${REALM}/roles" \
  "${AUTH[@]}" \
  -d '{"name":"super_admin","description":"Singleton Super Admin"}' \
  || true

USERS_JSON=$(curl -fsS "${KC_URL}/admin/realms/${REALM}/users?max=200" "${AUTH[@]}")
COUNT=$(printf '%s' "${USERS_JSON}" | grep -o '"username"' | wc -l | tr -d ' ')

ROLE_USERS=$(curl -fsS "${KC_URL}/admin/realms/${REALM}/roles/super_admin/users" "${AUTH[@]}" || echo '[]')
ROLE_COUNT=$(printf '%s' "${ROLE_USERS}" | grep -o '"id"' | wc -l | tr -d ' ' || echo 0)

if [[ "${ROLE_COUNT}" -gt 1 ]]; then
  echo "admin-idp-bootstrap: REFUSING — singleton violated (${ROLE_COUNT} super_admin users)" >&2
  exit 2
fi

if [[ "${ROLE_COUNT}" -eq 1 ]]; then
  echo "admin-idp-bootstrap: singleton Super Admin already present; leave credentials untouched"
  exit 0
fi

if [[ "${APP_ENV}" != "development" && "${ALLOW_DEV_BOOTSTRAP}" != "true" ]]; then
  echo "admin-idp-bootstrap: no Super Admin and non-development env — not creating defaults" >&2
  exit 3
fi

if [[ "${ALLOW_DEV_BOOTSTRAP}" != "true" && "${APP_ENV}" == "development" ]]; then
  # Development may create defaults unless explicitly disabled.
  :
fi

if [[ "${APP_ENV}" == "production" ]]; then
  echo "admin-idp-bootstrap: REFUSING production bootstrap defaults" >&2
  exit 4
fi

CREATE=$(curl -sS -o /tmp/admin-create-user.json -w '%{http_code}' -X POST \
  "${KC_URL}/admin/realms/${REALM}/users" \
  "${AUTH[@]}" \
  -d "{\"username\":\"${BOOTSTRAP_USER}\",\"enabled\":true,\"emailVerified\":true}")

if [[ "${CREATE}" != "201" && "${CREATE}" != "409" ]]; then
  echo "admin-idp-bootstrap: user create failed HTTP ${CREATE}" >&2
  cat /tmp/admin-create-user.json >&2 || true
  exit 5
fi

USER_ID=$(curl -fsS "${KC_URL}/admin/realms/${REALM}/users?username=${BOOTSTRAP_USER}&exact=true" \
  "${AUTH[@]}" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p' | head -n1)

if [[ -z "${USER_ID}" ]]; then
  echo "admin-idp-bootstrap: could not resolve user id" >&2
  exit 6
fi

curl -fsS -X PUT "${KC_URL}/admin/realms/${REALM}/users/${USER_ID}/reset-password" \
  "${AUTH[@]}" \
  -d "{\"type\":\"password\",\"value\":\"${BOOTSTRAP_PASS}\",\"temporary\":false}" >/dev/null

ROLE_REP=$(curl -fsS "${KC_URL}/admin/realms/${REALM}/roles/super_admin" "${AUTH[@]}")
curl -fsS -X POST "${KC_URL}/admin/realms/${REALM}/users/${USER_ID}/role-mappings/realm" \
  "${AUTH[@]}" \
  -d "[${ROLE_REP}]" >/dev/null

echo "admin-idp-bootstrap: created development singleton ${BOOTSTRAP_USER} id=${USER_ID}"
