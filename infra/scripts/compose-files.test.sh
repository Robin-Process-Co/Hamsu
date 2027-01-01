#!/usr/bin/env bash
# compose-files.sh, and that every script a release runs asks it. Needs no Docker.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR=$(mktemp -d); trap 'rm -rf "$DIR"' EXIT
mkdir "$DIR/var"
MARK="$DIR/var/deploy-target"
FAIL=0
is() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
files() {
  local out
  out=$(HAMSU_ROOT="$DIR" bash "$ROOT/infra/scripts/compose-files.sh" 2>/dev/null) || { echo refused; return; }
  sed "s|$DIR/docker-compose\.||g; s/\.yml//g" <<<"$out"
}

is "a host without the file is development" "docker compose -f dev -f vault" "$(files)"
echo development >"$MARK"; is "development by name" "docker compose -f dev -f vault" "$(files)"
echo stage >"$MARK"; is "stage" "docker compose -f dev -f vault -f stage" "$(files)"
echo production >"$MARK"; is "production" "docker compose -f dev -f vault -f stage -f prod" "$(files)"
for word in "" "Stage" "stage production" "../stage"; do echo "$word" >"$MARK"; is "refused: [$word]" refused "$(files)"; done
rm "$MARK"; ln -s "$DIR/none" "$MARK"; is "refused: a link to nothing" refused "$(files)"
rm "$MARK"; mkdir "$MARK"; is "refused: not a file" refused "$(files)"

rmdir "$MARK"
# The approved public names belong to the environment; production has none yet.
names() { HAMSU_ROOT="$DIR" bash "$ROOT/infra/scripts/compose-files.sh" "$1" 2>/dev/null | sed "s|$DIR/infra/nginx/||" || echo refused; }
is "development names" "main-public.env admin-public.env" "$(names main) $(names admin)"
echo stage >"$MARK"; is "stage names" "main-public.stage.env admin-public.stage.env" "$(names main) $(names admin)"
is "another question is refused" refused "$(names other)"
echo production >"$MARK"; is "production has no names" "refused refused" "$(names main) $(names admin)"
shared=$(cd "$ROOT/infra/nginx" && sed -n 's/^[A-Z]*_PUBLIC_HOST=//p' ./*-public*.env | sort | uniq -d)
is "no name belongs to two environments or planes" "" "$shared"
rm "$MARK"; mkdir "$MARK"

# A caller stops too, shell and Python, before it does anything.
stops() { if HAMSU_ROOT="$DIR" "$@" >/dev/null 2>"$DIR/err"; then echo ran; elif grep -q '^compose-files: FAIL' "$DIR/err"; then echo stopped; else echo "failed otherwise"; fi; }
is "a shell script stops with it" stopped "$(stops env -u COMPOSE bash "$ROOT/infra/scripts/access-inventory.sh")"
is "runtime-secrets.py stops with it" stopped "$(stops env -u COMPOSE python3 "$ROOT/infra/scripts/runtime-secrets.py" --verify)"

# The release workflow, its scripts, those they call, and the renewal job of cron. Left out: compose-files.sh,
# which is the one place that names the files; the rollback of the
# development mail setup, which names the base file alone on purpose; server-report.sh, which is sent to the
# host as text, has no file beside it and starts nothing; postgres-upgrade-gate.py, which gets the command as
# its arguments and names files only in its usage text.
cd "$ROOT"
used=$({ grep -oE 'infra/scripts/[a-z-]+\.(sh|py)' .github/workflows/deploy-vps.yml
  ls infra/scripts/*-provision.sh infra/scripts/vault-smtp-dev-*.sh | grep -vE '\.test\.sh|-rollback\.sh'
  echo infra/scripts/certbot-renewal.sh; echo .github/workflows/deploy-vps.yml; } |
  grep -vE '/(postgres-upgrade-gate\.py|compose-files\.sh)$' | sort -u)
is "neither the workflow nor a script names the files itself" "" "$(xargs grep -lE 'docker compose -f|-f "?[^ ]*docker-compose\.' <<<"$used" || true)"

# deploy-vps goes to a host of the chosen environment only. Its check runs here as it stands in the workflow.
rmdir "$MARK"
guard=$(sed -n '/# host:begin/,/# host:end/p' .github/workflows/deploy-vps.yml | sed "s|/opt/hamsu|$DIR|g")
deploy() { DEPLOY_TARGET="${1-development}" FIRST_START="${2:-false}" bash -euo pipefail -c "$guard" >/dev/null 2>&1 && echo passes || echo refused; }
is "the workflow has the check once" 1 "$(grep -c '# host:begin' .github/workflows/deploy-vps.yml)"
is "a release to a host without the file" passes "$(deploy)"
echo development >"$MARK"; is "a release to a development host" passes "$(deploy)"
for word in stage production ""; do echo "$word" >"$MARK"; is "a release to a host named [$word]" refused "$(deploy)"; done
rm "$MARK"; ln -s "$DIR/none" "$MARK"; is "a release to a host with a broken file" refused "$(deploy)"
is "a stage release to it" refused "$(deploy stage true)"
rm "$MARK"; is "a stage release to a host without the file" refused "$(deploy stage)"
is "a first start on a host that has the application" refused "$(deploy stage true)"
is "and it got no name" "" "$(ls "$DIR/var")"
echo development >"$MARK"; is "a stage release to a development host" refused "$(deploy stage true)"
echo stage >"$MARK"; is "a stage release to a stage host" "passes passes" "$(deploy stage) $(deploy stage true)"
is "no chosen environment" refused "$(deploy "")"
empty="$DIR/new"; guard=${guard//$DIR/$empty}
is "an empty host without a first start" "refused none" "$(deploy stage) $([[ -e "$empty" ]] || echo none)"
is "a first start for development gives no name" "passes none" "$(deploy development true) $([[ -e "$empty" ]] || echo none)"
is "a first start names an empty host" "passes stage" "$(deploy stage true) $(cat "$empty/var/deploy-target")"
# A missing setting of one host must stay empty: `a && secrets.X || secrets.Y` would take that of the other.
is "no secret of the other host stands in for a missing one" "" "$(grep -nE 'secrets\.(IRAN_)?VPS_' .github/workflows/deploy-vps.yml || true)"
# The variables that entrypoint.sh of appleboy/ssh-action v1.2.0 sets itself. A value sent under one of these
# names reaches the host as something else.
sent=$(sed -n 's/^ *envs: //p' .github/workflows/deploy-vps.yml | tr ',' '\n' | sort -u)
is "the values sent to the host" "ALERT_EMAIL DEPLOY_TARGET FIRST_START GHCR_TOKEN GHCR_USER TEST_MAILBOXES TEST_MOBILE" "$(paste -sd' ' <<<"$sent")"
is "no value is sent under a name of the action" "" "$(grep -xE 'TARGET|GITHUB.*|DRONE_.*|CLIENT_.*|DOWNLOAD_.*|INPUT_.*' <<<"$sent" || true)"
is "every value sent is set in the workflow" "" "$(for name in $sent; do grep -q "^          $name: " .github/workflows/deploy-vps.yml || echo "$name"; done)"
# Before the first release a stage host has no revision, or an empty line; Compose needs one. The line runs
# here as it stands in the workflow.
line=$(grep -F '|| export HAMSU_DEPLOYED_REVISION=' .github/workflows/deploy-vps.yml | sed 's/\${{[^}]*}}/new/')
is "the workflow has that line once" 1 "$(grep -c . <<<"$line")"
revision() { (cd "$DIR"; printf '%s\n' "$1" >.env; unset HAMSU_DEPLOYED_REVISION; eval "$line"; echo "${HAMSU_DEPLOYED_REVISION:-from the file}"); }
is "no revision, an empty one, a real one" "new new from the file" "$(revision A=b) $(revision HAMSU_DEPLOYED_REVISION=) $(revision HAMSU_DEPLOYED_REVISION=old)"
# Who may register on a stage host (D-362). The lines run here as they stand in the workflow.
boxes=$(sed -n '/# mailboxes:begin/,/# mailboxes:end/p' .github/workflows/deploy-vps.yml)
is "the workflow has the mailboxes once" 1 "$(grep -c '# mailboxes:begin' .github/workflows/deploy-vps.yml)"
register() { (cd "$DIR"; mkdir -p var; printf '%s\n' "$1" >var/deploy-target; printf 'A=b\nREGISTRATION_TEST_MAILBOXES=old@example.test\n' >.env
  TEST_MAILBOXES="$2" TEST_MOBILE="${3:-}" bash -euo pipefail -c "$boxes" >"$DIR/out" 2>&1 || echo refused; paste -sd' ' .env); }
is "a stage host gets the list" "A=b REGISTRATION_TEST_MAILBOXES=box@example.test,b+1@example.test, RESULT_CONFIRMATION_TEST_MOBILE=" "$(register stage $'box@example.test, b+1@example.test\n')"
is "one address per line is a list too" "A=b REGISTRATION_TEST_MAILBOXES=box@example.test,b+1@example.test RESULT_CONFIRMATION_TEST_MOBILE=" "$(register stage $'box@example.test\r\nb+1@example.test')"
is "without a list nobody is left on it" "A=b REGISTRATION_TEST_MAILBOXES= RESULT_CONFIRMATION_TEST_MOBILE=" "$(register stage "")"
is "another host keeps its file" "A=b REGISTRATION_TEST_MAILBOXES=old@example.test" "$(register production box@example.test)"
is "anything else is refused" "refused A=b REGISTRATION_TEST_MAILBOXES=old@example.test" "$(register stage 'box@example.test$(id)' | paste -sd' ')"
for list in , no-address 'box@' '@example.test,box'; do
  is "a list without one valid address is refused: $list" "refused A=b REGISTRATION_TEST_MAILBOXES=old@example.test" "$(register stage "$list" | paste -sd' ')"
  is "and it is not printed" 0 "$(grep -cF -- "$list" "$DIR/out" || true)"
done
is "one valid address is enough" "A=b REGISTRATION_TEST_MAILBOXES=no-address,Box@Example.test RESULT_CONFIRMATION_TEST_MOBILE=" "$(register stage 'no-address,Box@Example.test')"
is "a stage host gets the test number, and it replaces nothing else" "A=b REGISTRATION_TEST_MAILBOXES=b@example.test RESULT_CONFIRMATION_TEST_MOBILE=+989120009999" "$(register stage b@example.test $'+98 912 000 9999\n')"
is "two numbers are refused, and the file stays" "refused A=b REGISTRATION_TEST_MAILBOXES=old@example.test" "$(register stage b@example.test '09120009999,09120009998' | paste -sd' ')"
is "a refused number is not printed" 0 "$(grep -c 0912 "$DIR/out" || true)"
is "another host gets no test number" "A=b REGISTRATION_TEST_MAILBOXES=old@example.test" "$(register production "" 09120009999)"
register stage 'box@example.test$(id)' >/dev/null
is "a refused list is not printed" 0 "$(grep -c example.test "$DIR/out" || true)"
# Who gets the mails of the queue alert. The lines run here as they stand in the workflow.
alert=$(sed -n '/# alert:begin/,/# alert:end/p' .github/workflows/deploy-vps.yml)
is "the workflow has the alert once" 1 "$(grep -c '# alert:begin' .github/workflows/deploy-vps.yml)"
recipient() { (cd "$DIR"; printf '%s\n' "$1" >var/deploy-target; printf 'A=b\nOPS_ALERT_EMAIL=old@example.test\n' >.env
  ALERT_EMAIL="$2" bash -euo pipefail -c "$alert" >"$DIR/out" 2>&1 || echo refused; paste -sd' ' .env); }
is "a stage host gets the recipient" "A=b OPS_ALERT_EMAIL=Ops+1@example.test" "$(recipient stage $'Ops+1@example.test\n')"
is "without one nobody is left" "A=b OPS_ALERT_EMAIL=" "$(recipient stage "")"
is "another host keeps its file" "A=b OPS_ALERT_EMAIL=old@example.test" "$(recipient production ops@example.test)"
for value in no-address 'a@example.test,b@example.test' 'a@example.test$(id)' 'a@example'; do
  is "anything but one address is refused: $value" "refused A=b OPS_ALERT_EMAIL=old@example.test" "$(recipient stage "$value" | paste -sd' ')"
  is "and it is not printed" 0 "$(grep -cF -- "$value" "$DIR/out" || true)"
done
# The private images. The lines run here as they stand in the workflow, with a stand-in for docker.
pulls=$(sed -n '/# pulls:begin/,/# pulls:end/p' .github/workflows/deploy-vps.yml)
is "the workflow has the pulls once" 1 "$(grep -c '# pulls:begin' .github/workflows/deploy-vps.yml)"
mkdir "$DIR/bin" "$DIR/tmp"
cat >"$DIR/bin/docker" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  login) cat >/dev/null; echo "registry says login"; : >"$DOCKER_CONFIG/config.json"; [[ "$CASE" != login ]] ;;
  pull) echo x >>"$CALLS"; echo "registry says pull"; n=$(wc -l <"$CALLS"); [[ "$CASE" != never && ! ( "$CASE" == third && "$n" -lt 3 ) ]] ;;
  image) [[ "$CASE" == digest ]] && echo "ghcr.io/x/a@sha256:other" || printf 'ghcr.io/x/a@sha256:1\nghcr.io/x/b@sha256:2\n' ;;
esac
STUB
chmod +x "$DIR/bin/docker"
# Prints: how it ended, the number of pulls, and what is left of the sign-in.
pull() { : >"$DIR/calls"
  CASE="$1" CALLS="$DIR/calls" TMPDIR="$DIR/tmp" PATH="$DIR/bin:$PATH" GHCR_TOKEN=t GHCR_USER=u KC_IMAGE=ghcr.io/x/a@sha256:1 MORE_PULL=" ghcr.io/x/b:1.0@sha256:2" \
    bash -euo pipefail -c "sleep() { :; }; $pulls" >"$DIR/out" 2>&1 && echo -n "passes " || echo -n "refused "
  echo "$(wc -l <"$DIR/calls" | tr -d ' ') $(ls "$DIR/tmp" | wc -l | tr -d ' ')"; }
is "both images at the first attempt" "passes 2 0" "$(pull good)"
is "an image at the third attempt" "passes 4 0" "$(pull third)"
is "an image that never comes" "refused 3 0" "$(pull never)"
is "what the registry says stays out of the log" 0 "$(grep -c 'registry says' "$DIR/out" || true)"
is "a refused sign-in" "refused 0 0" "$(pull login)"
is "it is named" 1 "$(grep -c '^FAIL: the private registry' "$DIR/out")"
is "another digest" "refused 1 0" "$(pull digest)"
# No revision without the registration limit goes to a stage host (D-362).
limit=$(sed -n '/# registration-limit:begin/,/# registration-limit:end/p' .github/workflows/deploy-vps.yml)
is "the workflow has the registration limit once" 1 "$(grep -c '# registration-limit:begin' .github/workflows/deploy-vps.yml)"
is "it names one exact commit" 1 "$(grep -cE '^          REGISTRATION_LIMIT: [0-9a-f]{40}$' .github/workflows/deploy-vps.yml)"
limited() { TARGET="$1" CONTAINS="$2" REGISTRATION_LIMIT=a REQUESTED_SHA=b bash -euo pipefail -c "git() { [[ \"\$*\" == 'merge-base --is-ancestor a b' && \"\$CONTAINS\" == yes ]]; }; $limit" >/dev/null 2>&1 && echo passes || echo refused; }
is "stage with the limit, stage without it, another host" "passes refused passes" "$(limited stage yes) $(limited stage no) $(limited development no)"
exit "$FAIL"
