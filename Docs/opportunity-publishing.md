# Opportunity Publishing and Approval (MVP)

Identity restrictions on signing, published opportunities and active competitions are decided by D-229, D-237 and D-238 (approved, not yet implemented).

Decision D-236 items 22 to 30 (approved, not yet implemented): the parent approval also covers the projected remainder schedule and its operating-hour exceptions.

Decision D-241 (approved, not yet implemented): publication quota is restored once per eligible opportunity for platform failures, Maintenance cancellations and confirmed verification errors by the platform or administration; not for passport expiry or fraudulent or invalid evidence.

## Source and scope

- **Source:** `Final v4.9.docx`
- **Covered source material:**
  - Opportunity state transitions
  - Roles and transition conditions
  - Currency and FX policy
  - Organizer-controlled duration within admin-panel ranges
  - Extension rules and minimums
  - Approval paths and status-management principles
- **State labels:** Persian names follow the source. English state names are proposals; see `state-machines.md`.
- **Source verification:** Section numbers were not verified.
- **Related specifications:** `admin-panel.md`, `rbac.md`, `competition-rules.md`, `state-machines.md`, `fx-rate-policy.md`, `fees-invoices-payment.md`, `kyc-eligibility.md`, `commitment-contract-tracking.md`, `notifications.md`, and `audit-log.md`. This file does not define the public-field set used by a proposed registered-user marketplace read in `access-policy-management.md` §10.1.

## 1. Actors

### Organizer

**Source label:** برگزارکننده

Responsibilities:

- Set the duration within admin-panel ranges.
- Set the opportunity **transaction currency** only from the Admin Panel allowlist (Decisions D-016 / D-036; allowlist must include at least `IRR`).
- Set competition parameters at publication.
- Set `Wp` and `Wq` when defining the opportunity, as stated in `glossary.md` and the RBAC role description.
- Move the opportunity from `Draft` to `Pending approval`, subject to Decision D-020 daily publication governance and Decision D-024 account-governance blocks.
- Cancel opportunities under Decision D-024 (draft free cancel; post-publication direct self-cancel with penalty and threshold rules).

The organizer does not configure system-wide FX sources, formulas, aggregation, fallback, or rounding used for platform-fee conversion to `IRR`. Those remain admin-governed under `fx-rate-policy.md`.

**Decision D-020 / D-051 — Organizer daily publication limit:** There is no hard-coded limit on how many times the same opportunity may be corrected and resubmitted after publication rejection. Instead, the Admin Panel configures a daily limit on how many opportunities an individual organizer may publish per calendar day (platform timezone). Each successful transition of an organizer-attributed opportunity into `Published` counts once toward that organizer’s limit for that day. When the configured daily limit is reached, the system bars further transitions of that organizer’s opportunities into `Published` until the next calendar day. System-created Automatic Extension remainder opportunities (Decision D-010) do not consume the organizer’s daily publication quota. **Decision D-051 documented default: 5 opportunities per platform calendar day** (Admin-overridable).

**Decision D-024 — Organizer cancellation rights, penalties, and account lockout:**
- **Pre-approval (`Draft`):** The organizer may freely edit or cancel the opportunity while it remains in `Draft` prior to publication approval, with **zero** negative penalty and no count toward the post-publication cancellation threshold.
- **Post-publication (`Published` / `Active`):** The organizer holds **direct self-cancellation** authority for that opportunity whether or not valid offers have been received. Each such post-publication cancellation requires a recorded reason, incurs a **negative penalty score** for the organizer under Decision D-050 (**documented default −1 point** per cancel, recorded in the user’s penalty/audit ledger; Admin-overridable), and **immediately** notifies all participating actors. Comprehensive multi-tier behavioral score rewards/consequences remain deferred beyond this per-cancel delta.
- **Account governance threshold `X` (Decision D-049):** When the organizer’s cumulative count of **direct post-publication** self-cancellations reaches threshold **`X`**, the organizer account automatically enters **`Under Review`**, which blocks creation and publishing of new opportunities until cleared under Decision D-079. **Documented default: `X = 3`.** Authorized Admin Panel roles may override `X`. Admin-executed cancellations and draft cancellations do not increment this organizer self-cancel count.
- **Decision D-079 — Clearance:** Day-one default clearance holder is `super_admin` via `organizer:clear_under_review` (grantable to `admin`/custom roles). Mandatory justification + Audit Log. Clearance does **not** auto-reset the cumulative self-cancel counter. Decoupled from `kyc:decide`. Legacy “admin clears” means `super_admin` by default.
- **Decision D-081 — Counter reset:** Separate permission `organizer:reset_self_cancel_count` (day-one exclusive: `super_admin`). Decoupled from clearance; emits `organizer.counter_reset`; does not clear `Under Review`.

### Approver

**Source label:** تأییدکننده

Responsibilities:

- Review and approve opportunities according to the approval path configured in the admin panel.
- Reject pending opportunities with a recorded reason, when authorized by the configured approval path.

The number of approvers and their assigned roles are configured in the admin panel. Do not hard-code an approver count.

### Auto-approve

**Source label:** تأیید خودکار

Responsibilities:

- Approve opportunities automatically only when the configured admin-panel approval path and auto-approve rules permit it.

Auto-approval criteria are configuration values. This specification does not define default eligibility criteria.

### Admin and authorized administrative roles

**Source label:** ادمین

Responsibilities:

- Approve or reject opportunities when authorized by the configured approval path.
- Cancel opportunities when authorized under the configured policy.
- Record a reason for rejection or cancellation.
- Ensure affected participants are notified when an opportunity is cancelled.

The admin panel and RBAC specifications request additional administrative roles, including `super_admin`, `approver`, `finance`, `executive_bi`, `operator`, chat/ticket-system access, and custom-role creation. The inspected role specifications do not define the permissions of all these roles. Do not infer publication, approval, or cancellation permissions from a role name. Grant these actions only through explicit RBAC permissions and the configured workflow.

### System

**Source label:** سیستم

Responsibilities:

- Move `Published` opportunities to `Active` at the scheduled start time.
- Apply end-time transitions.
- Apply permitted extension transitions.
- Perform allocation.

## 2. State transitions

The complete list of states and paths is also documented in `state-machines.md`.

If this file and `state-machines.md` differ, verify the behavior against the source document before implementation.

### `Draft` to `Pending approval`

- **From:** `Draft` (`پیش‌نویس`)
- **To:** `Pending approval` (`در انتظار تأیید`)
- **Actor:** Organizer
- **Trigger:** Organizer submits the opportunity for approval.
- **Conditions:**
  - Required fields are complete.
  - If criteria weights are used, their total is `100`.
  - **Decision D-022 / D-052:** The scheduled competition start must be at least `X` hours after this submission moment. `X` is the Admin Panel minimum-start-lead-time parameter (global or per category). **Documented default: `X = 4` hours** (Admin-overridable).

### `Pending approval` to `Published`

- **From:** `Pending approval` (`در انتظار تأیید`)
- **To:** `Published` (`منتشر`)
- **Actor:** Approver, auto-approve, or an Admin explicitly authorized by the configured approval path.
- **Condition:** The configured approval path in the admin panel permits the action.
- **Guard (Decision D-020):** The organizer who owns the opportunity must still have remaining daily publication quota for the current platform calendar day. If the configured daily limit is already reached, this transition must not execute.
- **Guard (Decision D-022):** The scheduled start must not be in the past at the moment of approval, and must still satisfy the configured minimum lead time from the draft-submission moment (`scheduled_start >= submission_time + X hours`). If the start is past or inside the prohibited lead window, this publish/approval transition is blocked. The organizer must correct the start time (via return to `Draft` / resubmission) before approval can proceed.
- **Configuration:** The admin panel defines approver count, assigned approver roles, auto-approve rules, the organizer daily publication limit, and the minimum start lead time `X`.

### `Pending approval` to `Draft`

- **From:** `Pending approval` (`در انتظار تأیید`)
- **To:** `Draft` (`پیش‌نویس`)
- **Actor:** Approver or an Admin explicitly authorized by the configured approval path.
- **Conditions:**
  - Rejection requires a recorded reason.
  - The organizer may correct the opportunity.
  - The organizer may resubmit the opportunity.
  - **Decision D-019:** The recorded rejection reason is always shown to the Organizer (UI and rejection notification).
  - **Decision D-020:** There is no hard-coded per-opportunity resubmission cap after rejection. Organizer throughput is governed by the configurable daily publication limit (see Section 1 and admin panel), not by a fixed resubmit count.

### `Published` to `Active`

- **From:** `Published` (`منتشر`)
- **To:** `Active` (`فعال`)
- **Actor:** System
- **Condition:** The scheduled start time has been reached.

### `Active` to `Extended` and back to `Active`

- **From:** `Active` (`فعال`)
- **Intermediate state:** `Extended` (`تمدید`)
- **Final state:** `Active` (`فعال`)
- **Decision D-025:** **Not utilized.** The platform does not execute competition-time extensions. This transition must not be implemented as an active product path. Historical `Extended` labels in source material do not authorize bidding-deadline extensions. Automatic Extension remainder publication (Decisions D-008–D-010) is a separate post-allocation workflow, not this transition.

### `Active` to `Ended`

- **From:** `Active` (`فعال`)
- **To:** `Ended` (`پایان`)
- **Actor:** System
- **Condition (Decision D-025):** The **scheduled** competition end time has been reached. No competition-time extension may delay this transition.
- **Thereafter:** Allocation processing runs; remaining unallocated quantity or no-winner outcomes follow Decisions D-008–D-010 (including Automatic Extension remainder publication when that option is enabled on the parent).

### `Ended` to `Allocating`

- **From:** `Ended` (`پایان`)
- **To:** `Allocating` (`در حال تخصیص`)
- **Actor:** System
- **Conditions:**
  - Valid offers exist.
  - Allocation can be formed under the locked rules.

### `Ended` or `Allocating` to `Closed, no winner`

- **From:** `Ended` (`پایان`) or `Allocating` (`در حال تخصیص`)
- **To:** `Closed, no winner` (`بسته/بدون برنده`)
- **Actor:** System
- **Conditions:**
  - No valid offer exists; or
  - Allocation cannot meet the minimum total.
- **Required action:** Record the reason.
- **Applicable reason:** `عدم تأمین حداقل مقدار` where applicable.

### `Allocating` to `Closed, allocated`

- **From:** `Allocating` (`در حال تخصیص`)
- **To:** `Closed, allocated` (`بسته/تخصیص‌یافته`)
- **Actor:** System
- **Decision:** D-006
- **Conditions:**
  - Every selected allocation for the opportunity has been finalized under the owning allocation, commitment, and signature rules.
  - Fee collection and main-contract completion are not required for this transition.
  - Outstanding platform-fee debt is a participation eligibility condition under `fees-invoices-payment.md` and `kyc-eligibility.md`; it is not a guard for this transition.
- **Lifecycle separation:** Opportunity closure, allocation finalization, fee settlement, and main-contract completion remain separate concerns. Authoritative transition detail is in `state-machines.md` Section 4.13.

### `Draft` to `Cancelled` (Decision D-024)

- **From:** `Draft` (`پیش‌نویس`)
- **To:** `Cancelled` (`لغو`) (or equivalent discarded-draft closure that preserves the record; physical deletion remains forbidden)
- **Actor:** Organizer (own opportunity)
- **Conditions:**
  - Pre-publication approval only.
  - **Zero** negative penalty; does **not** count toward threshold `X`.

### `Published` or `Active` to `Cancelled`

- **From:** `Published` (`منتشر`) or `Active` (`فعال`)
- **To:** `Cancelled` (`لغو`)
- **Actor (Decision D-024):** The owning Organizer may execute **direct self-cancellation**, before or after valid offers are received.
- **Actor (admin path):** Under Decision D-075, day-one default administrative cancel holder is `super_admin` via `opportunity:cancel`; built-in `admin` and other roles cancel only when explicitly granted that permission in Admin Panel RBAC.
- **Conditions:**
  - A cancellation reason is required.
  - All participating actors must be notified **immediately**.
  - **Organizer self-cancel:** incurs a negative penalty score for the organizer and increments the organizer’s post-publication self-cancel count toward threshold `X` (Decision D-024). Essential-term edits remain forbidden; this path cancels the opportunity rather than rewriting locked terms.
  - **Admin cancel:** does not increment the organizer’s Decision D-024 self-cancel count; any separate admin exception/audit requirements continue to apply for that administrative path.
  - If threshold `X` is reached by organizer self-cancels, the organizer account enters `Under Review` and cannot create or publish new opportunities until cleared under Decision D-079 (`organizer:clear_under_review`).

## 3. Locks and business rules

### Publication locks

Under Decision D-016, the following are fixed at publication:

- **Opportunity transaction currency** (organizer-selected within admin-permitted currencies). Participants bid and compete in this currency; principal buyer–seller settlement uses this currency.
- Related published unit and pricing display settings for that currency.

These values cannot be changed after publication.

System-wide FX governance used to convert **platform fees** into `IRR` is not organizer-editable per opportunity. Fee FX follows `fx-rate-policy.md`.

### Price unit and currency consistency

- All offers for one opportunity must use the same transaction currency and price unit.
- Platform fee invoices and fee settlement are in `IRR` after conversion under `fx-rate-policy.md` and `fees-invoices-payment.md`, even when the opportunity transaction currency is not `IRR`.

### Competition parameters

The following parameters are controlled by admin-panel policy ranges:

- Duration
- Cancellation window
- Extension rules
- Price steps
- Minimums
- Caps

The Organizer sets opportunity values within the allowed policy ranges where the workflow permits it. The final values must be shown to participants before they submit an offer.

The admin panel stores and versions runtime parameter values. Do not invent defaults for values absent from the source or confirmed configuration.

### Approval configuration

- Approval paths are configured per opportunity or category.
- The admin panel defines the required approver count and assigned approver roles.
- Auto-approve rules are configured in the admin panel.
- A human role may approve or reject only when explicitly authorized by RBAC and the configured path.
- **Decision D-018:** The Organizer is not permitted to approve their own opportunity under any role on the same account. Holding an approver, admin, or custom role on that account does not create a self-approval exception.
- **Decision D-021:** Approver response uses a reminder only. The Admin Panel one-hour timeout reminder for approvers and `super_admin` stands. Elapsed review time does not create a hard response deadline and does not auto-approve, auto-reject, or otherwise change opportunity state.
- **Decision D-022 / D-052 — Minimum start lead time and past-start prevention:** Scheduled start must maintain a minimum lead of `X` hours from draft submission. **Documented default: `X = 4` hours**, configurable globally or per category in the Admin Panel. At publication approval, a start that is in the past or within the prohibited lead window blocks `Pending approval` → `Published`. Organizer correction of the start time is required before approval can proceed. This rule applies to the ordinary organizer publication path. System-created Automatic Extension remainder opportunities remain under Decision D-010 and are not subject to this organizer draft-submission lead-time rule.

### Parameter lock at `Active` (Decision D-069)

**Decision D-069:** Mutable published opportunity/competition parameters **lock at the `Published` → `Active` transition** (opportunity start / competition start). The then-effective **configuration version** (and domain-owned FX/tariff snapshots as specified by their owners) is **bound** to the opportunity.

- Publishing a **new global configuration version** does **not**, by itself, modify an `Active` opportunity’s locked parameters or bound configuration version.
- Decision D-016 currency and related published unit/display settings remain locked **at publication**.
- **Decisions D-146 / D-147 / D-148:** the product, the specification template version bound at submission, the specification values, the delivery and commercial terms and the attached documents are locked **at publication**. A catalog or template change made later does not alter them. Delivery and commercial terms are informational and restrict no offer. Submission requires a category, units approved by its template, every required organizer document, and a clean scan of every attached document; approval requires every attached document to be approved by a reviewer.
- **Decision D-151:** the producer and the exact delivery location stay hidden from participants during the competition. After an allocation is finalized, the participant holding it is shown both for that opportunity; nobody else is. Participant evidence is never disclosed to the organizer.
- After `Active`, essential terms cannot be changed through normal editing; any exceptional post-lock amendment requires an authorized process under RBAC and audit (**procedure catalog not invented by D-069**).
- Between `Published` and `Active`, parameters not already locked by D-016 may still be corrected only through workflows explicitly permitted by this document and RBAC; once `Active`, D-069 applies.
- **Historical (superseded):** “Lock on first valid offer” as the general mutable-parameter trigger is superseded by D-069 (`competition-rules.md` §3.3–3.4).

### Fee conditions bound at publication (Decision D-155)

**Decision D-155:** the fee conditions announced with an opportunity — tariff model, Fixed percentage or Tiered window and schedule, allocation response deadline and signature deadline — are copied onto the opportunity, with their configuration version, when it enters `Published`. They never change afterwards. This is a second lock point next to D-069: fee conditions lock at `Published`; the other mutable published parameters and the rule version lock at `Active`. A configuration version published later applies only to opportunities published after it. A remainder opportunity is a new publication and binds the conditions in force when it is created. The fee FX rate is not part of this binding; it is fixed at competition end under `fx-rate-policy.md`.

**Record without bound fee conditions.** Publication is refused when the fee conditions cannot be read, so an opportunity published under D-155 always carries them. A record published before this binding existed could have none. No such record is expected to exist, and the release check refuses a release when one does. The service refuses it all the same: it is not moved to `Active` at its start (the refusal is recorded once in its state history as `activation_refused:fee_conditions_not_bound`), its competition accepts no offer and runs no automatic bid (`FEE_CONDITIONS_NOT_BOUND`), and it is not listed in the marketplace. A competition that holds no offer ends as any competition without offers does. One that already held offers is held at its end (hold reason `fee_conditions_not_bound`): no allocation and no invoice are created, and nothing retries, because the conditions cannot be bound later. No fee conditions are invented or applied afterwards, and no new state is introduced. A competition of such a record that received no offer would end without a winner while its opportunity is still Published; the opportunity service refuses that outcome, and the event ends in the dead-letter queue. How such a record would be resolved is not defined: it must not exist, and the release check (`infra/scripts/marketplace-flyway-dev.sh`, from V8 on) stops a release that finds one.

### Published limits used at submission and publication (Decisions D-157, D-158)

- **Currency:** only `IRR` is enabled in this phase (D-158).
- **Platform day:** the daily publication limit (D-020) counts the `Asia/Tehran` calendar day (D-158). Timestamps are stored in UTC.
- **Duration:** the competition length (end − start) must be from 240 to 1,440 minutes, both included, as published (D-158). It is separate from the minimum lead time (D-022). Submission is refused when the range is not published. The daily operating window also limits the duration, unless an authorized exception is approved (D-236, approved, not yet implemented).
- **Remainder:** a remainder opportunity starts 60 minutes after it is created, as published (D-158). When the configuration it needs is unavailable or stale, the request is kept and retried; one parent never gets two remainders.
- **Outage:** after 900 seconds without a successful configuration synchronization, publication (a remainder included) and activation are refused until synchronization recovers (D-157). Active opportunities continue on their bound rules.
- **Decision D-024:** Organizer **direct self-cancellation** remains available after publication (with or without valid offers); it is not blocked by an admin-only exception gate for organizer-initiated cancel. The reason must be recorded, participating actors notified immediately, and the organizer penalty / threshold rules applied.
- Administrative cancellation (non-organizer) follows Decision D-075 / RBAC `opportunity:cancel` (day-one `super_admin` default; others need explicit grant) with exception/audit controls.

### Partial allocation and Automatic Extension

- If the minimum total is met but the full quantity is unavailable, allocate accepted quantities by descending rank under `competition-rules.md` Sections 13.2–13.3 (Decision D-008). Do not use multi-combination reordering.
- When creating the opportunity, the organizer may enable Automatic Extension (`تمدید خودکار`) for remaining quantity.
- If remaining quantity is not taken by subsequent eligible participants or reserves and Automatic Extension is enabled, the system automatically publishes one new opportunity exclusively for that remaining quantity under Decisions D-008, D-009, and D-010 / `competition-rules.md` Section 13.5. The new opportunity inherits the same product terms, rules, and policies. This may occur at most once for that remainder chain.
- Actor for that publication: System.
- If Automatic Extension is not enabled, the remaining quantity closes under the standard remainder rules in that section.
- A remainder opportunity inherits the parent's quantity rules, so it is published only when a valid offer on it is possible. When the remaining quantity is smaller than the inherited minimum offer quantity or minimum quantity for one allocation, or is not on the inherited quantity grid, no remainder opportunity is published: the remaining quantity closes as it does without Automatic Extension, and the reason is recorded in the parent's state history (`remainder_not_published:…`). As implemented; no inherited value is changed to make the remainder fit. Under Decision D-203 the remainder does not inherit the minimum total or full completion; until that is implemented the current code still withholds a remainder below the inherited minimum total. Decision D-235 (approved, not yet implemented) requires all quantities and allocations to be exact multiples of the step; incompatible existing opportunities are reported for resolution.
- Publication of the remainder opportunity does not rewrite locked selected allocations on the parent opportunity.

### Automatic Extension remainder publication path (Decision D-010)

This path applies only to the system-created remainder opportunity under Automatic Extension. It does not replace the ordinary organizer Draft → Pending approval → Published path for manually created opportunities.

- **Decision D-010 (2026-12-03):** Human publication approval is skipped for that remainder opportunity.
- **Reason:** The organizer/admin already approved the Automatic Extension option and applicable parameters when the parent opportunity was published.
- **Initial state:** The system creates the remainder opportunity directly in `Published`.
- **Activation:** If a future competition start time is configured, the ordinary `Published` → `Active` transition applies when that start is reached. If the configured start is immediate or already reached, the system moves it to `Active` under the same scheduled-start rule. No separate `Scheduled` state identifier is introduced; `Published` covers the pre-activation period as elsewhere in this document and `state-machines.md`.
- **Not permitted by this path:** Using Automatic Extension to bypass approval for an unrelated new opportunity, or repeating Automatic Extension beyond the one-time remainder-chain limit in Decision D-009.
- **Audit:** Record the parent opportunity reference, Automatic Extension trigger, skipped human-approval reason, and resulting remainder opportunity identifier.

### Allocation below the minimum

If the minimum total is not met:

- Do not create a binding allocation.
- Do not create a fee.
- Close the opportunity with the status:
  - `no winner; minimum not met`

### Record retention

- Opportunities must never be physically deleted.
- Cancellation and closure must preserve:
  - The opportunity record
  - The final status
  - The reason

### Audit logging

Every publication decision and status change must be written to the Audit Log.

- **Audit log specification:** `audit-log.md`
- Record rejection and cancellation reasons with the corresponding decisions.
- Audit Log access remains governed by the canonical RBAC specification.

## 4. Configuration and decisions

### Set in the admin panel

The following are configuration values, not hard-coded constants:

- Number of approvers and their assigned roles, per opportunity or category
- Approval paths
- Auto-approve rules and eligibility criteria
- Organizer daily publication limit (Decisions D-020 / D-051; documented default **5** per platform calendar day, Admin-overridable)
- Minimum start lead time `X` hours (Decisions D-022 / D-052; documented default **4 hours**, Admin-overridable globally or per category)
- Duration bounds
- Competition-time extensions are **not utilized** (Decision D-025; D-023 enablement path superseded). Do not expose an Admin Panel enablement path that reintroduces bidding-deadline extensions.
- Organizer post-publication self-cancel penalty settings (Decisions D-024 / D-050; documented default **−1** point per cancel, Admin-overridable)
- Organizer post-publication self-cancel threshold `X` and `Under Review` clearance workflow (Decisions D-024 / D-049; documented default `X = 3`, Admin-overridable)
- Price steps, minimums, and caps
- Authorized roles for administrative approval, rejection, and cancellation

The admin panel must store these settings as versioned parameters where applicable and make relevant opportunity terms visible to participants before offer submission.

### Decisions still required

The inspected files do not settle these product or operational decisions. Do not silently assume values:

1. ~~May the Organizer also act as an approver for their own opportunity?~~ **Resolved by Decision D-018: No.**
2. ~~Are rejection reasons shown to the Organizer?~~ **Resolved by Decision D-019: Yes — always shown.**
3. ~~Is there a limit on the number of resubmissions?~~ **Resolved by Decision D-020: no hard-coded resubmission cap; configurable organizer daily publication limit instead.**
4. ~~What is the approver response deadline?~~ **Resolved by Decision D-021: reminder only; no hard deadline or auto state change.**
5. ~~May a scheduled start time be in the past?~~ **Resolved by Decision D-022: blocked at approval if past or inside the configured minimum lead window from draft submission; organizer must correct start before approval proceeds.**
6. ~~What extension defaults, if any, should be configured for a deployment?~~ **Resolved by Decisions D-023 / D-025: competition-time extensions are not utilized; no enablement path; remainder flow uses Decisions D-008–D-010 only.**
7. ~~May the Organizer request cancellation before the first valid offer, and under what conditions?~~ **Resolved by Decision D-024: draft free cancel (no penalty); post-publication direct organizer self-cancel (with/without offers) with penalty, immediate notices, and threshold-`X` `Under Review` lockout.**

### Cancellation authorization

Under Decision D-024 and related RBAC:

- In `Draft`, the organizer may freely cancel with zero penalty.
- In `Published` / `Active`, the owning organizer may directly self-cancel before or after valid offers, with recorded reason, immediate participant notices, negative penalty score, and count toward threshold `X`.
- Administrative cancel follows Decision D-075 (`super_admin` day-one default; others need explicit `opportunity:cancel`); admin cancels do not increment the organizer’s D-024 self-cancel count.
- Reaching threshold `X` places the organizer account in `Under Review`, blocking new opportunity creation and publishing until an administrator clears the account.

The requested roles (`super_admin`, `approver`, `finance`, `executive_bi`, `operator`, chat/ticket-system access, and custom roles) do not receive publishing or cancellation permissions by name alone except where Decision D-024 grants the owning organizer post-publication self-cancel on their own opportunity.
