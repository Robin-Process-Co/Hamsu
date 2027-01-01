#!/usr/bin/env bash
# Public hostname, CORS and framing rules (D-135, D-143 amendment 2026-12-24) on the real edge
# image, the real templates and the deployed Kong image. CI or an isolated Linux host.
# The applications behind them are stand-ins, certificates are self-signed, nothing is public.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MAIN="$(sed -n 's/^MAIN_PUBLIC_HOST=//p' "$ROOT_DIR/infra/nginx/main-public.env")"
ADMIN="$(sed -n 's/^ADMIN_PUBLIC_HOST=//p' "$ROOT_DIR/infra/nginx/admin-public.env")"
# Names of another environment: this one refuses them like any unknown name.
OTHER_MAIN=app-hamsu.com
OTHER_ADMIN=norvex407.site
RETIRED=admin.149-33-57-212.sslip.io
TRANSITION=app.149-33-57-212.sslip.io
P="hamsu-edge-$$"
WORK="$(mktemp -d)"
chmod 0755 "$WORK"
KONG_IMAGE="$(grep -oE 'ghcr\.io/robin-process-co/hamsu-kong@sha256:[0-9a-f]{64}' "$ROOT_DIR/docker-compose.dev.yml" | head -n 1)"
cleanup() {
  docker rm -f "$P-edge" "$P-kong" "$P-apps" >/dev/null 2>&1 || true
  docker network rm "$P" >/dev/null 2>&1 || true
  rm -rf "$WORK" 2>/dev/null || true
}
trap cleanup EXIT
trap 'echo "setup failed at line $LINENO" >&2; docker logs --tail 20 "$P-edge" >&2 || true' ERR

PASS=0
FAIL=0
check() { # description, expected, actual
  if [[ "$2" == "$3" ]]; then PASS=$((PASS + 1)); echo "PASS $1"
  else FAIL=$((FAIL + 1)); echo "FAIL $1: expected [$2], got [$3]"; fi
}

mkdir -p "$WORK/infra/nginx" "$WORK/var/nginx/hamsu" "$WORK/var/certbot/www/.well-known/acme-challenge" "$WORK/var/certbot/conf"
cp "$ROOT_DIR"/infra/nginx/*.template "$ROOT_DIR"/infra/nginx/*.conf "$ROOT_DIR"/infra/nginx/*-public.env "$WORK/infra/nginx/"
printf 'proxy_set_header X-Edge-Stand-In 1;\n' > "$WORK/var/nginx/hamsu/edge-auth-header.conf"
printf 'acme-ok' > "$WORK/var/certbot/www/.well-known/acme-challenge/probe"
for h in "$MAIN" "$ADMIN" "$RETIRED" "$TRANSITION"; do
  mkdir -p "$WORK/var/certbot/conf/live/$h"
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=$h" -addext "subjectAltName=DNS:$h" \
    -keyout "$WORK/var/certbot/conf/live/$h/privkey.pem" -out "$WORK/var/certbot/conf/live/$h/fullchain.pem" 2>/dev/null
  # The edge as an earlier release left it: every name, retired ones included, has servers.
  case "$h" in "$MAIN"|"$TRANSITION") plane=main ;; *) plane=admin ;; esac
  # The Main map is defined once per file, so the retired copy is a plain server.
  printf 'server { listen 80; server_name %s; return 301 https://%s/; }\n' "$h" "$h" >> "$WORK/var/nginx/hamsu/$plane-http.conf"
  printf 'server { listen 443 ssl; server_name %s; ssl_certificate /etc/letsencrypt/live/%s/fullchain.pem; ssl_certificate_key /etc/letsencrypt/live/%s/privkey.pem; return 200 "OLD"; }\n' \
    "$h" "$h" "$h" >> "$WORK/var/nginx/hamsu/$plane-https.conf"
done

cat > "$WORK/apps.conf" <<'EOF'
server { listen 3000; default_type text/plain; location = /seen-address { return 200 "$http_x_forwarded_for"; } location = /seen-target { return 200 "$http_x_forwarded_host $http_x_forwarded_port $http_x_forwarded_proto"; } location = /stored { add_header Cache-Control "public, max-age=60"; return 200 "stored"; } location = /prerendered { add_header Cache-Control "s-maxage=31536000"; return 200 "page"; } location ^~ /_next/static/ { add_header Cache-Control "public, max-age=31536000, immutable"; return 200 "file"; } location / { return 200 "MAIN-APP"; } }
server { listen 3100; default_type text/plain; location = /seen-address { return 200 "$http_x_forwarded_for"; } location = /seen-target { return 200 "$http_x_forwarded_host $http_x_forwarded_port $http_x_forwarded_proto"; } location / { return 200 "ADMIN-APP"; } }
server { listen 3001; default_type text/plain; location = /api/v1/auth/seen-address { return 200 "$http_x_forwarded_for"; } location / { return 200 "IDENTITY"; } }
server { listen 8080; default_type text/plain; add_header X-Frame-Options SAMEORIGIN; add_header Content-Security-Policy "frame-ancestors 'self'"; location = /realms/hamsu-main/seen-target { return 200 "$http_x_forwarded_host $http_x_forwarded_port $http_x_forwarded_proto"; } location / { return 200 "IDP"; } }
EOF

docker build -q -t "$P-image" "$ROOT_DIR/infra/docker/nginx-edge" >/dev/null
docker network create "$P" >/dev/null
docker run -d --name "$P-apps" --network "$P" --network-alias frontend --network-alias admin-panel \
  --network-alias identity-service --network-alias keycloak \
  -v "$WORK/apps.conf:/etc/nginx/conf.d/default.conf:ro" "$P-image" >/dev/null
docker run -d --name "$P-kong" --network "$P" --network-alias kong -e KONG_DATABASE=off \
  -e KONG_DECLARATIVE_CONFIG=/kong/kong.yml -e KONG_PLUGINS=bundled,cors,correlation-id -e KONG_NGINX_WORKER_PROCESSES=1 \
  -v "$ROOT_DIR/infra/kong/kong.yml:/kong/kong.yml:ro" "$KONG_IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$P-kong" kong health >/dev/null 2>&1 && break; sleep 1; done
docker run -d --name "$P-edge" --network "$P" -p 127.0.0.1:18080:80 -p 127.0.0.1:18443:443 \
  -v "$WORK/infra/nginx/edge.conf:/etc/nginx/conf.d/default.conf:ro" -v "$WORK/var/nginx/hamsu:/etc/nginx/hamsu:ro" \
  -v "$WORK/var/certbot/www:/var/www/certbot:ro" -v "$WORK/var/certbot/conf:/etc/letsencrypt:ro" "$P-image" >/dev/null

# Every request goes to this edge, whatever name it carries. No request leaves the host.
req() { curl -sk -m 10 --connect-to "::127.0.0.1:18080" "$@"; }
reqs() { curl -sk -m 10 --connect-to "::127.0.0.1:18443" "$@"; }
# HTTP status, or the curl error: 52 is a connection closed without an answer, 35 a refused handshake.
code() { local out rc=0; out="$("$@" -o /dev/null -w '%{http_code}')" || rc=$?; [[ $rc -eq 0 ]] && echo "$out" || echo "curl$rc"; }
header() { local name="$1"; shift; "$@" -o /dev/null -D - | tr -d '\r' | awk -v n="${name,,}:" 'tolower($1)==n {sub(/^[^ ]+ /,""); print}'; }
body() { "$@"; }

for _ in $(seq 1 30); do [[ "$(code reqs "https://$MAIN/")" == 200 ]] && break; sleep 1; done
check "before: a retired name still answers from the earlier rendering" 200 "$(code reqs "https://$RETIRED/")"

# The deployment step: the same refresh command, for both planes.
for plane in main admin; do
  (
    export HAMSU_ROOT="$WORK" HAMSU_TLS_UNDER_TEST=1 TLS_PROFILE="$plane"
    # shellcheck disable=SC1091
    source "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh"
    nginx_test() { docker exec "$P-edge" nginx -t; }
    nginx_reload() { docker exec "$P-edge" nginx -s reload; }
    refresh_https
  )
done
for _ in $(seq 1 30); do [[ "$(body reqs "https://$ADMIN/")" == ADMIN-APP ]] && break; sleep 1; done
sleep 1

echo "== approved names"
check "Main answers over HTTPS" MAIN-APP "$(body reqs "https://$MAIN/")"
check "Admin answers over HTTPS" ADMIN-APP "$(body reqs "https://$ADMIN/login")"
check "Main HTTP redirects to its own HTTPS, path and query kept" "https://$MAIN/a?b=1" "$(header location req "http://$MAIN/a?b=1")"
check "Admin HTTP redirects to its own HTTPS" "https://$ADMIN/login" "$(header location req "http://$ADMIN/login")"
check "Admin HTTP refuses a body" 403 "$(code req -X POST "http://$ADMIN/api/auth/login")"
check "Main identity provider paths still answer" IDP "$(body reqs "https://$MAIN/realms/hamsu-main/x")"
for path in /realms/master /realms/master/protocol/openid-connect/token /realms/%6daster/x /realms//master/x \
  /realms/hamsu-main/../master/x /realms/hamsu-main/%2e%2e/master/x /realms/hamsu-services/x /realms/hamsu-main-other/x; do
  check "no other realm is public: $path" 404 "$(code reqs --path-as-is "https://$MAIN$path")"
done

echo "== client address"
for url in "https://$MAIN/seen-address" "https://$ADMIN/seen-address" "https://$MAIN/api/v1/auth/seen-address"; do
  true_address="$(body reqs "$url")"
  check "the application is told an address: $url" 1 "$(grep -cE '^[0-9.]+(, [0-9.]+)?$' <<<"$true_address")"
  check "a value that the request brings changes nothing: $url" "$true_address" "$(body reqs -H 'X-Forwarded-For: 203.0.113.7' "$url")"
done

for url in "https://$MAIN/seen-target" "https://$MAIN/realms/hamsu-main/seen-target" "https://$ADMIN/seen-target"; do
  name="${url#https://}"; name="${name%%/*}"
  check "host, port and scheme are those of the edge: $url" "$name 443 https" \
    "$(body reqs -H 'X-Forwarded-Host: probe.invalid' -H 'X-Forwarded-Port: 8443' -H 'X-Forwarded-Proto: http' "$url")"
done

echo "== every other name"
for h in "$OTHER_MAIN" "$OTHER_ADMIN" "$RETIRED" "$TRANSITION" unknown.example "www.$MAIN" "www.$ADMIN" 149.33.57.212; do
  check "HTTP $h gets no answer" curl52 "$(code req "http://$h/")"
  check "HTTPS $h is refused at the handshake" curl35 "$(code reqs "https://$h/")"
done
check "HTTP $RETIRED/login has no redirect" curl52 "$(code req "http://$RETIRED/login")"
check "HTTP without a Host is not served" curl52 "$(code req -0 -H 'Host:' "http://$MAIN/")"
for v in --http1.1 --http2; do
  # Refused: closed inside TLS (curl 52, 56 or 92 by protocol) or 421. Never content or a redirect.
  got="$(code reqs $v -H "Host: $RETIRED" "https://$MAIN/")"
  check "a retired Host inside the Main connection is refused ($v, $got)" refused "$([[ "$got" =~ ^(curl(52|56|92)|421)$ ]] && echo refused || echo "$got")"
  check "Admin Host inside the Main connection is refused ($v)" 421 "$(code reqs $v -H "Host: $ADMIN" "https://$MAIN/login")"
  check "Main Host inside the Admin connection is refused ($v)" 421 "$(code reqs $v -H "Host: $MAIN" "https://$ADMIN/")"
done
check "Main does not serve the Admin plane" main "$(header x-hamsu-plane reqs "https://$MAIN/login")"

echo "== certificate renewal path"
check "Main HTTP-01 file" acme-ok "$(body req "http://$MAIN/.well-known/acme-challenge/probe")"
check "Admin HTTP-01 file" acme-ok "$(body req "http://$ADMIN/.well-known/acme-challenge/probe")"
check "no HTTP-01 for the retired name" curl52 "$(code req "http://$RETIRED/.well-known/acme-challenge/probe")"
check "the retired certificate file is kept" 1 "$([[ -s "$WORK/var/certbot/conf/live/$RETIRED/fullchain.pem" ]] && echo 1)"

echo "== CORS"
API="https://$MAIN/api/v1/auth/session"
START="https://$MAIN/api/v1/auth/login/start"
preflight=(-X OPTIONS -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type')
check "a call without Origin passes" 200 "$(code reqs "$API")"
check "a same-origin POST passes" 200 "$(code reqs -X POST -H "Origin: https://$MAIN" "$START")"
check "a same-origin preflight passes" 200 "$(code reqs "${preflight[@]}" -H "Origin: https://$MAIN" "$START")"
check "the gateway itself grants no origin; identity-service does" "" "$(header access-control-allow-origin reqs -H "Origin: https://$MAIN" "$API")"
for o in https://example.com "https://$OTHER_MAIN" "https://$ADMIN" "http://$MAIN" "https://$MAIN.example.com" "https://$RETIRED" null; do
  check "origin $o is refused" 403 "$(code reqs -H "Origin: $o" "$API")"
  check "preflight from $o is refused" 403 "$(code reqs "${preflight[@]}" -H "Origin: $o" "$START")"
  check "origin $o gets no CORS permission" "" "$(header access-control-allow-origin reqs -H "Origin: $o" "$API")"
done
CALLBACK="https://$MAIN/api/v1/auth/oidc/callback?code=x&state=y"
check "sign-in return without Origin passes" 200 "$(code reqs "$CALLBACK")"
check "sign-in return with Origin null passes" 200 "$(code reqs -H 'Origin: null' "$CALLBACK")"
check "sign-in return with Origin null gets no CORS permission for it" 1 "$([[ "$(header access-control-allow-origin reqs -H 'Origin: null' "$CALLBACK")" != null ]] && echo 1)"
check "a POST to the callback with Origin null is refused" 403 "$(code reqs -X POST -H 'Origin: null' "$CALLBACK")"
check "the callback refuses a foreign origin" 403 "$(code reqs -H 'Origin: https://example.com' "$CALLBACK")"
check "another path below the callback is not exempt" 403 "$(code reqs -H 'Origin: null' "https://$MAIN/api/v1/auth/oidc/callback/x")"
direct="$(docker exec "$P-apps" curl -s -o /dev/null -D - -H 'Origin: https://example.com' http://kong:8000/api/v1/auth/session | tr -d '\r' | awk 'tolower($1)=="access-control-allow-origin:" {print $2}')"
check "Kong itself does not echo a foreign origin" 1 "$([[ "$direct" != "*" && "$direct" != "https://example.com" ]] && echo 1)"

echo "== requests that send a code"
# The checks above used one of the eleven at once. The rest and more go to all routes together.
SEND=(register/start Login/Start/ challenge/resend recovery/password recovery/username)
statuses=""
for i in $(seq 0 14); do statuses+="$(code reqs -X POST "https://$MAIN/api/v1/auth/${SEND[i % 5]}") "; done
check "the first ones pass" 200 "${statuses%% *}"
check "and then the sender is refused, whatever the route" 429 "$(awk '{print $NF}' <<<"$statuses")"
check "also on the other name of the registration route" 429 "$(code reqs -X POST "https://$MAIN/api/v1/registration/start")"
check "and where the test texts are asked for by address" 429 "$(code reqs -X POST "https://$MAIN/api/v1/auth/register/texts")"
check "with an answer that the pages know" RATE_LIMITED "$(reqs -X POST "https://$MAIN/api/v1/auth/register/start" | grep -o RATE_LIMITED)"
check "a refused one is not framed either" DENY "$(header x-frame-options reqs -X POST "https://$MAIN/api/v1/auth/register/start")"
check "checking a code is not counted" 200 "$(code reqs -X POST "https://$MAIN/api/v1/auth/register/verify-email-otp")"
check "nor is any other path" 200 "$(code reqs "$API")"
check "nor a request that only reads" 200 "$(code reqs "https://$MAIN/api/v1/auth/register/start")"
for _ in $(seq 1 15); do code reqs -X POST -H 'Origin: https://example.com' "$START" >/dev/null; done
sleep 13
check "after a while the sender may ask again, and refused requests of another site used nothing up" 200 "$(code reqs -X POST "https://$MAIN/api/v1/auth/register/start")"

echo "== framing"
for path in /login / /health /robots.txt; do
  check "Admin $path: frame-ancestors none" 1 "$(header content-security-policy reqs "https://$ADMIN$path" | grep -c "frame-ancestors 'none'")"
  check "Admin $path: X-Frame-Options" DENY "$(header x-frame-options reqs "https://$ADMIN$path")"
done
for path in / /en /auth/register /dashboard /health /robots.txt /api/v1/auth/session /realms-other; do
  check "Main $path: frame-ancestors none" "frame-ancestors 'none'" "$(header content-security-policy reqs "https://$MAIN$path")"
  check "Main $path: X-Frame-Options" DENY "$(header x-frame-options reqs "https://$MAIN$path")"
done
check "a refused Main request is not framed either" DENY "$(header x-frame-options reqs -H 'Origin: https://example.com' "$API")"
# One header each, from the identity provider: two different rules would let the stricter one win.
for path in /realms/hamsu-main/x /resources/x; do
  check "identity provider $path keeps its own policy" "frame-ancestors 'self'" "$(header content-security-policy reqs "https://$MAIN$path")"
  check "identity provider $path keeps its own X-Frame-Options" SAMEORIGIN "$(header x-frame-options reqs "https://$MAIN$path")"
done

echo "== behind a CDN"
# The same edge with the rules of a CDN. First the test client is one of its networks, then it is not.
gateway="$(docker network inspect -f '{{(index .IPAM.Config 0).Gateway}}' "$P")"
behind_cdn() { # networks of the CDN
  mkdir -p "$WORK/var"; echo stage > "$WORK/var/deploy-target"
  printf 'MAIN_PUBLIC_HOST=%s\nMAIN_PUBLIC_CDN=testcdn\n' "$MAIN" > "$WORK/infra/nginx/main-public.stage.env"
  printf 'ADMIN_PUBLIC_HOST=%s\nADMIN_PUBLIC_CDN=testcdn\n' "$ADMIN" > "$WORK/infra/nginx/admin-public.stage.env"
  printf '%s\n' "$@" > "$WORK/infra/nginx/cdn-testcdn.txt"
  for plane in main admin; do
    (
      export HAMSU_ROOT="$WORK" HAMSU_TLS_UNDER_TEST=1 TLS_PROFILE="$plane"
      # shellcheck disable=SC1091
      source "$ROOT_DIR/infra/scripts/main-public-tls-dev.sh"
      nginx_test() { docker exec "$P-edge" nginx -t; }
      nginx_reload() { docker exec "$P-edge" nginx -s reload; }
      # The names lead nowhere in this test; only the rendering and the reload are run.
      refresh_https
    )
  done
  sleep 2
}
behind_cdn "$gateway/32" 198.51.100.0/24
for url in "https://$MAIN/seen-address" "https://$ADMIN/seen-address"; do
  check "the address that the CDN states is used: $url" 203.0.113.7 "$(body reqs -H 'X-Real-IP: 203.0.113.7' -H 'X-Forwarded-For: 192.0.2.1' "$url")"
done
# Each address that the CDN states has its own count.
for _ in $(seq 1 13); do last="$(code reqs -X POST -H 'X-Real-IP: 203.0.113.8' "https://$MAIN/api/v1/auth/register/start")"; done
check "one sender behind the CDN is refused" 429 "$last"
check "another one is not" 200 "$(code reqs -X POST -H 'X-Real-IP: 203.0.113.9' "https://$MAIN/api/v1/auth/register/start")"
check "Main answers through the CDN" MAIN-APP "$(body reqs "https://$MAIN/")"
check "HTTP-01 answers through the CDN" acme-ok "$(body req "http://$MAIN/.well-known/acme-challenge/probe")"
for url in "https://$MAIN/" "https://$MAIN/api/v1/auth/session" "https://$ADMIN/login"; do
  check "an answer without a storage rule is not stored: $url" "private, no-store" "$(header cache-control reqs "$url")"
done
check "a storage rule of the application stays alone" "public, max-age=60" "$(header cache-control reqs "https://$MAIN/stored")"
check "a file of the build may be stored" "public, max-age=31536000, immutable" "$(header cache-control reqs "https://$MAIN/_next/static/a.js")"
check "a prerendered page is not stored by the CDN" "private, no-store" "$(header cache-control reqs "https://$MAIN/prerendered")"
for path in /api/v1/auth/session.js /api/v1/auth/session%2Ejs /api/v1/auth/session%0Ax.js "/api/v1/auth/session;a.PDF" /realms/hamsu-main/account.jar /dashboard/a.js; do
  check "no personal answer under a path that the CDN stores: $path" 404 "$(code reqs "https://$MAIN$path")"
done
for path in /api/auth/me.js /identity/parties/users/a.js; do
  check "the same for Admin: $path" 404 "$(code reqs "https://$ADMIN$path")"
done
# A public file that the rule does not know would be missing behind the CDN only.
# Taken from the files in Git and from the addresses in the source: some files are not in Git.
public_files() { # frontend | admin
  (cd "$ROOT_DIR" && { git ls-files "$1/public" | sed "s|^$1/public||" | grep -v '/\.gitkeep$'
    git grep -hoE "[\"'\` ]/[A-Za-z0-9_./-]+\.(jpe?g|png|webp|avif|svg|ico|gif|css|js|json|webmanifest|pdf|txt|xml|woff2?|mp4|webm)\b" -- "$1/src" ':!*.test.*' \
      | sed 's/^.//' | grep -v '^/run/'; } | sort -u)
}
for app in frontend admin; do
  case "$app" in frontend) h=$MAIN ;; *) h=$ADMIN ;; esac
  files=$(public_files "$app"); missing=""
  for file in $files; do [[ "$(code reqs "https://$h$file")" == 200 ]] || missing+="$file "; done
  check "every public file of $app is served" "" "$missing"
  [[ "$app" == admin ]] || check "the photographs of the home page are among them" 6 "$(grep -c '^/marketing/' <<<"$files")"
done
check "other paths of the API are not affected" IDENTITY "$(body reqs "https://$MAIN/api/v1/auth/session")"
mv "$WORK/var/nginx/hamsu/cdn-only.conf" "$WORK/cdn-only.away"
check "without the rules of the CDN the edge does not load" refused "$(docker exec "$P-edge" nginx -t >/dev/null 2>&1 || echo refused)"
mv "$WORK/cdn-only.away" "$WORK/var/nginx/hamsu/cdn-only.conf"
behind_cdn 198.51.100.0/24
for h in "$MAIN" "$ADMIN"; do
  check "HTTPS $h outside the CDN gets no answer" refused "$([[ "$(code reqs --http1.1 -H 'X-Real-IP: 198.51.100.5' "https://$h/")" == curl* ]] && echo refused)"
  check "HTTP $h outside the CDN gets no answer" curl52 "$(code req -H 'X-Real-IP: 198.51.100.5' "http://$h/")"
done

echo "== published ports"
check "the break-glass listener is not on the container interface" 1 "$(docker exec "$P-apps" curl -s -m 3 "http://$P-edge:3100/" >/dev/null || echo 1)"

echo "results pass=$PASS fail=$FAIL"
[[ "$FAIL" -eq 0 ]]
