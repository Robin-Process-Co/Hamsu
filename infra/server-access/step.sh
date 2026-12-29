# Read-only look: what a recovery set needs on this host. States, names and sizes only; no content.
set -uo pipefail
export LC_ALL=C
cd /opt/hamsu
date -u '+now %F %T'
echo "-- file store"
echo "containers: $(docker ps -a --format '{{.Names}} {{.State}}' | grep -i minio | xargs)"
echo "volumes: $(docker volume ls -q | grep -i minio | xargs)"
echo "-- containers a set needs"
for c in postgres postgres-admin vault identity-service config-service opportunity-service competition-service contract-service notification-service admin-panel keycloak keycloak-admin; do
  docker inspect -f "$c: {{.State.Status}} revision={{index .Config.Labels \"org.opencontainers.image.revision\"}}" "hamsu-dev-$c-1" 2>/dev/null || echo "$c: MISSING"
done
echo "recorded revision: $(sed -n 's/^HAMSU_DEPLOYED_REVISION=\([0-9a-f]\{40\}\)$/\1/p' .env | tail -n1)"
echo "-- settings, present or not"
for p in .env infra/secrets infra/runtime var/nginx var/certbot/conf var/vault/approle var/deploy-target; do [ -e "$p" ] && echo "$p: yes" || echo "$p: MISSING"; done
echo "-- database users and sizes"
for x in "postgres hamsu" "postgres-admin hamsu_admin"; do set -- $x; echo "$1 KiB: $(timeout 20 docker exec "hamsu-dev-$1-1" psql -U "$2" -d postgres -At -c "SELECT sum(pg_database_size(oid))::bigint/1024 FROM pg_database" </dev/null 2>&1 | cut -c1-80)"; done
echo "vault data mount: $(docker inspect -f '{{range .Mounts}}{{.Destination}} {{end}}' hamsu-dev-vault-1)"
echo "tools: $(for t in gpg python3 flock openssl; do command -v $t >/dev/null && echo "$t yes" || echo "$t NO"; done | xargs)"
echo "seconds the last verified copy took: see the release"
echo "== end"
