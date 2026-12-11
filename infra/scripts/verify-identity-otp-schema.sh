#!/usr/bin/env bash
# Read-only verification that V3 OTP lifecycle schema is present.
# Does not dump challenge rows, hashes, destinations, or user data.
set -euo pipefail

COMPOSE="${COMPOSE:-docker compose -f docker-compose.dev.yml}"
PSQL=("$COMPOSE" exec -T postgres psql -U hamsu -d identity -v ON_ERROR_STOP=1 -At)

echo "=== schema_bootstrap (V3 ledger) ==="
"${PSQL[@]}" -c "SELECT filename, applied_at IS NOT NULL AS applied
  FROM schema_bootstrap
  WHERE filename = 'V3__auth_challenge_otp_lifecycle.sql';"

echo "=== auth_challenge columns (names only) ==="
"${PSQL[@]}" -c "SELECT column_name
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'auth_challenge'
    AND column_name IN ('status', 'send_count', 'restricted_until', 'attempt_count', 'destination_hint')
  ORDER BY column_name;"

echo "=== auth_challenge indexes (names only) ==="
"${PSQL[@]}" -c "SELECT indexname
  FROM pg_indexes
  WHERE schemaname = 'public' AND tablename = 'auth_challenge'
    AND indexname IN (
      'auth_challenge_user_purpose_status_idx',
      'auth_challenge_reg_purpose_idx'
    )
  ORDER BY indexname;"

echo "=== auth_challenge status check constraint ==="
"${PSQL[@]}" -c "SELECT conname
  FROM pg_constraint
  WHERE conrelid = 'public.auth_challenge'::regclass
    AND conname = 'auth_challenge_status_check';"

echo "verify-identity-otp-schema: metadata probe complete"
