# Read-only look: settings of the identity realms. No account, no secret.
set -uo pipefail
export LC_ALL=C
cd /opt/hamsu
date -u '+now %F %T'
Q="SET default_transaction_read_only = on; SELECT name, 'protected', brute_force_protected, 'failures', failure_factor, 'wait', wait_increment_seconds, 'max wait', max_failure_wait_seconds, 'quick ms', quick_login_check_milli_seconds, 'quick wait', minimum_quick_login_wait_seconds, 'reset', max_delta_time_seconds, 'permanent', permanent_lockout FROM X.realm ORDER BY name"
for p in "postgres hamsu" "postgres-admin hamsu_admin"; do set -- $p
  for d in $(docker exec "hamsu-dev-$1-1" psql -U "$2" -d postgres -At -c "SELECT datname FROM pg_database WHERE NOT datistemplate" </dev/null); do
    s="$(docker exec "hamsu-dev-$1-1" psql -U "$2" -d "$d" -At -c "SELECT table_schema FROM information_schema.tables WHERE table_name = 'realm' LIMIT 1" </dev/null)"
    [ -n "$s" ] || continue
    echo "-- $1 $d"
    docker exec "hamsu-dev-$1-1" psql -U "$2" -d "$d" -qAt -F ' ' -c "SELECT string_agg(column_name, ',') FROM information_schema.columns WHERE table_name = 'realm' AND (column_name LIKE '%brute%' OR column_name LIKE '%fail%' OR column_name LIKE '%lockout%')" </dev/null 2>&1 | cut -c1-300
    docker exec "hamsu-dev-$1-1" psql -U "$2" -d "$d" -qAt -F ' ' -c "SELECT r.name, a.name, a.value FROM $s.realm_attribute a JOIN $s.realm r ON r.id = a.realm_id WHERE a.name ~* 'brute|failure|quick|deltaTime|lockout|temporary' ORDER BY 1, 2" </dev/null 2>&1 | cut -c1-200
  done
done
echo "== end"
