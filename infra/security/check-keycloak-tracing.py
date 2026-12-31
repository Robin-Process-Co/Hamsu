#!/usr/bin/env python3
"""Fail if either Keycloak service could run with tracing on, or run another image.

Compensating control for D-132 exception SE-132-KEYCLOAK-26.8.4-2-OTEL-118259
(CVE-2026-118259 is reachable only with tracing on). Reads the effective
`docker compose config --format json` on stdin. With the exception register as
the first argument, both services must also use exactly its digest-pinned
image, with no build section and `pull_policy: never` (build once, scan once).
"""
import json
import sys

SERVICES = ("keycloak", "keycloak-admin")


def fail(message):
    print(f"keycloak_tracing_guard: FAIL - {message}")
    sys.exit(1)


config = json.load(sys.stdin)
pinned = None
if len(sys.argv) > 1:
    with open(sys.argv[1], encoding="utf-8") as handle:
        pinned = json.load(handle).get("image_ref") or ""
    if "@sha256:" not in pinned:
        fail("exception image_ref is not digest-pinned")
services = config.get("services") or {}
for name in SERVICES:
    service = services.get(name)
    if service is None:
        fail(f"service {name} is missing from the compose config")
    env = service.get("environment") or {}
    if isinstance(env, list):
        env = dict(item.split("=", 1) if "=" in item else (item, "") for item in env)
    if str(env.get("KC_TRACING_ENABLED", "")).strip().lower() != "false":
        fail(f"{name}: KC_TRACING_ENABLED must be exactly false")
    for key, value in env.items():
        upper = key.upper()
        if upper.startswith(("KC_TRACING", "QUARKUS_OTEL", "OTEL_")) and upper != "KC_TRACING_ENABLED":
            fail(f"{name}: tracing-related variable {key} is not allowed while the exception is active")
    command = service.get("command") or []
    if isinstance(command, str):
        command = command.split()
    for arg in command:
        lowered = str(arg).lower()
        if "tracing" in lowered or "otel" in lowered:
            fail(f"{name}: command argument {arg!r} touches tracing")
    if pinned is not None:
        if service.get("image") != pinned:
            fail(f"{name}: image {service.get('image')!r} is not the scanned digest {pinned}")
        if "build" in service:
            fail(f"{name}: must not build; deploy the published digest")
        if service.get("pull_policy") != "never":
            fail(f"{name}: pull_policy must be never (the deploy pulls the digest explicitly)")
    print(f"keycloak_tracing_guard: {name} tracing=false image={'pinned' if pinned else 'unchecked'}")
print("keycloak_tracing_guard: PASS")
