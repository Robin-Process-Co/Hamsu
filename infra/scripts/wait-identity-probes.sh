#!/usr/bin/env bash
# Wait for identity-service liveness (/health) then readiness (/ready).
# architecture.md §9.3 / operations-runbooks.md §1.3 — fail closed; no masked probes.
# Prefer the published host port when it still exists. After host-port closure,
# probe inside the identity container on the Docker network.
set -euo pipefail

HOST="${IDENTITY_PROBE_HOST:-127.0.0.1}"
PORT="${IDENTITY_PROBE_PORT:-3001}"
MAX_ATTEMPTS="${IDENTITY_PROBE_ATTEMPTS:-60}"
SLEEP_SECONDS="${IDENTITY_PROBE_SLEEP:-2}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.dev.yml}"
COMPOSE_VAULT_FILE="${COMPOSE_VAULT_FILE:-docker-compose.vault.yml}"

compose() {
  if [[ -f "${COMPOSE_VAULT_FILE}" ]]; then
    docker compose -f "${COMPOSE_FILE}" -f "${COMPOSE_VAULT_FILE}" "$@"
  else
    docker compose -f "${COMPOSE_FILE}" "$@"
  fi
}

probe_once() {
  local path="$1"
  if curl -fsS --max-time 5 "http://${HOST}:${PORT}${path}" >/dev/null 2>&1; then
    return 0
  fi
  compose exec -T identity-service node -e \
    "fetch('http://127.0.0.1:3001${path}').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
}

wait_for() {
  local path="$1"
  local label="$2"
  local attempt=1
  echo "Waiting for identity-service ${label} (max ${MAX_ATTEMPTS} attempts)..."
  while (( attempt <= MAX_ATTEMPTS )); do
    if probe_once "${path}"; then
      echo "identity-service ${label}: OK (attempt ${attempt})"
      return 0
    fi
    echo "identity-service ${label}: not ready (attempt ${attempt}/${MAX_ATTEMPTS})"
    sleep "${SLEEP_SECONDS}"
    attempt=$((attempt + 1))
  done
  echo "identity-service ${label}: FAILED after ${MAX_ATTEMPTS} attempts"
  echo "--- identity-service recent logs (tail) ---"
  compose logs --no-color --tail 100 identity-service || true
  return 1
}

wait_for "/health" "liveness(/health)"
wait_for "/ready" "readiness(/ready)"
