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

# A caller stops too, shell and Python, before it does anything.
stops() { if HAMSU_ROOT="$DIR" "$@" >/dev/null 2>"$DIR/err"; then echo ran; elif grep -q '^compose-files: FAIL' "$DIR/err"; then echo stopped; else echo "failed otherwise"; fi; }
is "a shell script stops with it" stopped "$(stops env -u COMPOSE bash "$ROOT/infra/scripts/access-inventory.sh")"
is "runtime-secrets.py stops with it" stopped "$(stops env -u COMPOSE python3 "$ROOT/infra/scripts/runtime-secrets.py" --verify)"

# The scripts of the release, those they call, and the jobs of cron and of the report. The rollback of the
# development mail setup is left out: it names the base file alone on purpose.
cd "$ROOT"
used=$({ grep -oE 'infra/scripts/[a-z-]+\.(sh|py)' .github/workflows/deploy-vps.yml
  ls infra/scripts/*-provision.sh infra/scripts/vault-smtp-dev-*.sh | grep -vE '\.test\.sh|-rollback\.sh'
  echo infra/scripts/certbot-renewal.sh; echo infra/scripts/server-report.sh; } | sort -u)
is "no script names the files itself" "" "$(xargs grep -lE 'docker compose -f|-f "?[^ ]*docker-compose\.' <<<"$used" || true)"
exit "$FAIL"
