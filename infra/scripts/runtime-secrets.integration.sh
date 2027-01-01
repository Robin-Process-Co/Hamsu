#!/usr/bin/env bash
# runtime-secrets.py against the databases, Redis and both Keycloak servers exactly as
# docker-compose.dev.yml starts them, in a copy of the checkout. CI or an isolated Linux host.
# Everything is disposable; no generated value is printed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR=$(mktemp -d); chmod 755 "$DIR"; export HAMSU_ROOT="$DIR"
git -C "$ROOT" archive HEAD | tar -x -C "$DIR"
# Admin Panel and identity-service get their real settings but do nothing: this is about when they run.
cat >"$DIR/idle.yml" <<'E'
x-idle: &idle
  image: hamsu/idle:test
  build: !reset null
  command: ["sleep", "infinity"]
  init: true
  ports: !reset []
  volumes: !reset []
  healthcheck: !reset null
services:
  admin-panel: *idle
  identity-service: *idle
E
export COMPOSE="docker compose -p hamsu-rs-$$ --env-file $DIR/.env -f $DIR/docker-compose.dev.yml -f $DIR/docker-compose.vault.yml -f $DIR/idle.yml"
trap '$COMPOSE --profile admin-bootstrap down -v >/dev/null 2>&1 || true; sudo -n rm -rf "$DIR" 2>/dev/null || rm -rf "$DIR" || true' EXIT # Vault access files belong to the users of the services.
FAIL=0
is() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
run() { local out rc=pass; out=$(python3 "$DIR/infra/scripts/runtime-secrets.py" "$1" 2>&1) || rc=fail; echo "$rc" "$(paste -sd' ' <<<"$out")"; }
# The last entry of the report, or the last list of --verify. "NO" if a matching result of that list is no.
entry() { python3 -c 'import re,sys; e=re.split(r"\n(?=\d)", open(sys.argv[1]).read().rstrip()); print([x for x in e if x.split("\n")[0].endswith(sys.argv[2])][-1])' "$DIR/var/backups/runtime-secrets.txt" "$1"; }
reason() { if [[ $# == 0 ]]; then entry "" | sed -n '2s/^  //p'; else entry " verify" | grep -- "$1" | grep -o '=NO$' | tr -d '=' | sort -u; fi; }
result() { entry " verify" | sed -n "s/^  $1=//p"; }
value() { sed -n "s/^$1=//p" "$DIR/.env"; }
sum() { sha256sum "$DIR/.env" | cut -d' ' -f1; }
copies() { find "$DIR/var/backups" -name 'settings-*.json.enc' | wc -l; }
# Arguments: service, password. The administrator signs in as an operator would.
keycloak_login() {
  printf '%s\n' "$2" | $COMPOSE exec -T "$1" sh -c 'read -r KC_CLI_PASSWORD; export KC_CLI_PASSWORD
    /opt/keycloak/bin/kcadm.sh config credentials --config /tmp/t --server http://localhost:8080 --realm master --user admin </dev/null' >/dev/null 2>&1 && echo yes || echo no
}
database_login() { # service, role, password
  printf '%s\n' "$3" | $COMPOSE exec -T "$1" sh -c 'read -r PGPASSWORD; export PGPASSWORD; psql -At -h "$(hostname -i | cut -d" " -f1)" -U "$1" -d postgres -c "SELECT 1"' sh "$2" 2>/dev/null || echo no
}
redis_login() { printf '%s\n' "$1" | $COMPOSE exec -T redis sh -c 'read -r REDISCLI_AUTH; export REDISCLI_AUTH; redis-cli ping' 2>/dev/null | grep -x PONG || echo no; }
admin_sql() { $COMPOSE exec -T postgres-admin psql -U hamsu_admin -d admin -At -v ON_ERROR_STOP=1 "$@"; }
start_keycloak() {
  $COMPOSE up -d --no-deps keycloak keycloak-admin >/dev/null 2>&1
  local s i; for s in keycloak keycloak-admin; do
    for i in $(seq 1 90); do [[ "$(keycloak_login "$s" "$1")$(keycloak_login "$s" "$2")" == *yes* ]] && continue 2; sleep 2; done
    $COMPOSE logs --tail 30 "$s"; echo "FAIL $s did not start"; exit 1
  done
}

PG_IMAGE=$(sed -n 's/^x-hamsu-postgres-image: //p' "$DIR/docker-compose.dev.yml")
KC_IMAGE=$(grep -oE 'ghcr.io/robin-process-co/hamsu-keycloak@sha256:[0-9a-f]{64}' "$DIR/docker-compose.dev.yml" | sort -u)
CURL_IMAGE=$(grep -oE 'curlimages/curl:[0-9.]+@sha256:[0-9a-f]{64}' "$DIR/docker-compose.dev.yml" | sort -u)
for image in "$PG_IMAGE" "$KC_IMAGE" "$CURL_IMAGE"; do docker pull -q "$image" >/dev/null || { echo "FAIL the image ${image%@*} was not downloaded"; exit 1; }; done
printf 'FROM %s\nENTRYPOINT []\n' "$PG_IMAGE" | docker build -q -t hamsu/idle:test - >/dev/null

# A host as the example settings make it: fallbacks, a short value, one that protects two things.
strong=$(openssl rand -hex 24)
cat >"$DIR/.env" <<E
FIRST=1
HAMSU_POSTGRES_MAIN_IMAGE=$PG_IMAGE
HAMSU_POSTGRES_ADMIN_IMAGE=$PG_IMAGE
RABBITMQ_PASSWORD=$strong
EDGE_CHANNEL_SECRET=short-edge-value
LOGIN_TRANSACTION_SECRET=
ADMIN_SESSION_SECRET=change-me
LAST=2
E
chmod 640 "$DIR/.env"
(cd "$DIR" && bash infra/scripts/seed-dev-secrets.sh >/dev/null)
chmod 644 "$DIR"/infra/secrets/postgres*_password # The database user of the container reads them.
mkdir -p "$DIR/var/nginx/hamsu" "$DIR/var/backups"
printf '# edge\nproxy_set_header X-Hamsu-Edge-Auth "short-edge-value";\n' >"$DIR/var/nginx/hamsu/edge-auth-header.conf"
$COMPOSE up -d --no-deps --wait --wait-timeout 180 postgres postgres-admin redis rabbitmq >/dev/null 2>&1 || { $COMPOSE logs --tail 30; echo "FAIL the databases did not start"; exit 1; }
start_keycloak dev-keycloak-change-me dev-keycloak-change-me
admin_sql -q -f - <"$DIR/infra/postgres/admin-schema.sql" >/dev/null 2>&1
admin_sql -q -c "INSERT INTO admin_auth_session (session_id, keycloak_user_id, state, created_at, last_activity_at, absolute_expires_at)
  VALUES (gen_random_uuid(), 'u', 'active', now(), now(), now() + interval '1 hour')"
bash "$DIR/infra/scripts/broker-provision.sh" >/dev/null
$COMPOSE up -d --no-deps admin-panel identity-service >/dev/null 2>&1 || { echo "FAIL the idle services did not start"; exit 1; }
up() { [[ -n "$($COMPOSE ps -q --status running "$1")" ]] && echo up || echo down; }
has() { docker exec "$($COMPOSE ps -q "$1")" printenv "$2" | cmp -s - <(value "$2") && echo same || echo other; }
# A failure says why, beside the result: every value here belongs to this test alone.
bootstrap() { local said; said=$($COMPOSE --profile admin-bootstrap run --rm --no-deps -T admin-idp-bootstrap </dev/null 2>&1) && echo ok || { echo failed; tail -5 <<<"$said" | cut -c1-300 >&2; }; }
# What a release checks before its backup: it must pass in every state that a cut run can leave.
realm_check() { KC_EXEC="$COMPOSE exec -T keycloak-admin" bash "$DIR/infra/scripts/admin-idp-clients-provision.sh" --check 2>&1 | grep -o 'check=PASS' || echo refused; }
is "the Admin identity provider is set up" "ok check=PASS" "$(bootstrap) $(realm_check)"
is "before: a published password opens the database" 1 "$(database_login postgres hamsu dev-postgres-change-me)"

is "the check refuses this host" "fail runtime_secrets: FAIL - see the report on the server|NO" "$(run --verify)|$(reason "meets the rule\|unfinished")"
before=$(sum)
is "without a backup nothing is changed" "fail runtime_secrets: FAIL - see the report on the server|no verified database backup of this release" "$(run --prepare)|$(reason)"
is "the settings are the same" "$before" "$(sum)"

mkdir "$DIR/var/backups/predeploy-test"; echo '{}' >"$DIR/var/backups/predeploy-test/manifest.json"
openssl rand -hex 24 >"$DIR/infra/secrets/backup_passphrase"
old_settings=$(sum)
is "the first step says no more than that" "pass runtime_secrets: prepare=PASS" "$(run --prepare)"
is "Redis serves old and new services meanwhile" "PONG PONG" "$(redis_login "$(value REDIS_PASSWORD)") $(redis_login dev-redis-change-me)"
$COMPOSE restart keycloak-admin >/dev/null 2>&1; sleep 40
is "after a restart Keycloak has lost its database" "refused up other" "$(realm_check) $(up admin-panel) $(has admin-panel ADMIN_OIDC_CLIENT_SECRET | sed 's/same/other/')"
# The next release may bring another image, which is not on the host and must not touch the database yet.
sed -i 's/hamsu-keycloak@sha256:.\{8\}/hamsu-keycloak@sha256:00000000/' "$DIR/docker-compose.dev.yml"
is "the next release mends that first, with the image that was there" "pass runtime_secrets: repair=PASS $KC_IMAGE" "$(run --repair) $(docker inspect -f '{{.Config.Image}}' "$($COMPOSE ps -q keycloak-admin)")"
cp "$ROOT/docker-compose.dev.yml" "$DIR/"
is "a release that ended here can start again" "check=PASS pass runtime_secrets: prepare=PASS" "$(realm_check) $(run --prepare)"
is "the panel keeps its secrets and its sessions until the last step" "change-me 1" "$(value ADMIN_SESSION_SECRET) $(admin_sql -c 'SELECT count(*) FROM admin_auth_session WHERE revoked_at IS NULL')"
start_keycloak "$(value KEYCLOAK_ADMIN_PASSWORD)" "$(value KEYCLOAK_ADMIN_ADMIN_PASSWORD)"
is "the bootstrap signs in with the new password" ok "$(bootstrap)"
is "the second step" "pass runtime_secrets: clients=PASS" "$(run --clients)"
is "an unfinished replacement is found" "fail runtime_secrets: FAIL - see the report on the server|NO" "$(run --verify)|$(reason "meets the rule\|unfinished")"
$COMPOSE stop postgres-admin >/dev/null 2>&1
is "a last step that fails leaves the panel open" "fail up change-me" "$(run --finish | cut -d' ' -f1) $(up admin-panel) $(value ADMIN_SESSION_SECRET)"
$COMPOSE start postgres-admin >/dev/null 2>&1; for _ in $(seq 1 30); do admin_sql -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done
start_keycloak "$(value KEYCLOAK_ADMIN_PASSWORD)" "$(value KEYCLOAK_ADMIN_ADMIN_PASSWORD)" # It needs a while to find its database again.
is "the last step" "pass runtime_secrets: finish=PASS up same" "$(run --finish) $(up admin-panel) $(has admin-panel ADMIN_SESSION_SECRET)"
$COMPOSE up -d --no-deps identity-service >/dev/null 2>&1
names="POSTGRES_PASSWORD POSTGRES_ADMIN_PASSWORD REDIS_PASSWORD KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_ADMIN_ADMIN_PASSWORD KEYCLOAK_IDENTITY_CLIENT_SECRET EDGE_CHANNEL_SECRET ADMIN_OIDC_CLIENT_SECRET ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET ADMIN_SESSION_SECRET"
is "every one is random and different" 10 "$(for n in $names; do value "$n" | grep -xE '[0-9a-f]{48}'; done | sort -u | wc -l)"
is "a good value, an empty one, other settings and the mode are kept" "$strong|||1 2|640" "$(value RABBITMQ_PASSWORD)|$(value LOGIN_TRANSACTION_SECRET)|$(value AUTH_TOKEN_ENCRYPTION_KEY)|$(value FIRST) $(value LAST)|$(stat -c %a "$DIR/.env")"
is "the edge sends the new value" "proxy_set_header X-Hamsu-Edge-Auth \"$(value EDGE_CHANNEL_SECRET)\";" "$(tail -1 "$DIR/var/nginx/hamsu/edge-auth-header.conf")"
first_copy=$(find "$DIR/var/backups" -name 'settings-*.json.enc' | sort | head -1)
is "the first encrypted copy holds the old settings" "3 $old_settings" "$(copies) $(openssl enc -d -aes-256-cbc -pbkdf2 -pass "file:$DIR/infra/secrets/backup_passphrase" -in "$first_copy" \
  | python3 -c 'import base64,hashlib,json,sys; d=json.load(sys.stdin); print(hashlib.sha256(base64.b64decode(d[sys.argv[1]])).hexdigest())' "$DIR/.env")"
is "the details are for root only and hold no value" "600 0" "$(stat -c %a "$DIR/var/backups/runtime-secrets.txt") $(for n in $names; do grep -c -- "$(value "$n")" "$DIR/var/backups/runtime-secrets.txt" || true; done | paste -sd+ | bc)"
is "the databases take the new passwords only" "1 no 1 no" "$(database_login postgres hamsu "$(value POSTGRES_PASSWORD)") $(database_login postgres hamsu dev-postgres-change-me) $(database_login postgres-admin hamsu_admin "$(value POSTGRES_ADMIN_PASSWORD)") $(database_login postgres-admin hamsu_admin dev-admin-postgres-change-me)"
is "Redis takes the new password only" "PONG no" "$(redis_login "$(value REDIS_PASSWORD)") $(redis_login dev-redis-change-me)"
is "older Admin sessions are ended" 0 "$(admin_sql -c 'SELECT count(*) FROM admin_auth_session WHERE revoked_at IS NULL')"

main=$(value KEYCLOAK_ADMIN_PASSWORD) admin=$(value KEYCLOAK_ADMIN_ADMIN_PASSWORD)
is "Main Keycloak takes its own administrator password only" "yes no no" "$(for p in "$main" "$admin" dev-keycloak-change-me; do keycloak_login keycloak "$p"; done | paste -sd' ')"
is "Admin Keycloak takes its own administrator password only" "yes no no" "$(for p in "$admin" "$main" dev-keycloak-change-me; do keycloak_login keycloak-admin "$p"; done | paste -sd' ')"
is "all is well, also after another bootstrap" "ok pass runtime_secrets: verify=PASS" "$(bootstrap) $(run --verify)"
is "the report has every result" "0 yes yes refused" "$(entry " verify" | grep -c '=NO$' || true) $(result 'RABBITMQ_PASSWORD works') $(result 'RABBITMQ_PASSWORD published values refused') $(result 'keycloak-admin other administrators' | sed 's/^0$/refused/')"
is "nobody unknown has a say over the identity providers" "0 0 0 0 0 0 0 0" "$(entry " verify" | sed -n 's/^  keycloak.* other .*=//p' | paste -sd' ')"
is "the first password of the Super Admin is told apart" accepted "$(result 'first password of the Super Admin')"
printf '%s\n' "$admin" | $COMPOSE exec -T keycloak-admin sh -c 'read -r KC_CLI_PASSWORD; export KC_CLI_PASSWORD; k=/opt/keycloak/bin/kcadm.sh
  $k config credentials --config /tmp/c --server http://localhost:8080 --realm master --user admin </dev/null
  $k update realms/hamsu-admin --config /tmp/c -s bruteForceProtected=true -s failureFactor=5 -s waitIncrementSeconds=600
  $k set-password --config /tmp/c -r hamsu-admin --username hamsuadmin --new-password another-synthetic-value
  $k create users --config /tmp/c -r master -s username=unknown -s enabled=true
  $k create clients --config /tmp/c -r hamsu-admin -s "clientId=made-by-$$" -s serviceAccountsEnabled=true' >/dev/null 2>&1
# The realm locks an account after five of them.
failures() {
  printf '%s\n' "$admin" | $COMPOSE exec -T keycloak-admin sh -c 'read -r KC_CLI_PASSWORD; export KC_CLI_PASSWORD; k=/opt/keycloak/bin/kcadm.sh
    $k config credentials --config /tmp/c --server http://localhost:8080 --realm master --user admin </dev/null >/dev/null 2>&1
    id=$($k get users --config /tmp/c -r hamsu-admin -q username=hamsuadmin --fields id --format csv --noquotes)
    $k get "attack-detection/brute-force/users/$id" --config /tmp/c -r hamsu-admin' | sed -n 's/.*"numFailures" : \([0-9]*\).*/\1/p'
}
first() { result 'first password of the Super Admin' | sed 's/ password of [0-9]*$//'; }
is "after another password, account and client the report says so" "pass runtime_secrets: verify=PASS refused, 1 1" "$(run --verify) $(first) $(result 'keycloak-admin other administrators') $(result 'keycloak-admin hamsu-admin other clients')"
is "a refusal is not asked for again" "refused, 1" "$(run --verify >/dev/null; first) $(failures)"
# A locked account is refused with the same words, so a new password is not judged then.
printf '%s\n' "$admin" | $COMPOSE exec -T keycloak-admin sh -c 'read -r KC_CLI_PASSWORD; export KC_CLI_PASSWORD; k=/opt/keycloak/bin/kcadm.sh
  $k config credentials --config /tmp/c --server http://localhost:8080 --realm master --user admin </dev/null
  $k set-password --config /tmp/c -r hamsu-admin --username hamsuadmin --new-password a-third-synthetic-value
  for i in 1 2 3 4 5 6; do KC_CLI_PASSWORD=wrong $k config credentials --config /tmp/w --server http://localhost:8080 --realm hamsu-admin --user hamsuadmin </dev/null; done' >/dev/null 2>&1 || true
sleep 2
is "a locked account is not taken for a refusal" "unknown, too many failed sign-ins" "$(run --verify >/dev/null; first)"
printf '%s\nACL SETUSER default >another-value\n' "$(value REDIS_PASSWORD)" | $COMPOSE exec -T redis sh -c 'read -r REDISCLI_AUTH; export REDISCLI_AUTH; redis-cli' >/dev/null
is "a second Redis password is found" "fail runtime_secrets: FAIL - see the report on the server|NO" "$(run --verify)|$(reason 'redis has this password and no other')"
before=$(sum)
is "another release changes nothing" "prepare=PASS clients=PASS finish=PASS same 3" "$(for s in prepare clients finish; do run "--$s"; done | grep -o '[a-z]*=PASS' | paste -sd' ') $([[ "$(sum)" == "$before" ]] && echo same) $(copies)"
is "but Redis has lost its second password" "PONG no" "$(redis_login "$(value REDIS_PASSWORD)") $(redis_login another-value)"

# Runs that were cut. The containers still have the settings from before.
change() { sed -i "s/^$1=.*/$1=$2/" "$DIR/.env"; }
new=$(openssl rand -hex 24)
echo "KEYCLOAK_ADMIN_ADMIN_PASSWORD_NEXT=$new" >>"$DIR/.env"
printf '%s\n%s\n' "$admin" "$new" | $COMPOSE exec -T keycloak-admin sh -c 'read -r KC_CLI_PASSWORD; read -r new; export KC_CLI_PASSWORD; k=/opt/keycloak/bin/kcadm.sh
  $k config credentials --config /tmp/c --server http://localhost:8080 --realm master --user admin </dev/null
  id=$($k get users --config /tmp/c -r master -q username=admin --fields id --format csv --noquotes)
  printf "{\"type\":\"password\",\"temporary\":false,\"value\":\"%s\"}" "$new" | $k update "users/$id/reset-password" --config /tmp/c -r master -n -f -' >/dev/null 2>&1
is "Keycloak took a password that only the second name in .env holds" "yes no check=PASS" "$(keycloak_login keycloak-admin "$new") $(keycloak_login keycloak-admin "$admin") $(realm_check)"
change KEYCLOAK_ADMIN_ADMIN_PASSWORD "$(openssl rand -hex 24)" # Somebody tried to help by hand.
is "the check finds it" "fail runtime_secrets: FAIL - see the report on the server|NO" "$(run --verify)|$(reason "meets the rule\|unfinished")"
is "the next run finishes with the password that Keycloak has" "pass runtime_secrets: prepare=PASS same none" "$(run --prepare) $([[ "$(value KEYCLOAK_ADMIN_ADMIN_PASSWORD)" == "$new" ]] && echo same) $(grep -c _NEXT= "$DIR/.env" | sed 's/^0$/none/')"
is "a container with older settings is found" "fail runtime_secrets: FAIL - see the report on the server|NO" "$(run --verify)|$(reason "runs with these settings")"
start_keycloak "$main" "$new"
change POSTGRES_PASSWORD "$(openssl rand -hex 24)"
is "a database that is behind .env follows, with its file" "pass runtime_secrets: prepare=PASS 1 same" "$(run --prepare) $(database_login postgres hamsu "$(value POSTGRES_PASSWORD)") $([[ "$(cat "$DIR/infra/secrets/postgres_password")" == "$(value POSTGRES_PASSWORD)" ]] && echo same)"
change REDIS_PASSWORD "$(openssl rand -hex 24)"
is "Redis that is behind .env follows" "pass runtime_secrets: prepare=PASS PONG" "$(run --prepare) $(redis_login "$(value REDIS_PASSWORD)")"
main_sql() { $COMPOSE exec -T postgres psql -U hamsu -At -v ON_ERROR_STOP=1 "$@"; }
main_sql -d postgres -c 'CREATE DATABASE identity' >/dev/null 2>&1 || true
main_sql -d identity -c 'CREATE TABLE auth_session (revoked_at TIMESTAMPTZ, revoke_reason TEXT)' -c 'INSERT INTO auth_session DEFAULT VALUES' >/dev/null
sed -i '/^AUTH_TOKEN_ENCRYPTION_KEY=/d' "$DIR/.env"; echo AUTH_TOKEN_ENCRYPTION_KEY=short >>"$DIR/.env"; change RABBITMQ_PASSWORD short
is "a new token key and broker password" "pass runtime_secrets: prepare=PASS broker: PASS 32 48" "$(run --prepare) $(bash "$DIR/infra/scripts/broker-provision.sh" 2>&1) $(value AUTH_TOKEN_ENCRYPTION_KEY | base64 -d | wc -c) $(value RABBITMQ_PASSWORD | tr -d '\n' | wc -c)"
$COMPOSE up -d --no-deps keycloak >/dev/null 2>&1
is "sessions that the old token key sealed are ended, and nobody can make another" "pass runtime_secrets: clients=PASS 0 down" "$(run --clients) $(main_sql -d identity -c 'SELECT count(*) FROM auth_session WHERE revoked_at IS NULL') $(up identity-service)"
change ADMIN_OIDC_CLIENT_SECRET "$(openssl rand -hex 24)"
start_keycloak "$main" "$new"
$COMPOSE up -d --no-deps identity-service >/dev/null 2>&1
is "a client that is behind .env follows" "clients=PASS finish=PASS verify=PASS" "$(for s in clients finish verify; do run "--$s"; done | grep -o '[a-z]*=PASS' | paste -sd' ')"
# A release can restart the databases right before this step: not up yet is no wrong password.
kept=$(sum); $COMPOSE stop postgres postgres-admin >/dev/null 2>&1
(sleep 8; $COMPOSE start postgres postgres-admin >/dev/null 2>&1) &
is "databases that start late are waited for" "pass runtime_secrets: prepare=PASS same" "$(run --prepare) $([[ "$(sum)" == "$kept" ]] && echo same)"
wait
echo 'X-Hamsu-Edge-Auth' >"$DIR/var/nginx/hamsu/edge-auth-header.conf"
change REDIS_PASSWORD short
is "an unknown edge header stops the run before any change" "fail runtime_secrets: FAIL - see the report on the server|the edge header is not as expected short" "$(run --prepare)|$(reason) $(value REDIS_PASSWORD)"
exit $FAIL
