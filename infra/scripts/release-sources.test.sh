#!/usr/bin/env bash
# release-sources.py against a synthetic host directory, with the list the workflow itself writes.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKFLOW="$HERE/../../.github/workflows/deploy-vps.yml"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
SHA=$(printf 'a%.0s' {1..40}); passed=0
ok() { passed=$((passed + 1)); echo "ok - $1"; }
bad() { echo "not ok - $1" >&2; cat "$T/out" >&2 || true; exit 1; }
run() { HAMSU_ROOT="$T/host" python3 "$HERE/release-sources.py" "${1:-$SHA}" >"$T/out" 2>&1; }
refused() { local before after; before=$(state); if run "${3:-$SHA}"; then bad "$1"; fi; after=$(state); grep -qxF "release_sources: FAIL - $2" "$T/out" || bad "$1: another reason"; [[ "$before" == "$after" ]] || bad "$1: something changed"; ok "$1"; }
state() { (cd "$T/host" && find . -type l -printf '%p %l\n' | sort && find . -type f -print0 | sort -z | xargs -0 sha256sum); }

# The command that writes the list is taken from the workflow, so that both cannot drift apart.
python3 - "$WORKFLOW" >"$T/list.sh" <<'PY'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
block = re.search(r"# sources:begin\n(.*?)# sources:end", text, re.S)[1]
print("\n".join(line[10:] for line in block.splitlines()))
apply, build = text.index("python3 infra/scripts/release-sources.py"), text.index("$COMPOSE build $group")
sync = text.index("- name: Sync checkout to VPS")
assert text.index("# sources:begin") < sync < apply < build < text.index("# hold:begin"), "order in deploy-vps.yml"
PY
ok "the workflow writes the list before the sync and applies it before the first build"
# One build per image and release: each asks the registry for its base, which takes minutes when it does not answer.
python3 - "$WORKFLOW" <<'PY' || bad "an application image is built a second time"
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
first = re.search(r'for group in ([^;]+); do\n(?:[^\n]*\n){2}\s+\$COMPOSE build \$group </dev/null\n[^\n]*\n\s+done\n', text)
later = [line for line in text[first.end():].splitlines() if not line.lstrip().startswith("#")]
assert not [line for line in later if "--build" in line or "$COMPOSE build" in line]
groups = re.findall(r'"([^"]+)"', first[1])
names = " ".join(groups).split()
assert len(names) == len(set(names)) and max(len(group.split()) for group in groups) <= 2, groups
for name in ("identity-service", "opportunity-service", "notification-service", "audit-service", "config-service",
             "competition-service", "contract-service", "frontend", "admin-panel", "admin-signing-keys-publisher"):
    assert name in names, name
assert 'START="$COMPOSE up -d --no-build --force-recreate admin-signing-keys-publisher' in text
PY
ok "every application image is built once, before the first change"

repo="$T/repo"; mkdir -p "$repo"/{admin/src/pages/api,frontend/src,infra,packages/shared/src,packages/shared/test,services/identity-service/{src,flyway/sql}}
(cd "$repo" && git init -q && echo 1 >admin/src/pages/api/[id].ts && echo 2 >frontend/src/a.ts && echo 3 >packages/shared/src/index.ts &&
  echo 4 >services/identity-service/src/main.ts && echo 5 >services/identity-service/flyway/sql/V1__a.sql && echo 6 >packages/shared/test/t.cjs && git add -A)
fresh() { rm -rf "$T/host"; mkdir "$T/host"; cp -r "$repo"/{admin,frontend,packages,services,infra} "$T/host/"; }
(cd "$repo" && AUTHORIZED_SHA=$SHA bash -euo pipefail "$T/list.sh")
[[ $(wc -l <"$repo/infra/release-sources.txt") == 5 ]] || bad "the list has the revision and its four source files"
ok "the list has the revision and its four source files"

fresh; run || bad "nothing to remove"; grep -q 'PASS files=4 removed=0 archive=none' "$T/out" || bad "nothing to remove"
[[ ! -e "$T/host/var/backups" ]] || bad "no archive without need"; ok "a host equal to the revision stays as it is"

old() { mkdir -p "$T/host/services/identity-service/src/old" "$T/host/services/gone-service/src"; echo old >"$T/host/services/identity-service/src/old/amqp.ts"
  echo old >"$T/host/admin/src/pages/api/removed.ts"; echo later >"$T/host/services/identity-service/flyway/sql/V2__b.sql"
  echo x >"$T/host/services/gone-service/src/main.ts"; echo keep >"$T/outside"; ln -s "$T/outside" "$T/host/frontend/src/link"; mkdir "$T/folder"; echo keep >"$T/folder/f"; ln -s "$T/folder" "$T/host/frontend/src/folder"; }
fresh; old; run || bad "old files are removed"; grep -q 'PASS files=4 removed=4 archive=stale-sources-' "$T/out" || bad "old files are removed"
for f in services/identity-service/src/old/amqp.ts admin/src/pages/api/removed.ts frontend/src/link frontend/src/folder; do [[ ! -e "$T/host/$f" && ! -L "$T/host/$f" ]] || bad "$f is still there"; done
ok "files and links the revision does not have are removed"
[[ -f "$T/host/services/identity-service/flyway/sql/V2__b.sql" && -f "$T/host/services/gone-service/src/main.ts" && -f "$T/outside" && -f "$T/folder/f" ]] || bad "something else was touched"
ok "migrations, other directories and the targets of links stay"
tar -xzOf "$T"/host/var/backups/stale-sources-*.tar.gz services/identity-service/src/old/amqp.ts | grep -qx old || bad "archive"
[[ $(stat -c %a "$T"/host/var/backups/stale-sources-*.tar.gz) == 600 ]] || bad "mode of the archive"; ok "the archive holds them and only its owner reads it"
grep -q 'amqp\|removed.ts' "$T/out" && bad "the log names files"; ok "the log has counts only"
run || bad "second run"; grep -q 'removed=0' "$T/out" || bad "second run"; ok "a second run changes nothing"

fresh; old_list() { rm -rf "$T/folder"; old; }
old_list; echo changed >"$T/host/frontend/src/a.ts"; refused "a source file with another content stops the release" "a source file on the host is not the one of this revision"
fresh; old_list; rm "$T/host/frontend/src/a.ts"; refused "a missing source file stops the release" "a source file on the host is not the one of this revision"
fresh; old_list; refused "the list of another revision is refused" "the list of source files belongs to another revision" "$(printf 'b%.0s' {1..40})"
fresh; old_list; rm "$T/host/infra/release-sources.txt"; refused "a missing list is refused" "the list of source files is missing or empty"
fresh; old_list; sed -i '/admin/d' "$T/host/infra/release-sources.txt"; refused "an incomplete list is refused" "the list of source files is not complete"
fresh; old_list; echo "$(sha256sum <"$T/host/services/identity-service/flyway/sql/V1__a.sql" | cut -c1-64)  services/identity-service/src/../flyway/sql/V1__a.sql" >>"$T/host/infra/release-sources.txt"; refused "a path that leaves its directory is refused" "the list of source files has a line that is not understood"
fresh; old_list; mv "$T/host/frontend/src" "$T/host/frontend/real"; ln -s real "$T/host/frontend/src"; refused "a source directory that is a link is refused" "frontend/src is missing or a link"
fresh; old_list; mv "$T/host/admin/src/pages" "$T/host/admin/real"; ln -s ../real "$T/host/admin/src/pages"; refused "a linked folder with the right files is refused" "a source file on the host is reached through a link"
fresh; old_list; mkdir -p "$T/host/var"; echo x >"$T/host/var/backups"; refused "without an archive nothing is removed" "FileExistsError; see the host"
echo "release-sources: $passed checks passed"
