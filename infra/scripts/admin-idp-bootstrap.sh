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

# Password-only direct-grant flow + client for Admin login step 1 (D-130).
# Full panel client keeps Conditional OTP; this client must never include OTP so a
# wrong password cannot be mistaken for "OTP missing" when issuing TOTP challenges.
PASSWORD_CHECK_CLIENT_ID="${ADMIN_OIDC_PASSWORD_CHECK_CLIENT_ID:-hamsu-admin-password-check}"
PASSWORD_CHECK_CLIENT_SECRET="${ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET:-change-me-admin-password-check-client-secret}"
PASSWORD_CHECK_FLOW_ALIAS="direct-grant-password-only"

ensure_password_check_flow_and_client() {
  FLOWS_CODE=$(auth_get "${KC_URL}/admin/realms/${REALM}/authentication/flows")
  if [ "${FLOWS_CODE}" != "200" ]; then
    echo "admin-idp-bootstrap: list flows HTTP ${FLOWS_CODE}" >&2
    return 1
  fi
  if ! grep -q "\"alias\":\"${PASSWORD_CHECK_FLOW_ALIAS}\"" /tmp/admin-idp-body.json; then
    FLOW_CREATE=$(auth_post "${KC_URL}/admin/realms/${REALM}/authentication/flows" \
      -d "{\"alias\":\"${PASSWORD_CHECK_FLOW_ALIAS}\",\"description\":\"Password-only ROPC for Admin login step 1\",\"providerId\":\"basic-flow\",\"topLevel\":true,\"builtIn\":false}")
    if [ "${FLOW_CREATE}" != "201" ] && [ "${FLOW_CREATE}" != "409" ]; then
      echo "admin-idp-bootstrap: create password-check flow HTTP ${FLOW_CREATE}" >&2
      cat /tmp/admin-idp-body.json >&2 || true
      return 1
    fi
    for provider in direct-grant-validate-username direct-grant-validate-password; do
      EXEC_ADD=$(auth_post "${KC_URL}/admin/realms/${REALM}/authentication/flows/${PASSWORD_CHECK_FLOW_ALIAS}/executions/execution" \
        -d "{\"provider\":\"${provider}\"}")
      if [ "${EXEC_ADD}" != "201" ] && [ "${EXEC_ADD}" != "204" ] && [ "${EXEC_ADD}" != "200" ]; then
        echo "admin-idp-bootstrap: add ${provider} HTTP ${EXEC_ADD}" >&2
        cat /tmp/admin-idp-body.json >&2 || true
        return 1
      fi
    done
  fi

  EXEC_CODE=$(auth_get "${KC_URL}/admin/realms/${REALM}/authentication/flows/${PASSWORD_CHECK_FLOW_ALIAS}/executions")
  if [ "${EXEC_CODE}" != "200" ]; then
    echo "admin-idp-bootstrap: list password-check executions HTTP ${EXEC_CODE}" >&2
    return 1
  fi
  if command -v python3 >/dev/null 2>&1; then
    ADMIN_IDP_BOOTSTRAP_TOKEN="${TOKEN}" ADMIN_IDP_INTERNAL_URL="${KC_URL}" PASSWORD_CHECK_FLOW_ALIAS="${PASSWORD_CHECK_FLOW_ALIAS}" python3 - <<'PY'
import json, os, urllib.parse, urllib.request
execs = json.load(open("/tmp/admin-idp-body.json"))
token = os.environ["ADMIN_IDP_BOOTSTRAP_TOKEN"]
base = os.environ["ADMIN_IDP_INTERNAL_URL"].rstrip("/")
realm = "hamsu-admin"
flow = os.environ["PASSWORD_CHECK_FLOW_ALIAS"]
for e in execs:
    if e.get("requirement") == "REQUIRED" or not e.get("id"):
        continue
    body = json.dumps({"id": e["id"], "requirement": "REQUIRED"}).encode()
    req = urllib.request.Request(
        f"{base}/admin/realms/{realm}/authentication/flows/{urllib.parse.quote(flow)}/executions",
        data=body,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="PUT",
    )
    urllib.request.urlopen(req).read()
PY
  fi

  FLOWS_CODE=$(auth_get "${KC_URL}/admin/realms/${REALM}/authentication/flows")
  if [ "${FLOWS_CODE}" != "200" ]; then
    echo "admin-idp-bootstrap: re-list flows HTTP ${FLOWS_CODE}" >&2
    return 1
  fi
  FLOW_ID=""
  if command -v python3 >/dev/null 2>&1; then
    FLOW_ID=$(PASSWORD_CHECK_FLOW_ALIAS="${PASSWORD_CHECK_FLOW_ALIAS}" python3 - <<'PY'
import json, os
alias = os.environ["PASSWORD_CHECK_FLOW_ALIAS"]
for f in json.load(open("/tmp/admin-idp-body.json")):
    if f.get("alias") == alias:
        print(f.get("id") or "")
        break
PY
)
  fi
  if [ -z "${FLOW_ID}" ]; then
    echo "admin-idp-bootstrap: password-check flow id missing" >&2
    return 1
  fi

  CLIENTS_CODE=$(auth_get "${KC_URL}/admin/realms/${REALM}/clients?clientId=${PASSWORD_CHECK_CLIENT_ID}&max=1")
  if [ "${CLIENTS_CODE}" != "200" ]; then
    echo "admin-idp-bootstrap: lookup password-check client HTTP ${CLIENTS_CODE}" >&2
    return 1
  fi
  CLIENT_UUID=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' /tmp/admin-idp-body.json | head -n1)
  if [ -z "${CLIENT_UUID}" ]; then
    CREATE_CLIENT=$(auth_post "${KC_URL}/admin/realms/${REALM}/clients" \
      -d "{\"clientId\":\"${PASSWORD_CHECK_CLIENT_ID}\",\"name\":\"Admin password check\",\"enabled\":true,\"publicClient\":false,\"secret\":\"${PASSWORD_CHECK_CLIENT_SECRET}\",\"directAccessGrantsEnabled\":true,\"standardFlowEnabled\":false,\"serviceAccountsEnabled\":false,\"fullScopeAllowed\":false,\"authenticationFlowBindingOverrides\":{\"direct_grant\":\"${FLOW_ID}\"},\"attributes\":{\"access.token.lifespan\":\"60\"}}")
    if [ "${CREATE_CLIENT}" != "201" ]; then
      echo "admin-idp-bootstrap: create password-check client HTTP ${CREATE_CLIENT}" >&2
      cat /tmp/admin-idp-body.json >&2 || true
      return 1
    fi
    CLIENTS_CODE=$(auth_get "${KC_URL}/admin/realms/${REALM}/clients?clientId=${PASSWORD_CHECK_CLIENT_ID}&max=1")
    CLIENT_UUID=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' /tmp/admin-idp-body.json | head -n1)
  fi
  if [ -n "${CLIENT_UUID}" ]; then
    # Keep secret + flow binding aligned on redeploy (idempotent).
    auth_put "${KC_URL}/admin/realms/${REALM}/clients/${CLIENT_UUID}" \
      -d "{\"id\":\"${CLIENT_UUID}\",\"clientId\":\"${PASSWORD_CHECK_CLIENT_ID}\",\"name\":\"Admin password check\",\"enabled\":true,\"publicClient\":false,\"secret\":\"${PASSWORD_CHECK_CLIENT_SECRET}\",\"directAccessGrantsEnabled\":true,\"standardFlowEnabled\":false,\"serviceAccountsEnabled\":false,\"fullScopeAllowed\":false,\"authenticationFlowBindingOverrides\":{\"direct_grant\":\"${FLOW_ID}\"},\"attributes\":{\"access.token.lifespan\":\"60\"}}" >/dev/null || true
  fi
  echo "admin-idp-bootstrap: password-check client=${PASSWORD_CHECK_CLIENT_ID} flow=${PASSWORD_CHECK_FLOW_ALIAS}"
}

export ADMIN_IDP_BOOTSTRAP_TOKEN="${TOKEN}"
export ADMIN_IDP_INTERNAL_URL="${KC_URL}"
ensure_password_check_flow_and_client || {
  echo "admin-idp-bootstrap: password-check flow/client ensure failed" >&2
  exit 1
}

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
  if [ "${HAMSU_PROVISION_KYC_COMMAND_CLIENT:-}" = "1" ]; then
    export ADMIN_IDP_BOOTSTRAP_TOKEN="${TOKEN}"
    export ADMIN_IDP_INTERNAL_URL="${KC_URL}"
    python3 /opt/hamsu/provision-kyc-command-client.py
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

if [ "${HAMSU_PROVISION_KYC_COMMAND_CLIENT:-}" = "1" ]; then
  export ADMIN_IDP_BOOTSTRAP_TOKEN="${TOKEN}"
  export ADMIN_IDP_INTERNAL_URL="${KC_URL}"
  python3 /opt/hamsu/provision-kyc-command-client.py
fi
