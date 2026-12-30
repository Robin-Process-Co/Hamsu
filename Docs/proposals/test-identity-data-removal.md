# Removal of real identity data from Test/Stage after acceptance

**Status:** Proposal for review. Nothing here has been run, and this document authorizes no deletion.
**Rule:** D-272 (real identities in authorized acceptance sessions on Test/Stage only) and the owner's answer of 2026-12-30: after acceptance only non-personal test evidence and the consent records are kept; the removal and its backups need a reviewed procedure; the deletion needs a separate authorization at that time.
**Scope:** the Test/Stage server (D-271). It does not apply to the development server or to production, and it settles no retention period (D-278).

## 1. Approach

**The data stores of Test/Stage are replaced as a whole. No single row is deleted.**

- Evidence, decisions and acceptances are append-only by design. Deleting single rows would mean switching those guards off, and nobody could show afterwards that every place was found.
- A database keeps deleted content in its files and logs until the space is used again. A new volume does not.
- Test/Stage holds test records only. The configuration comes back from the repository, the release and a new publication.

The condition is that Test/Stage holds nothing that must stay. Step 2 checks this; if it is not so, the procedure stops and the owner decides.

## 2. Where the data can be

| Place | Personal content | Treated by |
|---|---|---|
| `PG-identity` | Names, national numbers, passport details, contacts, provider results, evidence | New volume |
| Private file store, bucket of identity evidence | Document images, video | New volume |
| Main Keycloak and its database | User name, e-mail address, password hash, sessions | New volume |
| `PG-notification` | Recipients in masked or encrypted form, provider message ids | New volume |
| `PG-audit`, `PG-admin`, other service databases | References to accounts and cases; reasons typed by operators | New volume, except as in section 3 |
| Redis, RabbitMQ | Sessions, account and party ids, events in queues and dead-letter queues | New volume |
| Container logs, edge logs, broker and database logs | Should hold no such value; counted in step 3 | Removed with the containers |
| Backups on the server (`var/backups`): before each release, and recovery sets | A copy of everything above | Step 7 |
| Copies of those backups elsewhere, on the other server or with the owner | The same | Step 7; each copy is named in the inventory |
| Snapshots of the hosting provider | A copy of the disk | Asked at the provider; the answer is recorded |
| Finnotech, Magfa, the mail provider, the CDN | What was sent to them | Outside our control; their agreements apply. The participant is told this before consenting |
| Devices of the participants and reviewers | Screens, downloads | Each person confirms that nothing was kept |

## 3. What is kept

1. **Consent records**: who consented to what, when and in which wording. They are personal data and are kept apart from Test/Stage, encrypted to the recovery key, with a named keeper.
2. **Non-personal test evidence**: case codes of the acceptance plan, results, times, software revision and counts. A case code is linked to a person only in the consent record.
3. **The record of the removal** itself (step 9).

Nothing else is exported. An export with a name, number, address, image, video or provider answer is refused at the review of step 4.

## 4. Procedure

| Step | What | Who | Stop when |
|---|---|---|---|
| 1 | Written authorization of the owner for this removal: server, volumes and backups by name, and date | Owner | Any of them is missing |
| 2 | Inventory: volumes, databases with row counts, buckets with object counts, backups with date and SHA-256, copies elsewhere. Counts only | Operator | A record exists that is not a test record, or a copy cannot be located |
| 3 | Search of the logs for the participants' values with the existing counting script; each person enters their own values, only counts are shown | Participant and operator | A count is not zero: handled as an incident first |
| 4 | Export of section 3, reviewed by a second person | Operator, reviewer | The review finds personal data in the test evidence |
| 5 | Proof that the kept material opens and is complete | Keeper | It does not open |
| 6 | Maintenance; stop of all services; **new volumes** for the stores of section 2; first start as on a host without data (runbook §1.1b); configuration and the first Super Admin as at the installation | Operator | A volume is in use by something else, or its name differs from the authorization |
| 7 | Deletion of the backups made since the first real identity was entered, on the server and in every other place of the inventory. Older ones stay | Operator, each keeper | A backup is not in the inventory |
| 8 | Check: every store empty of accounts, cases and objects; old volumes and backups gone; search of step 3 repeated | A person other than the operator | Anything is left |
| 9 | Record: authorization, inventory before and after as counts, times, persons, what could not be checked | Operator | |

Vault is not replaced: it holds provider and service secrets and no identity data. The Super Admin's second factor and the operators' accounts are created again.

**No way back.** After step 6 the old state exists only in the backups, and after step 7 nowhere. Step 7 therefore begins only after step 8 has passed for the stores and the owner has confirmed it.

**Limits.** The space of a deleted file on a virtual disk may be read again by the hosting provider until it is overwritten. Whether the provider erases it is asked in step 2 and recorded, not assumed.

## 5. During the acceptance

- One backup is made before the first real identity is entered. Everything made later is subject to step 7.
- No recovery set or copy goes to another place during the sessions without an entry in the inventory.
- The period with real data is kept short: sessions on agreed days, removal planned with them.
- A participant who withdraws consent is not removed alone. Their data go with this procedure, which is then brought forward; the owner decides the date. This is said before consenting.

## 6. Open points

1. Who keeps the consent records, where and how long (D-278; legal review).
2. Who is the second operator for steps 4 and 8.
3. Whether the hosting provider makes snapshots, and how it erases disks.
4. Whether a withdrawal needs a faster way than section 5.
5. A rehearsal with synthetic data on a disposable host before the first real session.
