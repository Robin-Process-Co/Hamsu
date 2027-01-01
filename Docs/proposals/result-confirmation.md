# Result confirmation and establishment of a transaction (D-291)

Owner of the topic: `competition-service` (confirmation, establishment, fee debt). Decision: D-291 (2026-12-29). This document is the contract that `identity-service`, `notification-service`, `contract-service`, `opportunity-service`, the Main PWA and the Admin Panel build against.

**Status:** contract, nothing in it is built yet. Every financial switch stays off (D-213). Section 9 lists what the owner has not decided; nothing here settles those points.

## 1. Rule

1. No signature, certificate or signature platform exists, and the undertakings and the fee conditions are not accepted again (D-282, D-288).
2. After the results are final and announced, the organizer and every selected participant each confirm with a one-time code. The code is a security control for confirming the result and authorizing the mutual disclosure. It is not a signature.
3. Both confirmations of an allocation must arrive inside the confirmation window: 24 hours from the announcement (`allocation.response_deadline_hours`, bound at publication, D-155).
4. When both confirmations of an allocation exist, the counterparties of that allocation are disclosed to each other. That disclosure establishes the transaction. The transaction and both fee debts are recorded at that moment, each debt with its own payment period (D-289).
5. A confirmation alone creates nothing. No disclosure means no transaction and no fee debt.

## 2. States of one allocation

| State | Meaning | Stored |
|---|---|---|
| Announced | selected, quantity reserved, both confirmations pending | `provisional`, window end in `reservation_expires_at` |
| One side confirmed | the organizer or the participant has confirmed; the other is pending | `provisional` plus the confirmation record |
| Establishment pending | both confirmed; the establishment waits because a party of the allocation is held or cannot be read (the hold of TD-049; the party itself is asked, not the account that confirmed), or the fee debts cannot be recorded. Nothing is disclosed and no debt exists. A job tries again; the wait lapses nothing, suspends nothing and charges nothing, and the window end no longer applies | `provisional` plus both confirmation records |
| Established | both confirmed, counterparties disclosed, transaction and fee debts recorded | `finalized`, `established_at` |
| Lapsed | the organizer confirmed and the participant did not confirm in the window; quantity released, next reserve considered under D-039 | `released`, cause `response_deadline_expired` (the existing name) |
| Suspended | the organizer did not confirm in the window, whether the participant confirmed (`organizer_not_confirmed`) or not (`both_not_confirmed`); referred to the Hamsu administrator for the review of section 10, which ends at the latest at its limit | `provisional`, suspension record |

- `finalized` keeps its stored name and now means "established"; no applied migration changes.
- Each allocation moves on its own. One allocation of a result can be established while another is pending, lapsed or suspended.
- No reserve is invited for a suspended allocation, neither while it is in review nor when the review closes it (D-353, section 10).
- A deadline moved for a verified disruption (section 7) keeps the state and changes only the window end.
- **Held window.** No window runs while the code cannot be asked for (`RESULT_CONFIRMATION_ENABLED` closed, section 6.1). An allocation selected then, or one whose window end arrives then, is held (`confirmation_window_held_at`): it is neither lapsed nor suspended, reads show `window_held` and no deadline, and code requests answer `CONFIRMATION_NOT_AVAILABLE`. When the code can be asked for again the allocation gets a full new window from that moment, and `allocation.confirmation_deadline_extended` states it. Limit: a window that was already running when the feature was closed and opened again before its end keeps its end.
- **Confirmations of the earlier rule.** A `confirmed_at` written before D-291 has no confirmation record and does not count. That participant confirms again with a code; until then the allocation is as unconfirmed by the participant.
- **The hold asks about the party (owner amendment of 2026-12-30 to D-291, OD-106).** A confirmation stands when the company's representative is replaced after confirming and before establishment. The establishment therefore reads the standing of each party itself from `identity-service` (`GET /internal/identity/party-standing/{partyId}`, `trading-party-identity.md` §4.5; never cached) and proceeds only when both are `clear`. `held`, an unknown reason, an error and no answer all make it wait. A company with another representative, or with none at that moment, is clear when its cases are approved. A fee debt is no reason here (OD-091 is open).
- **Referral of a waiting establishment.** A party held for a reason that does not end by itself (`TRADING_PARTY_SUPERSEDED`, `PARTY_HOLDER_UNCLEAR`) is referred to the administrator once (`establishment_referred_at`, `allocation.establishment_referred` with reason `party_held` and identity's reason name). A party that is only not verified waits without a referral. Nothing lapses and nothing is charged; when the party is clear again the establishment completes. What the administrator may do is not decided (OD-101).
- **Decline.** The participant has no decline action and no decline route (D-322). The route that still exists is removed with the implementation of that decision; stored records of an earlier decline are kept.

## 3. The organizer's confirmation of a set

- The organizer confirms all announced allocations of one result with one code.
- The confirmation is stored with the exact set it covered: for each allocation its id, participant party, quantity and price, and a digest of that list. `set_version` counts the sets of one opportunity.
- An allocation that did not exist in the confirmed set (a reserve selected later), or whose quantity, price or participant changed, is not covered. The organizer confirms it in a new set that contains only the allocations still uncovered. Covered allocations keep their confirmation.
- No participant ever reads the set, its size or another participant's row.

## 4. One transaction

Under the competition lock, in one database transaction of `competition-service`:

1. the second confirmation of the allocation is recorded;
2. the allocation becomes established (`established_at` = the server time of that transaction) and the disclosure authorization of this allocation is recorded for its two parties;
3. both fee debts are recorded (`fee_debt`, D-289), each due at establishment plus the bound payment period;
4. `allocation.established` and `fee.debt_posted` enter the outbox.

Either all four happen or none. A repeat of the confirmation, of the event or of the whole request changes nothing (one establishment and one debt per allocation and side, enforced by unique keys).

**Disclosure without waiting for an event.** The disclosure authorization is the row written in step 2. The counterparty read asks `competition-service` for it (`GET /internal/allocations/{allocationId}/disclosure`, section 6.3) at request time, so the counterparty is readable from the moment the transaction commits. `contract-service` keeps its own copy from `allocation.established` for the transaction record and contract tracking; that copy is never the authority for the debt.

**Hold (Decision D-304, which answers OD-091).** While a party of the allocation is identity-restricted or its identity verification is revoked, the disclosure is suspended, the establishment is held, no fee is recorded, and the case is referred for authorized review; no automatic penalty, transaction or fee debt follows. The review is not built yet.

## 5. The code (identity-service)

`identity-service` issues and checks the code. `competition-service` keeps the window, the set and the result. It never stores a code or a mobile number; the code passes through it once in the check call and must not reach logs, errors, events, the outbox or stored idempotency records.

Who may confirm: the account for which the participation context answers this party with `verified = true` (for a company its one active representative, D-290). `organizer.allowed` and `participant.allowed` are not asked (D-138).

Internal routes, not on the gateway, service token with audience `hamsu-result-confirmation`, one listed caller (`svc-competition-service`):

| Route | In | Out |
|---|---|---|
| `POST /internal/identity/result-confirmation/code` | `confirmation_id`, `role` (`organizer`, `winner`), `party_id`, `account_id` | `request_id`, `send_outcome` (`accepted`, `unknown`), `expires_at`, `resend_available_at` |
| `POST /internal/identity/result-confirmation/check` | the same four, `request_id`, `code` | `verified_at`, `authority_id` or null, `evidence_id` |
| `POST /internal/identity/result-confirmation/close` | `confirmation_id`, `role`, `party_id` | `verified: null`, or `verified: { verified_at, authority_id, evidence_id, account_id }` |

- `confirmation_id`: one per organizer set, one per allocation for a participant. The first call fixes its role and party.
- Code valid 5 minutes, single use. A new code voids the earlier ones. A resend never moves the window.
- Limits count per `confirmation_id` (wrong attempts, time between sends, sends per hour and day; values in `identity-service`).
- A repeated check of an already verified confirmation, by the same account or by the account that is the party's representative now, returns the first `verified_at`. `competition-service` takes the account from the session only.
- The window is compared with `verified_at`. After the window end `competition-service` asks for no code and checks none. A code asked for before the window end and entered after it is late.
- **No lost confirmation.** The check answers `verified_at`; a transaction of `competition-service` then records the confirmation. If the service stops between the two, identity still holds the verification, and either a repeat of the request or the lapse job below records it.
- **The lapse job.** At the window end, before it lapses or suspends anything, the job calls `close` for every confirmation of the allocation that is not recorded yet (the participant's, and the organizer's open sets that contain the allocation). `close` ends the open code of that confirmation, waits for a check still in flight, and answers what identity verified. A `verified_at` inside the window is recorded as the confirmation, and the allocation proceeds as confirmed (established if both sides exist). Otherwise the side counts as not confirmed; a check that arrives later is refused by identity, and a verification with a time at or after the window end is never recorded. While identity cannot be asked, the job waits and neither lapses nor suspends that allocation. The job and a confirming request both take the competition lock, so one of them sees the other's result.
- **The same request again.** A repeated confirm request for a side that is already recorded returns the recorded result when it carries the `request_id` of that confirmation or the confirmation was recorded by the lapse job; `CONFIRMATION_ALREADY_RECORDED` is for any other request.
- Refusals of identity, passed on under the codes of section 6.1: wrong or expired code 400; not acting for the party, no verified mobile or the participation reason 403; a confirmation asked for with another role or party, or a changed confirmer, 409; attempts, resend time and send limits 429 (per confirmation, and per account over all its confirmations); message not sent or not available 503. Wrong attempts carry over to the next code of the same confirmation.
- **What `close` ends.** `close` ends only the open code of that confirmation. It does not end the confirmation: a verification identity already holds stays, and its `verified_at` is final. `close` is idempotent; called again, also after a stop of either service, it answers the same verification or the same `null`.
- **A set with different window ends.** An organizer's set may hold allocations whose windows end at different times (a reserve invited later). The lapse job of the earliest one closes the set's open code. The `verified_at` of the set is compared with each allocation's own window end: it is recorded for the allocations whose window was still open at that time and for no other. A code that reached the organizer just before that close is void; a new one can be asked for the allocations still open, after the resend time.
- **Identity cannot be asked.** While `close` gets no answer the lapse job fails and runs again. Nothing lapses and nothing is suspended on an unanswered question.
- The confirmation message has its own message kind, route and switch in `notification-service` (off). No other code text stands in for it.

## 6. API of competition-service

### 6.1 Parties (gateway, session, own rows only)

| Route | Who | Purpose |
|---|---|---|
| `GET /api/v1/competitions/{id}/result-confirmation` | organizer | the open set and the state of every allocation of the result |
| `POST /api/v1/competitions/{id}/result-confirmation/code` | organizer | send a code for the open set (`set_id`, `set_version`) |
| `POST /api/v1/competitions/{id}/result-confirmation` | organizer | confirm the open set with `request_id`, `code`, `set_id`, `set_version` |
| `GET /api/v1/competitions/{id}/allocations/{allocationId}/confirmation` | selected participant | the state of the own allocation |
| `POST /api/v1/competitions/{id}/allocations/{allocationId}/confirmation/code` | selected participant | send a code |
| `POST /api/v1/competitions/{id}/allocations/{allocationId}/confirmation` | selected participant | confirm with `request_id`, `code` |

State of one allocation, as its own party reads it:

| Field | Meaning |
|---|---|
| `allocation_id`, `state` | `announced`, `awaiting_other_side`, `awaiting_you`, `established`, `lapsed`, `suspended` |
| `own_confirmed_at` | time of the caller's confirmation, or null |
| `other_side_pending` | true or false; nothing else about the other side |
| `confirm_deadline`, `server_time` | window end and the server clock; the device clock is never used |
| `established_at` | time of disclosure and establishment, or null |
| `end_reason` | `response_deadline_expired`, `organizer_not_confirmed`, `both_not_confirmed`, or null |
| `extension` | `{ disruption_id, previous_deadline, confirm_deadline }` or null |

The organizer's read adds `set_id`, `set_version` and the allocation ids the open set covers. After a code request the answer carries `request_id`, `code_expires_at`, `resend_available_at`, `attempts_left` and `send_outcome`.

Refusals (stable codes):

| Code | Status | Meaning |
|---|---|---|
| `CONFIRMATION_CODE_INVALID` | 400 | wrong or expired code (one answer for both) |
| `CONFIRMATION_ATTEMPTS_EXCEEDED` | 429 | too many wrong attempts; `retry_at` |
| `CONFIRMATION_RESEND_TOO_EARLY` | 429 | `resend_available_at` |
| `CONFIRMATION_SEND_LIMIT` | 429 | hourly or daily sends used up |
| `CONFIRMATION_DEADLINE_PASSED` | 409 | the window is over, or identity verified the code after it |
| `CONFIRMATION_SET_CHANGED` | 409 | the set named in the request is not the open set; read it again |
| `CONFIRMATION_ALREADY_RECORDED` | 409 | this side has already confirmed |
| `CONFIRMATION_NOT_OPEN` | 409 | lapsed, suspended or established |
| `CONFIRMATION_SMS_OUTCOME_UNKNOWN` | 503 | identity did not answer the code request in time; a message may have left, and no `request_id` is known. Ask for a code again after the resend time; a code that arrives from the unanswered request is void then. When identity itself answers that the provider's outcome is unknown, the request succeeds with `send_outcome: unknown` and its `request_id` |
| `CONFIRMATION_SMS_NOT_SENT` | 503 | surely not sent |
| `CONFIRMATION_NOT_AVAILABLE` | 503 | the identity route or the message switch is closed |
| `CONFIRMATION_REQUEST_INVALID` | 400 | the body is not a request id and a code (and, for the organizer, the set id and version) in the stated form |
| `CONFIRMATION_MISMATCH` | 409 | identity knows this confirmation under another role or party |
| `CONFIRMER_CHANGED` | 409 | the account that may confirm for the party changed after the code was sent; ask for a new code |
| `CONFIRMER_NOT_VERIFIED` | 403 | the account may not confirm for this party; carries the participation reason |

"Absent" and "someone else's" give the same 404.

Setting: the code routes of identity are called only when `RESULT_CONFIRMATION_ENABLED` of `competition-service` is the literal `true` and `IDENTITY_INTERNAL_URL` is set. Otherwise every code request and confirmation answers `CONFIRMATION_NOT_AVAILABLE`, and the lapse job waits as under "Identity cannot be asked". The reads stay open. The setting is no financial switch and changes none.

A held window and a waiting establishment are looked at again every `RESULT_CONFIRMATION_RETRY_SECONDS` (optional; 300 s without it). The pace is technical and no rule depends on it; a missing setting refuses nothing.

While a window is held, `allocation.created` and `reserve.invited` carry `window_held: true` and `confirm_deadline: null` (`reservation_expires_at` keeps the stored value and is no running deadline); the deadline comes with `allocation.confirmation_deadline_extended`.

A check that gets no answer from identity in time answers `CONFIRMATION_NOT_AVAILABLE`, although identity may have verified the code. The same request may be sent again: it returns the first result.

Activation and release order (conditions, not optional):

1. `notification-service` binds the new event names with or before this release (PR 203), and `opportunity-service` is released together with `competition-service`: it opens delivery details on `allocation.established`.
2. The Main client that calls the routes of this section is released together with this service; the earlier `POST …/confirm` no longer exists.
3. `RESULT_CONFIRMATION_ENABLED` stays closed until the counterparty disclosure read (sections 6.2 and 6.3) is released. D-291 creates the debt only at successful mutual disclosure, so no allocation may be established while the parties cannot read each other.
4. While it is closed no window runs (section 2, held window); opening it starts full windows.
5. Going back to the release before this one is not safe once allocations are held or confirmed under this rule: the earlier code releases every allocation whose stored window end has passed and counts no organizer confirmation. A rollback needs its own plan.
6. The release of `competition-service` that carries the internal disclosure read (section 6.3) is deployed, with its four caller settings, before `COUNTERPARTY_READ_ENABLED` is opened. `contract-service` reads a 404 of that address as "not disclosed", so against a release without the route every party of an established allocation would be refused as if nothing were established.
7. `ALLOCATION_RECORD_CONSUMER_ENABLED` is opened and its queue is verified before `RESULT_CONFIRMATION_ENABLED` is opened: the queue `contract.allocations` exists, is bound to `allocation.established`, and has a consumer. The consumer declares and binds the queue itself, so until it has started once there is no queue, and an establishment published then is lost to the record.

### 6.2 Counterparty

The counterparty read of an allocation is `GET /api/v1/contracts/allocations/{allocationId}/counterparty` (`contract-service`, a signed-in Main session). The reader's party comes from identity for that session; nothing the caller states is read as an authority. `contract-service` asks `competition-service` for the disclosure authorization at request time (section 6.3) and never answers from its own record.

- 200 `{ allocationId, establishedAt, side, counterparty }` for a party of an established allocation; `side` is the reader's own side (`organizer`, `participant`). `counterparty` holds the fields of Decision D-324 and the test mark of Decision D-362, and no other, `{ partyKind, name, companyName, representativeName, contactMobile, syntheticTest }`: for a person the name; for a company its name and the name of the representative who is active at the time of the read; and that person's verified mobile number in E.164, of any country. `representativeName` is null for a company without a representative now, and `contactMobile` is null when no number is verified. `syntheticTest` is true when the account behind the other party is or was a listed test account (Decision D-362 item 2), also after the listing ended; it is a label and opens nothing. This service never guesses it: when identity does not state it as a boolean, the read fails with 503 `COUNTERPARTY_DETAILS_UNAVAILABLE`. What identity states for a company without an active representative is `false` (no account stands behind the answer then), which is identity's rule and not a finding about the company. `counterparty` is `null` when identity shows nothing about the other party at that moment, which is an answer and not a refusal. No party id leaves the service, and no identifier, document, address or banking data is part of the answer. The fields are read from identity for every request (section 6.3); they are not stored, cached or logged by either service, and identity records each read.
- 409 `COUNTERPARTY_NOT_DISCLOSED` for everything else, without a difference: an allocation that is not established, an unknown id, an allocation of other parties, an account that acts for no party. The refusal reveals nothing about other allocations.
- 401 `UNAUTHORIZED` without a valid session. 503 `COUNTERPARTY_READ_NOT_AVAILABLE` while the read is closed; 503 `DISCLOSURE_UNAVAILABLE` or `IDENTITY_UNAVAILABLE` when a dependency gives no answer, which is never read as disclosed or as not disclosed. 503 `COUNTERPARTY_DETAILS_UNAVAILABLE` when the allocation is disclosed to the reader and the fields cannot be read now; it is never answered as `counterparty: null`.

Two settings of `contract-service`, each closed unless exactly `true`: `COUNTERPARTY_READ_ENABLED` (this route) and `ALLOCATION_RECORD_CONSUMER_ENABLED` (the consumer that writes the transaction record `allocation_transaction` from `allocation.established`, queue `contract.allocations`; it discloses nothing). The consumer must be open before `RESULT_CONFIRMATION_ENABLED` is opened, or allocations established meanwhile have no record; the read must not be open while the consumer is closed. The owner's field list is Decision D-324; the read stays closed until its release conditions (section 6.1) are met. Producer and exact delivery location (D-151) follow the same event: `opportunity-service` opens them on `allocation.established`, not earlier.

### 6.3 Internal reads (not on the gateway)

- `GET /internal/allocations/{allocationId}/disclosure`: `{ allocation_id, organizer_party_id, participant_party_id, established_at }` for an established allocation, 404 otherwise. Caller: `svc-contract-service`, which serves the counterparty read, with an audience of its own (`hamsu-allocation-disclosure-read`); closed until its four caller settings exist. Suspended, released and unconfirmed allocations answer 404 like an unknown id.
- `GET /internal/allocations/{allocationId}/counterparty?asking_party_id=…` (D-324), the same caller, audience and four settings: `{ allocation_id, established_at, side, counterparty }` when the allocation is established and the asking party is one of its two parties, 404 otherwise without a difference, and identity is then not asked. `competition-service` reads the other party from `identity-service` at that moment (`trading-party-identity.md` §4.8, which records the read with the allocation, the opportunity and the asking party) and passes the five fields on; the id of the counterparty is not returned. `counterparty` is null when identity answers that nothing is shown (its 404 and 409). 503 `PARTY_DISCLOSURE_UNAVAILABLE` when identity gives no answer of its contract.
- Admin reads: per allocation the confirmation of each side with its time, the window end and the remaining time, the transaction state, the disclosure time, the timeout or failure reason, the disruption adjustments and the referral state. Read only. Permission keys are not decided (section 9).

## 7. Disruption

`notification-service` records a verified platform or SMS-provider disruption and publishes it with `disruption_id`, `scope`, `started_at`, `ended_at`. `competition-service` moves the window end of every open confirmation by the part of the disruption that lies inside that window, records the previous and the new end with the `disruption_id`, and publishes `allocation.confirmation_deadline_extended`. No penalty follows. Who verifies a disruption is not decided, and neither is what happens when a disruption is verified after a window has already ended, the allocation was released and a reserve was invited (section 9, OD-103). Until then only windows still open are moved.

## 8. Events

Identifiers only; no name, contact detail, code or mobile number. All under the existing `allocation.#`, `reserve.#` and `fee.#` bindings.

| Event | Payload | Note |
|---|---|---|
| `allocation.created` | existing fields, plus `confirm_deadline` | the announcement; `reservation_expires_at` stays, equal to `confirm_deadline` |
| `reserve.invited` | existing fields, plus `confirm_deadline` | the same window for a reserve; the organizer gets a new set for it |
| `allocation.side_confirmed` | `allocation_id`, `opportunity_id`, `side` (`organizer`, `participant`), `confirmed_at`, `organizer_party_id`, `participant_party_id` | replaces `allocation.confirmed` |
| `allocation.established` | `allocation_id`, `opportunity_id`, `organizer_party_id`, `participant_party_id`, `established_at` | replaces `allocation.finalized` |
| `allocation.released` | existing fields; reason `response_deadline_expired` | the participant did not confirm |
| `allocation.released` | existing fields; reason `organizer_not_confirmed` | a review case was closed (section 10, D-353); no `reserve.invited` follows for its quantity |
| `allocation.confirmation_suspended` | `allocation_id`, `opportunity_id`, `reason` (`organizer_not_confirmed`, `both_not_confirmed`), `organizer_party_id`, `participant_party_id` | referred to the administrator |
| `allocation.confirmation_deadline_extended` | `allocation_id`, `opportunity_id`, `previous_deadline`, `confirm_deadline`, `disruption_id` (null with `reason` = `confirmation_not_available` for a held window), `organizer_party_id`, `participant_party_id` | section 7; a held window that starts (section 2) |
| `allocation.establishment_referred` | `allocation_id`, `opportunity_id`, `reason` (`party_held`), `identity_reason` (identity's reason name for the party: `TRADING_PARTY_SUPERSEDED`, `PARTY_HOLDER_UNCLEAR`; a name only), `referred_at`, `organizer_party_id`, `participant_party_id` | a waiting establishment referred to the administrator (section 2) |
| `fee.debt_posted` | as in `trading-party-identity.md` §4.3 | one per side, at establishment |

`allocation.confirmed` (with `signature_deadline`) and `allocation.finalized` are no longer published from the release that carries this change; `commitment.signed` is no longer read.

Message templates of `notification-service`, editable in the Admin Panel, texts approved by the owner: `confirmation.result_organizer`, `confirmation.result_winner`, `confirmation.awaiting_you`, `confirmation.established`, `confirmation.lapsed`, `confirmation.suspended`, `confirmation.deadline_extended`, and the code text with its send route.

## 9. Not decided

| Id | Question | Until answered |
|---|---|---|
| OD-091 (answered by D-304) | disclosure while a party is identity-restricted or revoked | suspended and referred for authorized review; the existing hold is the built part |
| OD-100 | answered by D-322: no decline action and no route | the decline route is removed with its implementation |
| OD-101 (answered by D-323 and D-353) | what the administrator may do with a suspended allocation; how long a confirmed participant is held and what they are told when the organizer does not confirm | the review of section 10: notes, one extension, cancellation and the automatic close at the limit |
| OD-102 (answered by D-324) | the fields disclosed for a person, an Iranian company and a foreign party | the field read is built (sections 6.2 and 6.3) and closed |
| OD-103 | who verifies a disruption and with which permission; permission keys of the admin reads; a disruption verified after a window has ended | only open windows are moved, and only when the verified event exists |
| OD-104 | whether invoices wait for establishment (D-109 creates them with the allocation) | invoices are unchanged; debt is recorded only at establishment |
| OD-105 | message texts, retention of the evidence, a party without a verified mobile, the per-account send limit | no text is activated; such a party cannot confirm (`CONFIRMER_NOT_VERIFIED`) |

Real SMS sending is not authorized; evidence on the stage is `SIMULATED` for the message and for the code delivery.

## 10. Review of a silent confirmation (Decision D-323)

Built in `competition-service` (`V21`, `competition/confirmation-review.ts`). It answers OD-101 of section 9 and replaces "referral and reads only" there. Not deployed, and nothing here runs while the confirmation itself is closed.

**The case.** The suspension of an allocation at the ordinary end of its window (section 2: the organizer alone was silent, or both were) opens one review case for that allocation, in the same transaction. The suspension time is the initial notice. The case carries its limit: the suspension time plus `result_confirmation.review_limit_hours` of the published configuration, with the version it was read from. The limit is fixed at the opening; no later publication, review or extension moves it. Without a usable published limit nothing is suspended and the window-end job is tried again. A winner who alone is silent never opens a case. Other allocations of the competition are not touched.

**Configuration.** Two settings of the registry, both read by `competition-service`: `result_confirmation.review_limit_hours` (documented 48) and `result_confirmation.review_extension_max_hours` (documented 24). 48 and 24 are the limits of the decision: the registry refuses a higher value, and the service refuses to use one. A lower value may be published.

**Commands.** Internal network only, under `/internal/marketplace/result-confirmations`, with the marketplace command client and the operator's own token like every marketplace command. Each takes its own permission key (`rbac.md`); no key stands for another and none is granted here. The recorded operator is the subject of the verified token.

| Route | Key | Effect |
|---|---|---|
| `GET /` and `GET /{allocationId}` | `result_confirmation:view` | the cases, open ones first by their limit (`includeClosed=true` adds the ended ones; at most 200), and one case with its record |
| `POST /{allocationId}/notes` | `result_confirmation:review` | a note of the reviewer (taking the case, findings, outcome). It changes nothing but the record and is not required before another command |
| `POST /{allocationId}/extension` | `result_confirmation:extend` | once per case, with a reason and whole `hours` from 1 to the published greatest extension: the suspension is lifted and the sides still missing get a window that ends after those hours and never after the limit of the case |
| `POST /{allocationId}/cancellation` | `result_confirmation:cancel` | administrative close of a case in review, with a reason: see "Closing a case" |

A case reads as `{ allocationId, opportunityId, state, openingReason, openedAt, limitAt, limitPassedAt, remainingSeconds, participantConfirmedAt, organizerConfirmedAt, confirmDeadline, extension { extendedAt, hours, endsAt, operatorId }, establishedAt, releasedAt, releaseReason, serverTime }`, and one case adds `steps[] { step, actorId, note, detail, recordedAt }`. `state` is `in_review`, `extended`, `establishment_pending`, `established` or `released`. No party identifier, amount, code or confirmation evidence is part of it.

Refusals: 400 `NOTE_REQUIRED`, `REASON_REQUIRED`, `EXTENSION_HOURS_INVALID`; 404 for an allocation without a case; 409 `REVIEW_NOT_OPEN` (also a cancellation while an extended window is open), `REVIEW_ALREADY_EXTENDED`, `REVIEW_LIMIT_PASSED`; 503 `CONFIRMATION_NOT_AVAILABLE` (no window is given while a code cannot be asked for), `CONFIGURATION_UNAVAILABLE`, `CONFIGURATION_INVALID`.

**The extension.** It publishes `allocation.confirmation_deadline_extended` with `disruption_id` null and `reason` = `review_extension`; the reviewer's own reason stays in the record of the case. Inside the extended window each side confirms itself, as in sections 3 to 5. At its end: both confirmed, the transaction is established as usual; only the winner silent, the ordinary release of section 2; the organizer or both silent again, the allocation is suspended again and the same case is back in review, with the same limit and no further extension. An extended window that ends while no code can be asked for is held like any other (section 2); when codes can be asked for again it starts anew with the hours of that one extension, never the ordinary window and never past the limit of the case, and when the limit has arrived meanwhile no window is given: the held window ends as any window does (identity is asked what it verified inside it, a silent winner alone is the ordinary release, a silent organizer returns the case to review). Two confirmations given inside their windows stand: when only the establishment was waiting (section 6), it may follow after the limit of the case.

**No command** confirms for a party, establishes a transaction, selects a winner, changes an amount, records a debt or lifts an identity hold.

**Closing a case (D-353).** A case is closed by a reviewer's cancellation or automatically at the limit, in both cases without confirmation, disclosure, fee or penalty. A case in review is always one whose organizer did not confirm, whether the winner confirmed or not, so the close is the same on both paths: the allocation is released with the reason `organizer_not_confirmed` (`allocation.released`), no reserve is invited, and its quantity stays unallocated: it is offered to nobody at any later release in the same competition either. No transaction is established and no debt or invoice is recorded. Other allocations and their records are not touched, and the outcome of the competition is decided as after any release: quantity that another allocation freed earlier and that still waits for its reserve keeps that reserve. When no allocation is left, it closes without a winner with the reason `organizer_not_confirmed`. The remainder publication (D-009) is unchanged by this rule. Under a limit of winners the closed allocation keeps its place, so quantity that was free only because of that limit is not offered to a reserve either; a reserve owed to an ordinary release of another allocation is still invited.

The cancellation needs a case in review. While an extended window is open it is refused (409 `REVIEW_NOT_OPEN`): the end of that window decides, as described above. At the limit a case in review records once that its limit passed (`limitPassedAt`) and is released. If a window of the extension is still open or held at that moment, the limit waits for its end and records nothing meanwhile: confirmations given inside the window stand, a silent winner alone is the ordinary release with its reserve, and a silent organizer returns the case to review, where the limit then closes it. A case whose limit was recorded before this rule was built stays open until a reviewer cancels it.

**Not built here.** Authorized pauses and a verified outage do not yet stop the limit of a case (D-325, D-330). No conflict-of-interest check is made between a reviewer and the parties.

**Record.** `confirmation_review` holds the case; its opening and limit never change, the extension and the passing of the limit are written once, and no case is removed. `confirmation_review_step` is the ordered record (`opened`, `noted`, `extended`, `window_restarted`, `returned`, `limit_passed`, `cancelled`) and only grows; `cancelled` (`V24`) carries the reviewer's reason. Neither table can be truncated (`V22`).
