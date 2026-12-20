# Container image pins (verification log)

**Policy:** `agent.md` §9 / Decision **D-132**.  
**Verification date:** 2026-12-19 (UTC) for the Node.js pin; other rows retain their last recorded verification unless noted.  
**Method:** Official upstream release pages + `docker pull` on the authorized Linux VPS; digests from pull output.

Floating `latest` / unpinned minor tags must not be the sole version reference. Prefer `name:tag@sha256:…`.

| Component | Previous (configured) | Selected pin | Upstream / notes |
|---|---|---|---|
| nginx (edge-proxy) | `nginx:1.27-alpine` → **deployed nginx/1.27.5** | Upstream `nginx:1.30.9-alpine@sha256:f4d899…` + **hardened** `infra/docker/nginx-edge` (`apk upgrade`) → compose image `hamsu/nginx-edge:1.30.9` | [nginx.org](https://nginx.org/en/CHANGES-1.30) **1.30.9** stable (2026-12-09). Official image lagged Alpine busybox/zlib fixes; hardened build clears fixable OS findings (Trivy 2026-12-12). |
| Node.js base (app Dockerfiles) | `node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e` (**v26.15.0**) | Upstream `node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33` + runtime harden (`apk upgrade`, remove bundled npm) via Dockerfiles / `infra/docker/node26-runtime` | Official Node.js **v26.15.1** LTS (2026-12-17) fixes **CVE-2026-143945** (`JSON.parse`). Index digest from `docker pull` on the VPS 2026-12-19; linux/amd64 manifest `sha256:01355dab29982267565decbea1a3aa4a033dc5ab3452ad4df1fe412562b4bbbf`. Latest officially released **stable/LTS** Node.js is **v26.15.1**. **v27.0.0-alpha.0.4.0** is an alpha prerelease, not a stable release, and was not selected. Approved major remains 26. |
| Keycloak (main + admin) | `26.4.7@sha256:9409…` | `quay.io/keycloak/keycloak:26.8.2@sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51` (linux/amd64) | Quay **26.8.2** line. Pin retained under active temporary exception `SE-132-KEYCLOAK-26.8.2-410dba71` (`Docs/security-exceptions.md`; activated `2026-12-14T12:59:46Z`; expires `2027-01-13T12:59:46Z`; remediation [Hamsu#4](https://github.com/Robin-Process-Co/Hamsu/issues/4)). Guava CVE-2026-102554 tracked upstream as not-vulnerable for core Keycloak ([#54855](https://github.com/keycloak/keycloak/issues/54855)). |
| HashiCorp Vault (SMTP overlay) | _(none)_ | `hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4` (linux/amd64); manifest list `sha256:dfa48c2fa2b0099ccb47681ec5c4804bf5aec9d6879ecfee07ad4b92a5427ad6` | Official Hub **2.2.2** (2026-11-12; still latest stable as of 2026-12-14 per [releases.hashicorp.com/vault](https://releases.hashicorp.com/vault/) and [GitHub releases](https://github.com/hashicorp/vault/releases)). Used via `docker-compose.vault.yml`. Temporary exception `SE-132-VAULT-2.2.2-18c03dcc` — separate from Keycloak; see `Docs/security-exceptions.md`. |
| SeaweedFS (S3 stand-in) | `chrislusf/seaweedfs:latest` | `chrislusf/seaweedfs:4.57@sha256:ac75168c58bd25cb9a01ae7e41647373c53a20894ed5696f3aa2d17f12a29e6f` | GitHub release **4.57** (2026-12-07). Digest matched previous `latest` at pull time. |
| PostgreSQL | `postgres:16-alpine` | `postgres:16.11-alpine@sha256:4327b9fd295502f326f44153a1045a7170ddbfffed1c3829798328556cfd09e2` | Latest patch on project Postgres 16 line. |
| Redis | `redis:7-alpine` | `redis:7.4.5-alpine@sha256:bb186d083732f669da90be8b0f975a37812b15e913465bb14d845db72a4e3e08` | Latest 7.4.x alpine patch pulled. |
| RabbitMQ | `rabbitmq:3.13-management-alpine` | `rabbitmq:3.13.7-management-alpine@sha256:606d8c0d6b3c18d1da9afc53bc7cdb2a8d5486df91b5a9830e9e07626c9ae281` | Patch pin on 3.13 management alpine. |
| Kong | `kong:3.8` | `kong:3.9.1@sha256:76c14b93e989f7f4418039f7f9789ca32564016211c86ac1a18022f4788e7b9c` | Docker Hub **3.9.1** at verification. |
| curl (bootstrap helper) | `curlimages/curl:8.11.1` | `curlimages/curl:8.12.1@sha256:94e9e444bcba979c2ea12e27ae39bee4cd10bc7041a472c4727a558e213744e6` | Patch bump. |
| Certbot (Admin LE) | `certbot/certbot:v5.11.0@sha256:4f127fb6dd85678252f90895a50ff724508d0623f159c8c846fb4203a012b430` (retired 2026-12-20, D-143) | Same hardened `hamsu/certbot:5.12.1` build as the main row below | Since D-143 `infra/scripts/admin-public-tls-dev.sh` issues `norvex407.site` with the hardened v5.12.1 image, and `infra/scripts/certbot-renewal.sh` renews both certificates with it. The v5.11.0 pin is no longer used; never downgrade to it. |
| Certbot (main app-hamsu.com LE) | _(sslip development certificate used the Admin v5.11.0 pin)_ | Upstream `certbot/certbot:v5.12.1@sha256:413b8d8eecba42541b89c2e0fa9bcc858ac110447371a7f4fd79b789283344dc` + **hardened** `infra/docker/certbot` (`apk upgrade`, remove unused `pip`, `uv`, `uvx`) → local image `hamsu/certbot:5.12.1` | GitHub release **v5.12.1** (latest stable 2026-12-17); Docker Hub index digest verified 2026-12-20. Trivy 0.77.0 on the VPS 2026-12-20: official image 35 fixable findings (busybox/ssl_client, sqlite-libs, zlib, pip-vendored setuptools 70.3.0, rsa in uv/uvx), 0 unfixed; hardened image 0 fixable, 0 unfixed. Used only by `infra/scripts/main-public-tls-dev.sh` and its renewal cron. The Admin row above is unchanged and lags v5.12.1 (follow-up). |
| alpine (minio helper Dockerfile) | `alpine:3.20` | `alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f` | Current alpine stable minor pulled. |

**Limitations:** Digests are architecture-specific (verified on the VPS `linux/amd64` pull). Re-pull and re-record digests when revalidating. Scanner/DB results are recorded separately in CI (`dependency-security` workflow), not in this table alone.

**nginx CVE applicability note (1.27.5 → 1.30.9):** Upstream stable 1.30.9 includes multiple 2026 security fixes. This edge proxy uses HTTP reverse proxy to App/Admin on the development host without TLS termination in `edge.conf` and without `ngx_http_mp4_module` / mail proxy in the mounted config. Treat unfixed applicability for unused modules as **reported**, not as approval to stay on 1.27.x. Upgrade to 1.30.9 addresses the stable branch security releases.

## Application dependency pins (npm) — verification 2026-12-12

| Component | Previous | Selected | Upstream / notes |
|---|---|---|---|
| Next.js (admin + frontend) | 14.2.18 | **16.5.1** | npm `dist-tag latest` = 16.5.1; GHSA advisories on 14.x EOL line require ≥15.5.29 / ≥16.4.5. |
| React / react-dom | 18.x | **19.2.9** | Required peer for Next 16; npm latest patch on React 19 at verification. |
| NestJS (shared + services) | 10.4.x / swagger 7.x | **12.6.3** / swagger **12.1.3** | npm `@nestjs/core` latest = 12.6.3; clean `npm audit` after upgrade. |
| nodemailer (identity + admin test-email) | ^6.9.16 / none | **10.6.7** | npm latest 2026-12-15; Admin Panel controlled SMTP test-email uses the same major. |
| i18next / react-i18next | 23.x / 15.x | **27.2.12** / **18.0.3** | npm latest; GHSA-6jcc-5g8w-32mx fixed ≥26.3.4. Pages Router imports via `next-i18next/pages`. |
| next-i18next | 15.4.2 | **16.5.3** | npm latest; pages-router entrypoints under `./pages`. |
| zod (frontend) | ^3.24.1 | **4.6.7** | npm latest; GHSA-mrhx-c7xc-m3w5 fixed ≥4.6.6. |
| ESLint (frontend) | 8.x | **9.39.5** | npm `latest` = **10.17.0**, but `eslint-config-next@16.5.1` transitive peers (`eslint-plugin-import` / `jsx-a11y` / etc.) require `eslint@^9` only. Selected latest patch on the peer-compatible 9.x line; ESLint 10 blocked until Next eslint config peers expand (not an owner exception — peer incompatibility). |

**Verification method:** `npm view` / `npm audit` on authorized Linux VPS using `node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33` (v26.15.1). Scope: committed lockfiles for root workspaces, `admin/`, `frontend/` — **0** `npm audit` findings at 2026-12-19 revalidation (not a claim of absolute security). Re-run before delivery of further dependency changes.