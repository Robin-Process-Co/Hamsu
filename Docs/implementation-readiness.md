# Implementation Readiness

## 1. Status and conclusion

- **Document type:** Documentation-based readiness assessment.
- **Authoritative working baseline:** Standalone Markdown files under `Docs/`, per Decision D-001 in `documentation-governance.md` Section 12. Official filenames follow Decision D-002.
- **Assessment scope:** Requirements, cross-document consistency, implementation prerequisites, and evidence needed to demonstrate readiness.
- **Documentation gate:** **Cleared** under Decision **D-127** (finalized gate requirements met; see §2.1 and §2.3).
- **Implementation status:** Not yet executed/verified in this assessment. No production deployment or acceptance evidence package was inspected. Gate clearance permits infrastructure preparation and phased frontend/backend implementation when explicitly started; it is not itself execution evidence.
- **Authority note:** DOCX, PDF, and ZIP files are not authoritative for Phase 2 under Decision D-001.

The documentation set, with Decisions D-118–D-127, is sufficient to proceed with Linux-server infrastructure preparation and Phase frontend/backend implementation against approved User Stories / journeys and architecture. Minor provider scopes and remaining channel enablement are **non-blocking** and are resolved dynamically during implementation when needed (D-127). Historical D-121 left outbound SMS unselected; Decision D-139 later selected Finnotech Finnotext delivery. Provider selection is not credential provisioning, contracted-scope confirmation, service enablement, or operational verification.

Three conditions must remain distinct:

- A requirement is documented.
- Conflicting or incomplete requirements have been resolved for gate purposes (D-127).
- An implementation has demonstrated the resolved requirements (still requires execution evidence).

A document marked frozen, final, or gate-cleared establishes none of the third condition by itself.

This assessment introduces no readiness score, operational threshold, permission, financial rule, or product state. Its issue identifiers and evidence categories are local assessment aids.

## 2. Authority and assessment boundaries

### 2.1 Canonical sources

Per Decision D-001 (`documentation-governance.md` Section 12), the authoritative working sources are the standalone Markdown files under `Docs/` and explicit product-owner decisions recorded in the Decision Log. Per Decision D-002, the official filenames include `competition-rules.md`, `state-machines.md`, `documentation-governance.md`, and `implementation-readiness.md`. Project agent instructions are authoritative only in root `agent.md`.

DOCX, PDF, and ZIP files—including historical references to `Final v4.9.docx`, `Final v4.9.pdf`, `Appex1 v4.9.docx`, and `Docs v2.0.zip`—are not authoritative for Phase 2 decisions or edits. Mentions of those filenames inside Markdown remain provenance notes only.

**Decision D-054 — Documentation gate:** Documentation completion is a **prerequisite for starting implementation**. Truncated, incomplete, or ambiguous requirements that affect implementation must be resolved before the documentation gate is considered complete. Do **not** reconstruct missing text from binary files (DOCX/PDF/ZIP) and do **not** invent requirements.

**Decision D-091:** Baseline truncated trailing fragments are excised and **non-blocking** (no reconstruction).

**Decision D-092 (as amended by D-127):** Target deployment remains **standalone Linux server**; source control **GitHub**. The documentation-gate hold in D-092 is **cleared** by Decision **D-127**. Infrastructure preparation and phased frontend/backend implementation may proceed when explicitly started, against approved User Stories / journeys and architecture. Do not invent OPEN provider details as if already selected.

**Decision D-098:** `Docs/operations-runbooks.md` is a required gate artifact (Linux/GitHub bootstrap, backup/restore, audit/FX/notification incidents, GitHub Actions promotion)—**satisfied**.

**Decision D-102:** `Docs/data-models.md` and `Docs/user-journeys.md` are required gate artifacts—**satisfied**.

**Decisions D-115 / D-116:** The natural-person party id was `user_account_id`, since replaced by the generated `trading_party_id` (D-172); durable-shape gaps for `data-models.md` closed by ratified Cursor proposals.

**Decision D-127 — Documentation gate cleared:** Finalized gate requirements are met. Minor provider scopes and remaining channel enablement are **non-blocking** for infrastructure preparation and coding setup. Historical D-121 left outbound SMS unselected; Decision D-139 later selected Finnotech Finnotext delivery. Remaining credential, scope, and enablement work is resolved **dynamically during implementation** when needed. D-118–D-126 remain recorded. See §2.3 for readiness steps.

**Decision D-142:** The Admin read-only users and companies directory is approved at `/identity/parties` with independent keys `identity:users:view` and `identity:organizations:view`. Mutation permissions remain unresolved. D-138 remains inactive. A dedicated read-only Identity database role is an environment provisioning step and is not created by broadening shared privileges.

**Decision D-144 amendment / D-140 amendment (2026-12-21):** KYC queues, preliminary review, and final decision use independent keys `kyc:queue:view`, `kyc:preliminary:review`, and `kyc:decide`. Corporate KYB runs three provider-backed Finnotech checks (company information, board members, authorized signatories) for human review; member match stays disabled until the provider confirms `legalId`. Provider inputs: Finnotech client ID and secret, caller national ID, SMS sender and optional template, environment, per-service toggles, and contracted scopes, all entered at `/system/external-services/finnotech`; written confirmation of the refresh wire path and of `legalId`. Deployment prerequisites (environment, once): `infra/scripts/admin-runtime-provision.sh` per `operations-runbooks.md` §1.10 (D-141 command client and Vault secret, least-privilege identity read role, Finnotech runtime directory), identity schema through V9, and an authorized deployment.

**Registration/authentication (non-blocking remainder after D-127):** `user-registration-authentication.md` owns main-platform registration/auth/recovery/KYC-initiation; reconciled into `data-models.md` §2 and `user-journeys.md` RA1–RA12. Recorded decisions **D-118–D-126** stand. The following remain **implementation-deferred / non-gate** (do not invent; resolve when building the capability): Finnotech contractual enablement/minor scopes; Visual KYC numeric thresholds (D-119 human-review interim); D-120 timezone ops confirmation; outbound SMS credentials, contracted scope, configuration, enablement, and operational verification after the D-139 provider selection; SMTP credential *values* (D-122); detailed corporate checklists beyond §2.4 (D-123); exact RBAC key strings where boundaries exist (D-124); OpenAPI field ratification beyond DRAFT (D-125); Keycloak realm/client secret values (D-126 lifetimes stand); secret-delivery mechanism choice among approved options (`architecture.md` §8.4) at bring-up.

If duplicate or versioned Markdown files leave the current file unclear, apply `documentation-governance.md` ownership and reference rules; if ambiguity remains, stop and ask before editing.

### 2.3 Post-gate readiness steps (Decision D-127)

These steps prepare progression after gate clearance. They are the authorized work order shape; executing them in the repository or on a host requires an explicit subsequent implementation instruction (Docs-only updates do not provision servers or commit application code by themselves).

1. **Linux infrastructure preparation** — Follow `operations-runbooks.md` §1: provision standalone Linux host; install Docker Engine + Compose; NTP; place Compose environment files; inject secrets via an approved §8.4 mechanism; TLS-only listeners; bring up dependencies then services; Flyway; HTTPS `/health`/`/ready`; Next.js standalone SSR; Admin vs main isolation smoke checks (D-054–D-060).
2. **Source control and promotion** — Use GitHub; stage→prod promotion with GitHub Actions and Flyway per runbooks / architecture (two-approver promotion and digest rules remain as documented).
3. **Frontend implementation** — Build the main-platform PWA (and Admin Panel as a separate app/domain) against approved User Stories / `user-journeys.md`, `design-system.md`, and owning functional Docs. Main PWA navigation placement and dashboard composition follow `main-menu.md` (Decision D-137) and do not by themselves approve capabilities, contracts, permissions, or routes. Decision D-138 (`access-policy-management.md`) is a design baseline only: not activated, not production-ready, and blocked where it conflicts with a domain owner. Section 10 of that file is proposed and has no decision identifier. Publication stays blocked until the owner decides the marketplace field scope, payable-debt coincidence for Registered only and Verified, historical reads after loss of eligibility, any reputation or administrative ceiling, the Agreement signed fact, and the Fully eligible computation. Decision D-139 selects Finnotech for SMS delivery and records Admin credential management. Admin remains the writer of the approved Finnotech files; identity-service consumes those files read-only. Decision D-140 records the OpenAPI field names. Shahkar, SMS, and video calls run only when credentials are configured, the service is enabled, and the token includes the scope. The refresh URL conflict, Visual KYC thresholds, and the 23:00–07:00 timezone remain gated. Company KYB request builders are recorded and are not called, because a company national ID is not a stored registration field. Keycloak session behavior per D-126; Visual KYC client capture per D-118. For Super Admin, use [`user-stories/super-admin.md`](user-stories/super-admin.md): only the D-130 **Initial Super Admin Bootstrap and Authentication** subsection is approved; other Admin operator scenarios remain incomplete and must not be invented.
4. **Backend implementation** — Implement services per `architecture.md` and logical models in `data-models.md`; enforce RBAC capability boundaries; provider adapters for Finnotech KYC/KYB as selected; SMTP email per D-122; outbound SMS adapter **when** SMS capability is built. Decision D-139 selected Finnotech Finnotext for that delivery and recorded Admin credential management under `finnotech:manage`. Historical D-121 is not rewritten. Provider selection is not live service availability.
5. **Deferred mapping during implementation** — Do not stall scaffolding or infra because credential provisioning, contracted scopes, service enablement, sandbox verification, production approval, OpenAPI draft fields, exact catalog key strings, or minor provider scopes are unverified. Resolve those when the feature is in scope; escalate product-policy changes via the Decision Log. Outbound SMS provider selection is no longer the open item recorded by historical D-121.

**SMS providers (2026-12-25):** the Finnotech and Magfa documents are received and reviewed (`proposals/T15-communications.md` §3A). The Magfa adapter is built (off by default, never called live); there is no Finnotech operational adapter and no live integration.
6. **Evidence** — Treat §6 evidence package as the demonstration bar after implementation; gate clearance ≠ production readiness.

### 2.2 Rule ownership

Executable rules remain with their domain owners:

- `prd-mvp.md`: Product scope, MVP boundaries, and product-level acceptance requirements.
- `competition-rules.md`: Executable scoring equations, equal-price handling, precision, ranking, tie-breaks, offers, automated bidding, allocation, and related competition behavior (Decision D-003).
- `state-machines.md`: Lifecycle states, transitions, and cross-lifecycle guards.
- `opportunity-publishing.md`: Publication, approval workflow, opportunity transitions, locking, and cancellation process.
- `kyc-eligibility.md`: Identity, representative authority, participation eligibility, restrictions, and behavioral policy.
- `fees-invoices-payment.md`: Tariffs, invoices, reconciliation, payment, and debt-related financial paths.
- `fx-rate-policy.md`: Currency, FX sourcing, validity, fixation, fallback, rounding, and corrections.
- `commitment-contract-tracking.md`: Platform commitments, signatures, disclosure prerequisites, deadlines, and external-contract tracking.
- `rbac.md`: Permission grants and separation of duties.
- `audit-log.md`: Audit content, integrity, access, retention, and exports.
- `notifications.md`: Notification categories, recipients, channels, templates, and dispatch policy.
- `admin-panel.md`: Configuration interfaces and documented administrative defaults.
- `architecture.md`: Service boundaries, transactional design, technical controls, deployment, and recovery.
- `operations-runbooks.md`: MVP operational procedures (Decision D-098).
- `data-models.md`: Logical entity models and isolation invariants (Decision D-102).
- `user-journeys.md`: End-to-end interaction scenarios (Decision D-102).
- `user-stories/super-admin.md`: Maintained Super Admin user stories; D-130 bootstrap and D-131 server-operated recovery approved; other Super Admin scenarios incomplete.
- Dependency/tooling security policy: `agent.md` §9 and Decision **D-132**; image pins in `infra/security/IMAGE_PINS.md`; exceptions register `security-exceptions.md`.
- `glossary.md`: Shared terms and symbols.
- `documentation-governance.md`: Documentation authority and the Decision Log.

This assessment identifies required reconciliation. It does not resolve a conflict by granting a permission, choosing a financial path, or inventing a transition.

## 3. Established foundation

The following requirements are sufficiently established to guide technical planning. Their presence in documentation is not evidence of implementation.

### 3.1 Product constraints

The platform is a brokerage intermediary, not a party to the underlying goods contract. MVP payment uses bank transfer and authorized reconciliation; online payment gateways are disabled in MVP.

Identity, eligibility, representative authority, offer history, anonymous ranking, independent financial obligations, commitments, and controlled disclosure are established product concerns.

The documentation distinguishes the underlying goods contract from the platform commitment and distinguishes both from fee collection. Implementation must preserve these boundaries rather than compressing them into one status.

### 3.2 Transactional and service boundaries

The confirmed architecture uses seven main-plane service boundaries: identity, opportunity, competition with billing, contract, notification, audit, and **config** (`config-service` / `PG-config` under Decision D-103). Competition and billing remain one transactional core.

Competition and billing share the transactional core. Offer evaluation and ranking require strong consistency; allocation and invoice creation share a database transaction. This does not authorize direct table access across other service boundaries.

RabbitMQ provides durable at-least-once event delivery. Consumers must be idempotent. The MVP event-publication mechanism is a transactional outbox in the owning database, polled by a worker.

Notification and audit processing are eventually consistent. Their asynchronous nature does not remove the obligation to establish reliable handoff and recovery behavior.

### 3.3 Numerical and time handling

Executable scoring equations, equal-price handling, ranking, and tie-breaks are owned by `competition-rules.md` (Decision D-003). Exact-decimal calculation, display-only rounding, server timestamps, UTC storage, and `Asia/Tehran` presentation are established requirements.

OpenAPI money fields are specified as decimal strings rather than floating-point numbers.

### 3.4 Operational baseline

The selected architecture representation is the 268-line version marked `FROZEN (owner approved)`.

Its recovery baseline is:

- Daily backups and RPO of 24 hours.
- RTO of 4 hours.
- Monthly restore drills.

These are targets requiring evidence, not demonstrated recovery performance. The architecture does not establish an availability SLO in the inspected representation.

The incompatible representation containing a 15-minute RPO, quarterly recovery drills, a 99.5% SLO, and a populated architecture diagram is excluded.

## 4. Readiness findings

### IR-01 — Permission authority is inconsistent

**Relevant owners:** `rbac.md`, with reconciliation against publication, audit, administrative, and PRD requirements.

Audit-viewing rights are settled by Decision D-071. Organizer vs admin cancellation paths are distinguished under Decision D-024. Role labels such as `financial_admin` and `finance` are not established aliases without explicit mapping (Section 5.2 / Decision D-005).

**Required resolution:** Keep referencing documents aligned with D-005 / D-024 / D-071 / D-075 / D-090 rather than retaining competing grants. Under Decision D-090, `financial_admin` is a legacy synonym for canonical `finance` (no silent extra `payment:confirm` beyond D-005). Administrative cancel day-one default is `super_admin` (`opportunity:cancel`); others need explicit grant (D-075). Permission Catalog: `rbac.md` Section 15.

**Affected work:** Production authorization, audit queries/exports, publication approval, cancellation, and exceptional operations. A role label or visible panel control is not sufficient authorization evidence.

### IR-02 — Approval, timing, and lock boundaries need reconciliation

**Relevant owners:** `opportunity-publishing.md`, `admin-panel.md`, `rbac.md`, and `glossary.md`.

Parameter lock at `Active` with config-version binding is settled by Decision D-069 (D-016 currency remains publication-locked). Publishing a new global configuration version does not, by itself, rewrite an `Active` opportunity’s locked parameters. Stale “first valid offer” lock-trigger wording is superseded and labeled historical in competition/admin/PRD/RBAC owners. Organizer self-approval is forbidden under Decision D-018. Rejection reasons are always shown to the Organizer under Decision D-019. Resubmission is uncapped per opportunity under Decision D-020; organizer throughput uses a configurable daily publication limit instead. Approver review uses a one-hour reminder only under Decision D-021 (no hard deadline or auto state change). Past or insufficient lead-time starts are blocked at approval under Decisions D-022 / D-052 (documented default minimum lead **4 hours** from draft submission, Admin-overridable). Competition-time extensions are not utilized under Decision D-025 (D-023 enablement path superseded). Organizer cancellation, post-publication self-cancel penalties, and threshold-`X` `Under Review` lockout are settled under Decision D-024.

The administrative baseline does provide one configurable approver and a one-hour reminder. These must not be discarded as missing values. Reminder clock-start and optional repetition remain operational details and must not invent a deadline outcome (Decision D-021).

**Required resolution:** Preserve D-069 / D-016 lock mapping in implementations. **Still open (not settled by D-069):** post-lock exceptional amendment procedure catalog; configuration rollback and concurrent-publish operational procedures. Preserve the documented reminder default without turning it into a deadline or automatic rejection rule.

**Affected work:** Publication transitions, configuration versioning, editing, scheduling, and approval automation.

### IR-03 — Offer and automated-bidding contracts are incomplete

**Relevant owners:** `competition-rules.md`, with `state-machines.md`, `glossary.md`, and `architecture.md`.

Score equations, equal-price handling, precision, ranking, and tie-breaks are owned by `competition-rules.md` under Decision D-003, including Section 10 equations approved for implementation. Automatic-bidding behavior in `competition-rules.md` Section 6 is substantially specified, including enable / interval-change / re-enable scheduling under Decision D-004 (Section 6.7). Price-step validation uses the absolute grid from base price under Decision D-011 (Section 5.5). Quantity-step validation uses the absolute grid from `Qmin` under Decision D-012 (Section 5.5A). Remaining competition gaps are those still marked unresolved in that owner. Concurrency and idempotency contracts remain with `architecture.md`.

A historical reference to `03-state-machines-scoring.md` is not an authoritative Markdown member under Decisions D-001 and D-002. Its contents cannot be assumed.

**Required resolution:** Close remaining `competition-rules.md` gaps other than D-003/D-004/D-011/D-012/D-013, and the architecture concurrency/idempotency contracts, without reopening those decisions.

**Affected work:** Offer acceptance, live ranking, automated bidding, and deterministic replay/testing. Approved score equations and D-004 scheduling can be planned and tested independently of the remaining gaps.

### IR-04 — Allocation is not fully executable

**Relevant owners:** `competition-rules.md` and `state-machines.md`, with `opportunity-publishing.md`, commitment, and financial references.

Lump-sum and divisible allocation, configured minimums, winner caps, conditional selection, and reserves are established. Decision D-008 requires deterministic rank-order allocation without multi-combination reordering. Decision D-009 defines Automatic Extension (`تمدید خودکار`) as publishing one new opportunity for remaining quantity, inheriting the same product terms, rules, and policies, at most once for that remainder chain. Participant-count quorum is not adopted. D-245: every offer is allocated in full or skipped.

**Required resolution:** Complete any remaining allocation-state identifiers still unmarked in `state-machines.md`, and any unresolved interaction between competition-time extensions and Automatic Extension remainder publication. Keep Decision D-006 opportunity-closure independence.

**Affected work:** Winner selection, reservation, no-winner outcomes, partial success, Automatic Extension remainder publication, and reserve replacement. Do not claim complete allocation readiness from the ranking formula alone.

### IR-05 — Financial configuration and exceptional paths remain open

**Relevant owner:** `fees-invoices-payment.md`.

The normal bank-transfer and reconciliation path is documented. Prepayment and deposits are **out of MVP** under Decision D-026. Tariff **model shape** is settled by Decision D-027 (global Fixed vs Tiered; tier from rolling volume window `X`). Volume inclusion is settled by Decision D-028 (dual condition: `Closed, allocated` + own fee fully settled; per-party; `IRR`). Tier snapshot for new invoices uses prior settled volume only under Decision D-029, with dashboard visibility of the current fee tier. Decisions D-046 / D-047 / D-048 supply documented tariff defaults (go-live model **Fixed** at **1.0%**; Tiered package configured and switchable). Tier boundary inclusivity is settled by Decision D-043; fee add-ons are out of MVP under Decision D-044. Decision D-049 sets organizer self-cancel threshold default **`X = 3`**. Decision D-050 sets per self-cancel penalty default **−1 point** (ledger record only). Decision D-053 places comprehensive scoring, automated score-band tiers, and loyalty/club programs **out of MVP**; MVP restrictions are debt bars, `Under Review`, −1 records, and manual admin actions. Post-signature fee payment deadline default is **3 calendar days (72 hours)**, Admin-configurable, under Decision D-033. Partial payment is record-only under Decision D-030. Platform-executed refunds are out of MVP under Decision D-031. Debt waiver is out of MVP under Decision D-032 (full settlement only; limited pre-confirmation calculation-error correction).

**Required resolution:** Supply approved numeric tariff values and remaining calculation inputs, applicable post-signature deadlines, and complete rules for every financial path included in the MVP. Do not implement prepayment or deposit/guarantee paths in MVP.

**Affected work:** Fee amounts, invoice due dates, payment handling, refunds, debt restrictions, and restoration of eligibility.

Documenting a status such as `refunded` does not define its process or approver. A proposed configuration field does not supply its approved value.

### IR-06 — Eligibility depends on unresolved configuration and integrations

**Relevant owner:** `kyc-eligibility.md`.

Verification and representative-authority gates are documented. Provider selection, document checklists, service timing, reviewers, restriction thresholds, and parts of foreign-user processing remain configuration dependencies.

Financial-capacity scoring is not a mandatory MVP participation gate. Missing capacity limits must not be filled with an invented credit policy.

**Required resolution:** Complete the applicable verification paths, evidence requirements, and provider mappings. Final KYC approve/reject authority is settled by Decision D-076 (`super_admin` day-one default via `kyc:decide`; others need explicit grant). Automated score-band restriction tiers are out of MVP under Decision D-053; do not treat pilot tier proposals as active.

**Affected work:** Production onboarding, foreign-user participation, company representation, eligibility decisions, and restriction lifting.

### IR-07 — FX behavior requires operational inputs

**Relevant owner:** `fx-rate-policy.md`.

The policy defines actual-end fixation, persistence for reserves, configured sources and validity checks, authorized correction, and a hold when neither a valid rate nor an authorized fallback is available. Hold recovery, day-one fallback **3,000,000 IRR**, auto-mean update, and `lock_rate` / `is_pinned` are settled by Decision D-078 (`super_admin` / `fx:resolve_hold`; competition-end timestamp immutable; D-034 preserved). Aggregation default Average is Decision D-037; fee rounding is Decision D-035.

**Required resolution:** Age/discrepancy defaults are settled by Decision D-093 (15 minutes / 1.0% relative, Admin-overridable). Supply provider connection details as Admin configuration; keep recovery aligned with D-078.

**Affected work:** Currency conversion and financial finalization. A later available rate is not automatically an authorized substitute for the required competition-end rate.

### IR-08 — Signature, disclosure, and cross-domain orchestration need a contract

**Relevant owner:** `commitment-contract-tracking.md`, with financial, identity, and architecture references.

Disclosure follows Decision D-017 (both valid signatures of the transaction commitment + fee debt posted; collection not required). Under Decision D-282 the fee is accepted once in the standing platform undertaking and its debt is posted automatically when both digital signatures of the transaction commitment are verified; no separate fee acceptance is built, and the signature provider is reached only through a provider-independent boundary with a development simulator, with real activation blocked and no vendor chosen. Response and signature deadline defaults are settled by Decision D-038 (24h / 24h, Admin-configurable; response-deadline expiry releases the reservation, signing-deadline expiry follows D-284). Reserve progression is global automatic successive invitation under Decision D-039. MVP uses an Admin-configured real signature provider under Decision D-045 (completed/signed + stored evidence id). Callback auth uses a shared webhook secret and Redis idempotency under Decision D-073; outages use provider retry and/or admin replay (no alternate mark-signed path). Disclosure decision ownership is settled by Decision D-064.

Architecture describes a synchronous read-only identity call in this area; D-064 owns disclosure-granted persistence in `contract-service`.

**Required resolution:** Complete full provider status enumeration mapping and detailed retry schedules without weakening Decisions D-045 / D-064 / D-073.

**Affected work:** Commitment validity, identity disclosure, timeout processing, and external-contract tracking. Post-signing fee debt must not become an invented automatic cancellation of the external goods contract.

### IR-09 — Audit history and coverage need reconciliation

**Relevant owner:** `audit-log.md`, with architecture and PRD references.

The baseline requires append-only records, one-year retention, fixed fields, authorized exports, and logging of sensitive reads. Under Decision D-072, MVP coverage is that critical-action + sensitive-read baseline; PRD all-read/all-write is not an MVP instrumentation requirement.

Under Decision D-070, each audit row freezes historically material context/snapshot (and/or config version ids) at write time; live joins must not replace that context. Audit-viewing access is settled by Decision D-071.

**Decision D-083** fail-closes **covered mutations** when durable accept / reliable outbox fails. **Decision D-117** fail-closes **sensitive reads and exports**: durable capture must succeed before any sensitive content is released (including stream/download first byte); controlled temporary failure without content if all durable-capture paths fail; central audit-service outage alone does not block when reliable outbox capture remains possible. See `audit-log.md` failure matrix.

**Required resolution:** Complete the per-event snapshot field catalog and operation-to-event coverage map as implementation evidence under D-070/D-072. Keep mutation fail-closed per D-083 and sensitive read/export capture-before-release per D-117.

**Affected work:** Audit acceptance, historical investigation, exports, and claims of complete read/write coverage. This assessment does not mandate snapshots or another unapproved storage design.

### IR-10 — API, event, and concurrency evidence is not established

**Relevant owner:** `architecture.md`, with each domain owning its semantics.

Architecture names event topics and a minimal envelope containing `event_id`, `timestamp`, `aggregate_id`, `actor_id` or `anonymous_alias`, and `payload`. It requires OpenAPI documentation, but the inspected material is not a complete API or payload contract.

**Required evidence:** Versioned request/response and error schemas, event payloads, authorization mapping, transaction boundaries, consumer behavior, and migration strategy. Offer-submission locking uses a competition-local aggregate under Decision D-061 (no `PG-opportunity` table access). Idempotency uses shared Redis as authoritative store under Decision D-062. Event compatibility uses additive `schema_version`, per-`aggregate_id` ordering, DLQ, and admin replay under Decision D-065. Logical durable models for Flyway baselines are owned by `data-models.md` (Decision D-102). Remaining concrete API/event payload field schemas still need completion.

**Affected work:** Cross-service integration and reproducible failure recovery. Event names alone do not establish interoperable contracts or exactly-once effects.

### IR-11 — Deployment and recovery choices require validation

**Relevant owner:** `architecture.md`.

Frontend MVP runtime is Next.js standalone SSR under Decision D-068 (static export is not production mode). Health/readiness probes use HTTPS under Decision D-067 (plain-HTTP examples discarded).

Under Decision D-066, MVP uses documented manual / OpenAPI-based API contract checks; Pact (or equivalent) is deferred until after MVP and is not a blocking CI gate.

**Required evidence:** Deployable manifests, Flyway migrations (Decision D-084), rollback procedure, and restore results against the documented targets. Frontend runtime is Next.js standalone SSR (D-068); health probes are HTTPS (D-067). Operational procedures: `operations-runbooks.md` (Decision D-098). Define the data and dependencies covered by recovery, including persistent files and required identity/configuration material.

**Affected work:** Environment parity, production deployment, security validation, and recovery claims. Under Decision D-089, the truncated `architecture.md` Section 16 fragment is removed and non-blocking; do not reconstruct it. An empty architecture-diagram heading still supplies no topology evidence and must not be invented.

### IR-12 — Notification specification and provider evidence are incomplete

**Relevant owner:** `notifications.md`.

Categories, recipients, channels, configuration, and essential subscription-independent notifications are documented. Under Decision D-091, the truncated baseline trailing fragment is excised and non-blocking (no reconstruction).

**Required resolution and evidence:** Retry/failure policy is settled by Decisions D-077 / D-094; quiet-hours critical bypass by D-080; critical default channels by D-095 (in-app + email; SMS optional). Still need provider interfaces, template bodies, and per-event recipient details. Verify that payloads preserve disclosure restrictions. Escalate newly discovered executable gaps via Decision Log.

**Affected work:** Notification acceptance and operational monitoring. Do not infer missing administrator powers or delivery guarantees from excised truncated text.

## 5. Work that can proceed

The findings do not require all engineering work to stop. They limit which behavior can be treated as settled.

The following work can proceed against the established baseline:

- Service and development-environment scaffolding within the documented boundaries.
- Exact-decimal score functions and tests using readable canonical equations.
- Common UTC/time-zone handling and decimal-string API conventions.
- OpenAPI and event-contract scaffolding, while leaving unresolved domain fields explicit.
- Outbox and idempotent-consumer infrastructure, with domain-specific semantics resolved before integration acceptance.
- CI, migration, deployment, observability, and recovery tooling aligned with the selected architecture.
- Traceability from source requirements to implementation and acceptance evidence.

Authorization, financial transitions, allocation outcomes, and other disputed behavior must not acquire production semantics merely because scaffolding needs a temporary assumption. Any development assumption should remain identified and must not be reported as an approved source rule.

## 6. Evidence required to demonstrate readiness

The following evidence package is an assessment framework. It does not add product functionality or replace existing approval authority.

### 6.1 Resolved requirements

For each applicable finding, record:

- Canonical source locations and the conflicting or missing requirement.
- The decision and the authority under which it was made.
- The authoritative document updated by that decision.
- References updated to remove competing executable rules.
- Affected acceptance cases.

A separate decision log is evidence of resolution only when the governing specification reflects or explicitly incorporates it.

### 6.2 Executable contracts and configuration

Provide inspectable artifacts for the implemented scope:

- API schemas, errors, authentication, and permission requirements.
- Event payload contracts and consumer expectations.
- Separate domain states and transition guards.
- Database schemas, migrations, and transaction ownership.
- Idempotency, locking, outbox, and recovery behavior.
- Provider interfaces and applicable environment configuration.
- Approved operational values and their versioning/effective scope.

Configuration values must retain their provenance. Existing defaults must not be confused with missing inputs, and an unset financial or policy value must not silently acquire a code default.

### 6.3 Functional and integration evidence

Acceptance evidence should identify the implementation version, environment, configuration, cases executed, expected outcomes, actual outcomes, and unresolved failures.

The required journey covers eligible participation, publication, manual and automatic offers, scoring, allocation, invoices, reconciliation, commitments, disclosure, and independent external-contract tracking.

Include applicable negative and recovery cases:

- Ineligible actors and unauthorized administrative operations.
- Concurrent revisions, exact-score ties, duplicate requests, and repeated events.
- Minimum/quorum failure and allocation/reserve boundaries.
- Missing FX and recovery from financial hold.
- Receipt upload without confirmed payment.
- Signature timeout versus post-signing debt.
- Unauthorized identity access or notification disclosure.
- Audit coverage, export access, and historical reconstruction.

This assessment prescribes no new retry count, throughput target, deadline, or monetary threshold.

### 6.4 Operational evidence

Provide the applicable CI and security results, deployment manifests, migration/rollback evidence, monitoring configuration, and recovery reports.

The architecture's production promotion process uses manual approval by two approvers and the same image digest promoted from stage. This assessment does not create another approval process.

Recovery evidence must demonstrate the documented RPO/RTO scope and monthly restore-drill requirement. A successful backup job alone is not a successful restore.

### 6.5 External operational dependencies (2026-12-25)

| Dependency | State | Blocks | Does not block |
|---|---|---|---|
| Server in Iran (IranAccess restrictions) | Not provisioned; owner provisions it when the project is ready | Live Iranian provider calls and live identity acceptance | Implementation, deployment preparation, simulated tests, unrelated releases |
| Independent backup server (D-187) | Owner provides it before production | Remote backup verification and production recovery acceptance | Backup and restore implementation and isolated tests |
| Finnotech services for mobile ownership match, SMS and company signing authority | Not contracted | Those operations only | As above |
| Finnotech capabilities pending written confirmation (D-140) | Unverified | Those operations only | Everything else |
| Magfa live connectivity and delivery acceptance | Waits for the Iranian server | Live Magfa sending | Adapter, Admin configuration, simulated tests, deployment with sending off Role of that server: D-271. |

**Interface availability (owner instruction 2026-12-25).** Completed capabilities, including marketplace, contract, communication and support screens, are integrated and deployed wherever technically possible. Availability of a screen is not authorization to operate: identity eligibility and financial and trading activation gates are unchanged, unverified users cannot trade, and synthetic data is never shown as real.

### 6.6 Pre-launch gates

- [ ] **Make the repository private (D-183)** before the official public launch. Evaluate first: subscription need and cost (owner approval), branch protection, CI/CD availability and limits, deployment access and credentials, secret scanning and push protection, collaborators and permissions, and sensitive information already exposed while public.

- [ ] **Disaster recovery (D-187)** before production operation: independent backup server provisioned; secure remote connectivity; off-server recovery-key custody; real remote backup verified; Vault backup and recovery verified; isolated end-to-end recovery exercise completed and documented.

### 6.7 Recorded release approvals

- **2026-12-25, PR #58 (anti-framing headers):** the product owner approves merge and controlled deployment. Required first: PR #56 and PR #57 deployed and verified; the branch synchronized with the latest `main`; mandatory CI and dependency-security green on the exact final SHA; independent security and compatibility review; existing Keycloak security policies preserved. After deployment: deployed SHA, containers and health verified, and independent acceptance of headers, anti-framing, Main/Admin isolation, registration, login, OTP, password recovery and logout, with untested flows marked NOT TESTED. A failed gate stops the release. Activation restrictions are unchanged.

- **2026-12-25, default communication templates:** the product owner approves the default templates proposed in TASK 15 (`Docs/proposals/T15-communications.md` as of commit `3f46535c`): Persian and English e-mail subjects and bodies, SMS texts, organization contact verification, critical alerts whose operational restriction is unknown, and configuration-synchronization warning, reminder and recovery messages. Templates are managed in the Admin Panel; maker-checker publication and existing permissions stay; nothing is granted automatically; templates cannot change OTP security, mandatory notification rules or recipient authorization; an unknown restriction is never described as confirmed. Approval of content publishes nothing and enables no delivery. Routine wording changes use the Admin workflow and need no owner request. The D-178 amendment is recorded with TASK 15.

- **2026-12-25, support ticket lifecycle and organization access** (recorded here without a decision identifier)**:** the product owner approves (1) closure manually by an authorized support operator, by the requester confirming the resolution, and automatically after inactivity following resolution; states Open, In progress, Waiting for response, Resolved, Closed, using the existing state model; (2) automatic closure 72 hours after resolution without a requester response, and reopening up to 7 days after closure, both configurable in the Admin Panel under the existing configuration governance (versioning, validation, approval, publication, audit) and never applied to an unresolved ticket; closure is deterministic, idempotent and audited; (3) every active, authorized representative of an organization sees that organization's tickets, their messages, attachments and history, without a per-ticket grant; membership and authority are checked on the server, revoked representatives lose access, personal tickets stay separate, and visibility grants no operator or administrative permission. The ticket retention policy is unchanged. The D-178 amendment and the TASK 15, TASK 17, RBAC and lifecycle documents are updated with the TASK 15 implementation.

## 7. Dependency-aware progression

1. **Establish traceability and foundations.** Record source provenance, build the technical foundation, and keep unresolved behavior visible.
2. **Resolve decisions by affected capability.** Start with authority, lifecycle/locking, and transactional contracts needed by that capability; independent work may continue.
3. **Implement and verify bounded slices.** Use resolved domain contracts and approved configuration. Exercise failure paths alongside the normal journey.
4. **Demonstrate the complete MVP journey.** Verify cross-domain guards and state independence without substituting one status or event for another.
5. **Demonstrate operational readiness.** Assess deployment, security, recovery, and remaining findings using actual evidence.

This sequence is a recommended work order, not a new product state machine or an additional permission gate.

## 8. Reporting readiness

Report readiness per capability with its evidence and dependencies. Useful assessment descriptions are:

- **Documented:** A source requirement exists.
- **Decision required:** A conflict or missing policy prevents a determinate contract.
- **Evidence required:** The contract is specified, but implementation or execution evidence has not been inspected.
- **Demonstrated:** Identified evidence supports the stated behavior and scope.

These descriptions are not opportunity, invoice, commitment, or payment statuses.

Do not report all MVP behavior as demonstrated while applicable findings remain unresolved. Conversely, do not report that code, schemas, or tests are absent merely because this documentation assessment did not inspect them.

## 9. Source coverage and limitations

### 9.1 Retrieval provenance

Evidence was obtained from provenance-labeled extracted representations of `Docs v2.0.zip`, not independently inspected raw ZIP bytes.

Collision-suffixed extraction labels such as `rbac-(3).md`, `opportunity-publishing-(3).md`, and `admin-panel-(3).md` were used only where the retrieval explicitly attributed them to canonical members. They are not additional source documents.

Reported full-file coverage is the retrieval tool's coverage report. It is not a claim of raw-byte verification or complete independent inspection by this assessment.

### 9.2 Principal canonical references

- `architecture.md`: Lines 10–129 for boundaries, transactions, events, audit, and outbox; 131–229 for controls, CI/CD, API documentation, and deployment; 231–268 for locking, testing, migrations, final decisions, and the empty diagram heading.
- `prd-mvp.md`: Lines 1–89 for scope, actors, scoring, workflow, and acceptance, including all-read/write audit logging.
- `opportunity-publishing.md`: Through line 289; particularly 210–233 for locking/allocation conditions and 268–289 for open decisions.
- `glossary.md`: Through line 99; definitions, score symbols, ranking, and rule-version locking.
- `rbac.md`: Through line 108; particularly the publication, cancellation, and audit-access grants.
- `admin-panel.md`: Through line 128; approver/reminder defaults, configuration scope, and claims of closure.
- `kyc-eligibility.md`: Through line 295; eligibility, foreign users, configurable verification, restrictions, and open inputs.
- `commitment-contract-tracking.md`: Through line 70; separate lifecycles, signatures, disclosure, expiry, and external-contract handling.
- `fees-invoices-payment.md`: Through line 82; particularly 72–80 for explicit unresolved financial rules.
- `fx-rate-policy.md`: Through line 66; fixation, sources, fallback, holds, corrections, and rounding configuration.
- `notifications.md`: Through line 66, where the text ends mid-clause.
- `audit-log.md`: Through line 71; integrity, historical references, fields, access, retention, and exports.
- `operations-runbooks.md`: Authorized by Decision D-098 (gate dependency—satisfied; D-127 cleared the gate).
- `data-models.md` / `user-journeys.md`: Authorized by Decision D-102 (gate dependencies—satisfied; logical-first models and E2E journeys).

### 9.3 What was not established

No executable API specification, event-schema artifact, migration, Compose manifest, provider configuration, application code, CI result, security report, or restore result was inspected in this assessment. Documentation requiring these artifacts is not execution evidence.

The unavailable state/scoring reference and unreadable appendix equation objects were not reconstructed. DOCX and PDF page numbering was not treated as equivalent.

The current conclusion: documentation gate **cleared** (D-127); readiness steps recorded in §2.3; production/implementation evidence remains unverified until executed.
