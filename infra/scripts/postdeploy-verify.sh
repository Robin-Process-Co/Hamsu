#!/usr/bin/env bash
# What a release must show before deploy-vps may end green. Authorized Linux host only; read-only.
# Prints states and row counts, never a secret, a key document or a row. Every failed check is listed
# before the script ends with an error. Overridable for tests: COMPOSE, ATTEMPTS, ADMIN_URL.
set -euo pipefail

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="${COMPOSE:-$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")}"
ATTEMPTS="${ATTEMPTS:-45}"
ADMIN_URL="${ADMIN_URL-$(grep -E '^ADMIN_PUBLIC_URL=' "$ROOT/.env" 2>/dev/null | cut -d= -f2- || true)}"
failed=0

# Arguments: name, command. Repeats the command until it succeeds or the attempts are used up.
check() {
  local name="$1" i; shift
  for ((i = 1; i <= ATTEMPTS; i++)); do
    if "$@" >/dev/null 2>&1 </dev/null; then echo "postdeploy: OK $name"; return; fi
    sleep 2
  done
  echo "postdeploy: FAIL $name"; failed=1
}
sql() { $COMPOSE exec -T postgres psql -U hamsu -d "$1" -v ON_ERROR_STOP=1 -At -c "$2" </dev/null; }
has_table() { [[ "$(sql "$1" "SELECT to_regclass('public.$2') IS NOT NULL")" == t ]]; }
http_200() { [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$1")" == 200 ]]; }
# The service reached config-service with its own identity within the last three minutes.
# Before the first publication config-service answers, but there is nothing to apply.
config_synced() {
  [[ "$(sql "$1" "SELECT COALESCE(last_error, 'nothing_published') = 'nothing_published' AND last_attempt_at > now() - interval '3 minutes' FROM config_sync_state")" == t ]]
}
# Events are sent within seconds; an older one means that the service cannot reach or use the broker.
events_leave() { [[ "$(sql "$1" "SELECT count(*) FROM outbox_message WHERE published_at IS NULL AND created_at < now() - interval '1 minute'")" == 0 ]]; }
ready() { $COMPOSE exec -T "$1" node -e "fetch('http://127.0.0.1:$2/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; }
# identity-service applies its migrations at start and stays up if one fails, so the ledger is compared.
identity_migrated() {
  local file names=""
  for file in "$ROOT"/services/identity-service/flyway/sql/V*.sql; do names="$names,'$(basename "$file")'"; done
  [[ "$(sql identity "SELECT count(*) FROM unnest(ARRAY[${names#,}]) f WHERE f NOT IN (SELECT filename FROM schema_bootstrap)")" == 0 ]]
}
# The Admin panel holds a login of the identity database that reads and cannot write, and no other one.
identity_reader_reads_only() {
  [[ "$($COMPOSE exec -T postgres psql -U hamsu -d identity -v ON_ERROR_STOP=1 -v read_role=hamsu_identity_read -At -f - <"$ROOT/infra/postgres/identity-read-role-check.sql")" == t ]]
}
# The application prefers IDENTITY_DATABASE_READ_URL to the file, so it has to be empty here.
ADMIN_LOGIN='const e=process.env;if(e.IDENTITY_DATABASE_URL||e.IDENTITY_DATABASE_READ_URL)process.exit(1);
const url=require("fs").readFileSync(e.IDENTITY_DATABASE_READ_URL_FILE,"utf8").trim();
process.exit(new URL(url).username==="hamsu_identity_read"?0:1)'
admin_uses_identity_reader() { $COMPOSE exec -T admin-panel node -e "$ADMIN_LOGIN"; }

# The panel works in its own database with a login that cannot change an audit record, and holds no other (D-190).
admin_audit_append_only() {
  [[ "$($COMPOSE exec -T postgres-admin psql -U hamsu_admin -d admin -v ON_ERROR_STOP=1 -v runtime_role=hamsu_admin_runtime -At -f - <"$ROOT/infra/postgres/admin-runtime-role-check.sql")" == t ]]
}
ADMIN_DATABASE='const e=process.env;if(e.ADMIN_DB_URL)process.exit(1);
const url=require("fs").readFileSync(e.ADMIN_DB_URL_FILE,"utf8").trim();
if(new URL(url).username!=="hamsu_admin_runtime")process.exit(1);
const c=new(require("pg").Client)({connectionString:url,connectionTimeoutMillis:5000});
c.connect().then(()=>c.query("SELECT count(*) FROM admin_panel_audit")).then(()=>process.exit(0),()=>process.exit(1))'
admin_uses_runtime_login() { $COMPOSE exec -T admin-panel node -e "$ADMIN_DATABASE"; }

# Every read of these services asks identity who the account acts for (D-172). With its own token and an
# account that cannot exist the only right answer is ACCOUNT_NOT_FOUND; a wrong scope, audience or address differs.
PARTY_READ='const e=process.env,c=require("crypto"),s="hamsu-participation-read";
const m=require(process.cwd()+"/dist/infra/service-token.js");
(m.serviceToken?m.serviceToken(s):m.serviceTokens.get(s))
.then(t=>fetch(e.IDENTITY_INTERNAL_URL+"/internal/identity/participation-context/"+c.randomUUID(),{headers:{authorization:"Bearer "+t},signal:AbortSignal.timeout(5000)}))
.then(async r=>process.exit(r.status===404&&(await r.json()).code==="ACCOUNT_NOT_FOUND"?0:1)).catch(()=>process.exit(1))'
reads_participation() { $COMPOSE exec -T "$1" node -e "$PARTY_READ"; }

# identity-service puts the sign-in settings and flow in place at start and stays up if that fails. It writes
# this event only after reading the settings back from the live realm; the last event since its start counts.
sign_in_configured() {
  local since
  since="$(docker inspect -f '{{.State.StartedAt}}' "$($COMPOSE ps -q identity-service)")"
  [[ "$($COMPOSE logs --no-color --since "$since" identity-service 2>&1 | grep -oE 'keycloak_login_flow_(configured|configure_failed)' | tail -1)" == keycloak_login_flow_configured ]]
}

# Without these files Admin sign-in or every Admin command is refused.
for secret in admin_idp_reader_secret admin_idp_singleton_setup_secret kyc_command_client_secret market_command_client_secret config_command_client_secret notification_command_client_secret \
  competition_finance_command_client_secret contract_finance_read_client_secret contract_command_client_secret; do
  check "admin-panel secret $secret" $COMPOSE exec -T admin-panel test -s "/run/vault-admin-secrets/$secret"
done
for service in identity-service opportunity-service competition-service contract-service config-service notification-service; do
  check "$service signing keys" $COMPOSE exec -T "$service" test -s /run/admin-signing-keys/signing-keys.json
done
for service in opportunity-service competition-service contract-service identity-service notification-service; do
  check "$service own identity" $COMPOSE exec -T "$service" test -s /run/service-identity/client_secret
done
for database in identity opportunity competition contract; do check "$database operator tokens" has_table "$database" operator_token_use; done
check "identity migrations" identity_migrated
check "identity-service ready" ready identity-service 3001
check "main sign-in settings and flow" sign_in_configured
check "opportunity-service ready" ready opportunity-service 3002
check "competition-service ready" ready competition-service 3003
check "config-service ready" ready config-service 3007
for database in opportunity competition; do check "$database configuration synchronization" config_synced "$database"; done
for database in opportunity competition config; do check "$database events leave the outbox" events_leave "$database"; done
for service in opportunity-service competition-service contract-service; do check "$service reads the participation context" reads_participation "$service"; done
if HAMSU_ROOT="$ROOT" COMPOSE="$COMPOSE" python3 "$ROOT/infra/scripts/runtime-secrets.py" --verify </dev/null; then echo "postdeploy: OK runtime settings"; else echo "postdeploy: FAIL runtime settings"; failed=1; fi
check "Admin identity login reads only" identity_reader_reads_only
check "admin-panel uses that login and no other" admin_uses_identity_reader
check "Admin audit records cannot be changed" admin_audit_append_only
check "admin-panel works with the restricted database login" admin_uses_runtime_login
if [[ -n "$ADMIN_URL" ]]; then check "Admin sign-in page" http_200 "$ADMIN_URL/login"; fi

# Which identity checks are switched on in Admin. Names only, no call to the provider, never a failure.
PROVIDER='require("@hamsu/shared").loadFinnotechRuntimeConfig().then(c=>c?"settings=complete switched_on="+(Object.keys(c.services).filter(k=>c.services[k]).join(",")||"none"):"settings=incomplete",()=>"settings=unreadable").then(t=>process.stdout.write(t,()=>process.exit()))'
echo "postdeploy: identity_provider $($COMPOSE exec -T identity-service node -e "$PROVIDER" </dev/null 2>/dev/null || echo "settings=unknown")"

# Facts later migrations depend on: counts only.
for table in invoice competition_lock; do
  if has_table competition "$table"; then echo "postdeploy: rows $table=$(sql competition "SELECT count(*) FROM $table")"; fi
done
# Registration once took the country as free text. Such a company cannot be approved until it is corrected.
echo "postdeploy: companies without a country code=$(sql identity "SELECT count(*) FROM organization WHERE country_of_incorporation !~ '^[A-Z]{2}$'" 2>/dev/null || echo unknown)"
[[ "$failed" == 0 ]] || { echo "postdeploy: FAIL" >&2; exit 1; }
echo "postdeploy: PASS"
