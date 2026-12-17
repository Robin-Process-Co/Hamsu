# Operations Runbooks (MVP)

## Source, scope, and ownership

- **Authority:** This Markdown file under `Docs/`, authorized by Decision D-098 and listed under Decision D-002 official filenames (as amended by D-098).
- **Target environment:** Standalone **Linux** server; source control on **GitHub**; CI/CD via **GitHub Actions** (Decision D-092).
- **Non-duplication:** This document owns **operational execution steps** only. Domain business rules remain with their canonical owners (`architecture.md`, `fx-rate-policy.md`, `notifications.md`, `audit-log.md`, `rbac.md`, etc.). Do not restate scoring, tariffs, or state-machine logic here.

The documentation gate is **cleared** (Decision **D-127**). This runbook set satisfied its D-098 gate dependency. Use §1 onward for **Linux infrastructure preparation**. Repository helper: `scripts/linux-bootstrap.sh` — execute **only on the remote Linux VPS over SSH** (or via GitHub Actions deploy to that host). Local Windows is IDE/edit only; do not install Docker or bring up Compose on the developer workstation. Minor provider scopes and unselected channel mappings (for example outbound SMS) are **non-blocking** for host/Compose bring-up (D-127); resolve them during implementation when the related capability is built.

---

## 1. Host bootstrap and Compose bring-up

### 1.1 Prerequisites (Linux host)

1. Provision a Linux host sized for the Compose stack (application services, PostgreSQL, Redis, RabbitMQ, MinIO, Keycloak, Kong, Next.js, Splunk Forwarder as per `architecture.md`).
2. Install Docker Engine and Docker Compose plugin.
3. Ensure host clock sync (NTP); platform time rules remain server UTC / `Asia/Tehran` display (`architecture.md` §14.1).
4. Place environment stack files on the host:
   - `docker-compose.dev.yml`
   - `docker-compose.stage.yml`
   - `docker-compose.prod.yml`

### 1.2 Secrets and TLS

1. Inject secrets via the selected deployment mechanism (Docker secrets and/or approved external `.env` injection per `architecture.md`). Never commit secrets to GitHub.
2. Mount **internal-CA** certificates as Docker secrets; rotate before expiry.
3. Confirm **TLS-only** listeners for internal services, PostgreSQL, Redis, RabbitMQ, MinIO, and Keycloak. Plain HTTP is prohibited on deployment networks.
4. Kong terminates external TLS (Let’s Encrypt / certbot or manual renewal as configured).

#### 1.2.1 Current VPS bring-up — SMTP credential entry (D-122 / D-128 ops path / architecture §8.4)

**Observed for the authorized Linux Compose host (do not treat as a new secret-product selection):** non-secret SMTP fields may still come from the **host project `.env` file** at the deploy root (`/opt/hamsu/.env`). The SMTP **password** uses the approved secret file `infra/secrets/smtp_password` mounted into `identity-service` as `SMTP_PASSWORD_FILE`. Admin Panel **`smtp:manage`** replaces that password write-only and may publish non-secret connection settings for mail services. Vault and GitHub Actions environment secrets are **not** the configured SMTP delivery path for this stack.

**Owner entry interface (values entered only on the host or via Admin Panel; never in chat, git, PR comments, or CI logs):**

1. Ensure `infra/secrets/smtp_password` exists (`infra/scripts/seed-dev-secrets.sh` for local placeholders) with restricted permissions; never commit real values.
2. Optional bring-up: set non-secret SMTP field names in `/opt/hamsu/.env` (§1.2.2). Prefer Admin Panel SMTP settings under `smtp:manage` after Super Admin setup.
3. Recreate `identity-service` after first wiring of secret mounts if containers were started without them.
4. Confirm outbound mail by exercising an authorized non-production verification path; do not print credentials or OTP codes in logs.

If neither the secret file nor approved `.env` injection can be written securely, stop and choose among the approved §8.4 mechanisms (Docker Secrets, Vault, or approved external `.env` injection) before supplying credentials. Do not invent a fourth secret store.

#### 1.2.2 SMTP configuration field names (implementation-derived; no values)

| Field name | Consumed by | Notes |
|---|---|---|
| `SMTP_HOST` | `identity-service` (`mail.ts`); Compose passes through to `notification-service` | Empty/unset → OTP email send skipped (`smtp_unconfigured`) |
| `SMTP_PORT` | Same | Compose default `587` if unset |
| `SMTP_USER` | Same | Optional; if set, password auth is used |
| `SMTP_PASSWORD` / `SMTP_PASSWORD_FILE` | Same; file preferred | Secret; prefer `infra/secrets/smtp_password` via `SMTP_PASSWORD_FILE` (Admin write-only replace). Env fallback for bring-up only; never return via Admin APIs |
| `SMTP_FROM` | `identity-service` `mail.ts` | Envelope/from address; code default `noreply@hamsu.local` if unset |

Related non-SMTP placeholders in `.env.example` (Keycloak, DB, Redis, etc.) remain out of scope for this SMTP entry path.

#### 1.2.3 Vault-backed SMTP (target path — release blocker [Hamsu#3](https://github.com/Robin-Process-Co/Hamsu/issues/3))

**Authority:** `architecture.md` §8.4 / D-122; design `Docs/proposals/B-vault-secrets-design.md`. **Do not** enter real SMTP credentials until this path is verified with **synthetic** values in the named development environment.

| Topic | Procedure / contract |
|---|---|
| Image pin | `hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4` in `docker-compose.vault.yml`. Re-scan with unchanged Trivy before promotion. |
| Bring-up | On authorized Linux host only: `docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml …`. Init + Shamir unseal out-of-band; store recovery keys offline. Lab `config.hcl` may disable TLS; stage/prod must use TLS and forbid `VAULT_SKIP_VERIFY`. |
| Policies | `infra/vault/policies/admin-smtp-write.hcl` (create/update); `identity-smtp-read.hcl` (read). AppRole `role_id` / `secret_id` via host files **outside** git. |
| Admin write | `SMTP_SECRET_BACKEND=vault`, Admin AppRole env/files, `VAULT_ADDR`. Password write-only to KV; audit without secret. |
| Identity read | Vault Agent renders `infra/vault/agent/smtp-password.ctmpl` → `SMTP_PASSWORD_FILE`. With Vault backend, **`SMTP_PASSWORD` env fallback is disabled**. |
| Ready gate | Credential submission requires **all** of: `SMTP_SECRET_BACKEND=vault`, `VAULT_ADDR`, `SMTP_SECURE_STORAGE_READY=1`, `SMTP_SECURE_STORAGE_REVISION` equal to `HAMSU_DEPLOYED_REVISION` (or `GIT_COMMIT`), and `SMTP_SECURE_STORAGE_EVIDENCE` as a reviewed GitHub Actions/issue URL for this repo **or** `/opt/hamsu/var/smtp-readiness/*.md`. Arbitrary non-empty evidence text is rejected. Enable via `infra/scripts/vault-smtp-dev-enable-ready.sh` after verify. |
| Rotation | Admin replaces password (synthetic in dev) → Vault KV new version → Agent refreshes file → identity uses new value without password in DB/Compose/.env/logs. |
| Sealed / unreachable | Mail send fails closed when `SMTP_PASSWORD_FILE` empty/missing. **No** silent env fallback on Vault path. Any in-memory nodemailer transport is process-local and dies on restart; do not claim a durable cache window unless measured and Decision-recorded. **Planned / NOT VERIFIED** until seal drill evidence on [#3](https://github.com/Robin-Process-Co/Hamsu/issues/3). |
| Shared host risk | Vault on the same Docker host as apps: host reboot seals Vault and stops mail until unseal; disk compromise can expose Agent tokens and rendered files. |
| Backup / restore | File storage: consistent volume snapshot while sealed/idle; test restore on a second lab container. Raft snapshot commands do **not** apply to file backend. |
| Rollback | Stop Agent; remount `infra/secrets/smtp_password`; clear Vault-backed env flags; confirm no dual Vault+env password active. |
| Real credentials | Separate owner approval after [#3](https://github.com/Robin-Process-Co/Hamsu/issues/3) acceptance. Never paste secrets into chat, tickets, screenshots, or CI. |
| Isolated synthetic lab | `infra/vault/lab/` + workflow `vault-smtp-lab.yml` (Vault -dev + Mailpit). Evidence [49271483536](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49271483536) @ `83c34ce`. **Lab PASS** only — distinct from development-host verification. |
| Host scripts | `vault-smtp-dev-bootstrap.sh`, `vault-smtp-dev-verify.sh`, `vault-smtp-dev-enable-ready.sh`, `vault-smtp-dev-rollback.sh`, `vault-smtp-dev-mailpit-smoke.sh`, `vault-smtp-admin-ui-verify-check.sh` under `infra/scripts/`. |
| Evidence layers | **Host verify** (`/opt/hamsu/var/smtp-readiness/dev-host-verify.md`) + matching `SMTP_SECURE_STORAGE_READY=1` / revision opens the Admin credential gate only. **Admin UI verify** (`dev-admin-ui-smtp-verify.md` via `vault-smtp-admin-ui-verify-check.sh`) requires authenticated save + test-email + controlled sink **receipt**. Transport acceptance alone is not sink receipt; neither is registration OTP proof. |
| Vault image Trivy | Pinned `hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4` under temporary exception **`SE-132-VAULT-2.2.2-18c03dcc`** ([Hamsu#6](https://github.com/Robin-Process-Co/Hamsu/issues/6); expires `2027-01-13T18:22:16Z`). Daily monitor: `vault-d132-monitor.yml`. A green Vault job is **passed with a temporary Vault D-132 exception**, not a clean scan. |

### 1.3 Service ordering and health

1. Bring up infrastructure dependencies first (PostgreSQL, Redis, RabbitMQ, MinIO, Keycloak), then application services, Kong, and frontend.
2. Run **Flyway** migrations per service before marking the service ready (Decision D-084). **Authorized development Compose note:** `identity-service` currently applies the same `flyway/sql/V*__*.sql` files at process start via an in-process **`schema_bootstrap`** tracker (filename primary key; skip-if-already-applied). This is the **supported development path** on `/opt/hamsu` today. Stage/prod should still use a Flyway runner against those files; a database already bootstrapped only via `schema_bootstrap` is **not** automatically Flyway-baselined — do not assume a raw Flyway first run is a tested transition without an explicit baseline/repair plan.
3. Validate `/health` and `/ready` over **HTTPS** on each service’s TLS listener (Decision D-067). Do not use plain-HTTP probe examples.
4. Bring up the **Next.js standalone SSR** server (Decision D-068); Kong/nginx may reverse-proxy. Static export is not production mode.
5. Smoke-check: Kong routes, Keycloak (main-app) reachability, Admin Panel separate domain/IdP path (Decisions D-054–D-060) without main-app access to Admin DB.

### 1.4 Admin vs main planes

1. Confirm Admin Panel is on a **separate domain**, **separate Admin DB**, **separate Admin IdP** (D-054–D-055).
2. Confirm one-way Admin → main operational access and **service-mediated writes** (D-058–D-060); main has **zero** path to Admin DB.
3. Confirm day-one permission defaults via Admin RBAC catalog (`rbac.md` Section 15).

### 1.5 Registration verification-email delivery report retention (D-133)

**Policy:** Each `registration_email_delivery_attempt` row is retained for **180 days** from its original `attempted_at` (server timestamptz). Report views and later status semantics do not extend retention.

**Cleanup job (identity-service):**

| Item | Behavior |
|---|---|
| Cadence | Process-local `setInterval` in `RegistrationEmailDeliveryCleanupService` (default every **60 minutes** / `3600000` ms; override `REGISTRATION_EMAIL_DELIVERY_CLEANUP_INTERVAL_MS`, minimum enforced 60 000 ms). Also runs one deferred startup tick ~15 s after boot. Not a distributed scheduler: each replica arms its own timer |
| Expiration boundary | Strict `attempted_at < cutoff` where `cutoff = runNow - 180 days`. Rows **exactly** at cutoff are retained. Each tick freezes `runNow` once and reuses it for all batches in that tick |
| Batching | Each DELETE is bounded to **N=500** rows (override `REGISTRATION_EMAIL_DELIVERY_CLEANUP_BATCH_SIZE`, capped at 2000). Each tick runs **up to M batches** (default **M=20**; override `REGISTRATION_EMAIL_DELIVERY_CLEANUP_MAX_BATCHES_PER_RUN`, hard-capped at **100**). Default per-run ceiling ≈ **10 000** expired rows; remainder drains on later ticks |
| Concurrency | **Per-batch** PostgreSQL `pg_try_advisory_xact_lock(hashtext('registration_email_delivery_cleanup'))` on the **same client connection and transaction** as that batch’s DELETE (acquired after `BEGIN`; released on `COMMIT`/`ROLLBACK`, including error rollback). A multi-batch tick acquires and releases the lock **once per batch**, not once for the whole tick. Process-local `running` flag skips overlapping ticks in one process. Multiple replicas each arm independent timers; the advisory lock serializes competing **batches** only — it does **not** prove exactly one cluster-wide execution per hour. Safe to re-run after failure |
| Failure visibility | Success: structured info log `registration_email_delivery_cleanup_ok` (`deleted`, `batches`, `cutoff`). Failure: structured **error** log `registration_email_delivery_cleanup_failed` (no recipient PII dumps or secrets) |
| Scope | Deletes **only** expired registration email delivery-attempt rows. Does **not** delete user accounts, OTP/challenge verification material outside this table, financial, contract, or Audit Log data |
| Monitoring fields | Persist/report only: recipient email, `attempted_at`, sending status (`smtp_accepted` / `smtp_unconfigured` / `smtp_send_failed`), controlled `error_code` / `error_detail`. Never OTP values, message bodies, tokens, SMTP passwords, or raw provider exception text |

**Backups:** Daily `pg_dump` (§2) may retain expired attempt rows until the dump ages out of the backup retention schedule. After restore, the cleanup job removes rows that are past the 180-day boundary again. Do **not** claim immediate deletion from all backup media.

**Operator check:** Confirm identity-service is healthy; optionally inspect recent cleanup log lines; confirm Admin report under `registration_email_delivery:view` lists only non-expired attempts.

**Governance note:** Living Markdown under `Docs/` records D-133 **180-day** retention as owner-approved (Decision Log). An archived `Docs v4.2.zip` snapshot that still listed retention as OPEN is historical only and is **not** the authoritative baseline.

### 1.6 Public development Admin Panel access (HTTPS)

**Authorized development path:** Admin is published on a **separate HTTPS hostname** via edge-proxy (`443`) with Let's Encrypt certificates (`infra/scripts/admin-public-tls-dev.sh`). Default development hostname embeds the VPS IPv4 via **sslip.io** (for example `https://admin.149-33-57-212.sslip.io`) when no custom DNS zone is configured. Main PWA remains on the default `:80` server block. Admin application containers stay on the Docker network; port **3100** is **not** required on the public interface.

Set `ADMIN_PANEL_ORIGIN` / `ADMIN_PUBLIC_URL` to the HTTPS origin and `ADMIN_COOKIE_SECURE=true` so session cookies use the `Secure` attribute. Login posts to same-origin Admin APIs; the Admin IdP remains server-side.

**Never** enter Admin passwords or SMTP credentials over plain HTTP. HTTP requests to the Admin hostname redirect to HTTPS.

#### Owner browser steps

1. Open `https://admin.149-33-57-212.sslip.io/login` (or the recorded `ADMIN_PUBLIC_URL` + `/login`). Prefer a normal desktop browser (Edge/Chrome/Firefox); some embedded browsers do not persist HttpOnly Secure cookies needed for the TOTP step-up ticket.
2. Complete Super Admin password + mandatory TOTP (and any remaining setup) **in the browser**. Never paste secrets into chat, CI, or tickets. Step 1 validates the password against Admin IdP via the dedicated password-check client/flow (no OTP); only after IdP acceptance does the panel set a short-lived HttpOnly challenge cookie (`hamsu_admin_login_challenge`) and advance to TOTP. An incorrect password must stay on the credentials step with a generic Persian error and must not set a valid challenge cookie. The TOTP step submits **only** that cookie + the code (HttpOnly; not readable from JavaScript). Empty TOTP posts must return a validation error, not a silent `require_totp` success. Persian/Arabic-Indic digits are normalized to ASCII before validation; codes are strings (leading zeros preserved) and must never appear in logs. Missing/expired/consumed challenge messages are distinct from invalid username/password. After TOTP acceptance the UI confirms `/api/auth/me` before navigating to the shell.
3. Navigate **ارتباطات و ارائه‌دهندگان → پیکربندی SMTP** (`/communications/providers/smtp`). Confirm the page does **not** show “Secure SMTP storage is not ready.”
4. **Synthetic check (before real credentials):** with the controlled sink `hamsu-admin-smtp-sink` on the Docker backend network, save host `hamsu-admin-smtp-sink`, port `1025`, a synthetic non-production username/from, and a synthetic password; leave the password field empty on a follow-up GET/reload to confirm write-only behavior; send test-email to `smtp-ui-verify@hamsu.test`. UI success text means **transport acceptance** only until host Mailpit API shows the message (run `infra/scripts/vault-smtp-admin-ui-verify-check.sh` on the VPS).
5. After Admin UI verify evidence exists, remove the ephemeral sink, clear temporary non-secret overlay settings if used, and enter **real** SMTP settings/password only in this page. Saving real settings must not return or display the password. Registration email E2E remains a separate owner-requested step.

#### Retained SSH tunnel (optional / break-glass)

`127.0.0.1:3100` remains published for tunnel tooling (`scripts/admin-ssh-tunnel.ps1`) for restricted or future production access. Tunnel is **not** a prerequisite for development Admin use once HTTPS is live.

**Rollback:** stop publishing `:443`, restore prior `edge.conf` / remove Admin HTTPS include, clear `ADMIN_PUBLIC_*` env, recreate `edge-proxy`. Certificate material under `/opt/hamsu/var/certbot/conf` can be retained or deleted intentionally.

### 1.7 Network hardening preparation (not applied)

This section is the prepared change on `fix/infrastructure-network-hardening`. It does not change the live host. SSH, firewall rules, volumes, and running containers stay as they are until a separate owner window.

**Read-only inventory, 2026-12-17.** Two PostgreSQL instances are running.

| Instance | Role | Logical databases |
|---|---|---|
| `postgres` (`hamsu-dev-postgres-1`, volume `hamsu-dev_pg-identity-data`) | `hamsu` is superuser and can create roles, databases, and replication | `audit`, `competition`, `config`, `contract`, `identity`, `identity_d133_test`, `keycloak`, `notification`, `opportunity`, `postgres` |
| `postgres-admin` (volume `hamsu-dev_pg-admin-data`) | `hamsu_admin` is superuser and can create roles, databases, and replication | `admin`, `keycloak_admin`, `postgres` |

`identity_d133_test` is present on the main instance and is not created by `infra/postgres/init-main-dbs.sql`. A backup that follows only the init script would miss it. No other roles were listed. Extensions and publications were not listed separately; a custom-format `pg_dump` of each database carries that database's extensions.

Other persistence seen on the host: `hamsu-dev_redis-data`, `hamsu-dev_rabbitmq-data`, `hamsu-dev_minio-data`, `hamsu-dev_keycloak-data`, `hamsu-dev_keycloak-admin-data`, `hamsu-dev_vault-data`, and `hamsu-dev_hamsu-smtp-secret`. Vault uses file storage at `/vault/data` and remains bound to `127.0.0.1:8200` in `docker-compose.vault.yml`.

Host `ufw` was inactive, `INPUT` was `ACCEPT`, and `DOCKER-USER` had no extra rules. The provider firewall was not readable from this environment. `/etc/cron.d` had no certbot job.

**Prepared Compose change.** `docker-compose.dev.yml` no longer publishes host ports for Postgres, Redis, RabbitMQ, object storage, Keycloak, Kong, or the application services. Those processes stay on the Docker networks and keep their existing service DNS names. Public edge ports `80` and `443` stay. Admin break-glass stays `127.0.0.1:3100`. The lab SMTP file binds its own ports to `127.0.0.1` only. This file change is not deployed.

**Published ports after the prepared Compose change.** Merged `docker-compose.dev.yml` and `docker-compose.vault.yml`:

| Service | Host bind | Published port |
|---|---|---|
| `edge-proxy` | all interfaces | 80, 443 |
| `edge-proxy` | `127.0.0.1` | 3100 |
| `vault` | `127.0.0.1` | 8200 |

The lab file is separate and binds `vault` to `127.0.0.1:18200` and Mailpit to `127.0.0.1:11025` and `127.0.0.1:18025`. Postgres, Redis, RabbitMQ, MinIO, both Keycloak containers, Kong, and the application services publish nothing. They remain on `backend-net` under the same DNS names (`postgres:5432`, `postgres-admin:5432`, `redis:6379`, `rabbitmq:5672`, `keycloak:8080`, `kong:8000`, and the service names on port 3000). `docker-compose.stage.yml` and `docker-compose.prod.yml` publish no host ports.

**Provider firewall.** It was not readable from the host. Until the provider control is confirmed, the interim containment is a `DOCKER-USER` policy that drops new connections to published ports other than 22, 80, and 443. That rule is not installed. Docker published ports bypass `ufw`, so an inactive `ufw` is not that control.

**Backup and isolated restore.** `infra/scripts/network-hardening-backup.sh` queries the live inventory at backup time. It does not use a fixed database count. Each instance is stored under its own directory, so the `postgres` database on Main and the `postgres` database on Admin stay separate files. Globals, roles, and database dumps are encrypted with AES-256-CBC and PBKDF2. Each ciphertext and `manifest.json` also has an HMAC-SHA256 sidecar derived from a separate PBKDF2 key. The passphrase file stays outside the repository and must not be group- or world-readable. The manifest records the instance, database name, PostgreSQL version, timestamp, encrypted filename, size, HMAC, and completion status. Verification fails if a required database, globals file, or artifact is missing, duplicated, the wrong size, or fails the HMAC.

`infra/scripts/network-hardening-restore-verify.sh` restores Main and Admin into two disposable containers on two internal networks. It publishes no ports and does not mount or remove live volumes. The temporary database password is created for that run and deleted afterward. SQL runs with `ON_ERROR_STOP`. The bootstrap database `postgres` is dropped and recreated on the disposable cluster; any other pre-existing database fails the run. The script then checks inventory, schema owners, extension versions, table owners, grants, row counts, database ownership, database privileges, roles, and role membership. It removes both containers, networks, and the temporary password after success and failure. It does not print table rows, password hashes, or the passphrase.

The synthetic drill is `network-backup-drill` in CI. It uses generated data in two throwaway PostgreSQL containers. Run `50082785695` on commit `6b405b2` measured `backup_seconds=3` and `restore_seconds=12` for 4 databases and 2 globals files (6 artifacts). The drill result was `pass=13 fail=0`. That is preparation time for the synthetic set. It is not a measurement of production downtime.

**Maintenance checklist. No window is authorized.**

Preconditions: this pull request stays unmerged; DNS and certificates stay unchanged; the passphrase file exists only on the operator host with mode `600`; `compose-config` and `network-backup-drill` are green; the provider firewall is confirmed or the owner accepts the interim `DOCKER-USER` recommendation before the window; SSH on port 22 is confirmed from a second session.

Backup evidence: one new backup directory whose `verify` command prints `verify_ok`, with separate `main/` and `admin/` artifacts and a complete manifest. The database counts must match a fresh inventory, not a hardcoded total.

Restore evidence: the restore command prints `restore_ok` for both `main` and `admin`, then `restore_cleanup=complete`, and `docker ps` shows no `hamsu-restore-` container.

Estimated downtime: recreation of the services below. The synthetic backup and restore duration is preparation time and is not this outage. Sign-in, Admin login, and `/api/v1/` stop while those containers are recreated. SSH stays up.

Service recreation order: both Postgres containers until healthy, then Redis, RabbitMQ, and MinIO, then both Keycloak containers, then `identity-service` through `config-service`, then Kong, then an edge reload if an upstream address is stale. Do not recreate the edge otherwise. Do not use `docker compose down -v`.

Health checks: existing Compose checks for Postgres, Redis, RabbitMQ, and identity-service; Kong answers through `/api/v1/`; `nginx -t` succeeds.

Admin regression: the Admin hostname returns `200` with `X-Hamsu-Plane: admin`, and `127.0.0.1:3100` answers only on localhost.

Main regression: the site homepage returns `200`, and `/api/v1/auth/session/me` still reaches Kong.

Data integrity: both volume names still exist; a fresh database list matches the inventory taken before the window; row counts used by the restore manifest still match.

Rollback triggers: a missing volume, a missing database, a failed health check, Admin missing its plane header, or `/api/v1/` not reaching Kong.

Rollback duration: restore the previous `ports:` entries and recreate the same services in the same order. Do not delete volumes. Reload the edge only after the restored containers are healthy. The rollback duration was not separately measured.

---

## 2. Backup and restore

### 2.1 Targets (from `architecture.md` §12)

- **RPO:** 24 hours (daily).
- **RTO:** 4 hours (restore + container redeploy + smoke test).
- **PostgreSQL:** Daily `pg_dump`, **GPG-encrypted**, stored **off-host** (separate host or S3-compatible storage such as MinIO / off-host target).
- **Drill:** Monthly restore drill to validate integrity and process.

> Note: The ratified architecture baseline specifies **daily `pg_dump`**, not a separate WAL PITR product. This runbook’s authoritative DB restore path is **encrypted dump restore**. Any future PITR requirement needs a Decision Log entry before it becomes operational policy.

### 2.2 Backup procedure (operators)

1. Schedule daily `pg_dump` for each service database (`PG-opportunity`, `PG-competition`, `PG-contract`, `PG-notification`, `PG-audit`, identity/related DBs as deployed).
2. Encrypt dumps with GPG; copy off-host; verify checksum/size.
3. Back up MinIO bucket contents (receipts, KYC, signature evidence) per object-storage ops schedule; treat encrypted private buckets as in-scope recovery data (Decision D-086).
4. Persist Compose/stack config, secrets references (not secret values in git), and RabbitMQ **queue definitions** (repo-backed; recreated at startup).
5. Record backup completion in ops monitoring; alert on failure.
6. After the one-year audit retention clock (Decision D-100), move eligible rows to **encrypted cold archive** with **no hard-delete** (Decision D-101); keep Splunk retention aligned to the same minimum.

### 2.3 Restore procedure (meet RTO)

1. Declare incident; estimate data-loss window against RPO.
2. Provision/repair Linux host; restore secrets/certs.
3. Restore PostgreSQL from latest valid encrypted dump(s); verify migration version tables match expected Flyway state.
4. Restore MinIO object data as required for the incident scope.
5. Recreate RabbitMQ topology from repository definitions; accept that **in-flight message contents** may not be recoverable from definitions alone.
6. `docker compose` up for the target environment file; wait for HTTPS health/ready.
7. Smoke test: login paths (main + Admin), one read path, one non-destructive admin read, notification/audit pipeline health.
8. Complete within **4 hours** RTO target; document outcomes. Redis idempotency keys (Decision D-062) may be cold after restore—expect first-request behavior, not historical Redis replay.

---

## 3. Critical incident response

### 3.1 Audit durable-capture fail-closed (Decisions D-083 / D-117)

**Symptoms:**

- **Mutations (D-083):** Covered mutating operations fail when neither durable accept nor reliable outbox can complete.
- **Sensitive reads/exports (D-117):** Authorized sensitive views or exports return controlled temporary failures **without** sensitive content when durable capture cannot be established before release.
- Ops alerts fire for audit unavailability or loss of durable-capture paths.

**Distinguish:**

1. **Central `audit-service` / `PG-audit` outage with reliable outbox still writable:** Mutations and sensitive reads/exports may continue **only if** the required audit event is durably persisted to the approved reliable outbox for later delivery. Do not treat “service down” alone as automatic hard-stop when outbox capture succeeds.
2. **Loss of all approved durable-capture paths** (cannot durable-accept **and** cannot reliable-outbox): **Block** covered mutations (D-083) and **block release** of sensitive read/export content (D-117). Non-sensitive reads may continue (D-083).

**Steps:**

1. Confirm alert scope: `audit-service` down, `PG-audit` unavailable, outbox storage unavailable, or outbox→audit delivery broken.
2. **Do not** bypass fail-closed for covered mutations (D-083) or for sensitive content release (D-117). Do not invent fail-open for sensitive paths.
3. If outbox path is healthy: verify outbox growth/drain; keep idempotent consumers (D-062); restore `audit-service` / `PG-audit` and replay as needed (D-065).
4. If outbox path is also down: treat as total durable-capture loss; expect blocked mutations and blocked sensitive reads/exports until at least one approved capture path returns.
5. Check `audit-service` logs, PostgreSQL `PG-audit`, outbox publishers, RabbitMQ DLQs for audit consumers.
6. After restore: verify a controlled test mutation and a controlled sensitive read/export each produce durable capture **before** business effect / content release; confirm D-070 snapshot fields where applicable.
7. Communicate all-clear; review backlog of blocked operator actions and failed sensitive access attempts.

### 3.2 FX rate fixation hold (Decisions D-078 / D-093)

**Symptom:** Financial finalization paused; ops alert to `super_admin` / `finance`; rates invalid for age (**default 15 minutes**) or relative discrepancy (**default 1.0%**) or feeds down.

**Steps:**

1. Confirm competition results/bids are preserved (no cancel/reset from hold alone).
2. Inspect feed health, aggregation (default Average, D-037), age vs Admin config (D-093), and discrepancy using `(max − min) / mid` among age-valid sources (Decision D-099).
3. If fallback auto-update / pin state is wrong, adjust `lock_rate` / `is_pinned` and baseline fallback (**day-one 3,000,000 IRR**) per D-078—without rewriting already-invoiced fees (D-034).
4. If hold remains: `super_admin` with **`fx:resolve_hold`** enters/selects rate; stamp as **competition-end valuation**; **never rewrite** competition-end timestamp.
5. Confirm fee FX path resumes; audit all interventions.
6. If neither valid aggregate nor fallback applies, keep hold until D-078 resolution—do not invent an unconfigured rate.

### 3.2A Identity provider / outbound SMS / Finnotech dependency (registration-auth)

**Symptom:** Iranian ownership match, Visual KYC direct-API submission (D-118), outbound OTP/SMS, or KYB company lookup fails; users blocked in RA journeys.

**Steps:**

1. Distinguish **provider outage / missing project access / documented nightly Visual KYC unavailability (~23:00–07:00)** from **definitive identity rejection**—do not record technical failure as final reject (`user-registration-authentication.md` §8.4 / §11.4; **D-120**).
2. Confirm Finnotech contractual enablement and outbound SMS mapping separately from any incoming-SMS webhook. KYC/KYB selection does not by itself select the SMS provider.
3. Visual KYC uses **Hamsu PWA capture + Finnotech `compareLiveVideoWithNationalCard`** (D-118). During unavailability, UX is temporary message + later retry only—**no auto-queue/auto-resume** (D-120). Do **not** describe a Finnotech-hosted redirect unless separately evidenced. Enforce the documented 5 MB video limit; do not invent score thresholds (D-119 temporary human review).
4. Do **not** bypass method-reset or recovery controls via support ticket alone; follow approved email-replace / §10 deactivation gates only when eligible.
5. Alert ops; restore credentials/connectivity; re-test with non-production challenges where permitted.

### 3.3 Notification provider outage (Decisions D-077 / D-094 / D-095)

**Symptom:** Provider errors; deliveries marked failed after retries; DLQ growth; critical notices delayed.

**Steps:**

1. Identify channel (email/SMS/in-app pipeline) and provider errors.
2. Confirm retry policy: exponential backoff, max **5** attempts, **24h** TTL, then **failed** without changing business state (D-077 / D-094).
3. Critical classes still require in-app + email defaults (D-095); SMS only if Admin-enabled. Critical bypasses quiet hours (D-080); no critical opt-out (D-096). MVP bodies are **Persian-only** (D-097).
4. Inspect notification-service queues/DLQs (D-065); replay only via **admin-triggered idempotent** replay where applicable (D-062).
5. Restore provider credentials/connectivity; flush poison messages via DLQ runbook.
6. Verify a critical test notice (e.g. non-prod) delivers in-app + email; confirm failed historical items remain failed unless explicitly re-enqueued.

---

## 4. Release and promotion (GitHub Actions)

### 4.1 Pipeline expectations

1. PR checks: lint, unit/integration (Testcontainers), SCA/secrets/SAST/Dockerfile lint, image build (SHA tag), **Trivy** image scan gate (D-088), OpenAPI validation.
2. **No Pact** in MVP CI (D-066); manual/OpenAPI contract checks as documented.
3. Merge to main → **dev** auto-deploy (changed or all services per pipeline design).

### 4.2 Stage → prod promotion

1. Promote the **same image digest** used on stage (build once).
2. On stage: cross-service **Playwright** E2E (D-085), DAST, smoke, **Flyway** migration dry-run (D-084).
3. Prod deploy requires **two manual approvers**.
4. Apply backward-compatible DB migrations; keep rollback scripts for non-compatible cases in-repo.
5. Rolling restart via Compose (≥2 production replicas where required); gate traffic on HTTPS health/ready (D-067).
6. Post-deploy smoke: main app, Admin Panel domain, ranking SSE auth path (D-074), one financial read-only check.

### 4.3 Rollback

1. Redeploy previous image digest.
2. If migration is not backward-compatible, execute the documented manual rollback script; do not assume automatic lossless DB rollback.
3. Re-run smoke tests; declare incident if RTO-impacting.

---

## 5. Super Admin server-operated recovery (Decision D-131)

**Authority:** [`user-stories/super-admin.md`](user-stories/super-admin.md) §2. Script: `scripts/admin-super-admin-recover.sh`.

This resets **application access** for the existing singleton Super Admin. It does **not** create a second Super Admin, promote another account, or delete/recreate the account. For administrator departure, also revoke the departing person’s **server, deployment, and secrets-management** access; otherwise they could run another reset.

### 5.1 Prerequisites

1. Privileged shell on the target Linux host (Compose project root, typically `/opt/hamsu`).
2. Admin IdP (`keycloak-admin`) and Admin DB (`postgres-admin`) healthy; Admin Panel env configured.
3. Explicit confirmation of **target environment** (`development` | `stage` | `production` label required by the script).
4. Do **not** run destructive recovery against an active production administrator solely as a smoke test—use an isolated environment.

### 5.2 Exact command

```bash
cd /opt/hamsu
chmod +x scripts/admin-super-admin-recover.sh
./scripts/admin-super-admin-recover.sh --env development --confirm RESET_EXISTING_SUPER_ADMIN
```

The script writes the temporary password to a mode-restricted operator file path it prints (for example under `/opt/hamsu/var/admin-recovery/`). It must not print the password to CI logs or ordinary application logs.

In **development**, the temporary password is the known development bootstrap value so the mandatory setup journey (password change → TOTP QR enrollment) can be exercised without an out-of-band handoff. In **stage/production**, the temporary password is cryptographically random and must be read only from the operator file (D-131). Recovery always removes prior TOTP credentials and Admin sessions; the next sign-in must enter **setup**, never a step-up TOTP challenge for an already-enrolled authenticator.

### 5.3 Secure handling of temporary credentials

1. Read the credential only from the operator file; keep permissions `600` and ownership limited to ops accounts.
2. Deliver the credential to the intended administrator through an out-of-band protected channel; then delete or shred the operator file.
3. Never commit the file, paste it into tickets/chat, or store it in audit payloads.
4. After the administrator completes password change + verified TOTP, the temporary password must no longer authenticate.

### 5.4 Expected results

1. Singleton Super Admin account id unchanged; still exactly one Super Admin.
2. Prior password and prior TOTP enrollment invalidated; prior Admin sessions/tokens cannot retain administrative access.
3. Account is restricted to the setup journey until password change and new TOTP verification succeed.
4. Audit row recorded for attempt/outcome without secrets.

### 5.5 Failure handling

1. If account missing, ambiguous, or singleton violated: script exits non-zero and makes no credential change.
2. If Admin IdP or Admin DB update fails mid-flight: fail closed; report incomplete recovery; do not leave normal Admin access unlocked.
3. Concurrent runs: advisory lock / refuse overlapping recovery.

### 5.6 Post-recovery verification

1. Sign in at the Admin Panel URL with the temporary password.
2. Complete password change, then TOTP enrollment and verification.
3. Confirm normal landing shell access only after both steps; confirm logout invalidates the session.
4. Confirm a main-plane token still cannot call Admin APIs.

---

## 6. Dependency and image security checks (Decision D-132)

**Authority:** `agent.md` §9; pin log `infra/security/IMAGE_PINS.md`; exceptions `Docs/security-exceptions.md`.

### 6.1 Automated checks

1. **GitHub Actions** workflow `.github/workflows/dependency-security.yml`:
   - `npm audit` on root workspaces, `frontend/`, and `admin/` (fails when npm reports a fixable issue at any severity).
   - Trivy filesystem scan of the repository (fails on findings **with** an available fix).
   - Trivy image scans for pinned nginx, Node, and Keycloak images (fails on fixable findings; separate informational pass includes unfixed findings).
   - Keycloak only: after printing the fixable Trivy table, CI enforces a digest-bound **CVE + package + target class** allowlist from `infra/security/keycloak-trivy-exception.json` when exception status is `approved` (`Docs/security-exceptions.md` active `SE-132-KEYCLOAK-26.8.2-410dba71`, expires 2027-01-13). New findings outside the allowlist, digest changes, expiry, unapproved status, or scan failure still fail the job. No job skip / no blanket `continue-on-error`. A pass under this allowlist is **passed with a temporary D-132 exception**, not a clean scan.
   - Asserts image pin log / exception register exist and that `docker-compose.dev.yml` does not use floating `:latest` without digest.
2. **Schedule:** weekly Monday 06:00 UTC (`cron: "0 6 * * 1"`), plus push/PR/`workflow_dispatch`.
3. **Promotion:** `deploy-vps` requires the `security` job (this workflow) in addition to `ci`.

### 6.2 Operator notes

1. Re-record digests in `infra/security/IMAGE_PINS.md` when revalidating pins (date + upstream sources).
2. A failed or skipped scanner/DB download is **not** a pass—rerun or escalate; do not disable checks to greenwash.
3. Findings without a fix: leave the workflow informational report visible and open an owner decision; do not invent a severity threshold.
4. Never place scanning credentials or application secrets in logs or the repository.

### 6.3 nginx edge verification (development)

After upgrading the edge-proxy image:

```bash
cd /opt/hamsu
docker compose -f docker-compose.dev.yml up -d --force-recreate --no-deps edge-proxy
docker exec hamsu-dev-edge-proxy-1 nginx -t
docker exec hamsu-dev-edge-proxy-1 nginx -v
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1/health
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/api/health
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/login
```

Record **configured** (compose pin), **built** (image digest), and **deployed** (`nginx -v`) separately.

---

## 7. Open operational details (non-invented)

The following remain configuration or later Decision Log items and are **not** invented here:

- Exact host sizing and multi-host layout.
- Numeric job lease TTLs (D-082).
- Exact notification backoff interval schedule inside the 5 / 24h bounds.
- Full per-event notification template bodies.
- WAL/PITR product selection beyond daily `pg_dump`.

Escalate executable gaps via the Decision Log (D-091 / D-092).
