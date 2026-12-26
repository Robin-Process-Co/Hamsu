# Unauthenticated look at the provider addresses. No credential, no personal data, no message; changes nothing.
export LC_ALL=C
probe() { # name, curl arguments
  local n="$1"; shift
  { echo "== $n"; curl -sS -m 15 -D - "$@" 2>&1 | tr -d '\r' | grep -viE '^(set-cookie|report-to|nel|cf-ray|date):' | sed -E 's/<style.*<\/style>//; s/<[^>]*>/ /g' | tr -s ' \n' | head -c 900; echo; } 2>&1
}
d=$(mktemp -d)
probe "finnotech root" https://api.finnotech.ir/ >"$d/1" &
probe "finnotech token, no credentials" -X POST -H 'Content-Type: application/json' -d '{}' https://api.finnotech.ir/dev/v2/oauth2/token >"$d/2" &
probe "sandbox token, no credentials" -X POST -H 'Content-Type: application/json' -d '{}' https://sandboxapi.finnotech.ir/dev/v2/oauth2/token >"$d/3" &
probe "magfa root" https://sms.magfa.com/ >"$d/4" &
probe "magfa balance, no credentials" -H 'Accept: application/json' https://sms.magfa.com/api/http/sms/v2/balance >"$d/5" &
wait; cat "$d"/[1-5]; rm -r "$d"
echo "== end"
