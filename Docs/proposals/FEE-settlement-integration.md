# Settled-volume ledger — integration proposals

**Status: PROPOSED. Nothing in this document is an approved decision.** It prepares four matters for the owner: the trading-party identity the ledger needs, the `payment.confirmed` contract, the financial correction workflow, and future-dated payment confirmations. Each part ends with the decisions it needs. Decisions D-166 to D-170 and `FEE-tiered-settled-volume.md` stay the approved baseline.

Owners: identity resolution — `identity-service` (Agent1). Payment confirmation — `contract-service` (D-063, D-110); **no implementer is assigned to it at present**. Ledger, invoices and tier determination — `competition-service` (Agent2).

State of the code on `feature/tiered-settled-volume-ledger`: the ledger is built and tested, and stays unusable for fees. No tier is determined until two prerequisites are recorded (§A.5, D-169), the correction command refuses every request (§C.1), and no component produces `payment.confirmed`.

---

## A. Stable trading-party identity

### A.1 What the ledger needs

Decision D-167 aggregates settled volume per stable, verified trading party, across roles. The ledger therefore needs one identifier with these properties:

| Property | Reason |
|---|---|
| One identifier per verified legal entity or verified natural person, for its whole life | Otherwise one party's volume is split and its tier is too low — or, after a merge, too high |
| Independent of user accounts, authorized representatives and organization memberships | Several representatives act for one company (D-167) |
| The same in the organizer and the participant role | Volume is aggregated across roles |
| Unchanged by repeated registration attempts of the same entity | A second registration must resolve to the existing party, not create one |
| Never reassigned to another entity | A ledger row is permanent |

### A.2 What exists today (reported by the identity owner on 2026-12-24; not verified by Agent2)

- The participation-context contract is a draft; no live party id is supplied to the marketplace services.
- Each legal-entity registration inserts a new organization with a new id. The company national id has no uniqueness rule. Two representatives who register separately give one company two ids.
- For a natural person the party is the user account; the national id is unique across accounts. Nothing defines what happens to the volume when an account is closed and a new one opened.

The ledger records the party id that `identity-service` supplies on the invoice (`liable_party_id`). It derives nothing.

### A.3 Proposed contract (for the identity owner to specify and the owner to approve)

**Update 2026-12-24 (reported by the identity owner; not verified by Agent2):** the identity contract is `Docs/proposals/trading-party-identity.md` on `feature/trading-party-identity` (draft PR #45), which the identity owner reports as recording an owner decision under D-172: a company party is established when its KYB is approved with a passed registry answer, a person party when the individual KYC is approved; the party id is unique, permanent and opaque, and the ledger aggregates by it only. That document is the authority for A-1 and A-2 once merged; this part then only states the ledger's needs. A-3 stays open (automatic merging is forbidden) and the return of a closed account stays open. The ledger prerequisite `trading_party_identity_confirmed` is not recorded: no real party exists, existing records are not assessed, and the participation endpoint is not reachable.

1. `identity-service` owns a **trading-party identifier**, distinct from account, representative and membership ids, and is the only component that resolves it.
2. A trading party is bound to a **verified** identifier of the entity: the company national id for a legal entity, the national id for a natural person. Which verification makes it "verified", and at which KYC or KYB state the binding happens, is the identity owner's rule to propose.
3. The participation context and `opportunity.published` carry that identifier for the organizer and for each participant. An entity without a resolved trading party is not eligible; nothing is substituted.
4. The identifier is opaque to every other service. `competition-service` stores and compares it, and never inspects names, email addresses, phone numbers or registration data.

### A.4 Duplicate handling (proposal)

| Case | Proposed handling |
|---|---|
| A second registration of an already verified entity | Resolves to the existing trading party. A new organization or membership may be created; a new trading party is not |
| Duplicates that already exist | Resolved by `identity-service` under an owner-approved procedure, with evidence. `identity-service` publishes the result: surviving identifier, superseded identifiers, effective time |
| Effect on the ledger | The ledger keeps every row as recorded. It adds an append-only alias record (superseded → surviving) taken from the identity event, and aggregates by the surviving identifier from the next Tehran day. Past tier determinations and issued invoices are not recalculated (D-028, D-029, D-168) |
| A merge that was wrong | Reversed by a further identity event; again prospective only |

`competition-service` never merges parties on its own evidence.

### A.5 Migration implications

- Invoices and ledger rows written before the contract exists carry whatever id was supplied then. Before Tiered is activated, the historical import (D-169) must map each to a trading party through `identity-service`, in its dry run, and refuse the rows it cannot map. An unmapped row is never treated as zero.
- A ledger migration adds the alias table and makes aggregation follow it. It is not written yet: its shape depends on the identity event.
- **Safeguard in the code now:** the ledger has a prerequisite `trading_party_identity_confirmed`. Until it is recorded, every Tiered determination is refused with the hold `tiered_trading_party_identity_unconfirmed`; Fixed is not substituted. No code in the service records it; how it is recorded belongs to the approved contract.

### A.6 Decisions needed

| # | Decision |
|---|---|
| A-1 | One trading party per verified legal entity and per verified natural person, as in A.1 |
| A-2 | Which verified identifier binds the party, and when |
| A-3 | The procedure and authority for merging existing duplicates |
| A-4 | Whether a merge is prospective only (proposed), consistent with D-168 |
| A-5 | What happens to a natural person's volume when an account is closed and a new one is opened |

---

## B. `payment.confirmed` — proposed contract

**DRAFT.** `contract-service` is the system of record (D-063) and owns this event; D-110 fixes only that it carries `invoice_id`. No producer exists. The consumer in `competition-service` is built against the draft below and has been exercised only with events constructed by tests. **That is not an operational integration.**

### B.1 Envelope

The standard envelope (D-065): `event_id` (unique), `event_type: "payment.confirmed"`, `schema_version`, `timestamp` (publication time), `aggregate_id`, `actor_id`, `correlation_id`, plus a proposed `causation_id` (the event or command that caused this one). `causation_id` is not part of the envelope today; adding it is a shared-contract change.

### B.2 Payload and ownership of every field

| Field | Type | Authoritative owner | Use by the ledger |
|---|---|---|---|
| `invoice_id` | UUID | `competition-service` issued it; `contract-service` echoes it (D-110) | Identifies the invoice. Unknown → retried |
| `payment_confirmation_id` | string | `contract-service` | Idempotency identity of the fact |
| `allocation_id` | UUID | `competition-service` issued it; echoed | Must equal the invoice's allocation, else refused |
| `trading_party_id` | opaque | `identity-service`; echoed | Must equal the invoice's liable party, else refused |
| `amount` | decimal string | `contract-service`: the amount confirmed as settled | Must equal the invoice's fee amount exactly, else refused |
| `currency` | string | `contract-service` | Must equal the invoice's currency, else refused |
| `paid_at` | time | `contract-service`: when the money was paid | Evidence only. Never decides a window |
| `confirmed_at` | time | `contract-service`: when the confirmation was authorized (D-005) | The settlement time of D-167 |
| `fully_settled` | boolean | `contract-service` | Only `true` can credit volume |

Echoed fields are checks, not sources: the ledger takes the allocation, the party, the fee and the basis from its own invoice. The credited volume is the allocation's transaction amount, never the fee paid. Amounts are decimal strings and are compared exactly.

### B.3 Publication and consumption

- **Producer:** `contract-service` writes the confirmation and the outbox row in one transaction (D-065). At most one successful confirmation per invoice (D-110).
- **Consumer:** idempotent on `payment_confirmation_id`. The settlement row, the invoice status and the ledger credit are written in one transaction, under the competition lock that the closing transaction also takes.

| Situation | Behaviour (implemented, tested with constructed events) |
|---|---|
| Duplicate delivery | Nothing is written |
| Event before its invoice is known | Not acknowledged; retried |
| Settlement before `Closed, allocated` | Settlement recorded; the credit is written by the closing transaction |
| Settlement and closing at the same time | One lock order; exactly one credit |
| Delayed delivery | Qualifies at `confirmed_at`; counts from the Tehran day after it was recorded if the day was already determined (D-166) |
| Consumer restart | The event is redelivered and is idempotent |
| A second confirmation for an invoice, or a statement that disagrees with the invoice | Refused; `fee.settlement_conflict` with the reason; nothing written |
| Partial payment (`fully_settled` not `true`) | Nothing written |
| A lost event | Not detectable from this side alone: see B.4 |

### B.4 Reconciliation

The ledger's reconciliation compares settled invoices with credits inside `competition-service`. It cannot see a confirmation that `contract-service` holds and never delivered. A complete reconciliation needs a read of confirmations by period from `contract-service`; that interface does not exist and is the producer's to define.

### B.5 Decisions and work needed

| # | Item |
|---|---|
| B-1 | An implementer for `contract-service` payment confirmation, and the final payload |
| B-2 | Whether `causation_id` joins the shared envelope |
| B-3 | The reconciliation read from `contract-service` |
| B-4 | Whether `amount` means the fee settled under this confirmation (assumed here) |

---

## C. Financial correction workflow (D-168)

### C.1 State today

The command is **closed**. `POST /internal/marketplace/fees/payment-confirmations/withdraw` and the reconciliation read refuse every request with `503 FINANCIAL_COMMAND_DISABLED`; the Admin route checks the session and then answers the same without calling the service. No header stated by a caller is read as an authority. The ledger function behind the command is built and tested directly.

### C.2 Open point: where the correction starts

`contract-service` is the system of record of the confirmation. A correction that changes only the ledger would leave the record of origin saying "confirmed".

| Option | Flow | Consequence |
|---|---|---|
| **1 (proposed)** | The Super Admin withdraws the confirmation in `contract-service`. It appends a withdrawal record and publishes `payment.confirmation_withdrawn` through its outbox. `competition-service` consumes it idempotently and appends the correction and the ledger reversal | One source of truth; both services converge by the same mechanism as the confirmation. Needs the `contract-service` implementer |
| 2 | The command acts on `competition-service` (as built) and `contract-service` is corrected separately | Two commands that can disagree; not recommended |

No distributed transaction is proposed in either case. Each service commits locally and publishes through its outbox; the consumer is idempotent on the correction identity; a reconciliation lists withdrawals that one side has and the other lacks.

### C.3 Rules proposed

| Topic | Rule |
|---|---|
| Original confirmation | Kept unchanged, forever. A withdrawal is a new record that refers to it |
| Evidence | Append-only: who (operator from the verified token), when, reason, evidence reference, idempotency key, the confirmation, the invoice, the ledger row, and the state before and after |
| Ledger | A reversal row of the same amount, linked to the credit; one reversal per credit. Nothing is edited or deleted |
| Time | Prospective: counts from the Tehran day after it is recorded (D-166, D-168) |
| Expired windows | A correction of volume that has already left every window, or that fed a past determination, changes no determination, no invoice and no fee. It is still recorded |
| Duplicates | One withdrawal per confirmation; the same idempotency key with the same request replays the result, with a different request is refused |
| Reconfirmation | A new confirmation with a new id is accepted after a withdrawal and credits once, from its own qualification time |
| Invoice amounts | Never changed. Historical fees are never recalculated |
| Authorization | The singleton Super Admin only, not delegable, no Permission Catalog key. The Admin backend checks the singleton on the current session; the service requires the `super_admin` role from the verified operator token (D-161), takes the operator from its subject and consumes the token once |
| Audit | Every attempt, including refused ones, in the Admin audit log; every executed correction as an event |

### C.4 Invoice state after a withdrawal — decision needed

The invoice statuses are `issued`, `debt_posted`, `partially_paid`, `settled`, `voided`. Today a withdrawal leaves the invoice row unchanged (`settled`); only the settlement evidence shows the withdrawal.

| Option | After withdrawal the invoice is | Note |
|---|---|---|
| a | `settled`, with the withdrawal visible only in evidence (as built) | Simplest; the invoice then states something that is no longer true |
| **b (proposed)** | Back to the status it had before the confirmation (`issued` or `debt_posted`), with `settled_at` cleared and the transition recorded | The debt and eligibility consequences of an unpaid invoice return; these belong to rules outside the ledger and must be confirmed |
| c | A new status such as `settlement_withdrawn` | Changes the approved status list |

### C.5 Decisions needed

| # | Decision |
|---|---|
| C-1 | Option 1 or 2 of C.2 |
| C-2 | Invoice state after a withdrawal (C.4), and its effect on debt and eligibility |
| C-3 | Approval of the rules in C.3 |
| C-4 | Authorization to open the command, after the operator-token integration is accepted |

---

## D. Future-dated payment confirmations

### D.1 Three times

| Time | Set by | Used for |
|---|---|---|
| Payment time (`paid_at`) | `contract-service`, from the payment evidence | Evidence only |
| Confirmation time (`confirmed_at`) | `contract-service`, when the confirmation is authorized | Settlement time of D-167 |
| Publication time (envelope `timestamp`) | The publisher | Nothing in the ledger |

The ledger adds a fourth, its own: the time it recorded the fact, which decides the cutoff of D-166.

### D.2 Proposed rule (implemented as a safeguard; the business rule is not recorded as a decision)

1. A confirmation whose `confirmed_at` is later than the ledger's clock is **refused**: no settlement, no invoice status change, no volume. `fee.settlement_rejected` records it with the reason and both times.
2. The same when `paid_at` is later than the clock.
3. `paid_at` later than `confirmed_at` is contradictory and refused as a conflict. The database also refuses to store it.
4. A refused confirmation is not kept for later: it does not begin to count when its date arrives. The producer must send a correct one.
5. No tolerance for clock difference is applied. Whether a tolerance is wanted, and how large, is a decision.

Tests: `test/integration/volume-ledger.test.ts`, "future-dated confirmations (PROPOSED rule)": one millisecond after the clock, far in the future, a future payment time, payment after confirmation, the exact boundary, a later allocation proving zero volume, and an event whose publication time is in the past while its confirmation time is in the future.

### D.3 Decisions needed

| # | Decision |
|---|---|
| D-1 | Refuse future-dated confirmations (proposed) or hold them until their date |
| D-2 | A tolerance for clock difference, if any |
| D-3 | Whether `contract-service` must refuse them first, so that the ledger's refusal is only a second line |
