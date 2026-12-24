#!/usr/bin/env python3
"""Fail if a Compose config publishes a port outside the accepted set."""
import json
import sys

profile = sys.argv[1] if len(sys.argv) > 1 else "dev"
data = json.load(sys.stdin)

if profile == "dev":
    allowed = {
        ("edge-proxy", "80"),
        ("edge-proxy", "443"),
        ("edge-proxy", "3100"),
        ("vault", "8200"),
    }
    localhost_only = {("edge-proxy", "3100"), ("vault", "8200")}
    required = {("edge-proxy", "80"), ("edge-proxy", "443")}
    internal = (
        "postgres",
        "postgres-admin",
        "redis",
        "rabbitmq",
        "minio",
        "keycloak",
        "keycloak-admin",
        "kong",
        "identity-service",
        "opportunity-service",
        "competition-service",
        "contract-service",
        "notification-service",
        "vault-agent-notification",
        "audit-service",
        "config-service",
        "vault-agent-identity",
    )
elif profile == "lab":
    allowed = {("vault", "18200"), ("mailpit", "11025"), ("mailpit", "18025")}
    localhost_only = set(allowed)
    required = set(allowed)
    internal = ()
else:
    print(f"unknown profile {profile}", file=sys.stderr)
    raise SystemExit(2)

services = data.get("services") or {}
rows = []
for name, service in sorted(services.items()):
    if service.get("network_mode") == "host":
        print(f"{name} uses host networking", file=sys.stderr)
        raise SystemExit(1)
    for port in service.get("ports") or []:
        published = str(port.get("published") or "")
        host_ip = port.get("host_ip") or ""
        target = str(port.get("target") or "")
        rows.append((name, host_ip or "all-interfaces", published, target))
        if (name, published) not in allowed:
            print(f"unexpected published port {name} {host_ip or 'all-interfaces'}:{published}", file=sys.stderr)
            raise SystemExit(1)
        if (name, published) in localhost_only and host_ip != "127.0.0.1":
            print(f"restricted port is not bound to localhost: {name} {published}", file=sys.stderr)
            raise SystemExit(1)

seen = {(item[0], item[2]) for item in rows}
for item in sorted(required):
    if item not in seen:
        print(f"required port missing: {item[0]} {item[1]}", file=sys.stderr)
        raise SystemExit(1)

for name in internal:
    service = services.get(name)
    if service is None:
        print(f"internal service missing: {name}", file=sys.stderr)
        raise SystemExit(1)
    if service.get("ports"):
        print(f"internal service publishes a port: {name}", file=sys.stderr)
        raise SystemExit(1)
    networks = service.get("networks") or []
    if isinstance(networks, dict):
        networks = list(networks)
    if "backend-net" not in networks:
        print(f"internal service is not on backend-net: {name}", file=sys.stderr)
        raise SystemExit(1)
    print(f"internal service={name} network=backend-net published=none")

if profile == "dev":
    frontend = services.get("frontend") or {}
    frontend_nets = frontend.get("networks") or []
    if isinstance(frontend_nets, dict):
        frontend_nets = list(frontend_nets)
    if frontend.get("ports") or "frontend-net" not in frontend_nets:
        print("frontend is not limited to frontend-net without a published port", file=sys.stderr)
        raise SystemExit(1)
    print("internal service=frontend network=frontend-net published=none")
    admin = services.get("admin-panel") or {}
    admin_nets = admin.get("networks") or []
    if isinstance(admin_nets, dict):
        admin_nets = list(admin_nets)
    if admin.get("ports") or "backend-net" not in admin_nets or "frontend-net" not in admin_nets:
        print("admin-panel lost its dual-network path or gained a published port", file=sys.stderr)
        raise SystemExit(1)
    print("internal service=admin-panel network=backend-net,frontend-net published=none")

for name, host_ip, published, target in rows:
    print(f"port service={name} host={host_ip} published={published} target={target}")
