# Documentation Governance

## 1. Purpose and Scope

This document defines how the product documentation is maintained, revised, cross-referenced, and checked for consistency so that the documentation set can be used reliably for product decisions, implementation planning, and code generation in Cursor.

The objectives are to:

- Assign one authoritative owner to every executable business rule.
- Prevent valid requirements from being lost during summarization, restructuring, or document regeneration.
- Remove duplicated and conflicting definitions.
- Preserve the source and change history of business rules.
- Prevent business ambiguity from being filled by author assumptions or implementation defaults.
- Ensure that references point to the current official filenames and existing sections.
- Keep documentation completeness separate from implementation readiness.
- Distinguish confirmed rules, examples, configuration options, proposals, and unresolved decisions.

This document does not create business rules for competition, allocation, payment, access control, foreign exchange, penalties, or contract processing. Those rules belong to their respective authoritative documents.

## 2. Authoritative Sources

### 2.1. Source Documents

**Approved working authority (Decision D-001, 2026-12-03):** For Phase 2 documentation completion and subsequent implementation planning in this repository, the authoritative working sources are the standalone Markdown files currently present under `Docs/`, together with explicit product-owner decisions recorded in this document's Decision Log.

Under Decision D-001:

- Do not wait for DOCX, PDF, or ZIP files.
- Do not use DOCX, PDF, or ZIP files as authority for decisions or documentation edits.
- Incomplete or truncated Markdown sections may be completed only from product decisions already explicitly confirmed by the user or from rules already documented in the authoritative Markdown files.
- Do not invent missing business rules, calculations, defaults, permissions, tie-breaks, fallback behavior, or delivery guarantees.
- If a section cannot be completed from those confirmed decisions, leave it unresolved and obtain a product-owner decision (one question at a time).
- If duplicate or versioned Markdown files exist and the current file is unclear, use this document's ownership and reference rules to identify the canonical file. If that still does not resolve the ambiguity, report it and ask before editing.

Historical provenance files previously cited during regeneration (`Final v4.9.docx`, `Final v4.9.pdf`, `Appex1 v4.9.docx`, and `Docs v2.0.zip`) are **not** authoritative for Phase 2. Mentions of those filenames inside Markdown documents remain provenance notes only; they do not restore binary-source authority.

Explicit product-owner decisions:

- Approved decisions may clarify, amend, or replace a rule in the Markdown set.
- Each decision must identify the affected rule, its scope, its effect on dependent documents, its status, its approver, and its date when available.
- Approved decisions are recorded in Section 12 (Decision Log).

Independent older files, unrelated archives, upload-collision filenames, and non-`Docs/` copies must not be mixed into the authoritative document set unless their version and authority have been explicitly established.

### 2.2. Source Precedence

Source precedence must be determined by authority and explicit approval, not by filename order, upload order, or file size.

The following principles apply:

- An explicit product-owner decision may amend a Markdown rule. The relationship between the original rule and the amended rule must remain traceable in the Decision Log and the affected domain document.
- Without an approved amendment, executable rules must be taken from the authoritative Markdown owner identified in Section 3.
- A conflict between authoritative Markdown documents must not be resolved silently by selecting one interpretation.
- A newer date or higher version number does not, by itself, prove that a document has precedence.
- A suggestion, implementation interpretation, tool report, or generated text is not an approved business decision.
- Mandatory requirements, numerical examples, pilot proposals, and configurable values must be identified separately.
- Truncation or incompleteness of a Markdown file does not authorize reconstruction from non-authoritative binary sources under Decision D-001.

When the Markdown material is contradictory or insufficient, the affected rule must be recorded in its authoritative domain document with:

- The exact conflicting or incomplete statements.
- The affected business behavior.
- The implementation impact.
- The specific decision required.
- The current rule status.

Dependent behavior must not be presented as final until the decision has been resolved, unless the document explicitly describes the behavior as conditional or blocked.

## 3. Document Ownership

Ownership in this section means authoritative ownership of a documented business or technical rule. It does not create a system role, permission, approval authority, or organizational responsibility.

### `prd-mvp.md`

Owns:

- Product purpose and scope.
- MVP boundaries.
- Product-level capabilities.
- Product-level requirements.
- Product-level acceptance criteria.

It refers to detailed domain rules in the specialized documents. It must not redefine formulas, detailed state machines, role permissions, or allocation behavior.

### `glossary.md`

Owns:

- Shared terminology.
- Definitions of common entities.
- Shared identifiers and symbols.
- Consistent meanings for terms used across the document set.

It must not become an independent source for executable formulas, permissions, or state transitions.

### `rbac.md`

Owns:

- Role identifiers.
- Atomic permissions.
- Permission scope.
- Separation-of-duties constraints.
- Role-to-permission relationships.
- Access restrictions and approval boundaries.
- The authoritative **Permission Catalog** (Section 15) under Decision D-081.

Other documents must refer to `rbac.md` when they require a permission or role. They must not redefine role ownership or create parallel role names.

### `competition-rules.md`

Owns:

- Manual and automatic bidding behavior.
- Bid validation.
- Bid amendment and withdrawal behavior.
- Bid price and quantity rules.
- Scoring and ranking.
- Tie-breaking.
- Allocation and multi-winner behavior.
- Minimum acceptable allocation quantity.
- Winner caps and allocation constraints.
- Competition-specific penalty or restriction behavior, where approved.

It must distinguish confirmed rules from examples and unresolved decisions. It must not silently introduce participant-count quorums, default weights, default penalty levels, or automatic fallback behavior without an authoritative source or approved decision.

### `state-machines.md`

Owns:

- Entity states.
- State-transition names.
- Transition triggers.
- Preconditions.
- Transition results.
- Failure and rejection paths.
- Independent lifecycle boundaries between opportunities, allocations, commitments, invoices, fee collection, and main contracts.

It refers to domain documents for calculations, eligibility, financial behavior, and permissions.

### `opportunity-publishing.md`

Owns:

- Opportunity creation and completion.
- Publication prerequisites.
- Publication approval.
- Publication timing.
- Competition start and end parameters.
- Parameter lock points.
- Organizer-selected options that are permitted by system administration.

It refers to `fx-rate-policy.md` for foreign-exchange policy and to `competition-rules.md` for competition behavior.

### `user-registration-authentication.md`

Owns (within its stated scope):

- Main-platform registration, email verification, password creation, ordinary sign-in, authentication-method management, access recovery, and KYC **initiation** sequencing for Iranian individuals, non-Iranian individuals, and legal entities.
- Uniqueness/duplicate rules, session/OTP baseline controls retained in that document, and support-operation boundaries it specifies.

Does **not** own Admin Panel registration/authentication (separate IdP), final Permission Catalog keys (remain `rbac.md` until recorded), opportunity/competition/fee/state-machine executables, or Phase 3 / documentation-gate clearance. Related owners reconcile rather than duplicate its confirmed product rules.

### `kyc-eligibility.md`

Owns:

- Identity-verification requirements.
- Representative authority.
- General eligibility.
- Opportunity-specific eligibility.
- Participation restrictions.
- Eligibility review, suspension, restoration, and appeal behavior where approved.

It consumes financial debt status from `fees-invoices-payment.md` and must not redefine debt calculation or settlement.

### `fx-rate-policy.md`

Owns:

- Permitted foreign-exchange policies.
- Rate sources.
- Rate validation.
- Policy selection and locking.
- Rate fixing and effective time.
- Behavior when a valid rate is unavailable.
- Separation between platform accounting, opportunity pricing, and main-contract settlement.

System administrators define the permitted policies and options. The organizer may select an allowed policy for an opportunity before publication, but may not alter its source, formula, or reference-rate definition unless an approved rule explicitly permits that action.

### `fees-invoices-payment.md`

Owns:

- Platform fees.
- Financial calculations assigned to the platform.
- Invoice generation.
- Payment recording and payment confirmation.
- Debt creation and release.
- Partial-payment behavior.
- Refund behavior.
- Financial restrictions caused by unpaid amounts.

It refers to `fx-rate-policy.md` for applicable platform currency rules and to `state-machines.md` for lifecycle transitions.

### `commitment-contract-tracking.md`

Owns:

- Commitment-letter processing.
- Commitment tracking.
- Main-contract tracking.
- Identity-disclosure conditions related to commitments or contracts.
- Contract-related follow-up and status recording.

It must not merge commitment or contract states into the opportunity lifecycle unless `state-machines.md` explicitly defines a shared transition for a justified reason.

### `notifications.md`

Owns:

- Notification channels.
- Notification templates.
- Recipients.
- Delivery attempts.
- Retry behavior.
- Notification event mapping.
- Timing rules for approved notifications.

Notifications consume valid domain events. Sending or receiving a notification must not create a business decision that is absent from the authoritative domain document.

### `audit-log.md`

Owns:

- Audit-record structure.
- Event recording.
- Actor and reference information.
- Change history.
- Decision history.
- Access to audit records.
- Retention requirements where approved.
- Recording of calculation impact.

Recording an event is separate from assigning a penalty, restricting a participant, approving a cancellation, or making a financial decision.

### `admin-panel.md`

Owns:

- Configuration management mechanics.
- Configuration data types.
- Valid ranges and enumerations.
- Requiredness.
- Effective time.
- Scope.
- Versioning.
- Lock points.
- Validation and invalid-value behavior.
- Administrative permissions required for configuration changes.

It must not use the phrase “configurable in the admin panel” as a substitute for defining business behavior. The domain document remains authoritative for the meaning and effect of each setting.

### `operations-runbooks.md`

Owns (Decision D-098):

- MVP operational runbooks for the standalone Linux + GitHub target.
- Host bootstrap / Compose bring-up steps.
- Backup and restore execution procedures meeting architecture RPO/RTO targets.
- Critical incident response procedures (audit fail-closed, FX hold, notification outage).
- GitHub Actions stage→prod promotion and rollback execution steps.

Does **not** own domain business rules; those remain with their canonical owners. Must not duplicate executable product rules from other Docs files.

### `data-models.md`

Owns (Decision D-102):

- Authoritative **logical** entity models per main-plane PostgreSQL database and the Admin DB.
- Entity lists, primary keys, foreign keys **within** a service boundary, uniqueness/idempotency-related durable keys stored in PG, relationships, and cross-service isolation invariants (no cross-service FKs).
- Explicit mapping of ratified Decision Log constraints into durable model shape (e.g. competition-local lock aggregate, payment SoR location, disclosure grant storage, outbox/job tables).

Does **not** own business formulas, permissions, or state-transition rules. Physical DDL micro-details (indexes beyond invariants, storage parameters, exact numeric precision where not already ratified) may be deferred to Flyway in Phase 3 **only** where the logical model is already ratified. Must not invent entities or fields to fill gaps—escalate via the Decision Log.

### `user-journeys.md`

Owns (Decision D-102):

- End-to-end MVP user and operator interaction scenarios (organizer, participant, authorized admin/finance actors).
- Step sequences from actor action through APIs/services, state-machine transitions, events/notifications, audit/RBAC checks, and documented failure/edge paths.

Does **not** invent transitions, permissions, or financial outcomes. Journeys must cite canonical owners (`state-machines.md`, domain Docs, Decision Log). Missing edge cases escalate via the Decision Log. Super Admin story detail is maintained in `user-stories/super-admin.md` (Decision D-130); this file indexes and cites that reference.

### `user-stories/super-admin.md`

Owns (Decision D-130):

- Maintained Super Admin user stories for the isolated Admin Panel plane.
- Approved bootstrap and authentication journey for the singleton Super Admin (development bootstrap credentials, mandatory password change, verified TOTP enrollment, server-side setup gating, and related acceptance criteria).

Does **not** own main-application authentication, general Admin Panel capability catalogs (`admin-panel.md`), or permission grant catalogs (`rbac.md`). Future approved Super Admin scenarios must extend this file. Unapproved Super Admin workflows must remain unresolved rather than invented.

### `architecture.md`

Owns:

- Technical boundaries.
- Components and services.
- Data ownership.
- Transaction boundaries.
- Integration behavior.
- Concurrency controls.
- Idempotency.
- Technical enforcement of approved business rules.

It must not resolve an unspecified business rule through an undocumented technical default.

### `documentation-governance.md`

Owns:

- Documentation authority and precedence.
- Rule ownership.
- Cross-reference conventions.
- Change control.
- Source traceability.
- Documentation-quality controls.
- Distinction between documentation status and implementation readiness.

### `implementation-readiness.md`

Owns:

- Readiness criteria.
- Evidence of implementation readiness.
- Dependency status.
- Blockers and unresolved decisions affecting implementation.
- Verification status for each capability.

It reports readiness and does not become a second source for business rules.

### `main-menu.md`

Owns (Decision D-137):

- The signed-in Main PWA navigation inventory, grouping, and dashboard composition.
- Which accepted destinations may appear in production navigation, isolated design review, or neither.
- The rule that dashboard sections are composed by independent visibility, participation, eligibility, and historical-access considerations.

Does **not** own business capabilities, API contracts, permissions, routes as approval, operational availability, eligibility, authentication, or session management. Those remain with their domain owners and approved decisions. It does not own Admin Panel navigation (`admin-menu.md`, `admin-panel.md`). Production navigation may expose only destinations that are implemented, authorized, and operational. Unimplemented destinations stay out of production navigation. Synthetic design-review fixtures must stay separate from production authentication, routing, data sources, and deployment artifacts.

### `access-policy-management.md`

Owns (Decision D-138):

- The design baseline for configurable Main-user capability ceilings, including the single canonical matrix.
- How one lifecycle baseline combines with concurrent restriction ceilings.
- The design of profile evaluation, simulation, publication, and rollback.

Does **not** activate that baseline. Does **not** own roles or permission keys (`rbac.md`), eligibility or debt (`kyc-eligibility.md`, `fees-invoices-payment.md`), navigation placement (`main-menu.md`, Decision D-137), Admin authorization, authentication, or session lifetimes (Decision D-126). A cell conflict with a domain owner blocks publication of that cell. It does not silently change either document. Amendments to the matrix require a new decision. Section 10 of that file records proposed amendments only. They have no Decision Log identifier, do not change the 102 cells, and are not activated.

## 4. Rule Record Requirements

Every executable rule must contain enough information for a reader and implementation team to understand and apply it without guessing.

A rule record should include:

- A stable and unique rule identifier.
- A clear title.
- The normative rule statement.
- The affected entity and process.
- Preconditions.
- Inputs and required data.
- Valid ranges, units, and boundary conditions where applicable.
- Expected result.
- Exception and rejection behavior.
- Source document and source location.
- Approval or decision reference, if the rule was amended.
- Rule status.
- Dependencies on permissions, states, configurations, or other rules.
- Acceptance criteria or an approved example, where available.

A rule identifier must not be reused for a different meaning after the original rule is removed or replaced.

The following statuses may be used:

- **Extracted**
  - The text and source have been retrieved, but complete reconciliation or validation has not been completed.

- **Confirmed**
  - The source is clear and no unresolved conflict affecting execution remains.

- **Decision required**
  - The source is insufficient or conflicting, and an approved business decision is required.

- **Proposed**
  - A possible solution has been described but has not been approved as a business rule.

- **Superseded**
  - The rule has been replaced by an identified successor rule, while traceability to the original is retained.

## 5. Writing and Cross-Reference Rules

All documents in this documentation set must be written in English and stored as Markdown files with the `.md` extension.

The following rules apply:

- Do not use Markdown tables.
- Use headings, paragraphs, lists, and clearly separated blocks for structured information.
- Use the current official filenames without numeric prefixes.
- Preserve the exact spelling of filenames, identifiers, symbols, formulas, URLs, and technical names.
- Use relative Markdown links for references to documents in the same documentation set.
- Reference an existing section when a section-level reference is useful.
- Update dependent links when a heading or filename changes.
- Do not reference upload-collision names such as `rbac-(2).md`.
- Do not reference absent, obsolete, or independently generated filenames as if they were authoritative.
- Identify planned documents as planned until they have been created and reviewed.
- Include page numbers or source locations only when they are reliable and available.

A document may briefly summarize a rule owned by another document, but the summary must not introduce an independent executable meaning. The summary must link to the authoritative rule.

The following must not be independently redefined in multiple documents:

- An executable formula.
- A role or permission assignment.
- A state-transition condition.
- A fee or debt rule.
- An allocation-priority rule.
- A foreign-exchange rate-selection rule.

## 6. Preventing Loss and Unsupported Additions

During regeneration, each relevant source requirement must be handled in one of the following ways:

- Preserved in the authoritative document.
- Moved to the correct authoritative document without changing its meaning.
- Replaced by a reference because it duplicated an authoritative definition.
- Changed through an explicit approved decision.
- Marked as requiring a decision because the source is ambiguous or conflicting.

A shorter regenerated document is not automatically complete or incomplete. Completeness is determined by traceability of valid requirements and consistency with the authoritative sources.

The following must not be added without a source or approved decision:

- Business defaults.
- Deadlines.
- Tariffs, thresholds, or penalty levels.
- Participant-count quorums.
- New roles or permissions.
- Foreign-exchange sources or fallback formulas.
- Allocation priorities.
- Winner-replacement behavior.
- Withdrawal restrictions.
- Identity-disclosure conditions.
- Automatic-bidding behavior.
- Currency-settlement obligations.

An implementation need that is not answered by the sources must be expressed as a precise decision requirement. It must not be inserted as a confirmed rule.

## 7. Formulas, Scoring, and Examples

Executable formulas must be defined only in the authoritative domain document.

For every confirmed formula, the documentation must identify, where applicable:

- Input symbols and their meanings.
- Units.
- Valid input ranges.
- Output range and unit.
- Boundary behavior.
- Rounding and display precision.
- Calculation precision.
- Handling of invalid or missing inputs.
- Relationship to the competition or financial lifecycle.

Examples must remain distinguishable from defaults. A numerical value shown in an example must not become a system default unless an approved rule explicitly makes it a default.

Invalid bids must remain distinguishable from valid bids that receive a numerical score of zero.

The computational appendix contains scoring and ranking rules, including price normalization, quantity scoring, equal-price handling, ranking, tie-breaking, and multi-winner selection. However, if a formula object or numerical table cannot be reliably extracted, the documentation must not claim that the exact formula or all example values have been fully verified.

The following controls apply to the computational appendix:

- Confirmed textual behavior may be documented as confirmed when the source is clear.
- An inferred formula must be marked as inferred until the mathematical expression is directly verified.
- Missing or unreadable formula objects must be recorded as a verification limitation.
- Example weights and quantity-cap values must not be treated as implementation defaults when they cannot be reliably verified.
- A statement that a quantity score saturates at the opportunity cap must not be converted into an unapproved change to the bid-validity cap.
- Exact ranking must be distinguished from rounded display values.

The appendix must not be represented as fully validated when its embedded mathematical objects or relevant numerical examples have not been directly read and checked.

## 8. Configuration and Decision Handling

The statement “configurable in the admin panel” is not an executable specification.

Every configurable setting must identify:

- The authoritative domain rule.
- The purpose of the setting.
- Data type.
- Unit, if applicable.
- Valid range or allowed values.
- Required or optional status.
- Default value, only when supported by an authoritative source.
- Scope.
- Effective time.
- Lock point.
- Version relationship.
- Permission required to change it.
- Behavior when it is missing.
- Behavior when it is invalid.
- Behavior for existing records after the setting changes.

The domain document defines what the setting means. `admin-panel.md` defines how the setting is entered, validated, versioned, scoped, and locked.

An unresolved decision must be recorded in the affected domain section when it affects implementation. The record should state:

- The precise question.
- The source or conflicting statements.
- The affected behavior.
- The implementation dependency.
- The decision required.

Removing an uncertainty from the document or moving it to the configuration panel does not resolve it.

## 9. Change Control and Versioning

For every change that may affect system behavior:

1. Identify the rule and its authoritative document.
2. Record the source and reason for the change.
3. Determine whether the change is editorial or semantic.
4. Review the effect on dependent rules, settings, data, and workflows.
5. Obtain and record a product decision when required.
6. Update the authoritative document.
7. Update dependent references and summaries.
8. Review acceptance criteria, numerical examples, and technical contracts.
9. Define whether the change applies to new, published, active, completed, or historical records.
10. Update implementation-readiness status for affected capabilities.

Documentation version, executable-rule version, and software version are separate concepts. Their relationships must be traceable where a change affects behavior.

Changing a Markdown file does not automatically change deployed software, stored data, existing opportunities, or historical financial records. Any such effect requires a separate implementation and migration decision.

No semantic change may be applied retroactively to existing records without an explicit decision about its historical effect.

## 10. Use with Cursor and Code Generation

Before implementing a capability, the implementation team must identify the authoritative document and read its relevant dependencies.

Generated implementation must:

- Distinguish confirmed rules, proposals, examples, and unresolved decisions.
- Obtain role and permission names from `rbac.md`.
- Obtain competition, scoring, ranking, and allocation rules from `competition-rules.md`.
- Obtain states and transitions from `state-machines.md`.
- Obtain financial behavior from `fees-invoices-payment.md`.
- Obtain foreign-exchange behavior from `fx-rate-policy.md`.
- Avoid creating duplicate business definitions in code or documentation.
- Avoid inventing missing defaults or fallback behavior.
- Identify implementation blockers caused by unresolved rules.
- Keep independent, approved work separate from blocked work.

A framework default, database default, library behavior, or implementation convenience is not a business rule.

This document provides governance guidance for using Cursor. It must not claim that Cursor automatically enforces these rules unless the relevant project instructions, validation mechanisms, and source documents have actually been configured and verified.

## 11. Quality Review and Readiness Reporting

Every documentation review must state its actual coverage, including:

- Files and versions reviewed.
- Sections, pages, or lines reviewed when reliable locations are available.
- Content that could not be read or extracted.
- Conflicts resolved.
- Conflicts remaining.
- Decisions and evidence used.
- Formulas, tables, images, or embedded objects that were not directly verified.

The terms “fully reviewed,” “final,” “frozen,” and “ready for implementation” must not be used without evidence appropriate to the term.

Before the regenerated documentation set is considered internally consistent, the following checks are required:

- Every valid requirement is traceable to an authoritative document.
- No executable rule is defined inconsistently in multiple documents.
- Every executable cross-reference points to an existing official file and section.
- Role names, permission names, states, symbols, and identifiers are consistent.
- Formulas and numerical examples have been checked against the source material that was actually readable.
- Examples and proposed values are not presented as defaults.
- Unresolved decisions that affect implementation are explicitly identified in the affected domain section.
- Configuration behavior is defined sufficiently for implementation.
- Lifecycle boundaries remain consistent across opportunity, allocation, commitment, invoice, fee collection, and main-contract processing.
- Implementation readiness is reported separately in `implementation-readiness.md`.

Completion of a document, consistency of the entire documentation set, and implementation readiness are separate statuses. One status must not be claimed as evidence of another.

## 12. Decision Log

This section records explicit product-owner decisions that amend documentation authority or executable rules. Entries are evidence of approval only when the affected authoritative Markdown documents have been updated to match.

### D-001 — Markdown-only working authority for Phase 2

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision)
- **Decision:** Treat the current standalone Markdown files in `Docs/` as the authoritative working sources for Phase 2 decisions and documentation edits. Do not wait for, or use as authority, DOCX, PDF, or ZIP files. Incomplete or truncated sections may be completed only from product decisions already explicitly confirmed by the user or from rules already documented in the authoritative Markdown files. Do not invent missing business rules. If a section cannot be completed from those confirmed decisions, leave it unresolved and ask one question at a time. If duplicate or versioned Markdown files leave the current file unclear, use this document's ownership and reference rules; if that still does not resolve the ambiguity, report it and ask before editing.
- **Affected documents:** `documentation-governance.md` (this section and Section 2); `implementation-readiness.md` Section 1 and Section 2.1; document-status blocks in `prd-mvp.md`, `architecture.md`, and `fees-invoices-payment.md`.
- **Effect:** Supersedes prior working reliance on `Final v4.9.docx`, `Final v4.9.pdf`, `Appex1 v4.9.docx`, and `Docs v2.0.zip` as authority for Phase 2. Those filenames may remain as historical provenance notes only.

### D-002 — Official Markdown filenames and agent instructions location

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Use the governance official filenames for the four titled documents by renaming them to `competition-rules.md`, `state-machines.md`, `documentation-governance.md`, and `implementation-readiness.md`. The authoritative project agent instructions file is root `agent.md`. A `Docs/agent.md` copy is not authoritative; it was already absent at the time of this update and must not be reintroduced as a second authority.
- **Affected documents:** Renamed files listed above; cross-references in `state-machines.md`, `notifications.md`, `prd-mvp.md`, `architecture.md`, `fees-invoices-payment.md`, `implementation-readiness.md`, and this Decision Log; root `agent.md` authority note.
- **Effect:** Relative links that already targeted the hyphenated official names now resolve to the on-disk authoritative files. Spaced or title-case filenames for those four documents are no longer canonical.

**Amendment (Decision D-098):** Official Docs filenames also include `operations-runbooks.md` as the controlled MVP operations-runbook artifact.

**Amendment (Decision D-102):** Official Docs filenames also include `data-models.md` (logical-first per-service / Admin DB models) and `user-journeys.md` (end-to-end interaction scenarios). Both are Phase 2→Phase 3 gate dependencies.

**Amendment (Decision D-130):** Official Docs filenames also include `user-stories/super-admin.md` as the maintained Super Admin user-story reference (bootstrap subsection approved; other Super Admin scenarios incomplete until separately approved).

**Amendment (documentation delivery):** Official Docs filenames also include `user-registration-authentication.md` as the maintained functional specification for main-platform registration, authentication, recovery, and KYC initiation within its scope. Presence of this file alone did not clear the gate; gate clearance is recorded by Decision **D-127**.

**Amendment (Decision D-118):** Official Docs filenames also include `identity-auth-openapi-draft.md` as a **DRAFT / TBD** scaffolding artifact for the main-plane Hamsu identity/authentication product OpenAPI outline. It is not a ratified contract and not Finnotech provider documentation. Incomplete OpenAPI ratification is non-blocking under Decision **D-127**.

**Amendment (Decision D-127):** Documentation gate requirements are finalized and the documentation gate is **cleared**. Minor provider scopes and open channel mappings (including unselected outbound SMS) are non-blocking for infrastructure preparation and coding setup and are resolved dynamically during implementation when needed.

### D-003 — Sole ownership of executable scoring and ranking rules

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** `competition-rules.md` is the sole owner of all executable scoring equations, ranking logic, equal-price handling, precision rules, and tie-breaks, specifically including Section 10 equations approved for implementation. `prd-mvp.md` retains high-level product acceptance coverage and links to `competition-rules.md`, but does not own a second duplicate or conflicting executable definition of the scoring formulas.
- **Affected documents:** `competition-rules.md` Section 1; `prd-mvp.md` Sections 2, 7, 12, 13, and 14; `implementation-readiness.md` Sections 2.2, 3.3, IR-03, and IR-04; this Decision Log.
- **Effect:** Conflicting PRD ownership claims for score equations are withdrawn. Implementation and acceptance of scoring behavior must follow `competition-rules.md`.

### D-004 — Automatic-bidding scheduling after enable, interval change, and re-enable

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** The next automatic-bidding check runs one configured checking interval after the triggering event. This applies when automatic bidding is enabled for an already-active offer, when the checking interval is changed, and when a stopped instruction is re-enabled. No immediate check runs at the triggering event. Any previously scheduled next check for that instruction that has not yet entered processing is cancelled and replaced by the new schedule. An interval change uses the newly configured interval for that next check and later cycles.
- **Affected documents:** `competition-rules.md` Sections 6.2 and 6.7; `state-machines.md` Section 5.6; `prd-mvp.md` Section 14; `implementation-readiness.md` IR-03; this Decision Log.
- **Effect:** Closes the former Section 6.7 scheduling open item. Does not reopen other approved automatic-bidding rules or authorize a non-overtaking fallback.

### D-005 — Configurable payment-evidence confirmation permission

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 4)
- **Decision:** Final confirmation of payment evidence is not hardcoded to a single static role. Built-in roles `super_admin` and `finance` may perform the action. The admin panel may define custom roles and grant or revoke this permission dynamically through RBAC. Organizers and participants cannot confirm their own payments. Confirmation remains distinct from receipt upload and from reconciliation findings.
- **Affected documents:** `rbac.md` Sections 3.4, 4.1, 4.2, 5.2, 6.8, and 7; `fees-invoices-payment.md` Sections 1 and 7; `architecture.md` Section 5.1; `admin-panel.md` finance and custom-role sections; `state-machines.md` Section 9.5; `commitment-contract-tracking.md` Section 10; this Decision Log.
- **Effect:** Supersedes earlier exclusive-`admin`, exclusive-finance, or unresolved-conflict statements for executable confirmation authority. Does not invent refund, debt-clearance, or dual-control rules.

### D-006 — Successful opportunity closure as `Closed, allocated`

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** An opportunity may transition from `Allocating` to `Closed, allocated` when every selected allocation for that opportunity has been finalized according to the owning allocation, commitment, and signature rules. Fee collection and main-contract completion are not required. Unpaid platform fees remain debt on the financial lifecycle. An actor with outstanding debt is ineligible to participate in any opportunity until the debt is paid or cleared under the financial owner. Absence of outstanding debt is a participation eligibility condition, not an additional guard for `Closed, allocated`. Opportunity closure, allocation finalization, fee settlement, and main-contract completion remain separate lifecycle concerns.
- **Amendment (2026-12-28, D-282):** finalization of an allocation follows from the verified digital signatures of both parties on its transaction commitment; fee settlement stays outside the transition.
- **Amendment (2026-12-28, D-288):** no signature exists; an allocation is final by the selected party's confirmation inside the response deadline (working reading until the owner says otherwise). The earlier D-282 note on verified signatures is superseded. *(The working reading is superseded by D-291.)*
- **Amendment (2026-12-29, D-291):** an allocation is final when it is established: the code-verified confirmations of the organizer and of the selected participant, and the disclosure that follows them.
- **Affected documents:** `state-machines.md` Sections 4.1, 4.11, 4.13, 6.3, and 12.1; `opportunity-publishing.md` state transitions; `fees-invoices-payment.md` Sections 10 and 11; `kyc-eligibility.md` Sections 8, 9, and 12; `prd-mvp.md` Sections 11 and 13; `glossary.md` lifecycle terminology; this Decision Log.
- **Effect:** Supplies the previously missing successful whole-opportunity closure guard and label. Does not invent debt-clearance authority, invoice schemas, or main-contract completion rules.

### D-007 — Configurable reserve invitation mode

- **Date:** 2026-12-03
- **Status:** Confirmed (**superseded for MVP invitation behavior by Decision D-039**)
- **Approver:** Product owner (explicit chat decision: Option 3)
- **Decision:** Reserve invitation after provisional reservation release is configurable per opportunity or category in the admin panel as either `automatic` or `human-approval-required`. In human-approval mode, an explicitly authorized role must approve before invitation; that permission is assignable dynamically via the admin panel, consistent with Decision D-005. Until the parameter is explicitly configured for the opportunity or its category, reserve invitation is blocked by default.
- **Affected documents:** `commitment-contract-tracking.md` Section 7; `state-machines.md` Section 6.5; `competition-rules.md` Sections 14.2–14.3; `rbac.md` Section 11.2; `admin-panel.md` competition-parameter configuration; `notifications.md` reserve notice rules; this Decision Log.
- **Effect:** Originally resolved automatic-versus-approval without hardcoding one mode. **MVP supersession:** Decision D-039 establishes global automatic successive reserve invitation and removes per-opportunity mode selection / blocked-until-configured for MVP.

### D-008 — Rank-order allocation and Automatic Extension for remaining quantity

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 4)
- **Decision:** Divisible/sequential allocation does not use multi-combination ranking tie-breaks. The first-ranked participant always receives their permitted share first; remaining allocations proceed deterministically by descending rank. If quantity remains incomplete and subsequent eligible participants or reserves do not take the remaining quantity, the system checks whether the organizer enabled Automatic Extension (`تمدید خودکار`) when creating the opportunity. If enabled, the system automatically extends the opportunity for the remaining quantity. If not enabled, the remaining quantity closes under standard remainder rules.
- **Amendment (2026-12-26, OD-043):** partial and reserve allocations must be exact multiples of the quantity step, and the remaining quantity comes from actual allocations (D-235).
- **Affected documents:** `competition-rules.md` Sections 13.2–13.5; `opportunity-publishing.md` partial-allocation rules; `prd-mvp.md` Section 8; `glossary.md`; `state-machines.md` Section 4.11; `admin-panel.md` competition parameters; `implementation-readiness.md` IR-04; this Decision Log.
- **Amendment (2026-12-26, OD-048 Part 2):** the first-ranked participant receives its full offered quantity or is skipped; no offer is divided. No multi-combination reordering stands (D-245).
- **Effect:** Rejects combination-search reordering. Defines the Automatic Extension option and remainder trigger. Operational publication shape is completed by Decision D-009.

### D-009 — Automatic Extension publishes one new remainder opportunity

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** When Automatic Extension (`تمدید خودکار`) runs for remaining quantity, the system automatically publishes one new opportunity exclusively for that remaining quantity, inheriting the same product terms, rules, and policies. This automatic extension may occur at most once for that remainder chain.
- **Amendment (2026-12-25, D-203):** the remainder opportunity does not inherit the Minimum Total Allocation or Full Completion Required conditions; other applicable conditions are inherited.
- **Amendment (2026-12-26, owner approvals of OD-033):** when an automatic remainder is not published and which conditions it inherits: D-224 to D-226.
- **Amendment (2026-12-26, OD-044 Part 3):** the approval of the parent covers the projected remainder schedule and its operating-hour exceptions (D-236 items 22 to 30).
- **Affected documents:** `competition-rules.md` Section 13.5; `opportunity-publishing.md` partial-allocation rules; `glossary.md`; `state-machines.md` Sections 4.11 and 4.11A; `admin-panel.md`; `prd-mvp.md` Section 8; `implementation-readiness.md` IR-04; this Decision Log.
- **Effect:** Completes the operational form left open after Decision D-008. Does not reopen multi-combination reordering or invent additional remainder-chain repetitions.

### D-010 — Automatic Extension remainder opportunity skips human publication approval

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** When the system automatically publishes the Automatic Extension remainder opportunity, it skips human publication approval and creates that opportunity directly in `Published`. Activation to `Active` follows the ordinary scheduled-start rule when a start time is configured or already reached. This is justified because the organizer/admin already approved the Automatic Extension option and parameters when the parent opportunity was published. The ordinary Draft → Pending approval → Published path remains required for manually created opportunities.
- **Affected documents:** `opportunity-publishing.md` Automatic Extension remainder publication path; `state-machines.md` Section 4.11A; `competition-rules.md` Section 13.5; `glossary.md`; `admin-panel.md`; `prd-mvp.md` Section 8; this Decision Log.
- **Effect:** Defines the automated publication path for D-009 remainder opportunities only. Does not authorize approval bypass for unrelated opportunities or a second Automatic Extension in the same remainder chain.

### D-011 — Absolute price-step grid from base price

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Price step validation uses an absolute grid from the base price. Valid offer prices are `base + n × step` for auctions and `base − n × step` for tenders (`n ≥ 1` integer). In addition, any price revision must improve on the actor's previous valid price by at least the configured minimum step where step-range rules apply; auction maximum upward step limits a single revision where configured. No tender maximum-decrement symmetry rule is invented.
- **Affected documents:** `competition-rules.md` Sections 5.1, 5.2, 5.5, 6.1, and 6.5; `glossary.md` Price Step; `prd-mvp.md` Section 14; `implementation-readiness.md` IR-03; this Decision Log.
- **Effect:** Makes price-step offer validation executable. Does not invent a numeric default `step` or a quantity absolute grid.

### D-012 — Absolute quantity-step grid from minimum offer quantity

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2)
- **Decision:** Quantity step validation uses an absolute grid anchored at the configured minimum offer quantity. Valid quantities are `Qmin + n × quantity_step` for integers `n ≥ 0`, and must satisfy `0 < Q ≤ Qcap` and `Q ≥ Qmin`. `Qmin` itself is valid (`n = 0`).
- **Amendment (2026-12-26, OD-043):** total quantity, minimum offer quantity, minimum allocation per winner and final allocations must also be exact multiples of the quantity step (D-235).
- **Affected documents:** `competition-rules.md` Sections 4.3, 5.3, and 5.5A; `glossary.md` Quantity Step and Minimum Offer Quantity; `prd-mvp.md` Section 14; `implementation-readiness.md` IR-03; this Decision Log.
- **Amendment (2026-12-26, OD-048 Part 2):** the quantity grid is unchanged; the minimum offer quantity is also the minimum allocation quantity (D-245).
- **Effect:** Makes quantity-step offer validation executable. Does not invent numeric defaults for `Qmin` or `quantity_step`.
- **Note:** An earlier approving message ended at the word “Initial.” Decision D-013 confirms the uniform step policy for both dimensions and closes that incomplete fragment without adding further initial-quantity rules beyond D-012.

### D-013 — Uniform absolute step-grid policy for price and quantity

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Uniform Step Policy)
- **Decision:** Price and quantity validations must follow consistent absolute step-grid rules. Price uses the absolute grid from the base price (Decision D-011). Quantity uses the absolute grid anchored at `Qmin` plus multiples of `quantity_step` (Decision D-012). Both dimensions must adhere to their grids for initial offers and permitted amendments.
- **Amendment (2026-12-26, OD-043):** the quantity step applies across the whole opportunity lifecycle, not only to offers and amendments (D-235).
- **Affected documents:** `competition-rules.md` Sections 5.3, 5.5, and 5.5A; `glossary.md` Price Step and Quantity Step; this Decision Log.
- **Amendment (2026-12-26, OD-048 Part 2):** the grid policy is unchanged; allocations equal offered quantities (D-245).
- **Effect:** States the unified step-adherence policy explicitly. Does not change the D-011 or D-012 formulas.

### D-014 — Exclusive competition closing boundary

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2)
- **Decision:** Submissions and revisions are accepted only while `submission_time < end_time`, compared at millisecond precision. At or after the exact end timestamp, the window is closed and no further submissions are accepted.
- **Affected documents:** `competition-rules.md` Sections 4.5 and 6.2; `state-machines.md` Section 4.7; this Decision Log.
- **Effect:** Makes the closing-boundary comparison executable. Does not change permitted competition-time extension rules that update `end_time` before the exclusive boundary applies.

### D-015 — Inclusive competition start boundary

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** The competition opening boundary is inclusive. Together with Decision D-014, the offer window is the half-open interval `[start_time, end_time)` at millisecond precision: accept while `start_time ≤ submission_time < end_time`.
- **Affected documents:** `competition-rules.md` Sections 4.5 and 6.2; `state-machines.md` Sections 4.5 and 4.7; this Decision Log.
- **Effect:** Completes the offer-window boundary policy. Does not invent start-time or end-time values.

### D-016 — Opportunity transaction currency vs IRR platform-fee settlement

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Custom FX and Fee Settlement Policy)
- **Decision:** Organizers may configure opportunities in a preferred transaction currency (within admin-permitted options). Participants bid, compete, and settle principal transactions in that currency. Platform fee calculation and settlement must be converted to and settled in Rial (`IRR`). FX rates used for fee conversion follow system-wide admin governance in `fx-rate-policy.md`. Organizers do not edit FX sources, formulas, aggregation, fallback, or rounding.
- **Affected documents:** `fx-rate-policy.md` Sections 1, 2, 3, 8, and 10; `opportunity-publishing.md` organizer responsibilities and publication locks; `fees-invoices-payment.md` Sections 2 and 3; `rbac.md` Sections 9.1–9.3; `glossary.md` currency terms; this Decision Log.
- **Effect:** Resolves the organizer-versus-system-wide FX governance conflict for fee conversion. Does not invent the full permitted-currency list, tariff values, or numeric FX provider settings.

### D-017 — Sign-then-disclose with fee debt posting (collection not required for disclosure)

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2 with fee debt enforcement)
- **Decision:** Counterparty identity disclosure is permitted once both parties have valid commitment signatures and each party's platform fee obligation has been formally accepted and posted as outstanding platform-fee debt. Final fee collection is not a disclosure prerequisite. Until outstanding fee debt is fully settled, the actor is barred from participating in any new opportunity and from acting as an organizer.
- **Amendment (2026-12-28, D-282):** the condition "formally accepted" is removed. The fee is accepted once, in the standing platform undertaking, and posted as debt automatically when both digital signatures of the transaction commitment are verified. The two signatures and the posted debt remain the disclosure condition; any unsettled fee debt, overdue or not, bars new activity as organizer and as participant.
- **Amendment (2026-12-28, D-288):** the sign-then-disclose sequence and both signature conditions are superseded. Disclosure follows confirmed results and final allocation and establishes the transaction; the fee debt is recorded after it. The immediate bar for any outstanding debt is superseded by D-289: only an overdue debt bars.
- **Affected documents:** `commitment-contract-tracking.md` Sections 5–6; `fees-invoices-payment.md` Sections 8 and 10; `kyc-eligibility.md` Sections 8–9; `state-machines.md` Section 10; `glossary.md` Identity Disclosure; `prd-mvp.md` Section 9.4; `architecture.md` Section 5.3; `rbac.md` Section 10.5; this Decision Log.
- **Amendment (2026-12-26, OD-044 and OD-054):** a restriction arising solely from a winner fee whose deadline is paused is suspended during the pause (D-268).
- **Amendment (2026-12-26, OD-057):** this covers both restrictions, participation and acting as organizer (D-273).
- **Effect:** Establishes sign-then-disclose sequencing with debt-based eligibility enforcement. Does not invent debt-waiver authority or partial-settlement arithmetic.

### D-018 — Organizer may not self-approve publication

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** An organizer may not approve publication of their own opportunity under any role on the same account. Additional approver, admin, or custom roles on that account do not create a self-approval exception.
- **Affected documents:** `opportunity-publishing.md` Sections 3–4; `rbac.md`; `admin-panel.md`; `prd-mvp.md`; `implementation-readiness.md` IR-02; this Decision Log.
- **Effect:** Closes the self-approval conflict between publication open questions and RBAC/admin-panel prohibitions. Does not settle approver deadlines, resubmission limits, or rejection-reason visibility.

### D-019 — Rejection reasons always shown to Organizer

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** When publication is rejected, the recorded rejection reason is always shown to the Organizer in the product UI and in the rejection notification.
- **Affected documents:** `opportunity-publishing.md` Sections 3–4; `state-machines.md` Section 4.3; `notifications.md`; this Decision Log.
- **Effect:** Settles rejection-reason visibility for organizers. Does not settle resubmission limits or internal-only annotation fields.

### D-020 — Organizer daily publication limit (no hard-coded resubmission cap)

- **Date:** 2026-12-03
- **Status:** Confirmed (numeric default supplied by Decision D-051)
- **Approver:** Product owner (explicit chat decision: Organizer Daily Publication Limit)
- **Decision:** There is no hard-coded limit on resubmissions after publication rejection. The Admin Panel configures a daily limit on how many opportunities an individual organizer may publish per platform calendar day. Each successful organizer-attributed transition into `Published` counts once toward that day’s quota. When the limit is reached, further `Published` transitions for that organizer are barred until the next calendar day. System-created Automatic Extension remainder opportunities (Decision D-010) do not consume the quota. The documented numeric default is supplied by Decision D-051.
- **Amendment (2026-12-26, OD-041):** the daily publication quota is restored for cancellations due to maintenance or a verified platform failure; see D-232.
- **Affected documents:** `opportunity-publishing.md` Sections 1, 3, and 4; `admin-panel.md` publication oversight; `state-machines.md` Sections 4.3–4.4; `rbac.md` Section 3.2; `implementation-readiness.md` IR-02; this Decision Log.
- **Effect:** Replaces a per-rejection resubmission-count question with daily publication-quota governance. Does not invent the numeric daily limit, platform timezone value, or behavior when the limit parameter is unset in a given deployment.

### D-021 — Approver review reminder only (no hard deadline)

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Publication approval has no hard approver response deadline. The Admin Panel one-hour timeout reminder for approvers and `super_admin` remains in force as a reminder only. Elapsed review time does not auto-approve, auto-reject, escalate by state change, or otherwise alter the opportunity; it stays in `Pending approval` until an authorized actor or independent configured auto-approve path acts.
- **Affected documents:** `opportunity-publishing.md` Sections 3–4; `admin-panel.md` Approver reminders; `notifications.md`; `implementation-readiness.md` IR-02; this Decision Log.
- **Effect:** Preserves the documented one-hour reminder without inventing timeout outcomes. Does not settle reminder clock-start, repetition cadence, or reassignment mechanics.

### D-022 — Minimum start lead time and past-start prevention

- **Date:** 2026-12-03
- **Status:** Confirmed (numeric default supplied by Decision D-052)
- **Approver:** Product owner (explicit chat decision: Minimum Start Lead Time and Past-Start Prevention; Option 2 with configurable lead)
- **Decision:** The scheduled competition start must maintain a minimum lead time of `X` hours from the moment the draft is submitted (`Draft` → `Pending approval`). `X` is configurable globally or per category in the Admin Panel. At publication approval, if the scheduled start is in the past or within the prohibited lead window relative to that submission anchor, `Pending approval` → `Published` is blocked; the organizer must correct the start time before approval can proceed. System-created Automatic Extension remainder opportunities remain under Decision D-010 and are not subject to this organizer draft-submission lead-time rule. The documented numeric default for `X` is supplied by Decision D-052.
- **Affected documents:** `opportunity-publishing.md` Sections 2–4; `admin-panel.md` publication oversight and competition parameters; `state-machines.md` Sections 4.2–4.3; `implementation-readiness.md` IR-02; this Decision Log.
- **Effect:** Prevents past-start and insufficient-lead publication on the ordinary organizer path.

### D-023 — Competition-time extensions disabled by default (no hardcoded defaults)

- **Date:** 2026-12-03
- **Status:** Confirmed (enablement path **superseded by D-025**)
- **Approver:** Product owner (explicit chat decision: Competition-Time Extension Defaults)
- **Decision:** Documentation prescribes no hardcoded default numeric values or rules for competition-time extensions. Competition-time extensions remain completely disabled by default. Organizers and the platform cannot use competition-time extensions unless the Admin Panel explicitly configures and enables the extension parameters (trigger window, increment amount, maximum counts, and caps) per category or opportunity. This does not disable Automatic Extension for remaining quantity under Decisions D-008, D-009, and D-010.
- **Affected documents:** `competition-rules.md` Sections 7.2–7.3; `opportunity-publishing.md` Sections 2–4; `admin-panel.md` competition parameters; `state-machines.md` Sections 4.6 and 4.8; `implementation-readiness.md` IR-02; this Decision Log.
- **Effect:** Originally made competition-time extension enablement an explicit Admin Panel act. **Superseded in part by D-025:** the platform does not utilize competition-time extensions at all; the Admin Panel enablement path must not be offered.

### D-024 — Organizer cancellation rights, penalties, and account lockout

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Organizer Cancellation Rights, Penalties, and Account Lockout)
- **Decision:** (1) In `Draft`, organizers may freely edit or cancel with zero negative penalty. (2) In `Published` / `Active`, organizers hold direct self-cancellation authority before or after valid offers; each such cancel requires a recorded reason, incurs a negative penalty score, and immediately notifies all participating actors. (3) When an organizer’s direct post-publication cancellations reach Admin Panel threshold `X`, the account automatically enters `Under Review`, blocking creation and publishing of new opportunities until an administrator clears it. Admin cancels do not increment the organizer self-cancel count. Numeric default for `X` is supplied by Decision D-049; penalty-score magnitude remains separately open.
- **Amendment (2026-12-25, owner approval of OD-031):** cancellations caused by a verified platform failure carry no organizer penalty and do not count toward cancellation limits; see D-215.
- **Amendment (2026-12-30, D-297):** when a verified platform failure kept the competition from starting, the organizer's own cancellation of that opportunity carries no penalty and no negative record, uses no quota, and the quota is restored.
- **Affected documents:** `opportunity-publishing.md`; `admin-panel.md`; `notifications.md`; `audit-log.md`; `rbac.md` Sections 3.2 and 8; `kyc-eligibility.md`; `state-machines.md` Section 4.12; `glossary.md`; `implementation-readiness.md` IR-02; this Decision Log.
- **Effect:** Replaces the prior open “organizer cancel before first offer” question and supersedes organizer-side admin-exception gating for self-cancel after valid offers. Does not invent refund consequences, penalty score magnitudes, or the numeric value of `X`.

### D-025 — Competition-time extensions not utilized; no extension-interaction conflict

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Extension Interaction Clarification)
- **Decision:** The platform does not utilize competition-time extensions. Extension interaction conflicts with Automatic Extension therefore do not apply. Workflow is: standard completion at the scheduled end time → allocation processing → subsequent Automatic Extension remainder publication for remaining unallocated quantity when enabled, or other no-winner / remainder outcomes, as defined in Decisions D-008 through D-010. Decision D-023’s Admin Panel enablement path for competition-time extensions is superseded.
- **Affected documents:** `competition-rules.md` Section 7 and remaining-dependencies; `opportunity-publishing.md` Active/Ended transitions and admin configuration list; `admin-panel.md` competition parameters; `state-machines.md` Sections 4.6–4.8; this Decision Log.
- **Amendment (2026-12-26, OD-047 Part 3):** an identity freeze does not extend the competition end; only affected commercial deadlines of unrestricted participants are paused (D-242).
- **Amendment (2026-12-26, OD-047 Part 4):** a frozen competition is never extended; after its original end it is cancelled without winners (D-243).
- **Effect:** Closes competition-time vs Automatic Extension interaction. Does not change Automatic Extension remainder rules in D-008–D-010.

### D-026 — Prepayment out of MVP

- **Date:** 2026-12-03
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Prepayment Scope for MVP)
- **Decision:** Prepayment mechanisms are strictly out of scope for the MVP. The platform does not implement deposits or advance prepayments. Only the standard post-signature fee invoice, debt registration, and collection path is active and supported in MVP.
- **Affected documents:** `fees-invoices-payment.md` Section 5; `admin-panel.md`; `notifications.md`; `commitment-contract-tracking.md`; `implementation-readiness.md`; `prd-mvp.md`; `architecture.md`; `audit-log.md`; this Decision Log.
- **Effect:** Removes prepayment/deposit from MVP delivery scope. Does not invent tariff values, refund rules, or partial-settlement arithmetic for the post-signature path.

### D-027 — Global Fixed vs Tiered fee models (volume-window tiers)

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2 with global policy and rolling-volume tier rules)
- **Decision:** MVP supports both Fixed and Tiered fee models. The active model is selected globally in the Admin Panel and applies uniformly platform-wide. When Tiered is active, a party’s tier is determined by cumulative trading/transaction volume over a rolling/sliding window `X`; Admin configures `X`, volume tier boundaries, and each tier’s fee percentage/multiplier. Numeric values for `X`, boundaries, and rates are not invented in these documents.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md` Tariffs and fee configuration; `glossary.md` Tariff; `implementation-readiness.md`; `prd-mvp.md`; this Decision Log.
- **Effect:** Settles MVP tariff shape and global selection. Does not invent numeric rates, the precise volume-ledger event set, boundary inclusivity, or Fixed-model numeric parameters.

### D-028 — Tier volume inclusion: Closed allocated + own fee settled; per-party; IRR

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 4 dual condition)
- **Decision:** An allocation amount (`accepted quantity × submitted unit price`) counts toward a party’s cumulative transaction volume only when (1) the parent opportunity has reached `Closed, allocated` (or its final closed-allocated state) and (2) that party’s platform fee invoice for that allocation is fully paid and settled under authorized confirmation. Organizer and winning participant volumes are independent. Volume thresholds are tracked in `IRR` using the opportunity’s official fee FX rate.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md` Tariffs and fee configuration; `glossary.md` Tariff; `implementation-readiness.md`; this Decision Log.
- **Effect:** Defines the volume ledger event set for Decision D-027 Tiered placement. Does not invent numeric window `X`, tier boundaries, or whether the current invoice’s fee uses volume before that allocation’s later inclusion.

### D-029 — Tier for new allocation uses prior settled volume only; dashboard visibility

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Under the Tiered model, a party’s fee tier for a new allocation is determined by cumulative settled volume recorded before that allocation. The current allocation is excluded from its own tier calculation and contributes to volume only after Decision D-028 conditions are met. The party can view their current fee tier in their dashboard.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md`; `glossary.md`; `rbac.md` Sections 3.1–3.2; `prd-mvp.md`; `implementation-readiness.md`; this Decision Log.
- **Effect:** Closes the fee-tier / volume circular dependency. Does not invent dashboard layout or numeric tier labels.

### D-030 — Partial payment record only (no partial debt clearance)

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Finance may record a partial payment on the invoice record for reconciliation and tracking, but the entire remaining balance remains outstanding debt. Under Decisions D-017 and D-028, eligibility restrictions remain fully in place and no cumulative volume credit is granted until the invoice is completely settled (zero remaining balance) under authorized confirmation.
- **Affected documents:** `fees-invoices-payment.md` Sections 10–11; `admin-panel.md`; `implementation-readiness.md`; `prd-mvp.md`; this Decision Log.
- **Effect:** Prevents installment-style eligibility or volume unlocking. Does not invent overpayment/refund workflows or debt-waiver authority.

### D-031 — Platform refunds out of MVP (offline Finance only)

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** No automated or platform-executed refund mechanism is implemented in MVP. Erroneous or excess manual bank-transfer payments are resolved offline in the corporate accounting system and do not interact directly with the platform fee/debt engine. Overpayments or reversals are handled offline by Finance, with optional manual audit notes only. The `Refunded` status/label has no automated clearance effects in MVP.
- **Affected documents:** `fees-invoices-payment.md` Sections 10–11; `admin-panel.md`; `implementation-readiness.md`; `prd-mvp.md`; `architecture.md`; `glossary.md` Refund; `audit-log.md`; this Decision Log.
- **Effect:** Removes refund execution from MVP platform scope. Does not invent debt-waiver authority or offline accounting procedures.

### D-032 — No platform-fee debt waiver in MVP

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** In MVP, outstanding platform-fee debt clears only via full settlement confirmation (Decision D-005). There is no write-off or discretionary waiver path that clears debt without full settlement. Obvious invoice calculation errors may be corrected before confirmation with recorded reason and audit; that is not a post-confirmation waiver. Offline accounting (including D-031) does not by itself clear platform debt.
- **Affected documents:** `fees-invoices-payment.md` Section 10; `admin-panel.md`; `implementation-readiness.md`; `prd-mvp.md`; `architecture.md`; `rbac.md` Sections 6.8 and 11.3; this Decision Log.
- **Effect:** Keeps D-017 eligibility and D-028 volume gates tied to full settlement only. Does not invent the operational checklist for “obvious calculation error.”

### D-033 — Fee payment deadline default 3 calendar days (configurable)

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2 with 3 calendar days / 72 hours)
- **Decision:** The platform-fee payment deadline clock starts upon each party’s valid commitment signing (independent per party). Documented default is 3 calendar days (72 hours), fully configurable in the Admin Panel globally or per category, and must be confirmed/configured before go-live. The deadline drives reminders, overdue status display, and operational follow-ups; it does not waive debt or restore eligibility by elapsed time alone.
- **Amendment (2026-12-28, D-282 and D-283):** signing is no longer an acceptance of the fee. Each party's payment period starts when that transaction is established (D-283), replacing the signing clock; the default duration and its configuration are unchanged.
- **Amendment (2026-12-28, D-288):** the payment period of each debt starts at establishment (D-283, D-288) and a debt restricts only after it (D-289).
- **Affected documents:** `fees-invoices-payment.md` Section 4; `admin-panel.md`; `notifications.md`; `state-machines.md`; `implementation-readiness.md`; `prd-mvp.md`; this Decision Log.
- **Amendment (2026-12-26, OD-049 Parts 5 to 10):** the payment deadline is paused, or does not start, for a winner while the organizer is identity-restricted (D-251).
- **Effect:** Supplies the missing numeric payment-deadline default while preserving Admin override. Does not invent reminder cadence schedules beyond using this deadline.

### D-034 — FX corrections not retroactive on existing fees/invoices

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** The fee FX rate used for an allocation is locked at fee calculation/invoice generation from the active fee FX rate at that moment. Subsequent FX updates or official corrections have no retroactive effect on existing invoices (issued, outstanding, or settled). The new/corrected rate applies only where fee FX has not yet been determined/fixed. An audit entry records the correction without altering historical financial records or volume ledgers.
- **Affected documents:** `fx-rate-policy.md` Section 6 and Section 10; `fees-invoices-payment.md` Section 3; `audit-log.md`; `admin-panel.md` FX configuration; this Decision Log.
- **Effect:** Closes FX-correction remediation for MVP without creating credit-note or refund mechanics. Does not change the Section 3 competition-end fixing rule for when an opportunity’s fee rate is first determined.

### D-035 — Fee rounding: half-up to whole IRR at final invoice line only

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Keep full precision during intermediate FX conversion and fee calculations; do not round intermediate values. Apply round-half-up once to the final fee amount for each party’s allocation invoice line, producing a whole-IRR amount.
- **Affected documents:** `fx-rate-policy.md` Section 7 and Section 10; `fees-invoices-payment.md` Section 3; `admin-panel.md`; `glossary.md` Platform Fee Currency; this Decision Log.
- **Effect:** Settles MVP fee settlement minor-unit rule. Does not change ranking rounding rules or invent bank-residual reconciliation arithmetic beyond D-005 confirmation.

### D-036 — Currency allowlist + FX API feeds, aggregation, and fallback/floor

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2 with automated FX feed integration)
- **Decision:** Organizers may select opportunity transaction currencies only from an Admin Panel allowlist that must always include at least `IRR`. The Admin Panel must provide (1) API integration to external FX rate sources/providers, (2) configurable aggregation of reporting sources as Average, Minimum, or Maximum, and (3) a configurable per-currency fallback/floor rate for use when external sources are unavailable or disconnected. Numeric provider settings and the choice among Average/Min/Max are not invented as defaults here.
- **Affected documents:** `fx-rate-policy.md` Sections 1, 4, 5, and 10; `admin-panel.md` FX configuration; `opportunity-publishing.md`; `glossary.md`; this Decision Log.
- **Effect:** Settles allowlist governance and the MVP FX feed/aggregation/fallback family. Does not invent provider names, numeric thresholds, or a default among Average/Min/Max.

### D-037 — FX aggregation default is Average (arithmetic mean)

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** The documented MVP default multi-source FX aggregation method is Average (arithmetic mean across all available and responsive external feeds). An authorized administrator may explicitly switch the aggregation strategy to Minimum or Maximum in the Admin Panel at any time.
- **Affected documents:** `fx-rate-policy.md` Sections 4 and 10; `admin-panel.md` FX configuration; this Decision Log.
- **Effect:** Supplies the missing aggregation default while preserving Admin override under Decision D-036.

### D-038 — Response and signature deadline defaults (24h / 24h)

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Deadlines and Timeframes specification)
- **Decision:** Initial selected-party response deadline defaults to 24 hours from selection/invitation notification and is Admin-configurable globally or per category. Signature completion deadline defaults to 24 hours after the selected party’s acceptance/confirmation and is likewise Admin-configurable. The response clock starts on issuing the selection notification. Failure to confirm or sign within the applicable configured deadlines causes automatic reservation expiry, allocation release, and invitation of the next eligible backup under Decision D-039.
- **Amendment (2026-12-28, D-282):** both deadlines stay, for the transaction commitment. The expiry of the signing deadline no longer releases automatically: D-284 sets the pause and the administrator's choices. The response deadline is unchanged.
- **Amendment (2026-12-28, D-288):** the signature deadline is superseded and no longer exists. The response deadline, its release and its reserve path stand.
- **Affected documents:** `commitment-contract-tracking.md` Sections 4 and 7; `admin-panel.md`; `state-machines.md` Section 6.4; `notifications.md`; `implementation-readiness.md` IR-08; this Decision Log.
- **Amendment (2026-12-26, OD-049):** the organizer has a signature deadline identical to the selected participant’s and starting with it (D-250).
- **Effect:** Supplies numeric commitment deadline defaults with Admin override. Does not invent provider-outage extensions of these clocks or a separate organizer signature-duration default beyond independent organizer signing under D-017.

- **Amendment (2026-12-26, OD-052):** the allocation confirmation deadline pauses while the organizer is identity-restricted (D-260).

### D-039 — Global automatic successive reserve invitation

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Reserve Invitation and Escalation Policy)
- **Decision:** Reserve invitation is a system-wide platform governance policy, not a per-opportunity creation setting. On expiration of the response or signature deadline (Decision D-038) without fulfillment by the provisionally selected participant, the reserved allocation is automatically released and the platform immediately invites the next eligible highest-ranked backup/reserve according to pre-established ranking, without manual intervention and without blocking the workflow. Decision D-007’s per-opportunity/category `automatic` vs `human-approval-required` modes and blocked-until-configured default are superseded for MVP.
- **Amendment (2026-12-28, D-288):** applies to the response deadline; the signature deadline no longer exists. The D-284 note above is superseded with D-284.
- **Affected documents:** `commitment-contract-tracking.md` Section 7.1; `state-machines.md` Section 6.5; `competition-rules.md` reserve invitation; `admin-panel.md`; `rbac.md` Section 11.2; `notifications.md`; `fees-invoices-payment.md`; `implementation-readiness.md` IR-08; D-007 and D-038 log notes; this Decision Log.
- **Amendment (2026-12-26, OD-044 and OD-054):** no new reserve is invited while the organizer is restricted (D-270); after an approved release see D-265.
- **Amendment (2026-12-28, D-284):** the expiry of the signing deadline no longer releases the allocation or invites a reserve automatically; an administrator decides under D-284, and a reserve is invited only after a release so decided. The expiry of the response deadline is unchanged.
- **Effect:** Ensures continuous allocation progression after D-038 expiry. Does not authorize manual winner replacement or change ranking/feasibility ownership.

- **Amendment (2026-12-26):** automatic reserve invitation is limited by D-248, D-259 and D-260.

### D-040 — Same Fixed fee parameters for organizer and participant

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Same Fixed parameters for both sides)
- **Decision:** Under the global Fixed fee model (Decision D-027), organizer and winning-participant fee invoices use the same Fixed fee parameters. There is no separate Fixed schedule per side. Per-party invoices, debt, settlement, and volume ledgers remain independent.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md` Tariffs and fee configuration; `glossary.md` Tariff; this Decision Log.
- **Effect:** Closes Fixed-model side-symmetry. Does not invent numeric Fixed rates or settle whether Tiered tables may differ by side.

### D-041 — Same Tiered fee schedule for organizer and participant

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Under the global Tiered fee model, organizer and winning participant share one rolling window `X`, one volume-tier boundary table, and one fee percentage/multiplier set. Each party’s tier is determined from that party’s own volume ledger (Decisions D-028 / D-029). There is no separate Tiered schedule per side.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md` Tariffs and fee configuration; `glossary.md` Tariff; this Decision Log.
- **Effect:** Closes Tiered-model side-symmetry. Does not invent numeric `X`, boundaries, or multipliers.

### D-042 — Fixed fee model is a single percentage of allocation basis

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Under the global Fixed fee model, each party’s allocation invoice line is calculated as an Admin-configured percentage of that allocation’s fee basis (converted to `IRR` when required under Decision D-016). The same percentage applies to both sides (Decision D-040). MVP Fixed does not use a flat IRR-amount formula.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md` Tariffs and fee configuration; `glossary.md` Tariff; this Decision Log.
- **Effect:** Settles Fixed calculation shape. Does not invent the numeric percentage.

### D-043 — Tier boundaries: lower-exclusive, upper-inclusive

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 4)
- **Decision:** Ordinary tier `i` covers `(min_i, max_i]` (volume > min_i and volume ≤ max_i). The base tier starts at `[0, max_1]`. The final uncapped tier covers `(min_n, ∞)`.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md` Tariffs and fee configuration; `glossary.md` Tariff; this Decision Log.
- **Effect:** Removes boundary ambiguity for Tiered placement. Does not invent numeric boundary values.

### D-044 — No MVP min/max, discounts, exemptions, taxes, or late charges

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** MVP platform-fee calculation is only the active Fixed or Tiered percentage/multiplier applied to the allocation fee basis, then Decision D-035 whole-IRR rounding. Minimum/maximum fee caps, discounts, exemptions, tax lines, and late charges are out of MVP for the platform fee engine.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md` Tariffs and fee configuration; this Decision Log.
- **Effect:** Keeps the fee engine to the decided percentage models. Does not invent post-MVP add-on formulas.

### D-045 — MVP electronic signature via Admin-configured real provider

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** MVP integrates a real electronic-signature provider configured in the Admin Panel (API/webhooks). Provider brand is not hard-coded in docs. A commitment is validly signed only when the provider reports completed/signed (or equivalent success) and the platform stores the provider evidence identifier for audit. Request dispatch alone is not completion. Manual admin attestation without provider success is not an MVP path.
- **Amendment (2026-12-28, D-282):** stays, for the transaction commitment: certificate-based digital signatures through an external signature platform, reached through a provider-independent boundary; no one-time code, checkbox, image, upload or manual status substitutes; no own signature engine, PKI, certificate authority or private keys; a simulator for development only; real activation blocked; no vendor chosen.
- **Amendment (2026-12-28, D-288):** superseded: no signature provider is used for a transaction. The earlier D-282 note is superseded.
- **Affected documents:** `commitment-contract-tracking.md` Section 3; `admin-panel.md`; `implementation-readiness.md` IR-08; `notifications.md`; this Decision Log.
- **Effect:** Establishes MVP provider-integration scope and a minimal validity test. Does not invent vendor name, full status enums, or callback-security details.

### D-046 — Documented MVP tariff defaults (Fixed 1%, X=30d, IRR brackets)

- **Date:** 2026-12-04
- **Status:** Confirmed (completed for rates by Decision D-047)
- **Approver:** Product owner (explicit chat decision: Option 2 with specified package)
- **Decision:** Documentation defaults, Admin-overridable before or after go-live: Fixed fee **1.0%** of allocation basis (IRR-converted when applicable), symmetric for both sides; Tiered window **`X` = 30 calendar days**; volume brackets Tier1 **`[0, 5e9]`**, Tier2 **`(5e9, 15e9]`**, Tier3 **`(15e9, 50e9]`**, Tier4 **`(50e9, ∞)`** IRR, consistent with Decision D-043.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md`; `glossary.md`; `implementation-readiness.md`; `prd-mvp.md`; this Decision Log.
- **Amendment (2026-12-24, D-170):** the bracket figures above are superseded by D-170: 100, 500 and 1,000 billion IRR. The Fixed rate, the window and the bracket form (D-043) stand.
- **Effect:** Supplies commercial default Fixed rate, window, and brackets without freezing Admin override. Per-tier rates completed in Decision D-047.

### D-047 — Documented default Tiered fee percentages

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1 with Tier1 1%, Tier2 0.8%, Tier3 0.6%, Tier4 0.4%)
- **Decision:** Documented Admin-overridable default Tiered fee percentages of allocation basis: Tier1 **1.0%**, Tier2 **0.8%**, Tier3 **0.6%**, Tier4 **0.4%**, aligned to the Decision D-046 volume brackets. For MVP, tier “multiplier” means this percentage rate.
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md`; `glossary.md`; `implementation-readiness.md`; `prd-mvp.md`; D-046 status note; this Decision Log.
- **Effect:** Completes the documented Tiered default package with D-046.

### D-048 — Go-live default fee model is Fixed

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** The documented MVP go-live default for the global fee model (Decision D-027) is **Fixed** at the Decision D-046 default **1.0%**. An authorized administrator may switch the platform to **Tiered** at any time (using Decisions D-046 / D-047 defaults unless overridden).
- **Affected documents:** `fees-invoices-payment.md` Section 3; `admin-panel.md`; `glossary.md`; `prd-mvp.md`; this Decision Log.
- **Effect:** Selects the initial active model without removing Tiered configuration or Admin override.

### D-049 — Organizer self-cancel threshold default X = 3

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1 with X = 3)
- **Decision:** Documented default for Decision D-024 threshold `X` is **3**: when an organizer’s cumulative direct post-publication self-cancellations reach 3, the account automatically transitions to `Under Review` and cannot create or publish new opportunities until an authorized administrator reviews and clears it. `X` is Admin-overridable in the Admin Panel.
- **Affected documents:** `opportunity-publishing.md` Section 1; `admin-panel.md` Cancellation; `kyc-eligibility.md`; `glossary.md` Under Review; `state-machines.md` Section 4.12; D-024 log note; this Decision Log.
- **Effect:** Activates the automatic `Under Review` lockout default. Does not invent penalty-score magnitudes or a rolling-window alternative to cumulative counting.

### D-050 — Post-publication self-cancel penalty default −1 point

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1 with −1 point)
- **Decision:** Each organizer post-publication self-cancellation records a documented default of **−1 point** in the user’s penalty/audit ledger. The delta is fully configurable/overridable in the Admin Panel. Comprehensive multi-tier behavioral score rewards/consequences and automated restriction-tier activation from cumulative score remain deferred until the broader scoring system is designed.
- **Affected documents:** `opportunity-publishing.md`; `kyc-eligibility.md`; `admin-panel.md`; `glossary.md`; `state-machines.md` Section 4.12; this Decision Log.
- **Effect:** Supplies the D-024 per-cancel score delta without activating a full behavioral-tier engine. Decision D-049 `Under Review` count remains independent of this point total.

### D-051 — Organizer daily publication limit default = 5

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: default 5 opportunities per platform calendar day)
- **Decision:** The documented default for Decision D-020 is **5** organizer-attributed opportunities transitioning to `Published` per platform calendar day. The limit is configurable in the Admin Panel.
- **Affected documents:** `opportunity-publishing.md` Sections 1 and 4; `admin-panel.md`; `rbac.md` Section 3.2; D-020 log note; this Decision Log.
- **Effect:** Supplies the missing daily quota default without removing Admin override.

### D-052 — Minimum start lead time default = 4 hours

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: default 4 hours)
- **Decision:** The documented default for Decision D-022 minimum start lead time `X` is **4 hours**. The Admin Panel may override this value globally or per category.
- **Affected documents:** `opportunity-publishing.md` Sections 2–4; `admin-panel.md`; D-022 log note; this Decision Log.
- **Effect:** Supplies the missing lead-time default without removing Admin override.

### D-053 — MVP behavioral restriction boundary

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: MVP Behavioral Restriction Boundary)
- **Decision:** MVP in-scope restrictions are (1) unpaid-debt participation/organizer bar (D-017), (2) organizer `Under Review` after default 3 post-publication self-cancels (D-049), (3) −1 point cancellation penalty record only (D-050; no score-engine activation), and (4) manual admin account management/restriction under existing permissions. Out of MVP: comprehensive scoring system, automated score-band restriction tiers, and customer club/loyalty program.
- **Affected documents:** `kyc-eligibility.md` Sections 7–8 and 13; `admin-panel.md`; `implementation-readiness.md`; this Decision Log.
- **Effect:** Closes MVP sanction-engine scope. Does not invent manual-restriction UI workflows beyond existing RBAC/admin capabilities.

### D-054 — Documentation gate + Admin Panel isolation

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 54 documentation gate + Admin Panel separation)
- **Decision:** (1) Documentation completion is a prerequisite for starting implementation. Truncated, incomplete, or ambiguous requirements that affect implementation must be resolved before the documentation gate is complete, via focused one-at-a-time questions prioritizing MVP-necessary requirements. Do not reconstruct missing text from binary files or invent requirements. (2) The Admin Panel must be separate from the main application, use a separate domain, and use a separate database. Users and services operating through the main application must have no access path to the Admin Panel. Document the required separation and access boundaries in architecture/security documentation.
- **Affected documents:** `architecture.md` Section 8.5; `admin-panel.md`; `rbac.md` Section 1.2; `implementation-readiness.md` Section 2.1; this Decision Log.
- **Effect:** Raises the documentation gate bar for implementation-blocking gaps and establishes Admin Panel isolation as an MVP architecture/security constraint. Does not invent IdP realm topology, network ACL catalogs, or recovery of truncated evidence appendices from binaries.

### D-055 — Separate IdP/auth service for Admin Panel

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2)
- **Decision:** The Admin Panel uses a separate identity provider / authentication service entirely, not the main application’s Keycloak deployment. Main-application IdP tokens, sessions, and clients are not accepted by the Admin Panel.
- **Affected documents:** `architecture.md` Section 8.5; `admin-panel.md`; `rbac.md` Section 1.2; this Decision Log.
- **Effect:** Completes auth isolation for Decision D-054. Does not invent the Admin Panel IdP vendor/product beyond “separate from main-app Keycloak.” Dual-account policy settled by Decision D-056.

### D-056 — Forbidden dual main-app trading and Admin Panel identities

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2)
- **Decision:** A natural person holding an active main-application trading identity (organizer or participant) must not receive credentials or an account in the Admin Panel IdP, and vice versa. MVP requires strict identity separation and segregation of duties to prevent conflicts of interest and bypass of controls.
- **Affected documents:** `architecture.md` Section 8.5; `admin-panel.md`; `rbac.md` Section 1.2; this Decision Log.
- **Effect:** Closes dual-identity loopholes across D-054/D-055. Does not invent the operational KYC/HR process for proving natural-person uniqueness beyond requiring provisioning mutual exclusion.

- **Amendment 2026-12-25 (owner instruction "OD-007: Administrative Offboarding and Conflict of Interest"):**
  1. A former administrative operator may become eligible for marketplace and trading activity only when all of these hold: every applicable administrative permission is revoked; all administrative sessions and authorization tokens are invalidated or unusable; the cooling-off period has elapsed; an independent authorized operator has approved conflict-of-interest clearance; and all ordinary identity verification and trading eligibility requirements are met. Elapsed time alone restores nothing. Self-approval is prohibited.
  2. The cooling-off period is a governed platform configuration (validation, versioning, independent approval, publication, audit), initially 24 hours. Its start and the effect of a later change on open cases are deterministic, and no configuration change silently lifts an existing restriction.
  3. The restriction applies to the canonical natural-person identity (D-172), across accounts, login identifiers, organization representative roles, stale sessions and concurrent requests, enforced on the server at every trading eligibility and execution boundary, failing closed. The Super Admin trading prohibition stays.
  4. Appointment, permission changes, revocation, session termination, cooling-off and clearance are recorded with operator, time, policy version and outcome. No retention period is set and nothing is deleted automatically.
  - Item 1 and 2 of the D-056 decision are otherwise unchanged. This amendment activates no trading.

### D-057 — Admin DB = auth/audit/drafts; one-way publish to main config store

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** The Admin DB stores admin authentication/IdP state, panel-specific audit logs, and configuration drafts/approvals only. Main-application services never query or connect to the Admin DB. When configuration (tariffs, FX policies, system parameters) is approved and published via the Admin Panel, it is pushed/synchronized one-way to the main platform configuration store, which runtime services consume directly.
- **Affected documents:** `architecture.md` Section 8.5; `admin-panel.md`; this Decision Log.
- **Effect:** Defines Admin vs main data-plane split for D-054. Does not invent the exact config-store schema or publish transport. Operational supervision data-path settled by Decision D-058. Physical home of the main platform configuration store settled by Decision D-103 (`config-service` / `PG-config`).

### D-058 — One-way Admin → main DB access for operational supervision

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 58 custom Option — Admin direct controlled main-DB access; main has zero Admin DB path)
- **Decision:** The Admin Panel has direct, controlled access to the main platform’s databases (read/write as needed for operational supervision, approvals, and workflows). The main application has strictly zero access or network path to the Admin Panel’s database. This enforces a strict one-way access boundary from the administrative plane into the operational plane, with no reverse access or exposure from the main platform into the Admin DB.
- **Affected documents:** `architecture.md` Section 8.5; `admin-panel.md`; `rbac.md` Section 1.2; this Decision Log.
- **Effect:** Settles the D-057 open question on operational data access. Write mediation settled by Decision D-059. Does not invent connection-pool topology, which Admin backend components hold main-DB credentials, or the network ACL catalog beyond the one-way boundary.

### D-059 — Admin operational writes are service-mediated

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Under Decision D-058’s one-way Admin → main DB boundary, the Admin backend may connect to main-platform databases for **reads** as needed for operational supervision. All operational **writes** (approvals, KYC outcomes, receipt confirmation, interventions, and similar workflows) must call main-platform **admin command APIs / domain services** that enforce state machines, RBAC, and audit. Admin code must not perform raw business-table mutations on the main platform databases.
- **Affected documents:** `architecture.md` Section 8.5; `admin-panel.md`; `rbac.md` Section 1.2; this Decision Log.
- **Effect:** Prevents Admin direct-DB access from bypassing executable domain invariants. Command authentication settled by Decision D-060. Does not invent the admin API catalog or which Admin components hold read-only vs command credentials.

### D-060 — Admin command APIs authenticate via Admin IdP operator tokens

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** The Admin backend authenticates to main-platform admin command APIs using the acting operator’s Admin IdP access token (or equivalent operator claim), presented together with the Admin service client as required by the Admin IdP / API design. Main-platform admin APIs validate **Admin IdP tokens only**, map permissions from Admin RBAC, and audit the operator id. Main-application Keycloak tokens and main-app user sessions are rejected for these APIs.
- **Affected documents:** `architecture.md` Section 8.5; `admin-panel.md`; `rbac.md` Section 1.2; this Decision Log.
- **Effect:** Closes D-059’s command authentication gap while preserving D-055/D-056 isolation. Does not invent Admin IdP vendor product, exact OAuth client topology, token audience/scope names, or the full admin API route catalog.

### D-061 — Competition-local lock aggregate for offer submission

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Offer submission concurrency is enforced inside `competition-service` / `PG-competition` by locking a competition-local row (or equivalent aggregate) keyed by opportunity id for Active competitions. Scoring and ranking remain in the same `PG-competition` transaction. No lock or table access against `PG-opportunity`. Cross-service table access remains prohibited.
- **Affected documents:** `architecture.md` Sections 4.2 and 16; this Decision Log.
- **Effect:** Closes the offer-locking target gap without violating service database boundaries. Does not invent isolation level, exact SQL, or competition-local schema DDL.

### D-062 — Shared Redis authoritative idempotency store

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2 with Redis TTL / fingerprint / conflict rules)
- **Decision:** Platform-wide Redis is the authoritative system of record for idempotency records across offer submission, receipt upload, payment confirmation, and event consumers, with configurable TTL per operation. Same key + same payload fingerprint returns the cached original response; fingerprint mismatches or concurrent executions for the same key are rejected as conflicts.
- **Affected documents:** `architecture.md` Sections 4.3 and 16; `implementation-readiness.md` IR-10; this Decision Log.
- **Effect:** Closes the idempotency store/behavior gap for MVP concurrency contracts. Does not invent key-name conventions, fingerprint algorithm details, or concrete per-operation TTL defaults.

### D-063 — `contract-service` is payment-confirmation SoR

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** `contract-service` / `PG-contract` is the authoritative system of record for payment confirmation. On confirmation it emits `payment.confirmed`; `competition-service` / billing consumers update invoice status eventually consistently. `contract-service` does not write directly to `PG-competition`.
- **Affected documents:** `architecture.md` Sections 2.4, 5.1, and 16; `fees-invoices-payment.md`; this Decision Log.
- **Effect:** Closes the cross-service payment-confirmation persistence gap. Does not invent the full `payment.confirmed` payload schema, consumer retry policy beyond existing idempotency (D-062), or reconciliation UI ownership details already covered by Admin/finance workflows.

### D-064 — `contract-service` owns identity-disclosure decision

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** `contract-service` evaluates the Decision D-017 disclosure predicate (via read checks as needed), persists disclosure-granted state in `PG-contract`, and emits a disclosure event. Subsequent unmasked identity reads authorize against that persisted decision. No multi-service distributed write transaction for disclosure.
- **Affected documents:** `architecture.md` Sections 5.3 and 16; `commitment-contract-tracking.md` Section 5; this Decision Log.
- **Effect:** Closes the disclosure authorization/persistence gap. Does not invent the disclosure event name/payload beyond existing architecture event conventions, nor expand who may see disclosed identity beyond RBAC/counterparty rules.

### D-065 — Additive event schema versioning, per-aggregate order, DLQ, admin replay

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Domain events carry monotonic `schema_version`; producers may only add optional fields within a major compatibility line; consumers ignore unknown fields. Ordering is per `aggregate_id` best-effort (no global total order). Each consumer queue has a DLQ after configured retries. Replay is admin-triggered from audit/outbox or broker retention and must be idempotent under D-062.
- **Affected documents:** `architecture.md` Sections 3.3, 3.4, and 16; `implementation-readiness.md` IR-10; this Decision Log.
- **Effect:** Closes the event versioning/ordering/DLQ/replay policy gap. Does not invent concrete per-event JSON schemas or numeric retry/TTL defaults.

### D-066 — Manual API contract tests in MVP; Pact deferred

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** CI does not require Pact (or equivalent consumer-driven contract tooling) in MVP. MVP contract evidence is documented manual / OpenAPI-based API contract checks. Automated Pact (or equivalent) is deferred until after MVP.
- **Affected documents:** `architecture.md` Sections 9.1, 15.1, and 16; `implementation-readiness.md` IR-11; this Decision Log.
- **Effect:** Resolves the pipeline vs testing-strategy conflict for MVP. Does not invent the manual contract-test checklist contents or post-MVP Pact adoption timeline beyond “after MVP.”

### D-067 — HTTPS health and readiness probes

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** `/health` and `/ready` are served over TLS on the service’s normal TLS listener. Probes use HTTPS (internal CA as required). The baseline plain-HTTP curl health example is non-normative and discarded; plain HTTP is not authorized on deployment networks for probes.
- **Affected documents:** `architecture.md` Sections 9.3, 11.5, and 16; `implementation-readiness.md` IR-11; this Decision Log.
- **Effect:** Resolves the TLS-only vs health-check example conflict. Does not invent certificate distribution mechanics beyond the existing internal-CA / Docker-secrets baseline.

### D-068 — Next.js standalone SSR (not static export) for MVP

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** MVP production frontend is the Next.js Node server (standalone output) with request-time SSR and `next-i18next`. Kong/nginx may reverse-proxy. Static export is not the MVP production mode.
- **Affected documents:** `architecture.md` Sections 13 and 16; `implementation-readiness.md` IR-11; this Decision Log.
- **Effect:** Resolves the SSR vs static-export hosting conflict. Does not invent which individual routes must be dynamic beyond requiring a server runtime capable of SSR, nor SSE auth/reconnect contracts still open in Section 13.

### D-069 — Parameter lock at opportunity start (`Active`) with config-version binding

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2)
- **Decision:** Mutable published opportunity parameters lock when the opportunity transitions to `Active`. At that transition, bind the then-effective configuration version (and domain-owned FX/tariff snapshots as specified by their owners) to the opportunity. Later global configuration changes do not alter that opportunity’s locked values. Decision D-016 currency-at-publication locks remain in force.
- **Affected documents:** `architecture.md` Sections 14.3 and 16; `opportunity-publishing.md` Section 3; `glossary.md`; this Decision Log.
- **Amendment (2026-12-26, TD-021):** an automatic remainder inherits the parent's rule version; see D-225.
- **Effect:** Resolves first-valid-offer vs opportunity-start lock conflicts in favor of Active-start locking. Does not invent the immutable snapshot schema DDL or a post-lock Admin override catalog.

### D-070 — Audit immutable contextual snapshot on write

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Each audit row stores material reconstruction facts and a frozen summary/snapshot of historically material referenced values / configuration version ids as of the action. Live joins may enrich display but must not replace frozen context. Append-only corrections remain new linked rows. Dynamic current-state-only reference propagation is superseded for historically material facts.
- **Affected documents:** `audit-log.md` Sections 4 and 10; `architecture.md` Sections 7.2 and 16; `implementation-readiness.md` IR-09; this Decision Log.
- **Effect:** Closes the historical-integrity conflict. Does not invent the full snapshot field catalog per event type. Audit-viewing roles settled by Decision D-071.

### D-071 — Audit Log access: day-one `super_admin`; explicit `audit:view` / `audit:export`

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 71 custom access model)
- **Decision:** At initial deployment, only built-in `super_admin` has default Audit Log view/search/export. `super_admin` manages custom admin roles and permissions in the Admin Panel RBAC workspace. Built-in role templates remain available, but non-`super_admin` audit access requires explicit need-to-know grants of `audit:view` (read/search) and/or `audit:export` (export, including CSV/JSON as named here). All such visibility/export rights are configured and revocable in the Admin Panel; role-to-permission changes and permission assignments are themselves audited.
- **Affected documents:** `audit-log.md` Sections 6, 9, and 10; `rbac.md` Sections 3.4, 4.1, 5.3, and 6.12; `architecture.md` Sections 2.6, 7.3, and 16; `implementation-readiness.md` IR-09; this Decision Log.
- **Effect:** Reconciles conflicting audit-viewer matrices for MVP. Does not invent field-level redaction catalogs. Coverage scope settled by Decision D-072.

### D-072 — MVP audit coverage = critical actions + sensitive reads

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** MVP Audit Log coverage follows `audit-log.md` critical actions and sensitive reads (business-critical writes, admin interventions, security events, and explicitly identified sensitive reads). The PRD “all read and write operations” requirement is not an MVP instrumentation requirement.
- **Affected documents:** `audit-log.md` Sections 2 and 10; `prd-mvp.md`; `implementation-readiness.md` IR-09; this Decision Log.
- **Effect:** Closes the MVP audit coverage-scope conflict. Does not invent the exhaustive operation-to-event coverage map for every critical action still to be completed as implementation evidence.

### D-073 — E-sign callback shared secret + Redis idempotency

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** E-sign provider callbacks require a configured shared secret (HMAC or header token). Each callback’s provider event id (or equivalent) is idempotent under Decision D-062. Transient outages use provider retry and/or operator/admin replay; no second mark-signed path beyond Decision D-045.
- **Amendment (2026-12-28, D-282):** stays, for the transaction commitment. A transaction is established only by verified signatures, never by a browser redirect or an unverified callback.
- **Amendment (2026-12-28, D-288):** superseded for transaction signing: no provider callback exists. The earlier D-282 note is superseded.
- **Affected documents:** `commitment-contract-tracking.md` Section 3; `implementation-readiness.md` IR-08; this Decision Log.
- **Effect:** Closes callback auth/idempotency for MVP e-sign. Does not invent provider-specific status enums, HMAC algorithm choice beyond “shared secret as supported by the provider,” or numeric retry schedules.

### D-074 — SSE ranking: JWT auth + snapshot resync

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Ranking SSE connections require a valid main-application JWT (query or header as Kong allows). On connect/reconnect the server sends a current ranking snapshot for the authorized opportunity, then incremental events. No long MVP replay buffer; clients resync via snapshot. Ordering follows Decision D-065 per-aggregate rules.
- **Affected documents:** `architecture.md` Section 13; this Decision Log.
- **Effect:** Closes SSE auth/resync for MVP ranking. Does not invent snapshot payload schema fields or Kong-specific JWT-in-query mechanics beyond allowing query or header.

### D-075 — Admin `opportunity:cancel`: day-one `super_admin`; grantable

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Day-one default holder of administrative opportunity cancel/suspend is `super_admin` via `opportunity:cancel` (and suspend-equivalent if modeled separately). Built-in `admin` and custom roles receive it only through explicit Admin Panel RBAC grant. Organizer self-cancel remains Decision D-024 and does not require this permission.
- **Affected documents:** `rbac.md` Sections 3.4, 4.1, 6.6, 8.1, and 14.3; `opportunity-publishing.md` as needed; `implementation-readiness.md` IR-01; this Decision Log.
- **Effect:** Closes non-organizer cancellation default-authority gap. Does not invent a separate suspend permission name if the implementation models suspend under the same grant.

### D-076 — Final KYC decide: day-one `super_admin`; grantable `kyc:decide`

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Day-one default holder of final KYC/eligibility approve or reject is `super_admin` via `kyc:decide`. Built-in `admin` and custom roles receive it only through explicit Admin Panel RBAC grant. Actors without `kyc:decide` may prepare/queue but not finalize. Publication `approver` is not automatically a KYC approver.
- **Affected documents:** `rbac.md` Sections 4.1, 10.3, and 14.3; `kyc-eligibility.md` Sections 2 and 11; `implementation-readiness.md` IR-06; this Decision Log.
- **Effect:** Closes final-KYC-approval assignment for MVP. Does not invent the full KYC document checklist or provider brand selection.

### D-077 — Notification bounded retries then mark failed

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Failed notification provider sends retry with exponential backoff up to a configured max attempts and overall TTL. After exhaustion, mark delivery failed, record for ops/admin, and do not change business state. Deduplicate by stable notification/event id (D-062 where applicable). No automatic channel failover in MVP unless a separate configured send. Delayed/failed delivery does not change business deadlines.
- **Affected documents:** `notifications.md` Sections 7 and 10; `implementation-readiness.md` IR-12; this Decision Log.
- **Effect:** Closes MVP retry/failure/dedupe policy. Does not invent numeric retry/TTL defaults or the full notification schema.

### D-078 — FX hold resolution, 3,000,000 IRR fallback baseline, pin/auto-update

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 78 custom FX hold/fallback rules)
- **Decision:** FX financial hold (no valid aggregated source rate and no active fallback at competition-end fixation) is resolved by `super_admin` with `fx:resolve_hold`. Entered/selected rate is stamped as the competition-end valuation rate; competition-end valuation timestamp is never rewritten. Day-one baseline fallback is **3,000,000 IRR**. When external sources are connected, fallback auto-updates to the arithmetic mean of connected sources unless Admin Panel `lock_rate` / `is_pinned` is checked (pinned manual/`super_admin`-confirmed value). Unhold/fallback changes apply only to pending fixation (D-034). All interventions are audited.
- **Affected documents:** `fx-rate-policy.md` Section 5; `rbac.md` Sections 4.1 and 9.3; `admin-panel.md` FX configuration; `implementation-readiness.md` IR-07; this Decision Log.
- **Effect:** Closes FX hold recovery and fallback baseline/pinning for MVP. Does not invent max discrepancy/age numeric defaults still open under Section 4, nor expand `fx:resolve_hold` beyond `super_admin` as stated.

### D-079 — `Under Review` clearance: day-one `super_admin`; `organizer:clear_under_review`

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 79 custom clearance model)
- **Decision:** Day-one clearance of organizer `Under Review` (D-049 / X=3) is held by `super_admin`. Legacy generic “admin clears” means `super_admin` by default. Grantable permission `organizer:clear_under_review` may be given to built-in `admin` or custom roles only by explicit `super_admin` grant; decoupled from `kyc:decide`. Clearance requires mandatory Admin Panel justification and Audit Log entry (`actor_id`, `target_organizer_id`, timestamp, justification). Clearance restores active status but does not automatically reset the cumulative self-cancel counter unless a separate explicit administrative reset is performed.
- **Affected documents:** `rbac.md` Sections 4.1 and 8.1; `opportunity-publishing.md`; `kyc-eligibility.md`; `admin-panel.md`; `notifications.md` as needed; this Decision Log.
- **Effect:** Closes Under Review clearance authority. Counter-reset settled separately by Decision D-081.

### D-080 — Critical notifications bypass quiet hours

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Quiet hours apply only to non-critical notifications. Critical transactional notices (including post-publication cancel, reserve invite, fee/debt, disclosure-ready, and security/auth) send immediately regardless of quiet hours. Critical vs non-critical is Admin-configurable with those named classes defaulting to critical.
- **Affected documents:** `notifications.md` Sections 7 and 10; this Decision Log.
- **Effect:** Closes critical vs quiet-hours interaction for MVP. Does not invent quiet-hour window defaults or timezone beyond Admin configuration.

### D-081 — Self-cancel counter reset + authoritative Permission Catalog

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 81 custom counter-reset + catalog standard)
- **Decision:** (1) Day-one exclusive authority to reset an organizer’s cumulative post-publication self-cancel counter is `super_admin` via distinct permission `organizer:reset_self_cancel_count`, decoupled from `organizer:clear_under_review` (neither implies the other; reset does not clear `Under Review`). Reset requires mandatory Admin Panel justification and audit event `organizer.counter_reset` (actor, target organizer, previous count, new count 0, justification, timestamp). (2) Maintain an authoritative Permission Catalog in `rbac.md` Section 15 (not a new official filename under D-002) listing each granular permission’s key, description/scope, day-one default and grantability, linked actions/prerequisites, and mandatory audit event types; update the catalog whenever a new granular permission is confirmed.
- **Affected documents:** `rbac.md` Sections 4.1, 8.1, and 15; `opportunity-publishing.md`; `admin-panel.md`; this Decision Log.
- **Effect:** Closes counter-reset authority and establishes the catalog maintenance standard. Catalog initially includes `audit:view`, `audit:export`, `opportunity:cancel`, `payment:confirm`, `kyc:decide`, `fx:resolve_hold`, `organizer:clear_under_review`, and `organizer:reset_self_cancel_count`.

### D-082 — PostgreSQL row lease for persisted jobs

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Persisted jobs (competition-end, reserve-expiry) are claimed via a transactional PostgreSQL row lease/lock (`FOR UPDATE SKIP LOCKED` or equivalent lease owner/expiry columns). Only the lease holder executes the job; leases renew while running and expire for recovery. Jobs remain idempotent under D-062 and domain rules.
- **Affected documents:** `architecture.md` Section 4.4; this Decision Log.
- **Effect:** Closes worker duplicate-execution coordination for MVP scheduled jobs. Does not invent numeric lease TTL defaults or the full job-schema DDL.

### D-083 — Audit fail-closed for covered mutations

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Mutating operations that require an Audit Log entry under Decision D-072 must not complete if the audit record cannot be durably accepted (or reliably outboxed to audit-service). Non-sensitive read-only paths may proceed. Ops must be alerted on audit unavailability.
- **Affected documents:** `audit-log.md` Sections 8 and 10; `architecture.md` as needed; `implementation-readiness.md` IR-09; this Decision Log.
- **Effect:** Closes audit availability failure policy for MVP **covered mutations**. Does not invent the exact outbox/ack protocol beyond durable accept or reliable outbox, nor expand D-072 coverage. Sensitive-read/export fail-closed and capture-before-release settled separately by Decision D-117 (D-083 text for mutations is preserved).

### D-084 — Flyway for all service database migrations

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** All MVP services use Flyway versioned migrations. Liquibase is not the MVP migration tool.
- **Affected documents:** `architecture.md` Section 15.2; `implementation-readiness.md` IR-11 as needed; this Decision Log.
- **Effect:** Selects the migration toolchain for scaffolding and CI. Does not invent the supported-version window or cross-service migration coordination protocol.

### D-085 — Playwright for stage E2E

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** MVP stage E2E tests use Playwright. Cypress is not the MVP E2E tool.
- **Affected documents:** `architecture.md` Section 15.1; this Decision Log.
- **Effect:** Selects the browser E2E toolchain. Does not invent the E2E scenario catalog or whether API-only non-browser tests are also required beyond existing integration/E2E descriptions.

### D-086 — MinIO as MVP object store (S3 API)

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** MVP deploys MinIO as the S3-compatible object store for private encrypted buckets in the documented environments. External AWS S3 may be a later deployment option without changing the S3 API contract.
- **Affected documents:** `architecture.md` Section 6 (technology baseline) and topology references; this Decision Log.
- **Effect:** Selects the object-storage product for MVP. Does not invent bucket naming, lifecycle/retention for KYC vs receipts, or encryption key management beyond the existing encrypted private-bucket requirement.

### D-087 — k6 for MVP load tests

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** MVP load tests (concurrent offers / ranking) use k6. Gatling is not the MVP load-test tool.
- **Affected documents:** `architecture.md` Section 15.1; this Decision Log.
- **Effect:** Selects the load-test toolchain. Does not invent numerical throughput/latency acceptance thresholds (still absent from the population estimate).

### D-088 — Trivy as required container-image scan gate

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** PR CI container-image scanning uses Trivy as the required gate. Snyk may still appear for other security scanning named in the testing strategy but is not the mandatory image-scan gate.
- **Affected documents:** `architecture.md` Sections 9.1 and 15.1; this Decision Log.
- **Effect:** Selects the blocking image-scan tool. Does not invent severity fail thresholds or Snyk license assumptions.

### D-089 — Strip truncated architecture §16 fragment; non-blocking gate

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 89 custom truncation remediation)
- **Decision:** Remove the truncated “Complete…” trailing fragment from `architecture.md` Section 16 with no speculative reconstruction (D-054). Classify that truncation as non-blocking for the documentation gate so MVP may proceed on decisions already codified (including D-061–D-088). Any later-discovered executable gap that may have been in the excised fragment must be escalated as a new Decision Log entry—not assumed.
- **Affected documents:** `architecture.md` status and Section 16; `implementation-readiness.md` IR-11 as needed; this Decision Log.
- **Effect:** Clears the Section 16 truncation as a documentation-gate blocker without inventing missing text.

### D-090 — `financial_admin` is legacy synonym for `finance`

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** `finance` is the canonical RBAC financial-operations role. `financial_admin` is a legacy synonym/display-migration label mapping to `finance` capabilities. Mapping does not invent extra `payment:confirm` grants beyond Decision D-005 (built-in `finance` and `super_admin` hold it; custom roles need explicit grant).
- **Affected documents:** `rbac.md` Section 5.2; `prd-mvp.md` as needed; `implementation-readiness.md` IR-01; this Decision Log.
- **Effect:** Closes the PRD vs RBAC financial role-label conflict without silent confirmation expansion.

### D-091 — Global truncation remediation; non-blocking documentation gate

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 91 global truncation policy)
- **Decision:** Extending Decision D-089, any truncated/incomplete trailing sentence or dangling fragment across canonical baseline Markdown documents—including `notifications.md` Section 10 / IR-12 and similar occurrences (e.g. `prd-mvp.md`, `fees-invoices-payment.md` evidence tails)—must be explicitly excised/removed. No synthetic reconstruction or binary extraction (D-054). Such truncations are **non-blocking**; the documentation completion gate is cleared with respect to these truncations so MVP engineering may proceed on ratified Markdown and Decision Log entries (including D-061–D-090 as applicable). If an executable rule was omitted because truncated content was removed, it must not be guessed during coding; escalate via a new Decision Log entry before proceeding.
- **Affected documents:** `documentation-governance.md` (this entry); `notifications.md`; `prd-mvp.md`; `fees-invoices-payment.md`; `architecture.md` (cross-ref D-089); `implementation-readiness.md` IR-11/IR-12; `admin-panel.md` / `audit-log.md` notes as needed; this Decision Log.
- **Effect:** Globalizes truncation remediation and clears truncation as a documentation-gate blocker. Does not by itself invent remaining Admin-config defaults, full event/API payload schemas, or waive the need for Decision Log escalation of newly discovered executable gaps. Phase 3 coding authorization settled separately by Decision D-092 (not authorized yet).

### D-092 — Stay in Phase 2; Linux + GitHub target; no Phase 3 coding yet

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 92 Phase 2 continuation)
- **Decision:** Phase 3 application business-logic coding is **not authorized**. Work remains in **Phase 2** until remaining necessary, non-duplicate documentation artifacts are generated/consolidated and the documentation gate is cleared. Focus on genuinely required missing technical specifications and open items (e.g. notification matrices, FX threshold policies, operational runbooks) without duplicating canonical baselines. Implementation target: **standalone Linux server**; VCS: **GitHub**. Continue resolving open documentation gaps **one at a time** before gating Phase 3 coding.
- **Affected documents:** `architecture.md` Section 11.1; `implementation-readiness.md` Section 2.1 / gate notes; this Decision Log.
- **Effect:** Keeps Phase 2 active after D-091 truncation clearance. Operational runbook artifact authorized separately by Decision D-098.

### D-093 — FX max age 15 minutes; max relative discrepancy 1.0%

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 93 FX threshold defaults)
- **Decision:** Documented MVP defaults for fee FX validity at competition-end fixation: maximum valid rate age **15 minutes**; maximum relative discrepancy among active reporting sources **1.0%**. Both Admin-overridable in the Admin Panel without redeployment. Rates older than the configured age or sets exceeding the discrepancy threshold are invalid for automated fee fixation and trigger hold/fallback/alert workflows.
- **Affected documents:** `fx-rate-policy.md` Section 4; `admin-panel.md` FX configuration; `implementation-readiness.md` IR-07; this Decision Log.
- **Effect:** Closes the numeric age/discrepancy default gap for IR-07. Discrepancy formula settled by Decision D-099. Does not invent provider brands or collection-interval defaults.

### D-094 — Notification retry defaults: 5 attempts / 24h TTL

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Under Decision D-077, documented MVP defaults are maximum **5** provider send attempts and overall delivery TTL **24 hours**, both Admin-overridable. After exhaustion, mark failed without changing business state.
- **Affected documents:** `notifications.md` Sections 7 and 10; `admin-panel.md` as needed; `implementation-readiness.md` IR-12; this Decision Log.
- **Effect:** Closes numeric retry/TTL defaults. Does not invent the exponential backoff interval schedule or full notification record schema.

### D-095 — Critical notifications default to in-app + email; SMS optional

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Critical transactional notification classes (D-080) default to in-app and email. SMS is Admin-configurable per template/class and off by default (Admin may enable, including for security/auth). Eligibility/masking rules still apply. Web Push is not a default critical channel.
- **Affected documents:** `notifications.md` Sections 3 and 10; `admin-panel.md` as needed; `implementation-readiness.md` IR-12; this Decision Log.
- **Effect:** Closes default channel set for critical classes. Does not invent full per-event recipient/template text matrices.

### D-096 — No opt-out for critical notifications

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Recipients cannot opt out of critical transactional notification classes (D-080). In-app critical notices always deliver to eligible accounts. Non-critical email/SMS may honor Admin-enabled preference/opt-out where offered.
- **Affected documents:** `notifications.md` Sections 3 and 10; this Decision Log.
- **Effect:** Closes critical vs non-critical opt-out policy. Does not invent the full preference UI or non-critical preference taxonomy.

### D-097 — Persian-only notifications in MVP

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2)
- **Decision:** All MVP notifications are sent in Persian. English/other notification templates and recipient language preference for notifications are deferred post-MVP.
- **Amendment (2026-12-26, OD-037):** identity, remainder and maintenance notices are in Persian or English by the user's selected language; see D-230.
- **Affected documents:** `notifications.md` Sections 3 and 10; this Decision Log.
- **Effect:** Closes localization fallback for MVP notifications. Does not change UI bilingual presentation owned by architecture/frontend (D-068 / next-i18next) outside notification message bodies.

### D-098 — `operations-runbooks.md` required for Phase 2 gate

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 98 Option 1 new file)
- **Decision:** Authorize `Docs/operations-runbooks.md` as a controlled D-002 artifact. Scope is the minimum MVP runbook set for standalone Linux + GitHub: (1) host bootstrap & Compose bring-up (TLS health D-067, Next.js SSR D-068); (2) backup & restore meeting architecture RPO/RTO; (3) incident runbooks for audit fail-closed (D-083), FX hold (D-078/D-093), notification outage (D-077/D-095); (4) GitHub Actions stage→prod promotion with Flyway (D-084). No duplication of domain business rules. Completion of this artifact is required before Phase 2→Phase 3 coding authorization.
- **Affected documents:** `operations-runbooks.md` (created); `documentation-governance.md` ownership + D-002 amendment; `architecture.md`; `implementation-readiness.md`; this Decision Log.
- **Effect:** Adds the runbook gate artifact and initial bounded content. Does not authorize Phase 3 coding by itself (D-092).

### D-099 — FX discrepancy = (max − min) / mid among age-valid sources

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** Relative FX source discrepancy among age-valid rates at fixation is `(max − min) / ((max + min) / 2)`. Exceeding the configured threshold (D-093 default 1.0%) invalidates automated fee fixation. Fewer than two age-valid sources uses outage/fallback policy, not a fabricated single-source discrepancy pass.
- **Affected documents:** `fx-rate-policy.md` Section 4; `operations-runbooks.md` FX incident notes as needed; `implementation-readiness.md` IR-07; this Decision Log.
- **Effect:** Closes the D-093 formula gap. Does not change aggregation selection (D-037) or hold resolution (D-078).

### D-100 — Audit retention clock starts at event `timestamp`

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1)
- **Decision:** The one-year Audit Log retention clock starts at each record’s `timestamp` (action time). Correction rows are new records with their own clocks and do not reset the original row’s clock. Automatic deletion at expiry is still not established.
- **Affected documents:** `audit-log.md` Section 5; this Decision Log.
- **Effect:** Closes retention clock-start. Archival policy settled by Decision D-101.

### D-101 — Audit cold archive after one year; no hard-delete in MVP

- **Date:** 2026-12-04
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 101 Option 1 cold archive)
- **Decision:** After the one-year retention clock (D-100), audit records move to an immutable encrypted cold/archive tier. No hard-delete in MVP. Archive access limited to `audit:view` / `audit:export` via Admin retrieval workflows. Splunk and secondary sinks must uphold the same minimum retention baseline.
- **Affected documents:** `audit-log.md` Section 5; `operations-runbooks.md` as needed; this Decision Log.
- **Effect:** Closes MVP audit end-of-life policy. Does not invent investigation-hold extensions, export-file retention, or the exact archive product SKU.

### D-102 — Data models and user journeys required (logical-first schemas)

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 102 Option 2)
- **Decision:** Authoritative **data models** and **end-to-end user journeys** are mandatory Phase 2 documentation-gate artifacts before any Phase 3 application coding. Authorize `Docs/data-models.md` and `Docs/user-journeys.md` as controlled D-002 filenames. Schemas are **logical-first**: entities, field lists, PK/FK within service boundaries, uniqueness/invariants, and isolation rules (including Admin DB vs main-plane DBs under D-054–D-060) must be ratified in `data-models.md`; physical DDL nuances may be deferred to Flyway (D-084) in Phase 3 only where the logical model is already ratified. Journeys in `user-journeys.md` must cover primary organizer/participant/admin paths plus critical edge paths, tracing only from ratified owners—no invented transitions. Neither artifact invents unsettled business rules; gaps escalate via the Decision Log. List A product decisions may proceed in parallel while these artifacts are completed. Completion of both artifacts is required before Phase 2→Phase 3 coding authorization, together with prior gate dependencies (including D-098). This decision does **not** by itself authorize Phase 3 coding (D-092 remains in force).
- **Affected documents:** `data-models.md` (created); `user-journeys.md` (created); `documentation-governance.md` ownership + D-002 amendment; `architecture.md`; `implementation-readiness.md`; this Decision Log.
- **Effect:** Raises the documentation gate to require logical data models and deterministic journeys before coding. Does not invent entity columns, API payloads, or journey steps beyond ratified Docs/Decision Log content.

### D-103 — Dedicated `config-service` / `PG-config` as main platform configuration store

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 103 Option 1)
- **Decision:** The main platform configuration store under Decision D-057 is a **dedicated main-plane database `PG-config`**, owned by a thin **`config-service`**. After Admin approval, configuration publish is **one-way** into `PG-config` via `config-service` (not into Admin DB as live runtime, and not by inventing per-consumer replicated SoRs). `PG-config` is the **authoritative runtime SoR** for published tariffs, FX policies, system parameters, and other Admin-managed settings consumed by main-plane services. Main-application services **never** connect to the Admin DB and **must not** take cross-service foreign keys into `PG-config`; they obtain published configuration through `config-service` (synchronous API and/or event-derived local read models—consumer access pattern may be refined by a follow-on decision without moving the SoR). Admin Panel must not treat drafts as live runtime settings. This adds a seventh main-plane service/database boundary alongside identity, opportunity, competition (with billing), contract, notification, and audit; it does **not** separate competition from billing or weaken D-054–D-060.
- **Affected documents:** `architecture.md` Section 2; `data-models.md`; `admin-panel.md`; `implementation-readiness.md`; this Decision Log.
- **Effect:** Closes the physical home of the main platform configuration store. Does not invent the full configuration key catalog, draft/approval field schemas, or the mandatory consumer caching/TTL policy. Consumer access pattern settled by Decision D-104.

### D-104 — Config consumption: API + event-derived local read models

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 104 Option 2)
- **Decision:** Other main-plane services consume published configuration using **both** (1) the `config-service` **synchronous API** (authoritative on-demand read / resync) and (2) **event-derived local read models** refreshed when `config-service` emits publish/change events (outbox → RabbitMQ). `PG-config` remains the sole authoritative runtime SoR. Local read-model copies are **not** writable configuration SoRs, must not accept Admin or peer writes as configuration authority, and must be correctable by API resync after missed events, replay, or startup. Cross-service foreign keys into `PG-config` remain prohibited. In-process memory cache is allowed as a performance layer subordinate to API/read-model rules; it does not create a third SoR. Exact cache TTL and mandatory resync intervals are Admin-configurable or implementation defaults only where not yet decided—do not invent a binding TTL here.
- **Affected documents:** `architecture.md` Section 2.7 / 2.8; `data-models.md` Section 6; this Decision Log.
- **Effect:** Closes the D-103 consumer access-pattern gap. Does not invent the full `config.published` payload schema or per-service which keys each consumer materializes.

### D-105 — Offer durable model: head row + immutable version rows

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 105 Option 1)
- **Decision:** In `PG-competition`, durable offers use an **`offer` head** plus **`offer_version` history**. `offer` has PK `offer_id` and enforces **at most one active offer per `(opportunity_id, participant_party_id)`** (opaque party id; no FK to `PG-identity`). `offer_version` has PK `offer_version_id`, FK to `offer_id`, monotonic `version_no` per offer, and stores immutable historical versions (price, quantity, and other version-scoped attributes required by `competition-rules.md`). A permitted amendment inserts a new `offer_version` and updates the head’s active-version pointer (or equivalent “current competing version” reference); earlier versions remain history and are not independently competing offers. Withdrawal/invalidation updates head/version status per competition rules without deleting history. Ranking/scoring operate on the **current active version** of each active offer. This maps glossary/competition one-active-offer and revision rules; it does not change validation, step grids, or scoring equations.
- **Affected documents:** `data-models.md` Section 4; `competition-rules.md` (cross-reference only); `user-journeys.md` J2 as needed; this Decision Log.
- **Effect:** Closes the offer-version identity gap for logical models. Does not invent ranking snapshot table DDL, anonymous alias storage details, or full offer status enum beyond what competition-rules already require. Ranking materialization settled by Decision D-106.

### D-106 — Materialized `ranking_entry` in `PG-competition`

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 106 Option 2)
- **Decision:** Ranking/score results for an opportunity are durably held in a materialized **`ranking_entry`** table in `PG-competition`. Rows are **upserted in the same PostgreSQL transaction** as offer scoring/ranking (D-061), keyed for the opportunity’s current ranking set (including rank position, score / score components as required by `competition-rules.md`, anonymous public alias for pre-disclosure presentation, and references to `offer_id` / current `offer_version_id`). `ranking_entry` is the durable SoR for the **last computed ranking** used by SSE snapshots (D-074) and by allocation reads inside this service. It is not a second scoring formula authority—equations remain in `competition-rules.md`. Withdrawal/invalidation must update or remove the affected entry in the same transactional rules as re-ranking. Append-only full ranking history snapshots are **not** required for MVP. Redis/memory may buffer SSE fan-out but must not replace `ranking_entry` as the durable ranking SoR.
- **Affected documents:** `data-models.md` Section 4; `architecture.md` as needed for D-061/D-074 alignment; `user-journeys.md` J2; this Decision Log.
- **Effect:** Closes ranking materialization shape for logical models. Does not invent alias-generation algorithm details, exact score-component column list, or incremental SSE event payload fields beyond D-074.

### D-107 — Audit record minimal linkage fields

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 107 Option 1)
- **Decision:** Every `PG-audit` `audit_record` includes the baseline eight attributes (`timestamp`, `actor_id`, `role`, `action`, `target_resource_id`, `ip_address`, `status`, `justification`) plus this **minimal linkage set**: `audit_id` (PK); `correction_of_audit_id` (nullable reference to the prior audit row when this row is a correction under D-070); `config_version_id` (nullable; published config version from `PG-config` when material to the action); `correlation_event_id` (nullable; related domain `event_id` when known). Material change context and historically required facts live in the D-070 **frozen snapshot** payload—**no** mandatory structured `before`/`after` column pair. `aggregate_id` and a distinct `ingestion_timestamp` are **not** mandatory first-class columns under this decision (may appear inside the snapshot or be added later by decision). Automated actors and missing IP representation remain as documented open validation rules where still unspecified—do not invent sentinel values here beyond allowing null/`ip_address` absence when unavailable if already permitted by owners.
- **Affected documents:** `audit-log.md` Section 3; `data-models.md` Section 8; this Decision Log.
- **Effect:** Closes audit identity/correction/config/event linkage for logical models. Does not invent snapshot JSON schema, action enum catalog, or payload size limits.

### D-108 — Allocation rows: per selected offer/share with optional sequence

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 108 Option 1)
- **Decision:** In `PG-competition`, each selected allocation share is a durable **`allocation`** row with PK `allocation_id`. Uniqueness is **`(opportunity_id, offer_id)`** when one share per offer suffices; when divisible/sequential rules assign **multiple shares** to the same offer over time, uniqueness is **`(opportunity_id, offer_id, allocation_seq)`** with monotonic `allocation_seq` per offer within the opportunity. Each row stores accepted quantity, unit price (or equivalent amount inputs required by fees/volume rules), opaque participant party id, rank-at-selection (as needed), and lifecycle status for provisional/final/released paths under commitment-contract and reserve progression (D-039). Opaque correlation only—**no** FKs to `PG-opportunity`, `PG-identity`, or `PG-contract`. Invoice creation for a share occurs in the **same** `PG-competition` transaction as the allocation row (`architecture.md`). Reserve replacement creates/releases allocation rows per business rules without deleting offer/`offer_version` history (D-105). Platform commitments in `PG-contract` correlate by `allocation_id` (opaque), not by cross-DB FK.
- **Affected documents:** `data-models.md` Section 4 and Section 5; `user-journeys.md` J3/J6 as needed; this Decision Log.
- **Effect:** Closes allocation durable identity/multiplicity. Does not invent the full allocation status enum or fee-line column list beyond owners. Invoice cardinality settled by Decision D-109.

### D-109 — Invoice cardinality: one invoice per allocation × liable party

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 109 Option 1)
- **Decision:** MVP platform-fee invoices in `PG-competition` are **strictly 1:1 per liable party on an allocation**—uniqueness **`(allocation_id, liable_party_id)`** (exactly one invoice row per pair). This applies Option 1’s “no open-ended 1:N invoices” together with the already ratified rule that organizer and winning participant each have a **separate** invoice for an allocation (`fees-invoices-payment.md` §2). Each such invoice is created in the **same** PostgreSQL transaction as its `allocation` row. Payment-confirmation SoR remains in `PG-contract` (D-063); invoice paid/confirmed status updates eventually from `payment.confirmed` (and related) events. Extra invoices for the same `(allocation_id, liable_party_id)` (penalties/adjustments/etc.) are **not** MVP without a new Decision Log amendment—do not silently widen to 1:N.
- **Amendment (2026-12-28, D-282, TD-040):** the cardinality stands. The timing changes: a waiting obligation is written in the allocation transaction, and the invoice is created in the transaction that establishes the transaction.
- **Affected documents:** `data-models.md` Section 4.5; `fees-invoices-payment.md` Section 2; `user-journeys.md` J3/J5; this Decision Log.
- **Effect:** Closes invoice multiplicity for MVP without contradicting per-side fee liability. Does not invent full invoice status enum, line-item schema, or FX stamp column layout beyond existing FX decisions. Payment-confirmation linkage settled by Decision D-110.

### D-110 — Payment confirmation links by opaque `invoice_id`

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 110 Option 1)
- **Decision:** In `PG-contract`, each authoritative **`payment_confirmation`** row (D-063 SoR, D-005 authorization) references the fee invoice being confirmed by opaque **`invoice_id`** (no FK into `PG-competition`). The row may denormalize `allocation_id` and `liable_party_id` for audit/reconstruction. At most **one successful confirmation** per `invoice_id`. On success, `contract-service` emits `payment.confirmed` including at least `invoice_id` (and the denormalized allocation/party ids when present) so `competition-service` can update that invoice’s billing status eventually consistently. Confirming one party’s invoice does not confirm the counterparty’s invoice (fees §2 / D-109). Organizer/participant cannot confirm their own payment (D-005).
- **Affected documents:** `data-models.md` Sections 4.5 and 5.4; `architecture.md` D-063 notes; `fees-invoices-payment.md` as needed; `user-journeys.md` J5; this Decision Log.
- **Effect:** Closes confirmation↔invoice linkage. Does not invent receipt-upload schema, full confirmation status enum, or `payment.confirmed` optional field catalog beyond the minimum ids above. Commitment cardinality settled by Decision D-111.

### D-111 — One platform commitment aggregate per `allocation_id`

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 111 Option 1)
- **Decision:** In `PG-contract`, there is **exactly one** platform **`commitment`** aggregate per opaque **`allocation_id`** (`allocation_id` unique on commitment). Party-specific signature obligations and evidence are stored as **child rows or structured fields under that commitment** (not separate commitment heads per signing party). Disclosure grant (D-064 / D-017) remains per allocation and attaches to this commitment/allocation. Reserve replacement releasing an allocation ends or supersedes that commitment path per commitment-contract-tracking rules without requiring a second concurrent active commitment for the same `allocation_id`. No cross-DB FK to `PG-competition`.
- **Amendment (2026-12-28, D-282):** stays: one transaction commitment per allocation, signed by the organizer and that winner on the same document version. Each allocation is independent of the others.
- **Amendment (2026-12-28, D-288):** superseded in its signature tracks: no transaction commitment is signed. The earlier D-282 note is superseded.
- **Affected documents:** `data-models.md` Section 5; `commitment-contract-tracking.md` as needed; `user-journeys.md` J4/J6; this Decision Log.
- **Effect:** Closes commitment↔allocation cardinality. Does not invent full commitment status enum or signature-evidence column list beyond D-045/D-073. Disclosure-grant key shape settled by Decision D-112.

### D-112 — `disclosure_grant`: surrogate PK + unique `allocation_id`

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 112 Option 2)
- **Decision:** In `PG-contract`, `disclosure_grant` uses surrogate PK **`disclosure_grant_id`** and **unique** opaque **`allocation_id`** (at most one grant per allocation). May store `commitment_id` FK within `PG-contract` for convenience. Grant is **insert-once / immutable** after successful D-017 evaluation (D-064); corrections or exceptional revocation require an explicit later Decision—do not silently mutate a granted row into “ungranted.” Events/audit may correlate using `disclosure_grant_id` and/or `allocation_id`.
- **Affected documents:** `data-models.md` Section 5.3; `commitment-contract-tracking.md` / architecture D-064 notes as needed; `user-journeys.md` J4; this Decision Log.
- **Effect:** Closes disclosure-grant key shape. Does not invent full grant payload fields or notification text on disclose. Anonymous-alias scope settled by Decision D-113.

### D-113 — `anonymous_alias` stable per opportunity × participant

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 113 Option 1)
- **Decision:** Pre-disclosure public ranking presentation uses **`anonymous_alias`** that is **stable per `(opportunity_id, participant_party_id)`**. The alias is assigned on first valid offer (or first `ranking_entry` materialization for that party in the opportunity, whichever first persists it) and **reused** for all offer versions and ranking updates for that party in that opportunity until disclosure rules permit identity reveal. It must **not** be the internal account id. It is **not** reused as a global alias across opportunities (no cross-opportunity linkability by design). Regenerating an alias mid-opportunity requires an explicit later Decision. Exact display format/entropy algorithm may be implementation-defined provided it is non-identifying and collision-resistant within an opportunity; escalate only if a branded/fixed format is required.
- **Affected documents:** `data-models.md` Section 4.3; `competition-rules.md` visibility notes; `glossary.md` `anonymous_alias`; `user-journeys.md` J2; this Decision Log.
- **Effect:** Closes alias scope/stability for ranking. Does not invent a mandatory string format template. Identity party split settled by Decision D-114.

### D-114 — `PG-identity` party split: account, organization, membership, representative

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 114 Option 1)
- **Decision:** Durable MVP identity entities in `PG-identity` are: **`user_account`** (authentication / login principal, synced with main-app Keycloak as architecture requires); **`organization`** (legal-entity trading party); **`organization_membership`** (links `user_account` to `organization`); **`representative_authority`** (authorized representative verification and change-request state for a legal entity—**one active verified representative per company in v1** per `kyc-eligibility.md`). **Natural-person trading party** = the `user_account` acting as party. **Legal-entity trading party** = the `organization` (opaque `organization_id` used as `participant_party_id` / organizer party id in other services). Downstream services continue to store **opaque party ids only** (no FK to `PG-identity`). KYC/verification records attach to the appropriate party. Does not weaken D-056 mutual exclusion with Admin IdP. Exact natural-person party id exposure settled by Decision D-115 (`user_account_id`).
- **Affected documents:** `data-models.md` Section 2; `kyc-eligibility.md` as needed; this Decision Log.
- **Effect:** Closes the KYC organization/membership/representative table-split gap at logical level. Does not invent document-checklist fields, foreign-user subtype tables, or membership role taxonomies beyond v1 single active representative. Natural-person party id settled by Decision D-115. Remaining durable field closures for `data-models.md` gate completion settled by Decision D-116. **Party-id value superseded by D-172.**

### D-115 — Natural-person party id is `user_account_id`

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 115 Option 1, affirmed in batch authorization for data-model completion)
- **Decision:** For natural-person trading parties, downstream opaque `participant_party_id` / organizer party id values **are the `user_account_id`**. No separate person-party table is required in MVP. Legal-entity parties continue to use `organization_id` (D-114). Other services store opaque UUIDs only—no FK to `PG-identity`.
- **Affected documents:** `data-models.md` Section 2; `kyc-eligibility.md` as needed; this Decision Log.
- **Effect:** Closes the D-114 physical party-id choice for natural persons. **Superseded by D-172:** the party id is the generated `trading_party_id`.

### D-116 — Adopt Cursor proposals for remaining `data-models.md` durable-shape gaps

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit authorization to adopt Cursor proposals for remaining data-model gaps, subject to D-054–D-060, D-103–D-115, and no cross-DB FKs)
- **Decision:** The following Cursor proposals are ratified for MVP durable shape in `data-models.md` (Flyway implements them; domain Docs remain authoritative for business meaning):
  1. **Config cache:** Consumer in-process cache TTL default **60 seconds**, Admin-overridable via published config; mandatory `config-service` API resync on service startup and on `config.published` (D-104); local PG read-model copies remain non-authoritative.
  2. **`ranking_entry` scores:** Persist `score_total`, `score_price`, `score_quantity` as exact decimals plus optional `score_components_json` for additive detail; equations remain `competition-rules.md` §10. Alias display string is implementation-defined non-identifying token, unique per opportunity (D-113).
  3. **`opportunity_participant_alias`:** Required helper table unique on `(opportunity_id, participant_party_id)` storing the stable alias.
  4. **Audit snapshot:** `frozen_snapshot` JSONB; automated actors use a dedicated system actor sentinel UUID documented in identity/config; `ip_address` NULL when unavailable; `action` is a stable string code (catalog evolves in app/`audit-log.md`, not a DB enum migration per action).
  5. **Allocation status:** `provisional` | `finalized` | `released` | `superseded` (reserve/expiry paths use `released` / `superseded` per commitment-contract rules).
  6. **Invoice status:** `issued` | `debt_posted` | `partially_paid` | `settled` | `voided` (partial label does not clear debt—fees §10; settlement only via D-005/D-110).
  7. **`published_config_entry.value`:** JSONB document per setting key; Admin setting-key catalog remains owned by `admin-panel.md` / domain Docs (not hard-coded as columns here).
  8. **Admin IdP state:** Prefer **IdP-native** storage; Admin DB does not host a parallel password/user SoR beyond IdP-required artifacts; panel audit + config drafts/approvals remain as D-057.
  9. **KYC documents:** `verification_case` + `verification_document` metadata (MinIO object keys); checklist item codes come from published config—not one DB column per checklist item. No separate foreign-user subtype tables in MVP—use attributes/flags on account/organization + verification_case.
  10. **Notification preferences:** `notification_preference` only for **non-critical** channel opt-out/enablement when Admin enables preferences (D-096); critical classes ignore preferences.
  11. **Shared patterns:** Standard `outbox_message` and `scheduled_job` column sets as specified in `data-models.md` §0 (including D-082 lease columns on jobs).
  12. **Fee FX:** Persist fixation fields on each `invoice` row (rate, source/fallback marker, fixation timestamp) per D-034/D-078/D-093—not a separate cross-allocation FX table required for MVP.
- **Affected documents:** `data-models.md` (complete authoritative rewrite); cross-refs in domain Docs as needed; `implementation-readiness.md`; this Decision Log.
- **Effect:** Clears remaining inventable durable-shape blockers for the D-102 data-models gate artifact. Does not authorize Phase 3 coding (D-092). Does not invent full Admin setting-key lists, notification template bodies, or per-event OpenAPI payloads.

### D-117 — Sensitive reads/exports fail-closed; durable audit before release

- **Date:** 2026-12-05
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Decision 117 Option 1)
- **Decision:** Explicitly extends fail-closed durable-audit policy to **sensitive reads** and **sensitive exports** that require auditing under Decision D-072. After authorization succeeds, the required audit event must be **durably accepted** (by `audit-service` / `PG-audit`) **or** persisted via the architecture’s **reliable outbox** **before** any sensitive response content is released to the requester—including the first byte of a streamed/download response. In-memory queues, attempted sends, or unacknowledged async publication are insufficient. If durable capture cannot be established, do **not** release the sensitive content; return a controlled temporary-failure response without that content; alert ops and follow approved recovery procedures (`operations-runbooks.md`). Central `audit-service` unavailability alone does **not** require blocking when a reliable outbox can still durably capture the event for later delivery. Ordinary **non-sensitive** reads retain D-083’s proceed-when-unavailable policy. This decision does not change authorization requirements or grant additional access. A pre-release audit event must not falsely assert successful delivery of content; event semantics must match the actual processing stage and documented outcome model. Decision D-083’s historical mutation-scoped text is preserved; this decision resolves the previously unspecified sensitive-read/export failure and ordering behavior.
- **Rationale / availability trade-off:** Favors confidentiality (no sensitive content without durable audit capture) over availability of sensitive supervision/export paths during total loss of durable-capture paths; temporary Audit outages that still allow reliable outbox do not block.
- **Affected documents:** `audit-log.md` Section 8; `architecture.md` Section 7.4; `operations-runbooks.md` Section 3.1; `implementation-readiness.md` IR-09; `user-journeys.md` as needed; this Decision Log.
- **Effect:** Closes sensitive-read/export proceed-vs-block and capture-before-release ordering. Does not authorize Phase 3 coding (D-092) or invent export-file retention / redaction catalogs.

### D-118 — Iranian Visual KYC uses Finnotech direct API (PWA capture); product OpenAPI draft filename

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat instruction: Documentation Blocker-Resolution Task — Visual KYC direct API journey)
- **Decision:** (1) For Iranian individual Visual KYC, the product journey is the Finnotech-documented **direct API** pattern: capture live verification video in the **Hamsu main-platform PWA/client**, submit via Hamsu backend to Finnotech `POST /kyc/v2/clients/{clientId}/compareLiveVideoWithNationalCard` with scope `kyc:compare-live-video-with-national-card-image:post` and grant type `client_credentials`, using form-data video with the documented **5 MB** maximum. Do **not** describe this as a Finnotech-hosted redirect unless Finnotech documentation or written project evidence later confirms that capability for this project. This supersedes prior documentation that treated hosted redirect as the required Visual KYC step. (2) Finnotech provider APIs remain provider integrations and are **not** Hamsu public identity/authentication API paths. (3) Numeric KYC score thresholds and automatic accept/reject rules are **not** invented by this decision; they remain OPEN until verified from Finnotech technical Elements and recorded as Hamsu policy. (4) Finnotech KYC/KYB selection does **not** select Finnotech as the outbound SMS provider; inbound SMS webhook remains distinct from outbound OTP. (5) Authorize `Docs/identity-auth-openapi-draft.md` as a controlled D-002 **DRAFT** filename for product OpenAPI scaffolding with explicit TBD fields—ratification and Phase 3 coding remain separate (D-092).
- **Affected documents:** `user-registration-authentication.md` §8 / §15 / §17; `user-journeys.md` RA9; `kyc-eligibility.md`; `data-models.md` §2.11; `architecture.md` §2.1; `operations-runbooks.md` §3.2A; `design-system.md` §12; `notifications.md`; `implementation-readiness.md`; `identity-auth-openapi-draft.md` (created); this Decision Log / D-002 amendment.
- **Effect:** Closes the Visual KYC **journey-shape** documentation blocker (redirect vs direct API). Does **not** close Finnotech contractual enablement, scopes, numeric thresholds, SMS/email provider mapping, RBAC key cataloging, Keycloak session mapping detail, documentation-gate clearance, or Phase 3 coding authorization (D-092).

### D-119 — Temporary Visual KYC policy: no score-only auto-approve/auto-reject

- **Date:** 2026-12-10
- **Status:** Confirmed (temporary until superseded)
- **Approver:** Product owner (explicit chat decision: Option 1 — manual review until verified thresholds)
- **Decision:** Until verified Finnotech technical Elements or contractual evidence provides numeric Visual KYC thresholds that are then recorded as Hamsu product policy, the platform shall **not** automatically approve or reject an application based solely on Visual KYC scores. After provider results are received as check evidence, route the Visual KYC outcome to **authorized human review** under the existing RBAC policy. Numeric thresholds must not be invented. Decision D-118 (direct API / PWA capture journey) is unchanged. This decision does **not** clear the documentation gate and does **not** authorize Phase 3 coding (D-092). When verified threshold evidence is available, a later Decision Log entry may replace this temporary policy with an explicit numeric accept/reject/review mapping.
- **Affected documents:** `user-registration-authentication.md` §8.3 / §17.1.2; `user-journeys.md` RA9; `kyc-eligibility.md`; `data-models.md` §2.11; `implementation-readiness.md` §2.1; this Decision Log.
- **Effect:** Closes the interim **score-handling policy** gap without closing the numeric-threshold evidence gap. Does not invent thresholds, change D-118, enable Finnotech scopes, or authorize Phase 3 coding.

### D-120 — Visual KYC unavailability UX: temporary message + later retry (no auto-queue)

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1 — temporarily unavailable; try again later)
- **Decision:** During Finnotech’s documented Visual KYC unavailability window (approximately 23:00–07:00 per Finnotech business documentation) and for equivalent unavailability of that operation, the Hamsu main-platform PWA shall display a clear message that the service is **temporarily unavailable** and that the user should **try again later**, and shall allow a later retry. Provider unavailability shall **not** be treated as an identity rejection. The product shall **not** add automatic queuing or automatic resume when the window ends. Decisions D-118 and D-119 are unchanged. This decision does **not** clear the documentation gate and does **not** authorize Phase 3 coding (D-092). Exact provider timezone interpretation remains an operational confirmation and must not be invented beyond the documented window.
- **Affected documents:** `user-registration-authentication.md` §8.3; `user-journeys.md` RA9; `kyc-eligibility.md`; `operations-runbooks.md` §3.2A; `design-system.md` §12; `implementation-readiness.md` §2.1; this Decision Log.
- **Effect:** Closes the overnight/unavailability **user-facing policy** gap for Visual KYC. Does not change D-118/D-119, invent thresholds, enable Finnotech scopes, or authorize Phase 3 coding.

### D-121 — Outbound SMS provider mapping remains OPEN (Finnotext OTP unverified candidate only)

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 3 — keep outbound SMS mapping OPEN)
- **Decision:** Keep the outbound SMS **provider mapping OPEN** for authentication and account-recovery use cases. Finnotext OTP may be listed as an **unverified candidate** only; do **not** treat Finnotech as the selected outbound SMS provider until required capabilities, contractual enablement, and operational readiness are verified. Document required SMS use cases and a provider-agnostic integration boundary without inventing provider-specific API details. Finnotech KYC/KYB selection does not select Finnotech as SMS provider. Incoming SMS webhook remains distinct from outbound OTP. Decisions D-118, D-119, and D-120 are unchanged. This decision does **not** clear the documentation gate and does **not** authorize Phase 3 coding (D-092).
- **Affected documents:** `user-registration-authentication.md` §17.1.2 / §17.1.3 / §17.1.6; `notifications.md`; `data-models.md` §2.11; `user-journeys.md` RA9; `implementation-readiness.md` §2.1; this Decision Log.
- **Effect:** Explicitly records that SMS provider selection is deferred while clarifying Hamsu SMS purposes and boundaries. Does not select a provider, invent API schemas, change D-118–D-120, or authorize Phase 3 coding.

- **Amendment 2026-12-25 (owner decisions on Magfa):** The outbound SMS provider mapping, including authentication and account-recovery messages, is no longer open: **Magfa is the default provider** (D-139 amendments of this date). The provider-agnostic boundary, OTP generation, expiry, rate limits and verification by Hamsu, and every activation gate stay; nothing is sent before live acceptance.

### D-122 — Authentication/recovery email via SMTP; secrets via approved delivery path

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: SMTP-based email; credentials via secure secret delivery)
- **Decision:** Record email integration for authentication and account-recovery as **SMTP-based**, not OPEN as a provider-selection documentation blocker. The product owner provisions an SMTP server and provides credentials through the approved secure secret-delivery path. Actual hostname, username, password, and related secret values must stay out of chat and source control and must be consumed only from the approved external secret/configuration mechanism (e.g. Docker Secrets, Vault, or the approved environment-secret store under `architecture.md` §8.4). Document the provider-agnostic SMTP boundary and required email use cases. Do not invent SMTP connection values. Do not block documentation readiness solely because credentials are not yet supplied in-repo, provided the SMTP contract and secret-delivery requirements are documented. Decisions D-118–D-121 are unchanged. This decision does **not** clear the documentation gate and does **not** authorize Phase 3 coding (D-092). Selecting among Docker Secrets / Vault / approved env-secret store as the single environment design remains subject to `architecture.md` §8.4 unless separately decided.
- **Affected documents:** `user-registration-authentication.md` §17.1.3 / §17.1.7 / §17.2; `notifications.md`; `architecture.md` §8.4; `implementation-readiness.md` §2.1; `user-journeys.md` OPEN notes; this Decision Log.
- **Effect:** Closes email **transport selection** as an OPEN Docs blocker (SMTP). Does not place secrets in Docs, invent host/credential values, change D-118–D-121, clear the documentation gate, or authorize Phase 3 coding.

### D-123 — MVP legal-entity fields limited to §2.4 minimum; detailed jurisdiction checklist OPEN

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1 — MVP minimum fields only; detailed checklist OPEN)
- **Decision:** For MVP, legal-entity registration shall require **only** the minimum company and CEO identity fields explicitly specified in `user-registration-authentication.md` §2.4: legal name, country of incorporation, company registration information, CEO identity information, and email. The detailed jurisdiction-specific corporate/CEO checklist remains **OPEN** until an approved source is provided and recorded. Do not infer or add fields, documents, or validation rules beyond that stated minimum. (Note: those minimum fields live in the registration/authentication specification §2.4; `prd-mvp.md` does not define a parallel §2.4 field list and continues to defer account registration detail to that owner.) Decisions D-118–D-122 are unchanged. This decision does **not** clear the documentation gate and does **not** authorize Phase 3 coding (D-092).
- **Affected documents:** `user-registration-authentication.md` §2.4 / §11.2 / §17; `data-models.md`; `user-journeys.md` RA3; `kyc-eligibility.md`; `implementation-readiness.md` §2.1; this Decision Log.
- **Effect:** Closes MVP **initial field-scope** ambiguity for legal entities without inventing a jurisdiction checklist. Leaves the detailed checklist OPEN pending an approved source.
- **Amendment (2026-12-22, TASK 13C; owner approved the structured legal registration direction defined in TASK 13C):** "Company registration information" and "CEO identity information" are now collected as structured fields instead of free text. At initial registration they are: registered legal name, country of incorporation (ISO 3166-1 alpha-2), company type (Iranian Commercial Code forms, or `other` with a short name), registration number, optional registration date, CEO first name, CEO last name and CEO nationality (ISO code, independent of the company's country). The company national identifier, contact information (official telephone, postal code, province, city, registered address), the CEO's national or foreign identifier, birth date and mobile, representative information, and evidence are **progressive profile / KYB** data collected after registration; the V10 schema prepares nullable columns for them, and the existing V9 `company_national_id` and `ceo_national_code` are reused. Records created before the change keep their free text unchanged (`registration_data_format = legacy_text`); nothing is parsed into structured fields. **Still OPEN:** which progressive fields are mandatory and when; jurisdiction-specific identifier formats and validation (including the company national identifier and foreign registration numbers); evidence rules; Admin display of CEO personal fields under the directory masking policy. The form design direction does not by itself grant new data-collection authority.

### D-124 — Email-replace / §10 deactivation: capability boundaries only; exact RBAC keys OPEN

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 2 — retain §15 capability boundaries; exact keys OPEN)
- **Decision:** For account email change and incomplete-registration deactivation, retain **only** the capability boundaries already documented in `rbac.md` §15 (and the matching authorization boundaries in `user-registration-authentication.md` §12). Exact Permission Catalog **keys** remain **OPEN** pending a separate Decision Log entry. Do **not** invent permission-key names and do **not** infer implementation authorization from this decision. Decisions D-118–D-123 are unchanged. This decision does **not** clear the documentation gate and does **not** authorize Phase 3 coding (D-092).
- **Affected documents:** `rbac.md` §15; `user-registration-authentication.md` §12 / §17.2; `data-models.md` §2.11; `user-journeys.md` OPEN notes; `implementation-readiness.md` §2.1; this Decision Log.
- **Effect:** Confirms that capability boundaries are the current authority while deferring exact key strings. Does not invent keys, change D-118–D-123, clear the documentation gate, or authorize Phase 3 coding.

### D-125 — Identity/auth OpenAPI draft remains DRAFT/TBD (not an approved contract)

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: Option 1 — keep OpenAPI draft DRAFT/TBD)
- **Decision:** Keep `Docs/identity-auth-openapi-draft.md` explicitly marked **DRAFT/TBD** until the remaining request/response fields and error contract are decided. Do **not** treat the draft or any operation list in it as an approved API contract. Record outstanding ratification items clearly in that file. Do **not** invent schemas or error definitions. Decisions D-118–D-124 are unchanged. The documentation gate remains uncleared, and Phase 3 coding remains unauthorized (D-092). No code or infrastructure changes are authorized by this decision.
- **Affected documents:** `identity-auth-openapi-draft.md`; `architecture.md` §2.1; `data-models.md` §2.11; `implementation-readiness.md` §2.1; this Decision Log.
- **Effect:** Prevents premature treatment of scaffolding as a ratified OpenAPI contract. Does not invent schemas, clear the documentation gate, or authorize Phase 3 coding.

### D-126 — Main-app Keycloak OIDC session mapping

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: concrete Keycloak OIDC session mapping)
- **Decision:** Record the main-platform Keycloak/OIDC client session mapping explicitly: **Access Token Lifespan = 15m** (architecture); **Client Session Idle = 30m** matching product inactivity rules (automatic background pings do not extend idle); **Client Session Max / Absolute Lifespan = 12h** matching the absolute product session limit; **Refresh Token Rotation enabled**, with maximum refresh lifespan aligned to the absolute session limit (**12h**); **security reauthentication** via short-lived credential/OTP challenge valid for at most **5m**, bound strictly to the target sensitive operation; **Admin vs main separation (D-055)** enforced as strict Realm/IdP separation—main PWA Keycloak tokens are never accepted by the Admin Panel. Update architecture and auth Docs with this mapping. Decisions D-118–D-125 remain recorded and unchanged. The documentation gate remains uncleared, and Phase 3 coding remains unauthorized (D-092). No code or infrastructure changes are authorized. Realm/client names and secret values are not invented here and must use approved secret delivery.
- **Affected documents:** `architecture.md` §2.1 / §8.1; `user-registration-authentication.md` §14.1.1 / §17.2; `data-models.md` §2.1 / §2.11; `implementation-readiness.md` §2.1; `identity-auth-openapi-draft.md` outstanding-items note; this Decision Log.
- **Effect:** Closes the Keycloak/OIDC **lifetime mapping** documentation gap for the main plane. Does not deploy Keycloak, invent secrets, clear the documentation gate, or authorize Phase 3 coding.

### D-127 — Documentation gate finalized and cleared; provider mapping non-blocking; readiness steps

- **Date:** 2026-12-10
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: finalize documentation gate requirements; clear gate; do not treat minor provider scopes / open mappings as infra or coding-setup blockers; resolve unselected providers such as SMS dynamically during implementation; prepare readiness steps for Linux and Phase implementation; D-118–D-126 remain; no code or infrastructure changes in this Docs update)
- **Decision:**
  1. **Finalize documentation-gate requirements.** The Phase 2→implementation documentation gate is satisfied when all of the following are present and ratified in `Docs/` / Decision Log: (a) canonical owning specifications for MVP product and technical rules (`prd-mvp.md`, domain owners listed in `implementation-readiness.md` §2.2, `architecture.md`); (b) `operations-runbooks.md` (D-098); (c) `data-models.md` and `user-journeys.md` (D-102); (d) main-platform registration/authentication functional ownership in `user-registration-authentication.md` with Decisions **D-118–D-126** recorded; (e) Admin Panel isolation decisions (D-054–D-060); (f) truncation remediation non-blocking (D-091). These requirements are **met**.
  2. **Clear the documentation gate.** The documentation gate under D-054 / D-092 is **cleared**. Remaining gaps listed below are **not** documentation-gate blockers and must **not** block Linux-server infrastructure preparation or coding/setup scaffolding.
  3. **Non-blocking / implementation-deferred items** (still must not be invented as fake settled facts; resolve when needed during implementation and record Decisions if product policy changes): minor Finnotech/provider **scope enablement** details beyond journey-level selection already recorded; Visual KYC **numeric thresholds** (D-119 temporary human-review policy remains until verified thresholds are recorded); overnight window **timezone** operational confirmation (D-120 UX stands); **outbound SMS provider mapping** (D-121 remains unselected—integrate and resolve **dynamically during implementation** when SMS delivery is needed; Finnotext OTP stays an unverified candidate only until selected); detailed jurisdiction corporate/CEO checklists beyond §2.4 MVP minimum (D-123); exact Permission Catalog **key strings** where capability boundaries already exist (D-124); full identity/auth OpenAPI field ratification beyond DRAFT scaffolding (D-125); Keycloak realm/client **secret values** and client ids (D-126 lifetimes stand); choice among approved **secret-delivery** mechanisms in `architecture.md` §8.4 during environment bring-up; notification template **body** completion and similar content ops.
  4. **Unselected providers.** Absence of a selected outbound SMS (or similar) provider is **not** a gate, infrastructure-prep, or coding-setup blocker. Provider selection, enablement, and mapping for such channels shall be completed **dynamically in the implementation phase** when the corresponding capability is built, then recorded in Docs/Decision Log without inventing APIs beforehand.
  5. **Readiness steps (prepare only).** Record post-gate readiness steps in `implementation-readiness.md` and align runbook/architecture notes: Linux host bootstrap and Compose bring-up per `operations-runbooks.md`; GitHub / GitHub Actions promotion path; frontend and backend implementation against approved User Stories / `user-journeys.md`, owning specifications, and `architecture.md`. **This Decision clears the documentation gate and authorizes that progression path.** It does **not** by itself apply repository code, Compose manifests, server provisioning, or CI changes in the same Docs update—those begin under a subsequent explicit execution order after readiness steps are recorded.
  6. Decisions **D-118–D-126** remain recorded and unchanged in substance. D-092’s “gate uncleared / Phase 3 coding not authorized” hold is **superseded** insofar as the documentation gate is now cleared and infrastructure preparation plus phased frontend/backend implementation are permitted to proceed when explicitly started; do not invent business rules still listed as OPEN.
- **Affected documents:** `implementation-readiness.md` §1 / §2.1 / readiness-steps section; `operations-runbooks.md` gate note; `architecture.md` §2.1 / §8.4 note; `user-registration-authentication.md` §17; `data-models.md` §2.11; `identity-auth-openapi-draft.md`; this Decision Log.
- **Effect:** Officially clears the documentation gate with a finalized requirement checklist; reclassifies minor provider scopes and open channel mappings as non-blocking implementation work; prepares Linux and Phase readiness steps without performing code or infrastructure changes in this update.

### D-128 — Admin Panel SMTP connection settings and credential replacement (existing owner requirement)

- **Status:** Confirmed
- **Approver:** Product owner (existing explicit requirement that outbound SMTP connection settings and credentials be manageable through the separate Admin Panel; this entry assigns Decision Log identifier **D-128** to that already-stated requirement—it is not a new product approval round)
- **Decision:** Record the existing owner requirement: authorized administrators shall be able to manage outbound SMTP connection settings and replace SMTP credentials through the **separate Admin Panel** (Main PWA out of scope; Admin vs main isolation D-054–D-060 unchanged). Security constraints already recorded in owning documents remain normative: explicit permission required (generic admin/operator access does not imply it); secrets must not be revealed via read APIs, UI, successful updates, logs, audit payloads, or configuration history; secret replacement only via protected authenticated write; actual secrets remain in the approved secret store under `architecture.md` §8.4 / D-122; drafts, publication events, and general configuration stores must not become plaintext credential stores; audit records identify actor, operation, time, and outcome without secret values. SMTP transport selection remains D-122.
- **Permission Catalog key (settled in `rbac.md` §15):** **`smtp:manage`**.
- **Explicitly unresolved (not approved by D-128):** dual-control or approval workflow for credential changes; TLS and connection-field catalog beyond current runtime env names; secret-reference participation in draft/approve/publish (D-057 / D-103 / D-104); safe connection testing / controlled test-email behavior; failure handling and rollback. Do not invent those details. **Day-one holder and grantability** are settled by **Decision D-129** (supplement; does not reopen D-128’s capability existence or security constraints).
- **Affected documents:** `admin-panel.md` (Communications); `notifications.md` §9; `rbac.md` (gateway/SMTP capability boundary); `data-models.md` §1.1 / §6.2 notes; `user-registration-authentication.md` §17.1.7; `architecture.md` §8.4; `operations-runbooks.md` §1.2.1; `audit-log.md`; this Decision Log.
- **Effect:** Assigns Decision Log identifier **D-128** to the pre-existing owner requirement and keeps implementation details OPEN except where D-129 settles access assignment. Does not authorize merge/deploy, password-recovery work, or SMTP Admin backend/UI implementation by itself.

### D-129 — SMTP Admin capability: day-one `super_admin` holder and grantability via permissions settings

- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: assign SMTP connection-settings and credential-replacement capability to `super_admin`; through the Admin Panel permissions settings page, `super_admin` must be able to grant it to another person)
- **Decision:** Supplement Decision **D-128** as follows (capability existence and security constraints in D-128 remain unchanged):
  1. The **day-one holder** of the SMTP connection-settings and credential-replacement capability is built-in **`super_admin`**.
  2. Through the independent Admin Panel’s **permissions settings** page, `super_admin` may **explicitly grant** this capability to another authorized administrative user.
  3. Granting this capability must **not** require assigning the full `super_admin` role to the recipient.
  4. Receiving the SMTP-management capability does **not**, by itself, grant permission to **delegate it onward** or to **administer other users’ permissions** / custom roles. Permission to grant or revoke this capability remains with documented role/permission administration (day-one: `super_admin` under `rbac.md` §12 / Admin Panel RBAC workspace patterns such as D-071), distinct from the SMTP-management capability itself.
  5. Other roles (`admin`, `operator`, `finance`, `executive_bi`, `chat_support`, `ticket_system`, or titles alone) do **not** receive this capability automatically because of their titles or access to notification templates, support tools, or other administrative functions.
  Granting uses the **established** Admin Panel permission / custom-role assignment model (`rbac.md` §12); this Decision does **not** invent a new per-user permission table or authorization architecture. Exact Permission Catalog **key string** remains **OPEN** (same pattern as D-124 for unkeyed capabilities). Packaging of a grant as a narrowly scoped custom role versus another approved assignment packaging remains an implementation detail within that established model and is not a second product SoR.
- **Permission Catalog key (settled in `rbac.md` §15):** **`smtp:manage`**.
- **Explicitly unresolved (not approved by D-129):** dual-control/approval for credential changes; SMTP field/TLS catalog beyond runtime env names; secret-reference draft/publish design; test-send; failure handling / rollback.
- **Affected documents:** `rbac.md` (§4.1, §12, gateway/SMTP boundary, §15 catalog note); `admin-panel.md` (Communications); `notifications.md` §9 / outstanding; this Decision Log; cross-refs that previously left day-one assignment OPEN.
- **Effect:** Settles day-one holder and `super_admin` grantability through permissions settings for the D-128 capability. Does not invent permission keys, mark SMTP Admin UI/backend implemented, change D-122 secret delivery, or reopen unrelated OPEN items.

### D-130 — Super Admin user stories: singleton bootstrap and mandatory first-login setup

- **Date:** 2026-12-12
- **Status:** Confirmed
- **Approver:** Product owner (explicit documentation decision: dedicated Super Admin user-story file; singleton Super Admin; development bootstrap credentials; mandatory password change then verified TOTP; server-side setup gating; IP restrictions deferred)
- **Decision:**
  1. Establish [`Docs/user-stories/super-admin.md`](user-stories/super-admin.md) as the **maintained** Super Admin user-story reference. Future approved Super Admin scenarios must extend that file.
  2. Approve only the subsection **Initial Super Admin Bootstrap and Authentication** for now. Other Super Admin / Admin operator workflows remain incomplete and must not be invented.
  3. After initial provisioning, the Admin identity system has **exactly one** Super Admin account. Creating a second Super Admin or promoting another account to Super Admin is prohibited and must be rejected **server-side**. Repeated bootstrap must not create duplicates. Deletion, replacement, succession, and emergency recovery remain undecided.
  4. Development bootstrap credentials on the separate Admin identity system are username `hamsuadmin` and password `hamsuadmin`. These apply to the **current development environment only** and are **not** an approved production credential policy.
  5. Mandatory first-login sequence: authenticate with initial credentials → require password change (previous password becomes invalid) → require TOTP enrollment completed only after a valid enrolled-secret code is submitted → normal Admin Panel access only after **both** steps succeed.
  6. During incomplete setup, only authentication/setup operations for the current unfinished step are permitted; administrative pages, operational APIs, and business actions remain unavailable. Enforcement must be **server-side**. Interrupted setup preserves completed steps and continues unfinished requirements. Logout, reload, direct API calls, and service restart must not bypass setup.
  7. Subsequent sign-ins require the changed password and a valid TOTP code. Redeployment / repeated initialization must not reset the password, remove TOTP enrollment, or recreate the account. Do not invent unapproved password-complexity, TOTP parameters, recovery codes, or reset procedures.
  8. Admin Panel separate domain remains as already decided (D-054). **IP-based** access restrictions are deferred and are **not** an acceptance blocker for this subsection.
  9. Preserve separate Admin domain, database, and IdP (D-054–D-060). Main-application sessions/tokens must not provide Admin Panel access. Completing bootstrap does not expand permissions beyond the approved `super_admin` model or bypass workflow restrictions.
- **Explicitly unresolved (not approved by D-130):** Lost-TOTP recovery; forgotten-password recovery; Super Admin replacement/deletion/succession/emergency recovery; production bootstrap credentials; password-complexity and TOTP parameter catalogs; recovery codes; IP-based Admin restrictions (deferred); all other Super Admin operational stories not listed above. Unrelated OPEN items (including D-121, D-124, incomplete-registration deactivation availability, and unkeyed SMTP catalog keys) remain unchanged.
- **Affected documents:** `user-stories/super-admin.md` (new); `user-journeys.md`; `admin-panel.md`; `rbac.md` §4.1; `architecture.md` §8.5; `implementation-readiness.md`; `audit-log.md` (cross-reference only); this Decision Log (including D-002 official-filename amendment).
- **Effect:** Documents the approved Super Admin bootstrap subsection and singleton rule without claiming Admin Panel or Super Admin implementation completeness, without inventing remaining Admin scenarios, and without changing unrelated permission keys or registration/deactivation requirements.

### D-131 — Server-operated Super Admin recovery (existing singleton account)

- **Date:** 2026-12-12
- **Status:** Confirmed
- **Approver:** Product owner (explicit implementation decision: authorized server operator may reset the existing singleton Super Admin when password is lost or the prior administrator leaves)
- **Decision:**
  1. Approve a **server-operated** recovery path for the **existing** singleton Super Admin account on the separate Admin identity system, documented in [`user-stories/super-admin.md`](user-stories/super-admin.md) §2.
  2. Recovery **resets access** to that account. It must **not** create a second Super Admin, promote another account, or delete and recreate the account. Preserve the account identifier and historical audit attribution.
  3. After recovery, mandatory setup resumes: temporary password → password change → new TOTP enrollment with successful verification → then normal Admin Panel access.
  4. Recovery runs only in a privileged server-side context; not as a public web endpoint. Temporary credentials use IdP-supported storage, are cryptographically strong, are not the development bootstrap password, are not a fixed production recovery password, and must not appear in ordinary logs, audit payloads, CI output, argv, or source control.
  5. Invalidate sessions/tokens/pending challenges/prior TOTP; fail closed on partial IdP/Admin-DB failure; prevent concurrent contradictory state; audit attempt/outcome without secrets.
  6. For administrator departure: application recovery does **not** replace infrastructure revocation of the departing person’s server/deploy/secrets access.
- **Explicitly unresolved (not approved by D-131):** Self-service password/TOTP recovery; Super Admin deletion/replacement/succession/identity-transfer beyond resetting the existing account; production bootstrap credential policy; IP restrictions; unrelated Admin operator stories; D-124 / §10 deactivation and other unrelated OPEN items.
- **Affected documents:** `user-stories/super-admin.md` §2; `operations-runbooks.md` (recovery runbook); `admin-panel.md`; `rbac.md` §4.1; `architecture.md` §8.5; `audit-log.md`; `implementation-readiness.md`; `user-journeys.md`; this Decision Log.
- **Effect:** Narrows prior OPEN “forgotten-password / emergency recovery” wording to allow **server-operated reset of the existing singleton** only. Does not authorize additional Super Admin accounts or invented Admin business workflows.

### D-132 — Dependency and tooling security policy (latest stable + reproducible pins)

- **Date:** 2026-12-12
- **Status:** Confirmed
- **Approver:** Product owner (explicit security-maintenance authorization: enforce up-to-date dependency/tooling policy in `agent.md`, remediate baseline including nginx, add verifiable scans)
- **Decision:**
  1. Mandate the dependency and tooling security policy in repository-root [`agent.md`](../agent.md) §9 (verify latest stable from authoritative upstream; default latest supported stable; LTS lines use latest patch of project-approved LTS while naming latest upstream; no silent outdated majors; no prereleases/EOL without approval; advisories beyond “latest”; cover transitive/OS/proxy/images; vendor backports by exact revision; lockfiles + image digests; revalidate before delivery; never claim “secure” from empty scanner output alone).
  2. Load the policy for every Cursor task via always-applied `.cursor/rules/agent-md.mdc` pointing at `agent.md` (no duplicated substantive policy).
  3. Remediate current baseline pins (nginx stable upgrade from 1.27.x, Node EOL exit, digest pins) and record verification in `infra/security/IMAGE_PINS.md`.
  4. Automate lockfile/image scans in `.github/workflows/dependency-security.yml` with weekly schedule; block development promotion (`deploy-vps`) when fixable applicable findings exist; report unfixed findings without auto-approval.
  5. Owner-only exceptions live in [`security-exceptions.md`](security-exceptions.md); agents must not grant exceptions.
- **Explicitly unresolved:** Production deployment of these pins; inventing numeric severity thresholds; Auto-approving unfixed CVEs; architectural migrations blocked by peer-dependency incompatibility (escalate separately).
- **Affected documents:** `agent.md`; `.cursor/rules/agent-md.mdc`; `operations-runbooks.md` §6; `infra/security/IMAGE_PINS.md`; `security-exceptions.md`; CI/CD workflows; this Decision Log.
- **Effect:** Establishes continuous, evidence-based dependency hygiene without weakening Admin/Main plane separation or inventing Admin business scope.

### D-133 — Registration verification-email delivery report (Admin Panel; orthogonal to SMTP)

- **Date:** 2026-12-13
- **Status:** Confirmed
- **Approver:** Product owner (explicit documentation decision: authorized Admin visibility of registration verification-email delivery attempts; full recipient email; dedicated view permission; delivery ≠ verification)
- **Decision:**
  1. Authorized administrators may view a report of **registration verification-email delivery attempts** in the separate Admin Panel (cross-plane visibility of delivery events from the main application / identity / notification delivery path is approved for this purpose).
  2. Authorized report fields: delivery-attempt **status**; **timestamp**; **full recipient email address**; **delivery error** after sanitization. Recipient-email masking is **not** required for holders of the view permission.
  3. Permission Catalog key: **`registration_email_delivery:view`** (`rbac.md` §15). **Initial** day-one holder: built-in **`super_admin` only**. Later grants to other administrators only through the existing Admin Panel **permission-management** page (Section 12 model). Holding this permission does **not** grant `smtp:manage` or SMTP secret management. Holding `smtp:manage` does **not** grant this report.
  4. Delivery **success** means only that the email delivery process reported success; it does **not** mean the user’s email is verified. Email is verified **only** after the user enters the correct OTP and the system accepts it (main-app registration flow).
  5. Never expose or store for display in this report the OTP, verification tokens, message body, SMTP credentials, or other connection secrets. The same prohibition applies to report details, search, exports, API responses, and error messages. Error details must be sanitized to remove credentials, tokens, and other secrets.
  6. Accepting Admin menu IA structure does **not** by itself mark the report live; live navigation requires implemented page, backend, and authorization.
  7. **Retention (owner-approved):** keep each delivery-attempt record for **180 days** measured from its original server-side attempt timestamp; automatic deletion thereafter; status updates and report views do not extend retention; cleanup must not delete accounts, verification state, financial/contract records, or Audit Log rows; OTP validity and Audit Log retention unchanged.
- **Explicitly unresolved (not approved by D-133):** export behavior; advanced search/filter product; delivery-provider guarantees/SLAs; broader non-registration dispatch/queue monitoring; whether viewing individual report rows requires additional audit events beyond permission grant/revoke.
- **Affected documents:** `admin-menu.md` §2.5 / §3.6.4; `admin-panel.md` Communications; `rbac.md` §4.1 / §15; `notifications.md` §9 / §10; `audit-log.md`; `user-registration-authentication.md` §14.2; `architecture.md` §2.5; `operations-runbooks.md`; this Decision Log.
- **Effect:** Settles registration-email delivery-report access, fields, delivery-vs-verification semantics, and **180-day** automatic retention without inventing export/advanced-filter/SLA policy and without authorizing SMTP secret exposure or Admin OTP verification.

### D-134 — Main ordinary sign-in target architecture (BFF, Authorization Code, session authority)

- **Date:** 2026-12-17
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: target ordinary-login architecture closed as owner-selected; documentation and the internal BFF design are authorized; existing executable code is not to be changed in this step)
- **Decision:**
  1. **Target ordinary sign-in (main plane only).** Keycloak remains the main identity provider (OIDC). The target user-login flow is the **Authorization Code Flow** with **PKCE S256**, driven by a **Keycloak Authentication Flow**. The browser is redirected to Keycloak. **identity-service must not receive the user’s password and forward it to Keycloak.** Password verification is performed by Keycloak. The active-method OTP remains a Hamsu policy (`user-registration-authentication.md` §5): the Hamsu OTP engine stays the business engine, and Keycloak reaches it through a **custom authenticator SPI**. Product factors are unchanged: correct email and password, then a valid purpose-bound code. D-126 lifetimes stay (15m access, 30m idle, 12h absolute, rotating refresh ≤12h, ≤5m operation-bound reauthentication).
  2. **Forbidden on this target path.** Legacy Token Exchange V1 is not part of the target architecture. **Direct naked impersonation is forbidden.** The **password grant is forbidden** for target ordinary sign-in. These prohibitions do not redesign registration, recovery, or the Admin plane.
  3. **BFF placement.** The BFF is a **logical module inside the existing identity-service** (no new microservice, and the Next.js server is not an authentication BFF). Logical responsibilities, which are not a requirement to create that many folders or classes: **BFF** (browser session, authorization-code start and callback, state, nonce, CSRF, logout coordination); **OIDC client** (confidential server-side client; token acquisition, validation, refresh, revocation); **session manager** (Hamsu application-session lifecycle); **token manager** (server-side token lifecycle); **OTP engine** (existing challenge, consumption, rate limit, and replay rules); **identity logic** (account, mapping, methods, status). The BFF boundary must stay inside that module and must not be scattered through unrelated identity code. The module must remain extractable later without a full authentication redesign. **No independent BFF service is created now.**
  4. **Not a second gateway.** Kong remains the main application gateway. Choosing identity-service as the authentication BFF does **not** send every product API through identity-service. Other services must **not** trust identity headers supplied by the browser. How a validated Hamsu session is proven to other microservices is **not decided here**.
  5. **OTP internal API (cycle break).** The internal API Keycloak’s authenticator calls must not depend on the in-progress user’s application session or access token, must use its own service-to-service authentication, must not start the OIDC login again, must not be reachable on a public browser route, and must be bound to the specific login transaction.
  6. **Browser session.** After every required sign-in step succeeds, the browser holds only an **opaque session identifier** in a **Secure, HttpOnly** cookie. Keycloak access and refresh tokens stay server-side. Cookie name, CSRF mechanism details, and exact route paths are **not** ratified here (D-125 remains). **HTTPS is mandatory** for this authentication origin. Admin HTTPS and the Admin IdP stay separate (D-054–D-055). Changing shared edge or certificates is not authorized by this documentation step.
  7. **Session authority (hybrid store).** PostgreSQL `auth_session` is the **only** source of truth for application-session validity, ownership, expiry, revocation, and history. Redis is a **temporary** layer only (OIDC transaction, PKCE verifier, state, nonce, coordination, rate limiting, and an optional cache). Redis must not be an independent session authority. A revoked, expired, or missing PostgreSQL session is **denied** even if Redis says active. Redis must not create a session. If PostgreSQL cannot be consulted, protected access is **denied** or reported unavailable; that infrastructure failure must be distinguishable from a proven-invalid session and must not by itself delete the durable session. Restarting Redis must not destroy durable PostgreSQL sessions; lost in-flight login transactions restart safely from the beginning. Keycloak SSO, access tokens, refresh tokens, the browser cookie, and frontend state do **not** by themselves replace the Hamsu application session. In the first version, Redis must **not** cache a positive session-allow decision unless a later approved design proves a revoked session cannot be accepted. Immediate revocation wins over cache performance.
  8. **Sensitive-moment continuity (does not replace sign-in).** While the application session is still valid, identity-service may refresh the access token server-side before it expires. That refresh must not extend the absolute 12h session, must not put the refresh token in the browser, must not ask for a new OTP, and must not send the user to login. Concurrent refreshes must not consume one refresh token twice. Before a time-critical operation, the system must tell whether the current session can cover that operation’s deadline plus its safety margin, and may ask the user to renew the session **before** the critical window. Failure of that proactive renewal must **not** revoke the still-valid session unless a separate security rule requires revocation. A presence confirmation on a still-valid session records genuine activity and updates the idle clock under §14.1; it creates no new session, asks for no password or OTP, and is not step-up proof for a sensitive security operation. It does not replace a full sign-in after expiry. Which operations require a coverage check, and the numeric safety margin, stay with the owning product specification; the auction illustration in the owner decision is an example, not a new universal deadline.
  9. **This step’s scope.** Record the decision and the logical design only. Do **not** change existing application code, Compose, Keycloak realm permissions, feature flags, or the running development login. The current `login/start` + `login/complete` token-exchange path is **transitional and non-conformant** with this target. It must not be extended with token-exchange v1, naked impersonation, or a password grant for ordinary login.
- **Explicitly unresolved (not approved by D-134):** cookie name; CSRF construction; exact browser and internal route paths; OpenAPI fields (D-125); how other microservices receive a proven session; Redis key layout; PostgreSQL ciphertext columns for stored tokens; Keycloak authenticator SPI class and deployment method; the catalog of operations that require session-coverage prediction and any numeric safety margin; Main PWA HTTPS hostname and certificate installation.
- **Affected documents:** `architecture.md` §6 / §8.1 / §10.2; `user-registration-authentication.md` §5.1 / §14.1 / §17.2; `data-models.md` §2.1G / §9; `identity-auth-openapi-draft.md`; `implementation-readiness.md`; this Decision Log.
- **Effect:** Closes the target ordinary-login architecture and authorizes its documentation and logical BFF design. Does not implement the flow, grant Keycloak impersonation, enable token exchange, or change Admin authentication.

### D-135 — Main application domain `app-hamsu.com`

- **Date:** 2026-12-17
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat decision: main application domain purchased; canonical URL `https://app-hamsu.com/`; no development subdomain or `/dev` path; Admin domain unchanged)
- **Decision:**
  1. The main application’s canonical public URL is **`https://app-hamsu.com/`**, served at the domain root in development and later. Do not add a development subdomain or a `/dev` base path.
  2. The existing Next.js routes and static assets stay on that origin. The edge forwards only `/api/v1/` to Kong. Other `/api/` paths are not a public gateway. Internal service ports are not the public entry.
  3. TLS uses the existing Let’s Encrypt certbot webroot approach and image pin (nginx 1.30.9, unchanged). The default HTTPS server uses `ssl_reject_handshake` and has no certificate, so an unknown SNI — including `app-hamsu.com` before its certificate exists — cannot fall through to the Admin server. HTTP on the main hostname redirects to HTTPS and preserves the path and query. ACME challenges stay available on port 80. Renewal is a host cron that runs `certbot renew --cert-name app-hamsu.com` and reloads the edge only after `nginx -t`. It does not renew the Admin certificate. Development responses are `noindex`.
  4. `PUBLIC_APP_URL` and `PWA_ORIGIN` are `https://app-hamsu.com`. `CORS_ORIGINS` continues to follow `PWA_ORIGIN`. `HAMSU_APP_ENV` stays `development`.
  5. The Admin hostname, certificates, authentication, database, IdP, and routing are not changed. D-134 authentication boundaries are unchanged. This decision does not implement the BFF, the OTP authenticator SPI, token exchange, impersonation, the password grant, or a cross-service session proof.
  6. **Observed DNS on 2026-12-17:** authoritative nameservers `wpro1.parsdn.com` and `wpro2.parsdn.com` answer A **185.55.224.120**. The development VPS is **149.33.57.212**. That host’s recursive resolver, and briefly a public recursive resolver, answered **149.33.57.212**. Certificate issuance must use the authoritative answer and must not run until it is this server. DNS-provider credentials are not part of this decision.
  7. **Recorded ambiguity, not a new authentication decision:** Kong JWT checks (§6, §8.1) and SSE JWT (D-074) are not reconciled with the D-134 opaque browser session. D-135 does not choose between them.
- **Explicitly unresolved:** the date the A record is pointed at the development server; applying the host-port closure in §1.8 of `operations-runbooks.md` (requires a maintenance window; not done with this decision); Keycloak redirect URIs for the new origin (left unchanged because login implementation is out of scope).
- **Affected documents:** `architecture.md` §8.1 / §11.5; `operations-runbooks.md` §1.7; `infra/nginx/edge.conf`; this Decision Log.
- **Effect:** Sets the main public origin and the development TLS method. Does not claim the certificate is issued while DNS points elsewhere, and does not change Admin or D-134.
- **Implementation update (2026-12-20, owner task 08J-TLS; no new decision):**
  - DNS moved to ArvanCloud. Authoritative `d.ns.arvancdn.ir` and `q.ns.arvancdn.ir` answer A **149.33.57.212** with no AAAA. Neither `app-hamsu.com` nor `com` has a CAA set. Observation 6 above is superseded for current state.
  - HTTP-01 issued the `app-hamsu.com` certificate: Let's Encrypt YE2, 2026-12-20 to 2027-03-20, SAN `app-hamsu.com` only. HTTPS is active at the domain root, and renewal runs through the scoped cron.
  - Owner approved a D-132 hardened certbot build: `infra/docker/certbot`, official v5.12.1 pinned by digest, zero fixable Trivy findings. It is used for this certificate only.
  - Owner approved recreating identity-service alone. That set the Keycloak main client redirect URI, web origin, root and base URL, and post-logout URI to the canonical origin, with no wildcard and PKCE S256. This resolves the "Keycloak redirect URIs" item above. The sslip development HTTPS server stays for transition but no longer completes sign-in.
  - Still open: automatic Admin certificate renewal (Admin certificate expires 2027-03-15), the Admin certbot pin, and the §1.8 port closure.
- **Amendment (2026-12-26) — one public name per environment.** Approver: Product owner ("Updated DNS and Environment Routing": `app-hamsu.com` and `norvex407.site` lead to the Iranian server through the CDN proxy, `fr.app-hamsu.com` and `fr.norvex407.site` to the French server in DNS-only mode; "The Iranian environment remains Test/Stage. This DNS change does not authorize production activation."). The text above is kept as the record of the earlier decision. Where they differ, this amendment applies.

  | Environment | Main | Admin | DNS |
  |---|---|---|---|
  | Development | `https://fr.app-hamsu.com/` | `https://fr.norvex407.site/` | direct to the server |
  | Test/Stage | `https://app-hamsu.com/` | `https://norvex407.site/` | CDN proxy |
  | Production | not decided | not decided | not decided |

  1. Item 1 no longer forbids a development subdomain. There is still no `/dev` base path. Main stays at the root of its name.
  2. Each environment serves its own two names and refuses all others, those of another environment included. Databases, credentials, identity providers and sessions are not shared between environments. Cookies stay host-only, so none of them reaches another name.
  3. The public origin of an environment has one source: the public address files at the edge, from which the origin settings of the services, the Keycloak redirect and the renewal schedule follow. No name is written into application code or into the gateway file.
  4. Certificates of names that left a server stay on its disk, are served to no one and are not renewed there. Deleting them needs separate owner approval.
  5. The Test/Stage names are not active yet. They need the stage deployment path, an origin certificate behind the CDN and a CDN certificate for the Admin name.

### D-136 — Main ordinary sign-in implementation decisions (D-134 development milestone)

- **Date:** 2026-12-17
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat acceptance of the ten D-134 implementation decisions, with the corrections in this record)
- **Decision:**
  1. **Session cookie.** Name `__Host-hamsu_session`. Secure, HttpOnly, SameSite=Lax, Path=/, Domain omitted. The value is a new CSPRNG UUID created only after Keycloak password verification and the Hamsu OTP both succeed. It is not the OIDC state value. The browser is not given access tokens or refresh tokens, and those tokens are not stored in localStorage or sessionStorage.
  2. **CSRF.** The OIDC round trip uses Authorization Code, PKCE S256, one-time browser-bound state, nonce validation, the exact registered redirect URI, issuer and audience checks, and single-use callback processing. Authenticated mutations, including logout and server-side refresh, require header `X-Hamsu-CSRF` carrying a signed session-bound token. An unsigned cookie/header match is rejected. The signature key is HKDF-separated from the token-encryption key. Permitted origins come from environment configuration.
  3. **Routes.** Browser: `GET /api/v1/auth/oidc/start`, `GET /api/v1/auth/oidc/callback`, `GET /api/v1/auth/session`, `POST /api/v1/auth/logout`, and `POST /api/v1/auth/session/refresh` for server-side refresh. Internal OTP issuance and verification stay under `/internal/v1/login-transactions/`, are not routed through Kong, use a service credential, bind the login transaction and account, and do not require a user session or restart OIDC.
  4. **OpenAPI.** The browser operations are documented as DRAFT. D-125 is unchanged. Browser responses do not contain access tokens, refresh tokens, or internal credentials.
  5. **Other services.** This milestone does not add cross-service identity propagation. The dashboard asks identity-service. Other services do not trust browser-supplied identity headers.
  6. **Redis.** Temporary keys `oidc:{state}` and the transaction-id alias `oidc:tx:{id}` live for 10 minutes and hold the PKCE verifier, nonce, browser binding, and login-transaction context. Completed transactions are consumed atomically. Redis does not authorize or resurrect an application session. OTP lifetime remains five minutes in PostgreSQL.
  7. **Token storage.** Flyway adds nullable ciphertext columns on `auth_session`. Encryption is AES-256-GCM with versioned keys from `AUTH_TOKEN_KEYS` / `AUTH_TOKEN_ENCRYPTION_KEY`. The CSRF key is derived with a distinct HKDF purpose. Refresh rotation takes a row lock so one refresh token is not consumed twice. Access lifetime stays 15 minutes, idle 30 minutes, absolute lifetime 12 hours. Refresh does not extend idle or absolute lifetime and does not require a new OTP. A PostgreSQL outage denies access and does not delete the session row.
  8. **Keycloak.** Provider id `hamsu-login-otp`, browser flow binding `hamsu-main-browser` on the main confidential client only. Keycloak verifies the password. The authenticator calls the private OTP API afterward. The authorization request uses `prompt=login`, and the flow has no cookie authenticator, so an existing Keycloak SSO session cannot skip the Hamsu policy. No password grant, token exchange, or impersonation is added for this path. The Admin realm is not modified. No new realm-management role is granted.
  9. **Coverage.** This milestone adds no operation-coverage prediction and no numeric safety margin.
  10. **Development HTTPS.** Testing uses the already issued development origin through environment configuration. The canonical origin remains `https://app-hamsu.com`. Neither hostname is hardcoded in application logic. The secure-channel header is accepted only together with the edge credential overwritten by the authorized edge.
  11. **Password replacement.** A disabled account is returned to `active` only when `deactivation_reason` is exactly `password_replacement_required`, the single-use reset link is valid, and the new password is stored locally and in Keycloak. `active_restricted` is preserved. Sessions are revoked. Reset does not sign the user in. Accounts disabled for any other reason stay disabled.
- **Explicitly unresolved:** business operations that require session-coverage prediction; the numeric safety margin; the date the canonical domain points at this server; any cross-service session proof beyond this milestone.
- **Affected documents:** `user-registration-authentication.md` §5.1 / §14.1; `data-models.md` §2.1G; `identity-auth-openapi-draft.md`; `architecture.md`; this Decision Log.
- **Effect:** Authorizes the development implementation of D-134 ordinary sign-in. Does not change Admin authentication, Vault exceptions, or the canonical domain.
- **Implementation update 2026-12-21 (TASK 10A, owner-directed stabilization; no new decision):**
  1. **Flow provisioning.** identity-service provisions `hamsu-main-browser` as `hamsu-login-transaction-note` → `auth-username-password-form` → `hamsu-login-otp`, all REQUIRED, and binds the main client to it in the same startup. A fresh realm previously lacked the transaction-note step, so sign-in failed, and the client was bound only on a second startup. Provisioning is idempotent. An existing flow is upgraded in place: the missing step is added and the note is moved first. Executions that Hamsu does not manage are kept. If the order cannot be established, provisioning fails closed and logs the failed step.
  2. **Token issuance at registration.** Legacy Token Exchange V1 (`requested_subject`) is no longer attempted. It needs the Keycloak impersonation that D-134 forbids, and on Keycloak 26.8 it ended in a server error (null realm) before the existing fallback ran. Registration and registration continuation obtain tokens with the password that identity-service has just set, which was already the effective path. Without a password, issuance now fails closed with no IdP call. No Keycloak permission, feature flag or realm setting is changed.
  3. **Verification.** In isolated Keycloak 26.8.2 stacks, both a fresh realm and a realm provisioned by the previous code converged in one identity start. No kcadm step was needed. Registration, sign-in with email OTP, resume, logout, expiry and the decision states passed in fa and en.

### D-137 — Main PWA navigation inventory and dashboard composition

- **Date:** 2026-12-18
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat establishment of `Docs/main-menu.md`)
- **Decision:** `Docs/main-menu.md` is the authoritative navigation inventory and dashboard composition reference for the signed-in Main PWA. The Main PWA uses a capability-based dashboard. Visibility, participation, eligibility, and historical access are independent considerations. Acceptance of the inventory does not approve new business capabilities, API contracts, permissions, routes, or operational availability. Production navigation exposes only implemented, authorized, and operational destinations. Unimplemented destinations stay excluded from production navigation. An isolated design-review environment may use clearly identified synthetic fixtures only when those fixtures remain separate from production authentication, routing, data sources, and deployment artifacts. The Main PWA and the Admin Panel keep independent navigation architectures and access boundaries. Domain-owned documents and approved decisions remain authoritative for business rules, access control, eligibility, authentication, and session management.
- **Affected documents:** `main-menu.md`; `documentation-governance.md` Section 3 and this Decision Log; `design-system.md` §10.1; `implementation-readiness.md` §2.3.
- **Effect:** Registers `main-menu.md` as a controlled filename for Main PWA navigation placement and dashboard composition. Does not change RBAC, eligibility, session policy, Admin navigation, or any domain state machine.

### D-138 — Dynamic User Access Policy Management and Capability Enforcement

- **Date:** 2026-12-18
- **Status:** Design baseline recorded. Not activated.
- **Approver:** Product owner (explicit chat approval of the architecture and the initial matrix as a design baseline only; chat text states this is not approval to activate policies, expand MVP scope, implement code, or deploy)
- **Decision:** `Docs/access-policy-management.md` is the single owner of configurable Main-user policy composition, the initial capability matrix, profile evaluation, simulation, lifecycle, and acceptance criteria. The approved initial matrix has 17 capabilities and 6 columns (102 cells) in the order and with the F / R / H values recorded in that file. Lifecycle baselines are mutually exclusive. Debtor and Negative score are concurrent ceilings and never grants. The most restrictive mode wins. D-137 continues to own Main navigation and dashboard composition. RBAC, domain documents, and Admin authorization are not replaced. Main-user policy cannot change Admin privileges. Authentication, session continuity, Keycloak, and D-126 are unchanged. Where a cell conflicts with an existing domain rule, both remain in force and publication of that cell is blocked until a later decision.
- **Affected documents:** `access-policy-management.md` (created as the canonical reference); `documentation-governance.md` Section 3 and this Decision Log; `prd-mvp.md` §14; `implementation-readiness.md` §2.3; `rbac.md` §2.1; `architecture.md` §2.1; `main-menu.md` §2; `design-system.md` §10.1; `admin-menu.md` §3.1; `admin-panel.md` §1; `admin-design-system.md` §1.10; `audit-log.md` §7; `kyc-eligibility.md` §4; `fees-invoices-payment.md` §10; `commitment-contract-tracking.md` §8.
- **Effect:** Records the design baseline and its registration. Does not publish an effective policy, add a permission key, add a route, or authorize implementation.

### D-139 — Finnotech selected for outbound SMS delivery and Admin credential management

- **Date:** 2026-12-18
- **Status:** Confirmed for provider selection and Admin credential administration. Contracted scopes, production enablement, and unverified request fields remain gated.
- **Approver:** Product owner (explicit chat selection of Finnotech for SMS delivery, Iranian individual verification, and company verification, and explicit requirement that an administrator configure and rotate credentials over HTTPS without a redeploy)
- **Decision:**
  1. Supplement Decision D-121. Finnotech Finnotext OTP is the selected outbound SMS **delivery** provider for the SMS purposes already listed in `user-registration-authentication.md` §17.1.6. D-121's historical text stays unchanged. Selection is not credential provisioning, contracted scope enablement, or proof that a message was delivered. Hamsu still generates, expires, rate-limits, and verifies the challenge. Delivery acceptance does not prove possession. Login and recovery flows are unchanged. The SMS-based OAuth grant is not this delivery operation.
  2. Finnotech remains the selected provider for Iranian individual KYC and company KYB. This decision adds no mandatory OCR or extra inquiry. National-card OCR and additional inquiries stay candidates. Non-Iranian review stays separate. A board-membership match is not signing authority.
  3. Administrators manage Finnotech client ID, caller national ID, the sandbox or production host, service toggles, and a write-only client secret in the Admin Panel. Catalog key **`finnotech:manage`**. Day-one holder `super_admin`. Grantable through the existing permissions settings without assigning full `super_admin`. Not implied by `smtp:manage`, `kyc:decide`, or a role title. Secrets stay in the approved file store (`FINNOTECH_CLIENT_SECRET_PATH` and non-secret `FINNOTECH_SETTINGS_PATH`), not in the database, git, or API responses. Empty secret input does not erase a stored secret. Hosts are only `https://api.finnotech.ir` and `https://sandboxapi.finnotech.ir`.
  4. A connection check may call only `POST /dev/v2/oauth2/token` with `grant_type=client_credentials`. It proves that endpoint returned `status=DONE` for one verified scope. It must not send SMS, submit identity evidence, or change an account.
  5. Shahkar, Finnotext send, and live-video comparison keep the paths and scopes recorded below. Their query, body, and form field names were not present in the fetched technical Elements on 2026-12-18, so those calls stay closed. Decision D-118 and D-119 are unchanged. A similarity score does not approve a person. D-138 is not activated. `participationBlocked` and the limited dashboard are not opened by this decision.
- **Verified token contract (guide, 2026-12-18):** `POST https://api.finnotech.ir/dev/v2/oauth2/token` and sandbox `https://sandboxapi.finnotech.ir/dev/v2/oauth2/token`. JSON body `grant_type`, `nid`, `scopes` (one scope string). Header `Authorization: Basic` of `clientId:clientSecret`. Response `result.value`, `result.refreshToken`, `result.lifeTime` milliseconds, `result.scopes`, `status=DONE`. Refresh uses the same URL with `grant_type=refresh_token`, `refresh_token`, and `token_type=CLIENT-CREDENTIAL`.
- **Verified operation paths, field names still open:** Shahkar `GET /facility/v2/clients/{clientId}/shahkar/verify`, scope `facility:shahkar:get`. Finnotext OTP `POST /facility/v2/clients/{clientId}/finnotextOtp`, scope `facility:finnotext-otp:post`. Visual comparison `POST /kyc/v2/clients/{clientId}/compareLiveVideoWithNationalCard`, scope `kyc:compare-live-video-with-national-card-image:post`, form-data, video maximum 5 MB (D-118). Company information `GET /kyb/v2/clients/{clientId}/companyInfo`, scope `kyb:company-info:get`. Board members `GET /kyb/v2/clients/{clientId}/boardMembers`, scope `kyb:board-members:get`. Authorized signatories `GET /kyb/v2/clients/{clientId}/authorizedSignatories`, scope `kyb:authorized-signatories:get`. Member match `GET /kyb/v2/clients/{clientId}/matchLegalIdWithMembers`, scope `kyb:match-legal-id-with-members:get`. Query and form field names were not in the fetched Elements. A member match is not signing authority.
- **Affected documents:** `user-registration-authentication.md` §17.1.6; `user-journeys.md` RA9; `kyc-eligibility.md`; `rbac.md` §15; `admin-panel.md` §1; `admin-menu.md` §3.9; `implementation-readiness.md` §2.3; this Decision Log.
- **Effect:** Records provider selection and the Admin credential workflow. Does not enable live Shahkar, SMS send, video submission, or company KYB calls, and does not deploy credentials.
- **Amendment 2026-12-21 (TASK 11B — Vault credential store; owner instruction that Vault is authoritative for Finnotech confidential credentials and that the owner manages them in Admin without a developer, server or rebuild step):**
  1. **Authoritative store.** Vault KV v2 replaces the `FINNOTECH_SETTINGS_PATH` / `FINNOTECH_CLIENT_SECRET_PATH` file store of item 3. One entry `secret/<FINNOTECH_VAULT_PATH>/config` (default `dev/main/finnotech`) holds the whole bundle: auth mode, client ID, client secret, caller national ID, environment, access token, refresh token, decoded expiry and scopes, SMS sender, template ID, service toggles and a credential generation. A second entry `.../tokens` holds a token rotated at runtime, bound to that generation. No Finnotech credential is kept in environment variables, files, the database, Git, browser storage, logs or audit records.
  2. **Integrity.** Both entries are `cas_required` with 20 versions. Every write is check-and-set against the version the editor loaded; a stale or concurrent save is refused (`FINNOTECH_UPDATE_CONFLICT`). Rollback writes an earlier version as a new version and starts a new credential generation. History lists versions and changed field names only.
  3. **Least privilege.** Policies `admin-finnotech-manage` (create/read/update on config and tokens, read config metadata), `identity-finnotech-read` (read both) and `identity-finnotech-rotate` (create/update on tokens only). AppRoles `finnotech-admin` and `finnotech-identity`. No role may delete, destroy or write metadata. `infra/scripts/finnotech-vault-provision.sh` provisions them and migrates a legacy file pair only into an empty Vault entry; it never overwrites an existing bundle.
  4. **Two authentication modes.** `client_credentials` needs client ID, client secret and caller national ID. `direct_token` needs client ID and an access token issued in the Finnotech console. All four primary credentials may be saved together. Secret inputs are write-only, cleared after save, never returned, and an empty input keeps the stored value. Replacing stored material requires an explicit confirmation (`FINNOTECH_REPLACE_CONFIRMATION_REQUIRED`).
  5. **Token lifecycle.** In `client_credentials` mode identity acquires a token per scope and renews it before expiry. In `direct_token` mode it uses the stored token while it is unexpired and carries the scope; an expired or refused token closes the Finnotech steps (`token_expired`). It switches to client credentials only when the Admin setting `clientCredentialsFallback` is on (default off, audited) and a secret and caller national ID are stored. A provider 401 retires that stored token in the process. A save, replacement or rollback reaches running processes within the 5-second configuration cache, without a restart. Rotated tokens are written with check-and-set, so concurrent refreshers cannot overwrite each other.
  6. **Refresh not enabled.** The guide (§5) shows `grant_type=refresh_token` on `/dev/v2/oauth2/token`, while the public OpenAPI path key is `/dev/v2/oauth2/token/refresh`. Until the owner or Finnotech confirms the wire path, automatic refresh and the Admin «تمدید توکن» action stay disabled (`FINNOTECH_REFRESH_WIRE_PATH = null`). A stored refresh token is kept for that later step.
  7. **Failure.** A Vault outage or refused login makes Finnotech unconfigured for identity (fail closed) and returns a Persian 503 in Admin. Admin sign-in, SMTP, the dashboard and KYC review do not depend on these entries.
  8. **Service state.** Each of the 12 services shows one state: contract clarification required, not contracted, not configured, disabled, unavailable, operational, authenticated or enabled. A successful token request marks only the scope it checked; it never makes every service operational.
  - **Affected documents (amendment):** `architecture.md` (Finnotech credentials); `admin-panel.md` §1; `rbac.md` `finnotech:manage`; `operations-runbooks.md` §1.10–§1.11; this Decision Log. Item 3's file store is superseded and kept for history.

- **Amendment 2026-12-25 (SMS provider architecture and Iranian connectivity; owner instruction):**
  1. The platform supports several SMS providers through independently configurable adapters, managed in the Admin Panel, with credentials in Vault. **Magfa is the default SMS provider.** This supersedes item 1 as to which provider delivers by default; Finnotech Finnotext remains a possible adapter once its scope is contracted. Item 2 (Finnotech for Iranian KYC and company KYB) is unchanged. Further providers are added when their contracts are final.
  2. Provider configuration is separate from runtime availability. Authentication OTP security rules, delivery tracking, idempotency, auditing and unknown-outcome handling stay in force. No automatic failover and no duplicate send without an approved policy. No live sending before operational acceptance.
  3. Iranian providers are subject to IranAccess network restrictions and no server in Iran is provisioned yet; the owner provisions it when the project is ready. Live provider and identity acceptance waits for it. Implementation, integration, deployment preparation and simulated testing continue; simulated results are not live acceptance, and no KYC/KYB requirement is waived.
  - **Affected documents (amendment):** `notifications.md`; `operations-runbooks.md` §3.2A; `implementation-readiness.md` §6.5; this Decision Log. Implementation of the Magfa default for authentication SMS is not done by this amendment.

- **Amendment 2026-12-25 (Magfa account; owner confirmation):** The Magfa account exists; eligibility is verified at provider acceptance. The complete Magfa integration is built, reviewed and accepted by simulation now, and deployed with sending disabled. Simulated runs are not delivery. Live connectivity and delivery acceptance waits for the Iranian server.

### D-140 — Finnotech request fields for the Iranian journey

- **Date:** 2026-12-18
- **Status:** Confirmed for the listed request and response fields. Contracted scope entitlement, production enablement, refresh URL, Visual KYC numeric policy, and the unavailability timezone remain gated.
- **Approver:** Product owner (explicit instruction to continue D-139 using the extracted public OpenAPI operations, and to implement the Iranian journey rather than stop at the previous missing-field note)
- **Decision:** Supplement D-139. Do not rewrite D-118, D-119, D-121, or D-139. The field names below are taken from `https://docs.finnotech.ir/openapi-public.json` fetched 2026-12-18, SHA256 `d57fa3e1c478528d3922dda67fb91f15abfe20b903a6e3d4ee3204a1a62b0db3`. A service toggle remains off by default and does not override missing credentials, a missing SMS sender, or a token that lacks the operation scope.
  1. Shahkar `GET /facility/v2/clients/{clientId}/shahkar/verify`, scope `facility:shahkar:get`. Query `mobile`, `nationalCode`, optional `trackId`. A match requires transport success, `status=DONE`, and `result.isValid=true`. `false` is a mismatch. Any other body is indeterminate. Inputs come from the authenticated account.
  2. Finnotext `POST /facility/v2/clients/{clientId}/finnotextOtp`, scope `facility:finnotext-otp:post`. Required query `trackId`. JSON `from`, `to`, `message`, optional `templateId`. Hamsu generates, expires, limits, and verifies the challenge. The authorized sender and optional template are Admin settings. Send acceptance is not possession. A timeout is not retried.
  3. Visual comparison `POST /kyc/v2/clients/{clientId}/compareLiveVideoWithNationalCard`, scope `kyc:compare-live-video-with-national-card-image:post`. Required query `trackId`. Form fields `video`, `nationalCode`, `birthDate` (`yyyy/mm/dd`), `serialNumber`, optional `speechText`. Video maximum 5 MB. The OpenAPI description states score thresholds. This decision does not adopt them. D-119 human review remains after a stored provider result. Provider failure is temporary unavailability, not rejection. The 23:00–07:00 timezone is still unconfirmed, so the server does not apply a local clock block.
  4. Company information, board members, and authorized signatories use query `companyId`. Member match uses `nationalCode` and `legalId`. A member match is not signing authority. These builders are not called until a stored company identifier exists. OCR and identification inquiry are not added as required checks.
  5. Token refresh is not called. The OpenAPI path is `POST /dev/v2/oauth2/token/refresh`, and that operation's description still says `POST /dev/v2/oauth2/token`. Client-credentials acquisition stays on `POST /dev/v2/oauth2/token`. D-138 is not activated. `participationBlocked` and the limited dashboard stay closed.
- **Amendment 2026-12-21 (TASK 09 — complete Finnotech integration; owner instruction to integrate the Iranian individual and corporate journeys through identity-service and to prepare identification inquiry and OCR):**
  1. Item 4 is superseded for KYB inputs. The legal-entity operator enters the company national ID (`شناسه ملی`, 11 digits) and the registered CEO's national code (10 digits) in Main. Identity stores them on `organization.company_national_id` and `organization_operator.ceo_national_code`. `companyId` for company information, board members, and authorized signatories is the company national ID. Member match sends the CEO national code as `nationalCode` and the company national ID as `legalId`. The provider has not confirmed that `legalId` is the company national ID; this stays an open provider clarification.
  2. Four corporate checks run as separate checks on three independent cases: company information on `company_kyb`; board listing and member match on `ceo_kyc`; authorized signatories on `authority`. A member match is not signing authority. A well-formed provider refusal is `indeterminate`; a malformed or unusable body, a rejected access token (401), a timeout, network error, or 5xx is `technical_failure` and leaves only that case open for a retry (D-120). Provider results are evidence for human review; no case is approved automatically.
  3. Identification inquiry (`kyc:identification-inquiry:get`) and OCR (`kyc:ocr-verification:post`) have prepared adapters and Admin service toggles. No applicant journey calls them or requires them.
  4. Token handling: client-credentials tokens are cached per credential version, environment, and scope, renewed before expiry by a new client-credentials request, and dropped on a provider 401. Item 5 stands: refresh is not called until the provider confirms one wire path.
- **Amendment 2026-12-21 (TASK 09 — finalize; owner instruction: keep refresh disabled until its wire URL is confirmed, prevent live membership matching until `legalId` semantics are confirmed, and do not infer provider entitlement solely from token issuance):**
  1. Member match (`kyb:match-legal-id-with-members:get`) is a pending contract. Identity never calls it and Admin refuses to enable it (`FINNOTECH_SERVICE_CONTRACT_PENDING`), even if a published settings file enables it. Corporate KYB readiness needs company information, board members, and authorized signatories only; the CEO case carries the board listing as its provider evidence. Lifting the gate needs the provider's written confirmation of `legalId`, an owner decision recorded here, and a reviewed code change that clears `FINNOTECH_CONTRACT_PENDING`.
  2. Admin shows a service as entitled only after identity recorded a provider-served call for that operation. A token response that omits the scope shows "not entitled"; a token that lists it shows "unknown". Token issuance alone proves authentication, not entitlement.
  3. Item 5 and amendment item 4 stand: `FINNOTECH_REFRESH_WIRE_PATH` stays empty and no code path calls refresh.
- **Amendment 2026-12-21 (TASK 11 — contracted scope reconciliation; owner instruction to reconcile the supplied Finnotech contract with D-139/D-140 and the implementation):**
  1. **Contracted scopes.** The owner supplied this list (client-credential type): `messaging:chapar:post`, `kyc:identification-inquiry:get`, `kyc:sms-shahkar-send:get`, `kyc:death-status-inquiry:get`, `kyc:compare-live-video-with-national-card-image:post`, `kyb:match-legal-id-with-members:get`, `kyc:foreigner-id-inquiry:get`, `kyb:board-members:get`, `kyb:company-info:get`. It was compared against the same public OpenAPI as D-140 (SHA256 unchanged).
  2. **Not contracted.** These implemented operations are not in the contract: `facility:shahkar:get` (mobile ownership), `facility:finnotext-otp:post` (SMS delivery), `kyb:authorized-signatories:get` (signing authority) and `kyc:ocr-verification:post`. Their adapters stay in place but cannot work under this contract. Admin shows them as not entitled once a token response omits the scope.
  3. **Pending provider confirmation.** These operations are added but can never be called or enabled (`FINNOTECH_CONTRACT_PENDING`):
     - `kyc:sms-shahkar-send:get`: the public OpenAPI documents `GET /facility/v2/clients/{clientId}/shahkar/smsSend` under scope `facility:sms-shahkar-send:get`, with `smsSent` as its only result and no step to verify the sent code.
     - `messaging:chapar:post`: absent from the public OpenAPI.
     Neither is treated as equivalent to the ownership or possession checks.
  4. **Death-status inquiry** (`GET /kyc/v2/clients/{clientId}/deathStatusInquiry`, query `nationalCode`, `birthDate` `yyyy/mm/dd`, `trackId`) and **foreign-national inquiry** (`GET /kyc/v2/clients/{clientId}/foreignerIdInquiry`, query `foreignerId`, `birthDate`, `trackId`) have typed adapters and Admin toggles that are off by default. Death status maps `زنده`/`مرده` exactly. Any other text is `unrecognized`. No result rejects an applicant automatically.
  5. **Network prerequisite.** On 2026-12-21, Finnotech's edge returned HTTP 403 ("blocked from your IP or your location") for `api.finnotech.ir`, `sandboxapi.finnotech.ir` and `mcp.finnotech.ir`. This happened from the development VPS egress and from the identity container. No live call is possible until Finnotech allows that egress.
  6. **Supplied file.** The MCP connection key is a credential for Finnotech's MCP documentation service. It is not an API credential and is never stored by Hamsu. The `value` and `refresh token` fields are a token response's `result.value` and `result.refreshToken`. Admin needs the client ID, client secret and caller national ID, not tokens.
- **Affected documents:** `user-registration-authentication.md` §17.1.6; `user-journeys.md` RA9; `kyc-eligibility.md`; `rbac.md` §15; `implementation-readiness.md` §2.3; `data-models.md` §2.5B–§2.5C; `operations-runbooks.md` §1.10; this Decision Log.
- **Effect:** Opens the verified Iranian request contracts behind the existing Admin gates. Does not provision credentials, contract scopes, deploy the service, or approve an applicant from a provider score.

- **Amendment 2026-12-25 (owner instruction):** The HTTP 403 of amendment 2026-12-21 item 5 is a network restriction. It is not evidence about any contracted scope. The three states are kept apart: **not contracted** (the list in item 2 of that amendment), **blocked by network restrictions** (all Iranian provider hosts until the Iranian server exists), and **unverified provider capability** (the items pending provider confirmation).
- **Amendment (2026-12-30, second directive, D-342):** each case of the company check calls only its own provider service. A service that is not available is named for that case and does not stop the others. Eligibility is unchanged.
- **Amendment (2027-01-01, owner confirmation):** `facility:shahkar:get` (mobile ownership) is a contracted scope; it leaves the list in item 2 of the amendment of 2026-12-21. The owner confirmed that the service is part of the contract and active, and a credential check of the same day returned a token that names the scope. The other three operations of that item stay not contracted. This switches nothing on: the service stays off in the Admin Panel, and a real check needs the published identity consent, a known price with a limit, and the owner's go-ahead right before it.

### D-141 — Final KYC decide: Admin checks `kyc:decide`; identity applies the case

- **Date:** 2026-12-17
- **Status:** Confirmed
- **Approver:** Product owner (explicit chat instruction against the Docs v6.1 baseline: Admin checks current `kyc:decide`; identity authenticates the Admin backend with the selected caller credential below and applies the case)
- **Decision:**
  1. This amends only the final KYC approve/reject part of Decision **D-060**. Other Admin command APIs stay on D-060 unchanged.
  2. The Admin backend is the sole authority for whether the operator **currently** holds `kyc:decide`. Decision **D-076** is unchanged: day-one `super_admin` holds it by default; other eligible roles need an explicit Admin RBAC grant. Grant and revocation stay auditable.
  3. The Admin backend validates the operator’s Admin IdP session and the current Admin grant on every final approve/reject. Screen visibility, browser-supplied permission or operator headers, and stale token claims are not authority. If the check is denied, the Admin backend sends no command. If Admin RBAC cannot be reached, it also sends no command. Those two failures stay distinct. The KYC case stays unchanged either way.
  4. Caller authentication for this command only: a dedicated confidential client `hamsu-admin-kyc-command` in the Admin IdP. The Admin backend obtains a short-lived access token with grant type `client_credentials`. The client access-token lifespan is **60 seconds**. The token audience is `hamsu-identity-kyc-command` (the `aud` claim). The client identity is the `azp` claim the Admin IdP issues, and it must equal `hamsu-admin-kyc-command`. The client secret is stored in Vault KV `secret/dev/admin/kyc-command-client` (`client_secret`) and rendered to a file read by the Admin backend only. There is no environment-variable secret fallback. `identity-service` does not receive the secret.
  5. Identity accepts `POST /internal/identity/kyc/final-decision` only after it verifies the token signature, issuer, audience, expiry, and `azp`. A valid operator token, a main-app token, or a token for another client does not authorize the command. The path is not routed on the public gateway. Network placement is not authentication. The previous public final-decide routes no longer apply a decision.
  6. Operator id on the command is audit context copied from the Admin session. Identity does not resolve Admin RBAC, does not read the Admin database (D-058), and does not call Admin for a permission lookup. It validates the case transition and records the outcome, reason, and operator id. Admin does not write identity business tables (D-059). Main-app consumers read the KYC or eligibility outcome only.
- **Explicitly unresolved:** Provisioning this client and Vault secret on a shared or production Admin IdP is an environment step, not a second product design. Mutual TLS is not required by this decision.
- **Affected documents:** `architecture.md` §8.5; `rbac.md` §10.3; `admin-panel.md` §3; `kyc-eligibility.md` §2; `admin-kyc-permission-matrix.md`; this Decision Log.
- **Effect:** Supersedes the proposed identity-to-Admin `kyc:decide` lookup and the KYC-specific part of D-060. Does not change D-058, D-059, D-076, or non-KYC command APIs.

### D-142 — Read-only Admin users and companies directory

- **Date:** 2026-12-20
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 08C–08H instruction after accepted TASK 08A and TASK 08B assessments)
- **Decision:**
  1. Approve the Admin directory route `/identity/parties` with Persian title «کاربران و شرکت‌ها» and English title `Users & companies`. Approve the read-only detail routes `/identity/parties/users/{userAccountId}` and `/identity/parties/organizations/{organizationId}`.
  2. Record Permission Catalog keys **`identity:users:view`** and **`identity:organizations:view`**. The user-directory permission covers every existing `user_account.account_category`, including `iranian_individual`, `non_iranian_individual`, and `legal_entity_operator`. An operator account is not an organization, a verified representative, or established authority. The organization-directory permission covers legal entities. The two keys are independently grantable. Day-one holder is the existing singleton Super Admin. Delegation uses existing Admin RBAC explicit grants. Role titles are not an authorization fallback. Neither key implies `kyc:decide`, `audit:view`, `finnotech:manage`, or grant administration.
  3. Promote `admin-menu.md` §3.2.1 from **Proposed** to **Approved and implementable** for this read-only scope only. Mutation, restriction, export, hard-delete, and D-124 command keys remain unresolved.
  4. Directory reads use Decision **D-058** controlled Identity-database reads through the Admin backend, following the D-133 operational read pattern where compliant. Access is dedicated and read-only, permission-checked before any identity query, parameterized, and limited to explicit column allowlists. The Admin backend must not write identity tables, must not expose a browser-to-database path, must not add a public identity endpoint, and must not accept a Main session. Permission-lookup or database-configuration failure fails closed.
  5. List email is masked. User-detail email is full only for an authorized `identity:users:view` holder. National ID and passport values are masked to the last four characters. Mobile values reuse the existing approved masking utility. Sensitive identifier search for national ID, passport number, or mobile number is not authorized in this increment.
  6. Admin audit history on a party workspace requires `audit:view` in addition to the relevant directory permission. Verification-decision history remains omitted until a separate visibility rule is approved.
  7. Decision **D-138** remains inactive. The directory may state that Main access-policy management is not activated. It must not display hypothetical capability grants, a policy editor, or participation eligibility as an approved computed grant.
  8. This decision does not merge KYC branches, restore `/identity/config/providers`, restore `V8__verification_check.sql`, change current V7/V8 migration ownership, introduce `company_info_evidence` as a KYB status, resolve the `under_review` check-result question, or implement D-141 command integration. The existing identity operator-bearer decide path remains a separate security-sensitive KYC integration requirement.
- **Affected documents:** `rbac.md` §15; `admin-menu.md` §3.2.1; `admin-panel.md` §3; `architecture.md` §8.5; `audit-log.md`; `implementation-readiness.md`; this Decision Log.
- **Effect:** Authorizes the read-only Admin users and companies directory and its two independent view permissions. Does not authorize mutations, KYC decide, D-138 activation, or shared-environment privilege changes.

### D-143 — Admin Panel domain `norvex407.site`

- **Date:** 2026-12-20
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK CC-01 + TASK 08J-ADMIN-TLS instruction: official Admin domain `https://norvex407.site/`, login `https://norvex407.site/login`, dashboard `https://norvex407.site/`)
- **Decision:**
  1. The Admin Panel's canonical public URL is **`https://norvex407.site/`**, served at the domain root. The certificate covers `norvex407.site` only, with no `www`, wildcard, or other subdomain. It is a separate host from the Main origin (D-135). The two hosts share no cookies, sessions, identity provider, database, or server block (D-054–D-060).
  2. TLS uses Let's Encrypt HTTP-01 through the existing edge webroot. Issuance uses the D-132 hardened `hamsu/certbot:5.12.1` image, `--cert-name norvex407.site`, and the shared certbot lock. The previous Admin certbot pin (v5.11.0) is retired for this hostname and is not used again.
  3. The edge keeps the HTTPS `default_server` with `ssl_reject_handshake`. Admin HTTPS sends `X-Hamsu-Plane: admin`, HSTS, and `X-Robots-Tag: noindex, nofollow`, and serves a disallow-all `robots.txt`. `robots.txt` is a crawler hint, not authorization. Admin HTTP keeps ACME, redirects GET and HEAD to HTTPS, and rejects every other method with `403`, so credentials are never accepted over plain HTTP.
  4. `ADMIN_PANEL_ORIGIN`, `ADMIN_PUBLIC_URL` and `ADMIN_PUBLIC_HOST` take the new origin, and `ADMIN_COOKIE_SECURE=true`. `ADMIN_MIDDLEWARE_ORIGIN` stays on the in-container loopback. Admin cookies stay host-only, with no `Domain` attribute. Admin sign-in stays a server-side call to the Admin IdP, so no Keycloak realm or client change is required. Super Admin credentials, TOTP, and RBAC are unchanged.
  5. The previous development hostname `admin.149-33-57-212.sslip.io` keeps its certificate during transition. After the new host is verified, it only redirects GET and HEAD navigation to the same path on `norvex407.site`. It drops the query string, never proxies to the Admin application, and rejects other methods. Retiring that certificate needs separate owner approval.
  6. Renewal for both the Main and Admin certificates is one host schedule in UTC: Main at 03:17 and 15:17, Admin at 03:47 and 15:47. Each run renews only its own `--cert-name` under the shared lock, with normal certbot eligibility and no forced renewal. The edge is reloaded only when that certificate actually changed, after `nginx -t` passes. A reload that fails stays pending until a later run applies it and confirms the served certificate. certbot gets no Docker socket and no extra privileges. This replaces the earlier main-only job, which reloaded the edge on every run.
  7. A daily monitor at 06:07 UTC compares the on-disk and served certificate for each approved name. It reports expiry bands (30, 14, 7, and 3 days, and expired), a missing certificate, a served/disk mismatch, an invalid served chain, a pending reload, the last renewal failure, and a missing schedule. It only logs, to syslog tag `hamsu-certbot`. No email, SMS, or third-party monitoring provider is used.
- **Explicitly unresolved:** retiring the sslip Admin certificate and the sslip Main transition certificate (neither is on the renewal schedule; they expire 2027-03-15 and 2027-03-17); delivering monitor alerts to a person; the pre-existing `127.0.0.1:3100` break-glass reset (§1.7 of `operations-runbooks.md`).
- **Affected documents:** `operations-runbooks.md` §1.6 and §1.7; `architecture.md` §8.1; `infra/nginx/admin-*.template`, `admin-public.env`; `infra/scripts/admin-public-tls-dev.sh`, `main-public-tls-dev.sh`, `certbot-renewal.sh`; this Decision Log.
- **Effect:** Moves the Admin Panel to its own canonical domain and puts both certificates on scheduled, change-gated renewal with logged monitoring. Does not change Main routing, the Main certificate, Main OIDC, Admin authentication, or RBAC.
- **Amendment (2026-12-24) — retirement of the development Admin hostname and edge hardening.** Approver: Product owner ("Final owner approval: domain retirement and security hardening"). The text above is kept as the record of the earlier decision. Where they differ, this amendment applies.
  1. The only authorized public application domains are `https://app-hamsu.com` (Main) and `https://norvex407.site` (Admin). `admin.149-33-57-212.sslip.io` is retired completely. The redirect in item 5 no longer applies.
  2. The edge refuses every other name. Over HTTP the connection closes without an answer. Over HTTPS the handshake is rejected. This covers the retired Admin name, the Main transition name `app.149-33-57-212.sslip.io`, unknown names and the bare server IP. None of them is redirected, and none reaches an application. A TLS connection opened for one approved name cannot be used with the `Host` of the other (`421`).
  3. The files of the retired Admin certificate stay on the server. Deleting them needs separate owner approval. The certificate is served to no one and is not renewed.
  4. Identity routes accept credentialed browser calls only from `https://app-hamsu.com`. The wildcard origin at Kong is removed. A foreign `Origin` on `/api/` gets `403` at the edge; the OIDC callback alone also accepts `Origin: null`, on `GET`, because a browser may send it on the redirect after the sign-in form. Calls without an `Origin`, such as server callbacks, are unaffected. CSRF tokens, the origin check on mutations and cookie attributes are unchanged.
  5. Every Admin response, sign-in included, carries `Content-Security-Policy` with `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'` and `object-src 'none'`, and `X-Frame-Options: DENY`.
  6. IP-based redirect URIs leave the Keycloak realm imports, and IP-based URL defaults leave Compose. An import does not change a realm that already exists, so the live realms need a separate, authorized check.
  7. This amendment authorizes the implementation. It does not authorize merge, deployment, certificate deletion or a change on the live server.
- **Amendment (2026-12-26) — Admin name per environment.** Approver: Product owner (same directive as the D-135 amendment of this date, whose table and items 2 to 5 apply here). Development Admin is `https://fr.norvex407.site`; `https://norvex407.site` belongs to Test/Stage. In item 1 of the amendment above, "the only authorized public application domains" are the two names of the environment. In its item 4, the accepted origin is the Main origin of the environment. The edge enforces it and identity-service grants CORS to its configured origin only; the gateway file no longer names an origin. Everything else is unchanged: separate hosts, identity providers, sessions and server blocks, and Admin cookies without a `Domain` attribute.

### D-144 — Admin KYC/KYB queues and case workspace: three separate capabilities

- **Date:** 2026-12-21
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 09 instruction: "Approve §3.2.2 and §3.2.3 for implementation under a new verified available decision ID in this PR. Preserve D-076 and D-141. Separate queue access, preliminary review and final decision permissions. Do not invent unresolved RBAC keys. Keep §3.2.4 and §3.2.5 Proposed until D-124 permissions and procedures are explicitly approved. Defer §3.2.6 to TASK 10. Expose only implemented and authorized destinations. Case details must be accessible through the queue, without a redundant standalone sidebar item.")
- **Decision:**
  1. `admin-menu.md` §3.2.2 (`/identity/kyc/queues`) and §3.2.3 (`/identity/kyc/cases/:id`) are **Approved and implementable**. The queue covers Iranian individual KYC (`iranian_individual_kyc`). Corporate cases (`company_kyb`, `ceo_kyc`, `authority`) are excluded while manual KYB is pending owner approval (item 8). The case workspace has no sidebar item.
  2. Three capabilities stay separate: **queue access** (view queues, case detail, check results, and decision history), **preliminary review** (return a submitted case to the applicant as `correction_required` with a reason), and **final decision** (approve or reject a case `under_review`). None implies another.
  3. Queue access and preliminary review have **no Permission Catalog key**. Keys stay OPEN under D-124 and are not invented. Until a key is recorded, both capabilities are **closed for everyone**. No role, title, or the singleton Super Admin holds them implicitly (owner acceptance review, TASK 09). The queue route answers 403 and is not shown in navigation. Preliminary review has no HTTP route; identity keeps the non-final transition, which records the key used once one exists. A current `kyc:decide` holder may read the case being decided.
  4. Final decision stays `kyc:decide` (D-076). It is applied only through the D-141 internal command after the Admin backend checks current `kyc:decide`. The previous public operator-bearer decide route is removed. No score threshold applies (D-119). Visual KYC provider scores are not persisted: `provider_payload_ref` keeps only the provider track reference and is not repurposed as an evidence store (`data-models.md` §2.5A).
  5. Each reviewer action writes one `verification_decision_audit` row in identity and one Admin audit row. Admin also audits queue and case views and denied attempts. Capabilities are resolved on every request, so a revoked grant or a changed singleton applies at once.
  6. Non-Iranian identity and mobile review (§3.2.4 and §3.2.5) stay **Proposed**. Their cases can be submitted from Main and stay `under_review`. Admin does not expose them, and identity refuses reviewer actions for those kinds. Representative change (§3.2.6) is deferred to TASK 10.
  7. Approval of any case does not unlock participation. D-138 stays inactive.
  8. Corporate KYB stays closed. Finnotech KYB calls stay disabled. The manual KYB procedure (company, CEO relationship, signing authority) is pending owner approval, so Main has no company submission and identity refuses reviewer actions for those kinds.
- **Explicitly unresolved:** Permission Catalog keys for queue access and preliminary review (D-124); the non-Iranian review procedure and keys (§3.2.4, §3.2.5); Visual KYC thresholds (D-119); the stored company identifier needed for Finnotech KYB inquiries (D-140 §4); where Visual KYC provider evidence is stored (scores are not persisted until a field is approved); the manual KYB procedure; how a `kyc:decide` holder reaches cases while queue access has no key; whether a granular check may record `result = under_review` (`data-models.md` §2.5A).
- **Amendment 2026-12-21 (TASK 09 — complete Finnotech integration; owner instruction: "Approve independent grantable permissions: kyc:queue:view; kyc:preliminary:review. Explicitly grant both to day-one Super Admin. Maintain independent kyc:decide authorization. Restore operational queues, review workspace, correction requests and applicant resubmission. Store approved visual scores in dedicated typed fields through forward-only migration. No automatic score thresholds."):**
  1. Items 3 and 8 are superseded. Permission Catalog keys **`kyc:queue:view`** (queues, case detail, checks, decision history) and **`kyc:preliminary:review`** (return a submitted case as `correction_required` with a reason) are recorded. Both are independently grantable and held by the singleton Super Admin as explicit day-one defaults. `kyc:decide` stays independent: no key implies another. The queue destination is shown only to `kyc:queue:view` holders. Any of the three keys opens a case detail.
  2. Preliminary review runs through `POST /internal/identity/kyc/request-missing-information`, authenticated with the same D-141 command client after the Admin backend checks current `kyc:preliminary:review`. Identity accepts only that basis and records it in `verification_decision_audit`.
  3. Corporate cases (`company_kyb`, `ceo_kyc`, `authority`) are queued and reviewable. Main submits company verification with provider-backed KYB checks (D-140 amendment). Each case is decided on its own. Approving `authority` records `signing_authority_status = established` only; it does not activate a representative (`is_active_v1` stays false; §3.2.6 remains TASK 10). *(The sentence on activation is superseded by D-290.)*
  4. Item 4 is amended for evidence storage. Visual KYC scores are stored in typed table `visual_kyc_result`, and KYB facts in `kyb_check_result`, through forward-only migration `V9__kyc_kyb_provider_evidence.sql` (`data-models.md` §2.5B, §2.5C). `provider_payload_ref` stays a reference. No score threshold applies (D-119).
  5. Items 6 and 7 stand: non-Iranian review stays Proposed, and D-138 stays inactive.
- **Affected documents:** `admin-menu.md` §3.2.2 and §3.2.3; `rbac.md` §10.3 and §15; `admin-kyc-permission-matrix.md`; `data-models.md` §2.5A–§2.5C; `admin/review/admin-menu-inventory.md`; this Decision Log.
- **Effect:** Implements the Iranian KYC case workspace with final decisions through D-141 for current `kyc:decide` holders. Queue access and preliminary review stay closed until D-124 keys exist. Does not create permission keys, grant implicit Super Admin privileges, enable non-Iranian or manual KYB review, change participation eligibility, or call Finnotech KYB services.

### D-145 — Persistence for approved opportunity and competition rules

- **Date:** 2026-12-22
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 14 instruction: "Option A approved. Extend data-models.md within the same TASK 14 PR to support all previously approved business rules… This approval covers missing persistence structures for existing approved rules only"; identifier confirmed: "D-145 is approved for the structured persistence amendment covering previously approved rules only")
- **Decision:**
  1. `data-models.md` §3 and §4 are extended with the typed columns, tables and constraints listed in its §3.4–§3.6 and §4.9–§4.12. Each one stores a rule that its cited owner already approves (`competition-rules.md`, `opportunity-publishing.md`, `state-machines.md`, and Decisions D-004, D-008–D-010, D-016, D-020, D-022, D-024, D-038, D-039, D-042, D-050, D-061, D-069, D-070, D-075).
  2. Business-critical values are typed relational columns with database constraints. `published_parameters` JSONB stays the immutable snapshot written at `Active` and is not used as a substitute for those columns.
  3. `offer_version` holds accepted versions only. A rejected submission is stored in `offer_submission_rejection`; it takes no version number and no registration number and cannot replace the effective version (`competition-rules.md` §5.6).
  4. `competition-service` keeps a local copy of the published competition parameters (`competition_opportunity`), built from events. It does not read `PG-opportunity` (D-061).
  5. The amendment is delivered by forward-only Flyway migrations (D-084): `V2` in `opportunity-service` and `V2` in `competition-service`. `V1` files are unchanged.
- **Explicitly unresolved (not settled here):** the field sets for product specifications, delivery and commercial terms, and attachments; Permission Catalog keys for publication approval, competition configuration and exceptional invalidation; the withdrawal-window value and other Admin policy ranges with no documented value; non-`IRR` fee FX inputs; the post-lock exceptional amendment procedure (IR-02).
- **Affected documents:** `data-models.md` §3.1, §3.4–§3.6, §4.9–§4.12, §12; this Decision Log.
- **Effect:** Lets Flyway implement the approved opportunity and competition rules without inventing structure at coding time. Creates no business rule, default value, permission, state or event meaning.
- **Amendment (2026-12-23, product owner, TASK 14K: "Record the three TASK 14J display columns as an amendment to D-145 where appropriate"):** `competition_opportunity` also carries `title`, `price_unit` and `quantity_unit` (TEXT NULL), copied from `opportunity.published` by forward-only migration `V3` of `competition-service`. They are display labels only: fixed at publication, written by no one but the event consumer, and never an input to validation, scoring or allocation. Rows created before `V3` keep NULL and every view must work without them (`data-models.md` §4.10).

### D-146 — Admin-managed product catalog, technical attribute engine and specification binding

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 14K instruction, §§1–3: "Implement an Admin-managed dynamic product catalog… New categories and attributes must be configurable without application redevelopment… Bind the applicable catalog and template version when submitted for approval. Preserve immutable published specifications… Use new available decision identifiers for the newly approved business rules")
- **Decision:**
  1. `opportunity-service` owns an Admin-managed product catalog: hierarchical categories, products with commercial grades, Persian and English labels and descriptions, quantity and pricing units, packaging types, standard and specification references, and an active flag on every entry. The ten initial categories (base oils, lubricants, bitumen, fuel oil, diesel, petroleum solvents, paraffin and wax, petrochemical products, additives, other petroleum products) are editable data delivered by migration, not constants in code.
  2. Each category has one specification template in numbered versions (`draft`, `published`, `retired`). A template lists the approved quantity units, pricing units and packaging types, the technical attributes and the document requirements. A published version is immutable; a change is drafted as the next version and takes effect when it is published.
  3. Attribute types: short text, long text, integer, decimal, numeric range, single selection, multiple selection, boolean, date, document reference. Each attribute configures required/optional, unit, minimum and maximum, length, display order, help text, applicability and visibility. Applicability separates an **organizer product specification** from a **participant compliance requirement**. Visibility `organizer_and_admin` keeps a value from participants.
  4. The example templates for base oils, bitumen and diesel are configuration examples. They set no required attribute, no minimum and no maximum, and state no quality standard or regulatory requirement.
  5. A draft may be saved incomplete. On submission for approval the category's published template version is bound to the opportunity and a snapshot of the category, product, units, packaging, attribute definitions and values is stored with it. A draft returned by a reviewer is unbound and binds again on its next submission.
  6. From `Published` onward the product, the bound template version, the specification snapshot and the values cannot change. A later catalog or template change never alters an existing submitted or published opportunity, an accepted offer or a historical record. A remainder opportunity (D-009, D-010) inherits the parent's bound specification unchanged.
  7. A category is required to submit an opportunity, because the template version is bound through it. The quantity and pricing units of a submitted opportunity must be active catalog units approved by the bound template.
  8. Every catalog change is recorded with its operator, time, and before and after values. Concurrent edits use optimistic concurrency: a stale version is refused, never merged.
  9. Catalog management runs as internal Admin commands of `opportunity-service` outside the public gateway. Their Permission Catalog keys are not created here (D-124); until the owner records them the commands are refused for every caller.
- **Explicitly unresolved (not settled here):** the Permission Catalog keys for catalog read, catalog management, template publication; whether product catalog changes need a second approver; any mandatory technical threshold or standard per product; search and filtering of the marketplace by category or attribute.
- **Affected documents:** `data-models.md` §3.7–§3.9, §12; `opportunity-publishing.md`; `admin-panel.md` §4; `rbac.md` §15; `Docs/proposals/T14J-opportunity-product-delivery-attachments.md`; this Decision Log.
- **Effect:** Replaces the free-text product description with a configurable catalog and typed specifications. Changes no competition rule, score, allocation rule, state or event meaning.

### D-147 — Delivery and commercial terms of an opportunity (informational in MVP)

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 14K instruction, §4: "Implement configurable delivery terms… Delivery terms are informational in MVP. Do not introduce additional bidding restrictions or change allocation mathematics. Defer quantity tolerance… Lock essential commercial terms upon publication")
- **Decision:**
  1. An opportunity may state: delivery scope (domestic or international) and delivery basis from an Admin-managed list per scope; delivery country, province, city and precise location; delivery start and end dates; whether partial delivery is allowed; packaging; inspection requirements; quality certificates; and goods-payment terms.
  2. These terms are informational in MVP. None is mandatory, none restricts who may offer, and none is an input to offer validation, scoring, ranking or allocation.
  3. The precise delivery location and the producer can identify an anonymous party (D-113). They are shown only to the organizer and to authorized Admin users. Participants see country, province and city.
  4. The terms are locked at publication together with the product specification (D-146 item 6) and are inherited unchanged by a remainder opportunity.
  5. Quantity tolerance is deferred and is not modelled.
- **Explicitly unresolved (not settled here):** when and to whom the precise location and producer are disclosed after allocation; quantity tolerance; any rule that makes a delivery or payment term binding; the Permission Catalog key for delivery-list management (it follows the catalog keys of D-146).
- **Amendment (2026-12-26, OD-039):** the delivery start date stays optional; when given it is validated against the competition schedule, see D-231.
- **Affected documents:** `data-models.md` §3.7, §3.9; `opportunity-publishing.md`; this Decision Log.
- **Effect:** Adds descriptive commercial terms to an opportunity. Creates no bidding restriction and leaves allocation mathematics unchanged.

### D-148 — Opportunity and offer attachments

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 14K instruction, §5: "Implement according to D-086 and architecture.md. Approved initial limits: PDF, JPG, JPEG, PNG; Maximum 10 MB per file; Maximum 50 MB total opportunity attachments; Five-minute signed download URL lifetime; Audit every authorized download request… If secure storage or antivirus infrastructure is unavailable, complete isolated implementation and fail closed operationally")
- **Decision:**
  1. Accepted file types are PDF, JPG/JPEG and PNG. The declared content type, the file extension and the file signature must all agree; a mismatch is refused.
  2. Initial limits, held as published configuration values and not as code constants: 10 MB per file (`documents.max_file_bytes`), 50 MB for the attachments of one opportunity (`documents.max_total_bytes`), and a signed download URL lifetime of five minutes (`documents.download_url_ttl_seconds`). The same total applies to one participant's evidence on one opportunity.
  3. Files are kept in private object storage (D-086) under random identifiers that carry no file name. No permanent or public URL exists. A download is a signed URL of the owning service, bound to the requesting party and the document, re-authorized when it is used, and sent as an attachment with headers that prevent rendering, sniffing, caching and script execution.
  4. Every file is quarantined until an antivirus scan reports it clean. `clean` and `infected` are final. If storage, the scanner or the signing key is unavailable, uploads and downloads are refused and nothing is released (fail closed).
  5. Every authorized download request is recorded in an append-only log before content is released. File names are never written to logs.
  6. Document requirements are configured per category template and per opportunity, for the organizer and for participants. An opportunity is submitted only when every required organizer document is attached and every attached document is clean.
  7. Automated validation and human content review are separate. The organizer is responsible for anonymizing its documents. An authorized Admin reviewer checks each organizer document for identifying content, and an opportunity is not approved while any attached document is unreviewed or rejected (D-113).
  8. Participants see only organizer documents that are clean and approved, on a published opportunity, without the original file name. A participant's evidence is readable only by that participant and by authorized Admin users; it is never shown to the organizer or to a competing participant.
  9. When an opportunity asks participants for a required declaration or document, an offer is accepted only while that participant's compliance is complete. `competition-service` learns this through events and refuses otherwise (fail closed); it never reads `PG-opportunity` (D-061).
  10. Documents of a submitted or published opportunity cannot be added, replaced or removed. A remainder opportunity links the parent's approved document versions; nothing is copied.
- **Explicitly unresolved (not settled here):** the Permission Catalog key for document review and Admin document access; retention period and deletion of stored files; disclosure of participant evidence to the organizer after allocation; the shared attachment platform for other domains (KYC/KYB documents and contract files keep their own owners); the production antivirus engine, its image and signature-update process (D-132 evaluation pending); upload size limits at the public edge.
- **Affected documents:** `data-models.md` §3.7, §3.10–§3.12, §4.10, §4.13, §12; `opportunity-publishing.md`; `architecture.md` §6; `rbac.md` §15; this Decision Log.
- **Effect:** Adds private, scanned and audited attachments to opportunities and offers. Publishes nothing, and exposes no participant identity or document to an unauthorized party.
- **Amendment (2026-12-23, product owner, TASK 14L §1.B: "Maximum 50 MB of organizer attachments per opportunity. Maximum 50 MB of evidence per participant per opportunity… Keep limits configurable… Enforce limits server-side, including concurrent uploads and replacement scenarios"):** the participant total is its own published configuration value, `documents.max_participant_total_bytes` (approved value 50 MB), separate from the organizer total `documents.max_total_bytes`. Each participant has its own total per opportunity. Both totals are checked inside the transaction that holds the opportunity row, so concurrent uploads cannot pass a limit together; a replacement is a removal followed by an upload and frees room only once the removal is committed. A missing value refuses uploads (fail closed).

### D-149 — Permission keys for the marketplace catalog and for opportunity document review

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 14L instruction, §1.A: "Approve these independent permission keys: catalog:view, catalog:manage, catalog:publish, opportunity_document:review… Do not automatically grant these permissions to existing operational roles without an approved mapping")
- **Decision:**
  1. Four Permission Catalog keys exist: `catalog:view` (view the catalog, templates, their versions and the catalog audit history), `catalog:manage` (create and edit categories, products, units, packaging types, delivery bases and draft templates), `catalog:publish` (publish a draft specification template, subject to D-150) and `opportunity_document:review` (list an opportunity's documents, open clean files, approve or reject organizer documents).
  2. The keys are independent. None implies another, and no role name or wildcard stands for a key.
  3. No role holds any of them by default, `super_admin` included. An operator needs an explicit grant through the existing permission-management path (D-124); grant and revocation are audited there.
  4. The Admin backend checks the operator's current grant on every request and states the checked key to `opportunity-service`, which accepts a command only with the exact key of that command.
- **Explicitly unresolved (not settled here):** the mapping of these keys to operational roles; the keys for opportunity review, approval and rejection, competition monitoring and exceptional offer invalidation (still OPEN, still refused for everyone); whether Admin access to participant evidence becomes a capability separate from organizer-document review.
- **Affected documents:** `rbac.md` §15; `admin-panel.md`; this Decision Log.
- **Effect:** Turns the four proposed keys of TASK 14K into catalogued, grant-only permissions. Grants nothing to anyone.

### D-150 — Maker-checker separation for specification template publication

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 14L instruction, §1.E: "Approve maker-checker separation for publication of product specification templates… The author cannot approve their own version. Record the complete audit history. Preserve previously published versions")
- **Decision:**
  1. A draft template version is created and modified by operators holding `catalog:manage` and is published by an operator holding `catalog:publish`.
  2. An operator who created or modified a draft version cannot publish that version. This holds when the operator has both keys, and for every editor of the version, not only its first author. The catalog audit history is the record of authorship.
  3. A refused publication changes nothing: the draft stays a draft and the published version stays in force.
  4. D-146 is otherwise unchanged: published versions are immutable, earlier versions stay readable, and opportunities stay bound to the version they were submitted with.
- **Amendment (2026-12-25, owner decision "OD-011, Part 1"):** completed by D-199: one Super Admin approval and publication authority for every approved administrative configuration and content module.
- **Explicitly unresolved (not settled here):** whether other catalog changes (categories, products, reference lists) need a second approver.
- **Affected documents:** `data-models.md` §3.8; `admin-panel.md`; `rbac.md` §15; this Decision Log.
- **Effect:** One operator alone can no longer change the specification template that new opportunities are bound to.

### D-151 — Disclosure of delivery details after final allocation

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 14L instruction, §1.C: "Keep participant identities, exact delivery addresses, producer identities and confidential information protected during competition. After final allocation, disclose only the operationally necessary information to authorized counterparties, subject to existing contractual rules. Preserve D-148 participant-document confidentiality")
- **Decision:**
  1. During the competition D-113 and D-147 item 3 stand unchanged: participant identities, the exact delivery location and the producer are not shown to participants.
  2. When an allocation is finalized (commitment signatures complete, D-111, D-112), the participant holding that allocation is shown the producer and the exact delivery location of that opportunity. No other participant is, and the marketplace list never carries them.
  3. `opportunity-service` learns the fact from the `allocation.finalized` event, which names the participant party, and keeps it as an append-only record; it does not read `PG-competition` (D-061).
  4. A participant's evidence stays readable only by that participant and by authorized Admin users (D-148 item 8). It is not disclosed to the organizer after allocation.
  5. Disclosure of party identities between counterparties follows the commitment and contract rules (D-111, D-112) and belongs to the services that own them. Exchange of contract-specific documents needs its own approved authorization model and is not provided here.
- **Explicitly unresolved (not settled here):** the authorization model for contract-specific document exchange; any disclosure to a participant whose allocation is confirmed but not yet finalized.
- **Affected documents:** `data-models.md` §3.13; `opportunity-publishing.md`; `proposals/T14-marketplace-integration-contracts.md`; this Decision Log.
- **Effect:** Closes the post-allocation disclosure question left open by D-147 for the delivery details the marketplace holds. Discloses nothing before finalization.

### D-152 — Automatic bidding obeys the participation and compliance requirements of a manual offer

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 14L instruction, §1.D: "Manual and automatic bidding must obey identical participation and compliance requirements… Suspend automatic submissions. Explain the reason to the affected participant. Preserve existing valid offers… Revalidate eligibility before every automatic submission. Respect the approved automatic-bidding schedule. Do not silently submit missed offers")
- **Decision:**
  1. Before every automatic submission the same requirements as for a manual offer are checked again: the participant's compliance for the opportunity (D-148 item 9) and the participation eligibility decision of identity for the account that configured the instruction.
  2. While a requirement is unmet, or eligibility cannot be verified, the check submits nothing (fail closed). The instruction stays active, its checks keep their schedule (D-004), and the reason is kept and shown to that participant only.
  3. The participant's existing valid offer is not withdrawn or changed by a hold.
  4. The first check that finds the requirements met submits at most one revision, as any check does. Checks that were held are not made up for.
  5. `offer.autobid_suspended` and `offer.autobid_resumed` are emitted once per change of the hold reason, for notification.
- **Explicitly unresolved (not settled here):** the wording and channel of the notification (notifications.md); the identity participation-context contract itself, which is still a DRAFT owned by TASK 13 — until it exists every automatic check is held as "eligibility unverified".
- **Affected documents:** `data-models.md` §4.8; `competition-rules.md` §6 (reference); `proposals/T14-marketplace-integration-contracts.md`; this Decision Log.
- **Effect:** Removes the difference between the manual and the automatic path. Adds no new eligibility rule.

### D-153 — Configuration publication and synchronization contract

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Operational Configuration Platform": "The owner approves the proposed configuration integration architecture subject to the following requirements… Follow D-057, D-103, D-104 and D-116. PG-config remains the sole authoritative runtime configuration source… The config.published event carries version identification and required event metadata, not configuration values… Mandatory maker-checker… Missing required configuration must fail closed")
- **Decision:**
  1. **Store.** `config-service` holds published versions and their entries in `PG-config`. A version is a complete snapshot of every published setting. The database refuses any edit or delete of a version or an entry; only the "current" marker moves, and only forward.
  2. **Publication.** The Admin backend publishes through an internal `config-service` route with a dedicated Admin IdP client and audience, and states the operator and the permission it verified for that operator. The request names the version it was built on; if another version was published first it is refused and nothing is written. A repeated request with the same publication id returns the version that id created. Version, entries and the `config.published` outbox row are written in one transaction.
  3. **Event.** `config.published` carries `config_version_id`, `version_no`, `published_at` and the envelope metadata. It carries no configuration value.
  4. **Retrieval.** Consumers read the current snapshot through an internal `config-service` route with a service credential. A consumer receives only the settings the registry assigns to it. Neither route is a Kong route.
  5. **Consumers.** Each consumer synchronizes on start, on `config.published` and on a periodic reconciliation. A newer snapshot replaces the whole local read model in one transaction. Applied versions only move forward; a duplicate, late or older answer changes nothing. A consumer reports the version it applied.
  6. **Fail closed.** No default is compiled into any service. A setting that is not published is absent, and the commands that need it are refused. An unreachable `config-service`, a missing credential or an unreadable snapshot changes nothing locally.
  7. **Registry.** `config-service` holds a typed registry: type, unit, structural limits, dependencies, consumer services and decision references of every setting. A setting whose value has no approved decision is marked open and cannot be drafted or published.
  8. **Maker-checker.** Drafts and approvals live in the Admin database. Anyone who created or edited a draft is its author and cannot approve or reject it. An approval counts only for the revision it was given on, so an edit voids it. Publication requires a valid approval of every draft in it. Published versions are not edited or deleted; restoring a value is a new draft, approval and publication. `config-service` also refuses a change whose stated author and approver are the same.
  9. **Bound versions.** Publishing a new version changes no version already bound to an opportunity, competition, allocation or invoice (D-069 and the lifecycle rules of each).
  10. **Readiness.** Liveness (`/health`), dependency readiness (`/ready`) and synchronization readiness (`/ready/config`) are separate. Whether a business command can run is decided by that command.
- **Amendment (2026-12-25, owner decision "OD-011: Super Admin Authority and Configurable Approval Workflows"):** the unconditional maker-checker requirement for platform configuration publication is replaced by D-193; the Super Admin needs no second person.
- **Explicitly unresolved (not settled here):** the source of the main-plane service credential for retrieval (until it is configured every consumer read is refused); the reconciliation interval, the stale-configuration policy and failure-recovery limits (`proposals/CFG-operational-configuration.md` §4, proposed for owner approval); every value in that document's decision register (§5); per-category overrides of D-022 and D-038.
- **Affected documents:** `data-models.md` §0.4, §1.1, §1.2, §6; `architecture.md`; `admin-panel.md`; `rbac.md` §15; `proposals/CFG-operational-configuration.md`; this Decision Log.
- **Effect:** Implements D-057, D-103, D-104 and D-116. Adds no configuration value and no business rule.
- **Amendment (2026-12-24):** the items left unresolved above are settled by later decisions: the reconciliation interval and the stale-configuration policy by D-157; the decision register by D-158 and D-159. Item 7 still holds, and no setting is open any more. Item 8 is extended by D-160; item 9 by D-155.

### D-154 — Configuration permission keys

- **Date:** 2026-12-23
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Operational Configuration Platform", §3: "Introduce four independent permission keys, subject to formal decision registration: config:view, config:manage, config:approve, config:publish. No implicit role grants. All grants must use the approved audited RBAC mechanism"; §8: "Register approved architectural and permission decisions using the next available decision identifiers")
- **Decision:**
  1. Four Permission Catalog keys are added: `config:view` (read settings, drafts, versions, audit and synchronization status), `config:manage` (create, edit, submit and withdraw drafts), `config:approve` (approve or reject a draft written by someone else) and `config:publish` (publish approved drafts as a new version).
  2. The keys are independent. No key implies another.
  3. No role holds any of them by default, `super_admin` included. Each operator needs an explicit grant through the audited grant interface (D-129, D-133).
  4. Holding `config:manage` and `config:approve` together does not allow approving one's own draft (D-153 item 8).
- **Amendment (2026-12-25, owner decision "OD-011: Super Admin Authority and Configurable Approval Workflows"):** the unconditional maker-checker requirement for platform configuration publication is replaced by D-193; the Super Admin needs no second person.
- **Explicitly unresolved (not settled here):** the mapping of these keys to operational roles; whether the publisher of a version must differ from the authors and approvers of its drafts (not required by this decision).
- **Affected documents:** `rbac.md` §15; `admin-panel.md`; this Decision Log.
- **Effect:** Makes the configuration workflow usable only through explicit grants. Changes no other permission.

### D-155 — Fee conditions are bound when an opportunity is published

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Configuration Platform Owner Decisions and Implementation", 2026-12-24, §1: "Changes to platform fees and announced commercial conditions apply to subsequent eligible new opportunities. Previously announced opportunity conditions must not be silently changed by a later configuration publication… Bind applicable announced fee conditions at opportunity publication. Preserve the existing D-069 Active-start lock for other applicable competition parameters")
- **Decision:**
  1. **What is bound.** When an opportunity enters `Published`, `opportunity-service` copies the fee conditions then in force onto the opportunity, with the configuration version they came from: the tariff model (D-027), the Fixed percentage (D-042) or the Tiered window and schedule (D-159), the allocation response deadline and the signature deadline (D-038). The copy is immutable; the database refuses a change.
  2. **Two lock points.** Fee conditions lock at `Published` (this decision). Every other mutable published parameter, and the rule version, still lock at `Active` with their configuration version (D-069). The transaction currency still locks at publication (D-016). D-069 is not changed for the parameters it covers.
  3. **Use.** The conditions travel in `opportunity.published`. Allocation, reserve replacement (D-039), the signature deadline and every later fee step use the bound copy. `competition-service` no longer reads these settings from configuration. An opportunity without bound conditions is held, never calculated from current configuration.
  4. **Later publications.** A new configuration version applies to opportunities published after it. It changes no bound conditions and no issued invoice; invoices are not recalculated.
  5. **Remainder.** A remainder opportunity (D-009, D-010) is a new publication and binds the conditions in force when it is created.
  6. **Not an FX rule.** This binds tariff policy and deadlines. The fee FX rate is still fixed at competition end, and its fallback, hold, pinning and correction rules are unchanged (D-016, D-034–D-037, D-078, D-093, D-099, `fx-rate-policy.md`).
- **Explicitly unresolved (not settled here):** per-category overrides of D-038 deadlines; the exceptional post-lock amendment procedure (IR-02).
- **Amendment (2026-12-25, owner approval of OD-031):** cancellations caused by a verified platform failure carry no organizer penalty and do not count toward cancellation limits; see D-215.
- **Amendment (2026-12-26, OD-033):** for an automatic remainder, item 5, and item 4 as it concerns a later publication, are replaced by D-225: it inherits the parent's fee conditions and financial rule versions.
- **Affected documents:** `opportunity-publishing.md`; `competition-rules.md` §3.4; `fees-invoices-payment.md` §3; `data-models.md` §3, §4; `architecture.md`; `proposals/CFG-operational-configuration.md`; this Decision Log.
- **Effect:** Closes finding F1 of the configuration release-gate review. Reconciles with D-069 by naming two lock points.

### D-156 — Document size limits are 1024-based byte counts

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Configuration Platform Owner Decisions and Implementation", 2026-12-24, §2: "Use the binary 1024-based interpretation consistently throughout the platform. Per-file limit: 10,485,760 bytes. Organizer aggregate limit: 52,428,800 bytes. Participant aggregate limit: 52,428,800 bytes. Download URL validity: 300 seconds")
- **Decision:**
  1. The D-148 limits are exact byte counts with 1 MB = 1,048,576 bytes: 10,485,760 bytes per file; 52,428,800 bytes of organizer attachments per opportunity; 52,428,800 bytes of evidence per participant per opportunity. A signed download address is valid for 300 seconds.
  2. They stay published configuration values. The upload form reads the published limits from the service and checks a file against the same numbers; the service decides.
  3. A transport limit (gateway, body parser) may be larger than the file limit to carry request overhead. It never raises the file limit, which is enforced on the received bytes.
- **Explicitly unresolved (not settled here):** the edge gateway body limit for the upload route, which is a gateway change owned by the infrastructure coordinator (`proposals/CFG-operational-configuration.md` §6). *Settled by the amendment below.*
- **Affected documents:** `architecture.md`; `data-models.md` §6.5; `operations-runbooks.md` §1.13; `proposals/CFG-operational-configuration.md`; this Decision Log.
- **Effect:** Closes finding F2. Changes no limit: it fixes the unit of D-148.
- **Amendment (2026-12-24, product owner, "Agent2 Owner Approval and Continuation" §1: "The D-156 documentation amendment is approved… This approval is for documentation alignment only. Do not introduce additional runtime changes."):** records the implementation introduced by PR #41 (merge commit `0e5417d`). It settles the item left unresolved above and changes no limit.
  1. **Business limits (unchanged, enforced by `opportunity-service` on the received bytes):** at most 10,485,760 bytes per file; at most 52,428,800 bytes in total within each approved scope (organizer attachments per opportunity; evidence per participant per opportunity). A signed download address is valid for 300 seconds.
  2. **Transport limit (not a business limit):** the upload route `POST /api/v1/opportunities/{uuid}/documents` carries the file as the raw request body, not multipart. That route alone accepts a request body of at most 12,582,912 bytes (12 MiB) at the edge nginx, at Kong and at the service raw-body parser. The difference to the file limit is transport allowance only: a file over 10,485,760 bytes is refused even when the request passes the transport limit.
  3. No other API route has a larger request limit than before. Attachment authorization, quarantine, malware scanning and confidentiality requirements (D-148) are unchanged.
  4. **Status on 2026-12-24:** merged to `main` in PR #41. **Deployment not verified:** the only `deploy-vps` run for `0e5417d` (run 51553839334, 2026-12-24T09:17Z) failed, the last successful run (51415674470, 2026-12-23T19:11Z) deployed `ac5bf20`, which precedes PR #41, and the host could not be read (SSH unreachable). Deployment needs its own owner authorization; the steps are in `operations-runbooks.md` §1.13.

### D-157 — Configuration synchronization and outage policy

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Configuration Platform Owner Decisions and Implementation", 2026-12-24, §4: "Reconciliation interval: 60 seconds. Operational alert: after 300 seconds without successful synchronization. Block new opportunity publication and new competition activation after 900 seconds without successful synchronization. Active competitions continue using their previously bound rules… Measure staleness from the last successful validated synchronization, not the publication timestamp")
- **Decision:**
  1. Each consumer reconciles with `config-service` every 60 seconds, besides synchronizing on start and on `config.published`.
  2. The synchronization age is the time since the last successful validated synchronization. A comparison that finds the applied version still current is such a synchronization and resets the age. The publication time of a version plays no part. The state is stored in the consumer's database and survives a restart.
  3. At 300 seconds without a successful synchronization the consumer raises one operational alert; at 900 seconds one more. Neither is repeated during the same outage. Recovery is announced once.
  4. From 900 seconds, publishing a new opportunity (including a remainder) and activating a competition are refused with `CONFIGURATION_STALE`. A consumer that never synchronized is treated the same way.
  5. Active competitions keep their bound rules, and existing obligations keep their bound conditions (D-069, D-155). No security control is relaxed during an outage.
  6. The block ends only with a successful synchronization, which applies the latest published version first. A blocked activation or remainder stays pending and runs then.
  7. Starting without a required setting stays fail closed (D-153 item 6).
- **Explicitly unresolved (not settled here):** delivery of the alert to people: the consumers emit `config.sync_stale`, `config.sync_blocked` and `config.sync_recovered` events and a log line; no approved alert channel exists yet (`proposals/CFG-operational-configuration.md` §6).
- **Affected documents:** `architecture.md`; `data-models.md` §0.4; `proposals/CFG-operational-configuration.md` §4, §7; this Decision Log.
- **Effect:** Settles the reconciliation interval and the stale-configuration policy that D-153 left open.
- **Clarification 2026-12-25** (Product owner, explicit instruction "D-157 restriction semantics and financial consistency"): a synchronization event reports a restriction only when the service that sent it enforces one. `competition-service` enforces none, so its events carry `restriction_active: false`; its outage is still reported. No command restriction is added to make the flag true. A synchronization failure never cancels a running competition, an allocation or a contract, never changes announced financial conditions, never reopens a closed competition and never recalculates an obligation. Invoice issuance is not prohibited because a configuration copy is stale: it uses the fee conditions frozen at publication (D-155), never unfrozen configuration values, and never newer values after recovery; when a required input is missing no invoice is issued, no rate is invented and no other fee model is substituted. Detail: `proposals/CFG-operational-configuration.md` §14.6. The thresholds of 60, 300 and 900 seconds are unchanged.
- **Clarification 2026-12-25, reading of the events** (Product owner, explicit instruction "D-180 design approval and implementation authorization", §8): a reader infers no restriction from the sending service's name. A valid non-empty `restricted_operations` states the exact restrictions; a valid empty list states none; a missing, invalid or contradictory list means the restriction status is unknown, which is shown neither as restricted nor as unrestricted while the incident and warning are kept. Enforcement under D-157 is unchanged and no single-operation restriction is introduced. Detail: `proposals/CFG-operational-configuration.md` §14.4 rule 10.

### D-158 — Initial configuration values

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Configuration Platform Owner Decisions and Implementation", 2026-12-24, §7 R1–R7)
- **Decision:** The following values are approved as the documented values of their settings. They take effect only through Draft → Review → Approve → Publish → Synchronize; none is a code constant and none is inserted into a database directly.
  1. **Transaction currencies (R1).** `publishing.currency_allowlist` = `IRR` only. Another currency may be enabled later through authorized configuration once the FX and financial infrastructure is operational; until then the registry refuses any other entry. D-016 and D-036 are unchanged.
  2. **Business time zone (R2).** `publishing.platform_timezone` = `Asia/Tehran`, used for calendar-day rules such as the daily publication limit (D-020). Timestamps are stored in UTC; the server's local zone is never used.
  3. **Rules identifier (R3).** `competition.rule_version` = `competition-v1`. It names the competition rules and is distinct from the configuration version number; historical values stay in the immutable versions.
  4. **Automatic bidding (R4).** `autobid.default_interval_seconds` = 120; `autobid.min_interval_seconds` = 60, enforced by the command and shown by the form. There is no maximum interval. D-004 and D-152 controls are unchanged.
  5. **Competition duration (R5).** `policy.min_duration_minutes` = 240 and `policy.max_duration_minutes` = 1,440, both ends included, minimum ≤ maximum. This is the length of the competition (end − start), not the publication-to-start lead time (D-022). Submission is refused outside the range or when the range is not published. D-025 is unchanged: no competition-time extension.
  6. **Remainder start delay (R6).** `remainder.start_delay_minutes` = 60. A remainder (D-009, D-010) starts that long after it is created and runs for the parent's duration; it is a new opportunity, not an extension. When the configuration it needs is unavailable the request is kept as a pending operation and retried; one parent never gets two remainders.
  7. **Quantity tolerance (R7).** None. There is no automatic positive or negative quantity adjustment, settlement difference or allocation rounding tolerance, and no setting for one.
- **Explicitly unresolved (not settled here):** FX provider identities, credentials and quotation units for any non-IRR pair (the FX rules themselves are already decided: D-016, D-034–D-037, D-078, D-093, D-099).
- **Affected documents:** `opportunity-publishing.md`; `competition-rules.md` §6; `data-models.md` §6.5; `proposals/CFG-operational-configuration.md` §5; this Decision Log.
- **Amendment (2026-12-26, OD-044):** the maximum duration is also limited by the daily operating window (D-236 items 4 to 6).
- **Amendment (2026-12-26, OD-044):** the configured minimum also binds authorized scheduling exceptions and is never hardcoded (D-263).
- **Effect:** Closes register items R1–R7. With D-159 no registry setting remains open.

- **Amendment (2026-12-26, OD-044):** where a remainder schedule was approved, it decides the start (D-236 items 27 and 28, TD-032).
- **Amendment (2026-12-30, second directive, D-338):** an automatic remainder competition starts at least 1440 minutes after its publication. The published 60-minute remainder start delay is replaced through the configuration process; no value is changed by this entry.

### D-159 — Tiered tariff is configurable through the Admin Panel

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Configuration Platform Owner Decisions and Implementation", 2026-12-24, §7 R8: "Tiered tariffs must be configurable through the Admin Panel. Support both the approved Fixed and Tiered tariff models… The illustrative rates and brackets discussed with the owner are NOT approved commercial values. Do not seed or activate illustrative rates")
- **Decision:**
  1. Two settings carry the Tiered model of D-027 and D-041: `fees.tiered_window_days` (the rolling window `X`) and `fees.tiered_schedule` (ordered tiers, each with an upper volume bound in whole IRR and a percentage; a tier covers volumes above the previous bound up to and including its own, as in D-046; the last tier has no bound). One schedule serves both sides (D-041).
  2. They follow the same typed validation, versioning, maker-checker approval, immutable publication and audit as every setting.
  3. No tier bound, rate or window is seeded, documented in the registry or activated by this decision. *(Amended by D-170 on 2026-12-24: the owner's default window and schedule are documented in the registry as draft values; still nothing is seeded or activated.)* The Fixed 1.0% model (D-046, D-048) stays available and stays the documented model.
  4. `fees.tariff_model` = `tiered` cannot be published without both settings, and `fixed` cannot be published without `fees.fixed_percent`. An incomplete model refuses opportunity publication; Fixed is never used in place of Tiered.
  5. The volume calculation is unchanged (D-028, D-029). Until an authoritative settled-volume source exists, an allocation whose bound model is Tiered is held (`tiered_tariff_inputs_unavailable`).
- **Explicitly unresolved (not settled here):** the commercial Tiered values to publish; the service that provides each party's settled volume.
- **Affected documents:** `fees-invoices-payment.md` §3; `admin-panel.md`; `data-models.md` §6.5; `proposals/CFG-operational-configuration.md` §5; this Decision Log.
- **Effect:** Closes register item R8. Publishes no tariff.

### D-160 — Persian-only Admin Panel and complete configuration change evidence

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Configuration Platform Owner Decisions and Implementation", 2026-12-24, §3: "Record every contributor and action involved in configuration changes… Approval must bind the exact approved revision. An author or editor must not approve their own draft"; §6: "The entire Admin Panel must have a consistent Persian interface. Remove the isolated English-language switch from the configuration page. Preserve reusable translation resources")
- **Decision:**
  1. **Language.** The Admin Panel is Persian only, right to left. The configuration page has no language choice. Technical identifiers and Latin values are shown in left-to-right runs. The English texts of the configuration screens are kept as a resource for a possible Admin-wide localization. The Main application's bilingual behaviour is unchanged.
  2. **Draft history.** Every action on a configuration draft (create, edit, submit, withdraw, approve, reject, publish) is recorded in an append-only history in the Admin database, in the transaction that performs it: operator (Admin IdP subject), time, draft revision, the value and the value before it.
  3. **Version evidence.** A published version stores, for each change: the original author, every later editor, the approver, the publisher, the approved draft revision and its time, the previous and the new value, and the draft's action history. It is part of the immutable version.
  4. **Approval.** An approval is given on one revision and is valid only for it. Nobody who created or edited a draft may decide on it; `config-service` also refuses a publication whose approver is among the stated contributors.
- **Explicitly unresolved (not settled here):** whether the publisher must differ from the authors and approver (not required, as in D-154).
- **Affected documents:** `admin-panel.md`; `data-models.md` §1.1, §1.2, §6.1; `proposals/CFG-operational-configuration.md`; this Decision Log.
- **Effect:** Closes finding F4. Extends D-153 item 8; changes no permission.

### D-166 — Tiered volume window: complete Asia/Tehran calendar days

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Approved Tiered Fee Rules and Configuration Release", 2026-12-24, §1)
- **Decision:**
  1. The Tiered window is counted in complete calendar days of `Asia/Tehran`. For an allocation created on Tehran date `D` with window length `X`, the window starts at 00:00 Tehran on `D − X` (inclusive) and ends at 00:00 Tehran on `D` (exclusive). The current, incomplete day is excluded.
  2. A party's tier changes only at Tehran midnight. Times are stored as UTC instants; day boundaries come from the time-zone rules.
  3. The window length is configurable through the Admin workflow (`fees.tiered_window_days`). Its initial default is 30 days. The owner selected it as the initial configuration proposal under the instruction to provide defaults; it is a draft value and is published only through maker-checker.
  4. The window length and schedule bound to an opportunity at publication stay immutable (D-155).
  5. Late facts: the volume of a day is fixed at its start. An entry recorded on day `D` does not count for allocations of day `D`, even when it qualified earlier; it counts from the next day while it is inside the window. Delayed processing never changes a tier during the day.
- **Explicitly unresolved (not settled here):** none.
- **Affected documents:** `fees-invoices-payment.md` §3; `proposals/FEE-tiered-settled-volume.md`; this Decision Log.
- **Effect:** Settles the window form left open by D-027 and D-159. Changes no stored determination.

### D-167 — Settlement qualification and trading-party aggregation

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Approved Tiered Fee Rules and Configuration Release", 2026-12-24, §2, §3, §8)
- **Decision:**
  1. Settled volume is credited only when both hold: the parent opportunity is `Closed, allocated`, and the liable party's own fee invoice is fully settled under authorized confirmation. The qualification instant is the later of the two authoritative times. D-028 and D-029 are unchanged.
  2. A partial payment, an allocation alone or an unconfirmed payment creates no credit.
  3. Volume is aggregated per stable, verified trading-party identity, with its organizer and participant activity together. It is never aggregated by login account, username, email or individual representative.
  4. The two liable parties of one allocation are qualified independently.
  5. Where the authoritative trading-party identity is unavailable, nothing is credited and no identity or eligibility mechanism is invented or activated.
  6. IRR is the only enabled transaction currency. Non-IRR settled volume stays disabled until the approved FX infrastructure is operational. It is a mandatory tracked dependency: conversion uses the opportunity's fixed fee FX rate. Existing FX decisions are unchanged.
- **Explicitly unresolved (not settled here):** the authoritative source of the trading-party identity for `competition-service`.
- **Affected documents:** `fees-invoices-payment.md` §3; `proposals/FEE-tiered-settled-volume.md`; this Decision Log.
- **Effect:** Settles the counting instant and the role question. Preserves D-028, D-029.

### D-168 — Correction of an erroneous payment confirmation: singleton Super Admin only

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Approved Tiered Fee Rules and Configuration Release", 2026-12-24, §4)
- **Decision:**
  1. Only the singleton Super Admin may authorize the withdrawal or correction of an erroneous payment confirmation. The authority is not delegable. No other business permission is created or inferred.
  2. The correction command requires the current authenticated Super Admin identity, a mandatory reason and supporting evidence, the original confirmation and ledger references, and idempotency with replay protection. It writes an immutable correction record with before and after values, time and actor.
  3. Corrections are appended to the ledger; no row is edited or deleted. A credit is reversed at most once. A reversal counts only where the credit it withdraws counts, so a total cannot become negative and a credit outside the window is not subtracted.
  4. Corrections apply prospectively under the calendar-window rules of D-166. Historical invoices are never recalculated automatically.
  5. The historical-approval semantics of D-162 are preserved.
- **Explicitly unresolved (not settled here):** none.
- **Affected documents:** `fees-invoices-payment.md` §3, §8; `proposals/FEE-tiered-settled-volume.md` §5; this Decision Log.
- **Effect:** Defines the only path that can reduce credited volume. Adds no permission key.

### D-169 — Historical settled volume is backfilled from authoritative records

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Approved Tiered Fee Rules and Configuration Release", 2026-12-24, §5)
- **Decision:**
  1. Verifiable historical settled volume is imported from authoritative allocations, invoices and payment confirmations.
  2. The import requires read-only source reconciliation, a dry-run report, duplicate detection, idempotency, exclusion of synthetic and test records, complete source attribution, and explicit approval before any live import.
  3. A missing or incomplete ledger is not a valid zero-volume history: Tiered allocations of the affected party are held.
- **Explicitly unresolved (not settled here):** none.
- **Affected documents:** `fees-invoices-payment.md` §3; `proposals/FEE-tiered-settled-volume.md`; this Decision Log.
- **Effect:** Settles the history question. Authorizes no live import.

### D-170 — Default Tiered schedule (amends D-159 item 3)

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Approved Tiered Fee Rules and Configuration Release", 2026-12-24, §6, §7, §11)
- **Decision:**
  1. Initial configurable defaults: window 30 days (D-166) and, in IRR, settled volume 0 through 100,000,000,000 at 1.0%; above 100,000,000,000 through 500,000,000,000 at 0.8%; above 500,000,000,000 through 1,000,000,000,000 at 0.6%; above 1,000,000,000,000 at 0.4%.
  2. The percentage of the tier that holds the party's settled volume applies to the whole fee basis of the new allocation. Brackets are not marginal. The new allocation never contributes to its own tier (D-029).
  3. Thresholds, rates and window length stay configurable and versioned through the approved Admin workflow.
  4. **Amendment of D-159 item 3:** the defaults are now documented in the registry so that they can fill an initial draft. They do not bypass maker-checker approval and do not become active by themselves. The documented model stays Fixed.
  5. Fixed stays an independent model and is never substituted for unavailable Tiered inputs.
  6. The settled-volume ledger follows `proposals/FEE-tiered-settled-volume.md`: Flyway migrations, append-only records, immutable fee-determination evidence. It may be delivered in a separately reviewable change; until then a Tiered allocation is held (D-159 item 5).
- **Explicitly unresolved (not settled here):** none.
- **Affected documents:** `fees-invoices-payment.md` §3; `admin-panel.md`; `proposals/FEE-tiered-settled-volume.md`; `proposals/CFG-operational-configuration.md`; this Decision Log.
- **Effect:** Supersedes the owner's statement of 2026-12-24 that the discussed rates were not approved values. Publishes no tariff.

### D-171 — SMS is a mandatory channel for configuration-synchronization alerts

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Approved Tiered Fee Rules and Configuration Release", 2026-12-24, §9)
- **Decision:**
  1. SMS is a mandatory alert channel for configuration synchronization. The purchased providers are Finnotech and Magfa.
  2. The alert event contract covers failure and recovery notifications, deduplication, correlation and delivery status. It is coordinated with the infrastructure owner (Agent1) and the future notification assignment (Agent3).
  3. No independent notification platform is built for it and no provider API contract is invented.
  4. An emitted alert is not a delivered alert: delivery is reported per recipient and is recorded separately.
- **Explicitly unresolved (not settled here):** the recipient list; the provider API contracts and credentials; which provider is primary.
- **Affected documents:** `notifications.md`; `proposals/CFG-operational-configuration.md` §12.2; this Decision Log.
- **Effect:** Names the channel for the alerts of D-157. Sends nothing yet.
- **Note 2026-12-25 (owner instruction; no new decision):** the official documentation of both providers is received and reviewed; the reference is `proposals/T15-communications.md` §3A. Magfa documents a send, lookup and delivery-status contract. The Finnotech material holds no operational SMS operation within the contracted scopes. Nothing is built or activated; provider priority and failover stay open.
- **Amendment 2026-12-25 (owner instruction):** Magfa is the default SMS provider (D-139 amendment of the same date). No automatic failover or duplicate send without an approved policy. The recipient list, provider credentials and live activation remain open.

### D-174 — A completed payment dated in the future is rejected

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Final Owner Decisions: Financial Integration", 2026-12-24, §3: "The owner explicitly approves rejection of completed payments whose actual occurrence timestamp is in the future. Trusted server time is authoritative… This business policy is approved for implementation")
- **Decision:**
  1. A payment whose actual occurrence time (`paid_at`) is later than trusted server time is rejected, and so is any attempt to confirm it. The time of a client device never decides validity.
  2. The rule is enforced at the authoritative backend boundary: by the producer of the confirmation, and again by the settled-volume ledger when it consumes the event. Frontend validation is a convenience only.
  3. There is no administrative override and no clock-skew tolerance.
  4. `paid_at`, `confirmed_at` and `created_at` stay independent. `confirmed_at` is the service clock at the confirmation and is never stated by a caller. All are stored in UTC; Tehran business days are computed from the instant (D-166).
  5. A scheduled payment and an unfulfilled payment commitment are not completed payments: they cannot be confirmed and never enter settled volume.
- **Explicitly unresolved (not settled here):** none.
- **Technical determination TD-025 (MasterAgent, 2026-12-26):** no tolerance is added. The ledger admits no payment while `paid_at` is later than its trusted time. A confirmation that is consistent (`paid_at` not later than `confirmed_at`) but ahead of the ledger clock is not acknowledged and dropped: it is evaluated again under the existing retry and dead-letter policy and, if still ahead, kept in the dead letter with an alert. `paid_at` later than `confirmed_at` is rejected. Built in `competition-service` (`volume-ledger.ts`, report event `fee.settlement_deferred`); the alert on the dead letter is not built.
- **Affected documents:** `fees-invoices-payment.md` §6, §7; `data-models.md` §5.4; `proposals/FEE-settlement-integration.md` part D; this Decision Log.
- **Effect:** Makes the safeguard already in the ledger a binding rule. Activates nothing.

### D-175 — Payment confirmation correction is an append-only, audited withdrawal by the Super Admin

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Final Owner Decisions: Financial Integration", 2026-12-24, §2: "The owner approves independent, append-only and audited payment confirmation correction")
- **Decision:**
  1. The original payment confirmation is never deleted and its evidence is never overwritten. A correction is a separate record that names the confirmation; the complete financial history is kept.
  2. Only the Super Admin may withdraw a confirmation (D-168). The operator's identity, authority and session are validated with the approved dual-token architecture (D-161); no temporary or caller-stated authority is accepted.
  3. A withdrawal requires a reason and records the operator identifier, the original confirmation, the time and the audit evidence. Duplicate and concurrent withdrawals of one confirmation take effect once.
  4. Ledger entries stay immutable: the withdrawal is followed by a reversal entry, and the withdrawn volume is excluded from future eligible-volume calculations. Historical fees are not rewritten (D-028, D-029, D-168).
  5. An administrative withdrawal is not a bank refund. It cancels no contract, allocation or commitment.
- **Explicitly unresolved (not settled here):** the exact invoice-settlement, ledger-reversal and reconfirmation state transitions (`proposals/FEE-settlement-integration.md` §C.6), which the owner approves before operational activation; the treatment of an actual bank refund; the consequences of a withdrawal for debt and eligibility.
- **Affected documents:** `fees-invoices-payment.md` §7; `data-models.md` §5.4; `state-machines.md` §14; `proposals/FEE-settlement-integration.md` part C; this Decision Log.
- **Effect:** Approves the correction model. The command stays closed until the state transitions are approved and the operator authorization is integrated.

### D-176 — The authoritative `payment.confirmed` producer is `contract-service`

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Final Owner Decisions: Financial Integration", 2026-12-24, §4: "Agent2 is explicitly assigned responsibility for completing the authoritative payment confirmation event producer and its financial integration")
- **Decision:**
  1. `payment.confirmed` originates only from an authoritative, successfully committed payment confirmation transaction in `contract-service` / `PG-contract` (D-063, D-110), written through the transactional outbox (D-065). No other payment registry and no new service is introduced.
  2. The versioned contract (version 1) carries: event identifier and version; payment confirmation, invoice and allocation identifiers; the canonical trading-party identifier; the confirmed amount and currency; the actual payment time and the confirmation time; correlation and causation identifiers.
  3. To publish those fields from persisted state, `payment_confirmation` also holds `paid_at`, `amount`, `currency`, `request_id`, `correlation_id` and `created_at`.
  4. The invoice stays owned by `competition-service`. The producer reads amount, currency, allocation and liable party from the invoice owner and keeps no invoice of its own; the consumer checks the event against its invoice. Delivery of an event alone never proves a payment.
  5. Settled volume is recognized once per confirmation: duplicate, delayed and out-of-order events write nothing twice.
- **Explicitly unresolved (not settled here):** the confirming command and its authorization (`payment:confirm`, D-005, after the dual-token contract is merged); how "nobody confirms their own payment" is enforced; the service-to-service reads and their provisioning; whether `causation_id` joins the shared envelope.
- **Affected documents:** `architecture.md`; `data-models.md` §5.4; `fees-invoices-payment.md` §7; `state-machines.md` §14; `proposals/FEE-settlement-integration.md` part B; this Decision Log.
- **Effect:** Settles ownership and the event contract. The producer has no route and no publisher yet: it is not operational.

### D-177 — Financial state transitions after a payment confirmation withdrawal

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Final owner decisions and Agent2 execution directive", 2026-12-24, §2 to §6: "The approved C.6 financial decisions are final")
- **Decision:**
  1. **Invoice status.** After a withdrawal the invoice settlement status is recomputed only from the payment confirmations that still stand. If one remains, the invoice stays settled. If none remains, the invoice returns to the unpaid status of the existing lifecycle (`debt_posted` when debt was posted for it, otherwise `issued`) and `settled_at` is cleared. A withdrawn, rejected, invalid, duplicated or unverified confirmation is never settlement. No new invoice status is introduced and no previous status is copied back. The status is a projection; its evidence and every transition are append-only. Amount, currency, calculation basis and fee determination never change.
  2. **Partial payments stay disabled.** No command, endpoint, UI action, workflow or event. A partial payment gives no settled volume and clears no debt. A payment confirmation is the fact of full settlement; several receipts may stand behind one confirmation, and they are not several confirmations. Existing schema elements are kept.
  3. **Bank refunds.** An actual refund is a separate financial operation and is never represented by `payment.confirmation_withdrawn`. The refund workflow stays inactive: no command, execution, event, debt or eligibility transition, ledger adjustment, UI action or contract cancellation. A future refund policy needs separate approval (D-031 stays in force).
  4. **Debt and eligibility.** When a withdrawal leaves an invoice unpaid, the outstanding debt and the existing debt restrictions apply again (D-017, D-032); a valid new confirmation clears them under the existing rules. No restriction or penalty is added. No contract, allocation, signed commitment, competition or marketplace transaction is cancelled, reopened or reversed, no invoice amount is changed and no historical fee is recalculated. Settlement is not a general authorization to participate.
  5. **Order of events.** A withdrawal received before its confirmation is kept durably; the confirmation, when it arrives, never restores settlement or volume. Reconciliation reports the differences and repairs nothing.
  6. **One correction.** The authoritative correction originates in `contract-service`. `competition-service` has no correction command and follows the event (D-175).
- **Explicitly unresolved (not settled here):** none of the above. Activation of the commands, of the publisher and of the Tiered tariff remain separate authorizations.
- **Affected documents:** `fees-invoices-payment.md` §7, §10; `state-machines.md` §14; `data-models.md` §4; `proposals/FEE-settlement-integration.md` part C; this Decision Log.
- **Effect:** Supersedes the earlier behavior that left an invoice `settled` after its only confirmation was withdrawn. Activates nothing.

### D-179 — Financial visibility for the payer and for Admin, and invoice status terminology

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Financial read contract and owner visibility policy", 2026-12-25, §1 to §3)
- **Decision:**
  1. **Payer (Main).** The payer may see the current invoice status, the original amount, the current outstanding debt, the payment date, the confirmation date, the confirmation withdrawal date, the confirmation and withdrawal history, and a later valid reconfirmation. That an earlier confirmation was withdrawn is never concealed.
  2. **Confidential from the payer.** The internal withdrawal reason, the operator's name and identity, internal administrative notes, internal correction evidence, and security and audit records. The separation is enforced at the API and serialization layers, not by frontend visibility. Confidential information is not disclosed through API responses, notifications, exports, logs or error messages. A generic localized explanation is given when a withdrawal changes the settlement status.
  3. **Admin.** Authorized operators access correction details according to their explicitly approved permissions; no permission is granted implicitly. The original confirmation, the withdrawal record, the reason, the verified operator, the timestamp, the evidence references, the previous and resulting invoice status and the complete audit history are preserved. Withdrawal stays restricted to the Super Admin (D-168, D-175).
  4. **Terminology.** `issued`: صادرشده / Issued. `debt_posted`: بدهی ثبت‌شده / Debt recorded. `settled`: تسویه‌شده / Settled. `voided`: ابطال‌شده / Voided. Payment confirmation withdrawn: تأیید پرداخت لغوشده / Payment confirmation withdrawn. No invoice lifecycle state is added for presentation. A confirmation withdrawal is not invoice voiding, a bank refund or contract cancellation.
  5. The financial services stay the source of truth; the frontend computes no financial state.
- **Explicitly unresolved (not settled here):** the Admin permission keys for reading invoices and correction details; the wording of the generic explanation; activation of menu item M07 (`main-menu.md`, D-138). The read contract itself is a proposal (`proposals/FEE-settlement-integration.md` part E) and no route is built.
- **Affected documents:** `fees-invoices-payment.md` §7; `proposals/FEE-settlement-integration.md` part E; this Decision Log.
- **Effect:** Fixes what the financial reads may expose. Builds and activates nothing.
- **Confirmation 2026-12-25** (Product owner, explicit instruction "D-179 final clarification, financial terminology and integration governance", §3 and §4): D-179 remains Confirmed. Confirmed are the payer's visibility, the confidentiality of internal correction information, the authorized Admin visibility, the terminology above, and the financial services as the source of financial state. The technical read contract (`proposals/FEE-settlement-integration.md` part E) is not approved by this decision; its pending items are listed in §E.7. "Payment confirmation withdrawn" names a financial event, not an invoice state, and is not invoice voiding, a bank refund, an allocation reversal or a contract cancellation. Presentation to align: `admin/src/lib/market-admin-labels.ts` (owned by the UI work, Agent4).
- **Additions 2026-12-25** (Product owner, explicit instruction "Final owner decisions on D-179, E-7 and E-8", §2 to §5): (a) the payer also sees the internal invoice number (D-180) and the opportunity title; for a record without a title the opportunity identifier is shown as a clearly labelled fallback and no title is invented. (b) `partially_paid` is kept only where a legitimate historical read-only representation requires it; it is no operational filter, action or capability. (c) The approved explanation shown when a withdrawal changed the settlement status. Persian: «تأیید قبلی پرداخت شما لغو شده و وضعیت صورتحساب براساس پرداخت‌های معتبر به‌روزرسانی شده است. برای پیگیری بیشتر با پشتیبانی سامانه تماس بگیرید.» English: "Your previous payment confirmation has been withdrawn. The invoice status has been updated based on valid payments. Please contact support for further assistance." It is shown only for an actual withdrawal, implies no refund, voiding or cancellation, and authorizes no external notification. (d) The payer's list does not include the confirmation identifier. Still open: final API routes and response schemas, Admin financial read permission keys, export permissions, the authorization architecture of the `contract-service` reads and commands, production activation.
- **Directions 2026-12-25** (Product owner, explicit instruction "D-180 acceptance review and financial integration directive", §4 to §9): (a) the read architecture of the proposal (Main: `GET /api/v1/invoices` and `GET /api/v1/invoices/{invoiceId}`; Admin: existing Admin backend over internal financial-service reads) proceeds, subject to final contract validation under TASK 17; ownership comes from the canonical trading party and current authorized representation, never from caller-supplied identifiers; a party barred from new trading still reads its own obligations; unknown and unauthorized invoices answer alike; M07 stays inactive until the gates pass; (b) Admin access uses the existing role and permission management with three independent permissions (invoices and confirmations; correction details; held-competition information), no hard-coded holder, no automatic grant, and correction-detail access is never inferred from confirmation authority; the withdrawal command stays with the singleton Super Admin; (c) an Excel export is to be proposed, not built; (d) `contract-service` uses the canonical dual-token architecture with its own read and command audiences; a financial command with unknown outcome is never replayed automatically and gets authoritative reconciliation; (e) held-competition visibility proceeds read-only, with no release, override or forced finalization; escalation goes through the shared communications platform with configurable recipients, thresholds and channels, and nothing is sent before approval. Permission names, export, thresholds and texts remain proposals: `proposals/FEE-settlement-integration.md` parts I, J and K.
- **Approvals 2026-12-25, release readiness** (Product owner, explicit instruction "Owner directive — PR #44 financial integration and release readiness", §1 to §5 and §7 to §9): (a) the three independent Admin read permissions are named `invoice:view`, `payment_correction:view` and `competition_hold:view`; they are approved as names only: registration in the existing catalogue is its owner's step and has not happened (2026-12-25); they are granted to nobody automatically, and change neither resource-level authorization, separation of duties nor the singleton Super Admin authority for withdrawing a payment confirmation. (b) The financial Excel export of FEE-settlement-integration.md part J is approved for implementation, not for activation: separate export permissions for ordinary invoices and for payment corrections, each enforced in the backend together with the matching read authorization; at most 10,000 rows per file; a mandatory date range; one running export per operator; bounded execution and no partial file; formula-injection protection; no public link, stored file or external preview; an audit record with operator, permission, filters, row count, file hash and time; no bank details, identity documents or evidence attachments; a D-132 review before an XLSX library is introduced. No permission is granted and nothing is activated on the live environment. (c) Held-competition escalation: default thresholds of 15 minutes, 2 hours and 24 hours, three failed retries reaching the first stage early, as configurable values of the existing Admin configuration platform; the Persian and English wording of part K is approved as draft template content; delivery only through the shared communications platform, with independent template publication approval, incident correlation, deduplication, recovery notifications and cancellation of obsolete unsent messages; no real recipient and no live notification. (d) The `contract-service` audiences are named `hamsu-contract-finance-read` and `hamsu-contract-command`; identity provisioning and the dual-token infrastructure belong to the identity owner; operator identity, session, permission, service identity, resource scope and audience are all enforced; an unknown command outcome is reconciled against authoritative records and a financial command is never replayed automatically. (e) `EVENT_DEDUP_TTL_SECONDS` gets no arbitrary value: a justified recommendation is submitted (part L of the proposal); financial correctness does not depend on the Redis marker alone; before any financial publisher is enabled, durable queues and bindings, publisher confirmations, handling of unroutable messages, outbox recovery and reconciliation between the two services are demonstrated, with real producer-to-consumer delivery tested in CI. (f) One shared consumer implementation; declarations are bounded in time and a shutdown is idempotent. (g) New and changed financial API and event contracts are documented under TASK 17 with their real activation status. (h) PR #44 stays a draft until the independent review covers every change, the configuration deployment is live and accepted, the financial deployment blockers are resolved, the exact head passes CI and dependency-security, migration prerequisites and rollback are verified, the applicable independent acceptance checks are complete and the owner authorizes the merge. Tiered, partial payments, refunds and non-IRR processing stay disabled. A denied tool permission is not passed to another agent. **Status:** recorded; implementation state in FEE-settlement-integration.md parts I to N.

### D-180 — Internal invoice number

- **Date:** 2026-12-25
- **Status:** Confirmed. Design approved 2026-12-25 and implemented on PR #44 (`V10__invoice_number.sql`, issuance in `closure.ts`); not merged, not deployed, applied to no live database.
- **Approver:** Product owner (explicit instruction "Final owner decisions on D-179, E-7 and E-8", 2026-12-25, §6 to §13)
- **Decision:**
  1. Every invoice has a unique, immutable, human-readable internal number of the form `INV-1405-000001`: the fixed prefix `INV`, the Solar Hijri issuance year, and an annual sequential number that restarts at 1 each Solar Hijri year.
  2. The year is taken from the authoritative server-side issuance timestamp in `Asia/Tehran`; never from browser time, a client-supplied date, a payment date or a settlement date.
  3. One platform-wide sequence per year. No separate counters per organization, person, trading party, opportunity, competition, allocation, role or fee model. The full number is unique in Hamsu.
  4. `competition-service`, which owns the invoice, owns the numbering, with database-backed atomic allocation and database uniqueness. No `MAX + 1`, no in-memory counter, no numbering microservice. Six digits are a minimum width; the number grows beyond 999999 without truncation or wraparound. Gapless numbering is not required.
  5. A committed number never changes and is never reassigned, through confirmation, withdrawal, debt restoration, reconfirmation, settlement, voiding, configuration changes and recovery. A retry of an existing issuance returns the existing invoice and number.
  6. The UUID remains the technical identifier. The number is not an authorization credential: knowing it grants no access, and no public lookup exists. It is searchable by authorized users once the read contract is approved.
  7. It is an internal Hamsu reference, not an official tax invoice identifier and no evidence of statutory tax compliance.
- **Explicitly unresolved (not settled here):** the numbering of invoices issued before this decision (options in `proposals/FEE-settlement-integration.md` §H.5; no backfill or renumbering is authorized); the final migration and implementation (design to be submitted before invoice issuance is modified or V10 is added); search behaviour and permission keys of the read contract.
- **Affected documents:** `proposals/FEE-settlement-integration.md` parts E and H; `fees-invoices-payment.md` §7; this Decision Log.
- **Effect:** Fixes the requirement. Changes no code, schema or data.
- **Design approval 2026-12-25** (Product owner, explicit instruction "D-180 design approval and implementation authorization", §1 to §5): (a) one atomic PostgreSQL counter row per Solar Hijri year, taken in the transaction that creates the invoice; `BIGINT`; six digits minimum; gaps allowed; no calendar dependency added; (b) one trusted server-side reading is both `issued_at` and the source of the year; the runtime's calendar and time zone are verified, and issuance fails closed when they cannot be; (c) the nullable migration is **not** approved: V10 locks the invoice table, stops with a diagnostic when any row exists or the count cannot be established, numbers nothing existing, and on an empty table adds the fields as `NOT NULL` with database uniqueness, immutability and a counter that cannot be lowered, reset or deleted; (d) if invoices are found, the preferred direction is numbering before new issuance in `issued_at` order per original year, which still needs separate approval on the actual data; (e) the count at the deployment gate is taken under the infrastructure owner's authorization; no live migration, backfill or server session is authorized. Detail and acceptance matrix: `proposals/FEE-settlement-integration.md` part H.
- **Development acceptance 2026-12-25** (Product owner, explicit instruction "D-180 acceptance review and financial integration directive", §1 to §3, §10): the design is accepted for continued development; this is not operational activation. A runtime service must not connect to PostgreSQL as a superuser; the platform-wide database authorization architecture (least-privilege runtime roles, separate migration identities) belongs to the infrastructure owner and no competing mechanism is created. The numbering rules must hold for the restricted runtime role and are tested under such a role; a number must be provably allocated by issuance (the "number ≤ counter" rule was not sufficient and is replaced: the counter moves by one and each step must end as an invoice by commit), without unsafe `SECURITY DEFINER` functions. The invoice count is taken read-only by the infrastructure owner inside the controlled deployment gate; with any invoice present V10 stops, every record is kept, a historical-numbering assessment is produced and approval is asked before any backfill; no invoice is ever deleted to satisfy the gate. The integrated sequence V6, V7/V8, V9/V10 is tested from an isolated representation of the deployed baseline, and the service image's calendar is validated before deployment.
- **Database security 2026-12-25** (Product owner, explicit instruction "Owner directive — PR #44 financial integration and release readiness", §6): runtime and migration privileges are separated for both financial services under the platform role architecture of the infrastructure owner; restricted-role tests cover payment confirmation, withdrawal, tier determination, reconciliation and the authorized historical import; writing `volume_ledger_milestone` needs an authorization of its own that the ordinary runtime role does not hold, so that role cannot make the Tiered tariff determinable; numbering immutability, atomic issuance, append-only corrections and the fail-closed migration stay; the Solar Hijri year check at Nowruz is reviewed and its database-level limit documented (FEE-settlement-integration.md part M). **Status:** recorded; the platform grant file is not yet available, the CI fixture stands in for it.

### D-161 — Verifiable operator identity in Admin command APIs

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Admin operator identity and approval validity", O-15: "Approve independently verifiable operator identity alongside authenticated service identity… Do not trust an arbitrary operator ID supplied in the request body or headers… Record both service and operator attribution in the audit trail")
- **Decision:**
  1. A main-plane admin command API authenticates two things on every call: the **calling service**, by the token of its own confidential Admin IdP client (D-141 pattern, Vault-backed secret), and the **acting operator**, by a cryptographically verifiable operator token or an explicitly approved delegated-token mechanism.
  2. The operator is taken only from the verified operator token. An operator id in a header or request body is never trusted; if one is present and differs from the token, the command is refused.
  3. The service validates issuer, audience, signature, expiry and the authorization that applies to the command, for both tokens.
  4. For sensitive commands, the operator's current eligibility, session validity and effective permission are verified at the time of the command.
  5. Service identities stay independent and least-privileged. Their credentials stay in Vault.
  6. The audit trail records both the service and the operator.
  7. Agent1 owns the authentication architecture, the issuer, and the Keycloak and Vault integration. The token contract is agreed with the configuration platform (D-153) before implementation, and no competing mechanism is introduced.
- **Explicitly unresolved (not settled here):** the delegated-token mechanism itself (Keycloak standard token exchange is proposed in `proposals/admin-operator-lifecycle.md` §6.7 and needs explicit approval and lab verification); the exact list of sensitive commands; the operator-token lifetime; the network path by which main-plane services obtain Admin IdP signing keys.
- **Affected documents:** `architecture.md` §8.5 (D-060, D-141); `admin-panel.md`; `audit-log.md`; `proposals/admin-operator-lifecycle.md`; this Decision Log.
- **Effect:** Tightens D-060. D-141's caller credential stays, and the operator now has to be proven rather than stated. The current implementation is nonconforming until changed: opportunity, competition and identity (KYC) accept a client-stated operator id today.
- **Amendment 2026-12-24** (owner instruction "Admin security architecture finalization", O-15a/b/c):
  - Keycloak standard token exchange is the preferred delegated mechanism. It passed laboratory verification on the pinned Keycloak 26.8.4 (`proposals/admin-operator-lifecycle.md` §15.1).
  - An operator command token lives at most 60 seconds.
  - For every administrative command, the Admin backend verifies the operator's current status, session validity and effective permission.
  - Sensitive commands use a fresh, audience-restricted token per call. The inventory is in §15.5. The token is single use.
  - A short lifetime is not the revocation control.
  - Both identities and their relationship are validated:
    - requester `hamsu-admin-panel`
    - exact audience
    - no service-account subject
    - no re-use across audiences
  - Administrative tokens never reach the browser, logs or audit rows. There is no fallback to a client-stated operator identity.
  - Final contract: §15.2. Migration: §15.9.
  - Still unresolved: permission keys for the identity-support operations.

### D-162 — Validity of an approval after its approver is suspended

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Admin operator identity and approval validity", O-17: "Approve the recommendation that a valid historical approval remains valid after the approving operator is suspended… Do not invent an additional permission or exceptional invalidation workflow without owner approval")
- **Decision:**
  1. Suspending an operator stops new administrative actions by that operator and revokes its active sessions.
  2. An approval that was valid when given stays valid after its approver is suspended. It is not invalidated automatically.
  3. Publication requires an operator who is active and authenticated and holds the effective publication permission at the time of publication.
  4. An approval binds to the exact draft revision it was given on. Any later modification of the draft voids it for the modified revision.
  5. Maker-checker restrictions (D-150, D-153) and the historical audit evidence are preserved.
  6. An exceptional invalidation of an approval may only follow an explicitly authorized and audited procedure. No such procedure and no additional permission exist; none may be introduced without owner approval.
- **Explicitly unresolved (not settled here):** any exceptional invalidation procedure.
- **Amendment 2026-12-24** (O-17a): permanent offboarding follows the same rule as suspension. Approvals given before offboarding stay historical and valid for the exact approved revision. An offboarded operator cannot perform new actions.
- **Affected documents:** `admin-panel.md`; `proposals/admin-operator-lifecycle.md` §8.3; this Decision Log. The configuration approval workflow (D-153, PR #40) applies the same rule.
- **Effect:** Settles the effect of suspension on approvals. Adds no permission and no workflow.

### D-163 — Admin token issuers and one-way delivery of Admin signing keys

- **Date:** 2026-12-24
- **Status:** Confirmed (architecture direction)
- **Approver:** Product owner (explicit instruction "Admin security architecture finalization")
  - O-19: "No exception allowing direct Main-to-Admin Keycloak connectivity. Design controlled one-way distribution of public signing keys… Never distribute private signing keys."
  - O-20: "Approve the proposed dedicated `hamsu-services` realm on Main Keycloak as the service-identity architecture direction."
- **Decision:**
  1. Admin command tokens (service and operator, D-161) are issued only by `hamsu-admin`.
  2. Main-plane services never connect to the Admin Keycloak. They receive the Admin realm's public signing keys one way:
     - through a Vault path written only by an Admin-plane publisher
     - with serial ordering, rotation overlap, stale-key refusal and fail-closed behaviour (`proposals/admin-operator-lifecycle.md` §15.4)
     - Private keys are never distributed.
  3. Main-plane service-to-service credentials are issued by a dedicated `hamsu-services` realm on the main Keycloak. It is separate from `hamsu-main` and holds no humans. Every service has:
     - its own client and Vault-held secret
     - audience-restricted scopes
     - least privilege
     - no user or exchange grants
  4. The `config-service` read contract follows §15.4 and is agreed with the configuration platform (D-153).
- **Explicitly unresolved (not settled here):** the external alert channel for key-staleness and publisher-failure markers.
- **Affected documents:** `architecture.md` §8.5; `proposals/admin-operator-lifecycle.md` §14, §15.4; this Decision Log.
- **Effect:** The existing `ADMIN_OIDC_JWKS_URL` path into `keycloak-admin` is nonconforming and is removed at the D-161 cutover. No exception is granted.

### D-164 — Administrative identity clients of the Admin realm

- **Date:** 2026-12-24
- **Status:** Confirmed (architecture direction)
- **Approver:** Product owner (explicit instruction "Admin security architecture finalization", O-3b, O-3c, O-3d)
- **Decision:**
  1. A dedicated singleton-setup client, restricted by FGAP v2 to the singleton account, replaces the master-realm credential in the Admin application for the Super Admin's own setup. The D-131 recovery stays a server-side operator procedure.
  2. A read-only reconciliation client proves that exactly one `super_admin` holder exists, and reads admin events. It was laboratory-verified (§15.1 RC01–RC04).
  3. The Admin application has no operator deletion function.
  4. The provisioner's residual Keycloak deletion capability is covered by admin events, reconciliation and an alert marker.
  5. There is no silent fallback to unrestricted realm administration. The master-realm credentials are removed from the Admin application in the approved implementation plan (§15.9 P1).
- **Explicitly unresolved (not settled here):** the external alert channel. SS03: the setup client's `manage` scope also allows disabling or deleting the singleton. This and the other residual risks of `proposals/admin-operator-lifecycle.md` §15.10 are reported to the owner and **not accepted** (owner instruction of 2026-12-25).
- **Amendment 2026-12-24** (owner instruction "Security, release and external service integration", §2: "Complete the approved D-161 through D-165 architecture… Administrative operator lifecycle. D-056 enforcement. Singleton Super Admin protection… No legacy authentication fallback"):
  1. The operator lifecycle specified in `proposals/admin-operator-lifecycle.md` §2 is authorized for implementation, together with D-056 enforcement and the singleton protection.
  2. Release follows the mandatory review, CI, security, integration and rollback gates. Merge and deployment stay separate steps.
  3. The authorization creates no permission key and changes no existing account.
  4. It does not decide O-7 (claim retention and release), O-12 (existing development conflict) or the D-056 check point in the trading flow (D-165). The fail-closed interim rules of D-165 stay in force.
- **Affected documents:** `admin-panel.md`; `proposals/admin-operator-lifecycle.md` §6.1, §15.1, §15.13; this Decision Log.
- **Effect:** The master credential (finding F1) stays nonconforming in every deployed revision until P1 is deployed. Status: `proposals/admin-operator-lifecycle.md` §15.13.

### D-165 — D-056 enforcement architecture

- **Date:** 2026-12-24
- **Status:** Confirmed (architecture direction; O-8 closed by the amendment below)
- **Approver:** Product owner (explicit instruction "Admin security architecture finalization", O-7, O-8, O-10, O-14, O-18)
- **Decision:**
  1. Terminal offboarding records and D-056 claims are kept until a retention and release policy is approved.
  2. An ordinary Main account is not by itself an active trading identity. The restriction applies to active organizer or participant identities.
  3. Until the exact predicate and its acquisition and release gates are approved, operator creation follows the temporary fail-closed `D056_UNDETERMINED` rule.
  4. Claims use the concurrency-safe single-key architecture of `proposals/admin-operator-lifecycle.md` §5.5–§5.7. Atomicity, idempotency, recovery and the race were laboratory-verified (§15.3).
  5. Person identifiers are pseudonymised with a non-exportable Vault Transit HMAC key, usable only by the minimum required services. Chained rotation keeps existing exclusions (§15.3).
  6. The singleton's verified person identifiers are recorded only through secure, audited server-side tooling, never through chat.
- **Explicitly unresolved (not settled here):** the retention and release policy; the resolution of the existing development conflict (§15.7); the point in the trading flow where P5 checks and takes a claim. `D056_UNDETERMINED` applies until the owner approves the enforcement design, and no trading activation may rely on it.
- **Amendment 2026-12-24** (owner instruction "Owner clarification: O-8"):
  1. The Super Admin is prohibited from trading or taking part in marketplace transactions as organizer, participant, seller, buyer or trading representative. An alternative account does not bypass this.
  2. O-8 is closed as a separate implementation requirement. D-056 is preserved and enforced as it stands; the predicate proposed in §15.6 is superseded, and the `D056_UNDETERMINED` rule of item 3 stays in force.
  3. No conflict-of-interest engine, ownership or beneficial-ownership model, financial authorization API or permission is introduced for O-8.
  4. KYC/KYB requirements, the payment confirmation correction policy and the current Super Admin authorization checks are unchanged.
- **Affected documents:** `admin-panel.md`; `proposals/admin-operator-lifecycle.md` §5, §15.3, §15.6, §15.7; this Decision Log.
- **Effect:** D-056 stays unenforced in code until P5. No existing account is changed.
- **Amendment 2026-12-25:** The release conditions and cooling-off of the D-056 amendment of this date are the approved release policy. The clearance step it requires supersedes item 3 of the 2026-12-24 amendment only as far as a clearance action and its permission are needed; the permission itself is not registered or granted by this text. Still unresolved: the retention period of offboarding records. `D056_UNDETERMINED` applies until enforcement is built and accepted.

### D-172 — Canonical trading-party identity and participation context

- **Date:** 2026-12-24
- **Status:** Confirmed (policy). Reconciliation of existing records is not authorized.
- **Approver:** Product owner (explicit instruction "Canonical Trading Party Identity and Security Continuation", 2026-12-24)
- **Decision:**
  1. One verified natural person or independent legal entity, Iranian or foreign, maps to one stable trading party. For Iranian parties the national identification number and the national company identifier decide.
  2. Accounts, representatives, memberships and marketplace roles are independent of that identity and never regenerate it. Organizer and participant activity use the same identifier.
  3. `identity-service` is the only owner. Names, email addresses, telephone numbers and unverified identifiers are never identity keys.
  4. A matching national identifier never grants membership or access, and a duplicate registration discloses nothing to the applicant.
  5. The participation context separates user, organization, trading party, representative authority, verification and eligibility. The identifier is not a permission. Everything that cannot be established is refused.
  6. Existing duplicates are never merged automatically and history is never rewritten.
  7. The canonical id is internally generated, unique, immutable and never reassigned. It is independent of nationality, documents, accounts, representatives, memberships and roles, and no document or registration number is used as a downstream id.
  8. Foreign evidence is unique by kind, issuing country, jurisdiction, issuing authority and normalized value together. A document number alone is not unique and a passport is not the identity. Several documents, nationalities and registrations of one verified party resolve to that party, and their history is kept.
  9. Similar names, birth dates or nationality never merge anyone; that needs verified evidence and an authorized process.
- **Amendment (2026-12-24, owner decision "Global Canonical Trading Party Identity"):** items 1 and 7 to 9 replace the first version, which covered Iranian parties only and left foreign parties for later.
- **Continuation (2026-12-24, owner instruction "Global Trading Party Identity", sections 5 to 17):** further identifiers are supporting evidence and none is mandatory. Accepted evidence is a versioned policy, and an unapproved version is inactive. Identity resolution is append-only, needs evidence and a second person, and moves no access, funds or rights; financial reconciliation is separate. The owner asked for this to be prepared, not activated: foreign verification, joins and mappings stay unauthorized.
- **Amendment (2026-12-25, owner final approval of OD-019, recorded as D-209 and D-210):** foreign individuals (passport) and companies are part of the MVP, with manual review in the Admin Panel, an Iranian mobile number and mandatory SMS verification. Manual foreign verification is therefore approved policy and no longer unauthorized; it is not built in this change, and no evidence policy version is active. Joins and mappings stay unauthorized.
- **Financial policy (2026-12-24, owner instruction "Owner Financial Policy Coordination"), identity part:**
  - Duplicate parties are prevented. They are not a normal business case, and a join is an exception for a mistake.
  - Historical identity migration is not authorized. Only a read-only assessment of real legacy records is, together with the owner of the financial services. If no real record needs a mapping, the requirement is closed.
  - Revoking a payment confirmation is limited to the Super Admin, whose current authority is verified for the command. Contract: `proposals/financial-services-identity-contract.md`.
  - The financial rules of the same instruction (correction records, future-dated payments, the `payment.confirmed` producer) are recorded by Agent2 under their own ids.
- **Implementation choices:** the party is established when the reviewer approves the company or person case; its evidence is kept in an append-only table; country codes have two letters; market services authenticate with the `hamsu-services` realm (D-163).
- **Explicitly unresolved (not settled here):** representative activation; several companies per account; the effect of passport expiry after approval and the sanctions and country screening of foreign parties (the review procedure, permissions and accepted documents were settled on 2026-12-25 by D-209 and D-210); the procedure and permissions for joining two parties found to be one; the items that `proposals/international-identity.md` §10 still marks open; the mapping of existing records; the return of a person whose account was closed; the sources of restriction, debt and Under Review.
- **Amendment (2026-12-26, owner approvals of OD-019):** one immutable canonical identity per person or company, renewal and reactivation as D-221 to D-223 state; D-223 settles the return of a closed account and D-221 the effect of passport expiry.
- **Affected documents:** `proposals/trading-party-identity.md`; `proposals/international-identity.md`; `proposals/financial-services-identity-contract.md`; `data-models.md` §0.1, §2.1, §2.1B, §2.2, §2.2E to §2.2H, §10; `kyc-eligibility.md`; `proposals/T14-marketplace-integration-contracts.md` §A.1; this Decision Log.
- **Effect:** Replaces the party-id value of D-114 and D-115 (`organization_id`, `user_account_id`) for parties established from now on. No stored id is changed. D-138 stays inactive and no account becomes eligible.


### D-173 — Communications and support architecture; organizational operational contacts

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner (explicit TASK 15 instructions: "Option A — Organizational Operational Contacts" and "Plan approval and implementation authorization" §1, §3, §5, §6, §7)
- **Decision:**
  1. `notification-service` is the one notification implementation. General customer support and its conversations are logically separate modules and tables inside it. No new service is added. The identity verification support cases of `identity-service` are unchanged.
  2. Operational alert recipients are organizational contacts in a registry of `notification-service`, independent of Admin operator identities. They are grouped, and routed per event and channel. Nobody is hardcoded or enrolled automatically, and no personal contact data is copied from the Admin identity database. Main services do not read the Admin database.
  3. Contact values are encrypted at rest with keys from the approved secret store, masked in ordinary responses, and left out of logs and audit records. Administration is an authorized, audited Admin command under D-161.
  4. Configuration synchronization incidents (D-157, D-171) are delivered in-app (Admin), by SMS and by organizational email. `notification-service` enforces no marketplace restriction.
  5. An SMS or email whose outcome is unknown is not resent and not moved to another provider automatically. Acceptance by a provider is not delivery.
  6. Secure attachments reuse the existing storage and scanner adapters. Marketplace limits (D-148, D-156) do not become support limits.
- **Amendment 2026-12-24 (owner, "TASK 15 permission approval and continued execution" §1):** the 12 `communications:*` and `support:*` keys are approved with the boundaries in `rbac.md` §15. No role holds them by default, `super_admin` included (for `super_admin` superseded by D-189 on 2026-12-25). Approval authorizes no grant, activation or deployment.
- **Explicitly unresolved (not settled here):** the contact verification mechanism; repeat and escalation policy; primary SMS provider and provider failover; support policies; the recipient list (`proposals/T15-communications.md`).
- **Affected documents:** `architecture.md` §2.5; `data-models.md` §7; `proposals/T15-communications.md`; this Decision Log.
- **Effect:** Gives general support and operational contacts an owner. Adds no permission, recipient or provider contract.

### D-178 — Communications and support operating policies

- **Date:** 2026-12-24
- **Status:** Confirmed
- **Approver:** Product owner ("TASK 15 final owner decisions and execution directive")
- **Decision:**
  1. Organizational mobile numbers and email addresses are verified by a code sent to that channel. Changing an address ends its verification. Unverified contacts receive no operational alert. This is not the authentication OTP.
  2. An unresolved incident gets one additional reminder after 60 minutes. The 60, 300 and 900 second behavior of D-157 and D-171 is unchanged.
  3. Recovery is announced on Admin in-app, SMS and organizational email, once per incident, recipient and channel. Delivery changes no business restriction.
  4. Unsent failure alerts of a resolved incident are cancelled; history is kept.
  5. RabbitMQ and `notification-service` are monitored from outside `notification-service`.
  6. A template is published by an authorized operator who neither created nor edited the revision. The version 1 alert texts are drafts until their wording is approved.
  7. Delivery records are kept 180 days.
  8. Support tickets and conversations are kept two years after closure; a reopened ticket is not deleted.
  9. A resolved ticket can be reopened within seven days.
  10. Tickets are assigned manually.
  11. Support conversation is asynchronous; live chat is a later evaluation.
  12. An organization ticket is visible to its authorized creator and to representatives given explicit access; membership alone gives none.
  13. Support attachments: PDF, JPG, JPEG, PNG; at most 5 per ticket and 5,242,880 bytes each.
  14. At most two simultaneous support uploads per account.
  15. Support attachments are rescanned every 30 days and when scanner signatures change.
  16. International SMS stays off until a provider document and acceptance exist.
  17. The Finnotech authentication OTP workflow is unchanged.
  18. Identity verification notices go only to the applicant and carry no sensitive identity information.
- **Amendment 2026-12-25 (owner):** the four Persian bodies of the synchronization alerts are approved, with separate variables for the start of the outage and the recovery time. Exact text: `proposals/T15-communications.md` §2. Subjects are not part of the approval. The approval publishes nothing and activates nothing; publication still needs an authorized operator who wrote none of the revision.
- **Amendment 2026-12-25 (owner):** the title, SMS body and in-app/email body of the 900-second notice for a `competition-service` outage that restricts nothing are approved (`proposals/T15-communications.md` §2). A notice states only the restrictions the publisher lists. Wording approval publishes and activates nothing.
- **Amendment 2026-12-25 (owner):** texts for a publication-only and an activation-only restriction, and the Persian and English contact-verification code message, are approved for draft registration only. No email subject is approved for the code.
- **Amendment 2026-12-25 (owner; identifier to be confirmed with Agent1):** (a) a restriction is claimed only from a valid authoritative `restricted_operations` list; missing, invalid or contradictory means unknown, and the reading of CFG §14.4 rule 10 that classified `opportunity-service` by name is not approved; D-157 enforcement is unchanged. (b) Team-contact verification codes: six digits, 5 minutes, 60 s resend, 5 attempts, 5 requests an hour per account and per address, single use. (c) Recipient principles: technical recipients for configuration incidents, plus operational ones for actual restrictions; recovery to the incident's recipients; identity to the applicant; financial to the authorized invoice party; support to the creator and authorized representatives. (d) Independent monitoring is outbound-only. (e) Agent2 implements shared storage and scanning. (f) 90 days is a proposed rotation baseline only. Nothing is assigned, activated, published or deployed.
- **Amendment 2026-12-25 (owner, "TASK15 final owner policy clarifications"; same identifier note):** (a) communication and support keys are assigned by authorized administrators through the canonical Admin authorization, never by code; recipient groups and routing are managed in the Panel and grant nothing. (b) External availability monitoring, its provider, budget and recipients belong to infrastructure (Agent1) and leave TASK 15. (c) Support calendar, categories, priorities, targets and escalation are configurable; first-response defaults are 30 minutes (critical), 2, 8 and 24 business hours; no resolution default; no round-the-clock commitment unless published. (d) 90 days is the rotation baseline for eligible keys; Agent1 owns key management and backup/restore; no live rotation is authorized. (e) Real delivery, publication, grants and retention deletion stay disabled until acceptance. Behavior: `proposals/T15-communications.md` §2.
- **Amendment (owner decision relayed by MasterAgent, REQ-47; same identifier note):** the proposed default texts of `proposals/T15-communications.md` §2A for the synchronization alerts and the contact verification code are approved in Persian and English, including e-mail subjects and the critical alert for an unknown restriction. All templates are managed in the Admin Panel without a release: drafts, synthetic preview, SMS part count, history, restore as a new publication, publication by a second operator. A template changes no OTP rule, mandatory rule or recipient. Approval publishes, grants and activates nothing.
- **Not authorized:** permission grants, merge, deployment, production deletion, or activation of email, SMS, uploads, identity or financial notifications, live chat or preview routes.
- **Still open:** recipients and routing, SMS providers and limits, remaining transitions, financial and identity notification mappings (`proposals/T15-communications.md`).
- **Affected documents:** `notifications.md` §10a; `data-models.md` §7.6; `rbac.md` §15 (unchanged keys); `proposals/T15-communications.md`.

### D-181 — Typed form input after a session ends

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "TASK16 revised plan approval", §2: "I approve D-181 as the authoritative decision identifier for secure form-input preservation after session expiration")
- **Decision:** applies to the Admin Panel and the Main PWA.
  1. Eligible, non-sensitive input that was not sent may stay in volatile page or application memory after the session ended.
  2. It is never written to browser storage: no localStorage, sessionStorage, IndexedDB, cookies or URL.
  3. Passwords, OTP codes, tokens, sensitive identity information and document attachments are never kept.
  4. An expired session never appears authenticated. Signing in again is explicit.
  5. Before the input may be sent again, the same user or operator, the current permissions and the current state of the resource are verified.
  6. Kept input is cleared on explicit sign-out, a change of account, closing the page or a failed authorization.
  7. No command is ever repeated automatically. An unknown outcome is reconciled with the authoritative state before the user may repeat the command.
  8. Where a full navigation destroys the memory, the input is lost. That is a known limit, not a reason for persistent storage or another sign-in flow.
- **Implementation notes (not part of the decision):** a form opts in with `useKeepsTypedText`; the pages are held by `admin/src/lib/admin-command.ts` and `frontend/src/lib/auth/sessionHold.ts`. Signing in happens in a new tab, because a navigation in the same tab would destroy the memory. In Main only the opportunity form, the offer form and the automatic-bidding form opt in. Identity verification, registration, sign-in and recovery do not, on purpose (item 3).
- **Known limits of the implementation (not part of the decision):** the hold after an unknown outcome is memory of one browser tab. A reload, or another tab of the same operator, does not have it. In the Admin Panel it covers the marketplace, KYC and configuration commands; permission grants and the SMTP and Finnotech settings are sent outside it.
- **Explicitly unresolved (not settled here):** any draft that outlives the page. This decision approves none.
- **Affected documents:** `design-system.md` §14; `admin-design-system.md` §2.4; this Decision Log.
- **Effect:** An expired session no longer costs the user what was typed in an eligible form. Changes no session lifetime, permission or command rule.

### D-182 — MasterAgent delegation and multi-agent coordination

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instructions "Hamsu — Master Agent Framework Approval" and "Master Agent — Final Owner Approval", 2026-12-25)
- **Decision:**
  1. One MasterAgent coordinates Agent1 to Agent4 and may make routine technical decisions inside already approved business, architecture and security policy. `agent.md` §12 lists the delegated and the reserved authority.
  2. §9 step 5 of this document: a recorded MasterAgent decision is sufficient for a delegated technical matter. Product, business and reserved decisions still need the owner.
  3. Merge, deployment, independent-review and security gates are unchanged.
  4. `Docs/agent-coordination.md` is the coordination record. It does not replace this Decision Log or any domain document.
- **Affected documents:** `agent.md` §12; `agent-coordination.md`; this Decision Log.
- **Effect:** coordination only. No product behavior, permission, capability or deployed system changes. D-181 is not reused.

- **Owner confirmation (2026-12-25, "OD-009: SLA Ownership and Support Policy Management"):** the product owner confirms TD-001: `notification-service` executes support policies and SLA rules. All support policies (first-response and resolution targets, business hours, working days, holidays and exceptional calendars, breach warnings, escalation rules and recipients, automatic closure and reopening periods) are managed in the existing Admin Panel on the existing support configuration, under role-based access, validation, version history, independent approval and publication, effective dates and audit. Approved first-response defaults: Critical 30 minutes; High 2, Normal 8, Low 24 business hours. Automatic closure 72 hours after resolution without a requester response; reopening up to 7 days after closure. No resolution target, staffing commitment, escalation threshold or other default is invented. Live notification delivery restrictions are unchanged.

#### Technical decisions under D-182

- **TD-001 (2026-12-25), support SLA ownership:** `notification-service` owns versioned support policy; `config-service` stays authoritative for marketplace settings only. Revisit if a second domain needs versioned documents. Business values of the policy are not decided here.
- **TD-002 (2026-12-25), names for the notification command path:** audience `hamsu-notification-command`, client `hamsu-admin-notification-command`, scope `hamsu-notification-command-aud`. Names only: creating the client, keys and grants remains with the owner.
- **TD-003 (2026-12-25), event consumer setting:** no value of `EVENT_DEDUP_TTL_SECONDS` is approved; 604800 stays proposed. Order: a release reads whether a value is set and the queue counts; MasterAgent then decides; a separate reviewed release declares the value. It also depends on evidence for event ordering and repetition. Starting consumption of accumulated events and stopping services inside open competition or reservation windows remain owner questions.
- **TD-004 (2026-12-25), event consumer replay marker** (follows TD-003; the owner delegated this decision):
  1. `EVENT_DEDUP_TTL_SECONDS` = 604800 for the consumers of `opportunity-service` and `competition-service`, declared as a literal in the deployment configuration. `notification-service` needs none: its inbox is durable in its database.
  2. The marker only avoids repeated work. Correctness rests on each service's database: financial idempotency on unique records, other handlers on state conditions, shown by test before the value is declared. The value is not a replay guarantee.
  3. Declaring it starts both consumers for the first time on a server where it was never set. It is a separate reviewed release, after event ordering and repetition tests, with the server value confirmed unset and queue counts read. A message already in an inbox or dead-letter queue stops the release for review.
  4. After that release: consumers attached, dead-letter queues empty, configuration synchronized, every financial switch off. Rollback removes the value.
  5. Stop grace period of 30 s. Before participation opens: in-flight handlers are drained on stop, and dead-letter replay with alerting exists. A release is refused while a competition or reservation is open, so deadlines are not shortened by a release.
  6. No financial capability is enabled by this decision.
  7. Replaces TD-003 only as to the value and its declaration. It does not settle the owner questions TD-003 names (starting consumption of accumulated events, stopping services inside open windows); they stay with the owner unless a release the owner approved covers them.
- **TD-005 (2026-12-25), redelivery pause:** a refused event waits `EVENT_REDELIVERY_DELAY_MS`, default 3000 ms, before redelivery. It helps only when the cause is outside the queue: on a quorum queue the refused event returns to the head, so it does not help an event that waits for a later one in the same queue (measured with a real broker in CI).
- **TD-006 (2026-12-25), consumers before stored early cancellation:** the two marketplace consumers may be started before early cancellations are stored, only while participation is closed for every account and every financial switch is off; storing them, and settling ordering across service instances, is mandatory before participation opens.

### D-183 — Repository stays public during development and becomes private before launch

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-003: Repository Visibility")
- **Decision:**
  1. The GitHub repository stays public during the development phase. Once development is complete it is made private before the official public launch.
  2. No GitHub subscription is bought or upgraded without owner approval. Branch protection, mandatory CI checks and independent review stay.
  3. Credentials, provider documents, sensitive operational information, personal data and unresolved security findings are not published, including through CI logs, screenshots and evidence artifacts.
  4. Making the repository private is a mandatory pre-launch gate (`implementation-readiness.md` §6.6). Visibility is not changed before it.
- **Affected documents:** `implementation-readiness.md` §6.6; this Decision Log.
- **Effect:** Records policy. Changes no setting.

### D-184 — Secret scanning, push protection and the exposure audit

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-008: Repository Security and Secret Protection")
- **Decision:**
  1. GitHub secret scanning and push protection are enabled and mandatory, during development and after the repository becomes private (D-183). No agent bypasses them or any existing security gate, grants an unauthorized exception, or weakens branch protection.
  2. A comprehensive audit of accessible history, branches, tags, releases, pull requests, Actions logs and artifacts, evidence packages, configuration, provider documentation, deployment scripts and infrastructure documentation is carried out with approved tooling under D-132. No new dependency or external scanning service is introduced without approval.
  3. An exposed credential is treated as compromised: scope is assessed, it is revoked and rotated through the authorized credential process, Vault references and services are updated and continuity verified, and sanitized evidence is recorded. Secret values are never reproduced. History rewriting, destructive cleanup and evidence removal need separate authorization.
  4. The audit is independently verified. Reports state enabled controls, coverage, findings by severity, remediation, content that could not be inspected and remaining risks, and claim no coverage without evidence.
  5. No paid subscription, add-on or service is bought without owner approval. A control the current plan cannot provide is reported with its alternatives.
- **Affected documents:** `agent.md` §9.7; this Decision Log.
- **Effect:** Secret scanning and push protection were enabled and read back on 2026-12-25. The audit is tracked separately.

### D-185 — Centralized RBAC and dynamic Admin role management

- **Date:** 2026-12-25
- **Status:** Confirmed (architecture); permission definitions and role assignments not listed as approved remain open
- **Approver:** Product owner (explicit instruction "OD-010: Centralized RBAC and Dynamic Admin Role Management")
- **Decision:**
  1. The Admin Panel uses centralized, dynamic role-based access control, built on the existing RBAC architecture, with one authoritative permission registry. Permissions correspond to supported operations and validated backend policies; no permission is invented for a prohibited operation.
  2. Operators can create, edit and deactivate roles, assign and remove registered permissions, assign and revoke user roles, view effective permissions and view change history, without code change or redeployment.
  3. Newly introduced permissions are never granted automatically. Super Admin exclusive authorities and restrictions, separation of duties, D-056 and D-165 stay. Nobody grants beyond their delegation scope or approves their own change. Authorization is enforced in frontend and backend and checked at sensitive execution boundaries; revoked permissions stay unusable through old sessions or tokens; authorization changes are audited tamper-resistantly. Dynamic roles weaken no fixed security or business constraint.
  4. The approved definitions `invoice:view`, `payment_correction:view` and `competition_hold:view` are registered through the controlled implementation process, without grants. `invoice:export`, `payment_correction:export` and every other unapproved permission or role assignment go to the owner in one permission-to-role matrix covering the implemented and planned platform. This decision approves none of them.
- **Amendment (2026-12-25, owner decisions "OD-010 Part 1" and "Part 2"):** completed by D-189 (inherent Super Admin authority) and D-190 (fully dynamic role management). Where they differ, D-189 and D-190 govern.
- **Affected documents:** `rbac.md`; `proposals/admin-operator-lifecycle.md`; TASK 17; `agent-coordination.md`; this Decision Log.
- **Effect:** Architecture approval. Registers, grants and deploys nothing by itself.

### D-186 — Super Admin authority and initial configuration publication

- **Date:** 2026-12-25
- **Status:** Confirmed (directives); how the first publication is approved with a single administrator is open
- **Approver:** Product owner (explicit instruction "OD-011: Super Admin Authority and Initial Configuration Publication")
- **Decision:**
  1. The Super Admin has full administrative authority, and initial platform administration is possible through that account without creating further administrative users as a precondition. Super Admin exclusive authorities and the trading prohibition stay. For administrative permissions that are approved and registered, this supersedes "super_admin included" in D-149 item 3 and D-154 item 3 and the refusal of self-grant insofar as it keeps the Super Admin from using them. Unapproved permissions stay held by nobody, and nothing is granted automatically to other operators or roles (D-185).
  2. Operational configuration is not published without independent approval. D-153 item 8 stays: an author or editor never approves their own change. No bypass, artificial account or second account of the same person is introduced.
  3. Both directives cannot hold for a publication made by one person. Until the owner decides, publication needs the second real person, and configuration-dependent business operations stay disabled.
  4. One inventory of the parameters needed for the first publication, with approved and proposed values kept apart, goes to the owner for review. No commercial, financial or operational default is invented. Approved values are not reopened.
  5. A missing first publication does not block deployment of completed interfaces and services. Disabled functionality is not reported as operational.
- **Amendment (2026-12-25, owner decision "OD-011: Super Admin Authority and Configurable Approval Workflows"):** the unconditional maker-checker requirement for platform configuration publication is replaced by D-193; the Super Admin needs no second person.
- **Affected documents:** `rbac.md`; `proposals/admin-operator-lifecycle.md`; `proposals/CFG-operational-configuration.md`; this Decision Log.
- **Effect:** Records directives. Changes no permission or setting until implemented and released.

### D-187 — Backup, restore and disaster recovery

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-012: Backup, Restore and Disaster Recovery")
- **Decision:**
  1. Backup, restore and disaster recovery are managed in the existing Admin Panel: manual and scheduled backups, configurable schedules, retention and remote destination over SFTP or FTPS (never plain FTP), inventory, integrity verification, authorized restore, history, failure alerts, capacity monitoring and recovery readiness reporting. The Super Admin may manage them, under the safety controls. Routine changes need no redeployment.
  2. Coverage includes all databases, identity and Keycloak data and configuration, marketplace, competition, contract, financial, communication and support data, uploaded files, platform and infrastructure configuration, Vault data and recovery material, and audit records. No coverage is claimed without evidence.
  3. Sensitive backups are encrypted; the remote server identity is verified; destination credentials are in Vault; destination changes and transfers are access-controlled with least privilege; recovery keys are kept apart from the primary server with an authorized off-server custody procedure; secrets never appear in chat, code, logs or documents.
  4. A restore requires integrity and version compatibility checks, explicit scope, impact assessment, operator confirmation, pre-restore checks, maintenance and concurrency control, post-restore validation and audit. No destructive restore of the active environment without specific authorization. A recovery procedure works without the Admin Panel or application.
  5. Development-stage testing is done now on existing and isolated infrastructure with synthetic data where appropriate; simulated, isolated and real acceptance are reported apart.
  6. The owner provides an independent backup server before production; it is not required or requested during development. The production gate is in `implementation-readiness.md` §6.6.
- **Amendment (2026-12-25, owner decision "OD-012: Backup Management and Off-Server Recovery Protection"):** completed by D-194.
- **Affected documents:** `operations-runbooks.md`; `rbac.md`; `implementation-readiness.md` §6.5 and §6.6; TASK 17; this Decision Log.
- **Effect:** Approves policy. Production recovery readiness is not claimed.

### D-188 — Owner-assisted live acceptance testing

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-013: Owner-Assisted Live Acceptance Testing")
- **Decision:**
  1. The owner takes part in authenticated live acceptance with the QA agent and personally enters every password and verification code. Dedicated test accounts are not required at this stage.
  2. A session is requested only after the deployed commit is confirmed, service health is verified, automated and signed-out smoke tests are done and the signed-in workflows are prepared as one efficient session.
  3. No credential, code or recovery secret is asked for in chat or captured in evidence. No authentication, KYC, KYB or authorization bypass; no financial or trading activation for testing; no real transaction, payment or commitment without separate authorization; live Iranian provider tests keep waiting for Iranian infrastructure.
  4. Evidence records workflow, deployed version, expected and observed behaviour, result, reproduction, sanitized screenshots, severity, responsible agent, corrective action and retest, labelled REAL, SIMULATED, BLOCKED or NOT TESTED. Untested signed-in functionality is never reported as passed.
- **Affected documents:** TASK 16; this Decision Log.
- **Effect:** Approves the acceptance approach. Accepts no functionality by itself.

### D-189 — Inherent Super Admin access to approved administrative capabilities

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-010 / Part 1: Super Admin Authority")
- **Decision:**
  1. The Super Admin has inherent access to all approved administrative capabilities without individual permission assignment or self-grant. This supersedes the earlier requirement of explicit individual grants to the Super Admin, including "super_admin included" in D-149 item 3 and D-154 item 3. Automatic grants stay forbidden for every other user and role.
  2. The Super Admin creates, edits and deactivates roles, assigns approved permissions to roles, assigns and revokes roles, manages administrative users, inspects effective permissions and reviews the administrative audit history. Role and permission management is initially exclusive to the Super Admin.
  3. Implemented through the existing central authorization and registry, with no unrestricted bypass. Unapproved definitions are not capabilities. Exclusive Super Admin operations stay; the foundational authority cannot be changed by ordinary role management. Frontend and backend enforce it and it is audited.
  4. It overrides no authentication or MFA, KYC/KYB, state-transition, financial activation, trading, conflict-of-interest (D-056, D-165, including trading through another account of the same person), independent approval, confidentiality or safety rule. Independent approval of configuration stays with OD-011.
- **Affected documents:** `rbac.md`; `proposals/admin-operator-lifecycle.md`; `proposals/permission-matrix.md`; `admin-panel.md`; this Decision Log.
- **Effect:** Approves the model. Approves no proposed permission or role assignment. Changes nothing until implemented and released.

### D-190 — Fully dynamic administrative role management

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-010 / Part 2: Fully Dynamic Administrative Role Management")
- **Decision:**
  1. Roles are configured in the Admin Panel without code change, rebuild or redeployment, with no business limit on their number and no role name or combination hardcoded into authorization logic. Only approved permissions can be combined; a role creates no operation. New permission definitions follow governance and join no ordinary role automatically.
  2. A user can hold several roles; effective permissions come from all active authorized assignments. Before a change is confirmed the screen shows current and proposed roles and effective permissions, gained and lost permissions, restrictions and separation-of-duties conflicts.
  3. Changes take effect without a new login. The backend evaluates current permissions; stale sessions, caches and tokens keep no revoked authority. Revoking or deactivating a role removes only what it gave; permissions from other valid sources stay.
  4. Referenced roles are deactivated, never deleted; identifiers, historical names, assignments, effective dates and actions are kept and past evidence is not rewritten.
  5. Every role and permission change is audited (actor, target, previous and new state, time, effective change, outcome, justification where required) and the audit is protected against change and deletion.
  6. No role or combination overrides the restrictions of D-189 item 4, resource-level authorization or the Super Admin's foundational and exclusive authority.
- **Affected documents:** `rbac.md`; `proposals/admin-operator-lifecycle.md`; `proposals/permission-matrix.md`; `admin-panel.md`; `architecture.md`; API documentation; this Decision Log.
- **Effect:** Approves the architecture, not the individual proposed permissions or role assignments.

### D-191 — Centralized permission definitions and governance

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-010 / Part 3: Centralized Permission Definition and Governance")
- **Decision:**
  1. One central, granular registry covers actual administrative operations. View implies no edit, export or other right; edit implies no approval or publication; access to a module implies no operation in it; financial, security-sensitive and confidential-document operations have their own permissions. Authorization is applied per resource and operation in the backend.
  2. Technical names and decomposition for already approved operations are delegated to MasterAgent. New business powers, financial authority, sensitive-data disclosure, security exceptions and changes to exclusive authority stay with the owner. This replaces, for approved operations, the requirement of D-185 item 4 to take each name to the owner.
  3. Ordinary roles are assigned only by the Super Admin; nothing is assigned automatically; D-189 and D-190 and all independent-approval rules stay; OD-011 is not decided here.
- **Determinations under item 2 (MasterAgent, same date):**
  - Approved operations, names now settled: `opportunity:review`, `opportunity:approve`, `opportunity:reject` (publication approval, `opportunity-publishing.md`; delegable; approve and reject stay closed until an operator account is linked to the real person, D-018); `sms_provider:manage` (write-only provider credentials and settings, delegable as `smtp:manage`); `operator_coi:clear` (independent clearance, never for oneself); names for the approved identity support operations (D-124) and for backup and restore (D-187), where changing the backup destination and executing a restore start as Super Admin exclusive.
  - Participant evidence is never implied by `opportunity_document:review`; it has its own permission.
  - Not determined, owner authority: competition monitoring (`competition:monitor`), offer invalidation (`offer:invalidate`), financial exports (`invoice:export`, `payment_correction:export`), and whether an administrator may view participant evidence at all. These stay closed. A definition alone activates nothing.
- **Affected documents:** `rbac.md`; `proposals/permission-matrix.md`; `admin-panel.md`; TASK 17 documentation; this Decision Log.
- **Effect:** Governance and names. Registers, grants and deploys nothing by itself.
- **Amendment (2027-01-01):** D-362 makes a narrow exception for the Iranian Test/Stage server with synthetic data.

### D-192 — Competition monitoring, offer invalidation, financial exports, participant evidence

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "FINAL OWNER DECISION — OD-010: Remaining Administrative Authorities")
- **Decision:**
  1. `competition:monitor`: authorized administrators watch active competitions read-only (status, remaining time, permitted activity), without participant identities or confidential participant information and without any intervention. Enforced in the backend.
  2. `offer:invalidate`: disabled for every administrative user, the Super Admin included, until commercial, legal and operational rules are approved. Registration does not make it executable.
  3. `invoice:export` and `payment_correction:export` are approved, independent permissions, with: the matching read permission and resource scope; mandatory date-range filter; at most 10,000 rows; one concurrent export per operator; bounded execution time; spreadsheet formula-injection protection; no unauthorized confidential information; no public or externally reachable export storage; a complete audit record (operator, permission, filters, time, row count, file integrity information, outcome). Approval activates no incomplete financial function.
  4. No new administrative access to private participant evidence. Existing boundaries of D-148 stay. Any later access needs its own approved policy.
- **Affected documents:** `rbac.md`; `proposals/permission-matrix.md`; API, marketplace and financial documentation; this Decision Log.
- **Effect:** Closes the authority questions left open by D-191. Implements and releases nothing by itself.

### D-193 — Super Admin maker and approver authority; configurable approval workflows

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-011: Super Admin Authority and Configurable Approval Workflows")
- **Decision:**
  1. The Super Admin inherently holds maker and approver authority and may create, edit, approve and publish approved platform configurations without another person. This is permanent, not a first-publication exception.
  2. The unconditional maker-checker requirement for configuration publication (D-153 item 8, D-154 item 4, D-186 item 2) is replaced by versioned approval workflows that only the Super Admin configures: whether an operation needs independent approval, which roles may approve, and who publishes. Where required it is enforced for ordinary administrators, also when they hold several roles.
  3. Authentication, MFA, session security and reauthentication for sensitive operations are unchanged.
  4. Validation, full value and impact preview, immutable versions, history, controlled rollback, effective dates, consistent publication, synchronization and audit stay. Audit distinguishes self-approval from independent approval and never presents one as the other. History is not rewritten.
  5. Not removed: controls on financial transactions, payment confirmations and corrections, KYC/KYB decisions, trading participation, conflict of interest (D-056, D-165), an organizer's own opportunity (D-018), confidential information, competition integrity, security-sensitive operations and the activation gates.
- **Technical determination TD-007 (MasterAgent, as delegated by this instruction):** until the Super Admin configures otherwise, ordinary administrators keep independent approval. A pending draft is judged by the policy in force when it is published; an approval that no longer satisfies it is insufficient; completed publications are not changed; every policy change is versioned and audited.
- **Open:** whether item 1 also covers catalog template publication (D-150) and message template and support policy approval; the number of approvers for opportunity publication (`admin-panel.md` and `rbac.md` disagree).
- **Amendment (2026-12-25, owner decision "OD-011, Part 1"):** completed by D-199: one Super Admin approval and publication authority for every approved administrative configuration and content module.
- **Amendment (2026-12-25):** the initial approver count for opportunity publication is set by D-218.
- **Affected documents:** `rbac.md`; `admin-panel.md`; configuration specifications (`proposals/CFG-operational-configuration.md`, `proposals/CFG-first-publication.md`); `proposals/permission-matrix.md`; API and security documentation; this Decision Log.
- **Effect:** Approves policy. Behaviour changes only when implemented, reviewed and released.

### D-194 — Backup management and off-server recovery protection

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-012: Backup Management and Off-Server Recovery Protection")
- **Decision:**
  1. Recovery material is kept as two independent, encrypted and verified off-server copies, transferred by an authorized secure method without unencrypted temporary copies; the originals are neither changed nor deleted. Only completion, date and general storage categories are reported. This does not wait for the Production backup server.
  2. The Admin Panel shows last successful backup, next scheduled backup, history, integrity verification, last restore test and its result, sanitized failures and authorized restore management, under central role-based access with full audit. Keys, passwords, recovery material and sensitive infrastructure configuration are never shown there, in GitHub or in agent conversations.
  3. Failed, missed or corrupted backups, failed verification or restore tests, unavailable destinations and missing recovery prerequisites raise sanitized notifications through the approved monitoring and communications architecture. No unapproved external channel or paid service.
  4. Coverage and dependencies on recovery material are documented. A successful backup is not proof of recoverability; restore tests run in an authorized isolated environment and never overwrite the live one.
  5. Retention periods, custody details and live restore approval stay open until presented.
- **Affected documents:** `operations-runbooks.md`; `proposals/backup-restore-design.md`; `rbac.md`; TASK 17; this Decision Log.
- **Effect:** Approves policy. No off-server copy and no disaster recovery readiness is claimed without evidence.

### D-195 — Read-only marketplace pages in the Main application

- **Date:** 2026-12-25
- **Status:** Confirmed; takes effect only after PR #45 is merged, deployed and verified
- **Approver:** Product owner (explicit instruction "OD-026: Enable Marketplace Pages in Read-Only Mode")
- **Decision:**
  1. `/market`, `/opportunities` and `/offers` and the menu entries M02, M03 and M04 are visible to authenticated users, read-only: navigation, implemented filtering and search, information within their existing access scope, empty states and eligibility notices. No new disclosure; the offers section shows nobody else's offers or confidential information.
  2. Creating opportunities, submitting, changing or withdrawing offers, competition participation, reservations, allocation acceptance, contracts, financial transactions and any real commercial operation stay disabled for every account, enforced in the backend, direct API requests included.
  3. No identity, eligibility, conflict-of-interest, trading, resource authorization or activation control is weakened; visibility gives no trading eligibility.
  4. No fabricated opportunity, offer or transaction in the live environment; empty lists are acceptable. No misleading active control; Persian and English, RTL and LTR, desktop and mobile.
  5. Page visibility, read-only access, account eligibility, transactional access and business activation are reported separately. Visible pages do not mean an operational marketplace.
- **Affected documents:** `main-menu.md` (M02 to M04, changed with the release); marketplace documentation; this Decision Log.
- **Effect:** Authorizes page visibility only, not trading. Release follows the normal gates.

### D-196 — Release A and release B approved

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-027: Release A and Release B Approved")
- **Decision:**
  1. Controlled merge and deployment are approved for release A (PRs #58, #64, #49, #70) and release B (PRs #66, #73, #62, #67, #63). A precedes B. #49 and #64 may leave draft when technically ready.
  2. Every release gate applies to every pull request: latest `main`, CI and security checks, independent review, exact final commit, dependency, migration and contract safety, backup readiness, runtime configuration, controlled deployment and post-deployment verification. The approval bypasses none.
  3. Deployment activates no business function. Merging #66 is not evidence that the broker problem is solved; the runtime result is verified.
  4. Each pull request is reported with final reviewed commit, checks, review, merge commit, deployment, versions, runtime verification, acceptance and open defects, keeping MERGED, DEPLOYED, OPERATIONAL, BLOCKED and NOT TESTED apart.
- **Affected documents:** `agent-coordination.md`; this Decision Log.
- **Effect:** Authorizes the named releases only.

### D-197 — Administrative offboarding, record retention and Super Admin identity

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-007: Administrative Offboarding and Record Retention")
- **Decision:**
  1. Offboarded administrative accounts are disabled, not deleted. Access, sessions and effective permissions are revoked at once, further administrative operations are refused, the approved cooling-off (configurable, 24 hours by default) and conflict-of-interest clearance apply, and offboarding is audited.
  2. Account identifiers, role and permission assignments and revocations, administrative, financial, approval and publication actions, revocations, offboarding events and clearance decisions are preserved. Historical records grant nothing, keep their attribution when a role changes, and are readable only under role-based access and confidentiality rules.
  3. No automatic deletion until a lawful retention and deletion policy is approved. Before official launch a retention proposal covers legal requirements, accountability, financial and audit obligations, disputes, personal data, deletion and anonymization and legal holds. No legal period is invented; this is not approval to keep records forever.
  4. Before trading activation the Super Admin's natural-person identity is registered through a secure owner-assisted mechanism, so that D-056 and D-165 hold across all accounts and roles. No identity data appears in conversations, GitHub, CI artifacts or ordinary logs; only completion is reported. The restriction is not claimed verified before registration and independent acceptance.
- **Amendment (2026-12-28):** the timing of the identity verification and of the retention periods is confirmed by D-276.
- **Affected documents:** `proposals/admin-operator-lifecycle.md`; `rbac.md`; identity, audit and trading documentation; this Decision Log.
- **Effect:** Approves policy. Blocks no unrelated delivery; activates no trading.

### D-198 — Electronic undertakings and acceptance of marketplace participation risks

- **Date:** 2026-12-25
- **Status:** Confirmed (policy); legal wording and the items under Open remain
- **Approver:** Product owner (explicit instruction "OD-014: Electronic Undertakings and Acceptance of Marketplace Participation Risks")
- **Decision:**
  1. Before organizing or participating in a tender or auction, a user reads the applicable undertaking in the selected language, explicitly accepts it and confirms with a dedicated SMS one-time code to the verified mobile number. Acceptance replaces no identity, eligibility or organizational authority requirement; not every organizational representative may accept.
  2. Undertakings are managed in the Admin Panel (fa/en, roles, activities, tender or auction, divisible or indivisible, drafts, preview, immutable versions, effective dates, activation, acceptance history and reporting, reacceptance), under central permissions and the approval policy of D-193, without hardcoded text and without a new standalone service.
  3. The code is separate from every other one-time code and bound to user, mobile number, party, undertaking version, role or activity and acceptance transaction, with expiry, attempt, resend and rate limits, single use and replay protection; no raw code is stored. A changed version is never accepted silently. Delivery is not acceptance. No bypass when a provider is unavailable. It is not claimed to be a certificate-based signature.
  4. Acceptance evidence is durable, access-controlled and never rewritten: who, party, role or activity, version, accepted content and language, integrity reference, time, code verification, authority, transaction id; no unnecessary personal data; not exposed in public APIs, GitHub, conversations, logs or CI.
  5. An organizer of a divisible opportunity accepts its risks, including partial allocation and fulfilment, withdrawal or expiry, exhausted reserves, remaining quantity, and minimum total or full completion no longer met after contracts were concluded. A valid acceptance is reused and referenced on the opportunity.
  6. **Competition outcome:** where the first allocation met the conditions and later withdrawals or expirations leave the minimum total or full completion unmet after some contracts were concluded: concluded contracts and obligations stand; reserves are applied first; then the opportunity's remainder policy applies (one-time Automatic Extension if enabled, otherwise the remainder closes without a winner); the outcome and reasons are recorded. No manual hold for this reason alone. Security, financial, consistency and operational holds, first-allocation requirements and indivisible rules are unchanged; nothing is changed retroactively.
  7. A new mandatory version applies to future covered activities only and invalidates no concluded contract or completed activity.
  8. This activates no trading. Draft texts invent no penalty, waiver, financial obligation or restriction; final wording needs owner approval and legal review.
- **Amendment (2026-12-25, owner decision "OD-014, Part 2"):** item 7 is completed by D-202: versions are bound at opportunity publication; a newer version applies only to opportunities published on or after its effective date.
- **Technical determination TD-009 (MasterAgent, as delegated):** `identity-service` owns published immutable undertaking versions, acceptance transactions and evidence, because it holds person, party, representation, verified mobile and one-time codes, and answers the participation check market services already ask on every decision. Drafting, approval and publication use the Admin Panel workflow and an internal publish route; SMS goes through the communications service; market services enforce the answer in the backend and store the acceptance reference. Permission names under D-191: `undertaking:view`, `undertaking:manage`, `undertaking:publish`, `undertaking_acceptance:view`.
- **Open:** transition policy for running opportunities when a version changes; who may accept for an organization; final wording.
- **Amendment (2026-12-25, owner final approval of OD-019):** see D-210: foreign parties are in the MVP with Iranian mobile numbers and mandatory SMS verification; international numbers and SMS are deferred.
- **Amendment (2026-12-28):** texts and central management are detailed by D-277.
- **Amendment (2026-12-28, D-282):** the standing platform undertaking of D-282 is its own kind, accepted once after identity verification and outside the per-opportunity binding of D-202. The per-activity risk undertaking of this decision stays and repeats no fee undertaking (D-286).
- **Affected documents:** `competition-rules.md` (§13.4, §14.4); `state-machines.md` (§6.6); Admin Panel, identity, marketplace, SMS one-time code, configuration governance and API documentation; this Decision Log.
- **Effect:** Approves policy; resolves the gap of `state-machines.md` §6.6. Nothing changes until implemented and released.

### D-199 — Unified Super Admin approval and publication authority

- **Date:** 2026-12-25
- **Status:** Confirmed; opportunity publication approval (Part 2) is open
- **Approver:** Product owner (explicit instruction "OD-011, Part 1: Unified Super Admin Approval and Publication Authority")
- **Decision:**
  1. In every approved administrative configuration and content module (platform configuration, catalog templates and catalog configuration, SMS, email and in-app templates, support policies, SLA, undertaking definitions and others approved) the Super Admin may create, edit, approve and publish alone, permanently. No module keeps a different rule for the Super Admin.
  2. For other administrators the Super Admin defines workflows through one shared approval architecture: whether approval is needed, one or several stages, eligible roles and approvers, operations, maker/approver separation and publication permission. Holding several roles bypasses no requirement.
  3. Every action is audited (actor, operation, module, previous and new version, workflow, times, effective authority, outcome); self-approval is marked as such and never shown as independent; published versions are immutable.
  4. Nothing here changes authentication, MFA, backend authorization, KYC/KYB, confidentiality, conflict of interest, the trading ban, financial transaction and payment confirmation controls, competition participation rules, activation gates or other separately approved safeguards. A genuine conflict goes to the owner before the control changes.
  5. Opportunity publication approval is not decided here.
- **Technical determination TD-010 (MasterAgent, as delegated):** one approval-workflow component in the Admin backend, extending the existing draft and approval mechanism of configuration (D-153). Workflow policies are versioned there and changed only by the Super Admin. Each owning service verifies at publication the stated author, approvals, policy version and the Super Admin ground, and refuses otherwise. TD-007 applies to every module: until configured, ordinary administrators keep today's independent approval.
- **Affected documents:** `rbac.md`; `admin-panel.md`; configuration, catalog, communications, support and undertaking specifications; `proposals/permission-matrix.md`; API documentation; this Decision Log.
- **Effect:** Approves policy. Today's module restrictions apply until the change is implemented and released.

### D-200 — Configurable opportunity publication approval

- **Date:** 2026-12-25
- **Status:** Confirmed; the initial approver count is open
- **Approver:** Product owner (explicit instruction "OD-011, Part 2: Configurable Opportunity Publication Approval Workflow")
- **Decision:**
  1. The number of approvers, eligible roles, stages and publication permission for opportunity publication are configured by the Super Admin in the Admin Panel, with versions, validation, effective dates and audit; no code change or redeployment; no hardcoded count. This uses the shared approval architecture of D-199.
  2. The backend enforces the effective policy: current authority of each approver, required count and stages, one person counted once, approval bound to the exact opportunity revision, material change invalidating it, no bypass by direct request.
  3. Commercial approval of an opportunity is distinct from administrative self-approval (D-199): conflict of interest, D-018, D-056 and D-165 are unchanged. D-010 and D-021 are unchanged.
  4. The owner specified no default count here; the MasterAgent recommendation is not an approval. Published opportunities and running competitions are not altered. No publication or trading is activated.
- **Technical determination TD-011 (MasterAgent, as delegated):** each approval request records the policy version effective at submission and finishes under it; a material revision restarts it; an approval counts only while its author still holds the authority at publication; a configuration change never approves, rejects or publishes by itself; with no effective policy, publication cannot be approved.
- **Open:** the initial count. `admin-panel.md` §2 states a default of one approver and `rbac.md` states that this default is not adopted; no decision record settles it.
- **Amendment (2026-12-25, owner approval of OD-011):** the initial count is one independent approver; see D-218.
- **Affected documents:** `admin-panel.md`; `rbac.md`; `opportunity-publishing.md`; configuration inventory (`proposals/CFG-first-publication.md`); API documentation; this Decision Log.
- **Effect:** Approves configurability (completes D-193's open approver item except the initial value). Implementation and release are separate.

### D-201 — One representative with signing authority per company in the MVP

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-014, Part 1: Simplified Corporate Representation for MVP")
- **Decision:**
  1. For each company the MVP recognizes one verified representative with verified legal signing authority. Company, person, signing authority and their link to the canonical company identity are verified; association, membership or a CEO relationship alone establishes no signing authority. Without verified authority there is no binding acceptance and no applicable commercial activity.
  2. That representative accepts undertakings for the company with a dedicated SMS code to their own verified mobile number. The acceptance is bound to company, representative, authority, undertaking version, activity, transaction, code verification and time, and is distinct from personal acceptance (D-198).
  3. Deferred until after the MVP: organization charts, internal hierarchies, departments, several internal operator levels, employee role management, delegated signing authority, internal maker-checker or multi-level approval, internal permission matrices. No service or infrastructure is built for them.
  4. Admin Panel governance (Super Admin, dynamic roles, permission registry, approval workflows, administrative RBAC and audit) is unaffected.
  5. A representative whose authority expired or was revoked accepts nothing further; history and past evidence are preserved. This activates no trading.
- **Technical determination TD-012 (MasterAgent, as delegated):** replacement follows `kyc-eligibility.md` §6: request with documents, decision by a `kyc:decide` holder, the current representative stays active until approval, then one atomic switch (previous superseded). A representative known to have lost authority is deactivated at once, and the company has no accepting person until the approval. Unfinished acceptance transactions of the previous representative are void. Accepted undertakings remain the company's; the legal review of final wording confirms this.
- **Affected documents:** `prd-mvp.md` §3; `kyc-eligibility.md` §6; `data-models.md` §2 (authority validity and revocation); `user-registration-authentication.md` §11; `competition-rules.md`; API documentation; this Decision Log.
- **Effect:** Resolves who accepts for a company. Consistent with D-114 (one active representative).

### D-202 — Undertaking versions are frozen at opportunity publication

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-014, Part 2: Undertaking Version Freeze at Opportunity Publication")
- **Decision:**
  1. At publication every applicable undertaking version (general, organizer, participant, tender or auction, divisible or indivisible) is bound to the opportunity by immutable version identifier. Later edits, supersession or deactivation change nothing for that opportunity.
  2. For its whole lifecycle (participation, offers and permitted changes, competition, reservations, reserves, allocation, contract, completion) the bound versions apply. No one must accept a newer version to continue; a user who has not accepted the bound version accepts it, with a dedicated SMS code, before the covered activity.
  3. Opportunities published on or after a new version's effective date bind it and require its acceptance. Acceptance does not carry over between versions; it is reused only when version, identity, represented party and scope match.
  4. Existing contracts and acceptance records stay valid. Suspension, revocation of identity or signing authority, KYC/KYB, conflict of interest, security and financial controls are not frozen. A genuine conflict with a mandatory legal or security requirement goes to the owner; conditions are never changed silently. No trading is activated.
- **Technical determination TD-013 (MasterAgent, as delegated):** an Automatic Extension remainder opportunity inherits the parent's bound versions, because D-009 already makes it inherit the parent's terms, rules and policies and it is published without a new organizer action (D-010). Before publication the versions are those effective at publication: a version that becomes effective while a record awaits approval must be accepted by the organizer before it can be published.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `opportunity-publishing.md`; identity, Admin Panel and API documentation; this Decision Log.
- **Effect:** Closes the version-transition point of D-198.

### D-203 — Automatic remainder publication without minimum-total and full-completion conditions

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-014, Part 3: Automatic Remainder Opportunity Publication")
- **Decision:**
  1. Valid concluded contracts stand; nothing is reversed, recalculated or removed from settled-volume or financial records, and no fee changes retroactively.
  2. Reserve processing is completed first. Then, if Automatic Extension was enabled, the actual remaining quantity is published automatically, once per opportunity chain, without further administrative approval; if disabled, the remainder closes without a winner.
  3. The remainder does not inherit Minimum Total Allocation or Full Completion Required. All other valid and applicable conditions are preserved; prices, fees, currencies, specifications, eligibility and obligations are not silently modified.
  4. No manual hold arises only because a winner withdrew, a reservation expired, reserves were exhausted or the minimum or full completion can no longer be met. Security, financial, integrity, authorization and operational holds and mandatory prerequisites remain.
  5. First-allocation requirements and indivisible opportunities are unchanged.
  6. Publication is idempotent and safe under concurrency; one extension event creates one remainder; the chain records that the extension is consumed.
  7. Audit records the parent, announced quantity, first outcome, concluded quantities, withdrawn or expired allocations, reserve outcome, final remainder, the extension setting, the undertaking acceptance reference, the two removed conditions, the remainder identifier, outcome or failure, consumption and times. It is a system action and records no human approval.
  8. No trading or financial operation is activated.
- **Undertaking versions:** the remainder inherits the parent's bound versions (D-202, TD-013).
- **Open:** which fee conditions a remainder carries after a tariff change (item 3 here against D-155 item 5); a remainder that cannot satisfy the inherited quantity rules; a remainder that would end after the delivery start.
- **Amendment (2026-12-26, OD-033):** the three remaining remainder cases are decided by D-224 to D-226.
- **Amendment (2026-12-26, OD-043):** the automatic remainder is calculated from actual allocations and validated against the quantity step, without rounding (D-235).
- **Amendment (2026-12-26, OD-044 Part 3):** publication of the remainder stays automatic within the schedule and exception scope approved with the parent (D-236 items 22 to 30).
- **Affected documents:** `competition-rules.md` §13.5, §14.4; `state-machines.md` §4.11A, §6.6; this Decision Log.
- **Amendment (2026-12-26, OD-044):** an automatic remainder competition is subject to the operating window (D-236 item 9); a remainder whose approved schedule is no longer feasible is not published (D-264).
- **Amendment (2026-12-26, OD-048 Part 2):** reserve and remainder processing allocate whole offers only (D-245); the removed minimum-total and full-completion conditions of a remainder stand.
- **Effect:** Amends D-009; closes the remainder question of D-198. Implementation and release are separate.

### D-204 — Platform Maintenance Mode

- **Date:** 2026-12-25
- **Status:** Confirmed; the start-time question is decided by D-227, with open cases listed there
- **Approver:** Product owner (explicit instruction "OD-015, Part 1: Platform Maintenance Mode")
- **Decision:**
  1. The Admin Panel has a Maintenance section: activation, deactivation, effective status, configurable Persian and English announcement with preview, confirmation, history and audit. No deployment scheduler or infrastructure orchestration; the mode stops no container, runs no script, migration or pipeline.
  2. Activation and deactivation are exclusive to the Super Admin, enforced in the backend, not delegable by role assignment; authentication, MFA and reauthentication stay.
  3. While active, no new tender or auction competition commences, enforced in the backend including scheduled activation and against races. The announcement shows on every authenticated user's dashboard, without internal detail or completion promises; no mandatory SMS or email.
  4. Existing competitions and reservations complete before downtime; nothing is terminated, invalidated, cancelled or extended (D-025), and no emergency commercial policy is added without owner approval; a genuine emergency conflict is escalated.
  5. The state survives restarts and deployments; if it cannot be determined, no new competition commences.
  6. The technical team chooses the window (preferably night) after checking affected competitions and reservations, under existing backup, migration, recovery, security and deployment governance, verifies health, data and event integrity, authentication, authorization and acceptance, and then the Super Admin deactivates. Deactivation enables no otherwise disabled function, changes no published condition and starts no expired competition.
- **Technical determination TD-014 (MasterAgent, as delegated):** the only commencement path is the scheduled activation in `opportunity-service`; it keeps the authoritative state and its history and checks it in the same database transaction that activates (row lock), so activation and maintenance serialize. The Admin Panel changes it through an internal Super Admin call; announcement text is versioned through the configuration mechanism; dashboards read the state from the backend. A missing or unreadable state counts as active for commencement. Permission: `system:maintenance`, held only by the Super Admin (D-189), never assignable.
- **TD-014 refinement (2026-12-25):** `competition-service` currently opens admission by its own clock from `opportunity.published`. It shall admit offers and run automatic bidding only after receiving `opportunity.activated` (the admission effect of `state-machines.md` §4.5), making scheduled activation the single commencement path; no maintenance state is copied there. A record whose end time has passed is never activated. Ruling of 2026-12-27 for the build: an unactivated competition admits nothing and its end job neither allocates nor closes it; it waits for `opportunity.cancelled`. An `opportunity.activated` whose `activated_at` is before the end and that arrives late is applied and the end job runs in the ordinary way; one dated at or after the end changes nothing. Built in `competition-service` (`V12`, `competition_opportunity.activated_at`).
- **Open:** a published opportunity whose start time falls inside maintenance. Until decided, the feature is not activated with such an opportunity pending.
- **Amendment (2026-12-26, owner approval of OD-034):** a start time that falls inside maintenance is decided by D-227; two cases it does not state are open there.
- **Amendment (2026-12-28):** D-280 lets announcements carry an expected completion time and revise it (item 3), tells affected users, and adds emergency activation; the open choice about approvals inside planned maintenance is decided there.
- **Affected documents:** `admin-panel.md`; `state-machines.md` §4.5; `competition-rules.md`; `operations-runbooks.md`; API documentation; this Decision Log.
- **Amendment (2026-12-26, OD-044):** planned Maintenance occurs outside the permitted competition operating hours (D-236). Under D-236 item 39 it is planned around all previously approved competition schedules, including exceptions and approved remainders.
- **Amendment (2026-12-26, OD-044 Part 5):** planned disruptive Maintenance has an expected start and end set by the Super Admin and is blocked while it conflicts with competitions, reservations or commercial deadlines (D-236 items 40 to 48). This replaces the earlier open choice of window in item 6 for such Maintenance.
- **Effect:** Approves Maintenance Mode. Invoice issuance control (OD-015 part 2) stays open. Activates no trading or financial operation.

### D-205 — Independent invoice issuance control

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-015, Part 2: Independent Invoice Issuance Control")
- **Decision:**
  1. The Admin Panel financial settings have an Invoice Issuance control (enabled/disabled, effective status, Persian and English labels, confirmation, history, audit), changeable without redeployment, independent of Maintenance Mode and other financial switches.
  2. Only the Super Admin changes it, enforced in the backend, not assignable; authentication, MFA and reauthentication stay.
  3. It is enforced on every invoice-generation path, including closing, scheduled, event-driven, retry, recovery and administrative ones, without races or duplicates; if the state cannot be determined, no invoice is issued.
  4. Disabling deletes or voids nothing and removes no debt, contract, payment obligation, payment, settled volume or audit record; obligations awaiting an invoice are preserved and reconciled.
  5. Re-enabling respects every other financial gate; pending obligations are processed only when activation and reconciliation prerequisites are met, under their original terms, without duplicates.
  6. Creating, merging or deploying the control authorizes no real invoice issuance. No new fee, penalty or deadline is introduced.
- **Technical determination TD-015 (MasterAgent, as delegated):** `competition-service`, the only issuer today, owns the state and history. Invoices are created in the allocation transaction, which reads the state under a row lock; when disabled or absent it records instead one pending obligation per allocation and liable side (amount basis, rate, tariff version, parties, time) in the same transaction and issues no invoice or invoice event. Reconciliation is an explicit, audited, idempotent Super Admin action after prerequisites, unique per allocation and side. Default is disabled. Permission: `financial:invoice_issuance`, Super Admin only (D-189).
- **Amendment (2026-12-28):** the participant's fee for an allocation released before invoicing is decided by cause in D-281.
- **Amendment (2026-12-28, D-282, TD-040 and TD-043):** an invoice is issued at establishment, not in the allocation transaction; the waiting obligation is written with the allocation whether or not issuance is enabled. While issuance is off the debt still posts at establishment from the obligation.
- **Affected documents:** `admin-panel.md`; `competition-rules.md`; `operations-runbooks.md`; configuration inventory; API documentation; this Decision Log.
- **Effect:** Resolves OD-015 part 2. Implementation is separate.
- **Build state (2026-12-27):** built in `competition-service`: the state and its history (`V13`), the reading under a row lock in the allocation transaction, and the pending obligations. Built on 2026-12-28: the internal Super Admin command (`GET`/`PUT /internal/finance/invoice-issuance`, own client and audience, configured on no host). It reads and disables; it refuses to enable (`409 INVOICE_ISSUANCE_PREREQUISITES_OPEN`) while the prerequisites of enabling are open: the other financial gates (item 5, D-213) and the rule for an invoice issued before a release (D-281, OD-069). Not built: the Admin Panel screen; the reconciliation. For an obligation whose allocation is released, D-281 decides the participant's fee by cause; the organizer's part is open. Build state (2027-01-01, D-362 item 4, technical decision of MasterAgent; built, not merged or deployed at the time of writing): the command may enable only in the environment named exactly `stage`, where invoices are test invoices (`V23`, `synthetic_test`) for liable parties that identity reports as listed test accounts at that moment; in `production` neither the command nor the stored state issues anything while real issuance is not opened.

### D-206 — System Monitoring and Alerts

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-016: System Monitoring & Alerts")
- **Decision:**
  1. The Admin Panel has a monitoring section: overview with healthy, unhealthy, unavailable, unknown and stale kept apart; categories, severity, technical recipients (mobile and email), channels, history, occurrence, recovery and resolution, delivery status, configuration history and audit.
  2. The Super Admin controls alert configuration and recipients, enforced in the backend; read access follows central RBAC.
  3. Critical alerts go by SMS, email and the panel; ordinary alerts by email and the panel; with deduplication, recovery detection, rate limiting and delivery-failure tracking; an unresolved critical failure is never silently suppressed.
  4. Infrastructure monitoring and critical delivery do not depend solely on the application, its database or `notification-service`; a monitor on the same server is not evidence of server-outage detection; limitations are reported.
  5. No paid service, server or platform without approval. Real SMS waits for the approved SMS infrastructure; simulated is never reported as real.
  6. Alerts, logs, repository and CI carry no recipient data, credentials or sensitive detail.
- **Technical determination TD-016 (MasterAgent, as delegated; Agent1 confirms in design):** three parts without new paid resources: (a) a small watcher on the existing server, outside the application services, with its own last valid configuration and history, checking services, databases, broker and queues, synchronization, certificates, backups, disk and resources; (b) an external observer as a scheduled GitHub Actions workflow probing only public health addresses, printing only status, whose failure notifies by GitHub; (c) the panel as configuration and visibility. Permissions: `system_monitoring:view` (delegable), `system_monitoring:configure` (Super Admin only).
- **Known limitations:** the external observer is best-effort scheduled (delays, not guaranteed), notifies only GitHub accounts and cannot use panel recipients without a separate approved synchronization; SMS is not available; whether existing email survives a server outage is unverified.
- **Affected documents:** `admin-panel.md`; `architecture.md`; `notifications.md`; `operations-runbooks.md`; API documentation; this Decision Log.
- **Effect:** Approves monitoring and alert routing. Implementation is separate and does not delay approved releases.

### D-207 — Document preservation and confidentiality for the MVP

- **Date:** 2026-12-25
- **Status:** Confirmed; final legal retention and deletion policy is a later owner approval
- **Approver:** Product owner (explicit instruction "OD-017: Document Retention, Confidentiality and Lifecycle Governance")
- **Decision:**
  1. Winners' documents are preserved with the competition records; unsuccessful participants' documents are preserved confidentially.
  2. Organizer access stays within approved disclosure; no access for other participants; administrative access only by approved permissions; winning or retention discloses nothing (D-148 unchanged).
  3. No new automatic deletion; previously approved category periods are preserved; nothing is deleted under a dispute, preservation duty or legal hold; no production document or backup is deleted on this approval.
  4. Private storage, backend authorization on every retrieval, and audit of confidential document operations.
  5. Indefinite temporary preservation is not a final legal policy; a comprehensive policy is prepared before production activation; unrelated delivery is not blocked.
- **Amendment (2026-12-28):** configurable retention policies, with deletion disabled, are added by D-278.
- **Affected documents:** `proposals/document-lifecycle.md`; `competition-rules.md`; `kyc-eligibility.md`; `audit-log.md`; API documentation; this Decision Log.
- **Effect:** Resolves the preservation and disclosure questions left open by D-148, except final periods and deletion rules.

### D-208 — RabbitMQ queue lifecycle and resource governance

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-018: RabbitMQ Queue Lifecycle and Resource Governance")
- **Decision:**
  1. Routine queue capacity, retention, resource and non-critical lifecycle settings are delegated to MasterAgent and Agent1 and are not reopened with the owner.
  2. No queue or message is deleted, purged, expired, destructively migrated or replayed without investigation and separate authorization; zero consumers alone does not make a queue obsolete.
  3. Financial, contractual and other critical messages do not expire or drop silently; outbox, idempotency, retry, dead-letter, reconciliation and ordering guarantees stay; a short deduplication TTL is not permanent financial idempotency.
  4. Each queue has a classification and retention policy; a new queue documents purpose, producer, consumer, event contract, criticality, retention, retry, recovery and monitoring.
  5. Queues are monitored under D-206 with abnormal-accumulation alerts; no paid platform. No financial or commercial processing is activated.
- **Technical determination TD-017 (MasterAgent, as delegated):** see `operations-runbooks.md`, "Queue lifecycle policy".
- **Affected documents:** `operations-runbooks.md`; `architecture.md`; TASK 17 event contracts; this Decision Log.
- **Effect:** Resolves the policy question on queues without consumers. Runtime inventory and changes are separate work.

### D-209 — Foreign individuals and companies are in the MVP

- **Date:** 2026-12-25
- **Status:** Confirmed; the items under Open remain
- **Approver:** Product owner (explicit instruction "OD-019: Foreign Individual and Corporate Participation in MVP")
- **Decision:**
  1. Foreign individuals and companies are MVP users; Afghan customers are a primary target group. Nationality alone excludes no one.
  2. They use the same account, identity, verification, eligibility, participation, undertaking, restriction and audit architecture; no separate platform or parallel workflow.
  3. A passport is the individual's primary identity document (nationality, issuing country, number, legal name, birth date, validity, image). A company supplies registered name, country, registration number and authority, registration documents, verified representative and signing-authority evidence (D-201 applies); no Iranian identifiers are required.
  4. Verification is manual and explicit in the Admin Panel, with approval, rejection, reasons, correction requests and history; no generic bypass; no new permission outside the registry.
  5. Automated international verification providers are deferred; none is bought or activated without approval.
  6. Canonical identity (D-172) is kept: identifiers are read with their jurisdiction; a renewed passport creates no new person; names alone merge nothing.
  7. Documents follow D-207. Mobile verification and undertaking OTP stay mandatory. No new currency, international payment or cross-border settlement, and no new country restriction.
- **Technical determination TD-018 (MasterAgent)** on `proposals/international-identity.md` §10, under the delegation in the same instruction ("Delegate routine technical decisions to MasterAgent"): documents of any country are reviewed manually with no country list, following the instruction not to add country restrictions (1, 3); passport only, following item 3 (2); registration certificate or extract plus signing-authority evidence (4); tax number and LEI optional (5); existing KYC view and decide keys cover foreign cases (6); the reviewer confirms a renewed document against the earlier one (7); joins, corrections of joins, branches, mergers and succession stay unsupported and nothing is merged automatically (9, 10, 11); beneficial owners stay uncollected pending legal advice (13); retention follows D-207 (15); existing records are counted read-only before any mapping (17).
- **Proposed, not approved until the owner confirms:** forged or withdrawn evidence revokes the approval with a recorded reason and stops participation (12); a returning closed account keeps its party after a new review (16).
- **Open:** foreign mobile numbers and international SMS (separate owner decision); effect of passport expiry after approval (8); sanctions and country eligibility screening before participation (14); legal review of 13 and 14 before production.
- **Amendment (2026-12-25, owner final approval of OD-019):** see D-210: foreign parties are in the MVP with Iranian mobile numbers and mandatory SMS verification; international numbers and SMS are deferred.
- **Amendment (2026-12-26, owner partial approval of OD-019):** a foreign-national identification code is an optional field with an automatic Finnotech inquiry; see D-220.
- **Amendment (2026-12-26, owner approvals of OD-019):** passport expiry (8) is decided by D-221; items 12 and 16, proposed in TD-018, are decided by D-222 and D-223. Sanctions and country screening requirements remain open.
- **Affected documents:** `prd-mvp.md` §3; `kyc-eligibility.md`; `user-registration-authentication.md`; `data-models.md`; `proposals/international-identity.md` (PR #45); Admin Panel and API documentation; this Decision Log.
- **Effect:** Adds manual foreign verification to the MVP. Delivery follows the existing release order; nothing is activated.

### D-210 — Final identity verification policy for Iranian and foreign users

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-019 — Final Owner Approval")
- **Decision:**
  1. Iranian and foreign users follow the same registration, authentication, eligibility, undertaking, organizer and competition workflows; differences are mainly identity documents and verification methods.
  2. Foreign individuals: personal information, nationality, passport information, passport image, manual verification. Foreign companies: corporate information, registration country and number, registration documents and one verified representative with legal signing authority. Approval or rejection is manual in the Admin Panel during the MVP.
  3. Both groups use Iranian mobile numbers with mandatory SMS verification during the MVP.
  4. Manual document verification replaces automated international verification, not mandatory security or identity controls.
  5. Deferred until after the MVP: international mobile numbers, international SMS, automated international identity verification, automated document authenticity checks, corporate organizational hierarchies.
- **Open (not decided by this approval):** sanctions and country eligibility screening and its legal basis; effect of passport expiry after approval; whether a mobile-ownership match is available for foreigners' numbers (to be verified).
- **Amendment (2026-12-26, owner partial approval of OD-019):** a foreign-national identification code is an optional field with an automatic Finnotech inquiry; see D-220.
- **Amendment (2026-12-26):** expiry, revocation and reactivation of verification are decided by D-221 to D-223.
- **Amendment (2026-12-28):** screening and foreign commercial participation are decided by D-279.
- **Affected documents:** `prd-mvp.md`; `user-registration-authentication.md`; `kyc-eligibility.md`; `proposals/international-identity.md` and `proposals/trading-party-identity.md` (PR #45); API documentation; this Decision Log.
- **Effect:** Closes the foreign mobile and international SMS question of D-209. Implementation and deployment are separate.

### D-211 — MVP browser compatibility and accessibility testing scope

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-021 — MVP Browser Compatibility and Accessibility")
- **Decision:**
  1. MVP testing covers Chrome, Edge, Firefox and Safari; mobile, tablet and desktop; Persian (RTL) and English (LTR); readability, contrast and keyboard navigation.
  2. Defects affecting user functionality are resolved. Specialized and costly accessibility testing is deferred until after the MVP.
  3. The work is Agent4's under TASK 16, without a separate project or cost. Actual coverage is reported with unavailable and untested environments named; full accessibility compliance is not claimed without evidence.
- **Affected documents:** TASK 16; `design-system.md`; this Decision Log.
- **Effect:** Sets the MVP test scope. Accepts nothing by itself.

### D-212 — Screenshots in CI artifacts

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-023 — CI Screenshot Confidentiality")
- **Decision:**
  1. UI test screenshots may be kept as GitHub Actions artifacts with synthetic data only: no real user information, identity documents, financial or confidential corporate data, credentials, tokens, secrets or confidential security configuration.
  2. A confidentiality check runs before publication; retention is at most 2 days; sensitive screenshots go only to private storage.
  3. Applies to existing and future screenshot-producing workflows. The repository visibility decision is unchanged.
- **Affected documents:** `.github/workflows/ux-audit.yml` and the communications review workflow; this Decision Log.
- **Effect:** Resolves the open question on screenshot artifacts. Workflow changes are separate work.

### D-213 — Release approval for the settled-volume ledger, financial functions off

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-028 — Financial Infrastructure Release Approval")
- **Decision:**
  1. PR #44 may be merged and deployed after the dependencies on PRs #61, #62 and #45 are satisfied, with no further owner approval for the technical merge and deployment once all approved gates pass.
  2. Gates: revalidation against the latest `main`, CI, security and independent review; database migrations under the approved backup and recovery procedures.
  3. All financial activation switches stay off; verification uses synthetic data only; Agent4 independently verifies infrastructure integrity and that financial operations are disabled.
  4. Real invoice issuance, payments and financial obligations need a separate owner activation approval.
- **Affected documents:** release records; this Decision Log.
- **Effect:** Authorizes a technical release. Activates nothing. Merge, deployment and verification are tracked separately.
- **Amendment (2027-01-01):** D-362 makes a narrow exception for the Iranian Test/Stage server with synthetic data.

### D-214 — Permanent documentation governance authority

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-029 — Permanent Documentation Governance Authority")
- **Decision:**
  1. MasterAgent may manage, reconcile, update and merge technical documentation, current and future, including PRs #59, #60 and #65, without a separate owner approval for routine updates and merges.
  2. It keeps consistency with owner decisions and `agent.md`, keeps confidential information out of the public repository, completes the required review and CI gates, and reconciles outdated or duplicate text while preserving decision history.
  3. Approved owner policies are never changed through documentation edits.
- **Affected documents:** `agent.md` §11.7; this Decision Log.
- **Effect:** Covers documentation only, not code, configuration, workflows or deployment.

### D-215 — Cancellations caused by platform failures

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-031 — Platform-Caused Opportunity Cancellation")
- **Decision:**
  1. No organizer penalty for a cancellation caused by a verified platform failure, including a platform-caused fee configuration failure; it is excluded from cancellation counts and quotas.
  2. Cause and supporting evidence are recorded in the Audit Log; responsibility rests on verified evidence, not on the organizer's claim; history is preserved.
  3. Policies for organizer-attributable cancellations are unchanged.
- **Technical determination TD-019 (MasterAgent, as delegated):** each cancellation records a cause, `organizer` (default) or `platform_failure`. The second is set only from evidence the platform recorded itself (for example `activation_refused:fee_conditions_not_bound` on that record), never from organizer input. Manual classification is not offered until a permission for it is approved in the registry. A correction is a new record, not a rewrite.
- **Amendment (2026-12-26, OD-041):** the daily publication quota is restored for cancellations due to maintenance or a verified platform failure; see D-232.
- **Affected documents:** `opportunity-publishing.md`; `state-machines.md` §4.12; `audit-log.md`; D-024, D-155; this Decision Log.
- **Effect:** Narrows the D-024 penalty. Implementation is separate work.

### D-216 — Execution of D-189 to D-193 and Release C

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-032 — Final Authorization and Decision Register Reconciliation")
- **Decision:**
  1. D-189 to D-193 may be executed.
  2. Release C, PR #45 and the authorized view-only marketplace pages (D-195), may be merged and deployed with no further owner approval once the CI, security, independent review and acceptance gates are satisfied.
  3. Agent1 executes and Agent4 accepts independently under the existing release governance. Integration and deployment of finished work come before new development.
- **Affected documents:** release records; this Decision Log.
- **Effect:** Activates no transaction, payment or financial function and grants no permission.

**Note on affected documents (2026-12-25):** a document that a decision from D-183 to D-234 lists as affected and that does not yet state it (for example `rbac.md` §15 and `admin-panel.md` on Super Admin approval, `state-machines.md` §4.12 on D-215, journey and menu texts on foreign users, provider names) is updated with the implementation. Until then the decision governs.

### D-218 — Default approver count for opportunity publication

- **Date:** 2026-12-25
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "OD-011 — Default Opportunity Approver Count")
- **Decision:**
  1. The default for opportunity publication is one independent approver: someone other than the organizer, with D-056 and D-165 applying. An organizer cannot approve their own opportunity (D-018). It is the initial value to publish, not a fallback: without a published value approval is refused.
  2. The Super Admin changes the count in the Admin Panel without code change or redeployment (D-200). A change does not retroactively affect published opportunities.
  3. Configuration changes and approval actions are recorded in the Audit Log.
  4. The Super Admin authority over administrative content (D-199) is unchanged; whether a Super Admin may approve an opportunity follows the already approved approval authority and is not changed here.
- **Affected documents:** `admin-panel.md`; `rbac.md`; this Decision Log.
- **Effect:** Closes the initial count left open by D-200. Implementation and release are separate.

### D-220 — Optional foreign-national identification code and inquiry

- **Date:** 2026-12-26
- **Status:** Confirmed (partial approval of OD-019); legal screening requirements remain open
- **Approver:** Product owner (explicit instruction "OD-019 — Foreign Identity Verification Enhancement")
- **Decision:**
  1. Foreign nationality alone prevents neither registration nor participation under the approved eligibility rules.
  2. Foreign users have an optional foreign-national identification code field. When it is provided, automatic verification through the Finnotech foreign-national inquiry is supported.
  3. Without the code, the approved manual passport and document verification path applies. Unavailability of the service does not block that path.
  4. Verification results and reviewer decisions are recorded in the Admin Panel. Identity verification and final approval requirements are unchanged; an inquiry result alone approves nothing.
  5. Automated international sanctions and restriction-screening services are deferred until after the MVP. Legal screening requirements are a separate, open matter.
- **Clarifications:** an inquiry result neither approves nor rejects by itself (D-140 amendment); the code is supporting evidence under D-172 and neither creates nor joins a trading party.
- **To be verified before use (Agent1):** provider contract, accepted identifier, service entitlement and runtime availability. No service is bought or enabled by this decision.
- **Affected documents:** `kyc-eligibility.md`; `user-registration-authentication.md`; `data-models.md`; `proposals/international-identity.md`; API documentation; this Decision Log.
- **Effect:** Narrow addition to D-209 item 5 for this inquiry only. Implementation, release and live use are separate.

### D-221 — Passport expiration policy

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-019, second approval)
- **Approver:** Product owner (explicit instruction "OD-019 — Passport Expiration Policy")
- **Decision:**
  1. Passport expiry dates are recorded in foreign users' identity records.
  2. Advance expiry notifications are sent through the existing notification system; schedules are configurable in the Admin Panel.
  3. No new commercial activity after expiry. Existing contracts, obligations, account access and history are preserved.
  4. A user submits renewed passport details and images; restrictions lift only after successful verification and authorized approval.
  5. Previous and renewed passport records are kept; the canonical identity ID does not change.
- **Open:** the notification schedule, channels and languages (no default is approved); the day boundary of expiry and whether it applies to the representative of a foreign company; what applies to activity already running (valid offers, automatic bidding, published opportunities, reserve places, allocations awaiting confirmation or signature), which must not be inferred (state-machines.md §12.3).
- **Amendment (2026-12-26, OD-038):** effects on activity already running, the day boundary of expiry and foreign company representatives are decided by D-229; reminders by D-230.
- **Affected documents:** `kyc-eligibility.md`; `data-models.md`; `notifications.md`; `proposals/international-identity.md`; API documentation; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-222 — Fraudulent or invalid identity evidence

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-019, third approval)
- **Approver:** Product owner (explicit instruction "OD-019 — Fraudulent or Invalid Identity Evidence")
- **Decision:**
  1. Authorized Admin Panel reviewers can revoke identity verification; reasons and supporting evidence are recorded.
  2. New commercial activity is blocked immediately when invalid evidence is confirmed; affected users are told of the status change.
  3. Accounts, identity records and history are preserved. Existing contracts, obligations and financial records are not automatically invalidated; affected cases go to legal review where necessary.
  4. Replacement evidence and re-verification requests are allowed; eligibility returns only after authorized re-verification and clearance of applicable restrictions.
  5. Reviewer decisions and status transitions are audited. Invalidated evidence is preserved confidentially under D-207 and the retention policies.
- **Open:** the permission key for revocation (D-056 applies; a new authority is the owner's); what applies to activity already running, as under D-221.
- **Clarification (not part of the owner's text; from the independent review):** the notice names the new status and the way to re-verify, not the evidence or internal reasons.
- **Amendment (2026-12-26, OD-038):** effects on activity already running, the day boundary of expiry and foreign company representatives are decided by D-229; reminders by D-230.
- **Affected documents:** `kyc-eligibility.md`; `rbac.md`; `audit-log.md`; `notifications.md`; `state-machines.md`; this Decision Log.
- **Effect:** Approves policy. Grants no permission and implements nothing.

### D-223 — Canonical identity and account reactivation

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-019, fourth approval)
- **Approver:** Product owner (explicit instruction "OD-019 — Canonical Identity and Account Reactivation")
- **Decision:**
  1. One immutable canonical identity per natural or legal person; repeated registration creates no duplicate.
  2. A change of mobile number or passport, or a document renewal, does not change the canonical identity ID.
  3. An existing account is recovered through secure identity matching and re-verification, after review of why it was closed or deactivated.
  4. Restrictions, debts, obligations and suspensions remain; registering again does not bypass them. Reactivation needs successful verification and clearance of applicable restrictions.
  5. Commercial, financial, contractual and identity history is preserved; recovery and reactivation are audited.
  6. Iranian and foreign users are treated alike through the shared identity architecture.
- **Clarification (not part of the owner's text; existing account-existence rule, `design-system.md`):** a repeated registration does not reveal to the applicant that an account exists.
- **Affected documents:** `user-registration-authentication.md`; `kyc-eligibility.md`; `data-models.md`; `state-machines.md`; `proposals/trading-party-identity.md`; `proposals/international-identity.md`; this Decision Log.
- **Effect:** Approves policy. Recovery of an existing account is approved; joining two existing parties stays unauthorized (D-172). Names alone merge nothing (D-209); D-056 and D-165 are unchanged.

### D-224 — Remainder that no valid offer can satisfy

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-033, first approval)
- **Approver:** Product owner (explicit instruction "OD-033 — Part 1: Ineligible Remainder Quantity")
- **Decision:**
  1. Minimum offer quantity, minimum allocation per winner and quantity-step requirements are preserved; no automatic remainder is published if no valid offer is possible.
  2. The one-time Automatic Extension of that opportunity chain counts as consumed.
  3. The reason is recorded in the Audit Log and the organizer is notified; the organizer may create a new independent opportunity with suitable conditions.
  4. Existing contracts and allocations are preserved. The organizer is not penalized solely for the non-publication.
  5. The D-203 exceptions for the minimum-total allocation and full-completion requirements stand.
- **Open:** a remaining quantity off the inherited quantity grid while smaller valid offers are possible is not published today (as implemented); whether that stays is the owner's decision.
- **Amendment (2026-12-26, OD-043):** the open case of a remaining quantity off the quantity grid is decided by D-235.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `state-machines.md`; `audit-log.md`; `notifications.md`; this Decision Log.
- **Amendment (2026-12-26, OD-048 Part 2):** minimum offer quantity and minimum allocation per winner are one value; a remainder that no whole offer fits is handled as before (D-245).
- **Effect:** Approves policy. Implements and activates nothing.

### D-225 — Fee conditions of an automatic remainder

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-033, second approval)
- **Approver:** Product owner (explicit instruction "OD-033 — Part 2: Remainder Opportunity Fee Inheritance")
- **Decision:**
  1. An automatic remainder inherits the original opportunity's fee conditions and financial rule versions; tariff changes in the Admin Panel do not affect an existing opportunity chain or its Automatic Extension.
  2. New tariffs apply only to independent new opportunities according to their effective dates, including a remainder opportunity that the organizer creates, at its publication.
  3. Tariff versions and financial calculation references stay auditable; no existing invoice, contract or obligation is changed retroactively.
- **Technical determination TD-021 (MasterAgent, reading D-203 item 3):** the automatic remainder also inherits the parent's competition rule version. Under a tiered tariff the tariff and schedule version are inherited; the rate is computed as D-006 and D-155 state.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; financial documents under D-155; this Decision Log.
- **Effect:** Approves policy. The current implementation binds the tariff in force at creation and is to be corrected.

### D-226 — Remainder that would run past the delivery start

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-033, third approval)
- **Approver:** Product owner (explicit instruction "OD-033 — Part 3: Remainder Delivery Schedule Validation")
- **Decision:**
  1. Before automatic publication the remainder competition schedule is validated against the original delivery start date; it is not published if the competition cannot finish before delivery starts.
  2. Delivery dates are never changed and the competition is never shortened to resolve the conflict.
  3. The one-time Automatic Extension counts as consumed; the reason is recorded in the Audit Log and the organizer is notified; a new independent opportunity is allowed.
  4. Existing contracts, allocations and delivery schedules are preserved; no penalty solely for this non-publication.
- **Technical determination TD-022 (MasterAgent):** the offer window must end at or before 00:00 Asia/Tehran of the delivery start date. Response, signature and reserve deadlines are not counted; that they may pass the delivery start is a known limit. Without a delivery start date there is nothing to compare.
- **Amendment (2026-12-26, OD-039):** the delivery start date stays optional; see D-231.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `state-machines.md`; this Decision Log.
- **Effect:** Approves policy. Implements nothing.

### D-227 — Maintenance and scheduled opportunities

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-034)
- **Approver:** Product owner (explicit instruction "OD-034 — Maintenance and Scheduled Opportunities")
- **Decision:**
  1. Before activating maintenance the Super Admin is shown the affected opportunities, their count and scheduled start and end times; windows without competition conflicts are preferred.
  2. No new competition starts during maintenance; an opportunity whose scheduled start falls within it is cancelled, with no organizer penalty and no cancellation quota deduction.
  3. Organizers and affected users are told the reason; organizers may publish new independent opportunities.
  4. Start times, end times and durations are never changed automatically; ongoing competitions are not abruptly terminated.
  5. Cancellation reasons and Super Admin actions are audited.
- **Technical determination TD-023 (MasterAgent):** maintenance has no scheduled end, so a record is cancelled when maintenance was recorded active at its scheduled start time, whenever the job runs. The recorded cause is its own value, `platform_maintenance` (beside those of TD-019). The preview lists every running competition with its end and every published one with its scheduled start; it is information, not the final set of cancellations. The unreadable-state case is decided by D-232. (The premise "no scheduled end" is replaced by D-236 item 40 once implemented.)
- **Open:** an automatic remainder that would be created, or would start, during maintenance (item 2 with D-009 and D-203): whether it is published, waits or is cancelled, and whether the extension is consumed. No rule is to be assumed. The unreadable state and the publication quota are decided by D-232.
- **Affected documents:** `admin-panel.md`; `state-machines.md`; `competition-rules.md`; `notifications.md`; `audit-log.md`; this Decision Log.
- **Amendment (2026-12-26, OD-044):** planned Maintenance is scheduled outside the permitted competition operating hours (D-236); the rules here are unchanged. Under D-236 item 39 it is planned around all previously approved competition schedules, including exceptions and approved remainders.
- **Amendment (2026-12-26, OD-044 Part 5):** for planned disruptive Maintenance conflicts are prevented in advance (D-236 items 40 to 46); the cancellation rule of item 2 remains for a start that still falls inside Maintenance. TD-023 is amended: planned Maintenance now has an expected end.
- **Effect:** Approves policy. Implements and activates nothing.

### D-229 — Commercial activity during passport expiry or identity revocation

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-038)
- **Approver:** Product owner (explicit instruction "OD-038 — Commercial Activity During Identity Expiry or Revocation")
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
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `kyc-eligibility.md`; `notifications.md`; `audit-log.md`; this Decision Log.
- **Amendment (2026-12-26, OD-047 Part 1):** contract signing and the signature deadline of a restricted organizer are decided by D-240.
- **Amendment (2026-12-26, OD-047 Part 3):** during an identity freeze, affected deadlines of unrestricted participants are paused (D-242).
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-230 — Identity and opportunity notification policy

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-037)
- **Approver:** Product owner (explicit instruction "OD-037 — Notification Policy")
- **Decision:**
  1. Default passport expiry reminders: 180, 90, 30 and 7 days before expiry and on the expiry date.
  2. In-app, email and SMS, subject to approved channel activation; no live external delivery before authorized service activation.
  3. Persian or English by the user's selected language, not nationality.
  4. The Super Admin configures schedules, channels and bilingual templates in the Admin Panel without code changes or deployment.
  5. Duplicates are prevented; reminders for a previous passport stop after verified renewal; sending, delivery status and failures are recorded.
  6. The central notification infrastructure also serves identity status changes, remainder non-publication and maintenance cancellations.
- **Affected documents:** `notifications.md`; `admin-panel.md`; `data-models.md`; this Decision Log.
- **Effect:** Approves policy. Activates no channel or provider.

### D-231 — Optional delivery start date with conditional validation

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-039)
- **Approver:** Product owner (explicit instruction "OD-039 — Optional Delivery Start Date")
- **Decision:**
  1. The delivery start date remains optional; its absence alone does not block publication.
  2. When given, all applicable delivery schedule validations apply, including that the competition finishes before delivery starts; a conflicting schedule is rejected at submission and at publication.
  3. The same conditional validation applies to automatic remainder opportunities; the other OD-033 rules (D-224 to D-226) are preserved.
- **Technical determination:** the boundary of TD-022 applies; already published opportunities are not altered.
- **Affected documents:** `opportunity-publishing.md`; `competition-rules.md`; `data-models.md`; API documentation; this Decision Log.
- **Effect:** Approves policy. Implements nothing.

### D-232 — Unreadable maintenance state and publication quota

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-041)
- **Approver:** Product owner (explicit instruction "OD-041 — Maintenance State Failure and Publication Quota")
- **Decision:**
  1. If the maintenance state cannot be reliably determined at the scheduled start, the competition is not activated and the opportunity is cancelled as platform-caused, with no organizer penalty and no cancellation quota deduction. It is never started automatically after recovery.
  2. The organizer, affected users and responsible administrators are notified; the reason is recorded in the Audit Log; the organizer may create a new independent opportunity.
  3. The daily publication quota is restored for opportunities cancelled due to maintenance or verified platform failures, once per opportunity, with no carryover to later days.
  4. Rules for organizer-caused cancellations are unchanged.
- **Affected documents:** `state-machines.md`; `opportunity-publishing.md`; `notifications.md`; `audit-log.md`; this Decision Log.
- **Amendment (2026-12-26, OD-047 Part 2):** confirmed platform or administrative verification errors are added as a ground for restoring the publication quota; the once-only rule and no carryover stand (D-241).
- **Amendment (2026-12-26, OD-049 Parts 5 to 10):** a restoration is possible only within the original publication day, Asia/Tehran (D-253).
- **Effect:** Approves policy. Implements nothing.

### D-234 — Unique catalog products

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-025)
- **Approver:** Product owner (explicit instruction "OD-025 — Restore Previously Approved Decision")
- **Decision:**
  1. Duplicate catalog products with identical defining specifications are prevented; the same name with a different grade or technical specification is allowed.
  2. A clear duplicate validation error is shown; uniqueness and idempotency are enforced in the backend against repeated clicks, retries and concurrent requests.
  3. The exact technical uniqueness criteria are delegated to MasterAgent.
  4. Existing duplicate records are not deleted without investigation and authorization.
  5. Different organizers may create independent opportunities with the same catalog product.
- **Technical determination TD-024 (MasterAgent, as delegated):** a product is identified by category, grade, standard reference and name (a match in either language), compared after normalizing Unicode form, Arabic and Persian letter variants, digits, spaces and case. Inactive products count. The rule applies to creation and change.
- **Affected documents:** `admin-panel.md`; `data-models.md`; API documentation; this Decision Log.
- **Effect:** Approves policy. The current catalog allows duplicates until implemented.

### D-235 — Unified quantity step policy

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-043)
- **Approver:** Product owner (explicit instruction "OD-043 — Unified Quantity Step Policy")
- **Decision:**
  1. Total opportunity quantity, minimum offer quantity, minimum allocation per winner, offer quantities and final allocations must be exact multiples of the quantity step.
  2. Partial allocations and reserve-winner allocations comply with the same rule.
  3. Remaining quantities are calculated from actual allocations.
  4. Quantities are never rounded automatically.
  5. Validation is enforced in both frontend and backend, including automatic remainder publication.
  6. Existing contracts and historical allocations are preserved without retroactive modification.
  7. Incompatible existing opportunities are identified and reported for resolution; their quantities are not silently modified.
- **Open:** none; allocation below the minimum offer quantity is closed by D-245 and existing opportunities by D-246.
- **Affected documents:** `competition-rules.md` §5.5A; `opportunity-publishing.md`; `glossary.md`; this Decision Log.
- **Amendment (2026-12-26, OD-048 Part 1):** the minimum total allocation and the participant minimum acceptable quantity are multiples of the step (D-244).
- **Amendment (2026-12-26, OD-048 Part 2):** partial allocation of an offer is prohibited; final allocations equal offered quantities (D-245).
- **Amendment (2026-12-26, OD-048 Part 3):** how incompatible existing opportunities proceed is decided by D-246.
- **Implementation status (2026-12-26):** approved; implemented on main with PR #91, not deployed (merge 9a0baec).
- **Effect:** Reconciles D-008, D-012, D-013, D-203 and D-224. Because the minimum offer quantity is itself a multiple of the step, the D-012 grid yields only multiples of the step. Approves policy; implementation is tracked separately and current behaviour is unchanged until it is released.

### D-236 — Competition operating hours: confirmed requirements

- **Date:** 2026-12-26
- **Status:** Confirmed in part (OD-044); the remaining questions stay open
- **Approver:** Product owner (explicit instruction "OD-044 — Competition Operating Hours and Maintenance")
- **Decision:**
  1. The permitted daily competition operating hours are configurable by the Super Admin through the Admin Panel, without code changes or redeployment.
  2. All competition scheduling and operating-hour validations use the `Asia/Tehran` time zone. Timestamps remain stored in UTC.
  3. Planned Maintenance occurs outside the permitted competition operating hours.
- **Decision, operating window (OD-044 Part 1, 2026-12-26):**
  4. The entire competition, from start to end, fits within the permitted operating window of a single `Asia/Tehran` calendar day.
  5. Competitions do not extend into the following day.
  6. The maximum competition duration respects both the existing duration limits and the configured daily operating window.
  7. Start and end times are validated when the opportunity is created.
  8. Clear validation errors are shown for an invalid schedule.
  9. The same rules apply to auctions, tenders and automatic remainder competitions.
  10. They are enforced in both frontend and backend. The window restricts competition execution, not necessarily other platform activities.
- **Decision, competition calendar (OD-044 Part 2, 2026-12-26):**
  11. Competition operating hours are set independently for each day of the week.
  12. Competitions can be disabled on individual weekdays.
  13. Official holidays and custom closure dates are configurable using the Persian calendar.
  14. Exceptional operating hours are configurable for specific dates.
  15. Only the Super Admin has authority to configure them.
  16. Configuration changes need no code change or redeployment.
  17. All configuration changes are recorded in the Audit Log.
  18. Competition closures do not disable unrelated platform activities.
- **Revision, operating hours exception (OD-044, 2026-12-26):**
  19. The configured competition operating hours are the default scheduling rule, not an absolute prohibition. Items 4 to 10 are read with this item.
  20. An authorized Admin opportunity approver or the Super Admin may explicitly approve, through the Admin Panel, a competition outside the configured operating hours.
  21. Before that approval the Admin Panel clearly displays the requested competition schedule and its deviation from the configured operating window.
- **Decision, remainder scheduling approval (OD-044 Part 3, 2026-12-26):**
  22. Approval of an opportunity accounts for both the original competition and its potential automatic remainder competition.
  23. When Automatic Extension is enabled, the Admin Panel displays the projected start and end of the remainder competition, including any deviation from the configured operating hours.
  24. The authorized approver's initial approval covers both schedules and their applicable operating-hour exceptions.
  25. A remainder competition within the initially approved schedule and exception scope needs no additional administrative approval.
  26. An approved remainder schedule is not moved into standard operating hours merely because it falls outside them. Maintenance, delivery schedule and other approved business constraints are preserved.
- **Final approval of Part 3 (OD-044, 2026-12-26):**
  27. The initial administrative approval covers both competition schedules, including explicitly approved operating-hour exceptions, and both projected schedules and their deviations are displayed (confirms items 22 to 25).
  28. The approved schedules are preserved: no automatic rescheduling and no additional approval for the remainder competition.
  29. Existing Maintenance, delivery schedule and other business constraints remain enforceable.
  30. The approval and the exception scope are recorded in the Audit Log.
- **Decision, changes of the operating hours (OD-044 Part 4, 2026-12-26):**
  31. New operating hours apply to drafts, pending approvals and new opportunities.
  32. Approved but unpublished opportunities are revalidated when their schedules conflict with the new configuration.
  33. Published opportunities, active competitions and previously approved automatic remainder schedules are preserved.
  34. Affected opportunities are shown to the Super Admin before a configuration change is saved.
  35. A change of operating hours never automatically cancels, stops or reschedules a published opportunity.
  36. Authorized scheduling exceptions are preserved; a changed schedule of an unpublished opportunity requires renewed approval.
  37. Configuration versions and opportunity-specific exception records are retained.
  38. Previous and new settings, effective dates and operator identity are audited.
  39. Maintenance is planned around all previously approved competition schedules, including exceptions.
- **Decision, Maintenance and commercial deadlines (OD-044 Part 5, 2026-12-26):**
  40. Planned disruptive Maintenance does not overlap active or scheduled competitions, approved scheduling exceptions, automatic remainder competitions, active reservations, or allocation acceptance, reserve response or contract signature deadlines. (D-261: a paused deadline is not a conflict and does not resume during disruptive Maintenance.)
  41. The Super Admin specifies the expected Maintenance start and end times.
  42. All affected activities, deadlines and scheduling conflicts are displayed in the Admin Panel.
  43. Planned disruptive Maintenance is blocked when conflicts exist.
  44. The earliest conflict-free Maintenance window is suggested.
  45. Conflicts are revalidated immediately before activation.
  46. Commercial deadlines are never shortened or extended automatically.
  47. All checks, conflicts and actions are recorded in the Audit Log.
  48. Emergency Maintenance remains subject to a separate owner-approved policy.
- **Open:** how item 15 relates to the independent approval of the governed weekly default hours; what counts as disruptive Maintenance, including a release; what happens when planned Maintenance overruns its expected end, or when no conflict-free window exists; a separate emergency Maintenance policy; what follows when an unpublished, draft or pending opportunity fails revalidation (items 31, 32); whether a new approval, reservation or deadline may fall inside an already planned Maintenance window. No cancellation rule is added.
- **Technical note (MasterAgent):** an approved remainder schedule has no record until the remainder is created, so the lists of items 34 and 39 and the Maintenance preview take it from the parent opportunity.
- **Amendment (2026-12-28):** item 48 and the other open maintenance points (overrun, disruptive scope, approvals inside planned maintenance) are decided by D-280; a new reservation or deadline inside an already planned window stays open.
- **Affected documents:** `competition-rules.md` §4.5, §7; `opportunity-publishing.md`; `state-machines.md` §4.5, §4.11A; `admin-panel.md`; this Decision Log.
- **Amendment (2026-12-26, OD-052):** planned Maintenance takes place outside competition operating windows; in item 40 a paused deadline is not a conflict (D-261).
- **Amendment (2026-12-26, OD-044):** default hours are D-262, the boundary and minimum duration D-263, an infeasible remainder schedule D-264.
- **Amendment (2026-12-26, OD-044 Part 4):** items 31 to 38 also govern calendar changes (D-266).
- **Amendment (2026-12-26, OD-044 and OD-054):** calendar management is simplified by D-267 with TD-033.
- **Amendment (2026-12-26, OD-044):** the scope of operating hours and calendar restrictions is D-274.
- **Effect:** Approves requirements. Implements and activates nothing.

### D-237 — Signature deadline under identity restrictions

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-045, Part 1)
- **Approver:** Product owner (explicit instruction "OD-045 — Part 1: Signature Deadline Under Identity Restrictions")
- **Decision:**
  1. Passport expiry: contract signing is blocked until the renewed passport is verified; the original signature deadline is preserved without extension; if it expires, the allocation is released and the existing reserve replacement process starts; no penalty or negative behavioral count applies for passport expiry.
  2. Identity verification revocation: contract signing is blocked and authorized review and re-verification are required; the original deadline is not automatically extended; the allocation is held until legal review determines its disposition; reserve replacement and any penalties apply only according to the authorized review outcome and existing approved policies.
  3. Existing contracts are preserved without automatic invalidation. Affected parties are notified and all actions are recorded in the Audit Log.
- **Amendment (2026-12-26):** OD-045 Part 2 is decided by D-238.
- **Amendment (2026-12-26, OD-047 Part 1):** the missed deadline of a restricted organizer is decided by D-240.
- **Amendment (2026-12-28, D-284):** item 1 releases at the expiry of a signing deadline missed by the winner alone. Whether a clear miss by the winner alone, with no outage and a known signature state, including the expired-passport case of D-237 item 1, also goes to the administrator is pending owner decision (OD-088); item 1 is neither confirmed nor replaced until then.
- **Affected documents:** `competition-rules.md` §14; `state-machines.md`; `kyc-eligibility.md`; `notifications.md`; `audit-log.md`; this Decision Log.
- **Amendment (2026-12-26, OD-047 Part 3):** the deadlines of the restricted signer are unchanged; D-242 pauses only those of unrestricted participants.
- **Amendment (2026-12-26, OD-049):** where the organizer is under identity review, D-248 is an exception to item 1: the allocation is preserved although the winner’s deadline has expired.
- **Effect:** Reconciles D-229. Approves policy. Implements and activates nothing.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

### D-238 — Organizer identity verification revocation

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-045, Part 2)
- **Approver:** Product owner (explicit instruction "OD-045 — Part 2: Organizer Identity Verification Revocation")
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
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `opportunity-publishing.md`; `notifications.md`; `audit-log.md`; `admin-panel.md`; this Decision Log.
- **Amendment (2026-12-26, OD-047 Part 1):** unsigned contracts of a restricted organizer are decided by D-240; the other open points here stay.
- **Amendment (2026-12-26, OD-047 Part 2):** the publication quota and organizer consequences of a cancellation are decided by D-241.
- **Amendment (2026-12-26, OD-047 Part 3):** deadlines during the freeze are decided by D-242; the competition end is not extended.
- **Amendment (2026-12-26, OD-047 Part 4):** resumption and final disposition of a frozen competition are decided by D-243.
- **Effect:** Reconciles D-229. Approves policy. Nothing is implemented or activated.

### D-239 — Identity verification states: Verified, Expired, Revoked

- **Date:** 2026-12-26
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Identity Verification Validity — Owner Clarification")
- **Decision:**
  1. **Verified:** valid identity verification.
  2. **Expired:** the verification becomes invalid automatically upon passport expiry. Validity is restored only after authorized verification of the renewed passport.
  3. **Revoked:** the verification is invalidated by an authorized administrative decision based on documented invalid evidence, identity fraud or erroneous verification. Validity is restored only after authorized review and re-verification.
  4. Expired and Revoked are both invalid verification, with distinct triggers, recovery procedures and commercial consequences.
  5. The approved expiry and revocation rules of D-221, D-222, D-229, D-237 and D-238 are preserved. Ordinary passport expiry is not treated as fraud and does not apply revocation consequences.
- **Open:** how a verification that is both revoked and past its passport expiry is restored and shown; no rule is to be assumed.
- **Technical determination TD-026 (MasterAgent):** the state of the verification (Verified, Expired, Revoked) and its cause are kept apart from the state of a new evidence request (`submitted`, `under_review`) until a renewal or re-verification is approved, so that the cause and its consequences are not lost. Verified corresponds to `approved`; Revoked is distinct from `rejected`. A notice for erroneous verification does not suggest fraud.
- **Affected documents:** `kyc-eligibility.md`; `data-models.md`; `admin-panel.md`; this Decision Log.
- **Effect:** Names the states of the existing policies and adds erroneous verification as a stated ground of revocation. Nothing is implemented or activated.

### D-240 — Organizer identity invalidity during contract signing

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-047, Part 1)
- **Approver:** Product owner (explicit instruction "OD-047 — Part 1: Organizer Identity Invalidity During Contract Signing")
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
- **Affected documents:** `competition-rules.md` §14; `state-machines.md`; `notifications.md`; `audit-log.md`; this Decision Log.
- **Amendment (2026-12-26, OD-047 Part 2):** quota and organizer consequences are decided by D-241.
- **Amendment (2026-12-26, OD-049):** the organizer deadline it refers to is the one of D-250; the winner’s commitment, deadline and pause are decided by D-247 to D-249.
- **Amendment (2026-12-26, OD-049 Parts 5 to 10):** late clearance is decided by D-252.
- **Effect:** Reconciles D-229, D-237 and D-238. Approves policy. Nothing is implemented or activated.

### D-241 — Publication quota and organizer consequences

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-047, Part 2)
- **Approver:** Product owner (explicit instruction "OD-047 — Part 2: Publication Quota and Organizer Consequences")
- **Decision:**
  1. The publication quota is restored for verified platform failures, Maintenance-related cancellations and confirmed platform or administrative verification errors.
  2. It is not restored for ordinary passport expiry or for revocation caused by fraudulent or invalid identity evidence.
  3. No automatic organizer penalty applies solely because of identity revocation or passport expiry. Revocation-related consequences are determined through authorized review and existing approved policies.
  4. Affected participants are not penalized.
  5. Quota restoration does not remove identity restrictions.
  6. Cancellation causes, review outcomes, penalties and quota restoration are recorded in the Audit Log.
  7. Quota is restored only once per eligible opportunity. The restoration rules of D-232 are preserved, including no carryover to later days.
- **Open:** none; the publication day is decided by D-253.
- **Affected documents:** `opportunity-publishing.md`; `audit-log.md`; this Decision Log.
- **Amendment (2026-12-26, OD-049 Parts 5 to 10):** the day question is decided by D-253: restored only within the original publication day, never carried forward.
- **Effect:** Reconciles D-232, D-238 and D-240. Approves policy. Nothing is implemented or activated.

### D-242 — Deadline preservation during a competition freeze

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-047, Part 3)
- **Approver:** Product owner (explicit instruction "OD-047 — Part 3: Deadline Preservation During Competition Freeze")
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
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; this Decision Log.
- **Amendment (2026-12-26, OD-047 Part 4):** if the original end passes, the frozen competition is cancelled without winners (D-243).
- **Amendment (2026-12-26, OD-049):** winner signature deadlines are also paused when the organizer is restricted during signing with no competition frozen (D-249).
- **Amendment (2026-12-26, OD-049 Parts 5 to 10):** the fee payment deadline is paused too (D-251); paused deadlines of a cancelled competition are closed (D-254).
- **Effect:** Reconciles D-025, D-229, D-237 and D-238. Approves policy. Nothing is implemented or activated.

### D-243 — Resumption and disposition of a frozen competition

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-047, Part 4)
- **Approver:** Product owner (explicit instruction "OD-047 — Part 4 and Documentation Reconciliation")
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
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `admin-panel.md`; `rbac.md`; `notifications.md`; `audit-log.md`; this Decision Log.
- **Amendment (2026-12-26, OD-049 Parts 5 to 10):** item 4 applies to permanently cancelled competitions only; a validly resumed competition ranks the preserved offers (D-256). The resumption permission is decided by D-255.
- **Effect:** Completes OD-047 as approved; reconciles D-025, D-238 and D-242. Approves policy. Nothing is implemented or activated.

### D-244 — Quantity threshold alignment

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-048, Part 1)
- **Approver:** Product owner (explicit instruction "OD-048 — Part 1: Quantity Threshold Alignment")
- **Decision:**
  1. The minimum total allocation and the minimum acceptable quantity are exact multiples of the configured quantity step.
  2. Invalid quantities are rejected without automatic rounding, with clear validation errors.
  3. The frontend and the backend both enforce the rule.
  4. Historical records and existing contracts are preserved.
- **Open:** none; the partial allocation is decided by D-245 and existing opportunities by D-246.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `data-models.md`; `agent-coordination.md`; this Decision Log.
- **Amendment (2026-12-26, OD-048 Part 2):** the separate participant minimum acceptable quantity is obsolete for new terms; the rule for the minimum total allocation stands (D-245).
- **Implementation status (2026-12-26):** approved; implemented on main with PR #91, not deployed (merge 9a0baec).
- **Effect:** Completes D-235 for these two quantities. Nothing is implemented or activated.

### D-245 — Mandatory full-offer allocation

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-048, Part 2, Option 2)
- **Approver:** Product owner (explicit instruction "OD-048 — Part 2: Mandatory Full-Offer Allocation")
- **Decision:**
  1. Opportunity divisibility means allowing multiple winners, not dividing an individual participant's offered quantity.
  2. Every winning offer is allocated its exact offered quantity. Partial allocation of an individual offer is prohibited.
  3. When the remaining quantity cannot satisfy an offer in full, that offer is skipped and the next eligible offer is evaluated under the approved ranking rules.
  4. Minimum allocation quantity means the minimum permitted offer quantity.
  5. All-or-Nothing is mandatory for every offer. The separate participant Minimum Acceptable Quantity and the optional All-or-Nothing control are obsolete.
  6. The same full-offer rule applies to reserve allocation.
  7. Existing ranking, pricing, quantity-step and opportunity-level allocation requirements are preserved.
  8. Historical allocations and existing contracts are not modified.
- **Open:** see D-246.
- **Technical determination TD-027 (MasterAgent):** the full-offer rule is selected by the rule version bound to a competition (`competition.rule_version`), not by date or by whether offers exist; competitions bound to an earlier version keep their behaviour. The new version is not published while an opportunity published under an earlier version has not started, or a competition of an earlier version can still produce an automatic remainder, because both would take the new version (D-069; D-246 item 3); the compatibility assessment lists them and the check is repeated immediately before publication. The registry accepts only known versions and the services refuse an unknown one; the new version is published only after the services that know it are deployed and the accepted rule text describes the whole-offer rule.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `data-models.md`; `glossary.md`; `prd-mvp.md`; `agent-coordination.md`; this Decision Log.
- **Amendment (2026-12-26, OD-048 Part 3):** the points listed as open here are decided by D-246 and TD-028, except those D-246 keeps open.
- **Implementation status (2026-12-26):** approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force (merge 9a0baec).
- **Effect:** Supersedes the partial-allocation parts of D-008, D-012, D-013, D-203, D-224, D-235 and D-244 as stated in their amendments. Nothing is implemented or activated.

### D-246 — Existing opportunity compatibility

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-048, Part 3)
- **Approver:** Product owner (explicit instruction "OD-048 — Part 3: Existing Opportunity Compatibility")
- **Decision:**
  1. Organizers correct incompatible drafts and pending submissions before approval.
  2. Approved but unpublished opportunities are revalidated, and approval is renewed where necessary.
  3. Incompatible published and active opportunities are identified and reported; their rules are not changed automatically.
  4. Completed competitions, historical offers, allocations and valid contracts are preserved.
  5. Incompatible test data is corrected only with explicit authorization.
  6. All active opportunity incompatibilities are resolved before production activation.
  7. One unified quantity-step and full-offer allocation algorithm applies to all new opportunities.
- **Technical determination TD-028 (MasterAgent):** a draft or pending submission with different minimum offer and minimum allocation values is incompatible and is corrected under item 1 (D-245 item 4). Reserve order keeps the existing ranking behaviour, including offers skipped in the first allocation (D-245 item 7). Leftover quantity and missed opportunity-level conditions follow from whole-offer allocation and the preserved conditions.
- **Open:** how an active incompatibility is resolved before activation where it cannot simply run to completion (needed only if the assessment finds such a case). The activation condition of TD-027 means that no remainder of an earlier-version competition is created under the new version. No rule is to be assumed.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Completes OD-048. Changes no data and activates nothing.

### D-247 — Winner commitment during organizer identity review

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 1)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 1: Winner commitment during organizer identity review")
- **Decision:**
  1. The winner remains bound while the unsigned contract is under administrative or legal review because of the organizer’s identity restriction.
  2. The allocation is preserved during the review.
  3. The winner may request release from the commitment; upon authorized approval the winner is released without penalty.
  4. The request, decision, reason and outcome are recorded in the audit history.
  5. Existing valid signed contracts are preserved.
- **Open:** how an allocation preserved with no paused deadline (after an expired deadline, D-240, D-248, D-252, D-259) bears on planned Maintenance (an allocation whose deadline is paused does not block it, D-261). No rule is to be assumed.
- **Affected documents:** `competition-rules.md`; `commitment-contract-tracking.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Amendment (2026-12-26, OD-052):** the release permission is decided by D-258, the confirmation deadline by D-260.
- **Effect:** Approves policy. Nothing is implemented or activated.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

### D-248 — Winner signature deadline during organizer identity review

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 2)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 2: Winner signature deadline during organizer identity review")
- **Decision:**
  1. The winner’s allocation is preserved if their signature deadline expires during the organizer’s identity review.
  2. The allocation is not released automatically and reserve participants are not activated.
  3. The winner is not penalized.
  4. The subsequent action follows the authorized review outcome and approved business rules.
- **Affected documents:** `competition-rules.md`; `commitment-contract-tracking.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

### D-249 — Pausing winner signature deadlines

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 3)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 3: Pausing winner signature deadlines")
- **Decision:**
  1. Affected winner signature deadlines are paused when the organizer becomes identity-restricted during the signing stage, even when no competition is frozen.
  2. The exact remaining time is preserved; a deadline is never reset to its original duration.
  3. The countdown resumes only after valid identity clearance and authorized continuation.
  4. Affected winners are notified of pause and resumption, and every deadline transition is audited.
  5. Unrelated contracts and opportunities are unaffected.
- **Technical determination TD-029 (MasterAgent):** a paused deadline does not expire, so D-248 applies where a winner’s deadline nevertheless expires while the review is open (for example a winner whose own passport has expired: its deadline is not paused under D-242, and D-248 then preserves the allocation as an exception to D-237 item 1). The organizer’s own deadline is not paused by its own restriction (D-240 item 2), so after a pause the two remaining times differ. A winner who confirms while the organizer is already restricted starts with a paused deadline of full duration (confirming during the pause is allowed, D-270). Pause and release notices name neither the organizer nor the identity problem before disclosure (D-017).
- **Affected documents:** `competition-rules.md`; `commitment-contract-tracking.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

### D-250 — Organizer signature deadline

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 4)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 4: Organizer signature deadline")
- **Decision:**
  1. The organizer and the winner have identical initial contract signature deadlines.
  2. Both deadlines start simultaneously for the same contract.
  3. The existing configurable signature duration is used.
  4. Previously approved identity restriction and deadline pause rules apply where applicable.
- **Open:** none; both points are decided by D-259.
- **Amendment (2026-12-28, D-282):** the organizer's signature deadline stays, for the transaction commitment (see D-038 as amended).
- **Affected documents:** `competition-rules.md`; `commitment-contract-tracking.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Amendment (2026-12-26, OD-052):** decided by D-259.
- **Effect:** Approves policy. Nothing is implemented or activated.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

### D-251 — Winner fee payment deadline

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 5)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 5")
- **Decision:**
  1. The affected winner’s fee payment deadline is paused during the organizer’s identity restriction.
  2. If the countdown has not started, it does not start until valid identity clearance and authorized continuation.
  3. The exact remaining time is preserved and resumed without reset.
  4. The winner is not penalized for delays caused by the organizer’s restriction.
  5. Existing payments and valid financial records are preserved.
  6. Unrelated debts and financial obligations are unaffected.
  7. The winner is notified and every deadline transition is audited.
- **Technical reading:** the pause applies to the winner’s fee deadline whenever the organizer is restricted, also after both parties have signed.
- **Open:** none; the debt bar during a paused fee deadline is decided by D-268.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `commitment-contract-tracking.md`; `fees-invoices-payment.md`; `rbac.md`; `opportunity-publishing.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-252 — Late organizer identity clearance

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 6)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 6")
- **Decision:**
  1. An expired organizer signature deadline is not extended or reset after identity clearance.
  2. The unsigned contract is referred to authorized review and is not cancelled automatically.
  3. The organizer is not penalized solely for ordinary passport expiry; revocation-related consequences follow the cause and the authorized review outcome.
  4. Affected winners are not penalized and existing valid contracts are preserved.
  5. Affected parties are notified; decision, reason and outcome are audited.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `commitment-contract-tracking.md`; `fees-invoices-payment.md`; `rbac.md`; `opportunity-publishing.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-253 — Publication quota restoration within the publication day

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 7)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 7")
- **Decision:**
  1. Eligible publication quota is restored only within the original publication day, in Asia/Tehran.
  2. If that day has ended, the quota is neither restored nor carried forward, and no additional allowance is granted on later days.
  3. Approved restoration eligibility, penalty exemptions and audit requirements are preserved.
  4. Duplicate restoration is prevented.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `commitment-contract-tracking.md`; `fees-invoices-payment.md`; `rbac.md`; `opportunity-publishing.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-254 — Deadline closure after competition cancellation

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 8)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 8")
- **Decision:**
  1. Paused deadlines directly associated with a cancelled competition that no longer have a valid purpose are closed and are not reactivated.
  2. Affected participants are not penalized.
  3. Existing valid contracts and independent financial obligations are preserved.
  4. Deadline history is preserved, cancellation reasons are audited and affected users are notified.
  5. Organizer consequences follow previously approved policies.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `commitment-contract-tracking.md`; `fees-invoices-payment.md`; `rbac.md`; `opportunity-publishing.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-255 — Competition resumption permission

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 9)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 9")
- **Decision:**
  1. The existing opportunity approval permission is reused for competition resumption; Super Admin authority is preserved.
  2. Valid identity clearance is required, and resumption is permitted only before the original competition end time.
  3. Existing approval-count and conflict-of-interest rules are enforced.
  4. Approver, decision, reason and timestamp are audited.
  5. Identity clearance never resumes a competition automatically.
  6. Resumption approval changes no offer price, quantity, ranking or the original end time.
- **Technical determination TD-030 (MasterAgent):** automatic approval does not apply to a resumption; where more than one approval is configured all are complete before the original end, otherwise D-243 item 3 applies.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `commitment-contract-tracking.md`; `fees-invoices-payment.md`; `rbac.md`; `opportunity-publishing.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-256 — Offer validity after competition resumption

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-049, Part 10)
- **Approver:** Product owner (explicit instruction "OD-049 — Part 10")
- **Decision:**
  1. All valid offers submitted before the freeze are preserved and included in the ranking after authorized resumption.
  2. New offers and offer improvements follow the existing competition rules.
  3. The original competition end time is not extended.
  4. If the competition is permanently cancelled, no winners are determined from preserved offers.
  5. All offer and competition history is preserved, including for cancelled competitions.
  6. Independent participant eligibility restrictions continue to apply.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `commitment-contract-tracking.md`; `fees-invoices-payment.md`; `rbac.md`; `opportunity-publishing.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-257 — Immediate quantity-step validation

- **Date:** 2026-12-26
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction with "OD-051 — Merge Authorization")
- **Decision:**
  1. Quantity-step validation is immediate while an opportunity is created and edited.
  2. Errors are clear and shown on the field concerned.
  3. Incompatible quantities are rejected by both the frontend and the backend.
  4. An invalid opportunity is neither registered nor submitted; the organizer corrects the values.
  5. Quantities are never rounded automatically.
- **Affected documents:** `opportunity-publishing.md`; `competition-rules.md`; this Decision Log.
- **Implementation status (2026-12-26):** approved; implemented on main with PR #91, not deployed (merge 9a0baec).
- **Effect:** Extends D-235 and D-244 to the moment of entry. Implementation is tracked with REQ-20261225-246.

### D-258 — Winner release approval permission

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-052, Part 2)
- **Approver:** Product owner (explicit instruction "OD-052 — Part 2")
- **Decision:**
  1. The existing opportunity approval permission is reused to approve or reject release requests; Super Admin authority is preserved.
  2. Every decision has a documented reason.
  3. Existing conflict-of-interest and approval-count rules apply.
  4. Upon approval the winner is released without penalty.
  5. Winner and organizer are notified of the outcome.
  6. This permission cancels no valid signed contract.
  7. All administrative actions are audited.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `rbac.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Amendment (2026-12-26, OD-044 and OD-054):** the reserve after an approved release is decided by D-265.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-259 — Organizer signature deadline expiry

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-052, Part 3)
- **Approver:** Product owner (explicit instruction "OD-052 — Part 3")
- **Decision:**
  1. When an organizer with no identity restriction misses the signature deadline, the unsigned contract is referred to authorized administrative review.
  2. The contract is not cancelled and the deadline is not extended automatically.
  3. The winner is not penalized; organizer consequences follow the cause and the approved business rules.
  4. No reserve is activated until the review is resolved.
  5. Organizer, winner and responsible administrators are notified; all decisions and outcomes are audited.
  6. The organizer signature deadline applies to new contracts only; contracts already in the signing stage receive none retroactively.
- **Open:** what the review may decide (as for D-240).
- **Amendment (2026-12-28, D-282):** stays, for the transaction commitment; the choices after an expired signing deadline are set by D-284.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `commitment-contract-tracking.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Amendment (2026-12-26, OD-044 and OD-054):** when both parties miss signing, fault is assessed per party (D-269).
- **Effect:** Approves policy. Nothing is implemented or activated.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

### D-260 — Allocation confirmation deadline under organizer restriction

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-052, Part 4)
- **Approver:** Product owner (explicit instruction "OD-052 — Part 4")
- **Decision:**
  1. When the organizer becomes identity-restricted, affected winners’ allocation confirmation deadlines are paused.
  2. The allocation and the exact remaining confirmation time are preserved, and reserve activation is suspended.
  3. Affected winners are not penalized.
  4. The countdown resumes only after valid identity clearance and authorized continuation.
  5. If the allocation process is permanently cancelled, affected deadlines are closed without penalty.
  6. Affected users are notified and all transitions are audited.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Amendment (2026-12-26, OD-044 and OD-054):** also covers invited reserves; voluntary confirm or decline during the pause (D-270).
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-261 — Planned Maintenance outside competition operating windows

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-052, Part 5)
- **Approver:** Product owner (explicit instruction "OD-052 — Part 5")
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
- **Affected documents:** `architecture.md`; `competition-rules.md`; `operations-runbooks.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

#### TD-031 (with D-258 to D-261)

- **Technical determination TD-031 (MasterAgent):**
  - A paused deadline’s reservation is not a Maintenance conflict either (D-261 with D-236 item 40).
  - Release requests are approved with the opportunity approval permission and rejected with its rejection counterpart; never automatically; no administrator decides a case in which their own organization is the organizer or the winner.
  - A contract is valid and signed for D-258 item 6 once both parties have signed.
  - Where winner and organizer both miss the same signature deadline, no reserve is invited until the review is resolved (D-259 item 4).
  - Notices to a winner under D-259 and D-260 name neither the organizer nor the identity problem.
  - A contract is new for D-259 item 6 when the winner confirms after the organizer deadline is activated.
- **Open:** how a remainder waiting for a D-259 review relates to its schedule; the winner who also missed is decided by D-269, the invited reserve and confirming or declining by D-270. No rule is to be assumed.

### D-262 — Default competition operating hours

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-044)
- **Approver:** Product owner (explicit instruction "OD-044")
- **Decision:**
  1. Default operating schedule: Saturday through Thursday 08:00 to 20:00; Friday closed.
  2. Time zone: Asia/Tehran.
  3. The Super Admin can modify operating hours and open or closed weekdays through the Admin Panel, without code changes or deployment.
  4. Previously approved holiday, date-specific schedule, authorized scheduling exception and automatic remainder competition rules are preserved (D-236).
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `admin-panel.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-263 — Minimum competition duration and operating-window boundary

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-044)
- **Approver:** Product owner (explicit instruction "OD-044")
- **Decision:**
  1. A competition may end exactly at the configured closing time of the operating window.
  2. A schedule shorter than the configured minimum competition duration is rejected.
  3. The error is shown immediately on the field concerned and the organizer corrects it before submission.
  4. The rule is enforced in both frontend and backend.
  5. An authorized scheduling exception may override operating hours, never the minimum competition duration.
  6. The configured minimum duration is used; the current default of 240 minutes (D-158) is not hardcoded.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `admin-panel.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-264 — Automatic remainder whose schedule is no longer feasible

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-044)
- **Approver:** Product owner (explicit instruction "OD-044")
- **Decision:**
  1. A remainder competition is not published automatically if its approved schedule is no longer feasible.
  2. It is not rescheduled or shortened automatically, and delivery dates are not changed.
  3. Existing valid contracts and allocations are preserved.
  4. The automatic extension counts as consumed.
  5. The organizer is not penalized solely for the non-publication.
  6. The organizer is notified and the reason is audited.
  7. An independent new opportunity for the remaining quantity is allowed.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `admin-panel.md`; `state-machines.md`; `notifications.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

#### TD-032 (with D-262 to D-264)

- **Technical determination TD-032 (MasterAgent):**
  - The approved remainder schedule decides when the remainder starts. It is no longer feasible if its approved start has passed when the remainder would be published, or an enforceable constraint (D-236 item 29) forbids it (a later change of hours or calendar is not such a constraint); a request held back for missing configuration is checked again before each retry.
  - Until approved operating hours are published, submission is refused, as for the duration (D-158); the release publishes the D-262 defaults.
  - Publishing hours or a minimum duration is refused when no open weekday window can hold the minimum.
  - A raised minimum changes no published competition and no approved remainder schedule.
  - A draft may be saved with too short a duration; it is shown on the field and submission is refused (D-263 item 3).
- **Open:** whether the 60 minutes of D-158 remain the least notice before an approved remainder start; how much signing and reserve time the projected remainder schedule assumes. No rule is to be assumed.

### D-265 — Reserve after an approved winner release

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-054, Part 1)
- **Approver:** Product owner (explicit instruction with "OD-053 — Merge Authorization and Evidence Access Protection")
- **Decision:**
  1. After a winner is released on an approved request, a reserve is invited under the previously approved reserve activation policy (D-039) and its existing limits (D-248, D-259, D-260).
- **Technical reading:** where the organizer is still identity-restricted, reserve activation stays suspended until valid identity clearance and authorized continuation, as under D-260 item 2.
- **Affected documents:** `competition-rules.md`; `state-machines.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-266 — Calendar change rules

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-044, Part 4)
- **Approver:** Product owner (explicit instruction "OD-044 — Calendar Change Rules")
- **Decision:**
  1. The existing operating-hours change rules (D-236 items 31 to 38) also apply to official holidays, custom closures, closed weekdays and date-specific calendar settings.
  2. Updated calendar rules apply to drafts and pending submissions.
  3. Approved but unpublished opportunities are revalidated and, where necessary, require authorized exception approval.
  4. Published and active competition schedules, and previously approved automatic remainder schedules, are preserved.
  5. Affected competitions and scheduling conflicts are shown to the Super Admin before calendar changes are saved.
  6. No existing competition is automatically cancelled, rescheduled, shortened or extended.
  7. Configuration history is preserved and all changes are audited.
- **Affected documents:** `competition-rules.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-267 — Simplified calendar management

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-044)
- **Approver:** Product owner (explicit instruction "OD-044")
- **Decision:**
  1. The previously approved default weekly operating schedule applies (D-262).
  2. The Super Admin may select any calendar date and define it explicitly as open or closed.
  3. Operating hours may be configured for open dates.
  4. Each date has one effective configuration; conflicting calendar settings do not arise.
  5. Previously approved competition-specific scheduling exceptions and existing competition protections are preserved.
  6. No unnecessary precedence rules, approval layers or business complexity are added; ordinary technical details are delegated decisions.
- **Affected documents:** `competition-rules.md`; `commitment-contract-tracking.md`; `state-machines.md`; `fees-invoices-payment.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

#### TD-033 (with D-267)

- **Technical determination TD-033 (MasterAgent):**
  - A setting for a date replaces the weekly default for that date; an official holiday or custom closure is a date set to closed or to its own hours.
  - The Super Admin saves calendar settings alone, with history and audit; no second approver.
  - A competition-specific exception uses the existing opportunity approval (D-236 items 19 to 24), may cover a closed date and stays within one Asia/Tehran day; a later calendar change does not cancel an approved schedule or remainder (D-266 item 4).
  - An organizer may submit a schedule outside the hours with the deviation shown; it is approved only with the explicit exception.

### D-268 — Participation eligibility during a fee deadline pause

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-054, Part 2)
- **Approver:** Product owner (explicit instruction "OD-054, Part 2")
- **Decision:**
  1. A participation restriction arising solely from an unpaid winner fee whose payment deadline is paused because of the organizer’s identity restriction is temporarily suspended.
  2. The financial obligation and its remaining payment time are preserved.
  3. The applicable eligibility rules are reinstated when the payment deadline resumes.
  4. Unrelated debts, identity restrictions and eligibility requirements stay in force.
  5. This is an approved exception to D-017.
- **Technical reading:** this also covers a countdown that has not started (D-251 item 2), since the cause is the same and no deadline runs.
- **Amendment (2026-12-26, OD-057):** the suspension covers participation and organizer activity (D-273).
- **Affected documents:** `competition-rules.md`; `commitment-contract-tracking.md`; `state-machines.md`; `fees-invoices-payment.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-269 — Both parties miss the signature deadline

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-054, Part 3)
- **Approver:** Product owner (explicit instruction "OD-054, Part 3")
- **Decision:**
  1. Organizer and winner responsibility is assessed independently.
  2. Existing approved consequences apply to each party only for its own established fault.
  3. Neither party is exempt solely because the other also failed to sign.
  4. Both responsibilities are resolved in the same authorized administrative review.
  5. No reserve is activated until the review is resolved.
  6. Protections against penalties caused by identity restrictions or platform failures are preserved.
  7. Affected parties are notified and the outcome is audited.
- **Affected documents:** `competition-rules.md`; `commitment-contract-tracking.md`; `state-machines.md`; `fees-invoices-payment.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

### D-270 — Response deadlines during an organizer identity restriction

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-054, Part 4)
- **Approver:** Product owner (explicit instruction "OD-054, Part 4")
- **Decision:**
  1. The response deadlines of affected winners and already-invited reserves are paused during an organizer identity restriction.
  2. Winners and already-invited reserves may voluntarily confirm or decline their proposed allocations during the pause.
  3. A confirmation bypasses no organizer identity restriction and restarts no paused commercial deadline.
  4. No new reserve is invited while the organizer remains restricted.
  5. Exact remaining deadline durations, existing participant protections and audit history are preserved.
- **Affected documents:** `competition-rules.md`; `commitment-contract-tracking.md`; `state-machines.md`; `fees-invoices-payment.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.
- **Amendment (2026-12-30, D-322):** no decline action exists. Under item 2 a winner or an already-invited reserve may voluntarily confirm during the pause; the words “or decline” have no object. The other items stand.

### D-271 — Role of the Iranian server

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-055)
- **Approver:** Product owner (explicit instruction "OD-055 — Iranian VPS Role and Access Authorization")
- **Decision:**
  1. The Iranian server is a Test/Stage environment.
  2. The existing development server is preserved; the Iranian server is neither production nor its replacement.
  3. It is used for identity verification acceptance and Iranian provider integration testing.
  4. Environment configuration, credentials and data are kept isolated.
  5. The approved integrated release may be deployed to it after readiness verification.
- **Limit:** this release only; later deployments need their own authorization. The role alone authorizes no live provider call and no real identity data.
- **Affected documents:** `architecture.md`; `operations-runbooks.md`; this Decision Log.
- **Effect:** Sets the role. No environment is built or deployed by this record; production rules are unchanged.

### D-272 — Identity verification acceptance with real identities

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-056)
- **Approver:** Product owner (explicit instruction "OD-056 — Authorized Identity Verification Testing")
- **Decision:**
  1. Real identity verification acceptance testing is authorized with the owner's own identity, consenting colleagues' identities, and the owner's company with its authorized representatives.
  2. It takes place in the Iranian Test/Stage environment (D-271), in authorized acceptance sessions.
  3. Each participant enters their own identity information, passwords and verification codes directly in the application.
  4. Identity documents, national identifiers, biometric data and verification codes are not exposed in agent chats, GitHub, logs or acceptance reports.
  5. Automated tests use synthetic data.
  6. Provider readiness, implementation gaps and acceptance results are tracked separately.
- **Open:** what happens to participants' real data after acceptance (D-197 item 3, D-207 item 3), and who decides the owner's own case.
- **Reference:** item 3 applies the owner-data rule of `kyc-eligibility.md` 14.4 to every participant.
- **Affected documents:** `kyc-eligibility.md`; this Decision Log.
- **Effect:** Gives the live-test authorization of `kyc-eligibility.md` 14.4 for these participants on Test/Stage only. No check is bypassed and no result is recorded by this decision.

### D-273 — Organizer eligibility during a fee deadline pause

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-057)
- **Approver:** Product owner (explicit instruction "OD-057 — Organizer Eligibility During Fee Deadline Pause")
- **Decision:**
  1. D-268 extends to both eligibility restrictions of D-017. While a winner fee payment deadline is paused because of the organizer’s identity restriction, the debtor may take part in new opportunities.
  2. The debtor may also create and publish opportunities as an organizer, subject to all other approved eligibility and approval requirements.
  3. Only the restrictions arising from the affected unpaid fee are suspended.
  4. The financial obligation and the exact remaining payment time are preserved.
  5. Unrelated debts and restrictions are preserved.
  6. The applicable eligibility rules are restored when the payment deadline resumes.
- **Affected documents:** `competition-rules.md`; `fees-invoices-payment.md`; `kyc-eligibility.md`; `glossary.md`; `prd-mvp.md`; `rbac.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-274 — Scope of the operating hours

- **Date:** 2026-12-26
- **Status:** Confirmed (OD-044)
- **Approver:** Product owner (explicit instructions "OD-044 — Operating Hours Scope" and "Owner Decision Register — Reconciliation and Execution Priority")
- **Decision:**
  1. Configured operating hours and calendar restrictions apply exclusively to competition execution.
  2. Registration, sign-in, opportunity submission, allocation confirmation, contract signing and other permitted activities remain available 24 hours a day, 7 days a week.
  3. Existing independent restrictions stay in force.
- **Technical reading:** operating hours and the calendar pause, move or block no response, confirmation, signature or payment deadline and no reservation. Maintenance rules are unchanged.
- **Affected documents:** `competition-rules.md`; `opportunity-publishing.md`; `admin-panel.md`; `notifications.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves policy. Nothing is implemented or activated.

### D-275 — First Super Admin and release environment of the Test/Stage server

- **Date:** 2026-12-27
- **Status:** Confirmed
- **Approver:** Product owner (instruction typed in the infrastructure agent's session)
- **Decision:**
  1. A one-time script that creates the first Super Admin on the Iranian (Test/Stage) server is approved, including reading the related code.
  2. A GitHub release environment `vps-stage`, limited to the `main` branch, is approved.
- **Affected documents:** `operations-runbooks.md` §1.1b (already describes the script); this Decision Log.
- **Effect:** The script ran once, during the installation of revision `3459e23`; the later installation of `f481e91` left the account untouched. The environment was used for both. The first sign-in and second factor are not yet proven. No production activation.

### D-276 — Super Admin identity verification and timing of retention periods

- **Date:** 2026-12-28
- **Status:** Confirmed (OD-007)
- **Approver:** Product owner (explicit instruction "Owner Decision — Production Readiness, Legal Requirements, Maintenance and Financial Rules")
- **Decision:**
  1. Secure identity verification of the Super Admin is completed before commercial activation.
  2. The identity verification capabilities it needs are implemented now.
  3. Final data retention periods are determined after legal review, before official launch.
  4. Awaiting legal review delays neither development nor deployment.
- **Affected documents:** `admin-panel.md`; `kyc-eligibility.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Confirms D-197 items 3 and 4. The owner's own verification and the legal review stay open. Activates nothing.

### D-277 — Undertaking texts and their central management

- **Date:** 2026-12-28
- **Status:** Confirmed (OD-014); final wording remains
- **Approver:** Product owner (explicit instruction "Owner Decision — Production Readiness, Legal Requirements, Maintenance and Financial Rules")
- **Decision:**
  1. Complete Persian and English undertaking texts are prepared for organizers and participants.
  2. Undertakings are managed centrally in the Admin Panel, with editing, versioning, approval, publication and acceptance history.
  3. The approved acceptance and version-binding rules (D-198, D-202) are preserved.
  4. The final texts are submitted for legal review and owner approval before commercial activation.
  5. The software is completed now without waiting for the final wording.
- **Affected documents:** `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Approves the work. Legal review and owner approval of the wording stay prerequisites of commercial activation.

### D-278 — Configurable document retention, deletion disabled

- **Date:** 2026-12-28
- **Status:** Confirmed (OD-017); periods remain
- **Approver:** Product owner (explicit instruction "Owner Decision — Production Readiness, Legal Requirements, Maintenance and Financial Rules")
- **Decision:**
  1. Retention policies are configurable by document category, including identity, corporate, commercial, contractual and financial documents.
  2. Final periods are determined after legal review. Until those policies are approved, no document is deleted automatically.
  3. Confidentiality, access controls, audit history, legal holds and the applicable backup requirements are preserved.
  4. The software capabilities are completed now.
  5. Actual deletion stays disabled until the applicable policy and execution procedure are approved.
- **Affected documents:** `proposals/document-lifecycle.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Extends D-207 with the configurable capability. Enables no deletion.

### D-279 — Foreign parties: manual screening and closed commercial participation

- **Date:** 2026-12-28
- **Status:** Confirmed (OD-019); legal requirements remain
- **Approver:** Product owner (explicit instruction "Owner Decision — Production Readiness, Legal Requirements, Maintenance and Financial Rules")
- **Decision:**
  1. The approved registration and identity verification workflows for foreign individuals and companies are completed.
  2. Administrators can record manual legal eligibility screening, sanctions screening and, where legally required, beneficial ownership review.
  3. Screening is manual at first, subject to legal confirmation. Automated international screening services are not required at this stage.
  4. Foreign commercial participation stays disabled until the applicable legal requirements are confirmed.
  5. Neither the implementation nor unrelated domestic functionality is delayed.
- **Affected documents:** `kyc-eligibility.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Settles the interim screening method left open by D-209 and D-210. Activates no foreign participation.

### D-280 — Maintenance: overrun, disruptive scope, emergency and new approvals

- **Date:** 2026-12-28
- **Status:** Confirmed (OD-044)
- **Approver:** Product owner (explicit instruction "Owner Decision — Production Readiness, Legal Requirements, Maintenance and Financial Rules")
- **Decision:**
  1. Overrun: the Super Admin may revise the expected completion time, affected users are told the revised schedule, and Maintenance Mode stays active until service health and operational readiness are verified.
  2. If no conflict-free window exists, planned disruptive maintenance is postponed until one exists. Approved competition and commercial deadline protections are preserved.
  3. Disruptive maintenance is any operation that interrupts or materially affects user access, offer submission, competition execution, allocation and reserve workflows, contract signing or other time-sensitive commercial operations. This includes software deployments that cause such interruptions. Non-disruptive deployments and maintenance are not unnecessarily restricted.
  4. Emergency: the Super Admin may activate emergency Maintenance Mode at once; affected users are notified; valid offers, allocations, contracts and commercial records are preserved; the approved interruption, cancellation, deadline and recovery rules apply; users are not penalized for verified platform-caused disruptions; the reason, affected operations, activation time, recovery time and administrative actions are recorded.
  5. Opportunities may be created, reviewed and approved during planned maintenance while those operations are available. Approval or publication of a competition schedule that conflicts with planned disruptive maintenance is refused, the conflict is shown, and a valid schedule is required. The protections of published opportunities, active competitions and approved remainder competitions are preserved.
  6. Maintenance Mode is an operational product capability, implemented now. It puts no unnecessary restriction on development, testing, integration or deployment.
- **Affected documents:** `admin-panel.md`; `competition-rules.md`; `operations-runbooks.md`; `notifications.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Closes OD-044 items 5, 6, 7 and, for creation, review, approval and competition schedules, 14. Whether a new reservation or deadline may fall inside an already planned window stays open (D-236). Nothing is implemented or activated by this record.

### D-281 — Platform fee of an allocation released before invoicing

- **Date:** 2026-12-28
- **Status:** Confirmed
- **Approver:** Product owner (explicit instruction "Owner Decision — Production Readiness, Legal Requirements, Maintenance and Financial Rules")
- **Decision:**
  1. The rule covers an allocation released before its invoice is issued, including a declined allocation and an expired confirmation deadline, and depends on the cause.
  2. Participant-caused (own fault, unjustified withdrawal or failure to fulfil an applicable obligation): the applicable fee remains payable under the approved financial rules. Liability is determined through the approved process before the invoice is issued.
  3. Caused by verified platform failure, organizer restriction or organizer-caused failure, or another verified circumstance outside the participant's control: the participant is charged no fee for that lost allocation.
  4. Uncertain responsibility: the case goes to an authorized administrator; the allocation and financial records are preserved; the disputed invoice is neither issued nor voided until responsibility is determined; the decision, reason, supporting evidence and audit history are recorded.
  5. The approved rules on identity restrictions, paused deadlines, valid contracts and independent financial obligations are preserved. No charge is duplicated and no settled invoice is changed retroactively.
  6. The functionality is implemented now. Financial activation stays subject to the existing approved activation conditions.
- **Technical reading (MasterAgent):** a decline or an expiry alone does not establish fault. No invoice is issued for a released allocation until its cause is recorded, either by a verified system fact or by an authorized administrator.
- **Open:** the organizer's own fee for a released allocation is not stated. Until decided it is kept, not invoiced and not voided. Invoices are created at allocation (TD-015), so with issuance on an allocation is already invoiced when it is declined or expires: invoice timing or a rule for an issued invoice must be decided before issuance is switched on. The fee where a participant's own verification lapses without fault (D-237) is not stated and goes to administrator review.
- **Amendment (2026-12-28, D-282):** invoices are now created at establishment, so "released before its invoice is issued" covers every release of an allocation whose transaction was not established.
- **Amendment (2026-12-30, D-293, D-295):** the open point about the organizer's fee is answered by D-293: no transaction-related platform fee for a released allocation without mutual disclosure. Whether D-293 also ends the participant's fee of item 2 is pending owner decision (OD-116); until then item 2 stands and such a fee is kept, not invoiced and not voided. A wrongly recorded cause is corrected under D-295.
- **Affected documents:** `fees-invoices-payment.md`; `admin-panel.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Decides the participant's fee. Issues no invoice and activates no financial operation.
- **Build state (2026-12-28):** built in `competition-service` for the obligations recorded while invoice issuance is disabled (`V14`): the append-only record of the cause of a release (participant, platform, organizer, outside, undetermined) with reason, evidence reference and operator; a released allocation without a record reads as undetermined; a cause outside the participant closes the participant's obligation without an invoice, finally; the database refuses an invoice for a released allocation's obligation unless the recorded cause is the participant's, and refuses any for the organizer's. Recording is a Super Admin command (`POST /internal/finance/released-allocations/{allocationId}/cause`; it states the cause last seen and is refused when another is in force), with a list of released allocations that shows the cause in force, the whole record of causes and both obligations (`GET /internal/finance/released-allocations`); configured on no host. Not built: the reconciliation that issues the invoice of a payable obligation; a verified system fact as a source of the cause; the Admin Panel screen; any notification. Not covered: an allocation whose invoices were issued when it was created (issuance enabled) is refused as not applicable and its invoices are not touched (OD-069).
- **Amendment (2026-12-30, second directive, D-337):** item 2 is superseded. No transaction-related platform fee exists before mutual disclosure, whoever caused the release. Stored records are not changed.

### D-282 — Standing platform undertaking, transaction commitment and automatic fee debt

- **Date:** 2026-12-28
- **Status:** Confirmed; the points under Open remain
- **Approver:** Product owner (explicit directive "Fundamental Correction to the Platform Fee Undertaking, Debt Recognition and Commercial Eligibility Model", and its second directive of the same day, which answers the establishing event)
- **Decision:**
  1. **Standing platform undertaking.** One standing undertaking, which includes paying platform fees, accepted and confirmed with a one-time code after successful identity verification, by organizers and participants, in auctions and tenders. It covers future fees and is never repeated per opportunity, allocation or transaction. A legal entity is bound through its authorized representative.
  2. **No transaction-level fee acceptance.** No fee undertaking, one-time code, acceptance, click or confirmation per transaction, nor an equivalent under another name.
  3. **Transaction commitment.** One per allocation, signed by the organizer and that winner with certificate-based digital signatures on the same document version, through an external signature platform. No one-time code, checkbox, image, upload or manual status substitutes; there is no fallback. The platform builds no signature engine, PKI or certificate authority and holds no private keys. The provider is reached through a provider-independent boundary (`DigitalSignatureProvider`); a mock or simulator serves development only; real activation is blocked and no vendor is chosen.
  4. **Establishment.** A transaction is established only when both signatures are verified, not by a browser redirect or an unverified callback, and with no administrative override. A provisional or conditional selection is not an established transaction.
  5. **Automatic debt.** At establishment the ordinary fee of each liable party is calculated, recorded and posted as outstanding debt automatically, independently per party, audited and idempotent. A downstream failure never requires signing again, and new activity cannot pass while a posting is unresolved.
  6. **Bar.** Any unsettled fee debt, overdue or not, bars new activity as organizer and as participant, enforced in the backend; debts, invoices, receipts, payment, records and support stay available. Verified full settlement lifts it automatically; a receipt is not settlement; other restrictions, D-268 and D-273 stand.
  7. **Independence.** Each allocation is independent: one allocation's establishment does not wait for another, and debt from one allocation does not stop the completion of existing commitments of the others.
  8. **Outside the fee.** The external goods contract, payment of the price and delivery are not prerequisites; no second fee arises later; no reversal is invented.
  9. **Unsigned.** Without both verified signatures no ordinary fee arises. Fault liability under D-281 stands. A provider failure is not a refusal by a party.
  10. **Boundaries.** D-032, the cardinality of D-109, D-177 and settled records stand. Nothing here authorizes production use, activation, real invoices or payments, the purchase or selection of a provider, sending real documents to a provider, or a destructive change. Wording stays under legal review (D-277), which is not bypassed.
- **Technical determinations (MasterAgent):** TD-039: the invoice owner publishes `fee.debt_posted` and `fee.debt_settled`, each with invoice, liable party, side and time, idempotent; a withdrawn confirmation republishes the debt as posted. TD-040: a provisional or unsigned allocation shows nothing as owed; a waiting obligation is kept at allocation and the invoice and the debt are created together at establishment, with the cardinality of D-109 and the fee basis and rate fixed at the end of the competition; while invoice issuance is off (D-205) the debt still posts at establishment from the waiting obligation, bars new activity and allows disclosure, and the invoice reference is added later (TD-043); confirming or signing an allocation from an offer made before the debt completes an existing obligation and stays allowed, while a new offer elsewhere is refused; the standing undertaking is its own kind, outside the per-opportunity binding of D-202.
- **Decided the same day:** payment period (D-283), signing deadline (D-284), identities on the commitment (D-285), the activity undertaking of D-198 (D-286).
- **Answered (2026-12-30):** revising an existing offer, approval of an earlier submission and the automatic remainder under an overdue debt are decided by D-302 (OD-087); what a new version of the standing undertaking, a replaced representative or a renewed verification does to a standing acceptance is decided by D-301 (OD-082).
- **Amends:** D-006, D-017, D-033, D-038, D-039, D-109 (timing), D-205 (timing), D-281 (reading), D-045, D-073, D-111, D-198, D-250, D-259 (each carries an amendment note).
- **Amendment (2026-12-28, D-288):** items 3, 4 and 9 (transaction commitment, establishment by verified signatures, unsigned allocations) are superseded: a transaction is established by the platform's disclosure of the counterparties. Item 6 is replaced by D-289 (only an overdue debt bars). Items 1, 2, 5, 7, 8 and 10 stand, with "establishment" read as in D-288. TD-039, TD-040 and TD-043 stand with that reading; OD-082 and OD-087 remain open.
- **Affected documents:** `fees-invoices-payment.md`; `commitment-contract-tracking.md`; `state-machines.md`; `prd-mvp.md`; `glossary.md`; `kyc-eligibility.md`; `rbac.md`; `architecture.md`; `user-journeys.md`; `notifications.md`; `admin-panel.md`; `admin-menu.md`; `access-policy-management.md`; `implementation-readiness.md`; `data-models.md`; `competition-rules.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Replaces the fee acceptance at signing with one standing undertaking and automatic debt at establishment. Nothing changes in the software until implemented and released; no financial operation is activated.

### D-283 — Fee payment period starts at establishment

- **Date:** 2026-12-28
- **Status:** Confirmed
- **Approver:** Product owner (explicit decision of 2026-12-28 following D-282)
- **Decision:** Each party's 72-hour payment period starts when that transaction is established, as recorded by Hamsu. The restriction for fee debt applies from the moment the debt arises, not after the deadline. This replaces the signing clock of D-033; the duration and its configuration are unchanged.
- **Amendment (2026-12-28, D-289):** the sentence that the restriction applies from the moment the debt arises is superseded: no restriction applies during the payment period. The start of the period at establishment stands, with establishment as in D-288.
- **Affected documents:** `fees-invoices-payment.md`; `state-machines.md`; `commitment-contract-tracking.md`; `prd-mvp.md`; `admin-panel.md`; `admin-menu.md`; `notifications.md`; this Decision Log.
- **Effect:** Fixes the clock start. Activates nothing.

### D-284 — Signing deadline: outage pause and outcomes after expiry

- **Date:** 2026-12-28
- **Status:** Confirmed
- **Approver:** Product owner (explicit decision of 2026-12-28 following D-282)
- **Decision:**
  1. The signing deadline pauses during a confirmed outage of Hamsu or of the signature provider.
  2. After expiry an authorized administrator chooses one of: release without penalty; release with the fault-based fee, only where responsibility is established under D-281; one new standard deadline; or wait, which must carry a defined review deadline (a required field with no default).
  4. A new standard deadline is possible only after expiry, never for a paused deadline (D-242 item 8), and a valid signature already given stays. No outcome may be chosen while the signature state is unknown, and no outcome marks a party as signed.
  5. The pause counts from the verified start of the outage, also when the outage is confirmed after the expiry; an expiry inside it is void.
  6. The fault-based fee never applies where the winner is not penalized (D-237 item 1, D-240 item 6, D-247, D-248, D-259 item 3).
  3. Every choice carries a recorded reason.
- **Technical determination (MasterAgent, TD-042):** the provider's status read decides, not the callback; one read is made before every expiry; an unknown outcome goes to reconciliation and releases nothing automatically. TD-043: a signature whose verified signing time is inside the deadline counts even when verification arrives later; a result that arrives for a released allocation is recorded, changes nothing and raises an alert. An outage is confirmed by evidence (failed status reads, or the provider's written or status-page confirmation), with start, end, source and confirmer recorded; a party's statement alone is not enough.
- **Open (pending owner decision):** whether a clear miss by the winner alone, with no outage and a known signature state, including the expired-passport case of D-237 item 1, also goes to the administrator is pending owner decision (OD-088). All other missed signing deadlines follow this decision.
- **Technical determination (MasterAgent, TD-045):** the outcome command's permission key is registered without any grant; granting is the owner's.
- **Amends:** D-038 and D-039, for the signing deadline only. The expiry of the response deadline still releases the allocation and invites the next reserve.
- **Amendment (2026-12-28, D-288):** superseded in full: no signing deadline exists. OD-088 is moot.
- **Affected documents:** `commitment-contract-tracking.md`; `state-machines.md`; `competition-rules.md`; `rbac.md`; `user-journeys.md`; `notifications.md`; `admin-menu.md`; `implementation-readiness.md`; `data-models.md`; this Decision Log.
- **Effect:** Replaces the automatic release at signing-deadline expiry with an administrator's recorded choice. Creates no override that marks a party as signed.

### D-285 — Aliases until both signatures are verified (conditional)

- **Date:** 2026-12-28
- **Status:** Confirmed
- **Approver:** Product owner (explicit decision of 2026-12-28 following D-282)
- **Decision:** Only aliases are shown until both signatures of the transaction commitment are verified; identities are shown after that. The provider requirements ask each candidate whether it can keep this throughout signing. A technical or legal conflict is reported to the owner before activation.
- **Amendment (2026-12-28, D-288):** superseded in full: nothing is signed, so no signing step shows aliases. Identities are disclosed by the event of D-288.
- **Affected documents:** `commitment-contract-tracking.md`; this Decision Log.
- **Effect:** Keeps D-017 confidentiality through the signing step, subject to what a provider can do.

### D-286 — Activity risk undertaking stays

- **Date:** 2026-12-28
- **Status:** Confirmed
- **Approver:** Product owner (explicit decision of 2026-12-28 following D-282)
- **Decision:** The per-activity risk undertaking of D-198 stays. It repeats no part of the fee undertaking, which is accepted once in the standing platform undertaking (D-282).
- **Affected documents:** `fees-invoices-payment.md`; this Decision Log.
- **Effect:** Confirms D-198 beside D-282.

### D-288 — Transaction established by disclosure; no transaction signature

- **Date:** 2026-12-28
- **Status:** Confirmed
- **Approver:** Product owner (explicit decision of 2026-12-28, replacing the signature model of D-282)
- **Decision:**
  1. No transaction-specific signature, certificate, external signature platform or commitment signing exists, and no other acceptance step replaces it.
  2. A transaction is established when the platform discloses the counterparties to each other after confirmed results and final allocation.
  3. The disclosure is per allocation, a controlled and audited system event, independent of anyone opening a page, addressed only to that allocation's parties, and idempotent: a repeat never duplicates a fee.
  4. Fee debt is then posted automatically.
  5. The standing platform undertaking confirmed with a one-time code (D-282), the activity undertaking of D-198 (D-286), the fee rules and external contract tracking are unchanged.
- **Working reading (MasterAgent, until the owner says otherwise):** the existing confirmation by the selected party (24 hours, D-038), with its release and reserve path, stays and makes the allocation final. *(Superseded by D-291.)*
- **Technical determination (MasterAgent, TD-049; superseded by D-291, except the hold for an identity-restricted or revoked party in its last sentence):** the organizer takes no step between the end of the competition and establishment. Disclosure stays in `contract-service` (D-064), which publishes the disclosure event; `competition-service` records the debt idempotently by allocation, with a reconciliation read for lost events. While a party of the allocation is identity-restricted or its identity verification is revoked, the disclosure and the establishment are held, no fee is recorded, and the case goes to the existing review; the final rule is pending owner decision (OD-091).
- **Open (pending owner decision):** whether the selected party's confirmation finalizes an allocation (OD-090, answered by D-291: both confirmations and the disclosure; an announced minimum total or full completion that fails after some transactions are established is already decided by D-198 item 6 and D-203 item 1: established transactions and obligations stand, reserves first, then the remainder policy); disclosure and establishment while a party is identity-restricted or revoked, and the substance of the superseded signing-deadline decisions (OD-091).
- **Supersedes:** the signature parts of D-282 (items 3, 4, 9); D-284; D-285; the signature deadline of D-038 and D-250; provider signing under D-045 and D-073; the signature tracks of D-111; the sign-then-disclose sequence of D-017. Decisions that regulate a signing deadline under identity restrictions (D-237, D-247 to D-250, D-259, D-269) lose their object in those parts and carry a note; their other parts stand. OD-088 is moot.
- **Affected documents:** `fees-invoices-payment.md`; `commitment-contract-tracking.md`; `state-machines.md`; `competition-rules.md`; `prd-mvp.md`; `glossary.md`; `kyc-eligibility.md`; `rbac.md`; `architecture.md`; `user-journeys.md`; `notifications.md`; `admin-panel.md`; `admin-menu.md`; `access-policy-management.md`; `implementation-readiness.md`; `data-models.md`; `audit-log.md`; `agent-coordination.md`; this Decision Log.
- **Effect:** Removes transaction signing from the product. Nothing changes in the software until implemented and released; no financial operation is activated.

### D-289 — Fee debt restricts only when overdue

- **Date:** 2026-12-28
- **Status:** Confirmed
- **Approver:** Product owner (explicit decision of 2026-12-28, replacing the signature model of D-282)
- **Decision:**
  1. A fee debt is recorded at establishment (D-288). Each debt has its own 72-hour payment period.
  2. No restriction applies during that period.
  3. A debt unpaid after its period is overdue and bars new activity as organizer and as participant.
  4. The bar lifts when all overdue debts are settled, even if debts not yet due exist.
  5. Settlement and existing obligations stay accessible. Approved deadline exceptions, including the pauses of D-251, D-268 and D-273, are preserved, and independent restrictions stay.
  6. "Outstanding" (recorded, not settled) and "overdue" (unpaid after its period) are used precisely in every document.
- **Technical determination (MasterAgent, TD-048):** the fee events and the snapshot carry the due time; the eligibility owner compares it at decision time; a pause is a new revision with an empty due time, and its end another revision with the new due time.
- **Supersedes:** the immediate bar of D-017 and of D-282 item 6; the restriction sentence of D-283.
- **Affected documents:** `fees-invoices-payment.md`; `kyc-eligibility.md`; `state-machines.md`; `commitment-contract-tracking.md`; `prd-mvp.md`; `glossary.md`; `rbac.md`; `architecture.md`; `notifications.md`; `admin-panel.md`; `admin-menu.md`; `access-policy-management.md`; this Decision Log.
- **Effect:** Gives every debt a grace period before it restricts. Activates nothing.

### D-290 — The last approval activates the company's representative

- **Date:** 2026-12-29
- **Status:** Confirmed
- **Approver:** Product owner (OD-092)
- **Decision:**
  1. The representative first proves their own identity on their own account: a mobile matched to the same national code, a code confirmed on that mobile, and the live video (D-282).
  2. The last of the company, CEO and signing-authority approvals by a `kyc:decide` holder activates that representative in the same transaction, only if all three are approved and the proof exists.
  3. Activation makes the membership and the authority active. A company has one active representative; a replacement supersedes the previous one in the same step (TD-012).
  4. No new permission is created. Marketplace participation stays closed (D-138).
- **Implementation:** the activation, and the end of an earlier representative, are entries of the authority case in `verification_decision_audit`.
- **Supersedes:** item 3 of the TASK 09 amendment of 2026-12-21 (D-144), only where it leaves activation to a separate procedure.
- **Not decided here:** a signatory other than the CEO as representative.
- **Affected documents:** `kyc-eligibility.md`; `data-models.md`; this Decision Log.
- **Effect:** A verified company can act through its verified representative as soon as participation is opened by its own decision.
- **Amendment (2026-12-30, second directive, D-328, D-341):** the representative of a foreign company need not be its CEO (D-328). Nobody decides a case that is their own, related to them or in conflict with their interests, and the final approval of a company and the replacement of a representative need two independent approvers (D-341); where this entry allows less, D-341 governs.
- **Amendment (2026-12-30, D-345):** the sentence on own, related or conflicting cases is superseded by D-345; the two approvers stand.

### D-291 — Dual one-time-code confirmation and establishment of the transaction

- **Date:** 2026-12-29
- **Status:** Confirmed
- **Approver:** Product owner (explicit decision of 2026-12-29; it supersedes every conflicting requirement)
- **Decision:**
  1. No electronic signature, certificate or signature platform is used, and the undertakings and fee conditions are not accepted again. The one-time code is a security control for confirming results and authorizing the mutual disclosure. It is not a signature and not an optional withdrawal.
  2. Results are finalized and announced. The organizer and the winners are notified by SMS and on the dashboard. The organizer and each winner receive an independent code, and both confirm within 24 hours of the announcement. Counterparty information stays confidential until both have confirmed and is then mutually accessible at once. The transaction is established at the successful mutual disclosure; the transaction and the fee debts are recorded at that exact moment, each debt with its own 72-hour grace period. A confirmation alone creates nothing before a successful disclosure.
  3. Several winners: the organizer confirms all finalized allocations of one result with a single code; each winner confirms with their own. Each allocation is processed independently and is disclosed as soon as its two confirmations exist. No winner sees another winner's data. The organizer's confirmation is bound to the exact finalized set of allocations; a material change needs a fresh confirmation for the affected allocations.
  4. The code: a 24-hour window from the announcement; a code is valid for 5 minutes; a resend never extends the window and invalidates earlier codes; single use, with rate and attempt limits; bound to the authenticated user, the action and the result or allocation; timestamps and audit evidence are kept; code values are never logged; every SMS template is editable in the Admin Panel without a code change.
  5. A winner who does not confirm in 24 hours: that allocation is cancelled and reallocation to the next eligible participant is evaluated under the approved rules. An organizer who does not confirm: the pending process is suspended and referred to the Hamsu administrator. Both: referred to the administrator. A verified platform or SMS-provider failure: no penalty, the deadline is extended proportionally, and the incident and the adjustment are recorded. No penalty or restriction beyond the approved rules is added.
  6. No disclosure means no transaction and no fee debt. Each transaction has its own debt and 72-hour deadline. No restriction applies during the grace period. Any overdue unpaid debt blocks new commercial activity in both roles; eligibility returns automatically when all overdue debts are settled, subject to other restrictions.
  7. The Admin Panel shows: the confirmation status of each party, deadlines and remaining time, the transaction status of each allocation, disclosure timestamps, timeout and failure reasons, provider disruption records, the administrator's review and resolution, the full audit trail, and the editable SMS templates.
  8. Establishment, disclosure authorization and fee creation are consistent, idempotent and safe under concurrency. Implementation, merge, deployment to the Iran stage and verification are authorized. Public commercial activation is not; the switches stay off.
- **Technical determination (MasterAgent):** both confirmations, the establishment and both debts are one `competition-service` transaction under the competition lock; the row that transaction writes is the disclosure authorization, read from `competition-service` at request time; `contract-service` keeps the transaction record from `allocation.established` and is not the authority for the disclosure or the debt. This replaces TD-049 (disclosure published by `contract-service`, debt recorded from its event). `identity-service` issues and checks the code; `competition-service` never holds a code or a mobile number. The window is `allocation.response_deadline_hours` (D-038, D-155). The hold of TD-049 for an identity-restricted or revoked party stays as it is.
- **Answered (2026-12-30):** OD-091 (disclosure while a party is identity-restricted or revoked) is decided by D-304.
- **Open (pending owner decision):** OD-100 (the participant's explicit decline); OD-101 (what the administrator may do with a suspended allocation; how long a confirmed winner is held and what they are told); OD-102 (the disclosed fields); OD-103 (who verifies a disruption, the permission keys, and a disruption verified after a window has already ended); OD-104 (whether invoices wait for establishment); OD-105 (message texts, retention, a party without a verified mobile, the per-account send limit).
- **Supersedes:** the working reading of D-288; TD-049, except its hold for an identity-restricted or revoked party; the unverified confirmation step of D-038 (its 24-hour response deadline stays as the confirmation window). D-288 items 1, 3 and 4 and D-289 stand. OD-090 is answered.
- **Affected documents:** `proposals/result-confirmation.md` (contract); `state-machines.md`; `competition-rules.md`; `commitment-contract-tracking.md`; `glossary.md`; `opportunity-publishing.md`; `prd-mvp.md`; `user-journeys.md`; `requirements-traceability.md`; this Decision Log. To follow with the implementation: `fees-invoices-payment.md`; `data-models.md`; `notifications.md`; `admin-panel.md`; `architecture.md`; `audit-log.md`.
- **Effect:** Replaces the single confirmation by two code-verified confirmations before disclosure. Nothing changes in the software until implemented and released; no financial operation is activated.
- **Owner amendment (2026-12-30, answers OD-106):** a confirmation stands when the company's representative is replaced after confirming and before establishment. Only the person who is the representative at the moment of confirming may confirm; the establishment then checks the party itself (verified and unrestricted, the hold of TD-049), not the account that confirmed. Technical determination (MasterAgent): `identity-service` answers the standing of a party by its id (`trading-party-identity.md` §4.5); `competition-service` establishes only when both parties are clear, waits otherwise, and refers a party held for a reason that does not end by itself to the administrator once. OD-091 stays open.
- **Amendment (2026-12-30, second directive):** the open points are decided: OD-100 by D-322, OD-101 by D-323, OD-102 by D-324, OD-103 by D-325, OD-104 by D-326, OD-105 by D-327 and D-336. OD-109 is decided by D-330.

### D-292 — Tabs instead of long stacked pages

- **Date:** 2026-12-29
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-29)
- **Decision:**
  1. Main and Admin avoid long, vertically stacked pages. Related content is divided into logically organized tabs, on existing and future interfaces. This is a platform-wide standard, not a one-time change.
  2. Primary information, key status and essential actions stay visible above the tabs. Labels are clear Persian with full RTL support; Main also has its English texts.
  3. Tabs have distinct active, inactive, disabled and error states, with counters and warnings where they help. The selected tab stays after a refresh, navigation and a successful submission, and has its own URL.
  4. Unsaved form data survives a switch of tabs, and the user is warned before it is discarded. Data-heavy tabs may load when opened.
  5. Nested tabs and fragmentation are avoided. Sequential workflows are wizards. Keyboard use, accessibility and responsive behavior are required, and one shared component per application keeps the style consistent.
  6. Existing functionality and business rules are preserved.
- **Reading (MasterAgent, Agent4):** beside a record on a wide screen, the decision form counts as visible with every tab; on a phone it follows the open tab. The public home page is not a management page and stays one page.
- **Affected documents:** `design-system.md` §11.11; `admin-design-system.md` §2.1 and §2.2; this Decision Log.
- **Effect:** Presentation only. No route, permission or business rule changes.

### D-293 — No transaction fee for a released allocation without disclosure

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-068)
- **Decision:**
  1. A released allocation for which the mutual disclosure of D-291 has not occurred carries no transaction-related platform fee. The participant's fee that D-281 item 2 keeps for a participant-caused release is not covered by this entry (see "Not decided here").
  2. D-291 applies consistently: no disclosure, no transaction, no fee debt.
- **Supersedes:** the open point of D-281 about the organizer's fee.
- **Not decided here:** whether this also ends the participant's fee that D-281 keeps payable for a participant-caused release before disclosure; pending owner decision (OD-116). Until it is settled such a fee is kept, not invoiced and not voided.
- **Affected documents:** `fees-invoices-payment.md`; this Decision Log.
- **Effect:** Approved, not yet implemented. Activates no invoice and no payment.
- **Amendment (2026-12-30, second directive, D-337):** the point left open here is decided: the participant's fee of D-281 item 2 is ended as well.

### D-294 — Automatic remainder that would start during Maintenance

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-072)
- **Decision:**
  1. A remainder competition that would start during Maintenance is not published and not moved.
  2. The organizer gets no penalty, is told, and may register a replacement opportunity.
- **Affected documents:** `opportunity-publishing.md`; this Decision Log.
- **Effect:** Approved, not yet implemented. Same outcome as an infeasible schedule (D-264).

### D-295 — Correcting a wrongly recorded release cause

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-073)
- **Decision:**
  1. Only the Super Admin corrects a wrongly recorded release cause, with evidence and a reason.
  2. A correction is possible only before an invoice is issued for the allocation.
  3. The full history is kept: the earlier record is never changed or removed.
- **Affected documents:** `fees-invoices-payment.md`; this Decision Log.
- **Effect:** Approved, not yet implemented. No delegable permission is created.

### D-296 — Who confirms a cancellation cause that restores the publication quota

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-074)
- **Decision:** Only the Super Admin confirms a cancellation cause that restores the publication quota (D-241), with a reason and an audit record.
- **Affected documents:** `opportunity-publishing.md`; `requirements-traceability.md`; this Decision Log.
- **Effect:** Approved, not yet implemented. The platform's own recorded evidence keeps its effect.

### D-297 — Verified platform failure to start a competition

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-075)
- **Decision:** When a verified platform failure kept a competition from starting and the opportunity is cancelled for it, the organizer gets no penalty and no negative record, the publication counts against no quota, and the organizer's quota is restored.
- **Supersedes:** D-024 for this case only.
- **Affected documents:** `opportunity-publishing.md`; this Decision Log.
- **Effect:** Approved, not yet implemented.

### D-298 — Tracking of the outside goods contract

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-076)
- **Decision:**
  1. Tracking of the goods contract that the parties make outside the platform is optional.
  2. Each party reports its own status. Administrators read only.
  3. It is no prerequisite of establishing a transaction (D-291).
- **Affected documents:** `commitment-contract-tracking.md`; this Decision Log.
- **Effect:** Approved, not yet implemented. No provider integration and no signature is involved.

### D-299 — Marketplace commands on the Iranian Test/Stage server

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-079)
- **Decision:** Marketplace commands may be opened on the Iranian Test/Stage server with synthetic data only, with no real commitment and no financial effect.
- **Affected documents:** this Decision Log. The switches and their order are in `operations-runbooks.md`.
- **Effect:** Authorizes acceptance sessions on Test/Stage. Financial and sending switches stay off (D-213). No public commercial activation.
- **Amendment (2027-01-01):** D-362 makes a narrow exception for the Iranian Test/Stage server with synthetic data.

### D-300 — Bank transfer receipts

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-080)
- **Decision:**
  1. A receipt is an image or a PDF.
  2. A repeated payment reference is accepted and flagged to the reviewer.
  3. Earlier receipts and their history are kept; a new receipt never changes or removes an old one.
  4. A rejection shows the payer one of the standard reasons. The internal note stays hidden.
  5. No payment is credited twice.
- **Affected documents:** `fees-invoices-payment.md`; this Decision Log.
- **Effect:** Approved, not yet implemented. Files pass the shared server-side validation and scanning. No real payment is activated.

### D-301 — When the standing undertaking is accepted again

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-082)
- **Decision:**
  1. A new acceptance is required only after a material change of the terms, once, for new activities.
  2. Existing obligations keep the previous terms.
  3. A new representative or a repeated verification alone requires none.
- **Affected documents:** `fees-invoices-payment.md`; `data-models.md`; `requirements-traceability.md`; this Decision Log.
- **Effect:** Implemented in identity-service: an acceptance counts from the last material change up to the version in force. The acceptance does not yet gate commercial activity (FIN-023). Closes the open point of D-282.

### D-302 — Activity while a fee debt is overdue

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-087)
- **Decision:**
  1. Once a debt is overdue, the party's existing offers cannot be modified.
  2. Its pending opportunities are not approved or published.
  3. No automatic remainder of its opportunities is published.
  4. Existing commitments stay; settlement and completion continue.
  5. Eligibility returns when all overdue debts are settled, subject to other restrictions.
- **Affected documents:** `kyc-eligibility.md`; this Decision Log.
- **Effect:** Approved, not yet implemented. Closes the open point of D-282; D-289 is unchanged.

### D-303 — Publishing operating hours, and notice for remainder competitions

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-067)
- **Decision:**
  1. The Super Admin may publish operating hours alone, with version history and audit.
  2. The minimum notice before a remainder competition starts is 24 hours.
  3. Remainder timing follows the two code confirmations of D-291; timing for signatures is removed.
- **Not decided here:** how the 24-hour minimum relates to the published 60-minute remainder start of D-158; pending owner decision (OD-117).
- **Affected documents:** `opportunity-publishing.md`; this Decision Log.
- **Effect:** Approved, not yet implemented.
- **Amendment (2026-12-30, second directive, D-338):** the point left open here is decided: the remainder starts at least 1440 minutes after publication.

### D-304 — Identity restriction at the moment of disclosure

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-091)
- **Decision:**
  1. While a party of the allocation is identity-restricted or its verification is revoked, the disclosure is suspended and the case is referred for authorized review.
  2. No automatic penalty, no transaction and no fee debt follow from it.
- **Affected documents:** `commitment-contract-tracking.md`; `proposals/result-confirmation.md`; `proposals/trading-party-identity.md`; `requirements-traceability.md`; `user-journeys.md`; this Decision Log.
- **Effect:** Confirms the existing hold as the rule. The review itself is not yet implemented.

### D-305 — Identity acceptance evidence from Test/Stage

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-058)
- **Decision:** Verified real identity tests on Test/Stage count as acceptance evidence, with one short confirmation before commercial launch.
- **Affected documents:** this Decision Log. The owning documents are updated by their owner.
- **Effect:** No activation.

### D-306 — Real test data after acceptance, and a second operator

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-059)
- **Decision:**
  1. After acceptance only non-personal test evidence and consent records are kept.
  2. A reviewed removal procedure for real test data and its backups is prepared. Deletion needs separate authorization.
  3. A trusted second operator must be designated by the owner.
- **Affected documents:** this Decision Log. The owning documents are updated by their owner.
- **Effect:** Authorizes no deletion and grants no permission.

### D-307 — `kyc:decide` on the permission management page

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-063)
- **Decision:** `kyc:decide` is added to the permission management page. It is granted to nobody automatically.
- **Affected documents:** this Decision Log. The owning documents are updated by their owner.
- **Effect:** Enforcement is unchanged.

### D-308 — CDN proxy during identity sessions

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-064)
- **Decision:**
  1. The CDN stays in the path of identity sessions only if the confidentiality and data-processing terms with its provider explicitly cover identity data and video. Otherwise those sessions use DNS only.
  2. The consent text reflects the arrangement in force.
- **Owner statement (2026-12-30):** the agreement covers identity data and video. The CDN stays on during identity sessions and DNS-only mode is not needed. The consent text must name this processing arrangement; its wording awaits the owner.
- **Affected documents:** this Decision Log. The owning documents are updated by their owner.
- **Effect:** The first case applies. The consent texts name the arrangement.
- **Amendment (2026-12-30, second directive, D-340):** the arrangement is verified before the consent text is published or real data is processed; otherwise item 1 applies. The providers are named in the privacy policy.

### D-309 — Real identity provider calls on Test/Stage

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-070)
- **Decision:** Controlled real identity provider calls are authorized on the Iranian Test/Stage server, with the owner's identity only at first, after all security prerequisites.
- **Supersedes:** D-271 where it allows no live provider call there, for this controlled case only.
- **Affected documents:** this Decision Log. The owning documents are updated by their owner.
- **Effect:** No commercial activation.

### D-310 — Two-person rule for the SMS text

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-089)
- **Decision:** The two-person rule stays: an author cannot publish their own change of an SMS template.
- **Affected documents:** this Decision Log.
- **Effect:** No change.

### D-311 — Texts of the marketplace notices

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30; answers OD-077)
- **Decision:**
  1. The proposed Persian texts are approved after alignment with D-291: wording about signatures is removed.
  2. The payment reminder is sent 24 hours before the due date.
  3. Payment confirmation notices are kept.
  4. The notice that a transaction is established is sent in the application and by e-mail, not by SMS.
- **Affected documents:** this Decision Log. `notifications.md` and the templates are updated by their owner.
- **Effect:** Sends nothing until the templates are released and switched on.

### D-312 — Figures of the management and operational reports

- **Date:** 2026-12-30
- **Status:** Confirmed (draft requested)
- **Approver:** Product owner (directive of 2026-12-30; answers OD-078)
- **Decision:** Reports are prepared for users and verification, opportunities and competitions, offers and allocations, transactions, fees, debts, receipts, and support and operations. Exact KPI definitions are submitted to the owner for review.
- **Affected documents:** this Decision Log. The definitions follow as a draft.
- **Effect:** No figure is final before the owner's review.
- **Amendment (2026-12-30, second directive):** the definitions are drafted in `proposals/kpi-definitions.md` and come to the owner for review later.

### D-313 — Alert texts, recipient groups and ticket closing

- **Date:** 2026-12-30
- **Status:** Confirmed (draft requested)
- **Approver:** Product owner (directive of 2026-12-30; answers OD-066)
- **Decision:** Alert templates, recipient groups, severity, escalation and ticket closing rules are prepared for the owner's final review.
- **Affected documents:** this Decision Log. The draft follows from its owner.
- **Effect:** Alerts and tickets stay off until reviewed.
- **Amendment (2026-12-30, second directive, D-335):** the draft is adopted with amendments.

### D-314 — D-291 is the authoritative transaction workflow

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30)
- **Decision:** D-291 is authoritative. Active requirements, tasks, dependencies and tests about an electronic signature that conflict with it are removed. The history of the earlier decisions is kept.
- **Affected documents:** this Decision Log. Each owning document is cleaned by its owner, with every removal listed.
- **Effect:** No signature step, provider or deadline remains an active requirement.

### Second owner directive of 2026-12-30 (D-315 to D-342)

Scope of every entry below: the Iran Test/Stage environment only. None of them authorizes commercial activation, a purchase, infrastructure spending, an unauthorized live provider call, a financial commitment or the deletion of real identity data. A decision recorded here is neither implemented nor verified by being recorded.

### D-315 — Malware signatures only through official channels

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-093)
- **Decision:**
  1. Signatures of the malware scanner are obtained only through the official channels of their publisher. No other route is used, and no file is sent to a public scanning service.
  2. A file stays closed unless a healthy scanner with current signatures finds it clean.
  3. If the official channel stays unavailable, internal alternatives are proposed to the owner with their cost before anything is bought.
- **Effect:** Approved, not yet implemented. Authenticity and freshness of the signatures are verified before a file is released.

### D-316 — A mobile number held only by a company does not block a personal registration

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-094)
- **Decision:**
  1. A mobile number that only company accounts hold does not block the registration of a person.
  2. A mobile number stays unique among personal accounts.
  3. A mobile number never gives access to a company.
- **Effect:** Approved, not yet implemented.

### D-317 — Evidence for replacing a company representative

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-095)
- **Decision:**
  1. The request carries the latest relevant Official Gazette evidence of the directors and signatories, with earlier notices where they are needed.
  2. Individual and joint signing requirements are checked. An appointment letter or a power of attorney is required where the authority rests on one.
  3. The reviewer verifies the scope and the term of the authority and records reasons.
  4. The prior representative and the company's official channel are notified.
  5. The prior representative's access and sessions are revoked.
  6. Obligations and history of the company are preserved.
- **Effect:** Approved, not yet implemented. The document security gates apply.

### D-318 — Preparing and approving an evidence policy

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-096)
- **Decision:**
  1. Preparing and approving an evidence-policy version are separate permissions.
  2. They are used by two different people.
  3. Every policy is versioned.
- **Effect:** Approved, not yet implemented. The owner names the two people; approval of foreign identities stays closed until then. No permission is granted by this entry.
- **Amendment (2027-01-01):** for the Super Admin, item 2 is replaced by D-356.

### D-319 — Viewing foreign identity images

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-097)
- **Decision:**
  1. A holder of `kyc:decide` may view the foreign identity images of a case they review.
  2. Every view is audited.
- **Effect:** Approved, not yet implemented.

### D-320 — Foreign mobile ownership

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-098)
- **Decision:**
  1. Ownership of a foreign mobile number is verified by a real provider check.
  2. No manual decision replaces it.
- **Effect:** Blocked until a matching method exists.

### D-321 — Iranian citizens use the Iranian path

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-099)
- **Decision:**
  1. A person with Iranian nationality registers and is verified through the Iranian path.
  2. Iran is refused as a second nationality of a person registered as non-Iranian, on the screen and on the server.
- **Effect:** Approved, not yet implemented.

### D-322 — The winner has no decline action

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-100)
- **Decision:**
  1. The winning participant has no action to decline a result. The screen has none and the API has none.
  2. A winner confirms inside the window. A winner who alone stays silent falls under the approved winner-timeout and reallocation rules of D-291; that case does not go to review.
  3. Stored records of an earlier decline are kept as they are.
- **Effect:** Approved, not yet implemented. Amends every rule that names a decline by the participant.

### D-323 — Silence in the confirmation window goes to review

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-101)
- **Decision:**
  1. Review is for two cases at the ordinary end of the confirmation window: the organizer alone was silent, or both parties were silent. Silence of the winner alone follows the approved winner-timeout and reallocation rules and does not go to review.
  2. Inaction of a user is kept apart from a verified failure (D-325) and from an identity hold.
  3. A reviewer may extend the window once, with a reason, by at most 24 hours.
  4. A reviewer may cancel the case administratively, documented and without penalty.
  5. No discretionary release, no forced finalization, no acting or confirming on behalf of a party, no manual debt and no override of an identity hold.
  6. The case is resolved at the latest 48 hours after the initial notice. A late review never moves that limit: there is no rolling extension. Authorized pauses and a verified outage do not count toward it.
  7. If it is not resolved by then, the case closes automatically: no confirmation, no disclosure, no fee and no penalty. The winner is released.
  8. Other allocations of the same competition are independent and are not touched.
  9. Reporting, validating, reviewing, extending and cancelling are separate permissions of the existing access control. None is granted automatically.
- **Effect:** Partly implemented in `competition-service`, not deployed: the case with its limit, the notes, the one extension and the reads (`Docs/proposals/result-confirmation.md` §10, which also states what is not built). Keys: `result_confirmation:view`, `result_confirmation:review`, `result_confirmation:extend`, `result_confirmation:cancel` (`rbac.md`). Sets the time limit that D-291 left open for a suspended allocation.
- **Amendment (2027-01-01):** no reserve participant is invited after a cancellation caused by the organizer not confirming (D-353).

### D-324 — Fields disclosed to the counterparty

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-102)
- **Decision:**
  1. Disclosure shows, only to the two parties of the allocation: for a person the name; for a company the company name and the representative's name; and the verified mobile number. This applies to foreign parties too.
  2. Not disclosed: national identifiers, identity documents, passports, birth dates, home addresses, banking data and company identifiers.
  3. Producer and exact location are disclosed only where approved rules require them and only as far as necessary.
  4. Every disclosure read is audited.
- **Effect:** Items 1, 2 and 4 are built and closed: `identity-service` gives the fields and records each read (`trading-party-identity.md` §4.8); `competition-service` reads them for one party of an established allocation and `contract-service` shows them in the counterparty read (`Docs/proposals/result-confirmation.md` §6.2 and §6.3). No service but identity keeps a copy. `COUNTERPARTY_READ_ENABLED` stays closed. Item 3 keeps the delivery disclosure of D-151.

### D-325 — Validation of a platform or SMS disruption

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-103)
- **Decision:**
  1. A disruption is reported by one operator and validated by another. The two are different people; with one operator the validation is refused.
  2. Timestamps, evidence, scope and reason of a disruption are recorded.
  3. A validated disruption extends a confirmation window by its real overlap with that window. Overlapping disruptions count once, and time already credited by a pause is not credited again.
  4. No penalty follows from an outage.
  5. The parties are notified of the extension.
  6. No permission is granted automatically.
- **Effect:** Approved, not yet implemented. Keys: `confirmation_disruption:report`, `confirmation_disruption:validate` (`rbac.md`).
- **Amendment (2027-01-01):** for the Super Admin, item 1 is replaced by D-356.

### D-326 — Invoices are created at establishment

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-104)
- **Decision:**
  1. An invoice is created when the transaction is established, not at selection.
- **Effect:** Confirms the amendment of D-109 by D-282. Tax and legal invoicing requirements are reviewed separately. Built in `competition-service` (`V20`); issuance stays disabled. Activates no invoice.

### D-327 — Confirmation codes and their evidence

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-105)
- **Decision:**
  1. A confirmation code is never stored or shown in readable form. Its material expires when it is used or when its validity ends.
  2. The evidence kept of a confirmation is minimal.
  3. A verified mobile number is required for a new commitment that is confirmed by code.
  4. An existing obligation of a party without a verified mobile number is suspended for review.
  5. A send limit that the user reached by their own requests does not pause the clock. Resend and abuse controls are kept.
  6. Keeping the evidence for five years is a proposal pending legal review. The 180-day cleanup of SMS records stays separate. Legal holds are supported. No destructive cleanup is run.
- **Effect:** Approved, not yet implemented.

### D-328 — Representative of a foreign company

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-107)
- **Decision:**
  1. The representative of a foreign company need not be its CEO.
  2. The reviewer checks the representative's authority manually.
- **Effect:** Approved, not yet implemented. Decides the point left open by D-290.

### D-329 — Expiry of the passport used for verification

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-108)
- **Decision:**
  1. When the passport on which a party's verification rests expires, the party is restricted, even if it holds another verified passport.
  2. The restriction ends when a reviewer confirms the new basis.
  3. The party is notified 30, 7 and 1 days before the expiry.
- **Effect:** Approved, not yet implemented.

### D-330 — Continuation of a paused deadline

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-109)
- **Decision:**
  1. A paused deadline continues only after the identity restriction is cleared.
  2. The continuation is given by a holder of the opportunity approval permission, with a reason.
  3. The time that remained at the pause is kept.
  4. The parties are notified.
  5. The settled rules of a frozen competition are not reopened.
- **Effect:** Approved, not yet implemented. Uses `opportunity:approve`; no new key.

### D-331 — Conditional exception for one finding of the identity provider image

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-110)
- **Decision:**
  1. One exception may be recorded on Test/Stage for the exact finding and the exact image digest, until 2027-04-15 at the latest, reviewed weekly. It is not renewed automatically and does not carry over to commercial use.
  2. It holds only while the advisory, severity, exposure, absence of a fix, version, digest and the disabled feature are all verified. Otherwise work stops and the owner is told.
  3. No global suppression. A change of the advisory triggers a review.
- **Effect:** The exception counts only once it is recorded in `security-exceptions.md` (agent.md §9.5). This entry extends no other exception.

### D-332 — Recovery point before the secret store upgrade

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-111)
- **Decision:**
  1. Before the secret store is upgraded, a recovery point is made.
  2. Its integrity, an isolated restore and the way back are verified.
  3. Earlier recovery points are kept.
- **Effect:** Approved, not yet implemented.

### D-333 — Object storage

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-112)
- **Decision:**
  1. SeaweedFS is the object store instead of MinIO.
  2. Every file-security requirement applies to it.
- **Effect:** Backup and restore including files must be proven. Amends D-086 where it names the image.

### D-334 — Message broker version

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-113)
- **Decision:**
  1. RabbitMQ 3.13 runs until 2027-02-28 at most, on the isolated Test/Stage environment only.
  2. The migration to 4.x starts now.
- **Effect:** No commercial activation on 3.13.

### D-335 — Alerts, recipient groups and ticket rules

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-114)
- **Decision:**
  1. The draft of D-313 is adopted with amendments: warning after 300 seconds and critical after 900 seconds; staged escalation; named recipient groups; response deadlines of 30, 120, 480 and 1440 working minutes; closing rules.
- **Effect:** No round-the-clock human response is promised without staff. Details in `proposals/T15-communications.md`, kept by its owner.

### D-336 — Persian texts of the confirmation messages

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-115)
- **Decision:**
  1. The Persian texts of the two-step confirmation are approved, with the prefix «همسو: » and times in the Solar Hijri calendar, Iran time.
  2. The N2 notice stays in the application and by e-mail.
- **Effect:** Publication of a template needs two people. Texts are kept by their owner.

### D-337 — No transaction fee before mutual disclosure

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-116)
- **Decision:**
  1. No transaction-related platform fee exists before the mutual disclosure of D-291, whoever caused a release.
  2. D-281 item 2 is superseded.
  3. Disciplinary rules are independent of this decision.
  4. Items held under the earlier rule are listed in a report that is reviewed. No stored record is changed.
- **Effect:** Built in `competition-service` (`V20`) behind the closed switches; the report is the marked list of released allocations (MasterAgent decision). Activates no invoice and no payment.

### D-338 — Start of an automatic remainder competition

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-117)
- **Decision:**
  1. An automatic remainder competition starts at least 1440 minutes after its publication.
  2. The start also respects the operating calendar, Maintenance and the timing of the code confirmations.
- **Effect:** Approved, not yet implemented. The value is a published configuration value, not a constant. Decides the point left open by D-303.

### D-339 — Video formats of the identity session

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-118)
- **Decision:**
  1. MP4 and WebM are accepted, with validation.
  2. MOV is accepted only where compatibility with the provider is verified.
  3. The identity video must not be retained.
- **Effect:** Technical defaults until the provider confirms them: MP4 with H.264, WebM with VP8 or VP9, at most 60 seconds and 5 MB. MOV stays closed until then.

### D-340 — Consent text and the CDN arrangement

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30; answers OD-119)
- **Decision:**
  1. The Persian baseline of the consent text and its checkbox text are approved, on conditions.
  2. The checkbox is not ticked in advance and links to the privacy policy; the version and the time of the consent are recorded; a refusal closes only that step.
  3. Before the text is published or real data is processed, the processing arrangement of D-308 is verified. If it cannot be verified, D-308 item 1 applies. No claim about retention or coverage is made that is not verified.
  4. The route that carries video has a response time limit of at least 90 seconds.
  5. The providers are named in the privacy policy.
- **Effect:** Amends D-308: the arrangement is conditional.

### D-341 — No own or related cases, and two independent approvers

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30)
- **Decision:**
  1. Nobody decides a case that is their own, related to them or in conflict with their interests. The server enforces it.
  2. The final approval of a company and the replacement of a representative need two independent approvers.
  3. Validation of an upload by its purpose is mandatory now.
- **Effect:** Supersedes the behaviour of D-290 that conflicts with it. It is delivered in separate changes.
- **Amendment (2026-12-30, D-345):** item 1 is superseded. Neutrality is a duty of management and of contract, not a server check. Items 2 and 3 stand: the two approvals come from two distinct authorized accounts, which is not claimed to prove distinct natural persons.
- **Amendment (2026-12-31, D-352):** item 2 holds while the Super Admin sets two approvers. The default is one: the Super Admin alone.

### D-342 — Each provider service of the company check runs on its own

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (second directive of 2026-12-30)
- **Decision:**
  1. Each case of the company check calls only its own provider service.
  2. A service that is not available is named for that case and does not stop the others.
  3. Eligibility is unchanged: a company is not verified until every required check has passed.
- **Effect:** Amends D-140, which asked for all provider services at once.

### D-343 — Alerts of the malware scanner

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30 on OD-120 to OD-127; answers OD-120)
- **Decision:**
  1. An incident alert is sent at once through the Admin Panel, SMS and e-mail to the designated operational recipients. Authorized administrators set the recipients.
  2. While no recipient is set, a clear configuration warning is shown. An alert that was not delivered is never reported as delivered.
  3. The number of pending files is shown. Times are Tehran time with Solar Hijri dates.
  4. Alerts are deduplicated by incident. A reminder is sent after 60 minutes only while the incident is unresolved. One recovery message is sent, and only after scanner health, signature freshness and the actual resumption of queue processing are checked.
  5. Recovery releases no file: each file passes its own scan. A file with no scan, a pending or failed scan, or a scan on stale signatures stays inaccessible, with no manual override. Only authorized signature sources are used.
  6. The three Persian texts (disruption, stale signatures, recovery) are approved as given by the owner.
  7. Tests cover an outage, stale signatures, overlapping incidents, failed delivery and recovery.
- **Effect:** Built and switched off (`MALWARE_SCAN_ALERTS_ENABLED`): identity-service records an incident after two failed checks in a row and its end only when the queues of the identity files and of the marketplace files really move (V35); notification-service sends the alerts and the reminder. Adds to D-335. Texts are kept by their owner. No recipient is set by this text.

### D-344 — The separate national ID and birth-date inquiry

- **Date:** 2026-12-30
- **Status:** Confirmed (conditional)
- **Approver:** Product owner (directive of 2026-12-30 on OD-120 to OD-127; answers OD-121)
- **Decision:**
  1. The separate identification inquiry is not a universal extra step of registration.
  2. Each mandatory identity check is first mapped to the documented behaviour of the provider and to the response fields the application actually receives. Sending a national ID, a birth date and a card serial is not proof that they were validated.
  3. As applicable, these are verified: validity of the national ID, birth-date match, card data, face match and liveness. For each, the result that proves it is identified, and what happens on a mismatch, an ambiguous answer, a timeout or missing evidence.
  4. A redundant inquiry is omitted only where equivalent coverage is demonstrated. Otherwise an authorized complementary service covers the missing check, or the decision for that check stays pending and the gap is reported.
  5. No identity is approved unverified. The mobile code and the Shahkar ownership check stay where they are required.
  6. Complementary services are configurable within approved policy; a mandatory check cannot be disabled. No paid call is duplicated, including on a retry.
  7. Tests cover the covered path and the missing-coverage path.
- **Effect:** Implemented for Iranian individuals and the CEO of an Iranian company: identity-service asks the identification inquiry along with the video, uses a clear answer again, and the case cannot be approved without a match. The provider documents no proof of the card serial, so that part of item 3 stays open. The service is switched on in the Admin Panel by an authorized operator; this decision switches nothing on.

### D-345 — Neutrality is a duty of management, not a software check

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30 on OD-120 to OD-127; OD-122, reaffirming an existing owner decision)
- **Decision:**
  1. Automated linkage of an administrator's identity and detection of personal conflicts are not software requirements.
  2. For this purpose no administrator identity document is collected or hashed, no operator is linked to a personal account, no relationship is investigated, and no personal identity verification is required to review cases.
  3. Management enforces neutrality, non-participation of Hamsu and of privileged staff, and confidentiality, through contracts and supervision. The draft terms carry these commitments. Legitimate service fees and administration are not participation in a transaction.
  4. Kept: multi-factor authentication, permissions, audit trails, logging of sensitive reads, and distinct authorized accounts for the two stages of approving a company and a representative. One account cannot perform both stages.
  5. Separate accounts are not claimed to prove distinct natural persons.
- **Effect:** Supersedes item 1 of D-341 and any earlier instruction in conflict with it. Items 2 and 3 of D-341 stand. D-056 and D-165 are unchanged.

### D-346 — Identity notices inside the application

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30 on OD-120 to OD-127; answers OD-123)
- **Decision:**
  1. The eleven Persian titles and messages I1 to I11 are approved as given by the owner.
  2. Each is sent only on its own confirmed event, and once.
  3. A notice shows no identity detail, no document content and no rejection reason. Authorized details and next steps are shown only in the authenticated account.
  4. The notices stay inside the application. SMS or e-mail needs a separate channel approval.
  5. Passport reminders are sent 30, 7 and 1 days before expiry.
  6. A provider failure is not a rejection. Nobody is asked to submit again while an earlier request is still being processed.
  7. Tests cover right-to-left rendering, links and variable substitution.
- **Effect:** Approved, not yet implemented. Texts are kept by their owner.

### D-347 — Legal documents and consent: technical work

- **Date:** 2026-12-30
- **Status:** Confirmed for the technical work; final text and publication are open
- **Approver:** Product owner (directive of 2026-12-30 on OD-120 to OD-127; OD-124)
- **Decision:**
  1. No acceptance is recorded for a document that is missing, empty, unpublished or unavailable. Required consent is not bypassed to keep registration moving: the step stays closed and says why.
  2. Persian and English drafts cover terms, privacy, identity consent, competitions, transaction confirmation and disclosure, fees and debts, company representation, neutrality, processing and retention. Sections of one document may be used; not every section needs its own acceptance.
  3. Terms, privacy and legal documents get public routes that need no login once approved. Drafts stay private.
  4. The system supports editing in both languages, preview, independent approval, publication and effective dates, immutable published versions, change history, archived versions, configurable re-acceptance, acceptance reporting, and each user's access to the exact text they accepted.
  5. An acceptance is bound to the user, the document, the immutable version, the language and the time. Accepted text is never changed silently.
  6. Tests cover unavailable documents, a version change during acceptance, unauthorized publication and retrieval of earlier versions.
- **Not decided here:** the final legal text and its publication, which need owner approval and legal review. Before identity consent is published or real identity data is processed, D-340 also applies. No fact is promised that is not verified.
- **Effect:** Approves the technical work; not yet implemented. Nothing is published by this decision.

### D-348 — Correcting an account category

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30 on OD-120 to OD-127; answers OD-125)
- **Decision:**
  1. Before identity verification, the account holder may correct the category after account ownership is confirmed again, only if no document was submitted, no inquiry was made and there is no activity, obligation or conflicting record. The server checks this at the time of the change.
  2. In every other case: a formal request with a reason and suitable evidence, an authorized review, and final approval by the Super Admin.
  3. The change is audited and the account holder is notified. Earlier verification cases are closed for future reliance without erasing evidence, incompatible verification privileges are invalidated, and verification restarts on the correct path.
  4. The account id and e-mail are kept where ownership is established and the legal person is the same. D-321 applies. A company's nationality is not inferred from its representative. A change of legal person, including from a person to a company, is not a simple correction.
  5. Debts, invoices, transactions, commitments, competition records, violations, restrictions and audit history are preserved. A reclassification transfers no obligation and lifts no restriction.
  6. Ambiguous cases are escalated; ownership is never changed automatically.
  7. Tests cover concurrent requests, attempts to bypass the review and accounts with existing commitments.
- **Effect:** Implemented in identity-service for a person who is registered as Iranian instead of not Iranian, or the reverse (V34). A person whom the registry confirmed as Iranian stays on the Iranian path (D-321). Open: the screens, the notice to the account holder, files as evidence (the file scan is closed), a wrong country of a company, and who lifts an expiry restriction of a person who is identified by a national code since.

### D-349 — Earlier acceptance records

- **Date:** 2026-12-30
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2026-12-30 on OD-120 to OD-127; answers OD-126)
- **Decision:**
  1. The records of `mvp-terms-1` and `mvp-privacy-1` are kept as historical evidence only. A record without the underlying text does not establish informed acceptance. They are never backdated or turned into valid consent.
  2. Once approved documents are published and in effect, affected users are asked at their next login. New commercial activity requires explicit acceptance, with the full readable documents and controls that are not ticked in advance. The server enforces it.
  3. Access to support, to one's own information and to handling existing obligations is kept. The separate identity consent gates are unchanged.
  4. Each required acceptance is recorded once per applicable version. A material change requires a new acceptance where policy or law requires it; a minor editorial correction alone does not.
  5. Tests cover refusal, later acceptance, repeated login, direct API access and material updates.
- **Effect:** Approved, not yet implemented. Consistent with D-301.

### D-350 — Privacy and retention: technical work

- **Date:** 2026-12-30
- **Status:** Confirmed for the technical work; the final policy is open
- **Approver:** Product owner (directive of 2026-12-30 on OD-120 to OD-127; OD-127)
- **Decision:**
  1. No statement of indefinite retention is published as final policy.
  2. A retention matrix is prepared for identity video, temporary processing files, document images, inquiry results and references, account data, financial and transaction records, code confirmation evidence, security logs, quarantine and backups. For each it names the purpose, location, recipients, retention trigger, proposed period, legal basis for review, holds and disposal process.
  3. Collection is kept to the minimum. Hamsu retains no identity video. The behaviour of the identity provider, the CDN and intermediaries is verified separately. Five years for confirmation evidence stays a proposal (D-327). No readable code is retained.
  4. Policy controls are configurable and previews change nothing. No destructive cleanup is enabled and no real data is deleted. No new real data is collected where safe handling and retention cannot be assured.
  5. The authenticated account gets a privacy section: view one's information and accepted documents; request a correction, a copy, account closure or deletion; follow the request through secure tickets. The requester's authority is verified before anything is disclosed. A request is not an automatic approval, disclosure or deletion.
- **Not decided here:** the retention periods and the final policy, which come to the owner and to legal review with the draft texts and the matrix.
- **Effect:** Approves the technical work; not yet implemented.

### D-351 — Finnotech as the second SMS provider
- **Date:** 2026-12-31
- **Status:** Confirmed
- **Approver:** Product owner
- **Decision:**
  1. SMS can be sent through Finnotech as a second provider. Magfa stays the default. Further providers only if needed.
  2. There is no automatic failover and no automatic resend.
  3. No live send before the SMS scope is confirmed active and the existing gates are met. Credentials only through the secure settings, never in the repository or chat.
- **Effect:** Extends D-171, which keeps both providers.
- **Amendment (2027-01-01):** item 2 is replaced by D-358.

### D-352 — One or two approvers is a setting of the Super Admin

- **Date:** 2026-12-31
- **Status:** Confirmed
- **Approver:** Product owner (statement of 2026-12-31, extended the same day)
- **Decision:**
  1. A second operator is not required. For the final approval of a company, the replacement of a representative, and the publication of legal texts and of notification texts, SMS included, the approval of the Super Admin alone is enough.
  2. The Super Admin decides for each process whether it takes one or two people. The default is one.
  3. Only the Super Admin may approve alone. An approval by anybody else always needs a second, different operator.
  4. Only the Super Admin changes the setting. Each change keeps its reason, author and time, and the server enforces it.
  5. A change of the setting decides nothing: decided cases stay, and an approval that waits is completed by a person.
  6. Unchanged: the policy for evidence of foreign persons (D-318), the confirmation of a disruption, and every other rule for two people. Legal review and the owner's approval of a text are still required before it is published.
- **Effect:** Amends D-341 item 2, D-345 item 4 (two accounts for the two stages) and, in D-347 item 4, the independent approval: they hold while two people are set, and for everybody but the Super Admin. Texts of notifications are delivered by `notification-service` in their own change, legal texts with their publication.
- **Amendment (2027-01-01):** item 6 is amended by D-356 for the evidence policy of foreign persons and the confirmation of a disruption.
- **Amendment (2027-01-01):** D-362 makes a narrow exception for the Iranian Test/Stage server with synthetic data.

### D-353 — No reserve invitation after the organizer did not confirm

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2027-01-01; reserve allocation under D-323)
- **Decision:**
  1. If an allocation is cancelled because the organizer did not confirm within the deadline, no reserve participant is invited for it.
  2. The affected quantity remains unallocated.
  3. Other valid allocations and transaction records are kept.
  4. Where mutual disclosure has not happened, no transaction is established and no transaction fee is charged.
- **Effect:** Approved, not yet implemented. Applies to D-323 cases in which the organizer did not confirm, whether the winner confirmed or not. A silent winner alone keeps the approved reallocation rules. Open: whether that quantity enters the automatic remainder of D-203 item 2; until the owner answers, this entry decides neither way.

### D-354 — Legal texts and privacy policy are prepared in full before approval

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2027-01-01; OD-124 and OD-127)
- **Decision:**
  1. Complete Persian and English texts are prepared: terms of use, identity verification consent, disclosures about processing by providers, and the privacy policy.
  2. The privacy policy covers the responsible company and its contact, data categories, purpose and scope, identity, SMS, e-mail and CDN providers, processing locations and disclosures, retention and deletion, user rights and requests, security and access restrictions.
  3. Each text is shown at its stage of the user journey, with versions, acceptance records and publication control.
  4. The complete texts go to the owner and to legal review. Technical work does not wait for that approval.
  5. An unapproved text is not published and authorizes no processing of real personal data.
  6. Company facts, provider commitments and contractual guarantees are never invented; what is missing is asked of the owner once.
- **Effect:** Adds to D-347 and D-350. No text is approved by this entry.
- **Amendment (2027-01-01):** D-362 makes a narrow exception for the Iranian Test/Stage server with synthetic data.

### D-355 — Proposed retention periods as the initial configurable policy

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2027-01-01; OD-127)
- **Decision:**
  1. Identity verification videos: not stored by Hamsu.
  2. Evidence of undertaking acceptance and transaction confirmation: 5 years.
  3. OTP operational records: 90 days, not counting required confirmation evidence. Readable codes are never kept.
  4. Expired or ended user sessions: 90 days. Notification history: 180 days. Support tickets: 24 months. Technical application logs: 30 days. Quarantined malicious files: 30 days.
  5. Audit records: 1 year online, then encrypted archive. Daily backups: 35 days. Monthly backups: 12 months.
  6. Identity, financial and commercial documents: as approved legal requirements set them.
  7. Periods are set in the Admin Panel without a code change or a release. Operational logs are kept apart from legally significant audit and transaction evidence; the minimum evidence of a confirmation is kept.
  8. Legal holds apply; records in a dispute or investigation are preserved. Backups and external providers are taken into account.
  9. New automatic deletion stays off until final legal approval and an explicit execution authorization. No existing real identity data is deleted. This entry authorizes no manual deletion of backups either.
- **Effect:** Approved as initial values, subject to final legal approval. Not yet implemented as one configurable policy; earlier implemented periods are unchanged.

### D-356 — The Super Admin may act alone on the foreign evidence policy and on disruptions

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2027-01-01; OD-096 and OD-103)
- **Decision:**
  1. The Super Admin alone may prepare, approve and publish a version of the evidence policy for foreign identities.
  2. The Super Admin alone may confirm a documented platform or SMS disruption.
  3. A two-person approval flow is configurable for delegated administrative roles for both operations. Only the Super Admin's two-person requirement is replaced, so a delegate still needs a second, different operator.
  4. Versions, effective dates, evidence, reasons and audit history are kept.
  5. Because of a disruption a deadline is extended only by the verified overlap with it. No arbitrary extension and no unsupported declaration. The reviewer's extension of D-323 item 3 is a different matter and is unchanged.
  6. No permission is granted by this decision.
- **Technical determination (MasterAgent):** ending the version in force takes one person who holds the approval key; it only closes approvals. Approving a version follows items 1 and 3.
- **Effect:** Approved, not yet implemented. Replaces the two-person requirement of D-318 item 2, D-325 item 1 and D-352 item 6 for these two operations when the Super Admin performs them. Conflict-of-interest rules and independent approval for other operations are unchanged. D-320 is unchanged. The naming of two people under D-318 is not needed for a policy of the Super Admin; approval of foreign identities still needs a published policy and D-320.

### D-357 — Management and operational reports are built while the figures are reviewed

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2027-01-01; OD-078)
- **Decision:**
  1. Reports cover registrations and accounts; individual and company verification; opportunities, tenders, auctions and competitions; offers, allocations and reserves; established transactions; platform fees, debts and overdue debts; invoices, payments and receipts; support tickets and response performance; system health, security, availability and incidents.
  2. They have date and status filters, charts, detail records and PDF and Excel export.
  3. One KPI definition document (calculation, source, period, filters) goes to the owner for review.
  4. The reporting infrastructure is built while that review runs.
- **Effect:** Approved, not yet implemented. Extends D-312. Creates no financial activation.

### D-358 — Automatic SMS failover only after a definite failure

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (directive of 2027-01-01; SMS providers)
- **Decision:**
  1. Magfa is the first provider and Finnotech the second. Choice, order and failover are set in the Admin Panel.
  2. Failover happens only after a definite failure of the first provider or a confirmed non-delivery that makes another send safe.
  3. A timeout with unknown result or an unknown delivery state is not a failure.
  4. No duplicate message, no second code and no needless charge. Validity, expiry, rate limits and security of codes are the same with both providers.
  5. Provider choice, delivery state, failure reason and failover result are recorded without codes or credentials.
  6. Finnotech is enabled as a live fallback only after service availability, contract and technical fit are verified. No paid service or expenditure is authorized.
- **Effect:** Approved, not yet implemented; nothing is switched on. Replaces D-351 item 2.

### D-359 — Contact verification is switched on for Test/Stage

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (statement of 2027-01-01 in the MasterAgent session: «بله، روشن شود»; relayed by MasterAgent)
- **Decision:**
  1. `CONTACT_VERIFICATION_ENABLED` is `true` on Test/Stage only. A real SMS with a verification code is sent to a team number that an administrator enters.
  2. E-mail sending and the malware scanner alerts stay off. Every other environment stays off.
- **Effect:** Amends D-178 (delivery of team-contact verification stays off) for Test/Stage only.

### D-361 — Permissions for the market and finance reports

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (answer to the coordinator's question of 2027-01-01, on the report reads of D-357)
- **Decision:**
  1. Four permissions are approved: `report_market:view`, `report_market:export`, `report_finance:view`, `report_finance:export`.
  2. They are for the Super Admin only, who holds them by D-189. No other holder is approved now and nothing is granted automatically.
  3. They go through the existing central authorization and registry (D-189 item 3). No service gets a role bypass.
  4. No existing export control is loosened, D-192 item 3 included.
- **Effect:** Approved, not yet implemented. Extends D-357. Creates no financial activation.

### D-362 — Synthetic end-to-end transaction on the Iranian Test/Stage server

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (answer to the coordinator's four questions of 2027-01-01, all four approved)
- **Scope:** the Iranian Test/Stage server only, synthetic data and listed test accounts only. No real user, money, obligation or provider call. Nothing here applies to any other environment.
- **Decision:**
  1. `opportunity:approve` and `opportunity:reject` are released for the Super Admin, for the decision on publishing a submitted opportunity only; their other uses (D-255, D-330) are not released by this entry. D-018 stands, and multi-factor authentication and audit stay. This releases, on this server, the closure recorded under D-191; D-345 already removed the linkage of an operator to a person as a software requirement.
  2. A listed synthetic account may receive a verification marked as a test, through the Super Admin review, with no provider call. It is shown as a test everywhere, is worth nothing once the switch is off and is no acceptance evidence for identity verification. This is an exception, for this server and these accounts only, to the rule that no identity is approved unverified (D-344 item 5) and that verification is never simulated as successful.
  3. Terms of use and privacy texts clearly labelled as test texts may be published there. This is an exception, for these test texts on this server only, to D-354 item 5 (an unapproved text is not published) and to the legal review required before publication by D-352 item 6. They approve no real text and authorize no processing of real personal data.
  4. Synthetic invoices and a synthetic payment through settlement are allowed there. This is an exception, for this server and synthetic records only, to D-213 item 3 (all financial activation switches stay off) and widens D-299 accordingly. A synthetic payment may be confirmed without receipt of funds, as an exception to `fees-invoices-payment.md` §1. D-213 item 4 is not met by this entry: real invoices, payments and obligations still need a separate activation approval. The invoice issuance control of D-205 stays a Super Admin command.
- **Not covered:** live SMS or e-mail, any provider call, notification switches, starting event consumers, Production and commercial activation.
- **Amendment (2027-01-01):** D-363 narrows "live SMS" and "any provider call" for one case only: the result-confirmation code of a listed test account, sent to one test number set by the Owner. Everything else in this line stands.
- **Effect:** Approved, not yet implemented or switched on. Amends, for this server only, D-191, D-213, D-299, D-352 and D-354.
- **Technical determination (MasterAgent, 2027-01-01), item 3:** the test texts are kept apart from the real ones. They are shown at registration to a test mailbox only, count only for accounts registered with them, and are never public. An account without such a registration is never asked for them.

### D-363 — Test result-confirmation codes by SMS to one test number; texts editable in the Admin Panel

- **Date:** 2027-01-01
- **Status:** Confirmed
- **Approver:** Product owner (confirmations of 2027-01-01, given in the coordinator's and Agent1's sessions and relayed by the coordinator; the entry holds no phone number, mail address or other personal data)
- **Scope:** the Iranian Test/Stage server only, listed test accounts only (D-362). Nothing here applies to any other environment.
- **Decision:**
  1. The result-confirmation code of a listed test account on that server is sent by SMS to one test number set by the Owner, and to no other number. No other live SMS is sent. The number is a secret: it is held in the settings file of the Stage host, and so in that host's recovery sets, and never in the repository. The send record keeps its last four digits only.
  2. At most 6 such messages in 24 hours, to that one number.
  3. Only this text is approved for it: «همسو: کد آزمایشی تأیید: {{code}} / این کد را به کسی ندهید.» It is a test text. The wording of the code message for real use is not approved.
  4. The tests do not wait for a confirmation of the SMS provider's tariff: the provider account is charged as needed. This says nothing about Shahkar or any other paid call.
  5. Every text shown or sent to users is editable in the Admin Panel. The proposed wordings are the defaults: the notices of steps 10 to 16 of the synthetic transaction in Persian and English (`invoice.issued`, `payment.confirmed`, `payment.withdrawn`, `fee.reminder`, `fee.overdue` and the `confirmation.*` notices), the standard reasons of a rejected payment receipt, and the text that tells a payer where the platform fee is paid, which has no default and shows nothing until it is entered.
- **What such a run shows:** the codes of both sides arrive on one phone. The run tests the path of the code; it does not prove who confirmed. D-291 is unchanged for real parties.
- **Owner's words:** on the texts, «متن پیامک تایید هستش.لطفا همه متن ها در ادمنی پنل قابل تنظیم باشه.برای پیش فرض اوکی هستش»; on the SMS route, «بله، همین است»; on the tariff, «متناسب با نیاز شارژ شده مگفا .تست ها رو پند این مورد نکن.سریعتر جلو برو».
- **Not covered:** any other live SMS or e-mail, any other recipient, real accounts, the wording of real messages, when reminders are sent, external sending of `payment.withdrawn` (D-179), notification switches in general, starting event consumers, Production and commercial activation.
- **Effect:** Approved, not yet switched on by this entry: it publishes no text and turns on no sending. Narrows, for item 1 only, the "Not covered" line of D-362. Item 5 approves default wordings and the requirement that texts are editable; it does not confirm the list of rejection reasons (D-300 item 4), which stays proposed.
