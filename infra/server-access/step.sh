# Read-only: whether the stopped release of 19:38:26-29 UTC signed in to this host. Counts and times only.
set -euo pipefail
export LC_ALL=C
date -u '+now %F %T UTC'
journalctl -u ssh -u sshd --utc --since '2026-12-27 19:36:00 UTC' --until '2026-12-27 19:41:00 UTC' -o short-iso --no-pager 2>/dev/null | grep -E 'Accepted|Failed|Disconnected|session (opened|closed)' | sed -E 's/from [^ ]+ port [0-9]+/from <x>/; s/user root [^ ]+ port [0-9]+/user root <x>/; s/(SHA256:).*/\1<x>/' | cut -c1-140 || true
echo "== end"
