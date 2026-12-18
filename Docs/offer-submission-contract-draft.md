# Offer submission contract (draft)

- **Status:** DRAFT / NOT APPROVED. This file is not a Decision Log entry and not a D-002 official filename. It does not authorize a route, a migration, or write enforcement.
- **Proposed owner:** `competition-service` / `PG-competition`.
- **Why that owner is proposed:** Decision **D-105** (Confirmed, `competition-rules.md` §4.1) stores one active offer as an `offer` head plus immutable `offer_version` rows in `PG-competition`. `user-journeys.md` J2 already says offer submit hits `competition-service`. D-105 does not define an HTTP operation. J2 leaves exact API error codes OPEN until an OpenAPI contract is ratified.
- **Current enforcement:** BLOCKED. No controller calls `decideOfferSubmission`. A PWA eligibility indicator and that helper are not server-side write enforcement.

## 1. Operation

| Item | Proposal for approval | Already decided |
|---|---|---|
| Service | `competition-service` | D-105, J2 |
| Method and path | `POST /api/v1/competition/offers` | Not decided. J2 does not name a path. |
| Authentication | Main-plane participant credential. Architecture §10 requires a JWT in `Authorization` through Kong. The identity product session (`X-Session-Id`) is not defined as a `competition-service` credential. | Architecture line on API JWT. Session header is specified for identity, not for this write. |
| Actor | The authenticated principal only. The body must not contain `userAccountId`, `submittedBy`, or a permission list. | J2: participant authenticates on the main app. |
| Participating party | Derived in §2. | D-114 / D-115 |

`submitted_by_account_id` on `offer_version` (`data-models.md` §4.4) is the authenticated account id. It is not a second participant party.

### Request (proposed)

```json
{
  "opportunityId": "uuid",
  "unitPrice": "decimal string",
  "quantity": "decimal string",
  "organizationId": "uuid, omit for a natural-person participant"
}
```

The client does not send currency, submission time, registration number, or eligibility. Currency is the opportunity's announced pricing currency (`competition-rules.md`: all offers in an opportunity use that currency). `submission_time` and `registration_number` are assigned by the server (`competition-rules.md` §5.6).

Header `Idempotency-Key` is required. Its spelling, fingerprint algorithm, and TTL are not decided here (D-062 forbids inventing them). Scope is in §5.

### Response (proposed classes only)

J2 forbids inventing the error catalog. These classes are the approval target, not assigned status codes:

- **Created.** One new head and version 1. Body returns `offerId`, `offerVersionId`, `versionNo: 1`, `participantPartyId`, `submissionTime`, `registrationNumber`. No other party's data.
- **Replay.** Same caller, same key, equivalent input. Return that caller's original created response. Do not insert again.
- **Conflict.** Same caller and key with different input, or a concurrent in-flight execution of that key (D-062). No insert.
- **Ineligible.** Authoritative eligibility, authority, admission, or window check failed. No insert.
- **Verification unavailable.** A required source did not answer or returned a body that is not a valid decision. Distinct from ineligible. No insert. This is not a rejected offer and not a score of zero (`competition-rules.md` §4.2).

## 2. Actor and participating party

`data-models.md` §10, Decisions **D-114** and **D-115**:

- Natural person: `participant_party_id = user_account_id` of the authenticated actor. `organizationId` must be absent.
- Legal entity: `participant_party_id = organization_id`. The body may carry `organizationId` only as that party selector. The actor remains the authenticated account.

Server verification when `organizationId` is present, from `kyc-eligibility.md` (not from the client's claim):

1. The actor is the company's **current** active representative (`representative_authority`), not a pending or superseded row. Section 6: the existing representative stays active until `kyc:decide` approval; the proposed representative cannot submit before approval.
2. Signing authority is a **separate** approved check. Company-info evidence does not establish it. An active representative row is not by itself signing authority.
3. The legal entity's eligibility gate is evaluated for `organization_id` (CEO KYC, KYB, CEO/company relationship, and signing authority). The natural person's own Iranian checks do not replace that gate.

If either the representative binding or signing authority cannot be verified, the result is ineligible or verification-unavailable as in §4, and no row is written.

An actor must not be both organizer and participant in the same opportunity (`competition-rules.md` §2.5). The organizer party comes from the published opportunity, not from the body.

## 3. Admission sources that must pass before persistence

These are already decided. The write may persist only after all of them pass. Sources the server cannot read are listed in §7 and block approval of the endpoint.

| Check | Rule |
|---|---|
| Authenticated actor, not the body | J2; architecture JWT |
| One active offer per opportunity + participant party | D-105; `data-models.md` §4.3 unique key |
| Competition window `[start_time, end_time)` at millisecond precision | D-014, D-015, `competition-rules.md` §4.5 |
| Opportunity is Active | J2 edge case |
| Positive price and quantity; `0 < Q ≤ Qcap`; quantity on the absolute grid when it applies | §4.2, §4.3, D-012 |
| Indivisible opportunity: quantity is the entire opportunity quantity | §2.3 |
| Auction price above base and on the absolute grid; tender price below base and on that grid | §5.1, §5.2, D-011 |
| Announced currency only | competition-rules currency rule |
| Identity approved; incomplete, expired, rejected, or `under_review` blocks submission | `kyc-eligibility.md` §1, §12 |
| Legal entity: approved representative and separate signing authority | `kyc-eligibility.md` §1, §6, §12 item 4 |
| No active participation restriction | `kyc-eligibility.md` §8, §12 item 7 |
| No outstanding platform-fee debt | D-017, `fees-invoices-payment.md` §10, `kyc-eligibility.md` §12 item 8 |
| Opportunity rules accepted | `kyc-eligibility.md` §12 item 9 |
| Opportunity-specific prerequisites only when an approved source disclosed them | `competition-rules.md` §4.4; `kyc-eligibility.md` §12 item 10 |
| Required technical specifications and documents | `competition-rules.md` §4.2. The checklist catalog is still OPEN. Do not invent document codes. |
| First version scored and ranked in the same `PG-competition` transaction | D-061; equations stay in `competition-rules.md` §10 |

A stale PWA "eligible" flag is not one of these sources.

## 4. Check, then write

Inside the D-061 transaction, after the competition-local lock for `opportunityId` is held and immediately before the inserts:

1. Re-read published opportunity terms and the identity eligibility/authority decision for the derived party and actor.
2. If a source says not allowed, classify **ineligible**, roll back, write nothing.
3. If a source is unreachable, times out, or returns a body that is not a valid decision, classify **verification unavailable**, roll back, write nothing.
4. Only then insert.

There is no ratified predicate that freezes the identity decision for the rest of the commit. That residual gap is an owner decision in §7. The draft does not add a cache of an earlier allow.

## 5. Idempotency and concurrency

Decided by **D-062**: Redis is the idempotency store for offer submission. The same key and the same payload fingerprint return the cached original response. A fingerprint mismatch or a concurrent execution of the same key is a conflict. PostgreSQL is not the idempotency store. Key names, the fingerprint algorithm, and the TTL are not decided.

Proposed binding, which needs approval because D-062 does not state it:

- The Redis record is scoped to the authenticated actor plus this operation plus the client key. Another actor's reuse of the same client key must not read or return the first actor's offer.
- Equivalent input means the same fingerprint of `opportunityId`, derived `participantPartyId`, `unitPrice`, and `quantity`.
- Equivalent replay does not insert a second head or version.
- Different input with the same key is a conflict and does not insert.
- Concurrent equivalent requests do not create a second offer. D-062 rejects concurrent execution of the same key as a conflict.

## 6. Atomic head and first version

One `PG-competition` transaction (D-061, D-105, `data-models.md` §4.3–§4.4):

1. Lock the competition-local aggregate for the opportunity.
2. Run §4.
3. Insert `offer` (`status = active`, `current_offer_version_id` null).
4. Insert `offer_version` (`version_no = 1`, server `submission_time`, server `registration_number`, `submitted_by_account_id` = actor, `is_automatic = false`).
5. Set `offer.current_offer_version_id` to that version.
6. Upsert `ranking_entry` for that version in the same transaction (D-106).
7. Commit only if the audit record for this mutation can be durably accepted or outboxed (D-072, D-083).

If the version insert, the head update, ranking, or the required audit outbox fails, the transaction rolls back. No orphan `offer` head remains. A rejected attempt does not consume a registration number (a rejected amendment must not change the effective version's number, §5.6; the same rule applies to a rolled-back first insert).

## 7. Owner decisions still required

Approving this file requires explicit decisions on each item. None of them is settled by D-105.

1. Ratify the path `POST /api/v1/competition/offers` and the response classes in §1, including HTTP status codes (J2 OPEN).
2. Ratify how `competition-service` receives the main-plane actor. Architecture requires a JWT. The identity session header is a different credential.
3. Ratify the idempotency key name, fingerprint algorithm, and TTL (D-062), including the actor scope in §5.
4. Ratify the read contract `competition-service` uses for published opportunity terms (window, Active status, currency, base price, grids, `Qcap`, divisible flag, organizer party). It must not read `PG-opportunity` (D-061).
5. Ratify the identity read used for eligibility and for "current representative plus separate signing authority," and whether that decision is bound until commit (§4).
6. Ratify where "accepted the opportunity rules" is stored (`kyc-eligibility.md` §12 item 9). No column or API is specified.
7. Ratify the document and technical-specification catalog (`competition-rules.md` §4.2). It is OPEN. Do not invent codes.
8. Ratify opportunity-specific prerequisites only from an approved disclosed source (§4.4).
9. Ratify the transaction isolation level. D-061 does not.

Until those decisions are recorded, do not add the write endpoint. `OFFER_SUBMISSION_INTEGRATION.operation` stays `null`.
