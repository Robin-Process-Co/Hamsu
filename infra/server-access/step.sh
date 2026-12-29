# Read-only look after a release: the main sign-in settings. States and numbers only.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
i="$($C ps -q identity-service 2>/dev/null | head -1)"
docker inspect -f 'identity-service {{.State.Status}} restarts={{.RestartCount}} revision={{index .Config.Labels "org.opencontainers.image.revision"}}' "$i"
since="$(docker inspect -f '{{.State.StartedAt}}' "$i")"
echo "login events since start: $($C logs --no-color --since "$since" identity-service </dev/null 2>&1 | grep -oE 'keycloak_(login_flow_(configured|configure_failed)|forget_failed_sign_ins_failed)' | sort | uniq -c | xargs)"
echo "-- realm values"
q() { docker exec hamsu-dev-postgres-1 psql -U hamsu -d keycloak -qAt -F ' ' -c "$1" </dev/null 2>&1 | cut -c1-200; }
s="$(q "SELECT table_schema FROM information_schema.tables WHERE table_name = 'realm' LIMIT 1")"
q "SET default_transaction_read_only = on; SELECT a.name, a.value FROM $s.realm_attribute a JOIN $s.realm r ON r.id = a.realm_id WHERE r.name = 'hamsu-main' AND a.name ~* 'brute|failure|quick|deltaTime|lockout|waitIncrement' ORDER BY 1"
echo "release marker present: $([ -e var/release-unfinished ] && echo yes || echo no)"
echo "== end"
