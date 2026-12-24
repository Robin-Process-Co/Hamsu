# Canonical trading-party identity and participation context

Owner of the topic: `identity-service`. Decision: D-172 (policy approved by the owner on 2026-12-24). This document holds the contract, the reconciliation proposal and the open items. Sections 1 to 5 describe what is built; section 6 is a **proposal** that runs only with the owner's explicit authorization.

## 1. Policy

1. One verified Iranian company, identified by its 11-digit national company identifier, is one trading party.
2. One verified Iranian person, identified by their 10-digit national identification number, is one trading party.
3. Accounts, representatives, memberships and marketplace roles may change; the trading party does not. Organizer and participant activity use the same identifier.
4. Names, email addresses, telephone numbers, registration numbers and unverified identifiers are never identity keys.
5. A trading-party identifier is not a permission to take part.

## 2. How a party comes into being

| Step | Behaviour |
|---|---|
| Registration, or entry of a national identifier | No trading party. The identifier is a claim |
| Approval of `company_kyb` | Needs country `IR`, a stored national identifier and a passed registry answer for it. Otherwise the approval is refused with `PARTY_IDENTITY_NOT_VERIFIABLE` |
| Approval of `iranian_individual_kyc` | Needs the recorded national ID; same refusal without it |
| The identifier already has a party | The approval is refused with `TRADING_PARTY_ALREADY_EXISTS`. The case stays under review and nothing is written |
| Two approvals at the same time | The unique constraint lets exactly one succeed |

**Identifier value.** `trading_party_id` equals the `organization_id` or `user_account_id` that was verified first, so ids already stored by other services keep their meaning (D-114, D-115). Consumers must treat it as opaque and must not assume this equality: after a reconciliation, a second organization record may point to an existing party.

**Stability.** Database triggers refuse to change or delete a party, to move a record to another party, or to change the identifier of a linked record. The identifier is never reassigned.

**Person with a second account.** The national ID is unique across all accounts, closed ones included. A person cannot open a second account under the same national ID, so the volume cannot be split. How a person returns after an account is closed is not decided.

## 3. Duplicate registration

- A second registration of the same company is accepted as a claim. It gives no membership, no access and no trading party.
- The applicant gets the same answer whether the identifier is free or taken. Only the reviewer sees the conflict.
- A new representative needs an active membership and an active, established signing authority. The procedure that grants them (`admin-menu.md` §3.2.6) is not approved or built, so no company account is authorized today.
- A company identifier cannot be replaced once a case that was checked against it is submitted, also when two submissions run at the same time.

## 4. Participation context, version 1

`GET /internal/identity/participation-context/{userAccountId}` on the backend network. Kong does not route it.

**Caller.** A client-credentials token of the `hamsu-services` realm (D-163): exact issuer, a dedicated audience, and a client on the list. `x-hamsu-caller` is ignored. While a setting is missing, every caller gets 503.

| Setting of `identity-service` | Intended value |
|---|---|
| `PARTICIPATION_OIDC_ISSUER`, `PARTICIPATION_JWKS_URL` | The `hamsu-services` realm |
| `PARTICIPATION_AUDIENCE` | `hamsu-identity-participation` |
| `PARTICIPATION_CLIENTS` | `svc-opportunity-service,svc-competition-service` |

**Answer (200).** A verified company and its authorized representative:

```json
{
  "contractVersion": 1,
  "userAccountId": "11111111-1111-4111-8111-111111111111",
  "accountActive": true,
  "partyType": "legal_entity",
  "partyId": "22222222-2222-4222-8222-222222222222",
  "organizationId": "22222222-2222-4222-8222-222222222222",
  "representative": { "required": true, "authorized": true },
  "verified": true,
  "organizer":   { "allowed": false, "reasons": ["ELIGIBILITY_CHECKS_INCOMPLETE", "PARTICIPATION_NOT_ACTIVATED"] },
  "participant": { "allowed": false, "reasons": ["ELIGIBILITY_CHECKS_INCOMPLETE", "PARTICIPATION_NOT_ACTIVATED"] }
}
```

| Field | Meaning |
|---|---|
| `userAccountId`, `accountActive` | The authenticated user, and whether the account is active |
| `organizationId` | The organization the account is authorized to represent, else null. Not an aggregation key |
| `partyId` | The canonical trading party the account may act for now, else **null** |
| `representative` | `required` for a company account; `authorized` only with active membership and established authority |
| `verified` | The party is established and its cases are approved |
| `organizer`, `participant` | The only permission in the answer. `reasons` are for display; do not branch on them |

No national identifier, name or contact is returned.

| Reason | When |
|---|---|
| `ACCOUNT_NOT_ACTIVE` | The account is disabled, pending or closed |
| `REPRESENTATIVE_NOT_AUTHORIZED` | No active membership with established authority |
| `REPRESENTED_PARTY_AMBIGUOUS` | The account represents several companies; no rule chooses between them |
| `IDENTITY_NOT_VERIFIED` | A required case is not approved |
| `TRADING_PARTY_NOT_ESTABLISHED` | No party exists for the record |
| `FOREIGN_PARTY_RULES_UNRESOLVED` | Section 7 |
| `ELIGIBILITY_CHECKS_INCOMPLETE` | Always: manual restriction, fee debt and Under Review have no source in identity yet |
| `PARTICIPATION_NOT_ACTIVATED` | Always: D-138 is not activated |

Errors: 401 `SERVICE_TOKEN_REJECTED`, 403 `SERVICE_CLIENT_REJECTED`, 404 `ACCOUNT_NOT_FOUND`, 503 `PARTICIPATION_CALLER_UNCONFIGURED` or `SERVICE_KEYS_UNAVAILABLE`.

**Rules for the consumer.** Send the service token. Read the answer for every decision and never cache it. Treat a null `partyId`, any other status and an unknown `contractVersion` as "cannot be established". Send both roles to the same `partyId`. The existing market adapters read this answer and refuse a null party with 503.

## 5. Lifecycle and revocation

| Change | `partyId` | Permission |
|---|---|---|
| Representative replaced, membership ended or authority rejected | Null for that account at once; unchanged for the company | Refused |
| Account disabled, later active again | Null, later the same value | Refused while disabled |
| Company renamed or its management changed | Unchanged | Decided by the current cases |
| A required case is no longer approved | Unchanged | Refused |

Identity publishes no event for these changes; the answer is read each time.

## 6. Reconciliation of existing records — PROPOSED, not authorized

Migration V12 changes no existing record. A company or person approved before it therefore has no trading party until this runs.

**Step 1, assessment (read-only).** `infra/postgres/trading-party-duplicate-assessment.sql` returns counts only. It needs V12 and the read-only identity role. It has run in CI on synthetic data. **It has not run on the development VPS**, because SSH is down, so the number of real duplicates is unknown.

**Step 2, mapping.**

| Group | Proposal |
|---|---|
| One record, approved case, passed registry answer | Create its party from its own id. No other record is affected |
| Several records, one approved | The approved record gives the party. The others stay unlinked claims |
| Several records, several approved | The owner names the surviving record per case. The others are linked to its party and keep their own rows |
| Approved, but the last registry answer did not pass, or evidence conflicts | Not mapped. A new verification is needed |
| Identifier never verified, or missing | Not mapped |

**Step 3, related data.**

| Data | Proposal |
|---|---|
| Memberships and representatives | Stay with their organization. Linking a record grants nobody access |
| Allocations, contracts, invoices, ledger rows | Never rewritten. Each owner counts its rows whose party id is superseded, in a dry run, before the mapping is approved |
| Settled volume | Agent2's proposal: an append-only alias from the superseded to the surviving id, effective from the next Tehran day (`proposals/FEE-settlement-integration.md` §A.4) |
| Audit | One record per mapping: both ids, evidence cases, approving owner and time |

**Rollback.** A backup precedes the mapping. Parties and links are permanent by design, so a wrong mapping is corrected by a further authorized step that is recorded, not by an edit. Before other services store a surviving id, restoring the backup is enough; afterwards it is not.

## 7. Foreign trading parties — OPEN

Iranian formats are not applied to them; they have no trading party and are refused. The owner needs to decide:

1. Which jurisdictions are accepted.
2. The identifying number per jurisdiction (company register, tax number or legal-entity identifier) and who issues it.
3. Which evidence verifies it, and whether a review is enough without a provider.
4. For persons: whether the party survives a new passport, since the number changes with the document.
5. How a foreign company with an Iranian branch or national identifier is treated.

## 8. Migration order and dependencies

- V12 is additive and may be applied before or after V11 of PR #42.
- The endpoint answers no caller until the `hamsu-services` realm, its two clients and their Vault secrets exist. Agent1 provisions them; the market services add the token to their adapter.
- Tiered fees stay inactive until the party identity is live, historical volume is mapped and payment settlement is integrated.

## 9. Synthetic fixtures

For consumer tests; every id is invented. Company answers have `partyType: "legal_entity"`; every answer has both roles refused.

| Case | `partyId` | `organizationId` | `authorized` | `verified` | First reason |
|---|---|---|---|---|---|
| Verified company, current representative | `22222222-…` | `22222222-…` | true | true | `ELIGIBILITY_CHECKS_INCOMPLETE` |
| Same company, next representative (another `userAccountId`) | `22222222-…` | `22222222-…` | true | true | `ELIGIBILITY_CHECKS_INCOMPLETE` |
| Replaced representative | null | null | false | false | `REPRESENTATIVE_NOT_AUTHORIZED` |
| Second record linked by a reconciliation | `22222222-…` | `33333333-…` | true | true | `ELIGIBILITY_CHECKS_INCOMPLETE` |
| Verified person (`44444444-…`) | `44444444-…` | null | false, not required | true | `ELIGIBILITY_CHECKS_INCOMPLETE` |
| Disabled account | null | null | false | false | `ACCOUNT_NOT_ACTIVE` |

## 10. Decisions needed

| # | Decision |
|---|---|
| TP-1 | The procedure and authority that activate or replace a representative |
| TP-2 | Whether one account may represent several companies, and how it chooses |
| TP-3 | Authorization of the assessment on the VPS and, later, of each mapping in section 6 |
| TP-4 | Foreign parties (section 7) |
| TP-5 | How a person whose account was closed returns |
| TP-6 | The sources of manual restriction, fee debt and Under Review for the context |
