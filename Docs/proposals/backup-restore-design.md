# Backup, restore and disaster recovery: design

**Status: proposal for review.** Decision D-187 approves the policy. This document describes how it is built. It activates, deploys and grants nothing, and it claims no recovery readiness.

## 1. Principles

1. **The Admin Panel plans and shows; the host acts.** The Panel stores schedules and requests. A root-owned scheduled job on the host carries them out, installed in the same way as the certificate renewal. There is no new service, and the Panel receives no access to Docker, the shell or backup files.
2. **The host job does not trust the Admin database.** It knows a fixed set of actions and refuses everything else. Every value is validated again on the host by type, range and allowed form. No command, path, container name or script comes from data.
3. **A server that writes backups cannot read them.** Backups are encrypted to a public recovery key. The private key is created and kept away from the server.
4. **Recovery works without the Panel and without the application**, from the runbook, the backup set and the private key.
5. **Nothing is deleted without an approved retention rule.** Until one exists the job only watches free space, warns, and refuses to start a backup that does not fit.

## 2. Coverage

"Exists" means that code for it is on `main`. Coverage of a row is claimed only with the evidence of a restore.

| Data | Source | State |
|---|---|---|
| All databases of the Main and Admin PostgreSQL servers, including both Keycloak databases, with roles and grants | `pg_dump`, `pg_dumpall --globals-only` | Exists: before each release, encrypted, integrity-checked and restored into isolated containers |
| Uploaded files | Object store | Planned |
| Vault data | File storage: copied while Vault is stopped or sealed, never while it is writing | Planned |
| Vault recovery material | Owner's custody only | Never part of an automatic backup |
| Host configuration, secret files, certificates | Named list of paths in the script | Planned |
| Broker definitions, Compose files, scripts | Git; the set records the exact commit | Exists |
| Broker messages, Redis | Not backed up. See section 5 | By design |

## 3. One backup set

- A set has one identifier, one start time and one manifest: every part with its size, SHA-256, source version and the deployed commit.
- The databases of the market, contract, configuration and notification services belong together. Their writers are paused while the dumps run, so that no event is half inside the set. The files are copied after the dumps, so that every stored document row has its file.
- The restore test runs on the dumps before they are encrypted. After encryption the job records the hash of each encrypted file, and every later copy is compared with it.
- Encryption uses GPG, as `architecture.md` §12 requires, with the public recovery key. Its fingerprint is pinned on the host.
- A set is complete or it is marked failed. A failed set is never offered for a restore.

## 4. Remote copies

- SFTP with a pinned host key, or FTPS with certificate and name verification. Plain FTP does not exist as an option, and there is no fallback from one to the other.
- Credentials live in Vault. The Panel writes them and never reads them back.
- The remote account should only be able to add files. A copy is complete when the remote size and hash agree.
- A changed destination is audited and reported to the recipients of critical alerts, and it is used only after a successful connection test.
- The independent backup server is provided before production (D-187 item 6). Until then CI tests both protocols against real servers in containers.

## 5. Restore

Every restore records who asked, the set, the scope and the result.

**Checks before anything starts:** integrity of the whole set, PostgreSQL and application version, migration state, free space, no other backup, restore or release running.

**Into isolation.** It can be requested in the Panel. It uses disposable containers without published ports and without a route to live services, and it removes only what it created.

**Into the active environment.** Switched off. The switch is a setting on the host and is not visible to the Panel as something to change. It needs the owner's authorization for that restore, a fresh backup of the present state, maintenance mode and a confirmation on the server itself.

**After a restore, before services start:**

| Step | Reason |
|---|---|
| Restore opportunity and competition together; contract and competition together | Each holds facts of the other, and nothing repairs a difference |
| Do not restore configuration to a point older than its readers | Readers never move back to an older version |
| Keep all sending off; mark unfinished messages as "unknown" | They may already have been sent |
| Void unused verification codes | They belong to the time before |
| Look at messages still in the broker and decide about them | They may describe records that no longer exist. Removing them is a named, confirmed step |
| Clear stored command answers and event markers in Redis | Otherwise a repeated command reports an effect that was undone |
| Decide about overdue scheduled jobs | They run as soon as the workers start |
| Check that every document row has its file, by count and hash | A row without a file cannot be opened |
| Check accounts, permissions, recipients and routes that were changed after the backup | A revoked right would be valid again |
| Run the retention clean-up again | Deleted records come back |

## 6. What the Panel offers

| Area | Content |
|---|---|
| Overview | Last successful set, last proven restore, free space, next run, open failures |
| Sets | List, contents, integrity, copies, result of the restore test |
| Plan | Schedule, retention, destination |
| Requests | Back up now, verify a set, restore into isolation |
| History | Every request, change and result |

The Panel cannot change the recovery key, turn on an active restore, choose paths or delete a set by hand.

**Readiness is a statement of evidence.** It shows what was proven and when. A finished backup without a proven restore is shown as "not proven".

## 7. Data and interfaces

- Admin database: plan (versioned), request, set, copy, event. Events are append-only.
- The host job signs in with a database role of its own. It reads plans and requests and writes sets, copies and events. It has no access to other tables.
- A request has an identifier and is carried out once. If the job ends without a result, the request is "unknown", never "failed" and never repeated automatically.
- The interfaces belong to the internal Admin documentation of TASK 17. They are not part of any public document, contain only synthetic examples and offer no "try it" function.

## 8. Permissions (proposed, not registered)

Four independent rights are needed: see the state, request a backup or an isolated restore, change plan and destination, take part in the authorization of an active restore. Names and holders go to the owner in the permission matrix. The Super Admin may manage backups under D-187 once the rights are approved and registered.

## 9. Tests

| Level | What it shows |
|---|---|
| Simulated | Refusal of invalid plans, unknown actions, wrong host key or certificate, a full disk, a changed file |
| Isolated, real software | PostgreSQL, object store, Vault, SFTP and FTPS servers in CI: complete set, loss of everything, recovery from the set and the private key alone |
| Real | Remote copy to the independent server and a complete exercise there. Open until that server exists |

The three levels are reported separately. The exercise measures the time against the recovery target of four hours.

## 10. Order of work

| Step | Content |
|---|---|
| B1 | This design and the related documents |
| B2 | Complete set, public-key encryption |
| B3 | Schedule, free-space warning, failure alerts |
| B4 | Remote copies |
| B5 | Tables, database role, internal interface, history |
| B6 | Screens |
| B7 | Complete isolated recovery, including Vault and the steps of section 5 |
| B8 | Active restore, delivered switched off |

## 11. Open for the owner

1. How long sets are kept, and how many at least.
2. Names and holders of the backup permissions.
3. Who confirms an active restore while there is one administrator.
