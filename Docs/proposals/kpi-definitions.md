# Report figures (KPI definitions)

**Status:** DRAFT for the owner's review (Decisions D-312 and D-357, OD-078). No figure here is final. Under D-357 the reporting infrastructure is built while this review runs; a figure is shown as final only after the owner approves its definition, and nothing here opens a financial switch.

**Owner of this document:** the marketplace and financial sections (2 to 8) are drafted by the owner of `opportunity-service`, `competition-service` and `contract-service`. Section 9 is written by the owner of `notification-service`. Sections 1 and 10 name the figures the owner asked for and are completed by the owner of identity and of the platform.

**Coverage of D-357 item 1:** registrations and accounts, and individual and company verification (section 1); opportunities, tenders, auctions and competitions (2); offers, allocations and reserves (3); established transactions (4); platform fees (5); debts and overdue debts (6); invoices and payments (7); receipts (8); support tickets and response performance (9); system health, security, availability and incidents (10).

## 0. Rules for every figure

1. **Source.** A figure is counted from the primary records of the service that owns them, never from a notification, a log line or a screen. Notification records are the source only for figures about the messages themselves (P-04, P-05).
2. **Period.** Every figure has a period with a start and an end, chosen by the reader: a start date and an end date, both required and both calendar days in `Asia/Tehran`. The time a record is counted by is named in its definition ("Counted by"). A figure "at the end of the period" is a state, read at the end of the last day of the range. *To confirm: the longest range of one report (proposed 366 days).*
2a. **Filters.** Every report takes the date range. A report of records with a state also takes a status filter, and each section names its further filters. A filter narrows the records counted; it never changes a definition. A filter value that would single out one party is not offered (rule 5).
2b. **Detail records.** A report can list the records behind a figure, with the same range and filters, without any identity field (rule 5): a record shows its own identifier, times, state, quantity or amount. Listing is limited to a number of rows per request.
2c. **Charts.** A chart is drawn from the same figures, per day, per week starting Saturday or per Solar Hijri month of the range; it adds no figure of its own.
2d. **Export.** PDF and Excel files hold exactly what the report shows for the same range and filters, with the time they were computed. Exporting needs its own permission besides the read. The approved limits of the financial export apply to every export: 10,000 rows per file, a mandatory date range, one running export per operator, and no partial file.
3. **Money.** Amounts are exact decimals and are never summed across currencies: one line per currency. Fees are in IRR.
4. **Quantities.** A quantity is summed only within one unit; a report over several units shows one line per unit.
5. **No identity.** A report figure is an aggregate. It shows no person, company, alias, offer price of one participant or document. Access to a report gives no access to identity records or to the audit log.
6. **Small groups.** A breakdown that would show fewer than five parties in a group is shown as "fewer than 5". *To confirm: the threshold.*
7. **State of the platform.** Financial switches are closed on every environment today. Until they open, sections 4 to 8 are zero or are counted from synthetic test data, and a report says which.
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

Counted from `opportunity`, `opportunity_state_history`, `opportunity_cancellation` and `publication_quota_use` (`opportunity-service`), and `competition_opportunity` (`competition-service`). Filters: mode (auction, tender), state, catalog category, transaction currency.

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

Counted from `offer`, `offer_version`, `offer_submission_rejection`, `allocation` and `competition_closure_record` (`competition-service`). Filters: mode, allocation status, release reason, reserve invitation or first selection.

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
| S-10 | Released allocations | Allocations released in the period, count and quantity by unit, by release reason; the reason `organizer_not_confirmed` is the quantity left unallocated because the organizer did not confirm (D-353) | release time |

## 4. Transactions

A transaction exists only from the mutual disclosure of D-291. Counted from `result_confirmation`, `result_confirmation_set`, `confirmation_review` and `allocation` (`competition-service`) and `allocation_transaction` (`contract-service`). Filters: mode, transaction currency, outcome of the confirmation.

| Id | Name | Definition | Counted by |
|---|---|---|---|
| T-01 | Established transactions | Allocations established in the period | establishment time |
| T-02 | Established value | Sum of price times quantity of T-01, by transaction currency | establishment time |
| T-03 | Confirmation rate | Of the allocations whose confirmation window ended in the period: established, lapsed by the winner (released, reserve considered), in review after the organizer's or both parties' silence, closed by review without a reserve (D-353) | end of the window |
| T-04 | Time to establishment | Median and 90th percentile from the announcement to establishment, for T-01 | — |
| T-05 | Cases in review | Review cases open at the end of the period, by opening reason and age; and cases closed in the period: established after the extension, released by the ordinary rule, cancelled by a reviewer, closed at the limit | — ; closing time |
| T-06 | Extensions and disruptions | Windows extended in the period: by a reviewer, and by a validated disruption (with the minutes added) | time of the extension |
| T-07 | Held for identity | Allocations whose disclosure is suspended for an identity restriction at the end of the period | — |

## 5. Fees

Counted from `invoice`, `invoice_settlement` and `invoice_status_transition` (`competition-service`). An invoice exists from establishment (D-326). Filters: liable side, tariff model. Fees are in IRR.

| Id | Name | Definition | Counted by |
|---|---|---|---|
| F-01 | Fees calculated | Sum of the fee amount of invoices issued in the period, by liable side (organizer, winning participant) and tariff model | issue time |
| F-02 | Fees collected | Sum of the amounts of payment confirmations made in the period that are still valid | confirmation time |
| F-03 | Collection rate | F-02 for invoices of a period divided by F-01 of the same period | — |
| F-04 | Corrections | Payment confirmations withdrawn in the period, count and amount | withdrawal time |
| F-05 | Tier distribution | Parties by tariff tier at the end of the period (Tiered only; not shown while Tiered is inactive) | — |

## 6. Debts

Counted from `fee_debt` and `fee_debt_revision` (`competition-service`). "Outstanding" is recorded and not settled; "overdue" is unpaid after its 72-hour period (D-289). Filters: debt state, liable side.

| Id | Name | Definition | Counted by |
|---|---|---|---|
| DB-01 | Outstanding debt | Sum and count of debts not settled at the end of the period | — |
| DB-02 | Overdue debt | Sum and count of debts overdue at the end of the period | — |
| DB-03 | Debt age | Overdue debts by age: up to 7 days, 8 to 30, more than 30. *To confirm: the bands.* | — |
| DB-04 | Restricted for debt | Parties barred from new activity by an overdue debt at the end of the period | — |
| DB-05 | Settled in time | Share of debts that became due in the period and were settled inside their payment period | due time |

## 7. Invoices and payments

Counted from `invoice`, `invoice_settlement` and `invoice_status_transition` (`competition-service`). A payment here is a confirmation of payment recorded by an authorized operator; the platform moves no money. Partial payments are closed, so an invoice is unpaid or settled. Filters: invoice status, liable side.

| Id | Name | Definition | Counted by |
|---|---|---|---|
| IV-01 | Invoices issued | Count and amount of invoices issued in the period, by liable side | issue time |
| IV-02 | Invoices by status | Invoices issued in the period by their present status | issue time |
| IV-03 | Open invoices | Count and outstanding amount of invoices not settled at the end of the period, and the age of the oldest | — |
| IV-04 | Payment confirmations | Count and amount of payment confirmations recorded in the period that are still valid (the count behind F-02) | confirmation time |
| IV-05 | Time to settlement | Median and 90th percentile from issue to settlement, for invoices settled in the period | settlement time |
| IV-06 | Withdrawn confirmations | Payment confirmations withdrawn in the period (the count behind F-04); the reason and the operator are never part of a report | withdrawal time |

## 8. Receipts

Counted from `payment_receipt` and `payment_receipt_review` (`contract-service`). Filters: receipt state, review outcome.

| Id | Name | Definition | Counted by |
|---|---|---|---|
| R-01 | Receipts submitted | Receipts uploaded in the period | upload time |
| R-02 | Receipts waiting | Receipts in `uploaded` or `under_review` at the end of the period, and the age of the oldest | — |
| R-03 | Review outcomes | Reviews in the period: accepted for confirmation, rejected by standard reason | review time |
| R-04 | Time to review | Median and 90th percentile from upload to the first review outcome | — |
| R-05 | Repeated references | Receipts in the period whose payment reference was seen before | upload time |

## 9. Support and operations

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

## 10. System health, security, availability and incidents

To be completed by the owner of the platform, with the owner of identity for H-04 and H-05. Figures asked for by D-357; the source of each is named by its owner before the review.

| Id | Name | Definition (draft) | Counted by |
|---|---|---|---|
| H-01 | Availability | Share of the period in which each public surface (Main, Admin, gateway) answered its health check | — |
| H-02 | Incidents | Operational incidents opened and closed in the period, by severity, and the time from opening to recovery | opening time |
| H-03 | Events waiting or refused | Outbox messages unpublished and dead-letter messages at the end of the period, per service and queue | — |
| H-04 | Sign-in security | Failed sign-ins, locked accounts and refused verification codes in the period, as counts only | event time |
| H-05 | Administrative access | Operator sign-ins, and refused administrative commands by reason, in the period, as counts only | event time |
| H-06 | Backups | Scheduled backups of the period: succeeded, failed, and the age of the last restore test | run time |
| H-07 | Dependency checks | Dependency and image scans of the period and findings open at its end, by whether a fix is available | scan time |

## 11. Questions for the owner

1. Which periods are needed: day, week (starting Saturday), Solar Hijri month, custom range?
2. Who may see which section? Proposal: sections 2 to 4 with a marketplace report permission, 5 to 8 with a financial one, 1, 9 and 10 with their own; export with a separate permission per group; no report permission is created or granted by this document.
3. Is the threshold of rule 6 (fewer than five parties) acceptable, and are the debt age bands of DB-03?
4. Should an organizer or a participant see any of these figures for their own activity, or are they administrative only?
5. How fresh must a figure be: computed on request, or once a day?
6. Is the longest range of one report (366 days, rule 2) acceptable?
7. Which permission names are approved for reading and for exporting each group of reports? None is created or granted by this document.

## 12. What exists today

No report route, export or dashboard for these figures is deployed. The records named in sections 2 to 8 exist; the records of T-06 (validated disruptions) and of the freeze resumption in O-12 are not built yet. The report reads of sections 2 to 8 are being built under D-357 with synthetic data only. The identifiers in this document (`O-`, `S-`, `T-`, `F-`, `DB-`, `IV-`, `R-`, `U-`, `P-`, `H-`) are report identifiers, not decision numbers.
