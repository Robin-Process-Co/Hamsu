# Read-only: which final checks of the release would already pass. Names and states only.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
date -u '+now %T'
docker ps -a --format '{{.Names}}|{{.Status}}' | sort
ls -d node_modules services/identity-service/node_modules 2>&1 | cut -c1-90
command -v node || echo "no node on the host"
C="$(bash infra/scripts/compose-files.sh)"
id=$($C ps -q identity-service </dev/null); docker inspect -f 'identity image {{.Image}}' "$id"
docker exec "$id" sh -c 'ls -l dist/mail.js | cut -c1-10,30-; test -d /app/node_modules/nodemailer && echo nodemailer-present'
docker ps -a --format '{{.Names}}' | grep -c mailpit
ATTEMPTS=1 timeout 70 bash infra/scripts/postdeploy-verify.sh 2>&1 | cut -c1-160
echo "== end"
