# Glossary

## 1. Purpose and Authority

This document defines the shared terminology and mathematical symbols used throughout the product documentation.

A definition explains what a term means. It does not independently establish permissions, state transitions, formulas, deadlines, thresholds, penalties, or configuration defaults.

Executable behavior belongs to the authoritative domain document identified below. When a definition exposes an unresolved business distinction, the affected domain document must resolve that distinction before implementation.

The governance rules for source authority, changes, references, and verification are defined in [documentation-governance.md](documentation-governance.md).

### Sources

This glossary is based on:

- `Final v4.9.docx`, the primary business source.
- `Final v4.9.pdf`, used to inspect readable source content where DOCX extraction was incomplete.
- `Appex1 v4.9.docx`, the computational appendix.
- `Docs v2.0.zip`, including its original `glossary.md` and the other baseline documentation members.
- Explicit decisions recorded during the documentation regeneration process.

The original glossary baseline is `Docs v2.0.zip`, member `glossary.md`, lines 1–99. Loose Markdown uploads and `Downloads.zip` are not the baseline for this replacement.

### Document References

References use official target filenames. A reference to a planned document identifies its intended ownership; it does not establish that the document has already been created, reviewed, or approved for implementation.

### Identifiers and Symbols

Existing identifiers and mathematical symbols are preserved where their meaning is established.

An English heading or term in this glossary does not automatically define a database field, API property, event name, role identifier, or state enumeration.

Role identifiers and permission assignments are authoritative only in [rbac.md](rbac.md). State identifiers are authoritative only in [state-machines.md](state-machines.md).

## 2. Parties, Accounts, and Authority

### Recorded mobile vs verified mobile vs usable recovery mobile

Per `user-registration-authentication.md` and `data-models.md` `mobile_contact`:

- **Recorded mobile:** Number stored on the account; does not establish ownership, access, or recovery eligibility.
- **Ownership match:** Provider/check result linking national ID and mobile subscription (Iranian path); distinct from SMS access.
- **Access verification:** Successful proof of access to the line (e.g. SMS challenge).
- **Manually verified mobile:** Authorized support mobile verification (e.g. non-Iranian); does not by itself prove SMS delivery support.
- **Usable recovery mobile:** Verified for the account **and** usable for required SMS recovery/method-reset challenges; required destination for username recovery and method-reset SMS.

### Individual KYC vs company KYB vs authority vs participation eligibility

These are independent facts. Limited-dashboard registration access is not KYC approval, KYB approval, signing authority, or participation eligibility (`user-registration-authentication.md` §1, §11).

### Platform / Broker / System

The service that intermediates opportunities and their supporting processes.

The platform is not the buyer or seller in the primary sale or purchase contract. Its operational, financial, and tracking functions must be distinguished from the obligations of the contracting parties.

“System” may refer to the platform as a whole. When the context concerns automated execution, use “automated system” to avoid confusion.

Related documents: [prd-mvp.md](prd-mvp.md), [commitment-contract-tracking.md](commitment-contract-tracking.md), and [architecture.md](architecture.md).

### Automated System

The software processes that execute approved scheduling, validation, scoring, ranking, allocation, and related rules.

This term describes an execution mechanism. It does not independently grant the `system` role permissions or authorize exceptional business decisions.

Related documents: [architecture.md](architecture.md) and [rbac.md](rbac.md).

### Actor

A natural or legal person participating through an account in a platform process.

The account identifies the operational participant; verification, representative authority, and opportunity-specific eligibility determine whether that actor may perform a particular action.

The term must not imply that account verification alone establishes eligibility for every opportunity.

Related document: [kyc-eligibility.md](kyc-eligibility.md).

### Organizer

The party issuing an opportunity:

- In an auction, the organizer is the seller.
- In a tender, the organizer is the buyer or purchasing requester.

The business meaning of organizer is distinct from the permissions assigned to the `organizer` role.

Related documents: [opportunity-publishing.md](opportunity-publishing.md) and [rbac.md](rbac.md).

### Participant

An actor submitting an offer in an opportunity:

- In an auction, the participant is a prospective buyer.
- In a tender, the participant is a prospective seller, producer, or supplier.

A participant is distinct from the organizer for the opportunity in question. Eligibility and conflict-of-interest rules determine permitted participation.

Related documents: [kyc-eligibility.md](kyc-eligibility.md) and [competition-rules.md](competition-rules.md).

### Authorized Representative

A person whose authority to act for a legal entity has been verified.

Representative identity, representative authority, and the represented entity's eligibility are separate concepts.

The permitted number of representatives, replacement process, and effective authority are defined in [kyc-eligibility.md](kyc-eligibility.md), rather than in this glossary.

### Identity Verification / KYC

The process of establishing and reviewing the identity information required for an account or represented entity.

Identity verification does not, by itself, confirm representative authority, financial eligibility, or compliance with opportunity-specific conditions.

Related document: [kyc-eligibility.md](kyc-eligibility.md).

### Eligibility

The conditions an actor must satisfy to participate in a specified activity or opportunity.

Eligibility may depend on identity verification, representative authority, opportunity-specific requirements, financial status, and approved participation restrictions.

Related document: [kyc-eligibility.md](kyc-eligibility.md).

### Conflict of Interest

A relationship between a party, an action, and a decision that may compromise independent participation, review, or approval.

Participation conflicts and approval conflicts must be assessed separately. This term does not create a new exclusion or permission.

Related documents: [kyc-eligibility.md](kyc-eligibility.md), [opportunity-publishing.md](opportunity-publishing.md), and [rbac.md](rbac.md).

### Role, Permission, and Scope

A role groups access responsibilities. A permission authorizes a specific action. Scope limits the records, entities, or contexts to which that permission applies.

Generic labels such as “administrator,” “finance,” or “auditor” must not be treated as interchangeable role identifiers.

Specification note: the baseline uses conflicting identifiers, including `financial_admin` and `finance`, and inconsistent uses of `admin`. Their reconciliation belongs exclusively to [rbac.md](rbac.md).

## 3. Opportunities and Lifecycle Boundaries

### Opportunity

An auction or tender published through the platform.

An opportunity describes the commercial subject, quantity, timing, participation conditions, and applicable competition parameters.

Existing identifier: `opportunity`.

Related documents: [opportunity-publishing.md](opportunity-publishing.md) and [state-machines.md](state-machines.md).

### Auction

A sale opportunity in which the organizer is the seller and participants are prospective buyers. The competitive price direction is ascending.

The term does not determine an allocation formula or authorize a particular automatic-bidding algorithm.

Related document: [competition-rules.md](competition-rules.md).

### Tender

A purchase opportunity in which the organizer is the buyer and participants are prospective suppliers. The competitive price direction is descending.

The term does not determine an allocation formula or authorize a particular automatic-bidding algorithm.

Related document: [competition-rules.md](competition-rules.md).

### Lump-Sum / Indivisible Opportunity

An opportunity whose offered quantity is intended to be allocated as a whole to one winner, subject to the applicable selection and finalization conditions.

This opportunity-level structure is distinct from a participant requesting all-or-nothing treatment for its own offer.

Related document: [competition-rules.md](competition-rules.md).

### Divisible Opportunity

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** Divisibility means multiple winners.

An opportunity whose quantity may be distributed across multiple allocations, subject to the announced ranking, quantity, and winner-count constraints.

Divisibility does not mean that every partial allocation is acceptable or that the entire quantity must always be allocated.

Related document: [competition-rules.md](competition-rules.md).

### Publication

The event that makes an opportunity available in its published form under the approved publication process.

Publication and the start of competition are separate events. A published opportunity may have a future competition start time.

Related documents: [opportunity-publishing.md](opportunity-publishing.md) and [state-machines.md](state-machines.md).

### Competition Start

The event at which the opportunity's competition window begins under its recorded schedule and applicable rules.

Related documents: [opportunity-publishing.md](opportunity-publishing.md) and [state-machines.md](state-machines.md).

### Competition Deadline / Actual Competition End

The time at which competition closes, taking account of any permitted extensions. (No competition-time extensions: D-025, D-242, D-243.)

The actual end may differ from the originally announced deadline. It is distinct from completion of allocation, commitments, invoicing, fee collection, or contract tracking.

Related documents: [competition-rules.md](competition-rules.md) and [state-machines.md](state-machines.md).

### Lifecycle

The states and transitions belonging to a particular entity or process.

Opportunity, allocation, commitment, invoice, fee collection, and main-contract lifecycles are distinct. An event in one lifecycle may trigger a transition in another without making them the same lifecycle.

Related document: [state-machines.md](state-machines.md).

### Closed, allocated

The successful whole-opportunity terminal status approved in Decision D-006.

An opportunity may move from `Allocating` to `Closed, allocated` when every selected allocation has been established by the code-verified confirmations of the organizer and of the selected participant and the disclosure that follows them (Decision D-291, which replaced the working reading of D-288 and answered OD-090); no commitment or signature is part of it since D-288. Fee collection and main-contract completion are not required for that transition. Overdue platform-fee debt (D-289; a debt inside its payment period does not count) is a participation eligibility condition, not an opportunity-closure guard.

Related documents: [state-machines.md](state-machines.md), [opportunity-publishing.md](opportunity-publishing.md), [fees-invoices-payment.md](fees-invoices-payment.md), and [kyc-eligibility.md](kyc-eligibility.md).

## 4. Offers and Participation Actions

### Offer / Bid

A participant's submitted proposal, containing a proposed price `P` and quantity `Q`, together with the supporting information required for that opportunity.

“Offer” is the general documentation term. “Bid” may be used where the competition context is clear.

Related document: [competition-rules.md](competition-rules.md).

### Active Offer

The currently effective offer associated with an actor in an opportunity.

The one-active-offer constraint and the treatment of revisions belong to [competition-rules.md](competition-rules.md). An offer revision must not be confused with an additional independently active offer.

### Offer Revision / Amendment

A change to an existing offer that produces a new recorded version under the applicable competition rules.

Revision history, validity checks, and the effect on ranking must be distinguished from the participant's current active offer.

Related documents: [competition-rules.md](competition-rules.md) and [audit-log.md](audit-log.md).

### Valid Offer

An offer that satisfies the applicable entry conditions for the relevant evaluation stage and has not been rejected or excluded under those conditions.

Validity is distinct from score, rank, selection, allocation, and payment status.

Related document: [competition-rules.md](competition-rules.md).

### Invalid / Rejected Offer

An offer that fails the applicable validation conditions or has been rejected through the authorized process.

Rejection is not a numerical score of zero. A valid offer may receive a component score of zero without becoming invalid.

Related document: [competition-rules.md](competition-rules.md).

### Withdrawal

A participant action requesting or effecting removal of its offer from further participation under the applicable withdrawal rules.

Permitted withdrawal, withdrawal outside an announced window, and post-selection nonperformance must not be treated as equivalent events.

Related document: [competition-rules.md](competition-rules.md).

### Cancellation / Invalidation

An authorized action that cancels or invalidates a specified object or outcome.

The object must be named explicitly, such as opportunity cancellation, offer invalidation, or allocation cancellation. These actions have different conditions and consequences.

Under Decision D-024, organizer opportunity cancellation in `Draft` carries no penalty; organizer direct self-cancellation in `Published` / `Active` carries a negative penalty score (**Decision D-050 default −1 point**, Admin-overridable), immediate participant notices, and counting toward threshold `X` (Decision D-049 default **3**).

Related documents: [opportunity-publishing.md](opportunity-publishing.md), [competition-rules.md](competition-rules.md), [state-machines.md](state-machines.md), and [rbac.md](rbac.md).

### Under Review (organizer account)

An organizer account-governance state under Decisions D-024 / D-049 / D-079. When the organizer’s cumulative direct post-publication self-cancellations reach threshold **`X`** (documented default **`X = 3`**, Admin-overridable), the account enters `Under Review` and cannot create or publish new opportunities until cleared by a holder of `organizer:clear_under_review` (day-one default: `super_admin`; grantable; mandatory justification + audit). Cumulative counter reset is a separate permission `organizer:reset_self_cancel_count` under Decision D-081.

Related documents: [opportunity-publishing.md](opportunity-publishing.md), [kyc-eligibility.md](kyc-eligibility.md), and [admin-panel.md](admin-panel.md).

### Automatic Bidding

The automated submission or revision of offers on a participant's behalf under an explicitly approved algorithm and participant authorization.

This definition does not establish the algorithm, step behavior, execution priority, or availability of the feature.

Related document: [competition-rules.md](competition-rules.md).

### Stopping Automatic Bidding

Disabling future automated bidding actions for the relevant participant and opportunity.

The term must not be used as a synonym for withdrawing an already submitted offer. The treatment of the existing offer requires an explicit competition rule.

Related document: [competition-rules.md](competition-rules.md).

### Buy Ceiling / Sell Floor

A buy ceiling denotes an upper price limit for buy-side automatic bidding. A sell floor denotes a lower price limit for sell-side automatic bidding.

These terms identify limits only. They do not specify how offers advance, how simultaneous actions are ordered, or when a limit stops automation. Those behaviors require confirmed rules in [competition-rules.md](competition-rules.md).

## 5. Price, Quantity, and Allocation Constraints

### Bid Price — `P`

The price proposed in an offer, interpreted using the opportunity's announced currency, pricing unit, and price basis.

The symbol alone does not establish whether the price is per item, per measurement unit, or for an entire lot.

Related documents: [competition-rules.md](competition-rules.md) and [opportunity-publishing.md](opportunity-publishing.md).

### Bid Quantity — `Q`

The quantity proposed in an offer, expressed in the opportunity's announced quantity unit.

Proposed quantity and allocated quantity are separate values.

Related document: [competition-rules.md](competition-rules.md).

### Opportunity Quantity / Quantity Cap — `Qcap`

The opportunity's total quantity or capacity, identified in the computational appendix as the applicable offer-quantity cap.

`Qcap` is also used in the appendix's description of quantity scoring. It must not be silently replaced by a separately invented scoring cap.

The validity cap and the saturation behavior of a score are different concepts. Text describing a score at or above a cap does not independently make an above-cap offer valid.

Related document: [competition-rules.md](competition-rules.md).

### Quantity Unit

The measurement unit in which opportunity, offered, and allocated quantities are expressed.

Quantity comparisons and scoring require compatible units. This term does not authorize an unstated conversion method.

Related documents: [opportunity-publishing.md](opportunity-publishing.md) and [competition-rules.md](competition-rules.md).

### Base Price

The announced reference price used by the applicable offer-entry or price-movement rules.

A base price is distinct from a participant's automatic-bidding limit and from the minimum or maximum observed valid price.

Related document: [competition-rules.md](competition-rules.md).

### Price Step

The increment used for the absolute price grid and revision step-range controls under the competition rules.

Under Decision D-011, valid prices lie on an absolute grid from the base price (`base ± n × step` as applicable to auction or tender). Revisions must also improve on the actor's previous valid price by at least the minimum step where step-range rules apply.

Under Decision D-013, price and quantity both follow a uniform absolute step-grid adherence policy.

A price step is expressed in price units and must not be confused with a quantity step.

Related document: [competition-rules.md](competition-rules.md) Section 5.5.

### Quantity Step

Decision D-235 extends the step to the total quantity, the minimum offer quantity, the minimum allocation per winner and every final allocation.

The increment used for the absolute quantity grid under the competition rules.

Under Decision D-012, valid quantities satisfy `Q = Qmin + n × quantity_step` for integers `n ≥ 0`, with `0 < Q ≤ Qcap` and `Q ≥ Qmin`. D-235 (approved) adds that `Qmin`, the total and allocations are multiples of the step.

Under Decision D-013, quantity and price both follow a uniform absolute step-grid adherence policy.

The term does not invent a default numeric step value.

Related document: [competition-rules.md](competition-rules.md) Section 5.5A.

### Minimum Offer Quantity / Minimum Quantity per Allocation

A lower quantity bound applied to an offer or an individual allocation, according to the published rule.

Under Decision D-012, the configured minimum offer quantity `Qmin` is the anchor of the absolute quantity grid for offer validation.

The source uses wording that may address an offer or allocation minimum. Where a separate minimum quantity per allocation differs from offer `Qmin`, the allocation constraint remains distinct and must be identified in the opportunity configuration. This minimum is also distinct from the minimum total allocation across the opportunity. **Replaced by D-245 item 4:** the two are one value.

Related document: [competition-rules.md](competition-rules.md) Section 5.5A.

### Participant's Minimum Acceptable Allocation

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** Every offer is all-or-nothing; a separate choice or minimum is obsolete.

The smallest partial quantity a participant is willing to accept, where that acceptance condition is supported by the approved opportunity model.

This describes participant acceptance rather than an opportunity-wide success threshold. It must not automatically be merged with the organizer's minimum offer or allocation quantity.

The supported input, requiredness, and allocation effect must be established in [competition-rules.md](competition-rules.md).

### All-or-Nothing Acceptance

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** Every offer is all-or-nothing; a separate choice or minimum is obsolete.

An offer-level condition under which the participant accepts the full offered quantity rather than a smaller partial allocation.

This is distinct from an indivisible opportunity, which describes the structure of the opportunity as a whole.

Its availability and effect require confirmation in [competition-rules.md](competition-rules.md).

### Minimum Acceptable Total Allocation

The minimum aggregate quantity that must be allocated for the opportunity or relevant allocation outcome to satisfy its announced quantity threshold.

It is measured in quantity units, not in the number of participants.

This term must not be renamed or implemented as a participant-count quorum.

Related document: [competition-rules.md](competition-rules.md).

### Winner Cap

The maximum permitted number of winners for an opportunity where such a constraint applies.

A winner cap is not a minimum participant count, minimum winner count, or minimum total allocation quantity.

Related document: [competition-rules.md](competition-rules.md).

### Feasible Allocation Combination

A set of allocations that satisfies all applicable quantity, acceptance, winner-count, and other announced allocation constraints.

Under Decision D-008, the system does not search alternative feasible combinations to reorder or replace rank-order allocation. Remaining quantity after sequential rank-order allocation is handled through Automatic Extension (`تمدید خودکار`) or standard remainder closure in [competition-rules.md](competition-rules.md) Section 13.5.

### Automatic Extension (`تمدید خودکار`)

An organizer-selected opportunity option, set when creating the opportunity.

When enabled, and remaining quantity is not taken by subsequent eligible participants or reserves, the system automatically publishes one new opportunity exclusively for that remaining quantity. The new opportunity inherits the same product terms, rules, and policies. This may occur at most once for that remainder chain (Decision D-009). Under Decision D-010, the remainder opportunity is created directly in `Published` without human publication approval, then follows the ordinary start-time activation to `Active` when applicable. Decision D-264 (approved, not yet implemented): a remainder whose approved schedule is no longer feasible is not published (TD-032).

If the option is not enabled, the remaining quantity closes under the standard remainder rules. Executable detail belongs in [competition-rules.md](competition-rules.md) Section 13.5 and [opportunity-publishing.md](opportunity-publishing.md).

## 6. Scoring and Ranking

### Price Weight / Quantity Weight — `Wp`, `Wq`

The percentage weights assigned to the price and quantity components of evaluation.

Their validation, permitted values, approval, and locking belong to the competition specification. Values used in numerical examples are not system defaults.

Related document: [competition-rules.md](competition-rules.md).

### Minimum / Maximum Valid Price — `Pmin`, `Pmax`

The lowest and highest prices in the valid-offer set used for the applicable scoring calculation.

They are derived from that evaluation set and are distinct from the opportunity's base price or a participant's automatic-bidding limit.

Related document: [competition-rules.md](competition-rules.md).

### Price Score — `PriceScore`

The normalized price component used in evaluation, described in the appendix on a scale from 0 to 100.

The preferred price direction depends on whether the opportunity is an auction or tender.

Related document: [competition-rules.md](competition-rules.md).

### Quantity Score — `QuantityScore`

The quantity component used in evaluation, described in the appendix on a scale from 0 to 100 by reference to the quantity cap.

Its scoring behavior does not replace offer-quantity validation or allocation constraints.

Related document: [competition-rules.md](competition-rules.md).

### Final Score

The combined evaluation result derived from the component scores and their applicable weights.

The appendix describes its range as 0 to 100. The executable equation belongs in [competition-rules.md](competition-rules.md), not in this glossary.

### Equal-Price Condition

The evaluation condition in which all valid offers have the same price, including the case of a single valid offer.

It requires explicit handling in price normalization and reporting. The executable handling belongs in [competition-rules.md](competition-rules.md).

### Rank

An offer's position in the evaluation order, based on the exact final score and the applicable tie-breaking rules.

Rank is distinct from allocated quantity and finalized winner status.

Related document: [competition-rules.md](competition-rules.md).

### Tie

Exact equality of the computational values used for the ranking comparison.

Identical displayed scores do not necessarily establish a tie because display rounding may conceal a difference.

Related document: [competition-rules.md](competition-rules.md).

### Valid Submission Time

The recorded submission time used by the applicable competition and tie-breaking rules.

Specification note: the inspected evidence does not resolve whether an amended offer retains the original submission time for tie-breaking or uses another effective time. That decision belongs in [competition-rules.md](competition-rules.md).

### Registration Identifier / Unique Identifier

The identifier retained to distinguish a recorded submission.

The primary source mentions a unique identifier in tie conditions. The exact identifier and its position in the tie-breaking sequence must be specified in [competition-rules.md](competition-rules.md); this glossary does not introduce a new identifier or ordering rule.

### Calculation Precision / Display Rounding

Calculation precision concerns the values used in evaluation and ranking. Display rounding concerns how those values are presented.

Rounded presentation must remain distinguishable from the exact values used to determine rank.

Related documents: [competition-rules.md](competition-rules.md) and [architecture.md](architecture.md).

### Formula Verification Limitation

The mathematical objects embedded in `Appex1 v4.9.docx` were not reliably recovered through the available text extraction.

This glossary therefore defines the symbols and components without reproducing executable equations. It does not confirm unreadable equations, example weights, or incomplete numerical tables.

Formula verification and any resulting implementation dependency must be recorded in [competition-rules.md](competition-rules.md) and [implementation-readiness.md](implementation-readiness.md).

## 7. Selection, Allocation, and Reserves

### Provisional Selection / Provisional Winner

A selection produced by ranking and applicable allocation checks that remains subject to the required confirmations, commitments, or other finalization conditions.

Provisional selection does not mean that all contractual or financial obligations have been completed.

Related documents: [competition-rules.md](competition-rules.md) and [state-machines.md](state-machines.md).

### Winner

A selected participant associated with an allocation under the applicable competition rules.

The context must distinguish a provisional winner from a finalized allocation recipient. In a divisible opportunity, more than one participant may be selected; “winner” must not be defined universally as the rank-1 offer.

Related document: [competition-rules.md](competition-rules.md).

### Allocation

The assignment of a quantity to a selected participant.

An allocation has its own lifecycle and may be provisional, reserved, finalized, or released as defined in the authoritative state model.

These descriptive terms do not establish code-level state names.

Related documents: [competition-rules.md](competition-rules.md) and [state-machines.md](state-machines.md).

### Reserved Quantity / Allocation Reservation

Quantity temporarily held for a selected participant while the required confirmation or finalization process is pending.

Reserved quantity is distinct from a reserve participant.

Related documents: [competition-rules.md](competition-rules.md) and [state-machines.md](state-machines.md).

### Reserve / Backup Participant

An eligible participant retained for possible subsequent selection under the approved replacement rules.

Reserve status does not guarantee an allocation and does not authorize unconditional or immediate replacement of another participant.

Related document: [competition-rules.md](competition-rules.md).

### Reserve Invitation / Winner Replacement

A process for considering or inviting a reserve participant after a qualifying event affects an earlier selection.

Invitation, acceptance, reservation, and final allocation are separate actions. Approval requirements and financial or contractual effects must be reconciled in the authoritative domain documents.

Related documents: [competition-rules.md](competition-rules.md), [fees-invoices-payment.md](fees-invoices-payment.md), and [commitment-contract-tracking.md](commitment-contract-tracking.md).

### Finalized Allocation

An allocation that has satisfied the finalization conditions defined for its lifecycle.

Finalization does not, by itself, mean completion of the external main contract or settlement of every financial obligation.

Related document: [state-machines.md](state-machines.md).

## 8. Currency and Foreign Exchange

### Pricing Currency / Opportunity Transaction Currency

The currency in which an opportunity's offered prices are expressed and in which participants bid and compete.

Under Decisions D-016 / D-036, the organizer may select this transaction currency only from the Admin Panel allowlist (must always include at least `IRR`). Principal buyer–seller settlement uses the same currency. It must be distinguished from platform-fee settlement in `IRR`.

Related documents: [opportunity-publishing.md](opportunity-publishing.md) and [fx-rate-policy.md](fx-rate-policy.md).

### Platform Accounting Currency / Platform Fee Currency

The currency used for platform fee calculation, fee invoices, and fee settlement.

Under Decision D-016, platform fees are converted to and settled in Rial (`IRR`), using system-wide admin FX governance when the opportunity transaction currency is not `IRR`. This does not force principal transactions into `IRR`.

Under Decision D-035, each party’s allocation fee invoice line is rounded **half up** once to a **whole IRR** amount; intermediate conversion and fee math remain full precision.

Related documents: [fx-rate-policy.md](fx-rate-policy.md) and [fees-invoices-payment.md](fees-invoices-payment.md).

### Main-Contract Settlement Currency / Settlement Basis

The currency and agreed basis used by the buyer and seller to settle the underlying transaction.

Under Decision D-016, principal settlement follows the opportunity transaction currency. These terms remain separate from platform fee accounting in `IRR`.

Related documents: [fx-rate-policy.md](fx-rate-policy.md) and [commitment-contract-tracking.md](commitment-contract-tracking.md).

### FX Policy

An approved specification governing the applicable exchange-rate sources, validity conditions, selection method, fixing event, and unavailable-rate behavior.

Selecting a permitted policy is distinct from changing its sources or formula.

Related document: [fx-rate-policy.md](fx-rate-policy.md).

### Valid Reference Rate

A rate that satisfies the source, timing, and validation requirements of the applicable FX policy.

A manually entered rate or a rate from another source is not automatically a valid reference rate.

Related document: [fx-rate-policy.md](fx-rate-policy.md).

### Fixed Rate / Rate Snapshot

The recorded rate and associated policy and source information established at the approved fixing event for subsequent calculations within its defined scope.

The term does not authorize later recalculation, emergency substitution, or a particular aggregation formula.

Related document: [fx-rate-policy.md](fx-rate-policy.md).

## 9. Fees, Invoices, Payments, and Debt

### Fee

An amount payable to the platform for its services under an approved tariff.

The platform fee is distinct from the price payable between the buyer and seller under the main contract.

The liable party, calculation basis, tariff type, and fee-creation event are defined in [fees-invoices-payment.md](fees-invoices-payment.md).

### Tariff

The approved specification used to calculate a platform fee.

Under Decision D-027, the Admin Panel globally selects either a **Fixed** or **Tiered** fee model for the whole platform. Under Decision D-048, the documented go-live default is **Fixed**. Under Decisions D-040 / D-042, the Fixed model is a single percentage of allocation fee basis (IRR-converted when required), the same for both sides. Under Decision D-041, the Tiered model uses one shared window `X`, boundary table, and multiplier set for both sides; each party’s tier still comes from their own cumulative volume ledger. Under Decision D-043, ordinary tiers use `(min, max]`, the base tier is `[0, max_1]`, and the final uncapped tier is `(min_n, ∞)`.

**Decision D-046 / D-047 documented defaults (Admin-overridable), with the tier limits of D-170:** Fixed **1.0%**; Tiered window **`X` = 30 calendar days**; volume brackets **`[0, 100B]`**, **`(100B, 500B]`**, **`(500B, 1,000B]`**, **`(1,000B, ∞)`** IRR (B = 1,000,000,000) with tier rates **1.0% / 0.8% / 0.6% / 0.4%**.

Under Decision D-028, an allocation amount counts toward a party’s volume only when the parent opportunity is `Closed, allocated` and that party’s platform fee for that allocation is fully settled. Ledgers are per-party and tracked in `IRR` using the opportunity’s official fee FX rate. Under Decision D-029, the fee tier for a new allocation uses only prior settled volume; the current allocation is excluded from its own tier calculation. Parties may view their current fee tier on their dashboard.

Related document: [fees-invoices-payment.md](fees-invoices-payment.md).

### Invoice

The platform record of an assessed amount payable by a specified party.

Invoice issuance, payment submission, confirmed collection, and debt status are separate concepts.

Related documents: [fees-invoices-payment.md](fees-invoices-payment.md) and [state-machines.md](state-machines.md).

### Payment Evidence / Receipt

Information submitted to support a claim that payment has been made.

Uploading a receipt is not equivalent to confirmed collection.

Related document: [fees-invoices-payment.md](fees-invoices-payment.md).

### Confirmed Collection / Financial Confirmation

The authorized confirmation that a relevant payment has been reconciled and received under the financial process.

The responsible permissions and approval scope are defined in [rbac.md](rbac.md).

Related document: [fees-invoices-payment.md](fees-invoices-payment.md).

### Partial Payment

A payment that covers less than the relevant amount due.

Its effect on outstanding debt, finalization, or eligibility requires an explicit financial rule.

Related document: [fees-invoices-payment.md](fees-invoices-payment.md).

### Outstanding Debt

An unpaid amount recorded as owed under the applicable financial rules.

Debt is a financial condition. It is not itself a behavioral penalty or proof of misconduct.

Related document: [fees-invoices-payment.md](fees-invoices-payment.md).

### Debt Clearance / Release of a Debt-Based Restriction

Debt clearance means resolving the outstanding financial obligation through an authorized process.

Releasing a participation restriction is a separate eligibility effect that depends on the relevant confirmed financial status and approved rules.

Related documents: [fees-invoices-payment.md](fees-invoices-payment.md) and [kyc-eligibility.md](kyc-eligibility.md).

### Refund

An authorized return of funds previously received.

Under Decision D-031, platform-executed refunds are **out of MVP**. Excess or erroneous manual bank transfers are handled offline by Finance / corporate accounting; optional manual audit notes only. The `Refunded` label has no automated debt, eligibility, or volume clearance effects in MVP.

A refund must not be treated as equivalent to invoice cancellation, debt clearance, or allocation cancellation.

## 10. Commitments, Contracts, and Identity Disclosure

### Platform Commitment / Commitment Letter

The platform-related undertaking executed by a selected party as part of the approved post-selection process. Since Decision D-288 no transaction-specific commitment is signed; this entry is history.

**Standing platform undertaking (D-282):** the one undertaking, including the payment of platform fees, that an organizer or participant accepts once with a one-time code after identity verification. It is not repeated per opportunity, allocation or transaction.

**Established transaction (D-288):** an allocation whose counterparties the platform has disclosed to each other after confirmed results and final allocation. Establishment records each party's fee as debt and starts its payment period (D-283). A provisional or conditional selection is not an established transaction.

**Outstanding debt / overdue debt (D-289):** a recorded fee debt is outstanding until verified full settlement. It is overdue once its 72-hour payment period has passed unpaid. Only an overdue debt bars new activity.

It is distinct from the main sale or purchase contract.

Related document: [commitment-contract-tracking.md](commitment-contract-tracking.md).

### Main Contract

The sale or purchase agreement between the buyer and seller for the underlying transaction.

The platform is not a contracting buyer or seller merely because it records the contract's progress or collects its own fees.

Related document: [commitment-contract-tracking.md](commitment-contract-tracking.md).

### Contract Tracking

Recording and following the status of the main contract and relevant supporting information.

Tracking does not itself establish that the platform guarantees contract performance.

Related document: [commitment-contract-tracking.md](commitment-contract-tracking.md).

### Anonymous Alias

The non-identifying display reference used for a participant while identity masking applies.

Existing identifier: `anonymous_alias`.

An alias is distinct from an internal account identifier. Its use does not define administrative access permissions or the exact disclosure event.

**Decision D-113:** Alias is stable per opportunity and participant party for that opportunity’s pre-disclosure ranking; not reused as a global cross-opportunity identity handle. Durable ranking presentation: `data-models.md` / `competition-rules.md`.

Related documents: [kyc-eligibility.md](kyc-eligibility.md), [rbac.md](rbac.md), [notifications.md](notifications.md), [competition-rules.md](competition-rules.md), and [data-models.md](data-models.md).

### Identity Disclosure

The authorized release of previously masked identity information.

Under Decision D-288 (replacing the conditions of D-017), disclosure follows confirmed results and final allocation and itself establishes the transaction; no signature, fee posting or fee collection is required for it. A debt inside its 72-hour payment period is outstanding but not overdue and bars nothing; a debt unpaid after that period is overdue and bars new activity as organizer and as participant until every overdue debt of that actor is settled, even if debts not yet due remain (Decision D-289). (Exception, approved, not yet implemented: D-268 and D-273, a fee whose payment deadline is paused.)

Ranking, provisional selection, and invoice issuance must not be used as synonyms for disclosure authorization.

The exact prerequisites and workflow are defined in [commitment-contract-tracking.md](commitment-contract-tracking.md), with financial conditions supplied by [fees-invoices-payment.md](fees-invoices-payment.md).

## 11. Behavioral Review, Penalties, and Restrictions

### Behavioral Event / Evidence

A recorded occurrence and its supporting information that may require review under an approved conduct policy.

Recording an event does not establish misconduct or automatically assign a penalty.

Related documents: [competition-rules.md](competition-rules.md) and [audit-log.md](audit-log.md).

### Behavioral Score / Negative Score

A conduct-related assessment recorded through the approved review process.

It is distinct from an offer's competition score and from outstanding fee debt. Decision D-050's −1 cancellation point is a ledger record under Decision D-053. It is not an active restriction and it is not the unpublished Negative score column in [access-policy-management.md](access-policy-management.md). A proposed Reputation Restricted ceiling in that file §10.4 is not a glossary term until a decision defines it.

Related documents: [competition-rules.md](competition-rules.md) and [kyc-eligibility.md](kyc-eligibility.md).

### Penalty

An approved consequence assigned after the required determination or review.

A penalty must be distinguished from an event report, a score entry, notice to the affected party, and activation of a restriction.

Related documents: [competition-rules.md](competition-rules.md) and [kyc-eligibility.md](kyc-eligibility.md).

### Participation Restriction

A limit on a party's ability to participate, applied under an approved eligibility, financial, or conduct rule.

Its basis must remain identifiable. A debt-based restriction and a behavioral restriction are not interchangeable.

Related documents: [kyc-eligibility.md](kyc-eligibility.md) and [fees-invoices-payment.md](fees-invoices-payment.md).

### Notice / Appeal

Notice communicates a relevant finding or decision to the affected party. An appeal is a request for review under the approved procedure.

These terms do not establish an appeal deadline, penalty level, or automatic suspension period.

Related document: [kyc-eligibility.md](kyc-eligibility.md).

## 12. Rules, Configuration, Events, and Records

### Rule Version

The identifiable version of the executable rules and applicable parameters used to evaluate a process or outcome.

It is distinct from the documentation version and software release version.

A rule version may reference weights, quantity limits, price parameters, allocation conditions, and tie-breaking rules. This is not a fixed exhaustive schema.

Under Decision D-069, mutable published opportunity parameters lock at opportunity start (`Active`), with configuration-version binding at that transition. Publishing a new global configuration version does not, by itself, rewrite an `Active` opportunity’s locked parameters. Decision D-016 still locks opportunity transaction currency (and related published unit/display settings) at publication. **Historical (superseded):** first-valid-offer as the general lock trigger. The term must not imply that every parameter shares a single lock point without checking those decisions.

Related documents: [documentation-governance.md](documentation-governance.md), [competition-rules.md](competition-rules.md), and [opportunity-publishing.md](opportunity-publishing.md).

### Configuration Setting

A managed value or option that affects behavior within an approved business rule.

Configurability does not substitute for defining the setting's meaning, valid values, requiredness, effective time, scope, version, and missing-value behavior.

Related document: [admin-panel.md](admin-panel.md).

### Lock Point

The event after which a specified parameter cannot be changed through the ordinary editing process.

A lock point applies to a named parameter or parameter group. It must not be generalized to unrelated settings.

Related documents: [opportunity-publishing.md](opportunity-publishing.md), [competition-rules.md](competition-rules.md), and [fx-rate-policy.md](fx-rate-policy.md).

### Domain Event

A recorded occurrence in a business process, such as an offer submission, allocation creation, commitment signature, or payment confirmation.

A domain event is distinct from its notification and from its audit record.

Event identifiers and delivery contracts belong to [architecture.md](architecture.md).

### Notification

A message sent to an intended recipient in response to an approved event or communication rule.

Message delivery or delivery failure does not independently determine the underlying business outcome.

Related document: [notifications.md](notifications.md).

### Audit Log

The chronological, append-only record of relevant actions, decisions, and changes, intended to preserve an immutable history under the approved audit design.

An audit record identifies the event, actor or automated source, time, affected object, and relevant reason or result as defined by the audit specification.

Related document: [audit-log.md](audit-log.md).

### Calculation Impact

The effect of a recorded action or correction on validity, evaluation inputs, scores, rank, allocation, or financial calculations.

Recording the impact does not authorize the correction itself.

Related documents: [audit-log.md](audit-log.md) and the affected domain document.

## 13. Source Traceability and Verification Scope

The principal terminology references used for this replacement are:

- `Docs v2.0.zip`, member `glossary.md`, lines 1–99: original glossary terms and existing symbols.
- `Final v4.9.docx`, sections 1–6: parties, opportunity types, offer concepts, competition parameters, and evaluation terminology.
- `Final v4.9.docx`, section 7, and the corresponding readable PDF content: post-selection processing, fees, commitments, and identity disclosure.
- `Final v4.9.docx`, section 10, including the allocation discussion on page 12: independent lifecycles, conditional selection, allocation minima, winner cap, reserved quantity, and reserve handling.
- `Final v4.9.docx`, section 11, including pages 13–14: roles, automated processing, parameter responsibilities, confidentiality, and ranking references.
- `Appex1 v4.9.docx`, pages 1–5: evaluation-entry conditions, scoring terminology, symbols, ranking, audit impact, allocation discussion, and illustrative examples. Embedded mathematical expressions and some numerical table values remain incompletely readable.
- `Docs v2.0.zip`, member `opportunity-publishing.md`, lines 171–233: currency and policy terminology, parameter publication, and partial-allocation distinctions.
- `Docs v2.0.zip`, member `commitment-contract-tracking.md`, lines 12–42 and 56–59: commitment, main contract, provisional selection, reserve invitation, and disclosure terminology.
- `Docs v2.0.zip`, member `fees-invoices-payment.md`, lines 7–64 and 72–80: invoices, collection confirmation, debt, payment terminology, and incomplete financial flows.
- `Docs v2.0.zip`, member `kyc-eligibility.md`, lines 23–58, 172–192, and 229–235: representative authority, replacement, restriction concepts, and identity masking.
- `Docs v2.0.zip`, member `rbac.md`, lines 11–95, compared with member `prd-mvp.md`, lines 26–39: role terminology and conflicting identifiers requiring reconciliation in `rbac.md`.
- `Docs v2.0.zip`, member `fx-rate-policy.md`, lines 14–59: currency distinctions, FX-policy terminology, and fixed-rate records. Baseline behavior remains subject to reconciliation with the primary source and approved corrections.
- `Docs v2.0.zip`, member `audit-log.md`, lines 11–19 and 42–60; member `notifications.md`, lines 15–59; and member `architecture.md`, lines 60–67: audit, notification, identifier, and domain-event terminology.

Definitions are English semantic summaries, not verbatim quotations or independent approvals of baseline behavior.

This replacement preserves the valid original glossary concepts, separates terminology from executable rules, and replaces duplicated formulas and unsupported automatic behavior with references to the authoritative domain documents.

The exact mathematical expressions embedded in `Appex1 v4.9.docx` were not recoverable through the available extraction. This glossary therefore defines the scoring symbols and concepts without reproducing or claiming verification of those equations. Formula verification remains the responsibility of `competition-rules.md`.

Reading coverage does not imply complete verification of every embedded object, numerical table, or conflicting baseline rule. Unresolved behavior identified within individual definitions must be reconciled in the relevant authoritative document before implementation.
