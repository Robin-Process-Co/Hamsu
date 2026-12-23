# Admin operator account lifecycle — consolidated decision package (DRAFT, revision 3)

- **Status:** DRAFT for owner approval. Nothing here is approved, activated, implemented or deployed. No account was provisioned and the deployed Keycloak was not changed.
- **Revision 3 (2026-12-24):** the owner approved O-15 and O-17, recorded as **D-161** and **D-162** in the Decision Log. §6.7 now holds the exact token contract, agreed with the configuration platform (PR #40), and §14 the issuer architecture and the remaining open decisions. Everything else in this file is still a proposal.
- **Revision 2 (2026-12-24):** applies the owner's review corrections of 2026-12-23 (§0) and the results of a disposable Keycloak lab (§6.2).
- **Base:** `main` at `ac5bf20`. Configuration platform: PR #40 (D-153, D-154, not merged).
- **Decision identifier:** none. The owner assigns one at approval. It is called **"the operator decision"** below. D-153 and D-154 belong to PR #40.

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

In the development environment the owner signs in both as the Admin Super Admin (`hamsuadmin`) and with a Main account.
- Whether this violates D-056 depends on whether that Main account is an active trading identity (organizer or participant), §5.1.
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
| **D-056** | Adds the enforcement mechanism of §5 within its existing scope. The definition of "active trading identity" must be fixed (O-8). |
| **D-057 / D-058 / D-059** | The operator registry is Admin authentication state (D-057). The D-056 claim command is a write to identity-service through a command API (D-059). The Admin → Main pre-check is a D-058 read. |
| **D-060** | §6.7: the operator is authenticated by an exchanged Admin IdP token. This is the "acting operator's Admin IdP access token" that D-060 names, replacing the client-asserted header. |
| **D-141** | KYC final decision: the operator comes from the token instead of the request body. |
| **D-153** item 2 (PR #40) | "States the operator" becomes "proves the operator" by the same token (§8.3). |
| **D-149 / D-154** | Unchanged: explicit-grant only. |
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
  - The owner must fix the exact predicate and the moment an account acquires it (O-8).
- Until O-8 is decided, nothing can compute the predicate. The package proposes that **operator creation is then refused whenever a Main account with the same person identifier exists, with the explicit reason `D056_UNDETERMINED`**. This is a temporary fail-closed rule that the owner approves or rejects in O-8. It is not a definition of D-056.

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
  - The gate that gives an account organizer or participant capability (O-8) must, in the same transaction as granting it, insert `plane = 'trading'` rows for every person identifier of the account.
  - A conflict refuses the activation with a neutral message that does not reveal the reason (account-enumeration protection).
  - If that gate lives in another service, it calls identity-service's claim command, and activation only commits after the claim succeeds.
- **Race:** two simultaneous inserts for the same digest serialise on the primary key, so exactly one succeeds. There is no window between check and insert.
- **Same owner again:** inserting a claim that already exists with the same `claim_id`, plane and owner succeeds without change.
- **Until the trading gate exists:** no account can become an organizer or participant through an approved gate (D-138 inactive), so there is nothing to claim yet. The O-8 decision must name the gate before it is activated.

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
| any except `rejected`, `offboarded` | SA offboards | `offboarded` (terminal) |

**Consistency rule** (checked at every transition):
- `setup_totp` requires `password_changed_at`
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
| Create refusals | `D056_CONFLICT`: «ایجاد حساب ممکن نیست: این شخص در سامانهٔ اصلی نقش معاملاتی دارد.» `D056_UNDETERMINED` (until O-8): «تا تعیین تعریف نقش معاملاتی، برای کسی که در سامانهٔ اصلی حساب دارد حساب ادمین ایجاد نمی‌شود.» |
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
- A claim path for the trading gate is defined with O-8.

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
| O-2 | Temporary credential shown once, valid 24 h | Settled by the review. |
| O-3 | Provisioner isolation with FGAP v2, no unrestricted `manage-users` | Settled by the review. Lab-verified for writes (§6.2). |
| O-3b | Super Admin own-setup client restricted to the singleton | **Open.** Recommended. It replaces today's master credential for this purpose. |
| O-3c | Read-only path that proves exactly one `super_admin` holder | **Open.** To be lab-verified before implementation step 1. |
| O-3d | Residual: the provisioner can delete operator users | **Open.** Accept with reconciliation and audit, or require Keycloak admin events to alert. |
| O-4, O-5, O-6 | Password, TOTP, brute-force policies | Settled by the review. |
| O-7 | Terminal offboarding; claims kept | Settled by the review. A retention and release policy is **open**. |
| O-8 | Exact predicate "active trading identity (organizer or participant)", the gate where it is acquired, and the temporary `D056_UNDETERMINED` rule | **Open**, required before activation. |
| O-9 | Super Admin verifies identity | Settled by the review. |
| O-10 | Claim mechanism of §5.5–§5.7 | Specified. **Open** for approval. |
| O-11 | Data minimisation; mobile and email not used for D-056 | Settled by the review. |
| O-12 | No bypass for test identities; existing conflict (§1.2) | Settled by the review. Resolving the existing conflict is **open**. |
| O-13 | Two acceptance tiers (§13) | Settled by the review. |
| O-14 | Vault transit key for the HMAC, with chained rotation | **Open.** Recommended. |
| O-15 | Verifiable operator identity in command APIs | **Approved — D-161.** Open details: O-15a (token exchange as the delegated mechanism), O-15b (token lifetime), O-15c (list of sensitive commands), §14. |
| O-16 | Panel-wide language | Approved for PR #40 as "Admin Panel Persian only" (D-160, not yet merged). Operator screens are Persian only. |
| O-17 | Effect of suspension on recorded approvals | **Approved — D-162.** Offboarding is open (O-17a). |
| O-18 | Recording the singleton's own person identifier for D-056 | **Open.** Recommended, through D-131-style server-side tooling. |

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
4. **D-056 claims:** shared normalisation, Vault transit, identity-service table and command, Admin outbox. The trading-side claim is wired when O-8 names the gate.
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
8. D-056 (O-8 must be decided):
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

### 14.2 Decisions still open in this package

| # | Open decision | Blocks |
|---|---|---|
| O-3b | Super Admin own-setup client restricted to the singleton | Implementation step 1 |
| O-3c | Read-only proof of exactly one `super_admin` holder (lab first) | Step 1 |
| O-3d | Residual: the provisioner can delete operator users | Step 1 |
| O-7 | Retention and release policy for D-056 claims | Any claim release |
| O-8 | Predicate and gate for "active trading identity"; temporary `D056_UNDETERMINED` rule | Step 4 and operator creation |
| O-10 | Claim mechanism (§5.5–§5.7) | Step 4 |
| O-12 | Resolution of the existing development conflict (§1.2) | Operational acceptance |
| O-14 | Vault transit key with chained rotation | Step 4 |
| O-15a | Keycloak standard token exchange as the D-161 delegated mechanism (lab first) | Step 2 |
| O-15b | Operator token lifetime (proposed at most 60 s) | Step 2 |
| O-15c | List of sensitive commands | Step 2 |
| O-17a | Whether offboarding is treated like suspension under D-162 | — |
| O-18 | Recording the singleton's own person identifier | D-056 coverage of the Super Admin |
| O-19 | One-way delivery of Admin signing keys vs. an explicit exception for the JWKS path | Step 2 |
| O-20 | Issuer for main-plane service credentials (`hamsu-services` proposed), with Agent2 | Configuration consumer reads |
| — | Approval of the specification as a whole: the operator decision, §2 | Everything |

