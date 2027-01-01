#!/usr/bin/env bash
# broker-provision.sh against the broker exactly as docker-compose.dev.yml starts it. The login is tried
# as a service does it, over AMQP. CI or an isolated Linux host.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR=$(mktemp -d); export HAMSU_ROOT="$DIR"
export HAMSU_POSTGRES_MAIN_IMAGE=unused HAMSU_POSTGRES_ADMIN_IMAGE=unused
export COMPOSE="docker compose -p hamsu-broker-$$ --env-file $DIR/.env -f $ROOT/docker-compose.dev.yml"
export HAMSU_DEFINITIONS="$ROOT/infra/rabbitmq/definitions.json"
trap '$COMPOSE down -v >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
FAIL=0
is() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
run() { local out rc=pass; out=$(bash "$ROOT/infra/scripts/broker-provision.sh" "$@" 2>&1) || rc=fail; echo "$rc" "$(paste -sd' ' <<<"$out")"; }
ctl() { timeout 90 $COMPOSE exec -T rabbitmq rabbitmqctl -q "$@" </dev/null; }
address() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$($COMPOSE ps -q rabbitmq)"; }
# Argument: password. Prints "ok" after the broker has opened the virtual host, else its reply code.
login() { python3 - "$(address)" "$1" <<'P'
import socket, struct, sys
s = socket.create_connection((sys.argv[1], 5672), 10); s.settimeout(20)
def read(n):
    b = b""
    while len(b) < n:
        c = s.recv(n - len(b))
        if not c: print("closed"); sys.exit()
        b += c
    return b
def frame():
    size = struct.unpack(">BHI", read(7))[2]; b = read(size); read(1)
    return struct.unpack(">HH", b[:4]), b[4:]
def send(c, m, b):
    p = struct.pack(">HH", c, m) + b; s.sendall(struct.pack(">BHI", 1, 0, len(p)) + p + b"\xce")
short = lambda t: bytes([len(t)]) + t
def expect(method):
    got, body = frame()
    if got == (10, 50): print("refused", struct.unpack(">H", body[:2])[0]); sys.exit()
    assert got == method, got
    return body
s.sendall(b"AMQP\x00\x00\x09\x01"); expect((10, 10))
answer = b"\x00hamsu\x00" + sys.argv[2].encode()
capability = b"\x1cauthentication_failure_closet\x01"
props = short(b"capabilities") + b"F" + struct.pack(">I", len(capability)) + capability
send(10, 11, struct.pack(">I", len(props)) + props + short(b"PLAIN") + struct.pack(">I", len(answer)) + answer + short(b"en_US"))
tune = expect((10, 30)); send(10, 31, tune[:8]); send(10, 40, short(b"/") + b"\x00\x00"); expect((10, 41))
print("ok")
P
}
password() { sed -n 's/^RABBITMQ_PASSWORD=//p' "$DIR/.env"; }

# The state this script repairs: the committed configuration, the documented default, no login at all.
printf 'FIRST=1\nRABBITMQ_PASSWORD=dev-rabbit-change-me\nLAST=2\n' >"$DIR/.env"; chmod 640 "$DIR/.env"
$COMPOSE up -d --no-deps --wait --wait-timeout 180 rabbitmq >/dev/null 2>&1 || { $COMPOSE logs --tail 40 rabbitmq; echo "FAIL the broker did not start"; exit 1; }
ctl await_startup
is "with the committed configuration the broker has no user" "" "$(ctl list_users --no-table-headers)"
is "so a service is refused" "refused 403" "$(login dev-rabbit-change-me)"

out=$(run)
[[ "$out" == pass* ]] || { echo "$out"; $COMPOSE logs --tail 40 rabbitmq; }
is "the login is created" "pass broker: PASS" "$out"
first=$(password)
is "a random password replaced the placeholder" yes "$([[ "$first" =~ ^[0-9a-f]{48}$ ]] && echo yes)"
is "other settings and the file mode are kept" "FIRST=1 LAST=2 640" "$(grep -v RABBITMQ "$DIR/.env" | paste -sd' ') $(stat -c %a "$DIR/.env")"
is "a service can log in" ok "$(login "$first")"
is "the placeholder does not work" "refused 403" "$(login dev-rabbit-change-me)"
is "the login is no administrator" "hamsu []" "$(ctl list_users --no-table-headers | tr '\t' ' ')"
is "a second run changes nothing" "pass broker: PASS" "$(run)"
is "the password stayed" "$first" "$(password)"

# The login of the queue alert, on a stage host only. It is tried over the management API, as the alert does.
api() { curl -s -o "$DIR/api" -w '%{http_code}' -m 20 -u "hamsu-monitor:$1" -H 'content-type: application/json' "${@:3}" "http://$(address):15672/api/$2"; }
is "elsewhere there is no monitoring login" 0 "$(grep -c MONITOR "$DIR/.env" || true)"
mkdir -p "$DIR/var"; echo stage >"$DIR/var/deploy-target"
is "a stage host gets one" "pass broker: PASS" "$(run)"
watch=$(sed -n 's/^RABBITMQ_MONITOR_PASSWORD=//p' "$DIR/.env")
is "with a random password of its own" "yes yes" "$([[ "$watch" =~ ^[0-9a-f]{48}$ ]] && echo yes) $([[ "$watch" != "$first" ]] && echo yes)"
is "the password of the services stayed" "$first" "$(password)"
is "it may look and nothing else" "hamsu-monitor [monitoring]|hamsu-monitor ^$ ^$ ^$" \
  "$(ctl list_users --no-table-headers | grep monitor | tr '\t' ' ')|$(ctl list_permissions -p / --no-table-headers | grep monitor | tr '\t' ' ')"
for _ in $(seq 1 30); do [[ "$(api "$watch" 'queues/%2F?columns=name,messages,consumers')" == 200 ]] && grep -q '"messages"' "$DIR/api" && break; sleep 1; done
is "it reads the queues with their counts" yes "$(python3 -c 'import json, sys
q = json.load(open(sys.argv[1])); print("yes" if q and all(type(x["messages"]) is int for x in q) else "no")' "$DIR/api")"
is "a wrong password does not" 401 "$(api wrong 'queues/%2F')"
refused() { [[ "$1" =~ ^40[013]$ ]] && echo refused || echo "answer $1"; }
is "it declares no queue" refused "$(refused "$(api "$watch" queues/%2F/made-by-monitor -X PUT -d '{"durable":true}')")"
is "it takes no message" refused "$(refused "$(api "$watch" queues/%2F/competition.events/get -X POST -d '{"count":1,"ackmode":"ack_requeue_true","encoding":"auto"}')")"
is "it empties no queue" refused "$(refused "$(api "$watch" queues/%2F/competition.events/contents -X DELETE)")"
is "it deletes no queue" refused "$(refused "$(api "$watch" queues/%2F/competition.events -X DELETE)")"
is "it makes no user" refused "$(refused "$(api "$watch" users/made-by-monitor -X PUT -d '{"password":"x","tags":""}')")"
is "a second run keeps its password" "pass broker: PASS $watch" "$(run) $(sed -n 's/^RABBITMQ_MONITOR_PASSWORD=//p' "$DIR/.env")"
sed -i 's/^RABBITMQ_MONITOR_PASSWORD=.*/RABBITMQ_MONITOR_PASSWORD=monitor-changed-by-ci/' "$DIR/.env"
is "a changed one is taken over" "pass broker: PASS 200" "$(run) $(api monitor-changed-by-ci 'queues/%2F')"

# A release adds a kind of event while the broker runs: its binding is declared without a restart.
bindings() { ctl list_bindings --no-table-headers source_name destination_name routing_key | tr '\t' ' ' | grep -c "$1" || true; }
is "the broker has the bindings of the file it booted with" 1 "$(bindings '^hamsu.domain competition.events offer.#$')"
python3 - "$HAMSU_DEFINITIONS" "$DIR/next.json" <<'P'
import json, sys
d = json.load(open(sys.argv[1]))
d["bindings"].append({"source": "hamsu.domain", "vhost": "/", "destination": "competition.events", "destination_type": "queue", "routing_key": "added.#", "arguments": {}})
json.dump(d, open(sys.argv[2], "w"))
P
is "before the run the new binding is not there" 0 "$(bindings 'added.#')"
is "the run declares it on the running broker" "pass broker: PASS" "$(HAMSU_DEFINITIONS="$DIR/next.json" run)"
is "the new binding is there" 1 "$(bindings '^hamsu.domain competition.events added.#$')"
is "the login still works" ok "$(login "$first")"
is "a file that cannot be read stops the run" "fail broker: FAIL - definitions.json cannot be read" "$(HAMSU_DEFINITIONS="$DIR/none.json" run)"

# A refused event is not lost while its dead-letter queue cannot take it. The queue has the arguments the
# consumers declare; here the message expires instead of being refused, and the wait for a new attempt is short.
ctl eval 'application:set_env(rabbit, dead_letter_worker_publisher_confirm_timeout, 2000).' >/dev/null
erl_queue() { echo "rabbit_misc:r(<<\"/\">>, queue, <<\"$1\">>)"; }
inbox() { # $1: queue, declared new, with a .dlq that does not exist
  ctl eval "{new, _} = rabbit_amqqueue:declare($(erl_queue "$1"), true, false, [{<<\"x-queue-type\">>, longstr, <<\"quorum\">>}, {<<\"x-dead-letter-exchange\">>, longstr, <<>>}, {<<\"x-dead-letter-routing-key\">>, longstr, <<\"$1.dlq\">>}, {<<\"x-message-ttl\">>, long, 200}], none, <<\"ci\">>), ok." >/dev/null
}
dead_letter() { # $1: queue that exists. One message dies in it while its .dlq does not exist; then the .dlq is declared.
  ctl eval "X = rabbit_misc:r(<<\"/\">>, exchange, <<>>), M = rabbit_basic:message(X, <<\"$1\">>, [{delivery_mode, 2}], <<\"content-ci\">>), ok = rabbit_queue_type:publish_at_most_once(X, mc_amqpl:from_basic_message(M)), ok." >/dev/null
  sleep 6
  ctl eval "{new, _} = rabbit_amqqueue:declare($(erl_queue "$1.dlq"), true, false, [], none, <<\"ci\">>), ok." >/dev/null
  for _ in $(seq 1 15); do [[ "$(ctl list_queues --no-table-headers name messages | awk -v q="$1.dlq" '$1 == q { print $2 }')" == 1 ]] && break; sleep 1; done
  ctl list_queues --no-table-headers name messages | awk -v q="$1.dlq" '$1 == q { print $2 }'
}
inbox with-policy.inbox
is "the policy covers a consumer's queue: the event reaches a dead-letter queue that came later" 1 "$(dead_letter with-policy.inbox)"
ctl clear_policy -p / consumer-queues >/dev/null
inbox older.inbox
is "without the policy it does not, so the check above can fail" 0 "$(dead_letter older.inbox)"
is "the run sets the policy on the running broker" "pass broker: PASS" "$(run)"
ctl delete_queue older.inbox.dlq >/dev/null
is "and it works for a queue that existed before" 1 "$(dead_letter older.inbox)"
ctl set_policy -p / --priority 5 --apply-to quorum_queues another '^older' '{"delivery-limit":20}' >/dev/null
is "another policy that wins over it stops the run" "fail broker: FAIL - the policy consumer-queues does not decide for: older.inbox" "$(run)"
ctl clear_policy -p / another >/dev/null
is "without that one the run passes" "pass broker: PASS" "$(run)"

# A new container keeps login, queues and messages.
publish='rabbit_amqqueue:declare(rabbit_misc:r(<<"/">>, queue, <<"kept">>), true, false, [], none, <<"ci">>), X = rabbit_misc:r(<<"/">>, exchange, <<>>), M = rabbit_basic:message(X, <<"kept">>, [{delivery_mode, 2}], <<"content-ci">>), ok = rabbit_queue_type:publish_at_most_once(X, mc_amqpl:from_basic_message(M)), ok.'
ctl eval "$publish" >/dev/null
waiting() { ctl list_queues --no-table-headers name messages | awk '$1 == "kept" { print $2 }'; }
for _ in $(seq 1 20); do [[ "$(waiting)" == 1 ]] && break; sleep 1; done
is "a message waits" 1 "$(waiting)"
$COMPOSE up -d --no-deps --force-recreate --wait --wait-timeout 180 rabbitmq >/dev/null 2>&1; ctl await_startup
is "a new container keeps the message" 1 "$(waiting)"
is "a new container keeps the login" ok "$(login "$first")"

# A password that was changed in .env is taken over.
sed -i 's/^RABBITMQ_PASSWORD=.*/RABBITMQ_PASSWORD=changed-by-ci/' "$DIR/.env"
is "a changed password is set" "pass broker: PASS" "$(run)"
is "and works" ok "$(login changed-by-ci)"
is "a message is kept by all this" 1 "$(waiting)"

# The node of an earlier release, named after its container.
$COMPOSE down -v >/dev/null 2>&1
printf 'services: { rabbitmq: { hostname: old-node } }\n' >"$DIR/old.yml"
old="$COMPOSE -f $DIR/old.yml"
$old up -d --no-deps --wait --wait-timeout 180 rabbitmq >/dev/null 2>&1; ctl await_startup
is "an old node without messages may be left" "pass broker: check=PASS" "$(run --check)"
ctl eval "$publish" >/dev/null; for _ in $(seq 1 20); do [[ "$(waiting)" == 1 ]] && break; sleep 1; done
is "one with messages may not" "fail broker: FAIL - messages=1 are waiting on the old node and would be left behind; an owner decision is needed" "$(run --check)"
is "nor without --check" fail "$(run | cut -d' ' -f1)"
is "the message is still there" 1 "$(waiting)"
ctl purge_queue kept >/dev/null
is "after that the new node gets its login" "pass broker: PASS" "$(run)"
$COMPOSE stop rabbitmq >/dev/null 2>&1
is "a stopped broker is not taken for an empty one" "fail broker: FAIL - the broker exists and does not run, so nobody can tell whether messages wait on it" "$(run --check)"
if grep -qE "$first|changed-by-ci|dev-rabbit" <<<"$out"; then echo "FAIL a password was printed"; FAIL=1; fi
exit "$FAIL"
