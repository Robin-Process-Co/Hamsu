#!/usr/bin/env python3
"""Encrypted backup manifest and isolated restore for two PostgreSQL instances.

Does not print passphrases, password hashes, or table rows.
"""
import functools
import hashlib
import hmac
import json
import os
import stat
import subprocess
import sys
import tempfile
from datetime import datetime, timezone

# Restore target: the hardened server image by digest (pulled on the host by an authorized deploy).
# HAMSU_RESTORE_PG_IMAGE may name another digest-pinned PostgreSQL 16 image (CI uses the official one).
DEFAULT_IMAGE = "ghcr.io/robin-process-co/hamsu-postgres@sha256:c45ea5c0dabfbda63ce0e03740b14db4caa4c182043dad994ca06e461bc945fc"
IMAGE = os.environ.get("HAMSU_RESTORE_PG_IMAGE") or DEFAULT_IMAGE
MAC_SALT = b"hamsu-backup-hmac-v1"
PBKDF2_ROUNDS = 210000
NAME_RE = __import__("re").compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def die(message):
    print(message, file=sys.stderr)
    raise SystemExit(1)


def passphrase_ok(path):
    if not os.path.isfile(path) or os.path.getsize(path) == 0:
        die("Passphrase file is missing or empty. The passphrase is not printed.")
    mode = stat.S_IMODE(os.stat(path).st_mode)
    if mode & 0o077:
        die("Passphrase file is readable by group or others.")


@functools.lru_cache(maxsize=None)
def mac_key(path):
    passphrase_ok(path)
    raw = open(path, "rb").read().strip()
    return hashlib.pbkdf2_hmac("sha256", raw, MAC_SALT, PBKDF2_ROUNDS, 32)


def file_hmac(path, passfile):
    digest = hmac.new(mac_key(passfile), open(path, "rb").read(), hashlib.sha256).hexdigest()
    return digest


def write_hmac(path, passfile):
    digest = file_hmac(path, passfile)
    mac_path = path + ".hmac"
    with open(mac_path, "w", encoding="utf-8") as handle:
        handle.write(digest + "\n")
    os.chmod(mac_path, 0o600)
    return digest


def check_hmac(path, passfile):
    mac_path = path + ".hmac"
    if not os.path.isfile(mac_path):
        die(f"Missing integrity file for {os.path.basename(path)}")
    expected = open(mac_path, encoding="utf-8").read().strip()
    actual = file_hmac(path, passfile)
    if not hmac.compare_digest(expected, actual):
        die(f"Integrity check failed for {os.path.basename(path)}")


def redact(text):
    text = __import__("re").sub(r"(?i)(PASSWORD\s+)\S+", r"\1[redacted]", text)
    text = __import__("re").sub(r"SCRAM-SHA-256\$\S+", "[redacted]", text)
    return text


def run(cmd, data=None, check=True):
    result = subprocess.run(cmd, input=data, capture_output=True)
    if check and result.returncode != 0:
        err = redact(result.stderr.decode("utf-8", "replace").strip())
        # Status text only. Captured stdout can contain a dump and is never printed.
        die(err or f"command failed: {cmd[0]}")
    return result


def psql(container, user, database, sql, password_file=None):
    cmd = ["docker", "exec", "-i"]
    if password_file:
        cmd.extend(["-e", "PGPASSFILE=/tmp/unused"])
    cmd.extend([container, "psql", "-U", user, "-d", database, "-v", "ON_ERROR_STOP=1", "-At", "-c", sql])
    result = run(cmd)
    return result.stdout.decode("utf-8").splitlines()


def restore_version_ok(source, target):
    """Same major version, target patch equal or newer: the supported direction for a restore.

    A catalog written by a newer patch (for example the `pg_attver` column option) cannot be
    restored strictly into an older patch, so older targets are refused.
    """
    def parts(version):
        numbers = [int(x) for x in __import__("re").findall(r"\d+", str(version))[:2]]
        return numbers + [0] * (2 - len(numbers))
    src, tgt = parts(source), parts(target)
    return src[0] == tgt[0] and tgt[1] >= src[1]


def quote_literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def quote_ident(name):
    if not NAME_RE.match(name):
        die(f"Refusing an unexpected SQL name: {name!r}")
    return '"' + name + '"'


def encrypt_bytes(payload, dest, passfile):
    run(
        ["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-salt", "-pass", f"file:{passfile}", "-out", dest],
        data=payload,
    )
    os.chmod(dest, 0o600)
    return write_hmac(dest, passfile)


def decrypt_bytes(path, passfile):
    check_hmac(path, passfile)
    result = run(
        ["openssl", "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-pass", f"file:{passfile}", "-in", path]
    )
    return result.stdout


def query_meta(container, user, database):
    schemas = []
    for line in psql(
        container,
        user,
        database,
        "SELECT nspname || '|' || pg_catalog.pg_get_userbyid(nspowner) FROM pg_namespace "
        "WHERE nspname NOT IN ('pg_catalog','information_schema') AND nspname NOT LIKE 'pg\\_%' "
        "ORDER BY 1",
    ):
        name, owner = line.split("|", 1)
        schemas.append({"name": name, "owner": owner})
    extensions = []
    for line in psql(
        container,
        user,
        database,
        "SELECT extname || '|' || extversion FROM pg_extension ORDER BY 1",
    ):
        name, version = line.split("|", 1)
        extensions.append({"name": name, "version": version})
    tables = []
    rows = psql(
        container,
        user,
        database,
        "SELECT n.nspname || '|' || c.relname || '|' || pg_catalog.pg_get_userbyid(c.relowner) "
        "|| '|' || COALESCE(c.relacl, acldefault('r', c.relowner))::text FROM pg_class c "
        "JOIN pg_namespace n ON n.oid = c.relnamespace "
        "WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') "
        "AND n.nspname NOT LIKE 'pg\\_%' ORDER BY n.nspname, c.relname",
    )
    for row in rows:
        schema, table, owner, acl = row.split("|", 3)
        tables.append({"schema": schema, "name": table, "owner": owner, "acl": acl})
    # One statement for all tables: one call per table took most of the time of a backup.
    counts = " UNION ALL ".join(
        f"SELECT {index} AS i, count(*) AS n FROM {quote_ident(item['schema'])}.{quote_ident(item['name'])}"
        for index, item in enumerate(tables)
    )
    lines = psql(container, user, database, f"SELECT n FROM ({counts}) c ORDER BY i") if tables else []
    if len(lines) != len(tables):
        die(f"Row counts of {database} are incomplete")
    for item, count in zip(tables, lines):
        item["rows"] = int(count)
    return schemas, extensions, tables


def query_roles(container, user):
    roles = []
    for line in psql(
        container,
        user,
        "postgres",
        "SELECT rolname || '|' || rolsuper || '|' || rolcreatedb || '|' || rolcreaterole || '|' || "
        "rolcanlogin || '|' || rolreplication || '|' || rolbypassrls FROM pg_roles "
        "WHERE rolname NOT LIKE 'pg\\_%' ORDER BY 1",
    ):
        name, superuser, createdb, createrole, login, replication, bypass = line.split("|")
        roles.append(
            {
                "name": name,
                "superuser": superuser == "t",
                "createdb": createdb == "t",
                "createrole": createrole == "t",
                "login": login == "t",
                "replication": replication == "t",
                "bypassrls": bypass == "t",
            }
        )
    membership = []
    for line in psql(
        container,
        user,
        "postgres",
        "SELECT member.rolname || '|' || granted.rolname FROM pg_auth_members am "
        "JOIN pg_roles member ON member.oid = am.member "
        "JOIN pg_roles granted ON granted.oid = am.roleid ORDER BY member.rolname, granted.rolname",
    ):
        member, granted = line.split("|", 1)
        membership.append({"member": member, "granted": granted})
    return roles, membership


def dump_instance(container, user, instance, outdir, passfile, version):
    os.makedirs(os.path.join(outdir, instance), 0o700)
    roles, membership = query_roles(container, user)
    globals_sql = run(["docker", "exec", container, "pg_dumpall", "-U", user, "--globals-only"]).stdout
    globals_name = f"{instance}/globals.sql.enc"
    globals_path = os.path.join(outdir, globals_name)
    globals_hmac = encrypt_bytes(globals_sql, globals_path, passfile)
    artifacts = [
        {
            "instance": instance,
            "kind": "globals",
            "database": None,
            "postgres_version": version,
            "filename": globals_name,
            "bytes": os.path.getsize(globals_path),
            "hmac_sha256": globals_hmac,
            "roles": roles,
            "membership": membership,
        }
    ]
    databases = psql(
        container,
        user,
        "postgres",
        "SELECT datname || '|' || pg_catalog.pg_get_userbyid(datdba) "
        "FROM pg_database WHERE datistemplate = false ORDER BY 1",
    )
    seen = set()
    for line in databases:
        name, owner = line.split("|", 1)
        if name in seen:
            die(f"Duplicate database {name} on {instance}")
        seen.add(name)
        schemas, extensions, tables = query_meta(container, user, name)
        payload = run(["docker", "exec", container, "pg_dump", "-U", user, "-d", name, "-Fc"]).stdout
        filename = f"{instance}/{name}.dump.enc"
        path = os.path.join(outdir, filename)
        digest = encrypt_bytes(payload, path, passfile)
        acl = psql(
            container,
            user,
            "postgres",
            "SELECT COALESCE(datacl, acldefault('d', datdba))::text FROM pg_database WHERE datname = "
            f"'{name}'",
        )
        artifacts.append(
            {
                "instance": instance,
                "kind": "database",
                "database": name,
                "owner": owner,
                "acl": acl[0] if acl else "",
                "postgres_version": version,
                "filename": filename,
                "bytes": os.path.getsize(path),
                "hmac_sha256": digest,
                "schemas": schemas,
                "extensions": extensions,
                "tables": tables,
            }
        )
    return artifacts


def write_manifest(outdir, artifacts, passfile):
    manifest = {
        "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "completed": True,
        "artifacts": artifacts,
    }
    path = os.path.join(outdir, "manifest.json")
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2, sort_keys=True)
        handle.write("\n")
    os.chmod(path, 0o600)
    write_hmac(path, passfile)
    verify_tree(outdir, passfile)
    instances = sorted({item["instance"] for item in artifacts})
    databases = sum(1 for item in artifacts if item["kind"] == "database")
    globals_count = sum(1 for item in artifacts if item["kind"] == "globals")
    print(f"backup_complete instances={','.join(instances)} databases={databases} globals={globals_count} artifacts={len(artifacts)}")


def verify_tree(outdir, passfile):
    manifest_path = os.path.join(outdir, "manifest.json")
    check_hmac(manifest_path, passfile)
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    if manifest.get("completed") is not True:
        die("Manifest is not marked complete")
    artifacts = manifest.get("artifacts") or []
    keys = set()
    listed = {"manifest.json", "manifest.json.hmac"}
    globals_for = {}
    for item in artifacts:
        instance = item.get("instance")
        kind = item.get("kind")
        filename = item.get("filename")
        if not instance or not filename or kind not in ("globals", "database"):
            die("Manifest artifact is incomplete")
        identity = (instance, kind, item.get("database"))
        if identity in keys:
            die(f"Duplicate manifest artifact for {instance} {item.get('database')}")
        keys.add(identity)
        path = os.path.join(outdir, filename)
        if not os.path.isfile(path):
            die(f"Missing encrypted artifact {filename}")
        if os.path.getsize(path) != item.get("bytes"):
            die(f"Size mismatch for {filename}")
        actual = file_hmac(path, passfile)
        if not item.get("hmac_sha256") or not hmac.compare_digest(item["hmac_sha256"], actual):
            die(f"Manifest integrity metadata mismatch for {filename}")
        check_hmac(path, passfile)
        listed.add(filename)
        listed.add(filename + ".hmac")
        if kind == "globals":
            globals_for[instance] = globals_for.get(instance, 0) + 1
        elif not item.get("database") or "owner" not in item:
            die(f"Database artifact {filename} has no owner")
    for instance, count in globals_for.items():
        if count != 1:
            die(f"Instance {instance} does not have exactly one globals backup")
    instances = {item["instance"] for item in artifacts}
    for instance in instances:
        if instance not in globals_for:
            die(f"Instance {instance} is missing globals")
    on_disk = set()
    for root, dirs, files in os.walk(outdir):
        for name in files:
            on_disk.add(os.path.relpath(os.path.join(root, name), outdir).replace("\\", "/"))
    if on_disk != listed:
        extra = sorted(on_disk - listed)
        missing = sorted(listed - on_disk)
        die(f"Artifact set mismatch extra={extra} missing={missing}")
    print(f"verify_ok artifacts={len(artifacts)}")
    return manifest


def wait_ready(container, user):
    streak = 0
    for _ in range(60):
        result = subprocess.run(
            ["docker", "exec", container, "psql", "-U", user, "-d", "postgres", "-At", "-c", "SELECT 1"],
            capture_output=True,
        )
        if result.returncode == 0 and result.stdout.strip() == b"1":
            streak += 1
            if streak >= 3:
                return
        else:
            streak = 0
        __import__("time").sleep(1)
    die(f"{container} did not become ready")


def start_container(name, network, db_passfile, state_path):
    if "@sha256:" not in IMAGE:
        die("Restore image must be pinned by digest (HAMSU_RESTORE_PG_IMAGE)")
    with open(state_path, "a", encoding="utf-8") as handle:
        handle.write(f"container {name}\n")
        handle.write(f"network {network}\n")
    run(["docker", "network", "create", "--internal", network])
    run(
        [
            "docker", "run", "-d", "--name", name, "--network", network,
            "-e", "POSTGRES_PASSWORD_FILE=/run/restore/pw",
            "-e", "POSTGRES_USER=hamsu_restore_drill",
            "-e", "POSTGRES_DB=postgres",
            "-v", f"{db_passfile}:/run/restore/pw:ro",
            IMAGE,
        ]
    )
    wait_ready(name, "hamsu_restore_drill")


def restore_instance(container, instance, manifest, outdir, passfile):
    items = [item for item in manifest["artifacts"] if item["instance"] == instance]
    globals_item = next(item for item in items if item["kind"] == "globals")
    sql = decrypt_bytes(os.path.join(outdir, globals_item["filename"]), passfile)
    run(
        ["docker", "exec", "-i", container, "psql", "-U", "hamsu_restore_drill", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
        data=sql,
    )
    for item in items:
        if item["kind"] != "database":
            continue
        database = item["database"]
        owner = item["owner"]
        if not NAME_RE.match(database) or not NAME_RE.match(owner):
            die(f"Refusing an unexpected database or owner name on {instance}")
        exists = psql(
            container,
            "hamsu_restore_drill",
            "postgres",
            f"SELECT 1 FROM pg_database WHERE datname = '{database}'",
        )
        if database == "postgres":
            if not exists:
                die("Bootstrap database postgres is missing on the restore target")
            psql(
                container,
                "hamsu_restore_drill",
                "template1",
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                "WHERE datname = 'postgres' AND pid <> pg_backend_pid()",
            )
            psql(container, "hamsu_restore_drill", "template1", "DROP DATABASE postgres")
            psql(
                container,
                "hamsu_restore_drill",
                "template1",
                f"CREATE DATABASE postgres OWNER {quote_ident(owner)} TEMPLATE template0",
            )
            print(f"bootstrap_database instance={instance} name=postgres action=recreated")
        elif exists:
            die(f"Database {database} already exists on {instance} and was not a bootstrap database")
        else:
            psql(
                container,
                "hamsu_restore_drill",
                "postgres",
                f"CREATE DATABASE {quote_ident(database)} OWNER {quote_ident(owner)} TEMPLATE template0",
            )
        payload = decrypt_bytes(os.path.join(outdir, item["filename"]), passfile)
        run(
            ["docker", "exec", "-i", container, "pg_restore", "-U", "hamsu_restore_drill", "-d", database, "--exit-on-error"],
            data=payload,
        )
        psql(
            container,
            "hamsu_restore_drill",
            "postgres",
            f"ALTER DATABASE {quote_ident(database)} OWNER TO {quote_ident(owner)}",
        )
        # pg_restore without --create does not carry database-level grants (datacl). Restore the
        # exact ACL recorded at backup time; the roles it names come from the globals artifact.
        acl = item.get("acl") or ""
        if acl:
            psql(
                container,
                "hamsu_restore_drill",
                "postgres",
                f"UPDATE pg_database SET datacl = {quote_literal(acl)}::aclitem[] WHERE datname = {quote_literal(database)}",
            )


def observed_instance(container, instance):
    version = psql(container, "hamsu_restore_drill", "postgres", "SHOW server_version")[0]
    roles, membership = query_roles(container, "hamsu_restore_drill")
    roles = [role for role in roles if not role["name"].startswith("hamsu_restore_")]
    membership = [
        item for item in membership
        if not item["member"].startswith("hamsu_restore_") and not item["granted"].startswith("hamsu_restore_")
    ]
    artifacts = [{"instance": instance, "kind": "globals", "roles": roles, "membership": membership, "postgres_version": version}]
    for line in psql(
        container,
        "hamsu_restore_drill",
        "postgres",
        "SELECT datname || '|' || pg_catalog.pg_get_userbyid(datdba) FROM pg_database WHERE datistemplate = false ORDER BY 1",
    ):
        name, owner = line.split("|", 1)
        schemas, extensions, tables = query_meta(container, "hamsu_restore_drill", name)
        acl = psql(
            container,
            "hamsu_restore_drill",
            "postgres",
            f"SELECT COALESCE(datacl, acldefault('d', datdba))::text FROM pg_database WHERE datname = '{name}'",
        )
        artifacts.append(
            {
                "instance": instance,
                "kind": "database",
                "database": name,
                "owner": owner,
                "acl": acl[0] if acl else "",
                "schemas": schemas,
                "extensions": extensions,
                "tables": tables,
                "postgres_version": version,
            }
        )
    return artifacts


def compare(expected, observed, instance):
    exp = [item for item in expected if item["instance"] == instance]
    obs = [item for item in observed if item["instance"] == instance]
    exp_globals = next(item for item in exp if item["kind"] == "globals")
    obs_globals = next(item for item in obs if item["kind"] == "globals")
    if exp_globals["roles"] != obs_globals["roles"] or exp_globals["membership"] != obs_globals["membership"]:
        expected_names = [role["name"] for role in exp_globals["roles"]]
        observed_names = [role["name"] for role in obs_globals["roles"]]
        die(f"Role or membership mismatch on {instance}: expected roles {expected_names}; observed roles {observed_names}")
    exp_dbs = {item["database"]: item for item in exp if item["kind"] == "database"}
    obs_dbs = {item["database"]: item for item in obs if item["kind"] == "database"}
    if set(exp_dbs) != set(obs_dbs):
        die(f"Database inventory mismatch on {instance}")
    for name, item in exp_dbs.items():
        got = obs_dbs[name]
        if got["owner"] != item["owner"] or got.get("acl") != item.get("acl"):
            die(
                f"Ownership or privilege mismatch on {instance}.{name}: "
                f"owner {item['owner']} -> {got['owner']}, acl {item.get('acl')!r} -> {got.get('acl')!r}"
            )
        for key in ("schemas", "extensions", "tables"):
            if got[key] != item[key]:
                expected = [entry for entry in item[key] if entry not in got[key]][:2]
                observed = [entry for entry in got[key] if entry not in item[key]][:2]
                die(
                    f"Schema, extension, table, or grant mismatch on {instance}.{name} ({key}): "
                    f"expected {expected} observed {observed}"
                )
        if not restore_version_ok(item["postgres_version"], got["postgres_version"]):
            die(
                f"PostgreSQL version mismatch on {instance}.{name}: "
                f"{item['postgres_version']} cannot be restored into {got['postgres_version']}"
            )
    print(f"restore_ok instance={instance} databases={len(exp_dbs)}")


def restore_all(outdir, passfile, state_path, db_passfile):
    manifest = verify_tree(outdir, passfile)
    instances = []
    for item in manifest["artifacts"]:
        if item["instance"] not in instances:
            instances.append(item["instance"])
    if set(instances) != {"admin", "main"}:
        die("Restore requires exactly the separate main and admin instances")
    suffix = str(os.getpid())
    names = {}
    for instance in ("main", "admin"):
        name = f"hamsu-restore-{instance}-{suffix}"
        network = f"hamsu-restore-net-{instance}-{suffix}"
        if "hamsu-dev" in name:
            die("Refusing a restore container that can match the live stack")
        start_container(name, network, db_passfile, state_path)
        names[instance] = name
        restore_instance(name, instance, manifest, outdir, passfile)
        observed = observed_instance(name, instance)
        compare(manifest["artifacts"], observed, instance)
    # Isolation: the two containers must not share a network.
    if len(names) >= 2:
        networks = []
        for name in names.values():
            result = run(["docker", "inspect", "-f", "{{json .NetworkSettings.Networks}}", name])
            networks.append(result.stdout.decode())
            ports = run(["docker", "port", name], check=False)
            if ports.stdout.strip():
                die("Restore container published a port")
        if len(set(networks)) != len(networks):
            die("Restore instances share a network")
    print("cleanup_pending containers=" + ",".join(names.values()))


def main():
    command = sys.argv[1]
    if command == "backup":
        _, _, outdir, passfile, main_c, main_user, admin_c, admin_user = sys.argv
        os.makedirs(outdir, 0o700, exist_ok=True)
        artifacts = []
        for container, user, instance in ((main_c, main_user, "main"), (admin_c, admin_user, "admin")):
            version = psql(container, user, "postgres", "SHOW server_version")[0]
            artifacts.extend(dump_instance(container, user, instance, outdir, passfile, version))
        write_manifest(outdir, artifacts, passfile)
    elif command == "verify":
        verify_tree(sys.argv[2], sys.argv[3])
    elif command == "restore":
        restore_all(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5])
    elif command == "check-perms":
        passphrase_ok(sys.argv[2])
    elif command == "rehmac":
        write_hmac(os.path.join(sys.argv[2], "manifest.json"), sys.argv[3])
    else:
        die("usage: backup|verify|restore|check-perms")


if __name__ == "__main__":
    main()
