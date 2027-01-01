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
is "the values sent to the host" "DEPLOY_TARGET FIRST_START GHCR_TOKEN GHCR_USER TEST_MAILBOXES" "$(paste -sd' ' <<<"$sent")"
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
  TEST_MAILBOXES="$2" bash -euo pipefail -c "$boxes" >"$DIR/out" 2>&1 || echo refused; paste -sd' ' .env); }
is "a stage host gets the list" "A=b REGISTRATION_TEST_MAILBOXES=box@example.test,b+1@example.test," "$(register stage $'box@example.test, b+1@example.test\n')"
is "one address per line is a list too" "A=b REGISTRATION_TEST_MAILBOXES=box@example.test,b+1@example.test" "$(register stage $'box@example.test\r\nb+1@example.test')"
is "without a list nobody is left on it" "A=b REGISTRATION_TEST_MAILBOXES=" "$(register stage "")"
is "another host keeps its file" "A=b REGISTRATION_TEST_MAILBOXES=old@example.test" "$(register production box@example.test)"
is "anything else is refused" "refused A=b REGISTRATION_TEST_MAILBOXES=old@example.test" "$(register stage 'box@example.test$(id)' | paste -sd' ')"
is "a refused list is not printed" 0 "$(grep -c example.test "$DIR/out" || true)"
exit "$FAIL"
