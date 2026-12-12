#!/bin/sh
# Idempotent Admin IdP singleton Super Admin bootstrap (D-130).
# POSIX sh — entrypoint is /bin/sh on curlimages/curl (no bash arrays).
# Development-only initial credentials. Never enable defaults in production.
set -eu

APP_ENV="${HAMSU_APP_ENV:-development}"
KC_URL="${ADMIN_IDP_INTERNAL_URL:-http://keycloak-admin:8080}"
KC_ADMIN_USER="${KEYCLOAK_ADMIN_ADMIN_USER:-admin}"
KC_ADMIN_PASS="${KEYCLOAK_ADMIN_ADMIN_PASSWORD:-${KEYCLOAK_ADMIN_PASSWORD:-dev-keycloak-change-me}}"
REALM="hamsu-admin"
BOOTSTRAP_USER="${ADMIN_BOOTSTRAP_USERNAME:-hamsuadmin}"
BOOTSTRAP_PASS="${ADMIN_BOOTSTRAP_PASSWORD:-hamsuadmin}"

echo "admin-idp-bootstrap: env=${APP_ENV} realm=${REALM}"

wait_ready() {
  i=1
  while [ "${i}" -le 90 ]; do
    if curl -sS "${KC_URL}/realms/master" >/dev/null 2>&1; then
      return 0
    fi
    i=$((i + 1))
    sleep 2
  done
  echo "admin-idp-bootstrap: Keycloak Admin IdP not ready" >&2
  return 1
}

# usage: http_code METHOD URL [curl args...]
http_code() {
  method="$1"
  shift
  url="$1"
  shift
  curl -sS -o /tmp/admin-idp-body.json -w '%{http_code}' -X "${method}" "${url}" "$@"
}

auth_get() {
  url="$1"
  http_code GET "${url}" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H 'Content-Type: application/json'
}

auth_post() {
  url="$1"
  shift
  http_code POST "${url}" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H 'Content-Type: application/json' \
    "$@"
}

auth_put() {
  url="$1"
  shift
  http_code PUT "${url}" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H 'Content-Type: application/json' \
    "$@"
}

wait_ready

# Wait for realm import
i=1
while [ "${i}" -le 60 ]; do
  code=$(curl -sS -o /dev/null -w '%{http_code}' "${KC_URL}/realms/${REALM}" || echo 000)
  if [ "${code}" = "200" ]; then
    break
  fi
  i=$((i + 1))
  sleep 2
done

TOKEN_CODE=$(http_code POST "${KC_URL}/realms/master/protocol/openid-connect/token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "username=${KC_ADMIN_USER}" \
  --data-urlencode "password=${KC_ADMIN_PASS}" \
  --data-urlencode 'grant_type=password' \
  --data-urlencode 'client_id=admin-cli')
if [ "${TOKEN_CODE}" != "200" ]; then
  echo "admin-idp-bootstrap: failed to obtain master token HTTP ${TOKEN_CODE}" >&2
  cat /tmp/admin-idp-body.json >&2 || true
  exit 1
fi
TOKEN=$(sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p' /tmp/admin-idp-body.json)
if [ -z "${TOKEN}" ]; then
  echo "admin-idp-bootstrap: master token missing" >&2
  exit 1
fi

# Ensure realm role exists (ignore conflict).
ROLE_CODE=$(auth_post "${KC_URL}/admin/realms/${REALM}/roles" \
  -d '{"name":"super_admin","description":"Singleton Super Admin"}')
if [ "${ROLE_CODE}" != "201" ] && [ "${ROLE_CODE}" != "409" ]; then
  echo "admin-idp-bootstrap: role ensure HTTP ${ROLE_CODE}" >&2
  cat /tmp/admin-idp-body.json >&2 || true
  exit 1
fi

ROLE_USERS_CODE=$(auth_get "${KC_URL}/admin/realms/${REALM}/roles/super_admin/users")
if [ "${ROLE_USERS_CODE}" != "200" ]; then
  echo "admin-idp-bootstrap: list role users HTTP ${ROLE_USERS_CODE}" >&2
  cat /tmp/admin-idp-body.json >&2 || true
  exit 1
fi
ROLE_COUNT=$(grep -o '"id"' /tmp/admin-idp-body.json | wc -l | tr -d ' ' || true)
ROLE_COUNT="${ROLE_COUNT:-0}"

if [ "${ROLE_COUNT}" -gt 1 ]; then
  echo "admin-idp-bootstrap: REFUSING — singleton violated (${ROLE_COUNT} super_admin users)" >&2
  exit 2
fi

if [ "${ROLE_COUNT}" -eq 1 ]; then
  EXISTING_ID=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' /tmp/admin-idp-body.json | head -n1)
  # Clear IdP required-actions that block password grant; do not touch credentials (D-130 idempotent redeploy).
  if [ -n "${EXISTING_ID}" ]; then
    USER_GET_CODE=$(auth_get "${KC_URL}/admin/realms/${REALM}/users/${EXISTING_ID}")
    if [ "${USER_GET_CODE}" = "200" ]; then
      # Strip requiredActions via python when available (curl image has none — leave credentials untouched).
      if command -v python3 >/dev/null 2>&1; then
        python3 - <<'PY'
import json
u = json.load(open("/tmp/admin-idp-body.json"))
u["requiredActions"] = []
u["emailVerified"] = True
username = u.get("username") or "hamsuadmin"
if not u.get("email"):
    u["email"] = f"{username}@admin.local"
if not u.get("firstName"):
    u["firstName"] = "Super"
if not u.get("lastName"):
    u["lastName"] = "Admin"
json.dump(u, open("/tmp/admin-idp-user-put.json", "w"))
PY
        CLEAR_CODE=$(auth_put "${KC_URL}/admin/realms/${REALM}/users/${EXISTING_ID}" \
          -d @/tmp/admin-idp-user-put.json)
        # Disable VERIFY_PROFILE so Keycloak does not re-block ROPC on incomplete profile.
        auth_put "${KC_URL}/admin/realms/${REALM}/authentication/required-actions/VERIFY_PROFILE" \
          -d '{"alias":"VERIFY_PROFILE","name":"Verify Profile","providerId":"VERIFY_PROFILE","enabled":false,"defaultAction":false,"priority":90,"config":{}}' >/dev/null || true
        echo "admin-idp-bootstrap: singleton present id=${EXISTING_ID}; requiredActions hygiene HTTP ${CLEAR_CODE}; credentials untouched"
      else
        echo "admin-idp-bootstrap: singleton Super Admin already present id=${EXISTING_ID}; leave credentials untouched"
      fi
    else
      echo "admin-idp-bootstrap: singleton Super Admin already present id=${EXISTING_ID}; leave credentials untouched"
    fi
  else
    echo "admin-idp-bootstrap: singleton Super Admin already present; leave credentials untouched"
  fi
  exit 0
fi

if [ "${APP_ENV}" = "production" ]; then
  echo "admin-idp-bootstrap: REFUSING production bootstrap defaults" >&2
  exit 4
fi

if [ "${APP_ENV}" != "development" ] && [ "${ADMIN_BOOTSTRAP_DEV_CREDENTIALS:-}" != "true" ]; then
  echo "admin-idp-bootstrap: no Super Admin and non-development env — not creating defaults" >&2
  exit 3
fi

CREATE_CODE=$(auth_post "${KC_URL}/admin/realms/${REALM}/users" \
  -d "{\"username\":\"${BOOTSTRAP_USER}\",\"enabled\":true,\"emailVerified\":true,\"email\":\"${BOOTSTRAP_USER}@admin.local\",\"firstName\":\"Super\",\"lastName\":\"Admin\",\"requiredActions\":[]}")
if [ "${CREATE_CODE}" != "201" ] && [ "${CREATE_CODE}" != "409" ]; then
  echo "admin-idp-bootstrap: user create failed HTTP ${CREATE_CODE}" >&2
  cat /tmp/admin-idp-body.json >&2 || true
  exit 5
fi

USER_LOOKUP_CODE=$(auth_get \
  "${KC_URL}/admin/realms/${REALM}/users?username=${BOOTSTRAP_USER}&exact=true")
if [ "${USER_LOOKUP_CODE}" != "200" ]; then
  echo "admin-idp-bootstrap: user lookup HTTP ${USER_LOOKUP_CODE}" >&2
  exit 6
fi
USER_ID=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' /tmp/admin-idp-body.json | head -n1)
if [ -z "${USER_ID}" ]; then
  echo "admin-idp-bootstrap: could not resolve user id" >&2
  exit 6
fi

PASS_CODE=$(auth_put "${KC_URL}/admin/realms/${REALM}/users/${USER_ID}/reset-password" \
  -d "{\"type\":\"password\",\"value\":\"${BOOTSTRAP_PASS}\",\"temporary\":false}")
if [ "${PASS_CODE}" != "204" ] && [ "${PASS_CODE}" != "200" ]; then
  echo "admin-idp-bootstrap: password set HTTP ${PASS_CODE}" >&2
  cat /tmp/admin-idp-body.json >&2 || true
  exit 7
fi

ROLE_REP_CODE=$(auth_get "${KC_URL}/admin/realms/${REALM}/roles/super_admin")
if [ "${ROLE_REP_CODE}" != "200" ]; then
  echo "admin-idp-bootstrap: role representation HTTP ${ROLE_REP_CODE}" >&2
  exit 8
fi
ROLE_JSON=$(cat /tmp/admin-idp-body.json)

MAP_CODE=$(auth_post "${KC_URL}/admin/realms/${REALM}/users/${USER_ID}/role-mappings/realm" \
  -d "[${ROLE_JSON}]")
if [ "${MAP_CODE}" != "204" ] && [ "${MAP_CODE}" != "200" ] && [ "${MAP_CODE}" != "409" ]; then
  echo "admin-idp-bootstrap: role map HTTP ${MAP_CODE}" >&2
  cat /tmp/admin-idp-body.json >&2 || true
  exit 9
fi

echo "admin-idp-bootstrap: created development singleton ${BOOTSTRAP_USER} id=${USER_ID}"
