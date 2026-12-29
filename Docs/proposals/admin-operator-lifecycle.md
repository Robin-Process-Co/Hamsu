# Admin operator account lifecycle — consolidated decision package (revision 8)

- **Status:** architecture authorized for completion by the owner on 2026-12-24 (D-164, amendment). §15.10 lists every open item. O-7, O-12 and the check point of D-056 in the trading flow stay open and fail closed. The four residual risks listed there are not accepted. O-8 is closed as a separate requirement (revision 6). §15.13 is the implementation status. Nothing is deployed, no operator account was provisioned and the deployed Keycloak was not changed.
- **Revision 5 (2026-12-24):** records the owner's release authorization, the phase status and the evidence of the implementation in PR #42. Statements of revisions 1–4 that nothing is approved or implemented are superseded by §15.13.
- **Revision 8 (2026-12-25):** the owner stated that the four residual risks are not accepted and that the D-056 check point stays open. Implementation status added where a decision read as if it were in force.
- **Revision 7 (2026-12-25):** corrections of an independent review. The residual risks of §15.10 are reported, not accepted. The check point on the trading side is listed as open. D-153, D-154 and D-160 are recorded in PR #40, not yet on `main`.
- **Revision 6 (2026-12-24):** the owner's instruction "Owner clarification: O-8" closes O-8. The Super Admin may not trade in any role or through another account, and D-056 is enforced as it stands (D-165, amendment; §15.6). Earlier passages of this document that call O-8 open are superseded by §15.6.
- **Revision 4 (2026-12-24):** the owner's instruction "Admin security architecture finalization" approved O-15a/b/c, O-17a, O-19, O-20, O-3b/c/d, O-7, O-8 (interim rule only), O-10, O-12 (investigation), O-14 and O-18 as directions. They are recorded in the Decision Log as amendments to **D-161** and **D-162** and as **D-163** (issuers and one-way key delivery), **D-164** (Admin identity clients) and **D-165** (D-056 enforcement architecture). §15 holds the laboratory evidence on the pinned versions, the final token and issuer contracts, the D-161 compliance inventory, the cutover plan and the remaining open items. Approval of the specification as a whole (§2) and the O-8 predicate are still open. Nothing is implemented or deployed.
- **Revision 3 (2026-12-24):** the owner approved O-15 and O-17, recorded as **D-161** and **D-162** in the Decision Log. §6.7 now holds the exact token contract, agreed with the configuration platform (PR #40), and §14 the issuer architecture and the remaining open decisions. Everything else in this file is still a proposal.
- **Revision 2 (2026-12-24):** applies the owner's review corrections of 2026-12-23 (§0) and the results of a disposable Keycloak lab (§6.2).
- **Base:** `main` at `ac5bf20`. Configuration platform: PR #40 (D-153, D-154, not merged).
- **Decision identifier:** none assigned. The authorization to complete the lifecycle is recorded as an amendment to D-164. The specification of §2 is called **"the operator decision"** below. D-153 and D-154 belong to PR #40.

## 0. Review corrections and where they are applied

| Correction | Applied in |
|---|---|
| O-1 Super Admin only | §2 item 2, §10 |
| O-2 24-hour temporary credential shown once | §2 item 5, §6.6, §10 |
| O-3 no unrestricted `manage-users`; verify the effective permissions; stop if isolation fails | §6.2 lab evidence, §6.1, §10 |
| O-4 to O-6 keep the policies | §6.6, §10 |
| O-7 terminal offboarding; digests are never withdrawn without a policy | §5.6, §6.4 |
| O-8 exact D-056 scope, no silent expansion | §5.1, §10 |
| O-9 Super Admin verifies identity | §5.2 |
| O-10 concurrency, normalisation, key rotation, idempotency, recovery | §5.3–§5.7 |
| O-11 data minimisation | §5.2, §6.3 |
| O-12 no D-056 bypass for test identities; existing conflicts documented | §1.2, §13 |
| O-13 technical vs. operational acceptance | §13 |
| Super Admin defaults preserved; D-149 not generalised | §2 item 4, §9 |
| Operator UUID and Keycloak subject mapping | §6.3, §6.5 |
| Persisted previous state for suspension | §6.3, §6.4 |
| Command APIs must authenticate the operator | §1.1 F6, §6.7 |
| Language vs. Agent2's bilingual screen | §7.1 |
| D-153 / D-154 coordination | §8.3 |
| PR #38 stays independent | not touched here |

## 1. Why a decision is needed

Today only the singleton Super Admin can use the Admin Panel. Every sign-in goes through `ensureSingletonRow` (`admin/src/lib/admin-auth-service.ts`), and `admin-panel.md` marks non-Super-Admin interactive login "BLOCKED / incomplete".

Because of this:
- grants under D-129, D-133, D-149 and D-154 have no usable recipient
- D-150 and D-153 maker-checker cannot run
- catalog and configuration acceptance stay blocked

### 1.1 Findings in the current implementation

| # | Finding | Evidence | Consequence |
|---|---|---|---|
| F1 | The Admin Panel calls the Admin Keycloak as the **master-realm administrator** (`masterAdminToken`, `admin-cli`). `admin-panel` receives `KEYCLOAK_ADMIN_ADMIN_USER` and `KEYCLOAK_ADMIN_ADMIN_PASSWORD`. | `admin/src/lib/admin-idp.ts`, `docker-compose.dev.yml` | A compromise of the Admin web app gives full IdP control, including a second Super Admin. |
| F2 | Brute-force detection is off in `hamsu-admin` (`bruteForceProtected` absent), and the Admin app has no own throttle. | realm file, `admin/src/pages/api/auth/` | Online guessing is limited only by TOTP. |
| F3 | D-056 is enforced nowhere. | code search | Becomes a live gap with the first operator. |
| F4 | Whether a reused TOTP code is refused inside its window depends on `otpPolicyCodeReusable`, which the realm file does not set. | realm file | To be fixed explicitly. |
| F5 | Since Keycloak **26.8.2** the Admin REST API accepts only tokens carrying the built-in **`kc-admin-api`** client scope and its audience. Other tokens get 401. Verified in the lab: without it, every call by a service account returned 401 ("Expected audience not available in the token"). | Keycloak upgrading guide, migration to 26.8.2; lab §6.2 | Any new IdP client for the Admin Panel needs `kc-admin-api` as a default scope. `admin-cli` already has it. |
| F6 | **Command APIs do not authenticate the operator.** `opportunity-service` and `competition-service` accept any non-empty `x-admin-operator-id` of at most 200 characters from a holder of the command-client token (`requireOperatorId` in `src/infra/admin-command.ts`). identity-service takes `operatorId` from the request body of the KYC commands. D-153 item 2 has the same shape ("states the operator"). | code | Anyone holding a command-client secret can act as any operator. This also undermines maker-checker in the services. §6.7 proposes a fix. |

### 1.2 Existing D-056 nonconformity (documented, not excepted)

One person may hold both the Admin Super Admin account and a Main account in the development environment.
- Whether this violates D-056 depends on whether such a Main account is an active trading identity (organizer or participant), §5.1.
- The singleton was bootstrapped without identity identifiers, so the mechanism of §5 cannot cover it until those are recorded (O-18).
- This package grants **no exception**. The conflict is reported for the owner to resolve.

## 2. Proposed decision text

> **The operator decision — Admin operator accounts and their lifecycle.**
>
> 1. **Operators.** Besides the singleton Super Admin (D-130), the Admin identity system may hold **Admin operator accounts**. Each belongs to one natural person, is never shared, and is attributable by its stable Admin IdP subject identifier.
> 2. **Super Admin only.** Only the singleton Super Admin creates operators, suspends, reactivates and offboards them, ends their sessions and recovers their credentials. No permission key delegates this. An operator can change only its own password and complete its own setup.
> 3. **No second Super Admin.** Operator management never assigns `super_admin`, never promotes an account and never touches the singleton account. D-130 item 3 is unchanged.
> 4. **Permissions.**
>    - A new operator holds no permission.
>    - The Super Admin keeps every currently approved default permission and singleton-only capability.
>    - Keys that are explicit-grant only stay so: D-149, D-154, and any other key whose own decision says so.
>    - This decision changes no permission of any role.
>    - Operators receive permissions only through the existing audited grant path (D-129, D-133). Self-grant stays forbidden, and grants are re-resolved on every request.
> 5. **Setup.**
>    - An operator starts with a temporary credential that is shown to the Super Admin once and is valid for 24 hours.
>    - The operator must replace it, then enroll TOTP and verify one code. Only then can the operator reach anything beyond setup.
>    - The D-130 setup gates apply unchanged.
> 6. **Interactive sign-in only.** Operators sign in with password and TOTP through the existing journey. No endpoint creates a session for a username. Test fixtures never count as acceptance.
> 7. **Suspension.**
>    - Suspension takes effect immediately: sign-in is refused, and all sessions, refresh tokens and pending challenges of the operator are revoked.
>    - Reactivation restores the state the account had before suspension, but no session.
>    - Grants are kept but have no effect while the account is suspended.
> 8. **Offboarding is terminal.** The account is disabled permanently and never deleted, and its records are kept for attribution.
> 9. **Recovery.** The Super Admin issues a new temporary credential and/or clears TOTP. The operator then repeats the unfinished setup. Self-service recovery is not approved. D-131 is unchanged.
> 10. **D-056.** A natural person who holds an active Main trading identity (organizer or participant) cannot be given an operator account, and a natural person who holds an operator account cannot acquire such a trading identity. Enforcement uses the mechanism of §5, which is concurrency-safe and in both directions, and covers exactly the D-056 scope.
> 11. **Least privilege towards the IdP.** The Admin Panel manages operators through a dedicated Admin-realm client. Fine-grained admin permissions (v2) restrict it to operator users. It holds no realm-management role that grants all users and has no master-realm credential.
> 12. **Operator identity in commands.** Main-plane command APIs take the acting operator from a token that proves the operator's identity (§6.7), not from a client-asserted value.
> 13. **Audit.** Every lifecycle action, attempt and refusal is written to `admin_panel_audit`. Records never contain passwords, TOTP secrets, temporary credentials or clear identity identifiers.

## 3. Amendments to existing decisions and documents

| Item | Amendment |
|---|---|
| **D-130** item 2; `admin-panel.md` "Operator interactive login — BLOCKED / incomplete" | Approve the operator stories (§4) in `user-stories/super-admin.md` or a new `user-stories/admin-operator.md`, and replace the BLOCKED paragraph. Items 3–9 unchanged. |
| **D-130** unresolved password and TOTP catalogs | Settled by O-4 and O-5 for all Admin accounts. |
| **D-131** | Unchanged. Operator recovery is a separate, in-app path. |
| **D-056** | Adds the enforcement mechanism of §5 within its existing scope. Its check point in the trading flow is open (§15.6). |
| **D-057 / D-058 / D-059** | The operator registry is Admin authentication state (D-057). The D-056 claim command is a write to identity-service through a command API (D-059). The Admin → Main pre-check is a D-058 read. |
| **D-060** | §6.7: the operator is authenticated by an exchanged Admin IdP token. This is the "acting operator's Admin IdP access token" that D-060 names, replacing the client-asserted header. |
| **D-141** | KYC final decision: the operator comes from the token instead of the request body. |
| **D-153** item 2 (PR #40) | "States the operator" becomes "proves the operator" by the same token (§8.3). |
| **D-149 / D-154** | Explicit-grant only for operators. D-189 ends the exclusion of the Super Admin. |
| **D-190** | An operator receives rights through roles or direct grants (`rbac.md` §12.1). A new operator still holds none. |
| `architecture.md` §8.5 | Add F1's remedy and the operator token rule. |
| `admin-menu.md` §3.8.2 | Point to this decision and §7. |
| `audit-log.md` | Add the events of §6.8. |

## 4. User stories

SA = singleton Super Admin. OP = Admin operator.

| ID | Story | Acceptance highlights |
|---|---|---|
| OP-1 | SA creates an operator for a named person. | Unique username. Display name, work email and identity identifier required. D-056 claim succeeds (§5). Status `setup_password`, no permission. Audited. |
| OP-2 | SA hands over the temporary credential outside the panel. | Shown once. Expires 24 h after issue. Never stored by Hamsu, never in logs, audit or URLs. |
| OP-3 | OP replaces the temporary password. | Only the password step is reachable. The temporary credential stops working at once. |
| OP-4 | OP enrolls TOTP. | Only the TOTP step is reachable until one code is verified. Interrupted setup resumes. |
| OP-5 | OP signs in with password and TOTP. | Same journey and limits as SA (30 min idle, 12 h absolute). Failures count towards lockout. |
| OP-6 | OP without grants sees only the dashboard and «حساب من». | Business pages show the existing no-permission state. Business APIs return 403. |
| OP-7 | SA grants and revokes permissions. | Existing `/security/permissions`. Takes effect on the next request. Self-grant refused. Grant to a suspended or offboarded account refused. |
| OP-8 | SA suspends and reactivates an operator. | A reason is required. Suspension ends all sessions and blocks sign-in at once. Reactivation restores the stored previous state, without sessions. |
| OP-9 | SA recovers an operator. | New temporary credential and/or TOTP cleared. Sessions ended. Unfinished setup repeats. Grants kept. |
| OP-10 | SA views and ends sessions. | Start, last activity, IP. Ending is immediate. |
| OP-11 | SA reads an operator's history. | Lifecycle, grants, sign-ins and refusals. Read-only. |
| OP-12 | OP changes its own password. | Current password + TOTP required. Its other sessions end. |
| OP-13 | SA offboards an operator. | Terminal. Account disabled, sessions ended, grants revoked. Records and D-056 claims kept. |
| OP-14 | The system refuses a second Super Admin and any D-056 conflict. | Server-side, audited, in both planes. |

Not proposed: self-service recovery, deletion, Super Admin succession, delegation of operator management, custom roles, IP restrictions.

## 5. D-056 enforcement

### 5.1 Scope — exactly D-056

D-056 forbids an Admin IdP account for a natural person who holds an **active Main trading identity (organizer or participant)**, and vice versa. The mechanism therefore compares a person's Admin operator account with that person's **trading identity**, not with any Main account.

- A Main account that is registered but is not an organizer or participant does not conflict.
- "Active trading identity" has **no stored definition today**.
  - `rbac.md` §3.1 and §3.2 describe participant and organizer as scoped roles.
  - Eligibility is gated by participation rules that are not yet built (D-138 inactive, the participation-context route is missing).
  - The point where the trading flow applies the restriction is open for the owner (§15.6).
- Until the enforcement design is approved, nothing can evaluate the restriction. The rule in force is that **operator creation is then refused whenever a Main account with the same person identifier exists, with the explicit reason `D056_UNDETERMINED`**. The owner confirmed this fail-closed rule (D-165). It is not a definition of D-056.

### 5.2 Identifiers and data minimisation

- **Person identifiers only:**
  - Iranian national ID
  - for a non-Iranian person, passport number with issuing country
- These are what Main binds to a natural person (`data-models.md` §2.1A, §2.1B).
- Mobile number and email are **not** used: they identify contact channels, not persons, and using them would widen D-056.
- **Admin DB stores:**
  - the keyed digest (§5.4) and a masked hint (last three characters)
  - the operator's display name and work email
- The clear identifier exists only in the creation request and is not stored or logged.
- **Identity proof:** the Super Admin verifies outside the system (HR or contract records) that the identifier belongs to the person (O-9). The system enforces only the mutual exclusion.

### 5.3 Normalisation (one shared implementation)

A single function in `@hamsu/shared` is used by the Admin backend and identity-service, so both planes produce identical input to the HMAC.

| Kind | Normalised form | Validation |
|---|---|---|
| national ID | Persian (U+06F0–U+06F9) and Arabic-Indic (U+0660–U+0669) digits folded to ASCII. Spaces, hyphens and zero-width characters removed. Exactly 10 digits. | Official check digit. Invalid input is refused, never normalised into something valid. |
| passport | `ISO3166-alpha-3 country` + `|` + number in upper case, NFKC, without spaces or hyphens. | Country from the ISO list. Number `[A-Z0-9]{5,20}`. |

The input to the HMAC is `"d056|v1|" + kind + "|" + normalised`, so the kinds cannot collide.

A renewed passport gets a new number. identity-service therefore keeps claims for **every** passport recorded for a trading account (§5.5). An operator is created with the current passport. The residual risk is in §11.

### 5.4 HMAC key and rotation

- **Recommended (O-14):** a Vault **transit** key `d056-identity`, non-exportable. The Admin Panel and identity-service hold a Vault policy that allows only `transit/hmac/d056-identity`. Neither service ever sees the key.
- **Rotation by chaining:**
  - A new key version `k(n+1)` is created. Every stored digest `D(n)` is replaced by `HMAC(k(n+1), D(n))` by a rotation job in identity-service, which holds all claims.
  - A new digest is computed from the normalised value through the whole chain `HMAC(k(n+1), … HMAC(k1, x))`.
  - Every row carries `chain_version`.
  - During the job, lookups compute both the old and the new chain value and match either. Rows move forward in one transaction per batch.
  - The job is resumable and idempotent: it advances only rows below the target version.
- **Fallback (if transit is not approved):** a KV-delivered key with the same chaining. It is weaker, because the key is visible to both services.

### 5.5 Concurrency-safe claims in both directions

identity-service holds one table that both directions write. The database's unique constraint makes the two planes mutually exclusive without application-level locking.

```sql
CREATE TABLE d056_person_claim (
  digest        BYTEA NOT NULL,            -- chained HMAC of one normalised person identifier
  chain_version INTEGER NOT NULL,
  plane         TEXT  NOT NULL CHECK (plane IN ('admin','trading')),
  owner_ref     UUID  NOT NULL,            -- admin: operator registry_id; trading: user_account_id
  claim_id      UUID  NOT NULL UNIQUE,     -- idempotency key, chosen by the caller
  created_at    TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (digest)                     -- one plane and one owner per person identifier
);
```

- **Admin direction:**
  - Creating an operator inserts `plane = 'admin'` rows through the claim command (§5.6).
  - If a row for the same digest exists with `plane = 'trading'`, or with another `owner_ref`, the insert fails on the primary key → `D056_CONFLICT`.
- **Trading direction:**
  - The point that gives an account organizer or participant capability (open, §15.6) must, in the same transaction as granting it, insert `plane = 'trading'` rows for every person identifier of the account.
  - A conflict refuses the activation with a neutral message that does not reveal the reason (account-enumeration protection).
  - If that gate lives in another service, it calls identity-service's claim command, and activation only commits after the claim succeeds.
- **Race:** two simultaneous inserts for the same digest serialise on the primary key, so exactly one succeeds. There is no window between check and insert.
- **Same owner again:** inserting a claim that already exists with the same `claim_id`, plane and owner succeeds without change.
- **Until the trading gate exists:** no account can become an organizer or participant through an approved gate (D-138 inactive), so there is nothing to claim yet. The owner must approve the check point (§15.6) before any trading activation.

### 5.6 Claim command, idempotency and failure recovery

- **Command:** `PUT /internal/identity/d056-claims/{claimId}` on identity-service (backend network only, never a Kong route).
  - Body: `{plane:'admin', ownerRef, kind, value}` with the normalised value. identity-service computes the digest itself, so the Admin Panel needs no key access. O-14 then needs only identity-service on transit.
  - Responses:
    - 201 created
    - 200 already held by the same claim
    - 409 `D056_CONFLICT`
    - 422 invalid identifier
  - It is authenticated with a dedicated command client and audience (D-141 pattern) and the operator token of §6.7.
- **Admin outbox:** `admin_operator_claim_outbox(claim_id, registry_id, kind, state: pending|held|conflict, attempts, next_attempt_at)`.
  - `claim_id` is generated once when the registry row is created, so every retry repeats the same request.
  - A timeout or 5xx is retried with backoff and never treated as success.
  - The operator stays `provisioning` until every claim is `held`.
- **Order:** claims are taken **before** the IdP user is created. A conflict ends creation as `rejected` (terminal). No IdP user exists, and nothing else must be undone.
- **Release:** claims are **not** released by any operation, including offboarding and abandoned provisioning, until the owner approves a retention and release policy (O-7). Each release would be a separate audited command.
- **Admin → Main pre-check:** an optional D-058 read before the claim, so the Super Admin gets an earlier refusal. The claim stays the only binding check.
- **Re-check:**
  - A periodic job compares Admin registry claims with identity-service's claim table: missing claims, unknown owners, digests left behind at an older `chain_version`.
  - It reports drift and suspends an operator whose claim is missing.
  - It is a detective control, not the enforcement.

### 5.7 Failure behaviour

| Failure | Behaviour |
|---|---|
| identity-service or Vault unreachable at creation | Creation stays `provisioning`. Retried. Never activated without held claims. |
| Unreachable at trading activation | Activation refused (fail closed). |
| Rotation job interrupted | Rows stay valid at their version, and lookups match both chains until the job finishes. |
| Conflict found by re-check (should be impossible) | Operator suspended automatically, Super Admin notified, Main account unchanged. |

## 6. Architecture

### 6.1 Responsibilities and IdP clients

| Component | Holds | Does not hold |
|---|---|---|
| Admin IdP (`hamsu-admin`) | Username, password hash, TOTP credential, enabled flag, IdP sessions, lockout counters, role `super_admin` (singleton only), group `operators`, attribute `hamsu_registry_id` | Permissions, lifecycle state, identifiers |
| Admin DB | Registry (§6.3), claim outbox, grants, sessions, challenges, audit | Passwords, TOTP secrets, temporary credentials, clear identifiers |
| identity-service DB | `d056_person_claim` | Clear identifiers of operators |
| Vault | Client secrets, transit key | — |

**Clients:**

| Client | Purpose | Rights |
|---|---|---|
| `hamsu-admin-operator-provisioner` (new) | Operator lifecycle | Service account only. Default scope `kc-admin-api` (F5). No `realm-management` role. FGAP v2 permissions: group `operators` (`view`, `view-members`, `manage-members`, `manage-membership`) and singleton user (`view`). |
| `hamsu-admin-singleton-setup` (new, O-3b) | The Super Admin's own D-130 setup (password change, TOTP), which today uses the master credential | FGAP v2 `manage` and `reset-password` on the singleton user only. It is used only while the singleton is in setup and is never given to operator code. |
| Reconciliation reader (new, O-3c) | Prove that exactly one `super_admin` holder exists | A read-only path is needed. FGAP v2 has no role-view scope and the provisioner cannot list role holders (lab U10). This must be verified before step 1 of §12. |
| master `admin-cli` | D-130 bootstrap and D-131 recovery | Server-side tooling only. Removed from `admin-panel`. |

### 6.2 Lab evidence (2026-12-24)

**Setup.**
- A disposable Keycloak from the **deployed image** (`hamsu-keycloak@sha256:80d25132…`, Keycloak 26.8.4), run on the VPS on an internal Docker network.
- Synthetic realm, users and secrets. Started with `--features=admin-fine-grained-authz:v2` and `adminPermissionsEnabled=true`.
- Removed afterwards: 0 containers, networks or temporary files left.
- The deployed Keycloak was not touched.

**Provisioner configuration:** no `realm-management` role, `fullScopeAllowed=false`, `kc-admin-api` default scope, FGAP v2 permissions as in §6.1.

| Check | Result |
|---|---|
| Create a user **in** group `operators` | allowed |
| Create a user **outside** the group | **denied (403)** |
| View an operator; view the singleton | allowed; allowed (view only) |
| View an unrelated user; list all users; search by attribute | **denied** |
| Set an operator's temporary password; write and delete an operator's OTP credential (`PUT user` with credentials, `DELETE credential`) | allowed (the paths `admin-idp.ts` uses today) |
| Enable an operator, set its attributes, log out its sessions | allowed |
| **Set the singleton's password, write its OTP, disable it, delete it, log out its sessions** | **all denied** |
| **Map `super_admin` to an operator** | **denied (403)** |
| Map `realm-management/manage-users` to an operator, or to the provisioner itself | **denied** |
| Add the singleton or an unrelated user to `operators`; remove an operator from the group | **denied** |
| Impersonate; read the admin-permissions client; change realm settings; create a group | **denied** |
| List `super_admin` holders | **denied** — needs O-3c |
| **Delete an operator user** | **allowed** — `manage-members` includes deletion and v2 has no separate delete scope. Residual, §11. |
| Create a user with a caller-chosen ID | **not honoured** — Keycloak assigns the ID (§6.5) |
| View the singleton's credential metadata | allowed, no secret material returned |
| Token exchange (§6.7) | **not verified** — the lab user's password grant failed and the lab was removed. Must be verified before step 2 of §12. |

**Conclusion for O-3:** role mapping, group membership, user creation and singleton credential protection are enforced by Keycloak itself. Unrestricted `manage-users` is not needed and is not proposed. The stop condition is therefore **not** met.

Three items remain open, and each blocks the implementation step that depends on it:
- the reconciliation reader (O-3c)
- the residual deletion right of the provisioner
- token exchange

### 6.3 Registry (Admin DB)

```sql
CREATE TABLE admin_operator_account (
  registry_id               UUID PRIMARY KEY,           -- generated by Admin before any external call; idempotency key
  keycloak_user_id          TEXT UNIQUE NULL,           -- Admin IdP sub, set once when the IdP user exists; never changed
  username                  TEXT NOT NULL UNIQUE,       -- lower-case [a-z0-9._-]{3,64}
  display_name              TEXT NOT NULL,
  work_email                TEXT NOT NULL,
  status                    TEXT NOT NULL CHECK (status IN
                              ('provisioning','rejected','setup_password','setup_totp','active','suspended','offboarded')),
  status_before_suspension  TEXT NULL CHECK (status_before_suspension IN ('setup_password','setup_totp','active')),
  temp_credential_expires_at TIMESTAMPTZ NULL,
  password_changed_at       TIMESTAMPTZ NULL,
  totp_verified_at          TIMESTAMPTZ NULL,
  status_reason             TEXT NULL,
  created_by                TEXT NOT NULL,              -- SA sub
  created_at                TIMESTAMPTZ NOT NULL,
  updated_at                TIMESTAMPTZ NOT NULL,
  version                   INTEGER NOT NULL DEFAULT 0, -- optimistic lock
  CHECK ((status = 'suspended') = (status_before_suspension IS NOT NULL)),
  CHECK (status IN ('provisioning','rejected') OR keycloak_user_id IS NOT NULL)
);
CREATE TABLE admin_operator_identity (
  registry_id  UUID NOT NULL REFERENCES admin_operator_account(registry_id),
  kind         TEXT NOT NULL CHECK (kind IN ('national_id','passport')),
  claim_id     UUID NOT NULL UNIQUE,
  hint         TEXT NOT NULL,
  PRIMARY KEY (registry_id, kind)
);
```

- The Admin DB stores no digest. identity-service holds the binding claim (§5.5), and the Admin row refers to it by `claim_id`.
- `admin_auth_session` gains `principal_kind ('super_admin','operator')`.
- `admin_permission_grant` is unchanged. Grants keep referencing `keycloak_user_id`, as today.

### 6.4 Lifecycle

| From | Event | To |
|---|---|---|
| — | SA creates | `provisioning` |
| `provisioning` | claim conflict | `rejected` (terminal; no IdP user) |
| `provisioning` | all claims held, IdP user created and enabled, temporary password set | `setup_password` |
| `setup_password` | password changed | `setup_totp` |
| `setup_totp` | code verified | `active` |
| `setup_password`, `setup_totp`, `active` | SA suspends, or a re-check conflict | `suspended`, with `status_before_suspension` = the previous status |
| `suspended` | SA reactivates | `status_before_suspension`. If that is `setup_password` and the temporary credential has expired, sign-in stays refused until SA reissues it. |
| any except `rejected`, `offboarded` | SA recovers (password) | `setup_password` (new credential, TOTP cleared if requested). From `suspended`, only `status_before_suspension` changes. |
| `active`, or `suspended` from `active` | SA clears only TOTP (§2 item 9) | `setup_totp`; from `suspended`, only `status_before_suspension` changes |
| any except `rejected`, `offboarded` | SA offboards | `offboarded` (terminal). An account in `provisioning` that has no IdP user yet cannot be offboarded (§6.3); it ends as `rejected`. |

**Consistency rule** (checked at every transition):
- `setup_totp` requires `password_changed_at` and an empty `totp_verified_at`, so `active` always follows a newly verified code
- `active` requires both `password_changed_at` and `totp_verified_at`

### 6.5 Provisioning sequence and subject mapping

Keycloak assigns the user ID itself; a caller-chosen ID is not honoured (lab). The registry's own `registry_id` is therefore the idempotency key, and the IdP `sub` is recorded once it exists.

1. Insert the registry row (`provisioning`) with `registry_id` and one `claim_id` per identifier, all generated once.
2. Take the claims (§5.6) until all are `held`, or one conflicts (→ `rejected`).
3. Create the IdP user, **disabled**, in group `operators`, with attribute `hamsu_registry_id=<registry_id>`.
4. Find the user:
   - from the `Location` header, or
   - on retry after a lost response, among the members of group `operators` (allowed by `view-members`), matching username **and** `hamsu_registry_id`.
   - A user with that username but another or no `hamsu_registry_id` stops the process with `RECONCILE_CONFLICT` for the Super Admin. It is never adopted.
5. Store `keycloak_user_id` (set once).
6. Set the temporary password (temporary flag), store `temp_credential_expires_at = now + 24 h`, enable the user, set `setup_password`.

Every step checks the current state first and does nothing if it is already done. A retry by the Super Admin runs the sequence from the first unfinished step.

### 6.6 Authentication, setup gates, lockout

- `loginAdmin` resolves the principal after the Keycloak password grant:
  - the singleton → existing path
  - a registry row with `keycloak_user_id = sub` → operator path
  - anything else → `UNKNOWN_ADMIN_PRINCIPAL`, audited, reported to reconciliation
- The operator path refuses `provisioning`, `rejected`, `suspended` and `offboarded`, and `setup_password` past expiry, all with a neutral message. Otherwise the existing setup gates, sessions (30 min idle, 12 h absolute), challenges and middleware apply.
- `loadSession` re-reads the registry row on every request.
- Super-Admin-only routes keep requiring the singleton.
- **Password policy (O-4):** at least 14 characters, not the username, last 5 not reusable, no periodic change. It applies to all Admin accounts.
- **TOTP (O-5):** 6 digits, 30 s, HmacSHA1, `otpPolicyCodeReusable=false` set explicitly.
- **Brute force (O-6):** Keycloak detection on, 5 failures, 60 s wait increment, 15 min maximum, failure reset after 12 h, no permanent lockout. In addition, an Admin-side throttle per username and source IP, kept in Admin DB.
- **Temporary credential (O-2):** at least 20 CSPRNG characters, shown once with `Cache-Control: no-store`, valid 24 h, never stored by Hamsu.

### 6.7 Operator identity in command APIs — D-161 token contract

D-161 (confirmed) requires two authenticated identities on every Admin command call. The contract below is the **proposed implementation**. Its delegated-token step, Keycloak standard token exchange, still needs explicit approval and lab verification (O-15a, §14).

**Issuer.** Both tokens are issued by the Admin IdP realm `hamsu-admin`. That is the only issuer a command API accepts (D-055, D-060). Main-application tokens are refused.

| | Service token | Operator token |
|---|---|---|
| Carried in | `Authorization: Bearer …` | `X-Admin-Operator-Token: …` |
| Obtained by | `client_credentials` of the per-API command client, as today (`hamsu-admin-kyc-command`, `hamsu-admin-market-command`, the configuration command client). Secret in Vault. | The Admin backend exchanges the operator's current access token (held server-side in the session) for one with the API's audience. Keycloak standard token exchange; requester client `hamsu-admin-panel`. |
| `aud` | contains the API audience | contains the same API audience |
| `azp` | in the API's allowlist of command clients | exactly `hamsu-admin-panel` |
| `sub` | the command client's service account | the operator: Admin IdP `sub` = `operatorId` |
| Other | RS256, exact `iss`, `exp`/`nbf` with at most 30 s clock skew | same, plus `sid` present. A service-account subject is refused. |

**Service rules.**
1. Validate both tokens: signature against the Admin realm JWKS, exact issuer, audience, expiry, `azp`.
2. Take the operator only from the operator token's `sub`. A header `x-admin-operator-id` or a body `operatorId`, if still sent, must equal it; otherwise `403 OPERATOR_MISMATCH`. Both fields are removed once all callers send the token.
3. Authorization: `X-Admin-Permission` stays an Admin assertion, authenticated by the service token (grants live in Admin DB, which Main cannot read, D-058). The service accepts only the exact key of the command (D-149 item 4, D-154).
4. Refuse when either token is missing or invalid: `401 COMMAND_AUTH_REQUIRED` or `401 OPERATOR_TOKEN_INVALID`. Never fall back to a stated id.
5. Audit both the service client (`azp` of the service token) and the operator (`sub`, `sid`), the permission key and the correlation id.

**Admin backend rules** (D-161 item 4: current eligibility, session and permission). Immediately before every exchange, the Admin backend checks:
- the registry row is `active`, or it is the singleton
- the Admin session is valid
- the effective grant of the key is held

Exchange fails closed when Keycloak refuses it. The lab must confirm that this happens for a disabled user or a revoked IdP session.

The operator token's lifetime bounds how long a suspension or revocation may lag in a service. Proposed: at most 60 s (O-15b). For the commands listed as sensitive (O-15c: proposed KYC final decision, catalog and configuration publication, configuration approval, document review decisions), the token is exchanged per call and never reused.

**Compatibility.** `config-service` already derives the operator in one function (`requireAdminCaller`), so the switch there is local. opportunity, competition and identity (KYC) need the same change. The client-stated header stays a nonconformity until it is removed.

### 6.8 Audit events (`admin_panel_audit`)

Every event records the actor `sub`, the target `registry_id` and `keycloak_user_id`, IP, status and a `detail` without secrets or identifiers.

| Action | When |
|---|---|
| `admin.operator.create` | Attempt and outcome, including `d056_result` (`held` / `conflict` / `undetermined` / `unavailable`) |
| `admin.operator.provisioning.step` | Each step of §6.5, including retries |
| `admin.operator.temp_credential.issue` | Creation and recovery, with `expiresAt` only |
| `admin.operator.suspend` / `.reactivate` / `.offboard` | With the reason, and the previous and new status |
| `admin.operator.session.revoke` | One session or all |
| `admin.operator.recovery` | `password` / `totp` / `both` |
| `admin.operator.reconcile` | Orphan IdP user, missing IdP user, enabled mismatch, extra `super_admin` holder, claim drift |
| `admin.login`, `admin.logout`, `admin.setup.*` | Existing, with `principalKind` added |
| `admin.permission.grant` / `.revoke` | Existing |

### 6.9 Reconciliation (detective, not enforcement)

A periodic job, which also runs at Admin start, compares the IdP, the registry and the claims.
- Admin DB is authoritative for status. The IdP is authoritative for credentials.

| Drift | Action |
|---|---|
| An IdP user outside the singleton, the service accounts and the registry | Disabled and reported |
| A registry row whose IdP user is missing (the residual deletion right, §6.2) | Suspended and reported |
| Enabled flag differs from the registry status | Corrected towards the Admin DB |
| More than one `super_admin` holder | `SINGLETON_VIOLATED`; all Admin sign-ins fail closed |

Concurrent Super Admin actions on one operator use the row's `version`. The loser gets `CONFLICT` and changes nothing.

## 7. Admin user interface

### 7.1 Language

`admin-design-system.md` sets a Persian, RTL Admin Panel. The operator screens are Persian only and add no language switch.

Agent2's configuration screen (PR #40) is bilingual, while the shell stays Persian. Agent2 recorded this as open item P5: an English mode is a decision for the whole panel.

This package proposes that the operator screens follow whatever the owner decides for the panel as a whole (O-16). Until then they stay Persian and are not a precedent either way.

### 7.2 Screens

The section «حساب‌های مدیران پنل» at `/security/admin-accounts` sits under «امنیت و دسترسی». It is visible to the Super Admin only, and reuses `AdminShell`, `Panel`, `Collection`, `FieldGrid`, `StatusBanner`, `Button` and `admin-labels.ts`.

| Screen | Content |
|---|---|
| List | Display name, username (LTR), status, setup progress, active grants, last sign-in, created. Status filter, search. Stacked rows on mobile. «ایجاد حساب» above the list. |
| Create | Username, display name, work email, identifier kind (کد ملی / گذرنامه + country), identifier. No permission fields. After success, a one-time panel shows the temporary credential, its 24 h expiry and «این رمز فقط یک بار نمایش داده می‌شود». |
| Create refusals | `D056_CONFLICT`: «ایجاد حساب ممکن نیست: این شخص در سامانهٔ اصلی نقش معاملاتی دارد.» `D056_UNDETERMINED`: «تا تعیین تعریف نقش معاملاتی، برای کسی که در سامانهٔ اصلی حساب دارد حساب ادمین ایجاد نمی‌شود.» |
| Detail: خلاصه | Status and previous status, setup steps, identifier hints. Actions: تعلیق، فعال‌سازی دوباره، بازیابی رمز، بازنشانی ورود دومرحله‌ای، خروج دائم. Each needs a reason and a confirmation. |
| Detail: مجوزها | Active grants with Persian names. Grant and revoke through the existing API. Read-only when suspended. |
| Detail: نشست‌ها | Sessions, with «پایان نشست» and «پایان همهٔ نشست‌ها». |
| Detail: تاریخچه | Audit events, read-only. |
| حساب من (operator) | Own setup state and password change. |

## 8. API contracts

### 8.1 Admin Panel (Next.js API routes)

- The Super Admin is required, except on the self routes.
- Responses carry `no-store`.
- Errors are `{code, message}` with Persian messages in `admin-labels.ts`.

| Route | Body | Success | Errors |
|---|---|---|---|
| `GET /api/admin-accounts` | `status?`, `q?`, `cursor?` | list | 401, 403 |
| `POST /api/admin-accounts` | `{username, displayName, workEmail, identity:{kind, value, country?}}` | 201 `{registryId, status, temporaryCredential, expiresAt}` | `VALIDATION`, `USERNAME_TAKEN`, `D056_CONFLICT`, `D056_UNDETERMINED`, `D056_CHECK_UNAVAILABLE`, `SUPER_ADMIN_FORBIDDEN`, `IDP_UNAVAILABLE`, `RECONCILE_CONFLICT` |
| `GET /api/admin-accounts/{registryId}` | — | detail | 404 |
| `POST …/{registryId}/retry` | — | 200 | `NOT_PROVISIONING` |
| `POST …/suspend` / `…/reactivate` / `…/offboard` | `{reason, version}` | 200 | `INVALID_STATE`, `CONFLICT` |
| `POST …/recovery` | `{kind, reason, version}` | 200 `{temporaryCredential?, expiresAt?}` | `INVALID_STATE`, `CONFLICT` |
| `GET …/sessions`; `DELETE …/sessions[/{id}]` | — | 200 / 204 | 404 |
| `GET …/audit` | `cursor?` | events | 404 |
| `POST /api/rbac/grants` (existing) | unchanged | unchanged | + `GRANTEE_NOT_OPERATOR`, `GRANTEE_SUSPENDED` |
| `POST /api/auth/password` (self) | `{currentPassword, newPassword, totp}` | 204 | 400, 401 |

### 8.2 identity-service

- `PUT /internal/identity/d056-claims/{claimId}` (§5.6): 201, 200, 409, 422.
- No delete route until O-7's release policy exists.
- The claim path of the trading side is defined when its check point is approved (§15.6).

### 8.3 Coordination with D-153 / D-154 (Agent2, PR #40)

- **Recipients of the D-154 keys.** The configuration bootstrap needs two operators besides the Super Admin:
  - A: `config:view`, `config:manage`
  - B: `config:view`, `config:approve`, `config:publish`
  - They are created and granted through this lifecycle.
- **D-153 item 2.** The Admin backend "states the operator" to `config-service`. Under §6.7 the operator is proven by the exchanged token. `config-service` must compare authors and approvers by the token `sub`. Agent2 confirmed that the service stores and compares only `operatorId`.
- **D-153 item 8 and suspension — D-162 (confirmed).**
  - A valid historical approval stays valid when its approver is suspended.
  - Publication requires an active, authenticated operator with effective publication permission.
  - Any edit voids an approval for the modified revision.
  - No automatic or ad-hoc invalidation; no new permission or workflow.
  - Agent2 confirmed that D-153 already behaves this way: an approval is bound to the revision and the approver id, and the publisher needs a live session and `config:publish`.
  - Offboarding is not addressed by D-162 (O-17a).
- **Decision register order.** D-153 and D-154 are recorded in PR #40. The operator decision takes the next free identifier when it is approved.
- **Configuration read credential.** Agent2 is designing the main-plane read credential for configuration consumers separately. It is not an Admin operator identity and is outside this package.

## 9. Permission boundaries

| Capability | Super Admin | Operator |
|---|---|---|
| Operator lifecycle (§4) | yes | no |
| Grant and revoke keys | yes, never to itself | no |
| Create or promote a Super Admin | no | no |
| Own password change | yes (O-3b path) | yes |
| Own TOTP reset | no (D-131) | no (Super Admin recovery) |
| Currently approved Super Admin defaults and singleton-only capabilities | unchanged | no |
| Explicit-grant-only keys (D-149, D-154, …) | only if granted, as today | only if granted |
| Read operator history | yes | no |

## 10. Owner decisions

| # | Decision | Status after review |
|---|---|---|
| O-1 | Operator management only by the Super Admin | Settled by the review. |
| O-2 | Temporary credential shown once, valid 24 h | Proposed as the owner instructed in the review; part of the lifecycle of §2. |
| O-3 | Provisioner isolation with FGAP v2, no unrestricted `manage-users` | Settled by the review. Lab-verified for writes (§6.2). |
| O-3b | Super Admin own-setup client restricted to the singleton | **Approved — D-164.** Lab: §15.1 (SS01, SS02). |
| O-3c | Read-only path that proves exactly one `super_admin` holder | **Approved — D-164.** Lab-verified: §15.1 (RC01–RC04). |
| O-3d | Residual: the provisioner can delete operator users | **Approved — D-164:** no deletion in the Admin application; residual covered by admin events, reconciliation and an alert marker (§15.1 PV01, PV02). |
| O-4, O-5, O-6 | Password, TOTP, brute-force policies | Settled by the review. |
| O-7 | Terminal offboarding; claims kept | **Approved — D-165:** records and claims are kept until a retention and release policy is approved. That policy is **open**. |
| O-8 | Exact predicate "active trading identity (organizer or participant)", the gate where it is acquired, and the temporary `D056_UNDETERMINED` rule | **Closed 2026-12-24** as a separate requirement (D-165, amendment). The `D056_UNDETERMINED` rule stays; see §15.6. |
| O-9 | Super Admin verifies identity | Settled by the review. |
| O-10 | Claim mechanism of §5.5–§5.7 | **Approved direction — D-165.** Lab-verified: §15.3 (PG01–PG10). |
| O-11 | Data minimisation; mobile and email not used for D-056 | Settled by the review. |
| O-12 | No bypass for test identities; existing conflict (§1.2) | Investigated read-only (§15.7). The proposed resolution is **open** for owner decision. |
| O-13 | Two acceptance tiers (§13) | Settled by the review. |
| O-14 | Vault transit key for the HMAC, with chained rotation | **Approved — D-165.** Lab-verified on Vault 2.2.2: §15.3 (VT01–VT13). |
| O-15 | Verifiable operator identity in command APIs | **Approved — D-161**, amended 2026-12-24: token exchange (O-15a, lab-verified §15.1), at most 60 s (O-15b), checks on every command and fresh tokens for sensitive commands (O-15c, inventory §15.5). |
| O-16 | Panel-wide language | Approved for PR #40 as "Admin Panel Persian only" (D-160, not yet merged). Operator screens are Persian only. |
| O-17 | Effect of suspension on recorded approvals | **Approved — D-162**, amended 2026-12-24: offboarding follows the same rule (O-17a). |
| O-18 | Recording the singleton's own person identifier for D-056 | **Approved — D-165:** secure, audited server-side tooling only (§15.6). |

## 11. Threat assessment

| Threat | Control | Residual |
|---|---|---|
| Compromised Admin web app creates a second Super Admin or takes over the singleton | Provisioner cannot map roles, cannot touch the singleton and cannot grant itself rights (lab). Master credential removed from `admin-panel`. Singleton check at sign-in and in reconciliation. | The O-3b client can reset the singleton's credentials. It is narrower than today's master credential, but it is not zero. |
| Compromised web app deletes operator users | Registry, grants and audit stay in Admin DB. Reconciliation suspends the row and reports it. | Deletion itself cannot be prevented by FGAP v2 (O-3d). |
| Impersonation of an operator in a command service | Exchanged operator token (§6.7) | Until O-15 is implemented, the current header can be forged by any holder of a command-client secret (F6). |
| Shared accounts | One person per account, person identifier claim | Organisational (O-9). |
| Self-escalation | Grants by the Super Admin only; self-grant refused | None known. |
| Guessing | Keycloak lockout, Admin throttle, TOTP | Temporary lockout can be triggered by others. |
| TOTP replay | `otpPolicyCodeReusable=false`, single-use challenges | Verify on 26.8.4. |
| Temporary-credential leak | One display, 24 h, forced change, `no-store` | Depends on how it is handed over. |
| Suspended operator continues | Registry check per request, session and challenge revocation, IdP disable and logout | A command already in flight completes. |
| D-056 race between the planes | Single primary key in `d056_person_claim` | None for identifiers covered. |
| D-056 evasion | All recorded passports of trading accounts claimed | A person using an identifier never recorded in one plane. |
| Identifier disclosure | Transit HMAC, chained rotation, masked hints, no clear values stored or logged | Dictionary attack possible for someone who can call transit `hmac`, which is limited by Vault policy. |
| Account enumeration through D-056 | Neutral refusal in Main | None known. |

## 12. Implementation plan (only after approval)

Each step is one PR with tests, CI and D-132 scans. Each is deployed to development only with separate owner authorisation.

1. **IdP hardening.**
   - Before this step: lab-verify O-3c (reconciliation reader).
   - Provisioner client (FGAP v2, `kc-admin-api`, Vault secret). O-3b client. Brute-force and OTP policy.
   - Move `admin-idp.ts` off the master credential.
   - Tests: the lab matrix of §6.2 as an automated isolation test against a disposable Keycloak.
2. **Operator token for commands** (§6.7).
   - Before this step: lab-verify token exchange.
   - Update opportunity, competition, identity (KYC) and the config command routes (with Agent2).
3. **Registry, sign-in, setup, self password change.**
4. **D-056 claims:** shared normalisation, Vault transit, identity-service table and command, Admin outbox. The trading side follows §15.6.
5. **Operator management API and UI**, with audit events.
6. **Reconciliation job.**
7. **Documentation and Decision Log** for the approved decision.
8. **Acceptance** (§13).

## 13. Acceptance

Synthetic session fixtures never count. Every step happens in the deployed Admin Panel, with interactive sign-ins. Screenshots never show credentials or TOTP secrets.

### 13.1 Technical acceptance — distinct accounts

This tier proves the system's behaviour with distinct accounts. It may be run by one person operating several accounts, each with its own authenticator, and the report must say so.

1. The Super Admin creates `catalogoperator` and `catalogreviewer` (and, with Agent2, configuration operators A and B). They start in `setup_password` with no permission.
2. Temporary credential: valid once, expires after 24 h (checked with a deliberately expired account), must be replaced. The old credential fails afterwards.
3. TOTP enrolment is required. Before it, pages and APIs are refused, including by direct API call and after a restart.
4. Without grants, business pages show «مجوز این بخش برای حساب شما ثبت نشده است» and APIs return 403.
5. Grants (`catalog:view` + `catalog:manage`; `catalog:view` + `catalog:publish`; config keys per §8.3) take effect on the next request. Revocation takes effect in an open session.
6. Suspension:
   - ends the open session at the next request
   - refuses sign-in
   - reactivation restores the previous status (tested once from `active` and once from `setup_totp`)
   - offboarding is terminal
7. Self-grant is refused, `super_admin` cannot be assigned, and a username equal to the singleton is refused.
8. D-056 (§15.6):
   - an operator whose identifier is held by a trading identity → `D056_CONFLICT`
   - the trading gate refuses an account whose identifier is held by an operator
   - two simultaneous attempts → exactly one succeeds
9. Command services reject a forged `x-admin-operator-id` (after step 2 of §12).
10. Maker-checker (D-150, D-153):
    - the author cannot publish or approve
    - another account can
    - an account that holds both keys but edited the version cannot
    - Creating and publishing test catalog or configuration records needs the owner's separate authorisation.
11. Recovery, brute-force lockout, a reconciliation report without drift, and exactly one `super_admin` holder.
12. Persian copy, RTL, keyboard use, mobile and desktop screenshots.

### 13.2 Operational acceptance — distinct persons

This tier is required before operators are used for real work, and before production.

- Every operator account is held and signed in by a **different natural person**, each with their own authenticator. The Super Admin verified each person's identity (O-9).
- Maker-checker (D-150, D-153) is shown with the author and the checker being different persons.
- The D-056 claim of each person is held, and no conflict exists in either direction. That includes resolving the existing development conflict of §1.2.
- The report names the persons only by `operatorId` and role in the test, never by personal data.

## 14. Issuer architecture and remaining decisions

### 14.1 Recommended issuer architecture

| Trust relationship | Issuer | Why |
|---|---|---|
| Operator sign-in to the Admin Panel | Admin realm `hamsu-admin` | D-055, D-130 (unchanged) |
| Admin backend → main-plane command APIs: service token and operator token (D-161) | Admin realm `hamsu-admin` | D-060: command APIs validate Admin IdP tokens only. Operator and Admin service identities both live in the Admin plane. |
| Main-plane service → `config-service` read (Agent2, D-153 item 4) | A dedicated service realm on the **main** Keycloak (proposed name `hamsu-services`), separate from `hamsu-main` | No Main-plane service may authenticate at the Admin IdP (D-054). Keeping it apart from the user realm prevents user and service tokens from being confused. |
| Main application users | `hamsu-main` | unchanged |

**Security implications.**
- Main-plane services verify Admin realm signatures. Today they fetch the Admin JWKS from `keycloak-admin` (`ADMIN_OIDC_JWKS_URL`), which is a network path from the Main plane into the Admin plane. It carries only public keys, but D-054 forbids any access path.
  - Proposed (O-19): deliver the Admin realm's public signing keys one way (Admin → Vault or configuration → services).
  - Key rotation then needs an overlap procedure: publish the new key, wait, switch signing, retire the old key.
  - Otherwise, the existing path is accepted explicitly as a public-key-only exception.
- One Admin realm signs both service and operator tokens. A compromise of that realm compromises both. That is inherent in D-060, and the realm hardening (F1, F2, §6.1) is therefore a precondition.
- With token exchange, `hamsu-admin-panel` can obtain operator tokens for every command audience it is allowed to target. The allowed audiences must be limited to the command APIs, and every exchange is audited by Keycloak and the Admin backend.
- A second realm on the main Keycloak adds a realm to operate and harden. It keeps user tokens and service tokens apart and needs no Admin plane access.

### 14.2 Decisions still open in this package (status of revision 3; see §15.10 for revision 4)

| # | Open decision | Blocks |
|---|---|---|
| O-3b | Super Admin own-setup client restricted to the singleton | Implementation step 1 |
| O-3c | Read-only proof of exactly one `super_admin` holder (lab first) | Step 1 |
| O-3d | Residual: the provisioner can delete operator users | Step 1 |
| O-7 | Retention and release policy for D-056 claims | Any claim release |
| O-8 | Predicate and gate for "active trading identity"; temporary `D056_UNDETERMINED` rule (O-8 is closed since revision 6; the check point stays open, §15.6) | Step 4 and operator creation |
| O-10 | Claim mechanism (§5.5–§5.7) | Step 4 |
| O-12 | Resolution of the existing development conflict (§1.2) | Operational acceptance |
| O-14 | Vault transit key with chained rotation | Step 4 |
| O-15a | Keycloak standard token exchange as the D-161 delegated mechanism (lab first) | Step 2 |
| O-15b | Operator token lifetime (proposed at most 60 s) | Step 2 |
| O-15c | List of sensitive commands | Step 2 |
| O-17a | Whether offboarding is treated like suspension under D-162 | — |
| O-18 | Recording the singleton's own person identifier | D-056 coverage of the Super Admin |
| O-19 | One-way delivery of Admin signing keys | **Approved — D-163** (no exception). Design §15.4. |
| O-20 | Issuer for main-plane service credentials | **Approved direction — D-163:** `hamsu-services` realm (§15.4); consumer contract agreed with Agent2. |
| — | Approval of the specification as a whole: the operator decision, §2 | Everything |


## 15. Security architecture finalization (revision 4)

### 15.1 Keycloak laboratory evidence (pinned version)

**Run:** 2026-12-24 on the development VPS.
- Image: the deployed `hamsu-keycloak@sha256:80d25132…` (Keycloak 26.8.4), with `--features=admin-fine-grained-authz:v2`.
- Network: a disposable container on an internal Docker network with no route to the deployed stack.
- Data: synthetic realms, users and secrets, generated inside the run and never printed.
- Cleanup: removed afterwards, verified (0 containers, 0 networks).
- Token checks: run by a Node client implementing the service validator of §15.2.

| ID | Check | Result |
|---|---|---|
| TE01–TE02 | An operator signs in through the panel client. The session token carries no command audience. | PASS |
| TE03–TE05 | Standard token exchange (`standard.token.exchange.enabled`, requester `panel`, `audience=cmd-a`, `scope=cmd-a-aud`) gives:<br>• `sub` = the operator<br>• `aud` = `cmd-a` only<br>• `azp` = `panel`<br>• `sid` present<br>• lifetime 60 s<br>• no refresh token | PASS |
| TE03b | Exchange without the audience scope: `invalid_request`. The backend must send `audience` and `scope` together. | INFO |
| TE06 | Audience not offered to the panel (`cmd-c`) → `invalid_scope` | PASS |
| TE07 | A client without exchange enabled cannot exchange. | PASS |
| TE08 | Tampered subject token refused. | PASS |
| TE09 | Subject token issued to another client → `access_denied` (confused deputy) | PASS |
| TE10 | The panel can exchange an already-exchanged `cmd-a` token for `cmd-b` again. Another client cannot (TE10b). | INFO, residual §15.8 |
| TE11 | A service-account token cannot be exchanged into an operator token. | PASS |
| TE12 | Impersonation (`requested_subject`) refused. | PASS |
| TE13 | A refresh token cannot be requested. | PASS |
| TE14 | Exchange refused after the operator's sessions are revoked, although the subject token had not expired. | PASS |
| TE15 | Exchange refused after the operator is disabled. | PASS |
| SV01 | Valid service token + operator token accepted. | PASS |
| SV02 | Operator token for `cmd-a` presented to `cmd-b` (audience substitution) refused. | PASS |
| SV03 | Service token of another API refused. | PASS |
| SV04–SV05 | Service token in the operator slot, and operator token in the service slot, refused. | PASS |
| SV06 | Raw session token without the command audience refused. | PASS |
| SV07 | Stated operator id ≠ token `sub` → `OPERATOR_MISMATCH` | PASS |
| SV08 | Tampered operator token refused. | PASS |
| SV09 | Same client name from another realm refused (issuer check). | PASS |
| RC00 | Reader with `view-users` + `view-events` only cannot list role holders (403). | INFO |
| RC01–RC03 | Reader with `view-users`, `view-realm`, `view-events` and matching scope mappings, `fullScopeAllowed=false`:<br>• lists exactly one `super_admin` holder<br>• detects a second holder | PASS |
| RC02 | The reader cannot update, reset passwords, map roles, delete, log out or create (all 403). | PASS |
| RC04 | The reader sees the role-mapping admin event. | PASS |
| PV01 | Provisioner (FGAP v2, operators group) can delete an operator user (204). | INFO, residual (O-3d) |
| PV02 | The deletion is an admin event naming the provisioner client. | PASS |
| PV03 | Provisioner cannot:<br>• create outside the group<br>• map `super_admin`<br>• set the singleton's password<br>• delete the singleton<br>• list role holders | PASS |
| SS01 | Singleton-setup client (FGAP `Users[singleton]`: view, manage, reset-password) can:<br>• set the singleton's password (204)<br>• set its TOTP (204, minimal `PUT` with the credential)<br>• end its sessions (204) | PASS |
| SS02 | The setup client cannot:<br>• touch an operator<br>• map roles to the singleton or an operator<br>• create users<br>• list role holders | PASS |
| SS03 | In this run, reading the singleton's full representation through the setup client failed. The cause was not established, and setup does not need it. `manage` also allows disabling or deleting the singleton (not exercised). | INFO, retest in step 1 |
| BF01 | A TOTP code is accepted once and refused on reuse (`otpPolicyCodeReusable=false`). | PASS |
| BF02 | Five failures lock the account temporarily. The correct password is then refused with the generic `invalid_grant`. | PASS |
| KR01 | A new signing key signs new tokens, and both keys are published. | PASS |
| KR02 | An inactive (passive) key stays published. | PASS |
| KR03 | A disabled key is withdrawn. | PASS |
| KR04 | The published JWKS holds no private key material. | PASS |

Not run in the lab: adding a new key directly as passive before it signs. KR02 shows passive keys are published. Step 1 must verify the exact pre-publication order of §15.4.

### 15.2 Final token contract (D-161, amended)

This replaces the proposal text of §6.7 where they differ.

**Issuer:** `hamsu-admin` only. Algorithm RS256. Exact `iss`. `exp` ≤ `iat` + 60 s. Clock skew at most 30 s.

| | Service token | Operator token |
|---|---|---|
| Header | `Authorization: Bearer` | `X-Admin-Operator-Token` |
| Grant | `client_credentials` of the per-API command client (Vault secret) | Standard token exchange by `hamsu-admin-panel` from the operator's server-side session token. The request carries `audience=<api>` and `scope=<api>-aud`. |
| `aud` | the API audience | the same API audience, and nothing else |
| `azp` | in the API's command-client allowlist | exactly `hamsu-admin-panel` |
| `sub` | service account of that client (`preferred_username` starts with `service-account-`) | the operator. A service account is refused. |
| Other | — | `sid` present. Single use for sensitive commands (`jti` cached until `exp`). |

**Command API (every service)**
1. Both tokens are required. Signature is checked against the Admin realm keys delivered under D-163; `kid` must match exactly, with no fallback to another key.
2. The operator is the operator token's `sub`. A header or body operator id that differs is refused (`403 OPERATOR_MISMATCH`). Those fields are removed at cutover (§15.9).
3. Permission: only the exact key of the command in `X-Admin-Permission`, bound to the service token (D-149, D-154).
4. Sensitive commands (§15.5): the operator token's `jti` is refused when seen before.
5. Audit: `azp` of the service token, operator `sub` and `sid`, permission key, correlation id.
6. Error codes:
   - `401 COMMAND_AUTH_REQUIRED`
   - `401 OPERATOR_TOKEN_INVALID`
   - `403 OPERATOR_MISMATCH`
   - `403 PERMISSION_KEY_NOT_APPROVED`
   - `409 OPERATOR_TOKEN_REPLAYED`
   - `403 COMMAND_CLIENT_REJECTED`: service token valid, but `azp` is not allowlisted or the subject is not a service account

   No fallback to a stated identity exists.
7. Clarifications agreed with the configuration platform (2026-12-24):
   - Service token: missing, malformed, bad signature, wrong issuer, expired or wrong audience → `401 COMMAND_AUTH_REQUIRED`.
   - Any operator-token fault, audience included → `401 OPERATOR_TOKEN_INVALID`.
   - The operator token's `aud` must be exactly the API audience: a string or a one-element array. `["<api>","account"]` is refused.
   - The `jti` store may be a PostgreSQL table, inserted with `ON CONFLICT DO NOTHING` in the command's transaction and pruned after `exp` plus skew.
8. Admin backend helper:
   - One shared helper `admin/src/lib/operator-token.ts`, generic over audience and scope, used by every command client.
   - Client authentication with the existing `ADMIN_OIDC_CLIENT_ID` / `ADMIN_OIDC_CLIENT_SECRET` of `hamsu-admin-panel`.
   - Read tokens are cached in memory only, per session and audience, for at most 60 s.
9. Names for configuration:
   - audience `hamsu-config-command`, exchange scope `hamsu-config-command-aud`
   - command client `hamsu-admin-config-command`
   - consumer clients `svc-opportunity-service` and `svc-competition-service`
   - consumer scope and audience `hamsu-config-read`

**Admin backend (every administrative command, O-15c)**
- Checked immediately before each exchange and each Admin-local command: registry row `active` (or the singleton), Admin session valid, effective grant held.
- Sensitive commands: a fresh exchange per call, and the token is never reused.
- Other commands: an operator token may be reused for its lifetime, for the same audience only.
- Tokens stay server-side. They are never sent to the browser, never logged, never stored in audit rows, and never written to caches.
- Keycloak refusing the exchange (TE14, TE15) ends the command with `401` and signs the operator out of the panel.

**Why the lifetime is not the revocation control.** Suspension and revocation take effect at the next command:
- the Admin backend checks status and grants before every exchange
- Keycloak refuses exchange for a revoked session or a disabled user
- sensitive commands never reuse a token

The 60 s lifetime only bounds a token already issued for a non-sensitive command.

### 15.3 Vault Transit and claim laboratory evidence (pinned versions)

**Run:** 2026-12-24.
- Images:
  - `hashicorp/vault:2.2.2@sha256:18c03dcc…` (dev mode, disposable)
  - `hamsu-postgres@sha256:c45ea5c0…`
  - Node 26 for normalisation
- Network: internal network only. Synthetic values. Cleaned up and verified.

| ID | Check | Result |
|---|---|---|
| VT01–VT02 | HMAC key `type=hmac`, `exportable=false`. Export refused, even for root. | PASS |
| VT03–VT04 | The service policy (`update` on `transit/hmac/d056-identity` only) computes a deterministic HMAC with prefix `vault:v1`. | PASS |
| VT05–VT08 | The service token cannot:<br>• rotate<br>• make the key exportable<br>• export<br>• create keys | PASS |
| VT09 | The key cannot be deleted (`deletion_allowed=false`, service refused). | PASS |
| VT10–VT11 | After rotation the v1 HMAC still verifies stored digests. Re-wrapping a stored digest with v2 equals the fresh chain v1→v2, so exclusions survive rotation. | PASS |
| VT12 | Different identifiers give different digests. | PASS |
| VT13 | `min_decryption_version=2` refuses v1 HMACs. It must only be raised after every stored digest is re-wrapped. | INFO |
| PG01–PG02 | First claim created. Replay of the same claim is idempotent (`same`). | PASS |
| PG03–PG05 | Trading claim on an admin-held identifier, a second admin owner, and a reused claim id with another identifier all → `conflict`. | PASS |
| PG06 | Claim and trading activation in one transaction: a conflict rolls back the activation. | PASS |
| PG07 | A concurrent claim waits for the in-flight one, then conflicts. | PASS |
| PG08 | After the competing transaction rolls back, the claim succeeds. | PASS |
| PG09 | 40 concurrent claims on one identifier: exactly one created, 39 conflicts, 1 row. | PASS |
| PG10 | After an in-place re-wrap to the new chain version the exclusion still holds. | PASS |
| NZ01–NZ11 | Normalisation:<br>• Persian and Arabic-Indic digits fold<br>• separators and zero-width characters removed<br>• wrong check digit and repeated digits refused, never repaired<br>• no zero padding<br>• passport upper-cased with ISO country<br>• kinds cannot collide | PASS |

### 15.4 Issuers and one-way key delivery (D-163)

**Issuers**

| Relationship | Issuer |
|---|---|
| Operator sign-in, Admin → main-plane command APIs (both tokens) | `hamsu-admin` (Admin Keycloak) |
| Main-plane service → main-plane service (configuration reads first) | `hamsu-services` realm on the main Keycloak |
| Main application users | `hamsu-main` |

**`hamsu-services` realm contract** (agreed with Agent2 for `config-service` reads)
- Clients:
  - One confidential client per consuming service, `svc-<service>`, with its own Vault-held secret.
  - `client_credentials` only.
  - `fullScopeAllowed=false`.
  - No user login, no token exchange, no realm-management roles.
- Audiences: one optional client scope per API, `<api>-read`, which adds only that audience. A client gets only the scopes it needs.
- Token: lifetime at most 300 s, RS256, exact issuer `…/realms/hamsu-services`.
- The API maps `azp` to its consumer identity: config-service maps it to the consumer id it records in sync acknowledgements.
- The realm holds no humans. `hamsu-main` user tokens are refused (SV09 shows issuer isolation).
- Main-plane services fetch this realm's JWKS on the main network. No Admin plane access is involved.

**One-way delivery of Admin realm public keys (no Main → Admin Keycloak path)**
1. **Publisher.** A job in the Admin plane reads the Admin realm JWKS on the Admin network.
   - It keeps only public members: `kty`, `kid`, `use`, `alg`, `n`, `e`.
   - It refuses a set that contains `d`, `p`, `q`, `dp`, `dq`, `qi`, `k`, or any symmetric key (KR04).
   - It writes the set to Vault KV v2 at `hamsu/admin-idp/signing-keys`, with a monotonically increasing `serial` and `published_at`.
   - Document shape: `{"serial": <int>, "published_at": "<ISO-8601 UTC>", "keys": [{"kty":"RSA","kid","use":"sig","alg":"RS256","n","e"}]}`.
   - Services receive it as a file rendered by Vault Agent (`ADMIN_SIGNING_KEYS_FILE`). They hold no Vault token for it.
2. **Trust.**
   - Write: only the publisher's Vault identity. Read: only the consuming services' Vault identities.
   - Services already reach Vault for their secrets, so no new network path is opened.
   - Private keys never leave Keycloak, and no Keycloak credential is distributed.
3. **Consumers.**
   - Read the file at start and every 5 minutes.
   - Accept only a higher `serial`, keep the last good set in memory, and reject an empty or malformed set.
   - An unknown `kid` causes one immediate re-read, then refusal.
4. **Rotation (overlap).**
   - (a) Add the new key as passive, so it is published but does not sign.
   - (b) The publisher distributes it. Wait until every consumer reports the new `serial` (log marker) or 15 minutes.
   - (c) Make the new key active with a higher priority.
   - (d) Keep the old key passive for at least the longest token lifetime plus skew (Admin session tokens included).
   - (e) Disable the old key and publish again.
5. **Stale keys.** A set older than 24 h, by `published_at`, is stale.
   - Commands are refused (`503 SIGNING_KEYS_STALE`), and the alert marker `admin_signing_keys_stale` is logged.
   - Failing closed is chosen over accepting tokens that cannot be checked against current keys.
6. **Failure.**
   - Vault unavailable at start: the service starts with command routes refused (`503`).
   - Vault unavailable while running: the last good set stays usable until it is stale.
   - Publisher failure: alert marker `admin_signing_keys_publish_failed`; the existing set stays.
7. The existing `ADMIN_OIDC_JWKS_URL` path from identity-service, and from any other service into `keycloak-admin`, is removed at cutover (§15.9).

### 15.5 D-161 compliance inventory and sensitive commands

`main` at `ac5bf20`. The configuration routes are from PR #40 (not merged).

Legend:
- **S** = sensitive (fresh token per call, single-use `jti`)
- **R** = other (token reusable up to 60 s, same audience)

| Service | Endpoint | Permission (rbac.md §15) | Today | Class |
|---|---|---|---|---|
| identity | `POST internal/identity/kyc/final-decision` | `kyc:decide` (Admin-checked, D-141) | Service token. Operator id in body (F6). | S |
| identity | `POST internal/identity/kyc/request-missing-information` | `kyc:preliminary:review` | as above | S |
| identity | `GET/POST api/v1/identity/support/tickets` | none catalogued | `AdminBearerGuard`: the operator's raw session token, on a **public Kong route**. No service identity. No audience or `azp` check. Permissions derived inside identity-service from the `super_admin` role. JWKS fetched from `keycloak-admin`, with fallback to the first key when `kid` does not match. | R (GET) / S (POST) |
| identity | `GET api/v1/identity/support/verification/non-iranian-identity`, `POST …/ensure` | none catalogued | as above. The Admin BFF does not forward them, but they are reachable through Kong with an Admin token. | R / S |
| identity | `POST api/v1/identity/support/registration/deactivate-incomplete` | none catalogued | as above | S |
| opportunity | `GET internal/marketplace/opportunities`, `GET :id` | unresolved (refused) | Service token. Operator id in header (F6). | R |
| opportunity | `POST :id/approve`, `:id/reject` | unresolved (refused) | as above | S |
| opportunity | `POST :id/cancel` | `opportunity:cancel` | as above | S |
| opportunity | `GET internal/marketplace/catalog`, `audit`, `categories/:id` | `catalog:view` | as above | R |
| opportunity | `POST categories`, `PATCH categories/:id`, `PUT categories/:id/template`, `POST products`, `PATCH products/:id`, `POST/PATCH lists/:list` | `catalog:manage` | as above | S |
| opportunity | `POST categories/:id/template/publish` | `catalog:publish` | as above | S |
| opportunity | `GET internal/marketplace/documents`, `GET :id/content` | `opportunity_document:review` | as above | R (list) / S (content: personal documents) |
| opportunity | `POST internal/marketplace/documents/:id/review` | `opportunity_document:review` | as above | S |
| competition | `GET internal/marketplace/competitions`, `GET :id` | unresolved (refused) | as above | R |
| competition | `POST :id/offers/:offerId/invalidate` | unresolved (refused) | as above | S |
| config (PR #40) | `GET internal/config/registry`, `current`, `versions`, `versions/:n`, `consumers`; `POST validate` | `config:*` keys of PR #40 | Service token. Operator id stated (`requireAdminCaller`). | R |
| config (PR #40) | `POST internal/config/publications` (and the approval step) | `config:*` | as above | S |
| config (PR #40) | `GET internal/config/sync/current`, `POST sync/ack` | consumer route, not an Admin command | Service caller | D-163 (`hamsu-services`) |
| identity | `internal/v1/login-transactions` | not an Admin command (Keycloak authenticator) | Not published through Kong | out of scope |
| Admin-local | grants, SMTP settings and credential replacement, Finnotech credentials, registration email delivery report, operator lifecycle (§8) | `smtp:manage`, `finnotech:manage`, `registration_email_delivery:view`, Super Admin | Admin session + permission gate. Registry status not yet checked. | S (writes) / R (reads), Admin-backend checks only |
| notification, audit | no administrative endpoint exists (services are stubs) | — | — | Must use this contract when one is added. |

**Unresolved catalogue gaps (not settled here).** The support and identity-support operations have no catalogued permission key; identity-service hard-codes a `super_admin` list. They need keys approved by the owner before the cutover can bind them to `X-Admin-Permission`. Until then they stay Super-Admin-only.

### 15.6 D-056 enforcement (D-165)

**Approved directions (architecture; nothing of P5 is implemented):**
- O-7: terminal records and claims are kept.
- O-8: closed; the `D056_UNDETERMINED` rule stays.
- O-10: claim architecture.
- O-14: Transit HMAC, lab §15.3.
- O-18: server-side recording.

**O-8 closed (owner clarification, 2026-12-24).**
- The Super Admin may not take part in marketplace transactions as organizer, participant, seller, buyer or trading representative. Another account of the same person does not change that.
- P5 enforces D-056 for the acting natural person, by the person identifiers of §5.2. It therefore covers a second account and a person who acts for an organization.
- No conflict-of-interest engine, ownership or beneficial-ownership model, financial API or permission is added for O-8.
- Trading side of P5: identity-service already decides whether an account may organize or participate. Proposed: it refuses there when the person holds an administrative claim, without a new gate or service. The owner has not approved this check point. It stays open, `D056_UNDETERMINED` stays in force, and no trading activation may rely on it.
- Until P5 is built, the prohibition is a rule without a technical check. No trading is possible meanwhile: participation is not active (D-138).

**Superseded proposal (kept for the record; never approved).** A Main account is an *active trading identity* when it has crossed an acquisition gate and not a release gate.

- **Acquisition gates.** The gate first takes the claim through the idempotent identity-service claim command (§5.6). The gate's own transaction commits only after a `created` or `same` result. Across services this is not one database transaction: a claim taken for a submission that then fails stays held, which is the fail-closed direction. PG06 shows the single-database case.
  1. Organizer: the first opportunity of an organizer party is submitted for approval.
  2. Participant: a participant party's first offer is submitted to a competition.
  3. Any later participation-eligibility activation under D-138 (inactive). Not wired until D-138 is approved.
- **Release gates:** none until the retention and release policy exists (O-7). Account deactivation does not release the claim.
- **Not trading identities:** an ordinary Main account, a completed KYC alone, or an organizer or participant party without a submission.

The identifiers come from the account's verified KYC record (national ID, or passport with country), normalised per §5.3.

**Operator creation.** It is refused with `D056_UNDETERMINED` whenever any Main account holds the same normalised person identifier. This rule stays in force.

**O-18 tooling.**
- A server-side command in the Admin backend records the singleton's identifiers. It is not a web form that sends identifiers through a browser page or chat.
- It is run on the server by the owner, typed into a terminal prompt with no echo.
- It computes the claim through Transit, stores no clear value, and writes `admin.operator.identity.recorded` (no value, a two-digit hint at most).
- It refuses a second recording, unless a re-recording procedure is approved.

### 15.7 Existing development conflict (O-12), read-only investigation

**Checked 2026-12-24.** Equality only; no identifier was printed or copied.
- The singleton has no recorded person identifier.
- Whether a Main account belongs to the same person cannot be determined from the stored data.

So D-056 cannot be evaluated today, and no organizer or participant predicate exists.

**Proposed resolution (owner decision):**
1. Record the singleton's identifiers with the O-18 tool.
2. If a Main account of the same person exists, it stays an ordinary account. The P5 check of §15.6 then refuses it as a trading identity while the Admin claim is held.
3. If the owner needs a trading account for testing, a different natural person holds it.

No existing account is disabled or changed.

### 15.8 Threat model additions

| Threat | Control | Residual |
|---|---|---|
| Token substitution between APIs | Audience per API, checked by the service (SV02, SV03) | None known |
| Confused deputy at the IdP | Subject token must be issued to the requester (TE09). Service tokens cannot become operator tokens (TE11). | None known |
| Operator token stolen in a command service | 60 s; single-use for sensitive commands; audience-bound | Re-exchange needs the panel secret (TE10): a compromised panel can already mint every allowed audience. |
| Suspension or revocation lag | Admin checks before each exchange. Keycloak refuses revoked or disabled (TE14, TE15). Per-call tokens for sensitive commands. | A non-sensitive read up to 60 s |
| Forged or stale signing keys | Vault ACL, serial ordering, private-key filter, 24 h stale rule | Vault compromise affects both planes' secrets anyway |
| Identity-support routes on the public gateway | Moved to internal routes with D-161 tokens (§15.9) | Present until cutover |
| Provisioner deletes operators | No deletion in the Admin application. Admin events plus reconciliation plus an alert marker. | No external alert channel exists yet. |
| Setup client misuse | FGAP limited to the singleton. Used only during the Super Admin's own setup. Secret in Vault. Recovery is a server-side procedure with another credential. | Can disable or delete the singleton (`manage`), but only while it is open. Since 2026-12-25 provisioning closes it once the Super Admin has an authenticator; it is open during first setup and recovery. |
| Reconciliation reader leakage | Read-only (RC02) | `view-realm` exposes realm configuration (no client secrets) |
| HMAC dictionary attack | Planned for P5: only identity-service may call `hmac` (§5.6) | A holder of that Vault token can test candidates |

### 15.9 Implementation phases, cutover, deployment and rollback

Each phase is one PR with tests, CI and D-132 scans. Deployment to development needs separate owner authorisation for each phase.

| Phase | Content | Depends on |
|---|---|---|
| P1 Admin IdP hardening | Provisioner, setup and reader clients. Brute force, OTP. Remove master credential from `admin-panel`. Automated lab matrix §15.1. | — |
| P2 Key delivery and `hamsu-services` | Publisher job, Vault paths and policies, consumer library (shared), `hamsu-services` realm and first clients (config read, with Agent2) | P1 |
| P3 D-161 cutover | Token exchange in the Admin backend; strict validator in identity, opportunity, competition and config. Support routes moved to `internal/identity/support/*` and removed from Kong. Operator id fields and `ADMIN_OIDC_JWKS_URL` removed. | P2; catalogue keys for support |
| P4 Registry, sign-in, setup | §6.3–§6.6 | P1 |
| P5 D-056 claims | Transit key, normalisation in `@hamsu/shared`, claim table and command, outbox, O-18 tool | P4 |
| P6 Operator management API and Persian UI | §7, §8, §15.11 | P4, P5 |
| P7 Reconciliation and alert markers | Daily and on demand | P1, P4 |
| P8 Acceptance | §13 and §15.12 | all |

**Cutover without a legacy path (P3).** One release changes all callers and services together:
- The services accept only the new contract. There is no "optional" or "log only" mode.
- The Admin backend sends both tokens.
- The Kong support route and the JWKS URL to `keycloak-admin` are deleted in the same release.
- Order on the host:
  1. Keycloak client configuration (additive)
  2. Vault keys and policies
  3. services
  4. Admin panel

  Between steps 3 and 4 Admin commands are refused (fail closed), for minutes at most.

**Rollback.**
- Before step 3: revert the additive Keycloak and Vault changes.
- After step 3: redeploy the previous SHAs of services and panel together. This reopens F6 and is treated as an incident, with a forward fix preferred.
- Keycloak keys are never deleted during rollback, only deactivated.
- Database migrations of P4 and P5 are additive. Rollback keeps the tables.

### 15.10 Open decisions and residual risks

| # | Open item | Blocks |
|---|---|---|
| §2 | **Settled 2026-12-24:** the owner directed completion of the operator lifecycle, D-056 enforcement and singleton protection (D-164, amendment) | — |
| O-8 | **Closed 2026-12-24** as a separate requirement (§15.6) | — |
| O-7 | Claim retention and release policy | Any release |
| O-12 | Choice of the resolution in §15.7 | Operational acceptance |
| new | Where the trading flow checks and takes a D-056 claim (§15.6) | Trading side of P5 |
| new | Permission keys for identity-support operations (§15.5) | P3 for those routes |
| new | An external alert channel (none exists on the VPS) | Real alerting for O-3d and key staleness |
| new | Marketplace keys still unresolved (approve, reject, competition, invalidate) | Those commands stay refused |
| residual | TE10 re-exchange by the panel; setup client `manage`; reader `view-realm`; HMAC dictionary for Vault token holders | **Not accepted by the owner (2026-12-25).** Each needs its own assessment and decision. `manage` allows disabling or deleting the singleton (SS03). The controls above reduce these risks; they do not remove them. The setup client is now closed outside setup (§15.8); that is a reduction, not an acceptance |

Agent3's areas (support and notification) were not reachable from this session for coordination. §15.5 is based on the code on `main`.

### 15.11 Admin UI requirements (Persian only)

- Every operator, security and command screen is Persian, RTL, with Persian digits in display. Technical identifiers stay LTR inside `<bdi>`.
- One message per error code, with no English fallback text. Required additions:
  - `OPERATOR_TOKEN_INVALID`: «نشست شما معتبر نیست. دوباره وارد شوید.»
  - `OPERATOR_MISMATCH`: «درخواست با هویت حساب شما مطابقت ندارد و انجام نشد.»
  - `OPERATOR_TOKEN_REPLAYED`: «این درخواست قبلاً ارسال شده است. صفحه را تازه کنید.»
  - `SIGNING_KEYS_STALE`: «انجام عملیات‌های مدیریتی موقتاً ممکن نیست. با مدیر سامانه تماس بگیرید.»
  - `COMMAND_CLIENT_REJECTED`: «درخواست از سرویس مجاز ارسال نشده است.»
  - `D056_UNDETERMINED`, `D056_CONFLICT`: the texts of §7.
- A refused exchange (suspended operator) signs out with «حساب شما غیرفعال شده است.»
- No token, identifier or secret is rendered, stored in browser storage, or put in a URL.
- The labels of PR #38 and PR #40 are merged into `admin-labels.ts`. The test of PR #38 covers every new code.

### 15.12 Real operator acceptance (additions to §13)

1. A forged `x-admin-operator-id` and a body `operatorId` are refused on every service of §15.5.
2. An operator token for one API is refused by another.
3. Suspending an operator refuses its next sensitive command with no wait.
4. A replayed sensitive token is refused.
5. The support routes are not reachable through Kong.
6. Key rotation with overlap completes without a refused valid command. A stale set fails closed.
7. Reconciliation reports exactly one `super_admin` and flags an operator deleted directly in Keycloak.
8. D-056 in both directions (§15.6), and the race test on the deployed system.
9. All of it is run by distinct persons for operational acceptance (§13.2).

### 15.13 Implementation status (2026-12-24)

"Implemented" means code and tests on PR #42. Nothing in this table is merged or deployed.

| Phase | Status | Evidence or remaining work |
|---|---|---|
| P1 Admin IdP hardening | Implemented, except the provisioner | `admin-panel` holds no realm administrator. The reader and the singleton-setup client replace it, with secrets from Vault. Lockout, single-use TOTP and password policy are set by provisioning. Real Keycloak 26.8.4 and Vault 2.2.2: 12 of 12 isolation checks passed (CI run 51565917894). The provisioner is created with P6, so that no unused credential with write rights exists. |
| P2 Key delivery | Implemented; `hamsu-services` realm implemented, not deployed | Publisher, Vault, Agent and shared key reader. The realm and the first two clients (`svc-opportunity-service`, `svc-competition-service`, scope `hamsu-config-read`) come from `infra/scripts/service-identity-provision.sh`, tested against real Keycloak and Vault. |
| P3 D-161 cutover | Implemented | Identity, opportunity and competition accept only the new contract. The configuration service follows with PR #40. Support routes require the Super Admin role until permission keys are approved. |
| P4 Registry, sign-in, setup | Tables and sign-in implemented; an operator's own setup not started | `infra/postgres/admin-schema.sql`, `data-models.md` §1.6 to §1.9. The panel resolves the principal by `sub`, stores its kind with the session, reads the registry on every request, and counts failed sign-ins per name and address. An operator in `setup_password` or `setup_totp` is refused: the setup client may change the Super Admin only, so these steps need the provisioner of P6. Nothing in the panel creates an account yet. |
| P5 D-056 claims | Not started | Claim mechanism approved (D-165). The trading side is blocked until the owner approves its check point (§15.6). |
| P6 Operator management | Not started | Needs P4 and P5. Creation follows the `D056_UNDETERMINED` rule. |
| P7 Reconciliation | Not started | The reader client of P1 is its data source. |
| P8 Acceptance | Not started | Needs deployment, real operators and O-12. |

Consequences until P4–P7 exist:
- The singleton Super Admin is the only Admin person. Suspension and permission revocation are enforced for tokens and grants, but there is no operator to manage in the product.
- D-056 is not enforced in code.
- Maker-checker rules that need a second person cannot be accepted with real operators.
