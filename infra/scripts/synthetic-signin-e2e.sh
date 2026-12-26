#!/usr/bin/env bash
# Synthetic sign-in check on a running development stack: password, OTP (wrong, then right), PKCE
# callback, session, logout, re-login after the OTP cooldown, logout.
#
# Mail safety (fail closed):
#   - Every outbound SMTP connection from the identity container (TCP 25/465/587/2525, any
#     destination) is redirected to a disposable sink BEFORE any synthetic account exists.
#   - A probe must show that the configured relay's address answers as the sink, or the run stops
#     before creating anything.
#   - Synthetic addresses use the reserved `.invalid` domain (RFC 6761), which no relay can deliver.
#   - Cleanup removes the synthetic account first and the redirect last. If the script is killed,
#     the redirect stays in place (mail is held, never sent); remove it with `--cleanup`.
# Prints check results only: no passwords, codes, cookies, tokens or message bodies.
set -euo pipefail

IDC="${HAMSU_IDENTITY_CONTAINER:-hamsu-dev-identity-service-1}"
PGC="${HAMSU_PG_MAIN_CONTAINER:-hamsu-dev-postgres-1}"
ORIGIN="${HAMSU_PUBLIC_ORIGIN:-$(sed -n 's/^PUBLIC_APP_URL=//p' "${HAMSU_ROOT:-/opt/hamsu}/.env" 2>/dev/null || true)}"
NODE_IMAGE="node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33"
SINK=hamsu-synthetic-smtp-sink
TAG=hamsu-synthetic-smtp-sink
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORTS="25 465 587 2525"

netns() { nsenter -t "$(docker inspect -f '{{.State.Pid}}' "$IDC")" -n "$@"; }

remove_redirect() {
  local n=0 rule
  while rule="$(netns iptables -t nat -S OUTPUT | grep -m1 "$TAG")"; do
    eval "netns iptables -t nat ${rule/-A /-D }"
    n=$((n + 1))
  done
  docker rm -f "$SINK" >/dev/null 2>&1 || true
  echo "redirect_removed rules=$n remaining=$(netns iptables -t nat -S OUTPUT | grep -c "$TAG" || true)"
}

if [[ "${1:-}" == "--cleanup" ]]; then remove_redirect; exit 0; fi
[[ -n "$ORIGIN" ]] || { echo "PUBLIC_APP_URL is not set" >&2; exit 2; }
if [[ "${HAMSU_SYNTHETIC_E2E_CONFIRM:-}" != "1" ]]; then
  echo "Refusing to run. Set HAMSU_SYNTHETIC_E2E_CONFIRM=1 for an authorized synthetic sign-in check." >&2
  exit 2
fi
[[ "$(id -u)" == 0 ]] || { echo "Run as root (iptables inside the identity network namespace)." >&2; exit 2; }

W="$(mktemp -d /tmp/hamsu-synthetic.XXXX)"; chmod 755 "$W"
EMAIL="synthetic.signin.$(python3 -c 'import secrets;print(secrets.token_hex(5))')@hamsu-synthetic.invalid"
ACCOUNT_CREATED=0
WATCH=""

cleanup() {
  set +e
  [[ -n "$WATCH" ]] && kill "$WATCH" 2>/dev/null
  if [[ "$ACCOUNT_CREATED" == 1 ]]; then
    docker exec -e EMAIL="$EMAIL" "$IDC" node /tmp/hamsu-synthetic-kc.mjs delete
    docker exec "$PGC" psql -U hamsu -d identity -Atc \
      "UPDATE user_account SET status='disabled', deactivation_reason='password_replacement_required', updated_at=NOW() WHERE email='$EMAIL'" >/dev/null \
      && echo "synthetic_account_disabled"
  fi
  docker exec "$IDC" rm -f /tmp/hamsu-synthetic-kc.mjs /tmp/hamsu-synthetic-acct.json
  remove_redirect
  rm -rf "$W"
}
trap cleanup EXIT

# 1) Sink and redirect first.
cp "$HERE/synthetic-smtp-sink.js" "$HERE/synthetic-signin-flow.mjs" "$W/"; chmod 644 "$W"/*
NET="$(docker inspect "$IDC" --format '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}' | awk '{print $1}')"
docker rm -f "$SINK" >/dev/null 2>&1 || true
docker run -d --name "$SINK" --network "$NET" -v "$W/synthetic-smtp-sink.js:/sink.js:ro" "$NODE_IMAGE" node /sink.js >/dev/null
sleep 2
SINK_IP="$(docker inspect "$SINK" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')"
[[ -n "$SINK_IP" ]] || { echo "sink has no address"; exit 1; }
for port in $PORTS; do
  netns iptables -t nat -I OUTPUT -p tcp --dport "$port" ! -d "$SINK_IP" -m comment --comment "$TAG" -j DNAT --to-destination "$SINK_IP:25"
done

# 2) Prove the configured relay now reaches the sink, before any account exists.
probe='const fs=require("fs"),net=require("net"),dns=require("dns");
const j=JSON.parse(fs.readFileSync(process.env.SMTP_SETTINGS_PATH,"utf8"));
dns.resolve4(String(j.host),(e,a)=>{const ip=e?String(j.host):a[0];
 const s=net.connect(Number(j.port||25),ip);let b="";
 s.on("data",c=>{b+=c;if(b.includes("\n")){console.log(b.startsWith("220 sink")?"relay_answers_as_sink":"REAL_RELAY_REACHABLE");process.exit(0);}});
 s.on("error",()=>{console.log("relay_unreachable");process.exit(0);});setTimeout(()=>{console.log("probe_timeout");process.exit(0)},5000);});'
result="$(docker exec "$IDC" node -e "$probe" 2>/dev/null || true)"
result="${result%%$'\n'*}"
echo "smtp_probe=$result"
[[ "$result" == relay_answers_as_sink ]] || { echo "Stopping: SMTP is not confined to the sink."; exit 1; }

# 3) Synthetic account (Keycloak + identity row), random password kept only in the work dir.
python3 - "$W/acct.json" "$EMAIL" <<'PY'
import json, secrets, sys
json.dump({"email": sys.argv[2], "password": "Aa9!" + secrets.token_urlsafe(18)}, open(sys.argv[1], "w"))
PY
chmod 644 "$W/acct.json"
cat > "$W/kc.mjs" <<'JS'
import fs from "fs";
const base = process.env.KEYCLOAK_BASE_URL.replace(/\/$/, ""), realm = process.env.KEYCLOAK_REALM;
const tok = (await (await fetch(base + "/realms/master/protocol/openid-connect/token", { method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: process.env.KEYCLOAK_ADMIN, password: process.env.KEYCLOAK_ADMIN_PASSWORD }) })).json()).access_token;
const h = { Authorization: "Bearer " + tok, "Content-Type": "application/json" };
const find = async (email) => (await (await fetch(base + "/admin/realms/" + realm + "/users?email=" + encodeURIComponent(email) + "&exact=true", { headers: h })).json())[0];
if (process.argv[2] === "delete") {
  const u = await find(process.env.EMAIL);
  console.log(u ? "synthetic_kc_user_deleted " + (await fetch(base + "/admin/realms/" + realm + "/users/" + u.id, { method: "DELETE", headers: h })).status : "synthetic_kc_user_absent");
} else {
  const a = JSON.parse(fs.readFileSync("/tmp/hamsu-synthetic-acct.json", "utf8"));
  const r = await fetch(base + "/admin/realms/" + realm + "/users", { method: "POST", headers: h, body: JSON.stringify({ username: a.email, email: a.email, enabled: true, emailVerified: true, requiredActions: [], firstName: "Synthetic", lastName: "Signin", credentials: [{ type: "password", value: a.password, temporary: false }] }) });
  const u = await find(a.email);
  process.stdout.write(r.status === 201 && u ? u.id : "");
}
JS
docker cp "$W/kc.mjs" "$IDC:/tmp/hamsu-synthetic-kc.mjs"
docker cp "$W/acct.json" "$IDC:/tmp/hamsu-synthetic-acct.json"
ACCOUNT_CREATED=1
SUBJECT="$(docker exec "$IDC" node /tmp/hamsu-synthetic-kc.mjs create)"
[[ "$SUBJECT" =~ ^[0-9a-f-]{36}$ ]] || { echo "synthetic Keycloak user not created"; exit 1; }
docker exec "$PGC" psql -U hamsu -d identity -v ON_ERROR_STOP=1 -Atc "INSERT INTO user_account (user_account_id, keycloak_subject, account_category, email, email_verified_at, password_set_at, first_name, last_name, registration_lifecycle, status, is_foreign, created_at, updated_at, deactivation_reason) VALUES (gen_random_uuid(), '$SUBJECT', 'iranian_individual', '$EMAIL', NOW(), NOW(), 'Synthetic', 'Signin', 'active', 'active', FALSE, NOW(), NOW(), NULL)" >/dev/null
echo "synthetic_account_created domain=hamsu-synthetic.invalid"

# 4) Extract the latest code inside the sink into the work dir (never printed), then run the flow.
( while sleep 1; do
    docker exec "$SINK" node -e '
const fs=require("fs");try{const t=fs.readFileSync("/tmp/sink-mail.txt","utf8");const parts=[t];
for(const m of t.matchAll(/\r?\n\r?\n([A-Za-z0-9+\/=\r\n]{40,})/g)){try{parts.push(Buffer.from(m[1].replace(/\s/g,""),"base64").toString("utf8"))}catch{}}
parts.push(t.replace(/=\r?\n/g,"").replace(/=([0-9A-F]{2})/g,(_,h)=>String.fromCharCode(parseInt(h,16))));
for(const p of parts){const m=p.replace(/<[^>]+>/g," ").match(/(?<![0-9#])[0-9]{6}(?![0-9])/);if(m){process.stdout.write(m[0]);break}}}catch{}' \
      > "$W/code.tmp" 2>/dev/null && [[ -s "$W/code.tmp" ]] && mv "$W/code.tmp" "$W/code.txt"
  done ) &
WATCH=$!
docker run --rm --network host -e ORIGIN="$ORIGIN" -v "$W:/w" "$NODE_IMAGE" node /w/synthetic-signin-flow.mjs
echo "sink_messages=$(docker logs "$SINK" 2>&1 | grep -c accepted || true)"
