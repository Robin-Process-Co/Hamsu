# Report reads

**Status:** built in `competition-service` and `opportunity-service`, not deployed, usable by nobody. Decision D-357 asks for the reporting infrastructure while the figures are reviewed; the figures themselves are the draft `Docs/proposals/kpi-definitions.md` and none is final. No financial switch is touched.

## 1. Division of the work

- Each service answers the figures of its own records over internal routes. No service reads another's database; the Admin backend composes a page from several answers.
- The Admin backend renders charts, PDF and Excel files and writes one audit record per export (operator, permission, filters, row count, file hash, time). A service never writes a file.
- An answer holds aggregates, or records without identity: no party, alias, offer or offer price, payment evidence, bank detail, correction reason or operator.

## 2. Permissions

Four names (`rbac.md`, Decision D-361): `report_market:view`, `report_market:export`, `report_finance:view`, `report_finance:export`, approved for the Super Admin only (D-189); the services grant nothing and give no role a way past a key. The export name is required instead of the read name when the whole result is asked for; holding one never implies the other. The two **read keys are active** in the services. The two **export keys are not released**: they are in no map of keys the services accept, so every request with `export=true` is refused (403 `PERMISSION_KEY_NOT_APPROVED`), whatever the caller states; no setting, header, stored value or function of the services can open them. They open only by a change of code after the Admin side exists: these services apply the mandatory range and the limit of 10,000 rows, but they produce no file and write **no audit record** of an export; the file, the limit of one running export per operator and the audit record belong to the Admin backend and are not built.

## 3. Common rules

- `from` and `to`: calendar days in `Asia/Tehran`, `YYYY-MM-DD`, both required and both included, at most 366 days (a proposal, to be confirmed), and no day before 2000-01-01. 400 `REPORT_RANGE_REQUIRED`, `REPORT_RANGE_INVALID`.
- A filter with an unknown value is refused: 400 `REPORT_FILTER_INVALID`.
- Every answer carries `from`, `to`, `timeZone`, `computedAt` and the filters used. A state "as read" is the present state of the records and is not rebuilt for a past moment.
- **Draft figures and small groups.** Every answer of figures carries `definition: "draft"` and `smallGroups: { threshold: 5, status: "proposal" }`. A group of a breakdown that is made of one to four parties (the participants of allocations, the liable parties of invoices and debts, the organizers of opportunities) keeps its labels and shows no number, also under every filter: its count reads `"<5"` when the count itself is one to four and `"hidden"` otherwise, every other number of it reads `"hidden"`, and a time becomes null. An empty group is zero and every other group is exact. No total is answered beside a breakdown. **This is not a guarantee:** a small group can still be worked out from other figures, filters or periods, so the keys are for operators who may know it. The threshold is a proposal for the owner's review of the definitions. The `"<5"` form is shared with the report reads of `notification-service`. Detail records are single records and are listed as they are, without identity.
- **Times that do not move.** A figure of a period is counted by a time that is written once (selection, establishment, release, issue, confirmation, withdrawal) or by the history of states. A state "as read" is named as such. One figure of a past period can still change: `paymentsConfirmed` counts an invoice at its first confirmation that is still in force, so a confirmation withdrawn later leaves the period it was counted in.
- Amounts and quantities are exact decimal text. Amounts are never summed across currencies. Fees are IRR.
- Records: `limit` (1 to 200) and `offset`. With `export=true` the whole result is answered with `complete: true`, at most 10,000 rows; a larger one is refused whole with 409 `REPORT_EXPORT_TOO_LARGE`, never cut.

## 4. Routes of `competition-service`

Under `/internal/marketplace/reports`, with the marketplace command client and the operator's own token like every marketplace command. All are `GET`.

| Route | Key | Answer |
|---|---|---|
| `/allocations` | `report_market:view` | `selected[]` (allocations selected in the range by status, reserve invitation and quantity unit: count, quantity), `released[]` (released in the range by reason and quantity unit; `organizer_not_confirmed` is quantity left unallocated, D-353), `established[]` (established in the range per currency and quantity unit: count, quantity, value), `reviewCases[]` (cases opened in the range by opening reason and state as read), `days[]` (per day and measure: `selected`, `established`, `released`). Filter: `mode` |
| `/allocations/records` | `report_market:view` or `:export` | `rows[] { allocationId, opportunityId, mode, status, reserveInvitation, quantity, quantityUnit, selectedAt, establishedAt, releasedAt, releaseReason }`. Filters: `mode`, `status`, `reserve` |
| `/finance` | `report_finance:view` | `invoicesIssued[]` (by side, tariff model and status), `invoicesOpen`, `paymentsConfirmed` (an invoice counts once, at its first confirmation still in force over all time, when that falls in the range; a fee never appears in two periods, and a withdrawal of that confirmation moves the invoice to its next one), `confirmationsWithdrawn` (invoices with a confirmation withdrawn in the range, each once; F-04 and IV-06 define withdrawn confirmations, a difference to settle with the definitions), `debts[]` (debts of transactions established in the range by state: `outstanding`, `overdue`, `settled`, `cancelled`), `days[]` (per day and measure: `invoicesIssued`, `paymentsConfirmed`). Filter: `liableSide` |
| `/finance/invoices` | `report_finance:view` or `:export` | `rows[] { invoiceNumber, allocationId, opportunityId, liableSide, tariffModel, status, feeAmount, issuedAt, settledAt }`. Filters: `liableSide`, `status` |
| `/finance/debts` | `report_finance:view` or `:export` | `rows[] { debtId, allocationId, liableSide, state, feeAmount, establishedAt, dueAt, paused, closedAt }`. Filters: `liableSide`, `state` |

Figures covered: S-05 to S-07, S-10, T-01, T-02, F-01, F-02, F-04, IV-01 to IV-04, IV-06.

Limits of these answers:

- **Units.** A quantity is never added across quantity units: `quantityUnit` is part of every line that carries a quantity, and null stands for a competition that was published without its unit (unit unknown).
- **Debts.** `debts[]` are the debts of the transactions established in the range, by their state as read now. The debts that were open at the end of a past period (DB-01, DB-02) are not rebuilt and are not covered. A debt has no amount of its own; it shows the amount of the invoice of the same allocation and side, and none when no invoice was issued (`withoutInvoice` counts those).
- **Review cases.** `reviewCases[]` counts cases by their opening. T-05, which counts cases by their close and those open at the end of the period, is not covered.
- **As read.** Mode, quantity unit and status are read from the records as they are now; only the times that place a record in a period are written once.
- **Not yet.** The reads of one answer are separate statements, not one snapshot, and have no time limit of their own below the relay's; no index was added for them. To be settled before real volumes.

`partially_paid` is a stored historical value only and is not offered as a filter.

## 5. Routes of `opportunity-service`

Under `/internal/marketplace/reports`, with the same client and tokens. All are `GET`.

| Route | Key | Answer |
|---|---|---|
| `/opportunities` | `report_market:view` | `stateChanges[]` (every change of state in the range by previous state, new state, mode and remainder: count; a resubmission counts again), `started[]` (competitions that became `Active` in the range per mode, quantity unit and currency: count, offered quantity), `closedWithoutWinner[]` (by closure reason), `cancelled[]` (by cause and what happened to the publication quota), `days[]` (changes of state per day). Filters: `mode`, `categoryId` |
| `/opportunities/records` | `report_market:view` or `:export` | `rows[] { opportunityId, state, mode, categoryId, currency, quantityUnit, offeredQuantity, remainder, submittedAt, publishedAt, startTime, endTime, closureReason }` of the opportunities that were submitted in the range, by the history of their states (`submittedAt` is the first submission inside the range). Filters: `mode`, `state`, `categoryId` |

Figures covered: O-01 to O-03, O-05 to O-08 and O-10. Rows of the history that record an event without a change of state (a refused activation) are not counted. `days[]` leaves remainder opportunities out; `stateChanges[]` shows them apart. Closures and cancellations are placed by the time of the change of state, not by the planned end time (a difference from the wording of O-06 and O-07, to settle with the definitions). Mode, category, unit and quantity are read from the opportunity as it is now. The reasons of remainders that were not published (O-09) are not answered. A record shows no organizer, account, title or text the organizer wrote. The cause of a rejection is free text and is not reported.

## 6. Not built yet

Offers and submissions (S-01 to S-04, S-08, S-09), confirmation rates and times (T-03, T-04, T-06, T-07), medians and percentiles (O-04 among them), debts open at the end of a period (DB-01, DB-02), review cases by their close (T-05), remainders not published by reason (O-09), category performance across services (O-11), paused competitions (O-12), debt age bands and DB-04, the reads of `contract-service` (receipts), and everything on the Admin side: screens, charts, files and the export audit record.
