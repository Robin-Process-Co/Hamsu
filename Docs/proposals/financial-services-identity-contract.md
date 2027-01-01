# Identity and authorization contract for the financial services

For `contract-service` and `competition-service`. Identity and authorization belong to this contract; the `payment.confirmed` producer, the confirmation records and the ledger belong to Agent2 (PR #44). Sources: D-172 (party), D-161 and D-163 (tokens), D-005 (`payment:confirm`), and the owner's financial policy of 2026-12-24. **Nothing here is provisioned or deployed.**

## 1. Who is the party

- Store the `partyId` of the participation context as an opaque id. Never derive it from an account, organization, name or document (`trading-party-identity.md` §4).
- A null `partyId`, another status than 200 and an unknown version mean "cannot be established": refuse.
- Identity prevents a second party for the same verified identifier. A join of two parties is an exception for a mistake, not a business case, and is not authorized.

## 2. Financial commands of an operator

Both commands are internal, are not routed by Kong and need two tokens of the Admin realm: the command client's service token in `Authorization` and the operator's own token in `X-Admin-Operator-Token`. `requireAdminCommandCaller` in `packages/shared` (PR #42) verifies both.

| | Confirm a payment | Revoke or correct a confirmation |
|---|---|---|
| Authority | `payment:confirm`, verified by the Admin backend for this request | The singleton Super Admin only. No permission key; it cannot be delegated |
| Admin backend checks | The current grant (`sessionHasPermission`) | `sessionIsSuperAdminSingleton`, against the stored Super Admin account |
| Service checks | `X-Admin-Permission` equals `payment:confirm` in a fixed command map | `realmRoles` of the verified operator token contains `super_admin`; a stated role or permission is not read |
| Operator token | Sensitive: new for this command, at most 60 seconds, used once | The same |
| Recorded operator | The token's subject, never a stated id | The same |
| Pattern to copy | `services/opportunity-service/src/infra/admin-command.ts` | `authorizeSuperAdminCommand` in `services/identity-service/src/admin-command.ts` |

**Invoice issuance control (D-205).** A third command, in `competition-service`: `GET` and `PUT /internal/finance/invoice-issuance`. Super Admin only, checked as in the right-hand column; no permission key. It has its own pair, named by MasterAgent on 2026-12-28: client `hamsu-admin-competition-finance-command`, audience `hamsu-competition-finance-command`. The service refuses every request (`503 FINANCIAL_COMMAND_DISABLED`) while either setting is unset or repeats the marketplace command client or audience. The change is sensitive (new operator token, used once); the read may reuse its token. Built and tested in CI with local keys; the client exists on no host. The Admin backend reaches it through `/api/finance/invoice-issuance` (`GET`, and `POST` for the change), for the singleton Super Admin only, with the three settings named below.

**Release causes (D-281).** `GET /internal/finance/released-allocations` and `POST /internal/finance/released-allocations/{allocationId}/cause` use the same pair and the same checks. The Admin backend reaches them through `/api/finance/released-allocations`, for the singleton Super Admin only, with `COMPETITION_FINANCE_COMMAND_CLIENT_ID`, `COMPETITION_FINANCE_COMMAND_AUDIENCE` and `COMPETITION_FINANCE_COMMAND_CLIENT_SECRET_FILE`. Compose passes none of them, so it answers `503 FINANCIAL_COMMAND_DISABLED` and sends nothing. Setting them is a step of the financial activation and needs the owner's release word.

**Current authority.** The Admin backend exchanges the operator's session for a new token immediately before each sensitive command. A disabled account or an ended session gets no token. The service accepts a token for its remaining life, at most 60 seconds plus 30 seconds of clock tolerance, and only once.

**Fail closed.** A missing setting, missing or stale signing keys, an unreachable identity provider or a failed permission check refuses the command. There is no fallback to a stated operator or an older session.

**Correction record.** Append-only and independent of the confirmation it corrects. Take from the caller: `operatorId`, `sessionId`, `clientId`, `tokenId`. Never store a token.

**Own payment.** `rbac.md` forbids confirming one's own payment. D-056 keeps this case out: an operator may not trade, and the Super Admin may not trade in any role or through another account (owner clarification of 2026-12-24, D-165 amendment; O-8 is closed). The financial services add no conflict-of-interest check, ownership model, API or permission for it, and it does not block their commands. Identity enforces D-056 in admin security phase P5.

## 3. Reads between services

| Read | Caller | Audience | Status |
|---|---|---|---|
| Participation context, party resolution | `svc-opportunity-service`, `svc-competition-service`, `svc-contract-service` | `hamsu-participation-read` | Built (PR #45) |
| Disclosure authorization of an established allocation (D-291) | `svc-contract-service` | `hamsu-allocation-disclosure-read` | Identity of the caller and settings prepared; both switches closed. When the running service gets a database role of its own: SELECT and INSERT on `allocation_transaction` (`V6`), nothing else |
| Invoice, for a confirmation | `svc-contract-service` | `hamsu-competition-invoice-read` | Proposed |
| Confirmations, for reconciliation | `svc-competition-service` | `hamsu-contract-confirmation-read` | Proposed |

Each receiver accepts client-credentials tokens of the `hamsu-services` realm for its own audience and listed clients, as `service-caller.ts` in identity does. One audience is never reused for another API.

## 4. Time

A payment that is said to have happened later than the trusted server time is rejected (owner policy; rule and implementation by Agent2). The operator token's times are not a source for it.

## 5. Provisioning, in order

1. PR #42 is merged and deployed; signing keys are delivered.
2. `contract-service` gets the signing-key file, its command client and audience `hamsu-contract-command` (proposed name), and an exchange scope on the Admin Panel client.
3. The `hamsu-services` realm, its three clients and the audiences of §3; secrets in Vault.
4. Grant interface for `payment:confirm`, the finance role model and the payment screen in the Admin Panel. None exists; today only the Super Admin could hold the key.

5. `competition-service` gets the client and audience of the invoice issuance control, and the Admin Panel a screen for it. Neither exists. Needs the owner's release word.

Steps 1 to 3 need SSH and the owner's authorization.
