# Read-only look: counts of accounts and the state of the containers. Nothing is changed.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
cd /opt/hamsu || exit 1
C="$(bash infra/scripts/compose-files.sh)"
echo "revision: $(grep -m1 '^HAMSU_DEPLOYED_REVISION=' .env | cut -d= -f2 | cut -c1-8)"
q() { timeout 20 $C exec -T "$1" sh -c 'psql -U "$POSTGRES_USER" -d '"$2"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $3" 2>&1 | head -20 | cut -c1-160; }
echo "accounts: $(q postgres identity "SELECT account_category, registration_lifecycle, status, count(*) FROM user_account GROUP BY 1,2,3 ORDER BY 1,2,3" | xargs)"
echo "requests, of them last 24 h: $(q postgres identity "SELECT count(*), count(*) FILTER (WHERE created_at > now() - interval '24 hours') FROM registration_request")"
echo "published legal texts: $(q postgres identity "SELECT count(*) FROM legal_text_version")"
echo "most codes for one mailbox in 24 h: $(q postgres identity "SELECT coalesce(max(n),0) FROM (SELECT count(*) n FROM auth_challenge c JOIN registration_request r USING (registration_request_id) WHERE c.created_at > now() - interval '24 hours' GROUP BY regexp_replace(lower(r.email), '[+][^@]*@', '@')) x")"
echo "containers: $(docker ps -q </dev/null | wc -l) running, $(docker ps -q --filter health=unhealthy </dev/null | wc -l) unhealthy, $(docker ps -q --filter status=restarting </dev/null | wc -l) restarting"
echo "== end"
