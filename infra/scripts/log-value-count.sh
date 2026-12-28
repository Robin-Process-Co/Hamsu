#!/usr/bin/env bash
# Do the logs of this host hold a stored personal value, a code or a token? Authorized Linux host or CI.
#
# Compares the values that identity-service has stored with the logs of every container on the host, stopped
# ones included, and with log files outside Docker. It prints names of containers and counts, never a value.
# Read-only: the database session is read-only, no container is changed or inspected for its environment.
# Values are held in a memory directory that only root can read and that is removed at the end.
#
# Usage: log-value-count.sh MARKER SINCE
#   MARKER  a harmless word that is known to be in one of the logs. Not found: the search does not work, FAIL.
#   SINCE   start of the test traffic (UTC, 2026-12-28T10:00:00Z). A container created later has lost its
#           earlier log, so the result is not complete, FAIL.
# EXTRA_VALUES_FILE: values that were refused and therefore never stored, one "kind|value" per line, with
# the kinds below; a file that only root can read. Overridable for tests: MAIN_PG, LOG_DIRS, CONTAINERS.
#
# A code or a link token is stored as a hash. So the six-digit numbers and the 43-character words of the
# logs are hashed and compared; no stored code is worked out, and nothing of a log goes to the database.
# A line is read as it stands, with its escapes (\n, \u0020, %3D) resolved, with Persian digits as Latin
# ones, and with the spaces and hyphens between digits left out. Counts are lines, not values.
set -euo pipefail
export LC_ALL=C
umask 077

ROOT="${HAMSU_ROOT:-/opt/hamsu}"
if [[ -z "${MAIN_PG:-}" ]]; then
  export HAMSU_ROOT="$ROOT"
  MAIN_PG="$(bash "$ROOT/infra/scripts/compose-files.sh") exec -T postgres psql -U hamsu"
fi
LOG_DIRS="${LOG_DIRS:-$ROOT/var /var/log/nginx}"
fail() { echo "log-value-count: FAIL - $*"; exit 1; }

marker="${1:-}" since="${2:-}"
[[ "$marker" =~ ^[A-Za-z0-9-]{8,64}$ ]] || fail "a marker of 8 to 64 letters, digits or hyphens is required"
[[ "$since" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || fail "the start of the traffic is required (UTC)"
# A start in the future would call every container old enough.
[[ ! "$since" > "$(date -u +%Y-%m-%dT%H:%M:%SZ)" ]] || fail "the start of the traffic is in the future"

tmp=$(mktemp -d "$([[ -w /dev/shm ]] && echo /dev/shm || echo /tmp)/lvc.XXXXXXXX")
trap 'rm -rf -- "${tmp:?}"' EXIT

ask() { $MAIN_PG -d identity -X -q -v ON_ERROR_STOP=1 -At -F '|' -c 'SET default_transaction_read_only = on' -f - 2>/dev/null; }

# A mobile number is compared by its last ten digits: with or without the country code or the zero.
ask >"$tmp/stored" <<'SQL' || fail "the stored values cannot be read"
SELECT DISTINCT kind || '|' || value FROM (
  SELECT 'national' AS kind, national_id_number AS value FROM iranian_national_identity
  UNION ALL SELECT 'national', ceo_national_code FROM organization_operator
  UNION ALL SELECT 'national', company_national_id FROM organization
  UNION ALL SELECT 'national', passport_number FROM passport_document
  UNION ALL SELECT 'mobile', right(regexp_replace(e164_number, '\D', '', 'g'), 10) FROM mobile_contact
  UNION ALL SELECT 'mobile', right(regexp_replace(ceo_mobile_e164, '\D', '', 'g'), 10) FROM organization_operator
  UNION ALL SELECT 'email', lower(email) FROM user_account
  UNION ALL SELECT 'email', lower(email) FROM registration_request
  UNION ALL SELECT 'session', session_id::text FROM auth_session
  -- An unfinished registration has its values only here.
  UNION ALL SELECT 'national', payload->>'nationalId' FROM registration_request
  UNION ALL SELECT 'mobile', right(regexp_replace(payload->>'mobile', '\D', '', 'g'), 10) FROM registration_request
  UNION ALL SELECT 'hash', code_hash FROM auth_challenge
  UNION ALL SELECT 'hash', token_hash FROM registration_password_continuation
) s WHERE value IS NOT NULL AND value !~ '[|\n]'
SQL
if [[ -n "${EXTRA_VALUES_FILE:-}" ]]; then
  [[ "$(stat -c %a "$EXTRA_VALUES_FILE")" =~ ^[46]00$ ]] || fail "the file of refused values can be read by others"
  ! grep -qvE '^(national|mobile|email|session)\|[^|]+$' "$EXTRA_VALUES_FILE" || fail "the file of refused values has an unknown line"
  cat "$EXTRA_VALUES_FILE" >>"$tmp/stored"
fi
# Reads a log from standard input and prints the counts of the lines that hold a value, or fails.
cat >"$tmp/search.py" <<'PY'
import hashlib, re, sys

KINDS = ("national", "mobile", "email", "session")
stored = {kind: set() for kind in KINDS + ("hash",)}
with open(sys.argv[1], encoding="utf-8") as rows:
    for row in rows:
        kind, value = row.rstrip("\n").split("|", 1)
        if len(value) >= 6:  # a shorter one would be found in anything
            stored[kind].add(value.lower())
if len(sys.argv) == 2:
    print(*(f"{kind}={len(stored[kind])}" for kind in stored))
    sys.exit()

marker = sys.argv[2]
values = {k: re.compile("|".join(map(re.escape, sorted(stored[k])))) if stored[k] else None for k in KINDS}
code = re.compile(r"(?<![0-9A-Za-z.])[0-9]{6}(?![0-9A-Za-z])")
link = re.compile(r"(?<![0-9A-Za-z_-])[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])")
token = re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}|hv[sb]\.[A-Za-z0-9_-]{20,}")
escape = re.compile(r"%([0-9A-Fa-f]{2})|\\+(?:u([0-9A-Fa-f]{4})|([nrt]))")
digits = {ord(c): str(i % 10) for i, c in enumerate("\u06f0\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669")}
between = re.compile(r"(?<=[0-9])[ \u00a0-]+(?=[0-9])")

def resolve(text):
    text = escape.sub(lambda m: " " if m[3] else chr(int(m[1] or m[2], 16)), text)
    try:  # %DB%B1 is one Persian digit in two bytes
        return text.encode("latin-1").decode("utf-8")
    except UnicodeError:
        return text

def forms(line):
    seen = [line]
    for _ in range(2):  # a value that was escaped twice
        seen.append(resolve(seen[-1]))
    latin = [text.translate(digits) for text in seen]
    return set(seen + latin + [between.sub("", text) for text in latin])

count = dict.fromkeys(KINDS + ("code", "link", "token", "marker", "lines"), 0)
hashed = lambda pattern, texts: any(hashlib.sha256(w.encode()).hexdigest() in stored["hash"] for t in texts for w in pattern.findall(t))
for raw in sys.stdin.buffer:
    line = raw.decode("utf-8", "replace")
    texts = forms(line)
    lower = [t.lower() for t in texts]
    for kind in KINDS:
        count[kind] += bool(values[kind] and any(values[kind].search(t) for t in lower))
    count["code"] += hashed(code, texts)
    count["link"] += hashed(link, texts)
    count["token"] += any(token.search(t) for t in texts)
    count["marker"] += marker in line
    count["lines"] += 1
print(*(f"{name}={n}" for name, n in count.items()))
PY
used=$(python3 -I "$tmp/search.py" "$tmp/stored") || fail "the stored values cannot be read"
echo "values compared: $used"

found=0 marked=0 searched=0 late=0 empty=0
# Arguments: name, command that writes the log. The log is read as a stream and kept nowhere.
search() {
  local name="$1" out n
  shift
  out=$("$@" 2>&1 | python3 -I "$tmp/search.py" "$tmp/stored" "$marker" 2>/dev/null) || fail "$name cannot be searched"
  [[ "$out" =~ ^national=[0-9]+\ mobile=[0-9]+\ email=[0-9]+\ session=[0-9]+\ code=[0-9]+\ link=[0-9]+\ token=[0-9]+\ marker=([0-9]+)\ lines=([0-9]+)$ ]] || fail "$name cannot be searched"
  marked=$((marked + BASH_REMATCH[1]))
  [[ "${BASH_REMATCH[2]}" -gt 0 ]] || empty=$((empty + 1))
  for n in $(grep -oE '(national|mobile|email|session|code|link|token)=[0-9]+' <<<"$out" | cut -d= -f2); do found=$((found + n)); done
  searched=$((searched + 1))
  echo "$name: $out"
}

ids=${CONTAINERS:-$(docker ps -aq --no-trunc)}
[[ -n "$ids" ]] || fail "no container was found"
for id in $ids; do
  IFS='|' read -r name created driver size < <(docker inspect -f '{{.Name}}|{{.Created}}|{{.HostConfig.LogConfig.Type}}|{{index .HostConfig.LogConfig.Config "max-size"}}' "$id")
  note=""
  [[ "${created:0:19}Z" < "$since" ]] || { late=$((late + 1)); note+=" (created after the start of the traffic)"; }
  [[ -z "$size" ]] || note+=" (its log is cut at $size)"
  search "${name#/}$note [$driver]" docker logs "$id"
done
files=0
for dir in $LOG_DIRS; do
  [[ -d "$dir" ]] || continue
  while IFS= read -r -d '' file; do
    case "$file" in *.gz) search "file ${file##*/}" gzip -cd -- "$file" ;; *) search "file ${file##*/}" cat -- "$file" ;; esac
    files=$((files + 1))
  done < <(find "$dir" -type f \( -name '*.log' -o -name '*.log.*' \) -print0)
done

echo "searched=$searched files=$files empty=$empty created_late=$late marker_lines=$marked found=$found"
[[ "$found" -eq 0 ]] || fail "a value is in a log; stop and contain, and report the place, not the value"
[[ "$marked" -gt 0 ]] || fail "the marker was not found, so a count of zero proves nothing"
[[ "$late" -eq 0 ]] || fail "a container is younger than the traffic; its earlier log is gone"
for kind in national mobile email hash; do [[ " $used " != *" $kind=0 "* ]] || fail "no stored value of the kind $kind; zero proves nothing"; done
echo "log-value-count: PASS"
