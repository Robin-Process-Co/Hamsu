# Payment receipt routes of contract-service

**Status:** proposal, implemented behind closed switches. Decisions: D-005 (a receipt is evidence only; confirmation is a separate authorized act), D-300 (receipt rules), D-161 (Admin commands), D-163 (service identity), D-172 (acting party), D-213 (financial activation needs its own Owner approval). Nothing in this document activates a financial operation.

## 1. What exists and what stays closed

| Part | State |
|---|---|
| The payer sends a receipt for an own fee invoice and reads own receipts | Implemented. Closed until `PAYMENT_RECEIPT_ROUTES_ENABLED` is exactly `true`. Nothing in the repository sets it. |
| Storing the file | Implemented. Refused until private storage (`DOCUMENT_S3_ENDPOINT`, `DOCUMENT_S3_BUCKET`, `DOCUMENT_S3_ACCESS_KEY`, `DOCUMENT_S3_SECRET_KEY_FILE`) and an antivirus scanner are configured for contract-service. Neither is configured in any deployment today. |
| Admin: read receipts and the file, review a receipt, confirm a payment | Implemented. Closed until the read and command clients of contract-service are configured (`CONTRACT_FINANCE_READ_AUDIENCE`, `CONTRACT_FINANCE_READ_CLIENT_ID`, `CONTRACT_COMMAND_AUDIENCE`, `CONTRACT_COMMAND_CLIENT_ID`, with the Admin signing keys). The Admin screens are Agent4's work and are not part of this document; none is on `main` with these routes yet. |
| The invoice read contract-service needs | Implemented in competition-service. Closed until its four `COMPETITION_INVOICE_READ_*` settings are given and the service client has the scope. |
| Publishing `payment.confirmed` | Unchanged: only while `FINANCIAL_PAYMENT_PUBLISHER_ENABLED` is `true`. A confirmation recorded before keeps its event in the outbox. |
| Withdrawing a confirmation, reconciliation, partial payment, refund, non-IRR | No route. Unchanged. |

Not verified: no part of this was run against a real store, scanner, identity provider or bank record. The tests use doubles for identity, the invoice owner, the file check, the scanner and the store.

## 2. The payer's routes (Main, through Kong under `/api/v1/payments`)

Who asks is the session's account and the party identity reports for it at that moment. The invoice and its liable party come from competition-service at that moment. No identifier the caller sends is an authority.

### `POST /api/v1/payments/invoices/{invoiceId}/receipts`

- Body: the file itself. `Content-Type` is `application/pdf`, `image/jpeg` or `image/png`. At most 5,242,880 bytes; the transport limit of the route is 6 MiB.
- Headers: `X-Hamsu-CSRF`; `Idempotency-Key` (UUID); `X-File-Name` (percent-encoded name with its extension); optional `X-Transaction-Reference` (percent-encoded, up to 100 characters).
- 201: `{ receiptId, invoiceId, transactionReference, reviewStatus, uploadedAt, rejectionReason }`.
- The same `Idempotency-Key` with the same file and the same transaction reference answers the first record. With another file or another reference it is `409 REQUEST_ID_REUSED`, and the stored file is not replaced.
- No rule limits a further receipt while an earlier one is under review or accepted; D-300 accepts several and states no such limit. A technical limit of 20 receipts per invoice bounds the stored files (`409 RECEIPT_LIMIT_REACHED`; MasterAgent, 2027-01-01); it is not a payment rule.
- A repeated request is answered with its first record also after the invoice closed.
- Several receipts for one invoice are accepted. A repeated transaction reference is accepted and flagged for the reviewer (D-300 item 2).
- The file is stored exactly as sent, after the shared file check and a clean scan.

| Answer | Meaning |
|---|---|
| 400 `VALIDATION_FAILED` | An id, key, header or reference is not valid |
| 401 `UNAUTHORIZED` | No valid session |
| 403 `CSRF_TOKEN_INVALID` | |
| 403 `SYNTHETIC_ACCOUNT_REQUIRED` | Only listed test accounts may act here (D-362) and the payer's account is not one now. Asked after the ownership, so it discloses no invoice of another party. The list then says `upload.open` false with `not_available`. After a lost answer this refusal does not tell whether the earlier try was recorded, so the page keeps the outcome open |
| 403 `SYNTHETIC_ACCOUNT_REQUIRED`, 503 `SYNTHETIC_STANDING_UNAVAILABLE` (Admin review and confirmation) | Where only listed test accounts may act (D-362): the party that sent the receipt, or the liable party of the invoice, is not a listed test account now, or identity cannot be read. Decided after the operator token was used, so a retry needs a new operator token |
| 404 `NOT_FOUND` | Unknown invoice, invoice of another party, account that acts for no party; no difference |
| 409 `INVOICE_NOT_OPEN` | The invoice is settled or voided |
| 409 `RECEIPT_LIMIT_REACHED` | The invoice has 20 receipts |
| 422 | A refusal of the file check (`DOCUMENT_TYPE_NOT_ALLOWED`, `DOCUMENT_TOO_LARGE`, `DOCUMENT_UNREADABLE`, ...) or `DOCUMENT_INFECTED` |
| 503 | `RECEIPT_ROUTES_NOT_AVAILABLE`, `RECEIPT_STORAGE_UNAVAILABLE`, `RECEIPT_SCAN_UNAVAILABLE`, `RECEIPT_CHECK_UNAVAILABLE`, `INVOICE_SOURCE_UNAVAILABLE`, `IDENTITY_UNAVAILABLE` |

### `GET /api/v1/payments/invoices/{invoiceId}/receipts`

200 `{ invoiceId, upload: { open, reason }, receipts: [...] }`, oldest first, each as above. `upload.open` says whether a receipt can be sent now; `reason` is `invoice_closed` (settled or voided), `limit_reached` (20 receipts) or `not_available` (no store or no scanner), else null. The file name is not kept and not shown. `reviewStatus` is `uploaded`, `under_review`, `accepted_for_confirmation` or `rejected`. `rejectionReason` is set only for a rejected receipt. The payer never reads the internal note, the reviewer, the file or its storage key. `accepted_for_confirmation` is not a confirmed payment; the invoice status is read from the invoice (`/api/v1/invoices`, competition-service).

The payer has no route that confirms, and none will be added here.

## 3. Standard rejection reasons (proposed)

D-300 item 4 says a rejection shows the payer one of the standard reasons. No decision lists them. This list is a **proposal** until the Owner confirms it; the texts belong to the clients.

`unreadable`, `wrong_invoice`, `amount_mismatch`, `payment_not_found`, `duplicate`, `other`

**Texts (built, not merged; D-363 item 5).** The pages carry the proposed text of each reason as the default. The Super Admin may enter another text per reason and language (fa, en) in the panel: contract-service keeps these as versions (`receipt_rejection_reason_text_version`, `V8`; the newest of a reason is in force, none is changed or removed) and stores overrides only, so no wording is in the service. Routes, internal network only, Super Admin by the realm role of the verified operator token, no key and no grant: `GET /internal/finance/payments/rejection-reason-texts` and `PUT /internal/finance/payments/rejection-reason-texts/{code}` `{ fa, en, expectedVersionNo }`. A rejected receipt in the payer's list carries `rejectionReasonText` `{ fa, en }` or null; for null, or a null language, the page shows its own text. The operator's read of the receipts of an invoice (`invoice:view`) carries `rejectionReasonTexts` `{ [code]: { fa, en } }` for the reasons with an entered text, so the operator sees what the payer will read; no version and no author are in it. The texts are plain text, with the same refused characters as the fee account text. Each entered version sends `contract.rejection_reason_text_changed` with the digests of the two texts and without the texts; it waits in the outbox of contract-service, which is sent only while the payment publisher is on, and no service reads it yet. Editing a text does not confirm the list of reasons itself, which stays proposed.

## 4. Admin commands (internal network only, no Kong route)

Base: `/internal/finance/payments`. Caller: the Admin backend with both tokens of D-161 and the header `X-Admin-Permission`. The audiences are those of `Docs/proposals/FEE-settlement-integration.md` (approved by name; provisioned at each release, named in the settings of stage only): `hamsu-contract-finance-read` for the reads and `hamsu-contract-command` for the commands. A token of one opens nothing of the other, and the service refuses everything while both settings name one audience. The operator is the subject of the operator token. A sensitive command needs a new operator token.

| Route | Permission | Kind |
|---|---|---|
| `GET /receipts?reviewStatus=&after=` | `invoice:view` | read |
| `GET /invoices/{invoiceId}/receipts` | `invoice:view` | read |
| `GET /receipts/{receiptId}/content` | `invoice:view` | read |
| `POST /receipts/{receiptId}/review` | `payment:confirm` | sensitive |
| `POST /invoices/{invoiceId}/confirmation` | `payment:confirm` | sensitive |

- The work list answers the receipts of one status (`uploaded` by default) over all invoices, oldest first, at most 100, with `nextAfter` for the next page: `receiptId`, `invoiceId`, `transactionReference`, `reviewStatus`, `uploadedAt`, `sameReferenceCount`. Invoice number and amount are not in this service; an Admin invoice read in competition-service is not built yet.
- The list of one invoice carries, besides the payer's fields: `uploaderPartyId`, `contentType`, `sizeBytes`, the last reviewer, time and internal note, every review step, and `sameReferenceCount`: how many **other** receipts, of any invoice and any party, state the same transaction reference (0 when none). The storage key is never answered.
- Lengths: `note` up to 1000 characters, required for a rejection; `justification` optional, up to 1000; transaction reference up to 100. No control characters.
- An `after` that is no known receipt is `400 VALIDATION_FAILED`.
- The content is served as a download with `nosniff`, `no-store` and a sandboxing policy.
- Review body: `{ to, expectedStatus, note?, reasonCode? }`. `to` is `under_review`, `accepted_for_confirmation` or `rejected`. A rejection needs `note` (internal) and `reasonCode` (§3). `409 RECEIPT_REVIEW_CHANGED` when the status is not the expected one; `409 RECEIPT_REVIEW_FINAL` after an outcome. Accepting a receipt confirms nothing.
- Confirmation body: `{ requestId, paidAt, evidenceReference, justification? }`. `evidenceReference` is required (up to 500 characters): where the bank evidence the operator reconciled against is kept. This is how the command carries the requirement of D-005 that reconciliation comes before a confirmation (technical decision of MasterAgent, 2027-01-01, listed for the Owner's information). The service cannot check the evidence itself. A synthetic run writes `synthetic, no bank evidence`. Amount, currency, allocation and liable party are read from the invoice owner. The confirmation time is the service clock; `paidAt` later than it is `422 PAYMENT_DATED_IN_FUTURE` (D-174). The same `requestId` with the same statement answers the first result; with another invoice, payment time, evidence reference, justification or operator it is `409 REQUEST_ID_REUSED`, so a changed statement is never taken for recorded. The body, the payment time included, is checked before the tokens; a refusal that needs the invoice owner or the clock comes after them and has used the operator token. `409 INVOICE_ALREADY_CONFIRMED`, `409 INVOICE_NOT_CONFIRMABLE`, `503 INVOICE_SOURCE_UNAVAILABLE`. A receipt is not required for a confirmation (D-005: the receipt is evidence only).
- Refusals of the caller: `401` without valid tokens, `403 PERMISSION_KEY_NOT_APPROVED` for any other permission, `409 OPERATOR_TOKEN_REPLAYED`, `503 ADMIN_COMMAND_UNCONFIGURED`.

**Permissions.** `payment:confirm` is an existing catalog key (rbac.md §15, D-005). `invoice:view` is approved by name (D-185 item 4) and is registered in the catalog with this change, without any grant. Technical resolution by MasterAgent (2027-01-01), citing D-005: `payment:confirm` guards the Admin's decision on payment evidence, which is the review of a receipt and the confirmation. The Super Admin holds the keys by D-189; nothing is granted by this service, a seed or a migration. Nobody confirms their own payment: an operator of the Admin realm is never a Main party, the operator comes only from the verified token, and the payer's routes cannot confirm.

**Audit.** Each authorized command writes one structured log line (command, permission, operator, session, client, correlation id; never a token). Every review step and every confirmation is an append-only row with its operator and the Admin client it came through. The Admin backend records every read (`admin.finance.receipts.list`, `.view`, `.download`) before it passes the answer on; if the record cannot be stored it answers `503 AUDIT_UNAVAILABLE` and shows nothing. It also records the outcome of every command (`admin.finance.receipts.review`, `admin.finance.payment.confirm`).

### Comparison of one invoice with its payment record (step 15)

`GET /internal/finance/payments/invoices/{invoiceId}/payment-state`, audience `hamsu-contract-finance-read`, permission `invoice:view`. Built, not configured on any host; CI only.

It is the operator's read of one invoice: `invoice` carries the number (D-180), status, amount, currency, the test mark and the payment deadline as the owner states them at that moment. It also reads the confirmations of that invoice here, and answers `confirmationInForce` and `state`: `consistent` (a confirmation is in force and the owner states the invoice as settled, or neither), `confirmation_not_applied`, `withdrawal_not_applied`, `settled_without_confirmation`, `settled_unverified_after_withdrawal` (settled at the owner, a confirmation in force, and an earlier one withdrawn: the owner does not state which confirmation settled it) or `confirmation_on_voided_invoice`. The owner's answer and the records here are two reads, not one snapshot: read again before acting. A confirmation is referred to by its position, with its times, its amount and whether its event was published; no identifier, reason, evidence, justification or operator is part of the answer (D-179). It changes, sends and repairs nothing: a difference is resolved by the owner of the record delivering its event. When the owner cannot be read the answer is an error, never `consistent`. The reconciliation of a period and the withdrawal of a confirmation stay without a route (D-168).

## 5. Invoice read between the services

`GET /internal/finance/invoices/{invoiceId}/facts` in competition-service, for a service caller with the audience `hamsu-competition-invoice-read` (the name proposed in `FEE-settlement-integration.md`, decided by MasterAgent on 2027-01-01 as a technical decision; the scope of `svc-contract-service` is not provisioned yet). 200 `{ invoice_id, allocation_id, liable_party_id, amount, currency, status }`, `amount` as a decimal string; 404 for an unknown id; `Cache-Control: no-store`. contract-service asks at each request and keeps no copy. A missing or malformed answer is `503 INVOICE_SOURCE_UNAVAILABLE`, never "no invoice" and never an invoice.

**Known limits.** The body of an upload is read into memory (at most 6 MiB) before the session is checked; the limit of the route in Kong and at the edge is the bound. The two lists of one invoice are not paged; the limit of 20 receipts bounds them.

The read also states `synthetic_test` (a test invoice, D-362 item 4), `due_at` (the payment deadline of the open fee debt of that invoice; null while no debt is recorded, its restriction is paused, or the debt is closed, so a paid invoice never reads as late) and `restriction_paused`. contract-service passes them to the payer in the receipt list as `syntheticTest`, `dueAt` and `restrictionPaused`. Overdue is never stated: the page compares `dueAt` with the server time (D-289). An owner of an earlier release states none of them; they then read as no test mark and no deadline, so both services are released together before a page relies on them.

**Where to pay (built, not merged; MasterAgent ruling of 2027-01-01, to be recorded in `agent-coordination.md`; texts editable in the panel by D-363).** competition-service keeps the text that tells a payer where the platform fee is paid as versions of one text (`fee_account_text_version`, `V24`): the newest is in force, earlier ones are kept, a version without a text takes it away. It is entered only by the Super Admin (`GET`/`PUT /internal/finance/fee-account-text`, on the client and audience of the finance commands; no key, no grant). The content is the Owner's; none is in code, migrations or tests. Where only test accounts may act (D-362) only content stated as invented test content is accepted and shown, always as a test; in production test content is neither accepted nor shown. A text is shown only on an invoice of its own kind (a test text on a test invoice, any other on an invoice that is not a test). Control characters and invisible formatting characters (bidirectional overrides and isolates, marks, zero-width characters other than ZWNJ, the soft hyphen, line and paragraph separators) are refused, because they can disguise an account number. Each entered version sends `fee.account_text_changed` with the digest of the text and without the text; no service reads that event yet, so the audit record of D-199 item 3 stays open. Built for invented test text; the independent reading has not found it ready for a real account. The invoice read states it as `fee_account_text` `{ text, test }` for an invoice that is not settled or voided, and the payer's receipt list carries it as `feeAccount`; null means that nothing is shown.

## 6. What a deployment needs before anything works

1. Storage bucket and key of contract-service, and a scanner (Agent1; no scanner exists for the Iran environment today, so every upload there is refused).
2. Kong route for the upload with a 6 MiB body limit (Agent1). Internal routes get no Kong route.
3. The scope `hamsu-competition-invoice-read` for `svc-contract-service`, and the `COMPETITION_INVOICE_READ_*` settings of competition-service (Agent1).
4. The Admin clients for `hamsu-contract-finance-read` and `hamsu-contract-command` with their settings (Agent1). The Admin backend reads, for the reads, `CONTRACT_FINANCE_READ_CLIENT_ID`, `CONTRACT_FINANCE_READ_AUDIENCE` and `CONTRACT_FINANCE_READ_CLIENT_SECRET_FILE`; for the commands the same three names with `CONTRACT_COMMAND`; and `CONTRACT_COMMAND_BASE_URL` for both. Each may name another token address with `_TOKEN_URL`. While one is missing, or repeats the client or audience of another command client, every call answers `503 FINANCIAL_COMMAND_DISABLED` and nothing is sent. The Admin screens exist (`Docs/admin-menu.md` §3.4.1, §3.4.2) and show no invoice number or amount, because no Admin read of an invoice exists yet.
5. An audit record in the Admin for every read of an invoice or a receipt by an operator (rbac.md §15, `invoice:view`). Built in the Admin backend (§4, Audit): it records `admin.finance.receipts.list`, `.view` and `.download` before it passes an answer on and answers `503 AUDIT_UNAVAILABLE` when the record cannot be stored. contract-service and competition-service themselves write no record of a read, so a call that does not come through the Admin backend leaves none; what remains open for a deployment is that the Admin's audit store is set up and reachable on that host.
6. The Owner's activation for the environment (D-213) before any switch is set.

## 7. The payer's screens (Main)

`/finance/invoices/{invoiceId}` shows the receipts of one invoice and takes a new one only while `upload.open` is true. The same file and reference keep their `Idempotency-Key` until an answer arrives, so a repeated send after a lost answer is recorded once. An accepted receipt is shown with the note that the payment is not confirmed yet. A rejection reason outside the proposed list (§3) has a neutral text. The reads give two things the payer needs: the payment deadline of the open fee debt (`dueAt`, and `restrictionPaused`; §5) and the text that tells where the fee is paid (`feeAccount` with its test mark; §5, Where to pay). Whether the pages show them is the matter of the Main screens; the text has no default, so nothing is shown for it until one is entered in the panel, and a page that shows it shows its test mark with it.
