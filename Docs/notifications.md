# Notifications and Communication Policy

Decision D-242 (approved, not yet implemented): during an identity freeze the competition end is not extended, while affected acceptance, reserve response and signature deadlines of unrestricted participants are paused and later resume with their remaining time.

## Source, scope, and ownership

- **Primary business source:** `Final v4.9.docx`, particularly the notification provisions on page 7 and the notice-and-appeal provisions on page 6.
- **Canonical baseline:** `Docs v2.0.zip/notifications.md`, all 66 lines inspected.
- **Supporting sources:** Relevant canonical documents listed in the evidence section below.

This document owns notification categories, communication channels, dispatch configuration, recipient eligibility, message confidentiality, template management, and notification-specific operational oversight.

Business documents own the conditions that generate their events. A notification communicates an outcome or required action; it does not independently authorize publication, allocation, financial confirmation, restriction, contract cancellation, or identity disclosure.

Related documents retain their own authority:

- `opportunity-publishing.md`: publication, review, rejection, and cancellation workflows.
- `kyc-eligibility.md`: verification, eligibility, behavioral restrictions, and review requirements.
- `fees-invoices-payment.md`: invoices, financial obligations, payment verification, and debt.
- `commitment-contract-tracking.md`: signing, commitment expiry, and the identity-disclosure gate.
- `fx-rate-policy.md`: rate outages, corrections, and associated operational alerts.
- `rbac.md`: administrative permissions and access to confidential information.
- `admin-panel.md`: communication configuration and monitoring interfaces.
- `audit-log.md`: shared audit controls.
- `architecture.md`: asynchronous delivery, event contracts, queues, idempotency, and infrastructure monitoring.

**Decision D-091:** Any truncated trailing baseline fragment (including the historical incomplete final sentence of the archive member) is **excised / non-authoritative**. It must not expand permissions or invent rules. Later executable gaps escalate via the Decision Log.

## 1. Communication governance

The centrally managed communication framework is the platform's approved communication policy. Organizers cannot alter platform communication rules for individual opportunities.

Channel mappings, retry settings, quiet hours, configurable trigger timing, and templates are managed through the admin panel rather than hard-coded into application behavior.

Configuration remains subordinate to business rules and RBAC. Configurability does not authorize bypassing a required notice, revealing confidential information, or changing the underlying event that creates an obligation.

The sources identify some required event categories and one administrative reminder default. They do not provide a complete communication configuration or establish defaults for other unspecified parameters.

## 2. Notification categories

### Transactional Notifications
- Direct alerts regarding opportunity lifecycle updates, bid status changes, rank alterations, automatic-bidding instruction stops, competition closing milestones, conditional winner selections, fee payment requirements, KYC verification requests, and commitment/contract generation.

### Security notifications

The canonical baseline includes critical account alerts, password resets, multi-factor authentication events, security anomalies, and administrative access notifications.

**Registration/authentication delivery purposes** (must not cross-accept; destinations per `user-registration-authentication.md` §14.2 and §17.1.6): registration email-verification OTP; ordinary sign-in code by active method; SMS access-verification of a line; username/email recovery SMS to **verified** mobile only; method-reset email confirmation link and method-reset SMS to previously verified mobile; password-reset email link; replacement-email verification; notifications after password reset, settings method change, and method reset (email ± mobile). Delivery failure does not establish verification. Historical Decision **D-121** left outbound SMS provider mapping open. Decision **D-139** selected Finnotech Finnotext OTP as the outbound SMS delivery provider for the already approved authentication and recovery purposes. D-121 is not rewritten. Inbound SMS webhook is not outbound OTP. Provider selection is not credential provisioning, contracted-scope confirmation, service enablement, sandbox verification, production approval, or operational verification. Hamsu still generates, expires, throttles, and verifies the challenge. Delivery acceptance is not proof of possession. **Email transport is SMTP (Decision D-122)**—provider-agnostic SMTP boundary and auth email use cases are in `user-registration-authentication.md` §17.1.7; hostname/username/password must not appear in Docs or git and are injected only via the approved secret-delivery mechanism (`architecture.md` §8.4). Missing credential *values* are an ops supply matter, not an open email-provider-selection Docs blocker. Auth OTP length/expiry/resend limits remain owned by `user-registration-authentication.md` §5.2, not by notification templates. Complete Persian template *bodies* may still be refined operationally under D-097.

This classification does not define the authentication protocol, security-detection thresholds, or an exact recipient list for every security event.

### Informational and system notifications

These include platform announcements, maintenance notices, policy-change notices, and non-critical operational reminders.

The sources do not define an exhaustive priority model or a complete rule for distinguishing critical from non-critical messages.

### Automated Transactional and System Events

The system automatically triggers notifications for the following key milestones:

- **Opportunity Status Changes:** Alerts when an opportunity moves from draft to review, approved, active, paused, completed, or cancelled.
- **Bid Rank & Status Updates:** Immediate notification to participants when their bid rank changes or when their proposal receives a valid status update.
- **Automatic-Bidding Stop:** Immediate notification to the participant when the system stops the participant's automatic-bidding instruction because a scheduled check found no valid price able to overtake the first-ranked offer's price. See `competition-rules.md`, Section 6.6.
- **Competition Closing Milestones:** Automated alerts triggered as an opportunity approaches its closing deadline, based on parameters configured in the admin panel (e.g., closing proximity timers).
- **Conditional Winner Selection:** Notice to the provisional winner upon successful allocation by the system engine, maintaining an anonymous alias until all obligations are met.
- **Fee and Financial Obligations:** Automated reminders for mandatory post-signature platform fee payments (Decision D-026: no guarantee-deposit or prepayment reminders in MVP).
- **Document & Commitment Execution:** Notices regarding required KYC document uploads or readiness of legal commitments and final contracts.


## 3. Channels, templates, and language

The documented configurable channels are:

- In-app notifications.
- Email.
- SMS.

Authorized administrators configure active channels by category or specific event. The sources do not require every channel to be active for every event and do not prescribe a universal channel order.

**Decision D-095 — Critical-class default channels:**

- Critical transactional notification classes (Decision D-080) default to **in-app and email**.
- **SMS** is Admin-configurable per template/class and is **off by default**, except where an administrator explicitly enables SMS (including for security/auth if desired).
- **Decision D-171:** SMS is a mandatory channel for configuration-synchronization alerts to operators (`config.sync_stale`, `config.sync_blocked`, `config.sync_recovered`; D-157). Providers: Magfa (default, D-139 amendment 2026-12-25) and Finnotech. One alert per incident and level, a recovery notice once, and delivery status per recipient; the event contract (payload version 2: incident id, dedupe key, severity, affected service, configuration version, failure duration, recovery) is `Docs/proposals/CFG-operational-configuration.md` §14. The recipient list, provider contracts and credentials are not decided; nothing is sent until they are. An emitted alert is not a delivered one.
- Recipient eligibility, subscription independence of essential messages, and identity masking still apply.
- Web Push remains best-effort only and is **not** a default critical channel or substitute for in-app/email.

**Decision D-096 — No opt-out for critical notifications:**

- Recipients **cannot** opt out of **critical** transactional notification classes (Decision D-080).
- **In-app** critical notices always deliver to eligible accounts.
- **Non-critical** email/SMS may honor Admin-enabled preference/opt-out where offered.
- This does not authorize bypassing eligibility, masking, or disclosure gates.

`architecture.md` additionally describes Web Push as best-effort in MVP. That statement does not establish Web Push as a guaranteed delivery channel or an automatic substitute for in-app, email, or SMS delivery.

Templates, dynamic variables, template versions, and supported system languages are centrally managed. Persian is the default primary notification language in the canonical baseline.

**Decision D-097 — Persian-only notifications in MVP:** All MVP notifications are sent in **Persian**. English (or other) templates and recipient language preference for notifications are **deferred post-MVP**. Recipient language preference does **not** change notification language in MVP.

Template variables must respect recipient permissions and identity masking. The presence of a field in an internal event does not authorize including it in an external message.

No provider name, complete template text, or template-approval workflow is specified in the inspected evidence beyond D-097’s language rule.

## 4. Triggers and business-rule boundaries

### Opportunity changes

Notify eligible recipients of applicable opportunity lifecycle changes under the configured communication rules.

The canonical notification file mentions draft, review, approval, activation, pause, completion, and cancellation. These are notification descriptions, not an authoritative lifecycle enumeration. Valid state names and transitions remain with the opportunity workflow owner.

When an opportunity is cancelled, affected participants must be notified. Cancellation authority and the required recorded reason are governed by `opportunity-publishing.md` and `rbac.md`.

**Decision D-024:** Organizer post-publication self-cancellation (`Published` / `Active`) **immediately** notifies all participating actors. Draft cancellations do not require participant competition notices (no published audience). When an organizer account enters **`Under Review`** after reaching threshold `X`, the organizer must be notified of the lockout; holders of `organizer:clear_under_review` (Decision D-079; day-one `super_admin`) should receive the corresponding review alert through the configured admin channels.

Publication rejection requires a recorded reason. Under Decision D-019, rejection notifications to the Organizer always include that recorded reason text.

### Bid rank, bid status, and closing

The baseline requires immediate notification to participants of their bid-rank changes or valid bid-status updates. This is an urgency requirement; the sources provide no measurable delivery SLA.

Competition-end notices and approaching-close reminders are supported. Closing-proximity timers are administratively configured; no universal reminder interval is specified.

Notification rules do not authorize exposing another participant's confidential bid information. The exact rank information permitted in a message must follow the governing competition and access rules.

### Conditional selection and reserves

Notify a conditionally selected winner upon the applicable successful allocation event. Preserve anonymity until the disclosure prerequisites are satisfied.

**Decision D-038:** Selection/invitation notification **starts** the initial response clock (default **24 hours**, Admin-configurable). After acceptance/confirmation, the signature-completion clock applies (default **24 hours**, Admin-configurable). Notify the selected party of these deadlines. On automatic reservation expiry for non-response or non-signature, notify affected actors as required by the commitment/reserve owners.

Architecture defines reserve invitation and expiry events; a complete recipient-and-template mapping may still be refined operationally.

A reserve notification must follow Decision D-039: after provisional reservation release/expiry, the system automatically invites the next eligible highest-ranked backup and the corresponding invitation notice is sent without a human-approval gate or blocked-until-configured wait.

### Financial obligations

Automated fee-payment reminders are supported. Under Decision D-033, the due date defaults to **3 calendar days (72 hours)** after that party’s valid commitment signing, configurable globally or per category in the Admin Panel. Reminders and overdue notices use that configured deadline. The financial rule owner determines the liable actor, relevant invoice, and payment-confirmation requirements.

An issued invoice, uploaded receipt, completed reconciliation, and confirmed payment are distinct events. Notification wording must not equate them.

**Decision D-026:** Guarantee-deposit and prepayment reminders are **out of MVP**. Baseline mentions of those reminders do not authorize MVP notification templates or collection demands for deposits or advance prepayments. Only the standard post-signature fee invoice / debt / collection path generates fee obligation notices in MVP.

### Documents, commitments, and contracts

Send applicable notices for required verification documents and readiness of commitments or contracts.

Under Decision D-045, signature validity requires provider completed/signed success plus stored evidence id; the commitment owner maps that evidence. A notification does not establish signature validity, execution of the main contract, or platform responsibility for contract performance.

### Behavioral review and appeals

The primary source requires notification and an opportunity to appeal before a documented negative behavioral score is recorded. The actor must be able to view the reason and submit an objection.

The substantive review process remains with the eligibility and behavioral-rule owner. Channel, notice timing, appeal-response deadline, and acknowledgment requirements are not specified here.

### FX operational alerts and corrections

`fx-rate-policy.md` requires an immediate operational alert to `super_admin` and `finance` when neither a valid rate nor an applicable emergency fallback is available at financial finalization.

Official rate corrections require notification to affected parties where applicable. The FX owner determines when these conditions apply; this document does not choose an alert channel or invent a delivery deadline.

## 5. Recipients and eligibility

Dispatch is restricted to recipients qualified by the event binding, applicable account eligibility, and RBAC.

For unverified accounts or accounts with incomplete KYC, the canonical baseline permits only:

- Initial registration welcomes.
- Security alerts.
- Mandatory KYC-completion requests.

Such accounts do not receive competitive-market or other transactional notifications under the baseline. The expressly permitted KYC request is an exception to that general restriction.

The sources do not fully explain how this rule applies to an account that becomes unverified after acquiring an existing financial or contractual obligation. That case requires reconciliation; no exception or suppression rule is invented here.

Essential transactional and security notifications are free and independent of paid subscription tiers. This does not establish a tariff for other messages or create a new subscription model.

A complete event-by-role recipient matrix remains unspecified, including company-versus-representative addressing, organizer notifications, administrative escalation, and individual reserve notices. Role names alone do not establish recipient eligibility.

## 6. Confidentiality and identity masking

Conditional-winner identities and contact details remain masked in public or semi-public notifications until the required fee and commitment conditions are satisfied. Use `anonymous_alias` where applicable.

Direct counterparty messages must also respect the disclosure gate owned by `commitment-contract-tracking.md`. Sending a private email or SMS does not independently authorize early disclosure.

Administrative access is governed separately by RBAC. Identity masking for participants does not establish unrestricted administrative access, and administrative access does not authorize copying confidential data into participant-facing messages.

Internal architecture events may contain `actor_id` or `anonymous_alias` and business payloads. Those fields are processing inputs, not a publication contract for message content.

The sources do not define a complete audience-specific redaction policy, notification preview policy, or permissible content for every document, receipt, rejection, and appeal notice.

## 7. Timing, retries, quiet hours, and tracking

Administrators configure dispatch rules, retry intervals, quiet hours, and delivery monitoring through the admin panel.

**Decision D-080 — Critical notifications bypass quiet hours:**

- Configured quiet hours apply only to **non-critical** notifications (e.g. non-critical SMS / informational).
- **Critical** transactional notices **send immediately** regardless of quiet hours. Documented critical classes include at least: post-publication cancel notices (Decision D-024), reserve invite, fee/debt notices, disclosure-ready notices, and security/auth notices.
- Critical vs non-critical classification is **Admin-configurable**, with those named classes defaulting to **critical**.
- Quiet-hours clock/timezone remain Admin configuration; this decision does not invent numeric quiet-hour windows.

One explicit administrative default appears in `admin-panel.md`: a **one-hour timeout reminder for approvers and `super_admin`**.

**Decision D-021:** That default is a reminder only. It is not a payment deadline, closing reminder, retry interval, hard response deadline, or general notification SLA, and it must not trigger auto-approve or auto-reject. The inspected provision does not fully specify its clock-start event.

**Decision D-077 — Bounded retries then mark failed:**

- For each notification, failed provider sends are **retried with exponential backoff** up to a **configured max attempts** and a **configured overall TTL**.
- After exhaustion, mark delivery **failed**, record the outcome for ops/admin visibility, and **do not** change underlying business state.
- Deduplicate by stable notification/event id (align with Decision D-062 where applicable).
- **No automatic channel failover** in MVP unless a separate template/channel send is already explicitly configured.
- Delayed or failed delivery does **not** by itself change a business deadline.

**Decision D-094 — Documented retry defaults (Admin-overridable):**

- **Max attempts:** **5** provider send attempts (including the first).
- **Overall delivery TTL:** **24 hours** from initial enqueue/dispatch attempt.
- Both values are Admin-configurable without redeployment. Exact exponential backoff interval schedule remains operational configuration within those bounds.

Still open (not invented here):

- Exact backoff interval schedule (base/multiplier caps).
- Message expiry or stale-reminder cancellation rules beyond the overall TTL.
- Rate limits, batching, or user-visible cross-channel duplicate presentation.
- ~~User-configurable channel preferences or opt-out behavior.~~ **Settled for critical vs non-critical by Decision D-096** (no critical opt-out; non-critical may honor Admin-enabled preferences).
- Complete delivery-status enum / notification record schema beyond failed/success needed for D-077.

Do not infer unspecified behaviors from the existence of administrative configuration screens.

## 8. Architecture and delivery semantics

`architecture.md` assigns in-app, email, and SMS dispatch to an independent asynchronous notification service.

The architecture specifies durable queues, at-least-once event delivery, idempotent consumers, dead-letter handling, and transactional event-publication mechanisms. Notification delivery following allocation is eventually consistent.

These are transport and processing requirements. They do not guarantee that a recipient's device received, displayed, or read a message. Consumer idempotency does not, without an additional specification, define user-visible deduplication across channels.

Existing architecture event names include:

- `opportunity.published`
- `opportunity.approved`
- `offer.submitted`
- `offer.rejected`
- `offer.revised`
- `allocation.created`
- `reserve.invited`
- `reserve.expired`
- `commitment.signed`
- `fee.invoice_issued`
- `payment.confirmed`
- `identity.revealed`
- `contract.status_changed`

These are integration events, not a complete notification catalog. Event existence does not specify a recipient, channel, template, or dispatch time for every event.

Event schemas, queue behavior, outbox processing, and idempotency remain owned by `architecture.md`. This document introduces no competing event identifiers or transport settings.

## 9. Administration, audit, and operational oversight

Authorized administrators manage communication configuration subject to RBAC. Organizers have no authority to change platform communication policy.

Canonical role descriptions assign communication-template management to `operator` and support messaging to `chat_support` / `ticket_system`. These capabilities do not establish unrestricted control of gateways, security notices, recipient data, or all communication policy settings.

The exact permission mapping for template editing, activation, gateway credentials, queue operations, and policy changes remains incomplete where not settled in `rbac.md`. Under Decision D-091, truncated baseline fragments must not be used to expand those permissions.

**Decisions D-128 / D-129 (Admin Panel SMTP):** Authorized administrators shall be able to manage outbound SMTP connection settings and replace SMTP credentials through the separate Admin Panel, subject to the security constraints recorded in `admin-panel.md` (Communications). **D-129:** day-one holder is `super_admin`; `super_admin` may grant the capability (`smtp:manage`) through the Admin Panel permissions settings page to another authorized administrative user without assigning full `super_admin`; recipients do not thereby gain permission-administration or onward-delegation of this capability; other roles do not receive it by title or template/support access. SMTP transport selection remains Decision D-122; secret **values** remain outside Docs and source control. D-128 / D-129 do **not** authorize storing SMTP passwords in notification templates, draft payloads, or published configuration entries. Catalog key **`smtp:manage`** is settled in `rbac.md` §15; remaining OPEN ops details (dual-control, test-send, rollback, TLS catalog, draft secret-reference shape) remain in `admin-panel.md`.

**Decision D-133 (registration verification-email delivery report):** Authorized administrators may view registration verification-email **delivery attempts** in the Admin Panel under permission **`registration_email_delivery:view`**. Initial day-one holder is `super_admin`; later grants only via the permission-management page. Authorized fields: status, timestamp, **full** recipient email address, sanitized delivery error (controlled codes/safe descriptions; do not persist raw provider exceptions). Orthogonal to `smtp:manage` (neither implies the other). Sending-mechanism success (e.g. SMTP acceptance) does **not** mean confirmed inbox delivery or that the message was read, and does **not** establish email verification; verification requires accepted OTP in the main application. Never expose OTP values, verification tokens, message bodies, SMTP credentials, or other connection secrets. **Retention: 180 days** from each attempt’s original timestamp with automatic deletion. Export, advanced filtering, and provider SLAs remain **OPEN**.

Record critical communication triggers, administrative template overrides, configuration changes, and system-wide dispatch errors in the immutable, append-only Audit Log under `audit-log.md`. Credential-replacement audits must record actor, operation, time, and outcome without secret values.

Delivery monitoring records and the shared Audit Log have different purposes. Audit Log retention must not be applied as the delivery-report retention policy; D-133 settles **180-day** automatic deletion for registration email delivery-report rows only.

Dispatch failures, queue problems, and provider errors require operational monitoring under the architecture and administrative specifications. They are not automatically participant-facing business notices or changes to the underlying business state. Broader non-registration dispatch monitoring beyond D-133 remains separately scoped.

## 10. Outstanding decisions and verification limits

The module remains incomplete until the owners resolve:

- The event-to-recipient and template matrix (critical **default channels** settled by Decision D-095: in-app + email; SMS off by default / Admin-configurable).
- Detailed administrative permissions beyond settled catalog keys. SMTP credential management key is **`smtp:manage`** (**D-128** / **D-129**). Registration verification-email delivery report key is **`registration_email_delivery:view`** (**D-133**; **180-day** retention settled). Remaining template/queue/policy keys and D-133 OPEN items (export, advanced filters, provider SLAs) remain unresolved.
- Review-reminder clock starts and other trigger timing.
- ~~Critical-message priority and quiet-hours interaction.~~ **Resolved by Decision D-080.**
- ~~Delivery outcomes, retries, expiry, failover, and deduplication behavior.~~ **Settled by Decisions D-077 / D-094** (bounded retries + fail; defaults max **5** attempts / **24h** TTL; no auto failover; dedupe by notification/event id); full schema and backoff schedule details remain open.
- Notification handling after KYC eligibility changes.
- Audience-specific redaction (publication rejection-reason visibility to the Organizer is settled by Decision D-019).
- Remaining fee-notice timing details for the post-signature path (prepayment/deposits out of MVP under Decision D-026).
- Complete reserve notice recipient and template mapping under Decision D-039 automatic successive invitation.
- ~~Preferences, opt-out…~~ **Critical opt-out settled by Decision D-096**; **notification language settled by Decision D-097** (Persian-only MVP). Accessibility details remain open.
- Notification-record schemas and delivery-data retention.
- ~~The missing continuation of the canonical file's final sentence.~~ **Remediated by Decision D-091** (excise; non-blocking; no reconstruction).

Evidence and coverage:

- `Docs v2.0.zip/notifications.md`, lines 1–66: historical baseline; truncated trailing fragment treated under Decision D-091.
- `Final v4.9.docx`, particularly pages 3, 6, 7, 8, and 12: relevant notification, confidentiality, workflow, and appeal passages; targeted searches also covered the document text. No page-by-page verification of the entire source is claimed.
- `Docs v2.0.zip/admin-panel.md`, particularly lines 68–69 and 95–98: review reminder default, cancellation notices, templates, gateways, and dispatch configuration.
- `Docs v2.0.zip/opportunity-publishing.md`, lines 33–65 and 104–113: review roles, cancellation recipients, and unresolved rejection-reason visibility.
- `Docs v2.0.zip/architecture.md`, particularly lines 32–35, 46–67, 87–107, 120–129, and 220–229: asynchronous dispatch, event names, consistency, queue handling, and best-effort Web Push.
- `Docs v2.0.zip/rbac.md`, lines 43–53 and 102–106: communication-role capabilities and confidentiality.
- `Docs v2.0.zip/fx-rate-policy.md`, lines 40–54: missing-rate operational alerts and correction notices.
- Canonical `fees-invoices-payment.md`, `commitment-contract-tracking.md`, and `audit-log.md`: inspected financial, disclosure, reserve, and audit dependencies.
- Canonical `kyc-eligibility.md`: relevant inspected passages only; full-file verification is not claimed for this reproduction.

No notification rule is derived from `Downloads.zip`, loose numbered aliases, unreadable appendix equations, or an assumed continuation of excised truncated text (Decision D-091 / D-054). `Final v4.9.pdf` and `Appex1 v4.9.docx` were not inspected for this reproduction.

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-206 — System Monitoring and Alerts

- **Decision:**
  1. The Admin Panel has a monitoring section: overview with healthy, unhealthy, unavailable, unknown and stale kept apart; categories, severity, technical recipients (mobile and email), channels, history, occurrence, recovery and resolution, delivery status, configuration history and audit.
  2. The Super Admin controls alert configuration and recipients, enforced in the backend; read access follows central RBAC.
  3. Critical alerts go by SMS, email and the panel; ordinary alerts by email and the panel; with deduplication, recovery detection, rate limiting and delivery-failure tracking; an unresolved critical failure is never silently suppressed.
  4. Infrastructure monitoring and critical delivery do not depend solely on the application, its database or `notification-service`; a monitor on the same server is not evidence of server-outage detection; limitations are reported.
  5. No paid service, server or platform without approval. Real SMS waits for the approved SMS infrastructure; simulated is never reported as real.
  6. Alerts, logs, repository and CI carry no recipient data, credentials or sensitive detail.
- **Technical determination TD-016 (MasterAgent, as delegated; Agent1 confirms in design):** three parts without new paid resources: (a) a small watcher on the existing server, outside the application services, with its own last valid configuration and history, checking services, databases, broker and queues, synchronization, certificates, backups, disk and resources; (b) an external observer as a scheduled GitHub Actions workflow probing only public health addresses, printing only status, whose failure notifies by GitHub; (c) the panel as configuration and visibility. Permissions: `system_monitoring:view` (delegable), `system_monitoring:configure` (Super Admin only).

#### D-221 — Passport expiration policy

- **Decision:**
  1. Passport expiry dates are recorded in foreign users' identity records.
  2. Advance expiry notifications are sent through the existing notification system; schedules are configurable in the Admin Panel.
  3. No new commercial activity after expiry. Existing contracts, obligations, account access and history are preserved.
  4. A user submits renewed passport details and images; restrictions lift only after successful verification and authorized approval.
  5. Previous and renewed passport records are kept; the canonical identity ID does not change.
- **Open:** the notification schedule, channels and languages (no default is approved); the day boundary of expiry and whether it applies to the representative of a foreign company; what applies to activity already running (valid offers, automatic bidding, published opportunities, reserve places, allocations awaiting confirmation or signature), which must not be inferred (state-machines.md §12.3).
- **Amendment (2026-12-26, OD-038):** effects on activity already running, the day boundary of expiry and foreign company representatives are decided by D-229; reminders by D-230.

#### D-222 — Fraudulent or invalid identity evidence

- **Decision:**
  1. Authorized Admin Panel reviewers can revoke identity verification; reasons and supporting evidence are recorded.
  2. New commercial activity is blocked immediately when invalid evidence is confirmed; affected users are told of the status change.
  3. Accounts, identity records and history are preserved. Existing contracts, obligations and financial records are not automatically invalidated; affected cases go to legal review where necessary.
  4. Replacement evidence and re-verification requests are allowed; eligibility returns only after authorized re-verification and clearance of applicable restrictions.
  5. Reviewer decisions and status transitions are audited. Invalidated evidence is preserved confidentially under D-207 and the retention policies.
- **Open:** the permission key for revocation (D-056 applies; a new authority is the owner's); what applies to activity already running, as under D-221.
- **Clarification (not part of the owner's text; from the independent review):** the notice names the new status and the way to re-verify, not the evidence or internal reasons.
- **Amendment (2026-12-26, OD-038):** effects on activity already running, the day boundary of expiry and foreign company representatives are decided by D-229; reminders by D-230.

#### D-224 — Remainder that no valid offer can satisfy

- **Decision:**
  1. Minimum offer quantity, minimum allocation per winner and quantity-step requirements are preserved; no automatic remainder is published if no valid offer is possible.
  2. The one-time Automatic Extension of that opportunity chain counts as consumed.
  3. The reason is recorded in the Audit Log and the organizer is notified; the organizer may create a new independent opportunity with suitable conditions.
  4. Existing contracts and allocations are preserved. The organizer is not penalized solely for the non-publication.
  5. The D-203 exceptions for the minimum-total allocation and full-completion requirements stand.
- **Open:** a remaining quantity off the inherited quantity grid while smaller valid offers are possible is not published today (as implemented); whether that stays is the owner's decision.
- **Amendment (2026-12-26, OD-043):** the open case of a remaining quantity off the quantity grid is decided by D-235.

#### D-227 — Maintenance and scheduled opportunities

- **Decision:**
  1. Before activating maintenance the Super Admin is shown the affected opportunities, their count and scheduled start and end times; windows without competition conflicts are preferred.
  2. No new competition starts during maintenance; an opportunity whose scheduled start falls within it is cancelled, with no organizer penalty and no cancellation quota deduction.
  3. Organizers and affected users are told the reason; organizers may publish new independent opportunities.
  4. Start times, end times and durations are never changed automatically; ongoing competitions are not abruptly terminated.
  5. Cancellation reasons and Super Admin actions are audited.
- **Technical determination TD-023 (MasterAgent):** maintenance has no scheduled end, so a record is cancelled when maintenance was recorded active at its scheduled start time, whenever the job runs. The recorded cause is its own value, `platform_maintenance` (beside those of TD-019). The preview lists every running competition with its end and every published one with its scheduled start; it is information, not the final set of cancellations. The unreadable-state case is decided by D-232.
- **Open:** an automatic remainder that would be created, or would start, during maintenance (item 2 with D-009 and D-203): whether it is published, waits or is cancelled, and whether the extension is consumed. No rule is to be assumed. The unreadable state and the publication quota are decided by D-232.
- **Amendment (2026-12-26, OD-044):** planned Maintenance is scheduled outside the permitted competition operating hours (D-236); the rules here are unchanged. Under D-236 item 39 it is planned around all previously approved competition schedules, including exceptions and approved remainders.
- **Amendment (2026-12-26, OD-044 Part 5):** for planned disruptive Maintenance conflicts are prevented in advance (D-236 items 40 to 46); the cancellation rule of item 2 remains for a start that still falls inside Maintenance. TD-023 is amended: planned Maintenance now has an expected end.

#### D-229 — Commercial activity during passport expiry or identity revocation

- **Decision:**
| Activity | Passport expiry | Identity revocation |
|---|---|---|
| Existing valid offer | Remains valid; no new or increased offers | Excluded from competition |
| Automatic bidding | Stops | Stops |
| Published opportunity | Continues | Held for administrator review |
| Reserve position | No activation until verified renewal | No activation |
| Pending allocation or signature | Blocked until verified renewal; the original deadline remains | Held for legal review |
| Existing contracts | Remain valid | Not automatically invalidated; legal review where required |
  Passport expiry takes effect at the end of the expiry date, Tehran time. The same policy applies to authorized signing representatives of foreign companies. Restrictions are enforced in the backend, affected users are notified, historical offers, activities and records are preserved and all status changes are audited.
- **Amendment (2026-12-26, OD-045 Part 1):** the signature deadline under expiry or revocation is decided by D-237.
- **Amendment (2026-12-26, OD-045 Part 2):** a published opportunity and an active competition of an organizer whose identity verification is revoked are decided by D-238.
- **Amendment (2026-12-26, OD-047 Part 1):** contract signing and the signature deadline of a restricted organizer are decided by D-240.
- **Amendment (2026-12-26, OD-047 Part 3):** during an identity freeze, affected deadlines of unrestricted participants are paused (D-242).

#### D-230 — Identity and opportunity notification policy

- **Decision:**
  1. Default passport expiry reminders: 180, 90, 30 and 7 days before expiry and on the expiry date.
  2. In-app, email and SMS, subject to approved channel activation; no live external delivery before authorized service activation.
  3. Persian or English by the user's selected language, not nationality.
  4. The Super Admin configures schedules, channels and bilingual templates in the Admin Panel without code changes or deployment.
  5. Duplicates are prevented; reminders for a previous passport stop after verified renewal; sending, delivery status and failures are recorded.
  6. The central notification infrastructure also serves identity status changes, remainder non-publication and maintenance cancellations.

#### D-232 — Unreadable maintenance state and publication quota

- **Decision:**
  1. If the maintenance state cannot be reliably determined at the scheduled start, the competition is not activated and the opportunity is cancelled as platform-caused, with no organizer penalty and no cancellation quota deduction. It is never started automatically after recovery.
  2. The organizer, affected users and responsible administrators are notified; the reason is recorded in the Audit Log; the organizer may create a new independent opportunity.
  3. The daily publication quota is restored for opportunities cancelled due to maintenance or verified platform failures, once per opportunity, with no carryover to later days.
  4. Rules for organizer-caused cancellations are unchanged.
- **Amendment (2026-12-26, OD-047 Part 2):** confirmed platform or administrative verification errors are added as a ground for restoring the publication quota; the once-only rule and no carryover stand (D-241).

#### D-236 — Competition operating hours: confirmed requirements

- **Decision:**
  1. The permitted daily competition operating hours are configurable by the Super Admin through the Admin Panel, without code changes or redeployment.
  2. All competition scheduling and operating-hour validations use the `Asia/Tehran` time zone. Timestamps remain stored in UTC.
  3. Planned Maintenance occurs outside the permitted competition operating hours.
- **Decision, operating window (OD-044 Part 1, 2026-12-26):**
  4. The entire competition, from start to end, fits within the permitted operating window of a single `Asia/Tehran` calendar day.
  5. Competitions do not extend into the following day.
  6. The maximum competition duration respects both the existing duration limits and the configured daily operating window.
  7. Start and end times are validated when the opportunity is created.
  8. Clear validation errors are shown for an invalid schedule.
  9. The same rules apply to auctions, tenders and automatic remainder competitions.
  10. They are enforced in both frontend and backend. The window restricts competition execution, not necessarily other platform activities.
- **Decision, competition calendar (OD-044 Part 2, 2026-12-26):**
  11. Competition operating hours are set independently for each day of the week.
  12. Competitions can be disabled on individual weekdays.
  13. Official holidays and custom closure dates are configurable using the Persian calendar.
  14. Exceptional operating hours are configurable for specific dates.
  15. Only the Super Admin has authority to configure them.
  16. Configuration changes need no code change or redeployment.
  17. All configuration changes are recorded in the Audit Log.
  18. Competition closures do not disable unrelated platform activities.
- **Revision, operating hours exception (OD-044, 2026-12-26):**
  19. The configured competition operating hours are the default scheduling rule, not an absolute prohibition. Items 4 to 10 are read with this item.
  20. An authorized Admin opportunity approver or the Super Admin may explicitly approve, through the Admin Panel, a competition outside the configured operating hours.
  21. Before that approval the Admin Panel clearly displays the requested competition schedule and its deviation from the configured operating window.
- **Decision, remainder scheduling approval (OD-044 Part 3, 2026-12-26):**
  22. Approval of an opportunity accounts for both the original competition and its potential automatic remainder competition.
  23. When Automatic Extension is enabled, the Admin Panel displays the projected start and end of the remainder competition, including any deviation from the configured operating hours.
  24. The authorized approver's initial approval covers both schedules and their applicable operating-hour exceptions.
  25. A remainder competition within the initially approved schedule and exception scope needs no additional administrative approval.
  26. An approved remainder schedule is not moved into standard operating hours merely because it falls outside them. Maintenance, delivery schedule and other approved business constraints are preserved.
- **Final approval of Part 3 (OD-044, 2026-12-26):**
  27. The initial administrative approval covers both competition schedules, including explicitly approved operating-hour exceptions, and both projected schedules and their deviations are displayed (confirms items 22 to 25).
  28. The approved schedules are preserved: no automatic rescheduling and no additional approval for the remainder competition.
  29. Existing Maintenance, delivery schedule and other business constraints remain enforceable.
  30. The approval and the exception scope are recorded in the Audit Log.
- **Decision, changes of the operating hours (OD-044 Part 4, 2026-12-26):**
  31. New operating hours apply to drafts, pending approvals and new opportunities.
  32. Approved but unpublished opportunities are revalidated when their schedules conflict with the new configuration.
  33. Published opportunities, active competitions and previously approved automatic remainder schedules are preserved.
  34. Affected opportunities are shown to the Super Admin before a configuration change is saved.
  35. A change of operating hours never automatically cancels, stops or reschedules a published opportunity.
  36. Authorized scheduling exceptions are preserved; a changed schedule of an unpublished opportunity requires renewed approval.
  37. Configuration versions and opportunity-specific exception records are retained.
  38. Previous and new settings, effective dates and operator identity are audited.
  39. Maintenance is planned around all previously approved competition schedules, including exceptions.
- **Decision, Maintenance and commercial deadlines (OD-044 Part 5, 2026-12-26):**
  40. Planned disruptive Maintenance does not overlap active or scheduled competitions, approved scheduling exceptions, automatic remainder competitions, active reservations, or allocation acceptance, reserve response or contract signature deadlines.
  41. The Super Admin specifies the expected Maintenance start and end times.
  42. All affected activities, deadlines and scheduling conflicts are displayed in the Admin Panel.
  43. Planned disruptive Maintenance is blocked when conflicts exist.
  44. The earliest conflict-free Maintenance window is suggested.
  45. Conflicts are revalidated immediately before activation.
  46. Commercial deadlines are never shortened or extended automatically.
  47. All checks, conflicts and actions are recorded in the Audit Log.
  48. Emergency Maintenance remains subject to a separate owner-approved policy.
- **Open:** the default operating hours and weekday availability (not confirmed; none is to be assumed) and what applies while none is configured; what happens when the approved remainder schedule can no longer be met because allocation closes too late (D-158) or an enforceable constraint forbids it; the remaining exception controls (including whether an exception covers running past midnight, closed weekdays, holidays or closure dates, whether a reason is required, and who may see or repeat it); how a schedule outside the hours reaches the approver when items 7 and 8 validate at creation; whether items 31 to 38 also govern changes of holidays, closure dates and closed weekdays; how item 15 relates to the independent approval of governed configuration; which setting wins when two meet on one date; what counts as disruptive Maintenance, including a release; what happens when planned Maintenance overruns its expected end, or when no conflict-free window exists; a separate emergency Maintenance policy; what follows when an unpublished, draft or pending opportunity fails revalidation (items 31, 32); whether a new approval, reservation or deadline may fall inside an already planned Maintenance window; whether the operating hours affect reservations and deadlines (item 10 restricts competition execution only and does not state it). No cancellation rule is added.
- **Technical note (MasterAgent):** an approved remainder schedule has no record until the remainder is created, so the lists of items 34 and 39 and the Maintenance preview take it from the parent opportunity.

#### D-237 — Signature deadline under identity restrictions

- **Decision:**
  1. Passport expiry: contract signing is blocked until the renewed passport is verified; the original signature deadline is preserved without extension; if it expires, the allocation is released and the existing reserve replacement process starts; no penalty or negative behavioral count applies for passport expiry.
  2. Identity verification revocation: contract signing is blocked and authorized review and re-verification are required; the original deadline is not automatically extended; the allocation is held until legal review determines its disposition; reserve replacement and any penalties apply only according to the authorized review outcome and existing approved policies.
  3. Existing contracts are preserved without automatic invalidation. Affected parties are notified and all actions are recorded in the Audit Log.
- **Amendment (2026-12-26):** OD-045 Part 2 is decided by D-238.
- **Amendment (2026-12-26, OD-047 Part 1):** the missed deadline of a restricted organizer is decided by D-240.
- **Amendment (2026-12-26, OD-047 Part 3):** the deadlines of the restricted signer are unchanged; D-242 pauses only those of unrestricted participants.

#### D-238 — Organizer identity verification revocation

- **Decision:**
  1. Published opportunities are suspended immediately on revocation of the organizer's identity verification.
  2. If the restriction remains at the scheduled start, the opportunity is cancelled without rescheduling. If authorized clearance occurs before the scheduled start, it proceeds under its original schedule.
  3. Active competitions are frozen immediately: no new offers, amendments, automatic bidding, winner selection or allocation finalization.
  4. Existing offers, rankings, quantities, prices and historical records are preserved.
  5. Final disposition requires authorized administrative review. A frozen competition is never resumed automatically.
  6. Offer prices, quantities, scores and rankings are not modified at discretion.
  7. Existing valid contracts are preserved without automatic cancellation.
  8. Participants are not penalized for disruption caused by the organizer's identity restriction.
  9. Affected users are notified; all actions and reasons are recorded in the Audit Log.
- **Scope:** identity verification revocation, not ordinary passport expiry.
- **Open:** nothing further on review and resumption (decided by D-243). No rule is to be assumed.
- **Amendment (2026-12-26, OD-047 Part 1):** unsigned contracts of a restricted organizer are decided by D-240; the other open points here stay.
- **Amendment (2026-12-26, OD-047 Part 2):** the publication quota and organizer consequences of a cancellation are decided by D-241.
- **Amendment (2026-12-26, OD-047 Part 3):** deadlines during the freeze are decided by D-242; the competition end is not extended.
- **Amendment (2026-12-26, OD-047 Part 4):** resumption and final disposition of a frozen competition are decided by D-243.

#### D-240 — Organizer identity invalidity during contract signing

- **Decision:**
  1. Contract signing by the organizer is blocked upon passport expiry or identity verification revocation.
  2. Original signature deadlines are preserved without automatic extension.
  3. When a deadline expires, the unsigned contract is referred to authorized administrative review for passport expiry, or to legal review for identity revocation.
  4. Unsigned contracts are not cancelled automatically.
  5. No organizer penalty applies solely for passport expiry. Consequences of revocation depend on the authorized review outcome.
  6. Winning participants are not penalized for the organizer's identity restriction.
  7. Existing valid contracts are preserved without automatic invalidation.
  8. Affected parties are notified and all actions are recorded in the Audit Log.
- **Open:** what a review may decide about the unsigned contract, and the position of the winning participant's allocation and obligations while it is pending; whether the ordinary missed-deadline rule applies to a winner who also has not signed; what applies when the restriction is lifted too late to sign in time; how a remainder waiting for this review relates to its approved schedule (D-236). No rule is to be assumed.
- **Amendment (2026-12-26, OD-047 Part 2):** quota and organizer consequences are decided by D-241.

#### D-242 — Deadline preservation during a competition freeze

- **Decision:**
  1. The original competition end time is preserved without extension.
  2. New offers, offer amendments and automatic bidding are blocked during the freeze.
  3. Affected allocation acceptance, reserve response and contract signature deadlines of unrestricted participants are paused.
  4. The exact remaining time is recorded when each affected deadline is paused.
  5. After authorized clearance, eligible deadlines resume with their preserved remaining time.
  6. Unrelated activities and deadlines are not paused.
  7. Participants are not penalized for the organizer's identity restriction.
  8. Preserved deadlines cannot be modified at administrative discretion.
  9. Affected users are notified; freeze, clearance and deadline calculations are audited.
- **Scope:** an explicit exception for affected commercial deadlines, not an extension of the competition. It is the only exception to D-236 item 46, which concerns Maintenance.
- **Technical note (MasterAgent):** a notice to participants states that the platform has paused the competition and names neither the organizer nor the identity problem before disclosure (D-017).
- **Open:** what happens to a paused deadline when no clearance follows (cancellation or a final review outcome); whether items 3 to 5 also apply to an organizer restriction that arises during signing, when no competition is frozen (D-240); whether the organizer has a signature deadline of its own, how long and from when (none is defined today, D-038, while D-240 acts on its expiry); whether the fee payment deadline of a participant who has signed is paused (D-033). No rule is to be assumed.
- **Amendment (2026-12-26, OD-047 Part 4):** if the original end passes, the frozen competition is cancelled without winners (D-243).

#### D-243 — Resumption and disposition of a frozen competition

- **Decision:**
  1. A frozen competition resumes only after valid identity clearance and explicit authorized approval, before its original end time.
  2. It is never resumed or extended automatically.
  3. If the original end time has passed, the frozen competition is cancelled without selecting winners.
  4. Results are not finalized using offers preserved at the freeze.
  5. Offer prices, quantities and rankings are never changed at discretion.
  6. Affected participants are not penalized.
  7. Organizer consequences and quota restoration follow D-241.
  8. Existing valid contracts are preserved, affected users are notified and all actions are audited.
- **Open:** which permission gives the explicit authorized approval to resume (no new permission or grant is approved); what happens to deadlines paused under D-242 when the competition is cancelled. No rule is to be assumed.
