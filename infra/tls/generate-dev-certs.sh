#!/usr/bin/env bash
# Generate a local internal CA + server cert for Compose TLS listeners (D-067).
# For development/smoke only — replace with organization internal-CA in stage/prod.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
CERTS="$ROOT/certs"
mkdir -p "$CERTS"
cd "$CERTS"

if [[ -f ca.pem && -f server.pem && -f server-key.pem ]]; then
  echo "Dev certs already present in $CERTS"
  exit 0
fi

openssl genrsa -out ca-key.pem 4096
openssl req -x509 -new -nodes -key ca-key.pem -sha256 -days 825 -out ca.pem \
  -subj "/O=Hamsu Oil/CN=Hamsu Internal Dev CA"

openssl genrsa -out server-key.pem 2048
openssl req -new -key server-key.pem -out server.csr \
  -subj "/O=Hamsu Oil/CN=*.hamsu.local"
cat > server.ext <<'EOF'
basicConstraints=CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth, clientAuth
subjectAltName = @alt_names
[alt_names]
DNS.1 = localhost
DNS.2 = *.hamsu.local
DNS.3 = identity-service
DNS.4 = opportunity-service
DNS.5 = competition-service
DNS.6 = contract-service
DNS.7 = notification-service
DNS.8 = audit-service
DNS.9 = config-service
DNS.10 = postgres
DNS.11 = postgres-admin
DNS.12 = redis
DNS.13 = rabbitmq
DNS.14 = minio
DNS.15 = keycloak
DNS.16 = kong
DNS.17 = frontend
DNS.18 = admin-panel
IP.1 = 127.0.0.1
EOF
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial \
  -out server.pem -days 825 -sha256 -extfile server.ext
rm -f server.csr server.ext
chmod 600 server-key.pem ca-key.pem
echo "Wrote internal CA and server cert to $CERTS"
