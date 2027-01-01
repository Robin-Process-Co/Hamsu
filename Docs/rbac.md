# Roles and Access Control

## 1. Purpose and Authority

This document is the authoritative owner of role definitions, permission assignments, authorization boundaries, and segregation-of-duties requirements.

It replaces the previous `rbac.md` in `Docs v2.0.zip`.

Other documents define the business conditions under which an authorized action may occur. They must reference this document for the identity of the authorized role rather than define competing permission assignments.

A permission does not override eligibility, ownership, workflow assignment, parameter locks, financial controls, identity masking, or lifecycle conditions.

### 1.1 Source Authority

Apply the source hierarchy defined in [documentation-governance.md](documentation-governance.md).

For this replacement:

- `Final v4.9.docx` is the primary business source.
- `Final v4.9.pdf` provides supporting evidence where readable extraction is available.
- `Docs v2.0.zip` is the documentation baseline.
- Loose uploaded Markdown files and `Downloads.zip` are not the regeneration baseline.
- `Appex1 v4.9.docx` does not independently establish human administrative permissions.

When a baseline permission conflicts with an explicit primary-source restriction, the primary-source restriction governs.

When the evidence does not establish a role assignment or delegation, the affected permission remains ungranted. This is an authorization restriction, not a claim that the associated business process has been fully specified.

### 1.2 Ownership Boundaries

Related documents retain the following responsibilities:

- [kyc-eligibility.md](kyc-eligibility.md): verification, representative authority, eligibility, and participation restrictions.
- [opportunity-publishing.md](opportunity-publishing.md): opportunity preparation, publication approval, publication, and parameter locks.
- [competition-rules.md](competition-rules.md): offer validity, withdrawal, scoring, ranking, allocation, and reserve rules.
- [state-machines.md](state-machines.md): permitted lifecycle transitions.
- [fx-rate-policy.md](fx-rate-policy.md): exchange-rate selection, fixing, availability, and correction rules.
- [fees-invoices-payment.md](fees-invoices-payment.md): tariffs, invoices, reconciliation, debt, and refunds.
- [commitment-contract-tracking.md](commitment-contract-tracking.md): commitments, identity-disclosure prerequisites, and main-contract tracking.
- [admin-panel.md](admin-panel.md): administrative interfaces and configuration mechanics.
- [notifications.md](notifications.md): communication triggers, recipients, and delivery behavior.
- [audit-log.md](audit-log.md): audit content, integrity, access recording, and retention.
- [architecture.md](architecture.md): technical enforcement, including Decisions D-054–D-060 Admin Panel isolation (separate domain, separate Admin DB, no main-application path to Admin, one-way Admin → main access, service-mediated writes, Admin IdP command auth).

A reference to a planned document identifies ownership; it does not assert that the document has already been approved.

**Decision D-054 / D-055 / D-056 / D-057 / D-058 / D-059 / D-060:** Holding a main-application organizer or participant session must not grant Admin Panel access. Administrative permissions apply only through the isolated Admin Panel identity path: separate domain/database (D-054), a **separate Admin Panel IdP/auth service** (D-055), Admin DB limited to auth/audit/config drafts with one-way publish to the main config store (D-057), **one-way Admin → main platform access** with **zero** main-app path into Admin DB (D-058), operational **writes only via main-platform admin command APIs / domain services** (D-059), and those APIs validating **Admin IdP operator tokens only** (main-app Keycloak rejected) with Admin RBAC mapping and operator audit (D-060). Final KYC approve/reject is the D-141 exception: the Admin backend checks `kyc:decide`, and identity does not map that permission. Main-app tokens are not accepted by the Admin Panel. Under Decision D-056, the same natural person must not hold both an active main-app trading identity (organizer/participant) and an Admin Panel IdP account (mutual exclusion).

## 2. Authorization Principles

### 2.1 Default Deny

An action is denied unless the actor has an explicit applicable permission.

The following do not establish authorization:

- A role's descriptive title.
- Access to an administrative screen.
- A service's responsibility for processing an operation.
- A notification addressed to an actor.
- A broad statement such as “full system access.”
- A permission on a different object or lifecycle.
- Possession of another role with a similar name.
- A Main-user access ceiling or design cell in [access-policy-management.md](access-policy-management.md) (Decision D-138). That baseline is not activated and does not add, rename, or imply a permission key. A role grant, a domain constraint, and a future ceiling remain separate checks. Main-user policy cannot change Admin privileges.

### 2.2 Required Authorization Context

An authorization decision must consider the applicable:

- Authenticated actor or automated principal.
- Assigned role and approved permission scope.
- Affected account, entity, opportunity, offer, allocation, or financial record.
- Ownership or authorized-representative relationship.
- Workflow assignment.
- Current lifecycle state.
- Eligibility and conflict-of-interest conditions.
- Parameter locks.
- Identity-disclosure restrictions.
- Approval and segregation-of-duties requirements.

Not every action uses every condition. The relevant domain document identifies the conditions required for that action.

### 2.3 Role Combination

Roles do not form an implicit hierarchy.

In particular:

- `super_admin` does not automatically inherit `admin`.
- `finance` does not automatically inherit `admin`.
- `admin` does not become an organizer or participant merely because the account is administrative.
- A custom role does not inherit permissions merely because its name resembles an existing role.

Where an account has multiple approved roles, each action must be evaluated in its applicable role and resource context.

Combining roles must not bypass self-approval restrictions, identity controls, locked parameters, or automated decision ownership.

### 2.4 Permission Labels

Action names in this document are semantic authorization requirements, not newly prescribed API scopes or database identifiers.

The existing identifier `opportunity:cancel` is addressed in Section 8. It must not be interpreted as an unrestricted cancellation capability.

## 3. Canonical Business Roles

The primary source defines five business-role categories:

- `participant`
- `organizer`
- `approver`
- `admin`
- `system`

The singular identifier `approver` corresponds to the primary source's “Approvers” category.

These categories establish business responsibilities. Additional operational roles are defined separately and do not silently replace them.

### 3.1 `participant`

A verified buyer or seller permitted to participate in the relevant opportunity.

Within the applicable account and opportunity scope, this role may:

- View permitted opportunities.
- Submit offers.
- Amend its own offers where permitted.
- View its own submissions and permitted ranking information.
- Exercise withdrawal rights under the announced competition rules.
- Execute applicable participant commitments.
- Upload payment evidence when it is a winner or an eligible reserve participant and the financial workflow permits submission.
- View their **current fee tier** on their dashboard when the global Tiered model is active (Decision D-029); read-only visibility of their own tier only.
- Use participant-facing support channels.

This role may not:

- Approve publication.
- Edit another participant's offer.
- Confirm receipt of funds.
- Cancel an opportunity.
- Determine rank, winners, or reserve order.
- Read the administrative Audit Log.
- Obtain masked counterparty identity through participation access.

Auction participants are prospective buyers. Tender participants are prospective suppliers or sellers.

### 3.2 `organizer`

The issuing party for an opportunity.

Within its opportunity scope, this role may:

- Create opportunities.
- Prepare and edit opportunity information while the relevant fields remain editable.
- Specify `Qcap`, base price, `Wp`, `Wq`, proposed duration, and initial conditions within approved product policies.
- Specify pricing currency, main-contract settlement basis, and the applicable FX policy for an opportunity where required.
- View permitted opportunity progress, ranking information, and authorized analytics.
- View their **current fee tier** on their dashboard when the global Tiered model is active (Decision D-029); this is read-only visibility of their own tier, not permission to alter tariff configuration.
- Cancel their own opportunity in `Draft` without penalty (Decision D-024).
- Directly self-cancel their own opportunity in `Published` / `Active` under Decision D-024 (recorded reason; penalty and threshold consequences apply).
- Upload payment evidence where the applicable financial workflow requires it.
- Perform organizer-side commitment and contract-tracking actions.
- Use organizer-facing support channels.

This role may not:

- Approve its own opportunity for publication (Decision D-018).
- Exceed the organizer daily publication limit (Decisions D-020 / D-051; documented default **5** per platform calendar day, Admin-overridable).
- Create or publish new opportunities while the organizer account is in `Under Review` under Decision D-024.
- Confirm payment evidence.
- Change locked parameters through ordinary editing.
- Submit participant offers in the same organizer capacity.
- Select winners manually.
- Read the administrative Audit Log.
- Clear their own `Under Review` lockout.

Opportunity-level selection of an approved FX policy is distinct from modifying that policy's sources, formula, or governance.

### 3.3 `approver`

A person or role assigned to an opportunity-publication approval workflow.

This role may review the assigned publication record and approve or reject publication according to that workflow.

It does not independently grant:

- General opportunity browsing.
- Ranking access.
- Opportunity creation or editing.
- Financial confirmation.
- KYC final approval.
- Cancellation.
- Audit Log access.

Access to the information necessary for an assigned review must remain distinct from general access to opportunities and confidential records.

The primary source permits publication workflows involving an automated approval mechanism. This does not authorize unrestricted automated publication; the approved workflow must define its conditions.

The default for opportunity publication is one independent approver (Decision D-218). No fixed count applies beyond that default: the count is Super Admin configuration (D-200).

### 3.4 `admin`

The primary-source administrative authority.

Subject to workflow, scope, and segregation-of-duties controls, this role may:

- View permitted opportunities and ranking information.
- Approve or reject publication.
- Manage approved system-level parameters.
- Configure reference-rate administration and approved FX settings.
- Configure tariffs and permitted competition settings.
- Review documented exceptional requests.

**Decision D-071:** Holding built-in `admin` does **not** by itself grant Audit Log view/search/export. Those capabilities require explicit `audit:view` / `audit:export` grants (day-one default holder is `super_admin` only).

**Decision D-075:** Holding built-in `admin` does **not** by itself grant administrative opportunity cancel/suspend. That requires an explicit `opportunity:cancel` grant (day-one default holder is `super_admin` only). Organizer self-cancel remains Decision D-024 and does not use this permission.

This role may not, by itself:

- Create an organizer's opportunity.
- Submit or amend participant offers.
- Upload payment evidence as a transacting party.
- Finally confirm payment evidence unless the `admin` account has been explicitly granted that permission under Section 6.8 and Decision D-005.
- Replace the organizer's ordinary assignment of `Qcap`, base price, `Wp`, or `Wq`.
- Choose rank, winners, or reserves manually.
- Bypass identity-disclosure conditions.
- Treat an administrative correction as permission to overwrite history.

Built-in payment-confirmation holders under Decision D-005 are `super_admin` and `finance`. The `admin` role does not receive that permission merely by holding `admin`.

The primary source distinguishes administrative configuration from organizer-assigned opportunity values. Administrative access must preserve that distinction.

### 3.5 `system`

The automated processing engine, not a human administrative account.

Within approved executable rules, it performs:

- Scheduling.
- Conditional extensions.
- Validation and evaluation processing.
- Score calculation.
- Ranking.
- Conditional winner selection.
- Allocation processing.
- Reserve determination and rule-governed reserve processing.

Automated processing must remain attributable and auditable.

The `system` role does not authorize a human to invoke arbitrary outcomes, edit a score, select a preferred winner, or alter reserve order.

## 4. Operational and Governance Roles

These identifiers appear in the baseline documentation. Their retained capabilities are bounded by the primary-source business roles and restrictions.

### 4.1 `super_admin`

The platform-governance role.

**Decision D-130 — Singleton Super Admin (Admin identity system):** After initial provisioning, the separate Admin identity system has **exactly one** Super Admin account. Creating a second Super Admin account or promoting another account to Super Admin is prohibited and must be rejected **server-side**. Repeated bootstrap must not create duplicates. Bootstrap and first-login setup journey (development credentials, mandatory password change, verified TOTP enrollment, and setup access gating) are owned by [`user-stories/super-admin.md`](user-stories/super-admin.md). Completing that setup does not expand permissions beyond this role’s approved grants and does not bypass workflow restrictions.

**Decision D-131 — Server-operated recovery:** An authorized server operator may reset **access** for the existing singleton Super Admin (temporary credential + forced re-setup). This does not approve creating/promoting another Super Admin, delete-and-recreate, or broader succession/identity-transfer. Self-service recovery and account replacement remain OPEN.

Baseline responsibilities include:

- Administrative account management.
- Custom-role administration.
- System-governance configuration.
- Management of approved operational access.

“Full access” is not an exemption from authorization controls.

Under Decision D-005, `super_admin` may finally confirm payment evidence when acting with that permission (see Section 6.8). Custom-role administration may also grant or revoke that permission for other roles through the admin panel.

**Decision D-071:** At initial deployment / day one, built-in `super_admin` is the **only** role with **default** Audit Log `audit:view` and `audit:export`. `super_admin` configures custom administrative roles and assignable permissions (including those audit permissions) via the Admin Panel RBAC workspace. Role-to-permission mapping changes and permission assignments to administrative users are themselves recorded in the Audit Log.

**Decision D-075:** At initial deployment / day one, built-in `super_admin` is the **only** role with **default** administrative `opportunity:cancel` (and suspend-equivalent administrative authority where modeled as the same or companion permission). Built-in `admin` and custom roles receive administrative cancel/suspend only via explicit grant. Organizer self-cancel remains Decision D-024 and does not require `opportunity:cancel`.

**Decision D-076:** At initial deployment / day one, built-in `super_admin` is the **only** role with **default** final KYC/eligibility decide via `kyc:decide`. Built-in `admin` and custom roles receive it only via explicit grant.

**Decision D-078:** `super_admin` holding **`fx:resolve_hold`** resolves FX financial holds; may pin/unpin the fallback rate (`lock_rate` / `is_pinned`) and confirm manual fallback values under `fx-rate-policy.md`.

**Decision D-079:** Day-one default holder of organizer **`Under Review` clearance** is `super_admin` via **`organizer:clear_under_review`**. Built-in `admin` and custom roles receive clearance only through an explicit grant. Clearance requires mandatory justification and audit; does not auto-reset the cumulative self-cancel counter. Decoupled from `kyc:decide`. Legacy generic “admin clears hold/lock” wording means `super_admin` by default unless an explicit grant exists.

**Decision D-081:** Day-one exclusive holder of **`organizer:reset_self_cancel_count`** is `super_admin`. Decoupled from clearance; reset does not clear `Under Review`. See Section 15 Permission Catalog.

**Decision D-129:** Day-one holder of the Admin Panel **SMTP connection-settings and credential-replacement** capability (Decision D-128) is built-in **`super_admin`**. Through the Admin Panel **permissions settings** page, `super_admin` may explicitly grant that capability (`smtp:manage`) to another authorized administrative user without assigning the full `super_admin` role. Holding the SMTP-management capability does **not** by itself authorize further delegation of that capability or administration of other users’ permissions. See the gateway/SMTP subsection and Section 15 Permission Catalog key **`smtp:manage`**.

**Decision D-133:** Day-one holder of the Admin Panel **registration verification-email delivery report** view capability is built-in **`super_admin`**. Through the Admin Panel **permissions settings** / permission-management page, `super_admin` may explicitly grant **`registration_email_delivery:view`** to another authorized administrative user without assigning the full `super_admin` role. This permission is **orthogonal** to `smtp:manage`: neither implies the other. See Section 15.

**Decision D-142:** Day-one holder of the Admin Panel read-only users directory is built-in **`super_admin`** via **`identity:users:view`**. Day-one holder of the read-only organizations directory is built-in **`super_admin`** via **`identity:organizations:view`**. The two keys are independently grantable through the existing permissions settings page. Neither key is granted by role title, and neither implies the other, `kyc:decide`, `audit:view`, `finnotech:manage`, or grant administration. See Section 15.

This role alone does not establish authority to:

- Override allocation results.
- View unrestricted identity documents.
- Retroactively rewrite already-invoiced fee FX (Decision D-034).

Where an operation requires `admin` or another explicit permission, the account must have that authority approved and assigned. The existence of `super_admin` does not prove every other assignment.

Emergency-override references in the baseline do not create a general bypass permission.

### 4.2 `finance`

The financial-operations role.

Its supported operational responsibilities include:

- Reviewing payment evidence.
- Performing reconciliation work.
- Finally confirming payment evidence under Decision D-005 and Section 6.8.
- Reviewing applicable invoices and financial ledgers.
- Preparing financial findings and tariff changes.
- Performing assigned financial administration within an approved scope.

Under Decision D-005, `finance` may finally confirm payment evidence. Reconciliation work remains distinguishable from final confirmation as a separate action: a reconciliation finding is not itself final confirmation until the authorized confirmation action is recorded.

The baseline's broad grants for tariff approval, FX administration, and electronic-signature integration do not establish unrestricted authority over those functions.

Final administrative changes require the applicable permission. Integration configuration does not grant access to every contract, identity document, or signature-provider secret.

### 4.3 `executive_bi`

A read-only analytics and monitoring role.

It may access approved dashboards, operational reports, and analytical projections, including permitted opportunity and ranking views where those views are explicitly authorized.

This role does not authorize:

- Modification of source records.
- Workflow approval.
- Payment confirmation.
- Unrestricted identity-document access.
- Administrative Audit Log access.
- Disclosure of fields excluded from its reporting projection.

Reporting access is not equivalent to access to every underlying transaction or identity record.

### 4.4 `operator`

An operational onboarding and support role.

Within assigned queues, it may:

- Perform preliminary verification checks.
- Inspect the documents necessary for those checks.
- Request missing information.
- Route support tickets.
- Carry out approved operational communication tasks.

Preliminary review does not constitute final verification approval.

Final KYC approval requires an explicit workflow and role assignment. Neither the title `operator` nor a publication assignment to `approver` establishes that authority.

Communication-template administration must have an explicit scope. It does not imply access to gateway credentials or unrestricted changes to notification triggers.

### 4.5 `chat_support` and `ticket_system`

Support identifiers retained from the baseline.

Their scope covers assigned communications, inquiries, and support tickets.

They do not authorize:

- Unrestricted identity-document access.
- Premature counterparty-identity disclosure.
- Access to confidential pre-closing bid amounts.
- Financial confirmation.
- Opportunity cancellation.
- Administrative overrides.
- Audit Log access.

Competition closure does not automatically grant access to identity or bid data previously restricted.

Whether `ticket_system` is implemented as a human role or an automated integration identity must be specified in the architecture. The identifier alone does not grant both forms of access.

### 4.6 `custom_role_creation`

A role-administration capability or component, not an independently authorized business actor.

It is operated through approved `super_admin` governance access.

Custom roles must use explicit permissions and scopes. Creating a role does not activate unspecified permissions or override primary-source restrictions.

Role creation must not be used to bypass the unresolved delegation controls described in this document.

## 5. Identifier Reconciliation

### 5.1 `admin` and `super_admin`

These identifiers are distinct.

- `admin` represents the primary-source administrative business authority.
- `super_admin` represents baseline platform-governance responsibilities.

The former baseline notation `super_admin/admin` is not retained as an authorization category.

Each protected action must identify its actual required authority.

### 5.2 `financial_admin` and `finance` (Decision D-090)

The PRD uses `financial_admin`; the baseline RBAC uses `finance`.

**Decision D-090:** `finance` is the **canonical** financial-operations identifier. `financial_admin` is a **legacy synonym** (display/migration label) for built-in `finance`. Documentation and account migrations that say `financial_admin` map to **`finance` capabilities**. This mapping does **not** invent extra `payment:confirm` grants: built-in `finance` and `super_admin` already hold `payment:confirm` under Decision D-005 / Section 15; custom roles still need an **explicit** `payment:confirm` grant and must not receive confirmation solely because a legacy `financial_admin` label appeared.

### 5.3 `auditor` and Other Audit Labels (Decision D-071)

**Decision D-071 — Audit Log access:**

- **Day-one default:** only built-in `super_admin` has Audit Log view, search, and export.
- Built-in role labels referenced in documentation (including `admin` and any auditor-profile templates) remain available as **baseline templates**; they do **not** receive blanket unmanaged audit-data access.
- Non-`super_admin` accounts receive Audit Log capabilities **only** when explicitly granted:
  - `audit:view` — read and search logs
  - `audit:export` — export log records (CSV/JSON as named in D-071; see also `audit-log.md` report formats)
- Grants are need-to-know, configured/revocable in the Admin Panel RBAC workspace, and themselves audited.
- `auditor` (or similar labels) is **not** a synonym for `admin` and does **not** grant audit access unless the role/user actually holds `audit:view` / `audit:export`.
- Participants, organizers, `finance`, `executive_bi`, `operator`, and support roles do not receive audit access by title alone.

### 5.4 Generic Labels

Labels such as “support,” “manager,” “financial unit,” and “authorized administrator” are descriptive unless mapped to an approved role and permission scope.

They must not be accepted as independent authorization identifiers.

## 6. Core Action Assignments

The following assignments replace the conflicting baseline access matrix.

Permissions listed here remain subject to the conditions in Sections 2–5.

### 6.1 View Permitted Opportunities

Established business-role access:

- `participant`
- `organizer`
- `admin`

Additional baseline access is limited to approved read projections for `executive_bi` and assigned operational views for support personnel.

`approver` receives its assigned review record, not unrestricted opportunity browsing.

### 6.2 Create an Opportunity

Authorized business role: `organizer`.

Administrative roles do not create an opportunity in the organizer's name merely by holding administrative access.

### 6.3 Approve or Reject Publication

Authorized business roles:

- `admin`
- `approver`

The actor must satisfy the configured workflow and conflict-of-interest controls.

An organizer may not approve its own opportunity by switching to another role on the same account (Decision D-018).

### 6.4 Submit or Amend an Offer

Authorized business role: `participant`.

The permission applies to the participant's own offer and remains subject to competition validity and timing rules.

Amendment does not include withdrawal, cancellation, invalidation, or post-selection renegotiation.

### 6.5 View Ranking Information

Established business-role access:

- `participant`
- `organizer`
- `admin`

`executive_bi` may receive an approved read-only ranking projection.

Identity masking and field restrictions remain effective.

### 6.6 Cancel or Suspend an Opportunity

**Decision D-075:**

- **Organizer self-cancel** of own opportunity: Decision D-024 (does not require `opportunity:cancel`).
- **Administrative cancel/suspend:** day-one default holder is `super_admin` via `opportunity:cancel` (and suspend-equivalent if separate). Built-in `admin` and custom roles need an **explicit** grant.
- The action requires the applicable reason, workflow, lifecycle conditions, history preservation, and audit.
- An organizer’s mere request is not administrative cancellation authority over others’ opportunities.

### 6.7 Upload Payment Evidence

Established business-role access:

- `participant`, when a winner or eligible reserve participant under the applicable financial workflow.
- `organizer`, where the applicable financial workflow permits submission.

Upload access is tied to the relevant financial record. It does not establish who owes a fee or allow arbitrary uploads against another party's obligation.

Administrative roles do not upload a party's evidence solely through administrative authority.

### 6.8 Finally Confirm Payment Evidence

**Decision D-005 (2026-12-03):** Final confirmation of payment evidence is not hardcoded to a single static role.

Permission model:

- Final payment-evidence confirmation is an explicit assignable permission.
- The built-in roles `super_admin` and `finance` hold that permission.
- The admin panel may define custom roles and grant or revoke this permission dynamically through role-based access control.
- Possession of a similar role title, access to a finance screen, or performance of reconciliation work does not by itself grant confirmation when the permission is absent.
- Organizers and participants cannot confirm their own payments. Role assignment does not remove that segregation-of-duties restriction.

Final confirmation requires reconciliation against actual receipt of funds in the official account. Uploading a receipt is not confirmation. A reconciliation finding is not confirmation until the authorized confirmation action is recorded and attributed to an actor who holds this permission.

### 6.9 Configure Fees, Steps, and Administrative Timing Rules

Established business authority: `admin`.

Organizer selection of an opportunity duration within approved policies is distinct from administration of the permitted timing rules.

Likewise, financial preparation of a tariff change is distinct from authorization to activate it.

### 6.10 Assign Opportunity `Qcap`, Base Price, `Wp`, and `Wq`

Authorized business role: `organizer`.

Administrative configuration of permitted policies or available settings does not authorize ordinary editing of the organizer's selected values.

Applicable parameter locks remain binding.

### 6.11 Determine Scores, Rank, Winners, and Reserves

Authorized execution principal: `system`.

No human role receives a direct outcome-selection permission.

An authorized correction must follow its domain workflow; it does not authorize manual replacement of the calculated result.

### 6.12 Read / search / export the Audit Log

**Decision D-071:**

- **Default day-one holder:** `super_admin` (`audit:view` and `audit:export`).
- Any other administrative user or role (including built-in `admin` or auditor templates) requires an **explicit** `audit:view` and/or `audit:export` grant via Admin Panel RBAC.
- Export requires `audit:export`. View/search requires `audit:view`.
- Permission-assignment and role-mapping changes for these grants are themselves audited.

### 6.13 Use Support Channels

- `participant` and `organizer` may use their user-facing channels.
- `operator`, `chat_support`, and `ticket_system` may handle assigned communications.
- `super_admin` may administer support access within its governance scope.

Support access does not grant access to unrelated records or protected business actions.

## 7. Financial Segregation of Duties

Uploading evidence, reconciling it, and finally confirming receipt are distinct actions.

The following restrictions apply:

- A participant or organizer may not confirm its own payment.
- Role assignment, including `super_admin`, `finance`, or a custom role with confirmation permission, does not remove that self-confirmation prohibition.
- Uploading a receipt is not proof of payment.
- A reconciliation finding is not final confirmation.
- Final confirmation must be attributable to an actor who holds the Section 6.8 permission at the time of confirmation.
- Financial confirmation must not be treated as publication approval, allocation finalization, or contract completion.
- Decision D-005 does not create a universal two-person approval requirement for payment confirmation. Dual control is not required unless a later approved rule adds it.

Under Decisions D-031 and D-032, platform-executed refund approval and discretionary debt waiver are **out of MVP**. Payment-confirmation authority (Decision D-005) clears debt only through **full settlement** confirmation. Pre-confirmation correction of obvious invoice calculation errors (Decision D-032) requires a recorded reason and audit and is not a waiver permission. Release of debt-based eligibility restrictions follows confirmed full settlement, not a separate waiver grant.

## 8. Cancellation, Withdrawal, and Exceptions

### 8.1 Opportunity Cancellation

**Decision D-024** grants the owning organizer direct self-cancellation of their own opportunity in `Draft` (zero penalty) and in `Published` / `Active` (with or without valid offers), subject to recorded reason, immediate participant notices, negative penalty score, and threshold-`X` `Under Review` lockout for post-publication self-cancels.

**Decision D-079 — `Under Review` clearance:** Day-one default clearance authority is `super_admin` via **`organizer:clear_under_review`**. Built-in `admin` and custom roles clear only with an explicit grant (decoupled from `kyc:decide`). Clearance requires a mandatory Admin Panel justification and an immutable Audit Log entry (`actor_id`, `target_organizer_id`, timestamp, justification). Clearance restores operational status to active but **does not** automatically reset the historical cumulative self-cancellation counter.

**Decision D-081 — Counter reset:** Separate permission **`organizer:reset_self_cancel_count`** (day-one exclusive: `super_admin`). Decoupled from clearance: holding either permission does not grant the other; reset does not clear `Under Review`; clearance does not reset the counter. Reset requires mandatory justification and audit event **`organizer.counter_reset`** (actor, target organizer, previous count, new count `0`, justification, timestamp). Catalog maintenance: Section 15.

**Decision D-075:** Administrative cancellation or suspension defaults to `super_admin` on day one via `opportunity:cancel` (grantable to `admin`/custom roles). Baseline “`super_admin`-only” wording is reconciled as the **day-one default**, not a permanent ban on grants. Decision D-024 organizer self-cancel remains separate and does **not** require `opportunity:cancel`.

Possession of the `opportunity:cancel` identifier without an approved Admin Panel grant/scope is insufficient. Grant and revoke of this permission are themselves audited.

### 8.2 Changes After a Valid Offer

After a valid offer:

- Essential terms cannot be unlocked or rewritten through ordinary editing; serious-event processes remain required for term changes.
- **Decision D-024:** Organizer direct self-cancellation of the opportunity remains permitted; it does not require a separate admin exception approval for that organizer-initiated cancel path. Recorded reason, immediate notices, penalty score, audit trail, and threshold counting still apply.
- Administrative (non-organizer) cancellation after a valid offer continues to require authorized administrative authority, recorded reason, preservation of history, and the required audit record.

### 8.3 Participant Withdrawal

A participant's withdrawal within the announced permitted window is governed by [competition-rules.md](competition-rules.md).

Outside that window, documented exceptional invalidation requires administrative review and a recorded reason.

After provisional selection, the selected allocation and any nonperformance consequences follow their own workflows.

### 8.4 Manual Outcome Changes

Administrative review of an exception does not authorize:

- Hand-picking a winner.
- Reordering reserves.
- Editing a score to produce a preferred rank.
- Automatically replacing a winner because a fee remains unpaid.

Any resulting recalculation or reserve processing must follow the authoritative competition, financial, and lifecycle rules.

## 9. Parameter and FX Administration

### 9.1 Opportunity-Level Selection

Under Decision D-016, the organizer specifies the opportunity's:

- **Transaction currency** within admin-permitted currencies (used for bidding, competition, and principal settlement).
- Competition parameters permitted by the product policies.

The organizer does not receive permission to configure system-wide FX sources, formulas, aggregation, fallback, or rounding used for platform-fee conversion to `IRR`.

### 9.2 Different Lock Points

Confirmed lock points include:

- Opportunity transaction currency locks after publication (Decision D-016 / `opportunity-publishing.md`).
- Divisible-allocation conditions and other mutable published opportunity/competition parameters lock at `Active` / competition start with configuration-version binding (Decision D-069 / `competition-rules.md` §3.3–3.4 / `opportunity-publishing.md`).

**Historical (superseded):** “Divisible-allocation conditions lock after the first valid offer” as a current requirement is superseded by D-069.

This document does not impose one universal lock event on every parameter category beyond those decisions.

An administrative role does not automatically bypass a lock.

### 9.3 FX Governance

Ordinary FX source/aggregation/fallback configuration remains Admin Panel–governed under `fx-rate-policy.md` and Decisions D-016 / D-036 / D-037.

**Decision D-078:** FX financial-hold resolution requires `super_admin` with **`fx:resolve_hold`**. The resolved rate is stamped as the competition-end valuation rate without rewriting the competition-end timestamp. Fallback baseline day-one default **3,000,000 IRR**; auto-updates to mean of connected sources unless pinned (`lock_rate` / `is_pinned`).

Fixed-rate correction (Section 6 of the FX owner) remains a separate approved correction workflow under Decision D-034 (no retroactive invoice rewrite).

No role may use an outage as an unrestricted permission to:

- Substitute a later market rate while rewriting the competition-end valuation timestamp.
- Overwrite an original fixed-rate record for already-invoiced fees.
- Invent an aggregation method outside configured Average/Min/Max.
- Bypass Decision D-034.

Business behavior remains owned by [fx-rate-policy.md](fx-rate-policy.md).

## 10. Identity, KYC, and Representative Access

### 10.1 Party-Facing Views

Public, competition, and ranking views must preserve the applicable identity masking, including use of `anonymous_alias`.

Opportunity access and ranking access do not authorize access to:

- Counterparty identity documents.
- Contact information.
- Internal account identifiers that defeat masking.
- Unrelated financial or support records.

### 10.2 Administrative and Operational Access

Access to identity information must follow the actual task and approved scope.

In particular:

- `operator` may inspect documents necessary for assigned preliminary checks.
- `executive_bi` does not receive unrestricted identity documents.
- Support roles do not receive unrestricted identity documents.
- Financial access does not imply unrestricted KYC access.
- Administrative titles do not justify exposing identity in public responses.

### 10.3 Final KYC Approval (Decision D-076)

**Decision D-076:**

- **Day-one default** holder of final KYC / eligibility **approve or reject** is built-in `super_admin` via permission **`kyc:decide`**.
- Built-in `admin` and custom roles receive final decide only through an **explicit** `kyc:decide` grant in the Admin Panel RBAC workspace.
- Actors without `kyc:decide` may prepare/queue/request documents (e.g. `operator` preliminary review) but **must not** finalize approve/reject.
- A publication `approver` is **not** automatically a KYC approver.
- Grant/revoke of `kyc:decide` is itself audited.
- **Decision D-141:** The Admin backend checks this permission on each final approve/reject against current Admin RBAC. `identity-service` does not. The caller credential is the Admin IdP client `hamsu-admin-kyc-command`, not the operator token.
- **Decision D-144:** Queue access, preliminary review (request missing information), and final decision are three separate capabilities. Amended 2026-12-21: queue access is **`kyc:queue:view`** and preliminary review is **`kyc:preliminary:review`** (Section 15). Day-one holder of both is the singleton `super_admin`; each is independently grantable. `kyc:decide` does not imply queue access or preliminary review, and neither implies `kyc:decide`. Any of the three keys opens a case detail.

### 10.4 Company Representatives

A company acts through its verified authorized representative under [kyc-eligibility.md](kyc-eligibility.md).

The primary source specifies one authorized representative per company in v1.

Representative authority must be effective before representative actions are accepted. Representative replacement is not accomplished merely by changing a role label.

### 10.5 Identity Disclosure

Under Decision D-288 (replacing the conditions of D-017), identity disclosure follows confirmed results and final allocation, is made by the platform to that allocation's parties only, and establishes the transaction; no signature, fee posting or fee collection is required. A debt inside its 72-hour payment period is outstanding but not overdue and bars nothing; a debt unpaid after that period is overdue and bars new activity as organizer and as participant until every overdue debt of that actor is settled, even if debts not yet due remain (Decision D-289). (Exception, approved, not yet implemented: D-268 and D-273, a fee whose payment deadline is paused.)

Publication approval, ranking, provisional selection, invoice issuance, competition closure, or receipt upload alone does not authorize disclosure.

Automated disclosure processing may execute only after those Decision D-017 prerequisites are satisfied.

## 11. Commitments, Reserves, and Restrictions

### 11.1 Commitments and Contract Tracking

Participant and organizer actions are limited to their applicable party records and verified representative authority.

Tracking a main contract does not make an administrator a contracting party.

The evidence does not establish every human approval or dispute-resolution permission in commitment processing. Unassigned approval actions remain unavailable.

### 11.2 Reserve Processing

The `system` executes approved reserve rules subject to **Decision D-039** (global automatic successive invitation; Decision D-007 superseded for MVP).

Reserve invitation, acceptance, quantity reservation, and finalized allocation are distinct actions.

No operational role receives an unrestricted “replace winner” permission.

**Decision D-039:**

- After provisional reservation release or Decision D-038 deadline expiry, the system automatically invites the next eligible highest-ranked backup/reserve without human approval and without a blocked-until-configured wait.
- Reserve invitation is a platform-wide operational policy, not a per-opportunity creation setting.
- This does not authorize hand-picking winners, reordering reserves outside the competition rules, or bypassing allocation feasibility.

### 11.3 Behavioral and Financial Restrictions

The following are separate authorities:

- Record an event or evidence.
- Review alleged conduct.
- Assign a behavioral score.
- Approve a penalty.
- Activate or release a participation restriction.
- Record debt posting (Decision D-017).
- Confirm debt clearance via full settlement only (Decisions D-005 / D-032); no MVP waiver path.
- Pre-confirmation invoice calculation-error correction under Decision D-032 (not a waiver).

The baseline's administrative-panel references do not establish a complete assignment for all these actions. A proposed Reputation Restricted ceiling or a proposed administrative-restriction ceiling in [access-policy-management.md](access-policy-management.md) §10.4 does not complete this assignment, add a permission key, or create a default grant.

They must not be bundled into general user-management access. Unassigned decision permissions remain denied.

## 12. Custom Roles and Access Administration

`super_admin` may administer custom roles within the approved permission model.

Under **Decision D-129**, that same Admin Panel **permissions settings** / custom-role administration path is how `super_admin` explicitly grants the D-128 SMTP-management capability to another authorized administrative user without assigning the full `super_admin` role. A recipient of only the SMTP-management capability does not thereby gain custom-role administration or the right to grant that capability onward.

Custom-role administration must preserve:

- Default deny.
- Explicit action and resource scope.
- Segregation of duties.
- Identity restrictions.
- Automated ownership of scoring and allocation.
- Parameter locks.
- Required exception workflows.
- Auditability of role and permission changes.

A custom role cannot legitimize a permission that has no approved business authority.

The evidence does not establish an unrestricted self-assignment or privilege-escalation right. Role-management access must not be interpreted as permission to bypass the controls governing the action being assigned.

Existing accounts using conflicting legacy identifiers require reviewed mappings before migration. Renaming a role must not silently expand access.

### 12.1 Roles configured in the Panel (Decisions D-189, D-190; roles approved, not implemented)

Implemented in code, in force with the release that contains it: the registry of keys and the inherent rights of the Super Admin. Roles are not built; until they are, permissions of other operators are granted one by one.

**Super Admin.** Holds every permission that is approved and registered, without a grant or a role. This is computed from the catalog and is not a wildcard: an unknown, unregistered or proposed key is refused. The exclusion of `super_admin` in D-149 and D-154 is superseded by D-189; for everyone else those decisions stay. The authority cannot be given, limited or removed by role management. It opens no exception to MFA, D-056, D-165, D-018 or a switched-off function. Approving its own work is open to it in every approved administrative configuration and content module (D-199, §12.2) and nowhere else.

**Roles.** A role is a name, a description and a set of approved permissions. Its identifier never changes. The code knows no role name. A role that was ever assigned is deactivated, never deleted.

**Effective permissions** of an operator are the union of the active roles and the active direct grants. Each right shows every source it comes from. Ending one source leaves the others.

**Before a change** the screen shows the present and the proposed roles and rights, what is gained and lost, for whom, and conflicts between duties. The server computes this and refuses to save if the state changed in between.

**Effect.** Every request resolves the rights again from the database. No session, cache or token carries them. If they cannot be resolved, the request is refused.

**Conflicts between duties** are shown as a warning. They do not replace the check at the operation, which always compares persons, not roles.

**Audit.** Each change records actor, target, state before and after, time, effective change, outcome and the reason where one is required. The panel's database identity can add audit records and cannot change or delete them.

**Order of work.** (1) Safe grant interface. (2) Audit that cannot be changed, with a separate database identity. (3) One registry for all keys. (4) Super Admin resolution of D-189 and approval workflow of §12.2; after this the first publication needs no second person. (5) Role tables and resolver. (6) Role API with preview. (7) Screens. (8) Operator accounts linked to a real person; only then do roles have users.

### 12.2 Approval workflows (Decisions D-193, D-199, D-200; approved, partly implemented)

One shared component of the Admin backend carries the approvals of every module (TD-010). It extends the draft and approval mechanism of configuration (D-153). It covers platform configuration, catalog configuration and templates, message templates, support policies, SLA and undertaking definitions. The service that owns the content checks the stated author, approvals and workflow version again at publication. Until this is released, each module keeps its present rule. Implemented so far for platform configuration: the rule for the Super Admin below. Configurable workflows for other administrators are not built.

- **Super Admin:** writes, approves and publishes alone in all these modules, always. The audit and the version show "self-approved" and never "independently approved".
- **Others:** the workflow in force says whether an independent approval is needed, which roles give it and who publishes. Until the Super Admin sets one, independent approval is needed (TD-007). Holding several roles does not avoid it.
- **Workflow versions** are never changed or deleted. Only the Super Admin creates one; the audit records it.
- **A pending draft** is judged by the workflow in force at the moment of publication. An approval that no longer satisfies it does not count. Finished publications stay as they are.
- **Unchanged:** validation, preview of values and effect, a new sign-in confirmation for sensitive operations, versions, history and rollback by a new version.
- **Publication of an opportunity** uses the same component with a workflow of its own (D-200, D-218). It is a commercial approval, not an administrative self-approval: the organizer never approves, one person counts once, and a material change voids the approvals given.
- **Outside this rule:** payments and corrections, KYC and KYB, trading, D-056, D-165, D-018, confidential data, competitions, security-sensitive operations and every activation switch.

## 13. Enforcement and Audit

Authorization must be enforced at the service processing the action, not only through interface visibility or gateway checks.

Enforcement must cover:

- Individual record access.
- State-changing operations.
- Review and approval endpoints.
- Background execution.
- Reports and exports.
- Identity-disclosure responses.
- Administrative and integration interfaces.

An export is not exempt from the field and identity restrictions of the underlying read permission.

Administrative actions, approval decisions, financial confirmations, role changes, rate changes, exceptions, and protected audit reads must follow [audit-log.md](audit-log.md).

Audit access is read-only. Neither audit access nor platform governance authorizes rewriting or deleting audit history.

Audit append operations performed by services do not grant those services or their operators unrestricted Audit Log read access.

## 14. Source Traceability and Verification Limits

### 14.1 Primary-Source References

- `Final v4.9.docx`, pages 2–3: actor and authorized-representative terminology, including the v1 company-representative model.
- `Final v4.9.docx`, page 4: permitted withdrawal and documented exceptional invalidation.
- `Final v4.9.docx`, page 5: organizer specification of currency, settlement basis, and FX policy; publication locks; rate availability; configurable competition parameters.
- `Final v4.9.docx`, page 12: conditional allocation, quantity minima, reserve handling, and independent financial and contractual lifecycles.
- `Final v4.9.docx`, pages 13–14: business-role definitions and the role-action matrix.
- `Final v4.9.docx`, page 14: identity masking, reconciliation before final payment confirmation, and administrative Audit Log access.
- `Final v4.9.docx`, page 15: documented exceptions and authorized administrative review.
- `Final v4.9.pdf`, page 15: supporting extraction of the continued role-action matrix and related controls.

DOCX and PDF page numbering differs. These references identify the specific file and location rather than treating their page numbers as interchangeable.

### 14.2 Baseline References

All references below identify official members of `Docs v2.0.zip`:

- `rbac.md`, lines 1–108: baseline roles, matrix, custom-role administration, and access principles.
- `prd-mvp.md`, lines 26–47: conflicting administrative, financial, audit, and cancellation identifiers.
- `admin-panel.md`, lines 15–53 and 85–128: operational roles, administrative modules, exception controls, and conflicting claimed defaults.
- `opportunity-publishing.md`, lines 54–65, 160–169, 202–219, and 251–289: publication review, cancellation, exception processing, and role-dependent actions.
- `fees-invoices-payment.md`, lines 13–14, 43–54, and 72–80: financial confirmation, debt, and incomplete financial workflows.
- `fx-rate-policy.md`, lines 1–66: conflicting organizer restrictions, administrative FX grants, and correction requirements.
- `kyc-eligibility.md`, lines 172–192 and 237–295: representative replacement, operational review, and workflow-dependent approval.
- `commitment-contract-tracking.md`, lines 18–65: commitments, reserves, identity disclosure, and contract tracking.
- `notifications.md`, lines 30–66: communication administration and designated operational roles.
- `audit-log.md`, lines 56–60: audit access and conflicting cancellation statements.
- `architecture.md`, lines 113–118 and 134–138: audit content, service-level authorization, masking, and financial segregation.

Extraction-generated collision aliases are not source-document identifiers.

### 14.3 Limits of Verification

This replacement resolves the baseline's direct conflicts by preserving the primary-source business authorities and separating them from operational role names.

The available evidence did not establish:

- ~~Automatic inheritance between `admin`, `super_admin`, and `finance`.~~ **`financial_admin`→`finance` synonym settled by Decision D-090; no automatic inheritance of `super_admin` powers to `admin`/`finance`.**
- ~~A complete additional-auditor delegation.~~ **Resolved by Decision D-071:** day-one `super_admin` default; others need explicit `audit:view` / `audit:export`.
- ~~A complete final-KYC-approval assignment.~~ **Resolved by Decision D-076:** day-one `super_admin` default for `kyc:decide`; others need explicit grant.
- ~~Any further non-organizer cancellation delegation beyond Decision D-024 organizer self-cancel and existing explicit admin grants.~~ **Resolved by Decision D-075:** day-one `super_admin` default for `opportunity:cancel`; others need explicit grant.
- Every emergency-FX approval sequence.
- Every human approval assignment for refunds, restrictions, commitments, or reserve exceptions.

These limitations are addressed in their relevant sections through explicit non-grant of the affected permission. They must not be represented as approved workflows or implemented through permissive assumptions.

The mathematical objects in `Appex1 v4.9.docx` were not verified. No scoring formula or numerical example is reproduced or approved by this RBAC document.

## 15. Permission Catalog (Decision D-081)

**Decision D-081** requires this section to remain the **authoritative RBAC permissions catalog**. A separate `permissions-reference.md` is **not** introduced (official filenames remain under Decision D-002); this section is the mandated catalog. When a new granular permission is confirmed, update this catalog in the same change set.

Each entry records: exact key, description/scope, day-one default and grantability, linked actions/prerequisites, and mandatory audit event types.

**Effective-permission validation (2026-12-23, TASK 13F; owner-required security correction, no new decision).** The Admin plane authorizes only from a code allowlist that follows this catalog: the registry `admin/src/lib/permission-registry.ts`, one row per key, applied by `admin/src/lib/admin-rbac.ts`. A document never authorizes anything at runtime, and neither does a key's presence in the database. This correction implements the existing decisions and amends none of them.

Five facts are kept apart for every key:

1. **Approved permission:** the key is in this catalog.
2. **Inherent rights:** the singleton `super_admin` holds every delegable and restricted key without a grant (D-189). Nobody else holds a key without a grant. "Day-one default" in the entries below says who held a key at first.
3. **Eligibility for explicit delegation:** whether the key's decision allows an explicit, authorized and audited grant to other Admin roles.
4. **Operational grant/revoke interface:** whether the Admin permissions page can grant the key today. A delegable key without an interface is not non-grantable; its grant workflow has simply not been built.
5. **Effective active grant:** an unrevoked grant row for a delegable key.

Every identifier falls into exactly one category:

| Category | Keys | Effective |
|---|---|---|
| Delegable | `catalog:view`, `catalog:manage`, `catalog:publish`, `opportunity_document:review` (D-149), `config:view`, `config:manage`, `config:approve`, `config:publish` (D-154), `legal_text:view`, `legal_text:manage`, `legal_text:publish` (D-347), `kyc:evidence_policy:prepare`, `kyc:evidence_policy:approve` (D-318, D-356), `smtp:manage`, `finnotech:manage`, `registration_email_delivery:view`, `identity:users:view`, `identity:organizations:view`, `kyc:queue:view`, `kyc:preliminary:review`, `kyc:decide` (D-076) (grant interface available); `audit:view` and `audit:export` (D-071), `opportunity:cancel` (D-075), `opportunity:review` (D-191), `competition:monitor` (D-192), `result_confirmation:view`, `result_confirmation:review`, `result_confirmation:extend` (D-323), `organizer:clear_under_review`, `organizer:reset_self_cancel_count` (D-081), `payment:confirm` (D-005), `invoice:view` (D-185), `system_monitoring:view` (D-206; the malware scan page) (no grant interface yet); 11 of the 12 `communications:*` and `support:*` keys (D-173; `communications:delivery_retry` is awaiting; grant interface only where `COMMUNICATION_GRANTS_ENABLED=true`) | For `super_admin`, or through an active explicit grant |
| Restricted | `fx:resolve_hold`: the singleton `super_admin` only (D-078) | For the singleton only; never through a grant |
| Awaiting | Approved names whose function is not released: `communications:delivery_retry` (D-173, no approved retry policy), `opportunity:approve`, `opportunity:reject` (D-191; released on the Iranian Test/Stage server only by D-362 item 1, see §15 note below); for `super_admin` only, never delegable: `system_monitoring:configure` (D-206), `system:maintenance` (D-204), `financial:invoice_issuance` (D-205) | Never, until the function is released |
| Disabled | `offer:invalidate` (D-192) | Never, `super_admin` included |
| Proposed | None on this revision | Never |
| Reserved | Role titles (`super_admin`, `admin`) and wildcard forms | Never |
| Not registered | Names settled by a decision that the registry does not hold yet, such as `invoice:export` and `sms_provider:manage`. Each enters it with its function | Never |
| Unknown | Anything else, including misspelled or malformed stored values | Never |

- A permission check for a key that is not approved is refused before any lookup.
- Organizer self-cancellation (D-024) is not an Admin permission and needs no Admin key. `opportunity:cancel`, `organizer:clear_under_review` and `organizer:reset_self_cancel_count` do not imply one another.
- The only authorized operational grant and revoke path is the audited Admin grant service. Writing grant rows directly into the database is not an authorized grant mechanism.
- Stored rows that grant nothing are not deleted or rewritten. Each is recorded once per Admin process as `admin.permission.grant_ineffective` (status `denied`), with the grant id and category only; the stored text is not copied into the audit trail.
- The permissions page marks such rows as not applied, and they can be revoked through the audited revoke path.
- The grant service accepts a change only from the Admin Panel's own origin, and grants only to an account that the Admin identity provider confirms and reports as enabled. An account holds at most one active grant of a key; revoking it ends every active row of that key for the account. A refused change by an operator who has completed setup is recorded with status `denied` and its reason.
- The singleton restriction, explicit audited grants, no self-grant, and Super-Admin-only grant administration are unchanged. For anyone but the Super Admin (D-189), no key becomes effective without a grant.
- **Open grant workflows (owner input needed, not settled here):**
  - The grant and revoke interface for `audit:view`, `audit:export`, `opportunity:cancel`, `organizer:clear_under_review`, `organizer:reset_self_cancel_count`, `payment:confirm`, `invoice:view` and `system_monitoring:view`.
  - The `finance` day-one default of `payment:confirm`; the Admin plane has no `finance` role model yet. contract-service has internal reads that require `invoice:view` and internal commands that require `payment:confirm` (`Docs/proposals/payment-receipt-routes.md`); they grant nothing. The Admin screens for them (`Docs/admin-menu.md` §3.4.1, §3.4.2) are built and closed while their clients are set up on no host. The Super Admin holds the keys by Decision D-189; no other holder exists, and no seed, migration or default grants one.
- A test checks that every registered key is named in this section. This is supplementary consistency evidence, not the authorization source.

### Legal texts (Decisions D-347 and D-352)

Three independent keys for the terms, the privacy policy and the consent texts. No role holds one by default except the `super_admin` (D-189); everybody else needs a grant from the permissions page. The Admin backend checks the key of each operation and identity-service checks the stated key again.

| Key | Allows | Does not allow |
|---|---|---|
| `legal_text:view` | Read published versions, drafts, their history and counts of acceptances | Any change; seeing who accepted |
| `legal_text:manage` | Write and submit drafts | Publishing |
| `legal_text:publish` | Publish or return a submitted draft, with the references to the owner's approval and the legal review | Publishing a draft that the same account wrote a revision of or submitted; the `super_admin` may, while the approval mode is one (D-352). A test text of Test/Stage is published by the `super_admin` only (D-362); ending registration there follows this key |

Audit: `admin.legal.*`, one record for each operation and refusal. Where two accounts are required, the system does not prove that they belong to two people.

### Evidence policy for foreign parties (Decisions D-318 and D-356)

Two independent keys. No role holds one by default except the `super_admin` (D-189), and none is granted by their registration. Either key also allows reading every version with its history. The Admin backend checks the key of each operation and identity-service checks the stated key again.

| Key | Allows | Does not allow |
|---|---|---|
| `kyc:evidence_policy:prepare` | Record the next version as a draft | Approving |
| `kyc:evidence_policy:approve` | Put the newest draft in force; end the version in force with a reason | Approving a version that the same account prepared; the `super_admin` may, while the approval mode of `evidence_policy` is one (D-356) |

An approved version decides which documents a reviewer may accept. It opens no review queue, approves nobody and permits no trading. Audit: `admin.evidence_policy.*`, one record for each operation and refusal.

### Communications and support keys (Decision D-173)

Approved by the owner on 2026-12-24, all delegable. **No role holds any of them by default.** For `super_admin` this is superseded by D-189: it holds them through the central registry (`permission-registry.ts`); no other role gets them automatically. The permissions page lists them only where `COMMUNICATION_GRANTS_ENABLED=true`, which stays unset until acceptance (D-178 amendment, 2026-12-25). Because a self-grant is refused and only the Super Admin grants, they can be held only by separate operator accounts once operator management exists. Approval grants nothing and activates nothing. The service checks the key of each operation through the D-161 operator token; until that verifier is bound, every operation is refused.

| Key | Allows | Does not allow |
|---|---|---|
| `communications:view` | Read incidents, the Admin alert feed, templates, channel routes; masked contacts | Any change |
| `communications:recipients_manage` | Contacts, groups, membership, contact activation | Routes, templates, reading full contact values |
| `communications:templates_manage` | Create and edit draft templates | Activation |
| `communications:templates_publish` | Activate a draft written by another operator | Editing it |
| `communications:channels_manage` | Event-to-group-and-channel routes | Provider credentials |
| `communications:delivery_view` | Delivery records and attempts | Retry |
| `communications:delivery_retry` | Audited manual retry under an approved retry policy (none yet) | Retry of an `unknown` outcome without authoritative reconciliation |
| `support:view` | Read tickets assigned to the operator or in a queue the operator serves | All tickets, identity documents, marketplace attachments |
| `support:handle` | Reply, internal notes, status of those tickets | Assigning others, any business decision |
| `support:assign` | Assign and reassign tickets (number and status only for unassigned ones) | Reading or replying |
| `support:manage` | Categories, priorities, queues, working calendar and response targets | Ticket content outside `support:view` |
| `support:reports_view` | Aggregate reports without message content | Ticket content |

Ticket and organization access is checked on every request, independently of the key. A shared trading party (D-172) gives no access to another representative's tickets, messages or notifications.

### `audit:view`

- **Description:** Read and search the administrative Audit Log.
- **Day-one default:** `super_admin`. **Grantable** to `admin`/custom roles via Admin Panel RBAC (Decision D-071).
- **Prerequisites:** Admin Panel IdP session; D-054–D-060 isolation.
- **Audit:** Protected audit reads; permission grant/revoke audited.

### `audit:export`

- **Description:** Export Audit Log records (CSV/JSON per D-071; PDF/Excel per `audit-log.md` for holders).
- **Day-one default:** `super_admin`. **Grantable** (Decision D-071).
- **Prerequisites:** Typically paired with `audit:view`; export alone does not expand field rights beyond viewer rules.
- **Audit:** Export actions and permission grant/revoke audited.

### `opportunity:cancel`

- **Description:** Administrative (non-organizer) cancel/suspend of opportunities.
- **Day-one default:** `super_admin`. **Grantable** (Decision D-075). Does **not** cover organizer self-cancel (D-024).
- **Prerequisites:** Recorded reason; lifecycle guards; history preservation.
- **Audit:** Cancel/suspend path distinguished from organizer self-cancel; grant/revoke audited.

### `payment:confirm`

- **Description:** Final confirmation of payment evidence after reconciliation (Decision D-005). Canonical key for the assignable confirmation permission.
- **Day-one default holders:** `super_admin` and `finance`. **Grantable** to custom roles; `admin` does not hold by title alone.
- **Prerequisites:** Reconciliation against actual funds; actor cannot confirm own payment.
- **Audit:** Confirmation action audited; grant/revoke audited.

### `invoice:view`

- **Description:** Read of fee invoices and of the payment evidence recorded for them in the Admin plane: receipts with their review record and file, and for one invoice its number, amount, status and deadline, its payment confirmations by position and time (no identifier, reason, evidence or operator), and whether that record agrees with the invoice at its owner. Approved by name in Decision D-185 item 4 and registered without grants.
- **Day-one default:** none. The Super Admin holds it by Decision D-189; granted to nobody by seed, migration or default.
- **Prerequisites:** none. It confirms nothing: the review of a receipt and the confirmation of a payment need `payment:confirm`.
- **Audit:** The service writes one log line for each authorized read (operator, session, client). The Admin backend stores an audit record of every read of payment evidence before it shows anything, and shows nothing when that record cannot be stored (`Docs/proposals/payment-receipt-routes.md`); grant/revoke audited.

### `kyc:decide`

- **Description:** Final KYC/eligibility approve or reject (including representative-change and foreign-path finals).
- **Day-one default:** `super_admin`. **Grantable** (Decision D-076), on the permissions page since the owner's answer of 2026-12-30; granted to nobody automatically. Publication `approver` is not included by title.
- **Prerequisites:** Required verification evidence present; prepare/queue without this permission is non-final.
- **Audit:** Decide outcome + reason; grant/revoke audited.

### `fx:resolve_hold`

- **Description:** Resolve FX financial hold; pin/unpin fallback (`lock_rate` / `is_pinned`); confirm manual fallback values under Decision D-078.
- **Day-one default:** `super_admin` (as stated in D-078).
- **Prerequisites:** Hold or fallback administration context; competition-end timestamp immutable; D-034 no retroactive invoice rewrite.
- **Audit:** Hold resolution, pin toggles, manual values audited.

### `organizer:clear_under_review`

- **Description:** Clear organizer `Under Review` lockout (Decisions D-024 / D-049 / D-079).
- **Day-one default:** `super_admin`. **Grantable** to `admin`/custom roles. **Decoupled** from `kyc:decide` and from `organizer:reset_self_cancel_count`.
- **Prerequisites:** Mandatory Admin Panel justification.
- **Audit:** Immutable entry with `actor_id`, `target_organizer_id`, timestamp, justification. Does **not** auto-reset self-cancel counter.

### `organizer:reset_self_cancel_count`

- **Description:** Explicitly reset an organizer’s cumulative post-publication self-cancellation counter to **0** (Decision D-081).
- **Day-one default:** `super_admin` **only** (exclusive day-one). **Grantable** only via explicit later grant of this distinct permission; **decoupled** from `organizer:clear_under_review` (neither implies the other).
- **Prerequisites:** Mandatory Admin Panel justification. Reset does **not** implicitly clear `Under Review`.
- **Audit:** Emit immutable event **`organizer.counter_reset`** with actor id, target organizer id, previous count, new count `0`, justification, timestamp.

### `smtp:manage` — SMTP connection settings and credential replacement (Decisions D-128 / D-129)

- **Description:** Manage outbound SMTP connection settings and replace SMTP credentials through the separate Admin Panel (D-128). Secret values are never returned on read; password replacement is write-only. Does not authorize registration OTP payload access, registration email delivery-report viewing (`registration_email_delivery:view`), or Admin verification/resend of registration challenges.
- **Day-one default:** `super_admin` only (Decision **D-129**).
- **Grantable:** Yes — `super_admin` explicitly grants via the Admin Panel permissions settings / custom-role permission-assignment model (D-129 / Section 12). Does **not** require assigning full `super_admin` to the recipient. Does **not** auto-grant to `admin`, `operator`, `finance`, support roles, or template administrators by title.
- **Delegation:** Holding this capability does **not** by itself grant permission to grant/revoke it for others or to administer other users’ permissions; those remain role/permission-administration authorities.
- **Exact catalog key:** **`smtp:manage`**.
- **Prerequisites:** Admin Panel IdP session; D-054–D-060 isolation; secrets remain in the approved secret store (D-122 / `architecture.md` §8.4).
- **Audit:** Permission grant/revoke; non-secret settings changes; credential-replacement outcome (no secret values).
- **Deferred / not implied:** dual-control, safe test-send destinations, rollback UX, TLS field catalog beyond documented non-secret settings (`admin-panel.md` §10). Does **not** imply `registration_email_delivery:view` (**D-133**).

### `finnotech:manage` — Finnotech client credentials (Decision D-139)

- **Description:** Manage Finnotech client ID, caller national ID, the approved sandbox or production host, individual service enablement switches, write-only client-secret, access-token and refresh-token replacement (D-139 amendment 2026-12-21), the authentication mode, token validity checks, Vault version history and rollback, and the approved sender and optional template configuration recorded by Decision D-140. Does not authorize KYC approval, SMS challenge verification, production enablement, or reading stored secrets.
- **Day-one default:** `super_admin` only.
- **Grantable:** Yes, through the existing permissions settings, without assigning full `super_admin`. Not implied by `smtp:manage`, `kyc:decide`, `registration_email_delivery:view`, or a role title.
- **Exact catalog key:** **`finnotech:manage`**.
- **Audit:** Grant and revoke; settings changes without secret, token, or national-ID values.
- **Not implied:** a token check is not Shahkar, SMS, or video entitlement. Decision D-140 records the request fields. A service toggle still does not call a service that is not configured, and it does not approve an applicant. Provider selection is not credential provisioning, contracted-scope confirmation, service enablement, sandbox verification, production approval, or operational verification.

### `registration_email_delivery:view` — Registration verification-email delivery report (Decision D-133)

- **Description:** View the Admin Panel report of **registration verification-email delivery attempts**. Authorized fields: delivery-attempt **status**, **timestamp**, **full recipient email address**, and **sanitized delivery error**. Does **not** authorize SMTP configuration or secret management (`smtp:manage`). Does **not** authorize Admin manual email verification, OTP resend, or exposure of OTP/token/message-body/SMTP-secret material.
- **Day-one default:** `super_admin` only (Decision **D-133**).
- **Grantable:** Yes — `super_admin` explicitly grants via the Admin Panel **permission-management** / permissions settings page (Section 12 model). Does **not** require assigning full `super_admin`. Does **not** auto-grant to `admin`, `operator`, `finance`, support roles, template administrators, or holders of `smtp:manage` by title or by SMTP capability alone.
- **Delegation:** Holding this capability does **not** by itself grant permission to grant/revoke it for others or to administer other users’ permissions.
- **Exact catalog key:** **`registration_email_delivery:view`**.
- **Prerequisites:** Admin Panel IdP session; D-054–D-060 isolation.
- **Data restrictions:** Never expose or store for display OTP values, verification tokens, message bodies, SMTP credentials, or other connection secrets in report UI, details, search, exports, API responses, or error messages. Delivery error text must be sanitized to remove credentials, tokens, and other secrets.
- **Semantics:** Delivery success means only that the delivery process reported success; it does **not** establish email verification. Verification occurs only after the user submits the correct OTP and the system accepts it (`user-registration-authentication.md`).
- **Retention:** **180 days** from each attempt’s original `attempted_at` (automatic deletion; views/status updates do not extend retention). See `operations-runbooks.md` / identity cleanup job.
- **OPEN / not implied:** export behavior; advanced search/filter; delivery-provider guarantees; broader non-registration dispatch monitoring; per-row view audit.

### `identity:users:view` — Read-only Admin users directory (Decision D-142)

- **Description:** View the Admin Panel read-only directory and detail workspace for existing `user_account` rows, including `iranian_individual`, `non_iranian_individual`, and `legal_entity_operator`. An operator account is not an organization, verified representative, or established authority. Does **not** authorize organization-directory reads (`identity:organizations:view`), KYC decide (`kyc:decide`), Admin audit-log search (`audit:view`), Finnotech credential management, grant administration, mutation, export, or hard-delete.
- **Day-one default:** `super_admin` only (Decision **D-142**).
- **Grantable:** Yes — `super_admin` explicitly grants via the Admin Panel permission-management page. Does **not** require assigning full `super_admin`. Does **not** auto-grant by role title.
- **Exact catalog key:** **`identity:users:view`**.
- **Prerequisites:** Admin Panel IdP session; D-054–D-060 isolation; D-058 controlled identity reads.
- **Audit:** List access, detail access, and unauthorized attempts. Audit payloads must not contain raw search values, national IDs, passport numbers, mobile numbers, credentials, or document contents.

### `identity:organizations:view` — Read-only Admin organizations directory (Decision D-142)

- **Description:** View the Admin Panel read-only directory and detail workspace for legal entities (`organization_id`). Organization-directory permission alone may expose the associated registering-operator identifier and masked email as a minimal cross-reference. Full operator account details require `identity:users:view`. Does **not** authorize the users directory, KYC decide, Admin audit-log search, Finnotech credential management, grant administration, mutation, export, or hard-delete. Company registration does not imply KYB approval.
- **Day-one default:** `super_admin` only (Decision **D-142**).
- **Grantable:** Yes — independently of `identity:users:view`, through the existing permission-management page, without assigning full `super_admin`.
- **Exact catalog key:** **`identity:organizations:view`**.
- **Prerequisites:** Admin Panel IdP session; D-054–D-060 isolation; D-058 controlled identity reads.
- **Audit:** List access, detail access, and unauthorized attempts, without sensitive identifier values.

### `kyc:queue:view` — KYC/KYB review queues and case workspace (Decision D-144 amendment)

- **Description:** View `/identity/kyc/queues` and open case detail, checks, typed provider evidence, and decision history for reviewable kinds (`iranian_individual_kyc`, `company_kyb`, `ceo_kyc`, `authority`). Does **not** authorize preliminary review, final decide, Finnotech settings, or grant administration.
- **Day-one default:** `super_admin` (singleton), explicit.
- **Grantable:** Yes — through the existing permission-management page, without assigning full `super_admin`.
- **Exact catalog key:** **`kyc:queue:view`**.
- **Audit:** Queue and case views and unauthorized attempts, without sensitive identifier values.

### `kyc:preliminary:review` — Request missing information (Decision D-144 amendment)

- **Description:** Return a case `under_review` to the applicant as `correction_required` with a reason shown to the applicant. Not a final decision. Applied through the D-141 internal command channel; identity records the key as the authorization basis. May open the case being reviewed. Does **not** authorize the queue listing or final decide.
- **Day-one default:** `super_admin` (singleton), explicit.
- **Grantable:** Yes — independently of `kyc:queue:view` and `kyc:decide`.
- **Exact catalog key:** **`kyc:preliminary:review`**.
- **Audit:** One identity `verification_decision_audit` row and one Admin audit row per action; denials audited.

### Support scopes required by registration/authentication (Decisions D-124, D-191)

`user-registration-authentication.md` §12 requires **explicit** authorization boundaries distinct from mere queue access or a generic support role.

**Decision D-124:** For **account email change** and **incomplete-registration deactivation**, retain **only** the capability boundaries already listed below. Exact Permission Catalog **keys** remain **OPEN** pending a separate Decision Log entry. Do **not** invent permission-key names and do **not** infer Phase 3 / implementation authorization from this subsection. Decisions D-118–D-123 are unchanged. This decision does not clear the documentation gate or authorize Phase 3 coding (D-092).

**Decision D-191** settles the names, which are not registered yet: `kyc:decide` for non-Iranian identity, `kyc:foreign_mobile:decide`, `identity:account_email:replace` and `identity:registration:deactivate`. Their **capability boundaries**:

- Review/approve **non-Iranian identity** (scoped; final decide remains compatible with `kyc:decide` unless a later decision splits scopes).
- Review/approve **non-Iranian mobile** (independent of identity approval).
- **Replace account email** on the same account after identity re-verification, security review, uniqueness, and new-email verification.
- **Deactivate incomplete registration** only when every Section 10 condition in `user-registration-authentication.md` is satisfied.

Possession of a general support role, ticket access, or document view does **not** authorize these finals. Delegation and completed operations remain auditable.

### Gateway / SMTP credential management (capability boundary — Decisions D-128 / D-129; key `smtp:manage`)

**Decision D-128** (`admin-panel.md` Communications; `notifications.md` §9): manage outbound SMTP connection settings and replace SMTP credentials via the Admin Panel.

**Decision D-129 — day-one holder and grantability:**

- **Day-one holder** of the SMTP-management capability (`smtp:manage`): built-in **`super_admin`**.
- Through the Admin Panel **permissions settings** page, `super_admin` may **explicitly grant** this capability to another authorized administrative user.
- Granting must **not** require assigning the full `super_admin` role to the recipient.
- **Distinguish two authorities:** (1) permission to **manage** SMTP connection settings and **replace** credentials (the D-128 capability / `smtp:manage`); (2) permission to **grant or revoke** that capability for others, which remains with documented **role/permission administration** (day-one: `super_admin` under Section 12 / Admin Panel RBAC workspace). Receiving (1) does **not**, by itself, grant (2) or authorize administering other users’ permissions.
- Other roles do **not** receive the SMTP-management capability automatically from titles or from access to notification templates, support tools, or other administrative functions.

**Boundary:**

- Requires the explicit catalog permission **`smtp:manage`**, distinct from template editing, generic `operator` / support roles, and ordinary configuration publish rights.
- Does **not** imply unrestricted notification-policy access, registration OTP payload access, or **`registration_email_delivery:view`** (**D-133**).
- Granting uses the **established** custom-role and permission-assignment model (Section 12); do not invent a separate per-user permission table or competing authorization architecture.
- Stored SMTP **passwords** must not be readable by `super_admin` or by delegated capability holders. Credential replacement is **write-only** for secret values. Non-secret connection settings may be displayed per `admin-panel.md` / owning Docs; do not treat all connection fields as write-only.
- Access grants, revocations, non-secret settings changes, and credential-replacement outcomes are audited without secret values (`audit-log.md`).

### Registration email delivery report (capability boundary — Decision D-133; key `registration_email_delivery:view`)

**Decision D-133** (`admin-menu.md` §2.5; `admin-panel.md` Communications; `notifications.md` §9): authorized administrators may view registration verification-email **delivery** attempts in the Admin Panel.

**Day-one holder and grantability:**

- **Day-one holder:** built-in **`super_admin`**.
- Through the Admin Panel **permission-management** page, `super_admin` may **explicitly grant** `registration_email_delivery:view` to another authorized administrative user without assigning full `super_admin`.
- **Orthogonal to SMTP:** `registration_email_delivery:view` does **not** grant `smtp:manage` or secret management; `smtp:manage` does **not** grant `registration_email_delivery:view`.
- Other roles do **not** receive this capability from titles, template access, support tools, or SMTP management alone.

**Boundary:**

- Authorized display fields: status, timestamp, full recipient email, sanitized delivery error.
- Never OTP, verification tokens, message bodies, SMTP credentials, or connection secrets in report surfaces, search, exports, APIs, or errors.
- Delivery process success ≠ email verification; verification requires accepted OTP in the main application.
- Retention: **180-day** automatic deletion from original attempt timestamp (**D-133**).
- Export, advanced filtering, provider guarantees, and per-row view audit remain **OPEN**.

### Operational configuration permissions (Decisions D-153, D-154)

| Permission Catalog key | Capability boundary |
|---|---|
| `config:view` | Read the settings registry, published values, drafts, published versions, the configuration audit history and consumer synchronization status |
| `config:manage` | Create, edit, submit and withdraw configuration drafts |
| `config:approve` | Approve or reject a configuration draft written by someone else; the Super Admin also an own one (D-193) |
| `config:publish` | Publish approved drafts as a new configuration version |

**Decision D-154:** the four keys are catalogued and independent; no key implies another. The Super Admin holds them without a grant (D-189); any other operator needs an explicit, audited grant (§12.1). **Decision D-153:** an operator who created or edited a draft cannot approve or reject it, whatever keys that operator holds, and an approval is void once the draft is edited. **Decision D-193** lets the Super Admin write, approve and publish platform configuration alone (implemented) and replaces the fixed rule for others by a workflow that only the Super Admin sets (not implemented; §12.2).

The Super Admin approves and publishes their own draft alone (D-193 item 1, D-199). `config-service` accepts that only with the role in the verified operator token together with the statement of the Admin backend, and only when the approver publishes in person. The version and the audit then say `self`, otherwise `independent`. Nobody else approves a draft that they wrote or edited (TD-007).

Whether the publisher must differ from the authors and approvers is part of the workflow that the Super Admin sets (D-193).

### Marketplace catalog and document permissions (Decisions D-124, D-146, D-148, D-149, D-150)

The capability boundaries below exist in `opportunity-service` as internal Admin commands. Each command is refused for every caller who does not hold its key.

| Internal command | Capability boundary | Permission Catalog key (D-149) |
|---|---|---|
| `catalog.read` | View the product catalog, templates, their versions and the catalog audit history | `catalog:view` |
| `catalog.manage` | Create and edit categories, products, units, packaging types, delivery bases and draft templates | `catalog:manage` |
| `catalog.publish_template` | Publish a draft specification template | `catalog:publish` |
| `document.review` | List an opportunity's organizer documents, open the clean ones, approve or reject them; participant evidence is not found | `opportunity_document:review` |
| `opportunity.review` | Read the list, the approval queue and one opportunity with its history; decides nothing | `opportunity:review` (D-191) |
| `competition.view` | Read active competitions: status, time, whether offers are taken and how many are active. No party, alias, price, rank, allocation or invoice, and no closed competition | `competition:monitor` (D-192) |

**Decision D-149:** the four keys above are catalogued and independent. The Super Admin holds them without a grant (D-189); any other operator needs an explicit, audited grant (§12.1). Roles are made in the Panel (D-190). **Decision D-150:** an operator who created or edited a draft template version cannot publish that version, even when holding both `catalog:manage` and `catalog:publish`. **Decision D-199** (approved, not implemented) lifts this for the Super Admin and makes it part of the workflow for others (§12.2).

Settled by D-191 and D-192. The names are registered as awaiting or disabled and refused for everyone, with the one exception of D-362 stated below:

- `opportunity:approve` and `opportunity:reject` stay closed (D-191). One exception, Decision D-362 item 1: on the Iranian Test/Stage server the Super Admin may decide on publishing a submitted opportunity. In `opportunity-service` the two commands are accepted only when `HAMSU_APP_ENV` is exactly `stage` and `STAGE_OPPORTUNITY_REVIEW_ENABLED` is exactly `true` (the service does not start with the setting on anywhere else; only the stage file sets it to `true`, and the release check refuses it while either marketplace consumer is off), only with the `super_admin` realm role in the verified operator token, and only for an opportunity whose creating account identity reports as a listed synthetic test account acting for its organizer; no answer from identity is a refusal. D-018 stands. The Admin backend checks the same two settings and the Super Admin itself before it forwards either command (`admin/src/lib/stage-review.ts`); the keys stay awaiting, and a stored grant of them counts nowhere. Nothing is granted to anyone, and the other uses of `opportunity:approve` (D-255, D-330) are not released.
- Reading dead letters and replaying one (`operations-runbooks.md` §3.4) has no permission key: the Super Admin alone, proven by the `super_admin` realm role in the verified operator token, and nobody can be granted it.
- `offer:invalidate`: disabled for everyone, the Super Admin included, also after registration, until its rules are approved.
- Participant evidence is separate from organizer-document review. No administrator has access; it would need a policy of its own.

No configuration value can make them usable (TASK 14N removed the environment lookup that the isolated bench had used); they become usable only when the function is released.

### Backup and recovery management (Decisions D-187, D-191; not registered)

D-187 lets the Super Admin manage backup and recovery under safety controls. No key is registered yet, so the function is available to nobody. The names are `backup:view`, `backup:run`, `backup:plan_manage`, `backup:destination_manage` and `backup:restore`; the last two belong to the Super Admin only. `backup:view` shows state, history and sanitized failures and never a key, a password or an infrastructure setting (D-194). No permission lets anyone read a recovery key, change it from the Admin Panel or turn on an active restore there (`proposals/backup-restore-design.md` §6, §8).

### Result confirmation review and disruptions (Decisions D-323, D-325, D-330)

Six keys are approved by name. The four `result_confirmation` keys are checked by the review routes of `competition-service` (`Docs/proposals/result-confirmation.md` §10). `result_confirmation:view`, `:review` and `:extend` are registered and active: the Super Admin holds them by D-189, any other operator needs an explicit grant, none is granted automatically, and the permissions page has no grant workflow for them yet. `result_confirmation:cancel` is registered as awaiting and held by nobody, because the service does not close a case until it is decided what happens to the freed quantity. The two disruption keys are registered nowhere yet and no route checks them.

| Key | Allows |
|---|---|
| `result_confirmation:view` | Read the confirmation status, deadlines, remaining time, disclosure times and the timeout or failure reasons of each allocation |
| `result_confirmation:review` | Take a silent or suspended allocation into review and record the outcome note |
| `result_confirmation:extend` | Extend a confirmation window once, with a reason, by at most 24 hours |
| `result_confirmation:cancel` | Close a case in review without confirmation, disclosure, fee or penalty, and release the winner |
| `confirmation_disruption:report` | Record a platform or SMS-provider disruption with its interval and evidence |
| `confirmation_disruption:validate` | Validate or reject a reported disruption. The Super Admin may confirm their own report (D-356); anybody else confirms only the report of another operator |

### Reports (Decisions D-357, D-361)

Decision D-361 approves the four names for the Super Admin only, who holds them by D-189; no other holder is approved and nothing is granted by seed, migration or default. The report reads of `competition-service` and `opportunity-service` accept the two read keys, `report_market:view` and `report_finance:view` (`Docs/proposals/report-reads.md`). The two export keys are approved by name and **not released**: the services refuse every export read for every caller until the Admin-side export file, its limits and its audit record exist (D-361 item 4, D-192 item 3). The services give no role a way past a key; who holds one is decided by the central authorization of the Admin plane. No Admin screen states these keys yet, and their entry in the Admin registry belongs to the Admin side.

| Key | Allows |
|---|---|
| `report_market:view` | Read the figures and the detail records of opportunities, competitions, offers, allocations and established transactions, without identity data |
| `report_market:export` | Export those records as a file. Not included in the read. Not released |
| `report_finance:view` | Read the figures and the detail records of fees, invoices, payment confirmations, debts and receipts, without identity data, evidence or correction reasons |
| `report_finance:export` | Export those records as a file. Not included in the read. Not released |

No key lets an operator confirm for a party, select a winner or change an amount. `opportunity:approve` also covers the continuation of a paused deadline after identity clearance (D-330) and the resumption of a frozen competition (D-255), when those commands exist. `competition_hold:view` keeps its meaning.

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-185 — Centralized RBAC and dynamic Admin role management

**Replaced in part:** D-189 and D-190 govern where item 3 differs.

- **Decision:**
  1. The Admin Panel uses centralized, dynamic role-based access control, built on the existing RBAC architecture, with one authoritative permission registry. Permissions correspond to supported operations and validated backend policies; no permission is invented for a prohibited operation.
  2. Operators can create, edit and deactivate roles, assign and remove registered permissions, assign and revoke user roles, view effective permissions and view change history, without code change or redeployment.
  3. Newly introduced permissions are never granted automatically. Super Admin exclusive authorities and restrictions, separation of duties, D-056 and D-165 stay. Nobody grants beyond their delegation scope or approves their own change. Authorization is enforced in frontend and backend and checked at sensitive execution boundaries; revoked permissions stay unusable through old sessions or tokens; authorization changes are audited tamper-resistantly. Dynamic roles weaken no fixed security or business constraint.
  4. The approved definitions `invoice:view`, `payment_correction:view` and `competition_hold:view` are registered through the controlled implementation process, without grants. `invoice:export`, `payment_correction:export` and every other unapproved permission or role assignment go to the owner in one permission-to-role matrix covering the implemented and planned platform. This decision approves none of them.
- **Amendment (2026-12-25, owner decisions "OD-010 Part 1" and "Part 2"):** completed by D-189 (inherent Super Admin authority) and D-190 (fully dynamic role management). Where they differ, D-189 and D-190 govern.

#### D-186 — Super Admin authority and initial configuration publication

**Replaced:** items 2 and 3 are no longer in force (D-193, D-199): the Super Admin needs no second person.

- **Decision:**
  1. The Super Admin has full administrative authority, and initial platform administration is possible through that account without creating further administrative users as a precondition. Super Admin exclusive authorities and the trading prohibition stay. For administrative permissions that are approved and registered, this supersedes "super_admin included" in D-149 item 3 and D-154 item 3 and the refusal of self-grant insofar as it keeps the Super Admin from using them. Unapproved permissions stay held by nobody, and nothing is granted automatically to other operators or roles (D-185).
  2. Operational configuration is not published without independent approval. D-153 item 8 stays: an author or editor never approves their own change. No bypass, artificial account or second account of the same person is introduced.
  3. Both directives cannot hold for a publication made by one person. Until the owner decides, publication needs the second real person, and configuration-dependent business operations stay disabled.
  4. One inventory of the parameters needed for the first publication, with approved and proposed values kept apart, goes to the owner for review. No commercial, financial or operational default is invented. Approved values are not reopened.
  5. A missing first publication does not block deployment of completed interfaces and services. Disabled functionality is not reported as operational.
- **Amendment (2026-12-25, owner decision "OD-011: Super Admin Authority and Configurable Approval Workflows"):** the unconditional maker-checker requirement for platform configuration publication is replaced by D-193; the Super Admin needs no second person.

#### D-197 — Administrative offboarding, record retention and Super Admin identity

- **Decision:**
  1. Offboarded administrative accounts are disabled, not deleted. Access, sessions and effective permissions are revoked at once, further administrative operations are refused, the approved cooling-off (configurable, 24 hours by default) and conflict-of-interest clearance apply, and offboarding is audited.
  2. Account identifiers, role and permission assignments and revocations, administrative, financial, approval and publication actions, revocations, offboarding events and clearance decisions are preserved. Historical records grant nothing, keep their attribution when a role changes, and are readable only under role-based access and confidentiality rules.
  3. No automatic deletion until a lawful retention and deletion policy is approved. Before official launch a retention proposal covers legal requirements, accountability, financial and audit obligations, disputes, personal data, deletion and anonymization and legal holds. No legal period is invented; this is not approval to keep records forever.
  4. Before trading activation the Super Admin's natural-person identity is registered through a secure owner-assisted mechanism, so that D-056 and D-165 hold across all accounts and roles. No identity data appears in conversations, GitHub, CI artifacts or ordinary logs; only completion is reported. The restriction is not claimed verified before registration and independent acceptance.

#### D-205 — Independent invoice issuance control

- **Decision:**
  1. The Admin Panel financial settings have an Invoice Issuance control (enabled/disabled, effective status, Persian and English labels, confirmation, history, audit), changeable without redeployment, independent of Maintenance Mode and other financial switches.
  2. Only the Super Admin changes it, enforced in the backend, not assignable; authentication, MFA and reauthentication stay.
  3. It is enforced on every invoice-generation path, including closing, scheduled, event-driven, retry, recovery and administrative ones, without races or duplicates; if the state cannot be determined, no invoice is issued.
  4. Disabling deletes or voids nothing and removes no debt, contract, payment obligation, payment, settled volume or audit record; obligations awaiting an invoice are preserved and reconciled.
  5. Re-enabling respects every other financial gate; pending obligations are processed only when activation and reconciliation prerequisites are met, under their original terms, without duplicates.
  6. Creating, merging or deploying the control authorizes no real invoice issuance. No new fee, penalty or deadline is introduced.
- **Technical determination TD-015 (MasterAgent, as delegated):** `competition-service`, the only issuer today, owns the state and history. Invoices are created in the allocation transaction, which reads the state under a row lock; when disabled or absent it records instead one pending obligation per allocation and liable side (amount basis, rate, tariff version, parties, time) in the same transaction and issues no invoice or invoice event. Reconciliation is an explicit, audited, idempotent Super Admin action after prerequisites, unique per allocation and side. Default is disabled. Permission: `financial:invoice_issuance`, Super Admin only (D-189).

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

#### D-236 — Competition operating hours: confirmed requirements

The full text is in `competition-rules.md` and the Decision Log; it applies to this document where it concerns it.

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

#### D-239 — Identity verification states: Verified, Expired, Revoked

- **Decision:**
  1. **Verified:** valid identity verification.
  2. **Expired:** the verification becomes invalid automatically upon passport expiry. Validity is restored only after authorized verification of the renewed passport.
  3. **Revoked:** the verification is invalidated by an authorized administrative decision based on documented invalid evidence, identity fraud or erroneous verification. Validity is restored only after authorized review and re-verification.
  4. Expired and Revoked are both invalid verification, with distinct triggers, recovery procedures and commercial consequences.
  5. The approved expiry and revocation rules of D-221, D-222, D-229, D-237 and D-238 are preserved. Ordinary passport expiry is not treated as fraud and does not apply revocation consequences.
- **Open:** how a verification that is both revoked and past its passport expiry is restored and shown; no rule is to be assumed.
- **Technical determination TD-026 (MasterAgent):** the state of the verification (Verified, Expired, Revoked) and its cause are kept apart from the state of a new evidence request (`submitted`, `under_review`) until a renewal or re-verification is approved, so that the cause and its consequences are not lost. Verified corresponds to `approved`; Revoked is distinct from `rejected`. A notice for erroneous verification does not suggest fraud.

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

#### D-255 — Competition resumption permission

- **Decision:**
  1. The existing opportunity approval permission is reused for competition resumption; Super Admin authority is preserved.
  2. Valid identity clearance is required, and resumption is permitted only before the original competition end time.
  3. Existing approval-count and conflict-of-interest rules are enforced.
  4. Approver, decision, reason and timestamp are audited.
  5. Identity clearance never resumes a competition automatically.
  6. Resumption approval changes no offer price, quantity, ranking or the original end time.
- **Technical determination TD-030 (MasterAgent):** automatic approval does not apply to a resumption; where more than one approval is configured all are complete before the original end, otherwise D-243 item 3 applies.

#### D-258 — Winner release approval permission

- **Decision:**
  1. The existing opportunity approval permission is reused to approve or reject release requests; Super Admin authority is preserved.
  2. Every decision has a documented reason.
  3. Existing conflict-of-interest and approval-count rules apply.
  4. Upon approval the winner is released without penalty.
  5. Winner and organizer are notified of the outcome.
  6. This permission cancels no valid signed contract.
  7. All administrative actions are audited.

- **Technical determination TD-031 (MasterAgent):** approval uses the opportunity approval permission and refusal its rejection counterpart; never automatic; nobody decides a case in which their own organization is the organizer or the winner.
