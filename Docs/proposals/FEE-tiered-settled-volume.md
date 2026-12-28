# Settled-volume source for Tiered fees — approved rules and implementation specification

- **Status:** RULES APPROVED by the owner on 2026-12-24 (instruction "Approved Tiered Fee Rules and Configuration Release"), recorded as D-166 to D-170. **Implemented in source on the branch `feature/tiered-settled-volume-ledger` (§10); not merged, not deployed, not active.** Tiered stays inactive until every dependency in §8 is satisfied: without an approved historical import the ledger is incomplete and an allocation whose bound model is Tiered is held. Fixed is never used in its place.
- **Owner of this document:** Agent2 (marketplace and configuration). Payment confirmation belongs to `contract-service`.
- **Governing decisions:** D-005, D-016, D-027, D-028, D-029, D-034, D-041, D-046, D-063, D-109, D-110, D-155, D-158, D-159, D-162, D-166 to D-170.

## 1. Why a source is needed

Decision D-159 made the Tiered window and schedule configurable. A Tiered fee still cannot be calculated, because no component records a party's settled volume. Today an allocation whose bound model is Tiered is held with `tiered_tariff_inputs_unavailable`, and Fixed is never used in its place. This document specifies the missing source. Until it is built, that hold stays.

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

## 3. The source

**One append-only ledger in `competition-service`.** It already owns allocations and invoices, and it already consumes `payment.confirmed`. No other service calculates fees. The ledger is derived only from facts that their owners have confirmed; it is not a second record of payments.

### 3.1 Ledger entry

`party_volume_entry` (append-only; a trigger refuses UPDATE and DELETE):

| Field | Meaning |
|---|---|
| `entry_id` | UUID |
| `trading_party_id` | the stable, verified trading-party identity that is credited (D-167). Never a login account, username, email or representative |
| `side` | `organizer` or `participant`: the role in this allocation, kept as evidence. Both roles of one trading party add to one total |
| `allocation_id`, `invoice_id`, `opportunity_id` | the facts the entry rests on |
| `entry_type` | `credit`, `reversal` or `import` (§5, §5A) |
| `reverses_entry_id` | for a reversal: the credit it withdraws; unique, so a credit is reversed at most once |
| `amount_irr` | whole IRR, exact; negative for a reversal |
| `transaction_amount`, `transaction_currency`, `fx_rate`, `fx_fixing_id` | how `amount_irr` was derived; for IRR the rate is 1 |
| `closed_allocated_at` | when the opportunity reached `Closed, allocated` |
| `settled_at` | the confirmation time stated by `contract-service` |
| `qualified_at` | the qualification instant: the later of the two times above (§4.1) |
| `source_event_ids` | the event ids of the two facts |
| `recorded_at` | when the row was written; decides the first day on which the entry counts (§4.3) |

One `credit` per (`trading_party_id`, `allocation_id`), enforced by a unique index, so a repeated or out-of-order event creates nothing. The two liable parties of an allocation are credited independently: each needs its own settled invoice.

### 3.2 How an entry is created

1. `payment.confirmed` for an invoice arrives (already consumed to mark the invoice settled).
2. The opportunity's `Closed, allocated` event arrives (to be consumed; the event exists in `opportunity-service`).
3. When both are true for a party's invoice of an allocation, one `credit` row is written in the transaction that records the later of the two.
4. A partial payment, an allocation without closure, or a payment that is not confirmed under authorized confirmation writes nothing.

The order of the two events does not matter. Until both hold, nothing is credited. A cancelled or never-finalized allocation never produces an entry.

### 3.3 Tier determination

When an allocation is created (first allocation or reserve replacement), for each liable party:

1. Take the window `X` and the schedule from the fee conditions bound to the opportunity (D-155).
2. Sum `amount_irr` of that trading party's entries, organizer and participant roles together, that count for the allocation's day under §4.2 and §4.3.
3. Find the tier: the first tier whose upper bound is not below the sum; the last tier otherwise.
4. Fee = the whole fee basis of the new allocation × that one tier's percentage, exact decimal arithmetic, rounded to whole IRR as the Fixed model does today. Brackets are not marginal: no part of the basis is charged at another tier's rate (D-170).
5. Store the determination with the invoice: window start and end, sum, tier index, percentage, the ids (or a hash of the ids) of the entries counted, and the configuration version of the bound conditions.

A trading party whose ledger is complete and holds no counted entry has volume 0 and falls in the first tier. A missing, unreadable or incomplete ledger is not a zero history (D-169): it keeps the hold, as do incomplete bound Tiered conditions and an unavailable trading-party identity. No rate is assumed.

## 4. Time rules (D-166)

### 4.1 Qualification instant

`qualified_at = max(closed_allocated_at, settled_at)`. `settled_at` is the confirmation time recorded by `contract-service`, not the time the event was processed. A confirmation is final when `contract-service` has recorded it (D-110).

### 4.2 Calendar window

Days are calendar days of `Asia/Tehran`. Every stored time is a UTC instant; day boundaries are computed from the time-zone rules, never from a fixed offset.

For an allocation created at instant `t`, let `D` be the Tehran calendar date of `t` and `X` the window length bound to the opportunity (D-155; default 30, D-166).

- Window start: `00:00:00.000` Tehran on the date `D − X` — **inclusive**.
- Window end: `00:00:00.000` Tehran on the date `D` — **exclusive**.
- The window is therefore the `X` complete days before `D`. The current day `D` is never counted, however late in the day `t` is.

| Case (X = 30, D = the allocation's Tehran date) | Counts? |
|---|---|
| `qualified_at` = 00:00:00.000 on `D − 30` | Yes (start is inclusive) |
| `qualified_at` = 23:59:59.999 on `D − 31` | No |
| `qualified_at` = 23:59:59.999 on `D − 1` | Yes |
| `qualified_at` = 00:00:00.000 on `D` | No (end is exclusive) |
| Two allocations of one party at 00:00:00.000 and 23:59:59.999 on `D` | Same window, same sum, same tier |
| Allocation at 23:59:59.999 on `D` and at 00:00:00.000 on `D + 1` | The second uses the window moved by one day |

A party's tier can change only at Tehran midnight.

### 4.3 Midnight cutoff and late events

The volume of day `D` is fixed at the start of `D`. An entry counts for an allocation of day `D` only if **both** hold:

1. its `qualified_at` is inside the window of §4.2, and
2. its `recorded_at` is before 00:00:00.000 Tehran on `D`.

So a fact that qualified yesterday but is processed today (a delayed event, a consumer that was down, an import, a correction) does not move anybody's tier during today. It counts from tomorrow, if its `qualified_at` is still inside tomorrow's window. The delay is visible: reconciliation (§6) reports entries whose `recorded_at` falls on a later Tehran day than their `qualified_at`.

A tier determination, once stored with its invoice, is never recalculated (D-034, D-155).

## 5. Financial corrections (D-168)

Only the singleton Super Admin may withdraw or correct an erroneous payment confirmation. The authority is not delegable and adds no permission key: the command checks that the caller is the current singleton Super Admin, authenticated under the operator-token contract of the Admin operator lifecycle, and refuses everybody else.

The correction command requires: the authenticated Super Admin identity; a mandatory reason; supporting evidence; the original confirmation reference and the ledger entry reference; an idempotency key. It is single use (replay refused) and produces an immutable correction record holding the before and after values, the time and the actor.

| Rule | Behaviour |
|---|---|
| Form | An appended `reversal` row linked to the credit by `reverses_entry_id`; a corrected amount is a reversal plus a new credit. No row is edited or deleted |
| Uniqueness | One reversal per credit (unique index); a repeated command returns the first result |
| Window membership | A reversal is counted in a determination only when the credit it withdraws is counted in the same determination. A reversal of a credit that is outside the window subtracts nothing |
| No negative total | Follows from the rule above and is also checked: a sum below zero stops the determination and holds the allocation |
| Prospective only | A reversal follows §4.3: it counts from the Tehran day after it is recorded. Earlier determinations and invoices are never recalculated |
| Historical approvals | A valid historical approval or confirmation stays valid evidence (D-162); the correction is a new record, not an edit of the old one |

Refunds stay outside the platform MVP (D-031); the `Refunded` label keeps no automated effect.

## 5A. Historical data (D-169)

Verifiable settled volume from before the ledger is imported from authoritative allocations, invoices and payment confirmations.

1. Read-only reconciliation of the three sources.
2. A dry-run report: rows to import, rows refused and why, totals per trading party, duplicates found.
3. Explicit owner approval of that report before any live import.
4. An idempotent import: `import` entries carry their source references; the unique index of §3.1 makes a second run write nothing.
5. Synthetic and test records are excluded and listed in the report.
6. Every imported row names its sources.

Until the import is complete for a trading party, its ledger is incomplete and Tiered allocations for it are held. An absent history is never read as zero.

## 6. Auditability, consistency and failure behaviour

- Every entry names the facts it rests on; every tier determination stores the window start and end, the cutoff, the sum, the tier, the percentage, the entries counted and the configuration version of the bound conditions. A fee can be re-derived from stored rows alone.
- Entries are written in the transaction that records the later of the two facts; the determination is written in the transaction that creates the allocation and its invoices (D-109).
- Duplicate events create nothing (unique index). Out-of-order events are handled by §3.2. Concurrent settlement and allocation cannot disagree: an entry recorded today never counts today (§4.3).
- A consumer that fails keeps its position and resumes; credit is delayed, never estimated.
- A read-only reconciliation compares credited entries with settled invoices of `Closed, allocated` opportunities and reports differences and late entries. It corrects nothing.
- The ledger reports completeness per trading party; an incomplete or unreadable ledger holds the allocation.
- The party's dashboard shows the current tier (D-029) from the same sum, with the window used.
- Financial audit records follow `audit-log.md`.

## 7. Decided and remaining

| Item | Decision |
|---|---|
| Window form | Complete `Asia/Tehran` calendar days, current day excluded; default 30; configurable; bound at publication (D-166) |
| Counting instant | The later of `Closed, allocated` and full settlement of the party's own invoice (D-167) |
| Roles | One total per stable, verified trading-party identity, organizer and participant together (D-167) |
| Corrections | Singleton Super Admin only, not delegable, append-only, prospective (D-168) |
| History | Verified backfill with dry run and explicit approval before a live import (D-169) |
| Commercial values | Initial defaults: 30 days and the four-tier schedule, as draft values only (D-166, D-170). They are published only through maker-checker |
| Non-IRR volume | Disabled. **Tracked mandatory dependency:** when the approved FX infrastructure is operational, non-IRR volume is converted with the opportunity's fixed fee FX rate (D-028, D-016); the quotation units must be verified first. This requirement stays in the backlog |

Still open:

1. **Confirmation of the trading-party identity.** The ledger is keyed by the party id that `identity-service` already supplies: the organizer's party id in `opportunity.published` and the participant's party id in the identity participation context. Every representative of a party carries that same id, and no identity is derived, merged or guessed in `competition-service`. **The identity owner (Agent1) reported on 2026-12-24 that it cannot confirm this:** the participation-context contract is still a draft and no live party id is supplied; a legal-entity registration creates a new organization id and the company national id is not unique, so two separately registered representatives would give one company two ids and split its volume; nothing defines what happens to an individual's volume when an account is closed and reopened. An owner-approved rule for one trading party per company, and the identity contract itself, are required. The identity owner has since proposed that contract (draft PR #45, reported under D-172): the party id is generated by `identity-service` and is no organization or account id; ids recorded before it need an alias to the party id, which is not authorized yet (`FEE-settlement-integration.md` §A). **Tiered must not be activated before that.** Marketplace eligibility is not bypassed.
2. **The `payment.confirmed` payload.** The consumer is built against a DRAFT contract (§10.2). `contract-service` owns the final payload; the confirmation time and the full-settlement statement must be part of it.
3. **The invoice after a withdrawn confirmation.** No approved rule moves an invoice out of `settled` when its confirmation is withdrawn. The correction therefore changes the ledger only and leaves the invoice row as it is; the withdrawal is recorded and emitted as `fee.payment_confirmation_withdrawn`. Whether the invoice returns to an unpaid state, and what that does to debt, is an owner decision.
4. **A confirmation dated in the future.** A `confirmed_at` later than the processing time is recorded as stated. Whether such an event must be refused is not decided.

## 8. Dependencies

| Dependency | Owner | State |
|---|---|---|
| `payment.confirmed` with the confirmation id, the confirmation time and the full-settlement statement | `contract-service` | The event is documented (D-110). The confirmation workflow is not finished. The consumer exists against a DRAFT payload (§10.2); nothing produces the event yet |
| Closing time of a competition | Agent2 | Built: `competition_opportunity.closed_allocated_at` is written by the transaction that decides `Closed, allocated` |
| Stable, verified trading-party identity | identity (Agent1) | The party id supplied by identity is used as it is, never derived from or compared with an organization or account id. Its confirmation as the stable trading-party identity is open (§7 item 1); the prerequisite `trading_party_identity_confirmed` is not recorded |
| Correction command and its Super Admin check | Agent2 (ledger, Admin route), Agent1 (operator-token contract, Super Admin lifecycle) | Built with the service bearer and the Admin session check. Today the authority header can be stated by any holder of the marketplace service secret, so **the route must not be deployed in this form**. After PR #42 merges: the service requires the `super_admin` realm role from the verified operator token, takes the operator from its `sub`, consumes the token once, and ignores the header; the Admin backend keeps its singleton check before the token exchange. Merge order: #40, #42, then this change |
| Approved historical import | Owner | Tooling built (dry run, report hash, exclusions). **No import has been run anywhere.** A live import needs the owner's explicit approval of one dry-run report |
| Data-model amendment | Agent2 | Written: `Docs/data-models.md` §4.14, migration `V9` of `competition-service` |
| FX infrastructure for non-IRR volume | fee and FX work | Not operational; tracked. Non-IRR volume is not calculated |

## 9. What this document does not do

It selects no tariff model and adds no permission. The defaults do not publish themselves. Tiered cannot be published without its schedule, and Fixed never stands in for an incomplete Tiered configuration.

## 10. Implementation (branch `feature/tiered-settled-volume-ledger`)

### 10.1 Where each rule lives

| Rule | Implementation (`services/competition-service`) |
|---|---|
| Calendar window, Tehran boundaries, cutoff, tier selection (D-166, D-170) | `src/domain/tiered.ts`: pure functions on exact fractions. Day boundaries come from the `Asia/Tehran` zone rules, not from a fixed offset |
| Append-only ledger, qualification, aggregation (D-167) | `flyway/sql/V9__settled_volume_ledger.sql`, `src/competition/volume-ledger.ts`. One credit per liable party and allocation, written when both conditions hold, in the transaction that makes the second one true |
| Daily tier determination and evidence (D-029, D-166) | `party_tier_determination`: one row per party, Tehran day and bound configuration version; every Tiered invoice names its row |
| Correction (D-168) | The ledger function `withdrawPaymentConfirmation` is built and tested. **The command is closed:** `POST /internal/marketplace/fees/payment-confirmations/withdraw` and the reconciliation read answer `503 FINANCIAL_COMMAND_DISABLED` to every request, and the Admin route `POST /api/finance/payment-confirmations/withdraw` checks the singleton Super Admin session and answers the same without calling the service. No caller-stated authority header exists. It opens with the operator token of D-161 and the owner's approval of the workflow (`FEE-settlement-integration.md` §C) |
| Reconciliation and historical import (D-169) | `src/tools/volume-ledger.ts`: `reconcile`, `plan` (dry run), `import --approved-report-sha256 … --approval-reference …`; `GET /internal/marketplace/fees/volume-ledger/reconciliation` |

### 10.2 `payment.confirmed` — DRAFT consumer contract

A credit needs all of the following in the payload. Anything else is ignored.

| Field | Meaning |
|---|---|
| `invoice_id` | The fee invoice in `PG-competition` (D-110) |
| `payment_confirmation_id` | The confirmation in `PG-contract`; the idempotency identity of the fact |
| `confirmed_at` | The confirmation time recorded by `contract-service`. Never the processing time of the consumer |
| `fully_settled` | `true` only when the invoice is fully settled under that confirmation. Any other value writes nothing |

A repeated event writes nothing. A second confirmation of an invoice that already has one is refused and reported as `fee.settlement_conflict`. An event for an invoice that is not known yet is retried.

The optional fields `allocation_id`, `trading_party_id`, `amount`, `currency` and `paid_at` are checked against the invoice when present and refuse the event when they disagree. The full proposed contract, with the owner of every field, is `FEE-settlement-integration.md` §B. A confirmation dated after the service clock is handed back and evaluated again, reported once as `fee.settlement_deferred` (D-174, TD-025; §D of that document). No producer of this event exists; the consumer has run only against events built by tests.

### 10.3 Consistency

- Payment confirmation, closing and correction of one competition take the competition lock first, so whichever commits second sees the other and exactly one credit is written.
- Ledger writes and tier determinations of one party take a party lock. A row is never recorded earlier than a determination of that party that could not see it; it then counts from the next Tehran day.
- A tier determination is refused, and the allocation held, when the history is not approved (`tiered_ledger_history_incomplete`), when the trading-party identity is not confirmed (`tiered_trading_party_identity_unconfirmed`), when a settled and closed invoice of the party has no ledger row (`tiered_ledger_incomplete`), or when the bound window or schedule is unusable (`tariff_configuration_unavailable`). The earlier hold `tiered_tariff_inputs_unavailable` is no longer produced.

### 10.4 Events emitted

`fee.volume_credited`, `fee.payment_confirmation_withdrawn`, `fee.settlement_conflict`, `fee.settlement_rejected`, `fee.settlement_deferred`. `fee.invoice_issued` of a Tiered invoice also carries `tier_determination_id`, `tier_index` and `settled_volume_irr`.

### 10.5 Activation

Nothing here activates Tiered. It becomes usable only when all of these are true: a Tiered configuration is published through maker-checker; the identity owner confirms the trading-party identity; `contract-service` produces `payment.confirmed` with the final payload; the owner approves a dry-run report and the import marks the history complete.

