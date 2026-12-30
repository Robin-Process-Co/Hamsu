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
        "files",
        "keycloak",
        "kong",
        "identity-service",
        "opportunity-service",
        "competition-service",
        "contract-service",
        "notification-service",
        "vault-agent-notification",
        "vault-agent-files",
        "audit-service",
        "vault-agent-audit",
        "config-service",
        "vault-agent-identity",
        "vault-agent-signing-keys",
        "admin-signing-keys-publisher",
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

def networks_of(name):
    networks = (services.get(name) or {}).get("networks") or []
    return set(networks)


if profile == "dev":
    # D-086: the internal ports of the file store know no identity, so only its door shares its network.
    files_net = (data.get("networks") or {}).get("files-net") or {}
    files_members = {name for name in services if "files-net" in networks_of(name)}
    if (
        files_members != {"minio", "files"}
        or networks_of("minio") != {"files-net"}
        or files_net.get("internal") is not True
        or services["minio"].get("ports")
    ):
        print("the file store must share files-net, an internal network, with its door only", file=sys.stderr)
        raise SystemExit(1)
    print("internal service=minio network=files-net published=none")
    # D-055 / D-163: no main-plane service shares a network with the Admin identity provider.
    if networks_of("keycloak-admin") != {"admin-idp-net"} or (services.get("keycloak-admin") or {}).get("ports"):
        print("keycloak-admin must be on admin-idp-net only, without a published port", file=sys.stderr)
        raise SystemExit(1)
    # D-164: the web application must not hold the administrator of its identity provider.
    panel_env = (services.get("admin-panel") or {}).get("environment") or {}
    panel_names = panel_env if isinstance(panel_env, dict) else [str(item).split("=", 1)[0] for item in panel_env]
    if any(name.startswith(("KEYCLOAK_ADMIN", "KC_BOOTSTRAP_ADMIN", "ADMIN_BOOTSTRAP_CLIENT")) for name in panel_names):
        print("admin-panel must not receive identity provider administrator credentials", file=sys.stderr)
        raise SystemExit(1)
    admin_plane = {"keycloak-admin", "postgres-admin", "admin-panel", "admin-idp-bootstrap", "admin-signing-keys-publisher"}
    members = {name for name in services if "admin-idp-net" in networks_of(name)}
    if not members <= admin_plane:
        print(f"main-plane service on admin-idp-net: {sorted(members - admin_plane)}", file=sys.stderr)
        raise SystemExit(1)
    for name in ("identity-service", "opportunity-service", "competition-service"):
        if "ADMIN_OIDC_JWKS_URL" in ((services.get(name) or {}).get("environment") or {}):
            print(f"{name} still fetches keys from the Admin identity provider", file=sys.stderr)
            raise SystemExit(1)
    print(f"internal service=keycloak-admin network=admin-idp-net members={','.join(sorted(members))}")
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
