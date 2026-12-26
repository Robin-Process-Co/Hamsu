# Admin Panel and System Configuration

Decision D-236 items 40 to 48 (approved, not yet implemented): planned disruptive Maintenance needs an expected start and end and is blocked while it conflicts with competitions, reservations or commercial deadlines.

## Source, scope, and ownership

- **Primary business source:** `Final v4.9.docx`, particularly the retrieved administrative and configuration provisions on pages 5, 7, 12, and 13.
- **Canonical baseline:** `Docs v2.0.zip/admin-panel.md`, the archive-derived 128-line representation.
- **Supporting sources:** Canonical module documents identified in the evidence section.

The Admin Panel provides the management interfaces for platform configuration, administrative review, operational supervision, and authorized interventions.

**Decision D-054 — Deployment and access separation:** The Admin Panel is **separate from the main application**, uses a **separate domain**, and uses a **separate database**. Users and services operating through the main application have **no access path** to the Admin Panel. Architecture and security enforcement details are owned by `architecture.md` Section 8.5; this document owns the administrative capabilities on that isolated surface.

**Decision D-055 — Separate Admin Panel IdP:** Admin Panel login uses a **separate identity provider / authentication service**, not the main application’s Keycloak deployment. Main-app tokens/sessions are not valid for Admin Panel access.

**Decision D-056 — Forbidden dual trading/admin identity:** Do not provision Admin Panel IdP accounts for natural persons who hold an active main-app organizer or participant identity, and do not provision main-app trading identities for persons who hold Admin Panel IdP accounts. Enforce mutual exclusion in administrative user provisioning.

**Decision D-057 — Config drafts vs runtime publish:** The Admin DB holds admin auth/IdP state, panel-specific audit logs, and configuration **drafts/approvals** only. Main-app services never connect to the Admin DB. Approved configuration (tariffs, FX policies, system parameters, etc.) is **published one-way** into the main platform configuration store for runtime consumption. The panel must support explicit approve/publish of configuration versions rather than treating drafts as live runtime settings.

**Decision D-103 — Runtime store:** The main platform configuration store is **`config-service` / `PG-config`**. Publish calls that service; other main-plane services must not treat Admin drafts as live settings or create a second configuration SoR in each consumer database.

**Decision D-104 — Runtime consumption:** Main-plane services read published configuration via `config-service` API and event-derived local read models; `PG-config` remains authoritative.

**Decision D-058 / D-059 / D-060 — One-way Admin → main access, service-mediated writes, Admin IdP command auth:** The Admin Panel may use **direct, controlled read access** to main platform databases for operational supervision. The main application has **no access or network path** to the Admin DB (one-way administrative → operational plane). All operational **writes** must go through main-platform **admin command APIs / domain services** (state machines, RBAC, audit) — **no raw business-table mutations**. Those APIs authenticate the **operator’s Admin IdP token** (plus Admin service client as designed); main-app Keycloak tokens are rejected. Final KYC approve/reject follows Decision **D-141**: the Admin backend checks `kyc:decide`, then calls identity with the Admin IdP client `hamsu-admin-kyc-command`. Architecture owns the boundary; this document owns the supervision capabilities exercised across it.

This document owns administrative capabilities, configuration interfaces, and the administrative defaults explicitly identified below. It does not redefine the business rules exposed through those interfaces.

Related documents retain authority over their executable rules:

- `rbac.md`: permissions, access grants, and separation of duties.
- `opportunity-publishing.md`: publication, approval, editing, and cancellation workflows.
- `kyc-eligibility.md`: verification requirements, representative authority, eligibility, and behavioral restrictions.
- `fx-rate-policy.md`: rate collection, selection, validity, rounding, fallback, and corrections.
- `fees-invoices-payment.md`: tariffs, invoices, receipt verification, payment confirmation, and debt.
- `commitment-contract-tracking.md`: commitments, signatures, disclosure prerequisites, and external contract tracking.
- `notifications.md`: communication policy, recipient eligibility, templates, channels, and dispatch behavior.
- `audit-log.md`: audit content, integrity, retention, visibility, and exports.
- `architecture.md`: service boundaries, persistence, transport, and infrastructure controls.

An available screen, configuration field, or administrative role label does not independently authorize an action.

## 1. Configuration principles and boundaries

Platform operational parameters, thresholds, durations, and approval rules are managed through versioned configuration rather than embedded as application constants.

The panel exposes parameters permitted by the governing business policy. Configurability does not make every rule optional, permit changes to locked opportunity conditions, or allow an administrator to redefine authorization and audit guarantees through ordinary settings.

Decision D-138 proposes a later Main-user policy editor. It is not a live screen. Configured, effective, unavailable, and locked states must stay distinct, and a restrictive state shows its reason. Validation must refuse publication of a cell that [access-policy-management.md](access-policy-management.md) §5 blocks or that §10 still marks proposed. Simulation must not impersonate a user or publish a policy. Editing, approval, publication, and inspection of effective access are separate authorities. No permission key is created here.

Decision D-139 places Finnotech credential administration at System Configuration → External Services → Finnotech, route `/system/external-services/finnotech`, under `finnotech:manage`. Per the D-139 amendment of 2026-12-21, the screen stores the Finnotech bundle (client ID, write-only client secret, access and refresh tokens, caller national ID, environment, SMS sender and template, service toggles) in Vault KV v2 with check-and-set, through the `finnotech-admin` AppRole. `identity-service` reads the same entry through `finnotech-identity` and has no other credential source. Its sections are connection details, token management, service status, SMS settings and change history (versions with changed field names, rollback, and audit rows for `audit:view` holders). A Vault failure fails closed. The screen does not publish an access-policy matrix, approve KYC, or enable a live provider call. The Proposed verification-provider route `/identity/config/providers` is not a second operational destination for that credential screen.

Decisions D-153 and D-154 place operational configuration at System Configuration → Operational configuration, route `/system/configuration`, shown only to an operator holding `config:view`. The screen has five sections: settings by category with their published values; drafts with change comparison, approval and publication; published versions with their changes, authors and approvers; the configuration audit history; and consumer synchronization status. Drafts need `config:manage`, decisions `config:approve`, publication `config:publish`; none is held by default. An author cannot decide on their own draft (Decision D-193 replaces this by a workflow and lets the Super Admin act alone; not implemented, `rbac.md` §12.2), an edit voids an approval, and a published version is never edited or deleted: restoring a value is a new draft, approval and publication. A setting whose value has no approved decision is shown as awaiting an owner decision and cannot be drafted. **Decision D-160:** the screen is Persian only and right to left, like the rest of the Admin Panel; identifiers and Latin values are shown in left-to-right runs, and the English texts are kept only as a resource. Each published version shows, per change, the original author, every later editor, the approver with the approved revision and time, and the full action history of its draft. **Decisions D-158 and D-159:** no setting awaits an owner decision; the Tiered tariff window and schedule are edited here (tiers with an upper volume bound in IRR and a rate, last tier unbounded) and carry no pre-filled value.

Rank calculation, winner allocation, and reserve selection belong to the `system` engine. An administrative intervention requires explicit workflow authorization, a recorded justification, and audit tracing. The panel does not establish a general right to assign ranks or winners manually.

Pilot values and appendix examples are configuration inputs only where adopted by the relevant rule owner. They do not become production defaults merely because they appear in an example.

The baseline requires versioned parameters and version-controlled fee rules. Draft vs publish into `config-service` / `PG-config` follows Decisions D-057 / D-103 / D-104. **Decision D-069:** when an opportunity enters `Active`, mutable published opportunity parameters lock and the then-effective configuration version is bound; publishing a new global configuration version does **not**, by itself, rewrite an active opportunity’s locked parameters. Complete draft-activation UX, effective-dating edge cases, **rollback**, and **concurrent publish** procedures are not fully specified by D-069 and remain open where not settled elsewhere.

## 2. Roles and administrative workspaces

The panel presents capabilities according to explicit RBAC permissions. Unspecified permissions are denied.

### `super_admin`

The baseline assigns broad platform governance, global configuration, administrative account management, custom-role creation, and authorized emergency interventions to `super_admin`.

This description must be implemented together with separation of duties and the restrictions of each business workflow. Broad module access does not remove independent approval requirements or authorize changes to locked competition conditions.

**Super Admin user stories:** Maintained in [`user-stories/super-admin.md`](user-stories/super-admin.md). **Decision D-130** documents **Initial Super Admin Bootstrap and Authentication**. **Decision D-131** documents **server-operated recovery** of the existing singleton account (not create/promote/delete-recreate). Other Admin / Super Admin operational scenarios remain **incomplete** and must not be invented here. Completing bootstrap/recovery docs does not mark this Admin Panel specification or its full capability catalog as implemented.

### `approver`

Provide an assigned publication-review workspace for approval or rejection under the configured approval path.

The panel baseline also mentions assigned verification queues. The exact authority to decide identity-verification cases must follow the eligibility workflow and explicit permissions; publication approval alone does not establish KYC approval authority.

The canonical administrative default is **one approver**, configurable through the panel. This is a default, not a fixed approver count for every opportunity (Decision D-218). The count, roles and stages are Super Admin configuration (D-200).

Organizers cannot approve their own opportunities (Decision D-018). Holding an additional approver or admin role on the same account does not create a self-approval exception. Approval routing and any automatic approval follow the publication workflow owner.

### `finance`

Provide authorized workspaces for receipt reconciliation, payment confirmation or rejection, tariff management, financial records, and applicable FX administration.

Under Decision D-005, `finance` holds the final payment-evidence confirmation permission. Confirmation actions in this workspace remain subject to `rbac.md` Section 6.8 and must not allow organizers or participants to confirm their own payments.

The baseline and RBAC evidence also place electronic-signature integration configuration within the finance capability description. This is integration administration, not authority to sign for a counterparty.

Financial verification remains separate from publication approval and general platform management. Finance access does not include unrestricted personal identity-document access.

### `executive_bi`

Provide read-only access to approved aggregate reports, platform performance indicators, and analytical dashboards.

This role does not receive personal identity-document access or audit-log access merely because a dashboard is available.

### `operator`

Provide operational verification queues, missing-document requests, initial eligibility checks, support communications, and authorized workflow updates.

Final approval authority is not implied by queue access. It requires a separate explicit grant under the relevant workflow.

### `chat_support` / `ticket_system`

Provide user inquiries, support tickets, and authorized operational messaging.

The baseline excludes unrestricted personal identity-document access, pre-closing bid amounts, and administrative override tools from this workspace.

These names appear as support-role or component labels in the sources. They do not establish a complete permission model or a separate ticketing product specification.

### `custom_role_creation`

Provide the custom-role management component operated by `super_admin`, using granular permissions and default deny. **Decisions D-189, D-190:** only the Super Admin manages roles; roles are configured without a code change, an operator can hold several, and the effect is shown before it is saved. The model is `rbac.md` §12.1. It is not implemented yet.

Under Decision D-005, this component must be able to grant or revoke the final payment-evidence confirmation permission on custom roles. Built-in holders of that permission are `super_admin` and `finance`. Screen access alone does not grant confirmation without the permission.

The sources do not provide a complete atomic permission catalog beyond the Decision D-005 confirmation permission semantics owned by `rbac.md`. Do not invent additional unrelated permission identifiers for other screens described in this document.

## 3. Users, KYC, and representative management

Provide management of users, companies, authorized representatives, verification submissions, and permitted account restrictions or reactivation.

**Decision D-142 — read-only users and companies directory:** The Admin Panel exposes `/identity/parties` and the read-only detail routes `/identity/parties/users/{userAccountId}` and `/identity/parties/organizations/{organizationId}`. Users require `identity:users:view`. Organizations require `identity:organizations:view`. The user permission covers every existing `user_account` category, including legal-entity operators. An operator account is not an organization, verified representative, or established authority. Reads use D-058 controlled Identity-database access through the Admin backend. The directory does not write identity tables, export records, or perform restriction, email-replace, deactivation, KYC decide, or hard-delete. D-138 remains inactive. Mutation permissions remain unresolved.

Align with `user-registration-authentication.md` for main-platform support operations:

- Foreign (non-Iranian) identity and mobile review queues with **separate** decisions; no blanket video/Iranian-mobile requirement.
- Authorized **email replacement** on the same account after identity re-verification, security review, uniqueness, and new-email verification.
- **Incomplete-registration deactivation** only when identity incomplete and no obligations/contracts/financial history; invalidate sessions/tokens/codes; retain audit; identifier-conflict checks. **Repository status:** the operation remains **unavailable** until every §10 eligibility integration and the D-124 Permission Catalog key can be enforced; missing evidence is not treated as “no history.” Do not substitute `super_admin` or an invented permission. Admin operator user scenarios remain **unwritten** and are not invented in UI or APIs.
- Finnotech selected for applicable KYC/KYB; panel must not imply every Finnotech catalog operation is enabled.

The administrative interface supports:

- Document checklists for natural persons, legal entities, and foreign users.
- Verification and authority-review queues.
- Approval, rejection, and requests for missing information where authorized.
- Authorized representative-change review.
- Verification SLA monitoring and escalation tracking.
- Access to decision history and required reasons.

**Decision D-141 — final KYC approve/reject only:** The Admin backend checks the operator’s current `kyc:decide` grant (D-076) on every final decision. A visible button, a browser header, or a stale claim is not enough. Denial and an unreachable permission check are different failures. Neither sends a command, and the case stays unchanged. If the permission query fails while the Admin session row itself is valid, the session gate still treats the operator as signed in so the decide route can report unavailability rather than a missing session. An authorized command goes to `POST /internal/identity/kyc/final-decision` with the Vault-backed Admin IdP client `hamsu-admin-kyc-command`. The operator id on that command comes from the Admin session. The panel does not write identity business tables (D-059).

**Decision D-161 (2026-12-24):** Admin command calls carry the calling service's own client token and a verifiable token of the acting operator. A service takes the operator from that token, never from a stated id, and audits both. Until implemented, the D-141 statement "the operator id comes from the Admin session" describes a stated id that does not yet meet D-161.

**Decision D-162 (2026-12-24):** Suspending an operator stops its new actions and revokes its sessions. An approval it gave while valid stays valid. Publication needs an active, authenticated operator with the effective publication permission. Any edit voids an approval for the modified revision. No automatic or ad-hoc invalidation of approvals exists.
Amended 2026-12-24: offboarding follows the same rule.

**Decision D-164 (2026-12-24):** The approved architecture replaces the master-realm credential in the Admin application with these clients:
- a singleton-only setup client
- a read-only reconciliation client that proves exactly one `super_admin`
- an FGAP-limited provisioner

The Admin application offers no operator deletion. The provisioner's residual deletion capability is to be covered by admin events, reconciliation and an alert marker.

Status: not deployed. The Admin application holds the master-realm credential until phase P1 is deployed. The provisioner does not exist yet, and the residual risks are not accepted (`proposals/admin-operator-lifecycle.md` §15.10, §15.13).

**Decision D-165 (2026-12-24):** The approved architecture for enforcing D-056 uses:
- single-key claims
- a non-exportable Vault Transit HMAC
- server-side recording of the singleton's identifiers

Claims are kept after offboarding. An ordinary Main account is not a trading identity. The Super Admin may not trade in any role or through another account (amendment of 2026-12-24). Operator creation follows `D056_UNDETERMINED` (`proposals/admin-operator-lifecycle.md` §15.6).

Status: not implemented. D-056 is not enforced in code until phase P5, and the point where the trading flow checks it is not approved.

The eligibility document determines document requirements, representative authority, review conditions, and the consequences of a decision.

The primary source includes special foreign-document pathways for the pilot. The inspected evidence does not establish a complete provider-selection, official-source lookup, manual-review fallback, or escalation protocol for those pathways.

SLA monitoring is a required capability; a numeric SLA, clock-start event, pause rule, or escalation recipient is not established by that capability alone.

The panel must not treat KYC as an unrestricted enable/disable switch. No general authority to waive mandatory verification requirements is established by the verified baseline.

**Decision D-053:** Do not activate an automated score-band restriction-tier engine, comprehensive scoring system, or customer club/loyalty program in MVP. MVP account controls are unpaid-debt bars (D-017), organizer `Under Review` (D-049), −1 cancel ledger records (D-050), and manual admin account management/restriction under existing permissions. Do not expose live MVP configuration that turns on deferred score-band tiers.

## 4. Product catalog, opportunity forms, and publication

### Catalog and form administration

Provide management of product categories, technical characteristics, measurement units, opportunity templates, mandatory fields, validation rules, and supported attribute schemas.

These interfaces configure the product model within approved policy. They do not authorize changing an active opportunity's competitive conditions through a catalog or template update.

**Decisions D-146, D-147, D-148 (2026-12-23):** the catalog is managed here as categories (hierarchical), products and grades, units, packaging types, delivery bases, and one versioned specification template per category (attributes and document requirements). A published template version is immutable; an edit is a new draft version that takes effect on publication. A template change never propagates to an opportunity that was already submitted or published: each keeps the version bound at its submission. Reviewers see the bound specification and review each attached document for identifying content before approving publication. Every catalog change is audited with before and after values.

**Decisions D-149, D-150 (2026-12-23):** the catalog screens are gated by `catalog:view`, editing by `catalog:manage`, template publication by `catalog:publish`, and document review by `opportunity_document:review`. The keys are grant-only; no role holds them by default. An operator who created or edited a draft template version cannot publish it; the screen says so and the service refuses.

Catalog screens call internal commands of `opportunity-service` (`catalog.read`, `catalog.manage`, `catalog.publish_template`, `document.review`), each checked against its D-149 key by the Admin API and again by the service. The Admin sidebar lists the catalog under "بازار و کاتالوگ" only for an operator who holds `catalog:view`. The opportunity review queue and competition monitoring have no sidebar entry while their keys are **OPEN** (D-124); they stay reachable only by address and refuse every caller until the owner records the keys.

### Publication and approval oversight

Provide opportunity supervision, draft validation, assigned review queues, approval-path configuration, and visibility into applicable opportunity statuses.

Approver count, assigned roles, routing, and any automatic-approval conditions are configurable. The publication owner determines valid transitions and whether a configured automatic path may execute.

The configurable one-approver default does not supply missing automatic-approval criteria.

**Organizer daily publication limit (Decisions D-020 / D-051):** The panel exposes a versioned configuration for how many opportunities an individual organizer may publish per platform calendar day. There is no hard-coded per-opportunity resubmission cap after rejection; throughput is governed by this daily limit. **Documented default: 5 opportunities per platform calendar day** (Admin-overridable). System-created Automatic Extension remainder publications (Decision D-010) do not consume an organizer’s daily quota.

**Minimum start lead time (Decisions D-022 / D-052):** The panel exposes a versioned configuration for the minimum lead time `X` hours between draft submission (`Draft` → `Pending approval`) and the scheduled competition start. `X` may be set globally or per category. **Documented default: `X = 4` hours** (Admin-overridable). At publication approval, if the scheduled start is in the past or within the prohibited lead window relative to that submission anchor, the publish/approval transition is blocked until the organizer corrects the start. System-created Automatic Extension remainder opportunities remain under Decision D-010 and are not governed by this organizer lead-time rule.

### Approver reminders

The baseline specifies a **one-hour timeout reminder for approvers and `super_admin`**. The panel exposes its timer configuration through the communication framework.

**Decision D-021:** This is a reminder only. Elapsed review time does not impose a hard approver response deadline and does not auto-approve, auto-reject, escalate by state change, or otherwise alter the opportunity. The opportunity remains in `Pending approval` until an authorized human (or configured auto-approve path independent of this timer) acts.

The starting event for that hour, repetition policy for further reminders, and handling of reassignment remain operational configuration details. They must not be used to invent a deadline outcome.

This administrative reminder is not a payment deadline, signature deadline, delivery SLA, or general retry interval.

### Cancellation

Provide cancellation workflows that require a recorded reason and notify affected participants under the publication and communication rules.

**Decision D-024:**
- Support organizer free cancel/edit in `Draft` with zero penalty.
- Support organizer **direct self-cancellation** in `Published` / `Active` (with or without valid offers), applying a negative penalty score (**Decision D-050 documented default −1 point** per cancel, Admin-overridable), immediate notices to all participating actors, and increment of the organizer’s post-publication self-cancel count.
- Expose a versioned configuration for threshold `X` (cumulative count of organizer direct post-publication self-cancellations). When the count reaches `X`, automatically place the organizer account in **`Under Review`**, blocking creation and publishing of new opportunities until cleared under Decision D-079. **Decision D-049 documented default: `X = 3`** (Admin-overridable).
- Provide a clearance workspace for `Under Review` organizer accounts requiring `organizer:clear_under_review` (day-one default: `super_admin`), mandatory justification, and Audit Log recording. Clearance does not auto-reset the cumulative self-cancel counter.
- Provide a separate counter-reset action requiring `organizer:reset_self_cancel_count` (Decision D-081; day-one exclusive: `super_admin`), mandatory justification, and audit event `organizer.counter_reset`. Reset does not clear `Under Review`.
- Admin/`opportunity:cancel` paths remain available for authorized roles; those admin cancellations do not increment the organizer’s D-024 self-cancel count.

The baseline identifies `opportunity:cancel` as a cancellation permission for designated authorized roles, alongside `super_admin`.

A cancel button must invoke the authorized business transition; it must not hard-delete the opportunity or independently reset payment, commitment, allocation, or contract records.

## 5. Competition parameters and parameter locking

Provide configuration interfaces for the competition parameters supported by the governing product policy, including:

- Competition duration and bidding windows.
- **Minimum start lead time `X` hours (Decisions D-022 / D-052):** global or per-category; documented default **4 hours**; blocks approval when start is past or inside the prohibited lead window from draft submission.
- Price steps and applicable competition conditions.
- **Competition-time extensions (Decisions D-023 / D-025):** **not utilized.** Decision D-025 supersedes Admin Panel enablement of bidding-deadline extensions. The panel must not offer a path that enables competition-time extensions. Automatic Extension for remaining quantity (Decisions D-008–D-010) remains the supported post-allocation remainder option and is configured separately.
- Minimum participation and allocation conditions.
- Applicable winner limits.
- Permitted withdrawal deadlines.
- **Reserve invitation (Decision D-039):** global platform policy of **automatic successive** next-ranked invitation after provisional reservation release/expiry. Not a per-opportunity creation setting. Do not expose per-opportunity blocked or human-approval invitation modes for MVP (D-007 superseded).
- **Automatic Extension for remaining quantity (Decisions D-008 / D-009 / D-010 / `تمدید خودکار`):** organizer-enabled option when creating an opportunity. When enabled, remaining quantity not taken by subsequent eligible participants or reserves causes the system to publish one new opportunity exclusively for that remaining quantity, inheriting the same product terms, rules, and policies, at most once for that remainder chain. That remainder opportunity is created directly in `Published` without a separate human approval cycle (Decision D-010), because Automatic Extension was already approved on the parent publication. When disabled, that remainder closes under the standard remainder rules.

The sources do not establish one universal value for these fields. Under Decisions D-023 / D-025, competition-time extensions are not utilized and must not be re-enabled through panel defaults (including any two-minute example). Reserve invitation follows Decision D-039 global automatic successive policy. No default Automatic Extension value is invented beyond the organizer's explicit enable/disable choice at creation.

**Decision D-069 (current):** Core mutable competition/opportunity parameters lock when the opportunity enters `Active` (competition start). The publication and competition owners still determine the exact field lists, but the **lock trigger** is `Active`, not the first valid bid.

**Historical (superseded):** Baseline language that locked core parameters “upon the first valid bid” is superseded by D-069.

Global configuration changes must not be treated as permission to rewrite an existing opportunity's locked terms. Publishing a new global configuration version does not, by itself, modify an `Active` opportunity’s bound parameters (D-069).

Post-lock exceptional amendment: a source discrepancy remains between “permanent locking” language and primary text mentioning an official, reasoned process for changing fundamental conditions. The permitted exceptions and their effects are **not** settled by D-069 alone. This document does not create a post-lock editing workflow from that wording.

## 6. FX and financial administration

### FX configuration

Expose the configuration owned by `fx-rate-policy.md`, including:

- **Decision D-036 — Transaction-currency allowlist:** maintain the active allowlist of organizer-selectable opportunity transaction currencies; the allowlist **must always include at least `IRR`**.
- **Decision D-036 — External FX API integration:** configure API integration to external FX rate sources/providers for fetching conversion rates used in fee FX governance.
- **Decision D-036 / D-037 — Aggregation:** select the operational aggregation rule across reporting sources — **Average**, **Minimum**, or **Maximum**. Documented MVP default is **Average** (arithmetic mean across available and responsive feeds); authorized administrators may switch to Minimum or Maximum at any time.
- **Decision D-036 / D-078 — Fallback / floor rate:** configure per-currency (pair) fallback/floor rates. **Documented day-one baseline:** **3,000,000 IRR**. When feeds are connected, fallback auto-updates to the arithmetic mean of active sources unless **`lock_rate` / `is_pinned`** is checked (pinned value suspends auto-update until unpinned). Hold resolution uses `fx:resolve_hold` (`super_admin` under D-078) without rewriting competition-end timestamps.
- **Decision D-093 — Validity thresholds:** expose Admin-overridable **maximum valid rate age** (documented default **15 minutes**) and **maximum relative source discrepancy** (documented default **1.0%**). Violations invalidate automated fee fixation and trigger hold/fallback/alert workflows.
- Collection frequency, maximum valid rate age, and inter-source discrepancy thresholds where applicable (numeric values not invented here).
- **Decision D-035:** Platform-fee invoice lines settle as **whole IRR** using **round half up** once on the final fee amount per party per allocation; intermediate FX/fee math stays full precision. The panel must not offer an MVP override that reintroduces intermediate rounding or fractional-Rial fee invoice lines.
- Authorized correction workflows (Decision D-034: non-retroactive).

The FX owner determines when each method or fallback applies. The presence of multiple options does not establish a default selection for items still open under `fx-rate-policy.md` Section 10.

Under Decisions D-016 and D-036, FX rate governance used for platform-fee conversion to `IRR` is centrally administered. Organizers may select the opportunity transaction currency only from the active Admin allowlist (always including `IRR`) but cannot alter FX source APIs, aggregation (Average/Min/Max), fallback/floor rates, or Decision D-035 fee rounding.

The panel exposes the authorized correction process rather than unrestricted editing of a locked historical rate. Original records, approvals, reasons, and audit entries follow the FX and audit owners. **Decision D-034:** Corrections must not rewrite existing fee invoices or volume ledgers; they apply only where fee FX has not yet been fixed for calculation/invoice generation.

### Tariffs and fee configuration

Provide version-controlled fee-rule administration under **Decision D-027**:

- **Global model switch:** select the active platform-wide model — `Fixed` or `Tiered`. The selection applies uniformly across the entire platform once defined; it is not per-opportunity. **Decision D-048 documented go-live default: `Fixed`.** Admin may switch to `Tiered` at any time.
- **Fixed model (Decision D-042):** configure the single global **Fixed percentage** of allocation fee basis (IRR-converted when required). **Decision D-040:** that same percentage applies to both organizer and participant sides. **Decision D-046 documented default: 1.0%** (Admin-overridable).
- **Decision D-044:** Do not expose MVP fee-engine controls for min/max caps, discounts, exemptions, tax lines, or late charges.
- **Tiered model:** configure rolling evaluation window `X` and volume tier boundaries with fee percentage/multiplier per tier. **Decision D-041:** one shared Tiered schedule for both sides. **Decision D-043:** ordinary bands `(min, max]`; base `[0, max_1]`; final `(min_n, ∞)`. **Decision D-046 / D-047 documented defaults:** `X` = **30 calendar days**; brackets **`[0, 5B]`**, **`(5B, 15B]`**, **`(15B, 50B]`**, **`(50B, ∞)`** IRR (B = 1,000,000,000); tier rates **1.0% / 0.8% / 0.6% / 0.4%**. All are Admin-overridable before or after go-live. **Decisions D-166, D-170:** the window is counted in complete `Asia/Tehran` calendar days; the screen offers the owner's defaults (30 days and the four-tier IRR schedule) as a documented value that fills a draft, which still needs approval by another operator and publication.
- **Volume ledger (Decision D-028):** volume is tracked per party in `IRR` (FX-normalized). An allocation amount is included only after the parent opportunity is `Closed, allocated` **and** that party’s fee for that allocation is fully settled. Organizer and participant ledgers are independent. The panel may expose authorized volume/tier inspection views without inventing numeric thresholds.
- **Tier snapshot (Decision D-029):** invoicing under Tiered uses prior settled volume only; the allocation being invoiced does not affect its own tier. Party-facing dashboards must show the party’s current fee tier.

The fee owner (`fees-invoices-payment.md`) defines calculation semantics, liable parties, and financial timing. This panel exposes and versions the Decision D-027 / D-028 parameters; it does not invent defaults for `X`, boundaries, or rates.

No fee percentage, invoice deadline, or numeric formula default is introduced here.

### Receipt verification and financial records

Provide review and decision queues for bank-transfer receipts, reconciliation information, and independent payment statuses.

Online payment gateways are disabled in MVP under the canonical baseline. Receipt upload alone does not confirm payment; confirmation requires an actor who holds the Decision D-005 confirmation permission under `rbac.md` Section 6.8. Participants and organizers cannot confirm their own payments.

The panel may display related invoices, fee records, and settlement statuses without collapsing their independent lifecycles.

**Decision D-026:** Prepayment, deposits, and guarantee-deposit collection are **out of MVP**. The panel must not expose live configuration that collects advance prepayments or participation deposits in MVP. Historical baseline mentions of guarantee-deposit reconciliation do not authorize an MVP deposit workflow.

**Decision D-031:** Do not expose a platform-executed refund workflow in MVP. Offline Finance handling of excess/erroneous bank transfers may be reflected only as optional manual audit notes; the `Refunded` label must not drive automated debt or eligibility clearance.

Partial-payment recording follows Decision D-030. **Decision D-032:** No debt-waiver / write-off path in MVP. Debt clears only via full settlement confirmation (Decision D-005). Pre-confirmation correction of obvious invoice calculation errors is allowed with recorded reason and audit; it is not a post-confirmation waiver.

**Decision D-033:** Expose the post-signature platform-fee payment deadline duration, configurable **globally or per category**. Documented default is **3 calendar days (72 hours)** from each party’s valid commitment signing. Authorized administrators must confirm or set this before go-live. The value drives reminders, overdue display, and operational follow-ups; it does not waive debt.

## 7. Signatures, contracts, and exception handling

Provide authorized administration of electronic-signature providers, commitment templates, applicable wording, provider parameters, and commitment deadlines under the commitment owner.

**Decision D-045:** Configure the live MVP signature-provider integration (API/webhook endpoints, credentials, and parameters). Provider brand is configuration, not a hard-coded product constant. Valid signature completion requires provider completed/signed success plus stored evidence id per `commitment-contract-tracking.md`. Do not expose an MVP path that marks commitments signed without that provider evidence.

**Decision D-038:** Expose separately:
- **Initial selected-party response deadline** — documented default **24 hours** from selection notification; configurable globally or per category.
- **Signature completion deadline** — documented default **24 hours** after the selected party’s acceptance/confirmation; configurable globally or per category.

On expiry of either applicable window, reservation release and next-reserve invitation follow `commitment-contract-tracking.md` and Decision D-039.

The primary source mentions fixed or rotational provider arrangements. Provider-selection mechanics, outage handling, callbacks, retry rules, and a complete integration contract remain unspecified.

The platform commitment and the external buyer-seller contract are distinct records. Administrative tracking of an external contract does not establish platform authority over its performance or disputes.

Provide exception and dispute-handling workspaces only for the actions defined by the governing workflows. The baseline's reference to dispute resolution does not establish an arbitration procedure, adjudication power, response deadline, or authority to reverse financial and contractual outcomes.

Critical interventions require the applicable authorization, justification, and audit evidence. The baseline refers to dual control or authorized administrative sign-off, but it does not define a universal two-person approval process. Workflow-specific approval requirements remain authoritative.

## 8. Communications, reporting, and audit interfaces

### Communications

Provide authorized configuration and monitoring interfaces for SMS, email, and in-app messaging, gateway credentials, templates, and dispatch triggers.

Expose additional configuration required by `notifications.md`, including channel mappings, retries, delivery monitoring, quiet hours, template versions, variables, and languages. **Decision D-094:** documented defaults for retries are max **5** attempts and overall TTL **24 hours** (Admin-overridable), under Decision D-077 behavior. **Decision D-095:** critical classes default to **in-app + email**; SMS off by default and Admin-enableable per template/class.

Recipient eligibility, subscription independence of essential messages, and identity masking remain with the notification policy. Administrative configurability does not authorize bypassing those rules.

User preferences, unsubscribe behavior, mandatory channel failover, and additional gateway guarantees are not established by these interfaces.

Under Decision D-091, truncated notification baseline fragments are excised and non-blocking; they supply no additional administrative powers.

#### Owner-approved requirement — Admin Panel SMTP connection and credential management

**Decision D-128 — Owner requirement (formal Decision Log identifier):** Authorized administrators shall be able to manage outbound SMTP connection settings and replace SMTP credentials through the **separate Admin Panel** (Main PWA remains out of scope for this capability; Admin vs main isolation D-054–D-060 stands).

**Decision D-129 — Access assignment (supplement to D-128):**

- Day-one holder of the SMTP-management capability: built-in **`super_admin`**.
- Through the Admin Panel **permissions settings** page, `super_admin` may explicitly grant this capability to another authorized administrative user **without** assigning the full `super_admin` role.
- Distinguish: (1) permission to **manage SMTP settings / replace credentials**; (2) permission to **grant or revoke** that capability (role/permission administration—day-one `super_admin`). Holding (1) does not by itself grant (2).
- Other roles do not receive the capability automatically from titles or from template/support/other admin functions.
- Granting uses the established permissions / custom-role assignment model (`rbac.md` §12); no new per-user permission architecture is invented here.

**Security constraints (normative for any future implementation of this requirement):**

- Credential-management access requires an **explicit permission**. Generic administrator, operator, finance, or support access must **not** implicitly grant SMTP credential management. Communication-template administration does not imply gateway-credential access (`rbac.md`).
- Stored **passwords** must **not** be revealed through read APIs, UI responses, successful update responses, logs, audit payloads, or configuration history—including to `super_admin` and to delegated capability holders. Credential replacement is **write-only** for secret values. **Non-secret** connection settings may be displayed according to owning documentation; do not treat every connection field as write-only.
- Secret replacement is accepted only through a **protected, authenticated write** operation under that explicit permission.
- Actual secrets remain in the **approved secret store** selected under `architecture.md` §8.4 / D-122. Configuration drafts (`admin_config_draft`), publication events, and general configuration stores (`PG-config` / `published_config_entry`) must **not** become plaintext credential stores. Drafts may hold non-secret connection metadata and **secret references** only—never password values—once a reference model is decided.
- Audit records identify the actor, operation, time, and outcome for grants, revocations, settings changes, and credential replacement **without** recording secret values (`audit-log.md`).

**Permission Catalog key:** **`smtp:manage`** (`rbac.md` §15). Day-one holder `super_admin`; grantable per D-129. Not implied by `admin`, `operator`, finance, or support titles. Does **not** grant registration email delivery-report access (**D-133** / `registration_email_delivery:view`).

**Not settled by D-128 / D-129 (do not invent):** dual-control/approval for credential changes; connection field/TLS catalog beyond current runtime env names (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_FROM`); secret-reference shape in drafts/publish; safe connection test / controlled test-email behavior; failure handling and rollback. File-backed secret delivery under `architecture.md` §8.4 (`infra/secrets/smtp_password`) remains an approved bring-up store; **Vault-backed SMTP** (KV write from Admin + Agent-rendered `SMTP_PASSWORD_FILE` for identity-service) is the target path documented in `Docs/proposals/B-vault-secrets-design.md` and tracked as release blocker **[Hamsu#3](https://github.com/Robin-Process-Co/Hamsu/issues/3)**. Non-secret settings may be mirrored for mail services without storing passwords in Admin DB / `PG-config`.

**Acceptance gate (Vault SMTP — release blocker [#3](https://github.com/Robin-Process-Co/Hamsu/issues/3)):** Until Vault-backed SMTP is **deployed and verified** in the named development environment with **synthetic** credentials (Admin browser save, test sink delivery, rotation, restart, sealed/unreachable behavior), the Admin Panel must **disable SMTP credential submission** and show **“Secure SMTP storage is not ready.”** Readiness requires `SMTP_SECURE_STORAGE_READY=1` **plus** matching deployed revision and a reviewed evidence URL/path — a bare READY flag or arbitrary evidence text is insufficient (`admin/src/lib/vault-smtp.ts`). Opening the credential gate (host verify + enable-ready) is **not** the same as Admin UI synthetic save/test-email with controlled sink **receipt**; record that Admin workflow separately (`vault-smtp-admin-ui-verify-check.sh` → `dev-admin-ui-smtp-verify.md`). Transport acceptance ≠ confirmed receipt; neither is registration OTP proof. Real SMTP credentials must not be entered in chat, tickets, screenshots, or CI; enter them only through Admin after Admin UI synthetic verify. Vault image gate uses separate exception **`SE-132-VAULT`** ([#6](https://github.com/Robin-Process-Co/Hamsu/issues/6)), not the Keycloak exception. Host procedure: `infra/vault/lab/HOST_CHANGES_REQUIRING_AUTH.md` and `infra/scripts/vault-smtp-dev-*.sh`.

#### Owner-approved requirement — Registration verification-email delivery report

**Decision D-133 — Owner requirement (formal Decision Log identifier):** Authorized administrators may view a report of **registration verification-email delivery attempts** through the separate Admin Panel.

**Access assignment:**

- Day-one / initial holder: built-in **`super_admin`** only.
- Through the Admin Panel **permission-management** page, `super_admin` may explicitly grant catalog permission **`registration_email_delivery:view`** to other administrators without assigning full `super_admin`.
- **Session validation (Admin Panel):** Protected handlers resolve the principal only from the server-side `admin_auth_session` row keyed by the HttpOnly session cookie (UUID). Unknown, malformed, expired, and revoked sessions are rejected (**401**). Super Admin setup state is derived from `admin_super_admin_singleton` (password change + TOTP gates); incomplete setup yields **403** `SETUP_INCOMPLETE` on report/SMTP/grants APIs. Non-super-admin principals are checked against Admin IdP enablement (`findUserById`); disabled/missing IdP users cause session revocation and **401**. Username is never accepted from the client as proof of identity. Permission grants are re-resolved from Admin DB on each request (revocation applies to already-issued sessions). Main-app cookies are not Admin sessions.
- **Login TOTP challenge continuity (D-130):** After password verification, the Admin Panel issues a short-lived server-side challenge row (`admin_login_challenge`) and sets the HttpOnly host-only cookie `hamsu_admin_login_challenge` (`Path=/`, `SameSite=Lax`, `Secure` outside development, `Max-Age=300`). The password-success JSON also returns `challenge_id` so the browser login UI can resubmit the ticket on the TOTP POST (and on challenge inspect via `X-Hamsu-Login-Challenge`) if the cookie is dropped between steps. Cookie remains preferred when present. Challenge values, passwords, TOTP codes, and sealed ciphertext must never appear in logs. `/api/auth/me` runs only after a session cookie is created — not while a login challenge is pending. Challenges live in Admin Postgres (shared across replicas); they are consumed only on successful TOTP verification or explicit cancel.
- **Setup-route middleware session probe (D-130/D-131):** Edge middleware resolves setup/active state by calling `/api/auth/me` through an **in-container loopback origin** (`ADMIN_MIDDLEWARE_ORIGIN`, default `http://127.0.0.1:$PORT`). It must not hairpin that probe through the public HTTPS Admin hostname; a failed probe incorrectly returns users with a valid setup session to `/login`. After recovery/bootstrap login, the UI navigates from `setup_required` / `state` in the login JSON to `/setup/password` then `/setup/totp` before normal shell access.
- **Operator interactive login — BLOCKED / incomplete:** Day-one **interactive login** remains the singleton Super Admin journey (D-130). A full non-super-admin Admin IdP login → password/TOTP → session product path for grant recipients is **not** approved in authoritative docs (`admin-panel.md` § OPEN operator scenarios; “Admin operator user scenarios remain unwritten”). Do **not** invent provisioning UI or a public “mint session by username” API. Disposable integration tests may insert operator session rows under `HAMSU_ADMIN_SESSION_TEST_FIXTURE=1` via `admin/src/lib/test-fixtures/mint-operator-session.cjs` only — that is **not** an interactive-login acceptance substitute.
- Viewing this report does **not** grant SMTP configuration or secret-management permissions (`smtp:manage`). SMTP permissions do **not** grant access to this report.

**Authorized report fields:** delivery-attempt **status**; **timestamp**; **full recipient email address**; **delivery error** (after sanitization).

**Delivery vs verification:**

- Delivery **success** means only that the email delivery process **reported success**. It does **not** mean the user’s email address is verified.
- The email address is verified **only** after the user enters the correct OTP and the system accepts it (main-application registration flow; `user-registration-authentication.md`).

**Data prohibitions:** Never expose or store for display in this report the OTP, verification tokens, message body, SMTP credentials, or other connection secrets. The same prohibition applies to report details, search, exports, API responses, and error messages. Error details must be sanitized to remove credentials, tokens, and other secrets.

**Retention:** **180 days** from each delivery attempt’s original server-side timestamp; automatic bounded deletion; views do not extend retention. Must not delete accounts, verification state, financial/contract data, or Audit Log rows.

**OPEN (do not invent):** export behavior; advanced search/filter; delivery-provider guarantees/SLAs; a new per-row view audit requirement. Live navigation requires implemented page + backend + authorization.

### BI and operational reports

Provide access-controlled analytical dashboards and operational reporting. The baseline supports aggregate reporting for `executive_bi`; it does not provide a complete KPI catalog, refresh schedule, or drill-down model.

Paid-package management is not defined by the inspected administrative baseline. Primary references to free basic access do not establish a subscription administration module.

### Audit interfaces

Administrative actions, configuration changes, verification decisions, rate events, and exception overrides are captured under `audit-log.md`.

Provide audit search and report interfaces only to roles authorized by the reconciled RBAC model. The audit owner specifies PDF and Excel exports; those capabilities do not grant export access to every panel user.

Audit role scope remains inconsistent across the sources. Analytical access, finance access, and support access must not be treated as audit access by implication.

Configuration audit records also do not resolve the historical-reference integrity issue identified in the audit document. A versioned-settings label alone does not establish reconstructable historical configuration.

## 9. Common data and lifecycle rules

The baseline prohibits hard deletion of users, opportunities, bids, transactions, and audit logs. Administrative interfaces must follow the applicable retention and record-lifecycle rules.

Generic soft-deletion language does not establish a soft-delete mechanism for immutable audit entries. Each record type requires its own authorized lifecycle.

Opportunity, allocation, signature, invoice, fee-ledger, and external-contract states remain independent and auditable. A panel action must not silently synchronize them into one shared status.

Public competition and ranking views use `anonymous_alias` while disclosure prerequisites remain unsatisfied. The commitment and privacy owners determine the disclosure gate. Support or administrative messaging must not become an alternate disclosure path.

## 10. Open decisions and source conflicts

The baseline's statements that all items are resolved and reminders are fully operational are not evidence of implemented or verified software behavior.

The following remain open or require reconciliation:

- Super Admin / Admin operator user scenarios beyond D-130 bootstrap and D-131 server-operated recovery in [`user-stories/super-admin.md`](user-stories/super-admin.md) (self-service lost-TOTP/password recovery, Super Admin replacement/succession, production bootstrap credentials, and other day-to-day Admin workflows remain OPEN).
- The complete permission catalog and mapping of generic `admin` to named administrative roles (granular Permission Catalog exists in `rbac.md` §15 under D-081; full UI mapping may still expand).
- ~~Verification-decision authority…~~ **Settled by Decision D-076** (`kyc:decide`).
- ~~Administrative cancellation paths versus Decision D-024…~~ **Settled by Decisions D-024 / D-075 / D-079 / D-081** (self-cancel vs `opportunity:cancel` vs Under Review clearance vs counter reset).
- ~~First-valid-offer versus opportunity-start lock trigger.~~ **Settled by Decision D-069** (`Active` + config-version binding). **Still open:** post-lock exceptional correction/amendment authority and procedure catalog (not resolved by D-069 alone).
- Configuration **rollback** and **concurrent publish** procedures (draft→publish and Active binding settled by D-057 / D-103 / D-104 / D-069; rollback/concurrency not fully specified).
- Admin Panel SMTP credential management: **D-128** / **D-129**; catalog key **`smtp:manage`**. **OPEN** for secret-reference model in draft/publish, TLS/field catalog beyond runtime env names, safe test-send, and rollback (must not bypass D-057 / §8.4).
- Registration verification-email delivery report: **D-133**; catalog key **`registration_email_delivery:view`**. Orthogonal to `smtp:manage`. **180-day** automatic retention settled. **OPEN** for export, advanced filtering, and provider guarantees.
- The one-hour reminder's start event, repetition, and reassignment behavior (Decision D-021: no hard deadline or auto state change from this timer).
- Detailed KYC SLA and foreign-document **operational** review instructions (path exists in `user-registration-authentication.md` §9; procedure depth still OPEN).
- Exact RBAC technical keys for email-replace and incomplete-registration deactivation (capability boundaries recorded in `rbac.md` §15 pending Decision Log keys). Until those keys and eligibility integrations exist, incomplete-registration deactivation must stay unavailable (not an interim `super_admin`-only execute path).
- Numeric tariff values (model shape settled by Decision D-027; volume rules by D-028/D-029; partial payment = record only under D-030; platform refunds out of MVP under D-031; no debt waiver in MVP under D-032; prepayment/deposits out of MVP under Decision D-026).
- Signature-provider integration contracts and rotational selection behavior.
- Dispute-handling authority and procedures.
- ~~Audit viewing and export permissions.~~ **Settled by Decision D-071**.
- Complete BI metrics and report access boundaries.

No unsupported numeric deadline, permission identifier, state transition, or financial behavior is supplied to close these gaps.

## 11. Evidence and verification limits

All Markdown source references below refer to members of `Docs v2.0.zip`.

- `admin-panel.md`, lines 1–128: complete archive-derived representation used for the reproduction. Important anchors include the configuration principle at line 15, roles at lines 20–51, functional modules at lines 55–101, common rules at lines 105–110, and defaults and cancellation permission at lines 118–120.
- `Final v4.9.docx`, retrieved passages on pages 5, 7, 12, and 13: administrative capabilities, configurable competition terms, parameter locking, fee and receipt administration, provider management, pilot values, and independent financial and contractual lifecycles.
- `opportunity-publishing.md`, relevant inspected passages: configured approval paths, approver count, automatic-approval criteria, editing, and cancellation requirements.
- `kyc-eligibility.md`, targeted passages: verification, representative authority, document access, configuration, and eligibility decisions. Full-file verification is not claimed.
- `fees-invoices-payment.md`, lines 1–82: offline payment, reconciliation, independent obligations, financial audit subjects, and unresolved financial rules.
- `fx-rate-policy.md`, lines 1–66: configurable FX parameters, authorized roles, historical-rate protection, and correction governance.
- `commitment-contract-tracking.md`, lines 1–70: separate commitment and external-contract records, configurable signing parameters, disclosure conditions, and audit subjects.
- `notifications.md`, relevant passages within lines 30–66: communication configuration, eligibility, confidentiality, and audit. Line 66 is incomplete in the source.
- `audit-log.md`, relevant passages within lines 17–71: integrity, retention, schema, access, exceptional interventions, exports, and the unsupported closure claim.
- `rbac.md`, retrieved role, matrix, and additional-rule passages: permission boundaries and separation of duties. Retrievals produced inconsistent representations; a complete, unambiguous RBAC reconciliation is not claimed.
- `Appex1 v4.9.docx`: extracted text and tables were inspected. Some embedded equations were not recoverable. No missing formula or numerical administrative default is reconstructed from them.

The primary document was searched and selected passages were retrieved; no page-by-page verification of all 15 pages is claimed.

Archive extraction encountered basename collisions. The administrative baseline was obtained through an extraction-provenance representation; an independent byte-level read of the archive member was not completed. Earlier conflicting retrieval summaries were not treated as additional requirements.

`Final v4.9.pdf` was not independently inspected for this reproduction. `Downloads.zip`, loose numbered aliases, and previous replacement drafts were not used as canonical sources.

## Platform controls approved and not yet implemented (D-204, D-205)

- **Maintenance Mode:** Super Admin only; Persian and English announcement with preview, confirmation, history; blocks commencement of new competitions; runs no infrastructure operation.
- **Invoice Issuance:** Super Admin only, under financial settings; independent of other switches; default disabled; pending obligations are preserved and reconciled explicitly.

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-191 — Centralized permission definitions and governance

- **Decision:**
  1. One central, granular registry covers actual administrative operations. View implies no edit, export or other right; edit implies no approval or publication; access to a module implies no operation in it; financial, security-sensitive and confidential-document operations have their own permissions. Authorization is applied per resource and operation in the backend.
  2. Technical names and decomposition for already approved operations are delegated to MasterAgent. New business powers, financial authority, sensitive-data disclosure, security exceptions and changes to exclusive authority stay with the owner. This replaces, for approved operations, the requirement of D-185 item 4 to take each name to the owner.
  3. Ordinary roles are assigned only by the Super Admin; nothing is assigned automatically; D-189 and D-190 and all independent-approval rules stay; OD-011 is not decided here.

#### D-199 — Unified Super Admin approval and publication authority

- **Decision:**
  1. In every approved administrative configuration and content module (platform configuration, catalog templates and catalog configuration, SMS, email and in-app templates, support policies, SLA, undertaking definitions and others approved) the Super Admin may create, edit, approve and publish alone, permanently. No module keeps a different rule for the Super Admin.
  2. For other administrators the Super Admin defines workflows through one shared approval architecture: whether approval is needed, one or several stages, eligible roles and approvers, operations, maker/approver separation and publication permission. Holding several roles bypasses no requirement.
  3. Every action is audited (actor, operation, module, previous and new version, workflow, times, effective authority, outcome); self-approval is marked as such and never shown as independent; published versions are immutable.
  4. Nothing here changes authentication, MFA, backend authorization, KYC/KYB, confidentiality, conflict of interest, the trading ban, financial transaction and payment confirmation controls, competition participation rules, activation gates or other separately approved safeguards. A genuine conflict goes to the owner before the control changes.
  5. Opportunity publication approval is not decided here.
- **Technical determination TD-010 (MasterAgent, as delegated):** one approval-workflow component in the Admin backend, extending the existing draft and approval mechanism of configuration (D-153). Workflow policies are versioned there and changed only by the Super Admin. Each owning service verifies at publication the stated author, approvals, policy version and the Super Admin ground, and refuses otherwise. TD-007 applies to every module: until configured, ordinary administrators keep today's independent approval.

#### D-206 — System Monitoring and Alerts

- **Decision:**
  1. The Admin Panel has a monitoring section: overview with healthy, unhealthy, unavailable, unknown and stale kept apart; categories, severity, technical recipients (mobile and email), channels, history, occurrence, recovery and resolution, delivery status, configuration history and audit.
  2. The Super Admin controls alert configuration and recipients, enforced in the backend; read access follows central RBAC.
  3. Critical alerts go by SMS, email and the panel; ordinary alerts by email and the panel; with deduplication, recovery detection, rate limiting and delivery-failure tracking; an unresolved critical failure is never silently suppressed.
  4. Infrastructure monitoring and critical delivery do not depend solely on the application, its database or `notification-service`; a monitor on the same server is not evidence of server-outage detection; limitations are reported.
  5. No paid service, server or platform without approval. Real SMS waits for the approved SMS infrastructure; simulated is never reported as real.
  6. Alerts, logs, repository and CI carry no recipient data, credentials or sensitive detail.
- **Technical determination TD-016 (MasterAgent, as delegated; Agent1 confirms in design):** three parts without new paid resources: (a) a small watcher on the existing server, outside the application services, with its own last valid configuration and history, checking services, databases, broker and queues, synchronization, certificates, backups, disk and resources; (b) an external observer as a scheduled GitHub Actions workflow probing only public health addresses, printing only status, whose failure notifies by GitHub; (c) the panel as configuration and visibility. Permissions: `system_monitoring:view` (delegable), `system_monitoring:configure` (Super Admin only).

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

#### D-230 — Identity and opportunity notification policy

- **Decision:**
  1. Default passport expiry reminders: 180, 90, 30 and 7 days before expiry and on the expiry date.
  2. In-app, email and SMS, subject to approved channel activation; no live external delivery before authorized service activation.
  3. Persian or English by the user's selected language, not nationality.
  4. The Super Admin configures schedules, channels and bilingual templates in the Admin Panel without code changes or deployment.
  5. Duplicates are prevented; reminders for a previous passport stop after verified renewal; sending, delivery status and failures are recorded.
  6. The central notification infrastructure also serves identity status changes, remainder non-publication and maintenance cancellations.

#### D-234 — Unique catalog products

- **Decision:**
  1. Duplicate catalog products with identical defining specifications are prevented; the same name with a different grade or technical specification is allowed.
  2. A clear duplicate validation error is shown; uniqueness and idempotency are enforced in the backend against repeated clicks, retries and concurrent requests.
  3. The exact technical uniqueness criteria are delegated to MasterAgent.
  4. Existing duplicate records are not deleted without investigation and authorization.
  5. Different organizers may create independent opportunities with the same catalog product.
- **Technical determination TD-024 (MasterAgent, as delegated):** a product is identified by category, grade, standard reference and name (a match in either language), compared after normalizing Unicode form, Arabic and Persian letter variants, digits, spaces and case. Inactive products count. The rule applies to creation and change.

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

#### D-239 — Identity verification states: Verified, Expired, Revoked

- **Decision:**
  1. **Verified:** valid identity verification.
  2. **Expired:** the verification becomes invalid automatically upon passport expiry. Validity is restored only after authorized verification of the renewed passport.
  3. **Revoked:** the verification is invalidated by an authorized administrative decision based on documented invalid evidence, identity fraud or erroneous verification. Validity is restored only after authorized review and re-verification.
  4. Expired and Revoked are both invalid verification, with distinct triggers, recovery procedures and commercial consequences.
  5. The approved expiry and revocation rules of D-221, D-222, D-229, D-237 and D-238 are preserved. Ordinary passport expiry is not treated as fraud and does not apply revocation consequences.
- **Open:** how a verification that is both revoked and past its passport expiry is restored and shown; no rule is to be assumed.
- **Technical determination TD-026 (MasterAgent):** the state of the verification (Verified, Expired, Revoked) and its cause are kept apart from the state of a new evidence request (`submitted`, `under_review`) until a renewal or re-verification is approved, so that the cause and its consequences are not lost. Verified corresponds to `approved`; Revoked is distinct from `rejected`. A notice for erroneous verification does not suggest fraud.

#### D-241 — Publication quota and organizer consequences

- **Decision:**
  1. The publication quota is restored for verified platform failures, Maintenance-related cancellations and confirmed platform or administrative verification errors.
  2. It is not restored for ordinary passport expiry or for revocation caused by fraudulent or invalid identity evidence.
  3. No automatic organizer penalty applies solely because of identity revocation or passport expiry. Revocation-related consequences are determined through authorized review and existing approved policies.
  4. Affected participants are not penalized.
  5. Quota restoration does not remove identity restrictions.
  6. Cancellation causes, review outcomes, penalties and quota restoration are recorded in the Audit Log.
  7. Quota is restored only once per eligible opportunity. The restoration rules of D-232 are preserved, including no carryover to later days.
- **Open:** which day's quota is restored when a cancellation or a confirmed error falls on a later day than the publication, given that D-232 allows no carryover. No rule is to be assumed.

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
