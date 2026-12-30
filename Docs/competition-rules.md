# Competition Rules

# 1. Purpose and Authority

This document is the authoritative owner of competition behavior for auctions and tenders, including offer validation, revisions, scoring, ranking, allocation, withdrawal, extensions, and reserve processing.

Under Decision D-003 (`documentation-governance.md` Section 12), this file is the sole owner of all executable scoring equations, ranking logic, equal-price handling, precision rules, and tie-breaks, including the Section 10 equations approved for implementation. `prd-mvp.md` may state product-level acceptance coverage and link here; it must not retain a second executable scoring definition.

It distinguishes confirmed business requirements, approved implementation equations, and unresolved implementation dependencies. The scoring equations in Section 10 are approved for implementation as written. That approval does not certify that they are verified transcriptions of embedded mathematical objects previously cited from binary appendices, which are not Phase 2 authority under Decision D-001.

This document is not a certification that all scoring, allocation, or related competition behavior is ready for implementation. The unresolved dependencies identified within the relevant sections must be resolved before the affected behavior can be treated as implementation-ready.

### 1.1 Sources

The governing sources are:

- `Final v4.9.docx`: primary business requirements.
- `Final v4.9.pdf`: supporting inspection where DOCX extraction is incomplete.
- `Appex1 v4.9.docx`: computational appendix.
- `Docs v2.0.zip`: existing documentation baseline.

Loose Markdown uploads and `Downloads.zip` are not the regeneration baseline.

Source authority and change governance are defined in [documentation-governance.md](documentation-governance.md).

### 1.2 Related Owners

This document owns competition rules. Related documents own the following concerns:

- [glossary.md](glossary.md): terminology and symbols.
- [rbac.md](rbac.md): roles, permissions, and segregation of duties.
- [kyc-eligibility.md](kyc-eligibility.md): verification, representative authority, and participation eligibility.
- [opportunity-publishing.md](opportunity-publishing.md): preparation, publication approval, and publication mechanics.
- [state-machines.md](state-machines.md): lifecycle states and transitions.
- [fx-rate-policy.md](fx-rate-policy.md): currency conversion, rate fixing, availability, and correction.
- [fees-invoices-payment.md](fees-invoices-payment.md): tariffs, invoices, collection, debt, and refunds.
- [commitment-contract-tracking.md](commitment-contract-tracking.md): commitments, identity-disclosure prerequisites, and main-contract tracking.
- [admin-panel.md](admin-panel.md): configuration interfaces and administration mechanics.
- [notifications.md](notifications.md): notification delivery.
- [audit-log.md](audit-log.md): audit structure, integrity, access, and retention.
- [architecture.md](architecture.md): technical enforcement and processing design.
- [implementation-readiness.md](implementation-readiness.md): readiness evidence and unresolved implementation dependencies.

References to planned documents identify ownership, not completed approval.

This document does not grant administrative permissions or independently redefine financial and contractual lifecycles.

Identity restrictions on signing, published opportunities and active competitions are decided by D-229, D-237 and D-238 (approved, not yet implemented).

Decision D-242 (approved, not yet implemented): during an identity freeze the competition end is not extended, while the affected acceptance and reserve response deadlines of unrestricted participants are paused and later resume with their remaining time. Signature deadlines no longer exist (D-288).

## 2. Opportunity Structure and Competition Direction

### 2.1 Auction

An auction is a sale opportunity:

- The organizer is the seller.
- Participants are prospective buyers.
- Competitive price movement is upward.
- A higher valid price receives a higher price-component score, subject to the scoring specification.

### 2.2 Tender

A tender is a purchase opportunity:

- The organizer is the buyer or purchasing requester.
- Participants are prospective suppliers or sellers.
- Competitive price movement is downward.
- A lower valid price receives a higher price-component score, subject to the scoring specification.

### 2.3 Indivisible Opportunity

An indivisible opportunity is offered as a whole.

An offer must cover the entire opportunity quantity. Its quantity is locked when submitted.

The opportunity is not converted into a divisible opportunity merely because a participant is unable to accept the whole quantity.

### 2.4 Divisible Opportunity

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** Divisibility means multiple winners, never a divided offer.

A divisible opportunity may be allocated across multiple participants under the announced allocation constraints.

Divisibility does not authorize arbitrary partial allocations, unrestricted winner counts, or allocation below the minimum acceptable total.

### 2.5 Organizer and Participant Separation

An actor may not act as both organizer and participant in the same opportunity.

Account identity, verified representative authority, and eligibility are evaluated under [kyc-eligibility.md](kyc-eligibility.md). Role assignments do not bypass this restriction.

## 3. Published Rules and Parameter Locks

### 3.1 Information Available Before Submission

Participants must be able to inspect the applicable competition conditions before submitting an offer, including:

- Opportunity type and quantity structure.
- Base price.
- Pricing currency and price unit.
- Opportunity quantity and quantity unit.
- Evaluation criteria and weights.
- Applicable price and quantity steps.
- Competition schedule.
- Permitted withdrawal window.
- Divisible-allocation conditions, where applicable.
- Any applicable extension rules and their limits. (No competition-time extensions: D-025, D-242, D-243.)

Participants must not be evaluated using a subsequently invented competition rule.

### 3.2 Publication Locks

The following opportunity settings become locked after publication:

- Pricing currency and price unit.
- Main-contract settlement basis.
- Applicable FX policy for foreign-currency pricing.

Selecting an approved FX policy for an opportunity is distinct from modifying that policy's sources, calculation method, or governance.

### 3.3 Divisible-allocation condition locks (Decision D-069)

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** The minimum allocation quantity is the minimum permitted offer quantity.

For a divisible opportunity, the following announced allocation conditions are mutable published opportunity parameters and **lock when the opportunity enters `Active`** (competition start), under Decision D-069:

- Minimum offer or allocation quantity.
- Minimum acceptable total allocation.
- Maximum winner count.
- Full-quantity completion condition.
- Related announced allocation conditions.

At that `Active` transition the then-effective configuration version (and domain-owned snapshots as specified by their owners) is bound to the opportunity. Later global configuration publication does **not**, by itself, modify those locked values.

These conditions must already be available to participants before their offers are submitted. The lock does not create a period in which undisclosed conditions may be applied retroactively.

**Historical (superseded):** Earlier baseline text locked these conditions “after the first valid offer.” Decision D-069 resolves that conflict in favor of **`Active`-start locking**. Offers occur only while `Active`, so the superseded first-valid-offer trigger is not a current requirement.

### 3.4 Other Competition Settings

The computational appendix requires evaluation settings and the rule version to remain unchanged after the competition begins. Under Decision D-069, those mutable published evaluation/competition settings lock at the `Published` → `Active` transition with configuration-version binding, unless a narrower owner rule locks them earlier (for example Decision D-016 currency/unit settings at publication).

Current lock boundaries that must not be collapsed into one undifferentiated event:

- **Publication (D-016):** opportunity transaction currency and related published unit/display settings.
- **`Active` / competition start (D-069):** other mutable published opportunity/competition parameters, including §3.3 divisible-allocation conditions, with bound configuration version.

**Historical (superseded as the general mutable-parameter trigger):** “first valid offer” locking for those general parameters. Do not treat a first-valid-offer trigger as current requirements for D-069-scoped parameters.

**Decision D-155 — fee conditions:** the announced fee conditions (tariff model and rate or schedule, response deadline; the signature deadline no longer exists, D-288) lock earlier, at `Published`, and are used unchanged by allocation and reserve replacement (`opportunity-publishing.md`). D-069 above is unchanged for the parameters it names.

Changing a locked condition is not ordinary opportunity editing. Any exceptional action must follow its authorized process, preserve history, and record its calculation impact. Rollback of global configuration, concurrent publish races, and post-lock exceptional amendment catalogs are **not** settled solely by D-069 and remain with their governing owners where still open.

Administrative access does not itself authorize changing weights, selecting a preferred winner, or bypassing a lock.

## 4. Offers and Admission to Evaluation

### 4.1 One Active Offer

Each actor may have only one active offer in an opportunity.

A permitted amendment creates a new version of that offer. Earlier versions remain part of the history; they are not additional independently competing offers.

**Decision D-105 — Durable mapping:** In `PG-competition`, this is stored as an `offer` head (unique active offer per opportunity + participant party) plus immutable `offer_version` rows; the head points at the current competing version. Logical model ownership is `data-models.md`; this section remains authoritative for the business constraint.

### 4.2 Admission Conditions

An offer may enter evaluation only when it satisfies the applicable requirements, including:

- Submission within the permitted competition window.
- Valid offer status.
- General and opportunity-specific eligibility.
- Required technical specifications and documents.
- Acceptable goods or service characteristics.
- Valid numeric price and quantity.
- Positive price and quantity.
- The opportunity quantity cap.
- Applicable price-direction and step rules.
- Applicable quantity and acceptance conditions.

An ineligible or nonconforming offer is rejected before scoring. It is not represented as a valid offer with a final score of zero.

A valid offer may receive a zero component score without becoming invalid.

### 4.3 Quantity Cap

`Qcap` identifies the opportunity's total quantity and the offer-quantity cap used in the source terminology.

Every offered quantity must satisfy:

`0 < Q ≤ Qcap`

and, under Decision D-012, must also lie on the absolute quantity grid in Section 5.5A when that grid applies.

A score-saturation description for quantities at or above a cap does not override this admission condition.

No separate scoring cap is introduced by this document.

### 4.4 No Unsupported Admission Requirements

This specification does not introduce a mandatory security deposit, financial guarantee, or new qualification threshold merely because such a condition could exist in another procurement model.

Any opportunity-specific prerequisite must have an approved source and be disclosed through its owning workflow.

### 4.5 Competition-Window Boundaries

The configured schedule determines when submissions and revisions are permitted.

**Decisions D-014 and D-015 (2026-12-03):** The offer window is the half-open interval **`[start_time, end_time)`** at millisecond precision.

- **Inclusive start (D-015):** A submission or revision may be accepted at and after the exact `start_time`, i.e. while `submission_time ≥ start_time`.
- **Exclusive end (D-014):** A submission or revision is accepted only while `submission_time < end_time`.
- Combined acceptance condition: `start_time ≤ submission_time < end_time`.
- Timestamps are compared at millisecond precision, consistent with the system-recorded submission time used elsewhere in this document.
- Before `start_time`, and at or after `end_time`, the offer window does not accept manual or automatic submissions or revisions.
- `end_time` is the scheduled competition end. Under Decision D-025, competition-time extensions are not utilized, so `end_time` is not extended by bidding-window extension rules.

Automatic-bidding scheduled checks outside `[start_time, end_time)` must submit nothing for that closed or not-yet-open window. Stopping automatic bidding because the window has closed does not withdraw the participant's current active offer.

## 5. Price and Quantity Revisions

### 5.1 Auction Price Movement

A new auction offer must be above the base price and must lie on the absolute price grid defined in Section 5.5.

For an actor with an existing valid offer, its new price must also be above that actor's latest valid price, remain on that absolute grid, and satisfy the minimum and maximum upward step-range rules in Section 5.5.

The comparison for revision direction is with the actor's own latest valid offer. This must not be replaced by an unsupported requirement that every offer exceed the current leading participant's price.

### 5.2 Tender Price Movement

A new tender offer must be below the base price and must lie on the absolute price grid defined in Section 5.5.

For an actor with an existing valid offer, its new price must also be below that actor's latest valid price, remain on that absolute grid, and satisfy the minimum downward step-range rule in Section 5.5.

This document does not invent a tender maximum-decrement rule by assuming symmetry with the auction maximum upward step.

### 5.3 Quantity Revisions

**Uniform step policy (Decision D-013):** Quantity validation follows the same absolute step-grid adherence policy as price validation. Price uses the absolute grid from base price (Section 5.5 / Decision D-011). Quantity uses the absolute grid from `Qmin` (Section 5.5A / Decision D-012). Both dimensions must remain on their respective grids for every initial offer and every permitted amendment.

Initial offered quantity and quantity amendments must satisfy Section 5.5A.

After submission:

- Quantity reduction is not permitted through ordinary amendment.
- Quantity increases must remain on the absolute quantity grid in Section 5.5A and must increase relative to the actor's current valid quantity.
- Other conditions affecting rank may not be changed through ordinary amendment.
- An indivisible offer's quantity remains locked after submission.

The permitted price and quantity amendments must be distinguished from withdrawal, exceptional invalidation, and changes after provisional selection.

### 5.4 Participant Confirmation

Before submission, the system must display the final proposed price and quantity for participant confirmation.

An amendment must remain attributable to the participant or its authorized automated-bidding instruction.

### 5.5 Price Step Validation — Absolute Grid from Base Price

**Decision D-011 (2026-12-03):** Price step validation uses an absolute grid anchored at the opportunity base price.

**Uniform step policy (Decision D-013):** Offer validation must apply consistent absolute step-grid rules on both dimensions:

- **Price:** absolute grid from the base price (this section / Decision D-011).
- **Quantity:** absolute grid from the minimum offer quantity `Qmin` plus multiples of `quantity_step` (Section 5.5A / Decision D-012).

An offer or revision is invalid if either dimension leaves its grid. Manual and automatic submissions are subject to the same unified policy. Automatic bidding may change price only and must keep quantity unchanged on the quantity grid.

#### Grid membership

Let `base` be the opportunity base price and `step` be the configured price-step grid unit for the opportunity. Where the opportunity configuration provides a minimum price step and does not define a separate grid unit, that minimum price step is `step`.

- **Auction:** A valid offer price `P` must satisfy `P = base + n × step` for an integer `n ≥ 1`, and therefore `P > base`.
- **Tender:** A valid offer price `P` must satisfy `P = base − n × step` for an integer `n ≥ 1`, and therefore `P < base`.

Prices that are not on this grid are rejected before scoring. Automatic-bidding candidate prices must also lie on this grid.

No default numeric value for `step` is invented here. The opportunity must have an applicable configured `step` before price validation that depends on the grid can succeed.

#### Revision improvement and step-range controls

In addition to grid membership and Sections 5.1–5.2 direction rules:

- Any price revision must improve on the actor's previous valid price by **at least** the configured minimum required step in the applicable direction (upward for auctions, downward for tenders).
- Where a maximum upward price-step control is configured for an auction, a single revision must not increase price by more than that maximum relative to the actor's previous valid price.
- No tender maximum-decrement symmetry rule is introduced.

A price that is on the absolute grid but violates direction, minimum improvement, or an applicable maximum step-range rule is rejected.

#### Relationship to quantity steps

Quantity grid validation is defined in Section 5.5A under Decision D-012 and is part of the unified step-adherence policy in Decision D-013.

### 5.5A Quantity Step Validation — Absolute Grid from Minimum Offer Quantity

**Decision D-235 (2026-12-26, approved; implemented on main with PR #91, not deployed):** total opportunity quantity, minimum offer quantity, minimum allocation per winner, offer quantities and final allocations, including partial and reserve allocations, must be exact multiples of `quantity_step`. Remaining quantities are calculated from actual allocations, nothing is rounded automatically, both frontend and backend validate (including automatic remainder publication), and existing contracts and historical allocations are not changed. Incompatible existing opportunities are reported for resolution.

**Decision D-012 (2026-12-03):** Quantity step validation uses an absolute grid anchored at the configured minimum offer quantity.

**Uniform step policy (Decision D-013):** This quantity grid is the quantity half of the same absolute step-grid policy that Section 5.5 applies to price. Both must be enforced together on every offer and permitted quantity or price amendment.

Let `Qmin` be the configured minimum offer quantity for the opportunity and `quantity_step` be the configured quantity-step grid unit. Let `Qcap` be the opportunity quantity cap.

A valid offered quantity `Q` must satisfy all of:

- `0 < Q ≤ Qcap`
- `Q ≥ Qmin`
- `Q = Qmin + n × quantity_step` for an integer `n ≥ 0`

**Amended by D-235 (approved; implemented on main with PR #91, not deployed):** `Qmin` must itself be an exact multiple of `quantity_step`. Therefore `Qmin` itself is a valid grid point (`n = 0`), and larger valid quantities are exact positive multiples of `quantity_step` above `Qmin`, never exceeding `Qcap`.

Quantities that are not on this grid, or that violate `0 < Q ≤ Qcap` or `Q ≥ Qmin`, are rejected before scoring. Automatic bidding must not change quantity; any quantity present on an automatically revised offer must remain the participant's unchanged valid quantity and therefore must already satisfy this grid.

No default numeric values for `Qmin` or `quantity_step` are invented here. Where quantity-grid validation applies, the opportunity must have applicable configured `Qmin` and `quantity_step` before that validation can succeed.

Where the opportunity structure is indivisible and requires offering the entire `Qcap`, `Qcap` must itself be a valid grid point under this rule or the opportunity configuration is invalid for submission.

The Section 3.3 allocation conditions (minimum quantity for one allocation, minimum total, winner limit, full completion) belong to a divisible opportunity. A draft of an indivisible opportunity that carries any of them is refused at submission (`DIVISIBLE_ONLY`).

### 5.6 Revision Time and Ranking Time

Revision history must retain each accepted version's system-recorded submission time, at millisecond precision, and its system-assigned unique sequential registration number.

For tie-breaking, use the submission time and sequential registration number of the offer's effective valid version, as specified in Section 11.

An accepted valid amendment becomes the effective version and receives a new submission time and a new unique sequential registration number. This applies to both manual and automatic amendments.

A rejected amendment does not replace the effective valid version or change its submission time or sequential registration number.

## 6. Automatic Bidding

### 6.1 Participant Configuration

Automatic bidding is configured separately for each participant and opportunity.

Automatic bidding changes price only. It must not change the participant's offered quantity or any other participant-configurable offer field. Quantity remains unchanged during every automatic revision.

The participant specifies:

- A maximum purchase price (buy ceiling) for an auction, or a minimum sale price (sell floor) for a tender.
- A periodic checking interval. The default interval is 2 minutes; the participant may select a different interval, such as 5 minutes. **Decision D-158:** the default (120 seconds) and the minimum selectable interval (60 seconds) are published configuration values; a shorter interval is refused by the command and by the form, and there is no maximum interval.

Every automatically submitted offer or revision must comply with the opportunity's currency, price-direction rules, the absolute price-grid and step-range rules in Section 5.5, and all other admission and amendment requirements.

### 6.2 Independent Periodic Checks

Each participant's automatic-bidding instruction has its own periodic checking schedule. There is no shared opportunity-wide timer for these checks.

For the confirmed activation sequence, the participant enables automatic bidding, configures its limits and checking interval, and submits the initial offer. The first check occurs one configured interval after that initial offer is accepted. Subsequent checks occur at the configured interval while the instruction remains enabled. The same one-interval-after-trigger scheduling rule applies when automatic bidding is enabled for an already-active offer, when the checking interval changes, or when a stopped instruction is re-enabled, as specified in Section 6.7.

At each scheduled check, the system evaluates the participant's current valid offer against the current ranking:

1. If the participant is ranked first, submit nothing and keep the instruction enabled for the next scheduled check.
2. Otherwise, determine whether a valid overtaking price exists under Section 6.3, within the participant's configured limit and the opportunity's applicable rules.
3. If such a price exists, submit at most one automatic offer or revision, subject to normal validation.
4. If no such price exists, stop the automatic-bidding instruction under Section 6.6.

Offers submitted by other participants do not reset, postpone, or trigger this participant's periodic checks. An automatic submission made during a scheduled check does not create an additional immediate checking cycle.

Automatic submissions are permitted only while offer submission or amendment remains allowed for the opportunity under Section 4.5 (Decisions D-014 and D-015): `start_time ≤ submission_time < end_time` at millisecond precision.

### 6.3 Next-Price Selection

When a scheduled check finds that the participant is not ranked first, the system must evaluate valid candidate prices under the applicable price limits, valid-increment rules, opportunity rules, and the participant's current offer state.

For each candidate price, the system must evaluate the resulting offer under the applicable ranking and scoring rules, including all relevant scoring factors and any tie-breaking rules that determine rank. The system must select the lowest valid candidate price in the applicable price progression that would actually place the participant's offer first.

The calculation must not treat merely overtaking the first-ranked offer's price as sufficient where quantity or other scoring factors could prevent the participant from achieving first rank. The participant's quantity and all other participant-configurable offer fields must remain unchanged.

Where ranking is determined by price alone, this rule reduces to selecting the next valid permissible price that overtakes the first-ranked offer's price, as illustrated by the confirmed example in Section 6.4.

If no valid candidate price within the participant's configured limit and the applicable opportunity rules would place the participant's offer first, the system must submit nothing and stop the instruction under Section 6.6. No lower-ranked fallback price is authorized.

### 6.4 Confirmed Auction Example

Assume equal non-price ranking factors and applicable step rules that permit the following revision:

| Parameter | Value |
|---|---:|
| Participant's current price | 100,000 toman |
| First-ranked offer's price | 120,000 toman |
| Minimum upward price step | 5,000 toman |
| Maximum upward price step | 30,000 toman |
| Buy ceiling | 150,000 toman |
| Checking interval | 5 minutes |

If the participant is not first at the scheduled check, submit 125,000 toman, subject to validation. Do not submit 105,000 toman.

Five minutes later, check again: submit nothing if first; otherwise, evaluate the next eligible improvement.

### 6.5 Price Limits and Validation

Automatic bidding must never exceed the participant's buy ceiling or go below the participant's sell floor.

A price limit does not override the absolute price-grid or step-range rules in Section 5.5 or any other admission requirement. The system must not submit an invalid price merely to reach the configured ceiling or floor or to overtake the leading offer.

Every accepted automatic revision becomes a new version of the participant's existing offer. It does not create a second competing active offer for the same participant. The participant's offered quantity and other participant-configurable offer fields remain unchanged.

An accepted valid revision receives a new system-recorded submission time, at millisecond precision, and a new system-assigned unique sequential registration number, in accordance with Section 5.6.

A rejected revision does not replace the effective valid version or change its submission time or sequential registration number.

### 6.6 Stopping Automatic Bidding

The participant may stop automatic bidding. The system must also stop the instruction when a scheduled check finds that the participant is not ranked first and no valid candidate price within the participant's configured limit and the applicable opportunity rules would place the participant's offer first under the applicable ranking and scoring rules.

In that case, the automatic-bidding instruction has completed its mission. It must stop rather than remain enabled for further periodic checks. It must not submit a price that fails to achieve first rank or change quantity or another offer field as a fallback.

When the system stops the instruction because no valid first-rank-achieving price is available, it must immediately notify the participant. Notification channels, message templates, and delivery and retry parameters are governed by `notifications.md` and the applicable administrative configuration.

Being ranked first does not complete the instruction's mission or cause it to stop. The system submits nothing at that check and retains the periodic schedule under Section 6.2.

Stopping automatic bidding prevents future automated submissions. It does not withdraw or invalidate the participant's current active offer and does not terminate the competition.

The current offer remains subject to the ordinary competition, amendment, withdrawal, and ranking rules.

**Decision D-152:** before every automatic submission the participation eligibility and the participant's compliance for the opportunity are checked again, exactly as for a manual offer. While either is unmet or cannot be verified, the check submits nothing, the instruction stays enabled on its schedule, the current offer is untouched, and the participant is told the reason. A held check is not made up for later. This is a hold, not a stop under this section.

### 6.7 Scheduling After Enable, Interval Change, and Re-Enable

The independent periodic checks, next-price strategy, price-only revision scope, automatic stopping rule, sequential processing of automatic checks, and immediate notification to the participant when the system stops an automatic-bidding instruction because no valid overtaking price is available are approved business decisions.

**Decision D-004 (2026-12-03):** The next scheduled check runs one configured checking interval after the triggering event. This is the same pattern as the first check after an initial accepted offer in Section 6.2. The system must not run an immediate check at the triggering event itself.

This interval-from-trigger rule applies to each of the following events for a participant's automatic-bidding instruction on an opportunity:

1. Enabling automatic bidding when the participant already has an active offer.
2. Changing the checking interval while the instruction is enabled.
3. Re-enabling a previously stopped automatic-bidding instruction.

At each such event:

- Cancel any previously scheduled next check for that instruction that has not yet entered processing.
- Schedule the next check for the trigger time plus the then-configured checking interval.
- Use the newly configured interval when the triggering event is an interval change.
- Continue later checks at the configured interval while the instruction remains enabled, subject to Sections 6.2 and 6.6.

When multiple automatic checks are pending, the system must process them sequentially in queue-arrival order. If multiple checks enter the processing queue at the same time and have no distinct arrival order, the system must process them in ascending order of their unique system-assigned queue-entry numbers. The smaller queue-entry number takes precedence. A queue-entry number is distinct from the system-assigned unique sequential registration number assigned to an accepted offer or revision version.

Before accepting each check, the system must re-read the current ranking and relevant offer state after the preceding check has completed. A check must not be accepted based solely on a ranking or offer state read before an earlier queued check has completed.

No non-overtaking fallback is authorized. Section 6.7 does not reopen the approved independent periodic timer, confirmed next-price example, price-only scope, automatic stopping rule, sequential processing rule, or immediate automatic-bidding stop notification.


## 7. Competition Timing and Extensions

### 7.1 Duration

Decision D-236 (approved, not yet implemented): the whole competition fits within the daily operating window of one `Asia/Tehran` calendar day by default; an authorized approver may approve an explicit exception; the window also limits the maximum duration and applies to auctions, tenders and automatic remainder competitions. Default hours and the minimum duration: D-262 and D-263.

The organizer selects the opportunity duration within the approved ranges managed through the administrative configuration.

Publication and competition start are separate events.

**Decision D-025:** The platform does **not** utilize competition-time extensions. The actual competition end is the **scheduled end time**. There is no bidding-window extension of that deadline. After standard completion at that end time, the workflow proceeds to allocation processing and then, where applicable, Automatic Extension remainder publication under Decisions D-008, D-009, and D-010.

### 7.2 Competition-time extensions not used (Decisions D-023 / D-025)

The primary source historically listed possible competition-time extension situations (no offers, qualifying offer near deadline, insufficient quantity). **Decision D-025** establishes that those competition-time mechanisms are **not utilized** on this platform. Decision D-023’s “disabled by default / enable via Admin Panel” path is **superseded**: organizers and the platform must not configure, enable, or execute competition-time extensions.

**Not affected:** Automatic Extension for remaining quantity (`تمدید خودکار`) under Decisions D-008, D-009, and D-010 remains a separate post-allocation remainder-publication option and is the supported extension-related workflow.

### 7.3 No competition-time extension parameters

Because competition-time extensions are not utilized (Decision D-025), this document supplies no trigger window, increment, count, or cap for bidding-deadline extensions, and the Admin Panel must not offer an enablement path that reintroduces them.

### 7.4 No Ad Hoc Reopening

Competition must not be reopened or extended outside the pre-announced scheduled end and the Automatic Extension remainder rules in Decisions D-008–D-010 merely to obtain a preferred outcome.

Discretionary post-end reopening of the same bidding window is not authorized.

## 8. Visibility and Confidentiality

The primary source permits competitive visibility of registered prices, quantities, scores, and ranking information while protecting participant identity.

The exact audience and response fields remain subject to [rbac.md](rbac.md) and the applicable presentation rules.

The implementation must distinguish:

- Competitive information visible through an authorized view.
- A participant's own offer details.
- Identity and contact information.
- Identity-verification documents.
- Internal operational and financial records.

Encrypted storage does not, by itself, establish a sealed-bid competition model.

Identity must remain masked during competition and provisional selection until the applicable disclosure prerequisites are satisfied.

**Decision D-113:** Public ranking uses a stable `anonymous_alias` per `(opportunity_id, participant_party_id)` for that opportunity until disclosure; not the account id; not reused across opportunities.

Competition closure alone does not authorize identity disclosure.

## 9. Evaluation Inputs and Recalculation

### 9.1 Evaluation Set

Scoring and ranking use the effective valid offers for the applicable evaluation event.

Superseded versions, withdrawn offers, and invalidated offers must not be counted as additional active competitors.

`Pmin` and `Pmax` are the lowest and highest prices among the effective valid offers included in that evaluation. They are not fixed organizer-declared price limits.

Source: `Appex1 v4.9-(2).docx`, page 1, symbol definitions; page 2, auction and tender price-normalization explanations.

### 9.2 Recalculation Events

Recalculate scoring and ranking when:

- A valid offer is submitted.
- A valid offer is amended.
- An offer exits competition.

Determine `Pmin` and `Pmax` from the resulting effective valid-offer set. Preserve previous calculation records for historical traceability.

Apply the approved implementation equations in Section 10 and the tie-breaking rules in Sections 5.6 and 11. The effective valid version's submission timestamp must be compared with millisecond precision.

Approval of the implementation equations does not certify that they are exact transcriptions of the embedded mathematical objects in the source attachments.

### 9.3 End-of-Competition Record

The decision record must identify the effective:

- Offers and their versions.
- Prices and quantities.
- Weights.
- Quantity cap.
- Rule version.
- Validity decisions.
- Ranking inputs and results.

An authorized later correction must preserve the prior record and identify the resulting calculation impact.

## 10. Scoring Model and Approved Equations

### 10.1 Components and Weights

The evaluation components are price and quantity.

- `Wp` is the price weight.
- `Wq` is the quantity weight.
- Weights are expressed as percentages.

The readable primary parameter-table passage and the baseline glossary specify that both weights are positive and their total is 100.

Accordingly, the configured weights must satisfy:

`Wp > 0`

`Wq > 0`

`Wp + Wq = 100`

This requirement is supported by the readable parameter description. It is not a claim that the embedded appendix weight-condition object was successfully read.

Illustrative example weights are not defaults.

### 10.2 Confirmed Scoring Direction

The readable appendix prose establishes:

- Price and quantity components are described on a scale from 0 to 100.
- Higher auction prices receive higher price scores.
- Lower tender prices receive higher price scores.
- In a non-degenerate price set, the preferred price endpoint receives 100 and the opposite endpoint receives zero.
- Quantity scoring is described relative to the announced quantity cap.
- Quantity above the scoring cap does not produce additional quantity score.

Offer admission remains a separate check. The quantity-score description does not permit `Q > Qcap`.

### 10.3 Approved Implementation Equations

The following equations are approved as the final scoring formulas for implementation, as explicitly decided in the requirements review dated 2026-12-03. This approval applies to the equations as written below.

Auction price score, for unequal price endpoints:

`PriceScore = (P − Pmin) / (Pmax − Pmin) × 100`

Tender price score, for unequal price endpoints:

`PriceScore = (Pmax − P) / (Pmax − Pmin) × 100`

Quantity score:

`QuantityScore = min(Q / Qcap, 1) × 100`

Combined score:

`FinalScore = (Wp × PriceScore + Wq × QuantityScore) / 100`

The approval establishes these equations as the implementation authority. It does not certify them as verified transcriptions of the embedded mathematical objects in `Appex1 v4.9.docx`.

### 10.4 Equal-Price and Single-Offer Case

The approved equal-price rule is:

`If Pmax = Pmin, PriceScore = 100 for every valid offer.`

This includes the single-valid-offer case.

The surrounding appendix prose describes an equal-price or single-offer condition and an assigned value of 100 to avoid division by zero, but the affected mathematical symbol is not readable in the extracted clause. The rule above is nevertheless explicitly approved for implementation and is no longer an unresolved formula-verification dependency.

A single valid offer does not independently establish an opportunity failure. Allocation still depends on the applicable quantity and contractual conditions.

### 10.5 Precision

Ranking must use exact computational values rather than display-rounded scores.

The source does not authorize an epsilon-based tie rule or a rounded-score comparison.

Display precision and any monetary rounding are separate concerns. No decimal-place default is introduced here.

### 10.6 Implementation Conformance

The scoring implementation must conform to the approved equations and equal-price rule in Sections 10.3 and 10.4.

Implementation verification must establish that the system applies the exact auction normalization, tender normalization, quantity-scoring expression and cap interpretation, combined-score expression, and equal-price handling stated in those sections.

Such verification assesses whether the implementation conforms to the approved rules. It does not reopen the approval or certify that the equations are verified transcriptions of the embedded mathematical objects in the primary appendix.

## 11. Ranking and Tie-Breaking

Apply the following tie-breaking sequence:

1. Compare the exact final scores under Section 10.
2. If the scores are exactly equal, the offer whose effective valid version has the earlier system-recorded submission time, at millisecond precision, takes precedence.
3. If those timestamps are also equal, the offer whose effective valid version has the smaller system-assigned unique sequential registration number takes precedence.

For example, with exactly equal scores and identical millisecond timestamps, registration number 1023 takes precedence over 1024.

Accepted and rejected amendments affect these tie-breaking values as specified in Section 5.6. The remaining ranking and allocation rules are unchanged.

## 12. Allocation Constraints

### 12.1 Distinct Quantity Conditions

The following conditions must remain separate:

- Organizer-defined minimum quantity for an offer or allocation.
- Participant-defined minimum acceptable partial allocation. (Obsolete: D-245.)
- Participant all-or-nothing acceptance. (Mandatory for every offer: D-245.)
- Minimum acceptable total allocation for the opportunity.
- Maximum number of winners.
- Full-quantity completion condition.

They must not be collapsed into one “minimum participation” field.

Where the source uses “minimum offer or allocation quantity,” the configured rule must specify which object is constrained. This document does not assume that one value necessarily governs both. **Replaced by D-245 item 4:** the minimum allocation quantity is the minimum permitted offer quantity.

### 12.2 Participant Acceptance

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** The participant minimum acceptable quantity and the optional all-or-nothing choice below are obsolete; every offer is all-or-nothing.

In a divisible opportunity, the participant specifies either its minimum acceptable allocated quantity or an all-or-nothing condition for its proposed quantity.

An allocation must respect that acceptance condition.

Participant all-or-nothing acceptance is distinct from an indivisible opportunity.

### 12.3 Feasibility

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** The participant minimum acceptable quantity and the optional all-or-nothing choice below are obsolete; every offer is all-or-nothing.

An allocation combination must respect the applicable:

- Opportunity quantity limit.
- Valid offered quantities.
- Minimum offer or allocation quantities.
- Participant acceptance conditions.
- Winner cap.
- Minimum acceptable total.
- Full-completion requirement.
- Other announced and locked allocation conditions.

A participant must not receive more quantity than its effective valid offer permits.

The same opportunity quantity must not be committed simultaneously to incompatible allocations or reservations.

### 12.4 No Participant-Count Quorum

The primary source establishes a minimum aggregate quantity, not a minimum number of participants.

The baseline PRD's “minimum participant quorum” is not adopted as an executable rule.

Neither the winner cap nor the aggregate quantity minimum creates a participant-count threshold.

## 13. Allocation Procedure and Outcomes

### 13.1 Entry into Allocation

Competition end and allocation start are separate events.

Allocation begins conditionally after competition ends, subject to valid offers and the possibility of forming an allocation under the announced rules.

Closing the competition does not automatically finalize every selected offer.

### 13.2 Ranked Allocation and Unallocated Remainder

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** An offer that does not fit the remaining quantity is skipped and the next ranked offer is evaluated; higher-ranked grants are never reordered.

Decision D-235 (approved; implemented on main with PR #91, not deployed): every allocation, including a reserve, must be an exact multiple of the quantity step (Section 5.5A).

**Decision D-008 (2026-12-03):** For a divisible opportunity, allocation proceeds deterministically by rank. The first-ranked eligible participant always receives their permitted share first, subject to that offer's acceptance conditions and the announced allocation constraints. Remaining quantity is then considered in descending rank order for subsequent eligible participants. Under D-245 that share is the full offered quantity.

If a remainder cannot be allocated under a given offer's acceptance conditions, that remainder does not prevent the higher-ranked participant from keeping the quantity already allocated to them.

Divisible or sequential allocation does not use multi-combination search or arbitrary combination-ranking tie-breaks among alternative feasible sets.

### 13.3 No Multi-Combination Reordering

The system must not replace rank-order allocation with an optimization over alternative feasible combinations (for example maximizing total quantity, total score, revenue, expenditure, or winner count by skipping or reordering higher-ranked offers). Passing over an offer that does not fit the remaining quantity in full is D-245 item 3, not such an optimization.

If sequential rank-order allocation leaves remaining quantity that subsequent eligible participants or reserves do not take, handle that remainder under Section 13.5. Do not invent a combination-selection priority to reassign earlier ranked shares.

### 13.4 Minimum Total Not Met

If the quantity allocated under the rank-order procedure does not meet the minimum acceptable total:

- No finalized allocation is created for the affected outcome.
- No fee is created for that failed allocation outcome.
- The opportunity or affected quantity closes without a winner under the announced rules.
- The reason is recorded, including failure to meet the minimum quantity where applicable.

### 13.5 Remaining Quantity and Automatic Extension

If the minimum acceptable total is met and full completion is not required, the allocated quantity may proceed.

**Decision D-008 — Automatic Extension option (`تمدید خودکار`):**

When creating the opportunity, the organizer may enable or disable the Automatic Extension option for remaining quantity.

**Decision D-009 (2026-12-03) — operational effect when Automatic Extension runs:**

After rank-order allocation, if quantity remains incomplete and subsequent eligible participants or reserves do not take the remaining quantity:

- **If Automatic Extension is enabled:** the system automatically publishes **one new opportunity** exclusively for that remaining quantity. The new opportunity inherits the same product terms, rules, and policies as the parent opportunity, within approved product policy. Under Decision D-010, that remainder opportunity is created directly in `Published` (then `Active` under the ordinary scheduled-start rule); human publication approval is skipped because Automatic Extension was already approved on the parent publication. This automatic extension may occur **at most once** for that remainder chain: the newly published remainder opportunity must not itself trigger a further Automatic Extension publication for a later remainder. Decision D-264 (approved, not yet implemented): a remainder whose approved schedule is no longer feasible is not published (TD-032).
- **If Automatic Extension is not enabled:** the remaining quantity closes according to the standard no-further-allocation rules for that remainder, without inventing a lower-rank notification path or manual quantity reduction of an already allocated share.

Selected allocations on the parent opportunity remain independent of the remainder opportunity. Parent success may still reach `Closed, allocated` under Decision D-006 when every selected parent allocation is finalized, even if a remainder opportunity was published.

The remainder is not offered to a lower-ranked participant through a separate ad hoc notification outside the rank-order and reserve rules, and no administrator or operator manually reduces an existing participant's allocated quantity for this purpose. Multi-combination reordering remains prohibited under Decision D-008.


**Decision D-203 (2026-12-25):** the remainder opportunity does not inherit the Minimum Total Allocation or Full Completion Required conditions of the parent; all other valid and applicable conditions are preserved, including the bound undertaking versions (D-202). It is published after reserve processing, automatically and once per chain.

### 13.6 Allocation Value

Each winner transacts at its own submitted unit price.

The allocation's transaction value is:

`Accepted quantity × that offer's unit price`

This readable business rule is separate from the approved scoring equations in Section 10 and does not modify them.

No uniform-price, clearing-price, or pooled-price allocation model is introduced.

FX conversion and platform fee calculation remain owned by their respective documents.

## 14. Provisional Selection, Reservations, and Reserves

**Decision D-291 (2026-12-29):** after the results are final and announced, the organizer and each selected participant confirm with a one-time code inside 24 hours of the announcement. When both confirmations of an allocation exist, its counterparties are disclosed to each other; that establishes the transaction and records both fee debts at that moment. A participant who does not confirm loses the allocation and the next reserve is considered; an organizer who does not confirm suspends it for the Hamsu administrator. The working reading of D-288 (the selected party's confirmation alone makes the allocation final) no longer applies. Contract: `proposals/result-confirmation.md`. Approved, not yet implemented.

**Decision D-288 (2026-12-28):** no commitment is signed and no signature deadline exists. After the code-verified confirmations of the organizer and of the selected participant (D-291, which replaced the working reading of this decision) the platform discloses the counterparties of that allocation to each other, and that establishes the transaction. Where this section speaks of a signature, a signing deadline or an unsigned contract, that text is history. Concluded contracts and obligations of D-198 item 6 and D-203 item 1 are read as established transactions.

Signing under identity restrictions: D-237 and D-240 (approved, not yet implemented).

### 14.1 Conditional Selection

Initial selection is provisional.

The selected quantity is reserved while the required confirmation and valid commitment process is completed.

Provisional selection must not be presented as unconditional contract completion or confirmed fee collection.

### 14.2 Reservation Expiry

**Exceptions (approved, not yet implemented):** the confirmation deadline pauses while the organizer is identity-restricted, with no reserve meanwhile (D-260); no reserve is invited while an organizer deadline expiry is under review (D-259).

If the provisionally selected participant does not provide the required confirmation within the response period (no signature is required since Decision D-288):

- Its reservation expires under the applicable workflow.
- The reserved quantity is released.
- The next valid reserve, if available, is invited automatically under Decision D-039 / `commitment-contract-tracking.md` Section 7.1 and `state-machines.md` Section 6.5.

Exceptions (approved, not yet implemented): a selected participant whose identity verification is revoked is held for legal review (D-237 item 2), while under passport expiry the release proceeds without penalty (D-237 item 1); an unsigned contract of a restricted organizer is referred, not cancelled (D-240); deadlines paused during a freeze do not expire (D-242). The signing parts of these exceptions have no object since D-288; what applies to disclosure while a party is identity-restricted or revoked is held and pending owner decision (OD-091). Before D-288: while the organizer is identity-restricted during signing, the winner’s deadline is paused and the allocation preserved (D-247 to D-249).

Default deadlines are set by D-038.

### 14.3 Reserve Replacement

**Exceptions (approved, not yet implemented):** the confirmation deadline pauses while the organizer is identity-restricted, with no reserve meanwhile (D-260); no reserve is invited while an organizer deadline expiry is under review (D-259).

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** This applies to reserve allocation.

Reserve status does not guarantee allocation.

Replacement must preserve the announced competition conditions, participant acceptance requirements, and applicable fixed-rate treatment.

A reserve invitation is distinct from reserve acceptance and finalized allocation.

**Decision D-039:** Reserve invitation is a **global** automatic successive policy. After provisional reservation release/expiry, the system immediately invites the next eligible highest-ranked backup without manual intervention. Decision D-007’s per-opportunity mode selection and blocked-until-configured default are superseded for MVP.

### 14.4 Exhausted Reserves

**Amended by D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every winning offer is allocated its exact offered quantity or not at all.** This applies to reserve allocation.

If reserves are rejected, invalid, or expired, independent eligible allocations may continue only where the applicable minimum total remains satisfied.

Otherwise, the affected free quantity closes without a winner according to the announced allocation rules.

This does not authorize cancellation of unrelated eligible allocations without evaluating their applicable conditions.

**Decisions D-198 and D-203 (2026-12-25):** where the first allocation met its conditions and later withdrawal or expiry leaves the minimum total or full completion unmet after some contracts were concluded, those contracts stand; after reserves are exhausted the remainder follows Section 13.5 (published once if Automatic Extension is enabled, otherwise closed without a winner), the outcome and reason are recorded, and no manual hold applies for this reason alone. This controls the paragraph above for that case.

### 14.5 Separate Financial and Contractual Outcomes

Non-collection of a fee after establishment (D-288; before it, after signature) does not, by itself:

- Cancel the main goods contract.
- Select a reserve automatically.
- Reopen competition.

Debt and any participation restriction must follow their separate financial and eligibility processes.

## 15. Withdrawal, Exceptions, and Conduct

### 15.1 Permitted Withdrawal

A participant may withdraw without penalty within the permitted window announced before competition starts.

That window ends before initial selection.

Withdrawal must preserve the relevant history and trigger the applicable evaluation update.

The baseline's broad reference to withdrawal before opportunity closure does not override the more specific primary-source window.

### 15.2 Exceptional Invalidation

Outside the permitted window, invalidation requires documented exceptional circumstances, such as a substantiated error, system disruption, or circumstances outside the participant's control.

Review authority is defined in [rbac.md](rbac.md).

A reason and calculation impact must be recorded. An exception is not an ordinary amendment.

### 15.3 After Provisional Selection

The reserved conditions remain locked while the selected allocation is resolved.

Unilateral changes or unjustified withdrawal are handled through the approved post-selection process. They do not automatically determine a numerical penalty or reserve outcome.

### 15.4 Behavioral Review

The primary source distinguishes documented conduct from financial debt and competition score.

The following do not receive a negative behavioral score merely because they occurred:

- Timely permitted withdrawal.
- Approved justified withdrawal.
- System disruption.
- A corrected error within the approved process.

A negative behavioral entry requires a documented responsible event, notice, and an opportunity to object.

### 15.5 Conditional Pilot Restriction Model

The primary source refers to a pilot model involving restriction levels 1–3 and a rolling 90-day window, activated only after final approval.

This reference does not establish approved score thresholds, penalty amounts, restriction durations, or automatic activation rules.

Those values are not supplied by this document. The model must not be represented as active solely because its outline appears in the source.

Financial restrictions and their release remain governed by [fees-invoices-payment.md](fees-invoices-payment.md) and [kyc-eligibility.md](kyc-eligibility.md).

## 16. Currency and Lifecycle Boundaries

All offers in an opportunity use the same announced pricing currency and price unit.

The opportunity's rate fixing occurs at the actual competition end under [fx-rate-policy.md](fx-rate-policy.md).

Within the applicable validity of the opportunity, reserve replacement uses the established rate rather than independently fixing a new rate.

If the required valid rate is unavailable, financial finalization pauses under the FX policy. A later rate must not automatically replace the missing end-time rate.

An FX availability problem is not, by itself, permission to discard offers, change rank, or select another winner.

The following remain separate lifecycles:

- Opportunity.
- Allocation.
- Commitment.
- Invoice.
- Fee collection.
- Main contract.

Under Decision D-006, whole-opportunity success uses `Closed, allocated` when every selected allocation is established by the code-verified confirmations of the organizer and of the selected participant and the disclosure that follows them (Decision D-291, which replaced the working reading of D-288 and answered OD-090); no commitment or signature is part of it since D-288. Fee collection and main-contract completion are not required for that opportunity transition. Overdue platform-fee debt (D-289; a debt inside its payment period does not count) is a participation eligibility condition owned with `fees-invoices-payment.md` and `kyc-eligibility.md`, not an opportunity-closure guard.

A screen or event that combines their presentation must not merge their states or invent cross-lifecycle cancellation behavior.

## 17. Decision Records and Audit Evidence

Competition records must support reconstruction of the decision using the applicable rule version.

The final evaluation evidence must identify the relevant:

- Valid and rejected offers.
- Rejection reasons.
- Effective offer versions.
- Prices and quantities.
- `Pmin`, `Pmax`, and `Qcap`.
- `Wp` and `Wq`.
- Component scores and final scores.
- Exact ranking values and display values where different.
- Relevant submission times and tie resolution.
- Allocation constraints and selected quantities.
- Reservation and reserve outcomes.
- Rule version.

Corrections, withdrawals, invalidations, and exclusions must record their reason, time, responsible actor or automated source, and calculation impact.

Remainder handling after rank-order allocation must be traceable to Decision D-008 and Section 13.5 rather than an unexplained combination search.

Audit access and retention are defined in [audit-log.md](audit-log.md); permissions are defined in [rbac.md](rbac.md).

## 18. Source Traceability and Verification Scope

### 18.1 Primary Business Source

- `Final v4.9.docx`, page 2: terminology and parameter descriptions, including the percentage-weight constraint reported in the readable parameter table.
- `Final v4.9.docx`, page 3: auction and tender direction, one active offer, price movement, quantity increases, and auction automatic bidding.
- `Final v4.9.docx`, page 4: indivisible and divisible conditions, participant acceptance, revisions, confirmation, and withdrawal.
- `Final v4.9.docx`, page 5: recalculation, exact-score ties, allocation consideration, alternative combinations, minimum totals, extensions, own-price transaction value, and FX boundaries.
- `Final v4.9.docx`, pages 6–7: conduct review, conditional pilot restrictions, reserve processing, and administrative competition parameters.
- `Final v4.9.docx`, page 12: conditional entry into allocation, reservations, reserve expiry, minimum totals, independent allocations, and separate post-allocation lifecycles.
- `Final v4.9.docx`, pages 13–15: automated processing responsibilities, confidentiality, and documented exceptions.
- `Final v4.9.pdf`, pages 5–6: auction buy ceiling, tender sell floor, and the distinction between stopping automatic bidding and withdrawing an active offer.

DOCX and PDF page numbering differs. References identify the specific source rather than treating their page numbers as interchangeable.

### 18.2 Computational Appendix

`Appex1 v4.9.docx` contains readable prose concerning admission, symbols, component-score direction, ranking, ties, and audit evidence.

Its embedded mathematical objects were not reliably recovered. Numerical-example extraction also produced inconsistent or incomplete values across reads.

Accordingly:

- No numerical example is certified by this document.
- No example weight becomes a default.
- No candidate result is used to prove an unreadable formula.
- The equations in Section 10 are approved implementation rules. Their approval does not certify that they are verified transcriptions of the embedded mathematical objects in the primary appendix.

### 18.3 Baseline Documentation

The following references identify official members of `Docs v2.0.zip`:

- `prd-mvp.md`, lines 49–65: source of the original baseline scoring equations, equal-price handling, ranking, allocation, and conflicting participant-quorum terminology. The approved implementation equations are recorded in Section 10 of this document.
- `glossary.md`, lines 47–71 and 78–92: offer symbols, quantity cap, weights, score, rank, allocation, reserves, and rule version.
- `opportunity-publishing.md`, lines 25–30, 94, 122–158, and 177–233: configuration, weights, extensions, conditional allocation, locks, and minimum-total outcomes.

Baseline terminology that equates minimum aggregate quantity with participant-count quorum is not adopted.

Baseline descriptions of automatic allocation at closure, unconditional reserve replacement, or unrestricted withdrawal are constrained by the more specific primary-source requirements in this document.

### 18.4 Verification Limits

The review does not establish complete recovery of embedded equations, all numerical tables, or every fragmented lifecycle-table row. The scoring equations are approved for implementation as stated in Section 10; the extraction limitation remains relevant to source-transcription provenance.

The effective-version timestamp rule, millisecond precision, and final sequential-registration-number tie-break are approved in Sections 5.6 and 11. They are not unresolved business decisions.

The automatic-bidding configuration and price-only scope are specified in Section 6.1. Independent periodic checks and next-price selection are specified in Sections 6.2 and 6.3. Automatic stopping when no valid overtaking price exists is specified in Section 6.6.

Remaining dependencies include conditional conduct configuration. Competition-time versus Automatic Extension interaction is closed by Decision D-025 (competition-time extensions not utilized; remainder flow follows Decisions D-008–D-010). Automatic-bidding enable, interval-change, and re-enable scheduling is resolved in Section 6.7 under Decision D-004. Multi-combination allocation reordering is rejected under Decision D-008. The operational form of Automatic Extension remainder publication is resolved under Decision D-009. Price-step and quantity-step absolute-grid validation, and their unified step-adherence policy, are resolved under Decisions D-011, D-012, and D-013.

No missing value or unresolved rule is resolved through an undocumented default.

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

#### D-204 — Platform Maintenance Mode

**Replaced in part:** the open start-time question is decided by D-227; the choice of window in item 6 is replaced, for disruptive Maintenance, by D-236 items 40 to 48.

- **Decision:**
  1. The Admin Panel has a Maintenance section: activation, deactivation, effective status, configurable Persian and English announcement with preview, confirmation, history and audit. No deployment scheduler or infrastructure orchestration; the mode stops no container, runs no script, migration or pipeline.
  2. Activation and deactivation are exclusive to the Super Admin, enforced in the backend, not delegable by role assignment; authentication, MFA and reauthentication stay.
  3. While active, no new tender or auction competition commences, enforced in the backend including scheduled activation and against races. The announcement shows on every authenticated user's dashboard, without internal detail or completion promises; no mandatory SMS or email.
  4. Existing competitions and reservations complete before downtime; nothing is terminated, invalidated, cancelled or extended (D-025), and no emergency commercial policy is added without owner approval; a genuine emergency conflict is escalated.
  5. The state survives restarts and deployments; if it cannot be determined, no new competition commences.
  6. The technical team chooses the window (preferably night) after checking affected competitions and reservations, under existing backup, migration, recovery, security and deployment governance, verifies health, data and event integrity, authentication, authorization and acceptance, and then the Super Admin deactivates. Deactivation enables no otherwise disabled function, changes no published condition and starts no expired competition.
- **Technical determination TD-014 (MasterAgent, as delegated):** the only commencement path is the scheduled activation in `opportunity-service`; it keeps the authoritative state and its history and checks it in the same database transaction that activates (row lock), so activation and maintenance serialize. The Admin Panel changes it through an internal Super Admin call; announcement text is versioned through the configuration mechanism; dashboards read the state from the backend. A missing or unreadable state counts as active for commencement. Permission: `system:maintenance`, held only by the Super Admin (D-189), never assignable.
- **Open:** a published opportunity whose start time falls inside maintenance. Until decided, the feature is not activated with such an opportunity pending.
- **Amendment (2026-12-26, owner approval of OD-034):** a start time that falls inside maintenance is decided by D-227; two cases it does not state are open there.
- **Amendment (2026-12-26, OD-044):** planned Maintenance occurs outside the permitted competition operating hours (D-236). Under D-236 item 39 it is planned around all previously approved competition schedules, including exceptions and approved remainders.
- **Amendment (2026-12-26, OD-044 Part 5):** planned disruptive Maintenance has an expected start and end set by the Super Admin and is blocked while it conflicts with competitions, reservations or commercial deadlines (D-236 items 40 to 48). This replaces the earlier open choice of window in item 6 for such Maintenance.

#### D-205 — Independent invoice issuance control

- **Decision:**
  1. The Admin Panel financial settings have an Invoice Issuance control (enabled/disabled, effective status, Persian and English labels, confirmation, history, audit), changeable without redeployment, independent of Maintenance Mode and other financial switches.
  2. Only the Super Admin changes it, enforced in the backend, not assignable; authentication, MFA and reauthentication stay.
  3. It is enforced on every invoice-generation path, including closing, scheduled, event-driven, retry, recovery and administrative ones, without races or duplicates; if the state cannot be determined, no invoice is issued.
  4. Disabling deletes or voids nothing and removes no debt, contract, payment obligation, payment, settled volume or audit record; obligations awaiting an invoice are preserved and reconciled.
  5. Re-enabling respects every other financial gate; pending obligations are processed only when activation and reconciliation prerequisites are met, under their original terms, without duplicates.
  6. Creating, merging or deploying the control authorizes no real invoice issuance. No new fee, penalty or deadline is introduced.
- **Technical determination TD-015 (MasterAgent, as delegated):** `competition-service`, the only issuer today, owns the state and history. Invoices are created in the allocation transaction, which reads the state under a row lock; when disabled or absent it records instead one pending obligation per allocation and liable side (amount basis, rate, tariff version, parties, time) in the same transaction and issues no invoice or invoice event. Reconciliation is an explicit, audited, idempotent Super Admin action after prerequisites, unique per allocation and side. Default is disabled. Permission: `financial:invoice_issuance`, Super Admin only (D-189).

#### D-207 — Document preservation and confidentiality for the MVP

- **Decision:**
  1. Winners' documents are preserved with the competition records; unsuccessful participants' documents are preserved confidentially.
  2. Organizer access stays within approved disclosure; no access for other participants; administrative access only by approved permissions; winning or retention discloses nothing (D-148 unchanged).
  3. No new automatic deletion; previously approved category periods are preserved; nothing is deleted under a dispute, preservation duty or legal hold; no production document or backup is deleted on this approval.
  4. Private storage, backend authorization on every retrieval, and audit of confidential document operations.
  5. Indefinite temporary preservation is not a final legal policy; a comprehensive policy is prepared before production activation; unrelated delivery is not blocked.

#### D-224 — Remainder that no valid offer can satisfy

- **Decision:**
  1. Minimum offer quantity, minimum allocation per winner and quantity-step requirements are preserved; no automatic remainder is published if no valid offer is possible.
  2. The one-time Automatic Extension of that opportunity chain counts as consumed.
  3. The reason is recorded in the Audit Log and the organizer is notified; the organizer may create a new independent opportunity with suitable conditions.
  4. Existing contracts and allocations are preserved. The organizer is not penalized solely for the non-publication.
  5. The D-203 exceptions for the minimum-total allocation and full-completion requirements stand.
- **Open:** a remaining quantity off the inherited quantity grid while smaller valid offers are possible is not published today (as implemented); whether that stays is the owner's decision.
- **Amendment (2026-12-26, OD-043):** the open case of a remaining quantity off the quantity grid is decided by D-235.

#### D-225 — Fee conditions of an automatic remainder

- **Decision:**
  1. An automatic remainder inherits the original opportunity's fee conditions and financial rule versions; tariff changes in the Admin Panel do not affect an existing opportunity chain or its Automatic Extension.
  2. New tariffs apply only to independent new opportunities according to their effective dates, including a remainder opportunity that the organizer creates, at its publication.
  3. Tariff versions and financial calculation references stay auditable; no existing invoice, contract or obligation is changed retroactively.
- **Technical determination TD-021 (MasterAgent, reading D-203 item 3):** the automatic remainder also inherits the parent's competition rule version. Under a tiered tariff the tariff and schedule version are inherited; the rate is computed as D-006 and D-155 state.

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

#### D-231 — Optional delivery start date with conditional validation

- **Decision:**
  1. The delivery start date remains optional; its absence alone does not block publication.
  2. When given, all applicable delivery schedule validations apply, including that the competition finishes before delivery starts; a conflicting schedule is rejected at submission and at publication.
  3. The same conditional validation applies to automatic remainder opportunities; the other OD-033 rules (D-224 to D-226) are preserved.
- **Technical determination:** the boundary of TD-022 applies; already published opportunities are not altered.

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

#### D-236 — Competition operating hours: confirmed requirements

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
- **Decision, remainder scheduling approval (OD-044 Part 3, 2026-12-26):**
  22. Approval of an opportunity accounts for both the original competition and its potential automatic remainder competition.
  23. When Automatic Extension is enabled, the Admin Panel displays the projected start and end of the remainder competition, including any deviation from the configured operating hours.
  24. The authorized approver's initial approval covers both schedules and their applicable operating-hour exceptions.
  25. A remainder competition within the initially approved schedule and exception scope needs no additional administrative approval.
  26. An approved remainder schedule is not moved into standard operating hours merely because it falls outside them. Maintenance, delivery schedule and other approved business constraints are preserved.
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

#### D-244 — Quantity threshold alignment

Amended by D-245: the participant minimum acceptable quantity is obsolete for new terms.

- **Decision:**
  1. The minimum total allocation and the minimum acceptable quantity are exact multiples of the configured quantity step.
  2. Invalid quantities are rejected without automatic rounding, with clear validation errors.
  3. The frontend and the backend both enforce the rule.
  4. Historical records and existing contracts are preserved.
- **Open:** none; the partial allocation is decided by D-245 and existing opportunities by D-246.

#### D-245 — Mandatory full-offer allocation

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

#### D-246 — Existing opportunity compatibility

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

#### D-251 — Winner fee payment deadline

- **Decision:**
  1. The affected winner’s fee payment deadline is paused during the organizer’s identity restriction.
  2. If the countdown has not started, it does not start until valid identity clearance and authorized continuation.
  3. The exact remaining time is preserved and resumed without reset.
  4. The winner is not penalized for delays caused by the organizer’s restriction.
  5. Existing payments and valid financial records are preserved.
  6. Unrelated debts and financial obligations are unaffected.
  7. The winner is notified and every deadline transition is audited.
- **Technical reading:** the pause applies whenever the organizer is restricted, also after both parties have signed.
- **Open:** none; the debt bar during a paused fee deadline is decided by D-268.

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

#### D-257 — Immediate quantity-step validation

- **Decision:**
  1. Quantity-step validation is immediate while an opportunity is created and edited.
  2. Errors are clear and shown on the field concerned.
  3. Incompatible quantities are rejected by both the frontend and the backend.
  4. An invalid opportunity is neither registered nor submitted; the organizer corrects the values.
  5. Quantities are never rounded automatically.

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

#### TD-031 (with D-258 to D-261)

- **Technical determination TD-031 (MasterAgent):**
  - A paused deadline’s reservation is not a Maintenance conflict either (D-261 with D-236 item 40).
  - Release requests are approved with the opportunity approval permission and rejected with its rejection counterpart; never automatically; no administrator decides a case in which their own organization is the organizer or the winner.
  - A contract is valid and signed for D-258 item 6 once both parties have signed.
  - Where winner and organizer both miss the same signature deadline, no reserve is invited until the review is resolved (D-259 item 4).
  - Notices to a winner under D-259 and D-260 name neither the organizer nor the identity problem.
  - A contract is new for D-259 item 6 when the winner confirms after the organizer deadline is activated.
- **Open:** how a remainder waiting for a D-259 review relates to its schedule; the winner who also missed is decided by D-269, the invited reserve and confirming or declining by D-270. No rule is to be assumed.

#### D-262 — Default competition operating hours

- **Decision:**
  1. Default operating schedule: Saturday through Thursday 08:00 to 20:00; Friday closed.
  2. Time zone: Asia/Tehran.
  3. The Super Admin can modify operating hours and open or closed weekdays through the Admin Panel, without code changes or deployment.
  4. Previously approved holiday, date-specific schedule, authorized scheduling exception and automatic remainder competition rules are preserved (D-236).

#### D-263 — Minimum competition duration and operating-window boundary

- **Decision:**
  1. A competition may end exactly at the configured closing time of the operating window.
  2. A schedule shorter than the configured minimum competition duration is rejected.
  3. The error is shown immediately on the field concerned and the organizer corrects it before submission.
  4. The rule is enforced in both frontend and backend.
  5. An authorized scheduling exception may override operating hours, never the minimum competition duration.
  6. The configured minimum duration is used; the current default of 240 minutes (D-158) is not hardcoded.

#### D-264 — Automatic remainder whose schedule is no longer feasible

- **Decision:**
  1. A remainder competition is not published automatically if its approved schedule is no longer feasible.
  2. It is not rescheduled or shortened automatically, and delivery dates are not changed.
  3. Existing valid contracts and allocations are preserved.
  4. The automatic extension counts as consumed.
  5. The organizer is not penalized solely for the non-publication.
  6. The organizer is notified and the reason is audited.
  7. An independent new opportunity for the remaining quantity is allowed.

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

#### D-266 — Calendar change rules

- **Decision:**
  1. The existing operating-hours change rules (D-236 items 31 to 38) also apply to official holidays, custom closures, closed weekdays and date-specific calendar settings.
  2. Updated calendar rules apply to drafts and pending submissions.
  3. Approved but unpublished opportunities are revalidated and, where necessary, require authorized exception approval.
  4. Published and active competition schedules, and previously approved automatic remainder schedules, are preserved.
  5. Affected competitions and scheduling conflicts are shown to the Super Admin before calendar changes are saved.
  6. No existing competition is automatically cancelled, rescheduled, shortened or extended.
  7. Configuration history is preserved and all changes are audited.

#### D-267 — Simplified calendar management

- **Decision:**
  1. The previously approved default weekly operating schedule applies (D-262).
  2. The Super Admin may select any calendar date and define it explicitly as open or closed.
  3. Operating hours may be configured for open dates.
  4. Each date has one effective configuration; conflicting calendar settings do not arise.
  5. Previously approved competition-specific scheduling exceptions and existing competition protections are preserved.
  6. No unnecessary precedence rules, approval layers or business complexity are added; ordinary technical details are delegated decisions.

#### D-268 — Participation eligibility during a fee deadline pause

- **Decision:**
  1. A participation restriction arising solely from an unpaid winner fee whose payment deadline is paused because of the organizer’s identity restriction is temporarily suspended.
  2. The financial obligation and its remaining payment time are preserved.
  3. The applicable eligibility rules are reinstated when the payment deadline resumes.
  4. Unrelated debts, identity restrictions and eligibility requirements stay in force.
  5. This is an approved exception to D-017.
- **Technical reading:** this also covers a countdown that has not started (D-251 item 2), since the cause is the same and no deadline runs.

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

#### TD-033 (with D-267)

- **Technical determination TD-033 (MasterAgent):**
  - A setting for a date replaces the weekly default for that date; an official holiday or custom closure is a date set to closed or to its own hours.
  - The Super Admin saves calendar settings alone, with history and audit; no second approver.
  - A competition-specific exception uses the existing opportunity approval (D-236 items 19 to 24), may cover a closed date and stays within one Asia/Tehran day; a later calendar change does not cancel an approved schedule or remainder (D-266 item 4).
  - An organizer may submit a schedule outside the hours with the deviation shown; it is approved only with the explicit exception.

#### D-273 — Organizer eligibility during a fee deadline pause

- **Decision:**
  1. D-268 extends to both eligibility restrictions of D-017. While a winner fee payment deadline is paused because of the organizer’s identity restriction, the debtor may take part in new opportunities.
  2. The debtor may also create and publish opportunities as an organizer, subject to all other approved eligibility and approval requirements.
  3. Only the restrictions arising from the affected unpaid fee are suspended.
  4. The financial obligation and the exact remaining payment time are preserved.
  5. Unrelated debts and restrictions are preserved.
  6. The applicable eligibility rules are restored when the payment deadline resumes.

#### D-274 — Scope of the operating hours

- **Decision:**
  1. Configured operating hours and calendar restrictions apply exclusively to competition execution.
  2. Registration, sign-in, opportunity submission, allocation confirmation, contract signing and other permitted activities remain available 24 hours a day, 7 days a week.
  3. Existing independent restrictions stay in force.
- **Technical reading:** operating hours and the calendar pause, move or block no response, confirmation, signature or payment deadline and no reservation. Maintenance rules are unchanged.

## Approved 2026-12-28, pending implementation

The Decision Log is canonical.

- **D-280:** a competition schedule that conflicts with planned disruptive maintenance is refused at approval and publication. In emergency maintenance the approved interruption, cancellation, deadline and recovery rules apply, records are preserved, and no user is penalized for a verified platform-caused disruption.
