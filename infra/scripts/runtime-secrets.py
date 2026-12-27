#!/usr/bin/env python3
"""Secrets that the services share with the databases, Redis and Keycloak. Authorized Linux host only.

  runtime-secrets.py --new-host  before the first server starts on a host without data (scripts/linux-bootstrap.sh):
                                 random values in .env, for the databases and for the edge. A host that has
                                 a container or a volume of this project is left as it is
  runtime-secrets.py --repair    before the checks of a release: a Keycloak server that an ended release
                                 left with an older database password gets the present one
  runtime-secrets.py --prepare   before services are recreated: .env, PostgreSQL, Redis, the Keycloak
                                 administrators, the edge header
  runtime-secrets.py --clients   both Keycloak servers run again: the client of identity-service
  runtime-secrets.py --finish    every other service is recreated: the Admin Panel gets its secrets and
                                 is started with them; Redis forgets the password before
  runtime-secrets.py --verify    changes no setting: every secret meets the rule, stands in every running service
                                 and works; the defaults of the Compose and realm files open nothing

A secret meets the rule if it has at least 20 characters, is no value published with this repository,
is not revoked (infra/security/revoked-secret-fingerprints.txt) and is used for one purpose only. One
that does not is replaced by a random one. Each step can be repeated: a run that was cut is completed
by the next one.

Output is public (deployment log): PASS or FAIL. What was done, what failed and every result of --verify
go to var/backups/runtime-secrets.txt, which only root can read; a value goes nowhere but to .env and to the server that checks it.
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
import signal
import subprocess
import sys
import tempfile
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

ROOT = os.environ.get("HAMSU_ROOT", "/opt/hamsu")
COMPOSE = shlex.split(os.environ.get("COMPOSE") or subprocess.run(
    ["bash", os.path.join(os.path.dirname(os.path.abspath(__file__)), "compose-files.sh")],
    env={**os.environ, "HAMSU_ROOT": ROOT}, stdout=subprocess.PIPE, text=True, check=True).stdout)
ENV_FILE = f"{ROOT}/.env"
SECRETS_DIR = f"{ROOT}/infra/secrets"
BACKUPS = f"{ROOT}/var/backups"
PASSPHRASE = f"{SECRETS_DIR}/backup_passphrase"
NEXT = "_NEXT"  # Second name in .env for a password that a server is about to get.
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
    "RABBITMQ_PASSWORD": ("rabbitmq", "RABBITMQ_DEFAULT_PASS"),  # broker-provision.sh gives it to the broker.
}
# Only the Admin Panel uses them. --finish changes them, seconds before it starts the panel with them.
PANEL = ("ADMIN_OIDC_CLIENT_SECRET", "ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET", "ADMIN_SESSION_SECRET")
# Empty means switched off, and the services refuse what depends on it. That stays as it is.
MAY_BE_EMPTY = {"LOGIN_TRANSACTION_SECRET", "EDGE_CHANNEL_SECRET", "AUTH_TOKEN_ENCRYPTION_KEY"}
BROKER_USER = "hamsu"
PROVIDER_REALMS = (("keycloak", "hamsu-main"), ("keycloak-admin", "hamsu-admin"))
FIRST_PASSWORD = "first password of the Super Admin"
# What Keycloak creates in every realm.
BUILT_IN_CLIENTS = r"account|account-console|admin-cli|broker|realm-management|security-admin-console|admin-permissions"
KEYCLOAKS = {"KEYCLOAK_ADMIN_PASSWORD": "keycloak", "KEYCLOAK_ADMIN_ADMIN_PASSWORD": "keycloak-admin"}
DATABASES = {
    "POSTGRES_PASSWORD": ("postgres", "hamsu", "postgres_password"),
    "POSTGRES_ADMIN_PASSWORD": ("postgres-admin", "hamsu_admin", "postgres_admin_password"),
}
CLIENTS = {
    "KEYCLOAK_IDENTITY_CLIENT_SECRET": ("keycloak", "hamsu-main", "identity-service"),
    "ADMIN_OIDC_CLIENT_SECRET": ("keycloak-admin", "hamsu-admin", "hamsu-admin-panel"),
    "ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET": ("keycloak-admin", "hamsu-admin", "hamsu-admin-password-check"),
}


class Failed(Exception):
    """The message goes to the report. It names a step, never a value."""


def run(args, data=None, ok=True, limit=120):
    """Output is captured: what a server answers may hold a value."""
    try:
        done = subprocess.run(args, input=(data or "").encode(), capture_output=True, timeout=limit, check=False)
    except subprocess.TimeoutExpired:
        raise Failed("a command did not end in time")  # Never an answer: silence is no refusal.
    if ok and done.returncode:
        raise Failed("a command was refused")
    return done.returncode, done.stdout.decode(errors="replace")


def container(service, script, data=None, ok=True, args=()):
    return run([*COMPOSE, "exec", "-T", service, "sh", "-c", script, "sh", *args], data, ok)


def running(service):
    return bool(run([*COMPOSE, "ps", "-q", "--status", "running", service])[1].strip())


def containers(service):
    """The settings of its containers, stopped ones too, but none of "compose run"."""
    ids = run([*COMPOSE, "ps", "-aq", service])[1].split()
    found = [json.loads(l) for l in run(["docker", "inspect", "-f", "{{json .Config}}", *ids])[1].splitlines() if l] if ids else []
    return [c for c in found if c["Labels"].get("com.docker.compose.oneoff", "False") == "False"]


def exists(service):
    return bool(containers(service))


def settings_of(service):
    """Environment and command that the container was started with. Compared here, never printed."""
    found = containers(service)
    if not found:
        raise Failed("a service has no container")
    config = found[0]
    return dict(e.split("=", 1) for e in config["Env"] or [] if "=" in e), config["Cmd"] or []


def replace_file(path, text):
    """In one step, with owner and mode kept, so that a cut run leaves the file whole."""
    new = f"{path}.next"
    fd = os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", errors="surrogateescape", newline="\n") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    if os.path.exists(path):
        old = os.stat(path)
        os.chown(new, old.st_uid, old.st_gid)
        os.chmod(new, old.st_mode & 0o777)
    os.replace(new, path)


def read(path):
    with open(path, encoding="utf-8", errors="surrogateescape", newline="") as f:
        return f.read()


def stored(name):
    """A value this program wrote to .env itself."""
    found = re.findall(rf"(?m)^{name}=([0-9a-f]+)$", read(ENV_FILE))
    return found[-1] if found else ""


def store(values):
    """All in one step. None removes a name."""
    lines = [l for l in read(ENV_FILE).split("\n") if l.split("=", 1)[0] not in values]
    while lines and not lines[-1]:
        lines.pop()
    replace_file(ENV_FILE, "\n".join([*lines, *(f"{n}={v}" for n, v in values.items() if v is not None)]) + "\n")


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


def database_answers(service, role):
    """Without a password. A release may just have started the server, and one that is not up yet looks
    to database_accepts like one with another password."""
    return container(service, 'pg_isready -q -h "$(hostname -i | cut -d" " -f1)" -U "$1"', ok=False, args=[role])[0] == 0


def set_database_password(service, role, password):
    quoted = password.replace("'", "''")
    # Otherwise a refused statement would stand in the log of the server, password included.
    quiet = "SET log_statement = 'none'; SET log_min_duration_statement = -1; SET log_min_error_statement = 'panic';"
    run([*COMPOSE, "exec", "-T", service, "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", role, "-d", "postgres", "-f", "-"],
        f"{quiet}\nALTER ROLE {role} PASSWORD '{quoted}';\n")


def redis_accepts(password):
    code, out = container("redis", 'read -r REDISCLI_AUTH; export REDISCLI_AUTH; redis-cli ping', password + "\n", ok=False)
    return code == 0 and out.strip() == "PONG"


KCADM = "/opt/keycloak/bin/kcadm.sh"


def keycloak_accepts(service, password):
    return container(service, f'read -r KC_CLI_PASSWORD; export KC_CLI_PASSWORD; C=$(mktemp); {KCADM} config credentials --config "$C" '
                     '--server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN" </dev/null; code=$?; '
                     'rm -f "$C"; exit $code', password + "\n", ok=False)[0] == 0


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
    while True:
        try:
            if test():
                return
        except Failed:
            pass
        if time.monotonic() > until:
            raise Failed(what)
        time.sleep(3)


def stop_signals(action):
    """A release that is ended early sends these."""
    for ended in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(ended, action)


def stop(*_):
    stop_signals(signal.SIG_IGN)  # What must not stay half done is still finished, also at a second signal.
    sys.exit(1)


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
    """The new password is written down before the server gets it: afterwards nothing else opens it.
    It stays under the second name until the server is proven to take it."""
    service = KEYCLOAKS[name]
    if not exists(service):
        return secrets.token_hex(24)  # A new host: the server starts with the value of .env.
    if not running(service):
        raise Failed("an identity provider does not run")
    new = stored(name + NEXT)
    if not new:
        new = secrets.token_hex(24)
        store({name + NEXT: new})
    if not keycloak_accepts(service, new):
        # After a cut run .env may be ahead of the server, so the value it was started with counts too.
        started = settings_of(service)[0].get("KEYCLOAK_ADMIN_PASSWORD", "")
        present = next((v for v in (old, started) if v and keycloak_accepts(service, v)), None)
        if not present:
            raise Failed("an identity provider did not accept its administrator")
        keycloak(service, present, 'id=$(k get users -r master -q username="$KEYCLOAK_ADMIN" -q exact=true --fields id --format csv --noquotes); '
                 '[ -n "$id" ]; k update "users/$id/reset-password" -r master -n -f - >/dev/null 2>&1',
                 json.dumps({"type": "password", "temporary": False, "value": new}))
        if not keycloak_accepts(service, new):
            raise Failed("an identity provider did not take a new administrator password")
    # Sessions that the old password opened end with it.
    keycloak(service, new, 'id=$(k get users -r master -q username="$KEYCLOAK_ADMIN" -q exact=true --fields id --format csv --noquotes); '
             '[ -n "$id" ]; k create "users/$id/logout" -r master -b "{}" >/dev/null 2>&1')
    return new


def edge_header(value):
    """The text of the header file with this value, or None if there is nothing to write."""
    if not value or not os.path.exists(EDGE_HEADER):
        return None
    text, found = re.subn(r'(?im)^(\s*proxy_set_header\s+X-Hamsu-Edge-Auth\s+)[^;]*;', lambda m: f'{m[1]}"{value}";', read(EDGE_HEADER))
    if found != 1:
        raise Failed("the edge header is not as expected")
    return text


def redis_started_with():
    command = settings_of("redis")[1]
    return command[command.index("--requirepass") + 1]


def redis_passwords(value):
    """How many passwords its only user has. Redis lists their hashes."""
    out = container("redis", 'read -r REDISCLI_AUTH; export REDISCLI_AUTH; redis-cli --json ACL GETUSER default', value + "\n")[1]
    return len(json.loads(out)["passwords"])


def redis_follows(value):
    """Redis takes the new password beside the old one, which running services still use. The container
    made by --finish knows the new one only."""
    if redis_accepts(value):
        return
    started = redis_started_with()
    container("redis", 'read -r REDISCLI_AUTH; export REDISCLI_AUTH; redis-cli', f"{started}\nACL SETUSER default >{value}\n")
    if not redis_accepts(value):
        raise Failed("Redis does not accept its login")


def sql(service, role, database, text):
    run([*COMPOSE, "exec", "-T", service, "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", role, "-d", database, "-f", "-"], text)


def new_host():
    """No server has a value yet, so nothing has to follow and there is nothing to back up. Values that
    meet the rule stay: a run that was cut before the first start is completed by the next one."""
    project = json.loads(run([*COMPOSE, "config", "--format", "json"])[1])["name"]
    label = f"label=com.docker.compose.project={project}"
    volumes = run(["docker", "volume", "ls", "--format", "{{.Name}}"])[1].split()
    if run(["docker", "ps", "-aq", "--filter", label])[1].strip() or any(v.startswith(f"{project}_") for v in volumes):
        raise Failed("this host has data of the project")
    values = effective()
    names = [*unfit(values), *(n for n, v in values.items() if not v and n in MAY_BE_EMPTY)]
    new = {n: base64.b64encode(secrets.token_bytes(32)).decode() if n == "AUTH_TOKEN_ENCRYPTION_KEY" else secrets.token_hex(24) for n in names}
    store(new)
    values.update(new)
    if effective() != values:
        raise Failed("the settings do not arrive at the services")
    for name, (_, _, file) in DATABASES.items():
        replace_file(f"{SECRETS_DIR}/{file}", values[name])
    replace_file(EDGE_HEADER, f'proxy_set_header X-Hamsu-Edge-Auth "{values["EDGE_CHANNEL_SECRET"]}";\n')
    report(values, names)


def repair():
    """An ended release can leave a Keycloak server with a database password that is no longer valid. It
    works until it needs a new connection, and then no administrator can sign in: the checks of the next
    release would refuse it before anything is mended. The ended release has made the backup."""
    values = effective()
    for name, database in (("KEYCLOAK_ADMIN_PASSWORD", "POSTGRES_PASSWORD"), ("KEYCLOAK_ADMIN_ADMIN_PASSWORD", "POSTGRES_ADMIN_PASSWORD")):
        service, (server, role, _) = KEYCLOAKS[name], DATABASES[database]
        if (not exists(service) or settings_of(service)[0].get("KC_DB_PASSWORD") == values[database]
                or not running(server) or not database_accepts(server, role, values[database])):
            continue
        # With the image that it has: another one may change the database, and this release has no backup yet.
        with tempfile.NamedTemporaryFile("w", suffix=".json") as same:
            json.dump({"services": {service: {"image": containers(service)[0]["Image"]}}}, same)
            same.flush()
            run([*COMPOSE, "-f", same.name, "up", "-d", "--no-deps", service], limit=180)
        wait_for("an identity provider did not start with its database",
                 lambda: any(v and keycloak_accepts(service, v) for v in (values[name], stored(name + NEXT))))


def prepare():
    values = effective()
    names = [n for n in unfit(values) if n not in PANEL]
    names += [n for n in KEYCLOAKS if n not in names and stored(n + NEXT)]
    edge_header(values["EDGE_CHANNEL_SECRET"])  # Refuses before the first change.
    for service, role, _ in DATABASES.values():
        wait_for("a database did not start", lambda: database_answers(service, role), 120)
    if names:
        keep_present_settings()
    for name in names:
        if name in KEYCLOAKS:
            new = change_keycloak_administrator(name, values[name])
        elif name == "AUTH_TOKEN_ENCRYPTION_KEY":
            new = base64.b64encode(secrets.token_bytes(32)).decode()
        else:
            new = secrets.token_hex(24)
        store({name: new, name + NEXT: None})
        values[name] = new
    if effective() != values:
        raise Failed("the settings do not arrive at the services")

    # The edge sends this value and identity-service compares it: both get it in this release.
    header = edge_header(values["EDGE_CHANNEL_SECRET"])
    if header and header != read(EDGE_HEADER):
        replace_file(EDGE_HEADER, header)
    redis_follows(values["REDIS_PASSWORD"])
    # Last, because the running services need the present password for every new connection.
    for name, (service, role, file) in DATABASES.items():
        if not database_accepts(service, role, values[name]):
            set_database_password(service, role, values[name])
            if not database_accepts(service, role, values[name]):
                raise Failed("a database does not accept its login")
        path = f"{SECRETS_DIR}/{file}"
        if os.path.exists(path) and read(path) != values[name]:
            replace_file(path, values[name])
    report(values, names)


def client(service, password, realm, client_id):
    found = json.loads(keycloak(service, password, 'k get clients -r "$1" -q clientId="$2" --fields id,enabled,secret', args=[realm, client_id]))
    return found[0] if found else None


def administrator(values, service):
    return values["KEYCLOAK_ADMIN_PASSWORD" if service == "keycloak" else "KEYCLOAK_ADMIN_ADMIN_PASSWORD"]


UPDATE_CLIENT = 'k update "clients/$2" -r "$1" -m -f - >/dev/null 2>&1'


def client_follows(values, name):
    service, realm, client_id = CLIENTS[name]
    password = administrator(values, service)
    present = client(service, password, realm, client_id)
    if not present:
        raise Failed("a client of an identity provider is missing")
    if present.get("secret") != values[name]:
        keycloak(service, password, UPDATE_CLIENT, json.dumps({"secret": values[name]}), [realm, present["id"]])
        if client(service, password, realm, client_id).get("secret") != values[name]:
            raise Failed("an identity provider did not take a client secret")


def clients():
    values = effective()
    for name, service in KEYCLOAKS.items():
        wait_for("an identity provider did not start with its administrator", lambda: keycloak_accepts(service, values[name]))
    client_follows(values, "KEYCLOAK_IDENTITY_CLIENT_SECRET")
    # Tokens that another key sealed cannot be opened any more: their owners sign in again.
    # The service stops first, or it would seal another one with the old key; the release starts it next.
    if exists("identity-service") and settings_of("identity-service")[0].get("AUTH_TOKEN_ENCRYPTION_KEY", "") != values["AUTH_TOKEN_ENCRYPTION_KEY"]:
        run([*COMPOSE, "stop", "identity-service"])
        sql("postgres", "hamsu", "identity", "UPDATE auth_session SET revoked_at = now(), revoke_reason = 'key_replaced' WHERE revoked_at IS NULL;\n")
    # Nothing uses this client: recovery signs in as the administrator (D-131).
    password = administrator(values, "keycloak-admin")
    unused = client("keycloak-admin", password, "hamsu-admin", "admin-bootstrap")
    if unused and (unused.get("enabled") or unused.get("secret") in refused_values()):
        keycloak("keycloak-admin", password, UPDATE_CLIENT, json.dumps({"enabled": False, "secret": secrets.token_hex(24)}),
                 ["hamsu-admin", unused["id"]])


def finish():
    """The panel is away for the seconds in which its secrets change. What this step finds changed is
    judged by the running panel, so a repeated run does the whole of it again."""
    values = effective()
    names = [n for n in unfit(values) if n in PANEL]
    there = exists("admin-panel")
    present = settings_of("admin-panel")[0] if there else {}
    started = True
    try:
        if names or any(present.get(n) != values[n] for n in PANEL):
            if names:
                keep_present_settings()
            if there:
                run([*COMPOSE, "stop", "admin-panel"])
            # Before the new secrets are written: a run that is cut here does it again.
            sql("postgres-admin", "hamsu_admin", "admin", "DO $$ BEGIN IF to_regclass('admin_auth_session') IS NOT NULL THEN "
                "UPDATE admin_auth_session SET revoked_at = now() WHERE revoked_at IS NULL; "
                "UPDATE admin_login_challenge SET consumed_at = now() WHERE consumed_at IS NULL; END IF; END $$;\n")
            if names:
                new = {n: secrets.token_hex(24) for n in names}
                store(new)
                values.update(new)
            report(values, names)
        for name in CLIENTS:
            client_follows(values, name)
    finally:
        # Also when a step failed: the panel must not stay closed.
        stop_signals(signal.SIG_IGN)
        if there:
            started = run([*COMPOSE, "up", "-d", "--no-deps", "admin-panel"], ok=False, limit=180)[0] == 0
    stop_signals(stop)
    if not started:
        raise Failed("the Admin Panel did not start")
    # Every service has the new password now, so the container that knows the old one can go.
    run([*COMPOSE, "up", "-d", "--no-deps", "--wait", "--wait-timeout", "120", "redis"], limit=180)
    if redis_passwords(values["REDIS_PASSWORD"]) != 1:  # Somebody added one by hand.
        run([*COMPOSE, "up", "-d", "--no-deps", "--force-recreate", "--wait", "--wait-timeout", "120", "redis"], limit=180)


def broker_accepts(password):
    # Without -q: with any further argument rabbitmqctl would not read its input.
    return container("rabbitmq", 'rabbitmqctl authenticate_user "$1"', password + "\n", ok=False, args=[BROKER_USER])[0] == 0


def first_password_of_super_admin(values):
    """Whether the first password of D-130 opens the account: "refused", "accepted" or "unknown"."""
    service, realm, client_id = CLIENTS["ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET"]
    first = re.search(r"ADMIN_BOOTSTRAP_PASSWORD:-([^}]+)\}", read(f"{ROOT}/infra/scripts/admin-idp-bootstrap.sh"))
    ask = lambda script, *args: json.loads(keycloak(service, administrator(values, service), script, args=[realm, *args]) or "[]")
    holders = ask('k get roles/super_admin/users -r "$1" --fields id,username')
    if not first or len(holders) != 1:
        return "unknown"
    account = holders[0]["id"]
    # Every question is a failed sign-in at the account of a person: it is asked once for each password.
    since = [c.get("createdDate") for c in ask('k get "users/$2/credentials" -r "$1"', account) if c.get("type") == "password"]
    answer = f"refused, password of {since[0] if since else 'nobody'}"
    if os.path.exists(REPORT) and f"{FIRST_PASSWORD}={answer}\n" in read(REPORT):
        return answer
    # Keycloak refuses a locked account with the same words, and this question must not lock it.
    locked = ask('k get "attack-detection/brute-force/users/$2" -r "$1"', account)
    if locked["disabled"] or locked["numFailures"] > 2:
        return "unknown, too many failed sign-ins"
    # Asked as the panel asks it: kcadm takes no client secret together with a user, except as an argument.
    # Body and answer stay in the pipes.
    form = urllib.parse.urlencode({"grant_type": "password", "client_id": client_id, "username": holders[0]["username"], "password": first[1],
                                   "client_secret": values["ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET"]})
    out = run([*COMPOSE, "--profile", "admin-bootstrap", "run", "--rm", "--no-deps", "-T", "--entrypoint", "curl", "admin-idp-bootstrap",
               "-sS", "--max-time", "30", "--data-binary", "@-", f"http://{service}:8080/realms/{realm}/protocol/openid-connect/token"],
              form, ok=False)[1]
    if '"access_token"' in out:
        try:  # The session that this opened.
            ask('k delete "sessions/$2" -r "$1" >/dev/null 2>&1', json.loads(out)["session_state"])
        except (Failed, KeyError):
            return "accepted, and its session is still open"
        return "accepted"
    if "not fully set up" in out:
        return "accepted"
    return answer if "Invalid user credentials" in out else "unknown"


def strangers(values, service, realm):
    """How many accounts and clients with a say over an identity provider come from nowhere in the repository.
    A client counts as known if its name stands in the repository. Managers are those who hold a role
    themselves: rights through a group or another role are not seen."""
    password, text = administrator(values, service), published()
    known = lambda name: re.search(rf"(?<![\w-]){re.escape(name)}(?![\w-])", text)
    ask = lambda script, *args: json.loads(keycloak(service, password, script, args=args) or "[]")
    accounts = [u["username"] for u in ask('k get users -r master -q max=1000 --fields username')]
    counts = {f"{service} other administrators": len(accounts) - 1}
    clients = {}
    realms = {f"{r['realm']}-realm" for r in ask('k get realms --fields realm')}
    for name in ("master", realm):
        clients[name] = ask('k get clients -r "$1" -q max=1000 --fields id,clientId', name)
        counts[f"{service} {name} other clients"] = sum(
            not re.fullmatch(BUILT_IN_CLIENTS, c["clientId"]) and not (name == "master" and c["clientId"] in realms)
            and not known(c["clientId"]) for c in clients[name])
    manager = next(c["id"] for c in clients[realm] if c["clientId"] == "realm-management")
    holders = set()
    for role in ("realm-admin", "manage-realm", "manage-users", "manage-clients", "impersonation"):
        holders |= {u["username"] for u in ask('k get "clients/$2/roles/$3/users" -r "$1" --fields username', realm, manager, role)}
    own = {"service-account-" + c["clientId"].lower() for c in clients[realm] if known(c["clientId"])}
    counts[f"{service} {realm} other direct managers"] = len(holders - own)
    return counts


def verify():
    """Everything is asked, and the whole result goes to the report. The log gets one word."""
    resolved = json.loads(run([*COMPOSE, "config", "--format", "json"])[1])["services"]
    values = effective()
    bad, public, results = unfit(values), refused_values(), {}

    def check(name, test):
        try:
            results[name] = bool(test())
        except Failed:
            results[name] = False

    def login(name, accepts, others):
        check(f"{name} works", lambda: accepts(values[name]))
        # The good one once more: a server that is away refuses everything.
        check(f"{name} published values refused", lambda: not any(accepts(v) for v in others) and accepts(values[name]))

    def settings(service, wanted):
        def same():
            present = settings_of(service)[0]
            return all(present.get(k) == v for k, v in wanted.items())
        try:
            if running(service):
                check(f"{service} runs with these settings", same)
        except Failed:
            results[f"{service} runs with these settings"] = False

    def database(name, service, role, _):
        login(name, lambda v: database_accepts(service, role, v), public)

    def provider(name, service):
        login(name, lambda v: keycloak_accepts(service, v), [v for v in public if "keycloak" in v])

    def client_secret(name, service, realm, client_id):
        check(f"{name} works", lambda: (client(service, administrator(values, service), realm, client_id) or {}).get("secret") == values[name])

    def redis():
        login("REDIS_PASSWORD", redis_accepts, public)
        # The password of this container is an argument, not a setting, and a second one could have been added.
        check("redis has this password and no other", lambda: redis_started_with() == values["REDIS_PASSWORD"]
              and redis_passwords(values["REDIS_PASSWORD"]) == 1)

    # For the owner to judge: nothing here is changed or refused by a program.
    def told(what, ask):
        try:
            return ask()
        except (Failed, KeyError, ValueError, StopIteration):
            return [f"{what}=unknown"]

    for name in values:
        results[f"{name} meets the rule"] = name not in bad
    results["no replacement is unfinished"] = not any(stored(n + NEXT) for n in KEYCLOAKS)
    check("the edge sends the value", lambda: not os.path.exists(EDGE_HEADER)
          or (edge_header(values["EDGE_CHANNEL_SECRET"]) or read(EDGE_HEADER)) == read(EDGE_HEADER))
    held = [v for v in values.values() if v]
    # Side by side, because every question starts a program in a container. One server at a time is asked
    # for one login only, so that a refused value cannot disturb the good one.
    with ThreadPoolExecutor(max_workers=4) as pool:
        # What runs was started with these settings: the environment of each container, compared here.
        jobs = []
        for service, definition in resolved.items():
            wanted = {k: (v or "").replace("$$", "$") for k, v in (definition.get("environment") or {}).items()}
            wanted = {k: v for k, v in wanted.items() if any(h in v for h in held)}
            if wanted:
                jobs.append(pool.submit(settings, service, wanted))
        jobs += [pool.submit(provider, name, service) for name, service in KEYCLOAKS.items()]
        jobs += [pool.submit(database, name, *where) for name, where in DATABASES.items()]
        jobs += [pool.submit(client_secret, name, *where) for name, where in CLIENTS.items()]
        jobs.append(pool.submit(redis))
        jobs.append(pool.submit(login, "RABBITMQ_PASSWORD", broker_accepts, [v for v in public if "rabbit" in v]))
        jobs.append(pool.submit(check, "the unused client is off", lambda: not (client(
            "keycloak-admin", administrator(values, "keycloak-admin"), "hamsu-admin", "admin-bootstrap") or {}).get("enabled")))
        open_points = [pool.submit(told, FIRST_PASSWORD, lambda: [f"{FIRST_PASSWORD}={first_password_of_super_admin(values)}"])]
        open_points += [pool.submit(told, f"{service} others", lambda service=service, realm=realm: [
            f"{n}={c}" for n, c in strangers(values, service, realm).items()]) for service, realm in PROVIDER_REALMS]
        for job in jobs:
            job.result()
    lines = [f"{n}={'yes' if r else 'NO'}" for n, r in sorted(results.items())]
    lines += [line for told_lines in open_points for line in told_lines.result()]
    note("verify", lines)
    if not all(results.values()):
        raise Failed("not every result of the last list is yes")


def note(title, lines):
    earlier = read(REPORT) if os.path.exists(REPORT) else ""
    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    replace_file(REPORT, earlier + "\n".join([f"{stamp} {title}", *(f"  {l}" for l in lines)]) + "\n")
    os.chmod(REPORT, 0o600)


def report(values, replaced):
    note("settings", [f"{n}={'replaced' if n in replaced else 'kept' if v else 'empty'}" for n, v in sorted(values.items())])


def failed(step, reason):
    """The log is public, so it learns only that the step failed. The reason stands in the report."""
    try:
        note(f"{step} FAIL", [reason])
    except OSError:
        pass
    sys.exit("runtime_secrets: FAIL - see the report on the server")


def main():
    os.umask(0o077)
    stop_signals(stop)
    step = {"--new-host": new_host, "--repair": repair, "--prepare": prepare, "--clients": clients, "--finish": finish, "--verify": verify}.get(sys.argv[1] if len(sys.argv) == 2 else "")
    if not step:
        sys.exit("usage: runtime-secrets.py --new-host|--repair|--prepare|--clients|--finish|--verify")
    try:
        step()
    except Failed as problem:
        failed(sys.argv[1], str(problem))
    except Exception as problem:  # Its text could hold a value.
        failed(sys.argv[1], type(problem).__name__)
    print(f"runtime_secrets: {sys.argv[1][2:]}=PASS")


if __name__ == "__main__":
    main()
