# Architecture Decisions (MVP)

## Document status and authority

- **Working authority:** This Markdown file under `Docs/`, subject to `documentation-governance.md` Decision D-001 / D-002 and Section 3 ownership boundaries.
- **Status:** Authoritative Markdown working copy under Decision D-001. Under Decision D-089, the truncated Section 16 “Complete…” fragment is removed and treated as non-blocking; no reconstruction from binaries (D-054). New executable gaps require Decision Log entries.
- **Historical provenance (non-authoritative):** Earlier regeneration cited `Docs v2.0.zip/architecture.md` (baseline label `FROZEN (owner approved)`), `Final v4.9.docx`, and `Appex1 v4.9.docx`. Those binary sources are not Phase 2 authority.
- **Conflict note:** Reproduction or a frozen label does not constitute approval of a new architecture decision or resolution of the conflicts documented here.

This document owns service boundaries, technical communication patterns, consistency mechanisms, infrastructure choices, security implementation requirements, and deployment and recovery targets.

Business rules remain authoritative in their domain documents. An architectural component, event, administrative endpoint, or audit entry does not independently authorize a business action.

## 1. Scope and architectural direction

The baseline assumes an MVP population of **2,000–5,000 users**. This is a population assumption, not a concurrent-user, throughput, or latency target.

The architectural choice is **microservices from day one**. The roadmap includes logistics, warehousing, and laboratory services as additional domains. Future domains receive their own service and data boundaries; the baseline keeps competition and billing within one transactional core.

The platform manages the opportunity, competition, commitment, fee, and disclosure workflows. It is not the buyer or seller in the external goods contract.

Business-rule ownership is assigned as follows:

- `opportunity-publishing.md`: creation, approval, publication, opportunity lifecycle, parameter locking, and cancellation.
- `kyc-eligibility.md`: verification, representative authority, eligibility, and participation restrictions.
- `fx-rate-policy.md`: rate sources, validity, aggregation, locking, fallback, rounding, and corrections.
- `fees-invoices-payment.md`: tariff application, invoices, reconciliation, payment confirmation, and debt handling.
- `commitment-contract-tracking.md`: platform commitments, signature conditions, identity-disclosure prerequisites, and external-contract tracking.
- `notifications.md`: recipient eligibility, communication categories, templates, channels, and dispatch rules.
- `audit-log.md`: audit schema, integrity, access, retention, corrections, and exports.
- `rbac.md`: permissions and separation of duties.
- `admin-panel.md`: administrative configuration surfaces and explicitly documented administrative defaults.

Numerical evaluation rules must follow their governing business specification. This document does not reconstruct unreadable appendix equations or introduce alternative scoring formulas.

## 2. Services and data ownership

### 2.1 `identity-service`

Responsibilities:

- Accounts and identity information.
- Main-platform registration, authentication challenges/sessions, and recovery flows within `user-registration-authentication.md` (Admin auth remains separate IdP—D-055).
- KYC and verification status (granular checks; Finnotech selected for applicable KYC/KYB). Iranian Visual KYC uses Hamsu PWA capture + Finnotech direct live-video API (Decision D-118); Finnotech paths are provider integrations, not Hamsu public `/api/v1` routes. Minor contractual scope enablement details are **non-blocking** for infrastructure preparation and coding setup (Decision D-127)—resolve during implementation without inventing unverified scopes as settled.
- Corporate representative authority.
- Roles and authorization-related identity data. Decision D-138 does not add a service, schema, or endpoint for dynamic ceilings. Proposed ceilings in `access-policy-management.md` §10 do not add one either. Enforcement, if later approved, stays inside the service that already owns the action (`rbac.md` §13).
- Keycloak synchronization (main-app IdP only; Admin Panel uses a separate IdP—D-055). Session/OIDC lifetimes for the main PWA client follow Decision D-126.

Database: `PG-identity` (logical schema: `data-models.md` §2).

Identity has an independent lifecycle. Other services obtain authorized identity information through its API or permitted event-derived read models rather than reading its tables directly. Password/OTP/TOTP secrets must not appear in application logs or audit payloads. Product OpenAPI for identity/auth remains a separate artifact from Finnotech provider documentation. `identity-auth-openapi-draft.md` remains **DRAFT/TBD** scaffolding (Decision D-125); incomplete OpenAPI field ratification is **non-blocking** for infrastructure preparation and coding setup (Decision D-127)—ratify fields during implementation without inventing unapproved schemas as settled product contracts. Documentation gate cleared by D-127.

### 2.2 `opportunity-service`

Responsibilities:

- Opportunity creation, validation, approval, and publication.
- Opportunity lifecycle.
- Published parameters and their locking.

Database: `PG-opportunity`.

The publication workflow is separate from offer processing and competition evaluation.

### 2.3 `competition-service`, including billing

Responsibilities:

- Offers, scoring, ranking, allocation, and reserves.
- Fee calculation, invoices, and FX data used by the transactional core.

Database: `PG-competition`, shared with the billing capability.

Quantity, price, FX rate, allocation outcome, and the resulting fee calculation are coupled inputs. The baseline places the relevant calculations and invoice creation within one ACID boundary rather than coordinating separate competition and billing databases through a saga or two-phase commit.

This is an architectural dependency statement, not a fee formula.

The baseline keeps competition and billing in one transactional core and does **not** define a separate billing deployment. Any later separation of billing must preserve or formally replace this transactional boundary.

**Decision D-103** adds a dedicated `config-service` / `PG-config` boundary for published runtime configuration (see Section 2.7). That addition does not authorize splitting competition from billing.

### 2.4 `contract-service`

Responsibilities:

- Disclosure of the counterparties of an allocation, which establishes the transaction (Decision D-288; D-064 ownership). Before D-288: platform commitment signing, including e-sign provider webhook handling under Decisions D-045 / D-073; that is withdrawn.
- Identity-disclosure coordination.
- External-contract tracking.
- Payment-receipt upload and financial confirmation interfaces.

Database: `PG-contract`.

This service handles the post-allocation lifecycle. It does not become the owner of the external buyer-seller contract.

**Decision D-063 — Payment-confirmation system of record:** `contract-service` / `PG-contract` is the **authoritative system of record** for payment confirmation (under Decision D-005 authorization). On successful confirmation, `contract-service` emits `payment.confirmed` (and related events as defined). `competition-service` / billing consumers update invoice status **eventually consistently** from those events. `contract-service` does **not** write directly to `PG-competition`. Temporary divergence between confirmation SoR and billing views is resolved by event consumption and replay; billing views must not invent a second confirmation authority.

**Decision D-110 — Linkage:** Each confirmation references opaque **`invoice_id`** (at most one successful confirmation per invoice); `payment.confirmed` carries at least that `invoice_id` so billing updates the correct per-party invoice (D-109).

### 2.5 `notification-service`

Responsibilities:

- In-app, email, and SMS communication.
- Transactional, security, and informational messages.
- Asynchronous processing under the notification policy.
- General customer support tickets and conversations, as a separate module and tables (Decision D-173). Identity verification support cases stay in `identity-service`.
- The organizational operational contact registry and the delivery of operational alerts (Decision D-173).

Database: `PG-notification`.

**Decision D-133:** Authorized Admin Panel operators may view **registration verification-email delivery** attempt metadata (status, timestamp, full recipient email, sanitized error) under `registration_email_delivery:view`. Attempts are recorded in the identity data plane from the real SMTP send path; Admin reads via authorized Admin Panel APIs (Admin may use a controlled read path to main-plane data under D-054–D-060; main services must not read the Admin DB). Must not expose OTP values, tokens, message bodies, or SMTP/connection secrets. Sending-mechanism success ≠ inbox confirmed / read and ≠ email verification. **Retention: 180 days** from original attempt timestamp with automatic bounded cleanup in identity-service. Export and advanced filtering remain OPEN.

### 2.6 `audit-service`

Responsibilities:

- Append-only audit persistence.
- Linked correction records.
- Authorized audit queries and exports.
- Audit-access logging.
- Forwarding to Splunk for search and alerting.

Database: `PG-audit`.

Audit visibility and exceptional-action permissions remain subject to `audit-log.md` and `rbac.md` (Decision D-071: day-one default `super_admin`; others need explicit `audit:view` / `audit:export`). Locating audit storage in this service does not make it the owner of opportunity cancellation.

### 2.7 `config-service`

Responsibilities:

- Authoritative **published** runtime configuration for the main plane (tariffs, FX policies, system parameters, and other Admin-managed settings) under Decisions D-057 and D-103.
- Accepting one-way **publish** from the Admin Panel after draft approval (drafts remain in Admin DB only).
- Serving current published configuration to other main-plane services.

Database: `PG-config`.

`PG-config` is the main platform configuration store. Other services must not open foreign keys or direct table access into `PG-config`. Main-application services never read configuration drafts from the Admin DB.

**Decision D-104 — Consumer access:** Main-plane services consume published configuration via the `config-service` **synchronous API** and via **event-derived local read models** refreshed on publish/change events. `PG-config` remains the sole authoritative runtime SoR. Local copies are not writable SoRs and must be resyncable via the API after missed events, replay, or startup. In-process memory cache may sit above these layers but is not a third SoR.

**Decision D-153 — Publication and synchronization contract:** `config-service` exposes two internal route groups under `/internal/config`, neither routed by Kong. Admin commands (registry, current snapshot, versions, consumer status, validation, publication) accept only the dedicated configuration command client of the Admin IdP, with the operator and the verified `config:*` permission stated by the Admin backend. Consumer synchronization (`/internal/config/sync/current`, `/internal/config/sync/ack`) accepts only a main-plane service credential; its source is not decided, and until it is configured every consumer read is refused. A published version is an immutable full snapshot. `config.published` names the version and carries no value. Consumers (`opportunity-service`, `competition-service`) synchronize on start, on the event and on periodic reconciliation, replace their local read model atomically and never apply an older version. Each consumer reports synchronization readiness at `/ready/config`, apart from `/health` and `/ready`. A setting that is not published is absent; nothing substitutes a default. Since the operator-token contract of the Admin operator lifecycle (D-161 and D-163, recorded with that work) the operator is no longer stated by the Admin backend: every Admin command carries the command client's service token and the operator's own exchanged token, `config-service` takes the operator from that token's subject, verifies both against the Admin signing keys delivered as a file, and accepts the operator token of a publication once. Details: `proposals/CFG-operational-configuration.md` §13.

**Decisions D-155 and D-157:** fee conditions are read by `opportunity-service`, bound to the opportunity at publication and carried to `competition-service` in `opportunity.published`; `competition-service` reads only the automatic-bidding settings from configuration. Consumers reconcile every 60 seconds. After 300 seconds without a successful validated synchronization a consumer emits `config.sync_stale`, after 900 seconds `config.sync_blocked` and refuses new publications and activations, and after recovery `config.sync_recovered`. These events are the alert; their delivery to operators depends on a notification integration that is not built yet.

This service does not own opportunity lifecycle, scoring, fees formulas, or Admin draft-editing UX (`admin-panel.md` remains the configuration UI owner; domain documents remain authoritative for the meaning of each setting).

### 2.8 Database access rules

Each service owns its schema. Cross-service table access is prohibited.

When one service needs another service's data:

- Read through the owning service's synchronous API where a current check is required.
- Alternatively, maintain an event-derived local read model for an appropriate use case.
- Request downstream state changes through events handled by the owning service.

The baseline uses email lookup as an example: the notification service may query the identity API or maintain an event-derived local copy. It also mentions replication of infrequently changing role data, while reserving synchronous checks for real-time authorization needs.

Permitted staleness, revocation propagation, and behavior during identity-service failure are not fully defined. A cached role does not independently establish permission to bypass a current authorization requirement. For Admin operators, Decision D-190 settles this: rights are resolved from the Admin database on every request, no session or token carries them, and a failed resolution refuses the request (`rbac.md` §12.1; roles are not implemented yet).

## 3. Communication and event contracts

### 3.1 Synchronous communication

Use REST for real-time reads and checks, such as checking identity or role eligibility before offer acceptance.

Baseline mechanisms:

- Kong for gateway routing.
- Internal DNS for service discovery.
- A **5-second timeout** for the described service calls.
- Circuit breakers for failure isolation.

A synchronous identity check is not a distributed transaction across identity and competition databases. The baseline does not specify revocation races, retry counts, circuit-breaker thresholds, or endpoint-specific failure responses.

### 3.2 Asynchronous communication

Use RabbitMQ for state changes that trigger downstream work, including notifications and audit ingestion.

Baseline requirements:

- Durable queues.
- At-least-once delivery.
- Idempotent consumers.
- Dead-letter queues.

At-least-once delivery allows duplicate delivery. It does not establish exactly-once processing or a delivery-time guarantee.

### 3.3 Exact baseline event identifiers

The baseline lists these event identifiers:

- `opportunity.published`
- `opportunity.approved`
- `offer.submitted`
- `offer.rejected`
- `offer.revised`
- `allocation.created`
- `reserve.invited`
- `reserve.expired`
- `competition.cancellation_recipients` (TD-036; the participants of a cancelled competition, in pages of 500)
- `commitment.signed` (withdrawn by D-288; never produced)
- the disclosure event published by `contract-service` when it grants disclosure for an allocation (D-064, D-288): it establishes the transaction and `competition-service` records the fee debt from it, idempotently by allocation; its name and payload are agreed before implementation
- `fee.debt_posted`, `fee.debt_closed` (TD-039, TD-048, D-289; published by `competition-service`, read by `identity-service`; contract in `proposals/trading-party-identity.md` §4.3; the publisher records no debt until the establishment of a transaction is built)
- `identity.party_restriction_changed` (D-229, D-239; published by `identity-service`, read by `competition-service` and `opportunity-service`; contract in `proposals/trading-party-identity.md` §4.6; switched off until both have their queues)
- `fee.invoice_issued`
- `payment.confirmed`
- `identity.revealed`
- `contract.status_changed`

Each event includes:

- `event_id`
- `timestamp`
- `aggregate_id`
- `actor_id` or `anonymous_alias`
- `payload`
- `schema_version` (Decision D-065)

The notification read-model example also refers to `user.created`. It is an illustrative dependency, not a complete identity-event specification.

**Decision D-065 — Event versioning, ordering, DLQ, and replay:**

- Events carry a monotonic **`schema_version`**. Within a major compatibility line, producers may **only add optional fields**; consumers **ignore unknown fields**.
- **Ordering** is **per `aggregate_id`**, best-effort, via single-active-consumer / partition-key convention. **No global total order** is required.
- Each consumer queue has a **dead-letter queue**; poison messages move to DLQ after a **configured retry count**.
- **Replay** is **admin-triggered** from the audit/outbox or broker retention and must remain **idempotent** under Decision D-062.
- Exact per-event payload field schemas remain to be specified per event; this decision fixes compatibility and recovery policy, not every payload field. The event list does not supply missing workflow transitions.

### 3.4 Reliable publication

Business state is committed in the owning transactional database before its event is published.

For MVP, the selected mechanism is a **transactional outbox table in the same database**, with a polling worker publishing to RabbitMQ. The baseline mentions CDC as an alternative pattern; it does not select CDC as the MVP implementation.

The outbox addresses the gap between database commit and event publication. Publication retries still require duplicate-safe consumers. Under Decision D-065, replay is admin-triggered and idempotent; polling frequency and outbox cleanup remain operational configuration.

## 4. Consistency, concurrency, and scheduled work

### 4.1 Transactional guarantees

The baseline defines:

- Offer submission, scoring, and ranking within one PostgreSQL transaction in `competition-service`.
- Allocation and its waiting fee obligation within the same database and transaction; the invoice and the debt are created in the transaction that follows establishment (Decisions D-282 and D-288, TD-040; before them, the invoice was created with the allocation).
- Notification processing through eventually consistent events.
- Audit ingestion through eventually consistent events.

`decimal.js` is used for money and scores. Exact calculation requirements follow the numerical and financial owners; display rounding must not silently become calculation rounding.

Co-located billing calculations do not merge the opportunity, allocation, commitment, invoice, collection, and external-contract lifecycles.

### 4.2 Offer locking

**Decision D-061 — Competition-local lock aggregate:** Offer submission uses a PostgreSQL transaction in `competition-service` / `PG-competition`. Concurrency control locks a **competition-local row (or equivalent aggregate) keyed by opportunity id** for Active competitions. Scoring and ranking for that submit remain inside the same `PG-competition` transaction. **`competition-service` does not lock or access `PG-opportunity` tables**, and cross-service table access remains prohibited.

Opportunity lifecycle authority stays in `opportunity-service`. The competition-local lock row is a concurrency control for offer processing, not a second system of record for opportunity master data.

The baseline does not establish the transaction isolation level, exact SQL statement, or local competition-aggregate schema DDL. Those implementation details must follow this decision and must not invent a cross-service lock protocol.

### 4.3 Idempotency

Idempotency keys are required for:

- Event consumers.
- Offer submission.
- Receipt upload.
- Payment-confirmation endpoints.

**Decision D-062 — Shared Redis as authoritative idempotency store:** Platform-wide **Redis** is the **authoritative system of record** for idempotency records across those command endpoints and event consumers. Each operation uses a **configurable TTL**. Duplicate requests with the **same key and payload fingerprint** return the **cached original response**. **Mismatched fingerprints** or **concurrent executions** for the same key are **rejected as conflicts**. PostgreSQL service databases are not the authoritative idempotency store under this decision.

Key naming, exact fingerprint algorithm, and per-operation TTL values are configuration/implementation details that must follow this decision and must not invent a second authoritative store.

### 4.4 Persisted jobs

Competition-end and reserve-expiry jobs are persisted in PostgreSQL and executed by service worker processes.

**Decision D-082 — PostgreSQL row lease for job execution:** Workers **claim** jobs with a **transactional lease/lock** on the job row (`FOR UPDATE SKIP LOCKED` or equivalent lease columns such as owner and lease expiry). **Only the lease holder** runs the job. Leases **renew** while running and **expire** for crash recovery so another worker may claim. Jobs remain **idempotent** under Decision D-062 and domain rules. Numeric lease durations are operational configuration and are not invented here.

## 5. Payment, commitment, and identity boundaries

### 5.1 Offline payment

MVP payment uses bank transfer, receipt upload, and actual financial reconciliation. Uploading a receipt is not confirmation of payment.

**Decision D-005:** Final payment confirmation is authorized through RBAC, not through a single hardcoded role. Built-in roles `super_admin` and `finance` hold the confirmation permission; the admin panel may grant or revoke that permission for custom roles. Service enforcement must check the actor's current permission grant in `identity-service` / RBAC data rather than assuming one fixed role name. An organizer or participant cannot confirm their own payment. The security baseline places enforcement in `contract-service`.

**Decision D-063:** The authoritative payment-confirmation record is persisted in `contract-service` / `PG-contract`. Invoice/billing rows in `PG-competition` are updated by consuming `payment.confirmed` (eventual consistency). See Section 2.4.

The detailed financial lifecycle belongs to `fees-invoices-payment.md`. Permission assignment belongs to `rbac.md` and admin-panel role management. The architecture does not supply tariff values or missing deadlines. Partial payment is record-only under Decision D-030. Platform-executed refunds are out of MVP under Decision D-031. Debt waiver is out of MVP under Decision D-032. Prepayment and guarantee deposits are out of MVP under Decision D-026.

Online payment remains **OFF in all environments** under the baseline feature-flag configuration.

### 5.2 Independent lifecycles

The primary source explicitly separates allocation, platform commitment, invoice and collection, and the external goods contract.

An event received by one service is not permission to reset another workflow or apply an unspecified transition. In particular, architectural coupling of allocation and invoice creation does not establish automatic cancellation of an external contract or automatic reserve selection after every payment failure.

### 5.3 Identity disclosure

Public and ranking responses expose `anonymous_alias` rather than identity or contact data while disclosure conditions remain unsatisfied.

Under Decision D-288 (replacing the conditions of D-017), disclosure follows confirmed results and final allocation and is a controlled, audited, idempotent system event per allocation that establishes the transaction; no signature, signature provider or fee collection is involved. The invoice owner then records each party's fee debt automatically, and the fee events carry the due time so that the eligibility owner bars only overdue debt (D-289, TD-048).

**Decision D-064 — `contract-service` owns the disclosure decision:**

- `contract-service` **evaluates** the Decision D-017 predicate (using read checks to identity/billing dependencies as needed).
- It **persists** disclosure-granted state in `PG-contract` and **emits** a disclosure event for consumers.
- Subsequent unmasked identity reads are authorized against that **persisted disclosure decision**.
- There is **no multi-service distributed write transaction** for disclosure. Temporary dependency-read staleness must be handled by re-check/retry before granting; once granted, the `PG-contract` decision is authoritative for that allocation’s disclosure.

**Decision D-112 — Grant row shape:** Persisted as `disclosure_grant` with surrogate `disclosure_grant_id` and unique `allocation_id`; insert-once / immutable after grant.
- This does not establish disclosure to every participant or unrestricted support-staff access; RBAC and counterparty scope still apply.

## 6. Technology baseline

The canonical baseline selects:

- **Gateway:** Kong, including JWT validation, routing, rate limits, CORS, request identifiers, and IP restrictions.
- **Backend:** TypeScript and NestJS.
- **Exact decimal arithmetic:** `decimal.js`.
- **Databases:** PostgreSQL per service boundary, with competition and billing sharing the transactional core.
- **Messaging:** RabbitMQ.
- **Cache and auxiliary locks:** Shared Redis cluster or instance.
- **Scheduler:** PostgreSQL-persisted jobs executed by service workers.
- **Files:** **MinIO** (S3 API) for private encrypted buckets (Decision D-086). External AWS S3 may be a later deployment option without changing the S3 API contract.
- **Identity provider:** Keycloak using OIDC (main plane; Admin Panel uses a separate IdP—D-055). Main-PWA client session/OIDC lifetimes follow Decision D-126. Decision D-136 places the ordinary-login Authorization Code client inside identity-service. Kong remains the gateway. The browser session is an opaque cookie, and PostgreSQL `auth_session` is the only application-session authority.
- **Frontend:** Next.js PWA.
- **Ranking updates:** Server-Sent Events.
- **Logs, metrics, alerts, and SIEM:** Splunk.
- **API specifications:** OpenAPI 3 and Swagger UI.
- **Containers and orchestration:** Docker and Docker Compose.

Distributed tracing and a service mesh are deferred until after MVP. Recording `trace-id` and `span-id` in logs is required during MVP; it is not evidence that a distributed tracing platform is deployed.

Product versions and a complete compatibility matrix are not specified.

## 7. Audit, business records, and operational logs

### 7.1 Audit persistence

PostgreSQL in `audit-service` is the audit source of truth.

The architectural enforcement mechanism is an INSERT-only table, database roles without UPDATE or DELETE privileges, and trigger enforcement.

Use the schema, access restrictions, correction rules, retention, and PDF/Excel export requirements owned by `audit-log.md`. Architecture does not define a competing audit schema or expand viewing rights.

The baseline includes administrative access, document decisions, payment confirmation, FX correction, behavioral penalties, and locked-parameter changes among logged subjects. Inclusion of a subject in audit coverage does not authorize the underlying action.

### 7.2 Historical-reference integrity (Decision D-070)

**Decision D-070:** Each audit row stores an **immutable contextual snapshot** of historically material referenced values / configuration version ids at write time. Live joins may enrich display but must not replace that frozen context. Append-only corrections remain new rows linked to originals. Baseline “dynamic current-parent reference without copies” wording is superseded for historically material facts; see `audit-log.md` Section 4.

### 7.3 Audit authority conflict

The architecture uses wording equivalent to exclusive `super_admin` cancellation. Related documents distinguish ordinary cancellation permissions from exceptional cancellation and high-risk overrides.

The cancellation policy must be reconciled by the workflow and RBAC owners. This wording cannot authorize deletion, alteration, or cancellation of immutable audit records.

Under Decision D-071, unmasked audit identity is available only to holders of the applicable audit permissions (`audit:view` / `audit:export`), not to every administrative panel user by role title alone.

### 7.4 Splunk and application logs

Audit records are forwarded to Splunk for search and alerting. Splunk is not substituted for the PostgreSQL audit source of truth.

**Decision D-083:** Covered **mutating** operations (Decision D-072) fail closed if the audit record cannot be **durably accepted** or **reliably outboxed** to `audit-service`; the mutation must not complete without that capture. Non-sensitive read-only paths may proceed; ops alert on audit unavailability. A plain async send without durable accept/outbox does not satisfy D-083.

**Decision D-117 — Sensitive reads/exports:** After authorization, durable accept or reliable outbox of the required D-072 audit event must succeed **before** releasing any sensitive response content (including the first byte of a stream/download). If all approved durable-capture paths fail, return a controlled temporary failure without sensitive content and alert ops. Central `audit-service` unavailability alone does not block when reliable outbox capture remains possible. Pre-release audit events must not falsely claim successful content delivery. See `audit-log.md` failure matrix.

Application logs are structured JSON and include errors, requests, response times, and exceptions. Request counts, latency, and queue depth are sent to Splunk metrics. Each log line carries `trace-id` and `span-id`.

The baseline states licensed Splunk with **one-year retention**. Sensitive-payload redaction, forwarding protocol, buffering capacity, tamper verification, and outage handling are not fully specified.

## 8. Security implementation baseline

### 8.1 Transport and authorization

TLS is required externally and between internal components.

Kong performs JWT verification, rate limiting, and request-size checks. Each service independently enforces RBAC and data-access restrictions; gateway authorization is not the sole enforcement layer.

Administrative and financial roles require MFA. Access tokens have a **15-minute lifetime**, and refresh tokens rotate.

**Decision D-126 — Main-app Keycloak OIDC session mapping** (main plane only; Admin IdP remains separate under D-055):

| Setting | Value | Product / architecture alignment |
|---|---|---|
| Access Token Lifespan | **15m** | Architecture access-token lifetime |
| Client Session Idle | **30m** | Product idle timeout; automatic background pings do **not** extend idle |
| Client Session Max / Absolute Lifespan | **12h** | Product absolute session lifetime |
| Refresh Token Rotation | **Enabled**; maximum refresh lifespan aligned to **12h** | Architecture refresh rotation + absolute session bound |
| Security reauthentication | Short-lived credential/OTP challenge ≤ **5m**, bound to the target sensitive operation | `user-registration-authentication.md` §14.1 |
| Admin acceptance of main tokens | **Forbidden** | D-055 strict Realm/IdP separation |

The source does not provide numerical rate limits or a complete token-revocation policy beyond the mapping above and the auth specification’s revoke-on-security-event rules.

**Decision D-134 — Target ordinary sign-in (main plane).** D-126 lifetimes remain. D-134 replaces the target **mechanism** for ordinary sign-in. Admin authentication is unchanged (D-054–D-055).

The browser is redirected to the main Keycloak authentication flow. Keycloak verifies the password. The Hamsu OTP engine remains the OTP business engine and is invoked by a Keycloak custom authenticator SPI over an internal API. identity-service, as the BFF, completes **Authorization Code + PKCE S256** with a **confidential** OIDC client. It does not receive the user’s password to forward to Keycloak. After every required step succeeds, the browser receives only an opaque session identifier in a **Secure, HttpOnly** cookie. Access and refresh tokens stay server-side. HTTPS is mandatory on that authentication origin. This documentation step does not install a certificate or change the shared edge.

Logical modules inside the existing identity-service (not a new service, and not a Next.js BFF):

| Logical module | Responsibility |
|---|---|
| BFF | Browser session, authorization-code start and callback, state, nonce, CSRF, logout coordination |
| OIDC client | Confidential client; token acquisition, validation, refresh, revocation |
| Session manager | Application-session lifecycle, validation, expiry, revocation |
| Token manager | Server-side token lifecycle, including proactive refresh that does not extend the absolute session |
| OTP engine | Existing Hamsu challenge, consumption, rate limit, and replay rules |
| Identity logic | Account, identity mapping, authentication methods, account status |

The diagram of these boxes is a responsibility split, not a required folder or class count. BFF logic stays inside the BFF boundary. The split must remain extractable later; no second service is created now. Kong remains the main gateway. Product APIs other than authentication do not have to pass through identity-service. Other services must not trust browser-supplied identity headers. Cross-service proof of a Hamsu session is undecided.

The internal OTP API used by the Keycloak authenticator must not depend on the in-progress user’s session or access token, must authenticate service-to-service, must not start OIDC login again, must not be exposed as a public browser route, and must be bound to that login transaction.

*Implementation note (2026-12-22, TASK 13A).* The authenticator reads the transaction from the authorization request, then from its own auth note, then from Keycloak's `client_request_param_login_transaction` client note. Only the client note survives a Keycloak flow restart (restart link, expired page, restart cookie). When no live transaction remains (none found, or the identity API rejects it after its 10-minute lifetime), the code page says the sign-in expired and links to a fresh start in the app. This is never reported as a wrong email or password, because the password step has already succeeded.

**Session store.** PostgreSQL is the only authority for application-session validity, ownership, expiry, revocation, and history. Redis may hold temporary OIDC/PKCE/state/nonce data, coordination, rate limits, and a non-authoritative cache. Redis must not authorize a session that PostgreSQL has revoked, expired, or never recorded, and must not create one. If PostgreSQL cannot be checked, protected access is denied or unavailable; that is distinct from a proven-invalid session and must not delete the durable row. A Redis restart must not drop durable sessions. Lost login transactions start over. Keycloak SSO, Keycloak tokens, the cookie, frontend state, and Redis are not substitute session authorities. The first version must not cache a positive allow-decision in Redis unless a later approved design proves a revoked session cannot pass.

**Sensitive-moment continuity.** A still-valid application session may refresh its access token on the server without a new OTP and without a login redirect. Refresh tokens stay off the browser. Concurrent refreshes must not double-consume a refresh token. Absolute lifetime is not extended by refresh. Before a time-critical operation, coverage against that operation’s deadline is predicted; the user may be asked to renew early. A failed proactive renewal does not revoke the current valid session unless a separate security rule says so. Presence confirmation on a still-valid session records genuine activity and may update the idle clock; it is not a new session, not an OTP or password check, and not step-up authentication. It does not replace sign-in after expiry.

Legacy token-exchange v1, direct naked impersonation, and the resource-owner password grant are **forbidden** on this target ordinary-login path. The deployed `POST /api/v1/auth/login/start|complete` exchange path remains transitional until a later implementation order. D-134 does not change that running code.

**Unresolved with the gateway and SSE text (not decided here).** Section 6 and §8.1 say Kong validates JWTs. Section 13 and Decision D-074 say API calls and the ranking SSE stream present a main-application JWT. D-134 says the browser keeps only an opaque session cookie and that how other services receive a proven session is undecided. Those statements are not reconciled. D-135 does not choose a session-proof or SSE credential design.

**Public names per environment (D-135 and D-143, amendments 2026-12-26).** Development is `https://fr.app-hamsu.com/` (Main) and `https://fr.norvex407.site/` (Admin), directly on its server. Test/Stage is `https://app-hamsu.com/` and `https://norvex407.site/`, behind a CDN proxy. Production names are not decided. Each environment refuses every other name and shares no database, credential, identity provider or session with another one. The two paragraphs below keep the rules for one environment; read their names as the names of that environment.

**Decision D-135 — Main application domain.** The canonical public URL is **`https://app-hamsu.com/`**, at the root of that domain, including in development. There is no development subdomain and no `/dev` base path. The separate Admin domain, its certificates, authentication, database, and IdP stay as they are. `HAMSU_APP_ENV` stays `development`. Development responses on this host send `X-Robots-Tag: noindex, nofollow` and a disallow-all `robots.txt`. HTTP for this hostname redirects to HTTPS and keeps the path and query string. ACME HTTP-01 remains on port 80. Certificates use the existing certbot webroot flow, the same image pin as Admin, and a host renewal job for the `app-hamsu.com` certificate only. Kong remains the gateway for `/api/v1/` only; the edge does not forward other `/api/` paths to Kong. An HTTPS request whose SNI is not the Admin hostname and not `app-hamsu.com` with a certificate installed is rejected at the TLS handshake (`ssl_reject_handshake` on the default server). `app-hamsu.com` uses that rejection until its own certificate exists, so it cannot be served by the Admin certificate. `PUBLIC_APP_URL` and `PWA_ORIGIN` are this HTTPS origin; `CORS_ORIGINS` follows `PWA_ORIGIN`.

Issuance is allowed only when every authoritative nameserver for `app-hamsu.com` answers with the development server. On 2026-12-17 `wpro1.parsdn.com` and `wpro2.parsdn.com` answered **185.55.224.120**. The development server is **149.33.57.212**. Its recursive resolver answered **149.33.57.212**, so a local lookup is not proof. The certificate was not requested. This decision does not authorize guessing DNS-provider credentials. It does not implement the D-134 BFF, the Keycloak authenticator SPI, token exchange, impersonation, or the password grant.

**Decision D-143 — Admin Panel domain.** The Admin Panel's canonical public URL is **`https://norvex407.site/`**, a separate host from the Main origin. Its certificate covers that name only. Admin HTTPS sends `X-Hamsu-Plane: admin` and `noindex`, and plain HTTP rejects every method except GET and HEAD. Admin cookies are host-only and `Secure`, and sign-in stays server-side to the Admin IdP. No other public hostname is served: the edge closes HTTP connections and rejects TLS handshakes for retired names, unknown names and the server IP, with no redirect (D-143 amendment, 2026-12-24). Admin responses cannot be framed. Identity routes accept browser calls from the Main origin only. Both certificates renew on one UTC schedule, and the edge reloads only after a real renewal and a passing `nginx -t`.

### 8.2 Data protection

The baseline requires:

- Encryption at rest for databases, backups, and files.
- Field-level encryption for national ID.
- Least-privilege database roles per service.
- Private object storage.
- Upload type and size limits, antivirus scanning, and expiring signed URLs rather than direct public URLs.

Exact upload limits, cryptographic algorithms, key-rotation schedules beyond the documented database-password rule, and signed-URL lifetimes are not specified, except for opportunity and offer attachments.

**Opportunity and offer attachments (Decision D-148):** PDF, JPG/JPEG and PNG; 10 MB per file, 50 MB of organizer attachments per opportunity and 50 MB of evidence per participant per opportunity; five-minute signed download URLs. **Decision D-156:** these are 10,485,760 and 52,428,800 bytes (1 MB = 1,048,576 bytes) and 300 seconds. The upload is a raw request body, not multipart; a transport limit of 12,582,912 bytes on the upload route only (edge nginx, Kong and the service body parser; `operations-runbooks.md` §1.13) bounds the request and never raises the file limit, which is checked on the received bytes. No other route's request limit is raised. The upload form checks a file against the published limits before sending it. The limits are published configuration values. Without a virus scanner no file is accepted. The store is reached only through its door, with one identity and one bucket per consumer (`operations-runbooks.md` §1.2.5). `opportunity-service` stores files through the S3 API under random keys, checks content type, extension and file signature, quarantines every file until an antivirus scan (clamd `INSTREAM` port) reports it clean, serves downloads itself as attachments after re-authorization, and logs every authorized request. No storage URL reaches a browser. Without storage (`DOCUMENT_S3_*`), a scanner (`CLAMAV_HOST`) or the URL signing key (`DOCUMENT_URL_SIGNING_KEY`) the feature refuses uploads and downloads. The production antivirus image and its D-132 evaluation, and the upload size limit at the public edge, are open deployment items.

**One file check.** `checkFile` in `packages/shared/src/file-check.ts` is the check for a file that comes from outside; each caller names its purpose. File name, declared type, first bytes and structure must agree with each other and with what the purpose allows; nothing is corrected. `identity-service` uses it; the other services move to it with their own changes.

| Purpose | Types | Largest file |
|---|---|---|
| Identity documents | PDF, JPG, PNG | 10,485,760 bytes |
| Opportunity and offer documents | PDF, JPG, PNG | 10,485,760 bytes, or the published value |
| Support files | PDF, JPG, PNG | 5,242,880 bytes |
| Payment receipts | PDF, JPG, PNG | 5,242,880 bytes, named by contract-service (technical decision of MasterAgent, 2027-01-01; `Docs/proposals/payment-receipt-routes.md`) |
| Profile and product pictures | JPG, PNG, WebP | not decided; the caller must name one |
| Identity video | MP4 with H.264, WebM with VP8 or VP9 | 5 MB and 60 seconds |

- An image has at most 40 megapixels and 12,000 pixels per side, a PDF at most 200 pages.
- **A PDF with a password or any restriction is refused**, also one that opens without a password: its content could not be judged reliably. So is a PDF with scripts, launch commands or attached files. The answer tells the person to save or print it to a plain PDF.
- The names of active content are searched in the whole PDF and in its packed objects, not only where an object is expected. A PDF with a dictionary that does not follow the format exactly, or with packed objects that cannot be read with certainty, is refused, also when other programs would open it.
- Profile and product pictures are written anew without metadata such as the place of a photo. Evidence is stored exactly as it was sent.
- Images (`sharp`) and PDF files (`pdfjs-dist`, structure only, nothing is displayed) are read in a separate short-lived process under Node's permission model: no network, no child process, an empty environment, only its own code readable, limited time and script memory. The permission model does not hold back native code, and `sharp` is native code: for images the separate process, its empty environment, the time limit and the three permitted formats are the protection. The container of a video is read in the service, with its codec and its length; nothing is decoded.
- The length of a video comes from its header, and from its fragments when a browser recorded it without a length. Whether the identity provider reads an MP4 in fragments is not confirmed.
- MOV (QuickTime) is not accepted until the identity provider confirms that it reads it (OD-118).
- **An identity video is not kept by this code.** The service holds it in memory while the provider answers. The edge and the gateway are configured to pass it on without a temporary file. It goes to no object store, so the virus scanner does not see it and no page shows it. No public text says that the video is not stored until the running system, its logs and its backups have been checked (OD-118, OD-119).
- A service that calls `checkFile` keeps `packages/shared/src` and `node_modules` in its image, because the separate process runs from there, and must be allowed to start a Node process. At most two files are read at a time, each with at most 256 MB of script memory; an image needs memory of its own for its pixels.
- The check does not replace the virus scan: a file that passes still goes to quarantine.

### 8.3 Application controls

Validate input at every endpoint and use parameterized queries.

OWASP ASVS Level 2 is the stated target, not a claim of completed verification or certification.

Automated leakage tests fail when public or ranking responses expose prohibited identity fields. This does not replace the disclosure conditions and role checks owned by the business policies.

### 8.4 Secrets

Use Docker secrets or Vault. Do not commit secrets or environment files containing secrets to the repository.

The deployment baseline also allows an external `.env` file injected through deployment tooling or an external volume. Choosing among Docker Secrets, Vault, or approved external `.env` injection is an **environment bring-up** choice under Decision **D-127** (non-blocking for the documentation gate). Prefer Docker Secrets for Compose-managed secrets where practical; do not commit secret values to the repository.

**Finnotech credentials (D-139, amended 2026-12-21):** Vault KV v2 is authoritative. Admin writes `secret/<FINNOTECH_VAULT_PATH>/config` with check-and-set through AppRole `finnotech-admin`. `identity-service` reads it and writes only the rotated-token entry `.../tokens` through AppRole `finnotech-identity`. Both read their AppRole files from read-only mounts (`FINNOTECH_VAULT_ROLE_ID_FILE`, `FINNOTECH_VAULT_SECRET_ID_FILE`) and cache the bundle for at most 5 seconds. No credential is kept in process environment, files, or the application database.

**Operational SMS providers (D-171; Finnotech and Magfa):** reached only through the provider adapter of `notification-service`, over outbound HTTPS, with credentials from Vault and off by default. The mobile access code of `identity-service` (applicant step 2) goes through the same service: `identity-service` generates, stores and checks the code and enforces the limits, and asks `POST /internal/v1/sms/access-code` to send it, with its own service identity (`svc-identity-service`, audience `hamsu-notification-sms`, D-163). No other service gets that audience, and Kong has no route to it. An unknown outcome is shown as unknown and never sent again under the same key. Off by default (`ACCESS_CODE_SMS_ENABLED`). Contracts, design and open points: `proposals/T15-communications.md` §3A. The Magfa adapter is built and off by default; no Finnotech operational adapter exists.

**Decision D-122 — SMTP email credentials:** Authentication/recovery email uses SMTP. SMTP hostname, username, password, and related secret values must be supplied only through the approved secure secret-delivery path chosen for the environment (Docker Secrets, Vault, or approved environment-secret store under this section). Those values must not appear in chat, Decision Log entries, or source control. Selecting SMTP as the email integration does not by itself invent a single secret-delivery product if more than one approved option remains documented here.

**Bring-up observation (current Compose VPS stack):** Non-secret SMTP variables may still be supplied from process environment via Compose interpolation of the host **`.env`** file (approved external `.env` injection under this section). Database passwords use Docker Secrets files under `infra/secrets/`. SMTP **password** delivery for mail-sending services uses the approved file `infra/secrets/smtp_password` (seeded by `seed-dev-secrets.sh`; mounted read-only into identity as `SMTP_PASSWORD_FILE`). Admin Panel credential replacement (**D-128** / **D-129**, permission **`smtp:manage`**) historically writes that same secret file (write-only; never returned by APIs/UI/logs/audit) and must not publish plaintext passwords into Admin DB / `PG-config` drafts. Operational entry steps: `operations-runbooks.md` §1.2.

**Vault-backed SMTP (target path — D-122 allows Vault; design `Docs/proposals/B-vault-secrets-design.md`; release blocker [Hamsu#3](https://github.com/Robin-Process-Co/Hamsu/issues/3)):**

| Flow | Trust boundary |
|---|---|
| Write | Admin UI → Admin backend → Vault KV (`secret/data/…/smtp`) — password only; AppRole create/update; never returned to browser |
| Read / deliver | identity-service ← Vault Agent template → `SMTP_PASSWORD_FILE` ← Vault → SMTP provider — Identity AppRole **read** only |
| Read / deliver (notifications) | notification-service ← its own Vault Agent and volume → `SMTP_PASSWORD_FILE`, `CONTACT_KEYS_FILE`; AppRole `notification-runtime`, **read** only on those two paths (`operations-runbooks.md` §1.2.4) |
| Non-secrets | host/port/user/from in Admin DB (+ optional overlay JSON) — not in Vault |
| IdP | **Keycloak** remains both identity planes; Vault manages secrets only |

**Code status:** Vault write adapter; `SMTP_SECRET_BACKEND=vault` disables legacy `SMTP_PASSWORD` env fallback in identity-service; Admin credential gate requires Vault backend + `VAULT_ADDR` + `SMTP_SECURE_STORAGE_READY=1` + revision match (`SMTP_SECURE_STORAGE_REVISION` == `HAMSU_DEPLOYED_REVISION`) + reviewed evidence URL/path (arbitrary evidence text rejected); overlay `docker-compose.vault.yml` pins `hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4`. Isolated synthetic lab evidence [49271483536](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49271483536) @ `83c34ce` — **Lab PASS** (KV, Mailpit, rotation, no env fallback, sealed deny). Development-host bootstrap/verify/enable-ready scripts under `infra/scripts/vault-smtp-dev-*.sh`. **Host path (development):** enable-ready after verify evidence; Admin credential gate opens only with matching revision + evidence. Development Admin is on **public HTTPS** (separate hostname, edge `:443`, Let's Encrypt via `infra/scripts/admin-public-tls-dev.sh`); localhost `:3100` tunnel retained as optional break-glass (`operations-runbooks.md` §1.6). Real SMTP password entry and registration-email E2E remain owner browser steps. **Vault image Trivy:** temporary exception **`SE-132-VAULT-2.2.2-18c03dcc`** ([Hamsu#6](https://github.com/Robin-Process-Co/Hamsu/issues/6)), separate from Keycloak SE-132. Same-host Vault shares failure domain with the app stack. Credential caching: no durable cache Decision; nodemailer holds secrets only in process memory for the transport lifetime.

Database passwords rotate **quarterly**.

### 8.5 Admin Panel isolation (Decision D-054)

**Decision D-054 — Admin Panel separation:**

- The **Admin Panel** is a **separate application** from the main (participant/organizer) application.
- It must be served on a **separate domain** (hostname) from the main application.
- It must use a **separate database** from the main application’s databases / data plane used by participant and organizer runtime traffic. Main-application services must not share that Admin Panel database for ordinary read/write access paths.
- Users and services operating through the **main application** must have **no access path** to the Admin Panel (no shared session that grants Admin Panel entry, no main-app API that proxies Admin Panel privileged operations to end users, and no network/route exposure that lets main-app principals reach Admin Panel administrative surfaces).
- Admin Panel authentication, authorization, and deployment boundaries must enforce this isolation.

**Decision D-055 — Separate Admin Panel IdP:** The Admin Panel uses a **separate identity provider / authentication service entirely**, distinct from the main application’s Keycloak (OIDC) deployment. Main-application IdP tokens, sessions, and clients must **not** be accepted by the Admin Panel. The Admin Panel IdP issues credentials only for administrative operators on the Admin Panel domain. This must not weaken Decision D-054’s separate-domain / separate-database / no main-app access-path rules.

**Decision D-056 — Forbidden dual trading/admin identity:** A natural person who holds an **active main-application trading identity** (organizer or participant) must **not** receive credentials or an account in the Admin Panel IdP, and vice versa. MVP requires **strict identity separation and segregation of duties** so administrative access cannot create a conflict of interest or bypass trading controls. Provisioning processes for both IdPs must enforce this mutual exclusion.

**Decision D-057 — Admin DB contents and one-way config publish:**

- The **Admin DB** stores **only**: Admin Panel authentication/IdP-related state as required for that separate IdP, **panel-specific audit logs**, and **configuration drafts/approvals**.
- **Main-application services never query or connect to the Admin DB.**
- When configuration (tariffs, FX policies, system parameters, and other Admin-managed settings) is **approved and published** via the Admin Panel, it is **pushed/synchronized one-way** to the **main platform configuration store**, which **runtime services consume directly**.
- Publish is not bidirectional: main-app runtime must not write configuration back into the Admin DB.

**Decision D-103 — Store location:** The main platform configuration store is **`config-service` / `PG-config`**. Publish lands there via `config-service`; other main-plane services must not treat Admin drafts as live settings and must not make each consumer DB a second configuration SoR.

**Decision D-104 — Consumption:** Consumers use the `config-service` API **and** event-derived local read models; `PG-config` stays authoritative; local copies are resyncable and non-authoritative for writes.

**Decision D-058 — One-way Admin → main database access:**

- The **Admin Panel** has **direct, controlled access** to the **main platform’s databases** for the administrative plane’s operational needs under the one-way boundary below.
- The **main application** has **strictly zero access or network path** to the **Admin Panel’s database**.
- The access boundary is **one-way only**: administrative plane → operational plane. There must be **no reverse access or exposure** from the main platform into the Admin DB.
- This does not weaken Decisions D-054–D-057 (separate domain, separate Admin DB contents, separate Admin IdP, mutual exclusion, one-way config publish).

**Decision D-059 — Service-mediated Admin writes:**

- Under D-058, the Admin backend may use **direct main-DB connections for reads** needed for operational supervision UIs.
- **Decision D-142:** The Admin users and companies directory uses that D-058 read path. Directory access must use a dedicated read-only Identity connection (`IDENTITY_DATABASE_READ_URL`), check the relevant directory permission before any identity query, and fail closed when that connection or Admin RBAC is unavailable. The directory must not write identity tables. If the shared environment has not provisioned a read-only role, that provisioning is an environment step and must not be invented by broadening privileges.
- All operational **writes** (approvals, KYC outcomes, receipt confirmation, interventions, and similar workflows) must go through main-platform **admin command APIs / domain services** that enforce **state machines**, **RBAC**, and **audit**.
- Admin code must **not** perform raw business-table mutations against main platform databases.
- Configuration drafts remain in Admin DB and publish one-way to the main config store under Decision D-057; that publish path is not a license for arbitrary main-table writes.

**Decision D-060 — Admin command API authentication:**

- The Admin backend calls main-platform admin command APIs with the **acting operator’s Admin IdP access token** (or equivalent operator claim), together with the Admin service client as required by the Admin IdP / API design.
- Main-platform admin APIs **validate Admin IdP tokens only**, resolve permissions from **Admin RBAC**, and **audit the operator id**.
- **Main-application Keycloak tokens** and main-app user sessions are **rejected** for these APIs.
- This must not weaken Decisions D-054–D-059 (separate Admin IdP, mutual exclusion, one-way boundary, service-mediated writes).

**Decision D-141 — Final KYC decide only:** The Admin backend checks current `kyc:decide` (D-076) and does not send a command when that check is denied or Admin RBAC is unavailable. The command caller is the confidential Admin IdP client `hamsu-admin-kyc-command` (`client_credentials`, 60-second access token, audience `hamsu-identity-kyc-command`, client identity in the issued `azp` claim). The client secret is Vault-rendered for the Admin backend only. `identity-service` verifies that token on `POST /internal/identity/kyc/final-decision` and applies the case transition and audit. It does not resolve Admin RBAC and does not read the Admin database (D-058). Admin still does not write identity business tables (D-059). An operator token is not the caller credential. The route is not on the public gateway. Other Admin command APIs remain on D-060.

**Decision D-161 — Verifiable operator identity in command APIs:** On every Admin command call, the main-plane service authenticates two things:
- the calling service, by its own confidential Admin IdP client token (as in D-141)
- the acting operator, by a cryptographically verifiable operator token, or by a delegated-token mechanism the owner has approved

Rules:
- An operator id in a header or body is never trusted. If one is present and differs from the token, the command is refused.
- Issuer, audience, signature, expiry and the applicable authorization are validated for both tokens.
- For sensitive commands, the operator's current eligibility, session and effective permission are verified at command time.
- Audit records hold both the service and the operator.

Amended 2026-12-24:
- The delegated mechanism is Keycloak standard token exchange by `hamsu-admin-panel`, giving one audience per API.
- Operator tokens live at most 60 s. Sensitive commands get a fresh, single-use token per call.
- The contract is in `proposals/admin-operator-lifecycle.md` §15.2.

Until a service implements this decision, it does not conform.

**Decision D-163 — Admin token issuers and key delivery:**
- Admin command tokens come only from `hamsu-admin`.
- Main-plane services never connect to the Admin Keycloak. They receive its public signing keys one way through Vault, written by an Admin-plane publisher, with rotation overlap and fail-closed staleness. Private keys are never distributed.
- Main-plane service-to-service tokens come from a separate `hamsu-services` realm on the main Keycloak, with one client per service and audience-restricted scopes (`proposals/admin-operator-lifecycle.md` §15.4).
- The current `ADMIN_OIDC_JWKS_URL` path into `keycloak-admin` does not conform and is removed at cutover.

`admin-panel.md` owns administrative capabilities exposed through that separate surface; `rbac.md` owns permission grants for administrative actors. This section owns the deployment and access-boundary constraint.

**Decision D-130 — Super Admin bootstrap (product journey pointer):** Initial singleton Super Admin provisioning and the mandatory first-login setup sequence (development bootstrap credentials, password change, verified TOTP enrollment, server-side gating until both complete) are documented in [`user-stories/super-admin.md`](user-stories/super-admin.md). Redeployment or repeated initialization must not recreate the Super Admin, reset a completed password change, or remove verified TOTP enrollment. Completing bootstrap does not weaken D-054–D-060 isolation and does not expand permissions beyond `rbac.md`. **IP-based** Admin Panel access restrictions remain a deferred future security enhancement and are **not** an acceptance blocker for that subsection; do not describe them as currently implemented here.

**Decision D-131 — Server-operated recovery:** Privileged host operators may reset the existing singleton Super Admin via the documented recovery script/runbook. Admin IdP remains the credential SoR (D-116). Recovery must not create a parallel identity system, expose a public recovery endpoint, or weaken main-vs-Admin token isolation.

## 9. Environments and delivery pipeline

Use three environments: **dev → stage → prod**.

The CI/CD platform is **GitHub Actions**.

### 9.1 Pull-request checks

The baseline pipeline includes:

1. Lint, unit tests, and integration tests using PostgreSQL, Redis, and RabbitMQ test containers.
2. Software composition analysis, secret scanning, SAST, and Dockerfile linting.
3. Docker image build tagged with the commit SHA.
4. Container-image scanning using **Trivy** as the required PR CI gate (Decision D-088). Snyk may remain available for other security scanning mentioned in the testing strategy but is not the mandatory image-scan gate.
5. OpenAPI specification validation.

**Decision D-066 — MVP contract testing:** CI does **not** require Pact (or equivalent consumer-driven contract tooling) in MVP. MVP contract evidence is **documented manual / OpenAPI-based API contract checks**. Automated Pact (or equivalent) is **deferred until after MVP**. Baseline pipeline language that implied Pact on API change is superseded by this decision for MVP gates.

### 9.2 Promotion and deployment

- **dev:** Automatic deployment after merge/push to `main`, for all services or the changed service. Owner-authorized for the **development server** only; this does not authorize production auto-deploy. A successful push is not by itself proof that a deploy run finished—observe the deploy workflow result.
- **stage:** Promote the same image; run cross-service E2E tests, DAST, smoke tests, and database-migration dry runs.
- **prod:** Manual approval by **two approvers**; deploy the same image digest used in stage.

Build once and promote the image. Production database changes must be backward-compatible, with a rollback plan per service.

The two release approvers are a deployment control. They do not redefine the configurable opportunity-approval count in `admin-panel.md`.

### 9.3 Runtime checks

Each service provides `/health` and `/ready`. Docker Compose health checks monitor the services.

**Decision D-067 — HTTPS health/readiness probes:** `/health` and `/ready` are served over **TLS** on the service’s normal TLS listener, like other endpoints. Orchestration and Compose probes must use **HTTPS** (with the internal CA as required). The baseline `curl http://localhost:3000/health` example is **non-normative and discarded**; it does not authorize plain HTTP on deployment networks.

## 10. API documentation

Each service exposes an OpenAPI 3 specification at `/docs`, protected by administrative authentication in production.

The baseline allows an optional aggregated documentation gateway through a Kong plugin or a separate specification-merging service.

Each endpoint documents:

- Summary and description.
- Authentication scheme and role requirements.
- Request and response schemas.
- Error codes.
- Examples.

CI fails when required documentation fields are missing.

Money fields are **decimal strings**, never floating-point JSON numbers. The API namespace is versioned as `/api/v1`.

The specification does not establish complete error semantics or event-schema versioning merely by defining an API version.

### 10.1 Implementation note — NestJS Swagger UI (Phase 3)

**Status:** Implementation scaffolding aligned to this section. Does **not** ratify `identity-auth-openapi-draft.md` (Decision **D-125** remains). Does not invent Admin Panel IdP coupling for docs (D-054 / D-055).

- NestJS services mount OpenAPI 3 + Swagger UI at **`/docs`** via shared `setupOpenApi`.
- Controllers/DTOs use `@ApiTags`, `@ApiOperation`, `@ApiResponse` / `@ApiProperty` (and related) so request/response schemas and auth notes are generated from code.
- **Non-production:** `/docs` is enabled by default for developer inspection.
- **Production interim gate (until Admin-authenticated docs access is wired):** `/docs` (and `/docs-json`) are mounted only when `SWAGGER_DOCS_ENABLED=true`, and requests must present header `X-Hamsu-Docs-Token` matching secret `SWAGGER_DOCS_TOKEN` (secret-delivery per §8.4). Missing token configuration yields a closed failure (docs unavailable), not a public OpenAPI surface.
- Main-plane identity/auth operation field catalogs and exact error codes remain DRAFT under D-125 until separately ratified; Swagger describes the **implemented** MVP surface and must not be treated as a substitute ratified contract.

### 10.2 Implementation note — identity registration/auth HTTP surface

**Status:** Implementation scaffolding. Does not ratify OpenAPI field catalogs (D-125).

- Canonical registration routes: `POST /api/v1/auth/register/start|verify-email-otp|set-password`.
- Canonical login routes: `POST /api/v1/auth/login/start|complete`.
- Legacy `/api/v1/registration/*` aliases remain for transitional clients.
- After successful OTP gates, `identity-service` provisions/links the main Keycloak user (`keycloak_subject`) and requests tokens from the main realm. Access/refresh/idle/absolute lifetimes are enforced by the imported `hamsu-main` realm settings (Decision **D-126**), not by inventing alternate JWT lifetimes in the Nest service.
- When Keycloak is unreachable or unconfigured, credential/OTP validation still fails closed for IdP token minting; product `auth_session` rows may still be recorded for revoke/list scaffolding (§14.1 / `data-models.md` §2.1G).

## 11. Deployment topology

### 11.1 Hosting and environment stacks

Hosting is in **Iran**.

**Decision D-092 — Target deployment and VCS:** The MVP implementation target is a **standalone Linux server** environment. Source repositories are hosted on **GitHub**. Operational and deployment documentation must reflect this target (Docker / Docker Compose on Linux; CI/CD via **GitHub Actions** as already selected). Phase 3 application business-logic coding remains **not authorized** until the documentation gate is cleared for remaining required non-duplicate specs (see Decision Log D-092).

**Decision D-098:** Operational execution procedures for this target live in [`operations-runbooks.md`](operations-runbooks.md) (host bring-up, backup/restore, critical incidents, release promotion). That artifact is a Phase 2 documentation-gate dependency and must not duplicate domain rule owners.

**Decision D-102:** Logical-first durable models live in [`data-models.md`](data-models.md); end-to-end interaction scenarios live in [`user-journeys.md`](user-journeys.md). Both are Phase 2 documentation-gate dependencies. Flyway migrations (D-084) must implement only ratified logical models. Cross-service table access remains prohibited; Admin DB isolation (D-054–D-060) is reflected in those models.

Use these environment stack files:

- `docker-compose.dev.yml`
- `docker-compose.stage.yml`
- `docker-compose.prod.yml`

The stage and production files are overlays on the development and Vault files; their order and the check before use are in [`operations-runbooks.md`](operations-runbooks.md) §1.1a.

The baseline stack includes the main-plane application services (identity, opportunity, competition, contract, notification, audit, and **config** under Decision D-103), PostgreSQL per service boundary, shared Redis, RabbitMQ, **MinIO** (Decision D-086), Keycloak, and a Splunk Forwarder. Kong and the Next.js frontend are also part of the described deployment topology. The Admin Panel stack and Admin DB remain separate (D-054–D-060).

### 11.2 Networks

The baseline names:

- `backend-net`: Services and databases.
- `frontend-net`: Kong and the Next.js container.
- `monitoring-net`: Splunk.

The complete network attachments, gateway-to-backend connectivity, and access-control rules are not supplied. These network names alone are not a verified isolation design.

### 11.3 Persistent volumes

The named data volumes are:

- `pg-identity-data`
- `pg-opportunity-data`
- `pg-competition-data`
- `pg-contract-data`
- `pg-notification-data`
- `pg-audit-data`
- `redis-data`
- `rabbitmq-data`
- `minio-data`
- `keycloak-data`

Volume names do not establish backup completeness or recovery behavior.

### 11.4 Production availability targets

The baseline specifies:

- Two replicas per NestJS service using `deploy.replicas: 2`. For now `opportunity-service`, `competition-service` and `contract-service` run as one instance in `docker-compose.prod.yml`: their events keep their order only with one reader per queue (`operations-runbooks.md` §3.4). The target stays, and needs a consumer that keeps the order between instances.
- Two Kong replicas behind nginx or HAProxy.
- A PostgreSQL primary and one streaming standby.
- Manual PostgreSQL failover in MVP; Patroni-based automatic failover after MVP.
- A three-node RabbitMQ cluster with mirrored queues.
- Production restart policy `unless-stopped`.

The source does not provide a complete multi-host layout, scheduling design, load-balancer configuration, or failover runbook. It also does not specify whether the service databases share a PostgreSQL cluster or use separate primary/standby pairs.

RabbitMQ version and queue compatibility are unspecified. The stated topology is a baseline design target, not evidence of validated high availability.

### 11.5 TLS deployment

Kong terminates external TLS. The baseline permits Let's Encrypt certificates managed through a certbot sidecar or manual renewal.

Internal services, PostgreSQL, Redis, RabbitMQ, MinIO, and Keycloak are required to listen on TLS only. Internal-CA certificates are mounted as Docker secrets and rotated before expiry. Plain HTTP is prohibited on the deployment networks.

The baseline describes this as mTLS-ready; it does not establish mandatory mutual authentication for every connection.

Under Decision D-067, health and readiness endpoints follow the same TLS-only rule; plain-HTTP probe examples are not authoritative.

## 12. Backups and recovery

The baseline recovery targets are:

- **RPO: Daily, explicitly described as 24 hours.**
- **RTO: Four hours**, including restore, container redeployment, and smoke testing.

PostgreSQL databases receive daily `pg_dump` backups. Backups are encrypted with GPG and stored off-host, either on a separate host or S3-compatible storage.

Perform a **monthly restore drill** to validate backup integrity and the recovery process.

RabbitMQ queue definitions are kept in the repository and recreated at startup. Queue-definition recovery does not establish recovery of queued message contents.

The source does not define equivalent backup and restore procedures for every Redis, RabbitMQ, object-storage, Keycloak, certificate, and secret dependency. Their inclusion in persistent volumes is not a recovery specification.

**Decision D-187:** backups cover all databases, identity data, uploaded files, configuration, Vault data and audit records. They are managed in the Admin Panel and carried out by a scheduled job on the host; the Panel has no access to the host. Sets are encrypted to a recovery key whose private part is never on the primary server, and are copied over SFTP or FTPS to a server whose identity is verified. Design and state of implementation: `proposals/backup-restore-design.md`.

The targets are not evidence that a four-hour recovery has been demonstrated. No fifteen-minute RPO, quarterly DR schedule, or numerical availability SLO is established by the corrected canonical baseline.

## 13. Frontend and real-time presentation

The frontend uses Next.js with:

- SSR and bilingual support through `next-i18next`.
- Persian and English presentation.
- RTL and LTR layouts using CSS logical properties.
- Responsive, touch-friendly presentation with a 320-pixel minimum width.
- A PWA manifest, service worker, and offline fallback page.
- SSE for ranking updates.
- Best-effort Web Push during MVP.

The PWA does not provide a full offline operating mode. Its fallback page does not establish offline offer submission, payment confirmation, or queued financial actions.

API requests use HTTPS through Kong, with JWT credentials in the Authorization header.

**Decision D-068 — Next.js standalone SSR for MVP:** Production MVP deploys the **Next.js Node server (standalone output)** so **SSR** and **`next-i18next`** run at request time. Kong/nginx may reverse-proxy to that server. **Static export is not the MVP production mode** and must not be treated as satisfying SSR requirements.

Best-effort browser push does not change the notification owner's channel policy or establish guaranteed transactional delivery.

**Decision D-074 — SSE ranking auth and resync:** Clients open the ranking SSE stream with a valid **main-application JWT** (query or header as Kong allows; Admin Panel ranking supervision, if any, uses Admin IdP tokens under D-060 and does not accept main-app tokens on Admin surfaces). On **connect and reconnect**, the server sends a **current ranking snapshot** for the authorized opportunity, then **incremental** events. MVP does **not** require a long event replay buffer; clients **resync via snapshot**. Stream event ordering follows per-`aggregate_id` rules under Decision D-065.

**Decision D-106 — Ranking durability:** The current ranking snapshot is read from the materialized **`ranking_entry`** table in `PG-competition` (upserted in the same scoring transaction as D-061). Redis/memory may assist fan-out but is not the ranking SoR.

## 14. Time, FX, and configuration history

### 14.1 Time and ordering

Use server time. Store time in UTC and display it as `Asia/Tehran` in the user interface.

The baseline tie-break order is the earliest valid submission timestamp, with microsecond precision, followed by the unique identifier. The business owner determines what constitutes a valid submission.

The source does not establish a unique-ID type or a PostgreSQL transaction-log ordering contract.

### 14.2 FX boundary

The architecture baseline requires at least two FX sources, storage of the rate and timestamp, and locking at the actual competition end after permitted extensions. (No competition-time extensions: D-025, D-242, D-243.)

Validity, aggregation, fallback, rounding, and correction rules remain owned by `fx-rate-policy.md`. An absent valid rate does not authorize silently substituting a later rate or bypassing the financial-finalization hold.

### 14.3 Configuration locking and historical binding

**Decision D-069 — Lock at opportunity start (Active):** Mutable published opportunity parameters **lock when the opportunity transitions to `Active`** (competition start). At that transition, the platform **binds the then-effective configuration version** (and domain-owned FX/tariff snapshots as specified by their owners) to the opportunity. **Later global configuration changes—including publishing a new `PG-config` version—do not, by themselves, alter that opportunity’s locked values.**

Decision D-016 currency-at-publication locks remain in force for opportunity transaction currency and related published unit/display settings. D-069 is the general lock trigger for other mutable competition/opportunity parameters that were still editable between `Published` and `Active`. **Historical (superseded):** first-valid-offer as that general lock trigger.

This architecture does not create a post-lock ordinary override path. Exceptional Admin interventions remain subject to RBAC, domain owners, and audit — not silent global config rewrite of locked opportunities.

## 15. Testing, migrations, and rollback

### 15.1 Testing strategy

The baseline includes:

- **Unit:** Service logic, scoring, and decimal precision, using Jest.
- **Integration:** Services with PostgreSQL, RabbitMQ, and Redis, using Testcontainers.
- **Contract:** Manual API testing in MVP; Pact (or equivalent) after MVP (Decision D-066).
- **E2E:** Cross-service publication, offer, allocation, and fee flow against stage, using **Playwright** (Decision D-085). Cypress is not the MVP E2E tool.
- **Load:** Concurrent offers and ranking updates, using **k6** (Decision D-087). Gatling is not the MVP load-test tool.
- **Security:** SAST, DAST, and dependency/image scanning, with tools including Snyk, OWASP ZAP, and Trivy. **Decision D-088:** Trivy is the required container-image scan gate in PR CI.

No numerical throughput, ranking-latency, or load-test acceptance threshold is supplied by the population estimate.

### 15.2 Database migrations

**Decision D-084 — Flyway:** All services use **Flyway** versioned migrations. Liquibase is not the MVP migration tool.

The baseline calls for backward-compatible evolution: additive changes first, with breaking changes introduced later. A complete supported-version window and migration coordination protocol are not specified beyond this tool selection.

**Observed development Compose path (identity-service):** versioned SQL lives under `services/identity-service/flyway/sql/`. The running identity process applies pending files through an in-process **`schema_bootstrap`** table (skip-if-applied). That is the verified development applicator. Stage/production still target Flyway (D-084). Compatibility of a first Flyway CLI run against a database whose only history is `schema_bootstrap` is **not** claimed here and must be planned (baseline/repair) before use — see `operations-runbooks.md` §1.3.

### 15.3 Rollback and deployment continuity

Service rollback redeploys the previous image.

If a migration is not backward-compatible, keep the required manual rollback script in the repository. The source does not establish universally automatic or lossless database rollback.

The baseline describes per-service rolling restarts through Docker Compose, at least two production replicas, and health checks gating traffic. The actual traffic-switching and restart mechanism must be completed before claiming uninterrupted deployment.

## 16. Unresolved architecture decisions

**Decision D-089 — Truncated Section 16 fragment removed; non-blocking:**

- The incomplete truncated trailing text ending at “Complete…” that previously appeared in this section is **stripped and removed**. No speculative reconstruction or synthetic continuation is permitted (Decision D-054).
- That truncation is **non-blocking** for the documentation gate. Architecture readiness for MVP proceeds on authoritative decisions already recorded (including Decisions D-061 through D-088 and related closures in earlier sections). **Decision D-091** generalizes this truncation remediation across the baseline Markdown suite.
- If a concrete executable architectural requirement later proves to have been part of the excised fragment, it must **not** be assumed; it must be escalated as a **new Decision Log** entry.

Open architecture items that remain intentionally unresolved (non-invented) include operational details such as numeric lease/TTL defaults, full per-event payload schemas, and migration coordination windows—tracked in their owning sections rather than as reconstructed Section 16 bullets.

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-206 — System Monitoring and Alerts

- **Decision:**
  1. The Admin Panel has a monitoring section: overview with healthy, unhealthy, unavailable, unknown and stale kept apart; categories, severity, technical recipients (mobile and email), channels, history, occurrence, recovery and resolution, delivery status, configuration history and audit.
  2. The Super Admin controls alert configuration and recipients, enforced in the backend; read access follows central RBAC.
  3. Critical alerts go by SMS, email and the panel; ordinary alerts by email and the panel; with deduplication, recovery detection, rate limiting and delivery-failure tracking; an unresolved critical failure is never silently suppressed.
  4. Infrastructure monitoring and critical delivery do not depend solely on the application, its database or `notification-service`; a monitor on the same server is not evidence of server-outage detection; limitations are reported.
  5. No paid service, server or platform without approval. Real SMS waits for the approved SMS infrastructure; simulated is never reported as real.
  6. Alerts, logs, repository and CI carry no recipient data, credentials or sensitive detail.
- **Technical determination TD-016 (MasterAgent, as delegated; Agent1 confirms in design):** three parts without new paid resources: (a) a small watcher on the existing server, outside the application services, with its own last valid configuration and history, checking services, databases, broker and queues, synchronization, certificates, backups, disk and resources; (b) an external observer as a scheduled GitHub Actions workflow probing only public health addresses, printing only status, whose failure notifies by GitHub; (c) the panel as configuration and visibility. Permissions: `system_monitoring:view` (delegable), `system_monitoring:configure` (Super Admin only).

#### D-208 — RabbitMQ queue lifecycle and resource governance

- **Decision:**
  1. Routine queue capacity, retention, resource and non-critical lifecycle settings are delegated to MasterAgent and Agent1 and are not reopened with the owner.
  2. No queue or message is deleted, purged, expired, destructively migrated or replayed without investigation and separate authorization; zero consumers alone does not make a queue obsolete.
  3. Financial, contractual and other critical messages do not expire or drop silently; outbox, idempotency, retry, dead-letter, reconciliation and ordering guarantees stay; a short deduplication TTL is not permanent financial idempotency.
  4. Each queue has a classification and retention policy; a new queue documents purpose, producer, consumer, event contract, criticality, retention, retry, recovery and monitoring.
  5. Queues are monitored under D-206 with abnormal-accumulation alerts; no paid platform. No financial or commercial processing is activated.
- **Technical determination TD-017 (MasterAgent, as delegated):** see `operations-runbooks.md`, "Queue lifecycle policy".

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
