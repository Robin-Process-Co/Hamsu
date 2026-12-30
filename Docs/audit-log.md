# Audit Log and System Event Traceability

Decision D-236 item 30 (approved, not yet implemented): an opportunity approval records the approved original and remainder schedules and the operating-hour exception scope; changes of operating hours record previous and new settings, effective date and operator (item 38).

Decision D-241 item 6 (approved, not yet implemented): cancellation causes, review outcomes, penalties and quota restoration are recorded.

Decision D-242 (approved, not yet implemented): during an identity freeze the competition end is not extended, while affected acceptance, reserve response and signature deadlines of unrestricted participants are paused and later resume with their remaining time.

Decisions D-247 to D-250 (approved, not yet implemented): organizer and winner share the signature deadline; under an organizer identity restriction the winner’s deadline pauses, the allocation is preserved, no reserve is activated and release is by approved request; notify and audit every transition.

Decisions D-251 to D-256 (approved, not yet implemented): deadline transitions, review outcomes, quota restoration and resumption approvals are audited.

Decisions D-258 to D-260 (approved, not yet implemented): release decisions with reason, review outcomes and deadline transitions are audited.

Decisions D-262 to D-264 (approved, not yet implemented): operating-hour changes and non-publication of a remainder with its reason are audited.

Decisions D-267 to D-270 (approved, not yet implemented): calendar changes, eligibility suspension, per-party review outcomes and pauses are audited.

## Source, scope, and rule ownership

- **Primary business source:** `Final v4.9.docx`, particularly the audit requirements on pages 7 and 14.
- **Canonical baseline:** `Docs v2.0.zip/audit-log.md`, inspected in full, lines 1–71.
- **Supporting documents:** Canonical archive members identified in the evidence section.

This document owns the audit-record contract: recording scope, append-only behavior, historical integrity, retention, audit visibility requirements, and reporting capabilities.

Related documents retain authority over their own rules:

- `rbac.md`: role permissions, access grants, and separation of duties.
- `architecture.md`: audit-service deployment, storage controls, event transport, operational logging, and recovery infrastructure.
- `admin-panel.md`: administrative interfaces and configuration workflows.
- Business-module documents: the validity, authorization, and effects of the actions being audited.

Recording an action does not authorize it. An audit entry does not independently approve a payment, alter a competition result, validate a signature, release an identity, or permit an exceptional intervention.

The canonical baseline is complete as a file, but its claim that all requirements are reconciled and closed is not supported by the cross-document evidence. Unresolved requirements are identified below.

## 1. Purpose and core guarantees

The Audit Log is an immutable, append-only chronological record of critical business actions, administrative interventions, security events, sensitive-data access, and compliance-relevant decisions.

It supports reconstruction and review of the transaction path from opportunity registration through selection, fee collection, commitment and contract milestones, and identity disclosure.

Audit records cannot be modified, overwritten, or hard-deleted through ordinary application or administrative operations. Corrections are recorded as new entries referencing the original record, as specified in `architecture.md`, line 116.

A correction to a business record and a correction to an audit entry are distinct operations. Neither permits overwriting the original audit evidence.

The sources require chronological traceability but do not define a global ordering mechanism for asynchronously arriving records, equal timestamps, or delayed events.

## 2. Recording scope

The following are required audit subjects. They are event families, not a complete machine-readable event enumeration.

### Opportunity and competition activity

Record opportunity creation, status changes, publication approvals and rejections, pauses, and formal cancellations.

**Decision D-024 audit subjects (required):**
- Organizer draft cancellations (zero-penalty path).
- Organizer post-publication self-cancellations, including recorded reason, actor, timestamp, and whether valid offers existed.
- Negative penalty-score events tied to those post-publication self-cancels (Decision D-050 documented default −1 point per cancel, Admin-overridable).
- Increments of the organizer’s post-publication self-cancel count toward threshold `X`.
- Automatic transition of an organizer account into `Under Review` when `X` is reached, and administrator clearance of that `Under Review` state.
- Distinguish organizer self-cancel events from admin/`opportunity:cancel` cancellations.

Record bid submissions, proposal modifications, ranking changes, withdrawals, reserve selections, and other important opportunity actions.

For any offer correction, annulment, or deletion after opportunity closure, the primary source specifically requires documentation of:

- The reason.
- The time.
- The responsible authority.
- The effect on the result.

This documentation requirement does not itself grant permission to change or delete an offer. The opportunity and competition rule owners determine which interventions are allowed.

### Financial and FX activity

Record financial events, including receipt approvals and rejections, payment confirmations, fee calculations, and financial settlements where defined by the financial workflow.

Record FX reference-rate collection, collection timestamps, source changes, discrepancy warnings, fallback activations, and administrative corrections.

**Decision D-034:** Record FX rate-correction events append-only. Corrections must **not** rewrite historical fee, invoice, payment, or volume-ledger audit records; existing financial amounts remain as originally recorded.

The financial and FX documents own the meaning and approval conditions of those actions. For example, an uploaded receipt and a confirmed payment must remain distinguishable in the audit trail.

`fees-invoices-payment.md` explicitly leaves its complete per-event audit list undefined. Partial-payment recording follows Decision D-030. Platform-executed refund events are out of MVP under Decision D-031; optional manual audit notes for offline Finance handling may be recorded without automated clearance effects. Prepayment events are out of MVP under Decision D-026.

### Identity, eligibility, and representation

Record verification approvals and rejections, KYC status changes, access restrictions, and significant administrative decisions concerning users, companies, and representatives.

The eligibility document additionally requires traceability for relevant document-configuration changes, foreign-verification decisions, representative changes and their effective times, and restriction decisions.

Decision-specific information remains governed by that document. Where it requires a reason, decision source, supporting-document reference, or effective time, the audit implementation must preserve that information without treating the general schema as an exhaustive payload definition.

### Commitments, contracts, and disclosure

Record critical commitment milestones, signature events, and contract-related administrative overrides.

Traceability must cover the applicable identity-disclosure action. The commitment and contract rule owner determines whether the prerequisites for disclosure or a signature milestone were satisfied.

The platform commitment, fee invoice, payment, allocation, and external contract have distinct lifecycles. Their audit entries must not collapse these into a single success status.

### Administration and communication configuration

Record administrative actions, role assignments, permission changes, global parameter updates, verification decisions, configuration changes, and exception overrides.

The notification baseline specifically requires audit entries for critical communication triggers, administrative template overrides, configuration changes, and system-wide dispatch errors.

A notification delivery record does not replace the audit record of the underlying business action.

Admin command records name both the calling service (its Admin IdP client) and the acting operator (verified operator token subject), per Decision D-161.

### Security and sensitive access

Record security anomalies, authentication failures, multi-factor authentication events, and password-reset requests as specified in the canonical baseline.

Admin-plane Super Admin bootstrap and setup events (password change, TOTP enrollment/verification, rejected second-Super-Admin attempts), when implemented under Decision **D-130** / [`user-stories/super-admin.md`](user-stories/super-admin.md), remain auditable under this policy. Server-operated recovery attempts and outcomes under Decision **D-131** must record target account, available operator attribution, time, and outcome without passwords, TOTP secrets, or temporary credentials. Documenting these journeys does not by itself prove implementation completeness.

Every read or retrieval of sensitive user data or confidential records by administrators, operators, or support staff is audited. Authorized audit-log reads are also logged under the architecture requirements.

**Decision D-072 — MVP audit coverage:** MVP audits the **critical actions and sensitive reads** owned by this document (business-critical writes, administrative interventions, security events, and explicitly identified sensitive reads such as audit-view/export and unmasked/confidential data access). The PRD sentence requiring logging of **all read and write operations** is **not** an MVP instrumentation requirement and is superseded for MVP scope by this decision.

**Decision D-142 — directory access audit:** Each Admin users-directory list request, organizations-directory list request, party detail request, and unauthorized directory access attempt is an identified sensitive read. Record actor, action, permission, party type, authorized target identifier where applicable, filter names, and result count. Do not record raw search values, national IDs, passport numbers, mobile numbers, credentials, or document contents. Reuse the existing Admin append-only audit store.

Registration/authentication support operations in scope of `user-registration-authentication.md` §14.3 are auditable under this policy, including verification-status changes, non-Iranian identity/mobile approvals, authorized email replacement, passport continuity/replacement reviews, recovery interventions, and incomplete-registration deactivation. Support records identify ticket, affected account, decision-maker, time, reason, and outcome. Audit history is retained when account information changes or an incomplete registration is deactivated. Logs and audit records must **not** contain password values, OTP values, TOTP secrets, or complete usable password-reset / method-reset links.

## 3. Record structure and timestamps

The canonical baseline defines a standardized, non-configurable internal schema containing these attributes:

- `timestamp`: event timestamp.
- `actor_id`: actor identifier.
- `role`: actor role.
- `action`: performed action.
- `target_resource_id`: target resource.
- `ip_address`: source IP address or origin.
- `status`: execution status.
- `justification`: detailed justification or reason.

These identifiers are preserved from `audit-log.md`, lines 44–52. The sources do not define their data types, nullability, complete value sets, or validation rules.

`architecture.md`, line 118, also describes actor identity, operation, result, and reason. It does not establish whether these are descriptive equivalents of the baseline fields or additional persisted attributes. No alternate field names or automatic mappings are introduced here.

The general platform time rule is server time, stored in UTC and displayed in `Asia/Tehran`, as specified in `architecture.md`, line 233. The audit-specific timestamp format, precision, and distinction between action time and ingestion time remain undefined.

**Decision D-107 — Minimal linkage fields (mandatory beyond the baseline eight):**

- `audit_id`: primary key for the audit row.
- `correction_of_audit_id`: nullable reference to the prior row when this row is a D-070 correction.
- `config_version_id`: nullable published configuration version id (`PG-config`) when material to the action.
- `correlation_event_id`: nullable related domain `event_id` when known.

Material reconstruction context remains in the D-070 frozen snapshot payload. Structured `before`/`after` columns are **not** mandatory. `aggregate_id` and a distinct `ingestion_timestamp` are **not** mandatory first-class columns under D-107.

The following schema details also remain open:

- Representation of automated actors and unavailable source addresses.
- Event-specific snapshot payload shape and permitted sensitive fields.
- Serialization, payload limits, and schema evolution.
- Complete value sets / validation rules for baseline fields (types, nullability enums).

## 4. Historical integrity and reference propagation

**Decision D-070 — Immutable contextual snapshot on write:**

- Audit entries remain **immutable**; corrections create **new rows** referencing the original.
- Each audit row **stores the material facts needed for reconstruction** at write time: actor, target ids, outcome, justification (as applicable), and a **frozen summary/snapshot** of historically material referenced values and/or **configuration version ids** as of the action.
- **Live joins** to current parent entities may **enrich display** (e.g., current labels) but **must not replace** the frozen context used for historical reconstruction.
- Baseline language that required dynamic current-state reference propagation **without** static contextual copies is **superseded** by this decision for historically material facts.
- This must also preserve reconstructability of the effect of post-closure offer changes by freezing the material offer/decision context on the relevant audit rows.

## 5. Retention and end-of-life handling

The canonical operational retention period for audit logs and transaction traceability records is **one year**, subject to the stated system compliance policies.

This period is independently repeated in `architecture.md` and `prd-mvp.md`. It is an implementation requirement established by those documents, not a verified statutory retention period from the primary business source.

**Decision D-100 — Retention clock start:** The one-year retention clock for each audit record starts at that record’s **`timestamp`** (action/event time). Correction rows are **new** records with their **own** clocks and do **not** reset the original row’s clock.

**Decision D-101 — Cold archive; no hard-delete in MVP:**

- After the one-year clock elapses, records transition to an **immutable, encrypted cold/archive** storage tier.
- **No hard-delete** or destructive purge of audit records is permitted in MVP (append-only / tamper-evident).
- Archived records remain accessible only to holders of `audit:view` / `audit:export` via designated Admin archive-retrieval workflows.
- External sinks including **Splunk** must uphold the **same minimum one-year retention** baseline so secondary copies mirror the authoritative lifecycle intent.

Still open (not invented here):

- Treatment of investigations or other retention **extensions** beyond the one-year minimum.
- Retention of **exported** reports and derived audit file copies outside `PG-audit` / cold archive.
- Exact cold-archive medium/product beyond “encrypted cold/archive tier” (may use MinIO or off-host storage consistent with architecture backups).

Generic soft-deletion language in `admin-panel.md` does not establish a soft-delete workflow for immutable audit records.

Audit retention does not automatically determine the retention of KYC documents, contracts, financial source records, notification inbox entries, or message bodies. Those records require their own lifecycle rules.

## 6. Access, identity visibility, and confidentiality

**Decision D-071 — Audit Log view / search / export:**

- Permission to perform an audited business action does **not** imply permission to browse the Audit Log.
- **Day-one default:** only built-in `super_admin` has view, search, and export access.
- `super_admin` manages custom administrative roles and assignable permissions in the Admin Panel RBAC workspace.
- Built-in role templates (e.g. `admin`, auditor profiles where referenced) remain available, but non-`super_admin` audit access is **not** blanket or unmanaged.
- Explicit granular permissions required for non-root holders:
  - `audit:view` — read and search
  - `audit:export` — export records (CSV/JSON as named in D-071)
- All audit visibility/export rights are configured, maintained, and revocable in the Admin Panel; role-to-permission mapping changes and permission assignments are themselves recorded in the Audit Log.
- Conflicting earlier matrix language that granted built-in `admin` audit read by default, or treated PRD `auditor` as automatically privileged, is superseded by this decision for MVP access control.

The audit baseline specifies unmasked identity data for authorized audit viewers. This does not grant unrestricted access to source documents or authorize unmasked participant-facing reports.

The primary source separately requires identifying and confidential information to be masked or removed from public documents and versions. Internal audit visibility and public-document visibility therefore require distinct access contexts.

Field-level access, audience-specific report redaction, and permitted sensitive payload contents remain unspecified.

## 7. Exceptional interventions and separation of duties

Every exceptional intervention requires an audit trail containing the responsible actor and the required justification. The relevant business workflow determines whether that intervention is valid and authorized.

**Decision D-024** establishes organizer direct self-cancellation for the organizer’s own `Published` / `Active` opportunities as a routine recorded path (with penalty and threshold consequences). Administrative cancellation and high-risk overrides remain separately authorized under RBAC/`opportunity:cancel` and applicable exception controls. The audit baseline’s historical `super_admin`-only exceptional-cancellation wording does not erase Decision D-024 organizer self-cancel or other explicitly authorized admin cancel paths; audit must record which path was used.

The boundary between organizer self-cancel, routine admin cancel, exceptional override, and suspension must remain distinguishable in the audit trail. This document does not invent additional dual-control requirements beyond owners’ rules.

The baseline heading includes “Dual Control,” but its rule does not specify a second approver, approval sequence, or override protocol. The heading alone is insufficient to create those controls.

RBAC's prohibition on approving one's own actions remains authoritative. Workflow-specific approval requirements, such as independent FX-correction approval, remain with their respective rule owners.

An immutable record of an unauthorized action does not make that action permissible.

Decision D-138, if later activated, requires audit of draft, validation, impact review, independent approval, immutable publication, scheduled activation, archive, and controlled rollback. Record actor, reason, time, approval, version, and a scoped before/after image. Do not store secrets or identity-document content. Concurrent conflicting edits are rejected. Editor, approver, publisher, and inspector are separate authorities. A temporary exception is scoped, expiring, and audited, and it cannot override a binding domain limit. A draft refused because a cell is blocked or still proposed is not a publication. This paragraph does not create those controls or a new retention rule.

## 8. Storage, transport, and operational boundaries

`architecture.md` specifies PostgreSQL in the audit-service as the audit source of truth, using an INSERT-only table, a database role without `UPDATE` or `DELETE`, and a trigger. It also specifies forwarding audit records to Splunk for search and alerting.

The architecture document owns implementation of those controls. This document does not introduce an additional storage platform, cryptographic integrity mechanism, partitioning scheme, or alternate source of truth.

Business-service transactional records, business events, audit records, application logs, and notification delivery records serve different purposes.

The architecture publishes business events after commit and uses transactional outbox processing for MVP. Audit-service consumes events asynchronously. Durable queues, at-least-once delivery, idempotent consumers, and dead-letter handling are transport controls; they do not independently establish audit immutability or a globally ordered timeline.

### Obligation to record versus obligation to block

Decision D-072 defines **what must be audited** (critical actions / mutating paths in scope, and explicitly identified sensitive reads/exports). Blocking when durable capture fails is split across Decisions D-083 and D-117:

- **Record obligation (D-072):** the operation is in MVP audit coverage and an audit event must be produced.
- **Block obligation — mutations (D-083):** mutating operations that require an Audit Log entry under D-072 **must not complete** if the audit record cannot be **durably accepted** (persisted in `PG-audit`) **or reliably outboxed** to `audit-service`. Historical D-083 text is preserved and remains mutation-scoped.
- **Block obligation — sensitive reads/exports (D-117):** after authorization succeeds, durable capture must succeed **before** any sensitive response content is released (including the first byte of a stream/download). If durable capture cannot be established, do not release the content; return a controlled temporary-failure response without that content; alert ops.
- **Non-sensitive read-only paths:** may proceed when audit is unavailable (D-083).
- **Insufficient capture:** in-memory queues, attempted sends, or unacknowledged asynchronous publication alone do **not** satisfy durable capture (D-083 / D-117).

Central `audit-service` unavailability alone does **not** require blocking a D-117 (or D-083) path when a **reliable outbox** can still durably persist the required event for subsequent delivery. Loss of **all** approved durable-capture paths (neither durable accept nor reliable outbox) does require blocking for mutations (D-083) and for sensitive reads/exports (D-117).

### Durable capture coordination (architecture-aligned)

Consistent with `architecture.md` (transactional outbox; RabbitMQ at-least-once; idempotent consumers under D-062):

1. For a covered **mutation**, the domain write and the audit durable-accept **or** reliable outbox insert occur such that the mutation is not considered complete unless that audit capture step succeeds (D-083). If durable capture fails, the mutation must roll back or otherwise not commit its business effect.
2. For a **sensitive read or export** (D-117): authorize → durably accept or reliably outbox the required audit event → **only then** release sensitive content. Pre-release audit events must reflect the actual stage (e.g. authorized sensitive access / export initiated) and must **not** falsely assert that delivery of content completed successfully.
3. Asynchronous delivery from a **reliable outbox** to `audit-service` may still be at-least-once; consumers must be idempotent (D-062). Outbox publish retry after a successful durable outbox write is transport recovery, not a license to skip the outbox write or to release sensitive content early.
4. Duplicate audit effects from retries/replay must not create conflicting business side effects; idempotency keys follow D-062 / event ids—not a second invented audit key scheme.
5. Ops must be **alerted** when durable-capture paths fail or audit is unavailable for blocked categories (D-083 / D-117).

### Audit failure matrix (MVP)

Category: **Audited mutations** (business-critical writes, admin interventions, security-mutating events in D-072 scope)

- Audit requirement: Must record (D-072).
- Governing failure decision: D-083.
- Proceed condition: Only if audit is durably accepted or reliably outboxed.
- Failure behavior: **Fail-closed** — mutation must not complete; alert ops.

Category: **Sensitive reads** (e.g. unmasked/confidential data access; authorized audit-log reads per baseline)

- Audit requirement: Must record (D-072).
- Governing failure decision: **D-117** (extends fail-closed beyond D-083’s mutation scope).
- Proceed condition: Authorization OK **and** durable accept or reliable outbox **before** releasing sensitive content.
- Failure behavior: **Fail-closed** — no sensitive content in the response; controlled temporary failure; alert ops. Capture-before-release ordering is mandatory, including streams.

Category: **Sensitive exports** (e.g. `audit:export` and other confidential exports in D-072 sensitive-access scope)

- Audit requirement: Must record (D-072); export permission D-071.
- Governing failure decision: **D-117**.
- Proceed condition: Authorization OK **and** durable accept or reliable outbox **before** first release of export bytes.
- Failure behavior: **Fail-closed** — do not start or continue releasing sensitive export content; controlled temporary failure; alert ops.

Category: **Non-sensitive reads**

- Audit requirement: Not required for MVP under D-072 (PRD all-read instrumentation superseded).
- Governing failure decision: D-083 (explicitly may proceed).
- Proceed condition: Always permitted from an audit-availability perspective.
- Failure behavior: Proceed; no D-083 / D-117 block.

**Decision D-083 — Fail-closed for covered mutations (ratified text, preserved):** Mutating operations that require an Audit Log entry under Decision D-072 must not complete if the audit record cannot be durably accepted (or reliably outboxed to `audit-service`). Non-sensitive read-only paths may proceed. Ops must be alerted on audit unavailability.

**Decision D-117 — Sensitive reads/exports:** Fail-closed with durable capture before release of sensitive content; see matrix rows above.

## 9. Search, reporting, and export

Authorized holders of `audit:view` / `audit:export` (Decision D-071) can generate, filter, and export audit reports. Baseline formats include **PDF** and **Excel**; Decision D-071 also names **CSV/JSON** for exportable log records. Export requires `audit:export`.

Report generation follows the same applicable access restrictions as audit viewing. Export capability does not create a separate right to obtain confidential data or distribute it publicly.

The sources do not specify report filters, layouts, pagination, file extensions, export limits, signing, encryption, download expiry, or recipient-specific redaction.

The broader read-access logging requirements apply to authorized audit access. A distinct export-event schema and the retention and access lifecycle of exported files remain undefined.

### SMTP / gateway credential-management events

When Admin Panel SMTP credential replacement or SMTP-management permission grant/revoke is implemented (**Decisions D-128 / D-129**; `admin-panel.md` Communications), audit records for those operations must identify **actor**, **operation**, **time**, and **outcome** only. Passwords, tokens, and other secret values must not appear in audit payloads, exports, or configuration history (aligns with `architecture.md` §8.4 / D-122 and identity secret-handling rules). D-128 / D-129 do not mark the capability implemented.

### Registration verification-email delivery report (Decision D-133)

The registration email **delivery report** is an operational monitoring surface distinct from the immutable Audit Log. When `registration_email_delivery:view` grant/revoke is recorded, audit those permission changes without secret values. Report rows themselves must **never** contain OTP values, verification tokens, message bodies, SMTP credentials, or other connection secrets; persist controlled sanitized errors only. **Delivery-report retention is 180 days** with automatic deletion (**D-133**); do not apply Audit Log retention as that policy. Whether viewing individual report rows requires additional audit events remains **OPEN**. Sending success in that report does **not** establish email verification.

## 10. Outstanding decisions

The module cannot be described as fully reconciled until the owners resolve:

- Remaining dual-control details for high-risk administrative overrides (organizer self-cancel vs admin cancel paths are distinguished under Decision D-024).
- Whether SMTP credential replacement requires dual-control / dual-approval beyond the explicit permission (**D-128** capability; workflow OPEN).
- Any required dual-control workflow beyond the established separation-of-duties rule.
- Schema types, identifiers, event-specific payloads, and terminology mappings.
- Timestamp semantics, delayed-event handling, and ordering.
- Sensitive-field handling and export redaction.
- ~~Archival after one-year clock / hard-delete.~~ **Settled by Decisions D-100 / D-101** (clock at `timestamp`; cold archive; no MVP hard-delete). Investigation holds and export-file retention remain open.
- ~~Audit-ingestion failure handling for **covered mutations** / duplicate-record prevention.~~ **Settled by Decision D-083** (fail-closed for D-072 covered mutations) and D-062 idempotent consumers.
- ~~Sensitive-read/export fail-closed and capture-before-release.~~ **Settled by Decision D-117.**
- The complete financial and other module-specific event inventories.

The baseline's final claim that no open items remain is not carried forward as an implementation-completeness statement.

## 11. Evidence and coverage

All supporting Markdown references below refer to members of `Docs v2.0.zip`.

- `audit-log.md`, lines 1–71: complete baseline, including schema, one-year retention, reference propagation, access, exports, and the closure claim. The file is not truncated.
- `Final v4.9.docx`, page 7: opportunity history, post-closure offer-change evidence, public-document privacy, and significant administrative decisions.
- `Final v4.9.docx`, page 14: financial events, FX references, fee calculations, key administrative operations, and admin-only audit access.
- `architecture.md`, lines 109–129: storage controls, correction rows, reference propagation, Splunk forwarding, audit content, and transactional event publication; line 233: general time rule. Relevant transport and asynchronous-consistency sections were also inspected.
- `rbac.md`, lines 3–5, 94–95, and 104–108: default deny, separation of duties, audit-viewing matrix, immutable administrative records, and additional access rules.
- `admin-panel.md`, lines 99–110 and 116–128: audit obligations, lifecycle language, and closure assertions.
- `prd-mvp.md`, lines 17–18, 34–35, and 89: retention, exports, read-access logging, `auditor`, and all-read/all-write scope.
- `fx-rate-policy.md`, lines 29–54: collected-rate evidence, discrepancies, fallback events, and corrections.
- `fees-invoices-payment.md`, lines 56–82: independent lifecycles, append-only financial records, undefined event inventory, and open financial rules.
- `commitment-contract-tracking.md`, lines 63–70: signature and commitment audit subjects and its closure assertion.
- `notifications.md`, lines 63–66: communication-related audit subjects. Truncated trailing text remediated under Decision D-091.
- `opportunity-publishing.md`, relevant passages within lines 1–240: recorded reasons, cancellation authority, and preservation of opportunity history.
- `kyc-eligibility.md`, relevant inspected passages within lines 1–240, including lines 57, 81, 170, 180, 192, and 235: verification decisions, configuration changes, representation, restrictions, and confidential access.
- `glossary.md`, lines 94–95: immutable, append-only Audit Log definition.

The primary document was searched for relevant requirements and selected passages were retrieved; it was not verified page by page across all 15 pages. Full-file verification is not claimed for the eligibility or opportunity-publishing documents.

`Final v4.9.pdf` and `Appex1 v4.9.docx` were not inspected for this reproduction. No rule is attributed to their uninspected content. `Downloads.zip` and loose numbered aliases were not used as canonical sources.

## 12. Coverage map (state of `main`, 2026-12-30)

Read from the code, not from a running server. It says where an action of §2 is recorded today and what is missing. A record of a service counts here even where it is a business history; it becomes an entry of `audit_record` (data-models §8.1) only with step C and D of §12.4.

**Record** says how the entry relates to its action: *together* = same transaction; *before* = recorded before the content is released, and refused if that fails; *after* = the Admin Panel records the outcome of a command that another service or system has carried out, and a record that cannot be stored goes to the application log.

### 12.1 Admin Panel (`PG-admin`)

Store: `admin_panel_audit`, append-only by privilege and trigger. Refused attempts are recorded as `<action>.denied` or with the status `denied`, unless stated otherwise.

| Action | Entry | Record | Missing |
|---|---|---|---|
| Sign-in, sign-out, first setup (password, TOTP), Super Admin recovery | `admin.login`, `admin.logout`, `admin.setup.*`, `admin.recovery.reset`; an attempt is recorded for the account with that user name, otherwise for `unknown`, never with the text entered | after | |
| Search in the audit records | `admin.audit.search`, with the names of the filters and the number of results, not the text searched for | before | |
| Grant and revoke a permission | `admin.permission.grant`, `.revoke`, `.grant_ineffective` | together | |
| Configuration: draft, edit, validate, approve, publish | `admin.config.*`; also `admin_config_draft_event`, `admin_config_approval` | history of the draft together with its step; `admin.config.*` after; the publication itself in `config-service` (§12.2) | |
| SMTP, Magfa and Finnotech settings, checks and tokens | `admin.smtp.*`, `admin.magfa.update`, `admin.finnotech.*` | after; the store is Vault | A refused Magfa change |
| Users and organizations directory | `admin.parties.*` | before | |
| Verification queue and case | `admin.kyc.queue.list`, `admin.kyc.case.view` | before | |
| Verification decision, return for correction, representative commands | `admin.kyc.case.*` | after; the service records together (§12.2) | |
| Marketplace: catalog, opportunity, document, competition | `admin.marketplace.*` | after; the service records together (§12.2) | Reads of an opportunity or a competition; whether they are sensitive reads is not decided |
| Release cause, withdrawal of a payment confirmation | `admin.finance.*` | after; the service records together | The list of released allocations |
| Registration e-mail delivery report | refusal only | | The view itself: open (§9) |
| Communications and customer support | none in the panel; the service records (§12.2) | | Refusals; reads (§12.2) |
| Support tickets of identity | none in the panel | | Creation and list |

### 12.2 Services

| Owner | Action | Recorded in | Record | Missing |
|---|---|---|---|---|
| identity | Decision, return and status change of a verification case | `verification_decision_audit` | together | |
| identity | Joining two identities | `identity_resolution_proposal`, `identity_resolution_decision` | together | |
| identity | Undertaking accepted, competition result confirmed | `undertaking_acceptance`, `result_confirmation_evidence` | together | |
| identity | Registration, sign-in, wrong codes, password reset, end of sessions | domain rows and application log | | An audit entry |
| identity | Upload, scan and later reading of identity files | `verification_document` (state) | | An entry per operation; no route opens a file yet |
| opportunity | Every status change with actor and reason; approval; cancellation with its cause and penalty points | `opportunity_state_history`, `opportunity_approval`, `opportunity_cancellation` | together | |
| opportunity | Catalog changes | `catalog_audit` with value before and after | together | |
| opportunity | Download of a document | `document_access_log` | before | |
| opportunity | Publication quota used and given back | `publication_quota_use`, `publication_quota_restoration` | together | |
| competition | Offers and their versions, refused offers, closure, allocation | `offer_version`, `offer_submission_rejection`, `competition_closure_record`, `allocation` | together | |
| competition | Invoices, issuance switch, release cause, volume ledger and its corrections, fee debts | `invoice_status_transition`, `invoice_issuance_change`, `allocation_release_cause`, `party_volume_entry`, `volume_correction`, `fee_debt_revision` | together | |
| contract | Payment confirmed or withdrawn, receipt reviewed, transaction established | `payment_confirmation`, `payment_confirmation_withdrawal`, `payment_receipt_review`, `allocation_transaction` | together | Disclosure to a counterparty as an entry of its own |
| config | Published versions | `published_config_version` | together | |
| notification | Contacts, groups, routes, templates, providers, ticket handling, retention holds | `communication_audit`, `customer_ticket_history` | together | Reading a contact address, a ticket or its messages |

### 12.3 What is missing in general

- **No central record in use.** `audit-service` has the table and the consumer (§12.5), switched off; it has no route. No service produces an `audit.#` event.
- **Forwarding of Admin records (open gap).** `PG-audit` is the audit source of truth (`architecture.md` §7.1) and D-083 asks for an accepted or outboxed record in `audit-service`. The records of the panel stay in `PG-admin` for now. Sending them needs an approved path between the two planes, without a shared database. It is planned after step D, as a step of its own.
- **Fields of D-107.** No store has all of them. Most lack the role of the actor, the link to a correction, the configuration version and the frozen snapshot.
- **Search and export.** `/audit/search` shows the records of the Admin Panel to a holder of `audit:view`. The records of the services are visible in parts only: configuration, party detail and catalog history. `audit:export` has no page.
- **Subjects without an implementation**, therefore without a record: the change of an organizer to Under Review and back (D-024), FX corrections (D-034), revocation of a verification by an operator (D-222), maintenance (D-227), archive after one year (D-101), forwarding to Splunk.

### 12.4 Steps

Technical determination (MasterAgent, 2026-12-30). One change each: **A** this map; **B** search page over the Admin records (built); **C** `audit_record` with an idempotent consumer (built, switched off); **D** producers through the outbox of each service; **E** read interface of `audit-service` as second source of the page; **F** export as CSV and JSON. Then the forwarding of the Admin records. PDF and Excel, the archive product, investigation holds and the retention of exported files stay open.

### 12.5 Event `audit.recorded`

Technical contract (2026-12-30), one event for all services; the owners of the sending services confirm it before step D. A service writes it to its outbox in the transaction of the change (D-083), or before the content is released (D-117). `audit-service` writes one `audit_record` from it (`data-models.md` §8.1). The common envelope applies; `event_id` becomes `audit_id`.

| Payload field | Value |
|---|---|
| `occurred_at` | Time of the action with its offset; `Z` (UTC) is one. Required |
| `actor_id` | Id of the account or operator, or for automated work the system sentinel (D-116) `00000000-0000-0000-0000-000000000000` with the role `system`. Required; never a name or an entered text |
| `role` | Role in which the actor acted, as the service itself established it: `organizer`, `participant`, `operator`, `system`. For an operator the permission key that was checked goes into `snapshot`; a role that the caller states is never used |
| `action` | Stable code in lower case with dots, such as `verification.case.decided`. Required |
| `target_resource_id` | Id of the record concerned |
| `ip_address` | Only where the service knows it from a source it may trust; otherwise `null` |
| `status` | Result, such as `success` or `denied`. Required |
| `justification` | The recorded reason. A free text that may hold personal data stays with the service: the field is then `null` and `snapshot` has `reason_recorded: true`, `reason_table` and `reason_row_id`, under the conditions below |
| `correction_of_audit_id` | The record that this one corrects; it has to exist already |
| `config_version_id`, `correlation_event_id` | As in D-107 |
| `snapshot` | Object with the facts needed later (D-070): ids (an opaque party id included), codes, states, version ids, amounts, rates and quantities as decimal strings with their currency or unit, and instants; and `service` with the name of the sender. Required. No name, contact, document content, secret, or national, passport or similar number of a person; the UUID of an account, operator or contact is allowed |

- **Reference instead of a free-text reason** (technical determination, MasterAgent, 2026-12-30). It is enough only where the source row is itself append-only, protected by a trigger, and not deleted before the central record. The central record names the source table and the row. The page, or the later read interface, resolves the reference under a permission of its own. Where a source row can be changed or removed, the reference is not enough: the text is not copied, and the action is an open gap. Today that is the reason of a retention hold (`retention_hold`) and of a ticket action (`customer_ticket_history`): neither table has such a trigger, and the ticket history is deleted with its ticket.
- `action` has the form area, object, what happened. The consumer takes any code of that form. The owner of a service adds its codes to this section in the change that starts sending them.
- A field without a value is `null` or left out. A field that is not in this table is refused, so nothing is dropped without notice.
- The same event again changes nothing. The same `event_id` with other facts is refused and never written over.
- A refused event goes to the dead-letter queue after the delivery limit (`operations-runbooks.md` §3.4).
- The consumer runs only while `AUDIT_RECORD_CONSUMER_ENABLED` is `true`; the setting is a literal in Compose.

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-207 — Document preservation and confidentiality for the MVP

- **Decision:**
  1. Winners' documents are preserved with the competition records; unsuccessful participants' documents are preserved confidentially.
  2. Organizer access stays within approved disclosure; no access for other participants; administrative access only by approved permissions; winning or retention discloses nothing (D-148 unchanged).
  3. No new automatic deletion; previously approved category periods are preserved; nothing is deleted under a dispute, preservation duty or legal hold; no production document or backup is deleted on this approval.
  4. Private storage, backend authorization on every retrieval, and audit of confidential document operations.
  5. Indefinite temporary preservation is not a final legal policy; a comprehensive policy is prepared before production activation; unrelated delivery is not blocked.

#### D-215 — Cancellations caused by platform failures

- **Decision:**
  1. No organizer penalty for a cancellation caused by a verified platform failure, including a platform-caused fee configuration failure; it is excluded from cancellation counts and quotas.
  2. Cause and supporting evidence are recorded in the Audit Log; responsibility rests on verified evidence, not on the organizer's claim; history is preserved.
  3. Policies for organizer-attributable cancellations are unchanged.
- **Technical determination TD-019 (MasterAgent, as delegated):** each cancellation records a cause, `organizer` (default) or `platform_failure`. The second is set only from evidence the platform recorded itself (for example `activation_refused:fee_conditions_not_bound` on that record), never from organizer input. Manual classification is not offered until a permission for it is approved in the registry. A correction is a new record, not a rewrite.
- **Amendment (2026-12-26, OD-041):** the daily publication quota is restored for cancellations due to maintenance or a verified platform failure; see D-232.

#### D-222 — Fraudulent or invalid identity evidence

- **Decision:**
  1. Authorized Admin Panel reviewers can revoke identity verification; reasons and supporting evidence are recorded.
  2. New commercial activity is blocked immediately when invalid evidence is confirmed; affected users are told of the status change.
  3. Accounts, identity records and history are preserved. Existing contracts, obligations and financial records are not automatically invalidated; affected cases go to legal review where necessary.
  4. Replacement evidence and re-verification requests are allowed; eligibility returns only after authorized re-verification and clearance of applicable restrictions.
  5. Reviewer decisions and status transitions are audited. Invalidated evidence is preserved confidentially under D-207 and the retention policies.
- **Open:** the permission key for revocation (D-056 applies; a new authority is the owner's); what applies to activity already running, as under D-221.
- **Clarification (not part of the owner's text; from the independent review):** the notice names the new status and the way to re-verify, not the evidence or internal reasons.
- **Amendment (2026-12-26, OD-038):** effects on activity already running, the day boundary of expiry and foreign company representatives are decided by D-229; reminders by D-230.

#### D-224 — Remainder that no valid offer can satisfy

- **Decision:**
  1. Minimum offer quantity, minimum allocation per winner and quantity-step requirements are preserved; no automatic remainder is published if no valid offer is possible.
  2. The one-time Automatic Extension of that opportunity chain counts as consumed.
  3. The reason is recorded in the Audit Log and the organizer is notified; the organizer may create a new independent opportunity with suitable conditions.
  4. Existing contracts and allocations are preserved. The organizer is not penalized solely for the non-publication.
  5. The D-203 exceptions for the minimum-total allocation and full-completion requirements stand.
- **Open:** a remaining quantity off the inherited quantity grid while smaller valid offers are possible is not published today (as implemented); whether that stays is the owner's decision.
- **Amendment (2026-12-26, OD-043):** the open case of a remaining quantity off the quantity grid is decided by D-235.

#### D-227 — Maintenance and scheduled opportunities

- **Decision:**
  1. Before activating maintenance the Super Admin is shown the affected opportunities, their count and scheduled start and end times; windows without competition conflicts are preferred.
  2. No new competition starts during maintenance; an opportunity whose scheduled start falls within it is cancelled, with no organizer penalty and no cancellation quota deduction.
  3. Organizers and affected users are told the reason; organizers may publish new independent opportunities.
  4. Start times, end times and durations are never changed automatically; ongoing competitions are not abruptly terminated.
  5. Cancellation reasons and Super Admin actions are audited.
- **Technical determination TD-023 (MasterAgent):** maintenance has no scheduled end, so a record is cancelled when maintenance was recorded active at its scheduled start time, whenever the job runs. The recorded cause is its own value, `platform_maintenance` (beside those of TD-019). The preview lists every running competition with its end and every published one with its scheduled start; it is information, not the final set of cancellations. The unreadable-state case is decided by D-232. (The premise "no scheduled end" is replaced by D-236 item 40 once implemented.)
- **Open:** an automatic remainder that would be created, or would start, during maintenance (item 2 with D-009 and D-203): whether it is published, waits or is cancelled, and whether the extension is consumed. No rule is to be assumed. The unreadable state and the publication quota are decided by D-232.
- **Amendment (2026-12-26, OD-044):** planned Maintenance is scheduled outside the permitted competition operating hours (D-236); the rules here are unchanged. Under D-236 item 39 it is planned around all previously approved competition schedules, including exceptions and approved remainders.
- **Amendment (2026-12-26, OD-044 Part 5):** for planned disruptive Maintenance conflicts are prevented in advance (D-236 items 40 to 46); the cancellation rule of item 2 remains for a start that still falls inside Maintenance. TD-023 is amended: planned Maintenance now has an expected end.

#### D-229 — Commercial activity during passport expiry or identity revocation

- **Decision:**
| Activity | Passport expiry | Identity revocation |
|---|---|---|
| Existing valid offer | Remains valid; no new or increased offers | Excluded from competition |
| Automatic bidding | Stops | Stops |
| Published opportunity | Continues | Held for administrator review |
| Reserve position | No activation until verified renewal | No activation |
| Pending allocation or signature | Blocked until verified renewal; the original deadline remains | Held for legal review |
| Existing contracts | Remain valid | Not automatically invalidated; legal review where required |
  Passport expiry takes effect at the end of the expiry date, Tehran time. The same policy applies to authorized signing representatives of foreign companies. Restrictions are enforced in the backend, affected users are notified, historical offers, activities and records are preserved and all status changes are audited.
- **Amendment (2026-12-26, OD-045 Part 1):** the signature deadline under expiry or revocation is decided by D-237.
- **Amendment (2026-12-26, OD-045 Part 2):** a published opportunity and an active competition of an organizer whose identity verification is revoked are decided by D-238.
- **Amendment (2026-12-26, OD-047 Part 1):** contract signing and the signature deadline of a restricted organizer are decided by D-240.
- **Amendment (2026-12-26, OD-047 Part 3):** during an identity freeze, affected deadlines of unrestricted participants are paused (D-242).

#### D-232 — Unreadable maintenance state and publication quota

- **Decision:**
  1. If the maintenance state cannot be reliably determined at the scheduled start, the competition is not activated and the opportunity is cancelled as platform-caused, with no organizer penalty and no cancellation quota deduction. It is never started automatically after recovery.
  2. The organizer, affected users and responsible administrators are notified; the reason is recorded in the Audit Log; the organizer may create a new independent opportunity.
  3. The daily publication quota is restored for opportunities cancelled due to maintenance or verified platform failures, once per opportunity, with no carryover to later days.
  4. Rules for organizer-caused cancellations are unchanged.
- **Amendment (2026-12-26, OD-047 Part 2):** confirmed platform or administrative verification errors are added as a ground for restoring the publication quota; the once-only rule and no carryover stand (D-241).

#### D-236 — Competition operating hours: confirmed requirements

The full text is in `competition-rules.md` and the Decision Log; it applies to this document where it concerns it.

#### D-237 — Signature deadline under identity restrictions

- **Decision:**
  1. Passport expiry: contract signing is blocked until the renewed passport is verified; the original signature deadline is preserved without extension; if it expires, the allocation is released and the existing reserve replacement process starts; no penalty or negative behavioral count applies for passport expiry.
  2. Identity verification revocation: contract signing is blocked and authorized review and re-verification are required; the original deadline is not automatically extended; the allocation is held until legal review determines its disposition; reserve replacement and any penalties apply only according to the authorized review outcome and existing approved policies.
  3. Existing contracts are preserved without automatic invalidation. Affected parties are notified and all actions are recorded in the Audit Log.
- **Amendment (2026-12-26):** OD-045 Part 2 is decided by D-238.
- **Amendment (2026-12-26, OD-047 Part 1):** the missed deadline of a restricted organizer is decided by D-240.
- **Amendment (2026-12-26, OD-047 Part 3):** the deadlines of the restricted signer are unchanged; D-242 pauses only those of unrestricted participants.
- **Amendment (2026-12-26, OD-049):** where the organizer is under identity review, D-248 is an exception to item 1: the allocation is preserved although the winner’s deadline has expired.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-238 — Organizer identity verification revocation

- **Decision:**
  1. Published opportunities are suspended immediately on revocation of the organizer's identity verification.
  2. If the restriction remains at the scheduled start, the opportunity is cancelled without rescheduling. If authorized clearance occurs before the scheduled start, it proceeds under its original schedule.
  3. Active competitions are frozen immediately: no new offers, amendments, automatic bidding, winner selection or allocation finalization.
  4. Existing offers, rankings, quantities, prices and historical records are preserved.
  5. Final disposition requires authorized administrative review. A frozen competition is never resumed automatically.
  6. Offer prices, quantities, scores and rankings are not modified at discretion.
  7. Existing valid contracts are preserved without automatic cancellation.
  8. Participants are not penalized for disruption caused by the organizer's identity restriction.
  9. Affected users are notified; all actions and reasons are recorded in the Audit Log.
- **Scope:** identity verification revocation, not ordinary passport expiry.
- **Open:** nothing further on review and resumption (decided by D-243). No rule is to be assumed.
- **Amendment (2026-12-26, OD-047 Part 1):** unsigned contracts of a restricted organizer are decided by D-240; the other open points here stay.
- **Amendment (2026-12-26, OD-047 Part 2):** the publication quota and organizer consequences of a cancellation are decided by D-241.
- **Amendment (2026-12-26, OD-047 Part 3):** deadlines during the freeze are decided by D-242; the competition end is not extended.
- **Amendment (2026-12-26, OD-047 Part 4):** resumption and final disposition of a frozen competition are decided by D-243.

#### D-240 — Organizer identity invalidity during contract signing

- **Decision:**
  1. Contract signing by the organizer is blocked upon passport expiry or identity verification revocation.
  2. Original signature deadlines are preserved without automatic extension.
  3. When a deadline expires, the unsigned contract is referred to authorized administrative review for passport expiry, or to legal review for identity revocation.
  4. Unsigned contracts are not cancelled automatically.
  5. No organizer penalty applies solely for passport expiry. Consequences of revocation depend on the authorized review outcome.
  6. Winning participants are not penalized for the organizer's identity restriction.
  7. Existing valid contracts are preserved without automatic invalidation.
  8. Affected parties are notified and all actions are recorded in the Audit Log.
- **Open:** what a review may decide about the unsigned contract; how a remainder waiting for this review relates to its approved schedule (D-236).
- **Amendment (2026-12-26, OD-047 Part 2):** quota and organizer consequences are decided by D-241.

#### D-241 — Publication quota and organizer consequences

- **Decision:**
  1. The publication quota is restored for verified platform failures, Maintenance-related cancellations and confirmed platform or administrative verification errors.
  2. It is not restored for ordinary passport expiry or for revocation caused by fraudulent or invalid identity evidence.
  3. No automatic organizer penalty applies solely because of identity revocation or passport expiry. Revocation-related consequences are determined through authorized review and existing approved policies.
  4. Affected participants are not penalized.
  5. Quota restoration does not remove identity restrictions.
  6. Cancellation causes, review outcomes, penalties and quota restoration are recorded in the Audit Log.
  7. Quota is restored only once per eligible opportunity. The restoration rules of D-232 are preserved, including no carryover to later days.
- **Open:** none; the publication day is decided by D-253.

#### D-242 — Deadline preservation during a competition freeze

- **Decision:**
  1. The original competition end time is preserved without extension.
  2. New offers, offer amendments and automatic bidding are blocked during the freeze.
  3. Affected allocation acceptance, reserve response and contract signature deadlines of unrestricted participants are paused.
  4. The exact remaining time is recorded when each affected deadline is paused.
  5. After authorized clearance, eligible deadlines resume with their preserved remaining time.
  6. Unrelated activities and deadlines are not paused.
  7. Participants are not penalized for the organizer's identity restriction.
  8. Preserved deadlines cannot be modified at administrative discretion.
  9. Affected users are notified; freeze, clearance and deadline calculations are audited.
- **Scope:** an explicit exception for affected commercial deadlines, not an extension of the competition. It is the only exception to D-236 item 46, which concerns Maintenance.
- **Technical note (MasterAgent):** a notice to participants states that the platform has paused the competition and names neither the organizer nor the identity problem before disclosure (D-017).
- **Open:** no clearance is decided by D-243 and D-254, signing by D-249 and D-250, the fee deadline by D-251; the final fate of a signing deadline paused without a freeze depends on what the review may decide (D-240).
- **Amendment (2026-12-26, OD-047 Part 4):** if the original end passes, the frozen competition is cancelled without winners (D-243).

#### D-243 — Resumption and disposition of a frozen competition

- **Decision:**
  1. A frozen competition resumes only after valid identity clearance and explicit authorized approval, before its original end time.
  2. It is never resumed or extended automatically.
  3. If the original end time has passed, the frozen competition is cancelled without selecting winners.
  4. Results are not finalized using offers preserved at the freeze.
  5. Offer prices, quantities and rankings are never changed at discretion.
  6. Affected participants are not penalized.
  7. Organizer consequences and quota restoration follow D-241.
  8. Existing valid contracts are preserved, affected users are notified and all actions are audited.
- **Open:** none; the permission is decided by D-255, the deadlines by D-254 and item 4 by D-256.
