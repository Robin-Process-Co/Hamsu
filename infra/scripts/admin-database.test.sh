#!/usr/bin/env bash
# admin-database-provision.sh against a disposable PostgreSQL, tested through a real login of the role:
# the Admin panel does its work with it and cannot change or delete an audit record.
# CI or an isolated Linux host; needs the dependencies of admin/ for the program of postdeploy-verify.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
P="hamsu-admin-db-$$"
DIR=$(mktemp -d)
trap 'docker rm -f "$P" >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
docker run -d --name "$P" -p 127.0.0.1::5432 -e POSTGRES_USER=root_ci -e POSTGRES_PASSWORD=root-ci -e POSTGRES_DB=admin \
  postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae >/dev/null
for _ in $(seq 1 60); do docker exec "$P" psql -h 127.0.0.1 -U root_ci -d admin -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done
root() { docker exec -i "$P" psql -U root_ci -d admin -v ON_ERROR_STOP=1 -qAt "$@"; }
FAIL=0
ok() { echo "PASS $1"; }
bad() { echo "FAIL $1"; FAIL=1; }

# An existing database: the table as the panel created it, one record, and the trigger that is replaced.
root <<'SQL'
CREATE DATABASE keycloak_admin;
CREATE TABLE admin_panel_audit (panel_audit_id UUID PRIMARY KEY, timestamp TIMESTAMPTZ NOT NULL, admin_actor_id TEXT NOT NULL, action TEXT NOT NULL,
  target_resource_id TEXT NULL, ip_address TEXT NULL, status TEXT NOT NULL, detail JSONB NULL);
INSERT INTO admin_panel_audit VALUES (gen_random_uuid(), now(), 'before', 'before.release', NULL, NULL, 'success', NULL);
SQL

# Vault as one file. Called as: env VAULT_TOKEN=... vault kv get|put ...
cat >"$DIR/vault" <<'V'
#!/usr/bin/env bash
file="$(dirname "$0")/url"
case "$5" in
  get) [[ -s "$file" ]] && cat "$file" ;;
  put) [[ ! -e "$(dirname "$0")/sealed" ]] && cat >"$file" ;;
  *) exit 9 ;;
esac
V
export VAULT_TOKEN=token-ci VAULT_EXEC="bash $DIR/vault" ADMIN_PG_EXEC="docker exec -i $P" ADMIN_PG_USER=root_ci
provision() { bash "$ROOT/infra/scripts/admin-database-provision.sh" "$@" >>"$DIR/log" 2>&1; }
password() { sed -E 's|^postgres://hamsu_admin_runtime:([0-9a-f]{64})@postgres-admin:5432/admin$|\1|' "$DIR/url"; }
# Not over loopback: the image lets everybody in there without a password.
IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$P")
as_panel() { docker exec -e PGPASSWORD="${PANEL_PASSWORD:-$(password)}" "$P" psql -h "$IP" -U hamsu_admin_runtime -d "${DB:-admin}" -v ON_ERROR_STOP=1 -qAt -c "$1" 2>&1; }

provision || { cat "$DIR/log"; bad "first run"; exit 1; }
first=$(password)
[[ "$first" =~ ^[0-9a-f]{64}$ ]] && ok "a random password is in Vault" || bad "password in Vault"
root -c "CREATE FUNCTION admin_config_draft_event_append_only() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'" \
  -c "CREATE TRIGGER admin_config_draft_event_append_only_trg BEFORE UPDATE OR DELETE ON admin_config_draft_event FOR EACH ROW EXECUTE FUNCTION admin_config_draft_event_append_only()"
provision || { cat "$DIR/log"; bad "second run"; }
[[ "$(password)" == "$first" ]] && ok "a second run keeps the password" || bad "a second run changed the password"
[[ "$(root -c "SELECT count(*) FROM pg_trigger WHERE tgname = 'admin_config_draft_event_append_only_trg'")" == 0 ]] && ok "the earlier trigger is replaced" || bad "the earlier trigger is left"
[[ "$(root -c "SELECT count(*) FROM admin_panel_audit WHERE action = 'before.release'")" == 1 ]] && ok "earlier records are kept" || bad "an earlier record is lost"

allowed() { local out; if out=$(as_panel "$2"); then ok "$1"; else bad "$1: $out"; fi; }
denied() { # name, statement, message
  local out; if out=$(as_panel "$2"); then bad "$1: accepted"; elif grep -qE "${3:-permission denied|must be owner}" <<<"$out"; then ok "$1"; else bad "$1: $out"; fi; }
AUDIT="INSERT INTO admin_panel_audit VALUES (gen_random_uuid(), now(), 'a', 'b', NULL, NULL, 'success', NULL)"
allowed "an audit record can be added" "$AUDIT"
allowed "audit records can be read" "SELECT count(*) FROM admin_panel_audit"
denied "no change of an audit record" "UPDATE admin_panel_audit SET status = 'x'"
denied "no change through a conflict" "$AUDIT ON CONFLICT (panel_audit_id) DO UPDATE SET status = 'x'"
denied "no deletion of an audit record" "DELETE FROM admin_panel_audit"
denied "no emptying of the audit" "TRUNCATE admin_panel_audit"
denied "no trigger change" "ALTER TABLE admin_panel_audit DISABLE TRIGGER ALL"
denied "no replaced trigger function" "CREATE OR REPLACE FUNCTION admin_append_only() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'"
denied "no removal of the table" "DROP TABLE admin_panel_audit"
denied "no way around the triggers" "SET session_replication_role = replica"
GRANT="INSERT INTO admin_permission_grant VALUES ('00000000-0000-4000-8000-000000000001', 'someone', 'k', 'root', now(), NULL)"
allowed "a permission grant can be added" "$GRANT"
allowed "a permission grant can be ended" "UPDATE admin_permission_grant SET revoked_at = now() WHERE permission_key = 'k'"
denied "no change of who got which permission" "UPDATE admin_permission_grant SET permission_key = 'other'"
denied "no deletion of a permission grant" "DELETE FROM admin_permission_grant"
denied "no deletion of a session" "DELETE FROM admin_auth_session"
allowed "the first administrator can be locked for a change" "SELECT 1 FROM admin_super_admin_singleton FOR UPDATE"
DRAFT=00000000-0000-4000-8000-000000000002
allowed "a draft and its records can be written" "INSERT INTO admin_config_draft VALUES ('$DRAFT', 'k', '{}', 'draft', 'a', now(), now(), NULL, 1, '[]', 0, NULL);
  INSERT INTO admin_config_approval VALUES (gen_random_uuid(), '$DRAFT', 'b', 'approved', NULL, now(), 1);
  INSERT INTO admin_config_draft_event (event_id, draft_id, draft_revision, action, admin_actor_id) VALUES (gen_random_uuid(), '$DRAFT', 1, 'create', 'a')"
denied "no change of an approval" "UPDATE admin_config_approval SET decision = 'rejected'"
denied "no change of a draft record" "UPDATE admin_config_draft_event SET action = 'x'"
denied "no new table" "CREATE TABLE mine (id INT)"
denied "no new role" "CREATE ROLE mine"
DB=keycloak_admin denied "no way into the identity provider's database" "SELECT 1"
for table in admin_panel_audit admin_config_approval admin_config_draft_event; do
  for change in "UPDATE $table SET admin_actor_id = 'x'" "DELETE FROM $table" "TRUNCATE $table"; do
    [[ "$table" == admin_config_approval ]] && change=${change/admin_actor_id/approver_admin_actor_id}
    if out=$(root -c "$change" 2>&1); then bad "the owner could: $change"; elif grep -q "$table is append-only" <<<"$out"; then ok "the owner is refused: ${change%% SET*}"; else bad "$change: $out"; fi
  done
done

# The check that every deployment runs: true as provisioned, false after any widening.
verdict() { root -v "runtime_role=${1:-hamsu_admin_runtime}" <"$ROOT/infra/postgres/admin-runtime-role-check.sql"; }
expect() { if [[ "$(verdict)" == "$2" ]]; then ok "check: $1"; else bad "check: $1"; fi; }
widened() { root -c "$2"; expect "$1" f; root -c "$3"; expect "$1, taken back" t; }
R=hamsu_admin_runtime
expect "the provisioned login" t
widened "a changeable audit column" "GRANT UPDATE (status) ON admin_panel_audit TO $R" "REVOKE UPDATE (status) ON admin_panel_audit FROM $R"
widened "a deletable session" "GRANT DELETE ON admin_auth_session TO $R" "REVOKE DELETE ON admin_auth_session FROM $R"
widened "a changeable permission grant" "GRANT UPDATE ON admin_permission_grant TO $R" "REVOKE UPDATE ON admin_permission_grant FROM $R; GRANT UPDATE (revoked_at) ON admin_permission_grant TO $R"
widened "a deletion right for everyone" "GRANT DELETE ON admin_panel_audit TO PUBLIC" "REVOKE DELETE ON admin_panel_audit FROM PUBLIC"
widened "a superuser" "ALTER ROLE $R SUPERUSER" "ALTER ROLE $R NOSUPERUSER"
widened "a membership" "CREATE ROLE others_ci; GRANT others_ci TO $R" "REVOKE others_ci FROM $R"
widened "a disabled trigger" "ALTER TABLE admin_panel_audit DISABLE TRIGGER admin_append_only_trg" "ALTER TABLE admin_panel_audit ENABLE TRIGGER admin_append_only_trg"
widened "a trigger that misses deletions" "CREATE OR REPLACE TRIGGER admin_append_only_trg BEFORE UPDATE ON admin_panel_audit FOR EACH STATEMENT EXECUTE FUNCTION admin_append_only()" \
  "CREATE OR REPLACE TRIGGER admin_append_only_trg BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_panel_audit FOR EACH STATEMENT EXECUTE FUNCTION admin_append_only()"
body=$(root -c "SELECT pg_get_functiondef('admin_append_only()'::regprocedure)")
widened "an emptied trigger function" "CREATE OR REPLACE FUNCTION admin_append_only() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'" "$body"
widened "an audit that cannot be written" "REVOKE INSERT ON admin_panel_audit FROM $R" "GRANT INSERT ON admin_panel_audit TO $R"
widened "a way into the identity provider's database" "GRANT CONNECT ON DATABASE keycloak_admin TO $R" "REVOKE CONNECT ON DATABASE keycloak_admin FROM $R"
[[ "$(verdict nobody_ci)" == f ]] && ok "check: a missing login" || bad "check: a missing login passes"
root -c "GRANT UPDATE (status) ON admin_panel_audit TO $R"
provision && [[ "$(verdict)" == t ]] && ok "a release takes a wider right back" || bad "a wider right survives a release"

# What the panel's container holds: the very program of postdeploy-verify.sh.
program=$(sed -n "/^ADMIN_DATABASE='/,/'\$/p" "$ROOT/infra/scripts/postdeploy-verify.sh" | sed "1s/^ADMIN_DATABASE='//; \$s/'\$//")
address="$(docker port "$P" 5432/tcp | head -1)/admin"
uses() { # name, expected exit code, address in the file, further environment
  printf '%s\n' "$3" >"$DIR/login"; local rc=0
  (cd "$ROOT/admin" && env -u ADMIN_DB_URL ADMIN_DB_URL_FILE="$DIR/login" "${@:4}" node -e "$program") >/dev/null 2>&1 || rc=1
  if [[ "$rc" == "$2" ]]; then ok "login: $1"; else bad "login: $1"; fi; }
uses "the restricted login" 0 "postgres://$R:$first@$address"
uses "the owner in the file" 1 "postgres://root_ci:root-ci@$address"
uses "the owner in the variable" 1 "postgres://$R:$first@$address" ADMIN_DB_URL="postgres://root_ci:root-ci@$address"
uses "an old password" 1 "postgres://$R:old@$address"
uses "an empty file" 1 ""

provision --rotate && [[ "$(password)" != "$first" ]] && ok "rotation stores another password" || bad "rotation"
allowed "the new password works" "SELECT 1"
PANEL_PASSWORD=$first denied "the previous password is refused" "SELECT 1" "password authentication failed"
touch "$DIR/sealed"
if provision --rotate; then bad "a password that Vault did not take is reported as success"; else ok "a password that Vault did not take is an error"; fi
rm "$DIR/sealed"
allowed "the login still works after that" "SELECT 1"
root -c "ALTER ROLE $R PASSWORD 'something-else'"
denied "a password that differs from Vault" "SELECT 1" "password authentication failed"
provision || { cat "$DIR/log"; bad "a run after a mismatch"; }
allowed "the next release repairs a mismatch" "SELECT 1"
if grep -qE '[0-9a-f]{64}' "$DIR/log"; then bad "a password was printed"; else ok "no password was printed"; fi
exit "$FAIL"
