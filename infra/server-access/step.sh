# Can this host fetch the scanner's signatures with the official updater? Smallest database only, in a container that is removed afterwards.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
IMG=clamav/clamav:1.5.5_base@sha256:ee425afd8686954aa1cb6588d92d38ede7b26323e8a1c16b4a9fa1d05032463a
CONF='mkdir /tmp/db; printf "DatabaseDirectory /tmp/db\nDatabaseMirror database.clamav.net\nMaxAttempts 1\nForeground yes\n" >/tmp/f.conf'
RUN='freshclam --version; freshclam --config-file=/tmp/f.conf --stdout --verbose --update-db=bytecode 2>&1 | grep -vE "^\* (  |ALPN|\[HTTP|SSL|Server cert| )" | tail -25; echo "files:"; ls -l /tmp/db | tail -3'
echo "-- the same updater from the distribution's packages"
A="$(docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' </dev/null | grep -iE 'redis|alpine' | head -1)"; echo "base: ${A% *}"
timeout 150 docker run --rm --name hamsu-look-signatures --memory 512m --user root --tmpfs /tmp:size=64m,mode=1777 --entrypoint sh "${A##* }" -c "apk add -q --no-cache freshclam >/dev/null 2>&1; echo \"package exit \$?\"; $CONF; chown -R clamav /tmp/db; $RUN" </dev/null 2>&1 | cut -c1-240 | tail -40
echo "left: $(docker ps -aq --filter name=hamsu-look-signatures </dev/null | wc -l)"
echo "== end"
