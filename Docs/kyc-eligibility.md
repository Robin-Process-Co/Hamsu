# KYC and Eligibility (MVP)

Identity restrictions on signing, published opportunities and active competitions are decided by D-229, D-237 and D-238 (approved, not yet implemented).

Decision D-239 (approved, not yet implemented): identity verification is Verified, Expired (automatic at passport expiry) or Revoked (authorized decision for invalid evidence, fraud or erroneous verification); the two invalid states keep distinct recovery and consequences.

## Source and policy

- **Source:** `Final v4.9.docx`
- **Referenced sections:**
  - §2: Identity dimensions, validation, and foreign users
  - §3: Pilot and membership
  - §4 and §5: Offer-submission conditions
  - §6: Eligibility and foreign users
  - §8: Document-status display
  - §11: Access control
- **Related files:**
  - `glossary.md`
  - `rbac.md`
  - `admin-panel.md`
  - `user-registration-authentication.md` (registration, authentication, recovery, KYC **initiation** and sequencing within its scope)
  - `data-models.md` / `user-journeys.md` (RA journeys)
- **Rule:** No eligibility rule is added beyond the source and the explicitly integrated implementation rules in this document.
- **Default:** A user cannot submit an offer until all required identity, authority, compliance, and opportunity-specific checks are complete.
- **Privacy:** Identity and registration documents are confidential and are never shown in public competition tables.
- **Separation:** Account creation, email verification, limited-dashboard access, individual KYC, company KYB, representative/signing authority, and participation eligibility are independent (`user-registration-authentication.md` §1).

## 1. Identity types

### Natural person

**Source label:** حقیقی

A natural person has an individual account and follows the individual identity-verification process.

### Legal entity

**Source label:** حقوقی

A legal entity has a company account and follows the company identity-verification process.

- Each company has one authorized representative in v1.
- The representative is normally the CEO or a signatory nominated by the company.
- The representative’s authority must be verified before the company can submit an offer.
- A company account and its authorized representative are treated as one verified actor for the applicable transaction.

**Decision D-282 — the representative's own identity:** the person named as CEO proves their identity on the company account, in the same three steps as an Iranian individual: a mobile matched to the same national code, a code confirmed on that mobile, and the live video. The evidence belongs to the CEO case (`ceo_kyc`), which goes to review only when the board listing and this evidence are both there, and cannot be approved without it. Another national code or another number starts the steps again; a case returned for correction needs a new video. The number may already be on that person's own account, and is stored only once it matches. Five numbers that are not confirmed as theirs close the step for 24 hours. A foreign CEO has no online path yet. Approval still activates nothing.

**Decision D-290 — activation:** the last of the company, CEO and signing-authority approvals activates this person as the company's representative in the same transaction, if all three are approved and the evidence above exists. A replacement supersedes the previous representative in the same step (§6). Participation stays closed (D-138). If a condition is missing at the last approval, a `kyc:decide` holder can have the approved authority case checked again: the same activation with the same conditions, with a reason and an audit entry. A CEO case approved without the person's evidence keeps the personal steps open; its approval does not change. Evidence recorded after that approval is accepted only by this check, never by a later approval of another case, and only if it is the evidence the operator saw. Until the representative is decided, a `kyc:decide` holder can ask for another video on the approved CEO case, with a reason that the applicant sees; the approval does not change. While the newest company, CEO or signing-authority case is rejected, the personal steps are closed, no video can be asked for, and the company form does not move an open CEO case.

**One or two approvers (Decisions D-341 and D-352):** the Super Admin sets whether an approval of a company, CEO or signing-authority case, and the separate activation check above, takes one or two people. The default is one, and then the Super Admin approves alone, and the record says so; an approval by any other `kyc:decide` holder still needs a second one. A change of the setting decides nothing: a waiting first approval stays one until a person completes it, and decided cases stay. With two people, two different `kyc:decide` holders are needed, the Super Admin included. This covers the replacement of a representative, which uses the same cases. The first approval passes the same checks as the second, is recorded with its reason and changes nothing else. It ends when the case is returned or changes, or when newer identity evidence arrives; the next approval is then a first one again. The same operator is refused with `SECOND_APPROVER_REQUIRED`. One operator is enough to reject, to ask for a correction or to deactivate a representative. Approvals given before this rule keep counting, so a new representative can rest on a company approval that one operator gave. Nobody receives the permission automatically.

**Decision D-114 / D-115 — Durable mapping:** `PG-identity` uses `user_account`, `organization`, `organization_membership`, and `representative_authority` (one active verified representative in v1). The party id of a person or a legal entity is the generated `trading_party_id` (D-172). Authoritative schema: `data-models.md`.

**Decision D-172 — Canonical trading party:** one verified person or legal entity of any nationality is one party. It exists only after the case that proves its official identifier is approved, and stays the same when accounts, documents, representatives or roles change. Holding an identifier grants no membership and no eligibility. Contract: `proposals/trading-party-identity.md`.

### Actor

Each account is one `actor` in a transaction.

- See `glossary.md` for the canonical definition of `actor`.

## 2. Identity verification

- Identity verification is required for both natural persons and legal entities.
- Verification is performed through verification providers approved and configured in the admin panel.
- **Selected provider (product-owner confirmed):** Finnotech for applicable individual KYC and corporate KYB services described in `user-registration-authentication.md` §8 and §11. Decision D-139 also selects Finnotech Finnotext for outbound SMS delivery. Decision D-140 records the request fields from the public OpenAPI document; a call still requires Admin configuration, the service toggle, and a token that includes that operation's scope. **Visual KYC journey (D-118):** Hamsu PWA/client live-video capture + Finnotech direct `compareLiveVideoWithNationalCard` API (not a Finnotech-hosted redirect). **Score handling (D-119, temporary):** until verified numeric thresholds exist, do not auto-approve/auto-reject on Visual KYC scores alone—route to authorized human review under existing RBAC. **Unavailability (D-120):** during the documented ~23:00–07:00 window (or equivalent provider outage), show temporarily unavailable / try later; no identity rejection; no auto-queue or auto-resume. Contractual enablement/scopes and numeric thresholds (to supersede D-119) remain **OPEN**. Historical D-121 left outbound SMS mapping open; D-139 selected the delivery provider. Provider selection is not live activation. Finnotech provider APIs are not Hamsu product auth APIs.
- Verification must be complete before an offer can be submitted. **Iranian individuals:** ownership match, SMS access verification, and Visual KYC occur **after** registration and limited-dashboard access—not as blockers to initial account creation. **Legal entities:** limited dashboard after email+password; CEO KYC, KYB, and authority remain participation blockers.
- For legal entities, verification of the authorized representative’s / signing authority is also required before offer submission; company-info lookup alone does not establish CEO identity or signing authority.
- Identity, registration, and authority documents are not published in public competition tables.
- Document access is restricted to users and administrative roles authorized by RBAC.
- The admin panel manages verification status. **Final** approve/reject of submitted verification/eligibility cases requires Decision D-076 permission `kyc:decide` (day-one default: `super_admin`; others need explicit grant). Decision **D-141** places that permission check in the Admin backend. Identity applies the case decision after authenticating the Admin backend client `hamsu-admin-kyc-command`. Identity does not resolve Admin RBAC. Support review of non-Iranian identity/mobile requires **explicit** scoped permissions reconciled in `rbac.md`—queue access alone is insufficient.
- Every approval, rejection, status change, and administrative decision is recorded in the Audit Log.
- The platform must not activate offer-submission rights when a required verification check is incomplete, expired, revoked (D-239), rejected, or under review.
- Granular checks (ownership match, SMS access, visual KYC, KYB, authority) must remain distinguishable in the data model (`data-models.md` `verification_check`).

## 3. Verification configuration

The following values are configured in the admin panel. They are not hard-coded in the application:

### Approved verification providers

- The platform uses only providers approved in the admin panel.
- Provider integrations, credentials, availability, and activation status are managed as versioned configuration.
- If no approved provider is active for a required verification type, that verification type cannot be completed and offer submission remains disabled.
- Finnotech is the confirmed selected provider for the applicable KYC/KYB operations in `user-registration-authentication.md`. Other/default providers must not be assumed. Service enablement/scopes remain dependencies. Visual KYC uses the D-118 direct-API journey. Finnotech companyInfo / authorizedSignatories (when enabled) supply evidence only; they do not by themselves establish CEO identity, CEO/company relationship, signing authority, eligibility, or jurisdiction checklist completion. **MVP legal-entity registration fields (D-123):** only the minimum named in `user-registration-authentication.md` §2.4; detailed jurisdiction checklists remain OPEN until an approved source is provided—do not invent extra requirements.

### Required documents

- Required documents are configured separately for:
  - Natural persons
  - Domestic legal entities
  - Authorized representatives
  - Foreign users and foreign legal entities
- The source does not define the document list.
- The system must not accept an incomplete checklist as a completed verification.
- A document type can be added, disabled, or versioned through the authorized admin workflow.
- Changing the required-document configuration must create an Audit Log entry.

### Verification statuses

Decision D-239 (approved, not yet implemented): Verified corresponds to `approved`; Revoked is a new status distinct from `rejected` (a request that was never valid); the other statuses stay. TD-026: the state of the verification and the state of a new request are kept apart until a renewal is approved.

The system must support, at minimum, the following operational states:

- `not_started`
- `submitted`
- `under_review`
- `approved`
- `rejected`
- `expired`
- `revoked` (D-239, approved, not yet implemented)

The exact provider-specific statuses may be mapped to these platform statuses through configuration.

Rules:

- `approved` is required for identity verification.
- Legal entities also require approved authority verification for the authorized representative.
- `rejected`, `expired`, `revoked` (D-239, not yet implemented), or `under_review` status does not permit offer submission.
- Status changes must record the actor, timestamp, reason where applicable, and source of the decision.

### Verification SLA

- Review targets and escalation times are configured in the admin panel.
- The source does not provide SLA values.
- No SLA duration is assumed as a default.
- If an SLA is configured, overdue cases must be visible to the authorized operator and administrative roles.
- SLA configuration changes must be versioned and audited.

## 4. Eligibility to compete

### Verified domestic natural person

A domestic natural person may:

- View permitted opportunities after registration. Decision D-138's design matrix marks View marketplace and Opportunity details as hidden for Registered only. That matrix is not activated. This viewing rule remains in force. Publishing the hidden cell is blocked until a later decision reconciles the two, as recorded in [access-policy-management.md](access-policy-management.md) §5. A proposed later change from hidden to read-only, limited to permitted listings and public fields, is in that file §10.1. It is not approved. The public-field set is unspecified. Whether a discretionary Admin rule may narrow this viewing allowance is undecided. This sentence does not change the viewing rule or the cell.
- Submit an offer after identity verification is approved.
- Submit an offer only while no active eligibility restriction applies.
- Submit an offer only after accepting the rules of the relevant opportunity.

### Verified domestic legal entity

A domestic legal entity may:

- View permitted opportunities after registration. The same D-138 publication block in §4 above applies. This sentence is not amended.
- Submit an offer after company identity verification is approved.
- Submit an offer only after the authorized representative’s authority verification is approved.
- Submit an offer only while no active eligibility restriction applies.
- Submit an offer only after accepting the rules of the relevant opportunity.

### Foreign user with incomplete verification

A foreign user with incomplete verification may:

- Register by email through the foreign-user path.
- View permitted opportunities when the opportunity is available to registered users.
- View the status of the verification review.
- Wait in the review queue.

A foreign user with incomplete verification may not:

- Submit an offer.
- Compete or trade.
- Receive offer-submission rights through manual intervention without completing the required review.

### Foreign user with complete verification

A foreign user may submit an offer only after all of the following are complete:

- Identity review.
- Legal-document review where applicable.
- Authority verification where the user acts for a legal entity.
- Applicable compliance controls.
- Approval through the configured foreign-user verification workflow.
- Acceptance of the opportunity rules.
- Confirmation that no active restriction prevents participation.

## 5. Foreign-user verification path

- Foreign users are not excluded from the MVP.
- Foreign (non-Iranian) individuals follow the registration and support-review path in `user-registration-authentication.md` §§2.3 and 9 (journeys RA2 / RA11).
- Email registration with limited dashboard after email verification + password is allowed; identity/passport and mobile are reviewed by authorized support as **separate** decisions. Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP.
- No general recorded-video or video-call requirement is approved for non-Iranian applicants. During the MVP they use an Iranian mobile number with mandatory SMS verification, and their identity is reviewed manually (D-209, D-210). The mobile step is not built yet.
- Iranian national-ID/mobile matching is not a general requirement for non-Iranian applicants.
- Manual mobile verification ≠ SMS delivery support ≠ usable recovery mobile; SMS authentication must not be activated for unsupported destinations. Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP.
- Passport uniqueness uses `country_of_issuance` (two-letter code) + `passport_number`; renewal preserves stable `user_account_id` and trading party after continuity review (D-172).
- The admin panel manages the foreign-document workflow.
- The workflow must identify the current review status and the next required action.
- Foreign users remain view-only for trading until the full verification path is approved.
- Final approve/reject of foreign verification cases requires `kyc:decide` under Decision D-076 (day-one `super_admin`; others need explicit grant), reconciled with explicit support scopes in `rbac.md`. Queue review without finalize may use assigned operational roles that lack final-decide.
- A foreign verification case cannot be approved if a required document, authority check, or compliance check is incomplete.
- The final decision and its reason are recorded in the Audit Log.

## 6. Authorized representative changes

- A company may submit a representative-change request through the account-management workflow.
- The request must include the documents configured for the company and the proposed representative.
- The existing representative remains the active representative until the replacement is approved.
- The proposed representative cannot submit offers on behalf of the company before authority verification is approved.
- During a representative change, the admin panel may restrict offer submission when the existing representative no longer has valid authority or when required documents are missing. Amended by D-201 item 5 and TD-012: on known loss of authority the representative is deactivated at once, by a `kyc:decide` holder with a reason and an audit entry. The same approvals do not activate this person again.
- Approval or rejection of a representative change is performed by a holder of `kyc:decide` under Decision D-076 / RBAC.
- The decision, reason, documents, previous representative, proposed representative, and effective time are recorded in the Audit Log.
- The source does not define a separate automatic approval path for representative changes. No automatic approval is enabled by default.

## 7. Eligibility restrictions

### Decision D-053 — MVP behavioral restriction boundary

**In scope for MVP:**

- **Unpaid-debt restriction (Decision D-017):** An account with overdue platform-fee debt (unpaid after its 72-hour payment period, Decision D-289; a debt inside that period does not block) is blocked from participating in opportunities (and from acting as an organizer) until every overdue debt is settled, even if debts not yet due remain. (Exception, approved, not yet implemented: D-268 and D-273, a fee whose payment deadline is paused.) Decision D-302 (approved, not yet implemented): once a debt is overdue the party's existing offers cannot be modified, its pending opportunities are not approved or published, and no automatic remainder of its opportunities is published; existing commitments stay and settlement and completion continue.
- **Organizer `Under Review` (Decisions D-024 / D-049 / D-079):** After **3** post-publication self-cancellations by default (`X`, Admin-overridable), the organizer’s account is automatically moved to `Under Review` until cleared via `organizer:clear_under_review`.
- **Cancellation penalty record (Decision D-050):** Record a **−1** point penalty in the audit/event ledger for each post-publication organizer cancellation. This is a **record only**; it does **not** activate a behavioral score-based restriction engine. That point is not the unpublished Negative score column in [access-policy-management.md](access-policy-management.md). Proposed ceilings named Reputation Restricted and administrative restriction are in that file §10.4. They add no column, permission key, threshold, or default cell.
- **Manual admin action:** Authorized admins may manually manage or restrict accounts when needed, subject to permissions and controls already defined in `rbac.md` / `admin-panel.md`.

**Out of scope for MVP:**

- Comprehensive scoring system automation.
- Automated score-band restriction tiers (including historical “tiers 1–3”).
- Customer club / loyalty program.

An active MVP restriction (debt bar, `Under Review`, or manual admin restriction) must be visible to the affected user and to authorized administrative roles. A user with an active restriction cannot submit an offer when that restriction prohibits participation. Restriction decisions and changes must be recorded in the Audit Log.

## 8. Financial checks

- Financial credit assessment is not required in MVP.
- Financial verification is separate from identity verification.
- A financial-strength-based capacity limit is not required in MVP.
- No credit score, financial threshold, or capacity limit may be introduced unless it is added through an approved product decision and configuration.
- Finance-related document or receipt review does not replace identity or authority verification.
- **Outstanding platform-fee debt (Decisions D-006 / D-017 / `fees-invoices-payment.md` Section 10):** An actor with **overdue** platform-fee debt is barred from participating in any new opportunity and from acting as an organizer. A debt inside its 72-hour payment period is outstanding but not overdue and bars nothing; a debt unpaid after that period is overdue and bars new activity as organizer and as participant until every overdue debt of that actor is settled, even if debts not yet due remain (Decision D-289). The bar is enforced in the backend and lifted automatically by verified full settlement; a submitted receipt is not settlement, and viewing debts, invoices and receipts, paying, support and the completion of existing obligations stay available. Absence of overdue debt is required for both participant and organizer eligibility. It is not a guard for whole-opportunity transition to `Closed, allocated` or for identity disclosure (disclosure follows confirmed results and final allocation and precedes debt recording—Decision D-288). **Standing platform undertaking (D-282):** after successful identity verification each organizer and participant accepts one standing platform undertaking, which includes paying platform fees, and confirms it with a one-time code; for a legal entity it binds the entity through its authorized representative. It is not repeated per opportunity, allocation or transaction. Only a material change of the terms asks for a new acceptance, once and for new activity; existing obligations keep the terms they began with. A replaced representative or a repeated verification alone asks for nothing (Decision D-301). (Exception, approved, not yet implemented: D-268 and D-273, a fee whose payment deadline is paused.)
- **Organizer `Under Review` (Decisions D-024 / D-049 / D-079):** When an organizer’s cumulative direct post-publication self-cancellations reach threshold **`X`** (**documented default `X = 3`**, Admin-overridable), the organizer account automatically enters `Under Review`. While `Under Review`, the organizer is blocked from creating or publishing new opportunities until cleared by a holder of `organizer:clear_under_review` (day-one default: `super_admin`; grantable; mandatory justification + audit; counter not auto-reset). Draft cancellations do not count toward `X`.
- **Organizer self-cancel penalty score (Decision D-050):** Each post-publication organizer self-cancel records a documented default of **−1 point** in the user’s penalty/audit ledger (Admin-overridable). Under Decision D-053 this is ledger/record-only in MVP and does not activate score-band restriction automation.

## 9. Membership and access

- Basic membership is free in MVP.
- Access to documents, matching, and competition does not depend on a paid subscription.
- Pilot membership is invitation-based.
- Viewing permitted opportunities is available to registered users according to the opportunity’s access rules.
- A user may view an opportunity without being eligible to submit an offer.
- Offer submission requires:
  - Completed identity verification
  - Completed authority verification where applicable
  - Completed foreign-user review where applicable
  - No active eligibility restriction
  - No overdue platform-fee debt under `fees-invoices-payment.md` Section 10 (Decision D-289; a debt inside its payment period does not bar) (Exception, approved, not yet implemented: D-268 and D-273, a fee whose payment deadline is paused.)
  - An accepted standing platform undertaking (Decision D-282), given once after identity verification
  - The activity risk undertaking of D-198 where it applies (Decision D-286)
  - Acceptance of the opportunity rules
  - Compliance with the opportunity-specific conditions
- Opportunity creation / organizer actions require no overdue platform-fee debt under the same rule (Decision D-289), an accepted standing platform undertaking (D-282) and the activity risk undertaking of D-198 where it applies (D-286).

## 10. User-facing status and privacy

Verified users can view a personal list containing:

- Permitted opportunities
- Submitted offers
- Document-verification status
- Invoice and fee status
- Commitment status
- Contract status
- Eligibility restrictions that affect their access

Privacy rules:

- Identity and contact details remain hidden until the applicable fee and commitment conditions are complete.
- Public competition views do not expose identity or registration documents.
- APIs and ranking views expose only `anonymous_alias`.
- Administrative access to confidential documents follows RBAC and least-privilege rules.
- Access to confidential documents and every administrative decision is recorded in the Audit Log.

## 11. Administrative responsibilities

The following responsibilities must be assigned through the canonical RBAC specification:

- `super_admin`:
  - Manage verification-provider configuration.
  - Manage identity and eligibility configuration.
  - Assign authorized administrative roles.
  - Manage custom roles and permissions where custom-role creation is enabled.
  - **Decision D-076:** Day-one default holder of final KYC/eligibility `kyc:decide` (approve/reject).
- `operator`:
  - Review operational verification queues when assigned.
  - Request missing documents.
  - Update workflow status without finalizing cases unless separately granted `kyc:decide`.
- Final KYC decide (not publication `approver`):
  - Requires explicit `kyc:decide` under Decision D-076; publication `approver` is not a KYC approver by title.
  - Holders record rejection reasons on reject.
- `finance`:
  - Access financial verification and receipt workflows according to its assigned permissions.
  - It does not automatically receive access to identity documents.
- `executive_bi`:
  - Access approved aggregate reports and eligibility metrics according to its assigned permissions.
  - It does not automatically receive personal identity documents.
- `chat/ticket system`:
  - May receive support requests and workflow notifications.
  - Does not receive unrestricted access to identity documents or verification decisions.
  - Access must be limited to the permissions assigned in RBAC.
- `system`:
  - Applies configured eligibility gates.
  - Does not approve identity or authority documents unless an explicitly configured automated provider decision is accepted by the approved workflow.

Unspecified access is denied.

## 12. Implementation gates

The following gates apply before offer submission is enabled:

1. The user account is registered.
2. The applicable identity checklist is complete.
3. Identity verification status is `approved`.
4. A legal entity has an approved authorized representative.
5. A foreign user has completed the configured foreign verification path.
6. Required compliance checks are complete.
7. No active eligibility restriction blocks participation.
8. No overdue platform-fee debt blocks participation under `fees-invoices-payment.md` Section 10 (D-289).
9. The user has accepted the opportunity rules, holds an accepted standing platform undertaking (D-282) and has given the activity risk undertaking of D-198 where it applies (D-286).
10. The opportunity-specific eligibility conditions are satisfied.
11. The gate decision is recorded with the applicable verification and configuration versions.

## 13. Resolved and integrated decisions

The previous open items are handled as follows:

- **Verification providers:** Managed through an approved-provider configuration. No provider is assumed until configured.
- **Document types:** Managed through identity-type-specific document checklists. Offer submission is blocked until the configured checklist is complete.
- **Verification SLA and statuses:** Statuses are standardized in this document; SLA durations remain deployment configuration values.
- **Foreign verification path:** Implemented as a manual or semi-automated workflow with configurable reviewers and approval roles. Incomplete cases remain view-only.
- **Restriction thresholds / score-band tiers:** **Out of MVP** under Decision D-053. MVP uses debt bars, organizer `Under Review`, −1 cancel ledger points, and manual admin restrictions only.
- **Representative changes:** Implemented as an auditable review workflow. The new representative cannot act until authority verification is approved.

These configuration points are implementation gates, not unresolved behavior. The values must be supplied through the admin panel before the related capability is activated.

## 14. Provider operations, open points and acceptance

State of 2026-12-25. It records facts and approves nothing.

### 14.1 Four separate facts

| Fact | Owner | Never implies |
|---|---|---|
| Provider result | identity-service, one `verification_check` per call | A decision |
| Final decision | A human with `kyc:decide`, through the D-141 command | Marketplace participation |
| Account access policy | D-138, not activated | — |
| Marketplace participation eligibility | Its own approved rule | — |

The code keeps these apart: a provider result moves a case to `under_review` or leaves it open, and never approves, rejects or activates anything. The verification status reports participation as blocked in every case, also after an approval (D-138).

### 14.2 Operations

"Built" means adapter, parser and tests with a simulated provider. **No live provider result is recorded for any operation.** Which operations the provider contract covers, and the open requests to the provider, are kept in the owner's records and not here.

| Operation | Scope | Step | Built | Note |
|---|---|---|---|---|
| Mobile ownership (Shahkar) | `facility:shahkar:get` | Individual 1, required | Yes | Whether it can match numbers of foreign persons is to be verified (D-210) |
| SMS code | — (not a Finnotech operation) | Individual 2, required | Yes, off | Sent by `notification-service` through Magfa (D-139 amendment); `ACCESS_CODE_SMS_ENABLED` is off. The Finnotext adapter (`facility:finnotext-otp:post`) is kept, and no journey calls it |
| Live video against national card | `kyc:compare-live-video-with-national-card-image:post` | Individual 3, required | Yes | Reachable only after steps 1 and 2 |
| Company information | `kyb:company-info:get` | Company, required | Yes | — |
| Board members | `kyb:board-members:get` | Company, required | Yes | — |
| Authorized signatories | `kyb:authorized-signatories:get` | Company, required | Yes | — |
| Membership match | `kyb:match-legal-id-with-members:get` | None | Yes, locked | The meaning of `legalId` is unconfirmed |
| Identification inquiry | `kyc:identification-inquiry:get` | With the video, required for an approval (D-344) | Yes | No step of its own for the applicant |
| Death status | `kyc:death-status-inquiry:get` | None | Yes | No approved step uses it |
| Foreign national inquiry | `kyc:foreigner-id-inquiry:get` | None | Yes | Optional, when the applicant gives the code (D-220); supporting evidence for the reviewer; not built into the journey yet |
| Shahkar by SMS | `kyc:sms-shahkar-send:get` | None | Locked | No approved step uses it |
| Chapar messaging | `messaging:chapar:post` | None | Locked | No approved step uses it |
| National card OCR | `kyc:ocr-verification:post` | None | Yes | Optional candidate (D-139) |

Foreign individuals and companies are part of the MVP (D-209, D-210). The passport and document path is always open to them; an inquiry neither approves nor rejects (D-220). Their manual review is approved and not built: until it is released, identity-service refuses reviewer actions on their cases (D-144). They use an Iranian mobile number with mandatory SMS verification.

### 14.3 What both journeys still need

1. A provider contract that covers every required operation of §14.2.
2. A server from which the Iranian providers can be reached (`implementation-readiness.md` §6.5).
3. Verified provider access and the acceptance of §14.4.

A company submission checks each case with its own service. **Decision D-342 (changes D-140):** one service that is not available does not stop the others and is named to the applicant. Its case stays open, no check is recorded for it, and the same form sent later runs only what is missing. A finished board listing is not asked for again while the CEO case waits only for the person's own steps. If the company ID or the CEO's national code changes, the listing for the earlier one no longer counts: the CEO case goes to review only after a listing for the new one. Eligibility does not change: a case whose check has not run cannot be approved, and a company is not verified until every required check has passed and all three cases are approved (D-290).

**Consent before identity material (Decisions D-347 and D-340):** the video, the details and the image of a passport, and the details and files of a foreign company are taken only from an account that accepted the published consent text of that step (`data-models.md` §2.2J). So are the mobile match (consent of the video step, `identity_video`) and the company form of the Iranian path (`company_documents`). A finished match is not asked for again; the company form is, each time. The check runs before the file is read; for the video it runs again right before the provider is asked. A refusal stops only that step. While no text is published the step is closed. The CEO's passport of a foreign company needs the consent of the passport step. The page also asks before the typed details: of a passport (`passport`) and of a foreign company (`company_documents`). It shows no form before the acceptance. **Prerequisite:** the consent texts have to name the typed details as well before any real passport or company data is entered, and before commercial use; until then they are synthetic only.

**National code and birth date (Decision D-344):** the documented answer of the video comparison holds scores and no statement about the birth date, and the mobile match says nothing about it. So the identification inquiry is asked along with the video, with the birth date given there. It is no step of its own. It matches only when the registry names the same birth date and says that the person is alive; a refusal, an empty field or an unknown text is unclear. A clear answer is used again for the same person and not paid for twice. An `iranian_individual_kyc` or `ceo_kyc` case is approved, and a representative activated, only while the newest inquiry for the present national code has matched; nobody is rejected by it. The reviewer sees the name in the registry and compares it. While the service is switched off the check is recorded as due, and an operator with `kyc:decide` can have it asked later. A case under review without any inquiry has no birth date: a reviewer returns it to the applicant (`kyc:preliminary:review`), whose new video brings the inquiry with it. **Open:** the documented operations prove no card serial.

**Questions to the provider (Decision D-344):** the mobile match, the company form, the video and the identification inquiry each run once at a time for an account, also when several processes run. Ten questions per account, step and 24 hours are a technical default (`IDENTITY_PROVIDER_CALLS_PER_DAY`, 1 to 100); a question whose answer never arrived counts, because it may be charged. A step that asks nothing is not counted. A refusal of the details by the provider is told apart from an outage and is no evidence about the person. The documented closed hours of the video service (about 23:00 to 07:00, D-120) are read as Tehran time, which the provider has not confirmed: they only name the likely reason of a failure and never hold back a question.

**Window on Test/Stage:** where only test mailboxes register, no question goes to the provider without an open window of that very account. The Super Admin opens it for at most 24 hours, one at a time, and names where price and limit are approved; `IDENTITY_TEST_WINDOW_ENABLED` is `"false"` and may be `"true"` in the stage file only, never together with `SYNTHETIC_PARTICIPATION_ENABLED`. For one account in 30 days the mobile match, the video and the inquiry are asked once each, the company form never, and the mobile step sends at most two SMS codes, none of them outside a window. A question without an answer and a code that could not be sent count. Once anything was asked or both codes were used, the account gets no further window in these 30 days; while nothing was asked, it gets at most three. It is for the own account of an Iranian person, never for an account that was listed as a test account, that registered with the test texts or that gets no SMS there. The reasons and the place of the approval are kept permanently: no personal data is written there. It replaces nothing: consent, the switch of each provider service, the limits above and the review stay, and participation stays as it was. Codes: `IDENTITY_TEST_CLOSED`, `IDENTITY_TEST_USED`, `IDENTITY_TEST_CODES_USED` (409): nothing was sent and nobody is rejected.

### 14.4 Acceptance

Each line needs a real provider answer and explicit live-test authorization. A simulated answer never counts. Owner identity data is used only if the owner enters it.

| # | Evidence |
|---|---|
| K1 | A token request succeeds for each required scope |
| K2 | Individual: matched ownership, received code, stored video result, case `under_review` |
| K3 | Individual: a mismatch and a provider outage are told apart; neither rejects the applicant |
| K4 | Company: three checks stored on three cases, each reviewed on its own |
| K5 | An operator with `kyc:decide` approves and rejects; one without it is refused |
| K6 | After approval, marketplace participation is unchanged |
| K7 | Logs and audit hold no identity number, code, video or credential |

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-201 — One representative with signing authority per company in the MVP

- **Decision:**
  1. For each company the MVP recognizes one verified representative with verified legal signing authority. Company, person, signing authority and their link to the canonical company identity are verified; association, membership or a CEO relationship alone establishes no signing authority. Without verified authority there is no binding acceptance and no applicable commercial activity.
  2. That representative accepts undertakings for the company with a dedicated SMS code to their own verified mobile number. The acceptance is bound to company, representative, authority, undertaking version, activity, transaction, code verification and time, and is distinct from personal acceptance (D-198).
  3. Deferred until after the MVP: organization charts, internal hierarchies, departments, several internal operator levels, employee role management, delegated signing authority, internal maker-checker or multi-level approval, internal permission matrices. No service or infrastructure is built for them.
  4. Admin Panel governance (Super Admin, dynamic roles, permission registry, approval workflows, administrative RBAC and audit) is unaffected.
  5. A representative whose authority expired or was revoked accepts nothing further; history and past evidence are preserved. This activates no trading.
- **Technical determination TD-012 (MasterAgent, as delegated):** replacement follows `kyc-eligibility.md` §6: request with documents, decision by a `kyc:decide` holder, the current representative stays active until approval, then one atomic switch (previous superseded). A representative known to have lost authority is deactivated at once, and the company has no accepting person until the approval. Unfinished acceptance transactions of the previous representative are void. Accepted undertakings remain the company's; the legal review of final wording confirms this.

#### D-207 — Document preservation and confidentiality for the MVP

- **Decision:**
  1. Winners' documents are preserved with the competition records; unsuccessful participants' documents are preserved confidentially.
  2. Organizer access stays within approved disclosure; no access for other participants; administrative access only by approved permissions; winning or retention discloses nothing (D-148 unchanged).
  3. No new automatic deletion; previously approved category periods are preserved; nothing is deleted under a dispute, preservation duty or legal hold; no production document or backup is deleted on this approval.
  4. Private storage, backend authorization on every retrieval, and audit of confidential document operations.
  5. Indefinite temporary preservation is not a final legal policy; a comprehensive policy is prepared before production activation; unrelated delivery is not blocked.

#### D-221 — Passport expiration policy

- **Decision:**
  1. Passport expiry dates are recorded in foreign users' identity records.
  2. Advance expiry notifications are sent through the existing notification system; schedules are configurable in the Admin Panel.
  3. No new commercial activity after expiry. Existing contracts, obligations, account access and history are preserved.
  4. A user submits renewed passport details and images; restrictions lift only after successful verification and authorized approval.
  5. Previous and renewed passport records are kept; the canonical identity ID does not change.
- **Open:** the notification schedule, channels and languages (no default is approved); the day boundary of expiry and whether it applies to the representative of a foreign company; what applies to activity already running (valid offers, automatic bidding, published opportunities, reserve places, allocations awaiting confirmation or signature), which must not be inferred (state-machines.md §12.3).
- **Amendment (2026-12-26, OD-038):** effects on activity already running, the day boundary of expiry and foreign company representatives are decided by D-229; reminders by D-230.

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

#### D-223 — Canonical identity and account reactivation

- **Decision:**
  1. One immutable canonical identity per natural or legal person; repeated registration creates no duplicate.
  2. A change of mobile number or passport, or a document renewal, does not change the canonical identity ID.
  3. An existing account is recovered through secure identity matching and re-verification, after review of why it was closed or deactivated.
  4. Restrictions, debts, obligations and suspensions remain; registering again does not bypass them. Reactivation needs successful verification and clearance of applicable restrictions.
  5. Commercial, financial, contractual and identity history is preserved; recovery and reactivation are audited.
  6. Iranian and foreign users are treated alike through the shared identity architecture.
- **Clarification (not part of the owner's text; existing account-existence rule, `design-system.md`):** a repeated registration does not reveal to the applicant that an account exists.

#### D-272 — Identity verification acceptance with real identities

- **Decision:**
  1. Real identity verification acceptance testing is authorized with the owner's own identity, consenting colleagues' identities, and the owner's company with its authorized representatives.
  2. It takes place in the Iranian Test/Stage environment (D-271), in authorized acceptance sessions.
  3. Each participant enters their own identity information, passwords and verification codes directly in the application.
  4. Identity documents, national identifiers, biometric data and verification codes are not exposed in agent chats, GitHub, logs or acceptance reports.
  5. Automated tests use synthetic data.
  6. Provider readiness, implementation gaps and acceptance results are tracked separately.
- **Open:** what happens to participants' real data after acceptance (D-197 item 3, D-207 item 3), and who decides the owner's own case.
- **Reference:** item 3 applies the owner-data rule of `kyc-eligibility.md` 14.4 to every participant.

#### D-273 — Organizer eligibility during a fee deadline pause

- **Decision:**
  1. D-268 extends to both eligibility restrictions of D-017. While a winner fee payment deadline is paused because of the organizer’s identity restriction, the debtor may take part in new opportunities.
  2. The debtor may also create and publish opportunities as an organizer, subject to all other approved eligibility and approval requirements.
  3. Only the restrictions arising from the affected unpaid fee are suspended.
  4. The financial obligation and the exact remaining payment time are preserved.
  5. Unrelated debts and restrictions are preserved.
  6. The applicable eligibility rules are restored when the payment deadline resumes.

## Approved 2026-12-28, pending implementation

The Decision Log is canonical.

- **D-276:** the Super Admin completes identity verification before commercial activation.
- **D-279:** foreign individuals and companies complete the approved registration and verification; screening is manual and recorded; their commercial participation stays disabled until the legal requirements are confirmed.
