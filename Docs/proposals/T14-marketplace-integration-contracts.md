# TASK 14 marketplace — integration contracts for TASK 13 and TASK 15

**Date:** 2026-12-22
**Status:** `DRAFT` — a proposal for the owning sessions. Nothing here is an approved contract, a ratified API, or a new decision. It records exactly what `opportunity-service` and `competition-service` (PR #33) call, emit and expect today, so the owners can accept, change or reject each item.
**Owners:** identity and Admin RBAC items → TASK 13 (identity-service, Admin shell, `rbac.md`). Notification items → TASK 15 (`notifications.md`, notification-service). TASK 14 changes none of their services.

Until an item is accepted, the marketplace side stays fail-closed as described per item.

---

## Part A — TASK 13 (identity, eligibility, Admin permissions)

### A.1 Participation context (consumed, synchronous)

> **Superseded in part by D-172:** version 1 of the answer, its authentication and its reason codes are in `proposals/trading-party-identity.md` §4. `partyId` may be null there. The table and sample below are the original request.

Both market services resolve the caller on every authenticated request. The first two calls already exist; the third is the gap.

| Call | Used for | Status |
|---|---|---|
| `GET {IDENTITY_BASE_URL}/api/v1/auth/session/me` with the caller's cookie → `200 {"userAccountId": "<uuid>"}` | Authentication | Exists |
| `GET {IDENTITY_BASE_URL}/api/v1/auth/session` with the caller's cookie → `200 {"csrfToken": "…"}`; compared with request header `X-Hamsu-CSRF` on every mutation | CSRF | Exists |
| `GET {IDENTITY_INTERNAL_URL}/internal/identity/participation-context/{userAccountId}` | Party and eligibility | Exists, version 1 (D-172); no role is allowed yet |

Requested response of the third call (`200`):

```json
{
  "partyId": "6f1c0c6e-0000-4000-8000-000000000001",
  "partyType": "natural_person",
  "organizer":   { "allowed": true,  "reasons": [] },
  "participant": { "allowed": false, "reasons": ["KYC_NOT_VERIFIED"] }
}
```

- `partyId` — the party the account acts for (D-105: one active offer per party). For a representative this is the represented organization, and the decision must already include representative authority (`kyc-eligibility.md`).
- `partyType` — `natural_person` or `legal_entity`. No other value is accepted.
- `organizer.allowed` / `participant.allowed` — the complete eligibility decision for publishing and for bidding: KYC/KYB status, representative authority, Under Review (D-075/D-081), unpaid-debt blocks. The market services do not re-derive any of these.
- `reasons` — stable machine codes for display only. The market services return them to the caller and never branch on them. The code list is TASK 13's to define.
- Transport: backend network only, never routed by Kong. The request carries `x-hamsu-caller: opportunity-service | competition-service`. Service authentication for this route is TASK 13's choice (the D-141 pattern is the existing precedent).
- Not cached by the market services: the decision is read on each mutation so a revoked eligibility takes effect immediately.

Current behaviour without it: any answer other than a well-formed `200` → `503 PARTICIPATION_CONTEXT_UNAVAILABLE`; `allowed: false` → `403 PARTICIPATION_NOT_ALLOWED` with the reasons. No create, submit, offer, withdrawal, confirmation or automatic-bid instruction is possible. Reading the public marketplace list needs a session only.

Open for TASK 13: (1) accept or replace the route and shape; (2) the reason-code list; (3) whether an account can act for more than one party, in which case a party selector is needed and this shape is insufficient.

### A.2 Organizer self-cancellation counter (event, emitted by `opportunity-service`)

`PG-identity` owns the counter and the Under Review state (`data-models.md` §2.10, D-049/D-050/D-075). `opportunity-service` does not count; it emits one event per cancellation on exchange `hamsu.domain` (topic), routing key `opportunity.cancelled`:

```json
{
  "event_id": "uuid", "event_type": "opportunity.cancelled", "timestamp": "ISO-8601",
  "aggregate_id": "<opportunity_id>", "actor_id": "<userAccountId | admin operator id>",
  "anonymous_alias": null, "correlation_id": "…", "schema_version": 1,
  "payload": {
    "opportunity_id": "uuid",
    "organizer_party_id": "uuid",
    "cancelled_by": "organizer",
    "previous_state": "Published",
    "reason": "free text, 3–2000 characters",
    "counts_toward_self_cancel": true,
    "cause": "organizer",
    "quota_restoration": "not_eligible",
    "platform_failure_recorded": false,
    "penalty_points": -1,
    "penalty_config_version_id": "uuid"
  }
}
```

- `cancelled_by`: `organizer` or `admin`. Administrative cancellation carries `counts_toward_self_cancel: false`, `penalty_points: null`.
- `counts_toward_self_cancel` is `true` only for an organizer cancelling a `Published` opportunity before start (D-024). Deleting a draft emits nothing.
- `penalty_points` is the configured value at the time (`cancellation.self_cancel_penalty_points`, default −1) with its configuration version.
- `cause` (TD-019, TD-023) and `quota_restoration` (D-241, D-253) are added fields; a consumer that does not know them ignores them. `cause` is `organizer` for the organizer's own cancellation; for an administrative one `platform_failure` when the platform's own record shows it, else `other`. `quota_restoration` is `restored`, `not_eligible`, `day_ended` or `not_consumed`. A cause other than `organizer` never carries a penalty or a self-cancel count. `platform_failure_recorded` says whether the platform had recorded its own refused start on the opportunity; with cause `organizer` it changes nothing today (OD-075 is open).

Expected of the identity consumer (TASK 13): increment the counter once per `event_id` (delivery is at-least-once), apply the configured threshold (default 3) and set Under Review; the next participation-context answer then returns `organizer.allowed: false`. The threshold is not evaluated on the marketplace side.

Not emitted today, needs an owner answer: whether the counter is per organization or per acting account when a representative cancels (the event carries both `organizer_party_id` and `actor_id`).

### A.3 Admin permission decisions required

Admin marketplace commands go from the Admin backend to `/internal/marketplace/…` with a dedicated client (`azp = MARKET_COMMAND_CLIENT_ID`, `aud = MARKET_COMMAND_AUDIENCE`; separate from the KYC command client). The Admin backend states the permission it verified for the operator in `x-admin-permission`; the service accepts a command only when that key equals the catalogue key compiled into the service for the command. A command with no catalogue key returns `403 PERMISSION_KEY_NOT_APPROVED` for everyone, including the Super Admin. **Update 2026-12-23 (TASK 14N):** the earlier `MARKET_COMMAND_KEY_<COMMAND>` environment lookup is removed from the Admin backend and from both services. No environment variable, header or stored grant can make an unresolved command usable; a key becomes usable only through a recorded owner decision, `rbac.md` §15 and a code change. The isolated bench can therefore no longer exercise review, approval, rejection, monitoring or invalidation through the Admin; those paths are covered by service tests that call the domain functions directly, which is simulated authorization and not an operational one.

| Command | Route (backend network only) | Catalogue key today | Decision needed |
|---|---|---|---|
| Review queue and opportunity detail | `GET /internal/marketplace/opportunities[/{id}]` | none | key name; who holds it |
| Approve publication | `POST …/opportunities/{id}/approve` | none | key name; D-018 forbids self-approval — see below |
| Reject publication (reason required) | `POST …/opportunities/{id}/reject` | none | key name |
| Administrative cancellation (reason required) | `POST …/opportunities/{id}/cancel` | `opportunity:cancel` (rbac.md §15) | none — in use |
| Competition monitoring, ranking with party ids, allocations, invoices | `GET /internal/marketplace/competitions[/{id}]` | none | key name; this view shows participant party ids before the disclosure gate |
| Exceptional offer invalidation (reason and calculation impact required) | `POST …/competitions/{id}/offers/{offerId}/invalidate` | none | key name; whether a second approver is required |

Also for TASK 13 / the owner:

1. The keys must be added to `rbac.md` §15, to `GRANTABLE_PERMISSION_KEYS` in `admin/src/lib/admin-rbac.ts` and, if intended, to the Super Admin day-one set. **Update 2026-12-23 (D-149):** the owner approved `catalog:view`, `catalog:manage`, `catalog:publish` and `opportunity_document:review`. TASK 14L added them to `rbac.md` §15 and, as four additive lines, to `GRANTABLE_PERMISSION_KEYS`; they are in no day-one set. **Update 2026-12-26 (D-189):** keys are registered in `admin/src/lib/permission-registry.ts`, and the Super Admin holds the active ones without a grant. No TASK 13 branch touched that file at the time. The six commands in the table above still have no key.
5. **Automatic bidding (D-152)** asks `participation-context` (A.1) for the account that configured the instruction before every automatic submission, with no user session. A.1 must therefore be callable service-to-service by account id. Until it exists every automatic check is held as `eligibility_unverified` and submits nothing.
2. D-018 (the submitter must not approve their own opportunity) compares the Admin operator id with the Main account that submitted. Admin and Main identities are separate providers, so the comparison can never match. A rule for linking, or an explicit statement that the separation itself satisfies D-018, is needed.
3. Marketplace pages are not in the Admin navigation registry (TASK 13 owns the shell). The four pages exist under `/marketplace/…`; the menu entries and their visibility rule are TASK 13's to add.
4. `organizer:clear_under_review` and `organizer:reset_self_cancel_count` exist in the catalogue; their commands belong to identity-service and are not implemented by TASK 14.

---

## Part B — TASK 15 (notifications)

### B.1 Transport and envelope

Exchange `hamsu.domain` (topic, durable); routing key = `event_type`; persistent, publisher-confirmed messages from a transactional outbox (D-065). Delivery is at-least-once: consumers must deduplicate on `event_id`. Ordering across events is not guaranteed; use `timestamp` and the payload instants.

```json
{ "event_id": "uuid", "event_type": "…", "timestamp": "ISO-8601 (UTC, ms)",
  "aggregate_id": "uuid", "actor_id": "<account id> | system | null",
  "anonymous_alias": "P-007 | null", "correlation_id": "… | null",
  "schema_version": 1, "payload": { } }
```

All quantities, prices and amounts are decimal strings. All identifiers are UUIDs. All instants are ISO-8601 UTC.

### B.2 Events and payloads (`schema_version` 1)

Baseline identifiers are those listed in `architecture.md` §3.3. Identifiers marked **new** are emitted by the code but are not in that list; they need the owner's acceptance before any consumer depends on them.

**From `opportunity-service`** (`aggregate_id` = `opportunity_id`)

| Event | Payload |
|---|---|
| `opportunity.approved` | `opportunity_id`, `organizer_party_id`, `approvals` (int), `required_approvals` (int). Sent for every approval; the opportunity is approved when `approvals` reaches `required_approvals` |
| `opportunity.rejected` **new** | `opportunity_id`, `organizer_party_id`, `reason` |
| `opportunity.published` | `opportunity_id`, `organizer_party_id`, `title`, `competition_mode` (`auction`/`tender`), `divisible`, `transaction_currency`, `price_unit`, `quantity_unit`, `qcap`, `qmin`, `quantity_step`, `base_price`, `price_step`, `max_price_step`, `price_weight`, `quantity_weight`, `min_allocation_quantity`, `min_total_allocation`, `max_winner_count`, `full_completion_required`, `automatic_extension_enabled`, `start_time`, `end_time`, `withdrawal_deadline`, `rule_version`, `is_remainder`, `parent_opportunity_id` — the authoritative field list is `parameterPayload` in `services/opportunity-service/src/opportunity/model.ts` |
| `opportunity.activated` **new** | `opportunity_id`, `rule_version`, `bound_config_version_id`, `activated_at` |
| `opportunity.cancelled` **new** | see A.2 |
| `opportunity.remainder_not_published` **new** (name by MasterAgent, D-224 / D-226) | `opportunity_id` (the parent), `organizer_party_id`, `created_by_account_id` (the account that created the parent), `reason` (`inherited_minimum_exceeds_remaining_quantity`, `remaining_quantity_off_grid`, `parent_conditions_not_bound`, `would_end_after_delivery_start`), `remaining_quantity`, `extension_consumed: true`. Emitted once per chain. No consumer and no notification template exist yet. |

**From `competition-service`** (`aggregate_id` = `opportunity_id`, except `fee.invoice_issued` = `invoice_id`)

| Event | Payload |
|---|---|
| `offer.submitted`, `offer.revised` | `opportunity_id`, `offer_id`, `offer_version_id`, `version_no`, `registration_number`, `submission_time`, `unit_price`, `quantity`, `is_automatic`, `rule_version`; envelope `anonymous_alias` set |
| `offer.rejected` | `opportunity_id`, `offer_id` (null when the party has no offer yet), `reason_code`, `is_automatic` |
| `offer.withdrawn` **new**, `offer.invalidated` **new** | `opportunity_id`, `offer_id`, `participant_party_id`, `reason`, `exited_at` |
| `offer.autobid_stopped` **new** | `opportunity_id`, `participant_party_id`, `reason` |
| `offer.autobid_suspended` **new (D-152)**, `offer.autobid_resumed` **new (D-152)** | `opportunity_id`, `participant_party_id`, `reason` (`compliance_incomplete`, `participation_not_allowed`, `eligibility_unverified`). Emitted once per change of the hold reason. Recipient: that participant only |
| `competition.allocation_started` **new** | `opportunity_id`, `closed_at` |
| `allocation.created`, `reserve.invited` | `allocation_id`, `opportunity_id`, `offer_id`, `participant_party_id`, `organizer_party_id`, `accepted_quantity`, `unit_price`, `transaction_currency`, `rank`, `status` (`provisional`), `is_reserve_invitation`, `reservation_expires_at`, `invoice_ids` (two, or empty while invoice issuance is disabled, D-205: the terms are then kept as obligations and no `fee.invoice_issued` follows); envelope `anonymous_alias` set |
| `allocation.confirmed` **new** | `allocation_id`, `opportunity_id`, `offer_id`, `participant_party_id`, `organizer_party_id`, `confirmed_at`, `signature_deadline` |
| `allocation.released` **new** | `allocation_id`, `opportunity_id`, `offer_id`, `reason`, `released_at`, `participant_party_id`, `organizer_party_id` (the two party ids added for TD-036) |
| `reserve.expired` | `allocation_id`, `opportunity_id`, `reason`, `participant_party_id`, `organizer_party_id` (the two party ids added for TD-036) |
| `competition.cancellation_recipients` **new** (TD-036, D-024) | `opportunity_id`, `cancelled_at`, `page`, `page_count`, `participant_party_ids` (at most 500). Published by `competition-service` when it applies `opportunity.cancelled` to an open competition: the parties that hold an effective offer at that instant, each once, ordered by id. No offer, no event. A cancellation that finds the competition already closed names nobody. The organizer is named by `opportunity.cancelled` |
| `allocation.finalized` **new** | `allocation_id`, `opportunity_id`, `finalized_at`, `participant_party_id`, `organizer_party_id` (the two party ids added for D-151; `opportunity-service` consumes this event to disclose delivery details to that participant only) |
| `fee.invoice_issued` | `invoice_id`, `invoice_number` (D-180, added on PR #44), `allocation_id`, `opportunity_id`, `liable_party_id`, `liable_side` (`organizer`/`winning_participant`), `fee_amount_irr`, `fee_basis_amount`, `fee_rate_percent`, `tariff_model`, `tariff_config_version_id` |
| test mark on `fee.invoice_issued`, `fee.invoice_settlement_changed`, `allocation.established` (built, not merged; agreed with the notices' owner) | payload `synthetic_test`, always stated: a boolean on the two invoice events; on `allocation.established` a boolean or null. On the two invoice events it is the invoice's own mark (D-362 item 4), which never changes; on `allocation.established` it is true when the transaction was established where only test accounts may act and both parties were reported as listed test accounts at that moment, false when one of them was read as not listed or the environment's own gates decide, and null when neither can be said because identity could not be read: null means "not known" and is never a "no". The listing is read for this whether or not invoice issuance is enabled. null can occur only where only test accounts may act, so a notice labels a null mark as a test; in development and production the mark is false and stays unlabelled (MasterAgent ruling of 2027-01-01). When a transaction is established does not depend on this reading. An event sent before this has no such field (`fee.invoice_issued` stated it only when true): a reader takes that as unknown and labels only on true. The mark says "established under the test rule", equal to the mark of the invoices of that transaction; it does not say "this is a test environment". So on a test server a transaction with a party that is not a listed test account states false, gets no invoice, and its notice carries no test label (MasterAgent ruling of 2027-01-01). No `schema_version` change |
| test mark on `allocation.created`, `reserve.invited`, `allocation.side_confirmed`, `allocation.confirmation_deadline_extended`, and on `allocation.released`, `reserve.expired`, `allocation.confirmation_suspended`, `allocation.establishment_referred` (the last four state what was read before the end of the window or before the establishment attempt; a release for another cause than the end of a window states null where only test accounts may act) (built, not merged; MasterAgent ruling of 2027-01-01 with the notices' owner: required before any notice switch opens on Test/Stage) | payload `synthetic_test`, always stated, a boolean or null, with the meaning it has on `allocation.established`: what identity said about the organizer and the participant of that allocation, read just before the event and never stored; false where the environment's own gates decide, and there nobody is asked. null, "not known", where only test accounts may act and an answer could not be read or nobody was asked on that path: every `reserve.invited`, a selection that was resumed after a wait, and an extension given by the window job after the confirmation feature was closed when one party could not be read. A confirmation that the window job records at the end of a window (identity had verified it and the answer was lost) states the reading made before that end. The whole reading for a mark has one limit of 15 s; past it the mark is null and the event is sent. Not tested under the test rule: `reserve.invited`, the extension of a review case, and an offer made between the reading and the end. The extension of a review case states true there, because that command goes on only for two listed test accounts. The mark of one allocation can differ between its events when the list changed in between; the one on `allocation.established` is the one its invoices follow. Nothing is decided by this reading: selection, windows and establishment do not depend on it. An event sent before this has no such field. Tests: competition `invoice-issuance.test.ts` (the three environments, one side listed, identity unreadable, development). |
| `fee.invoice_issuance_changed` **new** (D-205) | `change_id`, `enabled`, `previous_enabled`, `changed_at`; envelope `actor_id` is the operator. One per recorded change of the invoice issuance state; nothing consumes it yet |
| `fee.account_text_changed` **new** (built, not merged) | `version_no`, `previous_version_no`, `has_text`, `text_sha256` (null without a text), `test_content`, `entered_at`; envelope `actor_id` is the operator. One per entered version of the fee account text; the text itself is not in the event; nothing consumes it yet, so it is not an audit record (D-199 item 3 open) |
| `contract.rejection_reason_text_changed` **new** (built, not merged; sender contract-service) | `reason_code`, `version_no`, `previous_version_no`, `text_sha256_fa`, `text_sha256_en` (null without a text), `entered_at`; envelope `actor_id` is the operator. One per entered version of a rejection reason text; the texts are not in the event; it leaves only while the payment publisher of contract-service is on; nothing consumes it yet, so it is not an audit record |
| `competition.closed_allocated` **new** | `opportunity_id`, `allocated_quantity`, `remaining_quantity`, `winner_count`, `decided_at` |
| `competition.closed_no_winner` **new** | `opportunity_id`, `organizer_party_id`, `reason` (a closure code such as `no_valid_offer`, `minimum_total_not_met`, `full_completion_not_met`, `reserves_exhausted`), `decided_at` |
| `competition.remainder_requested` **new** | `opportunity_id`, `remaining_quantity` — internal to the two market services; not a notification trigger |

Not emitted: a rank-change event per participant. Live rank is delivered to open workspaces over SSE (D-074). A "you were outbid" notification (`notifications.md` §4) therefore has no event today; whether it should exist, and its rate limit, is an owner decision.

### B.3 Confidentiality restrictions (binding on any consumer)

1. These are internal events. `participant_party_id`, `organizer_party_id`, `liable_party_id` and `actor_id` are routing inputs only. They must never be rendered, and a party id must never be resolved to a name or contact detail in a message to the other side before the disclosure gate of `commitment-contract-tracking.md` (D-113).
2. A message about a competition to anyone other than the offer's own party may reference a participant only by the envelope `anonymous_alias`. An alias is unique within one opportunity and meaningless across opportunities.
3. Other participants' prices, quantities and scores are visible in the live ranking by alias; no notification may attach another participant's values to a party identity.
4. `offer.rejected.reason_code`, `offer.invalidated.reason` and the invalidation's calculation-impact text concern one participant and go to that participant only. The free-text `reason` of an administrative cancellation or rejection is written by an operator; whether it is shown verbatim to the organizer or to participants is not decided.
5. `allocation.created` / `reserve.invited` name both sides. The winner may be told its own result; the organizer may be told that a provisional winner exists by alias, quantity and price — not who it is.
6. "Provisional selection" must not be worded as a concluded contract (D-038): it lapses at `reservation_expires_at` or at `signature_deadline`.

### B.4 Recipient eligibility dependencies

| Need | Source | Status |
|---|---|---|
| Party → notifiable accounts and channels (company versus representative addressing) | identity-service | Not available; `notifications.md` §5 leaves the matrix unspecified |
| Whether a recipient is still verified at send time (unverified accounts receive no market notifications) | identity-service eligibility | Same decision source as A.1; an event's party ids prove eligibility only at the time of the action |
| Who may be told that an opportunity was published (all eligible participants, subscribers, nobody) | owner decision | Open |
| Participants of a cancelled or closed competition | `competition-service` holds the participant list per opportunity; it is not in the events | A read contract or a fan-out event is needed; not built |
| Administrative escalation recipients (reserves exhausted, finalization hold) | Admin RBAC | Open; the hold reason is visible in the Admin competition view only |

No notification is sent by TASK 14 code. No consumer queue is declared for notification-service.

### A.4 Identity handoff — what the participation-context answer must cover

This is the consolidated list for the identity owner. It restates approved rules with their source and marks what is missing; it defines no new eligibility rule. An approved KYC or KYB decision alone is not trading eligibility: the answer is the conjunction of every gate in `kyc-eligibility.md` §12 that identity owns. The market services compute none of it and keep no default.

| Subject | Approved rule (source) | In `identity-service` at `f47d42f` | What the contract needs | Status |
|---|---|---|---|---|
| Request | A.1 | No route | `GET /internal/identity/participation-context/{userAccountId}`, backend network only, callable without a user session (automatic bidding, D-152) | Missing |
| Service authentication | `architecture.md` internal-call rules; D-141 as precedent | KYC command routes verify an Admin IdP client token; nothing exists for Main-plane service callers | The callers are `opportunity-service` and `competition-service`. `x-hamsu-caller` is a label, not authentication. The mechanism (client-credentials token with a dedicated audience, or mutual TLS) is identity's to choose | **OPEN** |
| Response shape | A.1 | — | `partyId`, `partyType`, `organizer.allowed`, `participant.allowed`, `reasons[]`. Anything else, or any non-200 answer, is treated as "cannot verify" and refused with 503 | Draft, not ratified |
| Reason codes | `kyc-eligibility.md` §10 (user-facing status and privacy) | None | Stable machine codes, shown to the user and never branched on. Candidates that follow from §12 only: identity not approved, representative authority not approved, foreign path incomplete, active restriction, outstanding fee debt, organizer under review, account not active. The list, its wording and which codes may be shown to the user are not decided | **OPEN** |
| Natural and legal persons | D-114, D-115, D-172 | `user_account`, `organization`, `organization_membership`, `representative_authority` tables exist | `partyId` is the generated trading-party id of the person, or of the legal entity acting through an approved representative; `partyType` says which | Built in D-172; answers no caller yet |
| Party selection | — | — | Whether one account may act for more than one party. If yes, the request needs a party selector and A.1 is insufficient as drafted | **OPEN** |
| KYC and KYB decision | `kyc-eligibility.md` §2–§4, §12 gates 2–5 | `verification_case`, `verification_check`, decision audit exist | Included in `allowed`; not exposed separately to the market | Data exists; not connected |
| Account lifecycle | `user-registration-authentication.md` | `registration_lifecycle` on `user_account`; `session/me` returns `participationBlocked: true` for every account | An account that is not active is `allowed: false` for both roles | Not connected |
| Restrictions | D-053; `data-models.md` §2.9 `participation_restriction` | Table not created | Active manual restriction → `allowed: false` with its code | Missing |
| Fee debt | D-017; `fees-invoices-payment.md` §10; gate 8 | No source of debt state | Overdue platform-fee debt bars both roles (D-289; a debt inside its payment period does not). Identity needs a debt signal from the financial owner; the market emits invoices but does not decide debt | Missing; signal source **OPEN** |
| Organizer Under Review | D-024, D-049, D-079; `data-models.md` §2.10 | Table and consumer not created | `organizer.allowed: false` while under review; cleared by `organizer:clear_under_review` | Missing |
| Cancellation events | A.2; D-065 | No message consumer of any kind | Consume `opportunity.cancelled` at-least-once; count once per `event_id`; ignore `counts_toward_self_cancel: false`; a replayed or reordered event must not change the count twice. Whether the count is per organization or per acting account is not decided | Missing; scope **OPEN** |
| Rules acceptance | §12 gate 9 | — | Owned by the market (`opportunity-service` compliance record). Not part of this answer | Implemented in the market |
| Decision evidence | §12 gate 11 | — | The gate decision is to be recorded with the verification and configuration versions. The draft answer carries no version or decision id, so the market can record only the time and the outcome. Adding `decisionId` / version fields to the answer is identity's decision | **OPEN** |
| Change during an active competition | D-152 | — | The answer is read on every mutation and before every automatic submission and is never cached. `allowed: false` or no answer: new manual offers are refused, automatic submissions are held and not caught up, existing valid offers stay. The first `allowed: true` resumes. Whether a restriction should also withdraw existing offers is not specified by any decision | Market side implemented; withdrawal question **OPEN** |

---

## Part C — SESSION 3 (shared private object storage and antivirus)

`opportunity-service` contains no storage or scanner service of its own. It needs the following from the shared infrastructure, and refuses every upload, download and submission that depends on a missing part (D-148 item 4). Nothing below changes a deployment file; the values are supplied to the service at deployment.

### C.1 Object storage (S3 API)

| Item | Contract |
|---|---|
| Operations used | `PUT Object` and `GET Object` only, path-style addressing, AWS Signature V4, over the backend network |
| Settings | `DOCUMENT_S3_ENDPOINT`, `DOCUMENT_S3_BUCKET`, `DOCUMENT_S3_REGION`, `DOCUMENT_S3_ACCESS_KEY`, `DOCUMENT_S3_SECRET_KEY` (secret delivery per the Vault rules of the owning session; never in the repository) |
| Bucket | One private bucket for marketplace documents; no public policy, no website endpoint, no presigned URL issued by the storage |
| Object keys | `documents/<48 hex characters>`; random, carrying no file name and no party or opportunity id |
| Credentials | Write and read on that bucket only; no list, no delete, no bucket administration |
| Deletion and retention | Not performed by `opportunity-service`. A removed attachment keeps its object; retention is an owner decision (D-148, unresolved) |
| Size | Objects up to the published `documents.max_file_bytes` (10 MB) |

### C.2 Antivirus scanner

| Item | Contract |
|---|---|
| Protocol | clamd `INSTREAM` over TCP on the backend network |
| Settings | `CLAMAV_HOST`, `CLAMAV_PORT`, `CLAMAV_MAX_SIGNATURE_AGE_HOURS`; without a decided age there is no scanner |
| Answers | `stream: OK` → clean; `stream: <name> FOUND` → infected. Any other answer, a timeout or a refused connection leaves the file quarantined and the scan job is retried |
| Limits | The scanner's `StreamMaxLength` must be at least `documents.max_file_bytes`; otherwise large clean files stay quarantined |
| Image | To be selected and pinned by digest under D-132 by the owning session. TASK 14 tested only against a protocol stub |

### C.3 Configuration values (config-service read model)

`documents.max_file_bytes` (10485760), `documents.max_total_bytes` (52428800), `documents.max_participant_total_bytes` (52428800), `documents.download_url_ttl_seconds` (300). Each is read with its configuration version; a missing value refuses uploads or downloads.

### C.4 Signed downloads

`DOCUMENT_URL_SIGNING_KEY` (at least 32 characters, secret). Rotating it invalidates outstanding links, which live five minutes.

### C.5 Health

`/health` and `/ready` of `opportunity-service` do not depend on storage or the scanner, so an outage there does not take the marketplace down. Document readiness is observable as: uploads answer `503 DOCUMENT_STORAGE_UNAVAILABLE`; files stay `scan_status = pending` and their `document_scan` jobs stay pending. A dedicated readiness probe for documents is **not implemented**; if the owning session wants one, the proposed shape is `GET /internal/marketplace/documents/readiness` → `{ "storage": bool, "scanner": bool, "signingKey": bool, "limits": bool }`, backend network only.

### C.6 Gateway

Uploads are raw request bodies on `POST /api/v1/opportunities/{id}/documents`. The public edge and Kong must accept a body of `documents.max_file_bytes` plus headers on that route (Kong and nginx default to 1 MB). TASK 14 changed neither. **Update 2026-12-24 (owner authorization, D-156):** the route-specific 12 MiB limit at edge, Kong and the service's raw parser is specified in `operations-runbooks.md` §1.13. It is not deployed until separately authorized. Downloads are served by `opportunity-service` through the existing `/api/v1/opportunities` route with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`; the gateway must not cache them.

### C.7 Infrastructure handoff — consolidated requirements and open policies

Nothing here selects a product or changes a deployment file; live storage and antivirus are not connected by TASK 14.

| Subject | Approved baseline | Present in the repository at `f47d42f` | Required before real use | Status |
|---|---|---|---|---|
| Object storage | S3 API, private encrypted buckets (D-086) | `docker-compose.dev.yml` runs one S3-compatible store for development; no marketplace bucket or credential is defined | C.1: a dedicated private bucket; a credential limited to put and get on it; the five `DOCUMENT_S3_*` values delivered through Vault | Not provisioned |
| Antivirus | Scan before release (`architecture.md` §6, D-148) | No scanner service in any compose or deployment file | C.2: a clamd-protocol scanner on the backend network, image selected and digest-pinned under D-132 by the infrastructure owner; `StreamMaxLength` ≥ 10 MB | Not provisioned; product choice **OPEN** |
| Upload size, every ingress layer | 10 MB per file (D-148) | `infra/nginx/main-https.conf.template` raises the body limit for the Visual KYC route only; every other route, the document upload included, keeps the nginx default of 1 MB. Kong sets no limit for the route | A route-scoped limit of 10 MB plus headers on `POST /api/v1/opportunities/{id}/documents` at the public nginx and at Kong, with no wider change. Until then files above 1 MB are refused at the edge before the service sees them | Configured in the repository at 12 MiB (`operations-runbooks.md` §1.13); not deployed |
| Totals | 50 MB per opportunity; 50 MB per participant per opportunity (D-148) | Enforced in `opportunity-service` inside the upload transaction, including concurrent uploads and replacement | Configuration values of C.3 published by config-service | Implemented; values needed |
| Signing key | Five-minute signed download links (D-148) | `DOCUMENT_URL_SIGNING_KEY` read from the environment; without it no link is issued | A Vault-managed secret of at least 32 characters, with a rotation procedure. Rotation invalidates outstanding links only | Not provisioned |
| Quarantine and scanning | D-148 item 4 | Every upload is stored as `scan_status = pending` and is unreadable by anyone but its uploader's status view; a `document_scan` job moves it to `clean`, `infected` or back to retry. No scanner, an unreachable scanner or an unclear answer never yields `clean` | Monitoring of files that stay pending; alerting is the operations owner's | Implemented; observability missing |
| Access authorization | D-148, D-151 | Decided per request in `opportunity-service`; storage is never reached by a browser | — | Implemented |
| Retention and deletion | Opportunities are never physically deleted (`opportunity-publishing.md`) | No object is ever deleted; a removed attachment keeps its object | Retention period for document objects and for removed or rejected files; who may delete; legal-hold behaviour | **OPEN** |
| Periodic rescanning | — | Not implemented | Whether stored clean files are rescanned when signatures change, and what happens to a file that later scans infected | **OPEN** |
| Contract document exchange | `contract-service` scope | Not implemented | Model and owner | **OPEN** |

**Status:** MOCK VERIFIED (SeaweedFS S3 and a clamd-protocol stub on the isolated bench). Real integration is BLOCKED until C.1 and C.2 exist.

---

## Part D — State after TASK 13 reached `main` (checked at `f47d42f`, 2026-12-23)

TASK 13 being on `main` does not supply the contracts in Part A. What was checked in the merged `identity-service` source:

| Contract | State on `main` | Effect on the marketplace |
|---|---|---|
| A.1 participation context (`GET /internal/identity/participation-context/{userAccountId}`) | Implemented as version 1 (D-172). It allows nobody: D-138 is not active and some eligibility sources are missing. | Accounts can read; organizer and participant commands stay refused. |
| A.2 organizer self-cancellation counter | No message consumer exists in `identity-service`; the Admin keys `organizer:clear_under_review` and `organizer:reset_self_cancel_count` are catalogued, with no behaviour behind them. | `opportunity-service` emits the cancellation events through its outbox. Nothing counts them, so the Under Review threshold (D-050) is not enforced outside the test double. |
| A.3 role mapping for the D-149 keys; the five OPEN opportunity and competition keys | Not decided. | The catalog is reachable by explicit grant. Review, approval, rejection, monitoring and invalidation stay refused. |

Shared interface parts adopted from `main` in this task: the application shell and its navigation registry (M02–M04, flag-gated), `ui/DateField` for every marketplace date, `ui/Tabs` in the Admin marketplace lists, and the Admin sidebar entry for the catalog.

## Part E — State after TASK 14 reached `main` (PR #33, merge `2eed3fd`, 2026-12-23)

The merge is a code merge only. Nothing was deployed, D-138 stays inactive and M02–M04 stay Deferred. Isolated acceptance is not operational readiness.

### E.1 Items that stay OPEN

1. Identity participation-context contract (A.1, A.4).
2. Organizer and bidder eligibility.
3. Identity consumer of the cancellation event (A.2).
4. Shared private object storage and antivirus deployment (Part C).
5. Operational grant and revoke workflow limitations (E.2).
6. Activation of the marketplace navigation in production.
7. Quantity tolerance, tariff and FX rules.
8. Document retention and contract document exchange (C.7).

### E.2 Limitations found in the integrated acceptance

- **Document review screen.** `opportunity_document:review` is approved (D-149), but its screen is part of the Admin opportunity page. That page needs the review command, which has no approved key. The document review is reachable through the Admin API only.
- **No grant interface for some approved keys.** The Admin permission interface refuses `opportunity:cancel` (`PERMISSION_NOT_GRANTABLE`), as it does for the other approved keys without a grant interface. Only the Super Admin can cancel administratively today. A direct database insert is not an authorized grant mechanism.
- **Explicit cancellation grant.** An explicit `opportunity:cancel` grant, and denial after its revocation, are covered by resolver tests only. No end-to-end run exists.
- **Admin permission page.** The shared page `/security/permissions` has three touch targets of 42 px at 320 and 390 px widths. The page belongs to TASK 13F and was not changed.

### E.3 What the acceptance evidence covers (tested SHA `3e31ebf`)

| Label | Scope |
|---|---|
| REAL | Marketplace services, Kong routing, Main and Admin builds, the Admin permission resolver, D-149 grant and revocation through the Admin interface, administrative cancellation by the Super Admin (D-075) |
| MOCK | Identity sessions and participation context, Admin IdP, antivirus, object storage, the bench Super Admin row and Admin sessions |
| SIMULATED | Publication and rejection of opportunities, by a bench-only call of the domain function. No approved Admin key exists for them |
| NOT TESTED | Admin review, approval, monitoring and invalidation screens with data (the five commands are refused with `PERMISSION_KEY_NOT_APPROVED`); an explicit `opportunity:cancel` grant end to end |
| BLOCKED | Identity integration; shared storage and antivirus infrastructure |

Results: 108 harness checks, 42 of 42 browser steps, 203 responsive checks at seven widths. The supplementary archive holds 53 screenshots and is kept outside Git. Evidence for `ec8ede3` (TASK 14L) keeps its own SHA.

## Inbound contract the marketplace still waits for

`competition-service` consumes `commitment.signed` (contract-service, baseline identifier, payload unspecified) and finalizes an allocation only when the payload carries `opportunity_id`, `allocation_id` and `all_required_signatures_complete: true`. Until contract-service emits it, an allocation stays `provisional` and expires at its deadline; `Closed, allocated` is reachable only with a test double.
