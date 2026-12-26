# Hamsu Oil Platform

MVP brokerage platform — NestJS microservices, Next.js PWA, separate Admin Panel, Docker Compose on **remote Linux VPS** (Decisions D-092 / D-127).

## Remote-first operations (mandatory)

| Role | Allowed |
|---|---|
| **Local Windows** | IDE / edit only. No Docker installs, no Compose bring-up, no runtime package installs for infra. |
| **Remote Linux VPS** | All infrastructure, Docker Engine/Compose, package installs, and runtime environments — via **SSH only**. |
| **GitHub** | Source of truth. Commit and push all code/config/scripts. **GitHub Actions** builds and deploys from Git to the VPS. |

`scripts/linux-bootstrap.sh` runs **on the VPS** (or via `ssh user@vps 'bash -s' < scripts/linux-bootstrap.sh` after clone), never as a local Windows bring-up.

## Planes (mandatory separation)

| Plane | App | IdP | Database |
|---|---|---|---|
| Main | `frontend/` (PWA) | Keycloak realm `hamsu-main` | `postgres` DBs (`identity`, …) |
| Admin | `admin/` | **Separate** Admin IdP (D-055) | `postgres-admin` only |

Main Keycloak tokens must never be accepted by the Admin Panel.

## VPS bring-up (SSH)

```bash
# On the remote Linux VPS after git clone / deploy checkout:
cp .env.example .env   # fill secrets via approved secret delivery — not committed
bash scripts/linux-bootstrap.sh   # host without data only: random secrets, then the servers the first release needs
```

Compose files: `docker-compose.dev.yml` with `docker-compose.vault.yml`; `docker-compose.stage.yml` and `docker-compose.prod.yml` are overlays on them (`Docs/operations-runbooks.md` §1.1a).

## Services

- `identity-service` `:3001` — registration/auth (main plane)
- `opportunity-service` `:3002`
- `competition-service` `:3003`
- `contract-service` `:3004`
- `notification-service` `:3005`
- `audit-service` `:3006`
- `config-service` `:3007`

Gateway: Kong `:8000` → `/api/v1/...`
