# Fees, Invoices and Manual Payment (MVP)

## Source, scope, and ownership

- **Working authority:** This Markdown file under `Docs/`, subject to `documentation-governance.md` Decision D-001 / D-002 and Section 3 ownership boundaries.
- **Status:** Authoritative Markdown working copy under Decision D-001. Under Decision D-091, the truncated trailing evidence citation formerly ending mid-line at `` `fx-rate-policy.md`, `` is **excised** and **non-blocking**; no reconstruction from binaries (D-054).
- **Historical provenance (non-authoritative):** Earlier regeneration cited `Final v4.9.docx` and `Docs v2.0.zip/fees-invoices-payment.md`. Those binary sources are not Phase 2 authority.
- **Supporting Markdown:** Related authoritative Markdown owners listed below and in the evidence section, where still readable.

This document owns fee liability, the fee-calculation basis, invoice issuance, the normal payment-deadline trigger, manual payment verification requirements, financial record semantics, and outstanding fee debt.

Related documents retain their own authority:

- `fx-rate-policy.md`: currency conversion, rate fixing and reuse, fallback, correction, and financial rounding configuration.
- `commitment-contract-tracking.md`: the code confirmations of D-291, expiry, and the identity-disclosure workflow.
- `opportunity-publishing.md`: publication and advance disclosure of opportunity conditions.
- `kyc-eligibility.md`: eligibility enforcement and behavioral restrictions, including consumption of the outstanding-debt restriction defined here.
- `rbac.md`: permissions and separation of duties.
- `admin-panel.md`: configuration and administrative interfaces.
- `notifications.md`: notification delivery and confidentiality.
- `audit-log.md`: shared audit requirements.
- `architecture.md`: transaction boundaries, service responsibilities, event contracts, idempotency, and document-storage controls.

No numeric fee, tariff threshold, deadline, discount, tax treatment, or monetary penalty is supplied by this document. Configuration must not be interpreted as evidence of an unspecified default.

## 1. MVP payment model

The online payment gateway is disabled by feature flag in MVP.

Payment is made by bank transfer to the official account. The payer uploads a receipt image and transaction ID. Submitting a receipt does not establish that a transaction exists; establishment follows the code confirmations and the disclosure (D-291).

Receipt upload alone is not proof of payment. Financial confirmation requires reconciliation against actual receipt of funds in the official account.

Organizers and participants cannot confirm their own payments. Final confirmation authority follows Decision D-005 and Section 7: it is permission-based through RBAC and the admin panel, not hardcoded to one static role.

Free basic membership does not establish an exemption from transaction-related platform fees. Membership and transaction fees are separate concepts.

## 2. Fee liability and separate invoices

Both the winning participant and the organizer owe platform fees independently.

For an allocation:

- Each liable party (organizer and winning participant) has its **own** platform-fee invoice—this is **not** one invoice in total for the allocation.
- Each side's payment and confirmation are tracked independently.
- Payment / confirmation for one side does not establish payment or settlement for the other side.

**Decision D-109 — Durable cardinality:** In `PG-competition`, uniqueness is **`(allocation_id, liable_party_id)`**, preventing duplicate invoices for the same allocation and liable party (exactly one platform-fee invoice per pair in MVP). Do not describe this as unqualified “strict 1:1 between allocation and invoice.” Logical model: `data-models.md`.

**Decision D-110:** Authoritative payment confirmation in `PG-contract` references opaque `invoice_id`; at most one successful confirmation per invoice; confirming one party’s invoice does not settle the other party’s invoice.

**Decision D-016:** Platform fees are calculated and settled in Rial (`IRR`). When the opportunity transaction currency is not `IRR`, the fee basis is the allocation amount in transaction currency converted to `IRR` using the opportunity's fixed fee FX rate under `fx-rate-policy.md`. Principal buyer–seller amounts remain in the opportunity transaction currency and are not platform-fee settlements.

The sources do not define how multiple allocations may be aggregated into invoices or tariff assessments. Do not infer opportunity-wide aggregation or cross-allocation netting from the glossary's broader phrase “final total price.”

## 3. Calculation basis and tariff configuration

The allocation amount in the opportunity transaction currency is:

`allocation amount = accepted quantity × that winner's submitted unit price`

Use exact decimal arithmetic for this valuation. A winner's submitted price must not be replaced by another participant's price or an assumed common clearing price.

Under Decision D-016:

- Organizers may set the opportunity transaction currency (for example USD) within admin-permitted options; bidding and principal settlement use that currency.
- Platform fee invoices, fee payment, and fee accounting use `IRR` after conversion when required.
- Currency conversion for fees, the applicable fixed exchange rate, and financial rounding configuration are governed by `fx-rate-policy.md` system-wide admin FX governance.

### Decision D-027 — Global Fixed vs Tiered tariff models

**Both** a **Fixed** fee model and a **Tiered** fee model are available for MVP. Selection is a **global Admin Panel policy**: once defined, the active model applies **uniformly across the entire platform**. It is not chosen per opportunity, per category, or per side at publication time.

**Decision D-048 — Documented go-live default model:** The active global model defaults to **`Fixed`** (Decision D-046 default **1.0%**). An authorized administrator may switch the platform to **`Tiered`** (using Decisions D-046 / D-047 window, brackets, and rates) at any time.

**Decision D-155 — conditions bound at publication:** the tariff model, its rate or schedule and the D-038 deadlines that apply to an opportunity are those bound to it when it was published. Allocation, reserve replacement and later fee steps use that bound copy. A later configuration version changes no bound conditions and no issued invoice. This is tariff-policy binding only; FX fixing is unchanged.

**Decision D-159 — Tiered configuration:** the window `X` (`fees.tiered_window_days`) and the tier schedule (`fees.tiered_schedule`: ordered upper volume bounds in whole IRR with one percentage each, last tier unbounded) are configurable through the Admin Panel with the same draft, approval and publication workflow as every setting. No Tiered value is seeded or active. `Tiered` cannot be published without both, publication of an opportunity is refused while the selected model is incomplete, and `Fixed` is never substituted. Until a settled-volume source exists (D-028, D-029), an allocation whose bound model is `Tiered` is held.

**Decisions D-166 to D-170 — Tiered settled volume (rules approved 2026-12-24; implemented on `feature/tiered-settled-volume-ledger`, not merged, not active):** the window is `X` complete `Asia/Tehran` calendar days before the allocation's day, start inclusive, end exclusive, current day excluded; default 30. Volume qualifies at the later of `Closed, allocated` and full settlement of the party's own invoice (D-028 unchanged) and is totalled per stable, verified trading-party identity across its organizer and participant roles. The volume of a day is fixed at Tehran midnight: a fact recorded during a day counts from the next day. The rate of the tier holding the party's volume applies to the whole fee basis; brackets are not marginal. Default schedule in IRR: up to 100,000,000,000 — 1.0%; up to 500,000,000,000 — 0.8%; up to 1,000,000,000,000 — 0.6%; above — 0.4%. These defaults are draft values published only through maker-checker; the documented model stays Fixed. Only the singleton Super Admin may withdraw or correct an erroneous payment confirmation, by an append-only, prospective correction. Historical volume is imported only after reconciliation, a dry run and explicit approval; a missing ledger is not zero volume. Non-IRR volume stays disabled until the FX infrastructure is operational (tracked dependency). Specification: `proposals/FEE-tiered-settled-volume.md`.

**Admin-configurable parameters (Decision D-027):**

1. **Active global model:** `Fixed` or `Tiered`.
2. **Evaluation time window `X`:** used only when `Tiered` is active — the rolling/sliding window over which cumulative trading/transaction volume is aggregated (illustrative examples such as 30 days / 1 month are non-authoritative; these documents do not invent the numeric value of `X`).
3. **Tier schedule (when `Tiered` is active):** volume tier boundaries and the corresponding fee percentage or multiplier for each tier.

**Tiered calculation basis:** A party’s applicable tier is determined by that party’s **cumulative trading/transaction volume** over the configured rolling window `X`. The fee percentage/multiplier of the resulting tier is then applied to that allocation’s fee basis (after any Decision D-016 conversion of the allocation basis into `IRR` where required), analogous to Decision D-042’s percentage-of-basis approach for the selected tier rate.

**Decision D-028 — Volume inclusion (dual condition), per-party independence, IRR tracking:**

- **Amount:** The allocation amount is `accepted quantity × that winner's submitted unit price`.
- **Inclusion rule:** That amount counts toward a party’s cumulative transaction volume **only when both** are true:
  1. The parent opportunity has officially transitioned to `Closed, allocated` (or its final closed-allocated state under Decision D-006 / `state-machines.md`); and
  2. That party’s platform fee invoice for **that specific allocation** has been **fully paid and settled** under authorized financial confirmation (Decision D-005).
- **Per-party independence:** Organizer and winning participant volume ledgers are tracked **independently**. A party receives volume credit only after settling **their own** fee for that allocation, regardless of whether the counterparty has settled.
- **Volume currency:** Aggregate volume thresholds are evaluated and tracked in **`IRR`**, normalizing each included allocation amount with the opportunity’s official fee FX rate under `fx-rate-policy.md` / Decision D-016, for uniform comparison across multi-currency opportunities.
- Allocations that are cancelled, never finalized, or whose parent opportunity never reaches `Closed, allocated`, and fees not fully settled for that party, do **not** count toward that party’s volume.

**Fixed model / Decision D-042 — Fixed percentage shape:** When the global model is `Fixed`, the platform fee for each liable party’s allocation invoice line is a **single Admin-configured percentage** of that allocation’s fee basis (allocation amount, converted to `IRR` under Decision D-016 when the opportunity transaction currency is not `IRR`). Admin configures that percentage only for the Fixed model (no flat IRR amount formula under Fixed in MVP). The numeric percentage is not invented in these documents.

**Decision D-040 — Same Fixed parameters for both sides:** Under the global `Fixed` model, organizer and winning-participant invoices use the **same** Fixed percentage. Admin does not maintain a separate Fixed schedule per side. Independent invoices, debt, settlement, and Decision D-028 volume ledgers remain per-party.

**Decision D-041 — Same Tiered schedule for both sides:** Under the global `Tiered` model, organizer and winning participant share **one** rolling window `X`, **one** volume-tier boundary table, and **one** fee percentage/multiplier set. Each party’s applicable tier is still determined from **that party’s own** Decision D-028 volume ledger (and Decision D-029 prior-settled snapshot). Admin does not maintain a separate Tiered schedule per side.

**Decision D-029 — Tier snapshot for a new allocation (prior settled volume only):**

- When the global model is `Tiered`, a party’s fee tier for a **new** allocation is determined solely by that party’s cumulative settled `IRR` volume already recorded under Decision D-028 **before** that allocation.
- The **current** allocation’s amount is **excluded** from its own tier calculation and never affects the fee tier used to invoice that same allocation.
- The current allocation becomes eligible to contribute to the party’s volume only after Decision D-028’s dual conditions are met (parent `Closed, allocated` and that party’s platform fee for that allocation fully settled).
- The party can **view their current fee tier** in their dashboard (read-only visibility of the tier implied by prior settled volume under the active global Tiered configuration).

**Decision D-043 — Tier boundary inclusivity:**

- Ordinary tier `i` covers **`(min_i, max_i]`**: volume **`>`** `min_i` and volume **`≤`** `max_i` (lower-exclusive, upper-inclusive).
- **Base tier** starts at **`[0, max_1]`** (includes zero volume through `max_1` inclusive).
- **Final uncapped tier** covers **`(min_n, ∞)`** (volume **`>`** `min_n`, no upper bound).
- Adjacent configured bands must be consistent with this convention (no ambiguous overlap at a shared boundary under this rule). Numeric boundary values are not invented here.

**Decision D-044 — No MVP fee add-ons:** Platform fee calculation in MVP is only:

1. Apply the active global model rate — Fixed percentage (D-042) or the party’s Tiered tier percentage/multiplier (D-027 / D-041 / D-043) — to the allocation fee basis (IRR-converted when required under D-016); then
2. Apply Decision D-035 round-half-up once to a whole-IRR invoice line.

**Out of MVP** for the platform fee engine: minimum/maximum fee caps, discounts, exemptions, tax lines, and late charges. Do not implement those adjustments in MVP fee calculation.

**Decision D-046 — Documented MVP tariff defaults (Admin-overridable):**

These are **authoritative documentation defaults**. Authorized Admin Panel roles may adjust or override them at runtime before or after go-live.

| Parameter | Documented default |
| --- | --- |
| Fixed model percentage (D-042 / D-040) | **1.0%** of allocation fee basis (IRR-converted when applicable), same for organizer and winning participant |
| Tiered rolling window `X` | **30 calendar days** (1 month) |
| Tier 1 (base) | Volume in **`[0, 100,000,000,000]` IRR** (per D-043 base-tier form; upper bound 100 billion IRR inclusive) |
| Tier 2 | Volume in **`(100,000,000,000, 500,000,000,000]` IRR** |
| Tier 3 | Volume in **`(500,000,000,000, 1,000,000,000,000]` IRR** |
| Tier 4 (final uncapped) | Volume in **`(1,000,000,000,000, ∞)` IRR** |

The tier limits are those of **Decision D-170** (2026-12-24). D-046 first gave 5, 15 and 50 billion IRR; D-170 gives 100, 500 and 1,000 billion IRR, and the configuration registry follows it. The rates did not change. The limits are documented values that fill a draft; they are neither seeded nor active by themselves (D-170 item 4), and the documented model stays Fixed.

**Decision D-047 — Documented default Tiered fee percentages (Admin-overridable), with the limits of D-170:**

| Tier | Volume band (IRR) | Default fee % of allocation basis |
| --- | --- | --- |
| 1 (base) | `[0, 100,000,000,000]` | **1.0%** |
| 2 | `(100,000,000,000, 500,000,000,000]` | **0.8%** |
| 3 | `(500,000,000,000, 1,000,000,000,000]` | **0.6%** |
| 4 (uncapped) | `(1,000,000,000,000, ∞)` | **0.4%** |

These percentages are applied to the allocation fee basis (IRR-converted when required) like Decision D-042’s percentage-of-basis rule, then rounded under Decision D-035. “Multiplier” in earlier Tiered wording means this percentage rate for MVP. Authorized Admin roles may override these defaults at runtime.

Still unresolved and not invented here (unless later decided):

- ~~Fixed %, window `X`, volume brackets, and Tiered per-tier %.~~ **Resolved by Decisions D-046 / D-047.**
- ~~Whether Fixed-model numeric parameters may differ by side.~~ **Resolved by Decision D-040: same Fixed parameters for both sides.**
- ~~Whether Tiered schedules/multipliers may differ by side.~~ **Resolved by Decision D-041: same Tiered schedule for both sides; per-party volume placement only.**
- ~~Boundary inclusivity.~~ **Resolved by Decision D-043.**
- ~~Min/max, discounts, exemptions, taxes, late charges.~~ **Out of MVP under Decision D-044.**
- ~~Fee-rounding stage.~~ **Resolved by Decision D-035:** full-precision intermediates; round half up once to whole IRR on the final fee amount per party per allocation invoice line.

Later market movements do not change a fee calculated using the opportunity's fixed FX basis. **Decision D-034:** Official FX corrections have **no retroactive effect** on existing invoices (issued, outstanding, or settled). The corrected rate applies only where the fee FX rate has not yet been determined/fixed for calculation/invoice generation. Audit the correction; do not rewrite historical fee records or volume ledgers.

## 4. Invoice issuance and payment clocks

An invoice is issued when the transaction is established, not at selection (D-326), and **only while the independent invoice issuance control allows it (D-205)**. Under Decision D-362 item 4 the control can be enabled only in the environment named exactly `stage` (`HAMSU_APP_ENV`), by the same Super Admin command; there an invoice is issued only when identity reports every liable party as a listed test account at that moment, and it is stored, announced (`synthetic_test` on `fee.invoice_issued`) and read (`syntheticTest`) as a test invoice. When a liable party is not listed, or identity cannot be read, nothing is issued and the obligations stay open. Enabling stays refused in every other environment, production included. In the environment named `production` the stored state alone issues nothing either while real issuance is not opened by its own decision, so a database whose state was enabled on Stage issues no real invoice when it is run under that name. In `development` the stored state decides, as before; no host is named so. **Operation on Stage:** enable only after every instance of `competition-service` runs an image with this rule, and disable before going back to an older image: an older image would issue invoices without the test mark and without the party check. Under Decisions D-282 and D-288 (TD-040) a provisional allocation shows nothing as owed: a waiting obligation is written for each liable party in the allocation transaction, whatever the state of the control, and the invoice and the debt are created together in the transaction that establishes the allocation. An allocation that is released was never established: its obligations take no invoice and no debt (D-337). The cardinality of D-109 and the fee basis and rate fixed at the end of the competition are unchanged. While issuance is off the debt is still recorded at establishment from the waiting obligation and the invoice reference is added later (TD-043). A release "before its invoice is issued" under D-281 therefore means every release of an allocation whose transaction was not established.

**Invoice issuance and the start of the payment clock are separate events.** Issuing an invoice does not, by itself, establish that the normal payment period has begun.

`architecture.md` owns the allocation-and-invoice transaction requirement. The financial workflow must respect that transaction boundary rather than introducing a competing issuance sequence here.

**Decision D-033 — Fee payment deadline (clock start replaced by D-283 and D-289):**

- Each debt has its own payment period, which starts when that transaction is established, as recorded by Hamsu (Decisions D-283, D-288, D-289). Before D-288 the clock started upon that party’s valid commitment signing. **Exception (D-251, approved, not yet implemented):** while the organizer is identity-restricted, a winner’s fee deadline is paused or does not start, and reminders and overdue status stop with it.
- **Documented default:** **3 calendar days (72 hours)** after the debt is recorded at establishment. **Exception (D-251, approved, not yet implemented):** while the organizer is identity-restricted, a winner’s fee deadline is paused or does not start, and reminders and overdue status stop with it.
- The duration is **fully configurable** in the Admin Panel **globally or per category** by authorized administrators. The configured value (or confirmation of the documented default) must be set **before go-live**.
- The deadline drives **reminders**, **overdue status display**, and **operational follow-ups**. It does **not** by itself clear debt, waive obligations (Decision D-032), or restore eligibility; Decision D-017 bars remain until full settlement. (Exception: D-268 and D-273, a fee whose deadline is paused.)
- The applicable deadline must be **announced** before the competition / visible to liable parties with the opportunity fee terms.
- Prepayment deadlines remain out of MVP under Decision D-026.

Deadline revisions after an allocation already has a running clock are not authorized by this decision unless a later rule defines them; do not invent mid-flight resets. D-251 is such a later rule.

## 5. Prepayment path (out of MVP — Decision D-026)

**Decision D-026:** Prepayment mechanisms are **strictly out of scope for the MVP**. The platform does **not** implement deposits, advance prepayments, or guarantee-deposit collection in MVP.

MVP supports only the standard fee path (called the post-signature path before D-288):

1. Fee invoice issuance under the owning calculation rules.
2. Automatic recording of platform-fee **debt** when the transaction is established, that is, when the platform discloses the counterparties of that allocation to each other after confirmed results and final allocation (Decision D-288). The party gives no acceptance, signature, one-time code or click for it: the fee was accepted once, in the standing platform undertaking of Section 10. (Exception: D-268 and D-273, a fee whose deadline is paused.)
3. Collection via the documented receipt → reconciliation → authorized confirmation workflow (Decision D-005).

Historical source mentions of a separate prepayment path must not be implemented, configured as a live product feature, or completed by silently reusing the fee payment period that starts at establishment (D-283). Participation must not be conditioned on an invented deposit or advance prepayment in MVP.

Post-MVP introduction of prepayment would require a new explicit product decision and complete financial rules; it is not authorized by this section.

## 6. Receipts and financial confirmation

The documented receipt inputs are a bank receipt image and transaction ID. A complete receipt schema is not provided.

The financial workflow distinguishes:

1. Submission of payment evidence.
2. Review and reconciliation against actual funds received in the official account.
3. Authorized financial confirmation or a recorded review outcome.

A submitted image, a transaction ID, or an under-review record does not itself satisfy financial confirmation.

Receipt upload permissions and verification permissions are separate under `rbac.md`. Access to financial review does not automatically grant access to identity documents or unrelated confidential records.

Receipt-file validation, malware scanning, protected storage, and expiring signed access are governed by `architecture.md`. Notification content remains subject to `notifications.md`; payment communication must not bypass identity masking.

Decision D-300 (approved, not yet implemented): a receipt is an image or a PDF; a repeated payment reference is accepted and flagged to the reviewer; a new receipt never changes or removes an earlier one, and the history is kept; a rejection shows the payer one of the standard reasons while the internal note stays hidden; no payment is credited twice.

The inspected sources do not define handling for unmatched transfers, bank reversals, or reconciliation mismatches. No automatic acceptance rule is introduced for these cases.

## 7. Confirmation authority

**Decision D-005 (2026-12-03):** Final confirmation of payment evidence is not hardcoded to a single static role.

Confirmed rule:

- Final payment-evidence confirmation is an explicit assignable permission owned for authorization purposes by `rbac.md` Section 6.8.
- Built-in roles `super_admin` and `finance` hold that permission.
- The admin panel may define custom roles and grant or revoke this permission dynamically through role-based access control.
- Confirmation requires reconciliation against actual receipt of funds in the official account.
- Under Decision D-063, the authoritative payment-confirmation record is persisted by `contract-service` / `PG-contract`; invoice/billing status in competition/billing storage is updated eventually from `payment.confirmed` and must not invent a second confirmation authority.
- Under Decision D-110, confirmation rows and `payment.confirmed` identify the settled fee invoice by opaque **`invoice_id`** (one successful confirmation per invoice; per-side independence preserved).
- Organizers and participants cannot confirm their own payments.
- **Decision D-176:** `payment.confirmed` originates only from a committed confirmation in `contract-service`, through its outbox, and carries the confirmation, invoice and allocation identifiers, the canonical trading-party identifier, amount, currency, payment time and confirmation time. Delivery of the event alone is not proof of payment.
- **Decision D-174:** a completed payment whose actual time is later than trusted server time is rejected at the backend, with no override and no tolerance. A scheduled payment or an unfulfilled commitment is not a completed payment and never enters settled volume.
- **Decision D-175:** a confirmation is corrected only by an append-only, audited withdrawal by the Super Admin, with a required reason. The original confirmation and its evidence are never changed. A withdrawal is not a bank refund and cancels no contract, allocation or commitment. The command is closed.
- **Decision D-177:** after a withdrawal the invoice settlement status is recomputed from the confirmations that still stand: settled while one stands, otherwise unpaid again (`debt_posted` or `issued`) with `settled_at` cleared, and the fee is outstanding debt under D-017 and D-032 until a valid new confirmation. Partial payments stay disabled (D-030 stays a label only). An actual bank refund is a separate, inactive operation and is never a withdrawal (D-031). No contract, allocation or commitment is cancelled; no invoice amount or historical fee changes. Matrix: `proposals/FEE-settlement-integration.md` §C.2.
- **Decision D-179:** the payer sees the invoice status, the original amount, the outstanding debt, the payment, confirmation and withdrawal dates and the confirmation history, including that a confirmation was withdrawn; the withdrawal reason, the operator, internal notes, correction evidence and audit records are never sent to the payer, by the API itself. Approved labels: صادرشده / Issued, بدهی ثبت‌شده / Debt recorded, تسویه‌شده / Settled, ابطال‌شده / Voided, تأیید پرداخت لغوشده / Payment confirmation withdrawn. Proposed read contract: `proposals/FEE-settlement-integration.md` part E.
- **Decision D-180:** every invoice has a unique, immutable internal number `INV-<Solar Hijri issuance year>-<annual number>` (for example `INV-1405-000001`), one platform-wide sequence per year in `Asia/Tehran`, owned by `competition-service`. It is an internal reference, not a tax invoice number, and grants no access. Design and acceptance cases: `proposals/FEE-settlement-integration.md` part H. Implemented on PR #44 with a fail-closed migration (`V10`); not merged, not deployed. Invoices issued before it are a separate, undecided question; none is numbered. The number is carried by `fee.invoice_issued` and by the payer's invoice reads (`GET /api/v1/invoices`, and `GET /api/v1/invoices/{invoiceId}`, which is switched off by default; D-179), built on PR #44 and not deployed.
- Upload of a receipt, a transaction ID, or a reconciliation finding is not itself final confirmation.

Earlier Markdown passages that assigned exclusive confirmation to only `admin`, only `finance`, or an unresolved conflict are superseded by this decision for executable authority. Historical provenance notes that cited binary sources for competing exclusive roles are not Phase 2 authority under Decision D-001.

## 8. Commitments and identity disclosure

**Decision D-017:** Identity disclosure does **not** require final fee collection. Since Decision D-288 disclosure needs no signature either: the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation, and that disclosure establishes the transaction; each party's fee is recorded as debt after it. Before D-288 disclosure required both parties' commitment signatures and the posted fee debt.

Final collection (Decision D-005) remains a separate financial event after disclosure. A receipt upload or payment-processing attempt is not disclosure authority and is not debt clearance.

`commitment-contract-tracking.md` owns the disclosure predicate. This document owns debt posting, fee invoices, collection, and debt-based eligibility enforcement.

The main contract is concluded directly between buyer and seller outside the platform. Platform fee tracking does not constitute a platform guarantee of that contract.

## 9. Failure, reserves, and behavioral consequences

Failure to respond, failure to sign, or documented withdrawal by a conditionally selected participant can release reserved capacity under the selection and commitment workflows. The next eligible reserve is invited automatically under Decision D-039.

Replacement uses the original opportunity conditions and FX basis. FX reuse is governed by `fx-rate-policy.md`; commitment expiry and reserve progression remain with their workflow owners.

Withdrawal before initial selection is penalty-free only within the permitted window. Unjustified withdrawal after selection or nonpayment at the due date can produce a documented internal negative score under the behavioral rules.

The primary source distinguishes justified or timely withdrawal, system outage, and corrected FX error from misconduct warranting negative scoring. Behavioral adjudication, notice, appeal, thresholds, and restriction tiers belong in `kyc-eligibility.md` and the administrative review workflow.

The rolling 90-day restriction proposal is not an adopted payment grace period or a default restriction configuration. It requires final administrative approval.

The sources do not define what happens to a failed participant's existing invoice or paid amount when a reserve replaces that participant. Do not automatically void, transfer, refund, or recreate those records.

## 10. Outstanding fees and participation / organizer restriction

**Decision D-017 — debt posting and enforcement:**

- **Standing platform undertaking (Decision D-282):** every organizer and participant, in auctions and tenders, accepts one standing platform undertaking, which includes paying platform fees, and confirms it with a one-time code after successful identity verification. It covers future fees and is never repeated per opportunity, allocation or transaction. For a legal entity it binds the entity through its authorized representative. The per-activity risk undertaking of D-198 stays beside it and repeats no fee undertaking (D-286). Only a material change of the terms asks for a new acceptance, once and for new activity; existing obligations keep the terms they began with. A replaced representative or a repeated verification alone asks for nothing (Decision D-301). The wording stays under legal review (D-277).
- **No transaction-level step (Decisions D-282, D-288):** no fee undertaking, signature, certificate, signature provider, one-time code, acceptance, click or confirmation exists per transaction, nor an equivalent under another name.
- **Establishment and debt (Decision D-288):** the fee of each liable party is calculated and recorded as **platform-fee debt** on the actor's account automatically when the transaction is established, that is, when the platform discloses the counterparties of that allocation to each other after confirmed results and final allocation (Decision D-288). The disclosure is a controlled, audited system event per allocation, independent of anyone opening a page, addressed only to that allocation's parties, and idempotent: a repeat never duplicates a fee. A provisional or conditional selection is not an established transaction. Since Decision D-291 the disclosure follows the code-verified confirmations of the organizer and of the selected participant inside the confirmation window; a confirmation alone records nothing, and without a disclosure there is no transaction and no debt. (The earlier reading, that the selected party's confirmation inside the response deadline makes the allocation final, is superseded by D-291.) Before D-282 the posting followed a formal acceptance in connection with commitment signing.
- **Outstanding and overdue (Decision D-289):** A debt inside its 72-hour payment period is outstanding but not overdue and bars nothing; a debt unpaid after that period is overdue and bars new activity as organizer and as participant until every overdue debt of that actor is settled, even if debts not yet due remain (Decision D-289). Paying, viewing debts, invoices, receipts and records, support and the completion of existing obligations stay available. A submitted receipt is not settlement. The pauses of D-251, D-268 and D-273 stand.
- Liability under D-281, and D-032, the cardinality of D-109, D-177 and settled records are unchanged. Nothing here authorizes a real invoice, payment, activation or deployment.
- Final cash collection is not required for that posting or for identity disclosure.
- While any platform-fee debt is **overdue** (unpaid after its payment period, Decision D-289; before it, any outstanding debt barred), the actor is **strictly barred** from:
  - participating in any new opportunity as a participant, and
  - acting as an organizer for any opportunity.
- `kyc-eligibility.md` must enforce both bars. Omission from a checklist does not remove them.

Decision D-138 records design cells that hide Pay debt for Registered only and for Verified. Those cells are not activated. A Debtor cell of full access cannot raise either hidden cell. Outstanding balance is the fact defined in this section. The participation and organizer bars are the restriction that follows from it. If either baseline can hold a payable debt, publishing the hidden cell would conflict with the settlement this section requires. The cells are unchanged. No grace period, amount, or extra criterion is added. A proposed separate settlement path, or a versioned cell amendment, is in [access-policy-management.md](access-policy-management.md) §10.2 and is not approved. Publication of an incompatible pair stays blocked (§5 of that file).

**Decision D-006:** Outstanding debt does not block the opportunity transition to `Closed, allocated`. Opportunity closure, allocation finalization, fee settlement, and main-contract completion remain separate lifecycle concerns. Fee settlement may continue after disclosure and after `Closed, allocated`.

No 90-day grace period is specified for this debt restriction. The only grace is the 72-hour payment period of each debt (D-289).

Nonpayment after establishment does not automatically cancel the main contract, automatically select a reserve, or prevent `Closed, allocated` under Decision D-006.

**Decision D-030 — Partial payment: record only, no partial clearance:**

- Finance may record a `Partial payment` label on the invoice/payment record for reconciliation and tracking.
- Recording a partial payment does **not** reduce enforceable outstanding debt for eligibility or volume purposes: the **entire remaining balance** remains outstanding platform-fee debt until the invoice is **completely settled** (zero remaining balance) under authorized financial confirmation (Decision D-005).
- Under Decisions D-017 and D-028, eligibility restrictions remain **fully** in place and **no** cumulative volume credit is granted until that complete settlement.
- A new receipt upload is not automatic debt clearance. Settlement and restoration of eligibility require authorized confirmation that the debt is fully settled.

**Decision D-031 — Refunds out of MVP (offline only):**

- Because MVP payments are manual bank transfers (online gateway disabled), the platform does **not** implement an automated or platform-executed refund workflow.
- Erroneous or excess payments are resolved **offline** within the corporate accounting system and do **not** interact directly with the platform’s fee/debt engine.
- Overpayments or reversals are handled offline by Finance. The platform may allow **optional manual audit notes** only.
- The `Refunded` payment-record label has **no automated clearance effects** in MVP: it must not clear outstanding platform-fee debt, restore Decision D-017 eligibility by itself, grant Decision D-028 volume credit, or reverse a Decision D-005 settlement confirmation through an automated refund path.

**Decision D-032 — No debt waiver in MVP:**

- Outstanding platform-fee debt clears **only** via **full settlement** under authorized financial confirmation (Decision D-005).
- There is **no** MVP write-off, discretionary waiver, or clearance of debt without that full settlement.
- Offline corporate accounting actions (including Decision D-031 offline handling of excess transfers) do **not** clear platform debt by themselves.
- **Limited pre-confirmation correction:** Obvious invoice **calculation errors** may be corrected **before** authorized settlement confirmation, with a recorded reason and audit trail. That path adjusts the invoice amount; it is not a waiver of a correctly calculated obligation and must not be used to zero debt without payment after confirmation.
- Decision D-028 volume credit still requires full settlement of the (corrected, if applicable) invoice; waived/unpaid obligations do not exist as an MVP path and therefore do not create volume credit.

Still unresolved and not invented here:

- Treatment of a pending reconciliation dispute after partial payment attempts (beyond D-030’s no-partial-clearance rule).
- Multi-receipt matching procedures beyond the requirement that only full settlement clears debt.
- Exact operational checklist for what qualifies as an “obvious invoice calculation error” eligible for pre-confirmation correction.

## 11. Payment records and state independence

The documented payment-record labels are:

- Pending.
- Successful.
- Failed.
- Under review.
- Refunded.
- Partial payment.

These are distinct payment labels, not a verified machine-readable enumeration. No identifier casing, database value, transition matrix, or separate invoice-status enumeration is established by this list.

Under Decision D-031, `Refunded` has no automated platform clearance effects in MVP; offline corporate accounting handles excess/erroneous transfers. Under Decision D-030, `Partial payment` is a reconciliation/tracking label only: it does not establish full settlement, reduce eligibility debt, grant volume credit, or authorize disclosure.

Opportunity, allocation, commitment, invoice, fee-collection, and main-contract states remain independent. A change in one must not be treated as an unspecified automatic change in another. Problems in one allocation do not automatically invalidate other independent allocations.

Under Decision D-006, reaching opportunity status `Closed, allocated` does not mark invoices paid, clear debt, or complete the main contract.

A financial workflow stage must not be used to collapse all allocation-level invoices and payments into one opportunity-wide financial state.

Installments and balance transfers remain unspecified. Refunds, reversals, and overpayments are **out of platform-executed MVP scope** under Decision D-031 (offline Finance / corporate accounting only). No automated monetary clearance effect is inferred from the `Refunded` label.

## 12. Audit, integration, and unresolved implementation details

Financial actions require append-only audit records under `audit-log.md`, including fee calculations, receipt approval or rejection, and ledger settlements. Shared audit requirements cover actor, role, time, target, outcome, and justification as applicable.

Existing architecture event identifiers include `fee.invoice_issued` and `payment.confirmed`. Their contracts and idempotency requirements remain owned by `architecture.md`. This document does not invent additional event names or substitute an event for authorized reconciliation.

Before implementation is complete, the rule owners must resolve:

- Tariff inputs, arithmetic, aggregation, version applicability, and rounding stage.
- Invoice schema, lifecycle, numbering, and adjustment behavior.
- Remaining reconciliation-dispute and debt-waiver details (partial payment settled by D-030; refunds/overpayments out of platform MVP under D-031; prepayment out of MVP under D-026).
- Effects of reserve replacement on prior financial and commitment records.
- Debt posting, disputes, settlement, and eligibility restoration.
- Financial consequences of an approved FX correction.
- Cross-document payment, confirmation, and disclosure sequencing.

## Evidence and verification limits

- `Docs v2.0.zip/fees-invoices-payment.md`, lines 1–82: complete canonical baseline.
- `Final v4.9.docx`, pages 3, 5–7, 12–15: relevant membership, valuation, payment, debt, state-independence, configuration, and approval-authority passages. The inspection does not establish a sentence-by-sentence compliance review of the entire source.
- `Docs v2.0.zip/prd-mvp.md`, lines 63–68: automatic invoice issuance upon successful allocation.
- `Docs v2.0.zip/architecture.md`, lines 60–67, 87–95, and 137–140: financial event names, transactional consistency, idempotency, financial confirmation, and document protection.
- `Docs v2.0.zip/rbac.md`, lines 35–37, 79–86, and 102–106: receipt permissions, verification, and disclosure controls.
- `Docs v2.0.zip/admin-panel.md`, lines 75–89, 105–110, and 121–122: FX rounding configuration, tariff parameters, financial verification, and independent state machines.
- `Docs v2.0.zip/commitment-contract-tracking.md`, lines 1–70: commitment, disclosure, expiry, and post-signature payment-failure dependencies.
- `Docs v2.0.zip/kyc-eligibility.md`, inspected through line 295: restrictions, financial access, and eligibility gates. The canonical checklist does not fully express the primary outstanding-fee-debt rule.
- `Docs v2.0.zip/audit-log.md`, lines 23–52, and `notifications.md`, lines 54–59: financial auditing and confidentiality.
- `Docs v2.0.zip/fx-rate-policy.md`: historical evidence citation; any truncated continuation of this list is remediated under Decision D-091 (excised; non-blocking; no reconstruction).

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical.


#### D-205 — Independent invoice issuance control

- **Decision:**
  1. The Admin Panel financial settings have an Invoice Issuance control (enabled/disabled, effective status, Persian and English labels, confirmation, history, audit), changeable without redeployment, independent of Maintenance Mode and other financial switches.
  2. Only the Super Admin changes it, enforced in the backend, not assignable; authentication, MFA and reauthentication stay.
  3. It is enforced on every invoice-generation path, including closing, scheduled, event-driven, retry, recovery and administrative ones, without races or duplicates; if the state cannot be determined, no invoice is issued.
  4. Disabling deletes or voids nothing and removes no debt, contract, payment obligation, payment, settled volume or audit record; obligations awaiting an invoice are preserved and reconciled.
  5. Re-enabling respects every other financial gate; pending obligations are processed only when activation and reconciliation prerequisites are met, under their original terms, without duplicates.
  6. Creating, merging or deploying the control authorizes no real invoice issuance. No new fee, penalty or deadline is introduced.
- **Technical determination TD-015 (MasterAgent, as delegated):** `competition-service`, the only issuer today, owns the state and history. Invoices are created in the allocation transaction, which reads the state under a row lock; when disabled or absent it records instead one pending obligation per allocation and liable side (amount basis, rate, tariff version, parties, time) in the same transaction and issues no invoice or invoice event. Reconciliation is an explicit, audited, idempotent Super Admin action after prerequisites, unique per allocation and side. Default is disabled. Permission: `financial:invoice_issuance`, Super Admin only (D-189).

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

#### D-268 — Participation eligibility during a fee deadline pause

- **Decision:**
  1. A participation restriction arising solely from an unpaid winner fee whose payment deadline is paused because of the organizer’s identity restriction is temporarily suspended.
  2. The financial obligation and its remaining payment time are preserved.
  3. The applicable eligibility rules are reinstated when the payment deadline resumes.
  4. Unrelated debts, identity restrictions and eligibility requirements stay in force.
  5. This is an approved exception to D-017.
- **Technical reading:** this also covers a countdown that has not started (D-251 item 2), since the cause is the same and no deadline runs.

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

- **D-281, released allocation before invoicing (item 2 superseded by D-337):** participant-caused release keeps the participant's fee payable; a release caused by the platform, the organizer or another verified outside circumstance carries no participant fee; an uncertain case goes to an authorized administrator and is neither invoiced nor voided. Nothing is activated.
- **Technical reading (MasterAgent), not an owner statement:** a decline or an expiry alone does not establish fault.
- **D-293 and D-337:** a released allocation, for which the mutual disclosure of D-291 has not occurred, carries no transaction-related platform fee for either side, whoever caused the release. The cause of a release is still recorded (D-281 items 1 and 3 to 5, D-295); it decides no fee. An obligation that was open for an allocation released before the rule came into force is marked in the Super Admin's list of released allocations (`underEarlierRule`: `kept_payable` or `held`; filter `earlierRuleOnly`), which is the reviewed report of D-337 item 4. No stored record is changed, and no such obligation is invoiced. Built in `competition-service` (`V20`); the switches that open confirmation and issuance stay off.
- **D-295 (approved, not yet implemented):** only the Super Admin corrects a wrongly recorded release cause, with evidence and a reason, before an invoice is issued; the earlier record is kept.
- **Invoice timing:** decided by D-326, see §4.
