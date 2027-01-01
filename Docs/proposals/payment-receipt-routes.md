# Payment receipt routes of contract-service

**Status:** proposal, implemented behind closed switches. Decisions: D-005 (a receipt is evidence only; confirmation is a separate authorized act), D-300 (receipt rules), D-161 (Admin commands), D-163 (service identity), D-172 (acting party), D-213 (financial activation needs its own Owner approval). Nothing in this document activates a financial operation.

## 1. What exists and what stays closed

| Part | State |
|---|---|
| The payer sends a receipt for an own fee invoice and reads own receipts | Implemented. Closed until `PAYMENT_RECEIPT_ROUTES_ENABLED` is exactly `true`. Nothing in the repository sets it. |
| Storing the file | Implemented. Refused until private storage (`DOCUMENT_S3_ENDPOINT`, `DOCUMENT_S3_BUCKET`, `DOCUMENT_S3_ACCESS_KEY`, `DOCUMENT_S3_SECRET_KEY_FILE`) and an antivirus scanner are configured for contract-service. Neither is configured in any deployment today. |
| Admin: read receipts and the file, review a receipt, confirm a payment | Implemented. Closed until the command client of contract-service is configured (`CONTRACT_COMMAND_AUDIENCE`, `CONTRACT_COMMAND_CLIENT_ID`, with the Admin signing keys). No Admin screen calls them yet. |
| The invoice read contract-service needs | Implemented in competition-service. Closed until its four `CONTRACT_FINANCE_READ_*` settings are given and the service client has the scope. |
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
- No rule limits a further receipt while an earlier one is under review or accepted; D-300 accepts several and states no such limit.
- Several receipts for one invoice are accepted. A repeated transaction reference is accepted and flagged for the reviewer (D-300 item 2).
- The file is stored exactly as sent, after the shared file check and a clean scan.

| Answer | Meaning |
|---|---|
| 400 `VALIDATION_FAILED` | An id, key, header or reference is not valid |
| 401 `UNAUTHORIZED` | No valid session |
| 403 `CSRF_TOKEN_INVALID` | |
| 404 `NOT_FOUND` | Unknown invoice, invoice of another party, account that acts for no party; no difference |
| 409 `INVOICE_NOT_OPEN` | The invoice is settled or voided |
| 422 | A refusal of the file check (`DOCUMENT_TYPE_NOT_ALLOWED`, `DOCUMENT_TOO_LARGE`, `DOCUMENT_UNREADABLE`, ...) or `DOCUMENT_INFECTED` |
| 503 | `RECEIPT_ROUTES_NOT_AVAILABLE`, `RECEIPT_STORAGE_UNAVAILABLE`, `RECEIPT_SCAN_UNAVAILABLE`, `RECEIPT_CHECK_UNAVAILABLE`, `INVOICE_SOURCE_UNAVAILABLE`, `IDENTITY_UNAVAILABLE` |

### `GET /api/v1/payments/invoices/{invoiceId}/receipts`

200 `{ invoiceId, upload: { open, reason }, receipts: [...] }`, oldest first, each as above. `upload.open` says whether a receipt can be sent now; `reason` is `invoice_closed` (settled or voided) or `not_available` (no store or no scanner), else null. The file name is not kept and not shown. `reviewStatus` is `uploaded`, `under_review`, `accepted_for_confirmation` or `rejected`. `rejectionReason` is set only for a rejected receipt. The payer never reads the internal note, the reviewer, the file or its storage key. `accepted_for_confirmation` is not a confirmed payment; the invoice status is read from the invoice (`/api/v1/invoices`, competition-service).

The payer has no route that confirms, and none will be added here.

## 3. Standard rejection reasons (proposed)

D-300 item 4 says a rejection shows the payer one of the standard reasons. No decision lists them. This list is a **proposal** until the Owner confirms it; the texts belong to the clients.

`unreadable`, `wrong_invoice`, `amount_mismatch`, `payment_not_found`, `duplicate`, `other`

## 4. Admin commands (internal network only, no Kong route)

Base: `/internal/finance/payments`. Caller: the Admin backend with both tokens of D-161 for the audience `hamsu-contract-command` (approved by name; not provisioned yet) and the header `X-Admin-Permission`. The operator is the subject of the operator token. A sensitive command needs a new operator token.

| Route | Permission | Kind |
|---|---|---|
| `GET /receipts?reviewStatus=&after=` | `invoice:view` | read |
| `GET /invoices/{invoiceId}/receipts` | `invoice:view` | read |
| `GET /receipts/{receiptId}/content` | `invoice:view` | read |
| `POST /receipts/{receiptId}/review` | `payment:confirm` | sensitive |
| `POST /invoices/{invoiceId}/confirmation` | `payment:confirm` | sensitive |

- The work list answers the receipts of one status (`uploaded` by default) over all invoices, oldest first, at most 100, with `nextAfter` for the next page: `receiptId`, `invoiceId`, `transactionReference`, `reviewStatus`, `uploadedAt`, `sameReferenceCount`. Invoice number and amount are not in this service; an Admin invoice read in competition-service is not built yet.
- The list of one invoice carries, besides the payer's fields: `uploaderPartyId`, `contentType`, `sizeBytes`, the last reviewer, time and internal note, every review step, and `sameReferenceCount`: how many **other** receipts, of any invoice and any party, state the same transaction reference (0 when none). The storage key is never answered.
- Lengths: `note` up to 1000 characters, required for a rejection; `justification` is optional free text; transaction reference up to 100.
- The content is served as a download with `nosniff`, `no-store` and a sandboxing policy.
- Review body: `{ to, expectedStatus, note?, reasonCode? }`. `to` is `under_review`, `accepted_for_confirmation` or `rejected`. A rejection needs `note` (internal) and `reasonCode` (§3). `409 RECEIPT_REVIEW_CHANGED` when the status is not the expected one; `409 RECEIPT_REVIEW_FINAL` after an outcome. Accepting a receipt confirms nothing.
- Confirmation body: `{ requestId, paidAt, justification? }`. Amount, currency, allocation and liable party are read from the invoice owner. The confirmation time is the service clock; `paidAt` later than it is `422 PAYMENT_DATED_IN_FUTURE` (D-174). The same `requestId` answers the first result. `409 INVOICE_ALREADY_CONFIRMED`, `409 INVOICE_NOT_CONFIRMABLE`, `503 INVOICE_SOURCE_UNAVAILABLE`. A receipt is not required for a confirmation (D-005: the receipt is evidence only).
- Refusals of the caller: `401` without valid tokens, `403 PERMISSION_KEY_NOT_APPROVED` for any other permission, `409 OPERATOR_TOKEN_REPLAYED`, `503 ADMIN_COMMAND_UNCONFIGURED`.

**Permissions.** `payment:confirm` and `invoice:view` are existing catalog keys (rbac.md §15). Technical resolution by MasterAgent (2027-01-01), citing D-005: `payment:confirm` guards the Admin's decision on payment evidence, which is the review of a receipt and the confirmation. The Super Admin holds the keys by D-189; nothing is granted by this service, a seed or a migration. Nobody confirms their own payment: an operator of the Admin realm is never a Main party, the operator comes only from the verified token, and the payer's routes cannot confirm.

**Audit.** Each authorized command writes one structured log line (command, permission, operator, session, client, correlation id; never a token). Every review step and every confirmation is an append-only row with its operator. An Admin-side audit record of reads does not exist yet.

## 5. Invoice read between the services

`GET /internal/finance/invoices/{invoiceId}/facts` in competition-service, for a service caller with the audience `hamsu-contract-finance-read` (approved by name; the scope of `svc-contract-service` is not provisioned yet). 200 `{ invoice_id, allocation_id, liable_party_id, amount, currency, status }`, `amount` as a decimal string; 404 for an unknown id; `Cache-Control: no-store`. contract-service asks at each request and keeps no copy. A missing or malformed answer is `503 INVOICE_SOURCE_UNAVAILABLE`, never "no invoice" and never an invoice.

## 6. What a deployment needs before anything works

1. Storage bucket and key of contract-service, and a scanner (Agent1; no scanner exists for the Iran environment today, so every upload there is refused).
2. Kong route for the upload with a 6 MiB body limit (Agent1). Internal routes get no Kong route.
3. The scope `hamsu-contract-finance-read` for `svc-contract-service`, and the `CONTRACT_FINANCE_READ_*` settings of competition-service (Agent1).
4. The Admin command client for `hamsu-contract-command` and its settings (Agent1), and the Admin screens (Agent4).
5. The Owner's activation for the environment (D-213) before any switch is set.
