#!/usr/bin/env bash
# release-run.sh with small made-up releases, and its use in deploy-vps.yml.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; WORKFLOW="$HERE/../../.github/workflows/deploy-vps.yml"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export HAMSU_ROOT="$T/host"; mkdir -p "$HAMSU_ROOT/var/backups"
run() { bash "$HERE/release-run.sh" "$@"; }
is() { if [[ "$2" == "$3" ]]; then echo "ok - $1"; else printf 'not ok - %s\nexpected: %s\ngot: %s\n' "$1" "$2" "$3" >&2; exit 1; fi; }
code() { local rc=0; "$@" >"$T/out" 2>&1 || rc=$?; echo "$rc"; }
runs="$HAMSU_ROOT/var/release-runs"

is "a release starts" 0 "$(PRIVATE=never-written code run start 1-1 <<<'echo "value ${#PRIVATE}"; echo last')"
is "its whole log is shown" $'value 13\nlast\nrelease_run: ended exit=0' "$(run follow 1-1)"
is "its result is success" 0 "$(code run result 1-1)"
is "no value of the environment is kept" "" "$(grep -rl never-written "$HAMSU_ROOT" || true)"
is "the files are for their owner only" "" "$(find "$runs" -perm /077)"
is "a run is not started twice" 1 "$(code run start 1-1 <<<'touch "$HAMSU_ROOT/again"')"
is "and did nothing" no "$([[ -e "$HAMSU_ROOT/again" ]] && echo yes || echo no)"

(umask 022; run start 2-1 <<<'echo before; : >"$HAMSU_ROOT/made"; exit 7' >/dev/null)
is "following a failed release is no failure" 0 "$(code run follow 2-1)"
is "its result is that of the release" 7 "$(code run result 2-1)"
is "the release keeps the file modes of the host" 644 "$(stat -c %a "$HAMSU_ROOT/made")"

# The reader goes away in the middle, as with a lost connection.
begun=$SECONDS
run start 3-1 <<<'echo one; sleep 20; echo two' >/dev/null
is "the start does not wait for the end" yes "$( (( SECONDS - begun < 5 )) && echo yes || echo no)"
timeout -s KILL 3 bash "$HERE/release-run.sh" follow 3-1 >"$T/cut" 2>&1 || true
is "the first reader saw the beginning" one "$(cat "$T/cut")"
is "no second release beside it" 1 "$(code run start 4-1 <<<'echo second')"
is "and why" "release_run: FAIL - another release still runs on this host; nothing was started" "$(cat "$T/out")"
is "a running release has no result yet" 1 "$(code run result 3-1)"
# The check of the workflow before the files are copied runs here as it stands there.
check="$(sed -n '/# running:begin/,/# running:end/p' "$WORKFLOW" | sed "s|/opt/hamsu|$HAMSU_ROOT|g")"
is "the workflow copies nothing onto a running release" 1 "$(code bash -euo pipefail -c "$check")"
is "the next reader gets all of it" $'one\ntwo\nrelease_run: ended exit=0' "$(run follow 3-1)"
is "afterwards the workflow may copy" 0 "$(code bash -euo pipefail -c "$check")"
exec 8>"$HAMSU_ROOT/var/backups/.recovery-set.lock"; flock 8
is "but not while a recovery set is made" 1 "$(code bash -euo pipefail -c "$check")"
exec 8>&-
mv "$HAMSU_ROOT" "$T/away"; is "a host without the application passes" 0 "$(code bash -euo pipefail -c "$check")"; mv "$T/away" "$HAMSU_ROOT"

# In parts: each repeats the one before and goes on, so that one reader whose lines were lost leaves no gap.
run start 8-1 <<<'echo one; sleep 6; echo two; sleep 6; echo three; sleep 8; echo four; exit 3' >/dev/null
more="release_run: still running, the next reader goes on"
is "a part ends by itself" 75 "$(RELEASE_PART=3 code run follow 8-1 part)"
is "and says so" "one $more" "$(paste -sd' ' "$T/out")"
timeout -s KILL 1 env RELEASE_PART=60 bash "$HERE/release-run.sh" follow 8-1 part >/dev/null 2>&1 || true
is "a reader that was cut changes no place" "0 4" "$(cat "$runs/8-1/read")"
is "the second part repeats the first" "one two $more" "$(RELEASE_PART=4 run follow 8-1 part | paste -sd' ')"
is "the third part begins where the first left" "two three $more" "$(RELEASE_PART=6 run follow 8-1 part | paste -sd' ')"
is "the last part ends with the release" "three four release_run: ended exit=3" "$(run follow 8-1 part | paste -sd' ')"
is "without parts the whole log is shown" $'one\ntwo\nthree\nfour\nrelease_run: ended exit=3' "$(run follow 8-1)"
is "the result names the times" 1 "$(run result 8-1 | grep -cE '^release_run: ran from [0-9:]{8}Z to [0-9:]{8}Z$' || true)"

RELEASE_LIMIT=2 run start 5-1 <<<'trap "echo held" EXIT; echo begun; sleep 60; echo too late' >/dev/null
is "a release over its limit is ended and still holds" $'begun\nheld\nrelease_run: ended exit=124' "$(run follow 5-1 | grep -v Terminated)"
run start 6-1 <<<'echo begun; kill -KILL $(ps -o ppid= $PPID) $PPID' >/dev/null
run follow 6-1 >/dev/null
is "a release that was killed has no result" "1 release_run: FAIL - the release ended without a result (runbook 1.15)" "$(code run result 6-1) $(cat "$T/out")"
is "a run that never started is none either" "0 1" "$(code run follow 7-1) $(code run result 7-1)"
is "a number that is a path is refused" 1 "$(code run start ../x <<<'true')"

python3 - "$WORKFLOW" "$T/job.sh" "$HERE/release-run.sh" <<'PY'
import re, sys, yaml
steps = yaml.safe_load(open(sys.argv[1], encoding="utf-8"))["jobs"]["deploy"]["steps"]
text = lambda step: (step.get("with") or {}).get("script", "")
at = lambda part: [i for i, step in enumerate(steps) if part in text(step)]
start, follow, result = (at("release-run.sh %s " % word) for word in ("start", "follow", "result"))
sync = [i for i, step in enumerate(steps) if "scp-action" in step.get("uses", "")]
assert len(start) == len(sync) == 1 and len(result) == 2 and len(follow) == 9
assert at("# running:begin")[0] < sync[0] < start[0] < follow[0] and follow[-1] < result[0] and result[1] == len(steps) - 1
# A cut start or reader goes on to the next reader; only the result decides.
for i in start + follow + result[:1]: assert steps[i]["continue-on-error"] is True
assert "continue-on-error" not in steps[result[1]] and "if" not in steps[result[0]]
# The readers together last longer than the longest release, and each outlives its own part.
minutes = lambda step: int(step["with"]["command_timeout"].rstrip("m"))
script = open(sys.argv[3], encoding="utf-8").read(); value = lambda name: int(re.search(name + r":-(\d+)m?\}", script)[1])
part = value("RELEASE_PART") / 60
assert part * len(follow) > value("RELEASE_LIMIT") + value("RELEASE_GRACE")
for i in follow: assert text(steps[i]).strip().endswith('" part') and part < minutes(steps[i]) <= part + 3
backup = at("predeploy-backup.sh")
assert len(backup) == 1 and "flock -w 3 9 ||" in text(steps[backup[0]]) and sync[0] < backup[0] < start[0]
for before, now in [*zip(follow, follow[1:]), result]: assert steps[now]["if"] == "steps.%s.outcome == 'failure'" % steps[before]["id"]
job = text(steps[start[0]]).split("<<'HAMSU_RELEASE'\n")[1].split("\nHAMSU_RELEASE\n")
assert len(job) == 2 and not job[1].strip()
for name in ("lock", "hold"): assert "# %s:begin" % name in job[0]
assert "${{ secrets" not in job[0]
open(sys.argv[2], "w", encoding="utf-8").write(job[0])
PY
echo "ok - the workflow starts once, follows, and lets the last step decide"
is "the release script is valid" 0 "$(code bash -n "$T/job.sh")"
