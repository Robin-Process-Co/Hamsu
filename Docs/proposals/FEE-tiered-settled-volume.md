# Settled-volume source for Tiered fees — integration proposal

- **Status:** PROPOSAL. Nothing in this document is active or built. It needs owner approval before any implementation. It publishes no rate, no bracket and no window.
- **Requested by:** the owner ("Configuration Platform Final Integration Gate", item 4).
- **Owner of this document:** Agent2 (marketplace and configuration). Payment confirmation belongs to `contract-service`.
- **Governing decisions (unchanged by this proposal):** D-005, D-016, D-027, D-028, D-029, D-034, D-041, D-046, D-063, D-109, D-110, D-155, D-159.

## 1. Why a source is needed

Decision D-159 made the Tiered window and schedule configurable. A Tiered fee still cannot be calculated, because no component records a party's settled volume. Today an allocation whose bound model is Tiered is held with `tiered_tariff_inputs_unavailable`, and Fixed is never used in its place. This proposal describes the missing source. Until it is approved and built, that hold stays.

## 2. What the approved decisions already fix

| Topic | Rule | Decision |
|---|---|---|
| Amount | accepted quantity × the winner's submitted unit price | D-028 |
| When it counts | the parent opportunity is `Closed, allocated` **and** that party's own fee invoice for that allocation is fully settled under authorized confirmation | D-028, D-005 |
| Per party | organizer and winner are tracked independently; a party is credited only for its own settled fee | D-028 |
| Currency | volume is tracked in IRR, converted with the opportunity's fixed fee FX rate | D-028, D-016 |
| Tier of a new allocation | only volume already recorded before that allocation; the allocation never counts toward its own tier | D-029 |
| Partial payment | no credit until the invoice is completely settled | D-030 |
| `Refunded` label | no automated effect in MVP; it grants or removes nothing by itself | `fees-invoices-payment.md` §8 |
| FX correction | no retroactive effect on any invoice | D-034 |
| Schedule | one window, one bracket table and one rate set for both sides | D-041 |
| Bracket edges | a tier covers volumes above the previous bound up to and including its own | D-046, D-159 |
| Which schedule | the window and schedule bound to the opportunity at publication | D-155 |
| Payment confirmation record | `contract-service` / `PG-contract`; at most one successful confirmation per invoice; `payment.confirmed` carries `invoice_id` | D-063, D-110 |
| Invoice and allocation records | `competition-service` / `PG-competition` | D-109 |

## 3. Proposed source

**One append-only ledger in `competition-service`.** It already owns allocations and invoices, and it already consumes `payment.confirmed`. No other service calculates fees. The ledger is derived only from facts that their owners have confirmed; it is not a second record of payments.

### 3.1 Ledger entry

`party_volume_entry` (append-only; a trigger refuses UPDATE and DELETE):

| Field | Meaning |
|---|---|
| `entry_id` | UUID |
| `party_id` | the credited party |
| `side` | `organizer` or `participant` |
| `allocation_id`, `invoice_id`, `opportunity_id` | the facts the entry rests on |
| `entry_type` | `credit` or `reversal` (§5) |
| `amount_irr` | whole IRR, exact; negative for a reversal |
| `transaction_amount`, `transaction_currency`, `fx_rate`, `fx_fixing_id` | how `amount_irr` was derived; for IRR the rate is 1 |
| `closed_allocated_at` | when the opportunity reached `Closed, allocated` |
| `settled_at` | the confirmation time stated by `contract-service` |
| `effective_at` | the time the entry starts to count (§4.1) |
| `source_event_ids` | the event ids of the two facts |
| `recorded_at` | when the row was written |

One `credit` per (`party_id`, `allocation_id`), enforced by a unique index, so a repeated event creates nothing.

### 3.2 How an entry is created

1. `payment.confirmed` for an invoice arrives (already consumed to mark the invoice settled).
2. The opportunity's `Closed, allocated` event arrives (to be consumed; the event exists in `opportunity-service`).
3. When both are true for a party's invoice of an allocation, one `credit` row is written in the transaction that records the later of the two.

The order of the two events does not matter. Until both hold, nothing is credited. A cancelled or never-finalized allocation never produces an entry.

### 3.3 Tier determination

When an allocation is created (first allocation or reserve replacement), for each liable party:

1. Take the window `X` and the schedule from the fee conditions bound to the opportunity (D-155).
2. Sum `amount_irr` of that party's entries whose `effective_at` lies in the window that ends at the allocation's creation instant (§4.2). The party's organizer and participant entries are summed separately or together according to §7 item 3.
3. Find the tier: the first tier whose upper bound is not below the sum; the last tier otherwise.
4. Fee = fee basis × that tier's percentage, exact decimal arithmetic, rounded to whole IRR as the Fixed model does today.
5. Store the determination with the invoice: window start and end, sum, tier index, percentage, the ids (or a hash of the ids) of the entries counted, and the configuration version of the bound conditions.

A party with no entries has volume 0 and falls in the first tier. A missing ledger, an unreadable ledger or incomplete bound Tiered conditions keeps the hold; no rate is assumed.

## 4. Time rules

### 4.1 Settlement finality and `effective_at`

Proposed: an entry counts from the moment both conditions are true, that is `effective_at = max(closed_allocated_at, settled_at)`. `settled_at` is the confirmation time recorded by `contract-service`, not the time the event was processed, so a delayed consumer cannot change which window an entry falls in.

A confirmation is final when `contract-service` has recorded it (D-110: at most one successful confirmation per invoice). The ledger waits for nothing else.

### 4.2 Calculation window

Proposed: the window is the `X` × 24 hours that end at the allocation's creation instant, closed at the end and open at the start: `(t − X days, t]`, in UTC instants. An entry whose `effective_at` is later than `t` never counts for that allocation (D-029), even if it is recorded before the invoice is issued.

The alternative is whole calendar days in `Asia/Tehran` (D-158). It gives every allocation of one day the same window, and it moves a party's tier only at midnight. The choice is an owner decision (§7 item 1).

### 4.3 Late facts

An entry recorded after a tier determination does not change that determination or its invoice. Invoices are not recalculated (D-034, D-155). It counts for later allocations if its `effective_at` is inside their window.

## 5. Reversals and corrections

The approved documents give `Refunded` no automated effect and exclude refunds from the platform MVP (D-031). So today nothing can reduce credited volume. Two cases still need a rule:

| Case | Proposed handling |
|---|---|
| A payment confirmation is found wrong and withdrawn by an authorized financial correction | `contract-service` emits a reversal fact; the ledger appends a `reversal` row with the negative amount, `effective_at` = the correction time. It lowers volume for later allocations only. Past determinations and invoices stay. |
| An invoice is corrected (amount or FX) before settlement | No ledger effect: nothing was credited yet. The credit, when it comes, uses the allocation amount under D-028, not the fee amount. |
| An invoice is corrected after settlement | Volume is the allocation amount, which a fee correction does not change. No entry. If the allocation amount itself is corrected, a `reversal` of the old amount and a `credit` of the new one are appended. |
| An opportunity leaves `Closed, allocated` | Not possible under `state-machines.md`; no rule needed. |

No row is ever edited or deleted. Whether a withdrawn confirmation exists as a process at all is an owner decision (§7 item 4); without one, the ledger only ever grows.

## 6. Auditability and failure behaviour

- Every entry names the events it rests on, and every tier determination names the entries it counted. A fee can be re-derived from stored rows alone.
- The ledger and the determination are written in the same transaction as the facts and the invoice they belong to.
- A read-only reconciliation compares credited entries with settled invoices of `Closed, allocated` opportunities and reports any difference. It corrects nothing by itself.
- The party's dashboard shows the current tier (D-029) from the same sum, with the window used.
- Financial audit records follow `audit-log.md`: actor `system`, target, outcome and the inputs above.
- If `payment.confirmed` or the closure event is delayed, credit is delayed; nothing is estimated. If the ledger cannot be read at allocation time, the allocation is held.

## 7. Owner decisions needed

1. **Window form:** `X` × 24 hours ending at allocation creation (proposed), or whole `Asia/Tehran` calendar days.
2. **Counting instant:** `max(closed_allocated_at, settled_at)` (proposed), or one of the two.
3. **Roles:** is a party's volume one total across its organizer and participant activity, or one total per role? D-028 says the two sides of one allocation are independent and D-041 gives both sides one schedule; neither says whether one party's two roles add up.
4. **Reversal process:** whether an authorized withdrawal of a payment confirmation exists, who may do it and with which permission. No permission is proposed here.
5. **History before the ledger:** whether allocations settled before the ledger exists are backfilled from stored invoices and confirmations (a one-time, reviewed import) or volume starts at zero.
6. **Commercial values:** the window, the bracket bounds and the rates to publish. D-046 and D-047 document defaults; the owner stated on 2026-12-24 that the rates discussed are not approved commercial values, so none is seeded.
7. **Non-IRR volume:** no action now (IRR only, D-158). When another currency is enabled, the fee FX rate of the opportunity is the conversion rate under D-028; its quotation units must be verified first.

## 8. Dependencies

| Dependency | Owner | State |
|---|---|---|
| `payment.confirmed` with the confirmation time | `contract-service` | The event is documented (D-110). The confirmation workflow is not finished; the time field must be part of the payload. |
| `Closed, allocated` event consumed by `competition-service` | Agent2 | Event exists; the consumer does not. |
| Reversal fact | `contract-service` | Does not exist; depends on §7 item 4. |
| Data-model amendment for `party_volume_entry` and the stored determination | Agent2, owner approval | Not written; needs a decision id. |

## 9. What this proposal does not do

It selects no tariff model, changes no approved rule, and adds no permission. It does not let Tiered be published without its schedule, and it does not let Fixed stand in for an incomplete Tiered configuration.
