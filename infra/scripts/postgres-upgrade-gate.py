#!/usr/bin/env python3
"""Decide which image each shared PostgreSQL server runs, and record it in the Compose .env.

    postgres-upgrade-gate.py --env-file .env --authorized true|false -- docker compose -f ... [-f ...]

Compose takes the Main and Admin server images only from HAMSU_POSTGRES_MAIN_IMAGE and
HAMSU_POSTGRES_ADMIN_IMAGE (`${VAR:?}`: no default), so ordinary Compose execution cannot pick
a new image by itself; it fails while the variables are unset. The configured target is the
top-level `x-hamsu-postgres-image` digest. This gate is the only writer of the two variables.

Per server it inspects the Compose container (running or stopped), the named data volume and
the volume's PG_VERSION, then:
  - existing container: keep its image, unless the upgrade is authorized
  - no container, no volume, or an empty volume: genuine fresh install, use the target
  - no container, volume with PostgreSQL 16 data: keep the image recorded earlier in .env; with
    nothing recorded the state is uncertain, so fail unless the upgrade is authorized
  - any other data (another major version, unreadable or non-PostgreSQL content): fail
An authorized upgrade moves both servers to the target only when their data is PostgreSQL 16 or
absent. All decisions are made before anything is written; on failure .env is left unchanged.
Prints image references and states only, never other configuration values.
"""
import json
import os
import subprocess
import sys
import tempfile

SERVERS = (("postgres", "HAMSU_POSTGRES_MAIN_IMAGE"), ("postgres-admin", "HAMSU_POSTGRES_ADMIN_IMAGE"))
DATA_DIR = "/var/lib/postgresql/data"
MAJOR = "16"
PLACEHOLDER = "postgres-upgrade-gate-placeholder"


def fail(message):
    print(f"postgres_gate: FAIL - {message}")
    sys.exit(1)


def run(cmd, env=None):
    return subprocess.run(cmd, capture_output=True, text=True, env=env)


def read_env(path):
    values, lines = {}, []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as handle:
            lines = handle.read().split("\n")
        for line in lines:
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip()
    return values, lines


def write_env(path, lines, updates):
    seen = set()
    out = []
    for line in lines:
        key = line.split("=", 1)[0].strip() if "=" in line else ""
        if key in updates:
            out.append(f"{key}={updates[key]}")
            seen.add(key)
        else:
            out.append(line)
    while out and out[-1] == "":
        out.pop()
    out += [f"{key}={value}" for key, value in updates.items() if key not in seen]
    mode = os.stat(path).st_mode & 0o777 if os.path.exists(path) else 0o600
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), prefix=".env.gate.")
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write("\n".join(out) + "\n")
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def volume_state(volume):
    """absent | empty | pg<major> | unknown (unreadable or not a PostgreSQL data directory)."""
    inspect = run(["docker", "volume", "inspect", "-f", "{{.Mountpoint}}", volume])
    if inspect.returncode != 0:
        return "absent"
    mount = inspect.stdout.strip()
    try:
        entries = os.listdir(mount)
        version = open(os.path.join(mount, "PG_VERSION"), encoding="utf-8").read().strip() if "PG_VERSION" in entries else None
    except PermissionError:
        listing = run(["sudo", "-n", "ls", "-A", mount])
        if listing.returncode != 0:
            return "unknown"
        entries = listing.stdout.split()
        version = None
        if "PG_VERSION" in entries:
            cat = run(["sudo", "-n", "cat", os.path.join(mount, "PG_VERSION")])
            version = cat.stdout.strip() if cat.returncode == 0 else None
    except OSError:
        return "unknown"
    if not entries:
        return "empty"
    if version and version.isdigit():
        return f"pg{version}"
    return "unknown"


def main():
    args = sys.argv[1:]
    if "--" not in args:
        fail(__doc__)
    split = args.index("--")
    opts, compose = args[:split], args[split + 1:]
    env_file = opts[opts.index("--env-file") + 1]
    authorized = opts[opts.index("--authorized") + 1] == "true"

    cfg_env = dict(os.environ, **{var: PLACEHOLDER for _, var in SERVERS})
    cfg = run(compose + ["config", "--format", "json"], env=cfg_env)
    if cfg.returncode != 0:
        fail("compose config failed")
    config = json.loads(cfg.stdout)
    target = config.get("x-hamsu-postgres-image", "")
    if "@sha256:" not in target:
        fail("x-hamsu-postgres-image must be a digest reference")
    project = config["name"]
    recorded, lines = read_env(env_file)

    decisions = {}
    for service, var in SERVERS:
        svc = config["services"][service]
        sources = [v["source"] for v in svc.get("volumes", []) if v.get("target") == DATA_DIR and v.get("type") == "volume"]
        if len(sources) != 1:
            fail(f"{service}: expected one named data volume at {DATA_DIR}")
        volume = config.get("volumes", {}).get(sources[0], {}).get("name") or f"{project}_{sources[0]}"
        ids = run(["docker", "ps", "-a", "-q", "--filter", f"label=com.docker.compose.project={project}",
                   "--filter", f"label=com.docker.compose.service={service}"]).stdout.split()
        images = {run(["docker", "inspect", "-f", "{{.Config.Image}}", cid]).stdout.strip() for cid in ids}
        if len(images) > 1:
            fail(f"{service}: containers run different images")
        current = images.pop() if images else None
        data = volume_state(volume)
        previous = recorded.get(var)
        previous = previous if previous and previous != PLACEHOLDER else None
        state = f"container={'yes' if current else 'none'} volume={data}"

        if authorized:
            if data not in ("absent", "empty", f"pg{MAJOR}"):
                fail(f"{service}: {state}; an upgrade needs PostgreSQL {MAJOR} data or none")
            if current == target:
                action = "unchanged"
            elif current or data == f"pg{MAJOR}":
                action = "upgrade_authorized"
            else:
                action = "create"
            chosen = target
        elif current:
            chosen, action = current, ("unchanged" if current == target else "held")
        elif data in ("absent", "empty"):
            chosen, action = target, "create"
        elif data == f"pg{MAJOR}" and previous:
            chosen, action = previous, ("unchanged" if previous == target else "held_recorded")
        else:
            fail(f"{service}: {state}; existing data without a running or recorded image. "
                 "Recreate the server on its previous image, or dispatch with postgres_upgrade_authorized")
        if previous and current and previous != current:
            print(f"postgres_gate service={service} note=recorded_image_differed_from_container")
        decisions[var] = chosen
        print(f"postgres_gate service={service} {state} action={action} image={chosen}")

    main_image, admin_image = (decisions[var] for _, var in SERVERS)
    if main_image != admin_image:
        print("postgres_gate mixed=yes (Main and Admin run different images; both stay as they are)")
    write_env(env_file, lines, decisions)
    print(f"postgres_gate recorded={env_file} target={target} authorized={'yes' if authorized else 'no'}")


if __name__ == "__main__":
    main()
