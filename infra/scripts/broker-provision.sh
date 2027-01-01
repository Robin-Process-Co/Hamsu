#!/usr/bin/env bash
# Gives the services a login at RabbitMQ. Authorized Linux host only; idempotent. The log is
# public: it learns whether the step succeeded, not what had to be done.
#
#   broker-provision.sh --check   changes nothing: refuses if the node change below would lose messages,
#                                 or if the running broker lacks the feature flag of the policy below
#   broker-provision.sh           password in .env, broker running, login present and proven
#
# The broker loads its queues from definitions.json at boot, and a new node that does so creates no
# default user (rabbitmq.com/docs/3.13/access-control). RABBITMQ_DEFAULT_USER therefore has no effect.
# RabbitMQ keeps its data under the host name. Compose fixes that name, so the login and the messages
# survive a new container; the first start under the fixed name begins with an empty node.
# A broker that already runs does not read definitions.json again, so its queues and bindings are also
# declared here: a service marks an event as sent only when a queue took it, and an event of a kind
# that a release added and no queue is bound for would stay in its outbox and hold back all others.
# The same file holds the policy of the consumers' queues: a refused event leaves its queue only after
# the dead-letter queue has confirmed it. A policy, not a queue argument, so it also covers a queue that
# exists and leaves the declaration of every service version valid.
# Overridable for tests: HAMSU_ROOT, COMPOSE, HAMSU_DEFINITIONS.
set -euo pipefail
umask 077

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
COMPOSE="${COMPOSE:-$(HAMSU_ROOT="$ROOT" bash "$(dirname "${BASH_SOURCE[0]}")/compose-files.sh")}"
ENV_FILE="$ROOT/.env"
DEFINITIONS="${HAMSU_DEFINITIONS:-$ROOT/infra/rabbitmq/definitions.json}"
NAME=hamsu
MONITOR=hamsu-monitor
NODE_NAME=rabbit@rabbitmq
fail() { echo "broker: FAIL - $*" >&2; exit 1; }
# Every call has a limit: a release must stop with a message, never wait for ever.
ctl() { timeout 90 $COMPOSE exec -T rabbitmq rabbitmqctl -q "$@"; }
# A command that takes a password. The container holds the value of .env already, so it is neither sent
# there nor shown in a process list. No -q: with any further argument rabbitmqctl does not read its input.
ctl_password() {
  timeout 90 $COMPOSE exec -T rabbitmq sh -c 'printf "%s\n" "$RABBITMQ_DEFAULT_PASS" | rabbitmqctl "$@"' sh "$@" </dev/null
}

# The policy of definitions.json needs this flag; without it the policy would promise what does not happen.
flag_enabled() {
  [[ "$(ctl eval 'rabbit_feature_flags:is_enabled(stream_queue).' </dev/null 2>/dev/null | tr -d '\r')" == true ]] || fail "the feature flag stream_queue is not enabled"
}

# A node of another name is left behind with everything in it.
if [[ -n "$($COMPOSE ps -q --status running rabbitmq)" ]]; then
  node=$(ctl eval 'atom_to_list(node()).' </dev/null 2>/dev/null | tr -d '"\r') || fail "the broker cannot be read"
  if [[ "$node" != "$NODE_NAME" ]]; then
    queues=$(ctl list_queues --no-table-headers messages </dev/null 2>/dev/null) || fail "the queues cannot be read"
    waiting=$(awk '{ sum += $1 } END { print sum + 0 }' <<<"$queues")
    [[ "$waiting" == 0 ]] || fail "messages=$waiting are waiting on the old node and would be left behind; an owner decision is needed"
  fi
  flag_enabled
elif [[ -n "$($COMPOSE ps -aq rabbitmq)" ]]; then
  fail "the broker exists and does not run, so nobody can tell whether messages wait on it"
fi
if [[ "${1:-}" == --check ]]; then echo "broker: check=PASS"; exit 0; fi
[[ $# == 0 ]] || fail "unknown option $1"

# The placeholder of the repository is public and counts as no password.
# Argument: a name in .env. Sets `password` to its value, and makes one first if there is none.
take_password() {
  password=$(sed -n "s/^$1=//p" "$ENV_FILE" | tail -1)
  [[ -z "$password" || "$password" == dev-rabbit-change-me ]] || return 0
  password=$(openssl rand -hex 24)
  [[ "$password" =~ ^[0-9a-f]{48}$ ]] || fail "no password could be made"
  # The copy has the owner and mode of the file and replaces it in one step, so a cut run leaves it whole.
  trap 'rm -f "$ENV_FILE.next"' EXIT
  cp -p "$ENV_FILE" "$ENV_FILE.next"
  { grep -v "^$1=" "$ENV_FILE" || true; echo "$1=$password"; } >"$ENV_FILE.next"
  mv -f "$ENV_FILE.next" "$ENV_FILE"
}
take_password RABBITMQ_PASSWORD

# Also gives the container the password above, if it has another one.
timeout 240 $COMPOSE up -d --no-deps --wait --wait-timeout 180 rabbitmq >/dev/null 2>&1 </dev/null || fail "the broker did not start"
ctl await_startup --timeout 60 </dev/null >/dev/null 2>&1 || fail "the broker did not finish its start"
users=$(ctl list_users --no-table-headers </dev/null) || fail "the users cannot be read"
if ! awk '{ print $1 }' <<<"$users" | grep -qx "$NAME"; then
  ctl_password add_user "$NAME" >/dev/null 2>&1 || fail "the login could not be created"
elif ! ctl_password authenticate_user "$NAME" >/dev/null 2>&1; then
  ctl_password change_password "$NAME" >/dev/null 2>&1 || fail "the password could not be set"
fi
ctl set_permissions -p / "$NAME" '.*' '.*' '.*' </dev/null >/dev/null || fail "the permissions could not be set"
ctl_password authenticate_user "$NAME" >/dev/null 2>&1 || fail "the login does not work"

# A stage host has a second login, for queue-alert.mjs: it sees the queues and their counts, and it can read,
# write and declare nothing. Its password comes in on the input, as above without -q. Without it only the alert
# is blind, and the release says so at its end: nothing else may stop for it.
if [[ "$(cat "$ROOT/var/deploy-target" 2>/dev/null)" == stage ]]; then
  take_password RABBITMQ_MONITOR_PASSWORD
  monitor() { printf '%s\n' "$password" | timeout 90 $COMPOSE exec -T rabbitmq rabbitmqctl "$@" >/dev/null 2>&1; }
  {
    if awk '{ print $1 }' <<<"$users" | grep -qx "$MONITOR"; then
      monitor authenticate_user "$MONITOR" || monitor change_password "$MONITOR"
    else
      monitor add_user "$MONITOR"
    fi && ctl set_user_tags "$MONITOR" monitoring </dev/null >/dev/null 2>&1 \
      && ctl set_permissions -p / "$MONITOR" '^$' '^$' '^$' </dev/null >/dev/null 2>&1 \
      && monitor authenticate_user "$MONITOR"
  } || echo "broker: WARN - the monitoring login is not ready, so the queue alert cannot read the broker" >&2
fi

# Declares what the file holds and removes nothing. The file is sent, not read inside the container:
# a file mounted singly can still be the one of the release before.
[[ -r "$DEFINITIONS" ]] || fail "definitions.json cannot be read"
# rabbitmqctl takes a file name only, so the content goes to a temporary file inside the container.
timeout 90 $COMPOSE exec -T rabbitmq sh -c 'f=$(mktemp) && cat >"$f" && chmod 644 "$f" && rabbitmqctl -q import_definitions "$f"; rc=$?; rm -f "$f"; exit $rc' <"$DEFINITIONS" >/dev/null 2>&1 \
  || fail "the queues and bindings could not be declared"
bound=$(ctl list_bindings --no-table-headers source_name destination_name routing_key </dev/null) || fail "the bindings cannot be read"
wanted=$(python3 -c 'import json, sys
for b in json.load(open(sys.argv[1]))["bindings"]: print(b["source"], b["destination"], b["routing_key"], sep="\t")' "$DEFINITIONS") || fail "definitions.json cannot be parsed"
while IFS= read -r binding; do
  grep -qxF -- "$binding" <<<"$bound" || fail "a binding of definitions.json is missing on the broker: $(tr '\t' ' ' <<<"$binding")"
done <<<"$wanted"
flag_enabled
set_policies=$(ctl list_policies --no-table-headers </dev/null) || fail "the policies cannot be read"
wanted=$(python3 -c 'import json, sys
for p in json.load(open(sys.argv[1]))["policies"]: print(p["name"])' "$DEFINITIONS") || fail "definitions.json cannot be parsed"
while IFS= read -r policy; do
  [[ -z "$policy" ]] || awk -F'\t' -v name="$policy" '$2 == name { found = 1 } END { exit !found }' <<<"$set_policies" || fail "a policy of definitions.json is missing on the broker: $policy"
done <<<"$wanted"
# One policy decides for a queue: another one of the same or a higher priority could win over this one.
wanted=$(python3 -c 'import json, sys
for p in json.load(open(sys.argv[1]))["policies"]:
    if p["apply-to"] == "quorum_queues": print(p["name"])' "$DEFINITIONS") || fail "definitions.json cannot be parsed"
if [[ -n "$wanted" ]]; then
  for _ in 1 2 3 4 5; do
    queues=$(ctl list_queues --no-table-headers name type policy </dev/null) || fail "the queues cannot be read"
    uncovered=$(awk -F'\t' -v name="$wanted" '$2 ~ /quorum/ && $3 != name { print $1 }' <<<"$queues")
    [[ -z "$uncovered" ]] && break
    sleep 1
  done
  [[ -z "$uncovered" ]] || fail "the policy $wanted does not decide for: $(paste -sd' ' <<<"$uncovered")"
fi
echo "broker: PASS"
