# Backup, restore and disaster recovery: design

**Status: proposal for review.** Decisions D-187 and D-194 approve the policy. This document describes how it is built. It activates, deploys and grants nothing, and it claims no recovery readiness.

## 1. Principles

1. **The Admin Panel plans and shows; the host acts.** The Panel stores schedules and requests. A root-owned scheduled job on the host carries them out, installed in the same way as the certificate renewal. There is no new service, and the Panel receives no access to Docker, the shell or backup files.
2. **The host job does not trust the Admin database.** It knows a fixed set of actions and refuses everything else. Every value is validated again on the host by type, range and allowed form. No command, path, container name or script comes from data.
3. **A server that writes backups cannot read them.** Backups are encrypted to a public recovery key. The private key is created and kept away from the server.
4. **Recovery works without the Panel and without the application**, from the runbook, the backup set and the private key.
5. **Nothing is deleted without an approved retention rule.** Until one exists the job only watches free space, warns, and refuses to start a backup that does not fit.

## 2. Coverage

The table is the target. Coverage of a row is claimed only with the evidence of a restore; what is covered at present is reported to the owner and not recorded in this repository.

| Data | Source | Treatment |
|---|---|---|
| All databases of the Main and Admin PostgreSQL servers, including both Keycloak databases, with roles and grants | `pg_dump`, `pg_dumpall --globals-only` | Before each release and by schedule; encrypted, integrity-checked and restored into isolated containers |
| Uploaded files | Object store | In every set |
| Vault data | File storage: copied while Vault is paused, never while it is writing | In every set |
| Vault recovery material | Owner's custody only | Never part of an automatic backup |
| Host configuration, secret files, certificates | Named list of paths in the script | In every set |
| Broker definitions, Compose files, scripts | Git; the set records the exact commit | Recorded in every set |
| Broker messages, Redis | Not backed up. See section 5 | By design |

**What a recovery depends on.** Without these a set is worthless, however often it succeeded:

| Needed | For |
|---|---|
| Private recovery key and its passphrase | Opening a complete set |
| Backup passphrase | Opening the dumps made before each release |
| Vault unseal key | Opening the restored Vault, and with it the provider credentials and the contact and signing keys |
| Repository at the recorded commit, and the images | Starting the platform |

Custody of the first three follows Decision D-194. Its state is reported to the owner and is not recorded in this repository.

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
- The independent backup server is a condition of production (D-187 item 6). CI is to test both protocols against real servers in containers.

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
| Overview | Last successful backup, next scheduled backup, last restore test with its result, last integrity check, free space, open failures, and whether custody of the recovery material is reported complete, with the date |
| Sets | List, contents, integrity, copies, result of the restore test |
| Plan | Schedule, retention, destination |
| Requests | Back up now, verify a set, restore into isolation |
| History | Every request, change and result |

**Failures are shown sanitized:** kind, time and set. Paths, hosts, tool output and values stay on the server. Keys, passwords, recovery material and sensitive infrastructure settings are never shown.

The Panel cannot change the recovery key, turn on an active restore, choose paths or delete a set by hand.

**Readiness is a statement of evidence.** It shows what was proven and when. A finished backup without a proven restore is shown as "not proven".

### 6.1 Failure detection and notification (D-194)

| Case | Detected by |
|---|---|
| Backup failed; set damaged; verification or restore test failed; destination unreachable; recovery prerequisite missing | The host job, which reports the case |
| Backup missed; server or notification service down | Only something outside the host, because a job cannot report its own absence |

- **Inside the platform** the job reports `backup.problem` and `backup.recovered` with the kind, job, set and time. One notice per case and one on recovery. Routes, contacts and texts are managed like the other operator alerts. The names are proposed.
- **Outside the platform** the independent monitor of D-178 expects a success report by a due time.
- Whoever releases reads the result of the backup (runbook §2.2b). No other sending path is added as a stopgap.

## 7. Data and interfaces

- Admin database: plan (versioned), request, set, copy, event. Events are append-only.
- The host job signs in with a database role of its own. It reads plans and requests and writes sets, copies and events. It has no access to other tables.
- A request has an identifier and is carried out once. If the job ends without a result, the request is "unknown", never "failed" and never repeated automatically.
- The interfaces belong to the internal Admin documentation of TASK 17. They are not part of any public document, contain only synthetic examples and offer no "try it" function.

## 8. Permissions (named under D-191, not registered)

`backup:view`, `backup:run` and `backup:plan_manage` can be delegated. `backup:destination_manage` and `backup:restore` belong to the Super Admin only. A restore requested in the Panel goes into isolation; an active restore needs the separate authorization of this design. Details: `permission-matrix.md`, part B.

## 9. Tests

| Level | What it is to show |
|---|---|
| Simulated | Refusal of invalid plans, unknown actions, wrong host key or certificate, a full disk, a changed file |
| Isolated, real software | PostgreSQL, object store, Vault, SFTP and FTPS servers in CI: complete set, loss of everything, recovery from the set and the private key alone |
| Real | Remote copy to the independent server and a complete exercise there |

None of these tests exists yet. The three levels will be reported separately. The exercise is to measure the time against the recovery target of four hours.

## 10. Order of work

| Step | Content |
|---|---|
| B1 | This design and the related documents |
| B2 | Complete set, public-key encryption |
| B3 | Schedule, free-space warning, failure detection of §6.1 |
| B4 | Remote copies |
| B5 | Tables, database role, internal interface, history |
| B6 | Screens |
| B7 | Complete isolated recovery, including Vault and the steps of section 5 |
| B8 | Active restore, delivered switched off |

## 11. Open for the owner

1. How long sets are kept, and how many at least.
2. Details of custody beyond the procedure of `operations-runbooks.md` §2.2c.
3. Who confirms an active restore while there is one administrator.
