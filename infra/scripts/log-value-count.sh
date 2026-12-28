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
# logs are hashed and compared; no stored code is worked out.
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

tmp=$(mktemp -d "$([[ -w /dev/shm ]] && echo /dev/shm || echo /tmp)/lvc.XXXXXXXX")
trap 'rm -rf -- "${tmp:?}"' EXIT

ask() { $MAIN_PG -d identity -X -q -v ON_ERROR_STOP=1 -At -F '|' -c 'SET default_transaction_read_only = on' -f - 2>/dev/null; }

# A mobile number is compared by its last ten digits, so every way of writing it is found.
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
) s WHERE value IS NOT NULL AND value !~ '[|\n]'
SQL
if [[ -n "${EXTRA_VALUES_FILE:-}" ]]; then
  [[ "$(stat -c %a "$EXTRA_VALUES_FILE")" =~ ^[46]00$ ]] || fail "the file of refused values can be read by others"
  grep -qvE '^(national|mobile|email|session)\|[^|]+$' "$EXTRA_VALUES_FILE" && fail "the file of refused values has an unknown line"
  cat "$EXTRA_VALUES_FILE" >>"$tmp/stored"
fi
# A value under six characters would be found in anything.
KINDS=(national mobile email session)
used=""
for kind in "${KINDS[@]}"; do
  sed -n "s/^$kind|//p" "$tmp/stored" | awk 'length >= 6' | sort -u >"$tmp/$kind"
  [[ "$kind" != email ]] || { sed 's/@/%40/' "$tmp/email" >"$tmp/encoded" && cat "$tmp/encoded" >>"$tmp/email"; }
  used+=" $kind=$(sed -n "s/^$kind|//p" "$tmp/stored" | awk 'length >= 6' | sort -u | grep -c . || true)"
done
hashes=$(ask <<<"SELECT (SELECT count(*) FROM auth_challenge), (SELECT count(*) FROM registration_password_continuation)") || fail "the stored hashes cannot be counted"
[[ "$hashes" =~ ^[0-9]+\|[0-9]+$ ]] || fail "the stored hashes cannot be counted"
echo "values compared:$used code_hashes=${hashes%|*} link_hashes=${hashes#*|}"

lines_with() { [[ -s "$2" ]] || { echo 0; return; }; grep -aicF -f "$2" "$1" || true; }
# Arguments: log, pattern of a candidate, table and column of its SHA-256.
hashed() {
  { echo 'CREATE TEMP TABLE c (w text); COPY c FROM stdin;'
    grep -aoP "$2" "$1" | sort -u || true
    printf '%s\n' '\.' "SELECT count(DISTINCT w) FROM c JOIN $3 s ON s.$4 = encode(sha256(convert_to(w, 'UTF8')), 'hex');"
  } | ask
}

found=0 marked=0 searched=0 late=0 empty=0
# Arguments: name, file with its log.
search() {
  local line="$1:" n kind
  for kind in "${KINDS[@]}"; do n=$(lines_with "$2" "$tmp/$kind"); line+=" $kind=$n"; found=$((found + n)); done
  n=$(hashed "$2" '(?<![0-9A-Za-z.])[0-9]{6}(?![0-9A-Za-z])' auth_challenge code_hash) || fail "the codes cannot be compared"
  [[ "$n" =~ ^[0-9]+$ ]] || fail "the codes cannot be compared"; line+=" code=$n"; found=$((found + n))
  n=$(hashed "$2" '(?<![0-9A-Za-z_-])[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])' registration_password_continuation token_hash) || fail "the link tokens cannot be compared"
  [[ "$n" =~ ^[0-9]+$ ]] || fail "the link tokens cannot be compared"; line+=" link=$n"; found=$((found + n))
  n=$(grep -acE 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}|hv[sb]\.[A-Za-z0-9_-]{20,}' "$2" || true); line+=" token=$n"; found=$((found + n))
  n=$(grep -acF -- "$marker" "$2" || true); marked=$((marked + n))
  searched=$((searched + 1))
  [[ -s "$2" ]] || empty=$((empty + 1))
  echo "$line lines=$(wc -l <"$2")"
}

ids=${CONTAINERS:-$(docker ps -aq --no-trunc)}
[[ -n "$ids" ]] || fail "no container was found"
for id in $ids; do
  IFS='|' read -r name created driver size < <(docker inspect -f '{{.Name}}|{{.Created}}|{{.HostConfig.LogConfig.Type}}|{{index .HostConfig.LogConfig.Config "max-size"}}' "$id")
  docker logs "$id" >"$tmp/log" 2>&1 || fail "the log of ${name#/} cannot be read"
  note=""
  [[ "${created:0:19}Z" < "$since" ]] || { late=$((late + 1)); note+=" (created after the start of the traffic)"; }
  [[ -z "$size" ]] || note+=" (its log is cut at $size)"
  search "${name#/}$note [$driver]" "$tmp/log"
done
files=0
for dir in $LOG_DIRS; do
  [[ -d "$dir" ]] || continue
  while IFS= read -r -d '' file; do
    case "$file" in *.gz) gzip -cd -- "$file" >"$tmp/log" ;; *) cat -- "$file" >"$tmp/log" ;; esac
    search "file ${file##*/}" "$tmp/log"; files=$((files + 1))
  done < <(find "$dir" -type f \( -name '*.log' -o -name '*.log.*' \) -print0)
done

echo "searched=$searched files=$files empty=$empty created_late=$late marker_lines=$marked found=$found"
[[ "$found" -eq 0 ]] || fail "a value is in a log; stop and contain, and report the place, not the value"
[[ "$marked" -gt 0 ]] || fail "the marker was not found, so a count of zero proves nothing"
[[ "$late" -eq 0 ]] || fail "a container is younger than the traffic; its earlier log is gone"
for kind in national mobile email; do [[ -s "$tmp/$kind" ]] || fail "no stored value of the kind $kind; zero proves nothing"; done
[[ "${hashes%|*}" -gt 0 ]] || fail "no stored code; zero proves nothing"
echo "log-value-count: PASS"
