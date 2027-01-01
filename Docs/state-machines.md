# State Machines

Identity restrictions on signing, published opportunities and active competitions are decided by D-229, D-237 and D-238 (approved, not yet implemented).

Decision D-236 items 40 to 48 (approved, not yet implemented): planned disruptive Maintenance needs an expected start and end and is blocked while it conflicts with competitions, reservations or commercial deadlines. A paused deadline and the reservation it holds are not a conflict (D-261, TD-031).

Decision D-242 (approved, not yet implemented): during an identity freeze the competition end is not extended, while the affected confirmation deadlines of unrestricted winners and invited reserves are paused and later resume with their remaining time. No signature deadline exists (D-288).

## 1. Purpose and Authority

> **Superseded by Decision D-288 (2026-12-28).** No transaction-specific signature, certificate, signature provider or commitment signing exists, and no other acceptance step replaces it. A transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation. Text here about commitment signing, signature deadlines and signature providers is kept as history and is not an active rule.

This document owns lifecycle boundaries, state-transition semantics, and cross-lifecycle guards for opportunities and their associated records.

It defines how competition, allocation, commitments, invoices, fee collection, and external goods-contract tracking remain independent while exchanging authorized events.

It does not introduce missing business rules through new state names, technical defaults, or assumed workflow ordering.

### 1.1 Related Rule Owners

The following documents remain authoritative for their respective executable rules:

- [documentation-governance.md](documentation-governance.md): source precedence, rule ownership, and change governance.
- [competition-rules.md](competition-rules.md): offer admission, amendments, withdrawal, scoring, ranking, extensions, allocation feasibility, and reserve selection.
- [opportunity-publishing.md](opportunity-publishing.md): opportunity preparation, submission, publication requirements, and publication configuration.
- [rbac.md](rbac.md): permissions, authorized actors, and segregation of duties.
- [kyc-eligibility.md](kyc-eligibility.md): identity verification, representative authority, and participation restrictions.
- [access-policy-management.md](access-policy-management.md): design ceilings only. It adds no state and no transition. Proposed text in its §10 is not a guard.
- [commitment-contract-tracking.md](commitment-contract-tracking.md): commitment requirements, the code confirmations of D-291, disclosure prerequisites, and external-contract tracking.
- [fees-invoices-payment.md](fees-invoices-payment.md): tariffs, fee obligations, invoicing, payment review, debt, refunds, and financial restrictions.
- [fx-rate-policy.md](fx-rate-policy.md): rate fixing, rate availability, corrections, and financial-finalization holds.
- [notifications.md](notifications.md): notification recipients, content, and delivery.
- [audit-log.md](audit-log.md): audit records, access, integrity, and retention.
- [architecture.md](architecture.md): persistence, transaction boundaries, event transport, integration, and idempotency.

A lifecycle guard references its business-rule owner rather than creating a second definition of the rule.

References to replacement drafts or planned documents do not imply that those documents have been approved.

### 1.2 State-Name Conventions

Backticked names identified as baseline states reproduce identifiers or labels found in `Docs v2.0.zip`.

Baseline opportunity labels are presentation labels. Their appearance here does not establish a database enum, API spelling, or migration mapping.

Where no complete source-backed state vocabulary exists, this document describes lifecycle facts and transitions in ordinary language. Such descriptions must not be converted into new persisted identifiers without an explicit mapping decision.

Event names are not state names. A provider status, receipt-review result, or notification category must not automatically become a platform lifecycle state.

## 2. Independent Lifecycles

Registration, email verification, password creation, limited-dashboard access, individual KYC, company KYB, representative/signing authority, and participation eligibility remain independent of opportunity state (`user-registration-authentication.md`). Proposed KYC **display** labels in that specification §13 are not new executable opportunity states; mapping to durable verification statuses is owned with `kyc-eligibility.md` / `data-models.md` without inventing unapproved technical enums here.

The following records must maintain independent lifecycle information:

1. The opportunity.
2. Each allocation and its reservation history.
3. Each party's code-verified confirmation of the result (D-291).
4. Each invoice.
5. Fee collection and payment evidence associated with an invoice.
6. The external goods contract.

Offer validity and version history, verification status, participation restrictions, and FX availability are related records or dependencies. They must not be compressed into the opportunity state.

The primary source explicitly requires this separation in `Final v4.9.docx`, page 12. The corresponding PDF discussion appears on pages 12–13.

### 2.1 Consequences of Separation

- Competition end does not prove allocation finalization.
- Provisional selection does not prove that both parties have confirmed.
- One party's confirmation does not represent the other party's confirmation.
- Invoice creation does not prove payment.
- Receipt upload does not prove actual collection.
- Payment confirmation does not prove goods-contract performance.
- External-contract failure does not automatically invalidate independent allocations.
- Fee non-payment after establishment does not automatically cancel the goods contract or select a reserve.

A combined dashboard may summarize these records, but its summary must not replace their separate states.

### 2.2 Legacy Payment States

The primary transition table contains a legacy sequence equivalent to allocation, fee payment, and completed closure.

The same source explicitly states that fee-payment and fee-confirmation states are not primary opportunity states.

Accordingly:

- Fee payment and fee confirmation belong to the financial lifecycle.
- The legacy payment-to-completion row is not an executable opportunity transition.
- Reviewing a bank receipt is not a sufficient opportunity-completion guard.
- No replacement successful-closure guard is inferred from that row.

## 3. Transition Requirements

A transition must identify its initiating event, applicable current state, target state or lifecycle result, authorized actor, and business guard.

Where applicable, its evidence must also identify:

- The affected record and offer version.
- The effective rule version.
- The decision time.
- The responsible actor or automated process.
- A rejection, cancellation, correction, or exception reason.
- Calculation impact and related reservation changes.

The record format is owned by `audit-log.md` and `architecture.md`.

### 3.1 Actor and Guard Enforcement

A transition is not authorized merely because it is available in an administrative screen or mentioned in an event payload.

The initiating actor must have the permission defined in `rbac.md`, and the transition must satisfy its business guard.

`System` means automated execution of an approved rule. It does not grant discretion to invent an extension, alter ranking, approve a payment, or waive a prerequisite.

### 3.2 Repeated Events and Integration Results

Repeated delivery of the same event must not duplicate an allocation, invoice, payment confirmation, result confirmation, or identity disclosure.

The baseline architecture explicitly requires idempotent event consumers and payment-confirmation endpoints. The technical mechanism is owned by `architecture.md`.

A delivery retry is not a new business decision. An integration failure must not be reported as successful completion of the affected prerequisite.

### 3.3 History Preservation

Opportunity cancellation, rejected publication, offer replacement, reservation expiry, and corrected financial decisions must preserve their relevant history.

Permanent opportunity deletion must not substitute for cancellation or closure.

## 4. Opportunity Lifecycle

### 4.1 Source-Backed Labels

The detailed baseline in `opportunity-publishing.md`, together with Decision D-006, uses:

- `Draft`.
- `Pending approval`.
- `Published`.
- `Active`.
- `Extended`.
- `Ended`.
- `Allocating`.
- `Closed, allocated`.
- `Closed, no winner`.
- `Cancelled`.

`Extended` appears as an intermediate transition condition or state. The source does not establish a required persistence duration for it.

`Closed, allocated` is the successful whole-opportunity terminal label approved in Decision D-006.

The abbreviated PRD lifecycle uses `Pending Approval` and `Closed / Evaluating`. These are legacy summary labels, not additional states to place alongside the detailed lifecycle.

Notification terms such as review, paused, and completed do not establish additional opportunity states.

### 4.2 Draft to Pending Approval

**Transition:** `Draft` → `Pending approval`.

**Initiator:** Organizer.

**Guard:** The publication requirements in `opportunity-publishing.md` are satisfied, including required fields, valid competition settings under `competition-rules.md`, and Decision D-022 minimum start lead time (`scheduled_start >= submission_time + X hours`).

**Effects:** The opportunity enters the configured publication-review path. Submission does not itself approve or publish it. The submission timestamp anchors the Decision D-022 lead-time check for later approval.

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 88–94; `Final v4.9.docx`, publication-transition table.

### 4.3 Pending Approval to Published

**Transition:** `Pending approval` → `Published`.

**Initiator:** The authorized approval path, including an Approver, Admin, or approved automatic-approval process where configured.

**Guard:** The configured approval path has completed successfully; the owning organizer still has remaining daily publication quota under Decision D-020; and the scheduled start satisfies Decision D-022 (not in the past at approval, and not inside the prohibited minimum lead window from the draft-submission moment).

**Effects:** Publication locks become applicable according to the owning rules. Publication does not imply that the competition has started. A successful organizer-attributed transition into `Published` consumes one unit of that organizer’s daily publication quota. Restoration (approved, not yet implemented): D-215, D-232 and D-241 give a consumed publication quota back in the cases they name. Restoration is limited to the original publication day, Asia/Tehran (D-253).

Approver count, assigned roles, sequential or parallel routing, automatic-approval criteria, the organizer daily publication limit, and the minimum start lead time `X` are configuration decisions. This state machine does not hard-code an approver count, a numeric daily limit, or the value of `X`.

The administrative baseline mentions a default of one or more designated approvals for certain opportunity categories. That text must not become a universal one-approver transition guard.

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 42 and 98–102; `admin-panel.md`, lines 82–84 and 140.

### 4.4 Publication Rejection

**Transition:** `Pending approval` → `Draft`.

**Initiator:** Authorized Approver or Admin under `rbac.md`.

**Guard:** A publication rejection decision has been recorded.

**Effects:** The rejection reason is preserved and shown to the Organizer under Decision D-019. The organizer may correct the draft and submit it again through the applicable path.

Rejection is not cancellation or permanent deletion.

**Decision D-020:** There is no hard-coded per-opportunity resubmission cap. Organizer publication throughput is governed by the Admin Panel’s configurable daily publication limit. Each successful organizer-attributed transition into `Published` consumes one unit of that day’s quota; Automatic Extension remainder creations (Decision D-010) do not. Restoration (approved, not yet implemented): D-215, D-232 and D-241 give a consumed publication quota back in the cases they name. Restoration is limited to the original publication day, Asia/Tehran (D-253).

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 109–113.

### 4.5 Published to Active

Exceptions (approved, not yet implemented): the opportunity is cancelled instead of started when the start falls in Maintenance or its state cannot be determined (D-227 item 2, D-232), and, under an organizer revocation, suspended, and cancelled only if the restriction remains at the start (D-238).

**Transition:** `Published` → `Active`.

**Initiator:** System.

**Guard:** The scheduled competition start has been reached and the opportunity remains eligible to start.

**Effects:** Offer admission becomes available subject to the competition window and participant eligibility. Under Decisions D-014 and D-015 / `competition-rules.md` Section 4.5, the offer window is `[start_time, end_time)` at millisecond precision: submissions are accepted at and after `start_time`, and only while strictly before `end_time`.

No separate scheduled-state identifier is introduced; `Published` covers the source-backed period before activation.

**Decision D-204:** this transition does not run while Maintenance Mode is active or its state cannot be determined. Not implemented yet.

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 117–120.

### 4.6 Extension During Active Competition

**Transition:** `Active` → `Extended` → `Active`.

**Initiator:** System.

**Decision D-025:** This transition is **not utilized**. Competition-time extensions are not part of the platform workflow. Do not execute `Active` → `Extended` → `Active` as a bidding-deadline extension.

**Effects:** None for product behavior. Scheduled end → allocation → Automatic Extension remainder rules under Decisions D-008–D-010 remain authoritative for post-end remainder handling.

Extension interaction conflicts with Automatic Extension do not apply because competition-time extensions are not used.

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 122–131.

### 4.7 Competition End

Exception (approved, not yet implemented): a competition frozen for identity reasons whose end has passed is cancelled without winners and is not allocated (D-243 item 3).

**Transition:** `Active` → `Ended`.

**Initiator:** System.

**Guard (Decision D-025):** The scheduled competition end time has been reached. Competition-time extensions are not applied.

**Effects:** Ordinary offer submission and revision end according to the competition-window rules in `competition-rules.md` Section 4.5 (Decisions D-014 and D-015): the window is `[start_time, end_time)` at millisecond precision. The effective offer set and decision inputs must remain reconstructable.

This event supplies the actual competition-end reference required by the FX policy. Rate availability and financial finalization remain separate concerns.

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 136–138; `Final v4.9.docx`, page 12.

### 4.8 Conditional Extension After an End Event

**Transition:** `Ended` → `Extended`.

**Initiator:** System.

**Decision D-025:** This transition is **not utilized**. Competition-time extensions are not part of the platform workflow. Do not execute `Ended` → `Extended` as a post-end bidding reopening.

The primary source explicitly includes this transition. It is not authority for discretionary reopening, changing competition conditions, or extending after allocation announcement outside the approved rule.

The continuation follows the applicable extension path. Any actual-end or FX consequence must follow `competition-rules.md` and `fx-rate-policy.md`; this document does not invent a rate-reset procedure. (No competition-time extensions: D-025, D-242, D-243.)

**Evidence:** `Final v4.9.docx`, page 12.

### 4.9 Entry into Allocation

**Transition:** `Ended` → `Allocating`.

**Initiator:** System.

**Guard:** Valid offers exist and an allocation can be formed under the announced, locked conditions.

**Effects:** The allocation process begins. Individual selections remain provisional until their own finalization guards are satisfied.

An allocation job starting does not, by itself, create a finalized winner, a collected fee, or a completed contract.

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 143–147; `Final v4.9.docx`, page 12.

### 4.10 End Without a Winner

**Transition:** `Ended` → `Closed, no winner`.

**Initiator:** System.

**Guard:** No valid offer exists, or no feasible allocation meets the required minimum total under `competition-rules.md`.

**Effects:** The failure reason is recorded. A failed minimum-total outcome does not create a finalized allocation or a fee for that outcome.

A minimum participant count is not a substitute for the minimum aggregate quantity.

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 149–158; `Final v4.9.docx`, page 12.

### 4.11 Failure During Allocation Resolution

**Transition:** `Allocating` → `Closed, no winner`, where the failed outcome applies to the opportunity as a whole.

**Initiator:** System, with the allocation-rule result recorded.

**Guard:** After resolving provisional selections and reserves, the applicable minimum conditions cannot be met.

Where independent eligible allocations can continue while preserving the minimum total, the failed remainder must be represented separately. A no-winner result for that remainder must not label the entire opportunity as having no winners.

Under Decision D-006, an opportunity may still reach `Closed, allocated` when every selected allocation has been finalized, even if an unallocated remainder was handled separately under Decisions D-008 and D-009 (one automatic new opportunity for remaining quantity, or remainder closure when Automatic Extension is disabled). The remainder handling must not be mislabeled as whole-opportunity `Closed, no winner` when selected allocations were successfully finalized.

### 4.11A Automatic Extension Remainder Publication

Decision D-236 items 22 to 30 (approved, not yet implemented): the parent approval also covers the projected remainder schedule and its operating-hour exceptions.

**Event:** After rank-order allocation on a parent opportunity, remaining quantity is not taken by subsequent eligible participants or reserves, and Automatic Extension is enabled.

**Initiator:** System.

**Result (Decisions D-009 and D-010):** The system creates one new opportunity exclusively for that remaining quantity, inheriting the same product terms, rules, and policies. This may occur at most once for that remainder chain. Decision D-264 (approved, not yet implemented): a remainder whose approved schedule is no longer feasible is not published (TD-032).

**Initial state (Decision D-010):** The remainder opportunity is created directly in `Published`. Human publication approval (`Pending approval`) is skipped because the Automatic Extension option and parameters were already approved when the parent opportunity was published.

**Activation:** The ordinary `Published` → `Active` transition applies when the configured competition start is reached. If the configured start is immediate or already reached, the system activates under that same rule. No separate `Scheduled` state identifier is introduced. A remainder whose approved schedule has passed is not published (D-264, TD-032).

Thereafter the remainder opportunity is its own lifecycle record for later transitions (extension during competition, end, allocation, closure, cancellation), subject to Decision D-009’s prohibition on a further Automatic Extension publication from that remainder chain.

This event does not finalize or cancel selected parent allocations and does not itself satisfy fee settlement or main-contract completion.

**Evidence:** Decisions D-006, D-008, D-009, and D-010; `opportunity-publishing.md` Automatic Extension remainder publication path.

**Decision D-203:** the remainder record omits the parent's Minimum Total Allocation and Full Completion Required conditions, keeps its other conditions and bound undertaking versions, and is created at most once per chain, idempotently.

### 4.12 Cancellation

System cancellation (approved, not yet implemented): D-227, D-232, D-238 and D-243 add cancellation by the platform itself, without an automatic organizer penalty for the cancellation and without counting toward the self-cancel threshold.

**Source-backed transitions (Decision D-024):**
- `Draft` → `Cancelled` (organizer; zero penalty; does not count toward threshold `X`).
- `Published` or `Active` → `Cancelled` (owning organizer self-cancel, or authorized admin/`opportunity:cancel` path).

**Initiator:** Owning organizer under Decision D-024, or an administrative actor explicitly authorized by `rbac.md`.

**Guard:** Recorded reason required. Organizer post-publication self-cancel is permitted with or without valid offers. Essential-term rewrite remains forbidden; this transition cancels rather than edits locked terms.

**Effects:** The reason and decision are preserved. For organizer post-publication self-cancel: immediate notifications to all participating actors; negative penalty score for the organizer (**Decision D-050 documented default −1 point**, Admin-overridable); increment of the organizer’s cumulative post-publication self-cancel count; if count reaches threshold **`X`** (Decision D-049 documented default **`X = 3`**, Admin-overridable), the organizer account enters `Under Review` (blocks create/publish until administrator clearance). Admin cancels do not increment that organizer self-cancel count.

Cancellation does not independently determine a refund, debt write-off, or external-contract cancellation.

The available sources do not establish cancellation from every lifecycle state. No wildcard transition from any state is introduced here.

**Evidence:** `Docs v2.0.zip/opportunity-publishing.md`, lines 162–169 and 212–219; `admin-panel.md`, line 143.

### 4.13 Successful Opportunity Closure

**Transition:** `Allocating` → `Closed, allocated`.

**Initiator:** System.

**Decision D-006 (2026-12-03):**

**Guard:** Every selected allocation for the opportunity has been established by the code-verified confirmations of the organizer and of the selected participant and the disclosure that follows them (Decision D-291, which replaced the working reading of D-288 and answered OD-090); no commitment or signature is part of it since D-288, under the owning rules in `competition-rules.md`, `commitment-contract-tracking.md`, and this document's allocation lifecycle.

**Not required for this transition:**

- Platform fee collection or payment confirmation.
- Absence of outstanding or overdue platform-fee debt.
- Completion or performance of the external main contract.

**Effects:**

- The opportunity records the successful terminal status `Closed, allocated`.
- Platform fees remain on their independent financial lifecycle under `fees-invoices-payment.md`.
- Any unpaid platform fee is recorded as debt of the responsible actor under that financial owner.
- Overdue debt (D-289), not debt inside its payment period, affects participation eligibility through `kyc-eligibility.md`; it is not an additional guard for this opportunity transition.
- Main-contract tracking remains on its independent lifecycle under `commitment-contract-tracking.md`.

This transition does not:

- Equate opportunity success with payment confirmation.
- Collapse invoice, fee-collection, commitment, or main-contract states into the opportunity state.
- Treat the first finalized allocation alone as sufficient while other selected allocations remain unfinalized.
- Treat `Allocating` as a permanent successful state.

Legacy fee-payment-to-completion opportunity wording is not adopted as the executable guard.

## 5. Offer Lifecycle and Versions

### 5.1 Source Coverage

The sources establish offer admission, validity, revisions, permitted withdrawal, and exceptional invalidation, but do not supply a complete canonical offer-state enum.

The following are semantic lifecycle results, not newly assigned persisted identifiers.

### 5.2 Admission or Rejection

**Event:** A participant submits an offer.

**Guards:** The opportunity accepts submissions, the participant is eligible, and the offer satisfies `competition-rules.md`.

**Valid result:** The offer enters the effective valid-offer set.

**Invalid result:** The submission is rejected with its reason and is excluded before scoring.

An invalid offer must not be represented as a valid zero-scoring offer.

### 5.3 Revision

An accepted valid revision becomes the offer's effective version. It receives a new system-recorded submission time, at millisecond precision, and a new system-assigned unique sequential registration number. A rejected revision changes neither the effective version nor its tie-breaking values.

For exactly equal final scores, compare the effective versions' submission times first. If those timestamps are also equal, the smaller sequential registration number takes precedence, as specified in `competition-rules.md`, Sections 5.6 and 11.

Automatic revisions may change price only; they must preserve quantity and all other offer fields.

### 5.4 Withdrawal and Exceptional Invalidation

A permitted withdrawal removes the offer from active competition while preserving its history.

Outside the permitted window, invalidation requires the documented exception route and authorized review.

After provisional selection, the reserved terms are locked. The participant must not be routed through an unrestricted offer-edit or withdrawal action to bypass the allocation lifecycle.

### 5.5 Ranking Updates

Admission, valid revision, and exit from competition trigger the recalculation required by `competition-rules.md`.

A ranking change does not itself finalize or cancel an allocation.

### 5.6 Automatic-Bidding Control

Automatic bidding follows `competition-rules.md`, Section 6. It changes price only and must preserve the participant's quantity and all other participant-configurable offer fields.

At a scheduled check, being ranked first causes no submission and does not stop the instruction. The next periodic check remains scheduled while the instruction is enabled.

When the participant is not ranked first, the system evaluates valid candidate prices under the applicable limits, valid-increment rules, opportunity rules, ranking rules, and scoring factors. It selects the lowest valid candidate price in the applicable price progression that would actually place the participant's offer first.

If no valid first-rank-achieving price exists within the participant's configured limit and the applicable opportunity rules, the system stops the automatic-bidding instruction. It must not remain enabled for further periodic checks or submit a price that fails to achieve first rank. The system must immediately notify the participant of the stop. Notification channels, templates, and delivery and retry parameters remain governed by `notifications.md` and the applicable administrative configuration.

When multiple automatic checks are pending, the system processes them sequentially in queue-arrival order. If checks are recorded with the same queue-arrival instant, the system processes them in ascending order of their unique sequential queue-entry numbers, smaller first. A queue-entry number is distinct from the system-assigned unique sequential registration number assigned to an accepted offer or revision version.

Before accepting each check, the system re-reads the current ranking and relevant offer state after the preceding check has completed. It must not accept a check based solely on a ranking or offer state read before an earlier queued check has completed.

The participant may also stop the instruction. Stopping changes future automated activity only; it does not withdraw, invalidate, or supersede the participant's effective offer and does not terminate the competition.

Scheduling after enable on an already-active offer, after an interval change, and after re-enabling a stopped instruction follows `competition-rules.md` Section 6.7 (Decision D-004): the next check runs one configured interval after the triggering event; no immediate check runs at that event.


### 5.7 Expiry Terminology

The baseline PRD mentions automatic rejection of expired offers but does not establish a complete independent offer-expiry definition or timer.

Competition closure must not therefore be implemented as rejection of every valid offer needed for allocation.

Any independent expiry mechanism requires its approved trigger and mapping in `competition-rules.md`.

## 6. Allocation, Reservation, and Reserve Lifecycle

### 6.1 Independent Allocation Records

Each allocation must represent its own selection result, provisional or finalized condition, quantity, reservation validity, and confirmation or expiry outcome.

The source does not supply a complete English allocation-state enum. The lifecycle below defines semantic boundaries without assigning new enum names.

### 6.2 Provisional Selection

**Event:** The allocation process selects a feasible offer under `competition-rules.md`.

**Result:** The selection is provisional, and the relevant quantity is reserved while the required confirmations are resolved.

Provisional selection is not unconditional allocation finalization or permission to disclose identities.

A reserve participant waiting for possible invitation is distinct from the reservation of quantity for a provisionally selected participant.

### 6.3 Confirmation Resolution

> **Superseded by Decision D-288 (2026-12-28).** No transaction-specific signature, certificate, signature provider or commitment signing exists, and no other acceptance step replaces it. A transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation. Text here about commitment signing, signature deadlines and signature providers is kept as history and is not an active rule.

**Decision D-291 (2026-12-29):** after the results are final and announced, the organizer and each selected participant confirm with a one-time code inside 24 hours of the announcement. When both confirmations of an allocation exist, its counterparties are disclosed to each other; that establishes the transaction and records both fee debts at that moment. A participant who does not confirm loses the allocation and the next reserve is considered; an organizer who does not confirm suspends it for the Hamsu administrator. The working reading of D-288 (the selected party's confirmation alone makes the allocation final) no longer applies. Contract: `proposals/result-confirmation.md`. Approved, not yet implemented.

Each required party's confirmation is recorded independently.

Completion of the required process allows the allocation to advance under `commitment-contract-tracking.md` and `competition-rules.md`.

Under Decision D-006, allocation finalization for the opportunity transition to `Closed, allocated` depends on the owning allocation rules: an allocation is final when it is established: both code-verified confirmations and the disclosure (Decision D-291, which replaced the working reading of D-288 and answered OD-090); no commitment or signature is part of it since D-288. Platform fee collection and payment confirmation are not prerequisites for that allocation finalization or for the whole-opportunity `Closed, allocated` transition.

Identity-disclosure prerequisites remain owned by `commitment-contract-tracking.md` and `fees-invoices-payment.md` and must not be collapsed into the opportunity-closure guard.

### 6.4 Reservation Expiry and Quantity Release

**Event (Decision D-038):** The configured **response** deadline expires without confirmation. (Before D-288 also: the signature-completion deadline expired without a valid required signature; that deadline no longer exists.)

**Result:** The reservation expires automatically, the affected quantity is released, and next-reserve invitation proceeds under Section 6.5 / Decision D-039 when guards are satisfied. Exceptions (approved, not yet implemented): a selected participant whose identity verification is revoked is held for legal review (D-237 item 2), while under passport expiry the release proceeds without penalty (D-237 item 1); an unsigned contract of a restricted organizer is referred, not cancelled (D-240); deadlines paused during a freeze do not expire (D-242). While the organizer is identity-restricted during signing, the winner’s deadline is paused and the allocation preserved (D-247 to D-249). **Exceptions (approved, not yet implemented):** the confirmation deadline pauses while the organizer is identity-restricted, with no reserve meanwhile (D-260); no reserve is invited while an organizer deadline expiry is under review (D-259).

**Documented defaults (Decision D-038):** response **24 hours** from selection notification, Admin-configurable globally or per category and disclosed as required by the business rules. The signature-completion deadline was removed (D-288, D-314).

Release of a provisional reservation is not cancellation of an already established external goods contract.

### 6.5 Reserve Invitation

**Exceptions (approved, not yet implemented):** the confirmation deadline pauses while the organizer is identity-restricted, with no reserve meanwhile (D-260); no reserve is invited while an organizer deadline expiry is under review (D-259).

**Event:** The affected quantity becomes available for an eligible replacement after a provisional reservation is released (including Decision D-038 deadline expiry).

**Decision D-039 (2026-12-04)** — supersedes Decision D-007 for MVP:

**Policy:** Global platform-level automatic successive reserve invitation. Not configured per opportunity at creation. No human-approval gate and no blocked-until-configured wait for MVP.

**Guards:**

- A valid next eligible reserve exists under the pre-established ranking criteria.
- The announced allocation conditions remain satisfied.

**Behavior:** The system **immediately** invites the next eligible, highest-ranked backup/reserve participant without manual intervention, so allocation progression is continuous and uninterrupted.

**Result when guards are satisfied:** The next valid reserve is invited for confirmation (Decision D-038 clocks apply to the new invitee).

An invitation is not acceptance or finalized allocation. No role receives an unrestricted manual “replace winner” permission.

### 6.6 Exhausted or Rejected Reserves

When reserves are exhausted, rejected, or expired, independent eligible allocations may continue only under the minimum-total conditions in `competition-rules.md`.

An affected remainder may close without a winner. This does not authorize automatic cancellation of unrelated eligible allocations.

The source does not specify a general rollback rule when the minimum total is lost after allocations have already been finalized. That case must not be implemented as an automatic reversal of finalized allocations.

**Decisions D-198 and D-203:** the case where the minimum total or full completion is lost after some contracts were concluded is now specified: no reversal and no hold for this reason; the competition closes with its concluded allocations and the remainder follows 4.11A or closes without a winner.

### 6.7 Non-Payment After Establishment

Non-collection after establishment enters the applicable financial review or debt process.

It does not automatically:

- Expire a provisional reservation that no longer exists.
- Cancel the external goods contract.
- Invite a reserve.
- Reopen competition.

**Evidence:** `Final v4.9.docx`, page 12; `Final v4.9.pdf`, page 13; `Docs v2.0.zip/commitment-contract-tracking.md`, lines 40–52.

## 7. Commitment Lifecycle

> **Superseded by Decision D-288 (2026-12-28).** No transaction-specific signature, certificate, signature provider or commitment signing exists, and no other acceptance step replaces it. A transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation. Text here about commitment signing, signature deadlines and signature providers is kept as history and is not an active rule.

### 7.1 Per-Party Records

The organizer and the selected participant each confirm the result with a one-time code (D-291). Each confirmation is recorded independently. A combined display may summarize completion only after both are recorded.

The platform commitment is distinct from the external goods contract.

### 7.2 Signature Integration (removed)

Removed by Decisions D-288 and D-314: no signature provider is integrated. The earlier requirements are in the history of this file and in the Decision Log.

### 7.3 Completion and Deadlines

Completion requires both code-verified confirmations and the disclosure that follows them (D-291).

Each debt's payment period starts when that transaction is established (Decisions D-283, D-288, D-289; before D-288, at that party’s valid commitment signature under D-033), with a documented default of **3 calendar days (72 hours)**, configurable globally or per category in the Admin Panel. The response deadline remains a separate configurable parameter; the signature deadline no longer exists (D-288). **Exception (D-251, approved, not yet implemented):** while the organizer is identity-restricted, a winner’s fee deadline is paused or does not start, and reminders and overdue status stop with it.

The start of each party's fee clock is the establishment of the transaction (D-283, D-288); `fees-invoices-payment.md` owns it.

### 7.4 Failure to Complete

Failure to confirm or sign within the applicable provisional-selection period is handled through the reservation lifecycle.

It must not be represented as failed bank collection unless an actual payment event has failed.

**Evidence:** `Docs v2.0.zip/commitment-contract-tracking.md`, lines 19–34 and 40–48; `Final v4.9.pdf`, page 9.

## 8. Invoice Lifecycle

### 8.1 Invoice Independence

The organizer and winner have separate fee obligations and separate invoices under `fees-invoices-payment.md`.

Invoice existence, amount, due date, payment evidence, actual collection, and external-contract status are distinct facts.

The sources do not provide a complete invoice-state enum. The collection statuses in Section 9 must not automatically be copied into an invoice enum.

### 8.2 Allocation and Invoice Creation

No finalized allocation or fee is created for an allocation outcome that fails the minimum-total requirement.

The baseline PRD associates invoice issuance with successful allocation. The baseline architecture requires strong consistency for allocation and fee-invoice creation in the same database transaction. Under Decisions D-282 and D-288 (TD-040) a provisional allocation shows nothing as owed: a waiting obligation is written in the allocation transaction, and the invoice and the debt are created together when the transaction is established. The cardinality of D-109 and the fee basis and rate fixed at the end of the competition are unchanged.

However, the available sources do not fully resolve:

- Whether every reference to allocation creation means provisional selection or finalized allocation.
- (Settled by D-288 and TD-040: the invoice is created when the transaction is established.)
- The complete prerequisite set for the invoice record itself.

The architecture's transaction requirement does not decide these business meanings.

The approved invoice trigger must be defined in `fees-invoices-payment.md`; the corresponding transition and technical transaction must then use that same trigger.

A provisional selection must not be treated as authority to issue a charge merely because an `allocation.created` event exists.

### 8.3 Due Date Versus Creation Time

The primary source places the normal fee due date and payment period after commitment signature. Decisions D-283 and D-288 replace that: the period starts when the transaction is established.

This does not establish that the invoice record must be created at that same moment.

Invoice creation time, fee recognition, deadline start, and collection must remain distinguishable.

### 8.4 Corrections, Cancellation, and Refunds

The lifecycle must not infer an invoice cancellation, credit adjustment, refund entitlement, or debt write-off solely from an opportunity or allocation status change.

The necessary financial rules and approval path belong to `fees-invoices-payment.md`. Their complete transition semantics are not established by the available baseline.

## 9. Fee Collection and Payment Evidence

### 9.1 Source-Backed Status Labels

The financial baseline lists:

- `Pending`.
- `Successful`.
- `Failed`.
- `Under review`.
- `Refunded`.
- `Partial payment`.

These labels apply to payment or collection records. They are not opportunity states.

The source lists the statuses but does not establish every permitted edge between them. This document therefore does not invent a complete transition graph or automatic initial status.

### 9.2 MVP Payment Method

MVP collection uses bank transfer and reconciliation with actual receipt in the official account.

The online payment gateway is inactive in the baseline. Gateway callbacks must not become an alternative confirmation route without an approved scope change.

### 9.3 Receipt Submission

**Event:** An authorized party submits receipt evidence and the required transaction information.

**Result:** Evidence becomes available for review.

Upload alone must not set `Successful`, confirm full collection, release a debt restriction, or unlock identity disclosure.

Receipt evidence and the payment record must remain distinguishable.

### 9.4 Review Results Versus Collection Status

The administrative baseline uses `Confirmed` and `Rejected` for receipt review.

Those labels must not automatically replace the financial statuses listed in Section 9.1.

For example, rejecting an unreadable or unsupported receipt does not prove that the underlying bank transfer failed. The exact mapping belongs to `fees-invoices-payment.md`.

### 9.5 Final Collection Confirmation

**Guard:** Actual receipt in the official account has been reconciled, and the authorized final confirmation has been recorded.

**Authority:** Follow Decision D-005 and `rbac.md` Section 6.8. Confirmation is permission-based: built-in holders are `super_admin` and `finance`, and the admin panel may grant the permission to custom roles. Organizers and participants cannot confirm their own payments.

Financial preparation or review may support the decision without independently becoming final collection confirmation.

### 9.6 Partial Payment

`Partial payment` must remain distinguishable from confirmed full collection.

The baseline does not fully define aggregation across transfers, tolerances, overpayment treatment, or the complete transition to a settled invoice.

Those rules must come from `fees-invoices-payment.md`; no tolerance or automatic completion threshold is introduced here.

### 9.7 Failure, Review, and Refund

`Failed`, `Under review`, and `Refunded` represent different financial outcomes.

The baseline does not provide complete retry, reversal, refund-approval, or refund-completion rules. An opportunity cancellation must not automatically set `Refunded`.

### 9.8 Overdue Debt and Restrictions

Failure to collect a due fee enters the documented debt and review process. It does not reuse the provisional-reservation timeout transition.

The primary source describes continuing debt and participation blocking under the relevant conditions. A debt inside its 72-hour payment period is outstanding but not overdue and bars nothing; a debt unpaid after that period is overdue and bars new activity as organizer and as participant until every overdue debt of that actor is settled, even if debts not yet due remain (Decision D-289). Financial restrictions must be recorded and enforced through the financial and eligibility owners.

The complete debt-clearance and restriction-release workflow is not specified in the baseline. Receipt upload is not debt settlement, and this document does not invent an automatic release event; Decisions D-282 and D-289 define it: verified full settlement of every overdue debt lifts the bar automatically.

Behavioral penalties remain separate from invoice status, debt amount, and competition score.

## 10. Identity Disclosure Gate

Identity disclosure is a controlled cross-lifecycle action, not an opportunity state.

### 10.1 Required Evidence (Decision D-017)

Disclosure is permitted only when:

- The results of the competition are confirmed.
- The organizer and the selected participant have each confirmed with a one-time code inside the confirmation window (D-291; superseded working reading under D-288: the selected party's confirmation inside the response deadline).

Since Decision D-288 no signature and no posted debt is a condition: the disclosure establishes the transaction and the fee debt is recorded after it. Before D-288 the conditions were both parties' commitment signatures and the posted fee debt.

Final fee collection is **not** required for disclosure. Receipt upload alone is insufficient.

### 10.2 Sequencing (Decision D-017)

Confirm, disclose (this establishes the transaction), then record the fee debt (D-288; before it: sign, post fee debt, then disclose). Final collection follows. Overdue debt, not debt inside its payment period, bars new participation and organizer activity (D-289) under `fees-invoices-payment.md` Section 10 and `kyc-eligibility.md`.

Do not require fee collection, a signature or any acceptance before disclosure. Do not treat provisional selection as disclosure authority.

### 10.3 Disclosure Effects

When the prerequisites above are satisfied and disclosure is authorized, the action follows the disclosure owner and is audited.

Disclosure must not independently mark an opportunity completed, an invoice paid/collected, or a goods contract fulfilled.

### 10.4 Establishment of the transaction (Decision D-288)

**Decision D-291 (2026-12-29), replacing the guard below:** after the results are final and announced, the organizer and each selected participant confirm with a one-time code inside 24 hours of the announcement. When both confirmations of an allocation exist, its counterparties are disclosed to each other; that establishes the transaction and records both fee debts at that moment. A participant who does not confirm loses the allocation and the next reserve is considered; an organizer who does not confirm suspends it for the Hamsu administrator. The working reading of D-288 (the selected party's confirmation alone makes the allocation final) no longer applies. Contract: `proposals/result-confirmation.md`. Approved, not yet implemented.

- **Guard:** confirmed and announced results, and the code-verified confirmations of the organizer and of the selected participant inside the confirmation window (Decision D-291; this replaced the working reading of D-288 and answered OD-090). No signature, certificate, payment, page view or administrator's action is part of it. While a party of the allocation is identity-restricted or its identity verification is revoked, the disclosure and the establishment are held, no fee is recorded, and the case goes to the existing review; the final rule is pending owner decision (OD-091).
- **Transition:** the platform discloses the counterparties of that allocation to each other, once, as a controlled and audited system event addressed only to that allocation's parties. Each allocation is independent of the others.
- **Effects:** the transaction is established; each liable party's invoice and fee debt are created from the waiting obligation (D-109 cardinality; while invoice issuance is off under D-205 the debt is recorded from the obligation and the invoice reference is added later); each debt's 72-hour payment period starts (D-283); no restriction applies during that period (D-289).
- **Recovery:** every effect is idempotent; a repeat never duplicates a fee, and a failure after the disclosure is retried without any action by the parties.

## 11. External Goods-Contract Tracking

The goods contract is external to the platform commitment and fee-collection workflows.

The platform reflects external status information through the integrated provider or authorized manual notifications, as defined by `commitment-contract-tracking.md`.

The baseline does not provide a canonical external-contract state enum. This document does not create one.

Provider-specific statuses require an explicit interpretation and mapping where platform behavior depends on them.

An external-contract update must not automatically:

- Confirm fee collection.
- Reopen competition.
- Cancel another independent allocation.
- Release debt.
- Select a reserve.

Conversely, fee non-payment after establishment does not automatically cancel the goods contract.

**Evidence:** `Docs v2.0.zip/commitment-contract-tracking.md`, lines 48–59; `Final v4.9.docx`, page 12.

## 12. Eligibility and Verification Dependencies

The status `revoked` (D-239) does not permit submission either.

Decision D-239 (approved, not yet implemented): Verified corresponds to `approved`; Revoked is a new status distinct from `rejected` (a request that was never valid); the other statuses stay. TD-026: the state of the verification and the state of a new request are kept apart until a renewal is approved.

Identity verification and representative authority are independent of opportunity state.

The canonical eligibility baseline supplies these operational verification identifiers:

- `not_started`.
- `submitted`.
- `under_review`.
- `approved`.
- `rejected`.
- `expired`.

These identifiers do not constitute a complete source-backed transition graph. Provider mappings and verification transitions belong to `kyc-eligibility.md`.

### 12.1 Submission Gate

Offer submission requires the applicable approved verification and representative authority, acceptance of opportunity rules, satisfaction of participation restrictions, and absence of overdue platform-fee debt (D-289) under `fees-invoices-payment.md` Section 10 and `kyc-eligibility.md` (Decision D-006).

A published, active, or `Closed, allocated` opportunity status does not override an actor's ineligibility, and opportunity closure does not clear debt.

The competition state tells a signed-in viewer whether it may take part (`viewerCanParticipate`) and, when not, why (`viewerParticipationReasons`), as fixed codes about the viewer's own account only: `OWN_COMPETITION` for the organizer of that competition, otherwise the codes of the identity decision that name something the account already knows or can act on. Every restriction, and every code the service does not know, is shown as the single code `RESTRICTED`, which names no cause. Both fields are feedback for the page: every offer command applies the gate again.

Where market and finance steps are open for test accounts only (Decision D-362), opportunity-service, competition-service and contract-service refuse every command of a signed-in account that identity does not report as a listed test account at that moment, with `403 SYNTHETIC_ACCOUNT_REQUIRED`, and decide it again for each command. Reads are not affected. The same holds for an operator's command that touches parties: payment confirmation and its withdrawal, receipt review, offer invalidation, a note, an extension and a cancellation of a confirmation review case, and the cause of a release go on only when identity reports every party of the command as a listed test account at that moment (`403 SYNTHETIC_ACCOUNT_REQUIRED`; `503 SYNTHETIC_STANDING_UNAVAILABLE` when identity cannot be read). A company party is never reported as one. The rule is lifted only in an environment named exactly `development` or `production` (`HAMSU_APP_ENV`), where that environment's own gates decide; Stage, a missing name and any other name keep it.

### 12.2 Representative Change

A proposed representative does not acquire submission authority before verification approval.

The eligibility baseline preserves the current representative until the replacement is approved and allows configured administrative restrictions during the change process. Amended by D-201 item 5 and TD-012: on known loss of authority the representative is deactivated at once.

A representative-change request must not silently replace the actor attributed to earlier offers or confirmations.

### 12.3 Later Verification or Restriction Changes

Running activity under expiry or revocation is now decided by D-229, D-237, D-238 and D-240 (approved, not yet implemented).

For expiry and revocation D-229 and the later decisions above govern. Otherwise the sources do not establish a universal rule that later verification expiry, representative change, or restriction automatically invalidates every previously admitted offer or finalized allocation.

Any such effect must follow an explicit rule in the eligibility and competition owners. It must not be inferred from a verification-state transition alone.

**Evidence:** `Docs v2.0.zip/kyc-eligibility.md`, lines 83–101, 172–200, and 269–282.

## 13. FX Availability and Financial Finalization

Rate fixing uses the actual competition end, including approved extensions, under `fx-rate-policy.md`. (No competition-time extensions: D-025, D-242, D-243.)

An applicable rate remains consistent across the opportunity, including eligible reserve replacements within the governing rules.

If the required valid rate is unavailable, financial finalization pauses while offers and competition results are preserved.

This is not a new opportunity-state enum and does not establish a competition suspension, cancellation, or reserve invitation.

Any approved fallback must satisfy the FX owner's source, timing, and authorization rules. A rate observed when an outage is resolved must not automatically replace the required end-time rate.

Resuming financial finalization requires the approved FX condition to be satisfied. It does not authorize an unrelated ranking change or a second competition-end event.

**Evidence:** `Final v4.9.docx`, page 5; `Docs v2.0.zip/fx-rate-policy.md`, lines 25–27 and 43–53.

## 14. Lifecycle Events and Technical Boundaries

### 14.1 Existing Event Names

The canonical architecture lists:

- `opportunity.published`.
- `opportunity.approved`.
- `offer.submitted`.
- `offer.rejected`.
- `offer.revised`.
- `allocation.created`.
- `reserve.invited`.
- `reserve.expired`.
- `commitment.signed`.
- `fee.invoice_issued`.
- `payment.confirmed`.
- `identity.revealed`.
- `contract.status_changed`.

The baseline event envelope includes `event_id`, `timestamp`, `aggregate_id`, `actor_id` or `anonymous_alias`, and `payload`.

These names are preserved as baseline identifiers. This document does not introduce replacement topic names.

### 14.2 Event Meaning

The existence of an event does not settle an unresolved business trigger.

In particular:

- `allocation.created` does not establish whether the allocation is provisional or finalized.
- `commitment.signed` must identify the relevant commitment and party; it does not inherently mean both parties have signed.
- `fee.invoice_issued` does not establish collection.
- `payment.confirmed` must represent the approved financial confirmation meaning, not receipt upload. It is written only together with a committed confirmation in `contract-service` (Decision D-176) and never for a payment dated after server time (Decision D-174).
- `payment.confirmation_withdrawn` (Decision D-175) states that a confirmation no longer stands. It does not delete the confirmation, is not a bank refund, and changes no contract, allocation or commitment. Its consequences are decided by D-177 (`proposals/FEE-settlement-integration.md` §C.2): the fee invoice's settlement status is recomputed from the confirmations that still stand (`settled`, otherwise `debt_posted` or `issued`), the settled-volume credit is reversed by an appended row, and a withdrawal that arrives before its confirmation is kept so that the confirmation never counts. `competition-service` consumes it; no publisher runs yet.
- `identity.revealed` records an authorized disclosure result; it is not permission to bypass its guard.
- `contract.status_changed` does not represent an opportunity or payment-state change.

The architecture's list order does not define workflow order.

### 14.3 Transaction and Notification Boundaries

The allocation-and-invoice transaction boundary must follow the approved invoice-creation trigger, not resolve it implicitly.

Notifications reflect committed lifecycle decisions through `notifications.md`. A notification category does not create a state, and notification delivery does not prove that the underlying business transition occurred.

Retry and recovery behavior must preserve the independent lifecycle records and their idempotency requirements.

**Evidence:** `Docs v2.0.zip/architecture.md`, lines 60–67 and 88–95; `notifications.md`, lines 45–58.

## 15. Source Traceability and Verification Limits

### 15.1 Primary Sources

- `Final v4.9.docx`, pages 3–5: offers, amendments, withdrawal, competition end, allocation, and FX dependencies.
- `Final v4.9.docx`, publication-transition table and page 12: opportunity transitions, independent lifecycles, provisional selection, reservation expiry, reserves, and no-winner outcomes.
- `Final v4.9.pdf`, page 9: receipt reconciliation, financial-unit wording, signature-related payment deadlines, and debt consequences.
- `Final v4.9.pdf`, pages 12–13: legacy payment-to-completion row, independent post-allocation states, identity prerequisites, and non-payment consequences.
- `Final v4.9.pdf`, pages 14–15: Admin responsibilities and the specific exclusive final-confirmation statement.
- `Final v4.9.pdf`, page 16: documented exceptions and authorized review.

DOCX and PDF page references are not interchangeable. PDF references identify the corroborating copy used where DOCX tables or passages were fragmented.

### 15.2 Canonical Baseline

All baseline references identify official members of `Docs v2.0.zip`:

- `opportunity-publishing.md`, lines 42, 88–169, and 212–233.
- `prd-mvp.md`, allocation and invoicing requirements and the abbreviated lifecycle summary at lines 77–79.
- `commitment-contract-tracking.md`, lines 19–59.
- `fees-invoices-payment.md`, lines 9–69 and its explicitly incomplete financial processes.
- `rbac.md`, receipt-confirmation permissions and segregation of duties.
- `kyc-eligibility.md`, lines 83–101, 172–200, 229–233, and 269–282.
- `admin-panel.md`, lines 82–84, 104–112, and 129–152.
- `fx-rate-policy.md`, lines 19–53.
- `architecture.md`, lines 60–67 and 88–95.
- `notifications.md`, lines 45–58.
- `audit-log.md`, lifecycle and financial audit events.

### 15.3 Verification Limits

The lifecycle evidence was reviewed across the primary business source, the corroborating PDF, and the canonical baseline members identified above. Some DOCX tables were fragmented; the cited PDF passages were used to clarify those passages.

This review does not certify the embedded equations or numerical examples in `Appex1 v4.9.docx`. Their recovery is not required to identify lifecycle boundaries, but verification of the scoring specification remains a separate dependency under [competition-rules.md](competition-rules.md).

The following source limitations remain attached to their relevant transitions rather than being resolved through implementation assumptions:

- The precise meaning of confirmations required before identity disclosure and their relationship to the baseline fee-payment prerequisite.
- (Settled by D-283, D-288 and TD-040: invoice creation and the start of the payment period both fall at establishment.)
- Unspecified allocation, commitment, invoice, and external-contract status identifiers and transition details.
- Refund authorization, partial-payment completion rules, and the operational process for confirming debt clearance and releasing restrictions.
- The treatment of a minimum-total failure arising after allocations have already been finalized.

An event name, screen label, legacy transition, or technical consistency requirement does not independently resolve a missing business guard.

Implementation readiness must be assessed per lifecycle and transition. The presence of this document does not authorize enabling a transition whose required business decision remains unresolved.

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-202 — Undertaking versions are frozen at opportunity publication

- **Decision:**
  1. At publication every applicable undertaking version (general, organizer, participant, tender or auction, divisible or indivisible) is bound to the opportunity by immutable version identifier. Later edits, supersession or deactivation change nothing for that opportunity.
  2. For its whole lifecycle (participation, offers and permitted changes, competition, reservations, reserves, allocation, contract, completion) the bound versions apply. No one must accept a newer version to continue; a user who has not accepted the bound version accepts it, with a dedicated SMS code, before the covered activity.
  3. Opportunities published on or after a new version's effective date bind it and require its acceptance. Acceptance does not carry over between versions; it is reused only when version, identity, represented party and scope match.
  4. Existing contracts and acceptance records stay valid. Suspension, revocation of identity or signing authority, KYC/KYB, conflict of interest, security and financial controls are not frozen. A genuine conflict with a mandatory legal or security requirement goes to the owner; conditions are never changed silently. No trading is activated.
- **Technical determination TD-013 (MasterAgent, as delegated):** an Automatic Extension remainder opportunity inherits the parent's bound versions, because D-009 already makes it inherit the parent's terms, rules and policies and it is published without a new organizer action (D-010). Before publication the versions are those effective at publication: a version that becomes effective while a record awaits approval must be accepted by the organizer before it can be published.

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

#### D-223 — Canonical identity and account reactivation

- **Decision:**
  1. One immutable canonical identity per natural or legal person; repeated registration creates no duplicate.
  2. A change of mobile number or passport, or a document renewal, does not change the canonical identity ID.
  3. An existing account is recovered through secure identity matching and re-verification, after review of why it was closed or deactivated.
  4. Restrictions, debts, obligations and suspensions remain; registering again does not bypass them. Reactivation needs successful verification and clearance of applicable restrictions.
  5. Commercial, financial, contractual and identity history is preserved; recovery and reactivation are audited.
  6. Iranian and foreign users are treated alike through the shared identity architecture.
- **Clarification (not part of the owner's text; existing account-existence rule, `design-system.md`):** a repeated registration does not reveal to the applicant that an account exists.

#### D-224 — Remainder that no valid offer can satisfy

- **Decision:**
  1. Minimum offer quantity, minimum allocation per winner and quantity-step requirements are preserved; no automatic remainder is published if no valid offer is possible.
  2. The one-time Automatic Extension of that opportunity chain counts as consumed.
  3. The reason is recorded in the Audit Log and the organizer is notified; the organizer may create a new independent opportunity with suitable conditions.
  4. Existing contracts and allocations are preserved. The organizer is not penalized solely for the non-publication.
  5. The D-203 exceptions for the minimum-total allocation and full-completion requirements stand.
- **Open:** a remaining quantity off the inherited quantity grid while smaller valid offers are possible is not published today (as implemented); whether that stays is the owner's decision.
- **Amendment (2026-12-26, OD-043):** the open case of a remaining quantity off the quantity grid is decided by D-235.

#### D-226 — Remainder that would run past the delivery start

- **Decision:**
  1. Before automatic publication the remainder competition schedule is validated against the original delivery start date; it is not published if the competition cannot finish before delivery starts.
  2. Delivery dates are never changed and the competition is never shortened to resolve the conflict.
  3. The one-time Automatic Extension counts as consumed; the reason is recorded in the Audit Log and the organizer is notified; a new independent opportunity is allowed.
  4. Existing contracts, allocations and delivery schedules are preserved; no penalty solely for this non-publication.
- **Technical determination TD-022 (MasterAgent):** the offer window must end at or before 00:00 Asia/Tehran of the delivery start date. Response, signature and reserve deadlines are not counted; that they may pass the delivery start is a known limit. Without a delivery start date there is nothing to compare.
- **Amendment (2026-12-26, OD-039):** the delivery start date stays optional; see D-231.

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

#### D-232 — Unreadable maintenance state and publication quota

- **Decision:**
  1. If the maintenance state cannot be reliably determined at the scheduled start, the competition is not activated and the opportunity is cancelled as platform-caused, with no organizer penalty and no cancellation quota deduction. It is never started automatically after recovery.
  2. The organizer, affected users and responsible administrators are notified; the reason is recorded in the Audit Log; the organizer may create a new independent opportunity.
  3. The daily publication quota is restored for opportunities cancelled due to maintenance or verified platform failures, once per opportunity, with no carryover to later days.
  4. Rules for organizer-caused cancellations are unchanged.
- **Amendment (2026-12-26, OD-047 Part 2):** confirmed platform or administrative verification errors are added as a ground for restoring the publication quota; the once-only rule and no carryover stand (D-241).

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

#### D-247 — Winner commitment during organizer identity review

- **Decision:**
  1. The winner remains bound while the unsigned contract is under administrative or legal review because of the organizer’s identity restriction.
  2. The allocation is preserved during the review.
  3. The winner may request release from the commitment; upon authorized approval the winner is released without penalty.
  4. The request, decision, reason and outcome are recorded in the audit history.
  5. Existing valid signed contracts are preserved.
- **Open:** how an allocation preserved with no paused deadline (after an expired deadline, D-240, D-248, D-252, D-259) bears on planned Maintenance (an allocation whose deadline is paused does not block it, D-261). No rule is to be assumed.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-248 — Winner signature deadline during organizer identity review

- **Decision:**
  1. The winner’s allocation is preserved if their signature deadline expires during the organizer’s identity review.
  2. The allocation is not released automatically and reserve participants are not activated.
  3. The winner is not penalized.
  4. The subsequent action follows the authorized review outcome and approved business rules.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-249 — Pausing winner signature deadlines

- **Decision:**
  1. Affected winner signature deadlines are paused when the organizer becomes identity-restricted during the signing stage, even when no competition is frozen.
  2. The exact remaining time is preserved; a deadline is never reset to its original duration.
  3. The countdown resumes only after valid identity clearance and authorized continuation.
  4. Affected winners are notified of pause and resumption, and every deadline transition is audited.
  5. Unrelated contracts and opportunities are unaffected.
- **Technical determination TD-029 (MasterAgent):** a paused deadline does not expire, so D-248 applies where a winner’s deadline nevertheless expires while the review is open (for example a winner whose own passport has expired: its deadline is not paused under D-242, and D-248 then preserves the allocation as an exception to D-237 item 1). The organizer’s own deadline is not paused by its own restriction (D-240 item 2), so after a pause the two remaining times differ. A winner who confirms while the organizer is already restricted starts with a paused deadline of full duration (confirming during the pause is allowed, D-270). Pause and release notices name neither the organizer nor the identity problem before disclosure (D-017).
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-250 — Organizer signature deadline

- **Decision:**
  1. The organizer and the winner have identical initial contract signature deadlines.
  2. Both deadlines start simultaneously for the same contract.
  3. The existing configurable signature duration is used.
  4. Previously approved identity restriction and deadline pause rules apply where applicable.
- **Open:** none; both points are decided by D-259.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-252 — Late organizer identity clearance

- **Decision:**
  1. An expired organizer signature deadline is not extended or reset after identity clearance.
  2. The unsigned contract is referred to authorized review and is not cancelled automatically.
  3. The organizer is not penalized solely for ordinary passport expiry; revocation-related consequences follow the cause and the authorized review outcome.
  4. Affected winners are not penalized and existing valid contracts are preserved.
  5. Affected parties are notified; decision, reason and outcome are audited.

#### D-254 — Deadline closure after competition cancellation

- **Decision:**
  1. Paused deadlines directly associated with a cancelled competition that no longer have a valid purpose are closed and are not reactivated.
  2. Affected participants are not penalized.
  3. Existing valid contracts and independent financial obligations are preserved.
  4. Deadline history is preserved, cancellation reasons are audited and affected users are notified.
  5. Organizer consequences follow previously approved policies.

#### D-255 — Competition resumption permission

- **Decision:**
  1. The existing opportunity approval permission is reused for competition resumption; Super Admin authority is preserved.
  2. Valid identity clearance is required, and resumption is permitted only before the original competition end time.
  3. Existing approval-count and conflict-of-interest rules are enforced.
  4. Approver, decision, reason and timestamp are audited.
  5. Identity clearance never resumes a competition automatically.
  6. Resumption approval changes no offer price, quantity, ranking or the original end time.
- **Technical determination TD-030 (MasterAgent):** automatic approval does not apply to a resumption; where more than one approval is configured all are complete before the original end, otherwise D-243 item 3 applies.

#### D-256 — Offer validity after competition resumption

- **Decision:**
  1. All valid offers submitted before the freeze are preserved and included in the ranking after authorized resumption.
  2. New offers and offer improvements follow the existing competition rules.
  3. The original competition end time is not extended.
  4. If the competition is permanently cancelled, no winners are determined from preserved offers.
  5. All offer and competition history is preserved, including for cancelled competitions.
  6. Independent participant eligibility restrictions continue to apply.

#### D-258 — Winner release approval permission

- **Decision:**
  1. The existing opportunity approval permission is reused to approve or reject release requests; Super Admin authority is preserved.
  2. Every decision has a documented reason.
  3. Existing conflict-of-interest and approval-count rules apply.
  4. Upon approval the winner is released without penalty.
  5. Winner and organizer are notified of the outcome.
  6. This permission cancels no valid signed contract.
  7. All administrative actions are audited.

#### D-259 — Organizer signature deadline expiry

- **Decision:**
  1. When an organizer with no identity restriction misses the signature deadline, the unsigned contract is referred to authorized administrative review.
  2. The contract is not cancelled and the deadline is not extended automatically.
  3. The winner is not penalized; organizer consequences follow the cause and the approved business rules.
  4. No reserve is activated until the review is resolved.
  5. Organizer, winner and responsible administrators are notified; all decisions and outcomes are audited.
  6. The organizer signature deadline applies to new contracts only; contracts already in the signing stage receive none retroactively.
- **Open:** what the review may decide (as for D-240).
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-260 — Allocation confirmation deadline under organizer restriction

- **Decision:**
  1. When the organizer becomes identity-restricted, affected winners’ allocation confirmation deadlines are paused.
  2. The allocation and the exact remaining confirmation time are preserved, and reserve activation is suspended.
  3. Affected winners are not penalized.
  4. The countdown resumes only after valid identity clearance and authorized continuation.
  5. If the allocation process is permanently cancelled, affected deadlines are closed without penalty.
  6. Affected users are notified and all transitions are audited.

#### D-264 — Automatic remainder whose schedule is no longer feasible

- **Decision:**
  1. A remainder competition is not published automatically if its approved schedule is no longer feasible.
  2. It is not rescheduled or shortened automatically, and delivery dates are not changed.
  3. Existing valid contracts and allocations are preserved.
  4. The automatic extension counts as consumed.
  5. The organizer is not penalized solely for the non-publication.
  6. The organizer is notified and the reason is audited.
  7. An independent new opportunity for the remaining quantity is allowed.

Decisions D-262 and D-263 (approved, not yet implemented): default hours Saturday to Thursday 08:00 to 20:00, Friday closed (Asia/Tehran); a competition may end at the closing time and is never shorter than the configured minimum.

#### TD-032 (with D-262 to D-264)

- **Technical determination TD-032 (MasterAgent):**
  - The approved remainder schedule decides when the remainder starts. It is no longer feasible if its approved start has passed when the remainder would be published, or an enforceable constraint (D-236 item 29) forbids it (a later change of hours or calendar is not such a constraint); a request held back for missing configuration is checked again before each retry.
  - Until approved operating hours are published, submission is refused, as for the duration (D-158); the release publishes the D-262 defaults.
  - Publishing hours or a minimum duration is refused when no open weekday window can hold the minimum.
  - A raised minimum changes no published competition and no approved remainder schedule.
  - A draft may be saved with too short a duration; it is shown on the field and submission is refused (D-263 item 3).
- **Open:** whether the 60 minutes of D-158 remain the least notice before an approved remainder start; how much signing and reserve time the projected remainder schedule assumes. No rule is to be assumed.

#### D-265 — Reserve after an approved winner release

- **Decision:**
  1. After a winner is released on an approved request, a reserve is invited under the previously approved reserve activation policy (D-039) and its existing limits (D-248, D-259, D-260).
- **Technical reading:** where the organizer is still identity-restricted, reserve activation stays suspended until valid identity clearance and authorized continuation, as under D-260 item 2.

#### D-269 — Both parties miss the signature deadline

- **Decision:**
  1. Organizer and winner responsibility is assessed independently.
  2. Existing approved consequences apply to each party only for its own established fault.
  3. Neither party is exempt solely because the other also failed to sign.
  4. Both responsibilities are resolved in the same authorized administrative review.
  5. No reserve is activated until the review is resolved.
  6. Protections against penalties caused by identity restrictions or platform failures are preserved.
  7. Affected parties are notified and the outcome is audited.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-270 — Response deadlines during an organizer identity restriction

- **Decision:**
  1. The response deadlines of affected winners and already-invited reserves are paused during an organizer identity restriction.
  2. Winners and already-invited reserves may voluntarily confirm or decline their proposed allocations during the pause.
  3. A confirmation bypasses no organizer identity restriction and restarts no paused commercial deadline.
  4. No new reserve is invited while the organizer remains restricted.
  5. Exact remaining deadline durations, existing participant protections and audit history are preserved.
- **Amendment (2026-12-30, D-322):** no decline action exists. Under item 2 a winner or an already-invited reserve may voluntarily confirm during the pause; the words “or decline” have no object. The other items stand.
