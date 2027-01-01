# Admin Panel Menu and Information Architecture (Proposal)

- **Status:** **Owner-accepted information architecture baseline** (menu structure / grouping). Per-item implementation statuses (**Proposed** / **Approved and implementable** / **Excluded**) and RBAC default-deny remain in force. Accepting the IA does **not** authorize implementing every menu item or promote all **Proposed** entries to approved features.
- **Repository path:** `Docs/admin-menu.md` (canonical; do not duplicate elsewhere). Supplied review baseline: prior revised proposal content; no separate `admin-menu-(2).md` file was present in the working tree.
- **Authority:** Synthesizes navigation/workspace surfaces from `admin-panel.md`, permissions from `rbac.md`, presentation from `admin-design-system.md`, and domain rules from cited owners. Domain business rules remain with those owners.
- **Non-authority:** Does not replace `admin-panel.md`, `rbac.md`, or any domain owner. Does not claim registration email is fully operational merely because SMTP settings exist. **First implementation priority:** SMTP administration (`smtp:manage`).
- **Note on `08-rbac.md`:** No such file exists. RBAC is owned by **`Docs/rbac.md`** (§15 / **D-081**).
- **Route convention:** Paths are **relative to the Admin Panel origin** (**D-054–D-060**). They are proposed IA paths, not an approved routing/OpenAPI contract. Super Admin auth/setup uses a **separate layout without sidebar** (`admin-design-system.md` §1.9; **D-130**).
- **Default-deny:** Unspecified permissions are denied (`rbac.md` §2.1). Role affinity is **not** a permission grant. Screen presence does not authorize an action (`admin-panel.md`).

---

## 1. Purpose and IA principles

### 1.1 Purpose

Propose an exhaustive Admin Panel navigation map so every administrative capability referenced across Docs can be located, permission-gated, and reviewed—without inventing workflows that remain OPEN, and without placing open/speculative items in the **live** sidebar.

### 1.2 Navigation status vocabulary (normative for this proposal)

Apply **one** status to every menu item. These statuses govern **proposal review** and **live sidebar eligibility**; they do not by themselves authorize coding.

| Status | Meaning | Live sidebar? |
|---|---|---|
| **Proposed** | Included for owner review. Capability is documented or referenced, but permissions, provider choice, workflow completeness, or implementability remain incomplete. | **No** |
| **Approved and implementable** | Owner-approved workflow **and** settled authorization/provider prerequisites sufficient to consider implementation under ordinary project gates. | **Only if** also authorized for the signed-in operator |
| **Excluded** | Must not appear in proposal live-nav planning or product UI (forbidden, out of MVP, or not a panel surface). | **No** |

**Live-sidebar rule** (`admin-design-system.md` §1.6): render only destinations supported by **implemented, approved** workflows **and** actual authorization. Do **not** show speculative items as disabled placeholders. Items that are **Proposed** or **Excluded** stay out of the live sidebar; they remain listed in this proposal (and in §5 open questions where unresolved) so decisions are not silently dropped. **Empty IA groups:** after permission filtering, omit any top-level group that has zero remaining live links — do not render its heading, “no active destination” notice, disabled link, or reserved empty space. The eight-group IA catalog in this document remains the planning baseline.

**Blocked operations** (e.g. incomplete-registration deactivation until **D-124** + eligibility integrations): keep as **Proposed** with an explicit “unavailable until …” rule—do **not** invent a disabled live-nav tile.

### 1.3 Shell and navigation rules (`admin-design-system.md`)

| Rule | Source |
|---|---|
| Desktop-first shell; Persian RTL; navigation column on the **right** at ≥1280px (248px; light, current row brand.navy) | §1.2, §1.6, §1.8 |
| Brand colors: navy `#0D3547`, teal `#00857D`, action primary `#006B64`; light surfaces | §1.3 |
| Geometry: 8px control radius, 12px panel radius, 40px desktop control height | §1.5 |
| Live nav: only approved + authorized destinations; no speculative disabled placeholders | §1.6 |
| Account identity and logout in the navigation column (in the top bar below 1024px) — no global search / notification counters / env switchers without approved requirement | §1.6 |
| Sign-in, mandatory password change, TOTP enroll/verify: **separate AuthLayout**, no operational sidebar | §1.9; **D-130** |

### 1.4 Plane and configuration boundaries

| Boundary | Source |
|---|---|
| Separate Admin domain, database, IdP; main-app tokens invalid | **D-054**, **D-055**, **D-060** |
| Mutual exclusion: no dual trading + Admin IdP identity for the same natural person | **D-056** |
| Admin DB: auth/audit/config **drafts** only; one-way **approve/publish** → `config-service` / `PG-config` | **D-057**, **D-103**, **D-104** |
| Admin may read main data for supervision; **writes** only via main-plane admin command APIs | **D-058**, **D-059**, **D-060** |
| When an opportunity is `Active`, mutable published parameters **lock** with bound config version | **D-069** |
| No hard-delete of users, opportunities, bids, transactions, or audit logs | `admin-panel.md` §9 |
| Main-plane registration/auth email uses SMTP transport; secrets via approved secret store | **D-122**; `architecture.md` §8.4 |
| Admin may manage SMTP connection/credentials (write-only secrets) under explicit permission | **D-128**, **D-129**; catalog key **`smtp:manage`** (`rbac.md` §15) |
| Admin may view registration verification-email **delivery** report (distinct from SMTP manage; distinct from email verification) | **D-133**; catalog key **`registration_email_delivery:view`** (`rbac.md` §15) |

### 1.5 Explicitly named Permission Catalog keys (day-one defaults)

From `rbac.md` §15 / Decisions **D-005**, **D-071**, **D-075**, **D-076**, **D-078**, **D-079**, **D-081**, **D-129**, **D-133**:

| Key / capability | Day-one default holder(s) | Grantable |
|---|---|---|
| `audit:view` | `super_admin` | Yes (**D-071**) |
| `audit:export` | `super_admin` | Yes (**D-071**) |
| `opportunity:cancel` | `super_admin` | Yes (**D-075**) |
| `payment:confirm` | `super_admin`, `finance` | Custom roles via RBAC (**D-005**) |
| `kyc:decide` | `super_admin` | Yes (**D-076**) |
| `fx:resolve_hold` | `super_admin` | Per **D-078** |
| `organizer:clear_under_review` | `super_admin` | Yes (**D-079**) |
| `organizer:reset_self_cancel_count` | `super_admin` (day-one exclusive) | Later explicit grant only (**D-081**) |
| `smtp:manage` — SMTP connection & credential replacement (**D-128**) | `super_admin` | Yes via permissions settings / explicit grant (**D-129**); not implied by `admin`, `operator`, finance, or support titles. Remaining OPEN ops details (dual-control, test-send, rollback, TLS catalog) stay deferred. Does **not** grant `registration_email_delivery:view` |
| `registration_email_delivery:view` — registration verification-email delivery report (**D-133**) | `super_admin` (initial exclusive default) | Yes via permissions settings / explicit grant (**D-133**); not implied by `admin`, `operator`, finance, or support titles; **not** implied by `smtp:manage` and does **not** grant `smtp:manage` |
| Support scopes (foreign identity/mobile review, email replace, incomplete-registration deactivation) (**D-124**) | Explicit grant required | **Catalog keys OPEN**; deactivation stays **unavailable** until keys + eligibility integrations exist |

Where a menu item has **no** catalog key, this proposal lists **role workspace affinity only** and states **OPEN key — default-deny**. Affinity is descriptive, not a grant.

### 1.6 Built-in Admin roles (workspace affinity, not permission grants)

| Role | Workspace affinity (docs) |
|---|---|
| `super_admin` | Platform governance, global config, RBAC, day-one defaults above, SMTP grant, emergency interventions (undefined catalog) — **singleton** (**D-130**) |
| `admin` | Publication approve, system/FX/tariff/competition **parameters**; **not** default audit / cancel / `kyc:decide` (**D-071**, **D-075**, **D-076**) |
| `approver` | Assigned publication-review queues (**D-018** self-approval ban) |
| `finance` | Receipts, `payment:confirm`, tariffs/FX admin, e-sign **integration** config |
| `executive_bi` | Read-only aggregate dashboards/reports (no identity docs, no audit by title) |
| `operator` | Verification queues, missing-doc requests, initial checks, scoped templates/support (no final decide by title; template admin ≠ gateway credentials — `rbac.md` §4.4) |
| `chat_support` / `ticket_system` | Inquiries/tickets/messaging; incomplete product/permission model |
| `custom_role_creation` | Component operated by `super_admin` (not a business actor) |

`financial_admin` is a **legacy synonym** for `finance` (**D-090**).

---

## 2. Main-plane registration email journey vs Admin Panel

**Sources:** `user-registration-authentication.md` §§4.1, 4.3, 5.2, 14.2, 17.1.7 (**D-122**); `notifications.md` §§2–3, 7, 9 (**D-094**, **D-095**, **D-097**, **D-128**/**D-129**); `architecture.md` §§2.1, 2.5, 8.4 (**D-122**); `admin-panel.md` Communications.

### 2.1 Sequence (main application)

Per `user-registration-authentication.md` §4.1:

1. Select account category; collect initial fields (§2).
2. Uniqueness checks (§3).
3. On conflict: stop duplicate creation; offer recovery/support path.
4. **Send registration email-verification OTP** (purpose-bound).
5. User verifies the email OTP **in the main PWA**.
6. Create password (§4.2).
7. Complete registration; establish initial authenticated session.
8. Open limited dashboard; prompt to continue KYC/KYB as applicable.

Email verification alone does **not** create the dashboard session before password creation (§4.1). Registration OTP is bound to registration purpose and must not be accepted for sign-in/settings/recovery (§4.3).

### 2.2 What Admin Panel configures or monitors (and what it does not)

| Layer | Plane | Relationship to registration email | Proposal menu |
|---|---|---|---|
| **User verifies OTP / continues registration** | **Main PWA** only | Entire interactive verification UX | **Excluded** from Admin nav |
| **Outbound SMTP** (hostname, non-secret settings, **write-only** credential replace) | Admin Panel capability (**D-128**/**D-129**); secrets in approved store (**D-122** / `architecture.md` §8.4) | Transport used by notification/identity email adapter for registration OTP and other email purposes | Communications → SMTP (**Approved and implementable** for connection settings + write-only credential replace under `smtp:manage`; dual-control / test-send / rollback / TLS catalog remain deferred) |
| **Registration verification event + email template** | Admin template/config surfaces (`notifications.md` §3, §9; `admin-panel.md` Communications) | Template/content for purpose “registration email-verification OTP” (`user-registration-authentication.md` §14.2 / §17.1.7) | Communications → Templates (**Proposed**; exact template text/approval workflow OPEN) |
| **Channel / event-to-template mapping** | Admin config (`notifications.md` §3, §10) | Maps security/auth purposes to email (and optionally SMS) | Communications → Channel mappings (**Proposed**; complete matrix OPEN) |
| **Registration email delivery report** | Admin monitoring (`notifications.md` §9; `admin-panel.md` Communications; **D-133**) | Authorized view of registration verification-email **delivery attempts** (status, timestamp, full recipient email, sanitized delivery error). **Delivery success ≠ email verified**; verification only after correct OTP accepted in the main app. Never OTP/tokens/bodies/SMTP secrets | Communications → Registration email delivery report (**Approved and implementable** under `registration_email_delivery:view`; live nav when deployed to the authorized development environment) |
| **Account email replacement** | Admin support (**D-124**; `user-registration-authentication.md` §7.3) | **Different journey** — replaces inbox on an **existing** account after ownership checks; then sends **replacement-email verification**, not registration OTP | Identity → Email replace (**Proposed**; keys OPEN) |

**SMTP configuration is not the complete registration-email workflow.** Even with working SMTP, registration email still requires purpose-bound OTP issuance in identity, template/mapping, and the main-app verify step. An SMTP settings page does **not** by itself make registration email fully operational.

### 2.3 Documented OTP/link rules that apply to registration email OTP

From `user-registration-authentication.md` §5.2 (email/SMS codes) and §4.3:

| Item | Documented rule |
|---|---|
| Mechanism | **Six-digit OTP** (not a magic link for registration verification) |
| Validity | **Five minutes** from issuance |
| Usage | Single use; purpose-bound |
| Failed attempts | Max **five** per challenge; then close + **15-minute** restriction on new challenges for that purpose |
| Resend interval | At least **60 seconds** |
| Sending limits | Max **five** sends/hour and **ten**/24h per account or registration request and purpose |
| Replacement | New code for same challenge invalidates prior codes |
| Logging | Code values must not appear in logs or audit |

Password-reset uses a **single-use link** (15 minutes) — a **different** purpose (`user-registration-authentication.md` §17.3 / §17.1.7). Do not conflate with registration OTP.

### 2.4 Explicitly not authorized as Admin actions (unless a future Decision says otherwise)

Do **not** add Admin menu actions for:

- Manually marking a user’s email as verified.
- Admin-initiated resend of registration verification OTP.
- Changing OTP expiry / attempt / resend limits through an undocumented Admin control (limits are product rules in §5.2; Admin-overridable notification **retry/TTL** for provider sends is **D-094** and is **not** the same as OTP challenge validity).

No authoritative document reviewed for this revision grants those Admin overrides.

### 2.5 Owner decision — registration verification-email delivery report (**D-133**)

Accepting the Admin IA / menu structure does **not** by itself mark every Communications item live. Live sidebar requires an **implemented** workflow plus authorization (`admin-design-system.md` §1.6). The registration email delivery report **is implemented** in-repo (page, API, recording, 180-day cleanup) and **belongs in live navigation** for operators who hold `registration_email_delivery:view`.

#### Settled by Decision **D-133**

1. **Cross-plane visibility:** Authorized administrators may view registration **verification-email delivery** attempts in the Admin Panel (events originating from the main application / identity / notification delivery path).
2. **Report fields (minimum authorized set):** delivery-attempt **status**; **timestamp**; **full recipient email address** (masking of the address is **not** required for authorized viewers); and any **delivery error** text after sanitization.
3. **Permission:** catalog key **`registration_email_delivery:view`** (`rbac.md` §15). **Initial** day-one holder: **`super_admin` only**. Later grants to other administrators only through the existing Admin Panel **permission-management** page (same grant model family as D-129 / `rbac.md` §12). Holding this permission does **not** grant `smtp:manage` or any SMTP secret-management capability. Holding `smtp:manage` does **not** grant this report.
4. **Delivery vs verification:**
   - A delivery **success** means only that the email **delivery process reported success**. It does **not** mean the user’s email address is verified.
   - Email is **verified only** after the user enters the **correct OTP** and the system **accepts** it (main-app registration flow). Delivery **failure** likewise does not establish verification (`user-registration-authentication.md` §14.2).
5. **Absolute data prohibitions (report UI, details, search, exports, API responses, error messages, logs, and audit payloads):** never expose or store for display the **OTP**, **verification tokens**, **message body**, **SMTP credentials**, or other **connection secrets**. Delivery **error details must be sanitized** to remove credentials, tokens, and other secrets before display or persistence for this report.

#### Retention (settled)

- **180 days** from each delivery attempt’s original server-side timestamp (`attempted_at`). Status updates and report views do **not** extend retention. Expired rows are **automatically deleted** by a bounded, repeat-safe cleanup job in identity-service. Cleanup must not delete user accounts, verification state, financial/contract records, or Audit Log rows. OTP validity and Audit Log retention are unchanged. Residual backup copies may outlive DB deletion until backup rotation; restored expired rows must be removed again by cleanup (`operations-runbooks.md`).

#### Still **OPEN** (do not invent)

- Whether / how this report may be **exported**; export formats, limits, signing, and download expiry.
- Advanced search / filter capabilities beyond bounded listing / basic pagination (technical page size is an implementation choice, not an approved advanced reporting product).
- Delivery-provider SLAs or guarantees beyond the sending mechanism’s actual outcome (e.g. SMTP acceptance ≠ confirmed inbox delivery or read receipt).
- Broader **non-registration** dispatch/queue monitoring field catalogs and permissions (do not silently expand D-133).
- A new requirement to audit every individual report-row view (follow existing general audit rules; permission grant/revoke remain audited).

---

## 3. Proposed information architecture (grouping)

### 3.1 Clearer top-level groups (recommended for review)

Ten flat groups are hard to scan. This revision recommends **eight** top-level groups for the proposal IA. Subsection numbering in §4 retains prior topic IDs for traceability.

| # | Persian · English | Contains (proposal) | Live sidebar note |
|---|---|---|---|
| A | **نمای کلی و هوش تجاری** · Overview & BI | Landing, dashboards, reports | Only **Approved and implementable** items |
| B | **هویت، احراز و پشتیبانی** · Identity, Verification & Support | KYC/KYB, foreign review, parties, email replace, incomplete deactivation, tickets | Same |
| C | **بازار و کاتالوگ** · Marketplace & Catalog | Opportunities, approvals, catalog, competition config, organizer governance | Same |
| D | **مالی و ارز** · Financial & FX | Receipts, tariffs, FX | Same |
| E | **تعهدات و قراردادها** · Commitments & Contracts | Deadlines, templates, e-sign integration, external contracts | Same |
| F | **ارتباطات و ارائه‌دهندگان** · Communications & Providers | Templates, channel maps, SMTP, dispatch monitoring; a generic SMS gateway editor remains **Excluded from live nav**. Decision D-139 selected Finnotech Finnotext for outbound SMS delivery; that selection does not approve a generic SMS gateway editor or place one in live nav | Same |
| G | **امنیت، RBAC و ممیزی** · Security, RBAC & Audit | Permissions/custom roles, Admin accounts, audit search/export | **RBAC remains a first-class, visible destination** under this group |
| H | **پیکربندی سامانه** · System Configuration | Drafts/publish, platform parameters | Same |

**Proposed, not live:** a future Main-user access-policy editor sits under group G. Decision D-138 defines the design. Proposed amendments in [access-policy-management.md](access-policy-management.md) §10 are not a live entry. It has no route, no permission key, and no live sidebar entry. It cannot change Admin privileges. See that file §6.

**Not in sidebar (Auth layout only):** `/login`, `/setup/password`, `/setup/totp` (**D-130**).  
**Not in panel UI:** server-operated Super Admin recovery (**D-131** / runbook) — **Excluded**.

**Live sidebar display labels (amendment, 2026-12-21, TASK 12B, owner direction).** The group ids, routes, permission keys and ownership above are unchanged. The live Admin sidebar, breadcrumbs and page titles use shorter Persian display labels for the groups and destinations that are live today. The §4 catalog keeps its full proposal titles for traceability.

| Registry id | Kind | Live display label | Route |
|---|---|---|---|
| `home` | destination | «داشبورد» | `/` |
| `identity` | group (B) | «کاربران و احراز هویت» | — |
| `parties` | destination | «کاربران و شرکت‌ها» (unchanged) | `/identity/parties` |
| `kyc-queues` | destination | «بررسی پرونده‌ها» | `/identity/kyc/queues` |
| `privacy-requests` | destination | «درخواست‌های حریم خصوصی» | `/identity/privacy-requests` |
| `category-corrections` | destination | «اصلاح نوع حساب» | `/identity/category-corrections` |
| `test-accounts` | destination | «حساب‌های آزمایشی» | `/identity/test-accounts` |
| `identity-tests` | destination | «نوبت‌های احراز هویت» | `/identity/identity-tests` |
| `evidence-policies` | destination | «مدارک هویتی خارجی» | `/identity/evidence-policies` |
| `communications` | group (F) | «ارتباطات» | — |
| `smtp` | destination | «تنظیمات ایمیل» | `/communications/providers/smtp` |
| `registration-email-delivery` | destination | «گزارش ارسال ایمیل» | `/communications/registration-email-delivery` |
| `security` | group (G) | «امنیت و دسترسی» | — |
| `permission-grants` | destination | «مدیریت مجوزها» | `/security/permissions` |
| `approval-mode` | destination | «تعداد تأییدکنندگان» | `/security/approvals` |
| `audit-search` | destination | «سوابق ممیزی» | `/audit/search` |
| `system` | group (H) | «تنظیمات سامانه» | — |
| `finnotech` | destination | «سرویس‌های فینوتک»; page title stays «تنظیمات فینوتک» | `/system/external-services/finnotech` |
| `malware-scanner` | destination | «بررسی بدافزار» | `/system/malware-scanner` |
| `dead-letters` | destination | «رویدادهای ناموفق» | `/system/dead-letters` |
| `legal-documents` | destination | «متن‌های حقوقی» | `/system/legal-documents` |

Presentation rules that follow from this amendment:
- A group with a single live destination shows a plain section heading above that destination, not an expandable toggle. A group with two or more destinations stays expandable. Empty groups are not shown.
- The Finnotech breadcrumb is «تنظیمات سامانه › تنظیمات فینوتک»; the intermediate «سرویس‌های خارجی» crumb is removed because it was not a destination.
- The sidebar carries no explanatory or technical text. The former note about the separate Admin identity plane is removed from the UI; the boundary itself is unchanged (§1.4, **D-130**).
- No Proposed destination becomes live through this amendment, and no permission key is added.

### 3.2 Prior ten-group map (retained for cross-reference)

Previous proposal groups 1–10 map as: Overview→A; Identity→B; Marketplace→C; Financial→D; Commitments→E; Communications→F; Support→B; Security→G; System→H; Audit→G.

---

## 4. Menu and submenu catalog

Convention for each row:

- **Source:** authoritative document + section/decision.  
- **Roles / permissions:** named keys where settled; otherwise **OPEN key — default-deny** (affinity is not a grant).  
- **Key rules:** normative constraints.  
- **Status:** **Proposed** | **Approved and implementable** | **Excluded** (see §1.2).

---

### 3.1 Overview & BI — «نمای کلی و هوش تجاری»

#### 3.1.1 Landing / operational overview

| Field | Content |
|---|---|
| **Title** | «صفحه اصلی پنل» / Admin landing |
| **Route** | `/` |
| **Description** | Authenticated landing after setup completion. One sentence on the state of the platform with a link to each thing it counts, counts that open their list, the work that waits (what passed its own limit first), running competitions, open cases split by whom they wait for (review or applicant), the condition of the services, and the latest recorded actions, which are read only on request because each reading of the audit records is recorded. Each part reads an existing page API with the permission of that page and shows zero, not read, read earlier, not allowed and loading as different states; the sentence never says that nothing waits while a list of work is missing or old. A count opens a list of exactly what it counts. Opening or reading again records one list view for each recorded list the account may open: identity cases, privacy requests, category corrections and legal texts. An account without any of these parts sees links to its pages instead; every account has its pages in the menu. No rate, trend, target or money figure: their definitions wait for the owner's review (D-312), and no service gives them yet. |
| **Roles / permissions** | Any authenticated Admin session with `state = active` (**D-130**). Content still filtered by RBAC. |
| **Key rules** | No operational content before password change + verified TOTP. Sidebar only after setup (`admin-design-system.md` §1.9). |
| **Source** | `admin-design-system.md` §1.9; `user-stories/super-admin.md` / **D-130** |
| **Status** | **Approved and implementable** for authenticated landing shell after setup; KPI widgets remain **Proposed**/OPEN |

#### 3.1.2 Executive dashboards

| Field | Content |
|---|---|
| **Title** | «داشبوردهای مدیریتی» / Executive dashboards |
| **Route** | `/overview/dashboards` |
| **Description** | Read-only aggregate reports and analytical dashboards for platform performance. Supports `executive_bi` monitoring without operational mutation. |
| **Roles / permissions** | `executive_bi`; other roles only with explicit report grants (**OPEN keys** for individual dashboards). No `audit:*` by title. |
| **Key rules** | No personal identity-document access; no Audit Log access merely because a dashboard is available (`admin-panel.md` §2; `rbac.md` §4.3). |
| **Source** | `admin-panel.md` §2 `executive_bi`, §8 BI |
| **Status** | **Proposed** (KPI catalog / refresh / drill-down OPEN) |

#### 3.1.3 Operational reports

| Field | Content |
|---|---|
| **Title** | «گزارش‌های عملیاتی» / Operational reports |
| **Route** | `/overview/reports` |
| **Description** | Access-controlled operational reporting projections (including permitted opportunity/ranking views where explicitly authorized). |
| **Roles / permissions** | `executive_bi`; `admin`/`super_admin` for authorized ranking views (`rbac.md` §6.5). Exact report keys OPEN. |
| **Key rules** | Default-deny per report; identity masking for participant-facing data still applies to message content elsewhere. |
| **Source** | `admin-panel.md` §8; `rbac.md` §6.5 |
| **Status** | **Proposed** (report inventory OPEN) |

#### 3.1.4 Paid packages / subscriptions

| Field | Content |
|---|---|
| **Title** | — |
| **Route** | — |
| **Description** | Paid-package / subscription administration is **not** defined by the inspected administrative baseline. |
| **Roles / permissions** | — |
| **Key rules** | Do not invent a subscription module (`admin-panel.md` §8). |
| **Source** | `admin-panel.md` §8 |
| **Status** | **Excluded** |

---

### 3.2 Identity & Verification — «هویت و احراز صلاحیت»

#### 3.2.1 Users & companies directory

| Field | Content |
|---|---|
| **Title** | «کاربران و شرکت‌ها» / Users & companies |
| **Route** | `/identity/parties` |
| **Detail routes** | `/identity/parties/users/{userAccountId}` · `/identity/parties/organizations/{organizationId}` |
| **Description** | Read-only supervision of main-plane user accounts and legal entities. User accounts include `iranian_individual`, `non_iranian_individual`, and `legal_entity_operator`. An operator account is not an organization, verified representative, or established authority. The chosen tab, filters and page stand in the address; the typed search does not, because it can be the name or email of a person. |
| **Roles / permissions** | `identity:users:view` for the users directory and user detail. `identity:organizations:view` for the organizations directory and organization detail. Day-one holder: singleton Super Admin. Independently grantable. Role titles are not a fallback. Menu visibility does not replace server-side authorization. |
| **Key rules** | Read-only (**D-142**). No mutation, export, or hard-delete. No hard-delete remains in force. Mutation, debt-bar, restriction, and D-124 command keys remain **OPEN**. D-138 remains inactive. |
| **Status** | **Approved and implementable** for this read-only scope only |

#### 3.2.2 KYC / KYB review queues (Iranian)

| Field | Content |
|---|---|
| **Title** | «صف بررسی احراز هویت» / KYC & KYB queues |
| **Route** | `/identity/kyc/queues` |
| **Description** | Operational queue for Iranian individual KYC (`iranian_individual_kyc`) and corporate cases (`company_kyb`, `ceo_kyc`, `authority`) that are `under_review` or `correction_required`. Filter by queue and status, search by exact case ID, paginate. No search by national ID, passport, or mobile. Final approve/reject is a separate authorized action. |
| **Roles / permissions** | **Queue access:** `kyc:queue:view`. **Preliminary review:** `kyc:preliminary:review`. **Final decide:** current `kyc:decide` (**D-076**) through the **D-141** command. Day-one holder of all three: singleton `super_admin`; each independently grantable (**D-144** amendment 2026-12-21). Only `kyc:queue:view` shows the navigation item. |
| **Key rules** | Queue access ≠ preliminary review ≠ finalize (**D-144**). Every view, action, and denial audited. Finnotech selected for applicable KYC/KYB; panel must not imply every Finnotech catalog operation is enabled. No general KYC on/off waiver (`admin-panel.md` §3; `kyc-eligibility.md`). Non-Iranian cases are not listed (§3.2.4, §3.2.5 stay Proposed). |
| **Status** | **Approved and implementable** (**D-144**) |

#### 3.2.3 KYC decide / case detail

| Field | Content |
|---|---|
| **Title** | «تصمیم احراز صلاحیت» / Eligibility decision |
| **Route** | `/identity/kyc/cases/:id` |
| **Description** | Case workspace (no sidebar item; opened from the §3.2.2 queue). Shows case summary, granular checks with typed provider evidence (Visual KYC scores; KYB company, listing, and signatory facts), and decision history. Request missing information, or approve or reject, with a required reason (1–2000 characters). Only a case `under_review` can be acted on. Each corporate case is decided independently. The case of a person also shows the identification inquiry (**D-344**): the name in the registry beside the name of the account, compared by the reviewer. While the newest inquiry has not matched, approval is closed and a holder of `kyc:decide` can have it asked again, with a reason. |
| **Roles / permissions** | View: `kyc:queue:view`, `kyc:preliminary:review`, or `kyc:decide`. Request missing information: `kyc:preliminary:review`. Approve/reject: current `kyc:decide` (**D-076**). Both actions use the **D-141** internal command channel (**D-144** amendment). |
| **Key rules** | Iranian Visual KYC human review routing (**D-119**): scores alone do not auto-approve/reject until thresholds decided. Approval does not unlock participation (D-138 inactive). |
| **Status** | **Approved and implementable** (**D-144**) |

#### 3.2.4 Foreign (non-Iranian) identity review

| Field | Content |
|---|---|
| **Title** | «بررسی هویت غیرایرانی» / Foreign identity review |
| **Route** | `/identity/foreign/identity` |
| **Description** | Separate queue for foreign passport / identity review. Decision is independent of foreign-mobile approval. |
| **Roles / permissions** | Explicit **D-124** support scope (**key OPEN**); finalize compatible with `kyc:decide` where applicable. |
| **Key rules** | No blanket video / Iranian-mobile requirement. Operational procedure depth OPEN (`user-registration-authentication.md` §9; `admin-panel.md` §10). |
| **Status** | **Proposed** (procedure OPEN) |

#### 3.2.5 Foreign mobile review

| Field | Content |
|---|---|
| **Title** | «بررسی موبایل غیرایرانی» / Foreign mobile review |
| **Route** | `/identity/foreign/mobile` |
| **Description** | Separate queue for foreign mobile verification decisions, independent of identity approval. |
| **Roles / permissions** | Explicit **D-124** scope (**key OPEN**). |
| **Key rules** | Independent decision from foreign identity; no invented provider protocol. |
| **Status** | **Proposed** (procedure OPEN) |

#### 3.2.6 Authorized representative changes

| Field | Content |
|---|---|
| **Title** | «تغییر نماینده مجاز» / Representative change review |
| **Route** | `/identity/representatives` |
| **Description** | Review and decide authorized representative-change requests for legal entities. |
| **Roles / permissions** | Final: `kyc:decide` (**D-076**); preparers may queue without decide. |
| **Key rules** | No default auto-approval (`kyc-eligibility.md` §6; `admin-panel.md` §3). |
| **Status** | **Proposed** |

#### 3.2.7 Document checklist configuration

| Field | Content |
|---|---|
| **Title** | «چک‌لیست مدارک» / Required documents configuration |
| **Route** | `/identity/config/documents` |
| **Description** | Versioned configuration of required documents per identity type (natural person, legal entity, foreign). Add/disable/version with audit. |
| **Roles / permissions** | `super_admin` / config admin affinity (**OPEN key**); publish via **D-057**. |
| **Key rules** | Exact document-type lists not fully enumerated in sources; changes audited (`kyc-eligibility.md` §3). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.2.8 Verification provider configuration (Finnotech)

| Field | Content |
|---|---|
| **Title** | «پیکربندی ارائه‌دهنده احراز» / Verification providers |
| **Route** | `/identity/config/providers` |
| **Description** | Historical Proposed identity location for verification-provider configuration. Decision D-139 places the approved Finnotech credential screen at System Configuration → External Services → Finnotech, `/system/external-services/finnotech`, under `finnotech:manage`. This identity route is not a second operational destination. |
| **Roles / permissions** | Credential administration uses `finnotech:manage`. Day-one holder `super_admin`. Grantable without assigning full `super_admin`. |
| **Key rules** | Do not imply every Finnotech catalog operation is enabled. Configuring Finnotech is not KYC approval and is not production enablement. The implemented credential screen is `/system/external-services/finnotech` and appears in live navigation only with current `finnotech:manage`. |
| **Status** | **Proposed** as a separate identity destination; do not add a duplicate live entry beside `/system/external-services/finnotech` |

#### 3.2.9 Verification SLA / escalation monitoring

| Field | Content |
|---|---|
| **Title** | «پایش SLA احراز» / Verification SLA monitoring |
| **Route** | `/identity/sla` |
| **Description** | If SLA targets are configured, show overdue visibility and escalation tracking for verification cases. |
| **Roles / permissions** | Authorized operator/admin (**OPEN keys**). |
| **Key rules** | Numeric SLA defaults **not** established in sources; do not invent durations (`kyc-eligibility.md` §3; `admin-panel.md` §3). |
| **Status** | **Proposed** (only if SLA configured; defaults OPEN) |

#### 3.2.10 Account email replacement (support-assisted)

| Field | Content |
|---|---|
| **Title** | «جایگزینی ایمیل حساب» / Account email replacement |
| **Route** | `/identity/support/email-replace` |
| **Description** | Support-assisted replacement of account email on an **existing** account after identity re-verification, security review, uniqueness checks, and verification of the **new** email. This is **not** registration email verification and must not be used as a substitute for the main-app registration OTP journey (§2). |
| **Roles / permissions** | Explicit **D-124** grant (**key OPEN** — default-deny). Affinity to “support” is not a grant. |
| **Key rules** | Not self-service forgotten-email; queue access alone insufficient (`user-registration-authentication.md` §7.3; `rbac.md` §15 / **D-124**). After change, **replacement-email verification** is a separate notification purpose (`user-registration-authentication.md` §17.1.7). |
| **Source** | `user-registration-authentication.md` §7.3, §12, §17.1.7; `rbac.md` §15 (**D-124**); `admin-panel.md` §3 |
| **Status** | **Proposed** (permission key OPEN) |

#### 3.2.11 Incomplete-registration deactivation

| Field | Content |
|---|---|
| **Title** | «غیرفعال‌سازی ثبت‌نام ناقص» / Incomplete-registration deactivation |
| **Route** | `/identity/support/deactivate-incomplete` |
| **Description** | Deactivate incomplete registrations only when identity is incomplete and there are no obligations/contracts/financial history; invalidate sessions/tokens/codes; retain audit; run identifier-conflict checks. |
| **Roles / permissions** | **D-124** catalog key **OPEN**. Do **not** substitute `super_admin` or invent a key. |
| **Key rules** | Operation remains **unavailable** until every §10 eligibility integration **and** the catalog key can be enforced; missing evidence ≠ “no history” (`admin-panel.md` §3; `user-registration-authentication.md` §10). |
| **Status** | **Proposed** — operation unavailable until D-124 key + §10 eligibility integrations; do not show as live executable nav |

#### 3.2.12 Manual account restriction

| Field | Content |
|---|---|
| **Title** | «محدودسازی دستی حساب» / Manual account restriction |
| **Route** | `/identity/restrictions` |
| **Description** | Manual admin account management/restriction under existing permissions (MVP substitute for deferred score-band engines). |
| **Roles / permissions** | Authorized admins (**OPEN keys** beyond named catalog). |
| **Key rules** | **D-053:** do not expose live MVP config that turns on deferred score-band / loyalty engines. |
| **Status** | **Proposed** |

#### 3.2.13 Score-band / loyalty / customer club

| Field | Content |
|---|---|
| **Title** | — |
| **Route** | — |
| **Description** | Automated score-band restriction tiers, comprehensive scoring, and customer club/loyalty are **out of MVP**. |
| **Roles / permissions** | — |
| **Key rules** | **D-053** |
| **Source** | `admin-panel.md` §3; **D-053** |
| **Status** | **Excluded** |

#### 3.2.14 Privacy requests

| Field | Content |
|---|---|
| **Title** | «درخواست‌های حریم خصوصی» / Privacy requests |
| **Route** | `/identity/privacy-requests` with the tabs waiting and closed; one request at `/identity/privacy-requests/{id}` |
| **Description** | Requests of people about their own data: access, a copy, a correction, closing the account, deletion. The Super Admin starts the review, then answers or declines. |
| **Roles / permissions** | Singleton Super Admin only (**D-350**). Not a Permission Catalog key; nobody can be granted it. |
| **Key rules** | A step records words only: it discloses, corrects, closes and deletes nothing, and the page says so. An answer needs a note on how the person's authority was checked; the person sees the answer, not the note. A second question comes before the request is closed. The list does not show what the person wrote. No time for an answer is promised. |
| **Status** | **Approved and implementable** |

#### 3.2.15 Account type correction

| Field | Content |
|---|---|
| **Title** | «اصلاح نوع حساب» / Account type correction |
| **Route** | `/identity/category-corrections` with the tabs waiting and closed; one request at `/identity/category-corrections/{id}` |
| **Description** | Requests to correct whether a person's account is Iranian or not, after the verification began. The Super Admin starts the review, then approves or declines. |
| **Roles / permissions** | Singleton Super Admin only (**D-348**). Not a Permission Catalog key; nobody can be granted it. |
| **Key rules** | An approval changes the account type at once, closes the earlier cases and starts the verification again; debts, commitments and restrictions stay. The page says so, and a second question comes first. An approval needs a note on which evidence was checked; the person sees the answer, not the note. The national code and the mobile number are masked. The page says that it does not show other commitments. |
| **Status** | **Approved and implementable** |

#### 3.2.16 Test accounts

| Field | Content |
|---|---|
| **Title** | «حساب‌های آزمایشی» / Test accounts |
| **Route** | `/identity/test-accounts` with the tabs current, ended and add; one entry at `/identity/test-accounts/{id}` |
| **Description** | The accounts of invented people that may take part in a synthetic transaction on Test/Stage. The Super Admin lists an account for a limited time, records a test verification, and ends an entry. |
| **Roles / permissions** | Singleton Super Admin only (**D-362**). Not a Permission Catalog key; nobody can be granted it. |
| **Key rules** | The page says whether the list has an effect on this server; while it is closed, an entry can only be read and ended. A second question comes before every step, and every step needs a reason. A refused account gets both possible reasons. The mark of a test account stays after its end, and a test verification never looks like a real one. |
| **Status** | **Approved and implementable** |

#### 3.2.17 Evidence policy for foreign parties

| Field | Content |
|---|---|
| **Title** | «مدارک هویتی خارجی» / Evidence policy for foreign parties |
| **Route** | `/identity/evidence-policies` with the tabs versions and new version; one version at `/identity/evidence-policies/{version}` |
| **Description** | The versions of the policy that says which identity documents a reviewer may accept from foreign persons and companies: the version in force, the draft that waits, and the history. |
| **Roles / permissions** | `kyc:evidence_policy:prepare` or `kyc:evidence_policy:approve` to read; preparing needs the first, approving and ending the second (**D-318**, **D-356**). |
| **Key rules** | A draft starts from the rules of the newest version and is sent whole with a note on the change; a recorded version is never edited. When somebody else prepared a version meanwhile, the page says so and sends nothing until the operator chooses to go on. Only the newest draft can be approved. Whoever prepared it is told that another person approves, except the Super Admin while one approver is set. A second question comes before every command. Without a version in force no foreign evidence is accepted, and the page says so. |
| **Status** | **Approved and implementable** |

#### 3.2.18 Time for a real identity check

| Field | Content |
|---|---|
| **Title** | «نوبت‌های احراز هویت» / Time for a real identity check |
| **Route** | `/identity/identity-tests` with the tabs current, ended and open |
| **Description** | The limited time in which one person's own identity may be checked at the provider on Test/Stage (`kyc-eligibility.md` §14.3). The Super Admin opens it for one account and ends it. |
| **Roles / permissions** | Singleton Super Admin only. Not a Permission Catalog key; nobody can be granted it. |
| **Key rules** | The page says that opening asks nothing and switches no provider service on, that each step is asked once for an account in 30 days, that a lost answer counts as used, and that no new entry opens for the account until 30 days after the last question, nor while both SMS codes of these 30 days are used. It shows which steps were asked, never what was answered, with the time of the reading; it reads again when the operator returns and when the entry ends. After an opening with an unknown result it says that an entry is open for this account and leads to it. While the setting is off it says so, offers no form and can still end an entry. One entry is open at a time. Every step needs a reason and a second question; opening also needs where price and limit are approved. |
| **Status** | **Implementable**; without effect while the server setting is off |

---

### 3.3 Marketplace & Catalog — «بازار و کاتالوگ»

#### 3.3.1 Opportunity supervision

| Field | Content |
|---|---|
| **Title** | «نظارت بر فرصت‌ها» / Opportunity supervision |
| **Route** | `/marketplace/opportunities` |
| **Description** | Supervise opportunities and statuses across the lifecycle; open case detail for authorized actions (approve path, cancel, etc.). |
| **Roles / permissions** | `opportunity:review` (**D-191**), held by the Super Admin without a grant. Cancelling needs `opportunity:cancel`. Approve and reject are closed for everyone, with one exception: the Super Admin on the Iranian Test/Stage server while its setting is on, for opportunities of listed test accounts (**D-362**, `rbac.md` §15). |
| **Key rules** | Independent state machines must not be collapsed into one status (`admin-panel.md` §9). A question comes before approve, reject and cancel. |
| **Status** | **Live**, shown only to a holder of `opportunity:review`. |

#### 3.3.2 Publication approval queues

| Field | Content |
|---|---|
| **Title** | «صف تأیید انتشار» / Publication approval queue |
| **Route** | `/marketplace/approvals` |
| **Description** | Assigned publication-review workspace: approve or reject with reasons visible to organizer (**D-019**). |
| **Roles / permissions** | `approver`, `admin` (`rbac.md` §6.3). |
| **Key rules** | Organizers cannot approve their own opportunities (**D-018**), even with extra roles on the same account. Default **one approver** is configurable, not a fixed count (`admin-panel.md` §2, §4). |
| **Status** | **Proposed** |

#### 3.3.3 Approval-path configuration

| Field | Content |
|---|---|
| **Title** | «پیکربندی مسیر تأیید» / Approval-path configuration |
| **Route** | `/marketplace/config/approval-paths` |
| **Description** | Versioned configuration of approver count, assigned roles, routing, and any automatic-approval conditions. |
| **Roles / permissions** | Config admin / `super_admin` affinity (**OPEN key**); publish **D-057**. |
| **Key rules** | Configurable one-approver default does not invent missing auto-approve criteria (`opportunity-publishing.md`; `admin-panel.md` §4). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.3.4 Product catalog & forms

| Field | Content |
|---|---|
| **Title** | «کاتالوگ محصول و فرم‌ها» / Product catalog & forms |
| **Route** | `/marketplace/catalog` |
| **Description** | Administer product categories, characteristics, units, opportunity templates, mandatory fields, validation, and attribute schemas. |
| **Roles / permissions** | `admin` / `super_admin` affinity (**OPEN keys**). |
| **Key rules** | Catalog/template updates must **not** change an **Active** opportunity’s competitive conditions (`admin-panel.md` §4; **D-069**). |
| **Status** | **Proposed** (config + panel) |

#### 3.3.5 Organizer daily publication limit

| Field | Content |
|---|---|
| **Title** | «سقف انتشار روزانه برگزارکننده» / Organizer daily publication limit |
| **Route** | `/marketplace/config/daily-publish-limit` |
| **Description** | Versioned config for how many opportunities an organizer may publish per platform calendar day. |
| **Roles / permissions** | Config admin (**OPEN key**). |
| **Key rules** | Documented default **5**/day (**D-020** / **D-051**). Automatic Extension remainder publications do **not** consume quota (**D-010**). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.3.6 Minimum start lead time

| Field | Content |
|---|---|
| **Title** | «حداقل فاصله تا شروع» / Minimum start lead time |
| **Route** | `/marketplace/config/start-lead-time` |
| **Description** | Configure minimum lead time `X` hours between draft submission and scheduled start (global or per category). |
| **Roles / permissions** | Config admin (**OPEN key**). |
| **Key rules** | Default **`X = 4` hours** (**D-022** / **D-052**). Blocks approval if start is past or inside prohibited window. Automatic Extension remainders follow **D-010**, not this organizer lead-time rule. |
| **Status** | **Proposed** (config draft/publish) |

#### 3.3.7 Competition parameters (global)

| Field | Content |
|---|---|
| **Title** | «پارامترهای رقابت» / Competition parameters |
| **Route** | `/marketplace/config/competition-parameters` |
| **Description** | Configure competition duration/bidding windows, price steps, minima/caps, participation/allocation conditions, winner limits, withdrawal deadlines, and related policy ranges. |
| **Roles / permissions** | `admin` / `super_admin` config affinity (`rbac.md` §6.9). |
| **Key rules** | Lock at `Active` with config version (**D-069**). **Must not** offer competition-time bidding-deadline extensions (**D-023** / **D-025**). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.3.8 Reserve invitation policy (global)

| Field | Content |
|---|---|
| **Title** | «سیاست دعوت رزرو» / Reserve invitation policy |
| **Route** | `/marketplace/config/reserve-invitation` |
| **Description** | Display/configure global platform policy of **automatic successive** next-ranked invitation after provisional reservation release/expiry. |
| **Roles / permissions** | Config admin (**OPEN key**). |
| **Key rules** | **D-039:** global automatic successive only. Do **not** expose per-opportunity blocked or human-approval invitation modes for MVP. |
| **Status** | **Proposed** (global config) |

#### 3.3.9 Automatic Extension (remainder) policy visibility

| Field | Content |
|---|---|
| **Title** | «تمدید خودکار باقیمانده» / Automatic Extension (remainder) |
| **Route** | `/marketplace/config/automatic-extension` |
| **Description** | Document/configure platform rules for organizer-enabled Automatic Extension for remaining quantity (**D-008–D-010**). Organizer chooses enable/disable at creation. |
| **Roles / permissions** | Config/ops visibility (**OPEN key**). |
| **Key rules** | Remainder opportunity publishes directly to `Published` without a separate human approval cycle when parent option was approved (**D-010**). Not the forbidden competition-time extension. Decision D-264 (approved, not yet implemented): a remainder whose approved schedule is no longer feasible is not published (TD-032). |
| **Status** | **Proposed** |

#### 3.3.10 Administrative cancel / suspend

| Field | Content |
|---|---|
| **Title** | «لغو یا تعلیق اداری فرصت» / Admin cancel / suspend |
| **Route** | `/marketplace/opportunities/:id/cancel` (action within detail) |
| **Description** | Authorized administrative cancellation or suspension with recorded reason and participant notices. Does not hard-delete records. |
| **Roles / permissions** | `opportunity:cancel` (day-one `super_admin`) (**D-075**). |
| **Key rules** | Distinct from organizer self-cancel (**D-024**). Admin cancel does **not** increment organizer self-cancel counter. |
| **Status** | **Proposed** |

#### 3.3.11 Organizer Under Review clearance

| Field | Content |
|---|---|
| **Title** | «رفع وضعیت در حال بررسی برگزارکننده» / Clear organizer Under Review |
| **Route** | `/marketplace/organizers/under-review` |
| **Description** | Clearance workspace for organizers locked after cumulative post-publication self-cancels reach threshold `X`. |
| **Roles / permissions** | `organizer:clear_under_review` (day-one `super_admin`) (**D-079**). |
| **Key rules** | Mandatory justification + audit. Clearance does **not** auto-reset self-cancel counter. Threshold default **`X = 3`** (**D-049**), Admin-overridable. |
| **Status** | **Proposed** |

#### 3.3.12 Self-cancel counter reset

| Field | Content |
|---|---|
| **Title** | «بازنشانی شمارنده لغو برگزارکننده» / Reset self-cancel counter |
| **Route** | `/marketplace/organizers/:id/reset-self-cancel-count` (action) |
| **Description** | Separate action to reset cumulative organizer self-cancel count to zero. |
| **Roles / permissions** | `organizer:reset_self_cancel_count` (day-one exclusive `super_admin`) (**D-081**). |
| **Key rules** | Mandatory justification; audit event `organizer.counter_reset`. Does **not** clear `Under Review`. Decoupled from clearance. |
| **Status** | **Proposed** |

#### 3.3.13 Self-cancel threshold configuration

| Field | Content |
|---|---|
| **Title** | «آستانه Under Review» / Self-cancel threshold |
| **Route** | `/marketplace/config/self-cancel-threshold` |
| **Description** | Versioned configuration of cumulative organizer self-cancel count `X` that triggers `Under Review`. |
| **Roles / permissions** | Config admin (**OPEN key**). |
| **Key rules** | Default **3** (**D-049**). Penalty points per cancel default **−1** (**D-050**), Admin-overridable. |
| **Status** | **Proposed** (config draft/publish) |

#### 3.3.14 Competition-time extensions (forbidden)

| Field | Content |
|---|---|
| **Title** | — |
| **Route** | — |
| **Description** | Bidding-deadline / competition-time extensions are **not utilized**. |
| **Roles / permissions** | — |
| **Key rules** | **D-023** / **D-025** — panel must not offer an enablement path. |
| **Source** | `admin-panel.md` §5; **D-023** / **D-025** |
| **Status** | **Excluded** |

#### 3.3.15 Manual rank / winner assignment (forbidden as general feature)

| Field | Content |
|---|---|
| **Title** | — |
| **Route** | — |
| **Description** | Rank calculation, winner allocation, and reserve selection belong to the `system` engine. |
| **Roles / permissions** | — |
| **Key rules** | No general admin right to assign ranks/winners manually (`admin-panel.md` §1; `rbac.md` §6.11 / §8.4). |
| **Status** | **Excluded** |

#### 3.3.16 Competition monitoring

| Field | Content |
|---|---|
| **Title** | «رقابت‌ها» / Competitions |
| **Route** | `/marketplace/competitions` |
| **Description** | Active competitions with status, start and end, whether offers are taken and how many are active. |
| **Roles / permissions** | `competition:monitor` (**D-192**), held by the Super Admin without a grant. |
| **Key rules** | Read only. No participant or organizer identity, alias, price, rank, allocation or invoice; `offer:invalidate` is disabled for everyone. A paused competition (**D-242**) is shown as paused and closed for offers, without a cause. |
| **Status** | **Live**, shown only to a holder of `competition:monitor`. |

#### 3.3.17 Result confirmation review

| Field | Content |
|---|---|
| **Title** | «تأیید نتیجه» / Result confirmation review |
| **Route** | `/marketplace/result-confirmations` with the tabs open and closed; one case at `/marketplace/result-confirmations/{allocationId}` with the tabs record, note and extension |
| **Description** | Results that the organizer alone or both parties left unconfirmed: state, reason, limit, time left, who confirmed and when, and the record of the case. |
| **Roles / permissions** | `result_confirmation:view` opens it, `result_confirmation:review` records a note, `result_confirmation:extend` extends once (**D-323**). |
| **Key rules** | No party, amount or evidence. One extension with a reason, at most 24 hours and never past the limit of the case, after a second question. A note changes nothing but the record. Nobody confirms for a party. Closing a case is not offered: the service does not close one yet, and the page says so when the limit has passed. |
| **Status** | **Approved and implementable**, shown only to a holder of `result_confirmation:view`. |

---

### 3.4 Financial & FX — «مالی و ارز»

#### 3.4.1 Receipt reconciliation queues

| Field | Content |
|---|---|
| **Title** | «رسیدهای پرداخت» / Payment receipts (planned as «صف تطبیق رسید بانکی» / Bank receipt reconciliation) |
| **Route** | `/finance/receipts` with a tab for each review status |
| **Description** | The receipts that payers sent, oldest first: transaction reference, whether another receipt states the same one, and time. Each opens the receipts of its invoice (3.4.2). |
| **Roles / permissions** | `invoice:view` (**D-185**) for every read, checked by the Admin backend and again by `contract-service`. |
| **Key rules** | Online payment gateways **disabled** in MVP. Participants/organizers cannot confirm their own payments (`admin-panel.md` §6; `fees-invoices-payment.md`). Every read is recorded before anything is shown; without that record nothing is shown. |
| **Status** | Screen built, not live: no sidebar entry while the read client of `contract-service` is set up on no host; the Admin backend route answers `503 FINANCIAL_COMMAND_DISABLED` until then. |

#### 3.4.2 Payment confirmation / rejection

| Field | Content |
|---|---|
| **Title** | «تأیید یا رد پرداخت» / Payment confirm / reject |
| **Route** | `/finance/receipts/{invoiceId}` with the tabs receipts, payment state and confirmation |
| **Description** | The receipts of one invoice: what the payer sent, the file, the record of the review, and the next step (into review, then accepted for confirmation or rejected). The confirmation that the invoice was paid in full is a step of its own. |
| **Roles / permissions** | `payment:confirm` — day-one `super_admin` and `finance`; custom roles only with explicit grant (**D-005**). |
| **Key rules** | Screen access alone is insufficient. Partial payment may be recorded (**D-030**) but debt remains until full confirmation. No debt waiver/write-off in MVP (**D-032**). Accepting a receipt confirms nothing. A rejection takes a standard reason, which the payer reads, and an internal note, which the payer never sees. The operator states the time of the transfer and where the bank evidence is kept; nothing is filled in from the receipt. Both decisions are asked twice. The number, amount, status, test mark and deadline come from `payment-state` (`Docs/proposals/payment-receipt-routes.md` §4) and stand above the tabs. They are read again before the confirmation is asked; when that read fails nothing is asked. An invoice that cannot be read is called unknown, never consistent, also after an earlier answer. A difference between the invoice and its confirmations stands above the tabs, and a settled invoice then has no mark of success. A settled or voided invoice gets no question. |
| **Status** | Screen built, not live, like 3.4.1. |

#### 3.4.3 Invoices & settlement status

| Field | Content |
|---|---|
| **Title** | «صورتحساب‌ها و تسویه» / Invoices & settlement |
| **Route** | `/finance/invoices` |
| **Description** | Display invoices, fee records, and settlement statuses without collapsing independent lifecycles. |
| **Roles / permissions** | `finance` / authorized finance readers (**OPEN keys** for non-confirm actions). |
| **Key rules** | Opportunity, allocation, result-confirmation (**D-291**), invoice, fee-ledger states remain independent (`admin-panel.md` §9). Pre-confirmation invoice calculation error correction allowed with reason + audit (**D-032**); not a post-confirmation waiver. |
| **Status** | **Proposed** |

#### 3.4.4 Tariff model (Fixed / Tiered)

| Field | Content |
|---|---|
| **Title** | «مدل تعرفه کارمزد» / Fee tariff model |
| **Route** | `/finance/tariffs/model` |
| **Description** | Global platform-wide Fixed vs Tiered model switch and related schedules. |
| **Roles / permissions** | `admin` / `finance` / `super_admin` config affinity (`rbac.md` §6.9). |
| **Key rules** | Go-live default **Fixed** (**D-048**). Same Fixed % both sides (**D-040** / **D-042**); default **1.0%** (**D-046**). Tiered: shared schedule both sides (**D-041**); documented defaults for window/brackets/rates (**D-046** / **D-047**). **Do not** expose MVP min/max caps, discounts, exemptions, tax, late charges (**D-044**). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.4.5 Volume ledger / tier inspection

| Field | Content |
|---|---|
| **Title** | «دفتر حجم و سطح تعرفه» / Volume ledger & tier inspection |
| **Route** | `/finance/tariffs/volume-ledger` |
| **Description** | Authorized inspection of IRR-normalized settled volume and current fee tiers. |
| **Roles / permissions** | `finance` / `admin` affinity (**OPEN keys**). |
| **Key rules** | Volume inclusion rules **D-028**; tier snapshot **D-029** (allocation being invoiced does not affect its own tier). |
| **Status** | **Proposed** |

#### 3.4.6 Platform-fee payment deadline

| Field | Content |
|---|---|
| **Title** | «مهلت پرداخت کارمزد» / Platform-fee payment deadline |
| **Route** | `/finance/config/fee-payment-deadline` |
| **Description** | Configure the platform-fee payment deadline duration globally or per category; the period starts when the transaction is established (D-283, D-288) and a debt restricts only after it (D-289). |
| **Roles / permissions** | Config admin (**OPEN key**). |
| **Key rules** | Default **3 calendar days (72 hours)** from the establishment of the transaction (**D-283**, **D-288**; before them, from valid commitment signing under D-033). Drives reminders/overdue; a debt restricts only when overdue (**D-289**); does not waive debt. **Exception (D-251, approved, not yet implemented):** while the organizer is identity-restricted, a winner’s fee deadline is paused or does not start, and reminders and overdue status stop with it. |
| **Status** | **Proposed** (config draft/publish) |

#### 3.4.7 FX sources & aggregation

| Field | Content |
|---|---|
| **Title** | «منابع نرخ ارز و تجمیع» / FX sources & aggregation |
| **Route** | `/finance/fx/sources` |
| **Description** | Configure external FX API integrations/credentials and aggregation rule (Average / Min / Max). |
| **Roles / permissions** | FX admin affinity (`super_admin`, `finance` per `rbac.md` §9.3); credential scopes OPEN. |
| **Key rules** | MVP default aggregation **Average** (**D-036** / **D-037**). Organizers cannot alter FX APIs/aggregation/fallback (**D-016** / **D-036**). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.4.8 Transaction-currency allowlist

| Field | Content |
|---|---|
| **Title** | «فهرست ارزهای مجاز معامله» / Transaction-currency allowlist |
| **Route** | `/finance/fx/currencies` |
| **Description** | Maintain organizer-selectable opportunity transaction currencies. |
| **Roles / permissions** | FX/config admin (**OPEN key**). |
| **Key rules** | Allowlist **must always include IRR** (**D-036**). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.4.9 Fallback / floor rates & pin

| Field | Content |
|---|---|
| **Title** | «نرخ جایگزین و قفل نرخ» / Fallback rates & pin |
| **Route** | `/finance/fx/fallback` |
| **Description** | Configure per-pair fallback/floor rates and pin/unpin (`lock_rate` / `is_pinned`). |
| **Roles / permissions** | FX admin; hold resolution / pin confirm under **`fx:resolve_hold`** (**D-078**). |
| **Key rules** | Day-one baseline fallback **3,000,000 IRR**. Pin suspends auto-update. No competition-end timestamp rewrite (**D-078**). |
| **Status** | **Proposed** (config + panel) |

#### 3.4.10 FX validity thresholds

| Field | Content |
|---|---|
| **Title** | «آستانه‌های اعتبار نرخ» / FX validity thresholds |
| **Route** | `/finance/fx/thresholds` |
| **Description** | Configure max valid rate age and max relative source discrepancy. |
| **Roles / permissions** | FX/config admin (**OPEN key**). |
| **Key rules** | Defaults **15 minutes** and **1.0%** (**D-093**). Violations invalidate automated fee fixation and trigger hold/fallback/alert workflows. |
| **Status** | **Proposed** (config draft/publish) |

#### 3.4.11 FX hold resolution & corrections

| Field | Content |
|---|---|
| **Title** | «رفع تعلیق و اصلاح نرخ ارز» / FX hold resolution & corrections |
| **Route** | `/finance/fx/holds` |
| **Description** | Resolve FX financial holds and execute authorized forward-only FX corrections with justification. |
| **Roles / permissions** | `fx:resolve_hold` (day-one `super_admin`) (**D-078**); corrections `super_admin` or `finance` with justification (**D-034**). |
| **Key rules** | **D-034:** corrections must **not** rewrite existing fee invoices or volume ledgers. Fee rounding half-up whole IRR — **no** MVP override (**D-035**). |
| **Status** | **Proposed** |

#### 3.4.12 Out-of-MVP financial menus

| Field | Content |
|---|---|
| **Title** | — |
| **Route** | — |
| **Description** | Prepayment/deposits/guarantees (**D-026**), platform refund workflow (**D-031**), debt waiver/write-off (**D-032**) are out of MVP. |
| **Roles / permissions** | — |
| **Key rules** | Do not expose live MVP configuration for these paths. |
| **Source** | `admin-panel.md` §6; **D-026**, **D-031**, **D-032** |
| **Status** | **Excluded** |

#### 3.4.13 Released allocations

| Field | Content |
|---|---|
| **Title** | «تخصیص‌های آزادشده» / Released allocations |
| **Route** | `/finance/released-allocations` |
| **Description** | Released allocations with both fee records, the cause in force and the record of causes. Records the cause of a release (**D-281**). The first view lists all of them; a second one lists the items that were held under the rule before **D-337**, for review. |
| **Roles / permissions** | Singleton Super Admin only, checked by `competition-service` from the operator token. No Permission Catalog key. |
| **Key rules** | A decided cause needs a reference to its evidence. The cause decides no fee: none exists before the mutual disclosure (**D-337**). A cause outside the participant closes the participant's fee record for good and is asked twice. The command names the cause last seen. Issues no invoice. |
| **Status** | Screen built, not live: no sidebar entry while the finance command client is set up on no host; the Admin backend route answers `503 FINANCIAL_COMMAND_DISABLED` until then. |

#### 3.4.14 Invoice settings

| Field | Content |
|---|---|
| **Title** | «تنظیمات صورتحساب کارمزد» / Fee invoice settings |
| **Route** | `/finance/invoice-settings` |
| **Description** | Three tabs: the switch of invoice issuance with its history (**D-205**), the text that says where the fee is paid with its earlier versions, and the texts of the six standard rejection reasons in Persian and English with their earlier versions. |
| **Roles / permissions** | Singleton Super Admin only, checked by `competition-service` and `contract-service` from the operator token. No Permission Catalog key. |
| **Key rules** | The state is shown before the command, and every command is asked once more. A text command names the version last seen. The Admin backend passes an account text only when it is stated as invented test content: who may enter a real account, and whether a second person approves it, is an open owner decision. An empty reason text returns to the text of the Main application. Texts are not copied into the Admin audit row. |
| **Status** | Screen built, not live: no sidebar entry while the finance clients are set up on no host; the Admin backend routes answer `503 FINANCIAL_COMMAND_DISABLED` until then. |

---

### 3.5 Commitments & Contracts — «تعهدات و قراردادها»

#### 3.5.1 Commitment / selection oversight

| Field | Content |
|---|---|
| **Title** | «نظارت بر تعهدات و انتخاب» / Commitment & selection oversight |
| **Route** | `/commitments` |
| **Description** | Operational visibility into selection, reservation, and result-confirmation progress (**D-291**) without collapsing independent states. |
| **Roles / permissions** | Authorized ops/admin (**OPEN keys**). |
| **Key rules** | Disclosure gate owned by commitment/privacy docs; admin messaging must not become alternate disclosure (`admin-panel.md` §9). |
| **Status** | **Proposed** (partial spec) |

#### 3.5.2 Commitment deadlines configuration

| Field | Content |
|---|---|
| **Title** | «مهلت پاسخ» / Response deadline (before D-288: «مهلت‌های پاسخ و امضا» / Response & signature deadlines) |
| **Route** | `/commitments/config/deadlines` |
| **Description** | Configure the initial selected-party response deadline (global or per category). The signature completion deadline is withdrawn by **D-288** and is not offered. |
| **Roles / permissions** | Config admin (**OPEN key**). |
| **Key rules** | Default **24h** (**D-038**). Expiry of the response deadline follows reserve release / next invitation under **D-039**. The signature deadline no longer exists (**D-288**). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.5.3 Commitment templates & wording

| Field | Content |
|---|---|
| **Title** | «قالب‌های تعهد» / Commitment templates |
| **Route** | `/commitments/templates` |
| **Description** | Centrally manage commitment templates, wording, and provider parameters. Since **D-288** no transaction commitment is signed; whether this entry keeps any use (for example the text of the standing platform undertaking) is not decided, and it is not built for transaction commitments. |
| **Roles / permissions** | Finance/admin integration affinity (**OPEN keys**). |
| **Key rules** | Template admin ≠ gateway credential access (`rbac.md` §4.4). |
| **Status** | **Proposed** (config + panel) |

#### 3.5.4 Electronic signature provider integration

| Field | Content |
|---|---|
| **Title** | «یکپارچه‌سازی امضای الکترونیکی» / E-signature provider integration |
| **Route** | `/commitments/providers/esign` |
| **Description** | None. The entry was planned for a signature provider under D-045, which **D-288** ended. |
| **Roles / permissions** | Finance capability description includes integration admin (`admin-panel.md` §2); secrets under architecture store. Exact keys OPEN. |
| **Key rules** | None in force. Each side confirms the result with a one-time code, which is not a signature (**D-291**). |
| **Status** | **Withdrawn by D-288 (2026-12-28)** — not to be built; no signature provider is used for a transaction. Kept as history (was: Proposed, integration contract OPEN). |

#### 3.5.5 External main-contract tracking

| Field | Content |
|---|---|
| **Title** | «پیگیری قرارداد اصلی خارجی» / External main-contract tracking |
| **Route** | `/commitments/external-contracts` |
| **Description** | Administrative tracking of the external buyer–seller contract as a **distinct** record from the platform commitment. |
| **Roles / permissions** | OPEN for which actors may manually update. |
| **Key rules** | Tracking does **not** grant platform adjudication of performance or disputes (`commitment-contract-tracking.md`; `admin-panel.md` §7). |
| **Status** | **Proposed** (partial spec) |

#### 3.5.6 Exceptions & disputes workspace

| Field | Content |
|---|---|
| **Title** | «استثناها و اختلافات» / Exceptions & disputes |
| **Route** | `/commitments/exceptions` |
| **Description** | Exception/dispute-handling surfaces **only** for actions defined by governing workflows. |
| **Roles / permissions** | Workflow-specific only; dual-control not universally defined (`admin-panel.md` §7). |
| **Key rules** | Baseline dispute wording does **not** establish arbitration procedure, adjudication power, deadlines, or authority to reverse financial/contractual outcomes. |
| **Status** | **Proposed** (procedure OPEN); exclude from live nav until workflow approved |

---

### 3.6 Communications & Providers — «ارتباطات و ارائه‌دهندگان»

> **Registration-email operational gap (see §2):** Main-app registration depends on SMTP transport + purpose-bound email OTP + template/mapping + dispatch monitoring. Admin configures/monitors those layers; the user verifies OTP only in the main PWA. SMTP alone ≠ a complete registration-email product.

#### 3.6.1 Notification templates (includes registration email-verification OTP template)

| Field | Content |
|---|---|
| **Title** | «قالب‌های اعلان» / Notification templates |
| **Route** | `/communications/templates` |
| **Description** | Manage templates, versions, variables, and languages for SMS, email, and in-app notifications—including the template used for the **registration email-verification OTP** purpose (`user-registration-authentication.md` §14.2 / §17.1.7). Does not send OTPs itself; identity/notification services issue purpose-bound challenges. |
| **Roles / permissions** | `operator` may manage templates only with **explicit scope**; does **not** imply gateway/SMTP credentials (`rbac.md` §4.4). Template-ops catalog keys **OPEN** — default-deny. |
| **Key rules** | Persian-only MVP (**D-097**). Complete template text and template-approval workflow **not** specified (`notifications.md` §3). Critical vs non-critical classification Admin-configurable (**D-080** / **D-095**). |
| **Source** | `admin-panel.md` Communications; `notifications.md` §§2–3, §9; `user-registration-authentication.md` §14.2, §17.1.7 |
| **Status** | **Proposed** |

#### 3.6.2 Channel mappings & policies (event → channel/template)

| Field | Content |
|---|---|
| **Title** | «نگاشت کانال‌ها و سیاست‌ها» / Channel mappings & policies |
| **Route** | `/communications/channels` |
| **Description** | Configure channel mappings per category/event (including security/auth purposes such as registration email-verification OTP → email), quiet hours, and critical/non-critical defaults. Makes the event-to-template relationship configurable rather than hard-coded. |
| **Roles / permissions** | Communications config (**OPEN keys** — default-deny). |
| **Key rules** | **D-095:** critical defaults **in-app + email**; **SMS off by default**, Admin-enableable per template/class. Quiet hours only for **non-critical** (**D-080**). Complete event→recipient→template matrix remains OPEN (`notifications.md` §10). |
| **Source** | `notifications.md` §§3, 7, 10; `admin-panel.md` Communications |
| **Status** | **Proposed** |

#### 3.6.3 Retry & TTL configuration (provider send — not OTP validity)

| Field | Content |
|---|---|
| **Title** | «بازتلاش و TTL ارسال» / Provider retry & TTL |
| **Route** | `/communications/config/retries` |
| **Description** | Configure max **provider send** attempts and overall dispatch TTL with exponential backoff bounds. Distinct from registration OTP **challenge** validity (5 minutes) and resend limits in `user-registration-authentication.md` §5.2. |
| **Roles / permissions** | Communications config (**OPEN key** — default-deny). |
| **Key rules** | Defaults max **5** attempts and **24h** TTL (**D-094** / **D-077**). No auto channel failover in MVP. Do not treat this screen as authority to change OTP expiry/attempt rules unless a future Decision says so. |
| **Source** | `notifications.md` §7; **D-077**, **D-094**; contrast `user-registration-authentication.md` §5.2 |
| **Status** | **Proposed** |

#### 3.6.4 Registration email delivery report (and related dispatch monitoring)

| Field | Content |
|---|---|
| **Title** | «گزارش تحویل ایمیل ثبت‌نام» / Registration email delivery report |
| **Route** | `/communications/registration-email-delivery` |
| **Description** | Admin report of **registration verification-email delivery attempts**. Authorized fields: status, timestamp, **full** recipient email address, sanitized delivery error. Ops visibility only; not a participant-facing notice; **not** proof of email verification. |
| **Roles / permissions** | **`registration_email_delivery:view`** (**D-133**). Day-one: `super_admin` only. Grantable via permission-management page. **Orthogonal to `smtp:manage`** (neither implies the other). |
| **Key rules** | Sending success = outcome of the sending mechanism only (e.g. SMTP acceptance ≠ inbox confirmed / read). Verification = correct OTP accepted in main app. Never OTP, tokens, message bodies, SMTP credentials, or connection secrets; persist controlled sanitized errors only. **180-day** automatic deletion from `attempted_at`. Export / advanced filters / provider SLAs / per-row view audit remain **OPEN**. Delivery monitoring ≠ Audit Log retention. |
| **Source** | **D-133**; `admin-panel.md` Communications; `notifications.md` §§7, 9; `rbac.md` §15; this document §2.5 |
| **Status** | **Approved and implementable** — report page `/communications/registration-email-delivery`, permission-management `/security/permissions`, identity recording + 180-day cleanup. Treat as **development-available** when those surfaces are deployed to the authorized env; not a production-deployment claim by docs alone |

#### 3.6.5 Approver reminder timer

| Field | Content |
|---|---|
| **Title** | «یادآور تأییدکننده» / Approver reminder timer |
| **Route** | `/communications/config/approver-reminder` |
| **Description** | Configure the one-hour timeout reminder for approvers and `super_admin`. |
| **Roles / permissions** | Communications/config (**OPEN key** — default-deny). |
| **Key rules** | **D-021:** reminder **only** — no hard deadline, no auto-approve/reject/escalate by state. Start event / repetition / reassignment OPEN. |
| **Source** | `admin-panel.md` §4 Approver reminders; `notifications.md` §7; **D-021** |
| **Status** | **Proposed** |

#### 3.6.6 Closing proximity timers

| Field | Content |
|---|---|
| **Title** | «هشدار نزدیکی پایان رقابت» / Closing proximity timers |
| **Route** | `/communications/config/closing-timers` |
| **Description** | Configure competition closing milestone / proximity alert parameters. |
| **Roles / permissions** | Communications/config (**OPEN key** — default-deny). |
| **Key rules** | Admin-configured parameters (`notifications.md` §2). Exact matrix OPEN. |
| **Source** | `notifications.md` §2; `admin-panel.md` Communications |
| **Status** | **Proposed** |

#### 3.6.7 SMTP connection & credentials (outbound email transport)

| Field | Content |
|---|---|
| **Title** | «پیکربندی SMTP» / SMTP connection & credentials |
| **Route** | `/communications/providers/smtp` |
| **Description** | Manage outbound SMTP connection settings and **replace** credentials through the Admin Panel (Main PWA out of scope). This is the **email transport** used for registration email-verification OTP and other email purposes (**D-122** / §17.1.7)—**not** the registration UX, not template authorship by itself, and not verification success. |
| **Roles / permissions** | Catalog key **`smtp:manage`** (`rbac.md` §15). Day-one: `super_admin`. Grantable via permissions settings without full `super_admin` (**D-129**). Not implied by `admin`, `operator`, finance, or support titles. Holding `smtp:manage` ≠ permission to grant it onward; ≠ template admin; ≠ notification-policy admin; ≠ **`registration_email_delivery:view`** (**D-133**). |
| **Key rules** | **D-128** / **D-129:** secret passwords **write-only** — never revealed in UI/API/logs/audit/history (including to `super_admin`). Secrets only in approved secret store (**D-122**; `architecture.md` §8.4). Drafts/`PG-config` must not store plaintext passwords. Audit actor/operation/time/outcome only (`audit-log.md` §9). Does **not** expose registration OTP payloads or dispatch-monitoring screens. **Deferred (not invented here):** dual-control, TLS/field catalog beyond documented host/port/user/from, safe test-send destination rules, rollback (`admin-panel.md` §10). |
| **Source** | `admin-panel.md` Communications (**D-128**/**D-129**); `notifications.md` §9; `rbac.md` §4.1, §12, §15; `user-registration-authentication.md` §17.1.7; `architecture.md` §8.4 (**D-122**) |
| **Status** | **Approved and implementable** for non-secret connection settings + write-only credential replacement under `smtp:manage` (first implementation priority). Deferred ops details above remain OPEN and must not be invented in UI. |

#### 3.6.8 Outbound SMS gateway (not KYC SMS / Finnotech)

| Field | Content |
|---|---|
| **Title** | «درگاه پیامک خروجی» / Outbound SMS gateway |
| **Route** | `/communications/providers/sms` *(proposal-only path; not live nav)* |
| **Description** | Future surface for **outbound SMS gateway** configuration used for authentication/notification SMS purposes. Distinct from **Finnotech KYC/KYB** identity-verification providers (`user-registration-authentication.md` §8; `kyc-eligibility.md`) and from Finnotech inbound SMS webhooks. |
| **Roles / permissions** | Must be an **explicit** permission (template access ≠ credentials). Keys **OPEN** — default-deny. |
| **Key rules** | Historical Decision D-121 left outbound SMS provider mapping open. Decision D-139 selected Finnotech Finnotext OTP as the outbound SMS **delivery** provider for the already approved authentication and recovery purposes. That selection does not approve this generic SMS gateway editor, provision credentials, confirm contracted scope, enable the service, or verify sandbox or production operation. Critical-class SMS stays off by default (**D-095**). Credential and sender administration for the selected provider belongs to `/system/external-services/finnotech` under `finnotech:manage`. |
| **Source** | **D-121** (historical); **D-139**; **D-140**; `user-registration-authentication.md` §17.1.6; `notifications.md` §2, §10 |
| **Status** | **Excluded** from live navigation. Provider selection is confirmed. A generic SMS gateway editor is not approved. |

#### 3.6.9 In-app notification policy / triggers

| Field | Content |
|---|---|
| **Title** | «اعلان درون‌برنامه‌ای» / In-app triggers & policy |
| **Route** | `/communications/in-app` |
| **Description** | Configure in-app channel usage as part of critical/non-critical mappings and event triggers. Registration email verification itself is **email OTP**, not an in-app substitute for the registration purpose. |
| **Roles / permissions** | Communications config (**OPEN keys** — default-deny). |
| **Key rules** | Critical default includes in-app (**D-095**). Complete matrix OPEN (`notifications.md` §8 / §10). |
| **Source** | `notifications.md` §§3, 8, 10; `admin-panel.md` Communications |
| **Status** | **Proposed** |

#### 3.6.10 Identity verification providers (KYC/KYB) — not under Communications SMTP/SMS

| Field | Content |
|---|---|
| **Title** | (See Identity §3.2.8) «پیکربندی ارائه‌دهنده احراز» / Verification providers |
| **Route** | `/identity/config/providers` |
| **Description** | Cross-reference only. Finnotech credential administration is the D-139 screen at `/system/external-services/finnotech`. This identity path is not a second operational destination and is not a generic SMS gateway editor. |
| **Roles / permissions** | `finnotech:manage` for the approved credential screen. |
| **Key rules** | Distinct from **D-122**/**D-128** SMTP. D-139 selected Finnotext for SMS delivery; that does not approve `/communications/providers/sms`. |
| **Source** | `admin-panel.md` §3; `kyc-eligibility.md`; `user-registration-authentication.md` §8; **D-139** |
| **Status** | **Proposed** cross-reference; not a live duplicate destination |

---

### 3.7 Support & Tickets — «پشتیبانی و تیکت»

#### 3.7.1 Support tickets / inquiries

| Field | Content |
|---|---|
| **Title** | «تیکت‌ها و درخواست‌ها» / Tickets & inquiries |
| **Route** | `/support/tickets` |
| **Description** | Handle user inquiries and tickets / operational messaging for `chat_support` / `ticket_system` labels. |
| **Roles / permissions** | Support roles; assigned communication scopes. Complete permission model **incomplete**. |
| **Key rules** | No unrestricted identity-document access; no pre-closing bid amounts; no administrative override tools (`admin-panel.md` §2). |
| **Status** | **Proposed** (product/permission model OPEN) |

#### 3.7.2 Operational messaging

| Field | Content |
|---|---|
| **Title** | «پیام‌های عملیاتی» / Operational messaging |
| **Route** | `/support/messages` |
| **Description** | Operational messaging between support and users within authorized scopes. |
| **Roles / permissions** | Support affinity (**OPEN keys**). |
| **Key rules** | Must not become alternate identity-disclosure path; respect disclosure gate. |
| **Status** | **Proposed** |

---

### 3.8 Security & RBAC — «امنیت و کنترل دسترسی»

#### 3.8.1 Permissions settings / custom roles

| Field | Content |
|---|---|
| **Title** | «تنظیمات مجوزها و نقش‌های سفارشی» / Permissions & custom roles |
| **Route** | `/security/rbac` |
| **Description** | Create/maintain custom administrative roles; grant/revoke atomic permissions (including `payment:confirm`, audit keys, SMTP-manage capability, etc.). |
| **Roles / permissions** | Operated by `super_admin` (`custom_role_creation`). Grant/revoke of permissions is itself audited (**D-071**, **D-129**). |
| **Key rules** | Default-deny. Custom roles do not inherit by name resemblance (`rbac.md` §2.3 / §12). SMTP-manage recipients cannot onward-delegate (**D-129**). |
| **Status** | **Proposed** |

#### 3.8.2 Administrative account management

| Field | Content |
|---|---|
| **Title** | «حساب‌های مدیران پنل» / Admin Panel accounts |
| **Route** | `/security/admin-accounts` |
| **Description** | Manage Admin IdP administrative accounts (non–Super Admin operators) under mutual exclusion and RBAC assignment. |
| **Roles / permissions** | `super_admin` affinity; catalog keys for CRUD **OPEN**. |
| **Key rules** | **Singleton Super Admin** — creating/promoting a second Super Admin is prohibited (**D-130**). Mutual exclusion with main-app trading identities (**D-056**). Day-to-day Admin operator scenarios beyond D-130/D-131 largely **unwritten**. |
| **Status** | **Proposed** (Admin operator scenarios incomplete) |

#### 3.8.3 Super Admin bootstrap / TOTP setup

| Field | Content |
|---|---|
| **Title** | «ورود و راه‌اندازی امنیتی» / Sign-in & security setup |
| **Route** | `/login`, `/setup/password`, `/setup/totp` |
| **Description** | Mandatory first-login / recovery setup: password change then verified TOTP enrollment before any operational surfaces. |
| **Roles / permissions** | Singleton Super Admin account (**D-130**). |
| **Key rules** | AuthLayout only — **not** sidebar destinations. Server-operated recovery is runbook/script (**D-131**), not a public menu. |
| **Status** | **Approved and implementable** (AuthLayout; not live sidebar) |

#### 3.8.4 Emergency interventions

| Field | Content |
|---|---|
| **Title** | «مداخلات اضطراری» / Emergency interventions |
| **Route** | `/security/emergency` (proposed placeholder only if workflows exist) |
| **Description** | Baseline assigns authorized emergency interventions to `super_admin`, but **no** universal bypass permission or complete intervention catalog is defined. |
| **Roles / permissions** | `super_admin` text only; **no** general bypass key (`rbac.md` §4.1). |
| **Key rules** | Dual control not defined globally. Do not invent break-glass menus. |
| **Status** | **Proposed** (emergency catalog OPEN); exclude from live nav |

---

#### 3.8.5 Number of approvers

| Field | Content |
|---|---|
| **Title** | «تعداد تأییدکنندگان» / Number of approvers |
| **Route** | `/security/approvals` |
| **Description** | For each process that the service lists: whether a final approval takes the Super Admin alone or two people, with reason and history. |
| **Roles / permissions** | Singleton Super Admin only (**D-352**). Not a Permission Catalog key; nobody can be granted it. |
| **Key rules** | A change needs a reason and a second question, and decides no waiting case. "One" means the Super Admin alone; an approval by anybody else still needs a second person. `company_approval` covers the company, CEO and signing-authority cases and the activation or replacement of a representative; rejecting, returning for correction and deactivating always take one person. The service applies the rule; the page only shows and changes it. |
| **Status** | **Approved and implementable** |

---

### 3.9 System Configuration — «پیکربندی سامانه»

Decision D-139 adds **External Services → Finnotech** at `/system/external-services/finnotech` under `finnotech:manage`. It is the credential screen only. Service toggles do not override an unverified provider field contract. The screen is implemented. Live navigation shows it only when the signed-in operator currently holds `finnotech:manage`. It does not approve a generic SMS gateway editor.

#### 3.9.1 Configuration drafts & publish

| Field | Content |
|---|---|
| **Title** | «پیش‌نویس و انتشار پیکربندی» / Config drafts & publish |
| **Route** | `/system/config/publish` |
| **Description** | Explicit approve/publish of versioned configuration into `config-service` / `PG-config`. Drafts are not live runtime settings. |
| **Roles / permissions** | `super_admin` / authorized config publishers (**OPEN keys**). |
| **Key rules** | **D-057** / **D-103** / **D-104**. Publishing a new version does not rewrite `Active` opportunity locked params (**D-069**). Rollback & concurrent publish procedures **OPEN**. |
| **Status** | **Proposed** (config draft/publish) |

#### 3.9.2 Platform parameters (general)

| Field | Content |
|---|---|
| **Title** | «پارامترهای عمومی سامانه» / Platform parameters |
| **Route** | `/system/config/parameters` |
| **Description** | Versioned operational parameters, thresholds, durations, and approval rules managed as configuration rather than code constants. |
| **Roles / permissions** | `admin` / `super_admin` affinity (`rbac.md` §6.9); many field keys OPEN. |
| **Key rules** | Pilot/example values are not production defaults unless adopted by the rule owner (`admin-panel.md` §1). |
| **Status** | **Proposed** (config draft/publish) |

#### 3.9.3 Post-lock exceptional amendment

| Field | Content |
|---|---|
| **Title** | — |
| **Route** | — |
| **Description** | Post-`Active` exceptional amendment of locked opportunity conditions is **not settled** by **D-069** alone. |
| **Roles / permissions** | — |
| **Key rules** | Do not create a post-lock editing workflow from unresolved wording (`admin-panel.md` §5 / §10). |
| **Status** | **Excluded** until owner Decision settles post-lock amendment |

---

#### 3.9.4 Malware scan of uploaded files

| Field | Content |
|---|---|
| **Title** | «بررسی بدافزار» / Malware scan |
| **Route** | `/system/malware-scanner` |
| **Description** | Condition of the malware scanner, age of its signatures, and the number of identity files waiting, failed, clean and refused. |
| **Roles / permissions** | `system_monitoring:view` (**D-206**); held by `super_admin`, granted to nobody automatically. |
| **Key rules** | Read only. Counts and times, never a file, name, case or account. A file cannot be released or deleted here. Warnings are shown on the page; a message to a recipient needs an approved text and is not included. Marketplace documents and support attachments follow when their services report the same status. |
| **Status** | **Approved and implementable** |

---

#### 3.9.5 Legal documents

| Field | Content |
|---|---|
| **Title** | «متن‌های حقوقی» / Legal documents |
| **Route** | `/system/legal-documents`; one page for each text at `/system/legal-documents/{kind}` with the tabs text, submission and publication, published versions, history of the draft |
| **Description** | Terms of use, privacy policy and the three consent texts: writing in Persian and English, submitting, returning, publishing, earlier versions, and counts of acceptances. |
| **Roles / permissions** | `legal_text:view` opens the pages; `legal_text:manage` writes and submits; `legal_text:publish` publishes and returns (**D-347**). Granted to nobody automatically. |
| **Key rules** | Publication needs the references to the owner's approval and to the legal review and a second question. An author publishes only as the Super Admin while one approver is set (**D-352**, 3.8.5). On Test/Stage the two test texts of **D-362** stand in a section of their own with a test mark; they never appear on the public pages. Whoever publishes can also end registration there at once, with a reason and a second question; it opens again when the Super Admin, who alone publishes test texts, publishes both anew. Published text never changes. Another operator's newer revision never replaces typed text without a choice. Counts name nobody. The service decides every step again. |
| **Status** | **Approved and implementable** |

---

#### 3.9.6 Events that a service could not apply

| Field | Content |
|---|---|
| **Title** | «رویدادهای ناموفق» / Dead letters |
| **Route** | `/system/dead-letters` with a choice of service and the tabs events and requests |
| **Description** | The dead letters of `opportunity-service` or `competition-service` and the replay of one of them (`operations-runbooks.md` §3.4). Each service has its own queue, requests and setting, and is read only when it is chosen. The choice is closed while text is typed, a command is on its way or its result is not known; Back or the menu entry does not change the service then either, and the address is put back. |
| **Roles / permissions** | Singleton Super Admin only. Not a Permission Catalog key; nobody can be granted it. |
| **Key rules** | Two steps: a request with a reason, which applies nothing, then its confirmation by the same person within 15 minutes. A financial event, and every other event that the service refuses, is shown with the cause and without a button. The page never shows the content of an event or a number of attempts. The queue is read when its tab is opened, after a step and on request, never by a timer. A request that waits is not offered a second time. An event that changed nothing is shown as an outcome of its own. A result that is not known is shown as not known and points to the state of the opportunity or its competition, beside the event and before a new confirmation too, until a later run has a known end. Before a publication or an activation is confirmed for the competitions, the page asks to look at the opportunity itself: a cancellation that never arrived is not known there. A failed reading of the queue never says what became of a command. While the setting is off the queue is not read; the earlier requests stay readable. |
| **Status** | **Implementable**; without effect while the server setting is off |

---

### 3.10 Audit & Compliance — «ممیزی و انطباق»

#### 3.10.1 Audit Log search

| Field | Content |
|---|---|
| **Title** | «جستجوی سجل ممیزی» / Audit Log search |
| **Route** | `/audit/search` |
| **Description** | Search and view immutable, append-only audit records for critical actions, admin interventions, security events, and sensitive access. |
| **Roles / permissions** | `audit:view` (day-one `super_admin`) (**D-071**). |
| **Key rules** | Append-only / no MVP hard-delete (**D-101**). MVP coverage is critical actions + identified sensitive reads (**D-072**), not “all reads/writes.” One-year retention clock at record `timestamp` (**D-100**). The page shows the records of the Admin Panel only and says so; what the services record follows as a second source (`audit-log.md` §12.4). Every search is recorded before its result is shown. Range, kind of work and result stand in the page address; the text searched for never does. |
| **Status** | **Live**, for a holder of the key |

#### 3.10.2 Audit Log export

| Field | Content |
|---|---|
| **Title** | «خروجی سجل ممیزی» / Audit Log export |
| **Route** | `/audit/export` |
| **Description** | Generate/export audit reports (CSV/JSON per **D-071**; PDF/Excel also named in `audit-log.md`). |
| **Roles / permissions** | `audit:export` (day-one `super_admin`) (**D-071**). |
| **Key rules** | **D-117:** fail-closed — durable audit capture **before** releasing export bytes. Secrets (SMTP passwords, TOTP, etc.) must never appear in exports. Export file retention OPEN. |
| **Status** | **Proposed** |

#### 3.10.3 Audit archive retrieval

| Field | Content |
|---|---|
| **Title** | «بازیابی بایگانی ممیزی» / Audit archive retrieval |
| **Route** | `/audit/archive` |
| **Description** | Access archived audit records after cold-archive transition, still gated by `audit:view` / `audit:export`. |
| **Roles / permissions** | `audit:view` / `audit:export`. |
| **Key rules** | Cold archive; no MVP hard-delete (**D-100** / **D-101**). Investigation holds OPEN. |
| **Status** | **Proposed** |

---

## 5. Cross-cutting “must not appear” / **Excluded** checklist

| Item | Decision / source |
|---|---|
| Competition-time / bidding-deadline extension enablement | **D-023** / **D-025** |
| Per-opportunity reserve invitation blocked/human-approval modes | **D-039** |
| Score-band / loyalty / customer club live config | **D-053** |
| Prepayment / deposits / guarantee collection | **D-026** |
| Platform refund workflow | **D-031** |
| Debt waiver / write-off | **D-032** |
| Online payment gateway enablement (MVP) | `admin-panel.md` §6 |
| Fee min/max caps, discounts, exemptions, tax, late charges (MVP) | **D-044** |
| Any signature step, signature status or "mark signed" action for a transaction | **D-288**, **D-291** |
| Speculative disabled menu placeholders | `admin-design-system.md` §1.6 |
| Hard-delete of core business/audit records | `admin-panel.md` §9 |
| Incomplete-registration deactivation as executable without D-124 key + integrations | **D-124** / `user-registration-authentication.md` §10 |
| Super Admin recovery as public panel feature | **D-131** |
| Second Super Admin create/promote | **D-130** |
| Main-app registration / email-OTP verification UX inside Admin Panel | `user-registration-authentication.md` §1, §4.1 |
| Admin “manual verify email”, “admin resend registration OTP”, or undocumented OTP-limit overrides | No authorizing Decision found in reviewed docs |
| Generic outbound SMS gateway editor in **live** sidebar | **D-139** selected Finnotext delivery; a generic SMS gateway editor remains unapproved; `notifications.md` §2 |

---

## 6. Open Questions / Ambiguities for Owner Review

Do **not** treat the following as settled by this proposal. Prioritized for the registration-email / communications gap first.

### 6.1 Prioritized — registration email & providers (blocks treating registration email as Admin-complete)

1. **SMTP Permission Catalog key** for **D-128** / **D-129**: settled as **`smtp:manage`** (`rbac.md` §15). Day-one holder remains `super_admin` with explicit D-129 grantability.
2. **SMTP operational OPEN details** (`admin-panel.md` §10): dual-control for credential changes; TLS/field catalog beyond host/port/user/from; secret-reference shape in drafts/publish; restart/refresh; safe test-send; rollback. **Deferred** — do not invent in SMTP UI. Core write-only settings under `smtp:manage` are implementable without these.
3. **Registration email template + event mapping completeness** (`notifications.md` §§3, 10): purpose exists (`user-registration-authentication.md` §14.2 / §17.1.7), but complete template text, template-approval workflow, and full event→recipient→template matrix remain OPEN. Blocks claiming end-to-end Admin configuration coverage.
4. **Registration verification-email delivery report (§2.5 / D-133):** fields, full recipient email, **`registration_email_delivery:view`**, orthogonality to `smtp:manage`, delivery≠verification, and **180-day automatic retention** are **settled**. Still **OPEN:** export; advanced search/filter; provider SLAs; per-row view audit; broader non-registration dispatch monitoring.
5. **Destination- and network-based OTP throttling parameters** (`user-registration-authentication.md` §5.2): numerical limits remain unresolved (distinct from the settled per-challenge table). Blocks claiming full OTP anti-abuse policy closure; not an Admin menu inventable default.
6. **Whether any Admin override** of OTP expiry / attempt / resend rules is ever intended. No current Decision authorizes it; confirm **Excluded** permanently or open a Decision.
7. **Outbound SMS provider selection** is confirmed by **D-139** (Finnotech Finnotext delivery). Historical **D-121** remains the earlier open mapping. Admin authorization for a generic SMS-gateway editor is still not approved. Until that editor is approved: **Excluded** from live nav (§3.6.8). Finnotech credential administration is `/system/external-services/finnotech`.

### 6.2 Other OPEN items retained from prior proposal

8. **Complete Permission Catalog ↔ UI mapping** for screens beyond `rbac.md` §15.
9. **D-124 catalog keys** for foreign identity/mobile review, email replacement, incomplete-registration deactivation.
10. **Config rollback and concurrent publish** (**D-057** / **D-069**).
11. **Post-lock exceptional amendment** procedure (not settled by **D-069** alone).
12. **Approver reminder** clock-start, repetition, reassignment (**D-021**).
13. **KYC SLA** numeric defaults and escalation recipients.
14. **Foreign-document operational procedures** (queue exists; depth OPEN).
15. **E-signature** integration: closed, withdrawn by **D-288**.
16. **Dispute / exception** authority and concrete workflows.
17. **BI KPI catalog**, refresh, drill-down, report-level keys.
18. **Administrative account CRUD** beyond singleton Super Admin (`user-stories/super-admin.md` §3 reserved).
19. **Emergency intervention** catalog / dual-control.
20. **External contract tracking** field-level Admin actors.
21. **Audit export** filters/layouts/limits/redaction/signing/download expiry; exported-file retention.
22. **Ticket system** — human role vs integration identity; product scope.
23. **Route naming:** root-relative vs `/admin/...` prefix on the separate Admin domain.
24. **Official bank account display/config** for receipt instructions — ownership unclear in reviewed docs.
25. Confirm **`Docs/rbac.md`** remains sole RBAC owner (`08-rbac.md` does not exist).

---

## 7. Change summary (this revision)

| Change | Location |
|---|---|
| Recorded owner Decision **D-133** for registration verification-email **delivery** report: full recipient email; status/timestamp/error; `registration_email_delivery:view`; orthogonal to `smtp:manage`; delivery ≠ verification | **§2.5**, §1.4–1.5, §2.2, §3.6.4, §6.1 |
| Absolute prohibition on OTP/tokens/bodies/SMTP secrets in report surfaces; sanitize delivery errors | §2.5, §3.6.4 |
| Marked report **Approved and implementable** and **live-nav eligible** when implemented and authorized | §2.5, §3.6.4 |
| Settled **180-day** retention; left export, advanced filters, provider SLAs, per-row view audit, broader dispatch monitoring **OPEN** | §2.5, §6.1 |
| Preserved IA-acceptance vs implementation distinction; SMTP/`smtp:manage` boundaries; no Admin manual verify/resend OTP | Header, §2.4, §3.6.7, §5 |

**Registration-email completeness:** SMTP (`smtp:manage`) and the D-133 delivery **report** are documented and implemented for the authorized development surfaces. Template/matrix completeness, deferred SMTP ops details, destination/network throttling, and D-133 OPEN lifecycle items remain unresolved.

---

## 8. Documents checked (this revision)

| Document | Sections / decisions consulted |
|---|---|
| `agent.md` | Remote-first / no invented decisions / Docs authority |
| `Docs/admin-menu.md` | Updated in place (canonical) |
| `Docs/admin-panel.md` | Communications; SMTP (**D-128**/**D-129**); delivery report (**D-133**) |
| `Docs/admin-design-system.md` | §1.6 live nav |
| `Docs/user-registration-authentication.md` | §14.2 delivery vs verification; OTP rules |
| `Docs/notifications.md` | §7–§10 delivery monitoring / Admin |
| `Docs/rbac.md` | §12; §15 (`smtp:manage`, **`registration_email_delivery:view`**, **D-133**) |
| `Docs/architecture.md` | §2.5 notification-service; §8.4–§8.5 |
| `Docs/audit-log.md` | Secret prohibition; delivery vs audit |
| `Docs/documentation-governance.md` | Decision Log **D-133** |

---

## 9. Document control

| Item | Value |
|---|---|
| Document type | Owner-accepted **IA baseline** (menu map); per-item statuses still gate implementation |
| Path | `Docs/admin-menu.md` |
| Primary capability owner | `admin-panel.md` |
| Permission owner | `rbac.md` |
| Presentation owner | `admin-design-system.md` |
| Related domain owners | `kyc-eligibility.md`, `user-registration-authentication.md`, `opportunity-publishing.md`, `competition-rules.md`, `fees-invoices-payment.md`, `fx-rate-policy.md`, `commitment-contract-tracking.md`, `notifications.md`, `audit-log.md`, `user-stories/super-admin.md`, `architecture.md` §8.5 |
| Implementation | **Not authorized by this file alone** |

When an owner decision settles an OPEN item above, update this proposal **and** the authoritative domain/RBAC document in the same change per `documentation-governance.md`.
