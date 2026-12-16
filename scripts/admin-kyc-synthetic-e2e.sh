#!/usr/bin/env bash
# Synthetic Admin KYC decide + eligibility recalculation (isolated env).
# Run on the authorized VPS from the repo root. Does not deploy to production.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== unit: identity support KYC ops =="
(cd services/identity-service && npm test --silent 2>&1 | tail -n 30)

echo "== unit: admin KYC policy + nav =="
(cd admin && npm test --silent 2>&1 | tail -n 40)

echo "== synthetic DB case + decide via identity container (if up) =="
if docker compose -f docker-compose.dev.yml ps identity-service 2>/dev/null | grep -q Up; then
  CASE_ID="$(docker compose -f docker-compose.dev.yml exec -T postgres \
    psql -U hamsu -d identity -tAc "SELECT gen_random_uuid()" | tr -d '[:space:]')"
  USER_ID="$(docker compose -f docker-compose.dev.yml exec -T postgres \
    psql -U hamsu -d identity -tAc \
    "SELECT user_account_id FROM user_account LIMIT 1" | tr -d '[:space:]')"
  if [[ -z "$USER_ID" || "$USER_ID" == "" ]]; then
    echo "SKIP synthetic decide: no user_account row (create via main KYC registration first)"
  else
    docker compose -f docker-compose.dev.yml exec -T postgres \
      psql -U hamsu -d identity -v ON_ERROR_STOP=1 <<SQL
INSERT INTO verification_case (
  verification_case_id, party_type, party_id, user_account_id, case_kind,
  status, created_at, updated_at
) VALUES (
  '${CASE_ID}', 'natural_person', '${USER_ID}', '${USER_ID}', 'non_iranian_identity',
  'under_review', NOW(), NOW()
) ON CONFLICT DO NOTHING;
SQL
    echo "Synthetic case prepared: ${CASE_ID} for user ${USER_ID}"
    echo "Decide must go through Admin BFF with kyc:decide (browser or curl with session)."
  fi
else
  echo "SKIP: identity-service not running"
fi

echo "== Admin page presence (HTTP) =="
ADMIN_BASE="${ADMIN_PUBLIC_URL:-http://127.0.0.1:3100}"
for path in \
  /identity/kyc/queues \
  /identity/foreign/identity \
  /identity/foreign/mobile \
  /identity/representatives \
  /identity/config/documents \
  /identity/config/providers \
  /identity/sla
do
  code="$(curl -s -o /dev/null -w '%{http_code}' "${ADMIN_BASE}${path}" || true)"
  echo "  ${path} -> ${code}"
done

echo "admin-kyc-synthetic-e2e.sh: done"
