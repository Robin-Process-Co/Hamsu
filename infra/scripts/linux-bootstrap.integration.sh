#!/usr/bin/env bash
# linux-bootstrap.sh on a host without data: the real images and Compose files, in a copy of the
# checkout. CI or an isolated Linux host. Everything is disposable; no generated value is printed.
# Usage: linux-bootstrap.integration.sh development|stage
set -euo pipefail
TARGET="${1:?development or stage}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR=$(mktemp -d); chmod 755 "$DIR"
git -C "$ROOT" archive HEAD | tar -x -C "$DIR"
P="hamsu-new-$$"
# COMPOSE stays out of the environment: the scripts have to find the files of the host themselves.
export PROJECT="$P" COMPOSE_PROJECT_NAME="$P"
unset COMPOSE HAMSU_DEPLOYED_REVISION
mkdir -p "$DIR/var"
[[ "$TARGET" == development ]] || echo "$TARGET" >"$DIR/var/deploy-target"
COMPOSE=$(HAMSU_ROOT="$DIR" bash "$DIR/infra/scripts/compose-files.sh")
trap '$COMPOSE --profile admin-bootstrap down -v >/dev/null 2>&1 || true; sudo -n rm -rf "$DIR" 2>/dev/null || rm -rf "$DIR" || true' EXIT
FAIL=0
is() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
value() { sed -n "s/^$1=//p" "$DIR/.env" | tail -1; }
start() { bash "$DIR/scripts/linux-bootstrap.sh" >"$DIR/out" 2>&1 && echo pass || echo fail; }
refusal() { start; tail -1 "$DIR/out"; }
reason() { tail -1 "$DIR/var/backups/runtime-secrets.txt" | sed 's/^  //'; }

if [[ "$TARGET" == stage ]]; then
  is "without public addresses no server starts" "fail FAIL: no server was started; complete .env and run this again" "$(refusal | paste -sd' ')"
  is "and no container was made" "" "$(docker ps -aq --filter "label=com.docker.compose.project=$P")"
  cat >>"$DIR/.env" <<'ADDRESSES'
PUBLIC_APP_URL=https://app.example.com
PWA_ORIGIN=https://app.example.com
KEYCLOAK_PUBLIC_BASE_URL=https://app.example.com
KEYCLOAK_ISSUER=https://app.example.com/realms/hamsu-main
OIDC_REDIRECT_URI=https://app.example.com/api/v1/auth/oidc/callback
ADMIN_PANEL_ORIGIN=https://admin.example.com
ADMIN_PUBLIC_HOST=admin.example.com
ADDRESSES
fi
is "the first start" pass "$(start)"
echo "HAMSU_DEPLOYED_REVISION=test" >>"$DIR/.env"  # The release writes it.
[[ "$FAIL" == 0 ]] || { tail -40 "$DIR/out"; reason; $COMPOSE logs --tail 20; exit 1; }
names="POSTGRES_PASSWORD POSTGRES_ADMIN_PASSWORD REDIS_PASSWORD RABBITMQ_PASSWORD KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_ADMIN_ADMIN_PASSWORD KEYCLOAK_IDENTITY_CLIENT_SECRET LOGIN_TRANSACTION_SECRET EDGE_CHANNEL_SECRET AUTH_TOKEN_ENCRYPTION_KEY ADMIN_OIDC_CLIENT_SECRET ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET ADMIN_SESSION_SECRET"
is "every secret is set, long and different" 13 "$(for n in $names; do value "$n" | grep -xE '.{40,}' || true; done | sort -u | wc -l)"
is "none was printed or reported" 0 "$(for n in $names; do cat "$DIR/out" "$DIR/var/backups/runtime-secrets.txt" | grep -cF -- "$(value "$n")" || true; done | paste -sd+ | bc)"
is "the files hold the values of the databases" "same same" "$([[ "$(cat "$DIR/infra/secrets/postgres_password")" == "$(value POSTGRES_PASSWORD)" ]] && echo same) $([[ "$(cat "$DIR/infra/secrets/postgres_admin_password")" == "$(value POSTGRES_ADMIN_PASSWORD)" ]] && echo same)"
is "the edge has its header" same "$([[ "$(cat "$DIR/var/nginx/hamsu/edge-auth-header.conf")" == "proxy_set_header X-Hamsu-Edge-Auth \"$(value EDGE_CHANNEL_SECRET)\";" ]] && echo same)"
is "only the owner reads them" "600 600 600" "$(stat -c %a "$DIR/.env" "$DIR/infra/secrets/postgres_password" "$DIR/var/nginx/hamsu/edge-auth-header.conf" | paste -sd' ')"
mode=start-dev; [[ "$TARGET" == development ]] || mode=start
is "the identity servers run in the mode of the host" "$mode $mode" "$(for s in keycloak keycloak-admin; do docker inspect -f '{{index .Config.Cmd 0}}' "$($COMPOSE ps -q "$s")"; done | paste -sd' ')"
is "only the base servers run" "keycloak keycloak-admin postgres postgres-admin rabbitmq redis" "$($COMPOSE ps --status running --services | sort | paste -sd' ')"

# Over the network address, where the image asks for the password.
database() { printf '%s\n' "$3" | $COMPOSE exec -T "$1" sh -c 'read -r PGPASSWORD; export PGPASSWORD; psql -At -h "$(hostname -i | cut -d" " -f1)" -U "$1" -d postgres -c "SELECT 1"' sh "$2" 2>/dev/null || echo no; }
is "the databases do not take the published password" "1 no 1 no" "$(database postgres hamsu "$(value POSTGRES_PASSWORD)") $(database postgres hamsu dev-postgres-change-me) $(database postgres-admin hamsu_admin "$(value POSTGRES_ADMIN_PASSWORD)") $(database postgres-admin hamsu_admin dev-admin-postgres-change-me)"

# The release continues from here: its own steps replace nothing, and every secret then works.
step() { HAMSU_ROOT="$DIR" python3 "$DIR/infra/scripts/runtime-secrets.py" "$1" 2>&1 | tail -1; }
before=$(sha256sum "$DIR/.env")
if [[ "$TARGET" == stage ]]; then
  # The first Super Admin outside development is not decided, so the later steps cannot run here yet.
  is "the development set-up of the Admin identity provider is refused" refused "$($COMPOSE --profile admin-bootstrap run --rm --no-deps -T admin-idp-bootstrap </dev/null >/dev/null 2>&1 && echo ran || echo refused)"
  is "the secret steps up to there" "prepare=PASS clients=PASS" "$(for s in prepare clients; do step "--$s"; done | grep -o '[a-z]*=[A-Z]*' | paste -sd' ')"
else
  is "the Admin identity provider is set up" ok "$($COMPOSE --profile admin-bootstrap run --rm --no-deps -T admin-idp-bootstrap </dev/null >/dev/null 2>&1 && echo ok)"
  is "the secret steps of a release" "prepare=PASS clients=PASS finish=PASS verify=PASS" "$(for s in prepare clients finish verify; do step "--$s"; done | grep -o '[a-z]*=[A-Z]*' | paste -sd' ')"
fi
[[ "$FAIL" == 0 ]] || grep -E '=NO$|FAIL' -A1 "$DIR/var/backups/runtime-secrets.txt" || true
is "they changed no setting" "$before" "$(sha256sum "$DIR/.env")"

REFUSED="fail FAIL: this host has data of the project; nothing was changed"
is "a second start is refused" "$REFUSED" "$(refusal | paste -sd' ')"
is "the secrets step alone refuses it too" "runtime_secrets: FAIL - see the report on the server this host has data of the project" "$(step --new-host) $(reason)"
$COMPOSE --profile admin-bootstrap down >/dev/null 2>&1
is "also when only the data is left" "$REFUSED" "$(refusal | paste -sd' ')"
mv "$DIR/.env" "$DIR/env-kept"; mv "$DIR/infra/secrets" "$DIR/secrets-kept"
is "a refused start creates no file" "$REFUSED none none" "$(refusal | paste -sd' ') $([[ -e "$DIR/.env" ]] || echo none) $([[ -e "$DIR/infra/secrets" ]] || echo none)"
mv "$DIR/env-kept" "$DIR/.env"; mv "$DIR/secrets-kept" "$DIR/infra/secrets"
is "and changes no setting" "$before" "$(sha256sum "$DIR/.env")"
exit "$FAIL"
