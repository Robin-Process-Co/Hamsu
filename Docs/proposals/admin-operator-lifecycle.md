# Admin operator account lifecycle — decision package (DRAFT)

- **Status:** DRAFT proposal for owner approval. Nothing here is approved, implemented or deployed.
- **Prepared:** 2026-12-23, against `main` at `ac5bf20`.
- **Scope of this phase:** analysis and specification only. No account was created, no Keycloak setting was changed, no code was written for this proposal.
- **Decision identifier:** none is assigned. The owner assigns one at approval. D-153 and D-154 are reserved by the configuration-platform work and are not used here. Below, the proposed decision is called **"the operator decision"**.

## 1. Why a decision is needed

Today the Admin Panel can only be used by the singleton Super Admin.

- `loginAdmin` (`admin/src/lib/admin-auth-service.ts`) calls `ensureSingletonRow` for every sign-in. Any Admin IdP user other than the singleton is refused (`SINGLETON_VIOLATED`).
- `admin-panel.md` (D-133 section) marks non-Super-Admin interactive login **"BLOCKED / incomplete"** and forbids inventing provisioning UI or a session-minting API.
- `admin-menu.md` §3.8.2 proposes the page `/security/admin-accounts` («حساب‌های مدیران پنل») but leaves operator scenarios unwritten.
- The Admin realm holds one human account (`hamsuadmin`) and three service accounts.

Effects that already block delivered work:

- Permissions granted under D-129, D-133 and D-149 cannot be used by anyone, because nobody but the Super Admin can sign in and the Super Admin cannot grant to itself.
- D-150 maker-checker needs at least two distinct operators. It cannot be exercised.
- The configuration approval and publication workflow (Agent2) and support or notification administration (Agent3) need real operators.

### 1.1 Findings in the current implementation that this package must address

| # | Finding | Evidence | Risk |
|---|---|---|---|
| F1 | The Admin Panel talks to the Admin Keycloak with the **master-realm admin account** through `admin-cli` (`masterAdminToken` in `admin/src/lib/admin-idp.ts`). `admin-panel` receives `KEYCLOAK_ADMIN_ADMIN_USER` and `KEYCLOAK_ADMIN_ADMIN_PASSWORD` in `docker-compose.dev.yml`. | code and Compose | A compromise of the Admin web app gives full control of the Admin IdP, including creating a second Super Admin outside every application check. This conflicts with "no unrestricted realm-management privileges" for the operator feature. |
| F2 | Brute-force detection is not configured in the `hamsu-admin` realm (`bruteForceProtected` absent, so Keycloak's default `false` applies). The Admin app has no own throttle on `/api/auth/login`. | `infra/keycloak/hamsu-admin-realm.json`, `admin/src/pages/api/auth/` | Online password guessing is limited only by the TOTP second factor. |
| F3 | D-056 mutual exclusion is documented in `architecture.md`, `rbac.md` and `admin-panel.md` but enforced nowhere: neither Admin provisioning nor Main registration checks the other plane. | code search | Becomes a live gap the moment a second Admin account can be created. |
| F4 | In the development environment the owner holds both the Admin Super Admin (`hamsuadmin`) and a Main account. | live sessions in this task | Strict D-056 enforcement would flag the owner. A development rule for test identities is needed (§10, decision O-12). |
| F5 | The Admin app writes the TOTP secret into Keycloak itself (`putOtpCredential`) and Keycloak verifies the code during the direct grant. Whether Keycloak refuses a code reused inside its window depends on the realm OTP policy (`otpPolicyCodeReusable`), which the realm file does not set. | `admin-idp.ts`, realm file | Possible TOTP replay inside one 30-second window. To be verified on Keycloak 26.8.4 during implementation. |

## 2. Proposed decision text

> **The operator decision — Admin operator accounts and their lifecycle.**
>
> 1. **Operators exist.** Besides the singleton Super Admin (D-130), the Admin identity system may hold **Admin operator accounts**. Each belongs to exactly one natural person, is never shared, and is attributable in every audit record by its stable Admin IdP subject identifier.
> 2. **Only the Super Admin manages operators.** Creation, suspension, reactivation, session revocation and credential recovery of operators are Super Admin actions in the Admin Panel. No permission key delegates them in this decision. An operator cannot act on any operator account, including its own beyond its own setup and password change.
> 3. **No second Super Admin.** Operator management never assigns the `super_admin` role, never promotes an account, and refuses any username or subject that belongs to the singleton. D-130 item 3 is unchanged.
> 4. **No implicit permissions.** A new operator holds no business permission. Every permission comes from an explicit, audited grant by the Super Admin through the existing permission-management path (D-129, D-133, D-149). Self-grant stays forbidden. Grants keep being re-resolved on every request.
> 5. **Setup like the Super Admin.** An operator starts with a temporary credential, must replace it, must enroll TOTP and verify one code, and only then reaches any page or API beyond setup. The D-130 setup gates (server-side, restart-safe, bypass-proof) apply to operators unchanged.
> 6. **Interactive sign-in only.** Operators sign in through the same password + TOTP journey as the Super Admin. No endpoint creates a session for a username. Test fixtures remain test-only and never count as acceptance.
> 7. **Suspension is immediate.** A suspended operator cannot sign in, and every existing session, refresh token and pending login challenge of that operator is revoked at suspension. Reactivation restores sign-in but not sessions. Grants are kept during suspension and take effect again only after reactivation.
> 8. **Recovery is Super Admin–initiated.** A lost password or authenticator is recovered by the Super Admin issuing a new temporary credential and/or clearing TOTP. The operator then repeats the unfinished setup steps. Self-service recovery is not approved. D-131 (server-operated recovery of the Super Admin) is unchanged.
> 9. **D-056 is enforced in both directions.** Admin operator creation is refused when the person's identifiers match a Main account, and Main identity binding is refused when the identifiers match an Admin account, through the mechanism in this decision package (§5).
> 10. **Least privilege towards the IdP.** The Admin Panel manages operator accounts through a dedicated Admin-realm client restricted to operator user management. The Admin Panel does not hold master-realm or unrestricted realm-management credentials.
> 11. **Audit.** Every lifecycle action, attempt and refusal is written to the Admin Panel audit (`admin_panel_audit`) without passwords, TOTP secrets, temporary credentials or personal identifiers in clear text.

## 3. Amendments to existing decisions and documents

| Decision or document | Today | Amendment |
|---|---|---|
| **D-130** item 2, and `admin-panel.md` "Operator interactive login — BLOCKED / incomplete" | Only the Super Admin bootstrap subsection is approved; other operator workflows must not be invented. | Approve the operator stories of §4 as a new section of `user-stories/super-admin.md` (or a sibling `user-stories/admin-operator.md`). Replace the BLOCKED paragraph with a pointer to the operator decision. Items 3–9 of D-130 are unchanged. |
| **D-130** "explicitly unresolved": password-complexity and TOTP parameter catalogs | Unresolved. | Operators need a password policy and fixed TOTP parameters. Decide them (O-4, O-5). The same policy then also applies to the Super Admin's next password change. |
| **D-131** | Server-operated reset of the singleton only. | No change. Operator recovery is a separate, in-app, Super Admin–initiated path (§4 story OP-9). |
| **D-056** | Mutual exclusion required; mechanism not specified ("does not invent the operational KYC/HR process"). | Add the enforcement mechanism of §5: identifiers collected, keyed digests, Admin → Main check at creation, Main ← Admin exclusion list at identity binding, periodic re-check. The proof that the identifiers belong to the person stays an organisational process of the Super Admin (O-9). |
| **D-057** | Admin DB holds Admin authentication or IdP state, audit and configuration drafts. | Confirm the operator registry is "Admin authentication/IdP state". New: the one-way publication of D-056 **exclusion digests** to identity-service is a second kind of one-way Admin → Main data besides configuration (O-10). |
| **D-058 / D-059** | Admin reads Main databases; writes go through Main command APIs. | The Admin → Main D-056 check is a read under D-058 (identity read-only connection already used by D-142). Publishing exclusion digests is a write and goes through an identity-service command API with its own command client (D-141 pattern). |
| **D-060** | Command APIs validate Admin IdP tokens and audit the operator id. | Operator identity contract (§6.4): the operator id passed to every command API is the Admin IdP `sub`. It is stable for the life of the account and never reused. |
| **D-129 / D-133 / D-149** | Grants by `super_admin` to "another administrative user". | No change to the rule. Grant targets must be operator accounts in the registry and not suspended or offboarded (§6.3). |
| **D-150** | Maker-checker on template publication. | No change. Acceptance needs two distinct operators (§9). |
| `architecture.md` §8.5 | No statement on the Admin Panel's IdP privileges. | Add: the Admin Panel holds no master-realm or unrestricted realm-management credential; operator management uses the restricted provisioning client (§6.1). |
| `admin-menu.md` §3.8.2 | Proposed, operator scenarios unwritten. | Point to the operator decision and to the UI of §7. |
| `rbac.md` §4.4 and §12 | `operator` role title; custom roles. | No change. An "operator account" is an Admin identity, not the `operator` business role. Custom roles stay out of scope. |
| `audit-log.md` | Admin audit events. | Add the events of §6.6. |

## 4. User stories

Actors: **SA** = the singleton Super Admin. **OP** = an Admin operator. All screens are Persian, inside the existing Admin shell.

| ID | Story | Acceptance highlights |
|---|---|---|
| OP-1 | As SA, I create an operator account for a named person so that they can work in the Admin Panel without my credentials. | Unique username. Display name, work email, mobile and identity identifier required. D-056 check passes. Account starts in `setup_password` with no permission. Audited. |
| OP-2 | As SA, I hand the operator a temporary credential through a channel outside the Admin Panel. | The credential is shown once (or sent, per O-2), never stored by Hamsu, expires after the agreed time, and is never in logs, audit or URLs. |
| OP-3 | As OP, I sign in with the temporary credential and must replace it before anything else. | Only the password-change step is reachable. The temporary credential stops working at once. |
| OP-4 | As OP, I enroll an authenticator and confirm one code before I can use the panel. | Only the TOTP step is reachable. Interrupted setup resumes at the unfinished step. |
| OP-5 | As OP, I sign in with password and TOTP. | Same journey and session rules as SA (30 min idle, 12 h absolute). Wrong password or code increases the lockout counter. |
| OP-6 | As OP without grants, I see the dashboard and my own account only. | Every business page shows the existing "no permission" state. Business APIs return 403. |
| OP-7 | As SA, I grant and revoke permissions for an operator. | Existing `/security/permissions` flow. The operator sees the change on the next request without signing in again. Self-grant refused. |
| OP-8 | As SA, I suspend and reactivate an operator. | Suspension needs a reason, revokes all sessions and blocks sign-in at once. Reactivation needs a reason and restores sign-in only. |
| OP-9 | As SA, I recover an operator who lost their password or authenticator. | New temporary credential and/or TOTP cleared. Sessions revoked. Operator repeats the unfinished setup. Grants kept. |
| OP-10 | As SA, I see an operator's sessions and end them. | List with start time, last activity and IP. Ending one or all is immediate. |
| OP-11 | As SA, I read an operator's history. | Lifecycle events, grants and revocations, sign-ins and refusals, from `admin_panel_audit`. Read-only. |
| OP-12 | As OP, I change my own password. | Requires current password and TOTP. Other sessions of the operator are revoked. |
| OP-13 | As the system, I refuse a second Super Admin and any account that breaks D-056. | Server-side refusal with an audited reason, in both planes. |

Out of scope (not proposed): self-service password or TOTP recovery, operator deletion, Super Admin succession, delegation of operator management, custom roles, IP restrictions, English Admin localisation.

## 5. D-056 enforcement

### 5.1 Identifiers

At creation SA enters:

- **identity identifier**: Iranian national ID, or passport number plus issuing country for a non-Iranian person
- **mobile number** (E.164) and **work email**

These are the identifiers Main binds to a natural person (`user-registration-authentication.md`, `data-models.md` §2.11).

Admin stores only:

- a **keyed digest** of each normalised identifier: HMAC-SHA-256 with a key held in Vault and delivered to the Admin Panel and identity-service only
- a masked hint for display (for example the last three digits)

The clear values pass through the request and are not stored or logged. The work email is stored in clear for contact (O-11).

### 5.2 Admin → Main (at creation, and on change of identifiers)

1. The Admin backend reads identity through the existing read-only identity connection (D-058, as used by D-142).
2. It looks for any Main `user_account` whose national ID or passport, mobile or email matches.
3. Recommended rule (O-8): refuse when the match is any Main account that is not finally deactivated. A restricted account can later become a trading identity, so it is refused too.
4. Fail closed: if the identity database cannot be read, creation is refused (`D056_CHECK_UNAVAILABLE`).
5. The audit records only the outcome and which identifier kind matched, never the value.

### 5.3 Main ← Admin (at Main identity binding)

Main has no path into the Admin DB (D-058), so the Admin side publishes, one way, the set of exclusion digests to identity-service:

- **command**: `PUT /internal/admin/identity-exclusions/{digestId}` and `DELETE` (only after offboarding, if O-7 allows), on the identity-service backend network, not routed through Kong
- **authentication**: a new command client and audience (D-141 pattern; for example `hamsu-admin-identity-exclusion` / `hamsu-identity-exclusion`), secret in Vault, delivered by `vault-agent-admin`
- **identity-service** stores digests only, computed with the same Vault key. It refuses, with a neutral message that does not reveal the reason (preserves account-enumeration protection):
  - registration-time binding of a matching email or mobile
  - KYC completion with a matching national ID or passport
  - email or mobile replacement to a matching value
- **retry**: a publication failure leaves the operator in `provisioning` and creation is not completed. A digest that cannot be published blocks activation (fail closed).

### 5.4 Re-check

- A scheduled job re-runs §5.2 for every non-offboarded operator.
- Identity-service re-checks existing Main accounts against new digests.
- A conflict found later suspends the operator automatically (recommended, O-8) and is reported to SA. The Main account is not changed automatically, since Main account actions belong to their own owners.

## 6. Architecture

### 6.1 Responsibilities and the provisioning client

| Component | Holds | Does not hold |
|---|---|---|
| **Admin IdP** (`keycloak-admin`, realm `hamsu-admin`) | Username, password hash, TOTP credential, enabled flag, IdP sessions, brute-force counters, realm role `super_admin` (singleton only), user attribute `hamsu_account_kind=operator`. | Permissions, lifecycle reasons, identifiers. |
| **Admin DB** | Operator registry (§6.2), lifecycle state and reasons, setup timestamps, D-056 digests, grants (`admin_permission_grant`), sessions (`admin_auth_session`), login challenges, audit. | Passwords, TOTP secrets, temporary credentials, clear identity identifiers. |
| **Vault** | Provisioning client secret, D-056 HMAC key, exclusion command client secret. | — |

**Provisioning client** (new, `hamsu-admin-operator-provisioner`, confidential, service account only, `fullScopeAllowed: false`):

- Service-account roles from `realm-management` limited to user management: `view-users`, `query-users`, `manage-users`.
- `manage-users` alone would still allow mapping the realm role `super_admin`. It is therefore restricted with Keycloak **fine-grained admin permissions (v2)**: the client may manage only users in the group `operators` and may map **no** roles. This must be verified on the deployed Keycloak 26.8.4 before implementation. If the restriction cannot be expressed, see O-3.
- Defence in depth: the Admin code never calls role-mapping endpoints for operators, and every sign-in and reconciliation verifies that the set of `super_admin` holders is exactly the singleton (existing `listSuperAdminUsers` check).
- **Migration**: the Admin Panel's existing IdP calls (`findUserById`, `listSuperAdminUsers`, OTP credential management, logout of user sessions) move to this client. `KEYCLOAK_ADMIN_ADMIN_*` is removed from the `admin-panel` service. Master credentials stay only with the server-side bootstrap and D-131 recovery tooling.
- **Super Admin vs. operator**: the client cannot reset the Super Admin's credentials if the singleton is kept outside the `operators` group. The Super Admin's own password change and TOTP setup then still need a path. Recommended: Super Admin self-service setup keeps using the narrow existing calls through the provisioning client with a separate fine-grained permission scoped to the singleton user only (O-3).

### 6.2 Data model (Admin DB)

```sql
CREATE TABLE admin_operator_account (
  operator_id            UUID PRIMARY KEY,            -- = Admin IdP sub; stable, never reused
  username               TEXT NOT NULL UNIQUE,        -- lower-case, [a-z0-9._-]{3,64}
  display_name           TEXT NOT NULL,
  work_email             TEXT NOT NULL,
  status                 TEXT NOT NULL CHECK (status IN
                           ('provisioning','setup_password','setup_totp','active','suspended','offboarded')),
  temp_credential_expires_at TIMESTAMPTZ NULL,
  password_changed_at    TIMESTAMPTZ NULL,
  totp_verified_at       TIMESTAMPTZ NULL,
  status_reason          TEXT NULL,                   -- free text from SA, no secrets
  created_by             TEXT NOT NULL,               -- SA sub
  created_at             TIMESTAMPTZ NOT NULL,
  updated_at             TIMESTAMPTZ NOT NULL,
  version                INTEGER NOT NULL DEFAULT 0   -- optimistic lock against concurrent actions
);
CREATE TABLE admin_operator_identity_digest (
  operator_id  UUID NOT NULL REFERENCES admin_operator_account(operator_id),
  kind         TEXT NOT NULL CHECK (kind IN ('national_id','passport','mobile','email')),
  digest       BYTEA NOT NULL,           -- HMAC-SHA-256(Vault key, normalised value)
  hint         TEXT NOT NULL,            -- masked, display only
  published_at TIMESTAMPTZ NULL,         -- §5.3
  PRIMARY KEY (operator_id, kind)
);
CREATE UNIQUE INDEX admin_operator_identity_digest_unique ON admin_operator_identity_digest (kind, digest);
```

Changes to existing tables:

- `admin_auth_session`: add `principal_kind TEXT NOT NULL CHECK (principal_kind IN ('super_admin','operator'))`.
- `admin_permission_grant`: unchanged. The grant API additionally requires the grantee to be a registry row with status not `suspended`/`offboarded`.

**Lifecycle states.**
- **provisioning**:
  - → `setup_password` when the IdP user exists and the D-056 digests are published
  - → stays `provisioning` on failure, retryable by SA
- **setup_password** → `setup_totp` when the operator changes the password.
- **setup_totp** → `active` when a code is verified.
- **active** → `suspended` when SA suspends it, or on an automatic D-056 conflict.
- **suspended** → returns to the state the account was in before suspension, when SA reactivates it.
- Recovery (any state except `offboarded`):
  - → `setup_password` with a new temporary credential
  - or → `setup_totp` if only TOTP was cleared
- **offboarded** is terminal and only exists if O-7 approves it. Accounts are not deleted, so attribution stays.

### 6.3 Authentication and setup gates

- `loginAdmin` resolves the principal after the Keycloak password grant:
  - the subject is the singleton → existing path
  - the subject is a registry row → operator path
  - anything else → refused (`UNKNOWN_ADMIN_PRINCIPAL`), audited, and flagged for reconciliation
- Operator path:
  - status `suspended`, `offboarded` or `provisioning` → refused with a neutral message
  - `setup_password` past `temp_credential_expires_at` → refused, SA must reissue
  - otherwise the existing `deriveState` and setup gates apply
- Sessions, idle and absolute limits, challenge cookies and middleware probes are the same code as for the Super Admin.
- `loadSession` additionally checks, on every request, that an operator registry row exists and is in an allowed state. Grants are already re-resolved on each request.
- Super Admin–only endpoints (operators, grants, SMTP, Finnotech) check `principal_kind = 'super_admin'` and the singleton, as today.

### 6.4 Operator identity contract (for Agent2, Agent3 and every command API)

- `operatorId` is the Admin IdP `sub` (UUID). It is the same value as `admin_operator_account.operator_id` and `admin_auth_session.keycloak_user_id`.
- It is stable for the account's life and is never reassigned.
- Command calls carry it in the existing `x-admin-operator-id` header with the command-client token, plus `x-admin-permission` (D-141 pattern).
- Main-plane services store `operatorId` for audit and maker-checker comparisons. They never receive the username, display name, email or identifiers.
- Maker-checker comparisons (D-150, and the configuration approval workflow) compare `operatorId` values. Two different accounts are two different people by the operator decision, item 1.
- The Super Admin also has an `operatorId` (its `sub`). A Super Admin holds no business keys by default (D-149).

### 6.5 Brute-force and replay protection

- Enable Keycloak brute-force detection on `hamsu-admin`. Values are decided in O-6. Recommended: temporary lockout after 5 failures, wait increment 60 s, maximum wait 15 min, failure reset 12 h, no permanent lockout. Permanent lockout would let an attacker lock the Super Admin out.
- An Admin-side throttle on `/api/auth/login` per username and per source IP, stored in Admin DB so it holds across replicas.
- TOTP: set `otpPolicyCodeReusable: false` explicitly and keep the parameters the Super Admin already uses (6 digits, 30 s, HmacSHA1) unless O-5 changes them.
- Login challenges: existing single-use, 300 s, consumed on success.
- Temporary credentials: at least 20 random characters from a CSPRNG, set as a Keycloak temporary password, expiry enforced by Admin DB (O-2), never stored by Hamsu.

### 6.6 Audit events (`admin_panel_audit`)

Each event records actor `sub`, target `operator_id`, IP, status (`success` / `denied` / `failed`) and a `detail` without secrets or clear identifiers.

| Action | When |
|---|---|
| `admin.operator.create` | Creation attempt and outcome (includes `d056_result`, never values). |
| `admin.operator.temp_credential.issue` | Creation and recovery; detail `{expiresAt}` only. |
| `admin.operator.suspend` / `admin.operator.reactivate` | With `reason`. |
| `admin.operator.session.revoke` | One session or all. |
| `admin.operator.recovery` | `{kind: password|totp|both}`. |
| `admin.operator.d056.conflict` | Re-check found a conflict; automatic suspension follows. |
| `admin.operator.reconcile` | Orphan IdP user, missing IdP user, enabled-flag mismatch, extra `super_admin` holder. |
| `admin.login`, `admin.logout`, `admin.setup.*` | Existing, with `principalKind` added. |
| `admin.permission.grant` / `admin.permission.revoke` | Existing. |

### 6.7 Failure handling and reconciliation

**Creation steps.** Creation is a recorded sequence; each step is idempotent and keyed by `operator_id`:

1. Insert the registry row (`provisioning`) and the digests.
2. Create the IdP user disabled, in group `operators`, with attribute `hamsu_account_kind=operator`.
3. Set the temporary password.
4. Publish the digests (§5.3).
5. Enable the IdP user.
6. Set `setup_password`.

**Failure.** A failure stops at the failed step and leaves `provisioning`. SA can retry or abandon. An abandoned row stays, with the IdP user disabled, for attribution. Nothing is deleted automatically.

**State changes.** Suspension writes the Admin DB first (status, session revocation), then disables the IdP user and logs out its IdP sessions. If the IdP step fails, the Admin DB state still refuses every request, and the reconciliation job repeats the IdP step. Reactivation runs in the reverse order.

**Reconciliation.** A periodic job, also run at Admin startup, compares the IdP and the registry.
- Admin DB is authoritative for status; the IdP is authoritative for credentials.
  - An IdP user that is neither the singleton, a service account nor in the registry is disabled and reported.
  - A registry row whose IdP user is missing is suspended and reported.
  - An enabled-flag mismatch is corrected towards the Admin DB.
  - More than one `super_admin` holder raises `SINGLETON_VIOLATED`, and sign-in fails closed (existing behaviour).
- Concurrent actions on one operator use the row's `version` (optimistic lock). The loser receives `CONFLICT` and changes nothing.

## 7. Admin user interface

**Placement.** Under «امنیت و دسترسی», next to «مدیریت مجوزها»:

- **«حساب‌های مدیران پنل»** at `/security/admin-accounts` (route already proposed in `admin-menu.md` §3.8.2)
- visible to the Super Admin only

It reuses `AdminShell`, `Panel`, `Collection` tables, `FieldGrid`, `StatusBanner`, `Button` and the label pattern in `admin-labels.ts`. Persian only, RTL. Long Latin values (usernames, emails) are set in LTR runs.

**List.** Columns:
- نام نمایشی
- نام کاربری
- وضعیت (فعال / در انتظار تعیین رمز / در انتظار فعال‌سازی ورود دومرحله‌ای / معلق / در حال ایجاد)
- مجوزهای فعال (count)
- آخرین ورود
- تاریخ ایجاد

There is a status filter and a search by username or display name. On mobile the table becomes stacked rows. The "create" action sits above the list.

**Create.** Fields:
- نام کاربری, نام نمایشی, ایمیل کاری, شماره همراه
- نوع شناسه (کد ملی / گذرنامه) and the identifier

Rules:
- No permission fields. Grants happen afterwards, so creating an account never grants anything.
- After success, a one-time panel shows the temporary credential (O-2), copy button, expiry, and the warning «این رمز فقط یک بار نمایش داده می‌شود».
- A D-056 refusal shows «ایجاد حساب ممکن نیست: این شخص در سامانهٔ اصلی حساب دارد.», with no detail about which account.

**Detail tabs.**

| Tab | Contents |
|---|---|
| خلاصه | Status, setup progress (رمز / ورود دومرحله‌ای), identifier hints, created by and when. Actions «تعلیق», «فعال‌سازی دوباره», «بازیابی رمز», «بازنشانی ورود دومرحله‌ای». Each needs a reason and a confirmation dialog. |
| مجوزها | Active grants with Persian names, «اعطا» and «لغو» using the existing grant API. Suspended accounts show grants read-only. |
| نشست‌ها | Active sessions: start, last activity, IP. «پایان نشست» per row and «پایان همهٔ نشست‌ها». |
| تاریخچه | Audit events for this operator, newest first, read-only. |

**Operator's own view.** An operator sees «حساب من» with their own setup state and the password change only.

## 8. API contracts (Admin Panel internal, Next.js API routes)

**Common rules.**
- Every route requires an Admin session, completed setup, and the singleton Super Admin, except the self routes.
- Responses use `Cache-Control: no-store`.
- Errors are `{code, message}` with Persian messages from `admin-labels.ts`.

| Method and path | Body or query | Success | Errors |
|---|---|---|---|
| `GET /api/admin-accounts` | `status?`, `q?`, `cursor?` | 200 `{items:[{operatorId, username, displayName, status, activeGrantCount, lastLoginAt, createdAt}], nextCursor}` | 401, 403 |
| `POST /api/admin-accounts` | `{username, displayName, workEmail, mobile, identity:{kind:'national_id'|'passport', value, country?}}` | 201 `{operatorId, status, temporaryCredential, expiresAt}` (credential only if O-2 = display once) | 400 `VALIDATION`, 409 `USERNAME_TAKEN`, 409 `D056_CONFLICT`, 503 `D056_CHECK_UNAVAILABLE`, 403 `SUPER_ADMIN_FORBIDDEN`, 502 `IDP_UNAVAILABLE` |
| `GET /api/admin-accounts/{id}` | — | 200 detail with setup state and identifier hints | 404 |
| `POST /api/admin-accounts/{id}/retry` | — | 200 | 409 `NOT_PROVISIONING` |
| `POST /api/admin-accounts/{id}/suspend` | `{reason}` | 200 | 409 `INVALID_STATE`, 409 `CONFLICT` |
| `POST /api/admin-accounts/{id}/reactivate` | `{reason}` | 200 | 409 `INVALID_STATE`, 409 `D056_CONFLICT` |
| `POST /api/admin-accounts/{id}/recovery` | `{kind:'password'|'totp'|'both', reason}` | 200 `{temporaryCredential?, expiresAt?}` | 409 `INVALID_STATE` |
| `GET /api/admin-accounts/{id}/sessions` | — | 200 `{items:[{sessionId, createdAt, lastActivityAt, ip}]}` | 404 |
| `DELETE /api/admin-accounts/{id}/sessions/{sessionId}` or `/sessions` | — | 204 | 404 |
| `GET /api/admin-accounts/{id}/audit` | `cursor?` | 200 events | 404 |
| `POST /api/rbac/grants` (existing) | unchanged | unchanged | + 409 `GRANTEE_NOT_OPERATOR`, 409 `GRANTEE_SUSPENDED` |
| `POST /api/auth/setup/password`, `/totp/*` (existing) | unchanged | serve operators too | unchanged |
| `POST /api/auth/password` (self) | `{currentPassword, newPassword, totp}` | 204, other sessions revoked | 400, 401 |

Identity-service (Main plane, internal network only, command client of §5.3):

- `PUT /internal/admin/identity-exclusions/{digestId}`, body `{kind, digest}`, returns 204
- `DELETE /internal/admin/identity-exclusions/{digestId}`, returns 204, only if O-7 allows

## 9. Permission boundaries

| Capability | Super Admin | Operator | Notes |
|---|---|---|---|
| Create, suspend, reactivate, recover operators; end their sessions | yes | no | No delegable key in this decision (O-1). |
| Grant or revoke permission keys | yes, never to itself | no | D-129, D-133, D-149 unchanged. |
| Create or promote a Super Admin | no | no | D-130. |
| Change own password | yes | yes | TOTP required. |
| Reset own TOTP | no (D-131 server path) | no (SA recovery) | |
| Business keys (`catalog:*`, `kyc:*`, …) | only if granted (D-149: none by default) | only if granted | Same enforcement for both. |
| Read operator audit history | yes | no | Own sign-in history for operators is not proposed. |

## 10. Remaining owner decisions

Each has a recommendation; the owner may accept all recommendations at once.

| # | Decision | Recommendation |
|---|---|---|
| O-1 | May operator management be delegated by a permission key? | No. Super Admin only. |
| O-2 | How does the temporary credential reach the operator? | (a) shown once to the Super Admin, who passes it on in person or by a separate channel; expires after 72 h. (b), an email activation link, needs a decision on SMTP and link security and can follow later. |
| O-3 | Provisioning client: is fine-grained admin permissions v2 acceptable, and what if it cannot keep the client from mapping `super_admin` on 26.8.4? | Accept v2. If it cannot be restricted, keep `manage-users`, add the code-level and reconciliation guards of §6.1, and record the residual risk. |
| O-4 | Password policy for Admin accounts. | Minimum 14 characters, not the username, last 5 passwords not reusable, no forced periodic change. |
| O-5 | TOTP parameters. | Keep 6 digits, 30 s, HmacSHA1 (compatible with common authenticator apps), code not reusable. |
| O-6 | Brute-force values. | As §6.5: 5 failures, 60 s increment, 15 min maximum, reset 12 h, no permanent lockout. |
| O-7 | Is there an `offboarded` state, and may its exclusion digests be withdrawn? | Yes to `offboarded`, terminal, account kept. Digests are kept for an agreed time after offboarding, then withdrawn. |
| O-8 | D-056 match rule and later conflicts. | Refuse on a match with any not-finally-deactivated Main account. A conflict found later suspends the operator automatically and notifies the Super Admin. |
| O-9 | Who proves that the identifiers belong to the person? | The Super Admin, outside the system (HR or contract records). The system enforces only the mutual exclusion. |
| O-10 | Approve the one-way exclusion-digest publication to identity-service, its command client, and the Vault HMAC key. | Approve. |
| O-11 | Data kept about operators. | Display name and work email in clear; identifiers as digests plus a masked hint; mobile as digest plus hint. |
| O-12 | Development environment and D-056. | In development only, accounts created for acceptance are labelled `test`. D-056 is enforced on them as in production. The owner's existing pair (`hamsuadmin` plus a Main account) is recorded as a known development exception until production bootstrap is decided. |
| O-13 | Who signs in as the two operators for development acceptance? | Two distinct people, each with their own authenticator. If only the owner is available, the owner may operate both test accounts, and the report states that maker-checker was shown with distinct accounts, not distinct people. |

## 11. Threat assessment

| Threat | Control in this design | Residual risk |
|---|---|---|
| Compromised Admin web app creates a second Super Admin in the IdP | Provisioning client cannot map roles (v2); master credentials removed from `admin-panel`; singleton check on every sign-in and in reconciliation | Depends on O-3 verification. |
| Shared or anonymous operator accounts | One person per account, D-056 identifiers, attributable `sub`, no shared credentials | Organisational (O-9). |
| Self-escalation by an operator | Only the Super Admin grants; self-grant refused; operator routes not reachable by operators | None known. |
| Password guessing | Keycloak brute-force detection, Admin throttle, TOTP | Lockout can be used to annoy a known user (temporary only). |
| TOTP replay | Code not reusable, single-use challenges, short window | Verify on 26.8.4 (F5). |
| Temporary-credential leak | Shown once, not stored, expires, forced change, `no-store` | Depends on how the Super Admin hands it over. |
| Suspended operator keeps working | Admin DB check on every request, session and challenge revocation, IdP disable and session logout | None known. A command already sent to a service before suspension completes. |
| D-056 bypass through a new Main account | Exclusion digests at Main identity binding, periodic re-check | A person can use identifiers not entered at creation (O-9). |
| Disclosure of identifiers | Keyed digests, masked hints, no values in logs or audit, HMAC key in Vault | Key compromise allows dictionary checks of national IDs; key access limited to two services. |
| IdP and Admin DB drift | Ordered, idempotent steps; Admin DB authoritative; reconciliation job | Short windows between steps, closed by fail-closed checks. |
| Account enumeration through D-056 refusal in Main | Neutral refusal message in Main | None known. |

## 12. Implementation plan (after approval)

Each step is a separate PR with tests, CI and dependency-security checks. Each is deployed to development only with the owner's authorisation.

1. **IdP hardening.**
   - Provisioning client with fine-grained permissions, Vault secret and runtime provisioning (extends `admin-runtime-provision.sh`).
   - Move `admin-idp.ts` calls to it and remove `KEYCLOAK_ADMIN_ADMIN_*` from `admin-panel`.
   - Brute-force and OTP policy in the realm.
   - Tests: the client cannot map `super_admin` or touch the singleton's credentials; existing Super Admin sign-in, setup and recovery are unchanged.
2. **Registry and sign-in.**
   - Schema of §6.2; generalise `loginAdmin`, `loadSession` and the setup gates.
   - Self password change.
   - Integration tests on a throwaway Postgres and Keycloak.
3. **Operator management API and UI** (§7, §8), with audit events.
4. **D-056 Admin → Main check** and the Vault HMAC key.
5. **D-056 Main ← Admin exclusions.** Identity-service command, migration, enforcement points and its command client.
6. **Reconciliation job** and automatic suspension on conflict.
7. **Documentation.** Update `user-stories`, `admin-panel.md`, `admin-menu.md`, `rbac.md`, `architecture.md` §8.5, `audit-log.md` and the Decision Log with the approved decision.
8. **Development acceptance** (§13).

## 13. Acceptance criteria (development, interactive, real browser)

Synthetic session fixtures do not count. Every step is done in the deployed Admin Panel by a person signing in. Screenshots must not show credentials or TOTP secrets.

1. The Super Admin creates `catalogoperator` and `catalogreviewer`. Both appear as «در انتظار تعیین رمز» with no permissions.
2. Each operator signs in with the temporary credential, must replace it, and the old credential no longer works.
3. Each enrolls TOTP and verifies a code. Before that, every other page and API is refused (also by direct API call and after restart).
4. Each signs in with password and TOTP. With no grants, catalog and every business page show «مجوز این بخش برای حساب شما ثبت نشده است», and business APIs return 403.
5. The Super Admin grants `catalog:view` + `catalog:manage` to `catalogoperator` and `catalog:view` + `catalog:publish` to `catalogreviewer`. Catalog navigation and data appear on the next request without signing in again.
6. Revoking `catalog:manage` makes edit actions fail at once in the operator's open session.
7. Suspending an operator:
   - ends their open session at the next request
   - makes sign-in fail with a neutral message
   - is recorded in history
   - reactivating restores sign-in only
8. The Super Admin cannot grant to itself (`CANNOT_GRANT_SELF`, Persian message). Creating a user named like the singleton, or giving any account `super_admin`, is refused.
9. Creating an operator with identifiers of an existing Main account is refused (`D056_CONFLICT`). Registering in Main with a published operator email or mobile is refused with the neutral message.
10. Maker-checker (D-150):
    - `catalogoperator` edits a draft template version and cannot publish it.
    - `catalogreviewer` can publish it.
    - An operator holding both keys who edited the version cannot publish it.
    - This step creates and publishes test catalog records, so it needs the owner's separate authorisation for synthetic records.
11. Recovery: after a TOTP reset the operator must enroll again, and the old authenticator's codes fail.
12. Brute force: repeated wrong passwords lock the account temporarily, and the lockout is visible in history.
13. The IdP contains exactly one `super_admin` holder, and the reconciliation report shows no drift.
14. Persian copy, RTL, keyboard use and mobile and desktop layouts are checked with screenshots of the deployed panel.
