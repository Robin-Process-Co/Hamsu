# Product Requirements Document — MVP

## Document status and authority

- **Status:** Authoritative Markdown working copy under Decision D-001, with unresolved conflicts retained. Under Decision D-091, the truncated trailing evidence fragment formerly ending mid-sentence at “The final retri” is **excised** and **non-blocking**; no reconstruction from binaries (D-054).
- **Working authority:** This Markdown file under `Docs/`, subject to `documentation-governance.md` Decision D-001 / D-002 and Section 3 ownership boundaries.
- **Historical provenance (non-authoritative):** Earlier regeneration cited `Docs v2.0.zip/prd-mvp.md`, `Final v4.9.docx`, `Final v4.9.pdf`, and `Appex1 v4.9.docx`. Those binary sources are not Phase 2 authority.
- **Original baseline label (provenance):** `Draft for Cursor (Consolidated & Frozen Rules)`.

Presence of a “final reproduction” label does not mean that unresolved policies have been approved, that truncated text has been recovered, or that software has passed acceptance.

## 1. Purpose and product boundary

The MVP is an oil-industry auction and tender brokerage marketplace. It digitizes opportunity publication, competitive offers, comparison, ranking, allocation, and the subsequent commitment, fee, and contract-tracking path.

The platform is an independent intermediary. It is not the buyer or seller, is not a party to the underlying goods contract, and does not guarantee performance of that external contract.

The product supports:

- Ascending-price auctions initiated by a supplier or seller.
- Descending-price procurement tenders initiated by a requester or buyer.
- Lump-sum opportunities and divisible opportunities under disclosed allocation conditions. (D-245: no offer is partially allocated.)
- Separate natural-person and company accounts.
- Persian and English presentation, including mobile access through the web/PWA implementation defined by `architecture.md`.

## 2. Rule ownership

This PRD owns product scope, MVP boundaries, product-level capabilities, and product-level acceptance obligations.

Detailed executable rules have the following authoritative owners:

- `competition-rules.md`: offer validation, automated bidding, scoring equations, equal-price handling, precision, ranking, tie-breaks, allocation, withdrawal, extensions, and reserve competition behavior (Decision D-003).
- `state-machines.md`: entity states, transitions, guards, and independent lifecycle boundaries.
- `opportunity-publishing.md`: publication, approval, opportunity transitions, publication locks, ordinary editing, and cancellation workflow.
- `kyc-eligibility.md`: verification, representative authority, participation eligibility, restrictions, and behavioral-policy administration.
- `fx-rate-policy.md`: currency treatment, FX collection, validity, fixation, fallback, rounding, and corrections.
- `fees-invoices-payment.md`: tariffs, invoices, receipt reconciliation, payment confirmation, debt, and other financial paths.
- `commitment-contract-tracking.md`: platform commitments, signatures, disclosure prerequisites, response/signature expiry, and external-contract tracking.
- `notifications.md`: notification categories, recipients, channels, templates, and dispatch policy.
- `audit-log.md`: audit schema, integrity, retention, access, corrections, and exports.
- `rbac.md`: permissions and separation of duties.
- `admin-panel.md`: administrative configuration interfaces and explicitly documented administrative defaults.
- `architecture.md`: service boundaries, transactions, technical security controls, infrastructure, deployment, and recovery.
- `glossary.md`: shared terminology and symbol definitions.
- `documentation-governance.md`: documentation authority, ownership, and the Decision Log.

This PRD does not own a second executable definition of scoring formulas, ranking logic, equal-price handling, precision rules, or tie-breaks. Section 7 provides product-level coverage and links only.

References below to domain behavior describe required product coverage. They do not establish an alternative implementation of the owning document's rules.

## 3. MVP scope

### 3.1 Included

The MVP includes:

- Account management (registration, authentication, recovery per `user-registration-authentication.md`), separate KYC/KYB/authority paths, limited-dashboard access before participation unlock, and company-representative authority verification.
- Opportunity creation, configured approval, publication, and parameter locking.
- Manual and automated bidding for eligible users.
- Versioned offers, exact-decimal evaluation, anonymous rankings, allocation, and reserves.
- Fee calculation, independent invoices, bank-transfer receipt submission, and financial reconciliation.
- Platform commitment signing, configurable deadlines, controlled identity disclosure, and external-contract status tracking.
- Administrative configuration, provider management, operational supervision, and authorized exception handling.
- In-app, email, and SMS notifications.
- User histories and operational records for opportunities, offers, documents, invoices, commitments, and contracts.
- Administrative reporting and aggregate BI within authorized access boundaries.
- Immutable audit records, authorized audit queries, and PDF/Excel exports.

### 3.2 Excluded or not established as MVP deliverables

The canonical scope excludes:

- Physical transport, warehousing, and logistics management.
- Laboratory-service integration.
- Online settlement of the underlying goods transaction.
- Subscription-based billing.
- Automated financial-capacity scoring as a mandatory participation gate.
- Online payment gateways; the MVP uses bank transfer and reconciliation.

The baseline's reference to external bank handling of financial capacity does not establish a delivered bank integration or a mandatory capacity limit.

Support-role and dispute-management references do not establish a complete live-chat product, arbitration service, or platform guarantee of contract performance.

### 3.3 Pilot and free access

Pilot membership is invitation-based. This does not remove the separately described visibility of permitted opportunities to registered users.

Basic access is free. Permitted viewing, basic verification, matching, competition, and manual or automated bidding are not conditional on purchasing a subscription. Essential transactional and security notifications remain independent of paid subscriptions under `notifications.md`.

Registration, verification, and participation are distinct gates. Visibility of a permitted opportunity does not by itself authorize an offer or transaction.

Foreign (non-Iranian) users remain within MVP scope through the registration and authorized-support review path in `user-registration-authentication.md`. Until the required identity, legal-document, mobile (as applicable), and compliance checks are complete, they may use limited registered access / view permitted material or remain under review but cannot compete or transact. No blanket video-call requirement is approved for that path; the mobile requirement is in D-210.

### Company representation in the MVP and what is deferred (D-201)

One verified representative with legal signing authority per company accepts undertakings and acts for it. **Post-MVP backlog:** organization charts, internal hierarchies, departments, several operator levels, employee role management, delegated signing authority, internal approval workflows and permission matrices. Platform administration governance is not affected.

### Foreign individuals and companies (D-209)

In the MVP, with passport or foreign company documents reviewed manually in the Admin Panel. Automated international verification is deferred. Iranian and foreign users both use Iranian mobile numbers with mandatory SMS verification (D-210); international numbers and international SMS are deferred.

## 4. Actors, accounts, and authorization

### 4.1 Business actors

- **`participant`:** Submits and revises eligible offers, views permitted rankings and personal records, and completes applicable post-selection obligations.
- **`organizer`:** Creates an opportunity, defines permitted initial terms, submits it for approval, and monitors its progress and authorized reports.
- **`system`:** Executes scheduled transitions, permitted extensions, scoring, ranking, allocation, winner determination, and reserve processing. (No competition-time extensions: D-025, D-242, D-243.)

One actor cannot act as both organizer and participant in the same opportunity.

Natural-person and company accounts have separate verification paths. In v1, a company operates through one authorized representative whose authority must be verified before offer submission.

### 4.2 Administrative capabilities

Publication review may be performed by an explicitly authorized approver or administrative role, or by configured automatic approval. Administrative functions also include financial reconciliation, identity review, aggregate reporting, support routing, and platform governance.

Actual grants belong to `rbac.md` and the relevant configured workflow. A role name, panel screen, or reference in this PRD does not independently grant permission.

The organizer does not receive self-approval authority from this PRD (Decision D-018).

### 4.3 Role vocabulary

The canonical PRD names `admin`, `super_admin`, `financial_admin`, and `auditor`. Related documents also use `approver`, `finance`, `executive_bi`, `operator`, and support-role labels.

**Decision D-090:** `financial_admin` is a **legacy synonym** for canonical RBAC `finance` (no silent extra `payment:confirm` beyond Decision D-005).

**Decision D-071 / D-075 / D-079:** Generic `admin` is **not** `super_admin`. Audit view/export and administrative cancel / Under Review clearance default to `super_admin` and require explicit grants for others. `auditor` does not grant unrestricted records access without `audit:view` / `audit:export`.

Organizer self-cancel remains Decision D-024; administrative cancel is Decision D-075.

## 5. Opportunity definition, approval, and locking

### 5.1 Required definition

An opportunity identifies its auction or tender type, product and measurement unit, quantity, pricing terms, timing, and applicable competition conditions.

Where applicable, it also defines:

- `Qcap`, base price, `Wp`, and `Wq`.
- Permitted price and quantity increments.
- Lump-sum or divisible allocation. (D-245: no offer is partially allocated.)
- Minimum quantity per allocation.
- Minimum acceptable aggregate quantity.
- Winner-count ceiling and any full-quantity condition.
- Withdrawal window.
- Extension mechanism and cap. (No competition-time extensions: D-025, D-242, D-243.)
- Opportunity transaction currency (Decision D-016); platform fees settle in `IRR` via system-wide FX governance.

Organizer-controlled values remain within the approved administrative policy ranges. Material terms must be visible before an offer is submitted.

### 5.2 Approval and scheduling

Creation, submission for review, return or rejection, approval, publication, scheduled activation, extension, closure, and cancellation follow `opportunity-publishing.md`.

Approver count, assigned roles, and automatic-approval criteria are configuration values. The administrative default is owned by `admin-panel.md`; this PRD does not create another default.

Publication does not necessarily mean that the offer window is already active. The publication specification distinguishes scheduled publication from activation.

### 5.3 Lock boundaries

Under Decision D-016, the opportunity transaction currency is fixed at publication. Platform-fee FX governance remains system-wide and is not organizer-editable per opportunity.

Under Decision D-069, essential mutable competition conditions cannot be changed through ordinary editing after the opportunity enters `Active` (competition start), when the then-effective configuration version is bound. Decision D-016 still locks opportunity transaction currency (and related published unit/display settings) at publication.

**Historical (superseded as the general lock trigger):** Wording that locked essential conditions only “after the first valid offer” is superseded by D-069.

Versioned administrative settings / newly published global configuration versions do not authorize rewriting locked opportunity terms. Exceptional changes or cancellation require the authorized formal process, reasons, and audit evidence; this PRD does not invent that process.

No duration, extension increment, participant threshold, or operational deadline is supplied where the sources leave it configurable or unspecified.

## 6. Offers and automated bidding

### 6.1 Offer eligibility and versions

An offer is a `(P, Q)` pair submitted by an eligible actor during the allowed window.

Each actor has one active offer per opportunity. Revisions create new versions rather than erasing submission history.

Before accepting an offer, the product must apply the eligibility owner’s identity, representative-authority, restriction, and rule-acceptance gates.

Offers and revisions must comply with the opportunity's disclosed price, quantity, currency, and increment conditions. The source requires:

- Upward price progression for an actor's auction revisions; an auction offer must also exceed the applicable base price.
- Downward price progression for an actor's tender revisions.
- No reduction of registered quantity.
- Quantity increases that follow the configured quantity increment.
- Display of final price and quantity for confirmation.

Submission outside the permitted window is rejected. The scheduled end initiates evaluation of retained valid offers; it is not an instruction to discard every offer because its submission window has ended.

The baseline describes offers as encrypted and versioned. Encryption requirements follow `architecture.md`; this wording does not establish a sealed-bid competition, because the primary source describes visible anonymous prices, quantities, and scores.

### 6.2 Automated bidding

Automated bidding is included and does not require a paid subscription.

- Auction auto-bidding uses the user's configured maximum purchase price.
- Tender auto-bidding uses the user's configured minimum sale price.
- Both respect the opportunity's currency and permitted price steps.
- Automated submissions remain subject to the same eligibility and valid-offer requirements as manual submissions.
- Stopping auto-bidding does not withdraw the active offer.

The sources do not fully define trigger frequency, competing automatic-agent ordering, equal-limit behavior, or the complete automatic-bidding state machine. No such behavior is invented here.

### 6.3 Withdrawal

Withdrawal is separate from revision and from stopping automated bidding.

Its permitted window, pre-selection conditions, justified exceptions, and resulting state changes follow the relevant opportunity and eligibility policies. The broad baseline phrase allowing withdrawal before closure must not erase the more specific configured deadline and selection boundaries in the primary source.

## 7. Scoring and ranking

Executable scoring equations, equal-price handling, calculation and display precision, ranking order, and tie-breaks are owned exclusively by [`competition-rules.md`](competition-rules.md) under Decision D-003. That ownership includes the Section 10 equations approved for implementation and the revision-time and tie-break rules in Sections 5.6 and 11.

This PRD retains only product-level acceptance coverage for scoring and ranking outcomes. It does not define, restate, or own a second executable formula set.

Product-level requirements that remain in scope for this PRD:

- Scoring and ranking must conform to `competition-rules.md`.
- Exact-decimal evaluation is required; display rounding must not drive rank. Technical exact-decimal support uses `decimal.js` under `architecture.md`.
- Public rankings expose permitted competitive fields through `anonymous_alias` without identity or contact details.
- Ranking must recalculate after a valid submission, revision, or permitted exit under the competition owner.

Shared symbols (`P`, `Q`, `Qcap`, `Wp`, `Wq`, `Pmin`, `Pmax`) are defined for terminology in `glossary.md` and given executable meaning only in `competition-rules.md`.

Any earlier PRD-local equation text is withdrawn as an ownership claim and must not be treated as a competing implementation authority.

## 8. Competition end, allocation, and reserves

### 8.1 End and extension

Competition end follows the preannounced extension policy. An ad hoc extension after the end or allocation announcement is not established by this PRD. (No competition-time extensions: D-025, D-242, D-243.)

The system starts allocation processing after the actual end, including permitted extensions, and applies the valid-offer and allocation conditions. (No competition-time extensions: D-025, D-242, D-243.)

The baseline's automatic-allocation wording does not make every closure a successful or final allocation.

### 8.2 Allocation conditions

Allocation uses valid, eligible offers and the locked rules.

- A lump-sum opportunity assigns the whole quantity to one qualifying winner.
- A divisible opportunity applies ranking, minimum allocation quantities, aggregate minimum, winner cap, and any full-quantity condition. (D-245: no offer is partially allocated.)
- Each winner transacts at that winner's accepted unit price.
- Under Decisions D-008, D-009, and D-010, divisible allocation proceeds deterministically by rank without multi-combination reordering. If remaining quantity is not taken by subsequent eligible participants or reserves and Automatic Extension (`تمدید خودکار`) is enabled, the system publishes one new opportunity exclusively for that remaining quantity (same product terms, rules, and policies), at most once for that remainder chain, directly in `Published` without a separate human approval cycle.

Participant quorum and minimum aggregate quantity are distinct conditions. No numerical quorum or equivalence between these conditions is inferred.

If the required minimum cannot be met, the opportunity closes without a binding allocation or fee, with the applicable reason preserved. Partial allocation is permitted only where the locked conditions allow it; remaining quantity may be published as a new opportunity. (D-245: no offer is partially allocated.)

### 8.3 Conditional selection and reserves

Initial selection is conditional, with capacity reserved while the required response and signature steps are completed.

The commitment owner governs response/signature expiry and release. The next eligible reserve is invited automatically (D-039, with the limits of D-248, D-259, D-260 and D-270). Replacement does not alter competition conditions or the fixed opportunity FX rate.

If reserves are exhausted, remaining independent allocations may continue only where the aggregate and other locked conditions still hold. Otherwise the affected amount closes without a winner.

A missed pre-finalization response/signature deadline and debt arising after signing are different cases. Payment failure does not create a universal automatic reserve-selection rule.

## 9. Fees, commitments, and identity disclosure

### 9.1 Financial obligations

`fees-invoices-payment.md` owns fee calculation, invoices, reconciliation, and payment states.

The product provides independent obligations and invoices for winner and organizer. Successful allocation can trigger invoice creation. Under Decisions D-282 and D-288 (TD-040) a provisional allocation shows nothing as owed: a waiting obligation is written in the allocation transaction, and the invoice and the debt are created together when the transaction is established. The cardinality of D-109 and the fee basis and rate fixed at the end of the competition are unchanged. Invoice issue, fee due date and payment confirmation remain distinct events.

Under Decision D-282 each party accepts the platform fee once, in the standing platform undertaking confirmed with a one-time code after identity verification. Under Decision D-288 nothing is signed or accepted per transaction: a transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation, and each party's fee is then recorded as debt automatically, with its own payment period (D-283). Before D-288 the ordinary fee deadline started after commitment signature. Its numeric duration remains configurable and must not be inferred from appendix examples.

MVP payment uses transfer to the official account, receipt and transaction-reference submission, and actual reconciliation by the authorized financial function. Receipt upload alone is not proof of payment. Parties cannot confirm their own payments.

Under Decision D-027, MVP tariffs use a global Admin Panel choice of Fixed or Tiered models. Under Decision D-048, the documented go-live default model is **Fixed**. Under Decisions D-046 / D-047 and D-170 (tier limits), documented defaults include Fixed **1.0%**, Tiered window **30 calendar days**, IRR brackets **`[0, 100B]` / `(100B, 500B]` / `(500B, 1,000B]` / `(1,000B, ∞)`** (B = 1,000,000,000), and tier rates **1.0% / 0.8% / 0.6% / 0.4%** (Admin-overridable). Under Decisions D-028 / D-029, tier placement uses prior settled `IRR` volume only; parties may view their current fee tier on their dashboard. Under Decision D-030, partial payment may be recorded for reconciliation but does not clear debt or grant volume credit until the invoice is fully settled. Under Decision D-031, platform-executed refunds are out of MVP; excess/erroneous transfers are handled offline by Finance with optional audit notes only. Under Decision D-032, there is no debt-waiver path in MVP—debt clears only via full settlement (with limited pre-confirmation calculation-error correction). Under Decision D-033, the post-signature fee payment deadline defaults to **3 calendar days (72 hours)** from each party’s valid commitment signing and is fully configurable in the Admin Panel (global or per category). Prepayment and guarantee deposits are **out of MVP** under Decision D-026.

### 9.2 Currency and FX

Under Decision D-016, principal bidding and settlement use the organizer-selected opportunity transaction currency; platform fees are converted to and settled in Rial (`IRR`). Fee FX conversion rules remain with `fx-rate-policy.md`.

The financial workflow uses the applicable rate fixed at actual competition end after permitted extensions. The same opportunity rate applies to its allocations and reserves.

If no valid rate or authorized fallback is available, preserve the competition result and pause financial finalization. Do not silently substitute a later recovery-time rate.

### 9.3 Commitments and external contracts

The platform commitment and the primary buyer-seller goods contract are separate records and lifecycles.

Since Decision D-288 no party signs a platform commitment for a transaction and no electronic-signature integration is used; the standing platform undertaking (D-282) is the only fee undertaking. Before D-288 the required parties signed the platform commitment through a configured electronic-signature integration.

The baseline's sign-and-upload wording and its provider evidence are history under D-288 and are not built.

The primary commercial contract is established outside the platform. Tracking or synchronizing its status does not make the platform a contracting party or guarantor.

### 9.4 Disclosure and nonpayment

Under Decision D-288 (replacing the conditions of D-017), identity remains hidden until the results are confirmed and the allocation is final; the platform then discloses the counterparties of that allocation to each other, which establishes the transaction. No signature and no fee collection is required. A debt inside its 72-hour payment period is outstanding but not overdue and bars nothing; a debt unpaid after that period is overdue and bars new activity as organizer and as participant until every overdue debt of that actor is settled, even if debts not yet due remain (Decision D-289). (Exception, approved, not yet implemented: D-268 and D-273, a fee whose payment deadline is paused.)

The workflow must distinguish confirmation of the allocation, disclosure, debt recording with invoice creation, and payment confirmation; none is a substitute for the others.

Post-signing nonpayment does not automatically cancel the external goods contract or select a reserve. Debt, restrictions, and any responsible-actor assessment follow their documented processes.

The baseline's automatic-penalty wording is narrower in the primary source: documented responsibility, applicable exceptions, notice, and objection must be respected. Proposed pilot restriction tiers and thresholds are not treated as an approved automatic sanction engine.

## 10. Administration, records, reports, and notifications

### 10.1 Administrative capabilities

The panel provides authorized interfaces for:

- Users, companies, representatives, document review, and access restrictions.
- Product categories, technical characteristics, units, and mandatory opportunity fields.
- Approval routes and automatic-approval configuration.
- Competition settings within approved policy.
- FX sources and policies.
- Tariff versions, invoices, and receipt reconciliation.
- Signature and communication providers.
- Templates, notification settings, reports, and audit oversight.

Administrative configuration is versioned where required. Configurability does not waive mandatory controls or permit ordinary editing of locked terms.

### 10.2 Personal records and reporting

Provide permitted personal records for opportunities, offers, documents, invoices/fees, commitments, and contracts.

Primary-source administrative reports include opportunity volumes, offer counts, transaction statuses, calculated and collected fees, negative-score history, and category performance.

Detailed KPI definitions, refresh schedules, drill-down rights, and complete report schemas remain unspecified. BI access does not imply access to identity documents or audit records.

### 10.3 Notifications

Implement the categories, recipients, templates, channels, quiet hours, and dispatch configuration owned by `notifications.md`.

Required event coverage includes opportunity and ranking changes, closing, conditional selection, payment obligations, KYC completion, and commitment/contract readiness.

Notification content must preserve the identity-disclosure boundary. Unverified-user communications follow the restricted notification policy.

Under Decision D-091, truncated notification baseline fragments are excised and non-blocking; no additional feature or authority is inferred from them.

## 11. State-management requirements

Maintain separate lifecycles for:

- Opportunity.
- Offer and allocation/reservation.
- Platform commitment and signatures.
- Invoice and fee collection/payment.
- External goods contract.

A change in one lifecycle must not silently force an unspecified change in another.

The original PRD sequence combines `Allocated`, `Contract Pending`, and `Completed` with payment, disclosure, and external-contract progress. It is retained as evidence of the intended user journey, not as one executable opportunity state machine.

`opportunity-publishing.md` owns publication and closure transitions. Other domain owners define their own guards and statuses.

In particular:

- Publication may precede scheduled activation.
- Under Decision D-006, successful whole-opportunity closure uses `Closed, allocated` when every selected allocation is established by the code-verified confirmations of the organizer and of the selected participant and the disclosure that follows them (Decision D-291, which replaced the working reading of D-288 and answered OD-090); no commitment or signature is part of it since D-288; fee collection and main-contract completion are not required for that transition.
- No-winner closure (`Closed, no winner`) and authorized cancellation retain distinct reasons from `Closed, allocated`.
- Disclosure does not prove completion of the external goods trade.
- Fee confirmation is not a primary opportunity status. Overdue fee debt (D-289; a debt inside its payment period does not count) is a participation eligibility condition, not an opportunity-closure guard.
- Opportunities are preserved on cancellation or closure rather than physically deleted.

A historical reference to `03-state-machines-scoring.md` is not an authoritative Markdown member under Decisions D-001 and D-002. No missing state names or transitions are reconstructed from that reference.

## 12. Non-functional requirements

### Localization and time

Persian is primary, with English support and appropriate RTL/LTR presentation.

Store server time in UTC and display it in `Asia/Tehran`. Tie-breaking follows `competition-rules.md`, not client-local time.

### Security and privacy

Apply the technical controls in `architecture.md`, including encryption at rest and in transit, service-side authorization, short-lived JWTs, MFA for administrative and financial roles, secure uploads, and least privilege.

OWASP ASVS Level 2 is the required target. This document does not claim completed compliance verification.

Zero identity leakage means zero unauthorized disclosure. It does not remove separately authorized identity-verification or compliance access.

### Audit and operations

Audit implementation follows `audit-log.md`. Under Decision D-072, MVP coverage is **critical actions and sensitive reads** as enumerated by `audit-log.md`; the broader “all read and write operations” wording is **not** an MVP instrumentation requirement. One-year retention remains.

The broader all-operations obligation remains an acceptance requirement whose complete instrumentation mapping is unresolved. Do not claim full coverage from the narrower list alone.

Historical-reference integrity is settled by Decision D-070; audit-access by Decision D-071 (`super_admin` day-one default; explicit `audit:view` / `audit:export` for others). Deployment, availability, backup, and recovery targets belong to `architecture.md`; this PRD adds no numerical SLO or delivery guarantee.

## 13. MVP acceptance obligations

These are required demonstrations, not statements that tests have already passed.

1. **End-to-end journey:** Automated and manual integration evidence covers opportunity creation, configured approval, offer processing, allocation, invoice creation, reconciliation, commitment tracking, and authorized disclosure.
2. **Eligibility:** Unverified or restricted actors cannot submit offers; actors with overdue platform-fee debt cannot start new activity as participant or organizer, while a debt inside its 72-hour payment period restricts nothing (D-289); company representative authority is checked; organizer-participant separation is enforced.
3. **Offers:** One active offer per actor is maintained, revisions retain history, and direction, quantity, increment, and submission-window rules are enforced.
4. **Automated bidding:** User limits and opportunity rules are respected; stopping automation leaves the active offer intact; manual and automatic bidding are not subscription-gated.
5. **Scoring:** Exact-decimal evaluation demonstrates the auction/tender formulas, equal-price handling, quantity-score capping, exact-score ranking, and tie-break stages owned by `competition-rules.md`.
6. **Allocation:** Evidence covers lump-sum and divisible conditions, minimum failure, conditional selection, and reserve processing without altering locked conditions. No participant-count quorum applies: `competition-rules.md` §12.4 does not adopt one.
7. **Financial separation:** Uploaded receipts do not confirm payment; authorized reconciliation is required; each party's obligation and independent state are retained.
8. **Confirmation and disclosure:** The required confirmation and a final allocation are checked before disclosure, and no signature is asked (D-288); the disclosure establishes the transaction and records each party's fee debt once. Public rankings and notifications do not leak identity before authorization.
9. **Failure paths:** FX outage preserves results while holding financial finalization; response-deadline expiry is distinguished from debt recorded after establishment, and outstanding debt from overdue debt (D-289); external contracts are not automatically cancelled by a fee failure.
10. **Configuration and time:** Disclosed parameters, lock boundaries, localization, UTC storage, and Tehran presentation behave according to their owners.
11. **Audit:** Event, read/write coverage, access restrictions, integrity, required retention, and authorized exports are demonstrated against a defined coverage map.
12. **State independence:** Tests show that opportunity, allocation, commitment, invoice/payment, and external-contract states do not undergo unsupported coupled transitions, including `Closed, allocated` without requiring fee settlement or main-contract completion (Decision D-006).

Unresolved source conflicts prevent claiming acceptance of the affected behavior until the governing decision is recorded. No passing result is inferred from this document's final reproduction status.

## 14. Open decisions and conflicts

The following remain explicit:

- ~~Exact mappings among `admin`, `super_admin`, `financial_admin`, `finance`, `auditor`…~~ **Largely settled by D-071 / D-075 / D-076 / D-079 / D-090** (see `rbac.md` Section 15).
- ~~Routine cancellation versus exceptional cancellation…~~ **Settled by D-024 / D-075.**
- ~~Lock boundaries…~~ **Settled by D-016 / D-069.**
- Remaining competition gaps owned by `competition-rules.md` outside resolved Decision D-003 / D-004 / D-008 through D-015 items (for example any unresolved interaction between competition-time extensions in Section 7 and Automatic Extension remainder publication)—noting D-025 unused competition-time extensions.
- Remaining provider status-mapping detail beyond D-045 / D-073; disclosure ownership settled by D-064.
- Remaining financial ops gaps (tariff defaults settled by D-046/D-047; payment deadline by D-033; partial payment by D-030; platform refunds out of MVP under D-031; no debt waiver under D-032; prepayment/guarantees out of MVP under Decision D-026).
- Approval of proposed behavioral tiers and the complete penalty/appeal process.
- ~~Complete all-read/write audit instrumentation and historical-reference reconstruction.~~ **Superseded for MVP by Decisions D-070 / D-072** (snapshot integrity; critical-action + sensitive-read coverage).
- Detailed reporting definitions and any support or dispute-handling workflow beyond the established capabilities.
- Decision D-138 records a Main-user access-policy design baseline in `access-policy-management.md`. It is not an included MVP deliverable, not implemented, and not a production access rule. Domain conflicts in that file block activation. Section 10 proposals in that file are not decisions and do not expand this section's scope.

No undocumented permission, threshold, formula, deadline, sanction, financial path, or state transition is supplied to close these items.

## 15. Evidence and coverage limits

### Canonical PRD

`Docs v2.0.zip/prd-mvp.md` was returned as an archive-derived representation reporting 89 lines. Relevant locations are:

- Lines 5–24: Purpose and MVP scope.
- Lines 26–35: Accounts, roles, and identity privacy.
- Lines 37–47: Opportunity and administrative requirements.
- Lines 49–61: Competition, currency, score equations, ranking, and withdrawal.
- Lines 63–68: Allocation, invoices, commitments, disclosure, and penalties.
- Lines 70–74: Non-functional requirements.
- Lines 76–84: Original combined lifecycle summary.
- Lines 86–89: Acceptance highlights, including the all-read/write audit requirement.

**Decision D-091:** Truncated trailing evidence text formerly continuing past this section (historically mid-word “The final retri…”) has been removed. No synthetic recovery. Later executable gaps require Decision Log entries.
