#!/usr/bin/env python3
"""CI guard: Main and Admin PostgreSQL target one hardened GHCR digest and never change implicitly.

stdin: `docker compose ... config --format json` rendered with both server variables set to the
target. argv[1]: docker-compose.dev.yml. argv[2]: deploy-vps.yml.
"""
import json
import re
import sys

REPO = "ghcr.io/robin-process-co/hamsu-postgres@sha256:"
SERVERS = {"postgres": "HAMSU_POSTGRES_MAIN_IMAGE", "postgres-admin": "HAMSU_POSTGRES_ADMIN_IMAGE"}


def fail(message):
    print(f"postgres_pins: FAIL - {message}")
    sys.exit(1)


config = json.load(sys.stdin)
target = config.get("x-hamsu-postgres-image", "")
if not re.fullmatch(re.escape(REPO) + r"[0-9a-f]{64}", target):
    fail(f"x-hamsu-postgres-image must be {REPO}<digest>")
raw = open(sys.argv[1], encoding="utf-8").read()
for service, var in SERVERS.items():
    svc = config["services"].get(service) or fail(f"{service} missing")
    if svc.get("image") != target:
        fail(f"{service} does not render to the target digest")
    if svc.get("pull_policy") != "never" or "build" in svc:
        fail(f"{service} must set pull_policy: never and no build")
    if f"image: ${{{var}:?" not in raw:
        fail(f"{service} must take its image only from ${{{var}:?}} (no default)")

deploy = open(sys.argv[2], encoding="utf-8").read()
gate = deploy.find("postgres-upgrade-gate.py")
checks = {
    "upgrade input defaults to false": re.search(
        r"postgres_upgrade_authorized:\s*\n(?:\s+\w+:.*\n)*?\s+default: false", deploy),
    "gate runs before any up": gate != -1 and gate < deploy.find("$COMPOSE up"),
    "no host build of postgres": not re.search(r"up -d --build[^\n]*\bpostgres", deploy),
}
for label, ok in checks.items():
    if not ok:
        fail(f"deploy-vps: {label}")
print(f"postgres_pins: PASS ({target})")
