#!/usr/bin/env bash
# The first Super Admin of a stage host, once (operations-runbooks.md 1.1b). linux-bootstrap.sh runs it.
# It makes a random first password, gives it to admin-idp-bootstrap.sh on standard input and leaves it in
# a file that only root reads. Nothing prints it. The panel asks for a new password and a second factor
# at the first sign-in (D-130), so the file is worthless afterwards; the operator then removes it.
# An existing Super Admin is never touched. Overridable for tests: COMPOSE.
set -euo pipefail
umask 077
ROOT="${HAMSU_ROOT:-/opt/hamsu}"
cd "$ROOT"
[[ "$(cat var/deploy-target 2>/dev/null)" == stage ]] || { echo "first_super_admin: FAIL - for a stage host only" >&2; exit 1; }
COMPOSE="${COMPOSE:-$(HAMSU_ROOT="$ROOT" bash infra/scripts/compose-files.sh)}"
FILE=var/admin-recovery/first-super-admin.txt
NEXT="$FILE.next"
mkdir -p var/admin-recovery
chmod 700 var/admin-recovery

# Written before the account exists. A run that was cut may have set this password already, so it is used again.
kept=1
if [[ ! -s "$NEXT" ]]; then
  kept=0
  password=$(openssl rand -hex 24)
  printf 'user: hamsuadmin\npassword: %s\n' "$password" >"$NEXT"
fi
out=$(sed -n 's/^password: //p' "$NEXT" | $COMPOSE --profile admin-bootstrap run --rm --no-deps -T \
  -e ADMIN_BOOTSTRAP_FIRST_PASSWORD_STDIN=true admin-idp-bootstrap 2>&1) || {
  grep '^admin-idp-bootstrap:' <<<"$out" | tail -1 >&2 || true
  echo "first_super_admin: FAIL - run this script again" >&2
  exit 1
}
if grep -q '^admin-idp-bootstrap: created stage singleton' <<<"$out" || [[ "$kept" == 1 ]]; then
  mv "$NEXT" "$FILE"
  echo "first_super_admin: PASS - created; its first password is in $FILE on the host"
else
  rm "$NEXT"
  echo "first_super_admin: PASS - a Super Admin exists and was not touched"
fi
