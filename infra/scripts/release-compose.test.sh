#!/usr/bin/env bash
# The stage and production overlays: what they render, what they refuse, and both Keycloak servers and
# Redis really started with them. CI or an isolated Linux host; the project and its volumes are disposable.
set -euo pipefail
cd "$(dirname "$0")/../.."
P="hamsu-relcfg-$$"
DIR=$(mktemp -d)
trap 'compose stage down -v --remove-orphans >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
IMAGE=postgres:16.16-alpine@sha256:a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae
FAIL=0
random() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
{ echo "HAMSU_POSTGRES_MAIN_IMAGE=$IMAGE"; echo "HAMSU_POSTGRES_ADMIN_IMAGE=$IMAGE"
  for name in $(sed -nE 's/^  - \$\{([A-Z_]+):\?\}$/\1/p' docker-compose.stage.yml); do
    case "$name" in
      PUBLIC_APP_URL|PWA_ORIGIN|KEYCLOAK_PUBLIC_BASE_URL) echo "$name=https://main.example.com" ;;
      KEYCLOAK_ISSUER) echo "$name=https://main.example.com/realms/hamsu-main" ;;
      OIDC_REDIRECT_URI) echo "$name=https://main.example.com/api/v1/auth/oidc/callback" ;;
      ADMIN_PANEL_ORIGIN) echo "$name=https://admin.example.com" ;;
      ADMIN_PUBLIC_HOST) echo "$name=admin.example.com" ;;
      *) echo "$name=$(random)" ;;
    esac
  done; } >"$DIR/env"
mkdir -p infra/secrets
sed -n 's/^POSTGRES_PASSWORD=//p' "$DIR/env" | tr -d '\n' >infra/secrets/postgres_password
sed -n 's/^POSTGRES_ADMIN_PASSWORD=//p' "$DIR/env" | tr -d '\n' >infra/secrets/postgres_admin_password
chmod 644 infra/secrets/postgres_password infra/secrets/postgres_admin_password # read by the server as another user

ENV_FILE="$DIR/env"
compose() { # dev, stage, prod or only-prod, then a Compose command
  local files=(-f docker-compose.dev.yml -f docker-compose.vault.yml)
  case "$1" in stage) files+=(-f docker-compose.stage.yml) ;; prod) files+=(-f docker-compose.stage.yml -f docker-compose.prod.yml) ;; only-prod) files+=(-f docker-compose.prod.yml) ;; esac
  docker compose -p "$P" --env-file "$ENV_FILE" "${files[@]}" "${@:2}"; }
render() { compose "$1" --profile '*' config --format json; }
pass() { if "${@:2}" >"$DIR/out" 2>&1; then echo "PASS $1"; else echo "FAIL $1"; cat "$DIR/out"; FAIL=1; fi; }
refused() { if "${@:3}" >"$DIR/out" 2>&1; then echo "FAIL $1: accepted"; FAIL=1; elif grep -qF "$2" "$DIR/out"; then echo "PASS $1"; else echo "FAIL $1"; cat "$DIR/out"; FAIL=1; fi; }
check() { render "$1" | python3 infra/security/check-release-compose.py "$2"; }

for target in stage prod; do
  pass "$target is fit" check "$target" "$target"
  render "$target" >"$DIR/$target.json"
  pass "$target publishes only the accepted ports" python3 infra/scripts/network-hardening-ports.py dev <"$DIR/$target.json"
  pass "$target keeps every financial capability off" python3 infra/security/check-financial-switches.py --source . <"$DIR/$target.json"
done
refused "the development stack" "development sign-in is not switched off" check dev stage
refused "production without the stage file" "not in production mode" check only-prod prod
refused "the stage stack as production" "HAMSU_APP_ENV is not production" check stage prod
second_copy() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1])); c["services"][sys.argv[2]]["deploy"]["replicas"] = 2; print(json.dumps(c))' "$DIR/prod.json" "$1" | python3 infra/security/check-release-compose.py prod; }
for name in opportunity-service competition-service contract-service; do
  refused "a second copy of $name in production" "$name: does not run 1 time(s)" second_copy "$name"
done
switched_on() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1]))
for pair in sys.argv[2:]:
    service, name = pair.split(":"); assert c["services"][service]["environment"][name] == "false", name
    c["services"][service]["environment"][name] = "true"
print(json.dumps(c))' "$DIR/stage.json" "$@" | python3 infra/security/check-release-compose.py stage; }
cut_short() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1])); del c["services"][sys.argv[2]]["stop_grace_period"]; print(json.dumps(c))' "$DIR/stage.json" "$1" | python3 infra/security/check-release-compose.py stage; }
for name in identity-service opportunity-service competition-service contract-service audit-service; do
  refused "$name without its stop grace period" "$name: has no stop grace period of 30 s" cut_short "$name"
done
# One setting of a rendered file changed, or taken out without a value; then the check.
setting() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1])); service, name = sys.argv[2].split(":"); values = c["services"][service]["environment"]; assert name in values, name
values.pop(name) if len(sys.argv) < 4 else values.update({name: sys.argv[3]}); print(json.dumps(c))' "$DIR/$1.json" "${@:2}" | python3 infra/security/check-release-compose.py "$1"; }
# The switches for stage alone: the word that opens each there is refused in production, any other on both.
for entry in identity-service:SYNTHETIC_PARTICIPATION_ENABLED=true identity-service:FEE_DEBT_SYNC_ENABLED=comparison \
  identity-service:IDENTITY_TEST_WINDOW_ENABLED=true \
  opportunity-service:STAGE_OPPORTUNITY_REVIEW_ENABLED=true admin-panel:STAGE_OPPORTUNITY_REVIEW_ENABLED=true opportunity-service:DEAD_LETTER_REPLAY_ENABLED=true \
  competition-service:DEAD_LETTER_REPLAY_ENABLED=true \
  competition-service:PARTY_RESTRICTION_SYNC_ENABLED=true \
  identity-service:RESULT_CONFIRMATION_SMS_ENABLED=true notification-service:NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED=true; do
  switch=${entry%=*} word=${entry#*=} name=${entry#*:}; name=${name%=*}
  # These open only beside both event consumers, the decision in both services together, and an identity check
  # never beside test accounts: tested below.
  [[ "$name" =~ ^(SYNTHETIC_PARTICIPATION|STAGE_OPPORTUNITY_REVIEW|IDENTITY_TEST_WINDOW)_ENABLED$ ]] || pass "$switch opened on stage" setting stage "$switch" "$word"
  refused "$switch opened in production" "$name is missing or holds" setting prod "$switch" "$word"
  for target in stage prod; do
    refused "$switch missing on $target" "$name is missing or holds" setting "$target" "$switch"
    refused "$switch with another word on $target" "$name is missing or holds" setting "$target" "$switch" TRUE
  done
done
refused "the fee-debt consumer on stage" "FEE_DEBT_SYNC_ENABLED is missing or holds" setting stage identity-service:FEE_DEBT_SYNC_ENABLED true
for name in identity-service opportunity-service competition-service contract-service; do
  refused "$name that does not know it is on stage" "$name: HAMSU_APP_ENV is not stage" setting stage "$name:HAMSU_APP_ENV"
  refused "$name that takes stage for development" "$name: HAMSU_APP_ENV is not stage" setting stage "$name:HAMSU_APP_ENV" development
  refused "$name that does not know it is in production" "$name: HAMSU_APP_ENV is not production" setting prod "$name:HAMSU_APP_ENV"
done
# The clients of the financial calls: exactly the named ones on stage, none in production.
for entry in competition-service:COMPETITION_INVOICE_READ_AUDIENCE=hamsu-competition-invoice-read competition-service:COMPETITION_INVOICE_READ_CLIENTS=svc-contract-service \
  {competition-service,admin-panel}:COMPETITION_FINANCE_COMMAND_CLIENT_ID=hamsu-admin-competition-finance-command \
  {competition-service,admin-panel}:COMPETITION_FINANCE_COMMAND_AUDIENCE=hamsu-competition-finance-command \
  {contract-service,admin-panel}:CONTRACT_FINANCE_READ_CLIENT_ID=hamsu-admin-contract-finance-read \
  {contract-service,admin-panel}:CONTRACT_FINANCE_READ_AUDIENCE=hamsu-contract-finance-read \
  {contract-service,admin-panel}:CONTRACT_COMMAND_CLIENT_ID=hamsu-admin-contract-command \
  {contract-service,admin-panel}:CONTRACT_COMMAND_AUDIENCE=hamsu-contract-command; do
  key=${entry%=*}
  pass "$key as named on stage" setting stage "$key" "${entry#*=}"
  refused "$key of another name on stage" "${key#*:} does not hold what stage requires" setting stage "$key" hamsu-marketplace-command
  refused "$key missing on stage" "${key#*:} does not hold what stage requires" setting stage "$key"
  refused "$key in production" "${key#*:} does not hold what prod requires" setting prod "$key" "${entry#*=}"
done
# The event consumers (TD-004): off, or the one approved value, and that on stage only and with the replay of dead letters.
consumer() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1]))["services"]; c[sys.argv[2]]["environment"].update(EVENT_DEDUP_TTL_SECONDS="604800", DEAD_LETTER_REPLAY_ENABLED=sys.argv[3])
print(json.dumps({"services": c}))' "$DIR/stage.json" "$1" "$2" | python3 infra/security/check-release-compose.py stage; }
for name in opportunity-service competition-service; do
  key="$name:EVENT_DEDUP_TTL_SECONDS"
  pass "$name with the approved retention on stage" consumer "$name" true
  refused "$name that consumes without the replay of dead letters" "$name: runs its event consumer without DEAD_LETTER_REPLAY_ENABLED" consumer "$name" false
  refused "$name with another retention on stage" "$name: EVENT_DEDUP_TTL_SECONDS is missing or holds" setting stage "$key" 600
  refused "$name with the retention in production" "$name: EVENT_DEDUP_TTL_SECONDS is missing or holds" setting prod "$key" 604800
  refused "$name without the setting" "$name: EVENT_DEDUP_TTL_SECONDS is missing or holds" setting stage "$key"
done
both() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1]))["services"]; c["identity-service"]["environment"]["SYNTHETIC_PARTICIPATION_ENABLED"] = "true"
for name in ("competition-service", "opportunity-service"): c[name]["environment"].update(EVENT_DEDUP_TTL_SECONDS="604800" if name in sys.argv[3:] else "", DEAD_LETTER_REPLAY_ENABLED="true")
c[sys.argv[3] if len(sys.argv) > 3 else "competition-service"].setdefault("deploy", {})["replicas"] = int(sys.argv[2]); print(json.dumps({"services": c}))' "$DIR/stage.json" "$@" | python3 infra/security/check-release-compose.py stage; }
pass "both consumers, each once, while test accounts take part (TD-006)" both 1 competition-service opportunity-service
for name in competition-service opportunity-service; do
  refused "test accounts take part while only $name consumes" "SYNTHETIC_PARTICIPATION_ENABLED is on without both event consumers" both 1 "$name"
done
refused "test accounts take part while nothing consumes" "SYNTHETIC_PARTICIPATION_ENABLED is on without both event consumers" both 1
refused "a second competition-service beside it" "competition-service: does not run 1 time(s)" both 2 competition-service opportunity-service
refused "a second opportunity-service beside it" "opportunity-service: does not run 1 time(s)" both 2 opportunity-service competition-service
window() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1]))["services"]; c["identity-service"]["environment"].update(SYNTHETIC_PARTICIPATION_ENABLED=sys.argv[2], IDENTITY_TEST_WINDOW_ENABLED="true")
print(json.dumps({"services": c}))' "$DIR/stage.json" "$1" | python3 infra/security/check-release-compose.py stage; }
refused "an identity check beside open test accounts" "IDENTITY_TEST_WINDOW_ENABLED is on while participation is open" window true
pass "an identity check while no test account takes part" window false
# Both or neither, so that closing them needs no change here.
pass "stage holds the test accounts and the comparison of fee debts together (D-362)" python3 -c '
import json, sys
identity = json.load(open(sys.argv[1]))["services"]["identity-service"]["environment"]
assert (identity["SYNTHETIC_PARTICIPATION_ENABLED"], identity["FEE_DEBT_SYNC_ENABLED"]) in (("true", "comparison"), ("false", "false"))' "$DIR/stage.json"
# The decision on publishing (D-362 item 1): the service's word, the panel's word, then the services that consume.
review() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1]))["services"]; c["identity-service"]["environment"]["SYNTHETIC_PARTICIPATION_ENABLED"] = "false"
for name, word in zip(("opportunity-service", "admin-panel"), sys.argv[2:4]): c[name]["environment"]["STAGE_OPPORTUNITY_REVIEW_ENABLED"] = word
for name in ("competition-service", "opportunity-service"): c[name]["environment"]["EVENT_DEDUP_TTL_SECONDS"] = "604800" if name in sys.argv[4:] else ""
print(json.dumps({"services": c}))' "$DIR/stage.json" "$@" | python3 infra/security/check-release-compose.py stage; }
pass "the decision on publishing beside both consumers" review true true competition-service opportunity-service
pass "the decision on publishing closed in both" review false false competition-service opportunity-service
pass "the decision on publishing closed, and nothing consumes" review false false
refused "the decision in the service alone" "differs from the one of opportunity-service" review true false competition-service opportunity-service
refused "the decision in the panel alone" "differs from the one of opportunity-service" review false true competition-service opportunity-service
refused "the decision on publishing with one consumer" "STAGE_OPPORTUNITY_REVIEW_ENABLED is on without both event consumers" review true true competition-service
refused "the decision on publishing while nothing consumes" "STAGE_OPPORTUNITY_REVIEW_ENABLED is on without both event consumers" review true true
# Literals: a host variable changes none of them, and the development file holds them all off.
for target in dev stage prod; do
  render "$target" >"$DIR/plain.json"
  SYNTHETIC_PARTICIPATION_ENABLED=host IDENTITY_TEST_WINDOW_ENABLED=host FEE_DEBT_SYNC_ENABLED=host STAGE_OPPORTUNITY_REVIEW_ENABLED=host DEAD_LETTER_REPLAY_ENABLED=host PARTY_RESTRICTION_SYNC_ENABLED=host EVENT_DEDUP_TTL_SECONDS=604800 render "$target" >"$DIR/host.json"
  pass "the host changes no switch on $target" python3 -c '
import json, sys
plain, host = ([json.load(open(path))["services"][name]["environment"][key] for name, key in
                (("identity-service", "SYNTHETIC_PARTICIPATION_ENABLED"), ("identity-service", "IDENTITY_TEST_WINDOW_ENABLED"), ("identity-service", "FEE_DEBT_SYNC_ENABLED"),
                 ("opportunity-service", "STAGE_OPPORTUNITY_REVIEW_ENABLED"), ("admin-panel", "STAGE_OPPORTUNITY_REVIEW_ENABLED"),
                 ("opportunity-service", "DEAD_LETTER_REPLAY_ENABLED"), ("competition-service", "DEAD_LETTER_REPLAY_ENABLED"),
                 ("competition-service", "PARTY_RESTRICTION_SYNC_ENABLED"),
                 ("opportunity-service", "EVENT_DEDUP_TTL_SECONDS"), ("competition-service", "EVENT_DEDUP_TTL_SECONDS"))] for path in sys.argv[1:3])
assert plain == host
assert sys.argv[3] != "dev" or set(plain) == {"false", ""}' "$DIR/plain.json" "$DIR/host.json" "$target"
done
# The queue alert runs on stage alone, with the image of notification-service and no secret but the mail password.
{ cat "$DIR/env"; echo OPS_ALERT_EMAIL=ops@example.test; } >"$DIR/changed"; ENV_FILE="$DIR/changed"
pass "the queue alert exists on stage only" python3 -c '
import json, sys
dev, stage, prod = (json.load(open(path))["services"].get("queue-monitor") for path in sys.argv[1:4])
assert dev is None
assert stage["environment"]["OPS_ALERT_EMAIL"] == "ops@example.test" and not stage.get("profiles") and not stage.get("ports")
assert stage["read_only"] and stage["cap_drop"] == ["ALL"]
assert sorted(v["source"] for v in stage["volumes"] if v["type"] == "volume") == ["hamsu-smtp-secret", "queue-monitor-state"]
assert prod["environment"]["OPS_ALERT_EMAIL"] == "" and prod["profiles"] == ["stage-only"]' <(render dev) <(render stage) <(render prod)
ENV_FILE="$DIR/env"
# The pages of marketplace commands are built for stage only (D-299), whatever the host sets.
for pair in "dev 0" "stage 1" "prod 0"; do
  read -r target expected <<<"$pair"
  NEXT_PUBLIC_MARKET_PREVIEW=$((1 - expected)) render "$target" >"$DIR/pages.json"
  pass "the marketplace command pages on $target are $expected" python3 -c '
import json, sys
assert json.load(open(sys.argv[1]))["services"]["frontend"]["build"]["args"]["NEXT_PUBLIC_MARKET_PREVIEW"] == sys.argv[2]' "$DIR/pages.json" "$expected"
done
command_pages() { python3 -c '
import json, sys
c = json.load(open(sys.argv[1])); c["services"]["frontend"]["build"]["args"]["NEXT_PUBLIC_MARKET_PREVIEW"] = "1"; print(json.dumps(c))' "$DIR/prod.json" | python3 infra/security/check-release-compose.py prod; }
refused "the marketplace command pages in production" "NEXT_PUBLIC_MARKET_PREVIEW is not 0" command_pages
RECORD=contract-service:ALLOCATION_RECORD_CONSUMER_ENABLED
for switch in competition-service:RESULT_CONFIRMATION_ENABLED contract-service:COUNTERPARTY_READ_ENABLED; do
  refused "$switch without the record of the allocation" "${switch#*:} is on without ALLOCATION_RECORD_CONSUMER_ENABLED" switched_on "$switch"
  pass "$switch together with the record" switched_on "$switch" "$RECORD"
done

# Real SMS sending and template publication are on for stage only: Magfa, the access code and the result code in both services, publishing. The caller
# settings of the two services have to name the same realm, client and scope.
for pair in "dev false" "stage true" "prod false"; do
  read -r target expected <<<"$pair"
  pass "real SMS sending and template publication on $target are $expected" python3 -c '
import json, sys
services = json.load(open(sys.argv[1]))["services"]
notification, identity = (services[name]["environment"] for name in ("notification-service", "identity-service"))
for owner, name in ((notification, "MAGFA_SMS_ENABLED"), (notification, "NOTIFICATION_ACCESS_CODE_SMS_ENABLED"), (identity, "ACCESS_CODE_SMS_ENABLED"), (notification, "NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED"), (identity, "RESULT_CONFIRMATION_SMS_ENABLED"), (notification, "TEMPLATE_PUBLICATION_ENABLED"), (notification, "CONTACT_VERIFICATION_ENABLED")):
    assert owner[name] == sys.argv[2], name
for name in ("UNDERTAKING_CODE_SMS_ENABLED", "PARTY_RESTRICTION_EVENTS_ENABLED", "UNDERTAKING_DUE_EVENTS_ENABLED", "IDENTITY_NOTICE_EVENTS_ENABLED", "MALWARE_SCAN_ALERTS_ENABLED"):
    assert identity[name] == "false", name
# The second SMS provider (D-351) is off everywhere until its live gates are met.
assert notification["FINNOTECH_SMS_ENABLED"] == "false", "FINNOTECH_SMS_ENABLED"
assert (identity["RESULT_CONFIRMATION_AUDIENCE"], identity["RESULT_CONFIRMATION_CLIENTS"]) == ("hamsu-result-confirmation", "svc-competition-service"), "RESULT_CONFIRMATION"
assert (identity["ACCOUNT_CONTACT_AUDIENCE"], identity["ACCOUNT_CONTACT_CLIENTS"]) == ("hamsu-account-contact-read", "svc-notification-service"), "ACCOUNT_CONTACT"
assert (identity["PARTY_STANDING_AUDIENCE"], identity["PARTY_STANDING_CLIENTS"]) == ("hamsu-party-standing-read", "svc-competition-service"), "PARTY_STANDING"
assert (identity["PARTY_RESTRICTION_AUDIENCE"], identity["PARTY_RESTRICTION_CLIENTS"]) == ("hamsu-party-restriction-read", "svc-competition-service,svc-opportunity-service"), "PARTY_RESTRICTION"
assert services["competition-service"]["environment"]["ALLOCATION_HOLD_RETRY_SECONDS"] == "300", "ALLOCATION_HOLD_RETRY_SECONDS"
issuer = notification["NOTIFICATION_ACCESS_CODE_OIDC_ISSUER"]
assert identity["SERVICE_TOKEN_URL"] == issuer + "/protocol/openid-connect/token", "SERVICE_TOKEN_URL"
assert notification["NOTIFICATION_ACCESS_CODE_JWKS_URL"] == issuer + "/protocol/openid-connect/certs", "NOTIFICATION_ACCESS_CODE_JWKS_URL"
assert notification["NOTIFICATION_ACCESS_CODE_CLIENTS"] == identity["SERVICE_CLIENT_ID"], "NOTIFICATION_ACCESS_CODE_CLIENTS"
assert notification["NOTIFICATION_ACCESS_CODE_AUDIENCE"] == "hamsu-notification-sms", "NOTIFICATION_ACCESS_CODE_AUDIENCE"
assert identity["NOTIFICATION_INTERNAL_URL"] == "http://notification-service:" + notification["PORT"], "NOTIFICATION_INTERNAL_URL"
debts = services["competition-service"]["environment"]
assert debts["RESULT_CONFIRMATION_ENABLED"] == "false", "RESULT_CONFIRMATION_ENABLED"
# The copy of the party restrictions runs on stage only, and before identity sends its first event (checked above).
# The stage file alone opens and closes it.
assert debts["PARTY_RESTRICTION_SYNC_ENABLED"] in ("false", sys.argv[2]), "PARTY_RESTRICTION_SYNC_ENABLED"
contract = services["contract-service"]["environment"]
for name in ("ALLOCATION_RECORD_CONSUMER_ENABLED", "COUNTERPARTY_READ_ENABLED"):
    assert contract[name] == "false", name
assert services["audit-service"]["environment"]["AUDIT_RECORD_CONSUMER_ENABLED"] == "false", "AUDIT_RECORD_CONSUMER_ENABLED"
assert services["audit-service"]["environment"]["DATABASE_URL"] == "", "DATABASE_URL of audit-service"
assert (debts["ALLOCATION_DISCLOSURE_READ_AUDIENCE"], debts["ALLOCATION_DISCLOSURE_READ_CLIENTS"]) == ("hamsu-allocation-disclosure-read", contract["SERVICE_CLIENT_ID"]), "ALLOCATION_DISCLOSURE_READ"
assert (debts["ALLOCATION_DISCLOSURE_READ_OIDC_ISSUER"], debts["ALLOCATION_DISCLOSURE_READ_JWKS_URL"]) == (identity["PARTICIPATION_OIDC_ISSUER"], identity["PARTICIPATION_JWKS_URL"]), "ALLOCATION_DISCLOSURE_READ issuer"
assert contract["SERVICE_CLIENT_ID"] in identity["PARTICIPATION_CLIENTS"].split(","), "PARTICIPATION_CLIENTS"
assert contract["SERVICE_TOKEN_URL"] == issuer + "/protocol/openid-connect/token", "SERVICE_TOKEN_URL of contract-service"
assert contract["COMPETITION_INTERNAL_URL"] == "http://competition-service:" + debts["PORT"], "COMPETITION_INTERNAL_URL"
for name in ("IDENTITY_BASE_URL", "IDENTITY_INTERNAL_URL"):
    assert contract[name] == "http://identity-service:" + identity["PORT"], name
assert (debts["FEE_DEBT_READ_AUDIENCE"], debts["FEE_DEBT_READ_CLIENTS"]) == ("hamsu-fee-debt-read", "svc-identity-service"), "FEE_DEBT_READ"
assert (debts["FEE_DEBT_READ_OIDC_ISSUER"], debts["FEE_DEBT_READ_JWKS_URL"]) == (identity["PARTICIPATION_OIDC_ISSUER"], identity["PARTICIPATION_JWKS_URL"]), "FEE_DEBT_READ issuer"
market = services["opportunity-service"]["environment"]
assert (market["DOCUMENT_SCAN_READ_AUDIENCE"], market["DOCUMENT_SCAN_READ_CLIENTS"]) == ("hamsu-document-scan-read", "svc-identity-service"), "DOCUMENT_SCAN_READ"
assert (market["DOCUMENT_SCAN_READ_OIDC_ISSUER"], market["DOCUMENT_SCAN_READ_JWKS_URL"]) == (identity["PARTICIPATION_OIDC_ISSUER"], identity["PARTICIPATION_JWKS_URL"]), "DOCUMENT_SCAN_READ issuer"
assert identity["OPPORTUNITY_INTERNAL_URL"] == "http://opportunity-service:" + market["PORT"], "OPPORTUNITY_INTERNAL_URL"
' <(render "$target") "$expected"
done

changed() { sed "s|^$1=.*|$1=$2|" "$DIR/env" >"$DIR/changed"; ENV_FILE="$DIR/changed"; }
while read -r name; do
  changed "$name" ""
  if render stage >"$DIR/out" 2>&1; then echo "FAIL $name may be empty"; FAIL=1; elif ! grep -q "$name" "$DIR/out"; then echo "FAIL $name: other reason"; FAIL=1; fi
done < <(sed -nE 's/^  - \$\{([A-Z_]+):\?\}$/\1/p' docker-compose.stage.yml)
echo "DONE every required name was tried empty"
changed REDIS_PASSWORD dev-redis-change-me; refused "a published placeholder" "redis: command holds a published placeholder" check stage stage
{ cat "$DIR/env"; echo REGISTRATION_TEST_MAILBOXES=test-box@example.test,dev_box@example.test; } >"$DIR/changed"; ENV_FILE="$DIR/changed"
pass "the address of a test mailbox is no placeholder" check stage stage
changed PUBLIC_APP_URL http://main.example.com; refused "a public address without HTTPS" "PUBLIC_APP_URL is not an HTTPS address" check stage stage
{ cat "$DIR/env"; echo ADMIN_OIDC_ISSUER=https://admin.example.com/realms/hamsu-admin; } >"$DIR/changed"
refused "a public address for the Admin identity server" "ADMIN_OIDC_ISSUER is not the internal address" check stage stage
ENV_FILE="$DIR/env"

# Both identity servers in production mode, with an empty database and the realm import.
for service in keycloak keycloak-admin; do docker pull -q "$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["services"][sys.argv[2]]["image"])' "$DIR/stage.json" "$service")" >/dev/null; done
docker pull -q "$IMAGE" >/dev/null
compose stage up -d postgres postgres-admin redis keycloak keycloak-admin >"$DIR/out" 2>&1 || { cat "$DIR/out"; exit 1; }
# Arguments: database service that shares a network with the server, server, realm, options for wget.
issuer() { compose stage exec -T "$1" wget -q -O - "${@:4}" "http://$2:8080/realms/$3/.well-known/openid-configuration" </dev/null 2>/dev/null | python3 -c 'import json, sys; print(json.load(sys.stdin)["issuer"])' 2>/dev/null; }
is() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected $2, got ${3:-nothing}"; FAIL=1; fi; }
for pair in "postgres keycloak hamsu-main" "postgres-admin keycloak-admin hamsu-admin"; do
  read -r from server realm <<<"$pair"
  for _ in $(seq 1 60); do [[ -n "$(issuer $pair)" ]] && break; sleep 3; done
  is "$server serves $realm under the internal name" "http://$server:8080/realms/$realm" "$(issuer $pair)"
  log=$(compose stage logs "$server" 2>&1)
  if grep -q 'Profile prod activated' <<<"$log"; then echo "PASS $server runs in production mode"; else echo "FAIL $server: no production mode"; tail -20 <<<"$log"; FAIL=1; fi
done
# A refused row can hold personal data: the server log names the constraint, never the value.
for pair in "postgres hamsu" "postgres-admin hamsu_admin"; do
  read -r server role <<<"$pair"
  compose stage exec -T "$server" psql -q -U "$role" -d postgres -c 'CREATE TEMP TABLE t (v text CONSTRAINT log_probe_uq UNIQUE)' \
    -c "INSERT INTO t VALUES (concat('refused-', 'value')), (concat('refused-', 'value'))" </dev/null >/dev/null 2>&1 || true
  log=$(compose stage logs "$server" 2>&1)
  is "the log of $server names a refused row without its value" "named silent" \
    "$(grep -q 'violates unique constraint "log_probe_uq"' <<<"$log" && echo named) $(grep -q 'refused-value' <<<"$log" || echo silent)"
done
is "keycloak follows the public name behind the edge" "https://main.example.com/realms/hamsu-main" \
  "$(issuer postgres keycloak hamsu-main --header 'X-Forwarded-Proto: https' --header 'X-Forwarded-Host: main.example.com')"
# A command client of the Admin realm gets its token where the panel asks for it, and the token names the
# issuer that the services compare exactly.
setting() { python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["services"][sys.argv[2]]["environment"][sys.argv[3]])' "$DIR/stage.json" "$1" "$2"; }
secret=$(random)
printf '%s\n' "$secret" | compose stage exec -T keycloak-admin sh -c 'read -r secret; k=/opt/keycloak/bin/kcadm.sh
  KC_CLI_PASSWORD="$KEYCLOAK_ADMIN_PASSWORD" $k config credentials --config /tmp/t --server http://localhost:8080 --realm master --user admin </dev/null
  $k create clients --config /tmp/t -r hamsu-admin -s clientId=test-command -s serviceAccountsEnabled=true -s publicClient=false -s "secret=$secret"' >"$DIR/out" 2>&1 || cat "$DIR/out"
token_issuer=$(compose stage exec -T postgres-admin wget -q -O - --post-data "grant_type=client_credentials&client_id=test-command&client_secret=$secret" \
  "$(setting admin-panel ADMIN_OIDC_ISSUER)/protocol/openid-connect/token" </dev/null 2>/dev/null | python3 -c '
import base64, json, sys
part = json.load(sys.stdin)["access_token"].split(".")[1]
print(json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))["iss"])' 2>/dev/null || true)
for service in identity-service opportunity-service competition-service config-service; do
  is "$service accepts the issuer of an Admin command token" "$(setting "$service" ADMIN_OIDC_ISSUER)" "$token_issuer"
done
# A release may replace the database under the Admin identity server. The step of the release that follows
# is run as it is written; then the first token request has to succeed, because the bootstrap asks once.
token() { compose stage exec -T postgres-admin wget -q -O /dev/null --post-data "grant_type=client_credentials&client_id=test-command&client_secret=$secret" \
  "http://keycloak-admin:8080/realms/hamsu-admin/protocol/openid-connect/token" </dev/null 2>&1 && echo token; }
is "a token before the database is replaced" token "$(token)"
compose stage up -d --force-recreate --no-deps --wait --wait-timeout 120 postgres-admin >"$DIR/out" 2>&1 || cat "$DIR/out"
echo "NOTE a server that stays up answers: $(token | tail -1)"
step=$(sed -nE 's/^ +\$COMPOSE (up -d .*keycloak-admin)$/\1/p' .github/workflows/deploy-vps.yml | tail -1)
is "the release starts the Admin identity server anew after its database" "up -d --force-recreate --no-deps keycloak-admin" "$step"
compose stage $step >"$DIR/out" 2>&1 || cat "$DIR/out"
for _ in $(seq 1 60); do [[ -n "$(issuer postgres-admin keycloak-admin hamsu-admin)" ]] && break; sleep 3; done
is "the first token request after the release step" token "$(token)"
exit "$FAIL"
