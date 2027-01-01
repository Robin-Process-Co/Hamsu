#!/usr/bin/env bash
# Main-plane service identities against real Keycloak and Vault (D-163). CI or an isolated Linux host.
# The compiled synchronization client of each market service calls the compiled reader check of
# config-service. Everything is disposable; secrets are generated here and never printed.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
image_of() { grep -oE "$1@sha256:[0-9a-f]{64}" "$ROOT/$2" | sort -u | head -1; }
KEYCLOAK_IMAGE=$(image_of 'ghcr.io/robin-process-co/hamsu-keycloak' docker-compose.dev.yml)
VAULT_IMAGE=$(image_of 'ghcr.io/robin-process-co/hamsu-vault:[0-9.]+' docker-compose.vault.yml)
POSTGRES_IMAGE=postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae
P="hamsu-sid-$$"
WORK=$(mktemp -d)
mkdir -m 0700 "$WORK/approle"
cleanup() {
  docker rm -f "$P-keycloak" "$P-vault" "$P-agent-opportunity" "$P-agent-competition" "$P-agent-identity" "$P-agent-notification" "$P-agent-contract" "$P-postgres" >/dev/null 2>&1 || true
  docker network rm "$P" >/dev/null 2>&1 || true
  sudo -n rm -rf "$WORK" 2>/dev/null || rm -rf "$WORK" || true
}
trap cleanup EXIT
trap 'echo "setup failed at line $LINENO" >&2; docker logs --tail 15 "$P-agent-opportunity" >&2 || true' ERR
wait_for() { local what="$1"; shift; for _ in $(seq 1 180); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; echo "timeout: $what" >&2; return 1; }
random() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

SID_ADMIN_PASSWORD=$(random)
VAULT_TOKEN=$(random)
export SID_ADMIN_PASSWORD VAULT_TOKEN
docker network create "$P" >/dev/null
docker run -d --name "$P-keycloak" --network "$P" -p 127.0.0.1:18081:8080 -e KEYCLOAK_ADMIN=admin \
  -e KEYCLOAK_ADMIN_PASSWORD="$SID_ADMIN_PASSWORD" -e KC_HTTP_ENABLED=true -e KC_TRACING_ENABLED=false \
  -v "$ROOT/infra/keycloak/themes/hamsu:/opt/keycloak/themes/hamsu:ro" \
  "$KEYCLOAK_IMAGE" start-dev --http-port=8080 --hostname-strict=false >/dev/null
docker run -d --name "$P-vault" --network "$P" --network-alias vault --cap-add IPC_LOCK -e VAULT_DEV_ROOT_TOKEN_ID="$VAULT_TOKEN" \
  -e VAULT_ADDR=http://127.0.0.1:8200 "$VAULT_IMAGE" server -dev -dev-listen-address=0.0.0.0:8200 >/dev/null
docker run -d --name "$P-postgres" -p 127.0.0.1:18432:5432 -e POSTGRES_USER=hamsu -e POSTGRES_PASSWORD=synthetic \
  -e POSTGRES_DB=notification "$POSTGRES_IMAGE" >/dev/null
wait_for vault docker exec "$P-vault" vault status
wait_for keycloak curl -sf -m 3 http://127.0.0.1:18081/realms/master/.well-known/openid-configuration

export KC_EXEC="docker exec -i $P-keycloak" VAULT_EXEC="docker exec -i $P-vault" APPROLE_DIR="$WORK/approle" START=true
provision() { bash "$ROOT/infra/scripts/service-identity-provision.sh" "$@"; }
vault_as() { local token="$1"; shift; docker exec -i "$P-vault" env VAULT_TOKEN="$token" vault "$@"; }
sum() { vault_as "$VAULT_TOKEN" kv get -field=client_secret "secret/services/$1/client" | sha256sum; }
PASS=0 FAIL=0
check() { if [[ "$2" == "$3" ]]; then PASS=$((PASS + 1)); echo "PASS $1"; else FAIL=$((FAIL + 1)); echo "FAIL $1: expected [$2], got [$3]"; fi; }

provision
first=$(sum opportunity)
provision
check "a second run keeps the secret" "$first" "$(sum opportunity)"
# What an unchanged release costs, and that a part taken away comes back.
printf '#!/usr/bin/env bash\n[[ "$*" != *kcadm.sh* ]] || echo "$*" >>"%s/calls"\nexec docker exec -i "%s-keycloak" "$@"\n' "$WORK" "$P" >"$WORK/kc"
chmod +x "$WORK/kc"
KC_EXEC="$WORK/kc" provision
check "an unchanged run asks Keycloak ten times" "10 5" "$(grep -c kcadm.sh "$WORK/calls") $(grep -c ' update clients/' "$WORK/calls")"
kc() { docker exec -i "$P-keycloak" /opt/keycloak/bin/kcadm.sh "$@" -r hamsu-services </dev/null; }
field() { python3 -c 'import json, sys; print(next(i["id"] for i in json.load(sys.stdin) if i[sys.argv[1]] == sys.argv[2]))' "$1" "$2"; }
scope=$(kc get client-scopes | field name hamsu-config-read); client=$(kc get clients --limit 1000 | field clientId svc-opportunity-service)
mapper() { kc get "client-scopes/$scope/protocol-mappers/models" | field name audience; }
kc delete "client-scopes/$scope/protocol-mappers/models/$(mapper)"; kc delete "clients/$client/optional-client-scopes/$scope"
provision
check "a removed audience and a removed scope come back" "yes yes" "$([[ -n "$(mapper)" ]] && echo yes) $(kc get "clients/$client/optional-client-scopes" | field name hamsu-config-read >/dev/null && echo yes)"
provision --rotate-secrets
check "rotation replaces the secret" 1 "$([[ "$(sum opportunity)" != "$first" ]] && echo 1)"

for service in opportunity competition identity notification contract; do
  other=$([[ "$service" == opportunity ]] && echo competition || echo opportunity)
  docker run -d --name "$P-agent-$service" --network "$P" --user 0:0 -e VAULT_ADDR=http://vault:8200 -e SERVICE_IDENTITY="$service" \
    -v "$ROOT/infra/vault/agent:/vault/agent:ro" -v "$WORK/approle/$service:/vault/approle:ro" --tmpfs /run/secrets \
    --entrypoint vault "$VAULT_IMAGE" agent -config=/vault/agent/agent-service-identity.hcl >/dev/null
  wait_for "agent $service" docker exec "$P-agent-$service" test -s /run/secrets/client_secret
  check "$service: file mode" 400 "$(docker exec "$P-agent-$service" stat -c %a /run/secrets/client_secret)"
  (umask 077; docker exec "$P-agent-$service" cat /run/secrets/client_secret >"$WORK/$service.secret")
  token=$(printf '{"role_id":"%s","secret_id":"%s"}' "$(cat "$WORK/approle/$service/role_id")" "$(cat "$WORK/approle/$service/secret_id")" \
    | vault_as "$VAULT_TOKEN" write -field=token auth/approle/login -)
  check "$service: reads its own secret only" "read deny deny" \
    "$(for path in "services/$service/client" "services/$other/client" dev/admin/config-command; do vault_as "$token" token capabilities "$token" "secret/data/$path"; done | tr -d '\r' | xargs)"
done

export SID_WORK="$WORK" SID_BASE=http://127.0.0.1:18081
node "$ROOT/infra/scripts/service-identity.test.cjs" || FAIL=$((FAIL + 1))
node "$ROOT/infra/scripts/main-realm-settings.live.test.cjs" || FAIL=$((FAIL + 1))

# The access code by SMS with both real services; only the provider is replaced.
# Over TCP: the server that prepares the database at first start listens on its socket only.
wait_for postgres docker exec "$P-postgres" pg_isready -h 127.0.0.1 -U hamsu -d notification
for file in $(ls "$ROOT"/services/notification-service/flyway/sql/V*.sql | sort -V); do
  docker exec -i "$P-postgres" psql -q -1 -v ON_ERROR_STOP=1 -U hamsu -d notification <"$file" >/dev/null
done
DATABASE_URL=postgres://hamsu:synthetic@127.0.0.1:18432/notification \
  node "$ROOT/infra/scripts/access-code-sms.pair.test.cjs" || FAIL=$((FAIL + 1))

# The fee debts with both real services, each with its own database.
for service in competition identity; do
  docker exec "$P-postgres" createdb -U hamsu "$service"
  for file in $(ls "$ROOT/services/$service-service/flyway/sql"/V*.sql | sort -V); do
    docker exec -i "$P-postgres" psql -q -1 -v ON_ERROR_STOP=1 -U hamsu -d "$service" <"$file" >/dev/null
  done
done
# The allocation of a synthetic debt does not exist here. Its reference is dropped in this database only.
docker exec "$P-postgres" psql -q -v ON_ERROR_STOP=1 -U hamsu -d competition \
  -c 'ALTER TABLE fee_debt DROP CONSTRAINT fee_debt_allocation_id_fkey' >/dev/null
COMPETITION_TEST_URL=postgres://hamsu:synthetic@127.0.0.1:18432/competition \
  IDENTITY_TEST_URL=postgres://hamsu:synthetic@127.0.0.1:18432/identity \
  node "$ROOT/infra/scripts/fee-debt.pair.test.cjs" || FAIL=$((FAIL + 1))
# The restrictions of parties: the snapshot and the event of identity-service, the copy of competition-service.
COMPETITION_TEST_URL=postgres://hamsu:synthetic@127.0.0.1:18432/competition \
  IDENTITY_TEST_URL=postgres://hamsu:synthetic@127.0.0.1:18432/identity \
  node "$ROOT/infra/scripts/party-restriction.pair.test.cjs" || FAIL=$((FAIL + 1))
# The confirmation of a result: the adapter of competition-service and the routes of identity-service.
IDENTITY_TEST_URL=postgres://hamsu:synthetic@127.0.0.1:18432/identity \
  node "$ROOT/infra/scripts/result-confirmation.pair.test.cjs" || FAIL=$((FAIL + 1))
# Who may act in the connected journey: the gates of the three market services and the routes of identity-service.
docker exec "$P-postgres" createdb -U hamsu admission
for file in $(ls "$ROOT"/services/identity-service/flyway/sql/V*.sql | sort -V); do
  docker exec -i "$P-postgres" psql -q -1 -v ON_ERROR_STOP=1 -U hamsu -d admission <"$file" >/dev/null
done
IDENTITY_TEST_URL=postgres://hamsu:synthetic@127.0.0.1:18432/admission \
  node "$ROOT/infra/scripts/journey-admission.pair.test.cjs" || FAIL=$((FAIL + 1))
echo "results pass=$PASS fail=$FAIL"
[[ "$FAIL" -eq 0 ]]
