# Commitment and Contract Tracking

Decisions D-237, D-240 and D-242 (approved, not yet implemented) govern these deadlines under identity restrictions, including the pause and resume during a competition freeze.

Decisions D-251, D-252 and D-254 (approved, not yet implemented): the winner’s fee deadline pauses under an organizer restriction; an expired organizer deadline is not extended after clearance and goes to review; deadlines of a cancelled competition are closed without penalty.

## Source, scope, and ownership

> **Superseded by Decision D-288 (2026-12-28).** No transaction-specific signature, certificate, signature provider or commitment signing exists, and no other acceptance step replaces it. A transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation. Text here about commitment signing, signature deadlines and signature providers is kept as history and is not an active rule.

- **Primary business source:** `Final v4.9.docx`, particularly the commitment, payment, disclosure, conditional-selection, and independent-record provisions on pages 6 and 12.
- **Canonical baseline:** `Docs v2.0.zip/commitment-contract-tracking.md`, all 70 lines inspected.
- **Supporting sources:** Relevant canonical documents listed in the evidence section below.

This document owns platform commitment requirements, electronic-signature completion, commitment-related deadlines and expiry, the commitment-and-financial gate for identity disclosure, and the boundaries of external main-contract tracking.

Related documents retain their own authority:

- `fees-invoices-payment.md`: fee liability, invoices, payment verification, payment deadlines, and outstanding debt.
- `kyc-eligibility.md`: verified actors, company representatives, eligibility, and behavioral restrictions.
- `opportunity-publishing.md`: publication and advance disclosure of applicable conditions.
- `fx-rate-policy.md`: fixed-rate reuse and FX correction.
- `rbac.md`: permissions and separation of duties.
- `admin-panel.md`: template, provider, and workflow configuration interfaces.
- `notifications.md`: notification delivery, recipients, and confidentiality.
- `audit-log.md`: common audit requirements.
- `architecture.md`: service boundaries, event contracts, consistency, idempotency, and protected document access.

The canonical baseline's assertion that all mechanisms are fully specified and closed is not supported by the inspected evidence. Missing procedures and conflicting rules remain explicit below.

## 1. Platform commitment and main contract

The platform commitment and the main purchase/sale contract are distinct records with independent lifecycles.

The winning participant and organizer each complete and sign the platform commitment. This commitment is part of the platform workflow; its execution must not be represented as execution of the main commercial contract.

The main contract is concluded directly between buyer and seller outside the platform. The platform provides intermediary infrastructure, is not a party to that contract, and does not guarantee its performance.

The platform may display commitment and main-contract tracking information. Visibility of an external contract status does not make the platform the contracting party or the authority that determines contractual enforceability.

The sources do not supply a complete commitment text or a field-level distinction between commitment obligations and main-contract terms. Centrally managed templates must not be treated as evidence of undocumented obligations.

## 2. Signing parties and verified actors

> **Superseded by Decision D-288 (2026-12-28).** No transaction-specific signature, certificate, signature provider or commitment signing exists, and no other acceptance step replaces it. A transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation. Text here about commitment signing, signature deadlines and signature providers is kept as history and is not an active rule.

Record each party's commitment completion and signature independently. One party's signature does not establish completion for the other.

**Decision D-111 — Durable cardinality:** Exactly one platform `commitment` aggregate per `allocation_id` in `PG-contract`; each signing party’s completion/evidence is a child track under that aggregate (`data-models.md`). This does not decide separate-document vs shared-artifact UX (still open below).

For legal entities, signing must be associated with the verified company actor and its authorized representative under `kyc-eligibility.md`. The canonical eligibility model supports one authorized representative per company in v1; this document does not introduce an additional representative model.

The sources do not specify:

- Whether the two parties sign separate documents or a shared artifact containing independent signatures.
- Whether an organizer signs separately for every allocation or through another expressly defined arrangement.
- A signature protocol specific to legal entities.
- How representative replacement affects pending or completed signatures.
- Delegation, multiple signatories, or transfer of signing authority.

These details require specification. An account update or representative change must not be interpreted as a documented procedure for replacing an existing signature.

## 3. Templates and electronic-signature integration

> **Superseded by Decision D-288 (2026-12-28).** No transaction-specific signature, certificate, signature provider or commitment signing exists, and no other acceptance step replaces it. A transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation. Text here about commitment signing, signature deadlines and signature providers is kept as history and is not an active rule.

**Decision D-045 — Real provider integration in MVP:**

- Electronic signatures are processed through an **Admin Panel–configured real signature provider** integrated via that provider’s API and webhooks/callbacks. The provider **brand/name is not hard-coded** in these documents; it is configuration.
- Commitment templates, wording, provider connection parameters, and signature timeframes (Decision D-038) are centrally managed through the admin panel. Administrative permissions remain governed by `rbac.md`.
- **Minimal valid-signature evidence rule (MVP):** A platform commitment for a party is **validly signed** only when the configured provider reports a terminal **completed/signed** (or equivalent success) status for that party’s signing request **and** the platform stores the provider evidence identifier (and related callback payload reference) sufficient for audit. Sending a signature request alone is **not** completion.
- Manual admin “mark as signed” without provider success evidence is **not** an MVP completion path under this decision.

**Decision D-073 — Callback authentication and idempotency:**

- Provider webhooks/callbacks require a configured **shared secret** (HMAC signature or header token, as supported by the configured provider).
- Each callback’s **provider event id** (or equivalent unique provider event identifier) is processed **idempotently** under Decision D-062 Redis rules; duplicates return the original result.
- Transient provider outages are handled by **provider retry** and/or **operator/admin-triggered replay**; the platform does **not** invent a second “mark signed” path beyond Decision D-045’s provider-evidence rule.

Still requiring operational/technical detail (not invented beyond D-045 / D-073):

- Full provider-specific status enumeration mapping beyond completed/signed vs not-complete.
- Provider refusal, invalid signatures, and abandoned signing sessions (treat as not-complete for D-038 expiry purposes unless a later rule says otherwise).
- Detailed timeout/retry schedules and reconciliation of conflicting provider responses beyond idempotent single-event handling.
- Amendment, re-signing, revocation, or invalidation of a completed commitment.

## 4. Response and signature deadlines

**Decision D-038 — Deadlines and timeframes:**

### Initial selected-party response deadline

**Exceptions (approved, not yet implemented):** the confirmation deadline pauses while the organizer is identity-restricted, with no reserve meanwhile (D-260); no reserve is invited while an organizer deadline expiry is under review (D-259).

- **Documented default:** **24 hours** from the moment of selection/invitation for the selected party to confirm their allocation.
- **Fully configurable** by authorized administrators in the Admin Panel **globally or per category** prior to competition launch.
- **Clock start:** The response clock starts **immediately upon issuing the selection notification**.

### Signature completion deadline

> **Superseded by Decision D-288 (2026-12-28).** No transaction-specific signature, certificate, signature provider or commitment signing exists, and no other acceptance step replaces it. A transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation. Text here about commitment signing, signature deadlines and signature providers is kept as history and is not an active rule.

**D-250 (approved, not yet implemented):** the organizer has the same initial signature deadline as the selected participant, starting at the same moment. **D-247 to D-249:** while the organizer is identity-restricted the winner stays bound, the allocation is preserved, the winner’s deadline is paused, and the winner is released only on an approved request.

- **Documented default:** **24 hours** following the selected party’s **acceptance/confirmation** of the allocation, for completing and submitting the required commitment agreement / contract signature.
- **Fully configurable** in the Admin Panel (globally or per category) prior to competition launch.
- The organizer’s signature obligations remain independent under Section 5; this deadline governs the selected participant’s signature-completion window after their acceptance/confirmation unless a later rule defines a separate organizer clock. The organizer clock is now defined by D-250 (approved, not yet implemented).

### Expiration and reserve progression

- If the provisional winner fails to **confirm** within the configured response deadline, the reservation **expires automatically** (before D-288 also on a missed signature-completion deadline, which no longer exists), the allocation is **released**, and the **next eligible, highest-ranked backup/reserve participant** is **automatically invited** under Decision D-039 (global automatic successive selection; no manual intervention or blocked wait). Exceptions (approved, not yet implemented): a selected participant whose identity verification is revoked is held for legal review (D-237 item 2), while under passport expiry the release proceeds without penalty (D-237 item 1); an unsigned contract of a restricted organizer is referred, not cancelled (D-240); deadlines paused during a freeze do not expire (D-242). While the organizer is identity-restricted during signing, the winner’s deadline is paused and the allocation preserved (D-247 to D-249). **Exceptions (approved, not yet implemented):** the confirmation deadline pauses while the organizer is identity-restricted, with no reserve meanwhile (D-260); no reserve is invited while an organizer deadline expiry is under review (D-259).
- Expiry, release, and invitation require an immutable audit trail (Section 7).

Applicable timeframes must be announced before the competition. Mid-flight changes to an already-running participant deadline are not authorized by this decision unless a later rule defines them.

The payment period of each fee debt begins when the transaction is established (Decisions D-283, D-288, D-289; `fees-invoices-payment.md`); before D-288 it began after commitment signing (D-033). Invoice issuance, commitment completion, and the start of the payment period remain distinct events. **Exception (D-251, approved, not yet implemented):** while the organizer is identity-restricted, a winner’s fee deadline is paused or does not start, and reminders and overdue status stop with it.

## 5. Identity-disclosure gate

**Decision D-291 (2026-12-29):** after the results are final and announced, the organizer and each selected participant confirm with a one-time code inside 24 hours of the announcement. When both confirmations of an allocation exist, its counterparties are disclosed to each other; that establishes the transaction and records both fee debts at that moment. A participant who does not confirm loses the allocation and the next reserve is considered; an organizer who does not confirm suspends it for the Hamsu administrator. The working reading of D-288 (the selected party's confirmation alone makes the allocation final) no longer applies. Contract: `proposals/result-confirmation.md`. Approved, not yet implemented.

**Decision D-017 (2026-12-03), replaced in its conditions by Decision D-288 (2026-12-28):** Counterparty identities and contact details remain masked until all of the following are true for the allocation:

1. The results of the competition are confirmed.
2. The organizer and the selected participant have each confirmed with a one-time code inside the confirmation window (Decision D-291; the working reading of D-288, that the selected party's confirmation alone makes the allocation final, is superseded).
3. Nothing else: no signature, certificate, fee acceptance or payment. The disclosure is itself the event that establishes the transaction: a controlled, audited system event per allocation, independent of anyone opening a page, addressed only to that allocation's parties, and idempotent. Each party's fee is recorded as debt after it, automatically (`fees-invoices-payment.md`). Before D-288 the conditions were both parties' commitment signatures and the posted fee debt.

While a party of the allocation is identity-restricted or its identity verification is revoked, the disclosure and the establishment are held, no fee is recorded, and the case is referred for authorized review, with no automatic penalty, transaction or fee debt (Decision D-304, which answers OD-091). OD-090 is answered by Decision D-291. A minimum total or full completion that fails after some transactions are established is already decided: established transactions and obligations stand, reserves first, then the remainder policy (D-198 item 6, D-203 item 1). The organizer's step between the end of the competition and establishment is the confirmation of D-291.

**Not required for disclosure:**

- Final collection / cash receipt confirmation of the platform fee (Decision D-005 confirmation is not a disclosure prerequisite).

A receipt upload, a payment-processing attempt or a notification is neither required for disclosure nor sufficient for it.

Before authorized disclosure, applicable interfaces and notifications use `anonymous_alias` and preserve confidential identity information under RBAC.

`architecture.md` remains the owner of the technical disclosure check; that check must evaluate the predicate above (D-288), not a signature or a final-collection requirement. Under Decision D-064, `contract-service` owns evaluation and persistence of the disclosure-granted decision in `PG-contract` (read checks to dependencies as needed; no distributed write transaction); subsequent unmasked identity reads authorize against that persisted decision. Under Decision D-112, the persisted row is `disclosure_grant` with surrogate `disclosure_grant_id` and unique `allocation_id` (insert-once / immutable).

## 6. Payment and signature sequencing

**Sequence since Decision D-288 (replaces the sign-then-disclose sequence of D-017):**

1. The organizer and the selected participant each confirm the announced result with a one-time code inside the confirmation window (D-291; the working reading of D-288 is superseded).
2. The platform discloses the counterparties of that allocation to each other. This establishes the transaction.
3. Each party's platform fee for the allocation is recorded as debt automatically and once, with its own 72-hour payment period (D-283, D-289; `fees-invoices-payment.md`).
4. Final fee collection follows. A debt bars nothing inside its payment period; an actor with an overdue debt is barred from participating in any new opportunity and from acting as an organizer until every overdue debt is settled (D-289) (`fees-invoices-payment.md` Section 10 and `kyc-eligibility.md`).

No signature and no payment is part of this sequence. Final collection remains distinct from debt posting and from disclosure.

Any separate prepayment branch is **out of MVP** under Decision D-026 and must not be implemented here.

## 7. Conditional selection, expiry, and reserve progression

A conditionally selected participant has reserved capacity while completing the applicable response and commitment steps under Decision D-038.

Nonresponse, failure to confirm within the response deadline, withdrawal, and documented violation lead to release of reserved capacity. Expiry, forfeiture, withdrawal, and resulting actions require an immutable audit trail. Next-reserve invitation follows Decision D-039. Exceptions (approved, not yet implemented): a selected participant whose identity verification is revoked is held for legal review (D-237 item 2), while under passport expiry the release proceeds without penalty (D-237 item 1); an unsigned contract of a restricted organizer is referred, not cancelled (D-240); deadlines paused during a freeze do not expire (D-242). While the organizer is identity-restricted during signing, the winner’s deadline is paused and the allocation preserved (D-247 to D-249). **Exceptions (approved, not yet implemented):** the confirmation deadline pauses while the organizer is identity-restricted, with no reserve meanwhile (D-260); no reserve is invited while an organizer deadline expiry is under review (D-259).

### 7.1 Reserve invitation and escalation policy (Decision D-039)

**Decision D-039 (2026-12-04)** supersedes Decision D-007’s per-opportunity/category mode selection and blocked-until-configured default for MVP:

- **System-wide operational policy:** Reserve invitation is managed as a **global platform-level governance policy**, not as a per-opportunity setting during opportunity creation.
- **Automated successive selection:** Upon expiration of the response deadline (default under Decision D-038; the signature deadline no longer exists, D-288) without fulfillment by the provisionally selected participant, the reserved allocation is **automatically released**. Exceptions (approved, not yet implemented): a selected participant whose identity verification is revoked is held for legal review (D-237 item 2), while under passport expiry the release proceeds without penalty (D-237 item 1); an unsigned contract of a restricted organizer is referred, not cancelled (D-240); deadlines paused during a freeze do not expire (D-242). While the organizer is identity-restricted during signing, the winner’s deadline is paused and the allocation preserved (D-247 to D-249).
- **Immediate next-ranked invitation:** The platform **automatically invites** the next eligible, **highest-ranked** backup/reserve participant according to the pre-established ranking criteria, **without** requiring manual intervention and **without** blocking the workflow, ensuring continuous allocation progression.

Invitation remains distinct from reserve acceptance, signature completion, and finalized allocation. Reserve ordering and allocation feasibility remain with `competition-rules.md`. Replacement preserves original competition conditions; FX treatment remains governed by `fx-rate-policy.md`.

Lifecycle guards are owned with `state-machines.md` Section 6.5. Admin Panel may expose read-only/operational visibility of this global policy; it must not reintroduce per-opportunity invitation blocking for MVP.

Post-signature fee nonpayment does not, by itself, select or invite a reserve; see Section 8.

## 8. Post-signature failures and independent records

Failure to receive a fee after establishment does not, by itself:

- Cancel the main contract.
- Automatically select or invite a reserve.
- Invalidate other independent allocations.

Overdue fees, actor debt, and subsequent participation restrictions follow `fees-invoices-payment.md` and `kyc-eligibility.md`. They are not commitment-cancellation transitions. Decision D-138's design baseline does not remove an existing obligation when a ceiling is applied. Performing an obligation this section still requires, and reading a historical record this section still authorizes, are separate from creating a new commitment. A lock is an editing constraint with a reason, not an additional access mode. Proposed distinctions in [access-policy-management.md](access-policy-management.md) §10.3 are not grants. The commitment rules in this section stay authoritative.

Opportunity, allocation, each party's commitment, each party's invoice/payment, and external main-contract records remain separate. A change in one does not establish an unspecified change in the others.

The sources do not define whether an expired or replaced allocation's commitment is cancelled, retained without further effect, or superseded. Nor do they define the treatment of related paid amounts or invoices. No automatic cancellation, transfer, refund, or re-signing procedure is inferred.

## 9. Contract tracking and provider statuses

The canonical baseline requires provider-driven status synchronization through integrated electronic-signature or contract-provider APIs and a dashboard listing commitments and contracts.

Provider statuses are dynamically obtained rather than replaced with an invented fixed business-status list. This does not eliminate the separately maintained records and audit history required by the same baseline.

No machine-readable commitment or main-contract status enumeration is verified. Existing event names are not substitutes for such an enumeration.

The canonical file describes synchronization as real-time, but provides no polling interval, delivery guarantee, latency target, or stale-status procedure. The primary passages inspected do not independently establish the provider API contract.

The scope of provider coverage also remains unclear: signature-provider status must not be assumed to describe performance or completion of an external commercial contract.

Tracking supports visibility and operational monitoring. It does not automatically change fee, opportunity, or other independent workflow states.

## 10. Manual updates, disputes, and administrative actions

The canonical baseline permits reflection of external-service status or manual notifications under administrative policy. It does not define a complete manual-update workflow.

The actor permitted to submit or validate an update, supporting evidence, conflict resolution, and amendment history remain unspecified. No general contract-editing permission is established here.

Disputes concerning the main contract are handled outside the platform through applicable legal or arbitration channels. The module reflects permitted tracking information; it does not adjudicate those disputes or guarantee enforcement.

Administrative override and cancellation references in shared audit or RBAC documents do not define a complete commitment-specific procedure. Missing procedures include cancellation authority, required grounds, signature-provider effects, participant notification, and interaction with existing financial records.

Decision D-298 (approved, not yet implemented): tracking of the goods contract that the parties make outside the platform is optional; each party reports its own status and administrators read only; it is no prerequisite of establishing a transaction.

Financial confirmation authority is owned by `rbac.md` Section 6.8 and `fees-invoices-payment.md` Section 7 under Decision D-005. This module does not grant confirmation permissions.

## 11. Notifications, audit, and integration

Commitment generation, signing-related milestones, expiry, reserve progression, and contract-status notices use `notifications.md`. Recipient permissions and identity masking apply before disclosure. No additional reminder schedule is specified here.

Critical commitment actions, signature events, expiry, withdrawal, administrative interventions, and sensitive identity access require append-only audit records under `audit-log.md`.

Existing architecture event names include:

- `commitment.signed`
- `reserve.invited`
- `reserve.expired`
- `payment.confirmed`
- `identity.revealed`
- `contract.status_changed`

These are specified event identifiers, not a complete state model or evidence that every associated transition is fully defined. Event schemas, publication, consumption, and idempotency remain owned by `architecture.md`.

Protected document storage and access controls also remain with that owner. This document supplies no independent file-retention period, public-document permission, or provider credential policy.

## 12. Outstanding decisions and verification limits

Before this module can be considered fully specified, the owners must resolve:

- Commitment artifact structure and allocation-to-signature mapping.
- Legal-entity signing and representative-change effects.
- Signature validity tests and full provider status mapping beyond D-045/D-073.
- Detailed provider failure/retry schedules and conflicting-response reconciliation beyond D-073 idempotent callback handling.
- Exact deadline triggers and permitted changes.
- Normal and prepayment sequencing.
- Disclosure event payload naming beyond Decision D-064’s ownership rule (architecture owns event contracts).
- Detailed recipient and template mapping for reserve notices under Decision D-039 automatic successive invitation.
- Commitment cancellation, correction, amendment, and supersession.
- Effects of replacement on prior commitments and financial records.
- Main-contract tracking coverage and authorized manual updates.

Evidence used:

- `Docs v2.0.zip/commitment-contract-tracking.md`, lines 1–70: complete canonical baseline.
- `Final v4.9.docx`, pages 6 and 12: party commitments, disclosure, deadlines, conditional selection, independent records, and post-signature nonpayment.
- `Docs v2.0.zip/fees-invoices-payment.md`, complete file: independent fees, normal payment clock, reserves, and debt dependencies.
- `Docs v2.0.zip/rbac.md`, lines 1–108: permissions, system-engine boundaries, and identity masking.
- `Docs v2.0.zip/kyc-eligibility.md`, relevant inspected passages, including lines 31–58: company representatives and actor verification. Full-file verification is not claimed for this reproduction.
- `Docs v2.0.zip/admin-panel.md`, inspected configuration passages: central templates, providers, deadlines, and administrative controls.
- `Docs v2.0.zip/architecture.md`, particularly lines 27–30, 60–67, 89–95, 121–124, and 137–140: module responsibilities, event names, disclosure integration, consistency, and security controls.
- `Docs v2.0.zip/notifications.md` and `audit-log.md`: notice confidentiality and append-only traceability.
- `Docs v2.0.zip/glossary.md`, lines 1–99: actor, allocation, winner, reserve, and fee terminology.

This reproduction does not claim cover-to-cover primary-source verification, a new corroborating review of `Final v4.9.pdf`, or verification of unreadable embedded equations in `Appex1 v4.9.docx`. No deadline, provider behavior, permission, or lifecycle transition is derived from those unverified materials.

#### D-259 — Organizer signature deadline expiry

- **Decision:**
  1. When an organizer with no identity restriction misses the signature deadline, the unsigned contract is referred to authorized administrative review.
  2. The contract is not cancelled and the deadline is not extended automatically.
  3. The winner is not penalized; organizer consequences follow the cause and the approved business rules.
  4. No reserve is activated until the review is resolved.
  5. Organizer, winner and responsible administrators are notified; all decisions and outcomes are audited.
  6. The organizer signature deadline applies to new contracts only; contracts already in the signing stage receive none retroactively.
- **Open:** what the review may decide (as for D-240).
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-269 — Both parties miss the signature deadline

- **Decision:**
  1. Organizer and winner responsibility is assessed independently.
  2. Existing approved consequences apply to each party only for its own established fault.
  3. Neither party is exempt solely because the other also failed to sign.
  4. Both responsibilities are resolved in the same authorized administrative review.
  5. No reserve is activated until the review is resolved.
  6. Protections against penalties caused by identity restrictions or platform failures are preserved.
  7. Affected parties are notified and the outcome is audited.
- **Superseded in part (2026-12-28, D-288):** no commitment signing and no signature deadline exists, so the parts of this decision that regulate signing have no object. Its other parts stand.

#### D-270 — Response deadlines during an organizer identity restriction

- **Decision:**
  1. The response deadlines of affected winners and already-invited reserves are paused during an organizer identity restriction.
  2. Winners and already-invited reserves may voluntarily confirm or decline their proposed allocations during the pause.
  3. A confirmation bypasses no organizer identity restriction and restarts no paused commercial deadline.
  4. No new reserve is invited while the organizer remains restricted.
  5. Exact remaining deadline durations, existing participant protections and audit history are preserved.
