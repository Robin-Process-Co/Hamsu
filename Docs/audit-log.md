# Audit Log and System Event Traceability

Decision D-236 item 30 (approved, not yet implemented): an opportunity approval records the approved original and remainder schedules and the operating-hour exception scope; changes of operating hours record previous and new settings, effective date and operator (item 38).

Decision D-241 item 6 (approved, not yet implemented): cancellation causes, review outcomes, penalties and quota restoration are recorded.

Decision D-242 (approved, not yet implemented): during an identity freeze the competition end is not extended, while affected acceptance, reserve response and signature deadlines of unrestricted participants are paused and later resume with their remaining time.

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
