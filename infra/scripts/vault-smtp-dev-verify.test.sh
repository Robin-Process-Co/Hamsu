#!/usr/bin/env bash
# The mail password check of a release with the real image of identity-service, on a host that has only what
# a release copies: no node_modules. Vault and Compose are stand-ins; the password is synthetic. CI only.
set -euo pipefail
cd "$(dirname "$0")/../.."
work="$(mktemp -d)"; container=""
trap 'docker rm -f "$container" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

docker build -q -f services/identity-service/Dockerfile -t hamsu/identity-service:ci-mail-check . >/dev/null
container="$(docker create hamsu/identity-service:ci-mail-check)"

mkdir -p "$work/infra/scripts" "$work/infra/vault/lab" "$work/var/vault/keys"
cp infra/scripts/vault-smtp-dev-verify.sh "$work/infra/scripts/"
cp infra/vault/lab/prove-smtp-resolve.cjs "$work/infra/vault/lab/"
echo '{"root_token":"synthetic"}' > "$work/var/vault/keys/init.json"
printf 'echo "bash %s/compose"\n' "$work" > "$work/infra/scripts/compose-files.sh"
cat > "$work/compose" <<EOF
case "\$1" in
  ps) echo "$container" ;;
  exec) echo synthetic-mail-password ;;
  *) exit 1 ;;
esac
EOF

evidence="$work/var/smtp-readiness/dev-host-verify.md"
verify() { HAMSU_ROOT="$work" HAMSU_DEPLOYED_REVISION=synthetic-revision bash "$work/infra/scripts/vault-smtp-dev-verify.sh"; }

verify > "$work/out" 2>&1 || { cat "$work/out"; fail "the check refused a correct image"; }
grep -q synthetic-revision "$evidence" || fail "no evidence was written"
if grep -q synthetic-mail-password "$work/out" "$evidence"; then fail "the password was printed"; fi
[[ ! -e "$work/var/vault/rendered/smtp_password" ]] || fail "the password file was left behind"
echo "OK a correct image passes, without packages on the host"

# An image that takes the password of the environment must be refused, and leave no evidence.
rm "$evidence"; docker rm "$container" >/dev/null
docker build -q -t hamsu/identity-service:ci-mail-fallback - >/dev/null <<'EOF'
FROM hamsu/identity-service:ci-mail-check
RUN echo 'exports.resolveSmtpTransportConfig = () => ({ password: process.env.SMTP_PASSWORD });' > dist/mail.js
EOF
container="$(docker create hamsu/identity-service:ci-mail-fallback)"
sed -i "s/^  ps) .*/  ps) echo $container ;;/" "$work/compose"
if verify > "$work/out" 2>&1; then fail "an image that falls back to the environment passed"; fi
grep -q env_fallback_used "$work/out" || { cat "$work/out"; fail "refused for another reason"; }
[[ ! -e "$evidence" ]] || fail "evidence was written for a refused image"
echo "OK an image that falls back to the environment is refused"
echo "vault-smtp-dev-verify.test: PASS"
