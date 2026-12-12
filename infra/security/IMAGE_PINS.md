# Container image pins (verification log)

**Policy:** `agent.md` §9 / Decision **D-132**.  
**Verification date:** 2026-12-12 (UTC).  
**Method:** Official upstream release pages + `docker pull` on the authorized Linux VPS; digests from pull output.

Floating `latest` / unpinned minor tags must not be the sole version reference. Prefer `name:tag@sha256:…`.

| Component | Previous (configured) | Selected pin | Upstream / notes |
|---|---|---|---|
| nginx (edge-proxy) | `nginx:1.27-alpine` → **deployed nginx/1.27.5** | `nginx:1.30.9-alpine@sha256:f4d899d80aace5e118306956588eb256be0a1bcac97058d98e4788cd1c9082d5` | [nginx.org news](https://nginx.org/news.html) / [CHANGES-1.30](https://nginx.org/en/CHANGES-1.30): **1.30.9** stable (2026-12-09), security fixes including CVE-2026-137663 family. Mainline 1.31.11 exists; project selects **stable**. |
| Node.js base (app Dockerfiles) | `node:20-alpine` (**EOL** per nodejs.org as of 2026-03-24) | `node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e` | [Node.js Releases](https://nodejs.org/en/about/previous-releases): **v26.15.0** (Lithium LTS). Latest upstream LTS line at verification. |
| Keycloak (main + admin) | `quay.io/keycloak/keycloak:26.0` → **26.0.8** | `quay.io/keycloak/keycloak:26.4.7@sha256:9409c59bdfb65dbffa20b11e6f18b8abb9281d480c7ca402f51ed3d5977e6007` | Quay tag **26.4.7** (same major 26). |
| SeaweedFS (S3 stand-in) | `chrislusf/seaweedfs:latest` | `chrislusf/seaweedfs:4.57@sha256:ac75168c58bd25cb9a01ae7e41647373c53a20894ed5696f3aa2d17f12a29e6f` | GitHub release **4.57** (2026-12-07). Digest matched previous `latest` at pull time. |
| PostgreSQL | `postgres:16-alpine` | `postgres:16.11-alpine@sha256:4327b9fd295502f326f44153a1045a7170ddbfffed1c3829798328556cfd09e2` | Latest patch on project Postgres 16 line. |
| Redis | `redis:7-alpine` | `redis:7.4.5-alpine@sha256:bb186d083732f669da90be8b0f975a37812b15e913465bb14d845db72a4e3e08` | Latest 7.4.x alpine patch pulled. |
| RabbitMQ | `rabbitmq:3.13-management-alpine` | `rabbitmq:3.13.7-management-alpine@sha256:606d8c0d6b3c18d1da9afc53bc7cdb2a8d5486df91b5a9830e9e07626c9ae281` | Patch pin on 3.13 management alpine. |
| Kong | `kong:3.8` | `kong:3.9.1@sha256:76c14b93e989f7f4418039f7f9789ca32564016211c86ac1a18022f4788e7b9c` | Docker Hub **3.9.1** at verification. |
| curl (bootstrap helper) | `curlimages/curl:8.11.1` | `curlimages/curl:8.12.1@sha256:94e9e444bcba979c2ea12e27ae39bee4cd10bc7041a472c4727a558e213744e6` | Patch bump. |
| alpine (minio helper Dockerfile) | `alpine:3.20` | `alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f` | Current alpine stable minor pulled. |

**Limitations:** Digests are architecture-specific (verified on the VPS `linux/amd64` pull). Re-pull and re-record digests when revalidating. Scanner/DB results are recorded separately in CI (`dependency-security` workflow), not in this table alone.

**nginx CVE applicability note (1.27.5 → 1.30.9):** Upstream stable 1.30.9 includes multiple 2026 security fixes. This edge proxy uses HTTP reverse proxy to App/Admin on the development host without TLS termination in `edge.conf` and without `ngx_http_mp4_module` / mail proxy in the mounted config. Treat unfixed applicability for unused modules as **reported**, not as approval to stay on 1.27.x. Upgrade to 1.30.9 addresses the stable branch security releases.