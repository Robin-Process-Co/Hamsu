# TASK 14 marketplace — integration contracts for TASK 13 and TASK 15

**Date:** 2026-12-22
**Status:** `DRAFT` — a proposal for the owning sessions. Nothing here is an approved contract, a ratified API, or a new decision. It records exactly what `opportunity-service` and `competition-service` (PR #33) call, emit and expect today, so the owners can accept, change or reject each item.
**Owners:** identity and Admin RBAC items → TASK 13 (identity-service, Admin shell, `rbac.md`). Notification items → TASK 15 (`notifications.md`, notification-service). TASK 14 changes none of their services.

Until an item is accepted, the marketplace side stays fail-closed as described per item.

---

## Part A — TASK 13 (identity, eligibility, Admin permissions)

### A.1 Participation context (consumed, synchronous)

Both market services resolve the caller on every authenticated request. The first two calls already exist; the third is the gap.

| Call | Used for | Status |
|---|---|---|
| `GET {IDENTITY_BASE_URL}/api/v1/auth/session/me` with the caller's cookie → `200 {"userAccountId": "<uuid>"}` | Authentication | Exists |
| `GET {IDENTITY_BASE_URL}/api/v1/auth/session` with the caller's cookie → `200 {"csrfToken": "…"}`; compared with request header `X-Hamsu-CSRF` on every mutation | CSRF | Exists |
| `GET {IDENTITY_INTERNAL_URL}/internal/identity/participation-context/{userAccountId}` | Party and eligibility | **Not implemented in identity-service** |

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
    "penalty_points": -1,
    "penalty_config_version_id": "uuid"
  }
}
```

- `cancelled_by`: `organizer` or `admin`. Administrative cancellation carries `counts_toward_self_cancel: false`, `penalty_points: null`.
- `counts_toward_self_cancel` is `true` only for an organizer cancelling a `Published` opportunity before start (D-024). Deleting a draft emits nothing.
- `penalty_points` is the configured value at the time (`cancellation.self_cancel_penalty_points`, default −1) with its configuration version.

Expected of the identity consumer (TASK 13): increment the counter once per `event_id` (delivery is at-least-once), apply the configured threshold (default 3) and set Under Review; the next participation-context answer then returns `organizer.allowed: false`. The threshold is not evaluated on the marketplace side.

Not emitted today, needs an owner answer: whether the counter is per organization or per acting account when a representative cancels (the event carries both `organizer_party_id` and `actor_id`).

### A.3 Admin permission decisions required

Admin marketplace commands go from the Admin backend to `/internal/marketplace/…` with a dedicated client (`azp = MARKET_COMMAND_CLIENT_ID`, `aud = MARKET_COMMAND_AUDIENCE`; separate from the KYC command client). The Admin backend states the permission it verified for the operator in `x-admin-permission`; the service accepts a command only when that key equals the key configured for the command. A command with no configured key returns `403 PERMISSION_KEY_NOT_APPROVED` for everyone, including the Super Admin.

| Command | Route (backend network only) | Catalogue key today | Decision needed |
|---|---|---|---|
| Review queue and opportunity detail | `GET /internal/marketplace/opportunities[/{id}]` | none | key name; who holds it |
| Approve publication | `POST …/opportunities/{id}/approve` | none | key name; D-018 forbids self-approval — see below |
| Reject publication (reason required) | `POST …/opportunities/{id}/reject` | none | key name |
| Administrative cancellation (reason required) | `POST …/opportunities/{id}/cancel` | `opportunity:cancel` (rbac.md §15) | none — in use |
| Competition monitoring, ranking with party ids, allocations, invoices | `GET /internal/marketplace/competitions[/{id}]` | none | key name; this view shows participant party ids before the disclosure gate |
| Exceptional offer invalidation (reason and calculation impact required) | `POST …/competitions/{id}/offers/{offerId}/invalidate` | none | key name; whether a second approver is required |

Also for TASK 13 / the owner:

1. The keys must be added to `rbac.md` §15, to `GRANTABLE_PERMISSION_KEYS` in `admin/src/lib/admin-rbac.ts` and, if intended, to the Super Admin day-one set. **Update 2026-12-23 (D-149):** the owner approved `catalog:view`, `catalog:manage`, `catalog:publish` and `opportunity_document:review`. TASK 14L added them to `rbac.md` §15 and, as four additive lines, to `GRANTABLE_PERMISSION_KEYS`; they are in no day-one set. No TASK 13 branch touched that file at the time. The six commands in the table above still have no key.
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
| `opportunity.approved` | `opportunity_id`, `approvals` (int), `required_approvals` (int) |
| `opportunity.rejected` **new** | `opportunity_id`, `organizer_party_id`, `reason` |
| `opportunity.published` | `opportunity_id`, `organizer_party_id`, `title`, `competition_mode` (`auction`/`tender`), `divisible`, `transaction_currency`, `price_unit`, `quantity_unit`, `qcap`, `qmin`, `quantity_step`, `base_price`, `price_step`, `max_price_step`, `price_weight`, `quantity_weight`, `min_allocation_quantity`, `min_total_allocation`, `max_winner_count`, `full_completion_required`, `automatic_extension_enabled`, `start_time`, `end_time`, `withdrawal_deadline`, `rule_version`, `is_remainder`, `parent_opportunity_id` — the authoritative field list is `parameterPayload` in `services/opportunity-service/src/opportunity/model.ts` |
| `opportunity.activated` **new** | `opportunity_id`, `rule_version`, `bound_config_version_id`, `activated_at` |
| `opportunity.cancelled` **new** | see A.2 |

**From `competition-service`** (`aggregate_id` = `opportunity_id`, except `fee.invoice_issued` = `invoice_id`)

| Event | Payload |
|---|---|
| `offer.submitted`, `offer.revised` | `opportunity_id`, `offer_id`, `offer_version_id`, `version_no`, `registration_number`, `submission_time`, `unit_price`, `quantity`, `is_automatic`, `rule_version`; envelope `anonymous_alias` set |
| `offer.rejected` | `opportunity_id`, `offer_id` (null when the party has no offer yet), `reason_code`, `is_automatic` |
| `offer.withdrawn` **new**, `offer.invalidated` **new** | `opportunity_id`, `offer_id`, `reason`, `exited_at` |
| `offer.autobid_stopped` **new** | `opportunity_id`, `participant_party_id`, `reason` |
| `offer.autobid_suspended` **new (D-152)**, `offer.autobid_resumed` **new (D-152)** | `opportunity_id`, `participant_party_id`, `reason` (`compliance_incomplete`, `participation_not_allowed`, `eligibility_unverified`). Emitted once per change of the hold reason. Recipient: that participant only |
| `competition.allocation_started` **new** | `opportunity_id`, `closed_at` |
| `allocation.created`, `reserve.invited` | `allocation_id`, `opportunity_id`, `offer_id`, `participant_party_id`, `organizer_party_id`, `accepted_quantity`, `unit_price`, `transaction_currency`, `rank`, `status` (`provisional`), `is_reserve_invitation`, `reservation_expires_at`, `invoice_ids` (two); envelope `anonymous_alias` set |
| `allocation.confirmed` **new** | `allocation_id`, `opportunity_id`, `offer_id`, `participant_party_id`, `organizer_party_id`, `confirmed_at`, `signature_deadline` |
| `allocation.released` **new** | `allocation_id`, `opportunity_id`, `offer_id`, `reason`, `released_at` |
| `reserve.expired` | `allocation_id`, `opportunity_id`, `reason` |
| `allocation.finalized` **new** | `allocation_id`, `opportunity_id`, `finalized_at`, `participant_party_id`, `organizer_party_id` (the two party ids added for D-151; `opportunity-service` consumes this event to disclose delivery details to that participant only) |
| `fee.invoice_issued` | `invoice_id`, `allocation_id`, `opportunity_id`, `liable_party_id`, `liable_side` (`organizer`/`winning_participant`), `fee_amount_irr`, `fee_basis_amount`, `fee_rate_percent`, `tariff_model`, `tariff_config_version_id` |
| `competition.closed_allocated` **new** | `opportunity_id`, `allocated_quantity`, `remaining_quantity`, `winner_count`, `decided_at` |
| `competition.closed_no_winner` **new** | `opportunity_id`, `reason` (a closure code such as `no_valid_offer`, `minimum_total_not_met`, `full_completion_not_met`, `reserves_exhausted`), `decided_at` |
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
| Settings | `CLAMAV_HOST`, `CLAMAV_PORT` |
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

Uploads are raw request bodies on `POST /api/v1/opportunities/{id}/documents`. The public edge and Kong must accept a body of `documents.max_file_bytes` plus headers on that route (Kong and nginx default to 1 MB). TASK 14 changed neither. Downloads are served by `opportunity-service` through the existing `/api/v1/opportunities` route with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`; the gateway must not cache them.

**Status:** MOCK VERIFIED (SeaweedFS S3 and a clamd-protocol stub on the isolated bench). Real integration is BLOCKED until C.1 and C.2 exist.

---

## Part D — State after TASK 13 reached `main` (checked at `f47d42f`, 2026-12-23)

TASK 13 being on `main` does not supply the contracts in Part A. What was checked in the merged `identity-service` source:

| Contract | State on `main` | Effect on the marketplace |
|---|---|---|
| A.1 participation context (`GET /internal/identity/participation-context/{userAccountId}`) | Not implemented. The only internal identity routes are the KYC command routes and login transactions. `session/me` reports `participationBlocked: true` for every account. | Organizer and participant eligibility cannot be confirmed. Submitting an opportunity and submitting an offer are refused, and every automatic check is held as `eligibility_unverified` (D-152). Verified against a test double only. |
| A.2 organizer self-cancellation counter | No message consumer exists in `identity-service`; the Admin keys `organizer:clear_under_review` and `organizer:reset_self_cancel_count` are catalogued, with no behaviour behind them. | `opportunity-service` emits the cancellation events through its outbox. Nothing counts them, so the Under Review threshold (D-050) is not enforced outside the test double. |
| A.3 role mapping for the D-149 keys; the five OPEN opportunity and competition keys | Not decided. | The catalog is reachable by explicit grant. Review, approval, rejection, monitoring and invalidation stay refused. |

Shared interface parts adopted from `main` in this task: the application shell and its navigation registry (M02–M04, flag-gated), `ui/DateField` for every marketplace date, `ui/Tabs` in the Admin marketplace lists, and the Admin sidebar entry for the catalog.

## Inbound contract the marketplace still waits for

`competition-service` consumes `commitment.signed` (contract-service, baseline identifier, payload unspecified) and finalizes an allocation only when the payload carries `opportunity_id`, `allocation_id` and `all_required_signatures_complete: true`. Until contract-service emits it, an allocation stays `provisional` and expires at its deadline; `Closed, allocated` is reachable only with a test double.
