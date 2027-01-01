# Operations Runbooks (MVP)

Decision D-236 items 40 to 48 (approved, not yet implemented): planned disruptive Maintenance needs an expected start and end and is blocked while it conflicts with competitions, reservations or commercial deadlines. A paused deadline and the reservation it holds are not a conflict (D-261, TD-031).

## Source, scope, and ownership

- **Authority:** This Markdown file under `Docs/`, authorized by Decision D-098 and listed under Decision D-002 official filenames (as amended by D-098).
- **Target environment:** Standalone **Linux** server; source control on **GitHub**; CI/CD via **GitHub Actions** (Decision D-092).
- **Non-duplication:** This document owns **operational execution steps** only. Domain business rules remain with their canonical owners (`architecture.md`, `fx-rate-policy.md`, `notifications.md`, `audit-log.md`, `rbac.md`, etc.). Do not restate scoring, tariffs, or state-machine logic here.

The documentation gate is **cleared** (Decision **D-127**). This runbook set satisfied its D-098 gate dependency. Use §1 onward for **Linux infrastructure preparation**. Repository helper: `scripts/linux-bootstrap.sh` — execute **only on the remote Linux VPS over SSH** (or via GitHub Actions deploy to that host). Local Windows is IDE/edit only; do not install Docker or bring up Compose on the developer workstation. Minor provider scopes and remaining channel enablement are **non-blocking** for host/Compose bring-up (D-127); resolve them during implementation when the related capability is built. Historical D-121 left outbound SMS unselected; Decision D-139 later selected Finnotech Finnotext delivery. That selection does not provision credentials or enable live send.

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

### 1.1a Compose files per environment

| Environment | Files, in this order |
|---|---|
| Development | `docker-compose.dev.yml`, `docker-compose.vault.yml` |
| Stage | the two above, then `docker-compose.stage.yml` |
| Production | the three above, then `docker-compose.prod.yml` |

- `docker-compose.stage.yml` sets the production mode of every service and of both Keycloak servers, switches the development sign-in of the Admin Panel off, and makes Compose stop while a secret or a public address is missing. It also switches real SMS sending on, for stage only: `MAGFA_SMS_ENABLED`, and for the mobile access code `ACCESS_CODE_SMS_ENABLED` (identity-service) and `NOTIFICATION_ACCESS_CODE_SMS_ENABLED` (notification-service). For the result codes of the test accounts it switches on `RESULT_CONFIRMATION_SMS_ENABLED` (identity-service) and `NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED` (notification-service), to one test number only (D-363). It also switches on `CONTACT_VERIFICATION_ENABLED` (D-359): a team number an administrator enters receives a real code by SMS; this one needs the provider enabled in the Panel. E-mail and the scanner alerts stay off. A message still needs the credentials and the sender line. The access code and the test message do **not** need the provider to be enabled in the Admin Panel; operational SMS does. To stop access codes at once, without a deployment: leave the provider disabled, clear its sender line in the Panel and save. The service then answers `unavailable` before it sends anything; the test message stops too. `docker-compose.prod.yml` adds the second copies and sets the SMS, template publication and contact verification switches back to `"false"`. The stage file also builds the Main pages that send marketplace commands (`NEXT_PUBLIC_MARKET_PREVIEW`, a build argument; synthetic data only, D-299). Development and production build them closed, and the check below refuses production otherwise. To close them on stage, set the argument to `"0"` in the stage file and deploy. The pages open nothing by themselves: the services decide every command. Order on stage: (1) this argument, which shows the forms; (2) participation for the listed test accounts in identity-service; the notice that nothing is accepted goes by itself for a current test account with a test verification, and stays for every other account; (3) the Admin decision on opportunities (D-362), `STAGE_OPPORTUNITY_REVIEW_ENABLED` of opportunity-service and of the Admin Panel; it may open in the release of step (2). Before it opens, read the published `publishing.required_approver_count`: above 1, the approval of the single Super Admin is recorded and publishes nothing, and without a published value no approval is accepted. The confirmation, financial and sending switches follow their own decisions. Close in the reverse order. Step (2) is `SYNTHETIC_PARTICIPATION_ENABLED` with `FEE_DEBT_SYNC_ENABLED: comparison` in the stage file; it needs both event consumers, which are released before it and closed after it (section 3.4). To close steps (2) and (3): first approve no further opportunity, and let every running competition end, its reservations included, or let its organizer cancel it, because a release is refused while a competition or a reservation is open, and once participation is closed a test organizer can no longer cancel. Then set both, and `STAGE_OPPORTUNITY_REVIEW_ENABLED` in its two places, to `"false"` there and release; from then on a submitted opportunity can be neither approved nor rejected. When `identity-service` has restarted, every listed entry and test verification has lost its effect, and its records stay. That also ends this switch's block on calls to the identity provider; the provider's own switches and conditions stay. To close it for one account without a release, the Super Admin ends the entry on the test accounts page. After a deployment outside stage, `/opportunities/new` has to answer 404.
- Before the stack is started or changed, the rendered configuration must pass `infra/security/check-release-compose.py stage` or `prod` (usage in the file). It refuses a missing file, a development default, a public address without HTTPS, and any address of the Admin identity server other than the internal one: that server has no public route (D-055), and the services compare its issuer exactly. Pipe the rendering into it; never print it (§1.2 item 5). An ordinary release does not run it on the host: CI applies it to the files of the repository, and the first start (§1.1b) to the host. The switches it pairs are literals in those files, so `.env` of a host opens none.
- Before the edge opens, the steps of `runtime-secrets.py` have run with these files in `COMPOSE`, and `--verify` has passed (§1.2). The check above sees placeholders; `--verify` also sees short, revoked and shared values and asks the servers.
- `docker-compose.vault.yml` is the development form of Vault: one server with file storage, without TLS, running as root. A form for production is not built.
- Two environments never share a host: all files use the project name `hamsu-dev`, so the second one would take over the containers and volumes of the first.
- `infra/scripts/compose-files.sh` prints the Compose command of the host, and every script of a release and of certificate renewal asks it. The environment stands in `var/deploy-target` on the host: one word, `stage` or `production`. Without the file the host is a development host; an empty or unknown word stops every script. It is written once, before the first start (by `deploy-vps` with `first_start`, or by the operator), and it never changes: another environment needs another host. A set `COMPOSE` wins, for tests.
- `scripts/admin-super-admin-recover.sh` still names the development files itself. Do not run it on a stage or production host.
- `deploy-vps` deploys the environment chosen as `target`: `development` (default) or `stage`. Each has its own GitHub environment (`vps-development`, `vps-stage`, both for `main` only) and its own connection secrets (`VPS_*`, `IRAN_VPS_*`). It stops before it copies anything if the host names another environment, or if a setting is missing. For stage it also checks the host key. No workflow deploys production.
- Who may register on the stage host stands in the secret `REGISTRATION_TEST_MAILBOXES` of `vps-stage`: addresses of test mailboxes, separated by commas or one per line (D-362). Each release writes it into `.env` there; without the secret nobody registers. A change counts after the next release. After the first release with this limit, no revision without it is released on that host, whether test texts are published or not; `deploy-vps` refuses it.
- The mobile access code is never sent to a test account (a listed one, or on stage one with a test mailbox; without the list, nobody), because its number is invented (D-362). An account from before the registration limit that is neither is not covered. The identity service and the Panel test give an SMTP password only to a server with STARTTLS, as the notification service already did; a development relay that offers a sign-in without TLS is refused.
- The result codes of the test accounts on the stage host go to one number: the secret `RESULT_CONFIRMATION_TEST_MOBILE` of `vps-stage`, one Iranian mobile number of a person who agreed to its use and storage. Each release writes it into `.env` there, which recovery sets contain as well; notification-service keeps its last four digits with each send. A change counts after the next release; older recovery sets and send records keep the earlier number. Without it no code is sent. The stage file turns on `RESULT_CONFIRMATION_SMS_ENABLED` and `NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED` (D-363); every other environment keeps both `"false"`. At most 3 codes per confirmation and 6 in 24 hours go out (`trading-party-identity.md` §4.4). To stop them at once, end the test accounts or clear the sender line in the Panel.
- An identity check on the stage host needs an open window of that account (`kyc-eligibility.md` §14.3). It cannot be opened for an account whose mailbox is on the list of test mailboxes: name another test mailbox in the secret first, never an empty list, and let a release bring it. Look at the account before opening: the service knows an invented person only by the list of test accounts or the test texts. Every step has to be finished in this one window, and a question that fails, a video the provider refuses or an outage uses its step up for 30 days: before opening, check that the provider services are on and answer, and that the video service stays open long enough (not in the evening, D-120). To stop checks at once, end the window or switch the provider services off in the Panel. A release older than this rule does not know it: before such a release, switch the provider services off.
- To stop registration on the stage host at once, end it on the legal documents page of the Admin Panel. A release older than this function does not know the stop and opens registration again while the test texts are published. Before such a release, empty the secret as well.
- Not built: the availability and TLS targets of `architecture.md` §11.4 and §11.5, and the creation of the first Super Admin in production (`admin-idp-bootstrap.sh` refuses it).

### 1.1b First start on a host without data

`scripts/linux-bootstrap.sh` prepares an empty Linux host for its first release. It runs once, on the host, from the deployed files of the commit to be released, after `docker login ghcr.io` (the images of PostgreSQL, Keycloak and Kong are private).

**Stage.** Dispatch `deploy-vps` from `main` with the commit, `target=stage` and, for the first release only, `first_start=true`. The workflow names a host that has no `/opt/hamsu`, copies the files, runs this script with a registry login that is not stored, and goes on with the release. If the release fails after this script has passed, dispatch again without `first_start`.

1. `runtime-secrets.py --new-host` writes random values to `.env`, to the password files of the databases and to the edge header before any server starts, and prints none. PostgreSQL, Redis, the broker and the Keycloak administrators therefore never have a value of the repository. A host that has a container or a volume of the project is refused before anything is written.
2. The script starts both PostgreSQL servers, Redis, RabbitMQ and both Keycloak servers, gives the broker its login, and runs `runtime-secrets.py --clients`.
3. On stage it runs `infra/scripts/admin-first-super-admin.sh` (below).
4. It starts no application service, no gateway and no edge. The release (§1.15) does that: its first steps check and back up the servers that now run.

- **Do not open the edge before `runtime-secrets.py --verify` has passed.** Both Keycloak servers import realm files whose client secrets are published in this repository. `--clients` replaces that of identity-service and switches the unused bootstrap client off; `--finish`, in the release, replaces those of the Admin Panel. Until then the published ones are valid. If the script stops before `--clients`, they stay valid: keep the host closed.
- Write `var/deploy-target` first on a stage or production host (§1.1a); leave `COMPOSE` unset. The script then starts the servers with the files of that environment.
- On such a host the script makes the secrets, then applies `check-release-compose.py` before any server starts. It takes the public addresses from the address files of the environment (§1.7) and writes them to `.env`. If one is missing or is not HTTPS, it stops with nothing started; the secrets it made stay.
- The release gets the certificates (§1.7). Mail settings are entered by the operator.
- In development the release creates the first Super Admin with the initial password of D-130, which has to be changed at the first sign-in. In production `admin-idp-bootstrap.sh` refuses, and no other way is decided.
- **First Super Admin of a stage host** (approved by the owner for this environment on 2026-12-27). `admin-first-super-admin.sh` works once and on a stage host only. It creates `hamsuadmin` with a random first password and leaves it in `var/admin-recovery/first-super-admin.txt`, readable by root only. Nothing prints it, and an existing Super Admin is never touched. The owner reads the file on the server, signs in, sets a new password and the second factor (D-130), and then removes the file. If the script was cut, run it again.
- If the script stops after a server has started, it refuses to run again, because the host then has data. The reason stands in its output or in `var/backups/runtime-secrets.txt`. Volumes are removed only after a look inside and with the owner's authorization.
- CI tests the script with development and with stage files. The secret steps of a release after it are tested with both. A complete first release on such a host has not been tried.

### 1.2 Secrets and TLS

1. Inject secrets via the selected deployment mechanism (Docker secrets and/or approved external `.env` injection per `architecture.md`). Never commit secrets to GitHub.
2. Mount **internal-CA** certificates as Docker secrets; rotate before expiry.
3. Confirm **TLS-only** listeners for internal services, PostgreSQL, Redis, RabbitMQ, MinIO, and Keycloak. Plain HTTP is prohibited on deployment networks.
4. Kong terminates external TLS (Let’s Encrypt / certbot or manual renewal as configured).
5. Never print a container's environment or rendered Compose config: no `docker inspect` of `.Config.Env`, `env`, `printenv` or `docker compose config` to a terminal or log. Check a secret only inside a script that prints an equality result or a length.

#### 1.2.0 Login-transaction secret rotation (development, 2026-12-22)

`LOGIN_TRANSACTION_SECRET` in the host `.env` authenticates Keycloak main's OTP authenticator to identity-service. It reaches Keycloak as `HAMSU_LOGIN_TRANSACTION_SECRET` and identity-service as `LOGIN_TRANSACTION_SECRET`. No other service, image or log holds it, and its internal route is not published at the edge (HTTP 404).

The value was disclosed in an operator transcript, so the owner authorized rotation. Procedure:
1. Copy `.env` to a single mode-600 file under the existing `var/backups/` as the rollback point.
2. Generate the new value on the host. It is never printed.
3. Recreate only `identity-service` and `keycloak` (`up -d --no-deps --force-recreate`, no build).
4. Confirm both containers hold the same new value (equality only), identity probes pass, and discovery returns 200. Sign-in was unavailable for about 40 s.

Rollback: restore that `.env` copy and recreate the same two services.

Verification with a temporary `@example.com` account:
- Public-origin sign-in passed: password, OTP sent, wrong OTP rejected, OTP accepted, PKCE callback, session, logout and revocation.
- After the 60 s OTP cooldown, re-login and a second logout passed: 15/15 checks.
- OTP mail was captured by a disposable sink through a DNAT rule limited to the identity container's network namespace. The rule and sink were removed afterwards.
- The temporary Keycloak users were deleted. Their `user_account` rows are disabled, because `auth_challenge` references them.

Older `.env` copies under `var/backups/` hold the retired value, which no service accepts any more.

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
| Image pin | `ghcr.io/robin-process-co/hamsu-vault:2.2.3@sha256:e72199e73da8a01306465791ab879b7793136c05c02cac6ed991b6ef3f621820` in `docker-compose.vault.yml`: the official image, copied unchanged to the private registry (§6). Re-scan with unchanged Trivy before promotion. |
| Bring-up | On authorized Linux host only: `docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml …`. Init + Shamir unseal out-of-band; store recovery keys offline. Lab `config.hcl` may disable TLS; stage/prod must use TLS and forbid `VAULT_SKIP_VERIFY`. |
| Policies | `infra/vault/policies/admin-smtp-write.hcl` (create/update); `identity-smtp-read.hcl` (read). AppRole `role_id` / `secret_id` via host files **outside** git. |
| Admin write | `SMTP_SECRET_BACKEND=vault`, Admin AppRole env/files, `VAULT_ADDR`. Password write-only to KV; audit without secret. |
| Identity read | Vault Agent renders `infra/vault/agent/smtp-password.ctmpl` → `SMTP_PASSWORD_FILE`. With Vault backend, **`SMTP_PASSWORD` env fallback is disabled**. |
| Ready gate | Credential submission requires **all** of: `SMTP_SECRET_BACKEND=vault`, `VAULT_ADDR`, `SMTP_SECURE_STORAGE_READY=1`, `SMTP_SECURE_STORAGE_REVISION` equal to `HAMSU_DEPLOYED_REVISION` (or `GIT_COMMIT`), and `SMTP_SECURE_STORAGE_EVIDENCE` as a reviewed GitHub Actions/issue URL for this repo **or** `/opt/hamsu/var/smtp-readiness/*.md`. Arbitrary non-empty evidence text is rejected. Enable via `infra/scripts/vault-smtp-dev-enable-ready.sh` after verify. |
| Version upgrade (D-332) | Before a server gets a new Vault version: make a recovery set, verify its integrity and an isolated restore of it, and keep the earlier sets. The former image alone is not a way back. A release fetches the Vault images before its first change: up to three attempts within eight minutes in all, then a check of the exact digest. The restart script stops with an error, and changes no key file, when the image, the key file or the store is missing, when Vault does not accept its key, or when it runs another version than the pinned one. After the start check that every Vault Agent renders its files. |
| Rotation | Admin replaces password (synthetic in dev) → Vault KV new version → Agent refreshes file → identity uses new value without password in DB/Compose/.env/logs. |
| Sealed / unreachable | Mail send fails closed when `SMTP_PASSWORD_FILE` empty/missing. **No** silent env fallback on Vault path. Any in-memory nodemailer transport is process-local and dies on restart; do not claim a durable cache window unless measured and Decision-recorded. **Planned / NOT VERIFIED** until seal drill evidence on [#3](https://github.com/Robin-Process-Co/Hamsu/issues/3). |
| Shared host risk | Vault on the same Docker host as apps: host reboot seals Vault and stops mail until unseal; disk compromise can expose Agent tokens and rendered files. |
| Backup / restore | File storage: consistent volume snapshot while sealed/idle; test restore on a second lab container. Raft snapshot commands do **not** apply to file backend. |
| Rollback | Stop Agent; remount `infra/secrets/smtp_password`; clear Vault-backed env flags; confirm no dual Vault+env password active. |
| Real credentials | Separate owner approval after [#3](https://github.com/Robin-Process-Co/Hamsu/issues/3) acceptance. Never paste secrets into chat, tickets, screenshots, or CI. |
| Isolated synthetic lab | `infra/vault/lab/` + workflow `vault-smtp-lab.yml` (Vault -dev + Mailpit). Evidence [49271483536](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49271483536) @ `83c34ce`. **Lab PASS** only — distinct from development-host verification. |
| Host scripts | `vault-smtp-dev-bootstrap.sh`, `vault-smtp-dev-verify.sh`, `vault-smtp-dev-enable-ready.sh`, `vault-smtp-dev-rollback.sh`, `vault-smtp-dev-mailpit-smoke.sh`, `vault-smtp-admin-ui-verify-check.sh` under `infra/scripts/`. |
| Deploy preserves the saved password (2026-12-22) | Every `deploy-vps` run executes these scripts. `vault-smtp-dev-bootstrap.sh` seeds the synthetic value **only** when `secret/dev/main/smtp` has no metadata. `vault-smtp-dev-verify.sh` reads the secret without writing it and checks the mail code of the running identity-service image, so the host needs no Node.js packages; and `vault-smtp-dev-mailpit-smoke.sh` uses a temporary settings overlay and never touches `infra/runtime/smtp/settings.json`. `infra/scripts/vault-smtp-dev-preserve.test.sh` runs in CI. **Incident (2026-12-21):** before this change, each deploy wrote the synthetic value over the password an operator had saved in Admin, so the provider answered 535 and sign-in codes were not sent. Restoring the earlier KV version (`vault kv rollback`) or saving the password again in Admin is an owner-authorized operational step. |
| Evidence layers | **Host verify** (`/opt/hamsu/var/smtp-readiness/dev-host-verify.md`) + matching `SMTP_SECURE_STORAGE_READY=1` / revision opens the Admin credential gate only. **Admin UI verify** (`dev-admin-ui-smtp-verify.md` via `vault-smtp-admin-ui-verify-check.sh`) requires authenticated save + test-email + controlled sink **receipt**. Transport acceptance alone is not sink receipt; neither is registration OTP proof. |
| Vault image Trivy | The official `hashicorp/vault:2.2.3@sha256:e72199e73da8a01306465791ab879b7793136c05c02cac6ed991b6ef3f621820`, whose digest the private copy shares, scanned on the strict path without an exception: any fixable finding fails CI. Daily check: `vault-d132-monitor.yml`. |

#### 1.2.4 notification-service secrets (D-122, architecture §8.4)

`notification-service` has no SMTP password in `docker-compose.dev.yml`. Both of its secrets come from Vault through `vault-agent-notification`, in a volume that only this pair mounts (read-only in the service).

| Topic | Procedure / contract |
|---|---|
| Provision | `bash infra/scripts/notification-vault-provision.sh` on the authorized host; `deploy-vps` runs it on every deployment, because the bootstrap removes every Vault container. Idempotent; prints outcomes only. |
| Access | AppRole `notification-runtime`, policy `notification-runtime-read`: read on `secret/dev/main/smtp` and `secret/dev/main/notification-contact-keys`, nothing else. Tokens last 15 min, 1 h at most. Its files are in `var/vault/approle-notification/`, outside `var/vault/approle/`, which other containers mount whole. |
| SMTP password | Written only in Admin (D-128). A replaced value reaches the service in about a minute, without a restart. |
| Contact keyring | `CONTACT_KEYS_FILE` JSON: `active`, `keys`, `index`. Created once with check-and-set on version 0. **Losing it makes stored contacts unreadable**, so a tested Vault backup (§1.2.3) comes before the first real contact is stored. |
| Rotate a contact key | `--rotate-contact-key` adds a key and makes it active. Older keys stay, so stored values remain readable. `index` never changes, because duplicate detection depends on it. |
| Rotate the AppRole secret ID | `--rotate-secret-id` issues a new one, restarts the Agent and destroys every earlier one. |
| Vault sealed or stopped | The rendered files stay, so the last value remains in use. After a first start against a sealed Vault there are no files: the service has neither password nor keys and sends nothing. Unseal; the Agent recovers by itself. |
| Old plaintext file | `--legacy-report` compares `infra/secrets/smtp_password` with Vault and prints one state: `absent_or_empty`, `placeholder`, `same_as_vault` or `differs_from_vault`. It changes nothing. `same_as_vault` means that the live password also lies on disk in plaintext: replace it in Admin first, check a sign-in code, then clear the file with owner authorization. |
| Evidence | Workflow `vault-smtp-lab`, job `notification-secrets`: the deployed Compose files, policy, Agent and script against a file-backed Vault, with synthetic values. It does not prove the development host. |

This delivers secrets only. It does not activate email delivery by `notification-service`.

**Shared runtime secrets.** `infra/scripts/runtime-secrets.py` runs in every release, in the steps `--repair`, `--prepare`, `--clients`, `--finish` and `--verify`. It replaces a secret of its list in `.env` that is short, published with this repository, revoked or used twice, and makes PostgreSQL, Redis, the broker, the edge, both Keycloak administrators and the Keycloak clients follow `.env`. Before a change it needs the backup of the same release and keeps an encrypted copy of the settings. `--verify` changes nothing. What was done, why a step failed and every result of `--verify` stand in `var/backups/runtime-secrets.txt`, which only root can read; the public log has PASS or FAIL. The last lines of that file need a person to judge them: a client counts as known if its name stands in the repository, and only managers who hold a role themselves are counted, not those with rights through a group or another role. After a replacement everybody may have to sign in again, and a release that replaces a database or broker password interrupts the services for the minutes until each is started again.

If a release ends early after `--prepare`, start it again: every step completes what the one before left. This also holds for `an identity provider did not accept its administrator`, which can follow a replaced database: the server drops its old connections within minutes, and the prepared password is kept. If that is not possible, use both Compose files (`HAMSU_DEPLOYED_REVISION` stays as it is in `.env`):

1. `bash infra/scripts/predeploy-backup.sh`, because a replacement needs a backup of the last three hours; then `python3 infra/scripts/runtime-secrets.py --prepare`, then `bash infra/scripts/broker-provision.sh`
2. `up -d --force-recreate --no-deps keycloak keycloak-admin` (a server that stays up keeps its connections to a replaced database), then `runtime-secrets.py --clients`
3. `up -d --no-deps` for identity, opportunity, notification, audit and config service, then `up -d --force-recreate --no-deps edge-proxy`
4. `runtime-secrets.py --finish`, then `--verify`

The financial services stay stopped until a complete release (§1.15). A password that a Keycloak server is about to get stands in `.env` under its name with `_NEXT`; never remove such a line by hand.

#### 1.2.5 Private file store (D-086, D-148)

| Topic | Procedure / contract |
|---|---|
| Provision | `bash infra/scripts/file-store-provision.sh` on the authorized host; `deploy-vps` runs it on every deployment, after the release is complete. Idempotent; prints outcomes only. It starts the store (`minio`), its door (`files`) and makes one private bucket per consumer: `market-documents` for `opportunity-service`, `identity-evidence` for `identity-service`. |
| Who reaches it | Consumers use `http://files:9000`. The store is on `files-net` with its door only and has no way out; its internal ports know no identity, so nothing else may join that network. |
| Credentials | `secret/files/market-documents`, created once: the S3 secret and the link key of `opportunity-service`. `secret/files/identity-evidence`, created once: the S3 secret of `identity-service`; it has no link key, because no route gives out an identity document. AppRole `files`, policy `files-read`. `vault-agent-files` writes them into one volume per reader; the environment of no container holds them. A consumer can read and write its own bucket, and cannot make a bucket. |
| Uploads | Closed. Without a virus scanner (`CLAMAV_HOST`) `opportunity-service` and `identity-service` (passport image) refuse every file with `DOCUMENT_STORAGE_UNAVAILABLE`. |
| Before a scanner is configured for `identity-service` | Each point needs evidence: 1. a limit per sender at the edge for the upload routes; behind the CDN the edge sees the address of the CDN, so the address of the visitor must first be taken from a source that a visitor cannot set; 2. a real write and read by `identity-service` on the host; 3. a real scanner with a harmless test file, and what happens when it is not reachable; 4. the owner's decision on who may open an image, and the form that asks for it; 5. a report of the files with `scan_status` `lost`; nothing deletes them. |
| Backup | A recovery set copies the volume `minio-data`; from the first start on, the store has to run while a set is made. |
| Partial failure | `FILE_STORE=FAILED` fails the job after the release is complete: every service runs the new revision, and nothing depends on the store while uploads are closed. The line `file_store: FAIL` before it names the step. Remove the cause and run the script again; it continues where it stopped, creates the credentials only if there are none, and keeps the files. If the credentials are reported as unreadable or empty, restore that Vault entry; do not create a new one, because issued links and the store depend on it. |
| Roll-back | Stop and remove the three containers `files`, `minio` and `vault-agent-files` (`docker compose … rm -sf files minio vault-agent-files`). Keep the volumes `minio-data`, `hamsu-files-store`, `hamsu-files-market` and `hamsu-files-identity` and the Vault entries. If the release is rolled back to a revision without this section, check afterwards that no `minio` container runs: the older definition starts the store without identities and must not be used on this volume. Going forward again is a normal release. An `identity-service` from before `V20` takes a `verification_document` with `scan_status` `receiving` or `lost` for an image: it asks that person for no other file and scans none. It does no harm while uploads are closed; before they are open under such a revision, list these rows and go forward again instead of changing them. |

#### 1.2.6 Malware scanner of uploaded files

**State: built, not started.** `malware-scanner` (ClamAV `clamd`) and `malware-signatures` (`freshclam`) are in `docker-compose.dev.yml`, each behind its own profile, so no release starts them. No service names the scanner, so every upload is refused.

| Point | Rule |
|---|---|
| Isolation | The scanner is on `scan-net`, which has no way out. It runs without root and without capabilities, on a read-only file system, and publishes no port |
| Signatures | Only `malware-signatures` reaches the internet, at the official address. It sees no file. A refusal by the provider is final: no mirror and no other source without an owner decision |
| Verdict | `clean` only on clamd's plain OK. Found, or not readable within the limits: `infected`. No answer, or signatures older than `CLAMAV_MAX_SIGNATURE_AGE_HOURS`: no verdict, the file stays in quarantine and is tried again |
| Settings of a service | `CLAMAV_HOST=malware-scanner`, `CLAMAV_PORT` (3310 when unset), `CLAMAV_MAX_SIGNATURE_AGE_HOURS`. Without all of them neither `identity-service` nor `opportunity-service` accepts a file; the age has no default. Decided value: 72 hours (technical determination of 2026-12-30) |
| What an operator sees | Admin Panel, `/system/malware-scanner` (`system_monitoring:view`): condition of the scanner, age of the signatures, identity files per state |
| Memory | Limit 4 GB for the scanner and 2 GB for the signatures. Loading new signatures blocks scans for a moment instead of doubling the memory |

**Opening uploads** is a change of its own, after an owner decision for the host: 1. the signature age set to the decided 72 hours; 2. `malware-signatures` has fetched the signatures on that host; 3. the scanner is healthy; 4. a limit per sender at the edge; 5. the services join `scan-net` and get the settings; 6. a test file is found and a plain file passes.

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

**Names (D-135 and D-143, amendments 2026-12-26).** The development server is `fr.app-hamsu.com` (Main) and `fr.norvex407.site` (Admin). `app-hamsu.com` and `norvex407.site` belong to Test/Stage and are refused here like any unknown name. The approved names stand in `infra/nginx/main-public.env` and `admin-public.env`. In this section and §1.7, commands and expected results use the names of the development server; the entries headed "Executed" keep the names of their time.

**Authorized development path:** Admin is published on a **separate HTTPS hostname** via edge-proxy (`443`) with Let's Encrypt certificates (`infra/scripts/admin-public-tls-dev.sh`). The canonical Admin URL is **`https://fr.norvex407.site/`** (D-143), recorded in `infra/nginx/admin-public.env`. The earlier development hostname `admin.149-33-57-212.sslip.io` is retired and is refused without a redirect (D-143 amendment, 2026-12-24). The main application’s canonical host is `fr.app-hamsu.com` (D-135, §1.7). The server IP and every other name are refused over HTTP and HTTPS. Admin application containers stay on the Docker network; port **3100** is **not** required on the public interface.

Set `ADMIN_PANEL_ORIGIN` / `ADMIN_PUBLIC_URL` to the HTTPS origin and `ADMIN_COOKIE_SECURE=true` so session cookies use the `Secure` attribute. Login posts to same-origin Admin APIs; the Admin IdP remains server-side.

**Never** enter Admin passwords or SMTP credentials over plain HTTP. HTTP requests to the Admin hostname redirect to HTTPS.

#### Owner browser steps

1. Open `https://fr.norvex407.site/login` (the recorded `ADMIN_PUBLIC_URL` + `/login`). Prefer a normal desktop browser (Edge/Chrome/Firefox); some embedded browsers do not persist HttpOnly Secure cookies needed for the TOTP step-up ticket.
2. Complete Super Admin password + mandatory TOTP (and any remaining setup) **in the browser**. Never paste secrets into chat, CI, or tickets. Step 1 validates the password against Admin IdP via the dedicated password-check client/flow (no OTP); only after IdP acceptance does the panel set a short-lived HttpOnly challenge cookie (`hamsu_admin_login_challenge`) and advance to TOTP. An incorrect password must stay on the credentials step with a generic Persian error and must not set a valid challenge cookie. The TOTP step submits **only** that cookie + the code (HttpOnly; not readable from JavaScript). Empty TOTP posts must return a validation error, not a silent `require_totp` success. Persian/Arabic-Indic digits are normalized to ASCII before validation; codes are strings (leading zeros preserved) and must never appear in logs. Missing/expired/consumed challenge messages are distinct from invalid username/password. After TOTP acceptance the UI confirms `/api/auth/me` before navigating to the shell.
3. Navigate **ارتباطات → تنظیمات ایمیل** (`/communications/providers/smtp`; labels per [admin-menu.md](admin-menu.md) §3.1, 2026-12-21 amendment). Confirm the page does **not** show “Secure SMTP storage is not ready.”
4. **Synthetic check (before real credentials):** with the controlled sink `hamsu-admin-smtp-sink` on the Docker backend network, save host `hamsu-admin-smtp-sink`, port `1025`, a synthetic non-production username/from, and a synthetic password; leave the password field empty on a follow-up GET/reload to confirm write-only behavior; send test-email to `smtp-ui-verify@hamsu.test`. UI success text means **transport acceptance** only until host Mailpit API shows the message (run `infra/scripts/vault-smtp-admin-ui-verify-check.sh` on the VPS). The Admin test-email control shows **Sending…** while in flight, returns a **reference id**, and surfaces distinct Persian errors for auth / connection / timeout / Vault-unavailable — never raw provider text or credentials. Confirm the Admin container can reach the SMTP host:port (egress/DNS); a timed-out TCP path yields connection/timeout failure even when Vault password render is healthy.
5. After Admin UI verify evidence exists, remove the ephemeral sink, clear temporary non-secret overlay settings if used, and enter **real** SMTP settings/password only in this page. Saving real settings must not return or display the password. Registration email E2E remains a separate owner-requested step.

#### Retained SSH tunnel (optional / break-glass)

`127.0.0.1:3100` remains published for tunnel tooling (`scripts/admin-ssh-tunnel.ps1`) for restricted or future production access. Tunnel is **not** a prerequisite for development Admin use once HTTPS is live.

#### Admin domain `fr.norvex407.site` (D-143)

`admin-public-tls-dev.sh` runs the shared TLS implementation (`main-public-tls-dev.sh`) with `TLS_PROFILE=admin`. It has the same `check`, `prepare` and `issue` modes and the same authoritative DNS, AA-flag, AAAA and parent-CAA checks, backup, `nginx -t` gate and rollback as §1.7. It uses the hardened `hamsu/certbot:5.12.1` image, `--cert-name fr.norvex407.site` and the shared lock. It never recreates `edge-proxy` or `admin-panel` and never touches the Main certificate or Main files.

- `prepare` renders the HTTP server for `fr.norvex407.site` (ACME, GET/HEAD redirect to HTTPS, `403` for any other method). It keeps the working Admin HTTPS server.
- `issue` issues `fr.norvex407.site` only. It renders the Admin HTTPS server, then writes `ADMIN_PUBLIC_HOST`, `ADMIN_PUBLIC_URL`, `ADMIN_PANEL_ORIGIN` and `ADMIN_COOKIE_SECURE=true` to `.env`. It runs a scoped renewal dry-run and installs the shared renewal schedule (§1.7).
- After `issue`, recreate admin-panel alone so it reads the new origin: `docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml up -d --no-deps --no-build --pull never --force-recreate admin-panel`. Confirm the image ID, mounts, ports and networks are unchanged.
- `refresh` renders the HTTP and HTTPS servers again from the templates, for the canonical name only, behind `nginx -t` with rollback. It removes a retired name left by an earlier rendering. The deploy workflow runs it for both planes. Certificate files are not touched.

No Keycloak realm or client change is needed, because Admin sign-in is a server-side call to the Admin IdP. Super Admin credentials, TOTP and RBAC are not touched.

**Executed 2026-12-20.** Authoritative `d.ns.arvancdn.ir` and `q.ns.arvancdn.ir` answered A `149.33.57.212` with the AA flag. There was no AAAA. There was no CAA at `norvex407.site` or `site`, and Google and Cloudflare agreed. The responses carried no CDN proxy headers. An exact-content ACME probe passed from the VPS and from outside, with plain nginx headers, then was removed and returned `404`. HTTP-01 issued `norvex407.site` (Let's Encrypt YE1, 2026-12-20 to 2027-03-20, SAN `norvex407.site` only). admin-panel alone was recreated from image `sha256:048b13fb…`, and no other container changed. The Main certificate fingerprint was unchanged. Backups are `/opt/hamsu/var/backups/admin-tls-20261220T175457Z` (old Admin templates and scripts, `edge.conf`, `var/nginx/hamsu`, `.env`, the old cron file, the admin-panel image ID) and the `edge-20261220T1755*` directories written by the script. After external acceptance, `legacy-redirect` ran. The sslip Admin host now answers GET with `301` to the same path on `norvex407.site` without the query string, and POST with `403`. It keeps its certificate (fingerprint unchanged). The renewal schedule replaced the main-only cron. Both scoped dry-runs passed, and a no-change run renewed nothing and did not reload the edge.

**Hostname retirement (D-143 amendment, 2026-12-24).** Prepared in the repository; not deployed. The redirect described above stays live until an authorized deployment. After it, check from outside the server:

| Check | Expected |
|---|---|
| `https://fr.app-hamsu.com/`, `https://fr.norvex407.site/login` | `200` |
| `http://` and `https://` of `admin.149-33-57-212.sslip.io`, `app.149-33-57-212.sslip.io`, `149.33.57.212`, `app-hamsu.com` and `norvex407.site` (sent to this server), and an unknown `Host` | No HTTP answer; TLS handshake refused; no `Location` |
| `fr.norvex407.site` as `Host` on a TLS connection opened for `fr.app-hamsu.com` | `421` |
| `/api/v1/auth/session` with `Origin: https://example.com` | `403`, no `Access-Control-Allow-Origin` |
| `https://fr.norvex407.site/login` headers | CSP with `frame-ancestors 'none'`, `X-Frame-Options: DENY` |
| `https://fr.app-hamsu.com/` headers | The same two; paths under `/realms/` and `/resources/` keep the rules of the identity provider |
| Scoped renewal dry-run for both names | Pass |

**Framing on Main, assessment of 2026-12-25.**

- Purpose: a page inside a frame of another site can be covered, so that a signed-in user presses something they do not see. Session cookies are `SameSite=Lax`, which limits this from other sites, but is not a rule about framing. The header states the rule directly, as Admin does.
- Scope: every Main response from the edge, refused requests included. Only framing is restricted. Scripts, styles, forms and connections keep their behaviour, and a wider policy would be a separate change with its own test.
- Compatibility: no Main page shows itself or another page in a frame.
- Identity provider: `/realms/` and `/resources/` get no header from the edge. Two different rules on one response would let the stricter one win and could stop a sign-in step. The edge neither adds to nor removes from the identity provider's own security headers.
- Not covered: this does not replace the origin check, the CSRF token or `SameSite`.
- Acceptance: CI proves the headers on the real edge image. After a release, the row above and a real sign-in page are checked on the public name.

CI runs the same rules on the real edge and Kong images: `infra/scripts/edge-hostname.integration.sh`. To roll back, restore `edge.conf` and `var/nginx/hamsu` from the backup that `refresh` wrote, run `nginx -t`, and reload.

The live realms keep any redirect URI that an earlier import created. Compare the `hamsu-admin-panel` and Main clients with the realm files before you remove an entry; that change needs its own authorization.

**Rollback (Admin only).** Restore `var/nginx/hamsu/admin-http.conf` and `admin-https.conf` from the backup, run `nginx -t`, and reload `edge-proxy`. Restore the four Admin keys in `.env` from the backup, then recreate admin-panel alone with the command above. Restore the old Admin templates and scripts from `infra-nginx/` and `infra-scripts/` in the backup if needed. Keep `var/certbot/conf`, including both Admin certificates and the Main certificate. Leave Main files, the Main certificate, the renewal schedule and identity-service alone.

### 1.7 Main application domain (D-135)

**Canonical URL:** `https://fr.app-hamsu.com/` at the domain root. No `/dev` path. Admin has its own hostname and certificate (§1.6, D-143). `HAMSU_APP_ENV` stays `development`.

**Plane isolation.** `infra/nginx/edge.conf` has an HTTPS `default_server` with `ssl_reject_handshake on` and no certificate. Admin is selected only by its own `server_name`. `fr.app-hamsu.com` has no HTTPS server until `main-public-tls-dev.sh issue` renders one, so that name cannot receive Admin content before or during certificate provisioning. The server IP and unknown names get no answer on port 80 (D-143 amendment). The edge proxies only `/api/v1/` to Kong.

**Script:** `infra/scripts/main-public-tls-dev.sh`

| Subcommand | Effect |
|---|---|
| `check` | Authoritative A on every NS. `NOERROR` counts only when the AA flag is set. Referrals, non-authoritative answers, and truncated answers fail closed. AAAA and CAA lookups must succeed. CAA `issue` parameters (`validationmethods`, `accounturi`) and unknown critical properties are enforced. `issuewild` alone does not reject the non-wildcard name. No nginx change and no certbot. |
| `prepare` | Backup, render HTTP, and keep a healthy main HTTPS server in place. Install the disabled stub only when no main certificate is active. `nginx -t`, then reload. No certbot. |
| `issue` | Stops unless every authoritative nameserver returns exactly the approved IPv4, AAAA and CAA lookups succeed, and CAA confirms HTTP-01 for the non-wildcard name. A result of `unresolved` is not treated as permission. A healthy HTTPS server stays up through issuance. If reload of a new server fails, the previous server file is restored and the backup directory is kept. If environment or cron setup fails after a verified reload, HTTPS stays up, the previous environment and cron are restored, and the command prints `RECOVERABLE` with the backup path. Renewal is `--cert-name fr.app-hamsu.com` only. |
| `ensure` | For a release: does nothing if the approved name has its certificate, its server and its origin settings, and runs `issue` otherwise. |

`check` is the default. Do not run `issue` while authoritative DNS is elsewhere.

**Address files.** `infra/scripts/compose-files.sh main` and `admin` name the file of the host's environment (§1.1a): `main-public.env` and `admin-public.env` on a development host, `main-public.stage.env` and `admin-public.stage.env` on a stage host. Production has none, so every step stops there. A file gives the name and either the address of the server (`*_PUBLIC_IPV4`) or the CDN in front of it (`*_PUBLIC_CDN`), never both.

**Behind a CDN (Test/Stage).** Tested with fixtures and with the edge image; not yet run on a server.

- `check` requires that every authoritative address belongs to the CDN networks in `infra/nginx/cdn-<name>.txt`. That does not show that the CDN leads to this server; the certificate does, because it is issued only if the request for its test file arrives here through the CDN.
- Every rendering also writes `cdn-source.conf` and `cdn-only.conf` to `var/nginx/hamsu`. With them the edge closes a connection from outside the CDN networks without an answer, takes the client address from `X-Real-IP`, and sends `Cache-Control: private, no-store` for an answer that has no storage rule of its own or one for shared caches (`s-maxage`, which the application sets on prerendered pages). The server files name `cdn-only.conf` without a star: if it is missing, nginx does not start or reload.
- Requests that send a code are limited per client address in `main-https.conf.template` (registration document §5.2). Behind a CDN this needs the address that it states; without it all visitors would share one limit.
- Limits: the TLS handshake still completes for everybody, so a scan that asks for the name sees the certificate and finds the server. The networks belong to all customers of the CDN, so they show that a request came through the CDN, not through our account.
- Measured on 2026-12-27 through ArvanCloud with a probe page: it replaces `X-Real-IP` even if the client sends its own; it asks the server for the public name in TLS; it decides by the ending of the path. It stored `.js`, `.css`, `.pdf`, `.png` and `.jar` even if the answer said `private, no-store`, also for a request with an `Authorization` header. It did not store pages, an ending in the query, `404` or `302`, an answer that sets a cookie, or a request that carries one. The edge therefore answers `404` to every path that ends like a file, except the public files of the applications (`/_next/`, `/brand/`, `/locales/`, `/marketing/`, `/resources/`, the icons and `robots.txt`). A new public file outside these needs an entry in `render_source`. Storing should also be switched off, or bound to the headers of the server, in the panel of the CDN for both names; repeat the measurement after a change there.
- For the first certificate the CDN must pass `http://<name>/.well-known/acme-challenge/` on as HTTP. If its panel redirects HTTP to HTTPS, switch that off until the certificate exists: nothing listens on 443 before.
- When the CDN announces a new network, add it to the file and release before the CDN uses it. Until then requests from it get no answer.

**First certificate of a host.** The edge cannot start before the applications exist, so `issue` lets certbot answer on port 80 itself when the host has no edge container. It then writes the server files, the settings and the schedule. The edge tests the files when it starts; `refresh`, later in the release, tests and loads them again. Renewal uses the running edge and is first tried by the schedule. `settings` writes only the origin settings to `.env`; the first start (§1.1b) uses it.

The nameservers are those of the zone that holds the name: an empty NS answer goes one level up, and a failed lookup or a name that does not exist stops the check.

The CAA preflight queries the requested hostname on every authoritative nameserver. When that set is empty, it climbs to each parent zone through the host resolver (RFC 8659 §3) and uses the nearest ancestor that has a CAA set. A lookup error at any level fails closed. Records that are present are still checked for `issue`, `issuewild`, `validationmethods`, `accounturi`, and unknown critical properties.

**Change of a public name.** Point the name at the server, put it in the public address file, and release. Before anything is built or changed, `deploy-vps` runs `check` for both planes and then `ensure` for both. A name that does not point at the server ends the release with nothing changed. A refused certificate ends it with the services unchanged, but a name that was settled before it stays settled; the next release continues from there. Then:

- The former name is refused from that moment. Its certificate stays on disk, and its renewal line is gone from the schedule.
- The frontend is built with the new origin. identity-service sets the redirect, web origin and sign-out address of the Keycloak Main client to it when it starts. Users sign in again, because cookies and the token issuer belong to the name.
- A revision from before the change carries the former name in its public address files and cannot be released any more. To undo a release, revert on `main` and keep the two address files.

**Certbot image (D-132).** The main script and its cron use the local image `hamsu/certbot:5.12.1`, built from `infra/docker/certbot/Dockerfile`. That file pins the official `certbot/certbot:v5.12.1` index digest and adds `apk upgrade`. It removes `pip`, `uv` and `uvx`, which certbot does not use at runtime. `issue` builds the image when it is missing and never pulls a floating tag. The scan record is in `infra/security/IMAGE_PINS.md`. CI scans the same build in `dependency-security`. Since D-143 the Admin script uses the same image; the old v5.11.0 Admin pin is no longer used.

**Renewal and monitoring (D-143).** `/etc/cron.d/hamsu-certbot` is the only certificate schedule. It replaces `/etc/cron.d/hamsu-main-certbot`, which reloaded the edge on every run. Times are UTC (the host timezone is `Etc/UTC`):

| Time (UTC) | Command |
|---|---|
| 03:17, 15:17 | `infra/scripts/certbot-renewal.sh renew fr.app-hamsu.com` |
| 03:47, 15:47 | `infra/scripts/certbot-renewal.sh renew fr.norvex407.site` |
| 06:07 | `infra/scripts/certbot-renewal.sh monitor` |

- `renew <name>` accepts only names from the two address files of the environment. It takes the shared lock, waiting up to 15 minutes; if the lock is still busy it logs a skip and the next run retries. It runs certbot `renew --cert-name <name>` with normal eligibility and no forced renewal. certbot gets only the webroot and certificate store mounts, with no Docker socket.
- The edge is reloaded only when the certificate fingerprint on disk changed. A marker `var/certbot/<name>.reload-pending` is written first. The reload runs only after `nginx -t` passes. The marker is cleared only when the served certificate matches the disk. A failed `nginx -t`, reload or served check leaves the marker for the next run.
- A failed renewal keeps the current certificate and writes `var/certbot/<name>.last-failure`.
- `monitor` checks every approved name. It reports days left (bands `WARN_30D`, `WARN_14D`, `WARN_7D`, `CRITICAL_3D`, `EXPIRED`), served versus disk fingerprint, served chain validity, a pending reload, the last failure, and a missing schedule line. It only logs: syslog tag `hamsu-certbot` (`journalctl -t hamsu-certbot`). It sends no email or SMS.
- The sslip Main and Admin certificates are not on the schedule, are not renewed and, after the D-143 amendment is deployed, are served to no one. Deleting their files needs owner approval.
- Fixture tests: `infra/scripts/certbot-renewal.test.sh` (no network, no Docker, no ACME) and `main-public-tls-dev.test.sh`. CI runs both.

**Executed 2026-12-20.** Authoritative `d.ns.arvancdn.ir` and `q.ns.arvancdn.ir` answered A `149.33.57.212` with the AA flag. There was no AAAA record and no CAA at the name or at `com`. The edge was prepared, and an external probe confirmed the exact content of a temporary ACME file, which was then removed. HTTP-01 issued `app-hamsu.com` (Let's Encrypt YE2, valid 2026-12-20 to 2027-03-20, SAN `app-hamsu.com` only). The renewal dry-run passed and `/etc/cron.d/hamsu-main-certbot` was installed. identity-service alone was recreated from its existing image. On startup it set the Keycloak main client redirect to `https://app-hamsu.com/api/v1/auth/oidc/callback`, set web origin, root and base URL to `https://app-hamsu.com`, set the post-logout URI to `https://app-hamsu.com/auth/login`, and kept PKCE S256. The sslip development HTTPS server stays in `main-https.conf` for transition. Sign-in on it no longer works, because the client accepts only the canonical redirect. The Admin certificate fingerprint was unchanged. Backups are under `/opt/hamsu/var/backups/edge-08j-20261220T170333Z` (also `kc-client.json` with the secret removed) and the `edge-2026122*` directories written by the script.

The `127.0.0.1:3100` Admin break-glass returned a connection reset on 2026-12-20. Its server block is identical to the pre-change backup. Nginx listens on the container loopback, while Docker publishes host `127.0.0.1:3100` to the container interface. This is a pre-existing gap and was not changed here.

**Staged cutover (after the owner points DNS at 149.33.57.212):**

1. `check` shows every authoritative A equal to this server, no conflicting AAAA, and CAA empty or permitting `letsencrypt.org`.
2. Confirm the backup directory from `prepare` still contains the previous `edge.conf` and `var/nginx/hamsu`.
3. `nginx -t`, then reload. Confirm ACME `/.well-known/acme-challenge/` on `fr.app-hamsu.com` returns a file or 404 from that vhost, not an Admin page.
4. `issue` runs certbot for `fr.app-hamsu.com` only, renders the HTTPS server, `nginx -t`, then reload.
5. Confirm the certificate chain, HTTP 301 preserving path and query, homepage, a static asset, an existing route, and `/api/v1/` through Kong. Confirm SNI for the Admin hostname still returns `X-Hamsu-Plane: admin`.
6. Propagate env into the running identity container only in this window: `docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml up -d --force-recreate --no-deps identity-service`. Do not recreate Admin, Keycloak, or Kong unless `/api/v1/` fails because Kong kept an old identity address; in that case reload Kong and retest. Do not change `HAMSU_APP_ENV`.
7. `certbot renew --cert-name fr.app-hamsu.com --dry-run` must succeed. The schedule is `/etc/cron.d/hamsu-certbot` (see "Renewal and monitoring" above). It renews each certificate only by its own name under the shared lock, and reloads the edge only after a real renewal and a passing `nginx -t`.

**Rollback.** Restore the backed-up `edge.conf` and `var/nginx/hamsu`, run `nginx -t`, and reload `edge-proxy`. Restore the schedule file from the backup (`cron` or `legacy-cron`) if this run changed it. Leave `var/certbot/conf` in place, including the Admin certificate. Restore `.env` from the backup if `issue` changed it, then recreate identity-service with both Compose files and `--no-deps --no-build`. Its startup returns the Keycloak main client to the restored origin. DNS rollback is a registrar change back to the previous A record; do not do that from this repository. Do not remove the Admin server blocks.

### 1.8 Published service ports (inspection, not applied)

The integration Compose file no longer publishes database, cache, broker, object-storage, Keycloak, Kong, or service ports. The shared VPS keeps the previously published bindings until an owner-authorized maintenance window recreates those containers. Isolated tests may use the unpublished Compose file. This section still describes the live host until that window.

On 2026-12-17 the host firewall (`ufw`) was inactive, `INPUT` policy was `ACCEPT`, and Docker published these ports on `0.0.0.0` and `[::]`: 80, 443, 5432, 5433, 5672, 6379, 8000, 8001, 8080, 8081, 9000, 9333, 15672, and 3001–3007. `127.0.0.1` only: 3100 (Admin break-glass), 8200 (Vault), 11025 and 18025.

Ports **80** and **443** are the public edge and must stay. Everything else is reachable on the Docker network and does not need a host binding for the application. Kong Admin **8001**, identity-service **3001**, and both Keycloak ports **8080** and **8081** must not be public. The same applies to Postgres, Redis, RabbitMQ, its management UI, object storage, and service ports 3002–3007.

Closing them means changing Compose `ports:` to no host publish (or `127.0.0.1` only where an operator tunnel is required) and recreating those containers. Nginx resolves `kong` and `frontend` when it starts, and Kong resolves service names when it starts. A recreate changes container addresses, so the edge and Kong must be reloaded after the new containers are healthy. That interrupts Admin and main sign-in paths. It is a separate maintenance window and is not part of the DNS cutover. This change does not edit those bindings.

### 1.9 Network hardening plan (not applied)

This plan is the authorized review of the published ports. It does not change the live host, Compose bindings, volumes, or data. Provider firewall rules were not readable from this environment, so they remain an unknown in front of the host. On 2026-12-17 the host `ufw` was inactive, `INPUT` was `ACCEPT`, `DOCKER-USER` had no extra drop rules, and Docker published the same ports on IPv4 `0.0.0.0` and IPv6 `[::]`.

**Target.** Public web traffic stays on 80 and 443 only. Port 80 keeps ACME and the approved redirects. Admin break-glass stays `127.0.0.1:3100`. Vault stays `127.0.0.1:8200`. SSH on 22 stays the operator path and is not a Compose port. Databases, Redis, RabbitMQ and its management UI, object-storage ports, Kong Admin `8001`, direct microservice ports, and both Keycloak ports lose their host publishes. Those processes stay on the Docker bridge networks. No public Keycloak route is approved; the edge does not proxy it.

**1. Port mapping**

| Port | Now | After the approved window |
|---|---|---|
| 80, 443 | public v4 and v6 | unchanged public edge |
| 3100 | `127.0.0.1` only | unchanged Admin break-glass |
| 8200, 11025, 18025 | `127.0.0.1` only | unchanged |
| 22 | host sshd | unchanged; not part of Compose |
| 5432, 5433 | public | no host publish; volumes `pg-identity-data`, `pg-admin-data` |
| 6379 | public | no host publish; volume `redis-data` |
| 5672, 15672 | public | no host publish; volume `rabbitmq-data` |
| 9000, 9333 | public | no host publish; volume `minio-data`; reached only through the service `files` (§1.2.5) |
| 8000, 8001 | public | no host publish; Kong file is a bind mount, not a data volume |
| 8080, 8081 | public | no host publish; volumes `keycloak-data`, `keycloak-admin-data` |
| 3001–3007 | public | no host publish; no database volumes on these containers |

**2. Recreation.** Applying the mapping recreates postgres, postgres-admin, redis, rabbitmq, minio, keycloak, keycloak-admin, kong, identity-service, and opportunity, competition, contract, notification, audit, and config services. The edge is reloaded after Kong and the upstreams are healthy, not recreated unless its upstream addresses are stale.

**3. Interruption.** Sign-in, Admin login, and `/api/v1/` stop while those containers restart. The window is measured in minutes if images are already local. Named volumes are not removed, so the data directories come back with the new containers.

**4. Persistence.** Compose volumes listed above outlive container recreate. Do not use `docker compose down -v` or `docker volume rm`. Confirm each volume name still exists before and after the recreate.

**5. Backup.** Take encrypted `pg_dump` backups of the main and Admin databases immediately before the window, and keep the existing daily dump. Do not treat a volume as the only copy during the change.

**6. Order.** Start databases and wait for their health checks, then Redis, RabbitMQ, and object storage, then both Keycloak containers, then identity and the other services, then Kong, then reload the edge and confirm Kong can resolve `identity-service`.

**7. Health.** Use the existing Compose health checks for Postgres, Redis, RabbitMQ, and identity-service. Kong is ready when the edge receives a response from `/api/v1/`. The edge is ready when `nginx -t` succeeds and the Main name and `/login` on the Admin name answer.

**8. Admin regression.** `/login` on the Admin name returns `200` with `X-Hamsu-Plane: admin` and the existing certificate name. `127.0.0.1:3100` still answers only on localhost. An unknown HTTPS name still receives the handshake rejection.

**9. Rollback.** Restore the previous `ports:` entries and recreate the same services in the same order. Do not delete volumes. If the edge cached an old address, reload it after the restored containers are healthy.

**10. Authorization.** This plan needs a separate owner maintenance window. It is not authorized by DNS cutover, and it is not applied by the current branch.

---

### 1.10 Admin runtime provisioning — KYC and marketplace command clients, identity read role (D-141 / D-142 / D-144)

One-time environment step. Afterwards Finnotech onboarding needs Admin configuration only (`/system/external-services/finnotech`); no code change, file edit or rebuild.

0. Since 2026-12-23 `deploy-vps` runs the script on every deployment (idempotent), after the Finnotech store.
1. Prerequisites: the Vault overlay is bootstrapped (§1.2.3), `keycloak-admin` and `postgres` are healthy, and identity has applied its schema through `V9__kyc_kyb_provider_evidence.sql`.
2. Run on the authorized host, from the deployment root:
   `bash infra/scripts/admin-runtime-provision.sh`
   It is idempotent and prints outcomes only:
   - Keycloak `hamsu-admin` client `hamsu-admin-kyc-command`: confidential, client credentials only, audience `hamsu-identity-kyc-command`, 60 s tokens. A fresh realm import already contains it. Keycloak generates the secret. The script pipes it into Vault KV `secret/dev/admin/kyc-command` without printing or storing it on disk.
   - Identity role `hamsu_identity_read` (`infra/postgres/identity-read-role.sql`): `SELECT` on the seventeen tables the Admin directory, KYC queue and Finnotech readiness read, and on six columns of `registration_email_delivery_attempt` for the e-mail delivery report (D-133; not the request identifiers), and on five columns of `synthetic_test_account` for the mark of a test account (D-362; not the reasons or the operators); `default_transaction_read_only`; no write privilege or other table. Its URL goes into Vault KV `secret/dev/admin/identity-read`.
   - Admin database (`admin-database-provision.sh`, D-190): applies `infra/postgres/admin-schema.sql` as the owner, then gives the panel its login `hamsu_admin_runtime`, which cannot change or delete an audit record. Its URL goes into Vault KV `secret/dev/admin/database`; `admin-panel` reads it from a delivered file and never holds the owner's password. A stored password that does not sign in is replaced by the next run. During a release the running panel is replaced only after this step; if the release ends before it, the previous panel keeps working. If the password was replaced and the release ended after that, recreate `admin-panel`.
   - Keycloak `hamsu-admin` client `hamsu-admin-market-command` (owner approval 2026-12-23, same D-141 pattern): confidential, client credentials only, audience `hamsu-marketplace-command`, 60 s tokens, its own secret in Vault KV `secret/dev/admin/market-command`. Admin calls `opportunity-service` and `competition-service` with it on the backend network (`OPPORTUNITY_COMMAND_BASE_URL`, `COMPETITION_COMMAND_BASE_URL`), never through Kong. Both services accept only tokens whose issuer, `azp` and audience match (`ADMIN_OIDC_ISSUER`, `MARKET_COMMAND_CLIENT_ID`, `MARKET_COMMAND_AUDIENCE`). Nothing is shared with the KYC client, and the client grants no permission: every command still needs the operator's catalogue key (D-149), and commands without a key stay refused.
   - Vault policy `admin-runtime-read` and AppRole `admin-runtime`. `vault-agent-admin` renders both values (`0400`) into the `hamsu-admin-runtime-secrets` volume. `admin-panel` reads them through `KYC_COMMAND_CLIENT_SECRET_FILE` and `IDENTITY_DATABASE_READ_URL_FILE`.
3. Restart `admin-panel` once after the first run.
4. Rotation: `--rotate-kyc-secret` or `--rotate-market-secret` regenerates that client's Keycloak secret and updates Vault. `--rotate-read-password` replaces the read-role password. `--rotate-admin-db-password` replaces the panel's own database password. Restart `vault-agent-admin` to re-render immediately; after either database password is replaced restart `admin-panel` as well, because it keeps its connections and the URL it read first.
5. Finnotech credentials themselves are never provisioned here. The owner enters them in Admin, and credential rotation is an Admin save (§1.11).

### 1.11 Finnotech Vault store (D-139 amendment 2026-12-21)

One-time environment step; the `deploy-vps` workflow runs it on every deployment, and it is idempotent. Afterwards the owner manages Finnotech at `/system/external-services/finnotech` with no server step.

1. Run on the authorized host, from the deployment root: `bash infra/scripts/finnotech-vault-provision.sh`. It prints outcomes only:
   - Policies `admin-finnotech-manage`, `identity-finnotech-read`, `identity-finnotech-rotate`, scoped to `FINNOTECH_VAULT_PATH` (default `dev/main/finnotech`).
   - KV metadata for `config` and `tokens`: `cas_required=true`, `max_versions=20`.
   - AppRoles `finnotech-admin` and `finnotech-identity` (15 min tokens, 1 h max). Role and secret IDs go to `var/vault/approle/finnotech-{admin,identity}/` (directories `0700`, files `0600`). An existing secret ID is kept; `--rotate-secret-ids` issues new ones (then recreate `admin-panel` and `identity-service`).
   - Legacy migration: if `infra/runtime/finnotech/{settings.json,client-secret}` exist and Vault has no bundle, the pair is imported, verified and the plaintext removed. If Vault already has a bundle, the script stops and changes nothing.
   - A capability check of both AppRoles.
2. After the first run, recreate `admin-panel` and `identity-service` with both Compose files so they mount the AppRole directories.
3. Verify: after the owner saves, the Admin summary shows «وضعیت اتصال: کامل» and the «تاریخچه تغییرات» tab lists Vault versions with changed field names only.
4. Vault sealed or unreachable: Admin shows a Persian 503 for Finnotech only; identity treats Finnotech as unconfigured and closes the Finnotech-backed steps. Unseal Vault (§1.2.3); no Finnotech re-entry is needed.
5. Restore: Vault data is covered by the Vault backup (§2). A bad save is undone from the Admin history tab (rollback writes a new version).
6. Automatic token refresh stays disabled until the refresh wire path is confirmed (D-139 amendment item 6).

### 1.12 Marketplace database migrations — development (D-084, owner authorization 2026-12-23)

`deploy-vps` runs `infra/scripts/marketplace-flyway-dev.sh` after the identity probes and before it rebuilds the application services. It migrates the `opportunity`, `competition`, `config`, `contract`, `notification` and `audit` databases on the shared Main server with the hardened Flyway image (`infra/docker/flyway`, `IMAGE_PINS.md`), one run per database, from each service's `flyway/sql` (`notification`: V1 to V16, D-173, D-178; forward-only). `config` was added with the configuration platform; whether that database is empty or already has a Flyway history on the host has not been checked, and the rule below stops the deployment if it holds objects without a history.

- Each database must exist and be owned by `hamsu`.
- A database without `flyway_schema_history` must hold no objects; anything else is drift and stops the deployment. A history with a failed row also stops it.
- `validate` runs before `migrate` (pending migrations allowed) and after it (nothing pending). Clean is disabled; the script never issues `baseline`, `repair` or an out-of-order run.
- The password comes from the Compose secret file into the container environment only. Output is one status line per database with the version before and after.
- `V4__catalog_initial_data.sql` seeds units, packaging, delivery bases, categories and template versions. It seeds no products.

The same step applies the migrations of `config`, `contract` and `audit` (`marketplace-flyway-dev.sh` names the six databases `opportunity`, `competition`, `config`, `contract`, `notification` and `audit`). The `audit` database was created with the server and had no migration run before `V2`. Every host-built application image carries `org.opencontainers.image.revision`, and `deploy-vps` fails if a container runs an image of another revision.

Before the first run on a server, take the encrypted backup and restore drill of §2.2a. Rollback is a restore of that backup; Flyway down-migrations are not used.

Notification email is off unless `NOTIFICATION_EMAIL_ENABLED=true`, even with SMTP settings and the password present. Set it only after email acceptance. Records still within their 24-hour TTL are sent when it is turned on, after the checks of `notifications.md` §10a. Every notification, support and Magfa switch is the literal `"false"` in `docker-compose.dev.yml`; turning one on is a reviewed change. With all of them off the service still consumes the alerts and records incidents and notifications: it records, sends nothing. SMTP credentials are sent only over TLS (port 465, or STARTTLS required). The alert path monitor (`infra/scripts/notification-monitor.mjs`) is not scheduled.

**After a restore of the notification database.** A record that was waiting when the backup was taken may already have been sent. With `notification-service` stopped:

1. Keep every send switch off.
2. Count, then apply, with the service image and its database settings: `node dist/ops/after-restore.js`, then `node dist/ops/after-restore.js --confirm`. Waiting records become `unknown` (`RESTORED`), open verification codes are void, and open incidents get no reminder.
3. Named, confirmed step: purge or keep holding the queue `notification.config-sync`; a redelivered event can recreate an alert that already went out.
4. Before switching sends on, re-check what returned to an older state: contacts, routes, group members, ticket access, the SMS provider's enabled flag, template and policy publications, retention holds. Run retention again.
5. Wait out the longest operator token lifetime before Admin writes are reopened.

**Magfa setup, in order.** (1) Deploy: provisioning creates an empty Magfa entry and the `hamsu-admin-notification-command` client. (2) In Admin, `سرویس‌دهندهٔ پیامک`: the Super Admin enters domain, user name and service password; set the sender line; keep the provider **disabled**; check the balance (sends nothing). (3) In a reviewed change, set `MAGFA_SMS_ENABLED` to `"true"` and deploy. On stage it is already on (§1.1a), so steps 1 to 3 are one deployment there: leave the provider **disabled**. While the provider stays disabled no operational SMS is sent. (4) Send the test message to your own number and use `بررسی تحویل`. (5) Before enabling the provider for operational SMS, read how many SMS records are pending (delivery monitor): queued, unexpired records are sent as soon as it is enabled.

**Before a return to a version without SMS failover (before `notification-service` `V35`).** An older image ignores where a record was moved and could send it again through the first provider. Turn failover off in the Panel first, and return only when no moved record is still pending: `SELECT count(*) FROM notification_record WHERE failover_to IS NOT NULL AND status IN ('pending', 'sending');` must be 0.

**Magfa live acceptance checklist.** Not run; sending stays off until every line passes, on the Iranian server, with owner authorization. Simulated tests are not delivery.

1. The server's address is allowed in the Magfa panel if the account restricts sources (else code 29).
2. The sender line is registered and approved, and confirmed as a service line (codes 8, 27 and 33 do not stop operational messages).
3. Credentials entered through the Admin Panel reach Vault; no value appears in a page, log, audit record or deployment output.
4. The Panel shows the credentials as delivered; the balance inquiry answers and is audited.
5. With the Panel enable on and `MAGFA_SMS_ENABLED` still `"false"`, a queued SMS is not claimed. Not run on stage, where the switch is on from the first deployment; `alerts.test.ts` of notification-service covers it in CI.
6. After the switch change is reviewed and deployed: one message to one consented test number; the record is `accepted` with a provider id.
7. Its delivery report arrives (`delivery_state` = `delivered`); the handset is checked by its owner.
8. One forced timeout: the record is `unknown`, is not resent, and `mid` reconciliation either finds it or leaves it `unknown`.
9. Numbers, texts and credentials are absent from service logs.
10. The open provider questions of `proposals/T15-communications.md` §3A.5 are answered or accepted as risks.

### 1.12a Quantity step compatibility report (D-235, D-246)

`infra/scripts/quantity-step-report.sql` lists the opportunities whose total quantity, minimum offer quantity, minimum per winner or minimum total allocation is not an exact multiple of the quantity step, and those whose minimum per winner differs from the minimum offer quantity (TD-028). It runs in a read-only transaction against the `opportunity` database and changes nothing; it never proposes a corrected quantity.

- The operator with database access runs it; the output holds opportunity identifiers, states and quantities only.
- A Draft or Pending approval row is corrected by its organizer before approval. A Published or Active row is reported and keeps its rules. Closed and cancelled rows stay as they are.
- `competition.rule_version` stays `competition-v1`. `competition-v2` (full-offer allocation, D-245) is not published while the report shows an active incompatible opportunity or while the treatment of existing opportunities is open (OD-048, OD-050): an opportunity that is not yet Active takes the version published at its start (D-069).
- The same file ends with a second list (TD-027): opportunities bound to an earlier rule version that have not started, and those whose competition can still publish an automatic remainder. A parent that is already `Closed, allocated` is listed too while it has no remainder child and no recorded reason for not publishing one, because the request arrives after the closing and may wait as a pending job; whether a remainder was requested for it is in the second list of `partial-terms-offers-report.sql` (competition database), and a closed parent with no requested remainder there is not a blocker. `competition-v2` is not published while a blocker remains in either report. Run the report again immediately before publication; an earlier run does not count. The check is not left to memory: config-service refuses a snapshot that selects `competition-v2` (`FULL_OFFER_RULES_NOT_AVAILABLE`) until `FULL_OFFER_RULES_PREREQUISITES_MET` is set by a reviewed change whose description carries the report result and its date. That refusal cannot see an opportunity created after the release that set the switch, so the last step stays with the operator: run the report immediately before publication, record its output and time, and do not publish if it lists anything, including a `competition-v1` opportunity created since that release.
- Offers already made under partial-acceptance terms live in the `competition` database: `infra/scripts/partial-terms-offers-report.sql` lists the active ones the same read-only way, without party or account identifiers. It identifies them only; their treatment is open (OD-048), and no competition is switched to another rule version by a release.

### 1.12b Read-only server report

The workflow `server-report` answers four questions about the development server without a session on it: how many permission grants of the Admin Panel are active, whether the newest address in its audit log is `public` or `internal` (never the address itself), and what the two reports of §1.12a find. It runs `infra/scripts/server-report.sh`.

- It is started by hand from `main`, needs the owner's authorization like every access to the server, and refuses while a release runs: start it again afterwards.
- Every query runs in a read-only session. Nothing is written on the server, no service is restarted.
- The log is public. It holds counts per state and finding, never an identifier, an account, a permission key or a quantity. Who holds which permission is shown on the permissions page of the Admin Panel; the rows of the two reports are read by the operator with database access.
- `report: PASS` means that all four were read, not that they are empty. A line with a count has to be looked at. `FAIL` means that the answer is unknown.
- The result counts for the moment of the run (§1.12a: run it again immediately before a publication).

### 1.12c Read-only look at the stage host

The workflow `stage-look` shows what runs on the stage host without a session on it: each container with its state, image ID and revision, its health, the readiness of each service, and every queue with its waiting messages and consumers. It runs `infra/scripts/stage-look.sh`.

- It is started by hand from `main`, takes no input and uses the connection settings of the environment `vps-stage`. It can run nothing else: another question needs a reviewed change of the script.
- It only asks. Nothing is written, started or restarted, and no message is taken from a queue. While a release or a recovery set runs it refuses and reads nothing. A recovery set that starts in the very instant of this question refuses and is started again.
- The log is public. It holds names from this repository, state, health, readiness, queue counts, image IDs and revisions only. Anything else about the host stays out of it and is asked privately.
- GitHub lists each run as a deployment of `vps-stage`. It is none.
- `look: COMPLETE` means that everything was read, not that everything is well: read the lines. `FAIL` means that a part is unknown.

### 1.13 Document upload body limit (D-148, D-156; owner authorization 2026-12-24)

**Status 2026-12-24.**

| Aspect | State |
|---|---|
| Implementation | Merged to `main` as `0e5417d` (PR #41); CI and security checks passed |
| Development deployment | **Not deployed.** Run 51553839334 stopped before its first VPS step: SSH (port 22) did not answer. Nothing was changed on the host |
| End-to-end acceptance | **Not possible yet.** No object storage and no antivirus scanner are provisioned; uploads answer `DOCUMENT_STORAGE_UNAVAILABLE` |

The only file-carrying marketplace route is `POST /api/v1/opportunities/{uuid}/documents`. Its body is the raw file, not multipart. The file limit is the published `documents.max_file_bytes` (10,485,760 bytes); totals are 52,428,800 bytes within each approved scope, both enforced in `opportunity-service`. A signed download URL is valid for 300 seconds. The transport limit below does not raise the permitted file size. The transport layers carry at most 12 MiB (12,582,912 bytes) on this route only:

| Layer | Setting | Other routes |
|---|---|---|
| Edge nginx (`main-https.conf.template`) | `location ~ "^/api/v1/opportunities/[0-9a-fA-F-]{36}/documents$"` with `client_max_body_size 12m`. Same proxy headers and edge-auth include as `/api/`. | Default 1 MiB. Visual KYC keeps 6 MiB (D-118). |
| Kong (`kong.yml`) | Route `opportunity-document-upload` (POST, same regex) with `request-size-limiting` at 12,582,912 bytes | Unchanged. The Kong proxy sets no body limit; the edge enforces 1 MiB. |
| `opportunity-service` raw parser | `TRANSPORT_LIMIT_BYTES` = 12 MiB (was 26 MiB) | JSON parser unchanged |
| Domain | `DOCUMENT_TOO_LARGE`, `DOCUMENT_TOTAL_TOO_LARGE` on the received bytes | — |

The Main application maps a gateway 413 on this route to the localized `DOCUMENT_TOO_LARGE` message.

**Buffering.** The raw parser holds a body in memory, at most 12 MiB per request. Edge nginx and Kong buffer request bodies in unlinked temporary files.
- In the laboratory, 20 concurrent 10 MiB uploads held 200 MiB of Kong temporary files until the upstream answered; all were released afterwards.
- Disk use is therefore bounded by concurrent uploads × 12 MiB.
- No per-client concurrency cap, upload rate limit or body timeout is configured. Choosing the numbers is an owner decision; none is invented here.
- Proposal, not approved and not applied. Measure free disk under the Docker data root and free memory on the host first, then derive:
  - global concurrency: the smaller of (free temporary space reserved for uploads ÷ 12 MiB per buffering layer) and (free service memory ÷ 12 MiB)
  - per client: a small fraction of the global number, so one account cannot hold all slots
  - enforcement: edge `limit_conn` and `limit_req` on this location only, `client_body_timeout` for stalled bodies, and a bounded in-process upload counter in `opportunity-service`, because the edge cannot see accounts
  - answers: 429 for a client limit and 503 for the global limit, each with `Retry-After` and a localized message

**Apply on the development VPS** (separate owner authorization; not part of `deploy-vps`):
1. Deploy the commit through `deploy-vps`. That rebuilds `opportunity-service` and the frontend. Kong is only recreated when its image changes.
2. Recreate Kong so it reads the new declarative file: `docker compose … up -d --force-recreate --no-deps kong`. Before that, `kong config parse` must pass (CI runs it with the pinned image).
3. Re-render the Main edge server from the template:
   - `bash infra/scripts/main-public-tls-dev.sh refresh`
   - It backs up `var/nginx/hamsu`, keeps the transition server, and runs `nginx -t` and a reload.
   - It restores the previous file on any failure.
4. Verify:
   - exactly 10 MiB is accepted through the public origin with a synthetic test organizer
   - 12 MiB + 1 byte gets 413
   - `POST /api/v1/opportunities` above 1 MiB gets 413
   - visual KYC is unchanged

**Rollback.**
- Edge: restore `main-https.conf` from the backup directory that `refresh` printed, then `nginx -t` and reload. Or run `refresh` again from the previous template.
- Kong: recreate with the previous `kong.yml`.
- Service and frontend: redeploy the previous SHA.
- No data migration is involved.

### 1.14 Admin operator contract — signing keys and operator tokens (D-161, D-163)

**Status 2026-12-24: implemented, not deployed.** Services and Admin Panel switch together; there is no mixed or log-only mode. Deployment needs its own owner authorization.

**What runs.** `admin-signing-keys-publisher` (Admin plane) reads the realm's public keys every five minutes and writes `secret/hamsu/admin-idp/signing-keys` with check-and-set. `vault-agent-signing-keys` renders that document into a volume that identity, opportunity and competition mount read-only at `/run/admin-signing-keys/signing-keys.json`. `keycloak-admin` is on `admin-idp-net` only; main-plane services have no route to it.

**Provisioning.** `bash infra/scripts/admin-operator-contract-provision.sh` after `admin-runtime-provision.sh`. Idempotent; touches no user, role or password and prints no secret. The first release that brings new command clients spends longer in these two scripts, because each client is created in Keycloak and its secret stored in Vault; later releases find them. It sets the panel client's access tokens to 60 seconds, because an exchanged token inherits that lifetime. The Admin backend renews its server-side session token; operators notice nothing.

**Admin identity clients (D-164).** `admin-panel` no longer holds the realm administrator. `bash infra/scripts/admin-idp-clients-provision.sh`, run before `admin-runtime-provision.sh`, creates two service clients and stores their secrets in Vault (`secret/dev/admin/idp-reader`, `secret/dev/admin/idp-singleton-setup`); `vault-agent-admin` delivers them as files.

| Client | Can | Cannot (enforced by Keycloak) |
|---|---|---|
| `hamsu-admin-idp-reader` | Read accounts, the `super_admin` holders and admin events | Change anything |
| `hamsu-admin-singleton-setup` | Password, TOTP, required actions and sign-out of the one Super Admin | Touch another account, map roles, create users, list role holders. `manage` also allows disabling or deleting the Super Admin, so the client is closed outside setup (below) |

- The script stops without a change unless exactly one `super_admin` holder exists. If the Super Admin account is ever replaced, run it again: the permission names the account.
- **The setup client is closed outside setup.** The script enables it only while the Super Admin has no authenticator, and disables it otherwise. While it is disabled, Keycloak refuses its secret and every token issued before. Daily sign-in, sign-out and TOTP do not use it.
  - First setup and D-131 recovery need it open. The recovery script opens it. After the new authenticator is registered, run `admin-idp-clients-provision.sh` again (or deploy); the last line must say `setup_open=false`.
  - Between those two moments its secret could still disable or delete the account. Admin events name the client; no alert exists yet.
- It also sets the realm policy: temporary lockout after five failures (60 s steps, 15 minutes at most), single-use TOTP codes, admin events without request bodies, and passwords of at least 14 characters, different from the username and the last five. Stored passwords stay valid; the policy applies to the next change, including a D-131 recovery password.
- Replace both secrets with `--rotate-secrets`, then run `admin-runtime-provision.sh`. Setup and sign-in fail closed in between.
- Without the delivered files, Admin sign-in is refused. There is no fallback to the administrator.
- While an operator uses the panel, the Admin backend renews the identity provider's session at most once a minute, so both 30-minute idle limits count the same activity. The limits themselves are unchanged. A session the identity provider has ended also ends in the panel, at the next page read.
- **Identity provider without an answer (proposed values, for owner review):** one call waits at most 10 s, and 5 s at sign-out. Page reads renew at most four sessions at a time, on database connections of their own; after one attempt without an answer, page reads leave the provider alone for one minute. They extend no session lifetime. An answer that arrives after the limit is lost; if it carried a renewed token, the next renewal is refused and the operator signs in again.
  - The Super Admin keeps reading. Other operators are refused, because their account cannot be checked, but their session is not ended.
  - No command is sent, and the panel refuses its own writes (grants, SMTP, Finnotech) with `IDENTITY_UNAVAILABLE`.
  - Sign-out ends the panel session at once. `POST /api/auth/logout` answers `identityProviderSignedOut: false`, and the audit record says `unconfirmed`, when the provider did not confirm the end of its own session. That one then ends by its idle limit.
- **Unknown outcome:** when a command may have been executed but no usable answer arrived, the page says so, and nothing is sent a second time by itself. The KYC and marketplace pages read the present state again before a repeat is possible. The settings and grants pages report an unconfirmed save as such: grants are read again at once, and for SMTP and Finnotech the operator reloads the page. A Finnotech save against an older version is refused.
- **Audit of panel writes:** a grant or revocation and its audit record are written in one transaction. For settings kept in Vault, a lost audit record is logged as `admin_audit_write_failed` and does not turn a stored change into a reported failure.
- The provisioner client for operator accounts (D-164) is created together with operator management, not before it is used.

**Key rotation.** Never activate a key that has not been delivered.

1. Add the new RS256 key provider to `hamsu-admin` as enabled and **not active**.
2. Wait for `admin_signing_keys_published` and `admin_signing_keys_loaded` with the new key id, or 15 minutes.
3. Activate it with a higher priority. Keep the old provider enabled and not active.
4. After at least two minutes (longest command token plus tolerated clock difference), disable the old provider. Services drop it within the publisher, Agent and five-minute read intervals.

For a compromised key, disable the old provider at once. Commands signed with it fail until the new set is read; restart the three services to shorten that.

| Log event | Meaning | Action |
|---|---|---|
| `admin_signing_keys_publish_failed` | The publisher could not read the realm or write Vault; `reason` names the step | Services keep the last good set for 24 hours after its publication. Repair within that time |
| `admin_signing_keys_unreadable` | The delivered file is missing or malformed | Check `vault-agent-signing-keys`; the last good set stays in use |
| `admin_signing_keys_stale` | The set is older than 24 hours. Every Admin command answers 503 `SIGNING_KEYS_STALE` | Repair publisher, Vault or Agent; commands resume with the next delivery. There is no override |

No external alert channel exists yet, so these events are visible in container logs only.

**Verification.** CI job `admin-operator-contract` runs `infra/scripts/admin-operator-contract.integration.sh` with the pinned Keycloak and Vault images.

**Rollback.** See §1.15: after the migrations, a plain redeployment of the previous revision is refused. The previous code still reads the administrator password from its environment, and the new clients and realm policy do not disturb it. The panel client's 60-second lifetime and token exchange setting are harmless to it as long as its session token is not used after a minute. The table `operator_token_use` can stay.

### 1.15 Release and rollback on the development server

**Regular windows of the stage host.** `stage-window.yml` releases the head of `main` at 06:30 and 18:30 UTC through `deploy-vps.yml`, with all its gates. The commit is fixed when the window opens; later merges wait for the next one. Nothing is released while the repository variable `STAGE_WINDOW` has another value than `open`, while another release is active, if the commit already runs there, if only files under `Docs/` changed, or more than 90 minutes after the window. If the last release on the host did not succeed, or cannot be told, the run fails and a person decides. A merge never releases anything. A release by hand stays possible; the workflow still runs one at a time.

**Release.** `deploy-vps`, dispatched from `main` with one exact commit SHA:
1. CI and dependency checks of that SHA, then the environment policy. The dependency checks run with every release. A finished run of CI is used instead of a second one if the SHA is the head of `main`, the run is the newest one, every job succeeded and no job result is older than 24 hours (`infra/scripts/deploy-evidence.py`). It is the run of the merged pull request, if that branch contained `main`, its files are exactly those of this SHA (equal Git trees), its target was always `main` and no other pull request ever came from the same branch name, or the run on `main` for this SHA. So a release need not wait for the run on `main`, which tests the same files again. A failure on `main`, also of a single job so far, is never covered by the pull request. The run on `main` still has to end green: if it fails during or after the release, report it and decide about the way back (this section). In every other case, also when this cannot be read, CI runs in full. The summary of the run names the decision, the pull request, both commits, their tree, the run and the artifact. A push to `main` asks the same question first (`ci-main.yml`): CI runs there only if the merged pull request does not cover the commit, and its job `covered` is the verdict. The proof is checked again directly before the first step on the server; if it no longer holds, dispatch the release again.
2. File sync, then `infra/scripts/release-readiness.sh` (see "Financial hold" below). It refuses the release if a running service or the new configuration has a `FINANCIAL_*` value other than `false` or an `EVENT_DEDUP_TTL_SECONDS` other than the approved one (§3.4), or if a database or the broker cannot be read. It prints database states, row counts and queue lengths. Then read-only checks that every database can be migrated (`marketplace-flyway-dev.sh --check`) and that the Admin realm can take the clients (`admin-idp-clients-provision.sh --check`), then `infra/scripts/predeploy-backup.sh`: encrypted dump of both PostgreSQL servers, integrity check, and a restore into throw-away containers. A failure stops the release before any container changes.
   - `infra/scripts/access-inventory.sh` then records roles, owners and grants in `var/backups/access-inventory.txt` (root only); the log shows counts.
   - Backups are kept as `var/backups/predeploy-<UTC time>`; nothing deletes them. The passphrase is created once on the host and never printed. Its custody follows Decision D-194.
3. The src directories on the server are made equal to those of the SHA (`infra/scripts/release-sources.py`, see "Rollback") and every image of an application service is built, once; the later steps start these images and build none of them again. Then the financial hold, then identity, then the marketplace migrations with Flyway validation before and after, then all services from the same SHA except the two held ones.
4. Kong with the declarative file of the SHA, the edge, and the provisioning scripts. Then `release-readiness.sh --before`: every other service runs the released commit with everything financial off. Only then `competition-service` and `contract-service` start, and `--started` reads at once what they really run with. Then the final probes. `infra/scripts/postdeploy-verify.sh` fails the run if a secret, the signing keys, a new table or the Admin sign-in page is missing. It also prints how many invoices and competitions exist. `release-readiness.sh --after` is the last check: every application service runs, runs only the released commit, and has every financial capability off. It then prints `after_counts`: unsent events, invoices, and queues and bindings for payment events as the new release left them (information only).
   - If the run stops after identity-service was replaced, Admin sign-in can be closed. Correct the cause and dispatch the same SHA again.

Between the start of the new services and the end of provisioning, Admin commands are refused for some minutes. Nothing falls back to an older authorization path.

**Financial hold.** `competition-service` and `contract-service` are the services that create or move financial records. The release stops them before its first change and starts them from the new commit when everything else is done. If a step fails or the run is ended, they are stopped again and stay stopped, also after a restart of the server; a connection that is cut hard is described below. The hold leaves the file `var/release-unfinished` on the server, and only `after=PASS` removes it. Do not remove it by hand. Stopping removes nothing: records, scheduled work, unsent events and queues wait unchanged. Competitions do not close and no invoice is issued meanwhile; overdue work runs after the start.

| Log line | Meaning | What to do |
|---|---|---|
| `release_state=consistent` | One revision runs everywhere, everything financial is off | Nothing |
| `release_state=incomplete`, `contained … incomplete_release` | An earlier run did not finish (the file is still there, or revisions differ), or a service is down. The financial services are stopped | The release goes on by itself. Nothing else |
| `running service=… financial=on=…`, `contained … switched_on`, release refused | A container really ran with a financial capability on | 1. Do not start the service by hand. 2. Find out who set the value: the server `.env`, a Compose change, or a container started by hand. 3. Compare the invoice, payment and queue counts in the same log with the previous release; a difference is an incident for the owner, and nothing is corrected, replayed or deleted before a decision. 4. Remove the cause and dispatch the intended commit again. It finds the service stopped and replaces it |
| `competitions or reservations are open`, release refused | Stopping `competition-service` would take time from the participants, and no rule extends a deadline (D-025). Nothing was stopped | Wait until none is open. Whether a release may run in between is an owner decision |
| `never_activated_past_end=N` with `WARNING` | N opportunities are still `Published` although their end has passed: they were never activated (TD-014). The release goes on and nothing was changed | Look for the cause: a start refused for missing fee conditions (state history), a configuration that was not synchronized, or a job that did not run. What becomes of the opportunity is an administrator's decision |
| `configuration does not keep …`, release refused | The new release would start with a value that is not approved | Remove it from the named service and dispatch again |
| `FAIL` after the services were replaced, `contained … release_not_verified` or `release_in_progress` | The release did not finish | Correct the cause and dispatch the same commit again |
| `still runs and could not be stopped`, `HOLD NOT CONFIRMED` | The hold is not in place | Highest urgency: `docker stop` the containers of the two services on the host, then dispatch again |
| `before=PASS`, `started=PASS` | Steps on the way; the release is not complete | Nothing |
| `after=PASS` | The release is complete | Nothing |

**Lost connection.** The release runs on the server by itself (`infra/scripts/release-run.sh`): the workflow starts it and reads its log with up to nine readers. Each leaves after 12 minutes, because a connection to the server can die after about 20 minutes without a sign. The next one repeats the part before it and goes on, so most lines appear twice and one lost reader leaves no gap. If more than one is lost, the log on the server is complete. The step "Result of the release", asked a second time if the first answer fails or is lost, alone decides and names the time at which the release began and ended on the server. If both are lost, the exit code on the server is the truth. The log and the exit code stay in `var/release-runs/<run>-<attempt>` (root only). One release runs at a time: while one, its backup step or a recovery set still runs, a new dispatch is refused before anything is copied. Cancelling the run in GitHub does not end a release that has started on the server; after 75 minutes it is ended there and the hold is set. If the result says that the release still runs, wait for its end and dispatch then.

The server itself can stop so suddenly that the release cannot set the hold at its end. Until the end of step 4 they are stopped anyway. After that they run the new commit with the checked configuration, and the next release stops them because of the file. A run without `after=PASS` is therefore never a completed release: dispatch it again. The checks find containers by their Compose labels: a container that somebody starts by hand under another name is not seen, so never start one.

**Broker login.** `infra/scripts/broker-provision.sh` gives the services their login `hamsu` at RabbitMQ, with a random password in the server `.env`. `RABBITMQ_DEFAULT_USER` does not do it: the broker loads `definitions.json` at boot, and then creates no default user. The host name of the broker is fixed, because RabbitMQ keeps users, queues and messages under it. `--check` runs before a release changes anything and refuses it if messages wait on a node of another name. `postdeploy-verify.sh` fails if an event older than one minute has not left an outbox: read `outbox_message.last_error` in its database and the log of that service for `worker_error`, worker `outbox`. An empty outbox passes and proves nothing. Events are never deleted or edited to pass this check. `release-readiness.sh` refuses a new release while the outbox of `opportunity-service` or `competition-service` holds an event other than `config.sync_*`: no consumer runs yet, and the broker confirms and drops an event that no queue receives. This refusal is replaced when the senders check the receiving queue themselves.

**Release with `opportunity-service` `V9` (cancellation cause, publication quota use).** Between the migration step and the start of the new container, and after a return to an older image, the older code cannot cancel an opportunity: its insert names neither cause nor quota outcome and is refused, and the cancellation rolls back whole. An approval by older code in that time records no quota use, so nothing can later be given back for it. Both fail safely; release while no cancellation is in progress, and do not return to an image from before `V9` without knowing this.

**How far back a direct return works.** `deploy-vps` runs the dependency checks of `main` for the requested SHA. These checks compare the pinned images (such as Keycloak, PostgreSQL and Vault) with the files of that SHA, so a SHA from before the last change of such a pin is refused at the scan gate, before anything on the server changes. Do not loosen the gate for a return. To go back further, revert the change in a Pull Request, merge it after CI and review, and dispatch the new SHA of `main`. A revert never removes a migration that has run. It also does not undo what a newer image did to its stored data: read the note of that image first.

**Return to an image from before the passport details (identity `V17`).** `identity-service` and the Main frontend go back together: the older service refuses the fields that the newer form sends, and the newer service requires fields that the older form does not have. The passport step is then closed, nothing is stored wrongly.

After a restart of the broker alone, `opportunity-service` and `competition-service` may stop sending until they are restarted; their events stay in the outbox.

A return to a revision before the fixed host name starts the broker as a node of another name. The login is made again from `.env`, but queued messages stay behind on the node `rabbit@rabbitmq` in the volume, and `--check` does not see them. Read the queues before such a return; if messages wait, the owner decides.

**Rollback.** Migrations are additive and are not reversed. The migration step accepts pending files but no applied migration that is missing from the release, so a server without the newer migration files refuses the older revision. The file synchronization deletes no migration file: normally the newer ones are still there, and this check does not stop an older SHA. If the newer release ended before its migrations ran, the older SHA would apply them. Such a direct return has not been tested. Use one of these:
- **Preferred:** a forward fix through a pull request.
- **Source files follow the revision, migrations do not.** The file synchronization of a deployment deletes nothing. `infra/scripts/release-sources.py` therefore compares `services/*/src`, `packages/*/src`, `admin/src` and `frontend/src` on the server with a list made from the released commit, before any image is built. A file with another content stops the release. A file the revision does not have is written to `var/backups/stale-sources-<UTC time>.tar.gz` (root only), read back and then removed; the log shows counts. `flyway/sql` and everything outside these directories stay: scripts, configuration and `public/` files that only a newer release has remain on the server. Never remove anything from a `flyway/sql` directory by hand.
- **After competition V10 the earlier code cannot close a competition that has winners.** The invoice insert of the earlier code carries no number, V10 requires one, and the transaction is rolled back. Nothing is lost and no unnumbered invoice is created; the competition stays open until the newer code runs again. Known from the migration and the earlier source, not from a test. A competition left open this way makes `release-readiness.sh` refuse the next release, unless the release before is marked as unfinished (`var/release-unfinished`): an unfinished release may always be completed.
- **Revert release:** a pull request that restores the earlier code and keeps every migration file, then `deploy-vps` with its SHA. Services and Admin Panel return together. This reopens the weaknesses the release closed (D-161: operator identity), so treat it as an incident and keep Admin commands to a minimum.
- **After every return to an older revision:** run `runtime-secrets.py --finish` and then `--verify` (§1.2; the file of the newer release stays on the server), because older releases reset one client secret. The return is not complete before `verify=PASS`. Never take a value back from an encrypted copy of the settings (`var/backups/settings-*.json.enc`); it exists to reach a server that kept an older value.
- **Data damage only:** restore the pre-deployment backup (§2.3) after owner authorization. Everything written since the backup is lost.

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

### 2.2a Development PostgreSQL restore compatibility (2026-12-22)

**Finding.** Every database on the shared development servers carries a non-standard column option `pg_attver` on catalog and application columns (2006 columns in `keycloak` and `keycloak_admin`). The data volumes were created on 2026-12-10, when Compose still used the floating `postgres:16-alpine` tag. That tag resolved to 16.16, whose server knows this option. Compose was pinned to the older 16.11 on 2026-12-12, so the servers now run an older patch than the one that wrote their catalogs.

**Effect.** 16.11 rejects the option, so a strict restore (`pg_restore --exit-on-error`, `ON_ERROR_STOP=1`) of any current dump into 16.11 stops at the first table. The restore drill in `network-hardening-restore-verify.sh` uses 16.11 and requires the source and target versions to match, so it cannot pass on these servers today. A lenient restore logs about 492 errors per database but keeps all rows.

**Correction (2026-12-22, later the same day).** The shared servers hold **13** databases: Main 10 (`audit`, `competition`, `config`, `contract`, `identity`, `identity_d133_test`, `keycloak`, `notification`, `opportunity`, `postgres`) and Admin 3 (`admin`, `keycloak_admin`, `postgres`). The earlier counts of 15 databases (11 + 4) came from the copy method, which added one extra database per instance; they did not exist on the servers.

**Resolution (hardened image).** Main and Admin are configured on the hardened 16.16 image (`IMAGE_PINS.md`), which reads these catalogs. Validation on 2026-12-22, entirely on disposable containers and read-only base-backup copies (the shared servers' start times were unchanged):
- fresh initialization of both instances through the official entrypoint and init SQL; all server processes as `postgres`
- all 17 application migrations on the fresh servers, none failed
- the copied servers on the hardened image: row counts identical to 16.11 in every database; `schema_bootstrap` 11 of 11
- strict dump and restore of every database into a fresh hardened server: all passed despite the `pg_attver` columns (2006 per instance), which 16.16 accepts
- Keycloak 26.8.4 started on both copies without errors
- encrypted backup and strict restore drill: `backup_complete databases=13 artifacts=15`, `verify_ok`, `restore_ok` Main 10 and Admin 3, cleanup complete
- rollback: official 16.11 starts on data directories the hardened server used, with identical non-Keycloak rows (16.11 still cannot strictly restore dumps, as above)

The drill now restores database-level grants, compares effective privileges (`acldefault`), and accepts a restore target of the same major version at an equal or newer patch. Its default restore image is the hardened digest; `HAMSU_RESTORE_PG_IMAGE` may name another digest-pinned PostgreSQL 16 image.

**No implicit upgrade.** Compose takes the Main and Admin server images only from `HAMSU_POSTGRES_MAIN_IMAGE` and `HAMSU_POSTGRES_ADMIN_IMAGE` (no default); the target digest is the top-level `x-hamsu-postgres-image`. `infra/scripts/postgres-upgrade-gate.py` is the only writer of the two variables. `deploy-vps` runs it before any `up`, and it inspects each server's Compose container (running or stopped), its named data volume and `PG_VERSION`:
- an existing container keeps its image
- a removed container with retained PostgreSQL 16 data keeps the image recorded earlier; with nothing recorded the deployment stops
- only a genuinely fresh install (no volume, or an empty one) gets the target
- data of another major version, or unreadable content, always stops it
- `postgres_upgrade_authorized` (default false) moves PostgreSQL 16 data to the target

Because the variables have no default, ordinary Compose commands with an older or restored `.env` refuse to run instead of upgrading, even when the hardened image is already on the host. Mixed Main/Admin images are kept and reported. `postgres-upgrade-gate.test.sh` (CI) covers these cases on real containers and volumes. A read-only run against the shared servers on 2026-12-23 held both on 16.11. CI (`check-postgres-pins.py`) guards the target, the variables and the deploy order.

### 2.2b Rules for backup and restore work (Decisions D-187, D-194)

These rules hold now. The design is `proposals/backup-restore-design.md`.

- The active environment is not restored without the owner's authorization for that restore. A restore test uses isolated, disposable containers.
- No backup is deleted while there is no approved retention rule. When space runs short, report it.
- Recovery keys are kept as Decision D-194 requires. They, and where they are kept, never appear in chat, code, logs, tickets or documents.
- Before services start after a restore, follow the steps of `proposals/backup-restore-design.md` §5: sending stays off, unfinished messages count as unknown, broker messages and Redis entries are looked at before anything is removed.
- Plain FTP is not used.
- A successful backup is not proof that it can be restored. Report the two separately, with the date of the last restore test.
- The backup before a release stops the release when it fails. Whoever releases reads its result.

### 2.2c Custody of the recovery material (Decision D-194)

Carried out by the owner in the owner's own session. What it covers and where the files are is given to the owner directly and is not written here.

1. Choose a new passphrase of at least six random words. Keep it apart from the copies.
2. Put the files into one archive that is encrypted while it is written (`tar` piped into `gpg --symmetric`). No unencrypted copy is made at any step.
3. Compare the encrypted archive with the originals in memory (`gpg --decrypt` piped into `tar --compare`).
4. Copy the encrypted archive by the secure method and to the storage that Decision D-194 requires.
5. On each copy, compare the SHA-256 and list the content through `gpg --decrypt` piped into `tar --list`, which writes nothing.
6. Delete the working copy of the encrypted archive. The originals stay unchanged.
7. Report only what Decision D-194 allows, to the owner's records and not in this repository. Repeat after every change of the recovery material.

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
2. Confirm Finnotech contractual enablement separately from any incoming-SMS webhook. Magfa is the default SMS provider (D-139 amendment 2026-12-25); current code still delivers the access code through Finnotech Finnotext, which is not contracted. That selection is not credential provisioning, service enablement, or operational verification. KYC/KYB selection alone did not select the SMS provider; D-139 did.
3. Visual KYC uses **Hamsu PWA capture + Finnotech `compareLiveVideoWithNationalCard`** (D-118). D-140 fields are required query `trackId` and multipart `video`, `nationalCode`, `birthDate`, `serialNumber`, optional `speechText`. During unavailability, UX is temporary message + later retry only—**no auto-queue/auto-resume** (D-120). The 23:00–07:00 timezone remains unconfirmed. Do **not** describe a Finnotech-hosted redirect unless separately evidenced. Enforce the documented 5 MB video limit; do not invent score thresholds (D-119 temporary human review). Token refresh stays unused while the refresh path conflict is unresolved.
4. Do **not** bypass method-reset or recovery controls via support ticket alone; follow approved email-replace / §10 deactivation gates only when eligible.
5. Alert ops; restore credentials/connectivity; re-test with non-production challenges where permitted.

- **Logs hold no identity value.** identity-service logs an unexpected error as `request_failed` with its name, code, constraint, table and source positions; message and other fields are left out on purpose. The PostgreSQL servers run with `log_error_verbosity=terse`, so their log names the constraint of a refused row and not the value. The main message stays, and for a value of the wrong type it repeats that value: services check the form of an identity value before they send it to the database. To find the row, ask the database; do not raise the verbosity on a server with real data. `log-privacy.test.ts` and `release-compose.test.sh` check both.

### 3.3 Notification provider outage (Decisions D-077 / D-094 / D-095)

**SMS providers** (`proposals/T15-communications.md` §3A): no operational SMS adapter is deployed or enabled. For Magfa, once enabled: codes 14, 16–20, 22, 29 and 34 are account or configuration faults (credit, account, password, sender, source address) and retrying does not help; an `unknown` send is looked up by `mid/{uid}` and is never sent again by hand without an approved procedure; delivery reports exist for 24 hours only.

**Symptom:** Provider errors; deliveries marked failed after retries; DLQ growth; critical notices delayed.

**Steps:**

1. Identify channel (email/SMS/in-app pipeline) and provider errors.
2. Confirm retry policy: exponential backoff, max **5** attempts, **24h** TTL, then **failed** without changing business state (D-077 / D-094).
3. Critical classes still require in-app + email defaults (D-095); SMS only if Admin-enabled. Critical bypasses quiet hours (D-080); no critical opt-out (D-096). MVP bodies are **Persian-only** (D-097). Amended by D-206 item 3 and D-230 items 2 and 3 (approved, not yet implemented): those govern the SMS channel and the language.
4. Inspect notification-service queues/DLQs (D-065); replay only via **admin-triggered idempotent** replay where applicable (D-062).
5. Restore provider credentials/connectivity; flush poison messages via DLQ runbook.
6. Verify a critical test notice (e.g. non-prod) delivers in-app + email; confirm failed historical items remain failed unless explicitly re-enqueued.

---

### 3.4 Marketplace event queues: refused events and dead-letter queues

State of 2027-01-01. The senders of `opportunity-service`, `competition-service` and `config-service` run on the server. The consumer of a marketplace service starts only when `EVENT_DEDUP_TTL_SECONDS` has a value. It is an empty literal in Compose; the stage file sets it for both, `opportunity-service` in the later release, after the queue of `competition-service` was verified (attached consumer, empty `.dlq`). The consumer of `competition.party-restrictions` has a switch of its own and runs on the stage host. The checks accept only an empty value or, for these two services, exactly 604800 (TD-004); CI also refuses it outside stage. It may be set while test accounts take part (TD-006): an early cancellation is stored, the release check keeps each of the two services at one instance, and it refuses test accounts unless both consumers run. It reads the settings and not the broker: participation opens in a later release than the second consumer, after a look that both are attached and that the alert on dead letters runs (TD-004 item 5). Closing goes the other way: test accounts first, or all at once, never a consumer before them. A queue stays bound when its consumer is switched off again: it keeps every event and grows, and the consumer applies what waited at its next start, so look at the queue then as well. Each queue is made by its own consumer at its first start, and an event sent before that does not reach it: only an opportunity approved after both consumers are attached takes part (the activation of an earlier one is refused and ends in the `.dlq` after about half a minute). The consumer of `competition-service` also applies `config.published` at once, beside the comparison that runs anyway, and makes the parking queue of payment events, which applies nothing. Giving `EVENT_DEDUP_TTL_SECONDS` a value is a separate, reviewed stage change after the queue look of TD-004 item 3.

- **Queue alert (stage host).** The container `queue-monitor` looks every five minutes at every dead-letter queue, the broker and `notification-service`, and mails one operator. A message in a dead-letter queue is mailed at once and again when more arrive; anything else after three looks in a row, so that a release is not reported; the end of a problem once. One mail a day, the first after 05:30 UTC, says that the check runs. **No mail for a day is an alert itself**: the server, the check or the mail service does not work. It changes no queue, and its mails hold queue names and counts only.
  - Recipient: the secret `OPS_ALERT_EMAIL` of `vps-stage`, one address. Each release writes it into `.env`; without it nobody gets a mail. It counts from the next release on.
  - The broker login `hamsu-monitor` comes from `broker-provision.sh`: the tag `monitoring`, no right to read, write or declare. The mail settings are those of the Admin Panel, the password comes from Vault.
  - A release starts it at its end and asks `node monitor/queue-alert.mjs --check`; `QUEUE_ALERT=FAILED` means that it did not start, or that the broker or the service could not be read, and that the release itself is complete. The check also says whether a mail server is configured; it sends nothing. The log line `mail=refused` or `mail=unknown` names the SMTP code; such a mail is tried again, at most an hour later. `accepted` is the answer of the mail server, not proof that the mail arrived.
- `identity-service.inbox` (fee debts, D-289) exists only while `FEE_DEBT_SYNC_ENABLED` is `true`; with `comparison` the snapshot is compared every 60 s without a consumer or a queue, and a change shows after the next comparison. What it misses is found by the comparison with the snapshot, so its `.dlq` needs no replay; a message there means that the publisher broke the contract. The log event `fee_debt_comparison` names each change of the state.
- `audit-service.inbox` (`audit-log.md` §12.5; producer: none yet, later the outbox of each service; consumer: `audit-service`; critical; no expiry; up to `EVENT_MAX_DELIVERIES`, then `.dlq`) exists only while `AUDIT_RECORD_CONSUMER_ENABLED` is `true`. It opens before the first service sends `audit.recorded`. Before that, the binding of `audit.ingest` to `audit.#` has to go: nothing reads that queue, and a queue that takes an event makes it count as sent. An alert on the number of waiting messages is also in place before a service with many records per minute (competition) starts sending. The service writes with the login `hamsu_audit_runtime`, which adds and reads audit records and can do nothing else: `audit-database-provision.sh` creates it at every release, checks its rights, puts its address into Vault KV `secret/dev/main/audit-database` and lets `vault-agent-audit` deliver it as a file. For a new password run it with `--rotate`, then recreate `audit-service`. The log names a failed event by its id, with the refused field or the code of the error, never with a value. The record is its own check for a repeated event, so no `EVENT_DEDUP_TTL_SECONDS` is needed. A message in the `.dlq` is an audit record that is missing: find the cause, never purge it.
- `contract.allocations` (D-291) exists only while `ALLOCATION_RECORD_CONSUMER_ENABLED` of `contract-service` is `true`; the consumer declares it. It writes the record of an established allocation from `allocation.established`, and nothing else can write it later. The switch is therefore opened before `RESULT_CONFIRMATION_ENABLED` and before `COUNTERPARTY_READ_ENABLED`; `check-release-compose.py` refuses either without it, in CI (§1.1a). Its record is its own check for a repeated event, so it needs no `EVENT_DEDUP_TTL_SECONDS`. `COUNTERPARTY_READ_ENABLED` stays closed until OD-102 is decided.
- `competition.party-restrictions` exists only while `PARTY_RESTRICTION_SYNC_ENABLED` of `competition-service` is `true`; the consumer declares it and binds it to `identity.party_restriction_changed`. The stage file sets it to `true`, the other files to `false`. It keeps a copy of identity's party restrictions (`data-models.md` §4.15). While the switch is on and the copy is unknown (no comparison yet, none for 900 s, or an event that could not be read), the end of a competition waits and is tried again every 60 s: an outage of `identity-service` of more than 15 minutes delays the selection of winners. Offers are not affected. The highest revision of a party wins, so it needs no `EVENT_DEDUP_TTL_SECONDS`, and what the queue missed while it did not exist is recovered by the comparison with identity's snapshot (every 60 s; the state is unknown after 900 s without one). It needs the scope `hamsu-party-restriction-read` for `svc-competition-service` and `IDENTITY_INTERNAL_URL`.
- `competition.party-restrictions.dlq`: a message here was a restriction event this service could not read. Nothing is lost by it (the comparison brings the state), so it needs no replay; it is evidence of a sender outside the contract. Check: log `party_restriction_delivery_failed` or `party_restriction_event_without_handler` names the event id and the field; `party_restriction_sync.last_error` and `unreadable_event_at` show whether the copy is known again. A message that keeps arriving keeps the copy unknown, which holds the end of competitions (`data-models.md` §4.16), so it is reported to the owner of `identity-service` at once. An alert on a non-empty `.dlq` of this queue is required before `PARTY_RESTRICTION_SYNC_ENABLED` is opened on any host. `infra/scripts/notification-monitor.mjs` reports every non-empty `.dlq` as `dead_letters:<queue>`; its arguments are the queues that must exist and have a consumer; a queue that does not exist reads "absent". Exit code 0: fine; 1: something is wrong; 2: the broker or the service could not be read; 3: the report could not be delivered. It needs a broker login of its own with the `monitoring` tag that may only read (never the one the applications use). It watches queues only: a comparison that keeps failing is not in its report and shows in `party_restriction_sync.last_error` and `compared_at`. On a stage host the queue alert above asks it; on any other host nothing does. Until a mail of the alert has reached its recipient, the requirement is not met.
- A handler that refuses an event hands it back to the broker. `EVENT_MAX_DELIVERIES` (10 when unset) is the number of hand-backs the broker allows: the event is delivered once more than that, 11 times at the default, and is then moved to the queue's `.dlq`. Nothing consumes a `.dlq` queue.
- **Replay of a dead letter (D-208 item 2).** Built for `opportunity-service.inbox.dlq` and `competition-service.inbox.dlq`, each by its own service. `DEAD_LETTER_REPLAY_ENABLED` may be `"true"` in the stage file only, and is so there for each service whose consumer runs; it needs that consumer (`EVENT_DEDUP_TTL_SECONDS`), and the release check refuses a consumer without it. Nothing is replayed by itself, and there is no command for a whole queue. The rules:
  - The Super Admin alone, in two steps: a request that names one message (event id and SHA-256) with a reason of 10 to 2000 characters, then its confirmation by the same person within 15 minutes. A request runs once at most.
  - Only event types on the explicit list of the service are replayed: `competition.allocation_started`, `competition.closed_no_winner`, `competition.closed_allocated`. Every other type is refused, an unknown one too. An event of a financial transaction (payment, invoice, settlement, fee, fee debt, refund, receipt, allocation, contract) is never replayed, neither by a command nor by itself, and no list can open it. Limit: such a message stays in the `.dlq`, and what is done about it needs a decision of its own. A refused `competition.remainder_requested` means that this opportunity gets no automatic remainder.
  - The list of `competition-service`: `opportunity.cancelled`; `opportunity.published`, refused with `DEAD_LETTER_ORDER` while a cancellation of the same opportunity stands in the queue (the cancellation first) and with `DEAD_LETTER_TOO_LATE` once the end time it states has passed; `opportunity.activated`, refused with `DEAD_LETTER_ORDER` while a cancellation of the same opportunity stands in the queue (the cancellation first) or the competition is not known (its publication first), and with `DEAD_LETTER_TOO_LATE` once the competition is closed or cancelled; `opportunity.participant_compliance_changed`, which changes only an older answer. `config.published` is not on it: the reconciliation fetches the configuration. The payment events are never replayed, and the queue of held payment events is not read by this command at all. An activation replayed after the end time of a competition that is still open is applied with its own time; the end job then closes that competition without a winner, which is the ordinary end of a competition that admitted nobody. A publication applied in the moment after its end time (the rule was asked just before it) leaves a competition that is open and unactivated: it admits nothing, no outcome is decided for it, and it ends with its cancellation or with such an activation. `competition-service` does not ask `opportunity-service` for the present state of an opportunity (D-061): a cancellation reaches it as its own event, in either order.
  - The service applies the event itself with the handler and the marker of its consumer, then removes that message and its equal copies. Nothing is published again. All other messages keep their place.
  - The service waits 6 s for reading the queue and 6 s for applying the event; an event not applied by then ends as `unknown`. `no_effect` means that the event was accepted and the record is as it was, for example because it was cancelled. `applied` means that it was accepted and the record is another than before; a change made by someone else in the same moment counts too. Log: `dead_letter_replay_failed` and `dead_letters_unavailable` (`cause`, a code).
  - The list shows event id, type, record, times, reason of the broker, SHA-256 and why a message is refused; never its content. One reading runs at a time; above 500 messages it is refused.
  - `dead_letter_command` and `dead_letter_command_step` keep who, when, why and the outcome, append-only. `unknown` means that the start was recorded and no certain end: look at the state of the opportunity; the message is still in the queue and a new request does no harm.
  - A message that the service refuses again stays. The runtime role needs `SELECT`, `INSERT` on both tables.
- A refused event leaves its queue only after the `.dlq` has confirmed it: the policy `consumer-queues` of `infra/rabbitmq/definitions.json` (`dead-letter-strategy` `at-least-once`, `overflow` `reject-publish`) covers every quorum queue, and `broker-provision.sh` sets and checks it at each release. While the `.dlq` is missing or does not answer, the event stays in its queue and is sent again. So one event can stand twice in a `.dlq`: compare the event id. Do not remove the policy or change `overflow` while a queue holds such events: the broker then drops those not yet confirmed. Tested in CI with the real broker (`broker-provision.test.sh`).
- An event that failed because Redis or the database could not be reached is not handed back. Its consumer keeps it and tries again every `EVENT_REDELIVERY_DELAY_MS` (at least 1 s) for as long as the outage lasts, so such an outage dead-letters nothing; the log shows `event_delivery_failed` with `retriedInPlace: true`. This is decided from the error (connection refused or lost, a timeout, PostgreSQL shutting down or out of connections); a Redis that is still loading counts too; any other failure of a dependency still counts as a refusal. The event at the head holds its queue meanwhile. Limit: no consumer timeout is configured, so after 30 minutes without an acknowledgement the broker closes the channel and delivers the event again, which counts; an outage of about 5.5 hours at the default limit still dead-letters the head event (from the broker's documented behaviour, not reproduced).
- A PostgreSQL restart does not end a marketplace service or `config-service`: connections that waited in the pool are dropped and logged as `db_idle_connection_lost`. A connection lost while a handler or the outbox pass holds it fails that work and nothing else; tested with connections ended by the server.
- Before an event is handed back the consumer waits `EVENT_REDELIVERY_DELAY_MS` (3000 ms). Compose does not pass this setting, so it is fixed at its default until Compose does. A value that is not digits from 0 to 60000 stops the consumer from starting.
- The wait helps only when the cause lies outside the queue (configuration not served yet, a database that returns). A refused event returns to the head of its quorum queue: events behind it wait, about delay times deliveries (33 s at the defaults), until it is dead-lettered. Tested with a real broker in CI.
- A `payment.confirmed` whose `confirmed_at` is later than the clock of `competition-service` is handed back in the same way (TD-025): log `event_delivery_failed` with "ahead of the ledger clock", one outbox report `fee.settlement_deferred`, nothing stored. It is applied by the delivery that finds its time reached; otherwise it ends in the `.dlq`. With the defaults (10 hand-backs, 3 s) the wait lasts about 30 s and holds the queue meanwhile, because one event is applied at a time; a clock further apart than that means the dead letter. No alert on that dead letter exists yet. The payment events are switched off on every server, so this does not run there.
- Invoice issuance (D-205, `V13`): the migration leaves issuance disabled, so from this version on an allocation records obligations (`invoice_obligation`) and issues no invoice, on every host. The command to read and change it is `GET`/`PUT /internal/finance/invoice-issuance` of `competition-service`: Super Admin only, with its own client `hamsu-admin-competition-finance-command` and audience `hamsu-competition-finance-command` (`COMPETITION_FINANCE_COMMAND_CLIENT_ID`, `COMPETITION_FINANCE_COMMAND_AUDIENCE`). Every release creates the client; only the stage file names it in the settings, so elsewhere the command answers `503 FINANCIAL_COMMAND_DISABLED`. The Admin Panel has the page `/finance/invoice-settings` for it. On stage the Super Admin can enable issuance, and what it issues is test invoices for listed test accounts only (D-362 item 4). Every other environment refuses to enable it (`409 INVOICE_ISSUANCE_PREREQUISITES_OPEN`) until a reviewed code change records that the prerequisites are decided. The state is stored in the database: switch issuance off before a return to a release without these clients, because the panel of that release cannot. **Release note: from `V13` on no host issues a new invoice.** Enabling later issues nothing for pending obligations; that is the reconciliation, which is not built.
- Admission (TD-014, `V12`): `competition-service` admits offers only after `opportunity.activated` is applied. A competition never activated stays `open` after its end until `opportunity.cancelled` arrives (log `competition_unactivated_past_end`); `release-readiness.sh` counts it as an open competition today and so stops a release, until the gate is changed to warn for such rows. After a return to the version before `V12` that code ignores the column: a competition activated in that time keeps no activation time and admits nothing after the next upgrade. With participation closed this cannot happen today. In `opportunity-service` such an opportunity stays `Published` (history reason `activation_refused:end_time_passed`); nothing cancels or reschedules it. The supervision reads of the internal command API mark it with `needsAction: "unactivated_past_end"` and list only such records with `?attention=unactivated_past_end`, so an operator can find and cancel it. Those reads need `opportunity:review` (D-191); the Admin Panel lists such records in the view «در انتظار لغو» of `/marketplace/opportunities` and marks them in the other views.
- Release causes (D-281, `V14`): the obligations of a released allocation are held until the Super Admin records the cause (`/internal/finance/released-allocations`, same client and audience as the invoice issuance command, configured on stage only). A cause outside the participant closes the participant's obligation for good; it cannot be reopened by any command. The runtime role needs `SELECT`, `INSERT` on `allocation_release_cause` and `invoice_obligation_closure` and keeps `UPDATE` on `allocation` and `invoice_obligation`, which the guards lock. Lock order, for any code that later sets the invoice of an obligation: the allocation row first, then the obligation row, as the recording of a cause and the guards do; the other order ends in a deadlock error, not in wrong data. Nothing is announced by an event.
- Fee debts (D-289, `V15`): `competition-service` keeps the debt of each liable party of an established allocation and announces every revision as `fee.debt_posted` or `fee.debt_closed` (contract: `proposals/trading-party-identity.md` §4.3). The migration records nothing, and no debt is recorded until the establishment of a transaction (D-288) is built. The payment period of a debt is the setting `fees.payment_deadline_hours` (documented value 72, D-033) as the opportunity announced it at publication; an opportunity published before that setting has none, and no debt can be recorded for it; settling an invoice closes its debt and a withdrawn confirmation opens it again. `GET /internal/fee-debts/snapshot` answers a service caller only and is closed (`503 SERVICE_CALLER_UNCONFIGURED`) until `FEE_DEBT_READ_OIDC_ISSUER`, `FEE_DEBT_READ_JWKS_URL`, `FEE_DEBT_READ_AUDIENCE` (`hamsu-fee-debt-read`) and `FEE_DEBT_READ_CLIENTS` (`svc-identity-service`) are set for the service; `docker-compose.dev.yml` sets them, and `infra/scripts/fee-debt.pair.test.cjs` checks them with both services and a real token. `identity-service` reads nothing while its `FEE_DEBT_SYNC_ENABLED` is `"false"`. Kong does not route it. It activates no financial operation and issues no invoice.
- Identity restrictions (D-229, identity `V22`): `identity-service` announces an expired passport or a revoked verification as `identity.party_restriction_changed` (contract: `proposals/trading-party-identity.md` §4.6). The passports are checked every minute in any case. Sending is off while `PARTY_RESTRICTION_EVENTS_ENABLED` is not `true`; changes wait in its outbox. The switch of the reader is `PARTY_RESTRICTION_SYNC_ENABLED` of `competition-service`, a literal in Compose (`"true"` in the stage file, `"false"` in the others), and comes first. Turn it on only after the queues of `competition-service` and `opportunity-service` exist: the queue `identity.events` of `definitions.json` takes every `identity.#` event, so an event counts as sent although no consumer has it. The snapshot then brings what was missed. The runtime role needs `SELECT`, `INSERT` on `party_restriction_revision` and `SELECT`, `INSERT`, `UPDATE` on `outbox_message`. Log: `party_restriction_check` (`changed`, `undecided`), `party_restriction_failed`.
- Undertaking notice (D-282, identity `V24`): `UNDERTAKING_DUE_EVENTS_ENABLED` of `identity-service` is off. Turn it on only after the queue of its consumer exists; the queue `identity.events` alone lets an event count as sent. The runtime role needs `SELECT`, `INSERT` on `undertaking_due_notice`. Log: `undertaking_due_check` (`recorded`), `undertaking_due_failed`.
- Identity notices (D-329, identity `V27`): `IDENTITY_NOTICE_EVENTS_ENABLED` of `identity-service` is off, and nothing is recorded while it is. Turn it on only after the queue of `notification-service` exists; the queue `identity.events` alone lets an event count as sent. On the first day it tells every holder of a passport that ends within 30 days or has ended. The runtime role needs `SELECT`, `INSERT` on `passport_notice`. Log: `identity_notice_events`, `passport_notice_check` (`recorded`), `identity_notice_failed`.
- Scanner alerts (D-343, identity `V35`): `MALWARE_SCAN_ALERTS_ENABLED` of `identity-service` is off, and nothing is checked or recorded while it is. Turn it on only after the queue `notification.malware-scan` exists, a scanner is configured and recipients are set; the queue `identity.events` alone lets an event count as sent. The scanner is asked every minute. An incident opens after two failed checks in a row; a scanner that is not configured opens none. It ends when the scanner answers with current signatures and, among the identity files as well as among the marketplace files, a waiting file got its verdict since then, or none waits. A file that can never be scanned therefore keeps an incident open while it is the only one. The marketplace files are read from `GET /internal/document-scan/state` of `opportunity-service` (audience `hamsu-document-scan-read`, `svc-identity-service` only: `{waiting_files, oldest_waiting_at, last_verdict_at, scanner_configured}`). Without a valid answer the count of an alert is marked `pending_files_partial` and no recovery is told. Before the switch is turned on, that route exists and answers this client: log `market_scan_state` (`state`) shows no error. The runtime role needs `SELECT`, `INSERT`, `UPDATE` on `malware_scan_incident`. Log: `malware_scan_alerts`, `malware_scan_incident` (`state`), `malware_scan_alert_failed`.
- **Never replay `opportunity.published` from a dead-letter queue without first checking, in the same queue and in `opportunity-service`, whether that opportunity was cancelled.** The replay command looks at the queue only (it refuses a publication or an activation while a cancellation of the same opportunity stands there); the look at `opportunity-service` remains a step by hand, for `opportunity.activated` as well. A message shown as `DEAD_LETTER_UNREADABLE` may be a cancellation and does not hold a publication or an activation back: find out what the unreadable messages of a queue are before anything that opens is replayed. A cancellation that reaches the queue while a confirmation is running is not seen by it: replay that cancellation promptly. A publication replayed alone opens a competition for a cancelled opportunity. Do not purge, move or edit dead-lettered messages without a recorded decision.
- An inbox exists only after its consumer has started once. An event sent before that reaches the queues of `definitions.json` but not the inbox: for its consumer it is gone, and the outbox records it as sent. So a publication sent before `competition-service.inbox` exists never arrives, and its later cancellation is dead-lettered.
- Stop of a marketplace service (TD-004 item 5): the consumer takes no further event, waits up to 15 s for the event being applied and acknowledges it. An event not finished by then is not acknowledged and is delivered again; the log shows `event_drain_timeout`. With the bounded broker steps the consumer's stop takes at most about 21 s. The Compose file gives every service that drains events a stop grace period of 30 s, and the release check refuses a configuration without it; an event of a handler that takes even longer is delivered again as well. Scheduled jobs are not drained: a job cut by a stop is taken again after its lease. The two marketplace services and `identity-service` have one stop each (`stopOnSignals`): workers, then the HTTP server, then the database pool; Nest's own signal hooks are off there, because they ended the process before the stop had finished. Tested with a real process and signal for the stop itself, not for a whole service. On stop `competition-service` ends every open ranking stream and ends at once any stream opened afterwards, so an open stream neither holds the HTTP server open nor shows a ranking that no longer follows the changes; the client reconnects. The stop is registered before the workers start: a signal during the start ends the process through the same stop, without waiting for workers that were still starting. `identity-service` first finishes its initialization, migrations included, and stops then.
- One sender at a time sends an outbox (a lock in its database), so events leave in their order also when two instances run. A consumer keeps order only when it is alone on its queue, so each marketplace service still runs as one instance while its consumer is on. `docker-compose.prod.yml` sets one copy for these three, and `check-release-compose.py` refuses a second one.
- When the broker closes the channel or the connection of a consumer, the service starts one consumer again within 5 s; `competition-service` also logs `event_consumer_closed`. Both services use the same shared keeper.
- A sender whose connection is lost fails on its next event: the event stays pending with the error on its row, the connection is closed and a later pass opens a new one. The wait before the next attempt doubles from twice the poll interval up to 30 s while the failures last, with one `worker_error` line per attempt; the first success returns to the poll interval. `config-service` uses the same sender.
- An event counts as sent only when the broker confirmed it within 5 s and kept it in a queue. Without a confirmation in that time (a broker under a memory or disk alarm stops answering) the pass fails, its database transaction ends and the socket is closed after at most 3 s more, which keeps a stop under the 10 s a container gets. A connection attempt in progress (up to 10 s) can outlast that stop; nothing is lost by it. Such an event may still have been kept by the broker and is then sent a second time; so can any event whose confirmation was lost. Consumers therefore stay idempotent.
- An event no queue is bound for is returned by the broker and is a failure: it stays pending with `no queue is bound for <type>` on its row and holds back every event behind it in that outbox until a queue is bound. So every kind of event must have a binding before it is first emitted. `infra/rabbitmq/definitions.json` binds the families `identity`, `opportunity`, `competition`, `offer`, `allocation`, `reserve`, `fee`, `contract`, `notification`, `audit` and `config` (the four in the middle go to `competition.events`); a test fails when a service emits a type none of them takes. `broker-provision.sh` declares the file's queues and bindings on the running broker at every release, before the services start, because the broker reads the file only at boot.
- This does not notice a missing `<service>.inbox`: the queues above take the event, so it counts as sent.
- An old sender (before this change) and a new one must not run side by side on one database: the old one does not take the sender lock. A release stops the old container before the new one starts.
- The broker's connection list names them: `opportunity-service.inbox consumer`, `opportunity-service.inbox sender`, `competition-service.inbox consumer`, `competition-service.inbox sender`, `config-service sender`.
- The queues `opportunity.events`, `competition.events`, `identity.events`, `contract.events`, `notification.dispatch`, `audit.ingest` and `config.published` come from `infra/rabbitmq/definitions.json` and collect every event of their kind (`opportunity.#` and so on). No service in this revision reads them, so they only grow: nothing reads them, they have no length limit and no alert. `competition.events` now also collects every offer, allocation, reserve and fee event, so it grows with trading. They are not the inboxes: a marketplace service reads `<service>.inbox` only. Do not purge them without a recorded decision.
- An early cancellation is kept (TD-006, competition `V25`): `opportunity.cancelled` for a competition that is not known is recorded in `opportunity_cancellation_ahead` and acknowledged (log `cancellation_kept_ahead_of_publication`); the publication that arrives later creates the competition as cancelled (log `publication_applied_as_cancelled`). A new one logs how many kept cancellations still wait for their publication (`waiting`, `oldestWaitingSince`); one that waits for long means a publication that never arrived. An early `opportunity.activated` is still refused and dead-lettered. **The rule above on replaying a publication stays, also after this is on the host:** a cancellation that was dead-lettered before `V25` is not in the table, so a publication replayed alone for such an opportunity still opens a cancelled competition. Check the dead-letter queue and `opportunity-service` first for every message older than the release that brought `V25`.
- Text changes of `contract-service` (built, not merged): every entered version of a rejection reason text puts `contract.rejection_reason_text_changed` into the outbox of `contract-service`. That outbox has one sender, the payment publisher, which runs only while `FINANCIAL_PAYMENT_PUBLISHER_ENABLED` is `true`; it is off. So these events wait there, pending, until that publisher runs, and then leave in one order with the payment events. There is no switch of their own and the publisher is not changed for them. Until then the record of a text change is the table `receipt_rejection_reason_text_version` (author and time of every version; rows are never changed or removed). A growing number of pending rows of this type in that outbox is expected and is not a fault. The event of the fee account text (`fee.account_text_changed`) is sent by `competition-service` with its other events. No service reads either of them yet.
- Open: ordering across several instances of one consumer (each marketplace service still runs as one instance while its consumer is on), declaring the queues before any event is sent.

## 4. Release and promotion (GitHub Actions)

### 4.1 Pipeline expectations

1. PR checks: lint, unit/integration (Testcontainers), SCA/secrets/SAST/Dockerfile lint, image build (SHA tag), **Trivy** image scan gate (D-088), OpenAPI validation.
2. **No Pact** in MVP CI (D-066); manual/OpenAPI contract checks as documented.
3. Merge to `main` does **not** deploy. After authorization, dispatch `deploy-vps.yml` from `main` with the exact SHA on `main`. CI and D-132 must pass for that SHA. Configure `vps-development` with a single selected branch rule for `main` and no required reviewers. Remove the development reviewer requirement only after the workflow change lands. Keep all other environment protections. Retries of the same authorized SHA need no second approval. If the environment or branch policy cannot be verified, stop.
4. The dispatch ships the Keycloak login provider jar that CI built from the same SHA into `infra/keycloak/providers` and recreates `keycloak` before identity-service provisions the sign-in flow. The repository tracks no provider binary.
5. The dispatch does not copy `var/nginx/hamsu/`. Those edge files are rendered on the host by `main-public-tls-dev.sh` and `admin-public-tls-dev.sh` and stay as they are.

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
2. Admin IdP (`keycloak-admin`) and Admin DB (`postgres-admin`) healthy; Admin Panel env configured. The realm administrator's password is in the operator's shell as `KEYCLOAK_ADMIN_ADMIN_PASSWORD`; `admin-panel` no longer holds it (D-164).
3. Explicit confirmation of **target environment** (`development` | `stage` | `production` label required by the script).
4. Do **not** run destructive recovery against an active production administrator solely as a smoke test—use an isolated environment.

### 5.2 Exact command

```bash
cd /opt/hamsu
chmod +x scripts/admin-super-admin-recover.sh
./scripts/admin-super-admin-recover.sh --env development --confirm RESET_EXISTING_SUPER_ADMIN
```

The script writes the temporary password to a mode-restricted operator file path it prints (for example under `/opt/hamsu/var/admin-recovery/`). It must not print the password to CI logs or ordinary application logs.

The temporary password is cryptographically random in every environment, development included, and must be read only from the operator file (D-131). It is never the development bootstrap value, which the realm policy refuses as well (D-164). Recovery always removes prior TOTP credentials and Admin sessions; the next sign-in must enter **setup**, never a step-up TOTP challenge for an already-enrolled authenticator.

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
   - Keycloak (build once, scan once): `keycloak-image.yml` builds `infra/docker/keycloak` once per Dockerfile content. The base is the official vendor rebuild 26.8.4-2 by digest; the build adds only labels. The job then:
     - checks that the image runs as UID 1000 without package managers and reports `kc.tracing-enabled = false`
     - allows only the finding approved in `SE-132-KEYCLOAK-26.8.4-2-OTEL-118259` (CVE, package, version and jar path)
     - pushes the image to the private `ghcr.io/robin-process-co/hamsu-keycloak` with the job's own token

     The published digest is then pinned in Compose (`pull_policy: never`, no build) and in the exception. `dependency-security.yml` pulls that digest read-only, confirms it is the image published for the current Dockerfile content, and scans it on the exception path. `deploy-vps.yml` pulls the same digest with the job's read-only token in a throwaway Docker config, checks the pulled RepoDigest, and never builds Keycloak on the host.

     **2026-12-22:** the first push was refused until the organization allowed private package creation. The retry published `ghcr.io/robin-process-co/hamsu-keycloak@sha256:80d251320f8390072b586a5ebc933c3af476662cc02264b0330c1b1c9ae6e90f`: private, linked to this repository, and refused for anonymous pulls (HTTP 403).
   - PostgreSQL (build once, scan once): `postgres-image.yml` builds `infra/docker/postgres` once per Dockerfile content, runs `verify-image.sh` (fresh init, uid 70, no gosu, 16.16), scans on the strict path (any fixable finding fails; no exception exists) and pushes to the private `ghcr.io/robin-process-co/hamsu-postgres`. `dependency-security.yml` pulls the pinned digest, confirms it matches the current Dockerfile tag, re-runs `verify-image.sh` and scans it strictly. Upgrading the running shared servers is a separate owner authorization (§2.2a).
   - Kong (build once, scan once): `kong-image.yml` builds `infra/docker/kong` once per Dockerfile content, compares its start settings with the official image, reads `infra/kong/kong.yml` with it, scans on the strict path (no exception exists) and pushes to the private `ghcr.io/robin-process-co/hamsu-kong`. `deploy-vps` pulls the digest before its first change; an older revision that names the public image is left to Compose.
   - Vault (copied, not built): `vault-image.yml` copies the official image by digest to the private `ghcr.io/robin-process-co/hamsu-vault` and checks that the digest is unchanged, that the licence file is in it and that nobody reads the package without a sign-in. `deploy-vps` pulls it with the others before its first change, in both environments; `vault-smtp-dev-bootstrap.sh` has no sign-in and expects it on the host. For a new version: change `VERSION` and `DIGEST` there on a branch `security/vault-*`, let it publish, then change the pin in `docker-compose.vault.yml`.
   - Keycloak tracing guard: `infra/security/check-keycloak-tracing.py` (CI `compose-config`) fails if `keycloak` or `keycloak-admin` could run with tracing on.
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

## Queue lifecycle policy (D-208, TD-017)

Initial settings; revised after the runtime inventory. Nothing here authorizes deletion, purge or replay.

| Class | Expiry and length limit | Alert |
|---|---|---|
| Service inbox queues carrying financial, competition, contract, identity or configuration events | none; no overflow drop | critical: no consumer for 5 minutes, or oldest ready message over 15 minutes |
| Dead-letter queues | none | critical for financial, contract or competition messages, ordinary otherwise: any message |
| Declared queues without a consumer (copies or future use) | unchanged until classified | ordinary: growth; critical: broker memory or disk alarm |
| Non-critical technical queues | set per queue when one exists, with recorded reason | ordinary: more than 1000 ready messages |

A new queue records purpose, producer, consumer, event contract, class, retention, retry, recovery and alerts before it is declared.

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-204 — Platform Maintenance Mode

**Replaced in part:** the open start-time question is decided by D-227; the choice of window in item 6 is replaced, for disruptive Maintenance, by D-236 items 40 to 48.

- **Decision:**
  1. The Admin Panel has a Maintenance section: activation, deactivation, effective status, configurable Persian and English announcement with preview, confirmation, history and audit. No deployment scheduler or infrastructure orchestration; the mode stops no container, runs no script, migration or pipeline.
  2. Activation and deactivation are exclusive to the Super Admin, enforced in the backend, not delegable by role assignment; authentication, MFA and reauthentication stay.
  3. While active, no new tender or auction competition commences, enforced in the backend including scheduled activation and against races. The announcement shows on every authenticated user's dashboard, without internal detail or completion promises; no mandatory SMS or email.
  4. Existing competitions and reservations complete before downtime; nothing is terminated, invalidated, cancelled or extended (D-025), and no emergency commercial policy is added without owner approval; a genuine emergency conflict is escalated.
  5. The state survives restarts and deployments; if it cannot be determined, no new competition commences.
  6. The technical team chooses the window (preferably night) after checking affected competitions and reservations, under existing backup, migration, recovery, security and deployment governance, verifies health, data and event integrity, authentication, authorization and acceptance, and then the Super Admin deactivates. Deactivation enables no otherwise disabled function, changes no published condition and starts no expired competition.
- **Technical determination TD-014 (MasterAgent, as delegated):** the only commencement path is the scheduled activation in `opportunity-service`; it keeps the authoritative state and its history and checks it in the same database transaction that activates (row lock), so activation and maintenance serialize. The Admin Panel changes it through an internal Super Admin call; announcement text is versioned through the configuration mechanism; dashboards read the state from the backend. A missing or unreadable state counts as active for commencement. Permission: `system:maintenance`, held only by the Super Admin (D-189), never assignable.
- **Open:** a published opportunity whose start time falls inside maintenance. Until decided, the feature is not activated with such an opportunity pending.
- **Amendment (2026-12-26, owner approval of OD-034):** a start time that falls inside maintenance is decided by D-227; two cases it does not state are open there.
- **Amendment (2026-12-26, OD-044):** planned Maintenance occurs outside the permitted competition operating hours (D-236). Under D-236 item 39 it is planned around all previously approved competition schedules, including exceptions and approved remainders.
- **Amendment (2026-12-26, OD-044 Part 5):** planned disruptive Maintenance has an expected start and end set by the Super Admin and is blocked while it conflicts with competitions, reservations or commercial deadlines (D-236 items 40 to 48). This replaces the earlier open choice of window in item 6 for such Maintenance.

#### D-205 — Independent invoice issuance control

- **Decision:**
  1. The Admin Panel financial settings have an Invoice Issuance control (enabled/disabled, effective status, Persian and English labels, confirmation, history, audit), changeable without redeployment, independent of Maintenance Mode and other financial switches.
  2. Only the Super Admin changes it, enforced in the backend, not assignable; authentication, MFA and reauthentication stay.
  3. It is enforced on every invoice-generation path, including closing, scheduled, event-driven, retry, recovery and administrative ones, without races or duplicates; if the state cannot be determined, no invoice is issued.
  4. Disabling deletes or voids nothing and removes no debt, contract, payment obligation, payment, settled volume or audit record; obligations awaiting an invoice are preserved and reconciled.
  5. Re-enabling respects every other financial gate; pending obligations are processed only when activation and reconciliation prerequisites are met, under their original terms, without duplicates.
  6. Creating, merging or deploying the control authorizes no real invoice issuance. No new fee, penalty or deadline is introduced.
- **Technical determination TD-015 (MasterAgent, as delegated):** `competition-service`, the only issuer today, owns the state and history. Invoices are created in the allocation transaction, which reads the state under a row lock; when disabled or absent it records instead one pending obligation per allocation and liable side (amount basis, rate, tariff version, parties, time) in the same transaction and issues no invoice or invoice event. Reconciliation is an explicit, audited, idempotent Super Admin action after prerequisites, unique per allocation and side. Default is disabled. Permission: `financial:invoice_issuance`, Super Admin only (D-189).

#### D-206 — System Monitoring and Alerts

- **Decision:**
  1. The Admin Panel has a monitoring section: overview with healthy, unhealthy, unavailable, unknown and stale kept apart; categories, severity, technical recipients (mobile and email), channels, history, occurrence, recovery and resolution, delivery status, configuration history and audit.
  2. The Super Admin controls alert configuration and recipients, enforced in the backend; read access follows central RBAC.
  3. Critical alerts go by SMS, email and the panel; ordinary alerts by email and the panel; with deduplication, recovery detection, rate limiting and delivery-failure tracking; an unresolved critical failure is never silently suppressed.
  4. Infrastructure monitoring and critical delivery do not depend solely on the application, its database or `notification-service`; a monitor on the same server is not evidence of server-outage detection; limitations are reported.
  5. No paid service, server or platform without approval. Real SMS waits for the approved SMS infrastructure; simulated is never reported as real.
  6. Alerts, logs, repository and CI carry no recipient data, credentials or sensitive detail.
- **Technical determination TD-016 (MasterAgent, as delegated; Agent1 confirms in design):** three parts without new paid resources: (a) a small watcher on the existing server, outside the application services, with its own last valid configuration and history, checking services, databases, broker and queues, synchronization, certificates, backups, disk and resources; (b) an external observer as a scheduled GitHub Actions workflow probing only public health addresses, printing only status, whose failure notifies by GitHub; (c) the panel as configuration and visibility. Permissions: `system_monitoring:view` (delegable), `system_monitoring:configure` (Super Admin only).

#### D-261 — Planned Maintenance outside competition operating windows

- **Decision:**
  1. Planned Maintenance takes place outside competition operating windows and overlaps no active or approved scheduled competition.
  2. Conflict detection includes approved scheduling exceptions and automatic remainder competition schedules.
  3. Planned Maintenance is not activated while a conflict exists.
  4. No competition is rescheduled, shortened or extended to accommodate Maintenance.
  5. Previously approved commercial deadline safeguards are preserved (D-236 items 40 and 46).
  6. The function is developed for production operation and blocks no current development, integration or deployment.
  7. A paused commercial deadline does not prevent planned Maintenance outside competition operating windows, provided no other scheduling conflict exists.
  8. The exact remaining time of paused deadlines is preserved, and no deadline resumes during disruptive Maintenance.
  9. After Maintenance, a deadline resumes only after valid identity clearance and authorized continuation.
  10. All relevant transitions are audited.

#### D-271 — Role of the Iranian server

- **Decision:**
  1. The Iranian server is a Test/Stage environment.
  2. The existing development server is preserved; the Iranian server is neither production nor its replacement.
  3. It is used for identity verification acceptance and Iranian provider integration testing.
  4. Environment configuration, credentials and data are kept isolated.
  5. The approved integrated release may be deployed to it after readiness verification.
- **Limit:** this release only; later deployments need their own authorization. The role alone authorizes no live provider call and no real identity data.

## Approved 2026-12-28, pending implementation

The Decision Log is canonical.

- **D-280:** a deployment that interrupts or materially affects users or time-sensitive commercial operations is disruptive maintenance; non-disruptive deployments are not unnecessarily restricted. Maintenance Mode ends only after service health and operational readiness are verified. This puts no unnecessary restriction on current development, testing or deployment.
