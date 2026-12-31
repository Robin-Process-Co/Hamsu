# One recovery set, ordered by the owner. States, names, sizes and counts only.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu
want=9F7FED19871D3A0663C21875F332818981665073
rev=6c8bfe4de9c871b94b349c0a8c4a7a197fe717a7
old=var/backups/recovery-20261229T072211Z.tar.gpg
oldsum=4ad5e00586a85d58e7dae845613d3a094a5f0071370be3a63ed5a945d72f8f7b
sum() { sha256sum "$1" 2>/dev/null | cut -d' ' -f1; }
vault() { docker exec hamsu-dev-vault-1 vault status 2>/dev/null </dev/null | grep -E '^(Sealed|Version|Initialized) '; }
look() {
  date -u '+now %F %T'
  echo "running: $(docker ps -q | wc -l), paused: $(docker ps --filter status=paused -q | wc -l), unhealthy: $(docker ps --filter health=unhealthy -q | wc -l), starting: $(docker ps --filter health=starting -q | wc -l)"
  echo "helpers left: $(docker ps -a --filter name=hamsu-recovery-helper -q | wc -l), work folders left: $(find var/backups -maxdepth 1 -type d -name '.recovery-set.??????' | wc -l), release marker: $([ -e var/release-unfinished ] && echo yes || echo no)"
  vault
  df -Pk /opt/hamsu | awk 'NR==2{print "disk used " $5 ", free KiB " $4}'
  for f in $(find var/backups -maxdepth 1 -name 'recovery-*.tar.gpg' | sort); do echo "set $(basename "$f") $(stat -c '%s bytes, mode %a, owner %U' "$f") sha256 $(sum "$f")"; done
}
echo "-- before"; look
ring="$(mktemp -d)"
have="$(gpg --batch --homedir "$ring" --with-colons --show-keys infra/recovery/public.asc 2>/dev/null </dev/null | awk -F: '$1=="fpr"{print $10; exit}')"
rm -rf "${ring:?}"
runs="$(docker inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' hamsu-dev-identity-service-1)"
sets="$(find var/backups -maxdepth 1 -name 'recovery-*.tar.gpg' | wc -l)"
ok=yes; no() { ok=no; echo "condition not met: $1"; }
[ "$have" = "$want" ] || no "recovery key"
[ "$runs" = "$rev" ] || no "revision is $runs"
[ "$sets" = 1 ] || no "number of sets"
[ "$(sum "$old")" = "$oldsum" ] || no "earlier set"
[ "$(docker ps --filter status=paused -q | wc -l)" = 0 ] || no "something is paused"
[ "$(docker ps --filter health=unhealthy -q | wc -l)" = 0 ] || no "something is unhealthy"
[ ! -e var/release-unfinished ] || no "release marker"
vault | grep -qE '^Sealed +false' || no "Vault sealed"
if [ "$ok" = yes ]; then
  echo "-- create"
  timeout -k 60 1080 bash infra/scripts/recovery-set.sh create </dev/null 2>&1 | cut -c1-400
  echo "exit code: ${PIPESTATUS[0]}"
  if [ "$(docker ps --filter status=paused -q | wc -l)" != 0 ]; then
    echo "something is still paused: resume"
    bash infra/scripts/recovery-set.sh resume </dev/null 2>&1 | cut -c1-400
  fi
else
  echo "not started"
fi
for _ in $(seq 1 24); do
  [ -z "$(docker ps --filter health=unhealthy -q)$(docker ps --filter health=starting -q)" ] && break
  sleep 5
done
echo "-- after"; look
echo "earlier set unchanged: $([ "$(sum "$old")" = "$oldsum" ] && echo yes || echo NO)"
echo "-- recipients of the sets"
for f in $(find var/backups -maxdepth 1 -name 'recovery-*.tar.gpg' | sort); do echo "$(basename "$f") $(gpg --batch --list-only --list-packets "$f" 2>/dev/null </dev/null | grep -oE 'keyid [0-9A-F]+' | sort -u | tr '\n' ' ')"; done
echo "== end"
