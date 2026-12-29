#!/usr/bin/env bash
# What a separate credential per storage consumer is worth with the pinned object storage image.
# CI or an isolated Linux host; synthetic credentials, disposable containers. Lines "observed" record
# behaviour the design depends on; lines PASS/FAIL are requirements.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE=$(grep -oE 'chrislusf/seaweedfs:[0-9.]+@sha256:[0-9a-f]{64}' "$ROOT/docker-compose.dev.yml" | sort -u | head -1)
P="hamsu-storage-$$"
WORK=$(mktemp -d)
trap 'docker rm -f "$P-door" "$P-open" "$P-closed" "$P-local" >/dev/null 2>&1 || true; docker network rm "$P" >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
FAIL=0
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected $2, got $3"; FAIL=1; fi; }
status() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@" || true; }
signed() { local who="$1"; shift; status --aws-sigv4 "aws:amz:us-east-1:s3" -u "$who:$who-secret-ci" "$@"; }
wait_up() { for _ in $(seq 1 60); do [[ "$(status "http://127.0.0.1:$1/")" != 000 && "$(status "http://127.0.0.1:$2/")" != 000 ]] && return; sleep 1; done; docker logs --tail 20 "$3" >&2; echo "timeout: $3" >&2; exit 1; }

# 1. As Compose starts it today: no identities.
docker run -d --name "$P-open" -p 127.0.0.1:18333:8333 -p 127.0.0.1:18888:8888 "$IMAGE" server -s3 -dir=/data -ip.bind=0.0.0.0 >/dev/null
# 2. One identity per consumer, each with its own bucket, and signed requests between the parts.
cat >"$WORK/s3.json" <<'J'
{"identities": [
  {"name": "provision", "credentials": [{"accessKey": "provision", "secretKey": "provision-secret-ci"}], "actions": ["Admin"]},
  {"name": "market", "credentials": [{"accessKey": "market", "secretKey": "market-secret-ci"}], "actions": ["Read:market-documents", "Write:market-documents"]},
  {"name": "identity", "credentials": [{"accessKey": "identity", "secretKey": "identity-secret-ci"}], "actions": ["Read:identity-evidence", "Write:identity-evidence", "List:identity-evidence"]}
]}
J
chmod 755 "$WORK"; chmod 644 "$WORK/s3.json"
docker run -d --name "$P-closed" -p 127.0.0.1:19333:8333 -p 127.0.0.1:19888:8888 -p 127.0.0.1:19080:8080 -p 127.0.0.1:19334:9333 -v "$WORK/s3.json:/etc/hamsu-s3.json:ro" \
  -e WEED_JWT_SIGNING_KEY=write-ci -e WEED_JWT_SIGNING_READ_KEY=read-ci -e WEED_JWT_FILER_SIGNING_KEY=filer-write-ci -e WEED_JWT_FILER_SIGNING_READ_KEY=filer-read-ci \
  "$IMAGE" server -s3 -s3.config=/etc/hamsu-s3.json -dir=/data -ip.bind=0.0.0.0 >/dev/null
wait_up 18333 18888 "$P-open"; wait_up 19333 19888 "$P-closed"
sleep 5

echo synthetic >"$WORK/file"
open=http://127.0.0.1:18333 closed=http://127.0.0.1:19333
echo "observed without identities: create_bucket=$(status -X PUT $open/any-bucket) write=$(status -T "$WORK/file" $open/any-bucket/a) read=$(status $open/any-bucket/a) filer_read=$(status http://127.0.0.1:18888/buckets/any-bucket/a)"

for b in market-documents identity-evidence; do check "provisioning creates $b" 200 "$(signed provision -X PUT $closed/$b)"; done
check "a consumer writes its own bucket" 200 "$(signed market -T "$WORK/file" $closed/market-documents/a)"
check "a consumer reads its own bucket" 200 "$(signed market $closed/market-documents/a)"
check "the other consumer writes its own bucket" 200 "$(signed identity -T "$WORK/file" $closed/identity-evidence/a)"
check "a consumer cannot read the bucket of another" 403 "$(signed market $closed/identity-evidence/a)"
check "a consumer cannot write the bucket of another" 403 "$(signed market -T "$WORK/file" $closed/identity-evidence/b)"
check "a consumer cannot delete in the bucket of another" 403 "$(signed market -X DELETE $closed/identity-evidence/a)"
check "the other consumer cannot read this bucket" 403 "$(signed identity $closed/market-documents/a)"
check "the other consumer cannot write this bucket" 403 "$(signed identity -T "$WORK/file" $closed/market-documents/b)"
check "a consumer with the list right lists its own bucket" 200 "$(signed identity "$closed/identity-evidence?list-type=2")"
check "it cannot list the bucket of another" 403 "$(signed identity "$closed/market-documents?list-type=2")"
# A copy names a second bucket in a header; the first line shows that a signed copy works at all.
check "a consumer copies inside its own bucket" 200 "$(signed market -X PUT -H 'x-amz-copy-source: /market-documents/a' $closed/market-documents/copy)"
check "a consumer cannot copy from the bucket of another" 403 "$(signed market -X PUT -H 'x-amz-copy-source: /identity-evidence/a' $closed/market-documents/stolen)"
check "nothing was copied" 404 "$(signed market $closed/market-documents/stolen)"
check "a consumer cannot create a bucket" 403 "$(signed market -X PUT $closed/another-bucket)"
check "an unsigned read is refused" 403 "$(status $closed/market-documents/a)"
check "an unsigned write is refused" 403 "$(status -T "$WORK/file" $closed/market-documents/c)"
check "a wrong secret is refused" 403 "$(status --aws-sigv4 aws:amz:us-east-1:s3 -u market:wrong $closed/market-documents/a)"
check "the filer refuses an unsigned read" 401 "$(status http://127.0.0.1:19888/buckets/identity-evidence/a)"
check "the filer refuses an unsigned write" 401 "$(status -F "file=@$WORK/file" http://127.0.0.1:19888/buckets/identity-evidence/d)"
echo "observed with identities: own_list=$(signed market "$closed/market-documents?list-type=2") own_delete=$(signed market -X DELETE $closed/market-documents/a)"
# The internal ports carry no S3 credential. What they give away decides whether they must be closed by the network.
answer=$(curl -s --max-time 10 http://127.0.0.1:19334/dir/assign || true)
fid=$(sed -nE 's/.*"fid":"([^"]+)".*/\1/p' <<<"$answer"); token=$(sed -nE 's/.*"auth":"([^"]+)".*/\1/p' <<<"$answer")
echo "observed internal ports: master_assigns=$([[ -n "$fid" ]] && echo yes || echo no) master_gives_write_token=$([[ -n "$token" ]] && echo yes || echo no) volume_write_unsigned=$(status -F "file=@$WORK/file" "http://127.0.0.1:19080/$fid") volume_write_with_that_token=$(status -H "Authorization: Bearer $token" -F "file=@$WORK/file" "http://127.0.0.1:19080/$fid") volume_read_unsigned=$(status "http://127.0.0.1:19080/$fid")"

# 3. The design: every part on 127.0.0.1, one door in front of the S3 port in the same network namespace.
NGINX=$(grep -oE 'nginx:[0-9.]+-alpine@sha256:[0-9a-f]{64}' "$ROOT/infra/docker/nginx-edge/Dockerfile")
docker network create "$P" >/dev/null
docker run -d --name "$P-local" --network "$P" --network-alias files -p 127.0.0.1:20900:9000 -v "$WORK/s3.json:/etc/hamsu-s3.json:ro" \
  -e WEED_JWT_SIGNING_KEY=write-ci -e WEED_JWT_SIGNING_READ_KEY=read-ci -e WEED_JWT_FILER_SIGNING_KEY=filer-write-ci -e WEED_JWT_FILER_SIGNING_READ_KEY=filer-read-ci \
  "$IMAGE" server -s3 -s3.config=/etc/hamsu-s3.json -dir=/data -ip=127.0.0.1 -ip.bind=127.0.0.1 -s3.ip.bind=127.0.0.1 -s3.port.iceberg=0 -s3.port.lance=0 >/dev/null
docker run -d --name "$P-door" --network "container:$P-local" -v "$ROOT/infra/nginx/private-files.conf:/etc/nginx/conf.d/default.conf:ro" "$NGINX" >/dev/null
door=http://127.0.0.1:20900
for _ in $(seq 1 60); do [[ "$(signed provision -X PUT $door/market-documents)" == 200 ]] && break; sleep 1; done
check "through the door: a consumer writes its bucket" 200 "$(signed market -T "$WORK/file" "$door/market-documents/a%20b")"
check "through the door: it reads the same content" synthetic "$(curl -s --max-time 10 --aws-sigv4 aws:amz:us-east-1:s3 -u market:market-secret-ci "$door/market-documents/a%20b")"
check "through the door: another consumer is refused" 403 "$(signed identity "$door/market-documents/a%20b")"
check "through the door: an unsigned read is refused" 403 "$(status "$door/market-documents/a%20b")"
# State 0A is LISTEN; 127.0.0.1 is 0100007F and port 9000 is 2328. Docker's own name server is at 127.0.0.11 (0B00007F).
open_ports=$(docker exec "$P-local" sh -c 'cat /proc/net/tcp /proc/net/tcp6' | awk '$4 == "0A" {print $2}' | grep -vE '^0[1B]00007F:' | sed 's/.*://' | sort -u | xargs)
check "only the door listens for other containers" 2328 "$open_ports"
# The same seen from another container: the door answers, the ports behind it do not.
reach() { docker run --rm --network "$P" --entrypoint sh "$NGINX" -c "nc -z -w 3 files $1 && echo open || echo closed" 2>/dev/null; }
check "another container reaches the door" open "$(reach 9000)"
for port in 8333 18333 8888 18888 9333 19333 8080 18080; do check "another container cannot reach port $port" closed "$(reach $port)"; done
exit "$FAIL"
