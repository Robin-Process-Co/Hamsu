# Report figures (KPI definitions)

**Status:** DRAFT for the owner's review (Decision D-312, OD-078). No figure here is final, and no report, export or dashboard is built from this document until it is approved.

**Owner of this document:** the marketplace and financial sections (2 to 7) are drafted by the owner of `opportunity-service`, `competition-service` and `contract-service`. Section 8 is written by the owner of `notification-service`. Section 1 names the figures the owner asked for and is completed by the owner of identity.

## 0. Rules for every figure

1. **Source.** A figure is counted from the primary records of the service that owns them, never from a notification, a log line or a screen. Notification records are the source only for figures about the messages themselves (P-04, P-05).
2. **Period.** Every figure has a period with a start and an end. A day is the calendar day in `Asia/Tehran`. The time a record is counted by is named in its definition.
3. **Money.** Amounts are exact decimals and are never summed across currencies: one line per currency. Fees are in IRR.
4. **Quantities.** A quantity is summed only within one unit; a report over several units shows one line per unit.
5. **No identity.** A report figure is an aggregate. It shows no person, company, alias, offer price of one participant or document. Access to a report gives no access to identity records or to the audit log.
6. **Small groups.** A breakdown that would show fewer than five parties in a group is shown as "fewer than 5". *To confirm: the threshold.*
7. **State of the platform.** Financial switches are closed on every environment today. Until they open, sections 4 to 7 are zero or are counted from synthetic test data, and a report says which.
8. **Corrections.** Financial records are append-only. A figure for a past period can change when a later correction refers to it; a report shows the time it was computed.

Each figure below has: an identifier, the name proposed for the screen, the definition, and the record it is counted from.

## 1. Users and verification

To be completed by the owner of `identity-service`. Figures asked for:

| Id | Name | Definition (draft) |
|---|---|---|
| U-01 | New accounts | Accounts registered in the period |
| U-02 | Verified persons | Persons whose identity verification was approved in the period |
| U-03 | Verified companies | Companies whose last required approval was given in the period |
| U-04 | Verification cases waiting | Cases in a review queue at the end of the period, by queue |
| U-05 | Time to decision | Median and 90th percentile from submission to decision, for decisions in the period |
| U-06 | Rejections and returns | Cases rejected or returned in the period, by reason code |
| U-07 | Restricted parties | Parties with an identity restriction at the end of the period, by cause |

## 2. Opportunities and competitions

Counted from `opportunity`, `opportunity_state_history`, `opportunity_cancellation` and `publication_quota_use` (`opportunity-service`), and `competition_opportunity` (`competition-service`).

| Id | Name | Definition | Counted by |
|---|---|---|---|
| O-01 | Opportunities submitted | Opportunities that entered `Pending approval` in the period; a resubmission after a rejection counts again | time of the state change |
| O-02 | Opportunities approved | Opportunities that entered `Published` in the period, excluding automatic remainders | time of the state change |
| O-03 | Opportunities rejected | Rejections in the period, by reason | time of the rejection |
| O-04 | Time to approval | Median and 90th percentile from submission to publication, for O-02 | — |
| O-05 | Competitions started | Opportunities that entered `Active` in the period, by mode (auction, tender) | activation time |
| O-06 | Competitions ended with winners | Competitions whose closure selected at least one allocation, in the period | end time |
| O-07 | Competitions ended without winners | Competitions closed without a winner in the period, by closure reason | end time |
| O-08 | Cancelled opportunities | Cancellations in the period, by cause (`organizer`, `platform_failure`, `platform_maintenance`, `verification_error`, `identity_revocation`, `passport_expiry`, `other`) | cancellation time |
| O-09 | Automatic remainders | Remainder opportunities published in the period, and remainders not published, by reason | publication or refusal time |
| O-10 | Offered volume | Sum of the quantity cap of O-05, by unit and by category | activation time |
| O-11 | Category performance | O-05, O-06, O-07 and S-05 by catalog category | — |
| O-12 | Paused competitions | Competitions frozen in the period, and of those: resumed, cancelled at the end | freeze time |

## 3. Offers and allocations

Counted from `offer`, `offer_version`, `offer_submission_rejection`, `allocation` and `competition_closure_record` (`competition-service`).

| Id | Name | Definition | Counted by |
|---|---|---|---|
| S-01 | Participants with an offer | Distinct parties with at least one accepted offer version in the period | submission time |
| S-02 | Accepted offer versions | Offer versions accepted in the period (first offers and revisions separately) | submission time |
| S-03 | Refused submissions | Refused submissions in the period, by reason code | submission time |
| S-04 | Offers per competition | Median number of active offers at the end, for competitions of O-06 and O-07 | end time |
| S-05 | Allocated quantity | Sum of the accepted quantity of allocations created in the period, by unit | selection time |
| S-06 | Allocation outcomes | Allocations created in the period by their present status: established, waiting for confirmation, released, superseded | selection time |
| S-07 | Reserve invitations | Allocations created as a reserve invitation in the period, and of those: established | selection time |
| S-08 | Automatic bidding use | Share of S-01 with an automatic bidding instruction, and instructions ended by reaching their limit | — |
| S-09 | Withdrawn and invalidated offers | Offers withdrawn by the participant and offers invalidated by an administrator, in the period | exit time |

## 4. Transactions

A transaction exists only from the mutual disclosure of D-291. Counted from `result_confirmation`, `result_confirmation_set` and `allocation` (`competition-service`) and `allocation_transaction` (`contract-service`).

| Id | Name | Definition | Counted by |
|---|---|---|---|
| T-01 | Established transactions | Allocations established in the period | establishment time |
| T-02 | Established value | Sum of price times quantity of T-01, by transaction currency | establishment time |
| T-03 | Confirmation rate | Of the allocations whose confirmation window ended in the period: established, lapsed by the winner, lapsed by the organizer, lapsed by both, closed after review | end of the window |
| T-04 | Time to establishment | Median and 90th percentile from the announcement to establishment, for T-01 | — |
| T-05 | Cases in review | Allocations referred for review at the end of the period, and their age | — |
| T-06 | Extensions and disruptions | Windows extended in the period: by a reviewer, and by a validated disruption (with the minutes added) | time of the extension |
| T-07 | Held for identity | Allocations whose disclosure is suspended for an identity restriction at the end of the period | — |

## 5. Fees

Counted from `invoice`, `invoice_settlement` and `invoice_status_transition` (`competition-service`). An invoice exists from establishment (owner decision on OD-104).

| Id | Name | Definition | Counted by |
|---|---|---|---|
| F-01 | Fees calculated | Sum of the fee amount of invoices issued in the period, by liable side (organizer, winning participant) and tariff model | issue time |
| F-02 | Fees collected | Sum of the amounts of payment confirmations made in the period that are still valid | confirmation time |
| F-03 | Collection rate | F-02 for invoices of a period divided by F-01 of the same period | — |
| F-04 | Corrections | Payment confirmations withdrawn in the period, count and amount | withdrawal time |
| F-05 | Tier distribution | Parties by tariff tier at the end of the period (Tiered only; not shown while Tiered is inactive) | — |

## 6. Debts

Counted from `fee_debt` and `fee_debt_revision` (`competition-service`). "Outstanding" is recorded and not settled; "overdue" is unpaid after its 72-hour period (D-289).

| Id | Name | Definition | Counted by |
|---|---|---|---|
| DB-01 | Outstanding debt | Sum and count of debts not settled at the end of the period | — |
| DB-02 | Overdue debt | Sum and count of debts overdue at the end of the period | — |
| DB-03 | Debt age | Overdue debts by age: up to 7 days, 8 to 30, more than 30. *To confirm: the bands.* | — |
| DB-04 | Restricted for debt | Parties barred from new activity by an overdue debt at the end of the period | — |
| DB-05 | Settled in time | Share of debts that became due in the period and were settled inside their payment period | due time |

## 7. Receipts

Counted from `payment_receipt` and `payment_receipt_review` (`contract-service`).

| Id | Name | Definition | Counted by |
|---|---|---|---|
| R-01 | Receipts submitted | Receipts uploaded in the period | upload time |
| R-02 | Receipts waiting | Receipts in `uploaded` or `under_review` at the end of the period, and the age of the oldest | — |
| R-03 | Review outcomes | Reviews in the period: accepted for confirmation, rejected by standard reason | review time |
| R-04 | Time to review | Median and 90th percentile from upload to the first review outcome | — |
| R-05 | Repeated references | Receipts in the period whose payment reference was seen before | upload time |

## 8. Support and operations

Written by the owner of `notification-service`. Counted from `customer_ticket`, `customer_ticket_message`, `customer_ticket_history`, `support_escalation`, `notification_record`, `delivery_attempt` and `sms_access_code_send` (`notification-service`).

| Id | Name | Definition | Counted by |
|---|---|---|---|
| P-01 | Tickets opened and closed | Tickets created, and tickets closed, in the period, by priority and category; a reopening is counted separately | creation time, closing time |
| P-02 | Response in time | Share of tickets whose first operator reply came no later than their first-response deadline, of tickets whose deadline fell in the period; a ticket without a deadline (no published policy) is left out and counted apart | first-response deadline |
| P-03 | Tickets waiting | Tickets not closed at the end of the period, by status, priority and age since creation: up to 1 day, 2 to 7, more than 7. *To confirm: the bands.* | — |
| P-04 | Messages sent and failed | Notification records of the period by channel and template: delivered, accepted by the provider without a delivery report, failed, unknown, cancelled. Failure rate = failed / (all except cancelled). "Accepted" is never counted as delivered | creation time of the record |
| P-05 | Verification code messages | SMS code sends by outcome: accepted, refused, unavailable, unknown. No code value and no number | send time |
| P-05b | Code results | Codes confirmed, expired and refused for attempts: counted by the service that verifies the code (identity, competition), not by the sender; its owner completes this | check time |
| P-06 | Maintenance and disruptions | Maintenance windows and validated disruptions with their minutes: owned by the platform and by `competition-service`; not recorded in `notification-service` | start time |
| P-07 | Events waiting or refused | Outbox messages unpublished and dead-letter messages at the end of the period, per service and queue: owned by the platform | — |

## 9. Questions for the owner

1. Which periods are needed: day, week (starting Saturday), Solar Hijri month, custom range?
2. Who may see which section? Proposal: sections 2 to 4 with a marketplace report permission, 5 to 7 with a financial one, 1 and 8 with their own; no report permission is created or granted by this document.
3. Is the threshold of rule 6 (fewer than five parties) acceptable, and are the debt age bands of DB-03?
4. Should an organizer or a participant see any of these figures for their own activity, or are they administrative only?
5. How fresh must a figure be: computed on request, or once a day?
6. Which figures must be in the PDF and Excel exports?

## 10. What exists today

No report route, export or dashboard for these figures is built. The records named in sections 2 to 7 exist; the records of O-12, T-05 and T-06 are being built with the freeze and the confirmation review. The identifiers in this document (`O-`, `S-`, `T-`, `F-`, `DB-`, `R-`, `U-`, `P-`) are report identifiers, not decision numbers.
