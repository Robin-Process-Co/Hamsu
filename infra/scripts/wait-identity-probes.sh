#!/usr/bin/env bash
# Wait for identity-service liveness (/health) then readiness (/ready).
# architecture.md §9.3 / operations-runbooks.md §1.3 — fail closed; no masked probes.
set -euo pipefail

HOST="${IDENTITY_PROBE_HOST:-127.0.0.1}"
PORT="${IDENTITY_PROBE_PORT:-3001}"
MAX_ATTEMPTS="${IDENTITY_PROBE_ATTEMPTS:-60}"
SLEEP_SECONDS="${IDENTITY_PROBE_SLEEP:-2}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.dev.yml}"

health_url="http://${HOST}:${PORT}/health"
ready_url="http://${HOST}:${PORT}/ready"

wait_for() {
  local url="$1"
  local label="$2"
  local attempt=1
  echo "Waiting for identity-service ${label} at ${url} (max ${MAX_ATTEMPTS} attempts)..."
  while (( attempt <= MAX_ATTEMPTS )); do
    if curl -fsS --max-time 5 "${url}" >/dev/null; then
      echo "identity-service ${label}: OK (attempt ${attempt})"
      return 0
    fi
    echo "identity-service ${label}: not ready (attempt ${attempt}/${MAX_ATTEMPTS})"
    sleep "${SLEEP_SECONDS}"
    attempt=$((attempt + 1))
  done
  echo "identity-service ${label}: FAILED after ${MAX_ATTEMPTS} attempts"
  echo "--- identity-service recent logs (tail) ---"
  docker compose -f "${COMPOSE_FILE}" logs --no-color --tail 100 identity-service || true
  return 1
}

wait_for "${health_url}" "liveness(/health)"
wait_for "${ready_url}" "readiness(/ready)"
