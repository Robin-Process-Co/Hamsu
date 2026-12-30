# User Journeys (MVP)

## Source, scope, and ownership

- **Authority:** This Markdown file under `Docs/`, authorized by Decision D-102 and listed under Decision D-002 official filenames (as amended by D-102).
- **Purpose:** Deterministic end-to-end interaction scenarios developers can follow without inventing state transitions or side effects.
- **Non-duplication:** Lifecycle authority remains `state-machines.md`; domain rules remain with their owners. Journeys **cite** those owners; they do not redefine formulas, permissions, or transitions.
- **Registration/auth governing spec:** [`user-registration-authentication.md`](user-registration-authentication.md) for main-platform registration, authentication, recovery, and KYC initiation within its scope.
- **No invention:** Steps that cannot be grounded in ratified Docs or Decision Log entries are marked **OPEN** and must escalate via the Decision Log. Decision D-138 does not add journeys. Sign-out, registration, recovery, and verification stay with the owners already cited. Proposed appeal and renewal questions in [access-policy-management.md](access-policy-management.md) §10.3 are not journeys in this file.

Phase 3 application coding remains unauthorized until the documentation gate is cleared (Decision D-092). Completion of this artifact at MVP breadth is a **gate dependency** (Decision D-102). Additional user stories will extend this file later; current journeys cover documented flows only.

**Actors used below:** Applicant / Account holder (individual or legal-entity operator), Organizer, Participant, Approver (publication), Finance / payment confirmer (RBAC-authorized), Support (Admin plane with explicit permissions), `super_admin` / Admin operators (Admin plane), System (scheduler/workers/providers).

**Planes:** Main application vs Admin Panel remain isolated (D-054–D-060). Admin operators authenticate via Admin IdP; main-app tokens are rejected on Admin command APIs (D-060). Administrator registration/authentication is out of scope of `user-registration-authentication.md`.

**Super Admin stories:** Dedicated maintained reference: [`user-stories/super-admin.md`](user-stories/super-admin.md) (Decision **D-130**). Only the **Initial Super Admin Bootstrap and Authentication** subsection is approved there. Other Admin Panel operator scenarios remain incomplete; do not invent them in this journey index.

---

## Journey index — Super Admin (Admin plane)

SA1. Initial Super Admin bootstrap and authentication (singleton account; development bootstrap credentials; mandatory password change → verified TOTP; server-side setup gating) — see [`user-stories/super-admin.md`](user-stories/super-admin.md) §1.
SA2. Server-operated Super Admin recovery (existing singleton only; temporary credential; forced re-setup) — see [`user-stories/super-admin.md`](user-stories/super-admin.md) §2 / D-131.

---

## Journey index — registration and authentication

RA1. Iranian individual registration → email verify → password → limited dashboard.
RA2. Non-Iranian individual registration → limited dashboard → support identity/mobile review.
RA3. Legal-entity registration → limited dashboard → CEO KYC / KYB / authority (participation still blocked).
RA4. Ordinary sign-in (password + active method code).
RA5. Authentication-method change (settings) and TOTP enrollment.
RA6. Authentication-method reset (verified mobile) or support ticket when unusable.
RA7. Forgotten username/email (verified mobile SMS) and forgotten password (email link).
RA8. Loss of email inbox → authorized email replacement on same account.
RA9. Iranian individual post-registration KYC (ownership match → SMS access → Visual KYC direct API / D-118).
RA10. Support deactivation of incomplete registration (Section 10 gates).
RA11. Passport duplicate / renewal continuity (non-Iranian).
RA12. Duplicate-identifier conflict at registration (national ID / email / mobile / passport composite).

## Journey index — trading lifecycle (MVP)

1. Organizer publishes an opportunity through approval to Active competition.
2. Participant submits / amends offers during Active competition.
3. Competition ends → allocation → invoices → platform commitments.
4. Signatures, disclosure, and identity reveal.
5. Fee payment confirmation (bank transfer) and settlement effects.
6. Reserve progression after commitment failure/expiry.
7. Organizer cancellation / Under Review administrative clearance.
8. FX hold at competition-end fixation and Admin resolution.
9. Notification delivery failure and exhaustion.
10. Audit view/export and cold-archive retrieval (Admin).

Critical edge paths are embedded in each journey’s **Edge cases** subsection.

---

## RA1 — Iranian individual registration to limited dashboard

**Actors:** Applicant; System.

**Preconditions:** Main-app registration entry; Individual → Iranian selected.

**Happy path:**

1. Collect exactly: first name, last name, national ID, mobile, email; accept terms (record versions + timestamp). No password yet.
2. Uniqueness: reject new account if national ID, email, or mobile duplicates an existing active/pending account; offer recovery/support (`user-registration-authentication.md` §3.1). Cross-account identifier conflicts → stop and refer to support (no auto-detach).
3. Create restricted registration (`user_account` + `iranian_national_identity` + recorded `mobile_contact`); send registration email OTP (`auth_challenge` purpose `registration_email_otp`).
4. Verify email OTP → set `email_verified_at`. Do not open dashboard yet.
5. Create password meeting §4.2 rules → set `password_set_at`; establish initial session (no second email OTP in same continuous flow).
6. Open verification-restricted dashboard; prompt to complete individual verification. Registration ≠ KYC ≠ participation eligibility.

**Data:** `user_account`, `terms_acceptance`, `auth_challenge`, `auth_session`, `mobile_contact` (recorded only).

**Edge cases:** Expired/closed challenge requires new challenge without bypassing uniqueness; OTP purpose binding enforced.

---

## RA2 — Non-Iranian individual registration and support verification

**Actors:** Applicant; Support (explicit permissions); System.

**Happy path:**

1. Select non-Iranian; collect nationality + email; terms; uniqueness on email.
2. Email OTP → password → limited dashboard (same sequencing as RA1).
3. Verification case collects identity info, mobile (E.164), passport (`country_of_issuance` + `passport_number`), passport image.
4. Authorized support reviews identity and mobile as **separate** decisions (`verification_check` / `support_decision`). No blanket video/video-call or Iranian-mobile requirement. Replaced in part by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP.
5. Manual mobile verification does not imply SMS delivery support or usable recovery mobile; SMS auth not activated for unsupported destinations. Replaced in part by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP.

**Edge cases:** Passport composite duplicate → existing-account recovery (RA11). Document upload ≠ verified identity.

**OPEN:** Operational review checklist details; outbound SMS coverage by destination.

---

## RA3 — Legal-entity registration and corporate verification sequence

**Actors:** Legal-entity operator; System; Support/`kyc:decide` as applicable.

**Happy path:**

1. Collect MVP minimum only (**D-123** / auth §2.4, structured since the 2026-12-22 amendment): legal name, country of incorporation, company type, registration number, optional registration date, CEO first and last name and nationality, email; terms; duplicate checks. Do not add unapproved jurisdiction checklist fields.
2. Email OTP → password → limited dashboard (CEO KYC / KYB / authority **not** required for this step).
3. From dashboard: CEO KYC (individual identity process) → company KYB (e.g. Finnotech companyInfo as registration evidence only) → CEO/company relationship + representative/signing authority as separate checks.
4. Participation, offers, commitments, contracts remain blocked until all applicable verification, authority, and eligibility conditions succeed (`kyc-eligibility.md` + this sequence).

**Edge cases:** Company lookup success ≠ CEO identity ≠ signing authority (AC-43). Pending/failed/incomplete/indeterminate remain distinguishable; provider outage ≠ definitive reject.

**OPEN:** Detailed jurisdiction corporate/CEO checklists (**D-123**—MVP uses §2.4 minimum only until approved source); Finnotech authority service enablement.

---

## RA4 — Ordinary sign-in

**Actors:** Account holder; System.

**Path:**

1. Validate email + password.
2. Send or request code per `auth_method_setting.active_method` (email / SMS / TOTP).
3. Create `auth_session` only after all steps succeed. KYC approval and “recognized device” do **not** waive the code.

**Edge cases:** Invalid/expired/used/wrong-purpose codes fail; OTP throttles per §5.2; registration OTP not accepted for sign-in.

---

## RA5 — Settings method change and TOTP enrollment

**Actors:** Account holder; System.

**Path:**

1. Select new method; reauthenticate with password + fresh code from **current** method (`security_reauth`).
2. Verify access to new method (SMS requires verified mobile; TOTP: enroll secret, confirm authenticator code).
3. Activate new method (replaces previous); email notification; revoke **other** sessions (current may remain).

**Edge cases:** Cannot disable codes entirely; recorded/unverified mobile cannot activate SMS; disclose SMS limitations before change when applicable.

---

## RA6 — Authentication-method reset

**Actors:** Account holder; Support (if blocked); System.

**Path (automated):**

1. Requires previously **verified** usable mobile for the same account—not a newly supplied number; not registration-only recorded mobile.
2. Email + password → single-use email confirmation link (15 min) → purpose-specific SMS to verified mobile → deactivate previous method → activate **email** as default.
3. Revoke **all** sessions; notify email + mobile; require new sign-in (password + emailed code). Does not change password.

**Edge cases:** No usable verified mobile / cannot access current method → support ticket only; ticket does not itself authorize manual reset. Incomplete registration may use RA10 only if all §10 conditions hold; accounts with protected history must not.

---

## RA7 — Forgotten username/email and forgotten password

**Username/email recovery:** SMS only to verified mobile; else support ticket. Preserves existing account.

**Password reset:** Single-use email link (≥256-bit token, 15 min, replacement invalidates prior links) → set compliant password → revoke all sessions → email notify → **do not** auto sign-in; next sign-in needs new password + active-method code. Active method unchanged. Passwords never sent by SMS.

---

## RA8 — Email inbox inaccessible → authorized email replacement

**Actors:** Account holder; Support with explicit email-replace permission; System.

**Path:**

1. Open support ticket linked to existing account.
2. Support with permission: identity re-verification, ownership/security review, uniqueness check on proposed email, verify replacement email, then replace on **same** account.
3. Audit request, outcome, decision-maker, timestamp (D-072/D-117 as applicable for sensitive access).
4. Preserve account id, history, obligations, contracts, financial records. If password also forgotten, send reset to **new** email after change completes.

**Edge cases:** Distinct from RA10 deactivation. Obligations/history do not block email change; they block §10 deactivation. Mobile access alone does not replace identity/security review.

---

## RA9 — Iranian individual KYC after registration

**Actors:** Account holder; System; Finnotech (selected KYC/KYB provider—**contractual enablement OPEN**).

**Preconditions:** Limited dashboard exists; email already verified at registration (do not re-verify as general KYC step).

**Sequence:**

1. National-ID / mobile ownership match (`verification_check` purpose ownership)—distinct from SMS access (e.g. Finnotech Shahkar-class operation when enabled).
2. SMS to ownership-matched line → access verification (**D-121** supplemented by **D-139** and **D-140**: Finnotech Finnotext is the selected delivery provider; the send fields are `from`, `to`, `message`, and optional `templateId`, with required query `trackId`. A message is sent only when the Admin service is enabled, an authorized sender is stored, and the token includes `facility:finnotext-otp:post`. Delivery acceptance does not prove possession).
3. Visual KYC (**Decision D-118**, fields in **D-140**): capture live video in the Hamsu PWA/client; platform submits `video`, the account national ID, `birthDate` (`yyyy/mm/dd`), and `serialNumber` to Finnotech `compareLiveVideoWithNationalCard`; enforce ≤5 MB. The documented unavailability window is about 23:00–07:00, and its timezone is not confirmed, so Hamsu does not block on the server clock. If the provider is unavailable: show “temporarily unavailable; try again later”, allow later retry, do **not** record identity rejection, and do **not** auto-queue/auto-resume (**D-120**).
4. Map provider result categories (face-match, liveness, optional speech similarity) as evidence only. **Decision D-119** remains in force: do not auto-approve or auto-reject solely on those scores; route to authorized human review under existing RBAC. The public OpenAPI description states provider thresholds. **Decision D-140** does not adopt those thresholds as Hamsu policy.
5. Mismatch → correction/support; technical/indeterminate/outage → not success and not definitive identity rejection.

**Edge cases:** Bank-card owner check is not a mandatory registration/KYC step here. Revalidate when material fields change. Do not describe Finnotech-hosted redirect unless separately evidenced.

---

## RA10 — Support deactivation of incomplete registration

**Actors:** Support with explicit deactivation permission; System.

**Gates (all required):** Identity verification incomplete; no obligation; no contract; no financial history; authorized approval after review.

**Path:**

1. Ticket association + evidence of requester relationship; eligibility snapshot; identifier-conflict checks.
2. On approval: remove from active lifecycle (`deactivated_incomplete`); invalidate sessions, tokens, codes; retain audit history; release only identifiers held solely by that eligible registration; do not release identifiers belonging to other active accounts.
3. Applicant must register from scratch with all checks.

**Edge cases:** Ticket / knowledge of fields / recorded mobile alone insufficient. Completed identity verification or any obligation/contract/financial history blocks this path.

---

## RA11 — Passport duplicate and renewal

**Duplicate:** Check `country_of_issuance` + `passport_number`. If linked to existing account → recover that account. If discovered after another restricted registration exists → authorized review; no second approved identity; no auto-merge/transfer; RA10 only if every §10 condition holds.

**Renewal/replacement:** After continuity review, update same `user_account`; preserve stable id and history.

---

## RA12 — Duplicate identifiers at registration

**Iranian:** Duplicate national ID, email, or mobile → block creation; recovery/support; no auto merge/transfer.

**Cross-account conflict:** Identifiers belong to different accounts → stop; support; no auto-detach.

**Email:** Always unique for new accounts; recovery must not change account type/KYC/obligations/history.

---

## J1 — Publish opportunity to Active

**Actors:** Organizer; Approver(s); System.

**Happy path (summary):**

1. Organizer creates/edits opportunity in `Draft` (main app → `opportunity-service` / `PG-opportunity`).
2. Organizer submits for approval: `Draft` → `Pending approval` (`state-machines.md` §4.2).
3. Approver approves under configured routing: → `Published` (§4.3). Rejection returns to `Draft` (§4.4).
4. At configured start: `Published` → `Active` (§4.5). System job may drive activation. At this transition, mutable published parameters **lock** and the then-effective configuration version is **bound** (D-069); later global config publish does not rewrite those locked values. Currency/unit settings already locked at publication (D-016). Exceptions (approved, not yet implemented): D-227, D-232, D-236 and D-238 govern when a start does not happen.
5. Events outboxed from `PG-opportunity`; notifications per `notifications.md` for configured classes.
6. Audit: covered mutating actions under D-072; fail-closed if audit cannot be **durably accepted or reliably outboxed** for covered **mutations** (D-083). Sensitive reads/exports: durable capture **before** content release (D-117).

**RBAC:** Publication/approval permissions per `rbac.md` / Permission Catalog (D-081). Organizer cannot self-approve beyond what catalog allows.

**Edge cases:**

- Daily publication limit / minimum lead time `X`: configuration-backed—do not hard-code journey outcomes (`state-machines.md` §4.3). D-215, D-232 and D-241 restore quota in the cases they name. Restoration is limited to the original publication day, Asia/Tehran (D-253).
- `Active` → `Extended` → `Active` for bidding extension: **not utilized** (D-025).
- Admin supervision reads may use Admin→main read path (D-058); writes go through admin command APIs (D-059).

**OPEN:** Exact approver multiplicity and auto-approval criteria remain configuration decisions—journey must read **published** config from `config-service` / `PG-config` (D-103), not Admin drafts and not invented counts.

---

## J2 — Offer submission during Active competition

**Actors:** Participant; System.

**Happy path:**

1. Participant authenticates on main app (RA4); eligibility checked via identity/KYC/authority rules (`kyc-eligibility.md`, `user-registration-authentication.md`)—limited dashboard / incomplete KYC/KYB/authority must not unlock offer submission.
2. Offer submit hits `competition-service`. Transaction in `PG-competition` locks competition-local aggregate keyed by opportunity id (D-061); scores/ranks in same transaction (`competition-rules.md`).
3. Idempotency: Redis SoR (D-062)—duplicate key+fingerprint returns cached response; mismatch/concurrent conflict rejected.
4. Ranking consumers: SSE requires main-app JWT; snapshot then incremental (D-074); durable current ranking from `ranking_entry` (D-106) with stable per-opportunity `anonymous_alias` (D-113).
5. Outbox events from `PG-competition`; notifications as configured without premature identity disclosure.

**Edge cases:**

- Price/quantity step validation: absolute grids (D-011 / D-012); all quantities and final allocations on the step (D-235; implemented on main with PR #91, not deployed).
- Automatic bidding enable/interval/re-enable: D-004 schedules—must not bypass eligibility or Active guard.
- Opportunity not Active / lock contention: reject without writing `PG-opportunity`.

Config used for eligibility/limits comes from published `PG-config` via API + event-derived read models (D-104).

Offer durability: `offer` head + `offer_version` rows (D-105).

**OPEN:** Exact API error codes—follow OpenAPI when ratified; do not invent here.

---

## J3 — End, allocate, invoice, create commitments

**Actors:** System; competition/billing; contract-service.

**Happy path:**

1. Competition-end job: `Active` → `Ended` (`state-machines.md` §4.7). Exception (approved, not yet implemented): a competition frozen for identity reasons whose end has passed is cancelled without winners (D-243 item 3).
2. Fee FX fixation at competition-end per `fx-rate-policy.md` (age ≤15m default, discrepancy ≤1.0% via (max−min)/mid among age-valid sources—D-093 / D-099). If invalid and no fallback: **hold** path → see J8.
3. Enter allocation per state machine; multi-winner/remainder per D-006 / D-008 / D-009 as applicable. Exception (approved, not yet implemented): a competition frozen for identity reasons whose end has passed is cancelled without winners (D-243 item 3).
4. In one `PG-competition` transaction: persist `allocation` rows (D-108) and create **separate invoices per liable party** on that allocation—uniqueness `(allocation_id, liable_party_id)` (D-109; **not** one invoice total per allocation; organizer + winner separately per fees §2). Exception (D-205, approved): while issuance control disables invoices, a pending obligation is recorded instead of an invoice. Under Decisions D-282 and D-288 (TD-040) a provisional allocation shows nothing as owed: a waiting obligation is written in the allocation transaction, and the invoice and the debt are created together when the transaction is established. The cardinality of D-109 and the fee basis and rate fixed at the end of the competition are unchanged.
5. Opportunity progresses to `Closed, allocated` or `Closed, no winner` per guards—do not mislabel remainder handling (D-006 notes).
6. `contract-service` creates **one** platform `commitment` per opaque `allocation_id` (D-111) with per-party signature tracks; emits/consumes events as defined—**no** cross-DB write transaction spanning competition and contract.
7. Volume ledger effects wait for closed-allocated **and** full fee settlement (D-028)—not at invoice creation alone.

**Edge cases:**

- `Ended` → `Closed, no winner` when no selectable winner (§4.10).
- Allocation failure path to whole-opportunity `Closed, no winner` where state machine says so (§4.11).

---

## J4 — Disclosure and establishment (before D-288: Signatures and disclosure)

**Actors:** Organizer; Participant; System. (No signature provider since D-288.)

**Happy path:**

1. The results are announced to the organizer and to each selected participant by SMS and on the dashboard. Each of them confirms with a one-time code inside the confirmation window (default 24h, Admin-configurable, D-038 and D-291). No commitment or signature invitation is sent (D-288).
2. The organizer and the selected participant have each confirmed with a one-time code inside the confirmation window (D-291; the working reading of D-288 is superseded). While a party is identity-restricted or revoked the disclosure is suspended and the case is referred for authorized review (TD-049; D-304).
3. Disclosure predicate (D-288, replacing D-017's): confirmed results and final allocation; no signature, fee posting or collection. The disclosure establishes the transaction and the fee debt is recorded after it, automatically.
4. `contract-service` evaluates predicate (read checks to dependencies as needed), persists immutable `disclosure_grant` (`disclosure_grant_id` + unique `allocation_id`, D-112) in `PG-contract`, emits disclosure event (D-064).
5. Only after grant may identity disclosure proceed to authorized consumers; notifications must respect masking rules.

**Edge cases:**

- Deadline expiry releases reservation (D-038); reserve progression → J6. Exceptions (approved, not yet implemented): under revocation the reservation is held for legal review, under passport expiry it is released without penalty (D-237); D-240 and D-242 also apply.
- Lost or repeated disclosure event: the fee debt is recorded once per allocation and liable party, and a reconciliation read recovers a lost event (D-288, TD-049).
- Temporary dependency staleness: re-check/retry before grant (D-064).

---

## J5 — Fee payment confirmation and settlement

**Actors:** Participant/Organizer payer; Finance / `super_admin` with confirmation permission; System.

**Happy path:**

1. MVP: bank transfer + authorized reconciliation; online gateways disabled (`prd-mvp.md` / fees docs).
2. Authorized actor confirms payment via main or Admin-mediated command path enforcing RBAC (D-005). Organizer/participant cannot confirm own payment.
3. `contract-service` persists authoritative confirmation in `PG-contract` keyed by opaque **`invoice_id`** (D-110); at most one successful confirmation per invoice; emits `payment.confirmed` with at least that id (D-063).
4. `competition-service` billing consumers update **that** invoice’s status eventually consistently—**no** direct Admin/raw write to invent a second SoR; confirming one party’s payment does **not** settle the other party’s invoice (fees §2 / D-109 / D-110).
5. When invoice fully settled and opportunity closed-allocated, cumulative volume may count (D-028).

**Edge cases:**

- Permission revoked mid-flight: enforce current grant from identity/Admin RBAC as applicable—do not cache a bypass.
- Audit fail-closed on covered confirmation writes (D-083).

---

## J6 — Reserve progression

**Actors:** System; next-ranked participant.

**Happy path:**

1. On commitment failure/expiry releasing a reservation, apply **global automatic successive invitation** (D-039).
2. Persist progression state in `PG-contract` (and jobs for expiry).
3. Notify next invitee; prior disclosure grants do not automatically apply to new invitees.

**Edge cases:**

- Exhaustion of reserve chain: follow commitment-contract-tracking / state-machine terminal handling—do not invent a silent re-open of competition.

**OPEN:** Exact exhaustion terminal labeling if still underspecified in owners—escalate before coding.

---

## J7 — Cancellation and Under Review clearance

**Actors:** Organizer; Admin/`super_admin`.

**Happy path / admin path:**

1. Organizer-initiated cancellation follows `opportunity-publishing.md` / state-machine guards; counters and restrictions per eligibility decisions.
2. Under Review clearance uses distinct permission `organizer:clear_under_review` (D-079)—does not imply counter reset.
3. Self-cancel counter reset uses `organizer:reset_self_cancel_count` with mandatory justification and audit `organizer.counter_reset` (D-081)—does not clear Under Review.
4. Admin writes via admin command APIs with Admin IdP token (D-059 / D-060).

**Edge cases:**

- Mutual exclusion: trading identity must not hold Admin credentials (D-055).

---

## J8 — FX hold resolution

**Actors:** System; `super_admin` with `fx:resolve_hold`.

**Happy path after hold:**

1. At competition-end fixation, sources fail age/discrepancy checks and no usable fallback → financial hold (D-078).
2. Ops alert per `operations-runbooks.md`.
3. `super_admin` resolves with entered/selected rate; competition-end valuation **timestamp never rewritten**; day-one baseline fallback 3,000,000 IRR; dynamic mean update unless `lock_rate` / `is_pinned` (D-078).
4. Unhold applies only to pending fixation (D-034 preserved). Audit the intervention.

**Edge cases:**

- Fewer than two age-valid sources: outage/fallback policy—not a fabricated single-source discrepancy pass (D-099).

---

## J9 — Notification failure exhaustion

**Actors:** System; recipient.

**Path:**

1. Notification-service accepts domain event; creates `notification_record`; attempts provider sends.
2. Retries up to configured max (default 5) within TTL (default 24h)—D-094 / D-077.
3. On exhaustion: mark failed; **do not** change business opportunity/commitment/payment state.
4. Critical classes: in-app + email default; SMS optional Admin-configured (D-095); no recipient opt-out (D-096); Persian bodies (D-097). Quiet-hours: critical bypass (D-080). Amended by D-206 item 3 and D-230 items 2 and 3 (approved, not yet implemented): those govern SMS and language.

**Edge cases:**

- Provider total outage: follow `operations-runbooks.md` notification incident runbook; still no silent business-state mutation.

---

## J10 — Audit view, export, archive retrieval

**Actors:** `super_admin` or grantee with `audit:view` / `audit:export`.

**Path:**

1. Browse/search/export Audit Log only with explicit audit permissions (D-071)—action permission alone is insufficient.
2. Authorize → durably accept or reliably outbox the sensitive-access audit event (D-072 / D-117) → **only then** release on-screen results or export bytes (including first byte of a stream/download).
3. If all durable-capture paths fail: return controlled temporary failure **without** sensitive content; alert ops (`operations-runbooks.md` §3.1). Central audit-service outage alone does not block when reliable outbox capture succeeds.
4. Pre-release audit events must not falsely assert successful content delivery (D-117).
5. After one-year clock from record `timestamp` (D-100), records reside in encrypted cold archive; no hard-delete (D-101); archive retrieval follows the same capture-before-release rule when content is sensitive.

**Edge cases:**

- Corrections append new rows; do not mutate originals (D-070).
- Non-sensitive reads remain proceed-on-audit-unavailability under D-083 and are out of D-117 scope.

---

## Completion criteria (gate)

`user-journeys.md` is gate-complete for D-102 when:

1. Journeys J1–J10 (trading lifecycle) and RA1–RA12 (registration/auth within current specification) each list actor → steps → services/DBs → state transitions → events/notifications → audit/RBAC → edge paths at the document’s established detail level.
2. Every step cites a ratified owner, `user-registration-authentication.md`, or Decision; **OPEN** items are listed for Decision Log escalation.
3. No journey invents a transition, fee outcome, or disclosure condition absent from owners.
4. Admin vs main plane separation is respected in every admin step.
5. Later approved user stories may add journeys without implying prior incompleteness of currently documented flows.
6. Super Admin bootstrap (SA1 / D-130) is documented in `user-stories/super-admin.md`; remaining Admin operator stories stay incomplete until approved and appended there.

---

## Open journey decisions (escalate; do not invent)

- Remaining Super Admin / Admin operator scenarios beyond SA1/SA2 (self-service lost-TOTP/password recovery, Super Admin replacement/succession, production bootstrap credentials, and other Admin day-to-day workflows)—escalate; do not invent; extend `user-stories/super-admin.md` when approved.
- Exhaustion terminal behavior details for reserve chain if underspecified in commitment/state-machine owners.
- Full per-event recipient/template matrices still incomplete in `notifications.md` (IR-12)—journeys cite classes/channels already decided; template body text remains OPEN.
- Exact HTTP/API error catalogs for offer and payment rejection reasons.
- Finnotech contractual enablement/scopes for D-118 Visual KYC and KYB ops; outbound SMS delivery provider selected by D-139, with credentials, contracted scope, enablement, and operational verification still separate; detailed jurisdiction corporate/CEO checklists (**D-123** OPEN—MVP §2.4 minimum only); visual KYC numeric thresholds (D-119 temporary human review); SMTP email credentials via secret delivery (D-122—not a Docs provider-selection blocker); exact RBAC Permission Catalog keys for email-replace / §10 deactivation (**D-124** OPEN—§15 capability boundaries only).
- Exact RBAC technical permission keys for non-Iranian mobile/identity review scopes, email replace, and incomplete-registration deactivation (`rbac.md` §15 pending).

Add newly discovered inventable gaps here and escalate one at a time. Coverage of RA1–RA12 does not claim all future product journeys are complete.
