# Operational configuration platform — plan, bootstrap, proposals and decision register

- **Status:** Sections 1–3 describe what Decisions D-153 and D-154 approved and how it is built. Sections 4–11 are kept as the record of what was proposed and reviewed. **Section 12 states the owner decisions of 2026-12-24 (D-155 to D-160) and wins where an earlier section differs.**
- **Owners:** `config-service`, Admin configuration management and the marketplace consumers — Agent2. Keycloak, service authentication, Vault and deployment — Agent1.
- **Governing decisions:** D-057, D-103, D-104, D-116, D-069, D-153, D-154, D-155, D-156, D-157, D-158, D-159, D-160.

## 1. Implementation plan

| Part | Where | State |
|---|---|---|
| Published versions, entries, outbox, consumer status, immutability triggers | `services/config-service/flyway/sql/V2__config_store.sql` | Implemented |
| Typed setting registry | `services/config-service/src/config/registry.ts` | Implemented |
| Publication, validation, history and retrieval APIs (`/internal/config`, not in Kong) | `services/config-service/src` | Implemented |
| Synchronization: start, event, reconciliation, atomic replacement, forward-only versions | `services/{opportunity,competition}-service/src/infra/config-sync.ts`, `V7__config_sync_state.sql`, `V8__fee_conditions_and_sync_policy.sql` | Implemented |
| Drafts, approvals, publication, audit, four permission keys, screens in Persian and English | `admin/src/lib/config-*.ts`, `admin/src/pages/api/config`, `admin/src/pages/system/configuration` | Implemented |
| Runtime wiring: Compose service, databases, Admin IdP client `CONFIG_COMMAND_*`, Vault secret | Agent1 | Not deployed |
| Service credential for consumer retrieval | Owner decision, then Agent1 | OPEN (§6) |

### Runtime names

| Process | Variables |
|---|---|
| `config-service` | `DATABASE_URL`, `RABBITMQ_URL`, `ADMIN_OIDC_ISSUER`, `ADMIN_SIGNING_KEYS_FILE`, `ADMIN_PANEL_CLIENT_ID`, `CONFIG_COMMAND_CLIENT_ID` (allowlist), `CONFIG_COMMAND_AUDIENCE`, `CONFIG_READ_OIDC_ISSUER`, `CONFIG_READ_JWKS_URL`, `CONFIG_READ_AUDIENCE`, `CONFIG_READ_CLIENTS` (`client=service` pairs) |
| Admin Panel | `CONFIG_COMMAND_BASE_URL`, `CONFIG_COMMAND_CLIENT_ID`, `CONFIG_COMMAND_CLIENT_SECRET_FILE`, `CONFIG_COMMAND_AUDIENCE`, optional `CONFIG_COMMAND_TOKEN_URL`; the operator-token exchange uses the existing `ADMIN_OIDC_CLIENT_ID` and `ADMIN_OIDC_CLIENT_SECRET` |
| `opportunity-service`, `competition-service` | `CONFIG_SERVICE_URL`, `CONFIG_READ_TOKEN_URL`, `CONFIG_READ_CLIENT_ID`, `CONFIG_READ_CLIENT_SECRET_FILE`, `CONFIG_RECONCILE_SECONDS` |

With any of these missing the affected path refuses to work; there is no fallback credential and no default value.

## 2. Readiness and availability

| Question | Where it is answered |
|---|---|
| Is the process alive? | `/health` |
| Do its own dependencies answer? | `/ready` |
| Is a published version applied, and did the last synchronization succeed? | `/ready/config` (503 otherwise; lists required settings that are absent) |
| Can this business command run now? | The command itself: `CONFIGURATION_UNAVAILABLE` when a setting it needs is absent, `CONFIGURATION_INVALID` when it cannot be used |

## 3. Bootstrap approval and publication

The first publication uses the same workflow as every later one. Nothing is written to a database by hand.

**Decision D-193** ends the need for a second person for the Super Admin. Where the release with D-193 runs, the Super Admin carries out steps 4 to 6 alone and steps 2 and 3 fall away. On an older release the steps below apply, and the Super Admin can be one of the two operators A and B.

1. Agent1 deploys `config-service`, creates the configuration command client and delivers its secret (owner authorization required).
2. The owner names the operators A and B, two different persons. One of them may be the Super Admin, who holds the four `config:*` keys without a grant once D-189 is released (`rbac.md` §12.1).
3. The Super Admin grants to every other operator, on `/security/permissions`: operator A — `config:view`, `config:manage`; operator B — `config:view`, `config:approve`, `config:publish`. Every grant is audited.
4. Operator A creates one draft per setting of §5.1 and sends each for approval.
5. Operator B reviews the comparison and approves. B cannot approve a draft B wrote or edited.
6. Operator B (or another holder of `config:publish`) publishes the approved drafts as version 1.
7. Consumers apply version 1 at the event or at the next reconciliation and report it; the Synchronization section shows each as synchronized.

Until step 6, every command that needs a setting is refused. Until the open settings of §5.2 are decided, the commands that need them stay refused: publishing an opportunity needs the platform time zone, the currency allowlist and the rules version.

## 4. Proposals for owner approval (decided on 2026-12-24 — see §12)

| # | Topic | Proposal | Reason |
|---|---|---|---|
| P1 | Reconciliation interval | 60 seconds (`CONFIG_RECONCILE_SECONDS=60`) | Matches the D-116 cache TTL default; bounds a missed event to one minute. The code holds no default: unset, a service only retries until its first successful synchronization and then relies on events |
| P2 | Stale configuration | Withdrawn as written. The owner did not approve serving an applied version without limit. The decision matrix and the recommended limits are in §7; none is active |  |
| P3 | Failure recovery | Event handling fails and is redelivered until the announced version is applied; reconciliation repeats at the interval; a service that restarts keeps its applied version and synchronizes on start | Already implemented behaviour, stated for approval |
| P4 | Publisher separation | Leave as is: the publisher may be an author or the approver of a draft in the publication | D-154 requires author ≠ approver only. A stricter rule needs a third operator for every publication |
| P5 | Admin shell language | The configuration screen is bilingual; the Admin shell (navigation, header) stays Persian | The Admin Panel has no English mode today; adding one is a product decision for the whole panel |

## 5. Initial publication proposal

### 5.1 Values already approved (verified against the owning decision on 2026-12-23)

These are proposed for version 1. They are **not active**: they become values only through the workflow of §3.

| Setting | Value | Source |
|---|---|---|
| `publishing.min_start_lead_hours` | 4 | D-022, D-052 |
| `publishing.daily_limit` | 5 | D-020, D-051 — needs `publishing.platform_timezone` in the same snapshot (§5.2) |
| `publishing.required_approver_count` | 1 | `admin-panel.md` §2 ("one approver") |
| `cancellation.self_cancel_penalty_points` | −1 | D-050 |
| `allocation.response_deadline_hours` | 24 | D-038 |
| `allocation.signature_deadline_hours` | 24 | D-038 |
| `fees.tariff_model` | `fixed` | D-048 |
| `fees.fixed_percent` | 1.0 | D-042, D-046 |
| `fees.payment_deadline_hours` | 72 | D-033, D-283, D-289 |
| `documents.max_file_bytes` | 10 MB, stored as 10,485,760 bytes | D-148 — byte reading to be confirmed (§11, F2) |
| `documents.max_total_bytes` | 50 MB, stored as 52,428,800 bytes | D-148 — same |
| `documents.max_participant_total_bytes` | 50 MB, stored as 52,428,800 bytes | D-148 amendment — same |
| `documents.download_url_ttl_seconds` | 300 | D-148 |
| `autobid.default_interval_seconds` | 120 | `competition-rules.md` §6 ("default interval is 2 minutes") |
| `result_confirmation.review_limit_hours` | 48 | D-323 item 6 — the registry refuses more than 48 |
| `result_confirmation.review_extension_max_hours` | 24 | D-323 item 3 — the registry refuses more than 24 |

`publishing.daily_limit` cannot be published before the platform time zone is decided, because the registry requires both in one snapshot: the limit is counted per platform calendar day.

### 5.2 Decision register — closed by D-158 and D-159 (see §12)

No value below is proposed as a fact. Each stays unpublished, and the registry refuses a draft for it, until the owner records a decision.

| # | Item | Setting | What is documented | What is needed |
|---|---|---|---|---|
| R1 | Enabled currencies | `publishing.currency_allowlist` | D-036: the allowlist must include `IRR` | The list. `IRR` alone is the smallest list consistent with D-036; any other currency also needs R9 |
| R2 | Platform business time zone | `publishing.platform_timezone` | D-020 counts per "platform calendar day"; Admin timestamps are shown in Asia/Tehran | The IANA zone that defines the platform day |
| R3 | Competition rules version identification | `competition.rule_version` | D-069 binds a rules version at Active | The identifier scheme and the first identifier |
| R4 | Minimum autobid interval | `autobid.min_interval_seconds` | Default interval 2 minutes; a participant may choose another | The smallest interval a participant may choose, or a decision that there is none |
| R5 | Competition duration limits | `policy.min_duration_minutes`, `policy.max_duration_minutes` | None | Both limits, or a decision that there are none |
| R6 | Remainder start delay | `remainder.start_delay_minutes` | D-009, D-010 create the remainder opportunity | Minutes between creation and scheduled start |
| R7 | Quantity tolerance | not in the registry | None found | Whether a tolerance exists, its meaning and value. No setting is defined until then |
| R8 | Tiered tariff | not in the registry | D-046: 30-day window and four IRR brackets; D-047 | The rate of each bracket and approval of the volume source. Until then selecting `tiered` holds invoices and never falls back to Fixed |
| R9 | FX inputs | not in the registry | D-036: provider integration, aggregation Average/Minimum/Maximum, per-currency fallback rate | Providers, aggregation choice and fallback rates. Until then non-IRR fee conversion holds |

The exact runtime behaviour while each item is undecided, and a proposed safe policy for each, are in §8. An absent decision approves nothing.

## 6. Open integration items

1. **Service credential for consumer retrieval.** No main-plane service-to-service credential is approved. The check sits behind a port and refuses every caller until configured. Needed: the issuing identity provider, one client per consumer and the delivery of their secrets.
2. **Per-category overrides** of D-022 and D-038 are documented as possible and are not implemented: settings are global.
3. **Cache TTL (D-116).** Consumers read their local table on every use and hold no in-process cache, so no TTL setting exists.

## 7. Stale configuration — decision matrix (superseded by D-157 — see §12)

"Stale" means: time since the last successful comparison with `config-service` (`config_sync_state.last_synced_at`). It only has a meaning once a reconciliation interval is set (P1).

**Implemented today:** a service keeps using its applied version for as long as synchronization fails, without limit; `/ready/config` answers 503 with the failure and the time of the last success. **Not implemented:** any age limit, and any alert. The five-minute alert of the earlier draft was a proposal; no code or monitoring rule raises it.

| Situation | Behaviour today | Recommended policy | Recommended limit |
|---|---|---|---|
| Start with no applied version | Every command that needs a setting is refused (`CONFIGURATION_UNAVAILABLE`); readiness 503 | Keep | — |
| Short `config-service` outage | Applied version stays in use; readiness 503 | Keep; alert operators | Alert after 5 minutes |
| Long synchronization failure | Same as a short one, without limit | Refuse the operations marked below once the limit passes; keep the rest | 15 minutes |
| Active competition with bound rules | Offers, ranking and closure run on the parameters and rules version locked at Active; they are not read from configuration again | Never interrupted by staleness: stopping a running competition harms participants more than an old global value can | None |
| New opportunity publication (review approval) | Uses the applied lead time, daily limit, time zone, approver count and rules version | Refuse past the limit (`CONFIGURATION_STALE`): an approval would bind values that may have been replaced | 15 minutes |
| New competition activation | Binds the applied version at the scheduled start | Past the limit, hold the activation and retry; the start is late, the binding is right. Needs an owner decision because a late start is visible to participants | 15 minutes |
| Fee terms and other financially sensitive values | Tariff model, fixed percentage and response deadline are read when the allocation is made | Past the limit, hold the invoice with a named reason, as the existing holds do, and release it at the next successful synchronization. Never compute a fee from values past the limit | 15 minutes |
| Existing obligations and deadlines | Stored on the allocation when it is created; expiry uses the stored time | Never affected by staleness | None |
| Document authorization | Decided by ownership, participation and review state, not by configuration | Never affected | None |
| Document size limits and link lifetime | Applied values are used | Keep using the applied values: they are safety caps, and a stale cap is still a cap | None |
| Autobid instruction (new) | Applied default interval | Keep | None |

The 5 and 15 minute figures are recommendations for the owner. They are not in the code and nothing applies them. Implementing the matrix adds one guard (`last_synced_at` against the limit) to three paths and one alert rule; it is not part of this change.

### Bound versions — what was verified

- At `Published → Active` the opportunity stores `bound_config_version_id` and `parameters_locked_at`; a database rule refuses any later change to the competition parameters, `published_parameters` and the bound version (`data-models.md` §3). Test: `config sync: an opportunity that is already Active keeps the version and values it was bound to` (`services/opportunity-service/test/integration/config-sync.test.ts`): a later publication changes neither the rules version, nor the bound version, nor the locked parameters.
- `competition-service` works from its own copy of the locked parameters (`competition_opportunity`), written once from the activation event.
- **Not bound at Active (finding F1, §11):** tariff model, fixed percentage and the two deadlines are read when the allocation is made and stored there with their configuration version. A publication between Active and allocation therefore changes the fee percentage and deadlines of that competition's allocations.

## 8. Undecided values — exact behaviour and proposed safe policy (historical: no value is undecided since D-158 and D-159)

Nothing below is changed by this document. "Proposed" needs owner approval.

| # | Setting | Behaviour today while absent | Fails closed? | Proposed safe policy |
|---|---|---|---|---|
| R1 | `publishing.currency_allowlist` | Draft validation refuses with `CONFIGURATION_UNAVAILABLE` (`drafts.ts`) | Yes | Keep |
| R2 | `publishing.platform_timezone` | Review approval refuses (`review.ts`); `publishing.daily_limit` cannot be published without it | Yes | Keep |
| R3 | `competition.rule_version` | Approval, activation and remainder creation refuse | Yes | Keep |
| R4 | `autobid.min_interval_seconds` | No minimum: any whole number of seconds from 1 to 86,400 is accepted. The 86,400 ceiling is a constant in `autobid.ts` with no decision behind it | **No** | Until decided, accept only the documented default (120 s) and refuse a participant-chosen interval. Decide the ceiling or remove it |
| R5 | `policy.min_duration_minutes`, `policy.max_duration_minutes` | No check: submission accepts any duration with end after start (`drafts.ts`) | **No** | Until decided, refuse submission with `CONFIGURATION_UNAVAILABLE`. "No limit" must be a recorded decision, not the result of an empty setting |
| R6 | `remainder.start_delay_minutes` | The remainder opportunity is **not** created; the reason `remainder_not_published:schedule_configuration_unavailable` is written to the parent's history. It never starts immediately | Yes | Keep. Decide whether a skipped remainder is created later once the value exists; today it is not retried |
| R7 | Quantity tolerance | No setting and no code: quantities are exact | Yes | Keep until decided |
| R8 | Tiered tariff | `fees.tariff_model = tiered` can be published; every allocation is then held: `tiered_tariff_inputs_unavailable` today, and `tiered_ledger_history_incomplete` once the settled-volume ledger is merged and until its history is approved (D-169). Fixed is never substituted | Yes, but publishing it stops invoicing | Refuse publication of `tiered` until the brackets and rates are decided |
| R9 | FX inputs | A non-IRR allocation holds its invoice (`fee_fx_rate_unavailable`); no rate is invented | Yes | Keep; keep non-IRR currencies out of R1 until decided |

R4 and R5 are not reachable today, because R1–R3 already stop every opportunity from being published. They become reachable the moment R1–R3 are decided, so they should be decided together.

## 9. Read-only service authentication for consumers (design, no credential created)

Enforced by `config-service` on `/internal/config/sync/*` in this change (`src/infra/auth.ts`, tests in `test/unit/auth.test.ts`):

- RS256 token; exact issuer, exact audience, key from the configured JWKS; an allowlist that maps each client to exactly one consumer. A consumer receives only the settings the registry assigns to it.
- These routes read and acknowledge; none publishes. Admin routes accept another issuer, audience and client, so a consumer token is refused there and an Admin command token is refused here.
- Any missing variable refuses every read (`CONFIG_READ_UNCONFIGURED`); a consumer without a credential does not synchronize (`CONFIG_SYNC_UNCONFIGURED`).

Proposed for Agent1 and the owner:

| Requirement | Proposal |
|---|---|
| Separate identity per consumer | One confidential client per service, client-credentials grant only, no user, no roles |
| Issuer, audience, allowlist | A main-plane issuer (not the Admin realm); audience used by nothing else; `CONFIG_READ_CLIENTS` lists exactly the two clients |
| Read-only | The client has no other audience and no Admin command grant |
| Secrets | One Vault-delivered file per consumer. The consumer reads the file at each token request, so rotation is: write the new secret, revoke the old one; the token lifetime bounds the overlap |
| Network | Backend network only; no Kong route to `/internal`; no published host port |
| Failure | Missing, expired, wrong-issuer, wrong-audience or unlisted-client tokens are refused with 401 |

Agent1's review of this design (2026-12-24, coordination only, nothing created):

- **Issuer.** Agreed that it cannot be the Admin realm: D-054 gives main-plane services no path into the Admin plane. No main-plane service-to-service issuer is approved. Agent1 proposes a dedicated service realm on the main Keycloak, apart from the user realm, so user and service tokens cannot be confused. **Owner decision; not chosen here.**
- **Vault.** Not available today: only the identity and Admin Vault agents exist; `opportunity-service` and `competition-service` have none. Agent1 recommends one agent per consumer, each with its own AppRole and a policy that reads only its own path. A shared agent would let one policy see both secrets. Either is new infrastructure that needs owner authorization.
- **Rotation.** Works as described, because the consumer reads the secret file at each token request.

## 10. Deployment and rollback plan (not authorized, not executed)

Merging does not deploy. Each step below needs its own authorization and is Agent1's to run.

**Already present on `main`:** a `config-service` skeleton in Compose, its `config` database with Flyway V1, and a Kong route for `/api/v1/config` only. `/internal/config` is outside that route.

| Step | Action | Check |
|---|---|---|
| 1 | Build `config-service` from the merged commit; record the image digest; run the D-132 scans on it | Digest recorded; scan result reported with its date |
| 2 | Flyway: `config` V2 and V3; `opportunity` and `competition` V7 and V8 (V6 is the operator-token table of PR #42, which merges first) | `flyway validate`; a second `migrate` reports nothing to do |
| 3 | Start `config-service` with database and RabbitMQ only | `/health` and `/ready` 200; `/internal/config/current` without a token 401; through Kong 404 |
| 4 | Admin command client and its Vault secret; set the `CONFIG_COMMAND_*` variables | Admin screen loads for an operator holding `config:view`; version 0 |
| 5 | Consumer read clients and secrets (after the issuer decision); set the `CONFIG_*` variables and `CONFIG_RECONCILE_SECONDS` | `/ready/config` 503 with `appliedVersionNo` 0 and no error: nothing is published yet |
| 6 | Two real operators receive the keys through the audited grant screen | Grants in the audit history; the Super Admin holds none |
| 7 | First publication: operator A drafts, operator B approves and publishes | Version 1; both consumers report it; `/ready/config` 200 |

**Order and compatibility.** These migrations only add tables and columns. **A consumer of this change that has never synchronized counts as blocked** (D-157: no synchronization is treated like one older than 900 seconds). Reaching the source while nothing is published (version 0) is not a synchronization: the consumer records `nothing_published` and stays blocked until version 1 is applied. Started without the `CONFIG_*` variables, or before the first publication has reached it, `opportunity-service` refuses publication approval, activation and the creation of remainders, and `competition-service` reports not ready for configuration. An earlier text here said such a consumer behaves as it does today; that was wrong (independent review of 2026-12-25). So steps 3 to 7 belong to one deployment window: the new `opportunity-service` and `competition-service` take traffic only after the read clients are wired (step 5) and version 1 is published and acknowledged by both (step 7). The `CONFIG_*` variables, the signing-key file, the command client and the two read clients are in Compose and in `deploy-vps` (`service-identity-provision.sh`, `admin-runtime-provision.sh`). `EVENT_DEDUP_TTL_SECONDS` has no approved value, so the event consumers stay off; synchronization works without them, by reconciliation. After step 5 a consumer replaces its whole local model with the published snapshot: any row placed in `config_local_read_model` by hand disappears at the first synchronization of version 1.

**Existing competitions (open point for the owner).** A competition published before this change has no stored fee conditions. Its allocation is held, and the stored conditions of a published competition cannot be changed afterwards, so the hold has no exit in the code. Before deployment the gate counts such competitions on the host; if there is any, the owner decides how they finish (for example: finish them on the old code before the release, or an approved one-time rule for them). Nothing is assumed here.

**Automatic bidding without a published minimum (intended).** An automatic-bid instruction with an explicit interval is refused with 503 `CONFIGURATION_UNAVAILABLE` while `autobid.min_interval_seconds` is not published (D-158: the minimum is a published value and no default is assumed). This differs from the behaviour before this change and ends with the first publication.

**One publication at a time.** The Admin backend lets one request publish a given set of drafts at a time; a second one is answered `PUBLICATION_IN_PROGRESS`. A version whose drafts could not all be marked as published is reported as `PUBLICATION_STATE_INCONSISTENT`, never as a success.

**Tiered is locked at publication.** `config-service` refuses any snapshot that selects `fees.tariff_model = tiered` (`TIERED_NOT_AVAILABLE`) until its prerequisites (the settled-volume ledger and its acceptance) are recorded by a reviewed change. The schedule and the window can be published beforehand. `fees.fixed_percent` stops at 100, as tier percentages do, and the two allocation deadlines must be greater than zero, as their consumer requires.

**Unknown publication outcome.** A publication whose answer was lost keeps its id. The next attempt first asks `config-service` what that id did (`GET /internal/config/publications/{publicationId}`): a version found finishes the drafts; "no version" lets the same id be sent again; no answer leaves everything as it is. The drafts are released only on a refusal of an id under which no version can exist.

**Rollback.** Before step 7: redeploy the previous commit; the added tables stay unused; no data migration back is needed. After step 7: published versions are never deleted. A wrong value is corrected by a new approved publication. Rolling the code back leaves the last applied version in each consumer's local model.

**Two kinds of readiness.** Infrastructure is ready when steps 1–6 pass. The business is ready only when the values are decided: until R1–R3 are published no opportunity can be published, whatever the infrastructure state.

## 11. Review findings (release gate, commit a8c4ede and the follow-up)

| # | Finding | State |
|---|---|---|
| F1 | D-069 binds "the then-effective configuration version" at Active. The rules version and parameters are bound there. Fee terms and deadlines are taken from the version current when the allocation is made (recorded on the allocation and invoice). Whether they must come from the version bound at Active is not settled by the fee document (D-029 fixes the tier at allocation) | **Owner decision.** No code changed |
| F2 | D-148 says "10 MB" and "50 MB". The implementation reads 1 MB as 1,048,576 bytes. The decimal reading would be 10,000,000 and 50,000,000 | **Owner confirmation** before the first publication |
| F3 | A consumer accepted a snapshot with the applied version number and another version id as "unchanged" | **Fixed** in the follow-up commit: refused, recorded as `version_identity_conflict`, readiness 503; test added in both services |
| F4 | `config-service` receives only the first author of a draft. A later editor is kept as an author in the Admin database, where the author-approver rule is enforced, but is absent from the evidence stored with the version | Open, low risk: recommended to send all authors |
| F5 | The Admin marks drafts published and writes the audit entry after `config-service` answers; these are two statements. A crash between them leaves the drafts claimed; repeating the publication replays the same version and completes both | Covered by the idempotent retry; documented |
| F7 | `config-service` takes the acting operator from `x-admin-operator-id`, sent by the Admin backend with the command-client token (the D-141 pattern, also used by the marketplace and KYC command APIs). A holder of the command-client secret could therefore state any operator id. Agent1's operator proposal (PR #39, finding F6 and decision O-15) would have the service take the operator from the token subject instead. `config-service` reads the operator in one function (`requireAdminCaller`), so the change is local | Closed by §13: the operator is the subject of the operator token; a stated id is never used |
| F6 | The service images install dependencies without the lockfile (`npm install` in each Dockerfile; existing pattern, not introduced here) | For Agent1 and D-132 review |

## 12. Owner decisions of 2026-12-24 and what they changed

The owner decided the items this document had proposed or left open. The decisions are recorded as D-155 to D-160 in `documentation-governance.md`; where a section above says otherwise, this section and those decisions win.

| Item | Decision | What is built |
|---|---|---|
| F1 — fee conditions | D-155 | Tariff model, rate or schedule, response and signature deadlines are bound to the opportunity at `Published`, carried in `opportunity.published`, and used by allocation, reserve replacement and the signature deadline. D-069 still locks the other parameters at `Active`. |
| F2 — document sizes | D-156 | 10,485,760 / 52,428,800 / 52,428,800 bytes and 300 s. The document list returns the published limits and the upload form checks them. |
| F4 — audit evidence | D-160 | Append-only draft history in the Admin database; a version stores author, editors, approver, publisher, approved revision, previous and new value and the history. An editor cannot approve. |
| Synchronization and outage (§4 P1, §7) | D-157 | 60 s reconciliation; alert events at 300 s and 900 s; publication and activation refused from 900 s; recovery applies the latest version first. |
| R1–R7 | D-158 | IRR only; `Asia/Tehran`; `competition-v1`; automatic bidding 120 s default and 60 s minimum, no maximum; duration 240–1,440 min; remainder delay 60 min with a durable retried request; no quantity tolerance. |
| R8 | D-159 | `fees.tiered_window_days` and `fees.tiered_schedule` are configurable; nothing is seeded; an incomplete model refuses publication. |
| R9 | none needed | FX governance was already decided (D-016, D-034–D-037, D-078, D-093, D-099, `fx-rate-policy.md`). Nothing here changes it. No non-IRR currency can be enabled, so no FX rate is used in this phase. The documented baseline fallback is not treated as a rate for every pair: its quotation units and applicability are not verified, and provider identities and credentials are missing. |
| Admin language | D-160 | The configuration page is Persian only; the English texts remain as a resource. |

### 12.1 First publication

Every setting with a documented value in the registry can now be drafted. The first version is produced through the workflow of §3 by real operators; nothing is inserted into a database. The registry test publishes exactly these documented values as one version to prove that they are consistent together. The Tiered settings have no documented value and are not part of the first version.

### 12.2 Dependencies that remain

| Dependency | Owner | State |
|---|---|---|
| Edge gateway body limit for `POST /api/v1/opportunities/{id}/documents` | Agent1 (gateway), owner authorization | The live edge has no `client_max_body_size`, so the nginx default of 1 MiB applies and a file over 1 MiB is refused with 413 before it reaches the service. Needed: an exact-path location a little above 10,485,760 bytes (for example 11m), as for the visual-KYC route. The upload is a raw body, not multipart, so the overhead is headers only. Kong has no body limit on the proxy. The service body parser allows 26 MiB and the service enforces the file limit itself. That described the state before PR #41. **Since PR #41 (merged 2026-12-24, `0e5417d`; D-156 amendment):** 12,582,912 bytes on this route only, at the edge, Kong and the service body parser (`operations-runbooks.md` §1.13); the file limit stays 10,485,760 bytes. Merged; deployment not verified (the `deploy-vps` run for that commit failed and the host is unreachable); deployment needs separate owner authorization. |
| Delivery of synchronization alerts | Agent1 (infrastructure), Agent3 (notifications, not started) | The consumers emit `config.sync_stale`, `config.sync_blocked` and `config.sync_recovered` to the outbox and write a `config_sync_alert` log line. No approved alert channel exists on the VPS: no monitoring or alerting component and no log shipping. Until one consumes these events or log lines, nobody is paged. An **emitted** alert (outbox row and log line, proven by tests) is therefore not a **delivered** alert (received by an authorized recipient): delivery is NOT TESTED and has no owner-approved channel or recipient list. Agent3 was not reachable on 2026-12-24, so the delivery contract is not agreed. The owner made SMS a mandatory channel (D-171; providers Finnotech and Magfa). The event contract for the delivery owner is §14 (payload version 2): incident id, dedupe key, severity, affected service, configuration version, failure duration and recovery information. Delivery status (accepted, delivered, failed) per recipient is the notification platform's record. No provider adapter, recipient list or credential exists, and no SMS has been sent. |
| Service authentication for consumers (§9) | Agent1 | The owner approved independent identities, least privilege and Vault-backed secrets. Agent1 reports the issuer as the dedicated service realm `hamsu-services` of the main identity provider (PR #39, D-163), with the clients `svc-opportunity-service` and `svc-competition-service`, the audience `hamsu-config-read` and a token life of at most 300 s; the reader check of this branch matches it (exact issuer, strict key id, audience, service account, client allowlist). Per-consumer confidential clients, an explicit audience and client allowlist, read-only scope, Vault agent delivery and rotation, network isolation and failure handling are specified in §9. The code already separates the read credential from the Admin command credential, so a consumer cannot publish. No credential was created. |
| Operator identity in commands | Agent1 (PR #39, D-161) | Agent1 reports that the owner approved deriving the operator from an operator token. Implemented on this branch to the contract Agent1 confirmed as final — see §13. Live clients, scopes, key delivery and credentials are Agent1's and were not created. |
| Approval of a later-suspended approver | Agent1 (PR #39, D-162) | Agent1 reports the owner's decision that a valid historical approval stays valid. This branch already behaves so: an approval is bound to its revision and is not re-evaluated against the approver's later state; publication needs an active operator holding `config:publish`. |
| Permission labels | Agent1 (PR #38) | PR #38 is not merged. The four `config:*` labels stay in `permissions.tsx` on this branch; whichever of the two merges second moves them to `admin-labels.ts`. |
| Settled-volume source for Tiered | fee and payment work (not started) | Without it an allocation whose bound model is Tiered is held. The owner approved the rules on 2026-12-24 (D-166 to D-170); the specification is `FEE-tiered-settled-volume.md`. The registry documents the default window and schedule as draft values only. The ledger is not built, so a Tiered allocation is still held. |
| Attachment storage and malware scanning at deployment; notification delivery | Agent3 (not started) | Unchanged from §6. Recorded for later coordination; nothing here waits on it. |
| Real operator acceptance | Agent1 (operator lifecycle) | Blocked until real operators exist. |

### 12.3 Late activation

A competition whose activation was refused during an outage is activated by the same job after synchronization recovers, with its published window unchanged (D-025: no extension). If the outage outlasts the window, the existing lifecycle rules for a late activation apply; this document adds none.

## 13. Operator and service authentication of Admin commands (implemented 2026-12-24)

The contract is Agent1's (PR #39, `admin-operator-lifecycle.md` §15, decisions D-161 and D-163 recorded there, not in this branch). This section states what `config-service` and the Admin configuration client do. Where the two documents differ, Agent1's contract is the authority and this branch is corrected.

| Rule | Behaviour |
|---|---|
| Two tokens on every command | `Authorization: Bearer` carries the service token of the configuration command client. `X-Admin-Operator-Token` carries the operator token. Both are Admin realm tokens, RS256, exact issuer, 30 s clock tolerance. There is no optional or log-only mode. |
| Service token | Audience contains the command audience; `azp` is in the command-client allowlist; the subject is a service account. |
| Operator token | Issued to the Admin Panel client by token exchange from the operator's server-side session; audience exactly the command audience and nothing else; `sid`, `sub` and `jti` present; not a service account; life at most 60 s. |
| Operator identity | The operator is the operator token's subject. No header or body field names the operator. The Admin client sends none. If `x-admin-operator-id` arrives and differs from the subject, the command is refused. |
| Signing keys | Read from the file named by `ADMIN_SIGNING_KEYS_FILE` (`serial`, `published_at`, public RS256 keys). Re-read every 5 minutes and once on an unknown key id; only a higher serial replaces the set; an unreadable or private-bearing file changes nothing; a set older than 24 hours refuses every command. The key is the one the token names; a token without a key id is refused. `config-service` never calls the Admin identity provider. |
| Single use | Publication is the sensitive command. Its operator token id is inserted into `operator_token_use` in the publication transaction; a token seen before publishes nothing. Reads and validation may reuse a token within its life. |
| Evidence | A version stores, next to the publisher, how the publisher was authenticated: command client, operator subject, identity-provider session, permission and correlation id (`publication_auth`). No token or token id is stored with the version. |
| Admin side | `admin/src/lib/operator-token.ts` exchanges the session token for any command audience (audience and scope sent together), renews an expired session token from the stored refresh token, reuses a read token for at most 60 s in memory and takes a new token for every publication. A refused exchange answers 401 and ends the Admin session. Tokens are never logged, stored or sent to the browser. |

| Refusal | Answer |
|---|---|
| Service token missing, malformed, wrong signature, key, issuer, audience or expired | `401 COMMAND_AUTH_REQUIRED` |
| Valid service token of a client that is not allowed, or not a service account | `403 COMMAND_CLIENT_REJECTED` |
| Any fault of the operator token | `401 OPERATOR_TOKEN_INVALID` |
| Stated operator differs from the token subject | `403 OPERATOR_MISMATCH` |
| Permission is not the one the route needs | `403 PERMISSION_KEY_NOT_APPROVED` |
| Operator token already used for a publication | `409 OPERATOR_TOKEN_REPLAYED` |
| No usable signing-key set | `503 SIGNING_KEYS_STALE` |

**Attribution.** Publisher: the operator token's subject, verified by `config-service`. Author, contributors and approver of each change: taken by the Admin backend from the append-only draft history (D-160), where each was recorded from that operator's own session at the time; `config-service` stores them as historical evidence and does not treat them as the caller. Maker-checker is enforced in the Admin backend (D-154) and is unchanged.

**Not done here.** No Keycloak client, scope, mapper, token-exchange permission, Vault path, key file or credential was created; these are Agent1's. Until they exist on a deployment, every configuration command is refused there (`503 CONFIG_COMMAND_UNCONFIGURED` or `503 SIGNING_KEYS_STALE`), which is the intended fail-closed state.

### 13.1 Acceptance with real operators (prepared, blocked until Agent1 completes the operator lifecycle)

To be run on a deployment with real Admin operators, each a distinct person, after separate owner authorization. Nothing below was run against a live system.

| # | Check | Expected |
|---|---|---|
| 1 | Operator A (holding `config:manage`) drafts and submits a documented value; operator B (`config:approve`) approves; operator C or B (`config:publish`) publishes. Or the Super Admin does all three alone (D-193) | A new version; its evidence names A as author, B as approver, the publisher from the token; `publication_auth` holds the client, subject, session and permission |
| 2 | A tries to approve A's own draft; an editor tries to approve | Refused (D-154, D-160) |
| 3 | A request to `config-service` with the service token and a forged `x-admin-operator-id` and no operator token | `401 OPERATOR_TOKEN_INVALID` |
| 4 | A request with a valid operator token and an `x-admin-operator-id` naming another operator | `403 OPERATOR_MISMATCH` |
| 5 | An operator token exchanged for another command API (for example the marketplace audience) | `401 OPERATOR_TOKEN_INVALID` |
| 6 | The publication request repeated with the same operator token | `409 OPERATOR_TOKEN_REPLAYED`; no second version |
| 7 | An operator suspended by Agent1's lifecycle, with the Admin session still open, publishes | Refused at once; the Admin session ends; the drafts stay approved and another operator can publish them |
| 8 | Key rotation with overlap, then withdrawal of the old key | Commands continue during overlap; tokens of the withdrawn key are refused |
| 9 | Key delivery stopped for more than 24 hours | `503 SIGNING_KEYS_STALE`; consumer synchronization continues |
| 10 | A fee condition changed after an opportunity is `Published` | The opportunity keeps its bound conditions (D-155) |
| 11 | `config-service` unreachable for a consumer beyond 300 s and 900 s | Alert events emitted; publication and activation refused from 900 s (D-157); whether an authorized recipient receives the alert is recorded separately |
| 12 | A version's rows updated or deleted directly | Refused by the database triggers |

## 14. Synchronization alert events — contract, payload version 2

Owner of the events: Agent2 (configuration synchronization). Owner of delivery: Agent3 (shared notification platform; Finnotech and Magfa SMS adapters, recipients, delivery tracking; not started). Owner of provider connectivity, Vault and infrastructure: Agent1. This section is the contract between them. It defines no SMS subsystem, no recipient and no message text.

### 14.1 Events

| Event | When | Times per incident |
|---|---|---|
| `config.sync_stale` | The last successful synchronization of a consumer is 300 s old or older (D-157), or none ever succeeded | Once |
| `config.sync_blocked` | It is 900 s old or older; publication and activation are refused from then | Once |
| `config.sync_recovered` | A synchronization succeeded after an alert; the latest published version is applied first | Once |

Emitted by `opportunity-service` and `competition-service`, each for itself, through its outbox in the same transaction as the marker that prevents a repeat. Reconciliation runs every 60 s, so an event follows its threshold by at most one interval. The thresholds 60 s, 300 s and 900 s are those of D-157 and are not configurable by this contract.

### 14.2 Envelope

The standard event envelope (D-065) with `schema_version: 2`, `actor_id: "system"` and `event_id` unique per event. A redelivered event keeps its `event_id`.

### 14.3 Payload

| Field | Type | Meaning |
|---|---|---|
| `incident_id` | string | `config-sync:<service>:<incident_started_at>`. The same on the stale, blocked and recovered events of one outage. **Incident correlation** |
| `dedupe_key` | string | `<incident_id>:<event type>`. At most one notification per key. **Deduplication** |
| `affected_service` | string | `opportunity-service` or `competition-service` |
| `severity` | string | `warning` (stale), `critical` (blocked), `info` (recovered) |
| `applied_version_no` | integer | Configuration version the service is running on; on recovery, the version just applied |
| `applied_config_version_id` | UUID or null | Its id; null when no version was ever applied |
| `incident_started_at` | time | When the outage was first reported |
| `observed_at` | time | When this event was decided |
| `failure_started_at` | time or null | Last successful synchronization before the failure. Null when none ever succeeded, and on `config.sync_recovered` |
| `failure_duration_seconds` | integer or null | Whole seconds since `failure_started_at` at `observed_at`. Null when none ever succeeded (never an invented number), and on `config.sync_recovered` |
| `restriction_active` | boolean | True only when the service that sent the event is itself refusing operations now. `opportunity-service`: true on `config.sync_blocked`. `competition-service`: always false, it refuses nothing (§14.7) |
| `restricted_operations` | array of strings | The operations that service refuses now. `opportunity-service` on `config.sync_blocked`: `opportunity.publication`, `competition.activation`. Empty in every other event. Added 2026-12-25; a reader that ignores it loses nothing it had |
| `recovered_at` | time or null | On `config.sync_recovered`: the successful synchronization that ended the outage |
| `incident_duration_seconds` | integer or null | On `config.sync_recovered`: whole seconds from `incident_started_at` to `recovered_at` |
| `thresholds` | object | `reconcile_seconds: 60`, `alert_seconds: 300`, `restriction_seconds: 900` |
| `service`, `age_seconds` | string, number or null | Version 1 fields, kept: the same service, and the unrounded age |

Times are ISO-8601 UTC with milliseconds.

**Known limit:** `config.sync_recovered` does not repeat when the failure began. The service keeps only the last successful synchronization, which the recovery replaces. A reader that needs the whole outage adds `failure_duration_seconds` of the incident's stale event to `incident_duration_seconds`, joined by `incident_id`.

### 14.4 Rules for the consumer

1. One notification per `dedupe_key`. The publisher already emits each event once; the key protects against redelivery.
2. `config.sync_recovered` closes the incident. A later outage has another `incident_id`.
3. The two services are independent: both may report the same outage of `config-service`, each with its own incident.
4. **Order is not guaranteed between events.** The consumer orders by content, never by arrival: incidents of one service by `incident_started_at`; inside one incident `config.sync_stale`, then `config.sync_blocked`, then `config.sync_recovered`.
5. **A recovery closes only the incident it names.** `config.sync_recovered` with `incident_id` X closes X and nothing else. A recovery of an older incident that arrives after a newer incident of the same service has opened leaves the newer one open.
6. **Nothing reopens a closed incident.** A stale or blocked event that arrives after the recovery of its own incident is recorded and raises no alert.
7. A recovery whose incident the consumer has never seen (its stale event is still in transit) is kept as the closure of that incident, so the late stale event raises no alert.
8. An emitted event is not a delivered alert. Delivery to a recipient is proven only by the provider's own evidence, recorded per recipient by the notification platform. Nothing in these services reports an SMS as sent.
9. **Restriction.** `restriction_active` is true exactly when `restricted_operations` is not empty; both are built from one list in the sending service, and a test in each service checks it. A reader states a restriction from `restricted_operations`.
10. **Reading the restriction (owner decision of 2026-12-25).** Nothing is inferred from the name of the sending service. A valid, non-empty `restricted_operations`: exactly those operations are restricted. A valid, empty list: no operational restriction. A missing list (a version-2 event sent before 2026-12-25), or an invalid or contradictory one (not an array, an unknown or repeated name, `restriction_active` disagreeing with the list): the restriction status is **unknown**. Unknown is shown neither as restricted nor as unrestricted, and no message claims a stop; the incident and its warning stay. This rule is about reading events and changes nothing in what D-157 enforces. Current producers always send the list: each service has one place that emits these events and it builds every payload with the same function. They send both names or none; no single-operation restriction exists.

### 14.5 Representative payloads

One outage of `competition-service`, running on configuration version 7. The last successful synchronization was at 10:00:00; the first reconciliation past 300 s reported it at 10:05:20, the first past 900 s at 10:15:20, and synchronization succeeded again at 10:21:40. Envelope fields other than `event_type` and `schema_version` are omitted.

```json
{
  "event_type": "config.sync_stale",
  "schema_version": 2,
  "payload": {
    "incident_id": "config-sync:competition-service:2027-01-10T10:05:20.000Z",
    "dedupe_key": "config-sync:competition-service:2027-01-10T10:05:20.000Z:config.sync_stale",
    "affected_service": "competition-service",
    "severity": "warning",
    "applied_version_no": 7,
    "applied_config_version_id": "0b9d3c1e-5a52-4f0e-9c7e-2f1d6a8b4c10",
    "incident_started_at": "2027-01-10T10:05:20.000Z",
    "observed_at": "2027-01-10T10:05:20.000Z",
    "failure_started_at": "2027-01-10T10:00:00.000Z",
    "failure_duration_seconds": 320,
    "restriction_active": false,
    "restricted_operations": [],
    "recovered_at": null,
    "incident_duration_seconds": null,
    "thresholds": { "reconcile_seconds": 60, "alert_seconds": 300, "restriction_seconds": 900 },
    "service": "opportunity-service",
    "age_seconds": 320.412
  }
}
```

```json
{
  "event_type": "config.sync_blocked",
  "schema_version": 2,
  "payload": {
    "incident_id": "config-sync:opportunity-service:2027-01-10T10:05:20.000Z",
    "dedupe_key": "config-sync:opportunity-service:2027-01-10T10:05:20.000Z:config.sync_blocked",
    "affected_service": "opportunity-service",
    "severity": "critical",
    "applied_version_no": 7,
    "applied_config_version_id": "0b9d3c1e-5a52-4f0e-9c7e-2f1d6a8b4c10",
    "incident_started_at": "2027-01-10T10:05:20.000Z",
    "observed_at": "2027-01-10T10:15:20.000Z",
    "failure_started_at": "2027-01-10T10:00:00.000Z",
    "failure_duration_seconds": 920,
    "restriction_active": true,
    "restricted_operations": ["opportunity.publication", "competition.activation"],
    "recovered_at": null,
    "incident_duration_seconds": null,
    "thresholds": { "reconcile_seconds": 60, "alert_seconds": 300, "restriction_seconds": 900 },
    "service": "opportunity-service",
    "age_seconds": 920.398
  }
}
```

```json
{
  "event_type": "config.sync_recovered",
  "schema_version": 2,
  "payload": {
    "incident_id": "config-sync:competition-service:2027-01-10T10:05:20.000Z",
    "dedupe_key": "config-sync:competition-service:2027-01-10T10:05:20.000Z:config.sync_recovered",
    "affected_service": "competition-service",
    "severity": "info",
    "applied_version_no": 8,
    "applied_config_version_id": "6e0f7a44-1c3b-4d59-8a16-93b2c5d7e021",
    "incident_started_at": "2027-01-10T10:05:20.000Z",
    "observed_at": "2027-01-10T10:21:41.000Z",
    "failure_started_at": null,
    "failure_duration_seconds": null,
    "restriction_active": false,
    "restricted_operations": [],
    "recovered_at": "2027-01-10T10:21:40.000Z",
    "incident_duration_seconds": 980,
    "thresholds": { "reconcile_seconds": 60, "alert_seconds": 300, "restriction_seconds": 900 },
    "service": "competition-service",
    "age_seconds": 1.207
  }
}
```

These are illustrations of the shape. The values a service emits are fixed by the integration tests "sync alert contract v2", not by this text. A service that never synchronized emits `failure_started_at`, `failure_duration_seconds` and `age_seconds` as null.

### 14.6 What the restriction flag means, and what an outage does not do (owner clarification of D-157, 2026-12-25)

- An event reports a restriction only when the service that sent it enforces one. `opportunity-service` refuses review approval (publication), remainder publication and activation from 900 s, and says so. `competition-service` has no such command and enforces nothing; its `config.sync_blocked` is still sent, still `critical`, and carries `restriction_active: false` and no restricted operation. Before 2026-12-25 it carried `true`, which was wrong.
- A reader decides from `restriction_active` and `restricted_operations`, not from the service name.
- An outage never cancels a running competition, an allocation or a contract, never changes announced financial conditions, never reopens a closed competition and never recalculates an obligation. No code path does any of these on staleness.
- **Invoices.** `competition-service` does not refuse invoice issuance because its copy is out of date, and it does not need the copy for it. The rate, the tariff model and the two deadlines are the fee conditions bound when the opportunity is published (D-155), sent in `opportunity.published`, stored on `competition_opportunity` (`fee_conditions`, `fee_config_version_id`) and made unchangeable by a trigger. `resolveAllocationTerms` (`closure.ts`) reads only that row. The mutable copy is not read for any amount, so staleness cannot change an invoice, and a newer version applied on recovery changes nothing already bound. Each invoice records the rate and the bound configuration version.
- **Missing input.** When the bound conditions are absent or incomplete, the bound model is Tiered without its inputs, or the fee basis is not IRR, no allocation and no invoice is created: the competition is held with a recorded reason, its closure record is kept, and a durable job retries. Nothing is guessed, no default is applied and Fixed is never substituted. One invoice per allocation and liable side is enforced by the database.
- **Recovery of a held allocation.** The existing mechanism is the proposal: `finalization_hold_reason` on the competition, the `allocation_resume` job that retries it, and the two unique constraints on `invoice`. It is durable and idempotent and adds no invoice state, retry policy or workflow. Not covered: an operator view of held competitions and an alert for a hold that does not clear; neither is built or approved.

### 14.7 State

Payload version 2 is implemented and tested in both services (integration tests "sync alert contract v2"). Nothing consumes the events yet. Recipients, message texts, provider contracts and credentials do not exist.

