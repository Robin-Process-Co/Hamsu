#!/usr/bin/env python3
"""Fail if either Keycloak service could run with OpenTelemetry tracing enabled.

Compensating control for D-132 exception SE-132-KEYCLOAK-26.8.4-OTEL-118259
(CVE-2026-118259 is reachable only with tracing on). Reads the effective
`docker compose config --format json` on stdin.
"""
import json
import sys

SERVICES = ("keycloak", "keycloak-admin")


def fail(message):
    print(f"keycloak_tracing_guard: FAIL - {message}")
    sys.exit(1)


config = json.load(sys.stdin)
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
    print(f"keycloak_tracing_guard: {name} tracing=false")
print("keycloak_tracing_guard: PASS")
