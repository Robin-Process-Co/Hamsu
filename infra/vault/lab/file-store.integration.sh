#!/usr/bin/env bash
# The private file store with what is deployed: the Compose files, policy, Agent configuration, provisioning
# script, store and door. Synthetic values only, and none is printed. GitHub Actions only: the cleanup
# removes volumes.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "refused: runs in GitHub Actions only" >&2; exit 2; }

REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
export HAMSU_ROOT="$RUNNER_TEMP/file-store" COMPOSE_PROJECT_NAME=hamsu-files-lab
export HAMSU_POSTGRES_MAIN_IMAGE=unused HAMSU_POSTGRES_ADMIN_IMAGE=unused
mkdir -p "$HAMSU_ROOT/infra" "$HAMSU_ROOT/var/vault/keys"
cp "$REPO"/docker-compose.{dev,vault}.yml "$HAMSU_ROOT/"
cp -r "$REPO"/infra/{vault,nginx,docker} "$HAMSU_ROOT/infra/"
C=(docker compose -f "$HAMSU_ROOT/docker-compose.dev.yml" -f "$HAMSU_ROOT/docker-compose.vault.yml")
INIT="$HAMSU_ROOT/var/vault/keys/init.json"
OUT="$RUNNER_TEMP/file-store.out"
trap '"${C[@]}" down -v >/dev/null 2>&1 || true' EXIT
FAIL=0
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected [$2], got [$3]"; FAIL=1; fi; }
field() { python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d["root_token"] if sys.argv[2]=="root" else d["unseal_keys_b64"][0])' "$INIT" "$1"; }
v() { docker exec -i -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_TOKEN "$("${C[@]}" ps -q vault)" vault "$@"; }
provision() { bash "$REPO/infra/scripts/file-store-provision.sh" >"$OUT" 2>&1 || { cat "$OUT"; "${C[@]}" logs --tail 25 vault-agent-files minio files; exit 1; }; cat "$OUT"; }

# ---- Shape of the deployment --------------------------------------------------------------------
"${C[@]}" config --format json | python3 -c '
import json, sys
c = json.load(sys.stdin)
s = c["services"]
on = lambda network: sorted(k for k, x in s.items() if network in (x.get("networks") or {}))
holds = lambda volume: sorted(k for k, x in s.items() if any(v.get("source") == volume for v in x.get("volumes") or []))
assert on("files-net") == ["files", "minio"], on("files-net")
assert list(s["minio"]["networks"]) == ["files-net"] and c["networks"]["files-net"]["internal"] is True
assert not s["minio"].get("ports") and not s["files"].get("ports")
assert holds("hamsu-files-store") == ["minio", "vault-agent-files"], holds("hamsu-files-store")
assert holds("hamsu-files-market") == ["opportunity-service", "vault-agent-files"], holds("hamsu-files-market")
assert holds("hamsu-files-identity") == ["identity-service", "vault-agent-files"], holds("hamsu-files-identity")
for name in "opportunity-service", "identity-service":
    assert not {"DOCUMENT_S3_SECRET_KEY", "DOCUMENT_URL_SIGNING_KEY", "CLAMAV_HOST"} & set(s[name]["environment"]), "a secret or a scanner in the environment"'
echo "PASS only the door shares the network of the store, and each secret has its own reader"
# recovery-set.sh finds the store by these names.
defaults=$(COMPOSE_PROJECT_NAME=hamsu-dev "${C[@]}" config --format json | python3 -c '
import json, sys; c = json.load(sys.stdin); print(c["name"] + "-minio-1", c["volumes"]["minio-data"]["name"])')
check "the recovery set looks for the names Compose gives" "$defaults" \
  "$(sed -nE 's/^FILES(_VOLUME)?="\$\{[A-Z_]+:-([^}]+)\}"$/\2/p' "$REPO/infra/scripts/recovery-set.sh" | xargs)"

# ---- Without credentials nothing opens ----------------------------------------------------------
"${C[@]}" up -d --no-deps vault minio >/dev/null 2>&1
sleep 8
check "without its identities the store does not start" no "$("${C[@]}" exec -T minio sh -c 'pidof weed >/dev/null && echo yes || echo no' </dev/null)"
for _ in $(seq 1 30); do v status >/dev/null 2>&1 </dev/null && break; [[ $? == 2 ]] && break; sleep 1; done
v operator init -key-shares=1 -key-threshold=1 -format=json </dev/null >"$INIT"
v operator unseal "$(field unseal)" >/dev/null </dev/null
VAULT_TOKEN=$(field root); export VAULT_TOKEN; echo "::add-mask::$VAULT_TOKEN"
v secrets enable -path=secret kv-v2 >/dev/null </dev/null
v auth enable approle >/dev/null </dev/null

# ---- Provisioning, twice ------------------------------------------------------------------------
provision
stored() { for b in market-documents identity-evidence; do v kv get -format=json -field=data "secret/files/$b" </dev/null; done | sha256sum; }
first=$(stored)
check "the secrets are not in the output" 0 "$(for f in market-documents:secret_key market-documents:url_signing_key identity-evidence:secret_key; do grep -cF -- "$(v kv get -field="${f#*:}" "secret/files/${f%:*}" </dev/null)" "$OUT" || true; done | paste -sd+ | bc)"
check "each consumer has a secret of its own" different "$([[ "$(v kv get -field=secret_key secret/files/market-documents </dev/null)" == "$(v kv get -field=secret_key secret/files/identity-evidence </dev/null)" ]] && echo same || echo different)"

# A client where the two consumers stand: their network and the volume of each.
EDGE=$("${C[@]}" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["files"]["image"])')
docker run -d --name hamsu-files-lab-client --network hamsu-files-lab_backend-net -v hamsu-files-lab_hamsu-files-market:/run/document-files:ro -v hamsu-files-lab_hamsu-files-identity:/run/identity-files:ro --entrypoint sleep "$EDGE" 600 >/dev/null
trap 'docker rm -f hamsu-files-lab-client hamsu-files-lab-behind >/dev/null 2>&1 || true; "${C[@]}" down -v >/dev/null 2>&1 || true' EXIT
in_client() { docker exec -i hamsu-files-lab-client sh -c "$1"; }
status() { in_client "curl -s -o /dev/null -w '%{http_code}' --max-time 10 $1" || true; }
KEY='--aws-sigv4 aws:amz:us-east-1:s3 -u "market-documents:$(cat /run/document-files/secret_key)"'
door=http://files:9000
object=$door/market-documents/0a1b2c3d4e5f/1
# Both refuse with 403; only the door answers in the words of nginx. A request that was never made is neither.
refuser() { in_client "curl -sS -w '%{http_code}' --max-time 10 $1" | tr -d '\n' | sed -E 's/.*nginx.*403$/door/; s/.*<Error>.*403$/store/'; }
in_client 'echo synthetic >/tmp/file'
check "the consumer writes its bucket" 200 "$(status "$KEY -T /tmp/file $door/market-documents/0a1b2c3d4e5f/1")"
check "it reads the same content" synthetic "$(in_client "curl -s --max-time 10 $KEY $door/market-documents/0a1b2c3d4e5f/1")"
# The bucket of identity-service, and the border between the two consumers.
IDENTITY='--aws-sigv4 aws:amz:us-east-1:s3 -u "identity-evidence:$(cat /run/identity-files/secret_key)"'
evidence=$door/identity-evidence/0a1b2c3d4e5f/1
in_client 'echo evidence >/tmp/evidence'
check "identity writes its bucket" 200 "$(status "$IDENTITY -T /tmp/evidence $evidence")"
check "it reads the same content" evidence "$(in_client "curl -s --max-time 10 $IDENTITY $evidence")"
check "the marketplace cannot read it" store "$(refuser "$KEY $evidence")"
check "nor write there" store "$(refuser "$KEY -T /tmp/file $door/identity-evidence/0a1b2c3d4e5f/2")"
check "identity cannot read the files of the marketplace" store "$(refuser "$IDENTITY $object")"
check "nor write there" store "$(refuser "$IDENTITY -T /tmp/evidence $door/market-documents/0a1b2c3d4e5f/2")"
check "an unsigned read of identity evidence is refused" store "$(refuser "$evidence")"
check "the door passes no listing of identity evidence" door "$(refuser "$IDENTITY '$door/identity-evidence?list-type=2'")"
check "no deletion in it" 403 "$(status "$IDENTITY -X DELETE $evidence")"
check "and no way from one bucket to the other" door "$(refuser "--path-as-is $door/identity-evidence/../market-documents/0a1b2c3d4e5f/1")"
check "identity gets no link key" none "$(in_client '[ -e /run/identity-files/url_signing_key ] && echo there || echo none')"
check "the door passes no other bucket" 403 "$(status "$KEY -X PUT $door/another")"
check "the door passes no listing" 403 "$(status "$KEY '$door/market-documents?list-type=2'")"
check "the door passes no deletion" 403 "$(status "$KEY -X DELETE $door/market-documents/0a1b2c3d4e5f/1")"
check "the door passes no management interface" 403 "$(status "-X POST -H 'X-Amz-Target: S3Tables.ListTableBuckets' -H 's3-account-id: admin' $door/")"
check "the door passes no query" door "$(refuser "$KEY '$object?tagging'")"
check "nor an empty one" door "$(refuser "$KEY '$object?'")"
check "nor a write with a query" door "$(refuser "$KEY -T /tmp/file '$object?uploadId=1&partNumber=1'")"
# Unsigned: what the door lets through would be refused by the store, in its own words.
check "the door passes no address that only becomes the bucket's" door "$(refuser "--path-as-is $door/another/../market-documents/0a1b2c3d4e5f/1")"
check "nor one that leaves it" door "$(refuser "--path-as-is $door/market-documents/0a1b2c3d4e5f/../../another/0a1b2c3d4e5f")"
check "nor an encoded one" door "$(refuser "--path-as-is $door/%6darket-documents/0a1b2c3d4e5f/1")"
check "nor encoded dots" door "$(refuser "--path-as-is $door/market-documents/0a1b2c3d4e5f/%2e%2e/1")"
for source in x-amz-copy-source x-amz-rename-source; do
  check "the door passes no $source" door "$(refuser "$KEY -X PUT -H '$source: /market-documents/0a1b2c3d4e5f/1' $door/market-documents/0a1b2c3d4e5f/3")"
done
check "a signed header the consumer does not use does not reach the store" store "$(refuser "$KEY -T /tmp/file -H 'x-amz-acl: public-read' $door/market-documents/0a1b2c3d4e5f/4")"
check "the object is still where it was" synthetic "$(in_client "curl -s --max-time 10 $KEY $object")"
# Behind the door, where only the store and the door stand: the store itself refuses the same.
docker run -d --name hamsu-files-lab-behind --network hamsu-files-lab_files-net -v hamsu-files-lab_hamsu-files-market:/run/document-files:ro --entrypoint sleep "$EDGE" 600 >/dev/null
behind() { docker exec -i hamsu-files-lab-behind sh -c "curl -s -o /dev/null -w '%{http_code}' --max-time 10 $1" || true; }
check "the identity reads its bucket at the store" 200 "$(behind "$KEY http://minio:8333/market-documents/0a1b2c3d4e5f/1")"
check "it cannot create a bucket" 403 "$(behind "$KEY -X PUT http://minio:8333/another")"
check "it cannot list its bucket" 403 "$(behind "$KEY 'http://minio:8333/market-documents?list-type=2'")"
check "a caller without a signature cannot name itself administrator" 403 "$(behind "-X POST -H 'Content-Type: application/x-amz-json-1.1' -H 'X-Amz-Target: S3Tables.ListTableBuckets' -H 's3-account-id: admin' -d '{}' http://minio:8333/")"
docker rm -f hamsu-files-lab-behind >/dev/null
check "an unsigned read is refused" 403 "$(status "$door/market-documents/0a1b2c3d4e5f/1")"
check "an unsigned write is refused" 403 "$(status "-T /tmp/file $door/market-documents/0a1b2c3d4e5f/2")"
check "a wrong secret is refused" 403 "$(status "--aws-sigv4 aws:amz:us-east-1:s3 -u market-documents:wrong $door/market-documents/0a1b2c3d4e5f/1")"
check "the store itself has no name on the network of the services" 000 "$(status http://minio:8333/)"
address=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$("${C[@]}" ps -q minio)")
for port in 8333 8888 9333 8080 18333 18888 19333 18080; do
  check "port $port of the store is out of reach" closed "$(in_client "nc -z -w 2 $address $port && echo open || echo closed")"
done
check "the link key is long enough" yes "$(in_client '[ "$(wc -c </run/document-files/url_signing_key)" -ge 32 ] && echo yes || echo no')"

# A credential that is there and empty is not accepted, whatever the files say.
kept=$(v kv get -format=json -field=data secret/files/market-documents </dev/null)
python3 -c 'import json,sys; d=json.load(sys.stdin); d["url_signing_key"]=""; print(json.dumps(d))' <<<"$kept" | v kv put secret/files/market-documents - >/dev/null
check "an empty credential stops the run" refused "$(bash "$REPO/infra/scripts/file-store-provision.sh" >"$OUT" 2>&1 && echo accepted || { grep -q 'unreadable or empty' "$OUT" && echo refused || echo other; })"
v kv put secret/files/market-documents - <<<"$kept" >/dev/null

provision
check "a second run keeps the secrets" "$first" "$(stored)"
check "and the files" synthetic "$(in_client "curl -s --max-time 10 $KEY $door/market-documents/0a1b2c3d4e5f/1")"
check "of both consumers" evidence "$(in_client "curl -s --max-time 10 $IDENTITY $evidence")"

# A host from before identity had a bucket: its marketplace credentials and files stay as they are.
market=$(v kv get -format=json -field=data secret/files/market-documents </dev/null | sha256sum)
v kv metadata delete secret/files/identity-evidence >/dev/null </dev/null
provision
check "a new consumer leaves the credentials of the other" "$market" "$(v kv get -format=json -field=data secret/files/market-documents </dev/null | sha256sum)"
check "and its files" synthetic "$(in_client "curl -s --max-time 10 $KEY $object")"
# A store that has just started takes writes a little later than reads.
began=$SECONDS; written=000
while (( SECONDS - began < 90 )); do written=$(status "$IDENTITY -T /tmp/evidence $evidence"); [[ "$written" == 200 ]] && break; sleep 1; done
echo "observed: a write after a restart took $((SECONDS - began)) s"
check "and gets credentials that work" 200 "$written"
if [[ "$written" != 200 ]]; then
  echo volume.list | "${C[@]}" exec -T minio weed shell -master=127.0.0.1:9333 2>/dev/null | head -40
  "${C[@]}" logs --tail 40 minio
fi
echo volume.list | "${C[@]}" exec -T minio weed shell -master=127.0.0.1:9333 2>/dev/null | grep -E "Topology|DataNode|collection" | cut -c1-160 | head -30
"${C[@]}" restart minio >/dev/null 2>&1
for _ in $(seq 1 60); do [[ "$(status "$KEY $door/market-documents/0a1b2c3d4e5f/1")" == 200 ]] && break; sleep 1; done
check "a restarted store is reached again" 200 "$(status "$KEY $door/market-documents/0a1b2c3d4e5f/1")"
exit "$FAIL"
