#!/usr/bin/env python3
"""CI guard: Main and Admin PostgreSQL use one hardened GHCR digest and never change implicitly.

stdin: `docker compose ... config --format json`. argv[1]: path to deploy-vps.yml.
Fails when either server is not the same private GHCR digest with `pull_policy: never` and no
build, or when deploy-vps can recreate a running server without the owner's upgrade input.
"""
import json
import re
import sys

REPO = "ghcr.io/robin-process-co/hamsu-postgres@sha256:"


def fail(message):
    print(f"postgres_pins: FAIL - {message}")
    sys.exit(1)


services = json.load(sys.stdin)["services"]
images = set()
for name in ("postgres", "postgres-admin"):
    svc = services.get(name) or fail(f"{name} missing")
    image = svc.get("image", "")
    if not image.startswith(REPO) or not re.fullmatch(r".*@sha256:[0-9a-f]{64}", image):
        fail(f"{name} must use {REPO}<digest>")
    if svc.get("pull_policy") != "never" or "build" in svc:
        fail(f"{name} must set pull_policy: never and no build")
    images.add(image)
if len(images) != 1:
    fail("Main and Admin PostgreSQL must use the same digest")

deploy = open(sys.argv[1], encoding="utf-8").read()
checks = {
    "upgrade input defaults to false": re.search(
        r"postgres_upgrade_authorized:\s*\n(?:\s+\w+:.*\n)*?\s+default: false", deploy),
    "gate runs before any up": deploy.find("postgres-upgrade-gate.sh") != -1
    and deploy.find("postgres-upgrade-gate.sh") < deploy.find("$COMPOSE up"),
    "hold file joins COMPOSE": 'COMPOSE="$COMPOSE -f $PG_HOLD"' in deploy,
    "no host build of postgres": not re.search(r"up -d --build[^\n]*\bpostgres", deploy),
}
for label, ok in checks.items():
    if not ok:
        fail(f"deploy-vps: {label}")
print(f"postgres_pins: PASS ({images.pop()})")
