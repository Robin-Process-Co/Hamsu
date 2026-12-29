# Least privilege for databases and object storage

**Status:** PROPOSED. Ordered by the owner directive of 2026-12-25; no decision number is assigned. Nothing here is active until its gate in §8 has passed.
**Owner of this document:** Agent1 (infrastructure and security). Financial rules stay with `FEE-tiered-settled-volume.md` and the fee documents (Agent2).
**Baseline it implements:** `architecture.md` §8.2 (least-privilege database roles per service, private object storage) and §8.4 (database passwords rotate quarterly; the directive states 90 days).

## 1. Findings in the repository

These come from the Compose files, scripts and code at `1f7c11b`. They are not statements about a running server; `infra/scripts/access-inventory.sh` collects those before each release, in a file on the server that only root can read. The public deployment log gets only counts of differences.

| No. | Finding | Where | Severity |
|---|---|---|---|
| F1 | All seven main services and the main Keycloak use the initial PostgreSQL account, which is a superuser, with one shared password | `docker-compose.dev.yml` | High |
| F2 | The Admin panel holds the same account for the identity database, for one read-only report. This crosses the boundary between the Admin and the Main plane | `IDENTITY_DATABASE_URL`, `registration-email-delivery.ts` | High |
| F3 | The Admin panel and the Admin Keycloak share the initial superuser of the Admin server | `docker-compose.dev.yml` | High |
| F4 | A superuser skips every grant, can switch off triggers and can run programs in the database container. Database guards are therefore no protection against a compromised service | Consequence of F1 and F3 | High |
| F5 | identity-service and the Admin panel create and change their schema at start, with their runtime account | `schema-bootstrap.ts`, `admin-db.ts` | Medium |
| F6 | Migrations, operations scripts, backup and services share the same account | `marketplace-flyway-dev.sh`, backup scripts | Medium |
| F7 | Passwords come from the environment, with development defaults, and not from Vault. There is no rotation procedure | `docker-compose.dev.yml` | Medium |
| F8 | The Admin database server is attached to the network of the main services | `postgres-admin`, `backend-net` | Medium |
| F9 | Object storage starts without identities. No consumer has a credential of its own | `minio` service | High before any file is stored |
| F10 | The stage and production files are overlays on the development file. They set production mode and refuse missing secrets (operations-runbooks.md §1.1a), but the shared database superuser stays | `docker-compose.stage.yml`, `docker-compose.prod.yml` | High before promotion |

Already right: the Admin directory reads the identity database with its own read-only role (`identity-read-role.sql`), and no service connects to the database of another service.

Outside this directive, same pattern: RabbitMQ and Redis each have one shared account. The Redis database number is not a security boundary.

## 2. Database identities

Each service database gets these roles. All are `NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`.

| Role | Login | Purpose |
|---|---|---|
| `<svc>_owner` | no | Owns the database, schema and every object |
| `<svc>_migrate` | yes | Used only by the migration job; may become the owner. Its password is issued for one run and expires afterwards |
| `<svc>_runtime` | no | Holds the data grants of the service, and nothing else |
| `<svc>_app_a`, `<svc>_app_b` | yes | The two logins of the service. They inherit `<svc>_runtime` and cannot switch to another role |

Special identities:

| Role | Rights |
|---|---|
| Identity read role (exists) | Read-only on the listed identity tables; the e-mail delivery table is added, which removes F2 |
| `competition_import` | The only login that may write `volume_ledger_milestone`. Created for an authorized import and disabled afterwards |
| `keycloak_app`, `keycloak_admin_app` | Own their Keycloak database only. Keycloak changes its schema at an upgrade, so owner and runtime stay one role here; this is a stated exception |
| `platform_backup` | Reads all data for `pg_dump`; cannot write |
| Initial superuser | Infrastructure administration and recovery. After the transition it is accepted only on the local socket inside the database container, never over the network, and no container holds its password |

Restoring runs as an administrator in the isolated drill container or in an authorized recovery, never as a role of the live services. Role passwords are not part of a backup: after a recovery they are issued again. Recovery therefore does not depend on an old Vault copy.

## 3. Grants

- `PUBLIC` loses `CONNECT` on every database and all rights on the schema. A role can connect to its own database only.
- Runtime roles never get `CREATE`, `TRUNCATE`, `TRIGGER`, `REFERENCES` or ownership, and nothing on the migration history.
- One grant file per service is the only source. The migration job applies it after every migration. A table without an entry fails CI, so a new table can neither be forgotten nor open by default.
- Append-only tables get `SELECT` and `INSERT` only. The triggers stay as the second barrier.
- `UPDATE` is granted by column where the service changes only some columns.
- `DELETE` only where the service deletes today, for example expired tokens and the local configuration copy.
- No `SECURITY DEFINER` function is introduced.

### 3.1 Invoice numbering (D-180)

| Table | Runtime role |
|---|---|
| `invoice` | `SELECT`, `INSERT`, `UPDATE (status, settled_at, updated_at)` |
| `invoice_number_counter` | `SELECT`, `INSERT`, `UPDATE (last_value)` |
| Settlement, transition, volume entry, tier and correction tables | `SELECT`, `INSERT` |
| `volume_ledger_milestone` | `SELECT` |

Tests connect as `competition_app_a` itself and cover a normal issuance and each forbidden operation: delete, truncate, change of a number, amount or party, counter jump, reuse of a committed number, a taken number without an invoice, disabling a trigger, changing the replication role.

Limits that no grant removes: a compromised service can still insert an invoice with a false issue time or for an allocation that does not deserve one, and it can hold an advisory lock of its own database.

## 4. Credentials and the 90-day rotation

- Each login has its own secret in Vault, delivered as a file by the service's own Agent and AppRole, as for the existing service identities. No database password stays in the environment.
- Two logins alternate. While `a` is in use, `b` gets a new password. The file then names `b`, the service opens new connections with it and lets running work finish. After every instance has moved, `a` is disabled. No restart and no gap.
- If a step fails, the login in use is untouched and the service continues with it.
- The provisioning script runs through the approved deployment path and reaches PostgreSQL on the local socket. Vault gets no standing privileged database account; its database engine would need one.
- The final deployment check reports the age of each login: a warning from day 75, a failure from day 90.
- The initial superuser password is replaced once, after no container uses it, because every service has held it.
- Keycloak reads its password at start, so its rotation needs a planned restart.

## 5. Object storage

The existing storage stays. Each consumer gets a bucket and an identity of its own; a key prefix is not a boundary.

| Consumer | Bucket content | Rights | State |
|---|---|---|---|
| opportunity-service | Opportunity and offer documents | read, write | Code exists, storage not configured |
| identity-service | KYC and KYB evidence | read, write | Bucket and credential in code; no upload route |
| contract-service | Payment evidence, signed contracts | read, write | Stores nothing today |
| notification-service (support) | Support attachments | read, write, delete (rejected or expired files) | On its branch; no storage bound |
| Admin panel | None. It reads through the owning service | none | Rule |
| Marketing publication | Published content only, never mixed with private buckets | none yet | No consumer exists |
| Provisioning | Creates buckets | administration, not held by any service | New |

- Unsigned requests are refused at the S3 port. The internal ports of the storage (filer, volume, master, gRPC) are closed by the network: signing alone is not relied on there. They are not reachable for services that do not store files; otherwise they would pass around the S3 credentials.
- `infra/scripts/storage-access.test.sh` checks the separation with the pinned image.
- With this image the right to write a bucket includes the right to delete in it. For evidence that must not disappear, the credential alone is therefore not enough: before the first real file, either versioning or object lock is proven with this image, or the backup of the bucket is the stated protection. This is part of G9.
- A malware scanner gets the bytes from the owning service and has no storage credential.
- Encryption at rest and the backup of buckets are required by `architecture.md` and `operations-runbooks.md` and are a gate before the first real file.

## 6. Transition

Each step is a release of its own, passes CI and keeps the previous path until the next step has been accepted.

1. **Evidence.** Inventory at the deployment gate: roles, owners, sessions, migration versions, invoice count.
2. **Boundary between the planes.** Admin report through the read-only role; `postgres-admin` leaves the network of the main services; `infra/scripts/network-hardening-ports.py`, which expects it there, changes in the same release.
3. **Schema changes out of the services.** identity-service and the Admin panel no longer change their schema at start; a one-shot job of the deployment does. identity-service keeps its own ledger (`schema_bootstrap`, by file name). It is not converted to Flyway: three applied files share the version V7, which Flyway refuses, and applied migrations are never renamed. The same applicator runs as a job instead, and the job fails the release on any error: today identity-service logs a failed schema change and keeps running. That identity-service stays outside Flyway differs from D-084 and `architecture.md` §15.2 and needs an owner decision (§9). The same release teaches the migration scripts to accept both the present owner and `<svc>_owner`, and to act as the owner when they create objects.
4. **Roles and ownership.** Only after step 3 is live and accepted. Create roles, move ownership object by object, apply the grants. The services still use the old account, so nothing changes for them.
5. **Credential files.** Services read the connection from a file and change it without a restart.
6. **Switch service by service:** config, contract, notification, audit, opportunity, competition, identity, Admin panel, then both Keycloaks. Each switch is verified before the next.
7. **Close.** The superuser leaves the network and the Compose files, its password is replaced, the backup uses its own role.
8. **First rotation** of all logins as proof, and a restore drill with newly issued passwords.
9. **Storage** identities, before the first consumer is configured. This does not depend on steps 3 to 8.

**Rollback.**

| Reached | A service goes back by | Not possible any more |
|---|---|---|
| Steps 1 to 3 | Redeploying the previous revision | |
| Steps 4 to 6 | Redeploying a revision that contains step 3. The old account still works | A revision from before step 3: its migration script stops at the new owner, and its start-up schema changes would create objects with the wrong owner |
| Step 7 and later | A revision that already uses the restricted logins | Everything before step 6 |

If an older revision is unavoidable after step 4, ownership is first given back with the tested reverse of the step 4 script. A backup with a verified restore precedes every step.

## 7. Relation to the invoice migration (V10)

- Before V10, the read-only invoice count must be zero. Any other value stops the release before any database is changed (the check is part of the migration script on the branch of V10, not of the inventory, which only reports); the historical numbering is then assessed with Agent2.
- V10 and V11 may be applied before step 6, because the marketplace and all financial functions are off.
- No real invoice may be issued before competition-service and contract-service run with their restricted logins.

## 8. Acceptance gates

| Gate | Evidence |
|---|---|
| G1 | Inventory of the live servers is recorded and matches the expected state |
| G2 | Every service suite passes while connected with its restricted login |
| G3 | For every runtime login: DDL, `TRUNCATE`, trigger changes, role changes, connection to another database are refused |
| G4 | D-180 tests pass as the real runtime login |
| G5 | Migration from the live versions, ownership change, its reverse and repetition are tested, for the Flyway databases and for the ledger of identity-service; no table lacks a grant entry |
| G6 | Rotation under load without a failed request; a rotation interrupted at each step leaves the service working |
| G7 | Restore drill including newly issued passwords |
| G8 | After the switch the inventory shows no superuser session of a service |
| G9 | Storage: no unsigned access on the S3 and filer ports; master, volume and gRPC ports are not reachable from application containers; no access, listing or copy to the bucket of another consumer; a deleted private file can be recovered |

## 9. Open for the owner

- Whether identity-service may keep its own migration ledger. D-084 names Flyway for every service; the three applied files with version V7 prevent a plain conversion (step 3).
- Whether the 90-day failure from §4 may stop a release, or only warn.
- Who runs the rotation when no release is due.
- Separate accounts for RabbitMQ and Redis.
- Storage retention, legal deletion and content for marketing publication.
