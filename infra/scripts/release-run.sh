#!/usr/bin/env bash
# Runs a release on the host independently of the connection that started it. Two releases were cut in the
# middle because one SSH connection had to live as long as the release.
#   start <id>   the release script comes on standard input; returns as soon as it runs
#   follow <id>  prints the log from its first line until the release has ended; any result is success here
#   follow <id> part   the same in parts: leaves after PART seconds with 75; the next part repeats this one and goes on
#   result <id>  exits as the release did
# One release at a time: the lock is held by the release and by everything it starts, not by a connection.
# The script holds no secret: values come in the environment of `start` and are written nowhere.
set -euo pipefail
ROOT="${HAMSU_ROOT:-/opt/hamsu}"
LIMIT="${RELEASE_LIMIT:-75m}"   # then the release is ended and its hold keeps the financial services stopped
GRACE="${RELEASE_GRACE:-10m}"   # for that hold
PART="${RELEASE_PART:-720}"
LOCK="$ROOT/var/release-run.lock"
what="${1:-}"; id="${2:-}"
fail() { echo "release_run: FAIL - $*"; exit 1; }
[[ "$id" =~ ^[0-9]+-[0-9]+$ ]] || fail "the run has no valid number"
dir="$ROOT/var/release-runs/$id"

case "$what" in
  start)
    before="$(umask)"; umask 077
    mkdir -p "$ROOT/var/release-runs"
    exec 9>>"$LOCK"
    flock -w 3 9 || fail "another release still runs on this host; nothing was started"
    mkdir "$dir" 2>/dev/null || fail "this run was started before"
    cat >"$dir/job.sh"
    : >"$dir/log"
    # A session of its own: the end of the connection reaches neither the release nor its commands.
    # shellcheck disable=SC2016
    setsid bash -c 'rc=0; (umask "$4"; exec timeout --kill-after="$2" "$1" bash "$3/job.sh") || rc=$?
      echo "$rc" >"$3/exit.part"; mv "$3/exit.part" "$3/exit"' _ "$LIMIT" "$GRACE" "$dir" "$before" </dev/null >>"$dir/log" 2>&1 &
    echo "release_run: started id=$id"
    ;;
  follow)
    [[ -f "$dir/log" ]] || { echo "release_run: this run was not started"; exit 0; }
    printed=0; quiet=0; part="${3:-}"
    # Two places: where the reader before the last one left, and the last one. Each begins at the first and so
    # repeats one part, because a reader on a dead connection leaves as if its lines had arrived.
    left=0
    if [[ -n "$part" && -f "$dir/read" ]]; then read -r printed left <"$dir/read"; fi
    while :; do
      # Looked at before the log, so that no last line is missed.
      ended=""; if [[ -f "$dir/exit" ]]; then ended=1; elif flock -n "$LOCK" true; then ended=1; fi
      size="$(stat -c %s "$dir/log")"
      if (( size > printed )); then
        # The log may have grown meanwhile: then head ends first, which is no failure of tail.
        { tail -c "+$((printed + 1))" "$dir/log" 2>/dev/null || true; } | head -c "$((size - printed))"
        printed=$size; quiet=0
      elif [[ -n "$ended" ]]; then
        break
      elif (( ++quiet % 15 == 0 )); then
        echo "release_run: still running"   # a silent connection is the first to be dropped
      fi
      if [[ -n "$part" && -z "$ended" ]] && (( SECONDS >= PART )); then
        echo "$left $printed" >"$dir/read.part"; mv "$dir/read.part" "$dir/read"
        echo "release_run: still running, the next reader goes on"; exit 75
      fi
      [[ -n "$ended" ]] || sleep 2
    done
    echo "release_run: ended exit=$(cat "$dir/exit" 2>/dev/null || echo unknown)"
    ;;
  result)
    [[ -d "$dir" ]] || fail "this run was not started"
    if [[ ! -f "$dir/exit" ]]; then
      flock -n "$LOCK" true || fail "the release still runs on the host; start no other one (runbook 1.15)"
      [[ -f "$dir/exit" ]] || fail "the release ended without a result (runbook 1.15)"
    fi
    rc="$(cat "$dir/exit")"
    # The log of the workflow shows when a line was read, not when it was written.
    echo "release_run: ran from $(date -u -r "$dir/job.sh" +%TZ) to $(date -u -r "$dir/exit" +%TZ)"
    echo "release_run: result exit=$rc"
    [[ "$rc" =~ ^[0-9]+$ ]] || exit 1
    exit "$rc"
    ;;
  *) fail "start, follow or result" ;;
esac
