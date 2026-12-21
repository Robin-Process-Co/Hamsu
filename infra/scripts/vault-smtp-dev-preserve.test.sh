#!/usr/bin/env bash
# Static regression check: deploy-time Vault SMTP scripts must never replace the operator's
# saved SMTP password or the live settings file (incident 2026-12-21, TASK 13A).
set -euo pipefail
cd "$(dirname "$0")/../.."

fail() { echo "FAIL: $*"; exit 1; }
pass() { echo "PASS: $*"; }

boot=infra/scripts/vault-smtp-dev-bootstrap.sh
verify=infra/scripts/vault-smtp-dev-verify.sh
smoke=infra/scripts/vault-smtp-dev-mailpit-smoke.sh

# Bootstrap: the only synthetic write sits behind a "no metadata yet" guard.
puts=$(grep -c 'kv put secret/dev/main/smtp' "$boot" || true)
[[ "$puts" == "1" ]] || fail "bootstrap must have exactly one guarded SMTP kv put (found $puts)"
python3 - "$boot" <<'PY' || exit 1
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
guard = re.search(r"if vault_cli kv metadata get secret/dev/main/smtp[^\n]*\n(.*?)\nfi\n", text, re.S)
if not guard or "kv put secret/dev/main/smtp" not in guard.group(1).split("else", 1)[-1]:
    print("FAIL: bootstrap SMTP kv put is not inside the empty-store branch"); sys.exit(1)
PY
pass "bootstrap seeds the synthetic secret only on an empty store"

# Verify and smoke: read-only for the store.
for f in "$verify" "$smoke"; do
  if grep -nE 'kv (put|patch|rollback|delete|destroy)' "$f"; then fail "$f writes the SMTP secret"; fi
done
pass "verify and Mailpit smoke never write the SMTP secret"

# Smoke: never touches the live settings file mounted into identity-service.
if grep -n 'infra/runtime/smtp/settings.json' "$smoke"; then fail "smoke references the live SMTP settings file"; fi
pass "Mailpit smoke uses a temporary settings overlay"
