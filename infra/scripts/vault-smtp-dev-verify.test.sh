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
  # The shell has made the password file by now; its rights are those a reader would meet.
  exec) stat -c %a "$work/var/vault/rendered/smtp_password" >> "$work/modes"; echo synthetic-mail-password ;;
  *) exit 1 ;;
esac
EOF

evidence="$work/var/smtp-readiness/dev-host-verify.md"
verify() { HAMSU_ROOT="$work" HAMSU_DEPLOYED_REVISION=synthetic-revision bash "$work/infra/scripts/vault-smtp-dev-verify.sh"; }

verify > "$work/out" 2>&1 || { cat "$work/out"; fail "the check refused a correct image"; }
grep -q synthetic-revision "$evidence" || fail "no evidence was written"
if grep -q synthetic-mail-password "$work/out" "$evidence"; then fail "the password was printed"; fi
[[ ! -e "$work/var/vault/rendered/smtp_password" ]] || fail "the password file was left behind"
[[ "$(sort -u "$work/modes")" == 600 ]] || { cat "$work/modes"; fail "others could read the password file"; }
echo "OK a correct image passes, without packages on the host"

# An image that takes the password of the environment must be refused, and leave no evidence.
rm "$evidence"
# refused NAME PASSWORD STEP: an image whose mail code answers with the expression PASSWORD fails at STEP.
refused() {
  docker rm "$container" >/dev/null
  docker build -q -t "hamsu/identity-service:ci-mail-$1" - >/dev/null <<EOF
FROM hamsu/identity-service:ci-mail-check
RUN echo 'exports.resolveSmtpTransportConfig = () => ({ password: $2 });' > dist/mail.js
EOF
  container="$(docker create "hamsu/identity-service:ci-mail-$1")"
  sed -i "s/^  ps) .*/  ps) echo $container ;;/" "$work/compose"
  if verify > "$work/out" 2>&1; then fail "the image $1 passed"; fi
  grep -q env_fallback_used "$work/out" && grep -q "^FAIL: $3" "$work/out" || { cat "$work/out"; fail "$1 was refused for another reason"; }
  [[ ! -e "$evidence" ]] || fail "evidence was written for the image $1"
  [[ ! -e "$work/var/vault/rendered/smtp_password" ]] || fail "the password file was left behind by the image $1"
  echo "OK the image $1 is refused"
}
refused environment-only 'process.env.SMTP_PASSWORD' 'resolve/no-env-fallback'
# Right as long as the file has a password, wrong once it is empty: only the second check can see this one.
refused file-or-environment 'require("fs").readFileSync(process.env.SMTP_PASSWORD_FILE, "utf8").trim() || process.env.SMTP_PASSWORD' 'empty file fail-closed'
echo "vault-smtp-dev-verify.test: PASS"
