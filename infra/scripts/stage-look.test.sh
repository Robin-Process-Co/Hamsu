#!/usr/bin/env bash
# stage-look.sh against made-up answers of docker: what it prints, what it refuses, and that it asks only.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; DIR="$(mktemp -d)"; FAIL=0
trap 'rm -rf "$DIR"' EXIT
is() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
mkdir -p "$DIR/bin" "$DIR/host/var/backups"
cat >"$DIR/bin/docker" <<'D'
#!/usr/bin/env bash
echo "docker $*" >>"$CALLS"
case "$1" in
  ps) printf 'one\ntwo\n' ;;
  inspect) if [[ -n "${LINE:-}" ]]; then echo "$LINE"; elif [[ "${*: -1}" == one ]]; then echo "identity-service running health=none image=sha256:1 revision=abc"
           else echo "competition-service exited health=none image=sha256:2 revision=abc"; fi ;;
  exec) if [[ "$2" == *rabbitmq* ]]; then printf '%b' "$QUEUES"; else printf '%s' "$READY"; fi ;;
  *) exit 1 ;;
esac
D
chmod +x "$DIR/bin/"*
export CALLS="$DIR/calls" HAMSU_ROOT="$DIR/host" PATH="$DIR/bin:$PATH" READY=200 QUEUES='a.inbox\t4\t0\na.inbox.dlq\t0\t0\n'
look() { rc=0; bash "$ROOT/infra/scripts/stage-look.sh" >"$DIR/out" 2>&1 || rc=$?; echo "$rc $(tail -1 "$DIR/out")"; }

is "a host without a name" "1 look: FAIL - this is not the stage host" "$(look)"
echo development >"$DIR/host/var/deploy-target"; is "another host" "1 look: FAIL - this is not the stage host" "$(look)"
is "nothing was asked there" no "$([[ -e "$CALLS" ]] && echo yes || echo no)"
echo stage >"$DIR/host/var/deploy-target"
is "a complete look" "0 look: COMPLETE" "$(look)"
is "its lines" "container identity-service running health=none image=sha256:1 revision=abc
container competition-service exited health=none image=sha256:2 revision=abc
ready identity-service 200
ready competition-service not running
queue a.inbox messages=4 consumers=0
queue a.inbox.dlq messages=0 consumers=0" "$(grep -E '^(container|queue|ready (identity|competition))' "$DIR/out")"
# Only questions: the list of containers, their state, one request inside a service, the list of the queues.
is "nothing but questions to docker" "" "$(grep '^docker' "$CALLS" | grep -vE '^docker (ps -aq |inspect -f |exec hamsu-dev-[a-z-]+-1 node -e fetch|exec hamsu-dev-rabbitmq-1 rabbitmqctl -q list_queues --no-table-headers name messages consumers$)' || true)"
for bad in "" "Error: secret text\n" 'a.inbox\tx\t0\n'; do
  is "queues that cannot be read [$bad]" "1 look: FAIL - a part could not be read" "$(QUEUES="$bad" look)"
done
is "a container line of another form" "1 look: FAIL - a part could not be read" "$(LINE='identity-service running health=none image=sha256:1 revision=abc secret' look)"
is "it is not printed" no "$(LINE='identity-service running secret' look >/dev/null; grep -q secret "$DIR/out" && echo yes || echo no)"
is "the text of an error is not printed" no "$(QUEUES='Error: secret text\n' look >/dev/null; grep -q secret "$DIR/out" && echo yes || echo no)"
is "an odd answer of a service" "1 look: FAIL - a part could not be read" "$(READY='secret text' look)"
for held in release-run.lock backups/.recovery-set.lock; do
  : >"$DIR/host/var/$held"; rm -f "$CALLS"
  exec 9>"$DIR/host/var/$held"; flock 9
  is "while $held is held" "1 look: FAIL - a release or a recovery set runs; nothing was read" "$(look 9>&-)"
  is "nothing was asked meanwhile" no "$([[ -e "$CALLS" ]] && echo yes || echo no)"
  exec 9>&-
done

# Each service is asked at the port that Compose gives it.
ports="$(awk '/^  [a-z-]+:$/ {s=$1} /^      PORT: "/ {gsub(/"/,"",$2); print s $2}' "$ROOT/docker-compose.dev.yml" | grep -- '-service:' | sort | tr '\n' ' ')"
is "the ports are those of Compose" "$ports" "$(sed -n 's/^for entry in \(.*\); do$/\1/p' "$ROOT/infra/scripts/stage-look.sh" | tr ' ' '\n' | sort | tr '\n' ' ')"

# The workflow sends the text of the script and takes no free text from the person who starts it.
flow="$ROOT/.github/workflows/stage-look.yml"
is "the workflow has no input" 0 "$(grep -c 'inputs' "$flow" || true)"
is "only from main" 1 "$(grep -c 'GITHUB_REF" == refs/heads/main' "$flow")"
remote="$(sed -n '/^          script: |$/,$p' "$flow" | sed 1d)"
LOOK_SCRIPT="$(base64 -w0 <"$ROOT/infra/scripts/stage-look.sh")"; export LOOK_SCRIPT
is "as the workflow runs it" "look: COMPLETE" "$(cd "$DIR" && bash -c "$remote" | tail -1)"
for broken in "" "$(head -c 400 <<<"$LOOK_SCRIPT")" '!'; do
  is "a script that did not arrive whole is no success" refused "$(cd "$DIR" && LOOK_SCRIPT="$broken" bash -c "$remote" >/dev/null 2>&1 && echo passed || echo refused)"
done
exit "$FAIL"
