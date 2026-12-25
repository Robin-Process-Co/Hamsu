#!/usr/bin/env python3
"""Secrets that the services share with the databases, Redis and Keycloak. Authorized Linux host only.

  runtime-secrets.py --prepare   before services are recreated: .env, PostgreSQL, Redis, the Keycloak
                                 administrators
  runtime-secrets.py --clients   after both Keycloak servers run: their client secrets follow .env
  runtime-secrets.py --verify    read-only: every secret meets the rule, works, and no published value does

A secret meets the rule if it has at least 20 characters, is no value published with this repository,
is not revoked (infra/security/revoked-secret-fingerprints.txt) and is used for one purpose only. One
that does not is replaced by a random one. Each step can be repeated: a run that was cut is completed
by the next one.

Output is public (deployment log): it names no secret and no state of one. Names and what was done go
to a file only root can read; a value goes nowhere but to .env and to the server that checks it.
Before the first change the present settings are kept, encrypted with the backup passphrase.
Overridable for tests: HAMSU_ROOT, COMPOSE.
"""
import base64
import glob
import hashlib
import json
import os
import re
import secrets
import shlex
import subprocess
import sys
import time

ROOT = os.environ.get("HAMSU_ROOT", "/opt/hamsu")
COMPOSE = shlex.split(os.environ.get(
    "COMPOSE", f"docker compose -f {ROOT}/docker-compose.dev.yml -f {ROOT}/docker-compose.vault.yml"))
ENV_FILE = f"{ROOT}/.env"
SECRETS_DIR = f"{ROOT}/infra/secrets"
BACKUPS = f"{ROOT}/var/backups"
PASSPHRASE = f"{SECRETS_DIR}/backup_passphrase"
PENDING = f"{SECRETS_DIR}/keycloak_admin_next.json"
REPORT = f"{BACKUPS}/runtime-secrets.txt"
EDGE_HEADER = f"{ROOT}/var/nginx/hamsu/edge-auth-header.conf"

# Name in .env -> where its effective value stands in the resolved Compose settings.
ENVIRONMENT = {
    "POSTGRES_PASSWORD": ("keycloak", "KC_DB_PASSWORD"),
    "POSTGRES_ADMIN_PASSWORD": ("keycloak-admin", "KC_DB_PASSWORD"),
    "KEYCLOAK_ADMIN_PASSWORD": ("keycloak", "KEYCLOAK_ADMIN_PASSWORD"),
    "KEYCLOAK_ADMIN_ADMIN_PASSWORD": ("keycloak-admin", "KEYCLOAK_ADMIN_PASSWORD"),
    "KEYCLOAK_IDENTITY_CLIENT_SECRET": ("identity-service", "KEYCLOAK_CLIENT_SECRET"),
    "LOGIN_TRANSACTION_SECRET": ("identity-service", "LOGIN_TRANSACTION_SECRET"),
    "EDGE_CHANNEL_SECRET": ("identity-service", "EDGE_CHANNEL_SECRET"),
    "AUTH_TOKEN_ENCRYPTION_KEY": ("identity-service", "AUTH_TOKEN_ENCRYPTION_KEY"),
    "ADMIN_OIDC_CLIENT_SECRET": ("admin-panel", "ADMIN_OIDC_CLIENT_SECRET"),
    "ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET": ("admin-panel", "ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET"),
    "ADMIN_SESSION_SECRET": ("admin-panel", "ADMIN_SESSION_SECRET"),
}
# Empty means switched off, and the services refuse what depends on it. That stays as it is.
MAY_BE_EMPTY = {"LOGIN_TRANSACTION_SECRET", "EDGE_CHANNEL_SECRET", "AUTH_TOKEN_ENCRYPTION_KEY"}
KEYCLOAKS = {"KEYCLOAK_ADMIN_PASSWORD": "keycloak", "KEYCLOAK_ADMIN_ADMIN_PASSWORD": "keycloak-admin"}
DATABASES = {
    "POSTGRES_PASSWORD": ("postgres", "hamsu", "postgres_password"),
    "POSTGRES_ADMIN_PASSWORD": ("postgres-admin", "hamsu_admin", "postgres_admin_password"),
}
CLIENTS = [
    ("KEYCLOAK_IDENTITY_CLIENT_SECRET", "keycloak", "hamsu-main", "identity-service"),
    ("ADMIN_OIDC_CLIENT_SECRET", "keycloak-admin", "hamsu-admin", "hamsu-admin-panel"),
    ("ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET", "keycloak-admin", "hamsu-admin", "hamsu-admin-password-check"),
]


class Failed(Exception):
    """The message is public: it names a step, never a secret or its state."""


def run(args, data=None, ok=True, limit=120):
    """Output is captured: what a server answers may hold a value."""
    try:
        done = subprocess.run(args, input=(data or "").encode(), capture_output=True, timeout=limit, check=False)
    except subprocess.TimeoutExpired:
        done = subprocess.CompletedProcess(args, 124, b"", b"")
    if ok and done.returncode:
        raise Failed("a command was refused")
    return done.returncode, done.stdout.decode(errors="replace")


def container(service, script, data=None, ok=True, args=()):
    return run([*COMPOSE, "exec", "-T", service, "sh", "-c", script, "sh", *args], data, ok)


def running(service):
    return bool(run([*COMPOSE, "ps", "-q", "--status", "running", service])[1].strip())


def exists(service):
    return bool(run([*COMPOSE, "ps", "-aq", service])[1].strip())


def replace_file(path, text):
    """In one step, with owner and mode kept, so that a cut run leaves the file whole."""
    new = f"{path}.next"
    fd = os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    if os.path.exists(path):
        old = os.stat(path)
        os.chown(new, old.st_uid, old.st_gid)
        os.chmod(new, old.st_mode & 0o777)
    os.replace(new, path)


def read(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def store(name, value):
    lines = [l for l in read(ENV_FILE).split("\n") if not l.startswith(f"{name}=")]
    while lines and not lines[-1]:
        lines.pop()
    replace_file(ENV_FILE, "\n".join([*lines, f"{name}={value}"]) + "\n")


def effective():
    """What the services get, including a fallback of the Compose file. Compose doubles every $."""
    services = json.loads(run([*COMPOSE, "config", "--format", "json"])[1])["services"]
    values = {n: (services[s]["environment"].get(k) or "").replace("$$", "$") for n, (s, k) in ENVIRONMENT.items()}
    command = services["redis"]["command"]
    values["REDIS_PASSWORD"] = command[command.index("--requirepass") + 1].replace("$$", "$")
    return values


def published():
    """Everything shipped with the repository that may hold a value. Files made on the host are not in it."""
    text = [read(p) for p in glob.glob(f"{ROOT}/docker-compose*.yml") + glob.glob(f"{ROOT}/.env.example")]
    for pattern in ("infra/keycloak/*.json", "infra/scripts/*", "infra/secrets/README.md", "scripts/*",
                    "admin/src/**/*.ts", "services/*/src/**/*.ts"):
        text += [read(p) for p in glob.glob(f"{ROOT}/{pattern}", recursive=True) if os.path.isfile(p)]
    return "\n".join(text)


def refused_values():
    """Values of the repository that must open nothing."""
    names = r"(?:PASSWORD|SECRET)[A-Z_]*:-([^}$]+)\}"
    found = set(re.findall(names, read(f"{ROOT}/docker-compose.dev.yml")))
    for path in glob.glob(f"{ROOT}/infra/keycloak/*.json"):
        found |= set(re.findall(r'"secret":\s*"([^"]+)"', read(path)))
    return sorted(found)


def unfit(values):
    text = published()
    revoked = set()
    path = f"{ROOT}/infra/security/revoked-secret-fingerprints.txt"
    if os.path.exists(path):
        revoked = set(re.findall(r"sha256:([0-9a-f]{64})", read(path)))
    result = []
    for name, value in values.items():
        if not value and name in MAY_BE_EMPTY:
            continue
        # Of two names with one value the later one is replaced.
        shared = value in [v for n, v in list(values.items())[:list(values).index(name)] if v]
        if (len(value) < 20 or re.search(r"change-?me", value, re.I) or value in text or shared
                or hashlib.sha256(value.encode()).hexdigest() in revoked):
            result.append(name)
    return result


# --- the servers that check a secret -------------------------------------------------------------

def database_accepts(service, role, password):
    """Over the network address: the image trusts loopback and the socket without a password."""
    return container(service, 'read -r PGPASSWORD; export PGPASSWORD; '
                     'psql -At -h "$(hostname -i | cut -d" " -f1)" -U "$1" -d postgres -c "SELECT 1"',
                     password + "\n", ok=False, args=[role])[0] == 0


def set_database_password(service, role, password):
    quoted = password.replace("'", "''")
    run([*COMPOSE, "exec", "-T", service, "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", role, "-d", "postgres", "-f", "-"],
        f"ALTER ROLE {role} PASSWORD '{quoted}';\n")


def redis_accepts(password):
    code, out = container("redis", 'read -r REDISCLI_AUTH; export REDISCLI_AUTH; redis-cli ping', password + "\n", ok=False)
    return code == 0 and out.strip() == "PONG"


KCADM = "/opt/keycloak/bin/kcadm.sh"


def keycloak_accepts(service, password):
    return container(service, f'read -r KC_CLI_PASSWORD; export KC_CLI_PASSWORD; {KCADM} config credentials --config /tmp/rs.kc '
                     '--server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN" </dev/null; code=$?; '
                     'rm -f /tmp/rs.kc; exit $code', password + "\n", ok=False)[0] == 0


def keycloak(service, password, script, data="", args=()):
    """Runs a script with a signed-in kcadm ("$K"). The password is the first line of standard input."""
    code, out = container(service, f'read -r KC_CLI_PASSWORD; export KC_CLI_PASSWORD; C=$(mktemp); trap \'rm -f "$C"\' EXIT; '
                          f'{KCADM} config credentials --config "$C" --server http://localhost:8080 --realm master '
                          f'--user "$KEYCLOAK_ADMIN" </dev/null >/dev/null 2>&1 || exit 7; unset KC_CLI_PASSWORD; '
                          f'k() {{ {KCADM} "$@" --config "$C"; }}; set -e; {script}',
                          f"{password}\n{data}", ok=False, args=args)
    if code == 7:
        raise Failed("an identity provider did not accept its administrator")
    if code:
        raise Failed("an identity provider refused a step")
    return out


def wait_for(what, test, seconds=180):
    until = time.monotonic() + seconds
    while not test():
        if time.monotonic() > until:
            raise Failed(what)
        time.sleep(3)


# --- steps ---------------------------------------------------------------------------------------

def keep_present_settings():
    """An encrypted copy that is proven to open. The database backup of this release must exist already."""
    recent = [d for d in glob.glob(f"{BACKUPS}/predeploy-*") if time.time() - os.path.getmtime(d) < 3 * 3600
              and os.path.exists(f"{d}/manifest.json")]
    if not recent:
        raise Failed("no verified database backup of this release")
    files = [ENV_FILE, EDGE_HEADER, *(f"{SECRETS_DIR}/{f}" for _, _, f in DATABASES.values())]
    kept = {}
    for path in files:
        if os.path.exists(path):
            with open(path, "rb") as f:
                kept[path] = base64.b64encode(f.read()).decode()
    payload = json.dumps(kept)
    target = f"{BACKUPS}/settings-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}.json.enc"
    cipher = ["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-pass", f"file:{PASSPHRASE}"]
    os.close(os.open(target, os.O_WRONLY | os.O_CREAT, 0o600))
    run([*cipher, "-salt", "-out", target], payload)
    if run([*cipher, "-d", "-in", target])[1] != payload:
        raise Failed("the copy of the present settings does not open")


def change_keycloak_administrator(name, old):
    """The new password is written down before the server gets it: afterwards nothing else opens it."""
    service = KEYCLOAKS[name]
    if not exists(service):
        return secrets.token_hex(24)  # A new host: the server starts with the value of .env.
    if not running(service):
        raise Failed("an identity provider does not run")
    pending = json.loads(read(PENDING)) if os.path.exists(PENDING) else {}
    new = pending.get(name) or secrets.token_hex(24)
    replace_file(PENDING, json.dumps({**pending, name: new}))
    if not keycloak_accepts(service, new):
        # What the running server was started with counts: after a cut run .env may be ahead of it.
        started = container(service, 'printf %s "$KEYCLOAK_ADMIN_PASSWORD"')[1]
        keycloak(service, started if keycloak_accepts(service, started) else old, 'id=$(k get users -r master -q username="$KEYCLOAK_ADMIN" -q exact=true --fields id --format csv --noquotes); '
                 '[ -n "$id" ]; k update "users/$id/reset-password" -r master -n -f - >/dev/null 2>&1',
                 json.dumps({"type": "password", "temporary": False, "value": new}))
        if not keycloak_accepts(service, new):
            raise Failed("an identity provider did not take a new administrator password")
    return new


def prepare():
    values = effective()
    names = unfit(values)
    done = {}
    if names:
        keep_present_settings()
    for name in names:
        old = values[name]
        if name in KEYCLOAKS:
            new = change_keycloak_administrator(name, old)
        elif name == "AUTH_TOKEN_ENCRYPTION_KEY":
            new = base64.b64encode(secrets.token_bytes(32)).decode()
        else:
            new = secrets.token_hex(24)
        store(name, new)
        values[name] = new
        done[name] = "replaced"
    if os.path.exists(PENDING):
        os.remove(PENDING)
    if effective() != values:
        raise Failed("the settings do not arrive at the services")

    # The edge sends this value and identity-service compares it: both get it in this release.
    edge = values["EDGE_CHANNEL_SECRET"]
    if edge and os.path.exists(EDGE_HEADER) and edge not in read(EDGE_HEADER):
        text, found = re.subn(r'(?im)^(\s*proxy_set_header\s+X-Hamsu-Edge-Auth\s+)[^;]*;', lambda m: f'{m[1]}"{edge}";', read(EDGE_HEADER))
        if found != 1:
            raise Failed("the edge header is not as expected")
        replace_file(EDGE_HEADER, text)

    for name, (service, role, file) in DATABASES.items():
        if not database_accepts(service, role, values[name]):
            set_database_password(service, role, values[name])
            if not database_accepts(service, role, values[name]):
                raise Failed("a database does not accept its login")
        # Read only by a server that starts with an empty volume.
        path = f"{SECRETS_DIR}/{file}"
        if os.path.exists(path) and read(path) != values[name]:
            replace_file(path, values[name])
    run([*COMPOSE, "up", "-d", "--no-deps", "--wait", "--wait-timeout", "120", "redis"], limit=180)
    if not redis_accepts(values["REDIS_PASSWORD"]):
        raise Failed("Redis does not accept its login")
    if "ADMIN_SESSION_SECRET" in done:
        # What the previous key sealed cannot be opened any more: everybody signs in again.
        run([*COMPOSE, "exec", "-T", "postgres-admin", "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "hamsu_admin", "-d", "admin", "-f", "-"],
            "DO $$ BEGIN IF to_regclass('admin_auth_session') IS NOT NULL THEN "
            "UPDATE admin_auth_session SET revoked_at = now() WHERE revoked_at IS NULL; "
            "UPDATE admin_login_challenge SET consumed_at = now() WHERE consumed_at IS NULL; END IF; END $$;\n")
    report({n: done.get(n, "kept" if values[n] else "empty") for n in values})


def client(service, password, realm, client_id):
    found = json.loads(keycloak(service, password, 'k get clients -r "$1" -q clientId="$2" --fields id,enabled,secret', args=[realm, client_id]))
    return found[0] if found else None


def clients():
    values = effective()
    for name, service in KEYCLOAKS.items():
        wait_for("an identity provider did not start with its administrator", lambda: keycloak_accepts(service, values[name]))
    update = 'k update "clients/$2" -r "$1" -m -f - >/dev/null 2>&1'
    for name, service, realm, client_id in CLIENTS:
        password = values["KEYCLOAK_ADMIN_PASSWORD" if service == "keycloak" else "KEYCLOAK_ADMIN_ADMIN_PASSWORD"]
        present = client(service, password, realm, client_id)
        if not present:
            raise Failed("a client of an identity provider is missing")
        if present.get("secret") != values[name]:
            keycloak(service, password, update, json.dumps({"secret": values[name]}), [realm, present["id"]])
            if client(service, password, realm, client_id).get("secret") != values[name]:
                raise Failed("an identity provider did not take a client secret")
    # Nothing uses this client: recovery signs in as the administrator (D-131).
    password = values["KEYCLOAK_ADMIN_ADMIN_PASSWORD"]
    unused = client("keycloak-admin", password, "hamsu-admin", "admin-bootstrap")
    if unused and (unused.get("enabled") or unused.get("secret") in refused_values()):
        keycloak("keycloak-admin", password, update, json.dumps({"enabled": False, "secret": secrets.token_hex(24)}),
                 ["hamsu-admin", unused["id"]])


def verify():
    values = effective()
    if unfit(values):
        raise Failed("the settings")
    public = refused_values()
    for name, (service, role, _) in DATABASES.items():
        if not database_accepts(service, role, values[name]) or any(database_accepts(service, role, v) for v in public):
            raise Failed("a database login")
    if not redis_accepts(values["REDIS_PASSWORD"]) or any(redis_accepts(v) for v in public):
        raise Failed("the Redis login")
    for name, service in KEYCLOAKS.items():
        if not keycloak_accepts(service, values[name]) or any(keycloak_accepts(service, v) for v in public if "keycloak" in v):
            raise Failed("the administrator of an identity provider")
    for name, service, realm, client_id in CLIENTS:
        password = values["KEYCLOAK_ADMIN_PASSWORD" if service == "keycloak" else "KEYCLOAK_ADMIN_ADMIN_PASSWORD"]
        if (client(service, password, realm, client_id) or {}).get("secret") != values[name]:
            raise Failed("a client secret of an identity provider")
    unused = client("keycloak-admin", values["KEYCLOAK_ADMIN_ADMIN_PASSWORD"], "hamsu-admin", "admin-bootstrap")
    if unused and unused.get("enabled"):
        raise Failed("an unused client of an identity provider")


def report(states):
    earlier = read(REPORT) if os.path.exists(REPORT) else ""
    lines = [time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), *(f"  {n}={s}" for n, s in sorted(states.items()))]
    replace_file(REPORT, earlier + "\n".join(lines) + "\n")
    os.chmod(REPORT, 0o600)


def main():
    os.umask(0o077)
    step = {"--prepare": prepare, "--clients": clients, "--verify": verify}.get(sys.argv[1] if len(sys.argv) == 2 else "")
    if not step:
        sys.exit("usage: runtime-secrets.py --prepare|--clients|--verify")
    try:
        step()
    except Failed as problem:
        sys.exit(f"runtime_secrets: FAIL - {problem}")
    except Exception as problem:  # Its text could hold a value.
        sys.exit(f"runtime_secrets: FAIL - {type(problem).__name__}")
    print(f"runtime_secrets: {sys.argv[1][2:]}=PASS")


if __name__ == "__main__":
    main()
